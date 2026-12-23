"""Tabbycat (CalicoTab) scraper for WSDC and BP tournaments, including API v1 motions and speech linking."""

from __future__ import annotations

import html
import json
import logging
import re
from collections import defaultdict
from typing import Any, Dict, List, Optional, Set, Tuple
from urllib.parse import urljoin, urlparse

from bs4 import BeautifulSoup

from scraper.http_client import CachedHttpClient
from scraper.models import (
    MotionRecord,
    SpeakerTournamentResult,
    SpeechRecord,
    TournamentData,
    VALID_SPECIAL_EVENTS,
)
from scraper.motions import clean_motion_display_text, make_motion_record, normalize_motion_field
from scraper.normalize import normalize_name

logger = logging.getLogger(__name__)

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_ROUND_COL_RE = re.compile(r"^R(\d+)$", re.IGNORECASE)
_ROUND_URL_SEQ_RE = re.compile(r"/rounds/(\d+)/?$")
_SPEAK_TOOLTIP_RE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s+for\s+(.+?)\s*$")
_BR_SPLIT_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_DIGITS_RE = re.compile(r"\d+")

_BP_SIDE_POSITIONS: Dict[str, Tuple[str, str]] = {
    "opening government": ("PM", "DPM"),
    "opening opposition": ("LO", "DLO"),
    "closing government": ("MG", "GW"),
    "closing opposition": ("MO", "OW"),
}
_WSDC_ORDER_POSITIONS = ("1st", "2nd", "3rd", "Reply")


def resolve_tabbycat_root(url: str) -> str:
    """Normalize any Tabbycat tournament URL to its tournament root (e.g. https://host/_/)."""
    parsed = urlparse(url.strip())
    scheme = parsed.scheme or "https"
    netloc = parsed.netloc
    segs = [s for s in parsed.path.split("/") if s]
    if segs and segs[0] not in ("tab", "results", "participants", "api", "break", "motions"):
        slug = segs[0]
    else:
        slug = "_"
    return f"{scheme}://{netloc}/{slug}/"


def resolve_tabbycat_api_base(root_url: str) -> str:
    """Derive Tabbycat REST API v1 tournament base URL from a tournament root URL."""
    parsed = urlparse(root_url)
    segs = [s for s in parsed.path.split("/") if s]
    slug = segs[0] if segs else "_"
    return f"{parsed.scheme}://{parsed.netloc}/api/v1/tournaments/{slug}"


def _strip_html(value: str) -> str:
    return html.unescape(_HTML_TAG_RE.sub("", value or "")).strip()


def _extract_vue_tables(page_html: str) -> Optional[List[Dict[str, Any]]]:
    soup = BeautifulSoup(page_html, "html.parser")
    script = soup.find("script", id="vue-tables-data")
    if not script or not script.string:
        return None
    try:
        parsed = json.loads(script.string)
        return parsed if isinstance(parsed, list) else None
    except json.JSONDecodeError as exc:
        logger.warning("Failed to decode vue-tables-data JSON: %s", exc)
        return None


def _parse_float_cell(cell: Dict[str, Any]) -> Optional[float]:
    sort_val = cell.get("sort")
    if isinstance(sort_val, (int, float)):
        return float(sort_val)
    text = _strip_html(str(cell.get("text", "")))
    if not text or text in ("—", "-", "N/A"):
        return None
    try:
        return float(text)
    except ValueError:
        return None


def _parse_rank_cell(cell: Dict[str, Any]) -> Optional[int]:
    sort_val = cell.get("sort")
    if isinstance(sort_val, (int, float)):
        return int(sort_val)
    text = _strip_html(str(cell.get("text", "")))
    match = _DIGITS_RE.search(text)
    return int(match.group(0)) if match else None


