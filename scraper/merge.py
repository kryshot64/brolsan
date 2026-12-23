"""Cross-source entity resolution, rating & topic suit assembly, and unmatched.log generation."""

from __future__ import annotations

import json
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple

from scraper.models import SpeakerTournamentResult, SpeechRecord, TournamentData, VALID_FORMATS
from scraper.normalize import (
    detect_ambiguities,
    is_placeholder_speaker,
    normalize_name,
    pick_best_display_name,
    slugify_name,
)
from scraper.scoring import (
    compute_debater_ratings,
    compute_debater_topic_suits,
    compute_ib_tier,
    compute_tournament_z_scores,
)


def load_opt_out_keys(opt_out_path: Path = Path("scraper/opt_out.json")) -> Set[str]:
    """Load opted-out debater slug IDs and normalized names so removed profiles are never re-added."""
    if not opt_out_path.is_file():
        return set()
    try:
        data = json.loads(opt_out_path.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return set()
    if not isinstance(data, dict):
        return set()
    keys: Set[str] = set()
    for raw_id in data.get("excluded_ids", []) or []:
        if isinstance(raw_id, str) and raw_id.strip():
            keys.add(slugify_name(raw_id))
    for raw_name in data.get("excluded_names", []) or []:
        if isinstance(raw_name, str) and raw_name.strip():
            keys.add(slugify_name(raw_name))
    return keys


def build_debaters_dataset(
    tournaments: Sequence[TournamentData],
    extra_positions: Optional[Dict[str, Dict[str, int]]] = None,
    *,
    motion_tags: Optional[Mapping[str, Mapping[str, Any]]] = None,
    sources_summary: Optional[List[Dict[str, Any]]] = None,
    opt_out_ids: Optional[Iterable[str]] = None,
    ib_by_source_id: Optional[Mapping[str, float]] = None,
    ib_by_speaker: Optional[Mapping[str, float]] = None,
) -> Tuple[Dict[str, Any], List[str]]:
    """Score tournaments, resolve speakers across sources, compute topic suits, and produce JSON payload."""
    # 1. Compute per-tournament speaker & speech-level z-scores across the full field of each tournament
    for tournament in tournaments:
        compute_tournament_z_scores(tournament)

    # 2. Group speaker performances, individual speeches, positions, and special events by normalized name
    results_by_key: Dict[str, List[SpeakerTournamentResult]] = defaultdict(list)
    speeches_by_key: Dict[str, List[SpeechRecord]] = defaultdict(list)
    raw_names_by_key: Dict[str, Set[str]] = defaultdict(set)
    sources_by_key: Dict[str, Set[str]] = defaultdict(set)
    source_ids_by_key: Dict[str, Set[str]] = defaultdict(set)
    positions_by_key: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    wsdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)
    eurosdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)
    unlinked_motion_warnings: List[str] = []

    placeholder_warnings: List[str] = []

    for tournament in tournaments:
        unlinked_motion_warnings.extend(tournament.unlinked_motion_warnings)
        edition_key = (normalize_name(tournament.name), (tournament.date or "").strip())

        for r in tournament.results:
            key = normalize_name(r.speaker_name)
            if not key:
                continue
            if is_placeholder_speaker(r.speaker_name):
                placeholder_warnings.append(
                    f"[PLACEHOLDER_SKIPPED] '{r.speaker_name.strip()}' in '{tournament.name}' — "
                    "anonymous/swing placeholder excluded from debaters.json."
                )
                continue
            results_by_key[key].append(r)
            raw_names_by_key[key].add(r.speaker_name.strip())
            sources_by_key[key].add(r.source or tournament.source)
            if r.source_speaker_id:
                source_ids_by_key[key].add(str(r.source_speaker_id))
            if r.speeches > 0 or r.reply_speeches > 0:
                if tournament.special_event == "wsdc":
                    wsdc_editions_by_key[key].add(edition_key)
                elif tournament.special_event == "eurosdc":
                    eurosdc_editions_by_key[key].add(edition_key)

        for sp in tournament.speeches:
            key = normalize_name(sp.speaker_name)
            if not key or key not in results_by_key:
                continue
            speeches_by_key[key].append(sp)

        for raw_speaker, pos_counts in tournament.positions.items():
            key = normalize_name(raw_speaker)
            if not key or key not in results_by_key:
                continue
            for pos, cnt in pos_counts.items():
                if cnt > 0:
                    positions_by_key[key][pos] += cnt

    if extra_positions:
        for raw_speaker, pos_counts in extra_positions.items():
            key = normalize_name(raw_speaker)
            if not key or key not in results_by_key:
                continue
            for pos, cnt in pos_counts.items():
                if cnt > 0:
                    positions_by_key[key][pos] += cnt

    # Build normalized fallback IB lookup by name (source_speaker_id match takes precedence)
    norm_ib_by_key: Dict[str, float] = {}
    if ib_by_speaker:
        for raw_speaker, ib_val in ib_by_speaker.items():
            key = normalize_name(raw_speaker)
            if not key:
                continue
            if key not in norm_ib_by_key or ib_val > norm_ib_by_key[key]:
                norm_ib_by_key[key] = float(ib_val)

    # 3. Detect ambiguous or partial matches across all resolved keys + include unlinked/placeholder logs
    ambiguity_warnings = detect_ambiguities(raw_names_by_key, sources_by_key)
    ambiguity_warnings.extend(sorted(set(placeholder_warnings)))
    ambiguity_warnings.extend(sorted(set(unlinked_motion_warnings)))

    # 4. Assemble debater profiles (excluding opted-out profiles)
    debaters: List[Dict[str, Any]] = []
    used_slugs: Set[str] = set()
    tags_map = motion_tags or {}
    excluded_slugs: Set[str] = {slugify_name(x) for x in (opt_out_ids or ()) if x}
    id_ib_map = ib_by_source_id or {}

    for key in sorted(results_by_key):
        base_slug = slugify_name(key)
        if base_slug in excluded_slugs:
            continue
        spk_results = results_by_key[key]
        display_name = pick_best_display_name(raw_names_by_key[key])
        slug = base_slug
        suffix = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{suffix}"
            suffix += 1
        used_slugs.add(slug)

        overall_rating, format_ratings, stats = compute_debater_ratings(spk_results)
        formats = [fmt for fmt in VALID_FORMATS if fmt in stats]

        topic_stats, strong_suits, weak_suits = compute_debater_topic_suits(
            speeches_by_key.get(key, ()),
            tags_map,
        )

        sorted_tournaments = sorted(
            spk_results,
            key=lambda r: (r.date or "", r.tournament_name),
            reverse=True,
        )
        recent_tournaments: List[Dict[str, Any]] = []
        for r in sorted_tournaments:
            entry: Dict[str, Any] = {
                "name": r.tournament_name,
                "format": r.format,
                "date": r.date,
                "avg_score": round(r.avg_score, 2),
                "speeches": r.speeches,
                "rank": r.rank,
                "z_score": round(r.z_score, 3) if r.z_score is not None else 0.0,
            }
            if r.format == "WSDC" and r.reply_speeches > 0 and r.reply_avg_score is not None:
                entry["reply_avg_score"] = round(r.reply_avg_score, 2)
                entry["reply_speeches"] = r.reply_speeches
            recent_tournaments.append(entry)

        pos_dict = dict(sorted(positions_by_key.get(key, {}).items()))
        total_speeches = sum(r.speeches + r.reply_speeches for r in spk_results)

        matched_id_ibs = [
            float(id_ib_map[sid])
            for sid in source_ids_by_key.get(key, ())
            if sid in id_ib_map
        ]
        if matched_id_ibs:
            total_ib: Optional[float] = round(max(matched_id_ibs), 3)
        elif key in norm_ib_by_key:
            total_ib = round(norm_ib_by_key[key], 3)
        else:
            total_ib = None

        ib_tier = compute_ib_tier(total_ib)
        wsdc_count = len(wsdc_editions_by_key.get(key, ()))
        eurosdc_count = len(eurosdc_editions_by_key.get(key, ()))

        debaters.append(
            {
                "id": slug,
                "display_name": display_name,
                "overall_rating": overall_rating,
                "format_ratings": format_ratings,
                "formats": formats,
                "wsdc_count": wsdc_count,
                "eurosdc_count": eurosdc_count,
                "total_ib": total_ib,
                "ib_tier": ib_tier,
                "stats": stats,
                "positions_spoken": pos_dict,
                "topic_stats": topic_stats,
                "strong_suits": strong_suits,
                "weak_suits": weak_suits,
                "recent_tournaments": recent_tournaments,
                "_sort_speeches": total_speeches,
            }
        )

    debaters.sort(key=lambda d: (-d["overall_rating"], -d["_sort_speeches"], d["display_name"]))
    for d in debaters:
        del d["_sort_speeches"]

    dataset: Dict[str, Any] = {
        "generated_at": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sources_scraped": sources_summary or [],
        "total_debaters": len(debaters),
        "debaters": debaters,
    }
    return dataset, ambiguity_warnings


def write_unmatched_log(warnings: Sequence[str], log_path: Path) -> None:
    """Write ambiguity, partial-match, and unlinked-motion warnings to scraper/unmatched.log."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    header = [
        f"# Unmatched / Ambiguous Entity Resolution & Motion Linking Log ({datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')})",
        f"# Total warnings: {len(warnings)}",
        "",
    ]
    body = list(warnings) if warnings else ["No ambiguous or unlinked records detected."]
    log_path.write_text("\n".join(header + body) + "\n", encoding="utf-8")
