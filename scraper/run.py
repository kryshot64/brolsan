"""CLI entrypoint for the offline debate scraper, 14-topic motion tagger, and rating pipeline."""

from __future__ import annotations

import argparse
import json
import logging
import sys
from collections import Counter
from datetime import datetime
from pathlib import Path
from typing import Any, Dict, List, Optional
from urllib.parse import urlparse

from scraper.archive import (
    DEFAULT_ARCHIVE_PATH,
    build_archive_payload,
    deserialize_greybox_tournament,
    deserialize_tabbycat_tournament,
    load_archive_snapshot,
    purge_speaker_from_archive,
    save_archive_snapshot,
    tabbycat_archive_key,
    validate_and_commit_output,
    validate_and_commit_speeches,
)
from scraper.greybox import GreyboxScrapeResult, scrape_greybox, scrape_greybox_incremental
from scraper.http_client import CachedHttpClient
from scraper.merge import (
    apply_weekly_rank_deltas,
    build_debaters_dataset,
    collect_greybox_matched_motion_hashes,
    load_opt_out_rules,
    write_unmatched_log,
)
from scraper.models import MotionRecord, TournamentData
from scraper.motions import export_untagged_motions, load_motion_tags_cache, save_motion_tags_cache
from scraper.scoring import MIN_TOPIC_EFFECTIVE_WEIGHT, MIN_TOPIC_SPEECHES
from scraper.tabbycat import scrape_tabbycat_tournament
from scraper.tagger import (
    DEFAULT_BATCH_SIZE,
    TOPIC_LABELS,
    apply_motion_tag_overrides,
    format_retag_sample_report,
    import_motion_tags,
    load_motion_tag_overrides,
    retag_sample,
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
    audit_meta: Optional[Dict[str, Any]] = None,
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

    if audit_meta:
        lines.append("\nPhase 2.5a Pipeline & Export Summary:")
        lines.append(f"  Exported Greybox debaters:        {total_debaters}")
        lines.append(
            f"  Pre-window (pre-2010) excluded:   {audit_meta.get('pre_window_excluded_speakers', 0)}"
        )
        lines.append(
            f"  Non-Greybox Tabbycat excluded:    {audit_meta.get('excluded_non_greybox_speakers', 0)}"
        )
        lines.append(
            f"  Opt-out excluded:                 {audit_meta.get('excluded_opt_out_speakers', 0)}"
        )
        lines.append(
            f"  unmatched.log warnings total:     {audit_meta.get('unmatched_warnings_total', 0)} "
            f"(collisions: {audit_meta.get('collision_warnings', 0)})"
        )
        lines.append(
            f"  Motions tagged/cached/skipped:    "
            f"newly_tagged={audit_meta.get('motions_newly_tagged', 0)}, "
            f"cache_hits={audit_meta.get('motions_cache_hits', 0)}, "
            f"skipped_non_greybox={audit_meta.get('motions_skipped_non_greybox', 0)}"
        )
        if audit_meta.get("ib_reconciliation_note"):
            lines.append(f"  IB reconciliation:                {audit_meta['ib_reconciliation_note']}")
        if "debaters_json_bytes" in audit_meta:
            deb_mb = audit_meta["debaters_json_bytes"] / (1024 * 1024)
            tag_kb = audit_meta.get("motion_tags_json_bytes", 0) / 1024
            sp_mb = audit_meta.get("speeches_json_bytes", 0) / (1024 * 1024)
            lines.append(
                f"  File sizes:                       "
                f"data/debaters.json={audit_meta['debaters_json_bytes']:,} B ({deb_mb:.2f} MB), "
                f"data/speeches.json={audit_meta.get('speeches_json_bytes', 0):,} B ({sp_mb:.2f} MB), "
                f"data/motion_tags.json={audit_meta.get('motion_tags_json_bytes', 0):,} B ({tag_kb:.1f} KB)"
            )

    lines.append("=================================================")
    return "\n".join(lines)


def run_pipeline(
    *,
    sources_path: Path = Path("scraper/sources.json"),
    output_path: Path = Path("data/debaters.json"),
    speeches_output_path: Optional[Path] = None,
    motion_tags_path: Path = Path("data/motion_tags.json"),
    unmatched_log_path: Path = Path("scraper/unmatched.log"),
    cache_dir: Path = Path("scraper/.cache"),
    archive_path: Path = DEFAULT_ARCHIVE_PATH,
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
    greybox_only: bool = True,
    tag_all_motions: bool = True,
    incremental: bool = False,
    rebuild_from_archive: bool = False,
    build_archive: bool = False,
    dry_run: bool = False,
    allow_shrink: bool = False,
    summary_json_path: Optional[Path] = None,
    cname_path: Optional[Path] = Path("CNAME"),
    opt_out_txt_path: Path = Path("scraper/opt_out.txt"),
    opt_out_json_path: Path = Path("scraper/opt_out.json"),
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Execute offline pipeline (full, --incremental, or 0-HTTP --rebuild-from-archive) with circuit-breaker safety."""
    sources = load_sources(sources_path)
    name_disambiguation = sources.get("name_disambiguation") or {}
    if speeches_output_path is None:
        speeches_output_path = output_path.with_name("speeches.json")

    archive: Optional[Dict[str, Any]] = None
    existing_baseline: Optional[Dict[str, Any]] = None
    if incremental or rebuild_from_archive:
        archive = load_archive_snapshot(archive_path)
        if archive is None:
            flag_name = "--rebuild-from-archive" if rebuild_from_archive else "--incremental"
            raise FileNotFoundError(
                f"{flag_name} requires an existing archive snapshot at {archive_path}. "
                "Generate one locally first with --build-archive."
            )
        existing_baseline = archive.get("weekly_rank_baseline")
    elif archive_path.is_file():
        existing_archive = load_archive_snapshot(archive_path)
        if isinstance(existing_archive, dict):
            existing_baseline = existing_archive.get("weekly_rank_baseline")

    greybox_cfg = sources.get("greybox", {})
    gb_host = (urlparse(str(greybox_cfg.get("base_url", "https://statistiky.debatovani.cz/"))).hostname or "").lower()
    host_delays = {gb_host: greybox_delay} if gb_host else {}

    client = (
        None
        if rebuild_from_archive
        else CachedHttpClient(
            cache_dir=cache_dir,
            use_cache=use_cache and not incremental,
            delay=delay,
            host_delays=host_delays,
        )
    )

    all_tournaments: List[TournamentData] = []
    sources_summary: List[Dict[str, Any]] = []
    extra_positions: Dict[str, Dict[str, int]] = {}
    extra_positions_by_source_id: Dict[str, Dict[str, int]] = {}
    ib_by_source_id: Dict[str, float] = {}
    ib_by_speaker: Dict[str, float] = {}
    gb_res = GreyboxScrapeResult()
    tabbycat_keyed_tournaments: List[tuple[str, TournamentData]] = []

    # 1. Czech Debate League (Greybox)
    if greybox_cfg.get("enabled", True):
        if rebuild_from_archive and archive is not None:
            gb_tournaments = [
                deserialize_greybox_tournament(tid, obj)
                for tid, obj in sorted((archive.get("greybox_tournaments") or {}).items())
            ]
            gb_res.tournaments = gb_tournaments
            gb_res.positions_by_source_id = {
                str(cid): dict(pos_map)
                for cid, pos_map in (archive.get("greybox_positions_by_source_id") or {}).items()
                if isinstance(pos_map, dict)
            }
            ib_acc: Dict[str, float] = {}
            for season_map in (archive.get("greybox_ib_by_season") or {}).values():
                for cid, val in (season_map or {}).items():
                    if isinstance(val, list):
                        amt = float(val[1] if len(val) > 1 else val[0])
                    elif isinstance(val, dict):
                        amt = float(val.get("ib", 0.0))
                    else:
                        amt = float(val)
                    ib_acc[str(cid)] = ib_acc.get(str(cid), 0.0) + amt
            gb_res.ib_by_source_id = ib_acc
        elif incremental and archive is not None:
            gb_res = scrape_greybox_incremental(
                client,
                greybox_cfg,
                archive,
                fetch_positions=fetch_positions,
                refresh_active_season=not use_cache or incremental,
            )
        else:
            gb_res = scrape_greybox(
                client,
                greybox_cfg,
                seasons_override=greybox_seasons,
                fetch_positions=fetch_positions,
            )
        all_tournaments.extend(gb_res.tournaments)
        extra_positions.update(gb_res.positions_by_speaker)
        extra_positions_by_source_id.update(gb_res.positions_by_source_id)
        ib_by_source_id.update(gb_res.ib_by_source_id)
        ib_by_speaker.update(gb_res.ib_by_speaker)
        sources_summary.append(
            {
                "name": greybox_cfg.get("name", "Czech Debate League (Greybox)"),
                "format": str(greybox_cfg.get("format", "KP")).upper(),
                "tournaments": sum(1 for t in gb_res.tournaments if not t.is_klubovka_bucket),
            }
        )

    # 2. Configurable Tabbycat tournaments (archive-backed in --incremental / --rebuild-from-archive)
    archived_tabs = (archive.get("tabbycat_tournaments") or {}) if archive is not None else {}
    tabbycat_refreshed_live = 0
    tabbycat_from_archive = 0
    tabbycat_fallback_archive = 0

    for tab_cfg in sources.get("tabbycat", []):
        tab_key = tabbycat_archive_key(tab_cfg)
        archived_obj = archived_tabs.get(tab_key)
        wants_live_refresh = bool(tab_cfg.get("refresh_weekly", False))
        tournament: Optional[TournamentData] = None

        if rebuild_from_archive:
            if archived_obj is not None:
                tournament = deserialize_tabbycat_tournament(
                    archived_obj,
                    special_event_overlay=tab_cfg.get("special_event"),
                )
                tabbycat_from_archive += 1
        elif incremental and archived_obj is not None and not wants_live_refresh:
            # Reuse archived pre-scored tournament & overlay live special_event from sources.json
            tournament = deserialize_tabbycat_tournament(
                archived_obj,
                special_event_overlay=tab_cfg.get("special_event"),
            )
            tabbycat_from_archive += 1
        else:
            tournament = scrape_tabbycat_tournament(
                client,
                tab_cfg,
                fetch_positions=fetch_positions,
            )
            if tournament is not None:
                tabbycat_refreshed_live += 1
            elif incremental and archived_obj is not None:
                logger.warning(
                    "Live refresh failed for '%s' — falling back cleanly to archived snapshot copy.",
                    tab_cfg.get("name", tab_key),
                )
                tournament = deserialize_tabbycat_tournament(
                    archived_obj,
                    special_event_overlay=tab_cfg.get("special_event"),
                )
                tabbycat_fallback_archive += 1

        if tournament is not None:
            all_tournaments.append(tournament)
            tabbycat_keyed_tournaments.append((tab_key, tournament))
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

    # 3. Collect unique motions across tournaments (skip unscored-only klubovka motions from LLM tagging)
    all_motions_by_hash: Dict[str, MotionRecord] = {}
    for t in all_tournaments:
        scored_kb_hashes = (
            {sp.motion_id for sp in t.speeches if sp.score is not None and sp.motion_id}
            if t.is_klubovka_bucket
            else None
        )
        for m_hash, m_rec in t.motions.items():
            if scored_kb_hashes is not None and m_hash not in scored_kb_hashes:
                continue
            if m_hash not in all_motions_by_hash:
                all_motions_by_hash[m_hash] = MotionRecord(
                    motion_hash=m_rec.motion_hash,
                    motion_text=m_rec.motion_text,
                    infoslide=m_rec.infoslide,
                    sources=list(m_rec.sources),
                )
            else:
                existing = all_motions_by_hash[m_hash]
                for src in m_rec.sources:
                    if src not in existing.sources:
                        existing.sources.append(src)
                if not existing.infoslide and m_rec.infoslide:
                    existing.infoslide = m_rec.infoslide

    if not tag_all_motions and greybox_only and greybox_cfg.get("enabled", True):
        matched_hashes, skipped_tabbycat_hashes = collect_greybox_matched_motion_hashes(
            all_tournaments,
            name_disambiguation=name_disambiguation,
        )
        motions_by_hash = {h: m for h, m in all_motions_by_hash.items() if h in matched_hashes}
        skipped_non_greybox_motions = len(skipped_tabbycat_hashes)
        if skipped_non_greybox_motions:
            logger.info(
                "Skipping %d Tabbycat motion(s) with zero Greybox-matched speeches from Gemini tagging.",
                skipped_non_greybox_motions,
            )
    else:
        motions_by_hash = all_motions_by_hash
        skipped_non_greybox_motions = 0

    # 4. Motion tagging / cache (persist_cache=False on --dry-run so dry runs are 100% side-effect free)
    pre_existing_tags = load_motion_tags_cache(motion_tags_path)
    motions_cache_hits = sum(1 for h in motions_by_hash if h in pre_existing_tags)
    tagging_status_info: Dict[str, Any] = {"status": "skipped", "untagged_remaining": 0}

    if import_tags_path is not None:
        if dry_run:
            motion_tags = pre_existing_tags
        else:
            motion_tags = import_motion_tags(
                import_tags_path,
                cache_path=motion_tags_path,
                motions_by_hash=motions_by_hash,
            )
        tagging_status_info["status"] = "imported"
    elif export_untagged_path is not None:
        motion_tags = pre_existing_tags
        if not dry_run:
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
        tagging_status_info["status"] = "exported_untagged"
    elif skip_tagging:
        motion_tags = dict(pre_existing_tags)
        overrides = load_motion_tag_overrides()
        if overrides:
            apply_motion_tag_overrides(motion_tags, overrides, motions_by_hash)
            if not dry_run:
                save_motion_tags_cache(motion_tags_path, motion_tags)
        tagging_status_info["status"] = "skipped_flag"
        tagging_status_info["untagged_remaining"] = sum(1 for h in motions_by_hash if h not in motion_tags)
        logger.info("Skipping LLM tagging (--skip-tagging); using %d cached/pinned motion tags.", len(motion_tags))
    else:
        motion_tags = tag_motions(
            motions_by_hash.values(),
            cache_path=motion_tags_path,
            force_retag=force_retag,
            batch_size=batch_size,
            persist_cache=not dry_run,
            status_out=tagging_status_info,
        )

    motions_newly_tagged = sum(
        1 for h in motions_by_hash if h in motion_tags and h not in pre_existing_tags
    )

    # 5. Merge, score, compute v2.0 topic suits, synergies/rivals, speeches.json, opt-out & greybox_only export
    opt_out_cids, opt_out_names = load_opt_out_rules(
        txt_path=opt_out_txt_path,
        json_path=opt_out_json_path,
    )
    speeches_dataset: Dict[str, Any] = {}
    dataset, warnings = build_debaters_dataset(
        all_tournaments,
        extra_positions=extra_positions,
        extra_positions_by_source_id=extra_positions_by_source_id,
        motion_tags=motion_tags,
        sources_summary=sources_summary,
        opt_out_ids=opt_out_names,
        opt_out_clovek_ids=opt_out_cids,
        ib_by_source_id=ib_by_source_id,
        ib_by_speaker=ib_by_speaker,
        greybox_only=greybox_only,
        name_disambiguation=name_disambiguation,
        manual_special_events=sources.get("manual_special_events"),
        pending_special_events=sources.get("pending_special_events"),
        speeches_out=speeches_dataset,
    )

    internal_audit = dataset.pop("_audit", {})

    prev_dataset: Optional[Dict[str, Any]] = None
    if output_path.is_file():
        try:
            loaded_prev = json.loads(output_path.read_text(encoding="utf-8"))
            if isinstance(loaded_prev, dict):
                prev_dataset = loaded_prev
        except Exception:
            prev_dataset = None

    # Apply Wednesday-anchored weekly rank baseline (Europe/Prague Wed 00:00)
    active_baseline, _rolled_over = apply_weekly_rank_deltas(
        dataset,
        existing_baseline=existing_baseline,
        previous_dataset=prev_dataset,
        now_utc=now_utc,
    )

    # Preserve existing generated_at (and quiet-Wednesday baseline) when semantic dataset content is unchanged
    debaters_semantically_changed = True
    if prev_dataset is not None:
        prev_cmp = {k: v for k, v in prev_dataset.items() if k != "generated_at"}
        curr_cmp = {k: v for k, v in dataset.items() if k != "generated_at"}
        if prev_cmp == curr_cmp and isinstance(prev_dataset.get("generated_at"), str):
            dataset["generated_at"] = prev_dataset["generated_at"]
            debaters_semantically_changed = False

    speeches_semantically_changed = True
    if speeches_output_path.is_file():
        try:
            prev_speeches = json.loads(speeches_output_path.read_text(encoding="utf-8"))
            prev_sp_cmp = {k: v for k, v in prev_speeches.items() if k != "generated_at"}
            curr_sp_cmp = {k: v for k, v in speeches_dataset.items() if k != "generated_at"}
            if prev_sp_cmp == curr_sp_cmp and isinstance(prev_speeches.get("generated_at"), str):
                speeches_dataset["generated_at"] = prev_speeches["generated_at"]
                speeches_semantically_changed = False
        except Exception:
            pass
    if not debaters_semantically_changed and not speeches_semantically_changed:
        data_semantically_changed = False
        # Quiet-Wednesday guard: avoid creating empty archive rollover commits when nothing changed
        # and the previous week already had zero rank_deltas.
        baseline_to_save = existing_baseline if existing_baseline is not None else active_baseline
    else:
        data_semantically_changed = True
        speeches_dataset["generated_at"] = dataset["generated_at"]
        baseline_to_save = active_baseline

    # 6. Circuit breaker & atomic write (pre-validate speeches.json before committing debaters.json!)
    exported_slugs = {str(d["id"]) for d in dataset.get("debaters") or () if d.get("id")}
    validate_and_commit_speeches(
        speeches_dataset,
        speeches_output_path,
        expected_slugs=exported_slugs,
        pretty_output=pretty_output,
        allow_shrink=allow_shrink,
        dry_run=True,
    )
    cb_result = validate_and_commit_output(
        dataset,
        output_path,
        pretty_output=pretty_output,
        allow_shrink=allow_shrink,
        dry_run=dry_run,
        cname_path=cname_path,
    )
    sp_cb_result = validate_and_commit_speeches(
        speeches_dataset,
        speeches_output_path,
        expected_slugs=exported_slugs,
        pretty_output=pretty_output,
        allow_shrink=allow_shrink,
        dry_run=dry_run,
    )

    if not dry_run:
        write_unmatched_log(warnings, unmatched_log_path)

    # 7. Save deterministic archive snapshot after circuit breaker passes (skipped on --dry-run)
    archive_bytes = 0
    if not dry_run and (build_archive or incremental):
        archive_payload = build_archive_payload(
            greybox_tournaments=gb_res.tournaments,
            greybox_positions_by_source_id=gb_res.positions_by_source_id,
            greybox_ib_by_season=gb_res.ib_by_season,
            tabbycat_entries=tabbycat_keyed_tournaments,
            name_disambiguation=name_disambiguation,
            weekly_rank_baseline=baseline_to_save,
        )
        archive_bytes = save_archive_snapshot(archive_payload, archive_path)
        logger.info(
            "Saved deterministic archive snapshot to %s (%s bytes).",
            archive_path,
            f"{archive_bytes:,}",
        )

    debaters_bytes = cb_result["bytes"]
    speeches_bytes = sp_cb_result["bytes"]
    tags_bytes = motion_tags_path.stat().st_size if motion_tags_path.is_file() else 0

    logger.info(
        "Done! %s %d debaters across %d tournaments (%s) "
        "(live HTTP requests: %d, cache hits: %d, warnings: %d).",
        "Validated (dry-run)" if dry_run else "Exported",
        dataset["total_debaters"],
        len(all_tournaments),
        output_path,
        client.live_requests if client is not None else 0,
        client.cache_hits if client is not None else 0,
        len(warnings),
    )

    audit_meta = {
        "mode": "rebuild_from_archive" if rebuild_from_archive else ("incremental" if incremental else "full"),
        "dry_run": dry_run,
        "data_changed": data_semantically_changed,
        "active_season_label": gb_res.active_season_label,
        "greybox_new_or_updated_tournaments": gb_res.new_or_updated_tournaments,
        "tabbycat_from_archive": tabbycat_from_archive,
        "tabbycat_refreshed_live": tabbycat_refreshed_live,
        "tabbycat_fallback_archive": tabbycat_fallback_archive,
        "pre_window_excluded_speakers": gb_res.pre_window_excluded_speakers,
        "excluded_non_greybox_speakers": internal_audit.get("excluded_non_greybox_speakers", 0),
        "excluded_opt_out_speakers": internal_audit.get("excluded_opt_out_speakers", 0),
        "collision_warnings": internal_audit.get("collision_warnings", 0),
        "unmatched_warnings_total": len(warnings),
        "motions_newly_tagged": motions_newly_tagged,
        "motions_cache_hits": motions_cache_hits,
        "motions_skipped_non_greybox": skipped_non_greybox_motions,
        "tagging_status": tagging_status_info.get("status", "unknown"),
        "tagging_untagged_remaining": tagging_status_info.get("untagged_remaining", 0),
        "ib_reconciliation_note": gb_res.ib_reconciliation_note,
        "debaters_json_bytes": debaters_bytes,
        "speeches_json_bytes": speeches_bytes,
        "motion_tags_json_bytes": tags_bytes,
        "archive_bytes": archive_bytes,
        "weekly_rank_week_id": baseline_to_save.get("week_id") if isinstance(baseline_to_save, dict) else None,
        "circuit_breaker": cb_result,
        "speeches_circuit_breaker": sp_cb_result,
    }

    if summary_json_path is not None:
        summary_json_path.parent.mkdir(parents=True, exist_ok=True)
        summary_json_path.write_text(
            json.dumps(audit_meta, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    if print_audit and motions_by_hash:
        report = format_audit_report(
            dataset,
            all_tournaments,
            motions_by_hash,
            motion_tags,
            audit_meta=audit_meta,
        )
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
        "--speeches-output",
        type=Path,
        default=None,
        help="Output path for compact per-debater speeches JSON (default: <output_dir>/speeches.json).",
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
        "--include-non-greybox",
        action="store_true",
        help="Include international Tabbycat speakers without Greybox debates in data/debaters.json.",
    )
    parser.add_argument(
        "--greybox-motions-only",
        action="store_true",
        help="Skip tagging Tabbycat motions that have zero Greybox-matched speeches (default: tag all debated motions).",
    )
    parser.add_argument(
        "--incremental",
        action="store_true",
        help="Stateless CI incremental mode: load historical archive, refresh active Greybox season & unarchived Tabbycat tabs only.",
    )
    parser.add_argument(
        "--rebuild-from-archive",
        action="store_true",
        help="Strictly offline rebuild of debaters.json & speeches.json from archive_snapshot.json.gz (0 scraping HTTP requests).",
    )
    parser.add_argument(
        "--retag-sample",
        type=int,
        default=None,
        metavar="N",
        help="Strict dry-run A/B test: retag N stratified cached motions and print side-by-side diffs without modifying motion_tags.json.",
    )
    parser.add_argument(
        "--sample-hashes",
        type=str,
        default=None,
        help="Comma-separated motion hashes (or unique prefixes) to force into --retag-sample.",
    )
    parser.add_argument(
        "--build-archive",
        action="store_true",
        help="Write/refresh the deterministic historical archive snapshot after a full run.",
    )
    parser.add_argument(
        "--archive-path",
        type=Path,
        default=DEFAULT_ARCHIVE_PATH,
        help=f"Path to historical archive snapshot (default: {DEFAULT_ARCHIVE_PATH}).",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="Validate scrape, tagging, and circuit breaker without writing debaters.json, motion_tags.json, or archive.",
    )
    parser.add_argument(
        "--allow-shrink",
        action="store_true",
        help="Override circuit-breaker shrink protection (e.g. after intentional bulk opt-out).",
    )
    parser.add_argument(
        "--summary-json",
        type=Path,
        default=None,
        help="Write structured run summary metrics to JSON (used by GitHub Actions Job Summary).",
    )
    parser.add_argument(
        "--purge-archive-speaker",
        type=str,
        default=None,
        help="GDPR purge helper: permanently scrub 'clovek_id:<id>' or a speaker name from archive_snapshot and exit.",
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
    if args.retag_sample is not None:
        hashes = (
            [h.strip() for h in args.sample_hashes.split(",") if h.strip()]
            if args.sample_hashes
            else None
        )
        report = retag_sample(
            args.retag_sample,
            cache_path=args.motion_tags,
            sample_hashes=hashes,
            batch_size=args.batch_size,
        )
        print(format_retag_sample_report(report))
        return 0

    if args.purge_archive_speaker:
        archive = load_archive_snapshot(args.archive_path)
        if archive is None:
            logger.error("Archive not found at %s", args.archive_path)
            return 1
        target = args.purge_archive_speaker.strip()
        if target.lower().startswith("clovek_id:"):
            removed = purge_speaker_from_archive(archive, clovek_id=target.split(":", 1)[1].strip())
        else:
            removed = purge_speaker_from_archive(archive, speaker_name=target)
        if not args.dry_run:
            save_archive_snapshot(archive, args.archive_path)
        logger.info(
            "Purged %d record(s) matching '%s' from %s%s.",
            removed,
            target,
            args.archive_path,
            " (dry-run, not saved)" if args.dry_run else "",
        )
        return 0

    run_pipeline(
        sources_path=args.sources,
        output_path=args.output,
        speeches_output_path=args.speeches_output,
        motion_tags_path=args.motion_tags,
        unmatched_log_path=args.unmatched_log,
        cache_dir=args.cache_dir,
        archive_path=args.archive_path,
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
        greybox_only=not args.include_non_greybox,
        tag_all_motions=not args.greybox_motions_only,
        incremental=args.incremental,
        rebuild_from_archive=args.rebuild_from_archive,
        build_archive=args.build_archive,
        dry_run=args.dry_run,
        allow_shrink=args.allow_shrink,
        summary_json_path=args.summary_json,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