def build_tabbycat_motion_index(
    motions_json: Optional[Any],
    rounds_json: Optional[Any],
    *,
    tournament_name: str,
) -> Dict[str, Any]:
    """Build lookup tables for Tabbycat API v1 rounds and motions (including infoslides)."""
    round_info_by_seq: Dict[int, Dict[str, Any]] = {}
    round_seq_by_label: Dict[str, int] = {}

    if isinstance(rounds_json, list):
        for r in rounds_json:
            if not isinstance(r, dict):
                continue
            seq = r.get("seq")
            if not isinstance(seq, int):
                continue
            round_info_by_seq[seq] = r
            abbr = str(r.get("abbreviation") or "").strip().lower()
            name = str(r.get("name") or "").strip().lower()
            if abbr:
                round_seq_by_label[abbr] = seq
            if name:
                round_seq_by_label[name] = seq
            round_seq_by_label[f"r{seq}"] = seq

    motions_by_hash: Dict[str, MotionRecord] = {}
    motions_by_round_seq: Dict[int, List[MotionRecord]] = defaultdict(list)
    motion_by_norm_text: Dict[str, MotionRecord] = {}
    motion_by_round_and_ref: Dict[Tuple[int, str], List[MotionRecord]] = defaultdict(list)

    if isinstance(motions_json, list):
        for m in motions_json:
            if not isinstance(m, dict):
                continue
            raw_text = str(m.get("text") or "")
            raw_info = str(m.get("info_slide_plain") or m.get("info_slide") or "")
            record = make_motion_record(raw_text, raw_info, source=f"tabbycat:{tournament_name}")
            if record is None:
                continue

            if record.motion_hash in motions_by_hash:
                record = motions_by_hash[record.motion_hash]
            else:
                motions_by_hash[record.motion_hash] = record

            norm_text = normalize_motion_field(raw_text)
            if norm_text:
                motion_by_norm_text[norm_text] = record

            ref_lower = clean_motion_display_text(str(m.get("reference") or "")).lower()
            for r_entry in m.get("rounds") or []:
                if not isinstance(r_entry, dict):
                    continue
                r_url = str(r_entry.get("round") or "")
                match = _ROUND_URL_SEQ_RE.search(r_url)
                if not match:
                    continue
                r_seq = int(match.group(1))
                if record not in motions_by_round_seq[r_seq]:
                    motions_by_round_seq[r_seq].append(record)
                if ref_lower and record not in motion_by_round_and_ref[(r_seq, ref_lower)]:
                    motion_by_round_and_ref[(r_seq, ref_lower)].append(record)

    return {
        "round_info_by_seq": round_info_by_seq,
        "round_seq_by_label": round_seq_by_label,
        "motions_by_hash": motions_by_hash,
        "motions_by_round_seq": dict(motions_by_round_seq),
        "motion_by_norm_text": motion_by_norm_text,
        "motion_by_round_and_ref": dict(motion_by_round_and_ref),
    }


