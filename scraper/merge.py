"""Cross-source entity resolution, collision guard, greybox_only export, and unmatched.log generation."""

from __future__ import annotations

import calendar
import json
import re
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Mapping, Optional, Sequence, Set, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from scraper.models import MotionRecord, SpeakerTournamentResult, SpeechRecord, TournamentData, VALID_FORMATS
from scraper.normalize import (
    detect_ambiguities,
    is_placeholder_speaker,
    normalize_name,
    pick_best_display_name,
    slugify_name,
)
from scraper.scoring import (
    WSDC_REPLY_WEIGHT,
    aggregate_motion_balance,
    compute_debater_ratings,
    compute_debater_result_consistency,
    compute_debater_topic_consistency,
    compute_debater_topic_suits,
    compute_ib_tier,
    compute_tournament_z_scores,
)

CAREER_OVERLAP_TOLERANCE_YEARS: int = 4
_YEAR_RE = re.compile(r"(19\d{2}|20\d{2})")
_ISO_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})")

# Phase B: Synergies, Rivals, and Wednesday-anchored weekly rankings
MIN_PEER_ROUNDS: int = 3
MIN_PEER_Z_LIFT_ROUNDS: int = 5
MAX_PEER_ENTRIES: int = 5
LEADERBOARD_MIN_RATING: int = 75
ACTIVE_LOOKBACK_DAYS: int = 365
WEEKLY_RANK_VIEWS: Tuple[str, ...] = (
    "a_ALL",
    "a_KP",
    "a_WSDC",
    "a_BP",
    "l_ALL",
    "l_KP",
    "l_WSDC",
    "l_BP",
)
SPEECHES_SCHEMA_VERSION: int = 1


def extract_year(date_str: Optional[str]) -> Optional[int]:
    """Extract a 4-digit year (1900-2099) from a date string, or None."""
    if not date_str:
        return None
    match = _YEAR_RE.search(str(date_str))
    return int(match.group(1)) if match else None


def _last_sunday_day(year: int, month: int) -> int:
    last_day = calendar.monthrange(year, month)[1]
    weekday = datetime(year, month, last_day, tzinfo=timezone.utc).weekday()  # Mon=0 .. Sun=6
    offset_to_sun = (weekday + 1) % 7
    return last_day - offset_to_sun


def to_prague_datetime(dt_utc: Optional[datetime] = None) -> datetime:
    """Convert a UTC (or timezone-aware) datetime to Europe/Prague without requiring pip tzdata on Windows."""
    if dt_utc is None:
        base_utc = datetime.now(timezone.utc)
    elif dt_utc.tzinfo is None:
        base_utc = dt_utc.replace(tzinfo=timezone.utc)
    else:
        base_utc = dt_utc.astimezone(timezone.utc)

    try:
        return base_utc.astimezone(ZoneInfo("Europe/Prague"))
    except ZoneInfoNotFoundError:
        # Exact EU Central European Time rule (CET UTC+1 / CEST UTC+2):
        # DST begins last Sunday of March at 01:00 UTC, ends last Sunday of October at 01:00 UTC.
        yr = base_utc.year
        dst_start = datetime(yr, 3, _last_sunday_day(yr, 3), 1, 0, tzinfo=timezone.utc)
        dst_end = datetime(yr, 10, _last_sunday_day(yr, 10), 1, 0, tzinfo=timezone.utc)
        offset = timedelta(hours=2) if (dst_start <= base_utc < dst_end) else timedelta(hours=1)
        return base_utc.astimezone(timezone(offset))


def get_wednesday_week_id(dt_utc: Optional[datetime] = None) -> str:
    """Return YYYY-MM-DD of the most recent Wednesday 00:00 Europe/Prague (week spans Wed 00:00 -> Tue 23:59)."""
    local_dt = to_prague_datetime(dt_utc)
    days_since_wed = (local_dt.weekday() - 2) % 7
    wed_date = local_dt.date() - timedelta(days=days_since_wed)
    return wed_date.isoformat()


def _parse_iso_utc(ts: Optional[str]) -> Optional[datetime]:
    if not ts or not isinstance(ts, str):
        return None
    s = ts.strip()
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _parse_tournament_date_utc(date_str: Optional[str], reference_year: int) -> Optional[datetime]:
    """Match frontend app.js parseTournamentDateMs exactly for active-vs-legacy eligibility."""
    if not date_str:
        return None
    s = str(date_str).strip()
    m_iso = _ISO_DATE_RE.match(s)
    if m_iso:
        try:
            return datetime(int(m_iso.group(1)), int(m_iso.group(2)), int(m_iso.group(3)), tzinfo=timezone.utc)
        except ValueError:
            return None
    yr = extract_year(s)
    if yr is not None:
        if yr >= reference_year:
            return datetime(yr, 12, 31, tzinfo=timezone.utc)
        return datetime(yr, 7, 1, tzinfo=timezone.utc)
    return None


