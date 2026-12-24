"""Tabbycat (CalicoTab) scraper for WSDC and BP tournaments, including API v1 motions and speech linking."""

from __future__ import annotations

import csv
import hashlib
import html
import json
import logging
import re
from collections import defaultdict
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Set, Tuple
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
from scraper.normalize import normalize_name, slugify_name

logger = logging.getLogger(__name__)

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_ROUND_COL_RE = re.compile(r"^R(\d+)$", re.IGNORECASE)
_ROUND_URL_SEQ_RE = re.compile(r"/rounds/(\d+)/?$")
_TEAM_ID_PATH_RE = re.compile(r"/participants/team/(\d+)/?")
_SPEAK_TOOLTIP_RE = re.compile(r"^\s*([0-9]+(?:\.[0-9]+)?)\s+for\s+(.+?)\s*$")
_BR_SPLIT_RE = re.compile(r"<br\s*/?>", re.IGNORECASE)
_DIGITS_RE = re.compile(r"\d+")
_WS_COLLAPSE_RE = re.compile(r"\s+")

_BP_SEATS = ("OG", "OO", "CG", "CO")
_BP_SIDE_NORMALIZED: Dict[str, str] = {
    "opening government": "OG",
    "opening opposition": "OO",
    "closing government": "CG",
    "closing opposition": "CO",
}
_TWO_TEAM_SIDE_NORMALIZED: Dict[str, str] = {
    "proposition": "prop",
    "government": "prop",
    "affirmative": "prop",
    "prop": "prop",
    "gov": "prop",
    "aff": "prop",
    "opposition": "opp",
    "negative": "opp",
    "opp": "opp",
    "neg": "opp",
}
_TABBYCAT_SKIP_RESULT_MARKERS = ("bye", "forfeit", "walkover", "absent", "unplayed")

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


_TABLES_DATA_RE = re.compile(r"\btablesData\s*:\s*")


def _extract_vue_tables(page_html: str) -> Optional[List[Dict[str, Any]]]:
    soup = BeautifulSoup(page_html, "html.parser")
    script = soup.find("script", id="vue-tables-data")
    if script and script.string:
        try:
            parsed = json.loads(script.string)
            return parsed if isinstance(parsed, list) else None
        except json.JSONDecodeError as exc:
            logger.warning("Failed to decode vue-tables-data JSON: %s", exc)
            return None

    # Fallback for older Tabbycat 2.x hosts (e.g., tab.debates.fi) that embed
    # `window.vueData = { tablesData: [...] }` in an inline <script> tag.
    decoder = json.JSONDecoder()
    for sc in soup.find_all("script"):
        body = sc.string or sc.get_text() or ""
        if "tablesData" not in body:
            continue
        m = _TABLES_DATA_RE.search(body)
        if not m:
            continue
        try:
            parsed, _end = decoder.raw_decode(body, m.end())
            if isinstance(parsed, list):
                return parsed
        except json.JSONDecodeError as exc:
            logger.warning("Failed to decode Tabbycat 2.x tablesData JSON: %s", exc)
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


def _normalize_tabbycat_side(raw_side: str) -> Optional[str]:
    """Normalize Tabbycat raw side labels; returns None for 'Bye' or unrecognized/empty cells."""
    cleaned = _WS_COLLAPSE_RE.sub(" ", (raw_side or "").strip()).lower()
    if not cleaned or cleaned in ("bye", "—", "-", "–", "n/a"):
        return None
    if cleaned in _BP_SIDE_NORMALIZED:
        return _BP_SIDE_NORMALIZED[cleaned]
    if cleaned in _TWO_TEAM_SIDE_NORMALIZED:
        return _TWO_TEAM_SIDE_NORMALIZED[cleaned]
    return None


def _extract_team_id(raw_url: Optional[str]) -> Optional[str]:
    """Extract canonical integer team ID string from any Tabbycat /participants/team/<id>/ URL or path."""
    if not raw_url:
        return None
    match = _TEAM_ID_PATH_RE.search(str(raw_url))
    return match.group(1) if match else None