def parse_speaker_tab_html(
    page_html: str,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
    base_origin: str,
) -> Tuple[List[SpeakerTournamentResult], Set[str]]:
    """Parse a Tabbycat /_/tab/speaker/ HTML page into speaker results and team record URLs."""
    tables = _extract_vue_tables(page_html)
    if not tables:
        logger.warning("No vue-tables-data found for Tabbycat tournament '%s'.", tournament_name)
        return [], set()

    table = tables[0]
    head = table.get("head", [])
    rows = table.get("data", [])
    if not head or not rows:
        logger.warning("Empty speaker tab table for Tabbycat tournament '%s'.", tournament_name)
        return [], set()

    rank_idx: Optional[int] = None
    name_idx: Optional[int] = None
    team_idx: Optional[int] = None
    avg_idx: Optional[int] = None
    num_idx: Optional[int] = None
    round_indices: List[int] = []

    for idx, col in enumerate(head):
        key = str(col.get("key", "")).strip()
        title = str(col.get("title", "")).strip()
        tooltip = str(col.get("tooltip", "")).strip()
        key_l = key.lower()
        title_l = title.lower()
        tooltip_l = tooltip.lower()

        if key_l in ("rk", "rank") or tooltip_l == "rank":
            rank_idx = idx
        elif key_l == "name" or tooltip_l == "name":
            name_idx = idx
        elif key_l == "team" or tooltip_l == "team":
            team_idx = idx
        elif key_l == "avg" or title_l == "avg" or tooltip_l == "average":
            avg_idx = idx
        elif key_l == "num" or title_l == "num" or "number of speeches" in tooltip_l:
            num_idx = idx
        elif _ROUND_COL_RE.match(key) or _ROUND_COL_RE.match(title):
            round_indices.append(idx)

    if name_idx is None or avg_idx is None:
        logger.warning(
            "Missing required columns (name/avg) in Tabbycat tab for '%s'.", tournament_name
        )
        return [], set()

    results: List[SpeakerTournamentResult] = []
    team_urls: Set[str] = set()

    for row in rows:
        if not isinstance(row, list) or len(row) <= max(name_idx, avg_idx):
            continue

        raw_name = _strip_html(str(row[name_idx].get("text", "")))
        if not raw_name:
            continue

        avg_score = _parse_float_cell(row[avg_idx])
        if avg_score is None:
            continue

        rank = _parse_rank_cell(row[rank_idx]) if rank_idx is not None and rank_idx < len(row) else None

        speeches = 0
        if num_idx is not None and num_idx < len(row):
            num_val = _parse_float_cell(row[num_idx])
            if num_val is not None:
                speeches = int(round(num_val))
        if speeches <= 0 and round_indices:
            for r_idx in round_indices:
                if r_idx < len(row):
                    if _parse_float_cell(row[r_idx]) is not None:
                        speeches += 1
        if speeches <= 0:
            continue

        team_name: Optional[str] = None
        if team_idx is not None and team_idx < len(row):
            team_cell = row[team_idx]
            team_name = _strip_html(str(team_cell.get("text", ""))) or None
            popover = team_cell.get("popover") or {}
            for item in popover.get("content", []):
                link = item.get("link")
                if isinstance(link, str) and "/participants/team/" in link:
                    team_urls.add(urljoin(base_origin, link))

        results.append(
            SpeakerTournamentResult(
                speaker_name=raw_name,
                tournament_name=tournament_name,
                format=fmt,
                date=date_str,
                avg_score=avg_score,
                speeches=speeches,
                rank=rank,
                source="tabbycat",
                club_or_team=team_name,
            )
        )

    return results, team_urls


def extract_speaker_tab_round_speeches(
    page_html: str,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
    motion_index: Dict[str, Any],
) -> Tuple[List[SpeechRecord], List[str]]:
    """Extract round-by-round speeches from /_/tab/speaker/ (used in --fast mode).

    Only links a round to a motion when motions_released is True and exactly 1 motion
    exists for that round; otherwise sets motion_id=None and logs an ambiguity warning.
    """
    tables = _extract_vue_tables(page_html)
    if not tables:
        return [], []

    table = tables[0]
    head = table.get("head", [])
    rows = table.get("data", [])

    name_idx: Optional[int] = None
    round_cols: List[Tuple[int, str, int]] = []
    for idx, col in enumerate(head):
        key = str(col.get("key", "")).strip()
        title = str(col.get("title", "")).strip()
        tooltip = str(col.get("tooltip", "")).strip().lower()
        if key.lower() == "name" or tooltip == "name":
            name_idx = idx
            continue
        match = _ROUND_COL_RE.match(key) or _ROUND_COL_RE.match(title)
        if match:
            round_cols.append((idx, key or title, int(match.group(1))))

    if name_idx is None or not round_cols:
        return [], []

    round_info_by_seq = motion_index.get("round_info_by_seq", {})
    motions_by_round_seq = motion_index.get("motions_by_round_seq", {})

    round_motion_id: Dict[int, Optional[str]] = {}
    warnings: List[str] = []
    for _col_idx, r_label, seq in round_cols:
        r_info = round_info_by_seq.get(seq)
        round_motions = motions_by_round_seq.get(seq, [])
        if r_info is not None and not r_info.get("motions_released", False):
            round_motion_id[seq] = None
            warnings.append(
                f"[UNLINKED_MOTION] {tournament_name} {r_label}: motions_released=False; setting motion_id=null."
            )
        elif len(round_motions) == 1:
            round_motion_id[seq] = round_motions[0].motion_hash
        elif len(round_motions) > 1:
            round_motion_id[seq] = None
            warnings.append(
                f"[UNLINKED_MOTION] {tournament_name} {r_label}: {len(round_motions)} motions in round "
                "(possible motion vetoes/multi-motion round in --fast mode); setting motion_id=null."
            )
        else:
            round_motion_id[seq] = None
            warnings.append(
                f"[UNLINKED_MOTION] {tournament_name} {r_label}: no released motion found; setting motion_id=null."
            )

    speeches: List[SpeechRecord] = []
    for row in rows:
        if not isinstance(row, list) or name_idx >= len(row):
            continue
        raw_name = _strip_html(str(row[name_idx].get("text", "")))
        if not raw_name:
            continue
        for col_idx, r_label, seq in round_cols:
            if col_idx >= len(row):
                continue
            score = _parse_float_cell(row[col_idx])
            if score is None:
                continue
            speeches.append(
                SpeechRecord(
                    speaker_name=raw_name,
                    tournament_name=tournament_name,
                    format=fmt,
                    date=date_str,
                    score=score,
                    motion_id=round_motion_id.get(seq),
                    is_reply=False,
                    round_label=r_label,
                    source="tabbycat",
                )
            )
    return speeches, warnings