def compute_leaderboard_ranks(
    debaters: Sequence[Mapping[str, Any]],
    *,
    reference_dt: Optional[datetime] = None,
) -> Dict[str, Dict[str, int]]:
    """Compute 1-based leaderboard ranks across all 8 active/legacy format views matching app.js eligibility.

    Eligibility mirrors app.js renderLeaderboard():
      - Exclude Bronze crests (overall_rating < 75).
      - Active (a_*): at least 1 KP or WSDC tournament within past 365 days of reference_dt.
      - Legacy (l_*): all-time eligible debaters.
      - Format views filter by format membership in d["formats"]; ordering follows dataset rank order.
    """
    ref_dt = reference_dt or datetime.now(timezone.utc)
    if ref_dt.tzinfo is None:
        ref_dt = ref_dt.replace(tzinfo=timezone.utc)
    else:
        ref_dt = ref_dt.astimezone(timezone.utc)
    ref_year = ref_dt.year
    cutoff_dt = ref_dt - timedelta(days=ACTIVE_LOOKBACK_DAYS)

    lists_by_view: Dict[str, List[str]] = {vk: [] for vk in WEEKLY_RANK_VIEWS}

    for d in debaters:
        slug = d.get("id")
        if not slug:
            continue
        rating = int(d.get("overall_rating") or 0)
        if rating < LEADERBOARD_MIN_RATING:
            continue

        is_active = False
        for t in d.get("recent_tournaments") or ():
            if t.get("format") not in ("KP", "WSDC"):
                continue
            t_dt = _parse_tournament_date_utc(t.get("date"), ref_year)
            if t_dt is not None and t_dt >= cutoff_dt:
                is_active = True
                break

        fmts = set(d.get("formats") or ())
        lists_by_view["l_ALL"].append(str(slug))
        if is_active:
            lists_by_view["a_ALL"].append(str(slug))

        for fmt in VALID_FORMATS:
            if fmt in fmts:
                lists_by_view[f"l_{fmt}"].append(str(slug))
                if is_active:
                    lists_by_view[f"a_{fmt}"].append(str(slug))

    return {
        vk: {slug: idx for idx, slug in enumerate(slugs, start=1)}
        for vk, slugs in lists_by_view.items()
    }


def apply_weekly_rank_deltas(
    dataset: Dict[str, Any],
    *,
    existing_baseline: Optional[Mapping[str, Any]] = None,
    previous_dataset: Optional[Mapping[str, Any]] = None,
    now_utc: Optional[datetime] = None,
) -> Tuple[Dict[str, Any], bool]:
    """Attach compact non-zero rank_deltas to each debater and return (active_baseline, rolled_over).

    Rollover semantics (Wednesday 00:00 Europe/Prague):
      - If existing_baseline.week_id == current_wed_week: preserve baseline (accumulate mid-week arrows).
      - Else (new Wednesday or bootstrap): snapshot pre-run standings from previous_dataset (or current
        standings on first bootstrap) as the new baseline so Wednesday updates show immediate movement.
    """
    current_week_id = get_wednesday_week_id(now_utc)
    curr_ref_dt = _parse_iso_utc(dataset.get("generated_at")) or now_utc or datetime.now(timezone.utc)
    current_ranks = compute_leaderboard_ranks(dataset.get("debaters") or (), reference_dt=curr_ref_dt)

    has_same_week = (
        isinstance(existing_baseline, Mapping)
        and existing_baseline.get("week_id") == current_week_id
        and isinstance(existing_baseline.get("ranks"), Mapping)
    )

    if has_same_week:
        base_ranks_raw = existing_baseline["ranks"]  # type: ignore[index]
        base_ranks = {
            vk: {str(k): int(v) for k, v in (base_ranks_raw.get(vk) or {}).items()}
            for vk in WEEKLY_RANK_VIEWS
        }
        active_baseline: Dict[str, Any] = {
            "week_id": current_week_id,
            "ranks": base_ranks,
        }
        rolled_over = False
    else:
        rolled_over = True
        if isinstance(previous_dataset, Mapping) and isinstance(previous_dataset.get("debaters"), list):
            prev_ref_dt = _parse_iso_utc(previous_dataset.get("generated_at")) or curr_ref_dt
            base_ranks = compute_leaderboard_ranks(previous_dataset["debaters"], reference_dt=prev_ref_dt)
        else:
            base_ranks = current_ranks
        active_baseline = {
            "week_id": current_week_id,
            "ranks": base_ranks,
        }

    for d in dataset.get("debaters") or ():
        slug = str(d.get("id") or "")
        deltas: Dict[str, Any] = {}
        for vk in WEEKLY_RANK_VIEWS:
            curr_r = current_ranks[vk].get(slug)
            if curr_r is None:
                continue
            prev_r = active_baseline["ranks"][vk].get(slug)
            if prev_r is None:
                deltas[vk] = "NEW"
            else:
                diff = int(prev_r) - int(curr_r)
                if diff != 0:
                    deltas[vk] = diff
        d["rank_deltas"] = deltas

    return active_baseline, rolled_over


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
                # Skip unscored klubovky (score is None) from Gemini tagging since they do not affect topics
                if sp.is_klubovka and sp.score is None:
                    continue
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


