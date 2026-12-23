"""Cross-source entity resolution, collision guard, greybox_only export, and unmatched.log generation."""

from __future__ import annotations

import json
import re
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

CAREER_OVERLAP_TOLERANCE_YEARS: int = 4
_YEAR_RE = re.compile(r"(19\d{2}|20\d{2})")


def extract_year(date_str: Optional[str]) -> Optional[int]:
    """Extract a 4-digit year (1900-2099) from a date string, or None."""
    if not date_str:
        return None
    match = _YEAR_RE.search(str(date_str))
    return int(match.group(1)) if match else None


def load_opt_out_rules(
    txt_path: Path = Path("scraper/opt_out.txt"),
    json_path: Path = Path("scraper/opt_out.json"),
) -> Tuple[Set[str], Set[str]]:
    """Load opted-out Greybox clovek_ids and normalized names/slugs from opt_out.txt (+ legacy opt_out.json).

    In scraper/opt_out.txt:
      - Blank lines and lines starting with '#' are ignored.
      - 'clovek_id:<id>' excludes that exact Greybox clovek_id.
      - Any other non-comment line excludes matching normalized names and slugs.
    """
    excluded_clovek_ids: Set[str] = set()
    excluded_name_keys: Set[str] = set()

    if txt_path.is_file():
        try:
            for raw_line in txt_path.read_text(encoding="utf-8").splitlines():
                line = raw_line.strip()
                if not line or line.startswith("#"):
                    continue
                if line.lower().startswith("clovek_id:"):
                    cid = line.split(":", 1)[1].strip()
                    if cid:
                        excluded_clovek_ids.add(cid)
                else:
                    norm = normalize_name(line)
                    if norm:
                        excluded_name_keys.add(norm)
                        excluded_name_keys.add(slugify_name(norm))
        except OSError:
            pass

    if json_path.is_file():
        try:
            data = json.loads(json_path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            data = None
        if isinstance(data, dict):
            for raw_id in data.get("excluded_ids", []) or []:
                if isinstance(raw_id, str) and raw_id.strip():
                    val = raw_id.strip()
                    if val.lower().startswith("clovek_id:"):
                        cid = val.split(":", 1)[1].strip()
                        if cid:
                            excluded_clovek_ids.add(cid)
                    else:
                        excluded_name_keys.add(slugify_name(val))
                        norm = normalize_name(val)
                        if norm:
                            excluded_name_keys.add(norm)
            for raw_name in data.get("excluded_names", []) or []:
                if isinstance(raw_name, str) and raw_name.strip():
                    norm = normalize_name(raw_name)
                    if norm:
                        excluded_name_keys.add(norm)
                        excluded_name_keys.add(slugify_name(norm))

    return excluded_clovek_ids, excluded_name_keys


def load_opt_out_keys(opt_out_path: Path = Path("scraper/opt_out.json")) -> Set[str]:
    """Backward-compatible wrapper returning normalized/slug opt-out keys."""
    _cids, name_keys = load_opt_out_rules(
        txt_path=Path("scraper/opt_out.txt"),
        json_path=opt_out_path,
    )
    return name_keys


def _build_greybox_index(
    tournaments: Sequence[TournamentData],
) -> Tuple[
    Dict[str, Set[str]],
    Dict[Tuple[str, ...], Set[str]],
    Dict[str, Tuple[Optional[int], Optional[int]]],
    Dict[str, str],
]:
    """Index canonical Greybox profiles by clovek_id, normalized name, sorted tokens, and career-year span."""
    gb_norm_to_keys: Dict[str, Set[str]] = defaultdict(set)
    gb_sorted_tokens_to_keys: Dict[Tuple[str, ...], Set[str]] = defaultdict(set)
    gb_years_by_key: Dict[str, List[int]] = defaultdict(list)
    gb_sample_name: Dict[str, str] = {}

    for tournament in tournaments:
        if tournament.source != "greybox":
            continue
        t_year = extract_year(tournament.date)
        for r in tournament.results:
            norm = normalize_name(r.speaker_name)
            if not norm or is_placeholder_speaker(r.speaker_name):
                continue
            gb_key = f"gb:{r.source_speaker_id}" if r.source_speaker_id else f"gbname:{norm}"
            gb_norm_to_keys[norm].add(gb_key)
            tokens = tuple(sorted(norm.split()))
            if len(tokens) >= 2:
                gb_sorted_tokens_to_keys[tokens].add(gb_key)
            if gb_key not in gb_sample_name:
                gb_sample_name[gb_key] = r.speaker_name.strip()
            yr = extract_year(r.date) or t_year
            if yr is not None:
                gb_years_by_key[gb_key].append(yr)

        for sp in tournament.speeches:
            norm = normalize_name(sp.speaker_name)
            if not norm:
                continue
            gb_key = f"gb:{sp.source_speaker_id}" if sp.source_speaker_id else f"gbname:{norm}"
            yr = extract_year(sp.date) or t_year
            if yr is not None and gb_key in gb_sample_name:
                gb_years_by_key[gb_key].append(yr)

    gb_span_by_key: Dict[str, Tuple[Optional[int], Optional[int]]] = {}
    for gb_key in gb_sample_name:
        yrs = gb_years_by_key.get(gb_key)
        gb_span_by_key[gb_key] = (min(yrs), max(yrs)) if yrs else (None, None)

    return gb_norm_to_keys, gb_sorted_tokens_to_keys, gb_span_by_key, gb_sample_name


def _resolve_tabbycat_target(
    *,
    speaker_name: str,
    tournament_name: str,
    date_str: Optional[str],
    gb_norm_to_keys: Mapping[str, Set[str]],
    gb_sorted_tokens_to_keys: Mapping[Tuple[str, ...], Set[str]],
    gb_span_by_key: Mapping[str, Tuple[Optional[int], Optional[int]]],
    gb_sample_name: Mapping[str, str],
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
    name_disambiguation: Optional[Mapping[str, str]] = None,
) -> Tuple[str, Optional[str]]:
    """Resolve a Tabbycat speaker to either a safe Greybox profile key or an isolated external key.

    Enforces the Phase 2.5+ historical collision guard:
      - Exact normalized name match first; falls back to exact sorted multi-word token match
        (e.g. 'Bao Long Lý' <-> 'Lý Bao Long') ONLY when no exact match exists and exactly 1
        era-compatible Greybox profile shares the exact sorted token set.
      - If >= 2 Greybox profiles share the match -> check explicit name_disambiguation pin
        (normalized_name -> clovek_id); if unpinned, DO NOT auto-merge and log collision.
      - If Tabbycat year is > tolerance_years outside the Greybox profile's debate span -> DO NOT auto-merge; log collision.
    """
    norm = normalize_name(speaker_name)
    candidates = sorted(gb_norm_to_keys.get(norm, ()))
    if not candidates:
        tokens = tuple(sorted(norm.split()))
        if len(tokens) >= 2:
            candidates = sorted(gb_sorted_tokens_to_keys.get(tokens, ()))
    if not candidates and name_disambiguation:
        pinned_cid = name_disambiguation.get(norm)
        if pinned_cid is not None:
            pinned_key = f"gb:{str(pinned_cid).strip()}"
            if pinned_key in gb_span_by_key:
                candidates = [pinned_key]
    if not candidates:
        return f"ext:{norm}", None

    if len(candidates) > 1:
        pinned_cid = (name_disambiguation or {}).get(norm)
        pinned_key = f"gb:{str(pinned_cid).strip()}" if pinned_cid is not None else None
        if pinned_key and pinned_key in candidates:
            candidates = [pinned_key]
        else:
            cand_desc = ", ".join(
                f"{gb_sample_name.get(c, c)} ({c})" for c in candidates
            )
            warning = (
                f"[COLLISION_DUPLICATE_GREYBOX_NAME] Tabbycat speaker '{speaker_name.strip()}' "
                f"in '{tournament_name}' ({date_str or 'unknown'}) matches {len(candidates)} Greybox profiles "
                f"[{cand_desc}] — skipped auto-merge."
            )
            return f"ext:{norm}", warning

    gb_key = candidates[0]
    tab_year = extract_year(date_str)
    first_yr, last_yr = gb_span_by_key.get(gb_key, (None, None))
    if (
        tab_year is not None
        and first_yr is not None
        and last_yr is not None
        and (tab_year < first_yr - tolerance_years or tab_year > last_yr + tolerance_years)
    ):
        warning = (
            f"[COLLISION_CAREER_SPAN] Tabbycat speaker '{speaker_name.strip()}' "
            f"in '{tournament_name}' ({tab_year}) is >{tolerance_years} years outside Greybox profile "
            f"'{gb_sample_name.get(gb_key, gb_key)}' ({gb_key}, recorded span {first_yr}-{last_yr}) — skipped auto-merge."
        )
        return f"ext:{norm}", warning

    return gb_key, None


def collect_greybox_matched_motion_hashes(
    tournaments: Sequence[TournamentData],
    *,
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
    name_disambiguation: Optional[Mapping[str, str]] = None,
) -> Tuple[Set[str], Set[str]]:
    """Return (matched_motion_hashes, skipped_non_greybox_tabbycat_hashes) before calling the LLM tagger.

    Any Tabbycat motion with zero Greybox-matched speeches is placed in skipped_non_greybox_tabbycat_hashes
    so the Gemini tagger skips unused international rooms.
    """
    gb_norm_to_keys, gb_sorted_tokens_to_keys, gb_span_by_key, gb_sample_name = _build_greybox_index(tournaments)
    norm_disambig = {
        normalize_name(k): str(v).strip()
        for k, v in (name_disambiguation or {}).items()
        if normalize_name(k) and str(v).strip()
    }
    matched_hashes: Set[str] = set()
    all_tabbycat_hashes: Set[str] = set()

    for tournament in tournaments:
        if tournament.source == "greybox":
            for sp in tournament.speeches:
                if sp.motion_id:
                    matched_hashes.add(sp.motion_id)
        else:
            for sp in tournament.speeches:
                if not sp.motion_id:
                    continue
                all_tabbycat_hashes.add(sp.motion_id)
                if is_placeholder_speaker(sp.speaker_name):
                    continue
                target_key, _ = _resolve_tabbycat_target(
                    speaker_name=sp.speaker_name,
                    tournament_name=tournament.name,
                    date_str=sp.date or tournament.date,
                    gb_norm_to_keys=gb_norm_to_keys,
                    gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
                    gb_span_by_key=gb_span_by_key,
                    gb_sample_name=gb_sample_name,
                    tolerance_years=tolerance_years,
                    name_disambiguation=norm_disambig,
                )
                if not target_key.startswith("ext:"):
                    matched_hashes.add(sp.motion_id)

    skipped_tabbycat_hashes = all_tabbycat_hashes - matched_hashes
    return matched_hashes, skipped_tabbycat_hashes


def build_debaters_dataset(
    tournaments: Sequence[TournamentData],
    extra_positions: Optional[Dict[str, Dict[str, int]]] = None,
    *,
    extra_positions_by_source_id: Optional[Mapping[str, Mapping[str, int]]] = None,
    motion_tags: Optional[Mapping[str, Mapping[str, Any]]] = None,
    sources_summary: Optional[List[Dict[str, Any]]] = None,
    opt_out_ids: Optional[Iterable[str]] = None,
    opt_out_clovek_ids: Optional[Iterable[str]] = None,
    ib_by_source_id: Optional[Mapping[str, float]] = None,
    ib_by_speaker: Optional[Mapping[str, float]] = None,
    greybox_only: bool = False,
    career_overlap_tolerance: int = CAREER_OVERLAP_TOLERANCE_YEARS,
    name_disambiguation: Optional[Mapping[str, str]] = None,
    manual_special_events: Optional[Sequence[Mapping[str, Any]]] = None,
) -> Tuple[Dict[str, Any], List[str]]:
    """Score tournaments on full fields, resolve speakers with collision guard, and export debaters JSON."""
    # 1. Compute per-tournament speaker & speech-level z-scores across the FULL field of every tournament
    #    (ALWAYS includes non-Greybox international Tabbycat opponents before any export filtering!)
    #    Archived pre-scored Tabbycat tournaments already carry locked full-field z-scores;
    #    still overlay live tournament.special_event from sources.json onto their results.
    for tournament in tournaments:
        if tournament.pre_scored:
            for r in tournament.results:
                r.special_event = tournament.special_event
        else:
            compute_tournament_z_scores(tournament)

    # 2. Index Greybox canonical profiles and career-year spans for historical collision guard
    gb_norm_to_keys, gb_sorted_tokens_to_keys, gb_span_by_key, gb_sample_name = _build_greybox_index(tournaments)
    norm_disambig = {
        normalize_name(k): str(v).strip()
        for k, v in (name_disambiguation or {}).items()
        if normalize_name(k) and str(v).strip()
    }

    results_by_key: Dict[str, List[SpeakerTournamentResult]] = defaultdict(list)
    speeches_by_key: Dict[str, List[SpeechRecord]] = defaultdict(list)
    raw_names_by_key: Dict[str, Set[str]] = defaultdict(set)
    sources_by_key: Dict[str, Set[str]] = defaultdict(set)
    source_ids_by_key: Dict[str, Set[str]] = defaultdict(set)
    positions_by_key: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    wsdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)
    eurosdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)
    years_by_key: Dict[str, List[int]] = defaultdict(list)
    has_greybox_debate: Set[str] = set()

    unlinked_motion_warnings: List[str] = []
    placeholder_warnings: List[str] = []
    collision_warnings: List[str] = []

    for tournament in tournaments:
        unlinked_motion_warnings.extend(tournament.unlinked_motion_warnings)
        edition_key = (normalize_name(tournament.name), (tournament.date or "").strip())
        is_gb_tournament = tournament.source == "greybox"
        t_year = extract_year(tournament.date)

        for r in tournament.results:
            norm = normalize_name(r.speaker_name)
            if not norm:
                continue
            if is_placeholder_speaker(r.speaker_name):
                placeholder_warnings.append(
                    f"[PLACEHOLDER_SKIPPED] '{r.speaker_name.strip()}' in '{tournament.name}' — "
                    "anonymous/swing placeholder excluded from debaters.json."
                )
                continue

            if is_gb_tournament:
                profile_key = f"gb:{r.source_speaker_id}" if r.source_speaker_id else f"gbname:{norm}"
                if r.speeches > 0:
                    has_greybox_debate.add(profile_key)
            else:
                profile_key, coll_warn = _resolve_tabbycat_target(
                    speaker_name=r.speaker_name,
                    tournament_name=tournament.name,
                    date_str=r.date or tournament.date,
                    gb_norm_to_keys=gb_norm_to_keys,
                    gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
                    gb_span_by_key=gb_span_by_key,
                    gb_sample_name=gb_sample_name,
                    tolerance_years=career_overlap_tolerance,
                    name_disambiguation=norm_disambig,
                )
                if coll_warn:
                    collision_warnings.append(coll_warn)

            results_by_key[profile_key].append(r)
            raw_names_by_key[profile_key].add(r.speaker_name.strip())
            sources_by_key[profile_key].add(r.source or tournament.source)
            if r.source_speaker_id:
                source_ids_by_key[profile_key].add(str(r.source_speaker_id))
            yr = extract_year(r.date) or t_year
            if yr is not None:
                years_by_key[profile_key].append(yr)
            if r.speeches > 0 or r.reply_speeches > 0:
                if tournament.special_event == "wsdc":
                    wsdc_editions_by_key[profile_key].add(edition_key)
                elif tournament.special_event == "eurosdc":
                    eurosdc_editions_by_key[profile_key].add(edition_key)

        for sp in tournament.speeches:
            norm = normalize_name(sp.speaker_name)
            if not norm or is_placeholder_speaker(sp.speaker_name):
                continue
            if is_gb_tournament:
                profile_key = f"gb:{sp.source_speaker_id}" if sp.source_speaker_id else f"gbname:{norm}"
            else:
                profile_key, _ = _resolve_tabbycat_target(
                    speaker_name=sp.speaker_name,
                    tournament_name=tournament.name,
                    date_str=sp.date or tournament.date,
                    gb_norm_to_keys=gb_norm_to_keys,
                    gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
                    gb_span_by_key=gb_span_by_key,
                    gb_sample_name=gb_sample_name,
                    tolerance_years=career_overlap_tolerance,
                    name_disambiguation=norm_disambig,
                )
            if profile_key not in results_by_key:
                continue
            speeches_by_key[profile_key].append(sp)
            yr = extract_year(sp.date) or t_year
            if yr is not None:
                years_by_key[profile_key].append(yr)

        for raw_speaker, pos_counts in tournament.positions.items():
            norm = normalize_name(raw_speaker)
            if not norm or is_placeholder_speaker(raw_speaker):
                continue
            if is_gb_tournament:
                cands = sorted(gb_norm_to_keys.get(norm, ()))
                profile_key = cands[0] if len(cands) == 1 else f"gbname:{norm}"
            else:
                profile_key, _ = _resolve_tabbycat_target(
                    speaker_name=raw_speaker,
                    tournament_name=tournament.name,
                    date_str=tournament.date,
                    gb_norm_to_keys=gb_norm_to_keys,
                    gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
                    gb_span_by_key=gb_span_by_key,
                    gb_sample_name=gb_sample_name,
                    tolerance_years=career_overlap_tolerance,
                    name_disambiguation=norm_disambig,
                )
            if profile_key not in results_by_key:
                continue
            for pos, cnt in pos_counts.items():
                if cnt > 0:
                    positions_by_key[profile_key][pos] += cnt

    # Attach Greybox positions: prefer exact clovek_id map (collision-safe), fallback to raw_speaker map
    attached_pos_keys: Set[str] = set()
    if extra_positions_by_source_id:
        for cid, pos_counts in extra_positions_by_source_id.items():
            profile_key = f"gb:{cid}"
            if profile_key not in results_by_key:
                continue
            for pos, cnt in pos_counts.items():
                if cnt > 0:
                    positions_by_key[profile_key][pos] += cnt
            attached_pos_keys.add(profile_key)

    if extra_positions:
        for raw_speaker, pos_counts in extra_positions.items():
            norm = normalize_name(raw_speaker)
            if not norm:
                continue
            cands = sorted(gb_norm_to_keys.get(norm, ()))
            if len(cands) == 1:
                profile_key = cands[0]
            elif f"gbname:{norm}" in results_by_key:
                profile_key = f"gbname:{norm}"
            elif f"ext:{norm}" in results_by_key:
                profile_key = f"ext:{norm}"
            else:
                continue
            if profile_key in attached_pos_keys or profile_key not in results_by_key:
                continue
            for pos, cnt in pos_counts.items():
                if cnt > 0:
                    positions_by_key[profile_key][pos] += cnt

    # Attach manual championship attendance stars (distinct editions, e.g. historical WSDC 2021/2022
    # rosters without public speaker score sheets) using the same collision guard & disambiguation map.
    for ev in manual_special_events or ():
        if not isinstance(ev, Mapping):
            continue
        ev_kind = str(ev.get("special_event") or "").strip().lower()
        if ev_kind not in ("wsdc", "eurosdc"):
            continue
        ev_name = str(ev.get("name") or f"{ev_kind.upper()} {ev.get('year') or ''}").strip()
        ev_year_str = str(ev.get("year")).strip() if ev.get("year") is not None else ""
        ev_edition_key = (normalize_name(ev_name), ev_year_str)
        for raw_spk in ev.get("speakers") or ():
            spk_str = str(raw_spk).strip()
            if not spk_str or is_placeholder_speaker(spk_str):
                continue
            target_key, coll_warn = _resolve_tabbycat_target(
                speaker_name=spk_str,
                tournament_name=ev_name,
                date_str=ev_year_str or None,
                gb_norm_to_keys=gb_norm_to_keys,
                gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
                gb_span_by_key=gb_span_by_key,
                gb_sample_name=gb_sample_name,
                tolerance_years=career_overlap_tolerance,
                name_disambiguation=norm_disambig,
            )
            if coll_warn:
                collision_warnings.append(coll_warn)
                continue
            if target_key not in results_by_key:
                continue
            if ev_kind == "wsdc":
                wsdc_editions_by_key[target_key].add(ev_edition_key)
            else:
                eurosdc_editions_by_key[target_key].add(ev_edition_key)

    # Build normalized fallback IB lookup by name (exact source_speaker_id takes precedence)
    norm_ib_by_name: Dict[str, float] = {}
    if ib_by_speaker:
        for raw_speaker, ib_val in ib_by_speaker.items():
            norm = normalize_name(raw_speaker)
            if not norm:
                continue
            if norm not in norm_ib_by_name or ib_val > norm_ib_by_name[norm]:
                norm_ib_by_name[norm] = float(ib_val)

    # 3. Detect ambiguities across normalized names + collision / placeholder / unlinked warnings
    raw_names_by_norm: Dict[str, Set[str]] = defaultdict(set)
    sources_by_norm: Dict[str, Set[str]] = defaultdict(set)
    for pkey, raws in raw_names_by_key.items():
        if greybox_only and pkey not in has_greybox_debate:
            continue
        for raw in raws:
            n = normalize_name(raw)
            if n:
                raw_names_by_norm[n].add(raw)
                sources_by_norm[n].update(sources_by_key[pkey])

    ambiguity_warnings = detect_ambiguities(raw_names_by_norm, sources_by_norm)
    ambiguity_warnings.extend(sorted(set(collision_warnings)))
    ambiguity_warnings.extend(sorted(set(placeholder_warnings)))
    ambiguity_warnings.extend(sorted(set(unlinked_motion_warnings)))

    # 4. Assemble exported debater profiles (applying greybox_only and opt-out rules at export time)
    debaters: List[Dict[str, Any]] = []
    used_slugs: Set[str] = set()
    tags_map = motion_tags or {}

    excluded_name_keys: Set[str] = set()
    for item in opt_out_ids or ():
        if not item:
            continue
        norm_i = normalize_name(str(item))
        if norm_i:
            excluded_name_keys.add(norm_i)
            excluded_name_keys.add(slugify_name(norm_i))
    excluded_cids: Set[str] = {str(cid).strip() for cid in (opt_out_clovek_ids or ()) if str(cid).strip()}
    id_ib_map = ib_by_source_id or {}

    excluded_non_greybox_count = 0
    excluded_opt_out_count = 0

    all_observed_years = [y for yrs in years_by_key.values() for y in yrs]
    reference_year: Optional[int] = max(all_observed_years) if all_observed_years else None

    for pkey in sorted(results_by_key):
        if greybox_only and pkey not in has_greybox_debate:
            excluded_non_greybox_count += 1
            continue

        spk_results = results_by_key[pkey]
        display_name = pick_best_display_name(raw_names_by_key[pkey])
        norm_display = normalize_name(display_name)
        base_slug = slugify_name(norm_display)
        spk_cids = source_ids_by_key.get(pkey, set())

        if (
            (spk_cids & excluded_cids)
            or (norm_display in excluded_name_keys)
            or (base_slug in excluded_name_keys)
        ):
            excluded_opt_out_count += 1
            continue

        slug = base_slug
        suffix = 2
        while slug in used_slugs:
            slug = f"{base_slug}-{suffix}"
            suffix += 1
        used_slugs.add(slug)

        wsdc_count = len(wsdc_editions_by_key.get(pkey, ()))
        eurosdc_count = len(eurosdc_editions_by_key.get(pkey, ()))
        yrs = years_by_key.get(pkey, [])
        last_active_year: Optional[int] = max(yrs) if yrs else None

        overall_rating, format_ratings, stats = compute_debater_ratings(
            spk_results,
            wsdc_count=wsdc_count,
            eurosdc_count=eurosdc_count,
            last_active_year=last_active_year,
            reference_year=reference_year,
        )
        formats = [fmt for fmt in VALID_FORMATS if fmt in stats]

        topic_stats, strong_suits, weak_suits = compute_debater_topic_suits(
            speeches_by_key.get(pkey, ()),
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

        pos_dict = dict(sorted(positions_by_key.get(pkey, {}).items()))
        total_speeches = sum(r.speeches + r.reply_speeches for r in spk_results)

        matched_id_ibs = [
            float(id_ib_map[sid])
            for sid in spk_cids
            if sid in id_ib_map
        ]
        if matched_id_ibs:
            total_ib: Optional[float] = round(max(matched_id_ibs), 3)
        elif not spk_cids and norm_display in norm_ib_by_name:
            total_ib = round(norm_ib_by_name[norm_display], 3)
        else:
            total_ib = None

        ib_tier = compute_ib_tier(total_ib)

        debaters.append(
            {
                "id": slug,
                "display_name": display_name,
                "overall_rating": overall_rating,
                "format_ratings": format_ratings,
                "formats": formats,
                "last_active_year": last_active_year,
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
        "_audit": {
            "excluded_non_greybox_speakers": excluded_non_greybox_count,
            "excluded_opt_out_speakers": excluded_opt_out_count,
            "collision_warnings": len(set(collision_warnings)),
        },
    }
    return dataset, ambiguity_warnings


def write_unmatched_log(warnings: Sequence[str], log_path: Path) -> None:
    """Write ambiguity, collision, partial-match, and unlinked-motion warnings to scraper/unmatched.log."""
    log_path.parent.mkdir(parents=True, exist_ok=True)
    header = [
        f"# Unmatched / Ambiguous Entity Resolution & Motion Linking Log ({datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')})",
        f"# Total warnings: {len(warnings)}",
        "",
    ]
    body = list(warnings) if warnings else ["No ambiguous or unlinked records detected."]
    log_path.write_text("\n".join(header + body) + "\n", encoding="utf-8")