def parse_team_record_html(
    page_html: str,
    *,
    fmt: str,
) -> Tuple[Dict[str, Dict[str, int]], Dict[str, List[float]]]:
    """Parse a Tabbycat team record page for speaking positions and WSDC prelim reply scores.

    Returns:
      - positions: {raw_speaker_name: {position_label: count}}
      - wsdc_prelim_replies: {normalized_speaker_name: [reply_score, ...]}
    """
    positions: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    wsdc_prelim_replies: Dict[str, List[float]] = defaultdict(list)

    tables = _extract_vue_tables(page_html)
    if not tables:
        return {}, {}

    table = tables[0]
    head = table.get("head", [])
    rows = table.get("data", [])
    if not head or not rows:
        return {}, {}

    round_idx: Optional[int] = None
    speaks_idx: Optional[int] = None
    side_idx: Optional[int] = None

    for idx, col in enumerate(head):
        key = str(col.get("key", "")).strip().lower()
        title = str(col.get("title", "")).strip().lower()
        if key == "round" or title == "round":
            round_idx = idx
        elif key == "speaks" or title == "speaks":
            speaks_idx = idx
        elif key == "side" or title == "side":
            side_idx = idx

    if speaks_idx is None:
        return {}, {}

    for row in rows:
        if not isinstance(row, list) or speaks_idx >= len(row):
            continue

        round_text = (
            _strip_html(str(row[round_idx].get("text", "")))
            if round_idx is not None and round_idx < len(row)
            else ""
        )
        is_prelim = bool(_ROUND_COL_RE.match(round_text))

        side_text = (
            _strip_html(str(row[side_idx].get("text", ""))).lower()
            if side_idx is not None and side_idx < len(row)
            else ""
        )

        tooltip = str(row[speaks_idx].get("tooltip", ""))
        if not tooltip:
            continue

        parts = _BR_SPLIT_RE.split(tooltip)
        parsed_entries: List[Tuple[float, str]] = []
        for part in parts:
            clean_part = _strip_html(part)
            match = _SPEAK_TOOLTIP_RE.match(clean_part)
            if not match:
                continue
            try:
                score_val = float(match.group(1))
            except ValueError:
                continue
            speaker = match.group(2).strip()
            if speaker:
                parsed_entries.append((score_val, speaker))

        if fmt == "WSDC":
            for order_idx, (score_val, speaker) in enumerate(parsed_entries):
                if order_idx < len(_WSDC_ORDER_POSITIONS):
                    pos_label = _WSDC_ORDER_POSITIONS[order_idx]
                    positions[speaker][pos_label] += 1
                    if pos_label == "Reply" and is_prelim:
                        wsdc_prelim_replies[normalize_name(speaker)].append(score_val)
        elif fmt == "BP":
            side_roles = _BP_SIDE_POSITIONS.get(side_text)
            if side_roles:
                for order_idx, (_score_val, speaker) in enumerate(parsed_entries):
                    if order_idx < len(side_roles):
                        positions[speaker][side_roles[order_idx]] += 1

    return (
        {spk: dict(pos_map) for spk, pos_map in positions.items()},
        dict(wsdc_prelim_replies),
    )