def _parse_tabbycat_result(
    rc: Mapping[str, Any],
    *,
    fmt: str,
    side: Optional[str],
) -> Tuple[Optional[float], str]:
    """Parse Tabbycat team-record result cell into (normalized_result, result_label).

    - Skips Bye / unplayed / forfeit / missing-result rows -> (None, '').
    - WSDC: chevron-up / 'Won' -> (1.0, 'W'); chevron-down / 'Lost' -> (0.0, 'L').
    - BP: '1st' -> (1.0, '1st'), '2nd' -> (2/3, '2nd'), '3rd' -> (1/3, '3rd'), '4th' -> (0.0, '4th').
    """
    if side is None or not isinstance(rc, Mapping):
        return None, ""
    res_text = _strip_html(str(rc.get("text", "")))
    res_low = res_text.lower().strip()
    popover = rc.get("popover") or {}
    pop_title = str(popover.get("title") or "").strip() if isinstance(popover, Mapping) else ""
    pop_title_low = pop_title.lower()

    if res_low in ("", "—", "-", "–", "n/a", "bye"):
        return None, ""
    if any(m in res_low or m in pop_title_low for m in _TABBYCAT_SKIP_RESULT_MARKERS):
        return None, ""

    is_bp = (fmt.upper() == "BP") or (side in _BP_SEATS)
    if is_bp:
        bp_map = {
            "1st": (1.0, "1st"),
            "2nd": (2.0 / 3.0, "2nd"),
            "3rd": (1.0 / 3.0, "3rd"),
            "4th": (0.0, "4th"),
        }
        return bp_map.get(res_low, (None, ""))

    icon = str(rc.get("icon") or "").strip().lower()
    if icon == "chevron-up" or pop_title_low.startswith("won"):
        return 1.0, "W"
    if icon == "chevron-down" or pop_title_low.startswith("lost"):
        return 0.0, "L"

    sort_val = rc.get("sort")
    if sort_val == 2:
        return 1.0, "W"
    if sort_val == 1:
        return 0.0, "L"
    return None, ""