def _compute_synergies_and_rivals(
    *,
    self_slug: str,
    speeches: Sequence[SpeechRecord],
    exported_cid_to_profile: Mapping[str, Tuple[str, str]],
    room_name_to_cids: Mapping[Tuple[str, str], Mapping[str, Set[str]]],
    room_slug_result: Optional[Mapping[Tuple[str, str], Mapping[str, float]]] = None,
    gb_norm_to_keys: Mapping[str, Set[str]],
    gb_sorted_tokens_to_keys: Mapping[Tuple[str, ...], Set[str]],
    gb_span_by_key: Mapping[str, Tuple[Optional[int], Optional[int]]],
    gb_sample_name: Mapping[str, str],
    tolerance_years: int,
    norm_disambig: Mapping[str, str],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Aggregate top-5 Synergies (teammates) and Rivals (opponents) for one exported debater.

    - Resolves peers strictly to exported, non-opted-out Greybox profiles via canonical clovek_id.
    - Deduplicates by unique (tournament_name, room_id) (skipping room_id is None) so same-round
      WSDC substantive + reply counts strictly as 1 round.
    - In BP, opponent Rival W/L and win_rate use pairwise head-to-head comparison (rA > rB) matching
      Head-to-Head Compare, and teammate win_rate matches W-L top-half consistency.
    - Requires rounds >= MIN_PEER_ROUNDS (3); suppresses z_lift (None + low_sample_lift=True) below 5 rounds.
    """
    # Group debater's tournament speeches by unique (tournament_name, room_id) — skip klubovky!
    rooms: Dict[Tuple[str, str], List[SpeechRecord]] = defaultdict(list)
    for sp in speeches:
        if sp.is_klubovka or not sp.room_id:
            continue
        rooms[(sp.tournament_name, sp.room_id)].append(sp)

    if not rooms:
        return [], []

    def _resolve_peer_profile(
        raw_peer: str,
        *,
        t_name: str,
        room_id: str,
        date_str: Optional[str],
    ) -> Optional[Tuple[str, str]]:
        p_str = str(raw_peer or "").strip()
        if not p_str:
            return None
        # Direct canonical Greybox clovek_id hit (standard path for Archive v2)
        if p_str in exported_cid_to_profile:
            prof = exported_cid_to_profile[p_str]
            return prof if prof[0] != self_slug else None
        # Pure numeric ID not in exported map => opted-out or unexported Greybox ID -> ignore
        if p_str.isdigit():
            return None

        # Fallback for fresh in-memory scrapes prior to Archive v2 serialization:
        # resolve strictly via collision-guarded Greybox identity to an exported clovek_id.
        norm = normalize_name(p_str)
        if not norm or is_placeholder_speaker(p_str):
            return None
        rm_map = room_name_to_cids.get((t_name, room_id))
        if rm_map:
            cids = rm_map.get(norm)
            if cids and len(cids) == 1:
                cid = next(iter(cids))
                prof = exported_cid_to_profile.get(cid)
                return prof if (prof and prof[0] != self_slug) else None

        target_key, _ = _resolve_tabbycat_target(
            speaker_name=p_str,
            tournament_name=t_name,
            date_str=date_str,
            gb_norm_to_keys=gb_norm_to_keys,
            gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
            gb_span_by_key=gb_span_by_key,
            gb_sample_name=gb_sample_name,
            tolerance_years=tolerance_years,
            name_disambiguation=norm_disambig,
        )
        if target_key.startswith("gb:"):
            cid = target_key[3:].strip()
            prof = exported_cid_to_profile.get(cid)
            return prof if (prof and prof[0] != self_slug) else None
        return None

    room_summaries: List[
        Tuple[Tuple[str, str], str, Optional[float], Optional[float], Set[Tuple[str, str]], Set[Tuple[str, str]]]
    ] = []
    all_room_zs: List[float] = []
    room_zs_by_fmt: Dict[str, List[float]] = defaultdict(list)

    for (t_name, room_id), sp_list in rooms.items():
        fmt = sp_list[0].format.upper()
        sub_zs: List[float] = []
        rep_zs: List[float] = []
        res_val: Optional[float] = None
        tm_profiles: Set[Tuple[str, str]] = set()
        op_profiles: Set[Tuple[str, str]] = set()

        for sp in sp_list:
            z_raw = sp.round_z if sp.round_z is not None else sp.speech_z
            if z_raw is not None:
                if sp.is_reply:
                    rep_zs.append(float(z_raw))
                else:
                    sub_zs.append(float(z_raw))
            if res_val is None and sp.result is not None:
                res_val = float(sp.result)
            for p in sp.teammates:
                prof = _resolve_peer_profile(p, t_name=t_name, room_id=room_id, date_str=sp.date)
                if prof is not None:
                    tm_profiles.add(prof)
            for p in sp.opponents:
                prof = _resolve_peer_profile(p, t_name=t_name, room_id=room_id, date_str=sp.date)
                if prof is not None:
                    op_profiles.add(prof)

        # Ensure a peer never appears as both teammate and opponent in the same room
        op_profiles -= tm_profiles

        room_z: Optional[float] = None
        if sub_zs and rep_zs:
            room_z = (
                1.0 * (sum(sub_zs) / len(sub_zs))
                + WSDC_REPLY_WEIGHT * (sum(rep_zs) / len(rep_zs))
            ) / (1.0 + WSDC_REPLY_WEIGHT)
        elif sub_zs:
            room_z = sum(sub_zs) / len(sub_zs)
        elif rep_zs:
            room_z = sum(rep_zs) / len(rep_zs)

        if room_z is not None:
            all_room_zs.append(room_z)
            room_zs_by_fmt[fmt].append(room_z)
        room_summaries.append(((t_name, room_id), fmt, res_val, room_z, tm_profiles, op_profiles))

    speaker_mean_z: Optional[float] = (
        (sum(all_room_zs) / len(all_room_zs)) if all_room_zs else None
    )
    speaker_mean_z_by_fmt: Dict[str, float] = {
        fmt: (sum(vals) / len(vals))
        for fmt, vals in room_zs_by_fmt.items()
        if len(vals) >= 2
    }
    slug_res_lookup = room_slug_result or {}

    def _aggregate_role(role_idx: int) -> List[Dict[str, Any]]:
        # role_idx: 4 = teammates, 5 = opponents
        is_opponent = role_idx == 5
        by_peer: Dict[Tuple[str, str], List[Tuple[Tuple[str, str], str, Optional[float], Optional[float]]]] = defaultdict(list)
        for r_key, fmt, res_val, room_z, tm_set, op_set in room_summaries:
            peers = op_set if is_opponent else tm_set
            for prof in peers:
                by_peer[prof].append((r_key, fmt, res_val, room_z))

        entries: List[Dict[str, Any]] = []
        for (peer_slug, peer_name), records in by_peer.items():
            rounds = len(records)
            if rounds < MIN_PEER_ROUNDS:
                continue
            wins = 0
            losses = 0
            draws = 0
            res_cnt = 0
            peer_lifts: List[float] = []

            for r_key, fmt, res_val, room_z in records:
                if room_z is not None:
                    base_z = speaker_mean_z_by_fmt.get(fmt, speaker_mean_z)
                    if base_z is not None:
                        peer_lifts.append(room_z - base_z)
                if res_val is not None:
                    if fmt == "BP":
                        if is_opponent:
                            opp_res = slug_res_lookup.get(r_key, {}).get(peer_slug)
                            if opp_res is not None:
                                res_cnt += 1
                                if res_val > opp_res + 1e-6:
                                    wins += 1
                                elif res_val < opp_res - 1e-6:
                                    losses += 1
                                else:
                                    draws += 1
                            else:
                                res_cnt += 1
                                if res_val >= 0.5:
                                    wins += 1
                                else:
                                    losses += 1
                        else:
                            res_cnt += 1
                            if res_val >= 0.5:
                                wins += 1
                            else:
                                losses += 1
                    else:
                        res_cnt += 1
                        if res_val >= 0.75:
                            wins += 1
                        elif res_val <= 0.25:
                            losses += 1
                        else:
                            draws += 1

            win_rate: Optional[float] = (
                round((wins + 0.5 * draws) / res_cnt, 3) if res_cnt > 0 else None
            )
            low_sample_lift = rounds < MIN_PEER_Z_LIFT_ROUNDS
            if not low_sample_lift and peer_lifts:
                z_lift: Optional[float] = round(sum(peer_lifts) / len(peer_lifts), 3)
            else:
                z_lift = None

            entries.append(
                {
                    "id": peer_slug,
                    "display_name": peer_name,
                    "rounds": rounds,
                    "wins": wins,
                    "losses": losses,
                    "draws": draws,
                    "win_rate": win_rate,
                    "z_lift": z_lift,
                    "low_sample_lift": low_sample_lift,
                }
            )

        entries.sort(
            key=lambda e: (
                -e["rounds"],
                -(e["win_rate"] if e["win_rate"] is not None else -1.0),
                e["display_name"],
            )
        )
        return entries[:MAX_PEER_ENTRIES]

    return _aggregate_role(4), _aggregate_role(5)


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
    pending_special_events: Optional[Sequence[Mapping[str, Any]]] = None,
    speeches_out: Optional[Dict[str, Any]] = None,
) -> Tuple[Dict[str, Any], List[str]]:
    """Score tournaments on full fields, resolve speakers with collision guard, and export debaters JSON.

    When speeches_out (a mutable dict) is supplied, populates it in-place with the compact v2.0
    data/speeches.json payload built from the exact same scoring/balance/opt-out pass.
    """
    # 1. Compute per-tournament speaker, speech, & round-level z-scores across the FULL field
    #    (ALWAYS includes non-Greybox international Tabbycat opponents before any export filtering!)
    #    Archived pre-scored Tabbycat tournaments already carry locked full-field z-scores & round_z;
    #    still overlay live tournament.special_event from sources.json onto their results.
    # Pre-compute per-season Greybox tournament KP score distributions as fallback for small klubovka buckets
    gb_season_scores: Dict[str, List[float]] = defaultdict(list)
    for tournament in tournaments:
        if tournament.source == "greybox" and not tournament.is_klubovka_bucket and tournament.greybox_season_id:
            for sp in tournament.speeches:
                if sp.score is not None and not sp.is_klubovka:
                    gb_season_scores[str(tournament.greybox_season_id)].append(float(sp.score))
    gb_season_mean_std: Dict[str, Tuple[float, float]] = {}
    for sid, vals in gb_season_scores.items():
        if len(vals) >= 2:
            mu = sum(vals) / len(vals)
            var = sum((v - mu) ** 2 for v in vals) / len(vals)
            if var > 0.0:
                gb_season_mean_std[sid] = (mu, var ** 0.5)

    for tournament in tournaments:
        if tournament.pre_scored:
            for r in tournament.results:
                r.special_event = tournament.special_event
        else:
            fallback_ms = (
                gb_season_mean_std.get(str(tournament.greybox_season_id))
                if tournament.is_klubovka_bucket and tournament.greybox_season_id
                else None
            )
            compute_tournament_z_scores(tournament, speech_fallback_mean_std=fallback_ms)

    # Aggregate global full-field motion balance across all tournaments (KP/WSDC chi2 + BP Friedman Q)
    global_motion_balance = aggregate_motion_balance(tournaments)

    # Collect motion text/infoslide lookup for optional untagged_motions fallback in speeches.json
    motions_catalog: Dict[str, MotionRecord] = {}
    room_name_to_cids: Dict[Tuple[str, str], Dict[str, Set[str]]] = defaultdict(lambda: defaultdict(set))
    for tournament in tournaments:
        for m_hash, m_rec in (tournament.motions or {}).items():
            if m_hash not in motions_catalog:
                motions_catalog[m_hash] = m_rec
            elif not motions_catalog[m_hash].infoslide and m_rec.infoslide:
                motions_catalog[m_hash] = m_rec
        if tournament.source == "greybox" and not tournament.is_klubovka_bucket:
            for sp in tournament.speeches:
                if not sp.is_klubovka and sp.room_id and sp.source_speaker_id:
                    norm_s = normalize_name(sp.speaker_name)
                    if norm_s:
                        room_name_to_cids[(tournament.name, sp.room_id)][norm_s].add(str(sp.source_speaker_id).strip())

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
    manual_wsdc_by_key: Dict[str, List[Tuple[Tuple[str, str], Optional[int]]]] = defaultdict(list)
    manual_eurosdc_by_key: Dict[str, List[Tuple[Tuple[str, str], Optional[int]]]] = defaultdict(list)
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
            # Do not let non-tournament klubovky alter last_active_year (which drives FIFA inactivity decay)
            if not sp.is_klubovka:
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
                manual_wsdc_by_key[target_key].append((ev_edition_key, extract_year(ev_year_str)))
            else:
                eurosdc_editions_by_key[target_key].add(ev_edition_key)
                manual_eurosdc_by_key[target_key].append((ev_edition_key, extract_year(ev_year_str)))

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

    # Pass 4a: Filter to exported, non-opted-out debaters and assign deterministic slugs first
    # so Synergies & Rivals can strictly resolve clovek_id -> exported (slug, display_name).
    exported_entries: List[Tuple[str, str, str, Set[str]]] = []
    exported_cid_to_profile: Dict[str, Tuple[str, str]] = {}

    for pkey in sorted(results_by_key):
        if greybox_only and pkey not in has_greybox_debate:
            excluded_non_greybox_count += 1
            continue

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

        exported_entries.append((pkey, slug, display_name, spk_cids))
        for cid in spk_cids:
            if cid:
                exported_cid_to_profile[str(cid).strip()] = (slug, display_name)

    # Pre-index each exported debater's tournament room result for exact pairwise BP head-to-head Rival records
    room_slug_result: Dict[Tuple[str, str], Dict[str, float]] = defaultdict(dict)
    for pkey, slug, _display_name, _spk_cids in exported_entries:
        for sp in speeches_by_key.get(pkey, ()):
            if not sp.is_klubovka and sp.room_id and sp.result is not None:
                r_key = (sp.tournament_name, sp.room_id)
                if slug not in room_slug_result[r_key]:
                    room_slug_result[r_key][slug] = float(sp.result)

    # Resolve upcoming Tryouts selections ("blank" outline stars) for WSDC / EuroSDC.
    # Auto-clears / fills in once a matching (special_event, year) tournament has been scraped or manually recorded.
    completed_special_years: Set[Tuple[str, int]] = set()
    for tournament in tournaments:
        if tournament.special_event in ("wsdc", "eurosdc") and any(
            (r.speeches > 0 or r.reply_speeches > 0) for r in tournament.results
        ):
            t_yr = extract_year(tournament.date or "") or extract_year(tournament.name or "")
            if t_yr is not None:
                completed_special_years.add((tournament.special_event, t_yr))
    for ev in manual_special_events or ():
        if not isinstance(ev, Mapping):
            continue
        ev_kind = str(ev.get("special_event") or "").strip().lower()
        if ev_kind in ("wsdc", "eurosdc"):
            m_yr = extract_year(str(ev.get("year") or "")) or extract_year(str(ev.get("name") or ""))
            if m_yr is not None:
                completed_special_years.add((ev_kind, m_yr))

    slug_to_pkey: Dict[str, str] = {slug: pkey for pkey, slug, _dn, _cids in exported_entries}
    pending_wsdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)
    pending_eurosdc_editions_by_key: Dict[str, Set[Tuple[str, str]]] = defaultdict(set)

    for ev in pending_special_events or ():
        if not isinstance(ev, Mapping):
            continue
        ev_kind = str(ev.get("special_event") or "").strip().lower()
        if ev_kind not in ("wsdc", "eurosdc"):
            continue
        ev_name = str(ev.get("name") or f"{ev_kind.upper()} {ev.get('year') or ''}").strip()
        ev_year_str = str(ev.get("year")).strip() if ev.get("year") is not None else ""
        ev_year = extract_year(ev_year_str) or extract_year(ev_name)
        # Once the championship edition has actually occurred & been added, blank stars auto-resolve!
        if ev_year is not None and (ev_kind, ev_year) in completed_special_years:
            continue
        ev_edition_key = (normalize_name(ev_name), ev_year_str)
        for raw_spk in ev.get("speakers") or ():
            spk_str = str(raw_spk).strip()
            if not spk_str or is_placeholder_speaker(spk_str):
                continue
            target_key = slug_to_pkey.get(spk_str.lower())
            if target_key is None:
                resolved_key, coll_warn = _resolve_tabbycat_target(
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
                target_key = resolved_key
            if target_key not in results_by_key:
                continue
            if ev_kind == "wsdc":
                if ev_edition_key not in wsdc_editions_by_key.get(target_key, ()):
                    pending_wsdc_editions_by_key[target_key].add(ev_edition_key)
            else:
                if ev_edition_key not in eurosdc_editions_by_key.get(target_key, ()):
                    pending_eurosdc_editions_by_key[target_key].add(ev_edition_key)

    # Pass 4b: Compute ratings, v2.0 convex topic suits, synergies/rivals, and per-speech deltas
    exported_speeches_by_slug: Dict[str, Tuple[List[SpeechRecord], Dict[int, Tuple[float, Optional[float], float]]]] = {}

    for pkey, slug, display_name, spk_cids in exported_entries:
        spk_results = results_by_key[pkey]
        norm_display = normalize_name(display_name)
        wsdc_count = len(wsdc_editions_by_key.get(pkey, ()))
        eurosdc_count = len(eurosdc_editions_by_key.get(pkey, ()))
        pending_wsdc_count = len(pending_wsdc_editions_by_key.get(pkey, ()))
        # One silver star per profile rule: if already competed at EuroSDC, no blank silver star
        pending_eurosdc_count = (
            0 if eurosdc_count >= 1 else (1 if len(pending_eurosdc_editions_by_key.get(pkey, ())) >= 1 else 0)
        )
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

        spk_speeches = speeches_by_key.get(pkey, [])
        speech_deltas: Dict[int, Tuple[float, Optional[float], float]] = {}
        within_topic_var_box: List[float] = []
        topic_stats, strong_suits, weak_suits = compute_debater_topic_suits(
            spk_speeches,
            tags_map,
            motion_balance=global_motion_balance,
            speech_deltas_out=speech_deltas,
            within_topic_var_out=within_topic_var_box,
        )
        topic_consistency, topic_variance, topic_consistency_topics = compute_debater_topic_consistency(
            topic_stats,
            within_var=within_topic_var_box[0] if within_topic_var_box else None,
        )
        (
            result_consistency,
            result_variance,
            result_consistency_tournaments,
            per_tourn_consistency,
        ) = compute_debater_result_consistency(spk_speeches)
        if speeches_out is not None and spk_speeches:
            exported_speeches_by_slug[slug] = (spk_speeches, speech_deltas)

        synergies, rivals = _compute_synergies_and_rivals(
            self_slug=slug,
            speeches=spk_speeches,
            exported_cid_to_profile=exported_cid_to_profile,
            room_name_to_cids=room_name_to_cids,
            room_slug_result=room_slug_result,
            gb_norm_to_keys=gb_norm_to_keys,
            gb_sorted_tokens_to_keys=gb_sorted_tokens_to_keys,
            gb_span_by_key=gb_span_by_key,
            gb_sample_name=gb_sample_name,
            tolerance_years=career_overlap_tolerance,
            norm_disambig=norm_disambig,
        )

        # Compute exact chronological cumulative FIFA rating after each tournament
        ref_yr_for_sort = reference_year or datetime.now(timezone.utc).year

        def _chrono_key(r: SpeakerTournamentResult) -> Tuple[int, int, int, str]:
            dt_r = _parse_tournament_date_utc(r.date, ref_yr_for_sort)
            if dt_r is not None:
                return (dt_r.year, dt_r.month, dt_r.day, r.tournament_name)
            yr_r = extract_year(r.date) or 0
            return (yr_r, 7, 1, r.tournament_name)

        chrono_results = sorted(spk_results, key=_chrono_key)
        rating_after_by_id: Dict[int, int] = {}
        seen_wsdc_prefix: Set[Tuple[str, str]] = set()
        seen_euro_prefix: Set[Tuple[str, str]] = set()
        prefix_results: List[SpeakerTournamentResult] = []
        max_yr_prefix: Optional[int] = None
        man_wsdc = manual_wsdc_by_key.get(pkey, ())
        man_euro = manual_eurosdc_by_key.get(pkey, ())

        for r in chrono_results:
            prefix_results.append(r)
            yr_r = extract_year(r.date)
            if yr_r is not None and (max_yr_prefix is None or yr_r > max_yr_prefix):
                max_yr_prefix = yr_r
            if r.speeches > 0 or r.reply_speeches > 0:
                ed_key = (normalize_name(r.tournament_name), (r.date or "").strip())
                if r.special_event == "wsdc":
                    seen_wsdc_prefix.add(ed_key)
                elif r.special_event == "eurosdc":
                    seen_euro_prefix.add(ed_key)
            eff_wsdc = set(seen_wsdc_prefix)
            for m_ed, m_yr in man_wsdc:
                if m_yr is None or (max_yr_prefix is not None and m_yr <= max_yr_prefix):
                    eff_wsdc.add(m_ed)
            eff_euro = set(seen_euro_prefix)
            for m_ed, m_yr in man_euro:
                if m_yr is None or (max_yr_prefix is not None and m_yr <= max_yr_prefix):
                    eff_euro.add(m_ed)
            rating_k, _, _ = compute_debater_ratings(
                prefix_results,
                wsdc_count=len(eff_wsdc),
                eurosdc_count=len(eff_euro),
                last_active_year=max_yr_prefix,
                reference_year=max_yr_prefix,
            )
            rating_after_by_id[id(r)] = rating_k

        sorted_tournaments = sorted(
            spk_results,
            key=lambda r: (r.date or "", r.tournament_name),
            reverse=True,
        )
        recent_tournaments: List[Dict[str, Any]] = []
        for r in sorted_tournaments:
            t_cons = per_tourn_consistency.get((r.tournament_name, r.format.upper()))
            entry: Dict[str, Any] = {
                "name": r.tournament_name,
                "format": r.format,
                "date": r.date,
                "avg_score": round(r.avg_score, 2),
                "speeches": r.speeches,
                "rank": r.rank,
                "z_score": round(r.z_score, 3) if r.z_score is not None else 0.0,
                "rating_after": rating_after_by_id.get(id(r)),
                "consistency": t_cons[0] if t_cons is not None else None,
                "within_std": t_cons[1] if t_cons is not None else None,
            }
            if r.format == "WSDC" and r.reply_speeches > 0 and r.reply_avg_score is not None:
                entry["reply_avg_score"] = round(r.reply_avg_score, 2)
                entry["reply_speeches"] = r.reply_speeches
            recent_tournaments.append(entry)

        pos_dict = dict(sorted(positions_by_key.get(pkey, {}).items()))
        total_speeches = sum(r.speeches + r.reply_speeches for r in spk_results)
        klubovky_count = sum(1 for sp in spk_speeches if sp.is_klubovka)
        klubovky_scored_count = sum(1 for sp in spk_speeches if sp.is_klubovka and sp.score is not None)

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
                "pending_wsdc_count": pending_wsdc_count,
                "pending_eurosdc_count": pending_eurosdc_count,
                "total_ib": total_ib,
                "ib_tier": ib_tier,
                "stats": stats,
                "positions_spoken": pos_dict,
                "topic_stats": topic_stats,
                "strong_suits": strong_suits,
                "weak_suits": weak_suits,
                "topic_consistency": topic_consistency,
                "topic_variance": topic_variance,
                "topic_consistency_topics": topic_consistency_topics,
                "result_consistency": result_consistency,
                "result_variance": result_variance,
                "result_consistency_tournaments": result_consistency_tournaments,
                "synergies": synergies,
                "rivals": rivals,
                "rank_deltas": {},
                "recent_tournaments": recent_tournaments,
                "klubovky_count": klubovky_count,
                "klubovky_scored_count": klubovky_scored_count,
                "_sort_speeches": total_speeches,
            }
        )

    debaters.sort(key=lambda d: (-d["overall_rating"], -d["_sort_speeches"], d["display_name"]))
    for d in debaters:
        del d["_sort_speeches"]

    generated_at = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    dataset: Dict[str, Any] = {
        "generated_at": generated_at,
        "sources_scraped": sources_summary or [],
        "total_debaters": len(debaters),
        "debaters": debaters,
        "_audit": {
            "excluded_non_greybox_speakers": excluded_non_greybox_count,
            "excluded_opt_out_speakers": excluded_opt_out_count,
            "collision_warnings": len(set(collision_warnings)),
        },
    }

    if speeches_out is not None:
        _populate_speeches_payload(
            speeches_out,
            generated_at=generated_at,
            exported_speeches_by_slug=exported_speeches_by_slug,
            global_motion_balance=global_motion_balance,
            motion_tags=tags_map,
            motions_catalog=motions_catalog,
        )

    return dataset, ambiguity_warnings


def _populate_speeches_payload(
    speeches_out: Dict[str, Any],
    *,
    generated_at: str,
    exported_speeches_by_slug: Mapping[str, Tuple[List[SpeechRecord], Dict[int, Tuple[float, Optional[float], float]]]],
    global_motion_balance: Mapping[Tuple[str, str], Mapping[str, Any]],
    motion_tags: Mapping[str, Mapping[str, Any]],
    motions_catalog: Mapping[str, MotionRecord],
) -> None:
    """Build compact data/speeches.json with integer tournament/motion lookup tables and motion balance."""
    tournament_names: Set[str] = set()
    motion_hashes: Set[str] = set()
    motion_formats_seen: Dict[str, Set[str]] = defaultdict(set)

    for sp_list, _deltas in exported_speeches_by_slug.values():
        for sp in sp_list:
            tournament_names.add(sp.tournament_name)
            if sp.motion_id:
                motion_hashes.add(sp.motion_id)
                motion_formats_seen[sp.motion_id].add(sp.format.upper())

    tournaments_list = sorted(tournament_names)
    t_to_idx = {name: idx for idx, name in enumerate(tournaments_list)}

    motions_list = sorted(motion_hashes)
    m_to_idx = {mh: idx for idx, mh in enumerate(motions_list)}

    # Optional fallback text/infoslide strictly for untagged motions absent from data/motion_tags.json
    untagged_motions: Dict[str, List[str]] = {}
    for mh, m_idx in m_to_idx.items():
        if mh not in motion_tags:
            m_rec = motions_catalog.get(mh)
            if m_rec and (m_rec.motion_text or m_rec.infoslide):
                untagged_motions[str(m_idx)] = [m_rec.motion_text, m_rec.infoslide]

    # Motion balance lookup keyed by str(m_idx) (with compact display fields)
    motion_balance_out: Dict[str, Dict[str, Any]] = {}
    for mh, m_idx in m_to_idx.items():
        # Match global balance entry across formats observed for this motion (prefer highest room count if >1)
        candidates = [
            bal
            for (bh, _bfmt), bal in global_motion_balance.items()
            if bh == mh
        ]
        if not candidates:
            continue
        candidates.sort(key=lambda b: (-int(b.get("rooms") or 0), str(b.get("format") or "")))
        bal = candidates[0]
        fmt = str(bal.get("format") or "KP").upper()
        if fmt == "BP":
            motion_balance_out[str(m_idx)] = {
                "fmt": "BP",
                "n": int(bal["rooms"]),
                "seats": bal["seats"],
                "q": round(float(bal["q"]), 3),
                "p": round(float(bal["p"]), 4),
                "es": {
                    seat: round(float(val), 4)
                    for seat, val in (bal.get("expected_seats") or {}).items()
                },
            }
        else:
            motion_balance_out[str(m_idx)] = {
                "fmt": fmt,
                "n": int(bal["rooms"]),
                "pw": round(float(bal["prop_wins"]), 3),
                "ow": round(float(bal["opp_wins"]), 3),
                "chi2": round(float(bal["chi2"]), 3),
                "p": round(float(bal["p"]), 4),
                "ep": round(float(bal["expected_prop"]), 4),
            }

    by_debater: Dict[str, List[List[Any]]] = {}
    for slug in sorted(exported_speeches_by_slug):
        sp_list, deltas_map = exported_speeches_by_slug[slug]
        indexed_rows: List[Tuple[Tuple[Any, ...], List[Any]]] = []
        for idx, sp in enumerate(sp_list):
            m_idx: Optional[int] = m_to_idx[sp.motion_id] if sp.motion_id else None
            t_idx = t_to_idx[sp.tournament_name]
            d_tuple = deltas_map.get(idx)
            if d_tuple is not None:
                s_d: Optional[float] = round(d_tuple[0], 3)
                w_d: Optional[float] = round(d_tuple[1], 3) if d_tuple[1] is not None else None
                c_d: Optional[float] = round(d_tuple[2], 3)
            else:
                s_d = w_d = c_d = None

            row: List[Any] = [
                m_idx,
                t_idx,
                sp.date or "",
                sp.format,
                sp.round_label or "",
                sp.side,
                round(float(sp.result), 3) if sp.result is not None else None,
                sp.result_label or "",
                round(float(sp.score), 2) if sp.score is not None else None,
                s_d,
                w_d,
                c_d,
                sp.room_id,
                bool(sp.is_reply),
                bool(sp.is_klubovka),
            ]
            # Sort deterministically: newest date first, then tournament, round, substantive before reply
            sort_key = (
                sp.date or "",
                sp.tournament_name,
                sp.round_label or "",
                0 if not sp.is_reply else 1,
                sp.motion_id or "",
                float(sp.score) if sp.score is not None else -1.0,
            )
            indexed_rows.append((sort_key, row))

        indexed_rows.sort(
            key=lambda pair: (
                pair[0][0],  # date
                pair[0][1],  # tournament
                pair[0][2],  # round_label
            ),
            reverse=True,
        )
        # Keep deterministic tie-break order within same (date, tournament, round_label)
        indexed_rows.sort(key=lambda pair: (pair[0][3], pair[0][4], pair[0][5]))
        indexed_rows.sort(key=lambda pair: (pair[0][0], pair[0][1], pair[0][2]), reverse=True)
        by_debater[slug] = [row for _, row in indexed_rows]

    speeches_out.clear()
    speeches_out.update(
        {
            "schema_version": SPEECHES_SCHEMA_VERSION,
            "generated_at": generated_at,
            "tournaments": tournaments_list,
            "motions": motions_list,
            "untagged_motions": untagged_motions,
            "motion_balance": motion_balance_out,
            "by_debater": by_debater,
        }
    )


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