def extract_team_record_speeches(
    page_html: str,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
    motion_index: Dict[str, Any],
) -> Tuple[List[SpeechRecord], Dict[str, MotionRecord], List[str]]:
    """Extract preliminary-round speeches and unambiguous motion links from a Tabbycat team record page.

    Matches each room's debated motion cell against the Tabbycat API v1 motion index to attach
    infoslides. Leaves motion_id=None and emits a warning whenever the round is unreleased,
    ballots/motions are hidden, or multiple motions exist without a room-level match.
    """
    tables = _extract_vue_tables(page_html)
    if not tables:
        return [], {}, []

    table = tables[0]
    head = table.get("head", [])
    rows = table.get("data", [])
    if not head or not rows:
        return [], {}, []

    round_idx: Optional[int] = None
    speaks_idx: Optional[int] = None
    motion_idx: Optional[int] = None

    for idx, col in enumerate(head):
        key = str(col.get("key", "")).strip().lower()
        title = str(col.get("title", "")).strip().lower()
        if key == "round" or title == "round":
            round_idx = idx
        elif key == "speaks" or title == "speaks":
            speaks_idx = idx
        elif key == "motion" or title == "motion":
            motion_idx = idx

    if speaks_idx is None:
        return [], {}, []

    round_info_by_seq = motion_index.get("round_info_by_seq", {})
    round_seq_by_label = motion_index.get("round_seq_by_label", {})
    motions_by_round_seq = motion_index.get("motions_by_round_seq", {})
    motion_by_norm_text = motion_index.get("motion_by_norm_text", {})
    motion_by_round_and_ref = motion_index.get("motion_by_round_and_ref", {})

    speeches: List[SpeechRecord] = []
    discovered_motions: Dict[str, MotionRecord] = {}
    warnings: List[str] = []

    for row in rows:
        if not isinstance(row, list) or speaks_idx >= len(row):
            continue

        round_text = (
            _strip_html(str(row[round_idx].get("text", "")))
            if round_idx is not None and round_idx < len(row)
            else ""
        )
        # Keep preliminary rounds so every speech z-score is normalized on the full tournament field
        if not _ROUND_COL_RE.match(round_text):
            continue

        tooltip = str(row[speaks_idx].get("tooltip", ""))
        if not tooltip:
            continue

        parsed_entries: List[Tuple[float, str]] = []
        for part in _BR_SPLIT_RE.split(tooltip):
            clean_part = _strip_html(part)
            match = _SPEAK_TOOLTIP_RE.match(clean_part)
            if not match:
                continue
            try:
                score_val = float(match.group(1))
            except ValueError:
                continue
            speaker = match.group(2).strip()
            if speaker:
                parsed_entries.append((score_val, speaker))

        if not parsed_entries:
            continue

        # Resolve unambiguous motion_id for this debate room
        round_seq = round_seq_by_label.get(round_text.lower())
        r_info = round_info_by_seq.get(round_seq) if round_seq is not None else None
        motion_id: Optional[str] = None

        if r_info is not None and not r_info.get("motions_released", False):
            warnings.append(
                f"[UNLINKED_MOTION] {tournament_name} {round_text}: motions_released=False; setting motion_id=null."
            )
        else:
            popover_motion_text = ""
            ref_text = ""
            if motion_idx is not None and motion_idx < len(row):
                m_cell = row[motion_idx]
                ref_text = clean_motion_display_text(str(m_cell.get("text") or ""))
                popover = m_cell.get("popover") or {}
                for item in popover.get("content") or []:
                    if isinstance(item, dict) and item.get("text"):
                        popover_motion_text = str(item["text"])
                        break

            matched_record: Optional[MotionRecord] = None
            if popover_motion_text:
                norm_pop = normalize_motion_field(popover_motion_text)
                matched_record = motion_by_norm_text.get(norm_pop)
                if matched_record is None and round_seq is not None and ref_text:
                    ref_matches = motion_by_round_and_ref.get((round_seq, ref_text.lower()), [])
                    if len(ref_matches) == 1:
                        matched_record = ref_matches[0]
                if matched_record is None:
                    # Fallback when Tabbycat API v1 is disabled/404 but team page displays full motion text
                    matched_record = make_motion_record(
                        popover_motion_text, "", source=f"tabbycat:{tournament_name}"
                    )
            elif round_seq is not None and ref_text:
                ref_matches = motion_by_round_and_ref.get((round_seq, ref_text.lower()), [])
                if len(ref_matches) == 1:
                    matched_record = ref_matches[0]
            elif motion_idx is None and round_seq is not None:
                # Only fall back to round-level motion when no motion column exists and round has exactly 1 motion
                round_motions = motions_by_round_seq.get(round_seq, [])
                if len(round_motions) == 1:
                    matched_record = round_motions[0]

            if matched_record is not None:
                motion_id = matched_record.motion_hash
                discovered_motions[matched_record.motion_hash] = matched_record
            else:
                warnings.append(
                    f"[UNLINKED_MOTION] {tournament_name} {round_text}: missing or ambiguous room motion "
                    f"(ref='{ref_text}'); setting motion_id=null."
                )

        for order_idx, (score_val, speaker) in enumerate(parsed_entries):
            is_reply = fmt == "WSDC" and order_idx == 3
            speeches.append(
                SpeechRecord(
                    speaker_name=speaker,
                    tournament_name=tournament_name,
                    format=fmt,
                    date=date_str,
                    score=score_val,
                    motion_id=motion_id,
                    is_reply=is_reply,
                    round_label=round_text,
                    source="tabbycat",
                )
            )

    return speeches, discovered_motions, warnings