def extract_team_record_speeches(
    page_html: str,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
    motion_index: Dict[str, Any],
    team_url: Optional[str] = None,
) -> Tuple[List[SpeechRecord], Dict[str, MotionRecord], List[str]]:
    """Extract preliminary-round speeches, side, result, canonical room_id, and motion links from a Tabbycat team page.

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
    side_idx: Optional[int] = None
    result_idx: Optional[int] = None

    for idx, col in enumerate(head):
        key = str(col.get("key", "")).strip().lower()
        title = str(col.get("title", "")).strip().lower()
        if key == "round" or title == "round":
            round_idx = idx
        elif key == "speaks" or title == "speaks":
            speaks_idx = idx
        elif key == "motion" or title == "motion":
            motion_idx = idx
        elif key == "side" or title == "side":
            side_idx = idx
        elif key == "result" or title == "result":
            result_idx = idx

    if speaks_idx is None:
        return [], {}, []

    round_info_by_seq = motion_index.get("round_info_by_seq", {})
    round_seq_by_label = motion_index.get("round_seq_by_label", {})
    motions_by_round_seq = motion_index.get("motions_by_round_seq", {})
    motion_by_norm_text = motion_index.get("motion_by_norm_text", {})
    motion_by_round_and_ref = motion_index.get("motion_by_round_and_ref", {})

    self_team_id = _extract_team_id(team_url)
    t_slug = slugify_name(tournament_name) or "tab"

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

        # Parse side, result, canonical room_id, and opponent names
        raw_side_text = (
            _strip_html(str(row[side_idx].get("text", "")))
            if side_idx is not None and side_idx < len(row)
            else ""
        )
        side = _normalize_tabbycat_side(raw_side_text)
        rc = row[result_idx] if result_idx is not None and result_idx < len(row) else {}
        res_val, res_label = _parse_tabbycat_result(rc, fmt=fmt, side=side)

        # Bye / unplayed / forfeit / missing-result rows: force side=None, result=None, room_id=None
        room_id: Optional[str] = None
        row_opponents: List[str] = []
        if side is None or res_val is None:
            side = None
            res_val = None
            res_label = ""
        else:
            norm_round = round_text.strip().upper()
            popover = rc.get("popover") if isinstance(rc, Mapping) else None
            pop_content = (popover.get("content") or []) if isinstance(popover, Mapping) else []
            is_bp_row = (fmt.upper() == "BP") or (side in _BP_SEATS)

            if is_bp_row:
                teams_blob = ""
                for item in pop_content:
                    if not isinstance(item, Mapping):
                        continue
                    txt = str(item.get("text") or "")
                    if "Teams in debate" in txt or "(OG)" in txt or "(OO)" in txt or "(CG)" in txt or "(CO)" in txt:
                        teams_blob = txt
                        break
                if teams_blob:
                    team_lines = [
                        _WS_COLLAPSE_RE.sub(" ", _strip_html(seg)).strip().lower()
                        for seg in _BR_SPLIT_RE.split(teams_blob)
                        if seg.strip() and "teams in debate" not in seg.lower()
                    ]
                    team_lines = [ln for ln in team_lines if ln]
                    if len(team_lines) >= 2:
                        digest = hashlib.sha256("|".join(sorted(team_lines)).encode("utf-8")).hexdigest()[:12]
                        room_id = f"tc:{t_slug}:{norm_round}:bp-{digest}"
            else:
                opp_team_id: Optional[str] = None
                opp_names_set: Set[str] = set()
                for item in pop_content:
                    if not isinstance(item, Mapping):
                        continue
                    lk = item.get("link")
                    if isinstance(lk, str) and "/participants/team/" in lk:
                        if opp_team_id is None:
                            opp_team_id = _extract_team_id(lk)
                    elif item.get("text"):
                        raw_opp = _strip_html(str(item["text"]))
                        if raw_opp and not raw_opp.lower().startswith("view "):
                            for piece in raw_opp.split(","):
                                cleaned_opp = piece.strip()
                                if cleaned_opp:
                                    opp_names_set.add(cleaned_opp)
                row_opponents = sorted(opp_names_set)
                if self_team_id and opp_team_id and self_team_id != opp_team_id:
                    lo, hi = sorted((int(self_team_id), int(opp_team_id)))
                    room_id = f"tc:{t_slug}:{norm_round}:{lo}-{hi}"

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

        row_speakers = [spk for _, spk in parsed_entries]
        bp_roles = _BP_SIDE_POSITIONS.get(raw_side_text.strip().lower())

        for order_idx, (score_val, speaker) in enumerate(parsed_entries):
            is_reply = fmt == "WSDC" and order_idx == 3
            pos_label: Optional[str] = None
            if fmt == "WSDC" and order_idx < len(_WSDC_ORDER_POSITIONS):
                pos_label = _WSDC_ORDER_POSITIONS[order_idx]
            elif fmt == "BP" and bp_roles and order_idx < len(bp_roles):
                pos_label = bp_roles[order_idx]

            teammates = (
                sorted({s for s in row_speakers if s != speaker})
                if side is not None and res_val is not None
                else []
            )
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
                    side=side,
                    result=res_val,
                    result_label=res_label,
                    room_id=room_id,
                    position=pos_label,
                    teammates=teammates,
                    opponents=list(row_opponents),
                )
            )

    return speeches, discovered_motions, warnings


def populate_tabbycat_motion_balance_and_opponents(tournament: TournamentData) -> None:
    """Populate full-field motion_balance and room-grouped opponents across ALL speeches in a Tabbycat tournament.

    Must run across the full international field BEFORE greybox_only archive pruning.
    - Every room-grouping loop is guarded by `if sp.room_id:`.
    - WSDC schema per canonical motion_hash: {"format": "WSDC", "rooms": int, "prop_wins": float, "opp_wins": float}.
    - BP schema per canonical motion_hash: RAW BP points (3, 2, 1, 0) in
      {"format": "BP", "rooms": int, "seats": {"OG": [sum_raw_pts, count], "OO": [...], "CG": [...], "CO": [...]}}.
    """
    by_room: Dict[str, List[SpeechRecord]] = defaultdict(list)
    for sp in tournament.speeches:
        if sp.room_id:
            by_room[sp.room_id].append(sp)

    # 1. Enrich opponents by room grouping (especially BP 4-team rooms, plus WSDC cross-check)
    for room_speeches in by_room.values():
        speakers_by_side: Dict[str, Set[str]] = defaultdict(set)
        for sp in room_speeches:
            if sp.side:
                name = sp.speaker_name.strip()
                if name:
                    speakers_by_side[sp.side].add(name)
        for sp in room_speeches:
            if not sp.side:
                continue
            self_name = sp.speaker_name.strip()
            opp_set: Set[str] = set(sp.opponents)
            for other_side, other_names in speakers_by_side.items():
                if other_side != sp.side:
                    opp_set.update(other_names)
            opp_set.discard(self_name)
            sp.opponents = sorted(opp_set)

    # 2. Full-field motion_balance keyed by canonical SHA-256 motion_hash
    if tournament.format.upper() == "BP":
        # Deduplicate each (motion_id, room_id, seat) -> RAW BP points (3, 2, 1, 0)
        bp_room_seats: Dict[str, Dict[str, Dict[str, float]]] = defaultdict(lambda: defaultdict(dict))
        for sp in tournament.speeches:
            if not sp.room_id or not sp.motion_id or sp.side not in _BP_SEATS or sp.result is None:
                continue
            raw_pts = float(round(float(sp.result) * 3.0))
            if raw_pts < 0.0 or raw_pts > 3.0:
                continue
            bp_room_seats[sp.motion_id][sp.room_id].setdefault(sp.side, raw_pts)

        balance_out: Dict[str, Dict[str, Any]] = {}
        for m_hash in sorted(bp_room_seats):
            rooms_map = bp_room_seats[m_hash]
            seats_acc: Dict[str, List[float]] = {seat: [0.0, 0] for seat in _BP_SEATS}
            valid_rooms = 0
            for room_seats in rooms_map.values():
                if not room_seats:
                    continue
                valid_rooms += 1
                for seat, pts in room_seats.items():
                    seats_acc[seat][0] += pts
                    seats_acc[seat][1] += 1
            if valid_rooms > 0:
                balance_out[m_hash] = {
                    "format": "BP",
                    "rooms": valid_rooms,
                    "seats": {
                        seat: [round(seats_acc[seat][0], 3), int(seats_acc[seat][1])]
                        for seat in _BP_SEATS
                    },
                }
        tournament.motion_balance = balance_out
    else:
        # 2-team (WSDC / KP): deduplicate each (motion_id, room_id) -> inferred room winner
        two_team_outcomes: Dict[str, Dict[str, Set[str]]] = defaultdict(lambda: defaultdict(set))
        for sp in tournament.speeches:
            if not sp.room_id or not sp.motion_id or sp.side not in ("prop", "opp") or sp.result is None:
                continue
            if abs(sp.result - 0.5) < 1e-6:
                outcome = "draw"
            elif (sp.side == "prop" and sp.result >= 0.5) or (sp.side == "opp" and sp.result < 0.5):
                outcome = "prop"
            else:
                outcome = "opp"
            two_team_outcomes[sp.motion_id][sp.room_id].add(outcome)

        balance_out = {}
        for m_hash in sorted(two_team_outcomes):
            rooms_cnt = 0
            prop_wins = 0.0
            opp_wins = 0.0
            for outs in two_team_outcomes[m_hash].values():
                if len(outs) != 1:
                    continue
                only = next(iter(outs))
                rooms_cnt += 1
                if only == "prop":
                    prop_wins += 1.0
                elif only == "opp":
                    opp_wins += 1.0
                elif only == "draw":
                    prop_wins += 0.5
                    opp_wins += 0.5
            if rooms_cnt > 0:
                balance_out[m_hash] = {
                    "format": tournament.format.upper(),
                    "rooms": rooms_cnt,
                    "prop_wins": round(prop_wins, 3),
                    "opp_wins": round(opp_wins, 3),
                }
        tournament.motion_balance = balance_out


def parse_manual_speaker_csv(
    csv_path: Path,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
    motion_index: Optional[Dict[str, Any]] = None,
) -> Tuple[List[SpeakerTournamentResult], List[SpeechRecord], List[str]]:
    """Parse a manual Tabbycat/Sheets speaker tab CSV fallback with strict multi-table deduplication.

    - Supports dynamic column positions (Rank, Name, Team, R1..R8, Avg, Num).
    - Deduplicates repeated speakers across multi-table sheets (e.g. Overall + ESL + EFL) by
      normalized (name, team), keeping the entry with the most speeches (or first on tie).
    - Skips blank lines, repeated headers, and non-speaking rows (Num == 0 or Avg missing/'—').
    - When motion_index is provided, links R1..Rn scores to unambiguously released single-motion rounds.
    """
    if not csv_path.is_file():
        logger.warning("Manual speaker CSV not found: %s", csv_path)
        return [], [], []

    raw_rows = list(csv.reader(csv_path.read_text(encoding="utf-8-sig").splitlines()))
    if not raw_rows:
        return [], [], []

    def _parse_float_str(val: str) -> Optional[float]:
        s = (val or "").strip().replace(",", ".")
        if not s or s in ("—", "-", "–", "N/A", "n/a"):
            return None
        try:
            return float(s)
        except ValueError:
            return None

    def _parse_int_str(val: str) -> Optional[int]:
        m = _DIGITS_RE.search(val or "")
        return int(m.group(0)) if m else None

    def _locate_columns(hdr: List[str]) -> Optional[Dict[str, Any]]:
        norm_hdr = [c.strip().lower() for c in hdr]
        if "name" not in norm_hdr or "avg" not in norm_hdr:
            return None
        rank_i: Optional[int] = None
        name_i: Optional[int] = None
        team_i: Optional[int] = None
        avg_i: Optional[int] = None
        num_i: Optional[int] = None
        round_cols: List[Tuple[int, str, int]] = []

        for idx, col in enumerate(norm_hdr):
            if col in ("rank", "rk") and rank_i is None:
                rank_i = idx
            elif col == "name" and name_i is None:
                name_i = idx
            elif col in ("team", "institution", "country") and team_i is None:
                team_i = idx
            elif col in ("avg", "average") and avg_i is None:
                avg_i = idx
            elif col in ("num", "speeches", "count") and num_i is None:
                num_i = idx
            else:
                rm = _ROUND_COL_RE.match(col)
                if rm:
                    round_cols.append((idx, hdr[idx].strip().upper(), int(rm.group(1))))

        if name_i is None or avg_i is None:
            return None
        return {
            "rank_i": rank_i,
            "name_i": name_i,
            "team_i": team_i,
            "avg_i": avg_i,
            "num_i": num_i,
            "round_cols": round_cols,
        }

    cols: Optional[Dict[str, Any]] = None
    # Deduplicate by (normalize_name(name), normalize_name(team)) -> (SpeakerTournamentResult, [(round_label, seq, score)])
    dedup_records: Dict[Tuple[str, str], Tuple[SpeakerTournamentResult, List[Tuple[str, int, float]]]] = {}
    dedup_order: List[Tuple[str, str]] = []

    for row in raw_rows:
        if not row or not any(cell.strip() for cell in row):
            continue
        maybe_cols = _locate_columns(row)
        if maybe_cols is not None:
            cols = maybe_cols
            continue
        if cols is None:
            continue

        name_i = cols["name_i"]
        avg_i = cols["avg_i"]
        if len(row) <= max(name_i, avg_i):
            continue

        raw_name = row[name_i].strip()
        if not raw_name or raw_name.lower() == "name":
            continue

        avg_val = _parse_float_str(row[avg_i])
        if avg_val is None:
            continue

        team_i = cols["team_i"]
        team_name = row[team_i].strip() if team_i is not None and team_i < len(row) and row[team_i].strip() else None

        rank_i = cols["rank_i"]
        rank_val = _parse_int_str(row[rank_i]) if rank_i is not None and rank_i < len(row) else None

        round_scores: List[Tuple[str, int, float]] = []
        for r_idx, r_label, r_seq in cols["round_cols"]:
            if r_idx < len(row):
                sc = _parse_float_str(row[r_idx])
                if sc is not None:
                    round_scores.append((r_label, r_seq, sc))

        num_i = cols["num_i"]
        speeches = 0
        if num_i is not None and num_i < len(row):
            num_val = _parse_float_str(row[num_i])
            if num_val is not None:
                speeches = int(round(num_val))
        if speeches <= 0:
            speeches = len(round_scores)
        if speeches <= 0:
            continue

        dedup_key = (normalize_name(raw_name), normalize_name(team_name or ""))
        if not dedup_key[0]:
            continue

        candidate = SpeakerTournamentResult(
            speaker_name=raw_name,
            tournament_name=tournament_name,
            format=fmt,
            date=date_str,
            avg_score=avg_val,
            speeches=speeches,
            rank=rank_val,
            source="tabbycat",
            club_or_team=team_name,
        )

        if dedup_key not in dedup_records:
            dedup_records[dedup_key] = (candidate, round_scores)
            dedup_order.append(dedup_key)
        else:
            prev_res, prev_rounds = dedup_records[dedup_key]
            # Keep whichever table entry has more recorded speeches/rounds (first wins on tie)
            if (candidate.speeches, len(round_scores)) > (prev_res.speeches, len(prev_rounds)):
                dedup_records[dedup_key] = (candidate, round_scores)

    results = [dedup_records[k][0] for k in dedup_order]

    # Link round-by-round scores to unambiguously released API v1 motions when available
    speeches_out: List[SpeechRecord] = []
    warnings: List[str] = []
    if motion_index:
        round_info_by_seq = motion_index.get("round_info_by_seq", {})
        motions_by_round_seq = motion_index.get("motions_by_round_seq", {})
        round_motion_id: Dict[int, Optional[str]] = {}
        observed_seqs = sorted({seq for k in dedup_order for _, seq, _ in dedup_records[k][1]})
        for seq in observed_seqs:
            r_info = round_info_by_seq.get(seq)
            r_motions = motions_by_round_seq.get(seq, [])
            if r_info is not None and not r_info.get("motions_released", False):
                round_motion_id[seq] = None
                warnings.append(
                    f"[UNLINKED_MOTION] {tournament_name} R{seq}: motions_released=False; setting motion_id=null."
                )
            elif len(r_motions) == 1:
                round_motion_id[seq] = r_motions[0].motion_hash
            elif len(r_motions) > 1:
                round_motion_id[seq] = None
                warnings.append(
                    f"[UNLINKED_MOTION] {tournament_name} R{seq}: {len(r_motions)} motions in round "
                    "(multi-motion/veto round on CSV fallback); setting motion_id=null."
                )
            else:
                round_motion_id[seq] = None

        for k in dedup_order:
            res, round_scores = dedup_records[k]
            for r_label, seq, sc in round_scores:
                speeches_out.append(
                    SpeechRecord(
                        speaker_name=res.speaker_name,
                        tournament_name=tournament_name,
                        format=fmt,
                        date=date_str,
                        score=sc,
                        motion_id=round_motion_id.get(seq),
                        is_reply=False,
                        round_label=r_label,
                        source="tabbycat",
                    )
                )

    return results, speeches_out, warnings


def build_manual_motion_index(
    manual_motions: Optional[Any],
    *,
    tournament_name: str,
) -> Dict[str, Any]:
    """Build a Tabbycat-compatible motion_index from explicit manual_motions config entries.

    Each entry is a dict with:
      - text (str): motion wording
      - round (int | None): 1-based preliminary round number (links R1..Rn CSV scores), or None for outrounds
      - infoslide (str | None): optional infoslide text
    """
    round_info_by_seq: Dict[int, Dict[str, Any]] = {}
    round_seq_by_label: Dict[str, int] = {}
    motions_by_hash: Dict[str, MotionRecord] = {}
    motions_by_round_seq: Dict[int, List[MotionRecord]] = defaultdict(list)
    motion_by_norm_text: Dict[str, MotionRecord] = {}

    if isinstance(manual_motions, list):
        for item in manual_motions:
            if not isinstance(item, dict):
                continue
            raw_text = str(item.get("text") or "")
            raw_info = str(item.get("infoslide") or "")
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

            r_seq = item.get("round")
            if isinstance(r_seq, int) and r_seq > 0:
                round_info_by_seq[r_seq] = {"seq": r_seq, "motions_released": True}
                round_seq_by_label[f"r{r_seq}"] = r_seq
                if record not in motions_by_round_seq[r_seq]:
                    motions_by_round_seq[r_seq].append(record)

    return {
        "round_info_by_seq": round_info_by_seq,
        "round_seq_by_label": round_seq_by_label,
        "motions_by_hash": motions_by_hash,
        "motions_by_round_seq": dict(motions_by_round_seq),
        "motion_by_norm_text": motion_by_norm_text,
        "motion_by_round_and_ref": {},
    }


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
    raw_url = source_cfg.get("url")
    url = str(raw_url).strip() if raw_url else ""
    fmt = str(source_cfg["format"]).upper()
    year = source_cfg.get("year")
    date_str = str(year) if year is not None else ""
    special_event = parse_special_event(source_cfg.get("special_event"))
    manual_motions = source_cfg.get("manual_motions")

    tab_html: Optional[str] = None
    speaker_tab_url = ""
    origin = ""
    if url:
        root_url = resolve_tabbycat_root(url)
        parsed_root = urlparse(root_url)
        origin = f"{parsed_root.scheme}://{parsed_root.netloc}"
        speaker_tab_url = urljoin(root_url, "tab/speaker/")

        logger.info("Fetching Tabbycat %s speaker tab: %s", fmt, speaker_tab_url)
        tab_html = client.get_text(speaker_tab_url)

        # Fetch public Tabbycat REST API v1 motions + rounds metadata (for infoslides & release/veto checks)
        api_base = resolve_tabbycat_api_base(root_url)
        motions_json = client.get_json(f"{api_base}/motions")
        rounds_json = client.get_json(f"{api_base}/rounds")
        motion_index = build_tabbycat_motion_index(motions_json, rounds_json, tournament_name=name)
    else:
        motion_index = build_manual_motion_index(manual_motions, tournament_name=name)

    # Merge explicit manual_motions when provided alongside or instead of API v1 motions
    if url and manual_motions:
        manual_idx = build_manual_motion_index(manual_motions, tournament_name=name)
        motion_index["motions_by_hash"].update(manual_idx["motions_by_hash"])
        for seq, m_list in manual_idx["motions_by_round_seq"].items():
            if seq not in motion_index["motions_by_round_seq"]:
                motion_index["motions_by_round_seq"][seq] = m_list
                motion_index["round_info_by_seq"].setdefault(seq, {"seq": seq, "motions_released": True})

    results: List[SpeakerTournamentResult] = []
    team_urls: Set[str] = set()
    used_manual_csv = False
    manual_speeches: List[SpeechRecord] = []
    manual_warnings: List[str] = []

    if tab_html:
        results, team_urls = parse_speaker_tab_html(
            tab_html,
            tournament_name=name,
            fmt=fmt,
            date_str=date_str,
            base_origin=origin,
        )

    if not results:
        manual_csv = source_cfg.get("manual_speaker_csv")
        if manual_csv:
            csv_path = Path(str(manual_csv))
            logger.info(
                "Live speaker tab unavailable for '%s' (%s) — deferring to manual CSV fallback: %s",
                name,
                speaker_tab_url,
                csv_path,
            )
            results, manual_speeches, manual_warnings = parse_manual_speaker_csv(
                csv_path,
                tournament_name=name,
                fmt=fmt,
                date_str=date_str,
                motion_index=motion_index,
            )
            used_manual_csv = bool(results)

    if not results:
        logger.warning("Tabbycat speaker tab unavailable or empty for '%s' (%s) — skipping.", name, speaker_tab_url)
        return None

    combined_positions: Dict[str, Dict[str, int]] = defaultdict(lambda: defaultdict(int))
    combined_replies: Dict[str, List[float]] = defaultdict(list)
    combined_speeches: List[SpeechRecord] = list(manual_speeches)
    combined_motions: Dict[str, MotionRecord] = dict(motion_index.get("motions_by_hash", {}))
    unlinked_warnings: List[str] = list(manual_warnings)

    if not used_manual_csv and fetch_positions and team_urls:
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
                team_url=team_url,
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
    elif not used_manual_csv and tab_html:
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

    # Retain ALL debated motions from this tournament (prelims + outrounds) so motion topic
    # analysis covers every motion debated across admitted tournaments.
    t_out = TournamentData(
        name=name,
        format=fmt,
        date=date_str,
        source="tabbycat",
        results=results,
        positions={spk: dict(pos_map) for spk, pos_map in combined_positions.items()},
        speeches=combined_speeches,
        motions=combined_motions,
        unlinked_motion_warnings=sorted(set(unlinked_warnings)),
        special_event=special_event,
    )
    populate_tabbycat_motion_balance_and_opponents(t_out)
    return t_out
