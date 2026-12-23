"""CLI entrypoint for the offline debate scraper, 14-topic motion tagger, and rating pipeline."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections import Counter
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from scraper.greybox import scrape_greybox
from scraper.http_client import CachedHttpClient
from scraper.merge import build_debaters_dataset, load_opt_out_keys, write_unmatched_log
from scraper.models import MotionRecord, TournamentData
from scraper.motions import export_untagged_motions, load_motion_tags_cache
from scraper.scoring import MIN_TOPIC_EFFECTIVE_WEIGHT, MIN_TOPIC_SPEECHES
from scraper.tabbycat import scrape_tabbycat_tournament
from scraper.tagger import (
    DEFAULT_BATCH_SIZE,
    TOPIC_LABELS,
    import_motion_tags,
    tag_motions,
)

logger = logging.getLogger("scraper")


def load_sources(sources_path: Path) -> Dict[str, Any]:
    return json.loads(sources_path.read_text(encoding="utf-8"))


def _looks_czech(text: str) -> bool:
    czech_chars = set("ěščřžýáíéúůďťňĚŠČŘŽÝÁÍÉÚŮĎŤŇ")
    return any(ch in czech_chars for ch in text)


def format_audit_report(
    dataset: Dict[str, Any],
    tournaments: List[TournamentData],
    motions_by_hash: Dict[str, MotionRecord],
    motion_tags: Dict[str, Dict[str, Any]],
    *,
    sample_size: int = 10,
) -> str:
    """Build a concise taxonomy audit report: 10 EN/CZ tagged motion samples + coverage + topic counts."""
    lines: List[str] = ["", "=== MOTION TAGGING & TOPIC SUITS AUDIT REPORT ==="]

    tagged_in_run = [motion_tags[h] for h in sorted(motions_by_hash) if h in motion_tags]
    cz_samples = [t for t in tagged_in_run if _looks_czech(t.get("motion_text", ""))]
    en_samples = [t for t in tagged_in_run if not _looks_czech(t.get("motion_text", ""))]

    # Interleave EN and CZ samples for balanced bilingual auditing
    mixed: List[Dict[str, Any]] = []
    i = j = 0
    while len(mixed) < sample_size and (i < len(en_samples) or j < len(cz_samples)):
        if i < len(en_samples):
            mixed.append(en_samples[i])
            i += 1
        if len(mixed) < sample_size and j < len(cz_samples):
            mixed.append(cz_samples[j])
            j += 1

    lines.append(f"\nSample Tagged Motions ({len(mixed)} of {len(tagged_in_run)} tagged in this run):")
    for idx, item in enumerate(mixed, start=1):
        sec = item.get("secondary_topic") or "None"
        conf = item.get("confidence", 0.0)
        info_flag = " [+infoslide]" if item.get("infoslide") else ""
        text_preview = item.get("motion_text", "").replace("\n", " ")
        if len(text_preview) > 110:
            text_preview = text_preview[:107] + "..."
        lines.append(
            f"  {idx:2d}. [{item.get('primary_topic')} | secondary: {sec} | conf: {conf:.2f}]{info_flag} "
            f"{text_preview}"
        )

    # Coverage statistics
    debaters = dataset.get("debaters", [])
    total_debaters = len(debaters)
    clearing_min = sum(
        1
        for d in debaters
        if any(
            st.get("speeches_count", 0) >= MIN_TOPIC_SPEECHES
            and st.get("effective_weight", 0.0) >= MIN_TOPIC_EFFECTIVE_WEIGHT
            for topic, st in d.get("topic_stats", {}).items()
            if topic != "Other"
        )
    )
    with_suits = sum(
        1 for d in debaters if d.get("strong_suits") or d.get("weak_suits")
    )
    total_speeches = sum(len(t.speeches) for t in tournaments)
    linked_speeches = sum(1 for t in tournaments for s in t.speeches if s.motion_id)
    tagged_speeches = sum(
        1 for t in tournaments for s in t.speeches if s.motion_id and s.motion_id in motion_tags
    )
    pct_clearing = (100.0 * clearing_min / total_debaters) if total_debaters else 0.0
    pct_suits = (100.0 * with_suits / total_debaters) if total_debaters else 0.0

    lines.append("\nCoverage Stats:")
    lines.append(f"  Unique motions in run:     {len(motions_by_hash)} ({len(tagged_in_run)} tagged)")
    lines.append(
        f"  Speeches extracted:        {total_speeches} "
        f"(linked to motion: {linked_speeches}, tagged: {tagged_speeches})"
    )
    lines.append(
        f"  Debaters >= {MIN_TOPIC_SPEECHES} speeches in >=1 non-Other topic: "
        f"{clearing_min}/{total_debaters} ({pct_clearing:.1f}%)"
    )
    lines.append(
        f"  Debaters with strong/weak suits: {with_suits}/{total_debaters} ({pct_suits:.1f}%)"
    )

    # Motion counts per topic across the closed 14-topic enum
    primary_counts: Counter[str] = Counter()
    secondary_counts: Counter[str] = Counter()
    for item in tagged_in_run:
        p = item.get("primary_topic")
        s = item.get("secondary_topic")
        if p:
            primary_counts[p] += 1
        if s:
            secondary_counts[s] += 1

    lines.append("\nMotion Counts per Topic (primary / secondary):")
    for label in TOPIC_LABELS:
        lines.append(f"  {label:<36s} {primary_counts[label]:4d} primary / {secondary_counts[label]:4d} secondary")

    # Czech IB (Individuální body) distribution & special event star summary
    ib_values = sorted(
        float(d["total_ib"]) for d in debaters if d.get("total_ib") is not None
    )
    tier_counts: Counter[str] = Counter(d.get("ib_tier", "white") for d in debaters)
    wsdc_starred = sum(1 for d in debaters if (d.get("wsdc_count") or 0) >= 1)
    eurosdc_only = sum(
        1
        for d in debaters
        if (d.get("wsdc_count") or 0) == 0 and (d.get("eurosdc_count") or 0) >= 1
    )

    lines.append("\nCzech IB (Individuální body) Distribution:")
    if ib_values:
        n_ib = len(ib_values)
        mid = n_ib // 2
        median_ib = (
            ib_values[mid]
            if n_ib % 2 == 1
            else (ib_values[mid - 1] + ib_values[mid]) / 2.0
        )
        p90_idx = min(n_ib - 1, int(0.9 * (n_ib - 1)))
        lines.append(
            f"  Non-null total_ib: {n_ib}/{total_debaters} "
            f"| min={ib_values[0]:.3f} | median={median_ib:.3f} "
            f"| p90={ib_values[p90_idx]:.3f} | max={ib_values[-1]:.3f}"
        )
    else:
        lines.append(f"  Non-null total_ib: 0/{total_debaters}")
    lines.append(
        "  IB tiers: "
        + ", ".join(
            f"{tier}={tier_counts[tier]}"
            for tier in ("white", "bronze", "silver", "gold", "ruby")
        )
    )
    lines.append(
        f"  Special stars: WSDC gold={wsdc_starred}, EuroSDC silver-only={eurosdc_only}"
    )

    lines.append("=================================================")
    return "\n".join(lines)


def run_pipeline(
    *,
    sources_path: Path = Path("scraper/sources.json"),
    output_path: Path = Path("data/debaters.json"),
    motion_tags_path: Path = Path("data/motion_tags.json"),
    unmatched_log_path: Path = Path("scraper/unmatched.log"),
    cache_dir: Path = Path("scraper/.cache"),
    use_cache: bool = True,
    fetch_positions: bool = True,
    greybox_seasons: Optional[str] = None,
    delay: float = 0.2,
    greybox_delay: float = 5.0,
    export_untagged_path: Optional[Path] = None,
    import_tags_path: Optional[Path] = None,
    force_retag: bool = False,
    skip_tagging: bool = False,
    batch_size: int = DEFAULT_BATCH_SIZE,
    print_audit: bool = True,
    pretty_output: bool = False,
) -> Dict[str, Any]:
    """Execute full offline pipeline: fetch -> motion tag/cache -> score -> merge -> JSON export."""
    sources = load_sources(sources_path)

    greybox_cfg = sources.get("greybox", {})
    gb_host = (urlparse(str(greybox_cfg.get("base_url", "https://statistiky.debatovani.cz/"))).hostname or "").lower()
    host_delays = {gb_host: greybox_delay} if gb_host else {}

    client = CachedHttpClient(
        cache_dir=cache_dir,
        use_cache=use_cache,
        delay=delay,
        host_delays=host_delays,
    )

    all_tournaments: List[TournamentData] = []
    sources_summary: List[Dict[str, Any]] = []
    extra_positions: Dict[str, Dict[str, int]] = {}
    ib_by_source_id: Dict[str, float] = {}
    ib_by_speaker: Dict[str, float] = {}

    # 1. Czech Debate League (Greybox)
    if greybox_cfg.get("enabled", True):
        gb_tournaments, gb_positions, gb_ib_by_id, gb_ib_by_name = scrape_greybox(
            client,
            greybox_cfg,
            seasons_override=greybox_seasons,
            fetch_positions=fetch_positions,
        )
        all_tournaments.extend(gb_tournaments)
        extra_positions.update(gb_positions)
        ib_by_source_id.update(gb_ib_by_id)
        ib_by_speaker.update(gb_ib_by_name)
        sources_summary.append(
            {
                "name": greybox_cfg.get("name", "Czech Debate League (Greybox)"),
                "format": str(greybox_cfg.get("format", "KP")).upper(),
                "tournaments": len(gb_tournaments),
            }
        )

    # 2. Configurable Tabbycat tournaments
    for tab_cfg in sources.get("tabbycat", []):
        tournament = scrape_tabbycat_tournament(
            client,
            tab_cfg,
            fetch_positions=fetch_positions,
        )
        if tournament is not None:
            all_tournaments.append(tournament)
            sources_summary.append(
                {
                    "name": tournament.name,
                    "format": tournament.format,
                    "tournaments": 1,
                }
            )
        else:
            sources_summary.append(
                {
                    "name": str(tab_cfg.get("name", tab_cfg.get("url", "unknown"))),
                    "format": str(tab_cfg.get("format", "")).upper(),
                    "tournaments": 0,
                    "skipped": True,
                }
            )

    # 3. Collect unique motions across all tournaments
    motions_by_hash: Dict[str, MotionRecord] = {}
    for t in all_tournaments:
        for m_hash, m_rec in t.motions.items():
            if m_hash not in motions_by_hash:
                motions_by_hash[m_hash] = MotionRecord(
                    motion_hash=m_rec.motion_hash,
                    motion_text=m_rec.motion_text,
                    infoslide=m_rec.infoslide,
                    sources=list(m_rec.sources),
                )
            else:
                existing = motions_by_hash[m_hash]
                for src in m_rec.sources:
                    if src not in existing.sources:
                        existing.sources.append(src)
                if not existing.infoslide and m_rec.infoslide:
                    existing.infoslide = m_rec.infoslide

    # 4. Motion tagging / cache / export-untagged / import-tags
    if import_tags_path is not None:
        motion_tags = import_motion_tags(
            import_tags_path,
            cache_path=motion_tags_path,
            motions_by_hash=motions_by_hash,
        )
    elif export_untagged_path is not None:
        motion_tags = load_motion_tags_cache(motion_tags_path)
        exported = export_untagged_motions(
            motions_by_hash.values(),
            motion_tags,
            export_untagged_path,
            force_retag=force_retag,
        )
        logger.info(
            "Exported %d untagged motions to %s (offline mode — LLM API skipped).",
            len(exported),
            export_untagged_path,
        )
    elif skip_tagging:
        motion_tags = load_motion_tags_cache(motion_tags_path)
        logger.info("Skipping LLM tagging (--skip-tagging); using %d cached motion tags.", len(motion_tags))
    else:
        motion_tags = tag_motions(
            motions_by_hash.values(),
            cache_path=motion_tags_path,
            force_retag=force_retag,
            batch_size=batch_size,
        )

    # 5. Merge, score, compute strong/weak suits, and write output JSON
    opt_out_ids = load_opt_out_keys(Path("scraper/opt_out.json"))
    dataset, warnings = build_debaters_dataset(
        all_tournaments,
        extra_positions=extra_positions,
        motion_tags=motion_tags,
        sources_summary=sources_summary,
        opt_out_ids=opt_out_ids,
        ib_by_source_id=ib_by_source_id,
        ib_by_speaker=ib_by_speaker,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    if pretty_output:
        serialized = json.dumps(dataset, ensure_ascii=False, indent=2) + "\n"
    else:
        serialized = json.dumps(dataset, ensure_ascii=False, separators=(",", ":"))
    output_path.write_text(serialized, encoding="utf-8")
    write_unmatched_log(warnings, unmatched_log_path)

    logger.info(
        "Done! Exported %d debaters across %d tournaments to %s "
        "(live HTTP requests: %d, cache hits: %d, warnings: %d).",
        dataset["total_debaters"],
        len(all_tournaments),
        output_path,
        client.live_requests,
        client.cache_hits,
        len(warnings),
    )

    if print_audit and motions_by_hash:
        report = format_audit_report(dataset, all_tournaments, motions_by_hash, motion_tags)
        print(report)

    return dataset


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Offline debate statistics scraper, 14-topic motion tagger & FIFA-style rating generator."
    )
    parser.add_argument(
        "--sources",
        type=Path,
        default=Path("scraper/sources.json"),
        help="Path to sources.json config file.",
    )
    parser.add_argument(
        "--output",
        type=Path,
        default=Path("data/debaters.json"),
        help="Output JSON file path.",
    )
    parser.add_argument(
        "--motion-tags",
        type=Path,
        default=Path("data/motion_tags.json"),
        help="Persistent motion tags cache file path (default: data/motion_tags.json).",
    )
    parser.add_argument(
        "--unmatched-log",
        type=Path,
        default=Path("scraper/unmatched.log"),
        help="Path to write entity-resolution & unlinked-motion log.",
    )
    parser.add_argument(
        "--cache-dir",
        type=Path,
        default=Path("scraper/.cache"),
        help="Directory for persistent HTTP response cache.",
    )
    parser.add_argument(
        "--fast",
        action="store_true",
        help="Skip extra position-fetching requests (speaker tabs only).",
    )
    parser.add_argument(
        "--greybox-seasons",
        type=str,
        default=None,
        help="Override Greybox seasons (e.g. 'all', 'latest:3', or '2025/2026,2026/2027').",
    )
    parser.add_argument(
        "--no-cache",
        action="store_true",
        help="Bypass disk cache and fetch fresh pages.",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=0.2,
        help="Polite delay in seconds between live Tabbycat HTTP requests (default: 0.2).",
    )
    parser.add_argument(
        "--greybox-delay",
        type=float,
        default=5.0,
        help="Polite delay in seconds between live Greybox HTTP requests (default: 5.0).",
    )
    parser.add_argument(
        "--export-untagged",
        nargs="?",
        const=Path("data/untagged_motions.json"),
        default=None,
        type=Path,
        help="Export untagged motions to JSON for offline inspection/tagging (default: data/untagged_motions.json).",
    )
    parser.add_argument(
        "--import-tags",
        type=Path,
        default=None,
        help="Validate and merge offline-tagged motion JSON into data/motion_tags.json.",
    )
    parser.add_argument(
        "--force-retag",
        action="store_true",
        help="Re-tag motions even if already cached in data/motion_tags.json.",
    )
    parser.add_argument(
        "--skip-tagging",
        action="store_true",
        help="Skip Gemini API tagging and use existing data/motion_tags.json cache only.",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=f"Number of motions per Gemini API batch request (default: {DEFAULT_BATCH_SIZE}).",
    )
    parser.add_argument(
        "--pretty",
        action="store_true",
        help="Pretty-print data/debaters.json with indent=2 instead of compact minified JSON.",
    )
    parser.add_argument(
        "--no-audit",
        action="store_true",
        help="Suppress printing the motion taxonomy audit report.",
    )
    parser.add_argument(
        "--verbose",
        action="store_true",
        help="Enable debug logging.",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    run_pipeline(
        sources_path=args.sources,
        output_path=args.output,
        motion_tags_path=args.motion_tags,
        unmatched_log_path=args.unmatched_log,
        cache_dir=args.cache_dir,
        use_cache=not args.no_cache,
        fetch_positions=not args.fast,
        greybox_seasons=args.greybox_seasons,
        delay=args.delay,
        greybox_delay=args.greybox_delay,
        export_untagged_path=args.export_untagged,
        import_tags_path=args.import_tags,
        force_retag=args.force_retag,
        skip_tagging=args.skip_tagging,
        batch_size=args.batch_size,
        print_audit=not args.no_audit,
        pretty_output=args.pretty,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