def parse_special_event(raw_value: Any) -> Optional[str]:
    """Validate explicit special_event config ('wsdc' | 'eurosdc' | None); never guess from names."""
    if not isinstance(raw_value, str):
        return None
    cleaned = raw_value.strip().lower()
    return cleaned if cleaned in VALID_SPECIAL_EVENTS else None


def scrape_tabbycat_tournament(
    client: CachedHttpClient,
    source_cfg: Dict[str, Any],
    *,
    fetch_positions: bool = True,
) -> Optional[TournamentData]:
    """Scrape one configured Tabbycat tournament (speaker tab, API v1 motions, and optional team records)."""
    name = str(source_cfg["name"])
    url = str(source_cfg["url"])
    fmt = str(source_cfg["format"]).upper()
    year = source_cfg.get("year")
    date_str = str(year) if year is not None else ""
    special_event = parse_special_event(source_cfg.get("special_event"))

    root_url = resolve_tabbycat_root(url)
    parsed_root = urlparse(root_url)
    origin = f"{parsed_root.scheme}://{parsed_root.netloc}"
    speaker_tab_url = urljoin(root_url, "tab/speaker/")

    logger.info("Fetching Tabbycat %s speaker tab: %s", fmt, speaker_tab_url)
    tab_html = client.get_text(speaker_tab_url)
    if not tab_html:
        logger.warning("Tabbycat speaker tab unavailable for '%s' (%s) — skipping.", name, speaker_tab_url)
        return None

    results, team_urls = parse_speaker_tab_html(
        tab_html,
        tournament_name=name,
        fmt=fmt,
        date_str=date_str,
        base_origin=origin,
    )
    if not results:
        logger.warning("No speaker rows parsed for Tabbycat tournament '%s'.", name)
        return None

    # Fetch public Tabbycat REST API v1 motions + rounds metadata (for infoslides & release/veto checks)
    api_base = resolve_tabbycat_api_base(root_url)
    motions_json = client.get_json(f"{api_base}/motions")
    rounds_json = client.get_json(f"{api_base}/rounds")
    motion_index = build_tabbycat_motion_index(motions_json, rounds_json, tournament_name=name)

    combined_positions: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    combined_replies: Dict[str, List[float]] = defaultdict(list)
    combined_speeches: List[SpeechRecord] = []
    combined_motions: Dict[str, MotionRecord] = dict(motion_index.get("motions_by_hash", {}))
    unlinked_warnings: List[str] = []

    if fetch_positions and team_urls:
        logger.info(
            "Fetching %d Tabbycat team record pages for '%s' (positions, motions%s)...",
            len(team_urls),
            name,
            " & WSDC replies" if fmt == "WSDC" else "",
        )
        seen_speech_keys: Set[Tuple[str, str, str, bool]] = set()
        for team_url in sorted(team_urls):
            team_html = client.get_text(team_url)
            if not team_html:
                continue
            team_pos, team_replies = parse_team_record_html(team_html, fmt=fmt)
            for spk, pos_counts in team_pos.items():
                for pos, cnt in pos_counts.items():
                    combined_positions[spk][pos] += cnt
            for norm_spk, rep_scores in team_replies.items():
                combined_replies[norm_spk].extend(rep_scores)

            team_speeches, team_motions, team_warnings = extract_team_record_speeches(
                team_html,
                tournament_name=name,
                fmt=fmt,
                date_str=date_str,
                motion_index=motion_index,
            )
            combined_motions.update(team_motions)
            unlinked_warnings.extend(team_warnings)
            for sp in team_speeches:
                dedup_key = (team_url, sp.round_label, normalize_name(sp.speaker_name), sp.is_reply)
                if dedup_key not in seen_speech_keys:
                    seen_speech_keys.add(dedup_key)
                    combined_speeches.append(sp)

        # Attach WSDC preliminary reply averages to speaker results
        if fmt == "WSDC" and combined_replies:
            seen_norm: Set[str] = set()
            for r in results:
                norm_key = normalize_name(r.speaker_name)
                seen_norm.add(norm_key)
                rep_scores = combined_replies.get(norm_key)
                if rep_scores:
                    r.reply_speeches = len(rep_scores)
                    r.reply_avg_score = sum(rep_scores) / len(rep_scores)

            # Include rare reply-only speakers who didn't deliver a substantive speech
            norm_to_raw = {normalize_name(spk): spk for spk in combined_positions}
            for norm_key, rep_scores in combined_replies.items():
                if norm_key not in seen_norm and rep_scores:
                    results.append(
                        SpeakerTournamentResult(
                            speaker_name=norm_to_raw.get(norm_key, norm_key),
                            tournament_name=name,
                            format=fmt,
                            date=date_str,
                            avg_score=0.0,
                            speeches=0,
                            rank=None,
                            reply_avg_score=sum(rep_scores) / len(rep_scores),
                            reply_speeches=len(rep_scores),
                            source="tabbycat",
                        )
                    )
    else:
        # --fast mode: extract round-by-round scores from speaker tab and link only unambiguous 1-motion rounds
        fast_speeches, fast_warnings = extract_speaker_tab_round_speeches(
            tab_html,
            tournament_name=name,
            fmt=fmt,
            date_str=date_str,
            motion_index=motion_index,
        )
        combined_speeches.extend(fast_speeches)
        unlinked_warnings.extend(fast_warnings)

    # Keep only motions actually referenced by linked speeches in this tournament
    referenced_hashes = {s.motion_id for s in combined_speeches if s.motion_id}
    used_motions = {h: m for h, m in combined_motions.items() if h in referenced_hashes}

    return TournamentData(
        name=name,
        format=fmt,
        date=date_str,
        source="tabbycat",
        results=results,
        positions={spk: dict(pos_map) for spk, pos_map in combined_positions.items()},
        speeches=combined_speeches,
        motions=used_motions,
        unlinked_motion_warnings=sorted(set(unlinked_warnings)),
        special_event=special_event,
    )
