"""Czech Debate League (statistiky.debatovani.cz / Greybox) scraper with speech-to-motion linking."""

from __future__ import annotations

import logging
import math
import re
from collections import defaultdict
from dataclasses import dataclass, field
from typing import Any, Dict, List, Optional, Sequence, Set, Tuple
from urllib.parse import urljoin

from bs4 import BeautifulSoup

from scraper.http_client import CachedHttpClient
from scraper.models import MotionRecord, SpeakerTournamentResult, SpeechRecord, TournamentData
from scraper.motions import make_motion_record

logger = logging.getLogger(__name__)

_SEASON_ID_RE = re.compile(r"set_season=(\d+)")
_TURNAJ_ID_RE = re.compile(r"turnaj_id=(\d+)")
_CLOVEK_ID_RE = re.compile(r"clovek_id=(\d+)")
_DEBATA_ID_RE = re.compile(r"debata_id=(\d+)")
_KP_POSITIONS = frozenset({"A1", "A2", "A3", "N1", "N2", "N3"})
_WHITESPACE_ALL_RE = re.compile(r"[\s\u00a0\u202f]+")
_YEAR_4_RE = re.compile(r"(19\d{2}|20\d{2})")
_BALLOT_MARGIN_RE = re.compile(r"\b(\d+:\d+)\b")
_FORFEIT_MARKERS = ("kont", "forfeit", "bye", "neodehr", "walkover", "skreč", "skrec")


@dataclass
class GreyboxScrapeResult:
    """Structured result of scraping Greybox across selected seasons + lifetime IB."""

    tournaments: List[TournamentData] = field(default_factory=list)
    positions_by_speaker: Dict[str, Dict[str, int]] = field(default_factory=dict)
    positions_by_source_id: Dict[str, Dict[str, int]] = field(default_factory=dict)
    ib_by_source_id: Dict[str, float] = field(default_factory=dict)
    ib_by_speaker: Dict[str, float] = field(default_factory=dict)
    ib_by_season: Dict[str, Dict[str, Tuple[str, float]]] = field(default_factory=dict)
    pre_window_excluded_speakers: int = 0
    ib_seasons_parsed: int = 0
    ib_reconciliation_note: str = ""
    active_season_label: str = ""
    new_or_updated_tournaments: int = 0


def _parse_ib_float(raw_text: str) -> Optional[float]:
    """Clean whitespace/decimal separators and parse an IB float value, or return None."""
    if not raw_text:
        return None
    cleaned = _WHITESPACE_ALL_RE.sub("", str(raw_text)).replace(",", ".")
    if not cleaned:
        return None
    try:
        val = float(cleaned)
    except ValueError:
        return None
    return val if math.isfinite(val) else None


def parse_lide_vsichni_html(page_html: str) -> Dict[str, Tuple[str, float]]:
    """Parse ?page=lide&kdo=vsichni (ADK + non-ADK active season IB) into {clovek_id: (raw_name, season_ib)}."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return {}

    entries: Dict[str, Tuple[str, float]] = {}
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 4:
            continue
        speaker_link = tds[0].find("a", href=True)
        if not speaker_link:
            continue
        match = _CLOVEK_ID_RE.search(speaker_link["href"])
        if not match:
            continue
        clovek_id = match.group(1)
        raw_name = speaker_link.get_text().strip()
        if not raw_name:
            continue
        ib_val = _parse_ib_float(tds[3].get_text(strip=True))
        if ib_val is None:
            continue
        entries[clovek_id] = (raw_name, ib_val)
    return entries


def parse_lide_ibody_html(page_html: str) -> Dict[str, Tuple[str, float]]:
    """Parse ?page=lide&kdo=ibody (all-time celkem career IB) into {clovek_id: (raw_name, total_ib)}."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return {}

    entries: Dict[str, Tuple[str, float]] = {}
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 4:
            continue
        speaker_link = tds[1].find("a", href=True)
        if not speaker_link:
            continue
        match = _CLOVEK_ID_RE.search(speaker_link["href"])
        if not match:
            continue
        clovek_id = match.group(1)
        raw_name = speaker_link.get_text().strip()
        if not raw_name:
            continue
        ib_val = _parse_ib_float(tds[3].get_text(strip=True))
        if ib_val is None:
            continue
        entries[clovek_id] = (raw_name, ib_val)
    return entries


def parse_clovek_total_ib(page_html: str) -> Optional[float]:
    """Parse career total IB ('celkem') from a person's ?page=clovek&clovek_id=<id> page.

    Guards safely against missing h2#ibody headings or tables and handles whitespace/decimal
    separators cleanly, returning None when career IB is absent.
    """
    soup = BeautifulSoup(page_html, "html.parser")
    heading = soup.find("h2", id="ibody")
    if not heading:
        return None
    table = heading.find_next_sibling("table")
    if not table:
        return None

    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 3:
            continue
        season_cell = tds[0].get_text(strip=True).lower()
        role_cell = tds[1].get_text(strip=True).lower()
        if season_cell == "celkem" and role_cell == "":
            val = _parse_ib_float(tds[2].get_text(strip=True))
            if val is not None:
                return val
    return None


def parse_seasons_html(page_html: str) -> List[Tuple[str, str]]:
    """Parse ?page=season into ordered [(season_id, season_label), ...]."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    seasons: List[Tuple[str, str]] = []
    seen: Set[str] = set()
    for a in mainbody.find_all("a", href=True):
        match = _SEASON_ID_RE.search(a["href"])
        if not match:
            continue
        season_id = match.group(1)
        label = a.get_text(strip=True)
        if season_id not in seen and label:
            seen.add(season_id)
            seasons.append((season_id, label))
    return seasons


def parse_tournaments_html(page_html: str) -> List[Dict[str, Any]]:
    """Parse ?page=turnaje into a list of tournament metadata dicts."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return []

    tournaments: List[Dict[str, Any]] = []
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 5:
            continue
        link = tds[0].find("a", href=True)
        if not link:
            continue
        match = _TURNAJ_ID_RE.search(link["href"])
        if not match:
            continue
        turnaj_id = match.group(1)
        name = link.get_text(strip=True)
        start_date = tds[1].get_text(strip=True)
        end_date = tds[2].get_text(strip=True)
        debates_text = tds[4].get_text(strip=True)
        try:
            debates_count = int(debates_text)
        except ValueError:
            debates_count = 0

        tournaments.append(
            {
                "id": turnaj_id,
                "name": name,
                "start_date": start_date,
                "end_date": end_date,
                "debates": debates_count,
            }
        )
    return tournaments


def parse_tournament_debate_ids(page_html: str) -> Set[str]:
    """Parse ?page=turnaj&turnaj_id=<id> and return all debata_id strings belonging to this tournament."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    debate_ids: Set[str] = set()
    for a in mainbody.find_all("a", href=True):
        match = _DEBATA_ID_RE.search(a["href"])
        if match:
            debate_ids.add(match.group(1))
    return debate_ids


def _is_forfeit_or_unplayed(raw_lower: str) -> bool:
    if not raw_lower:
        return True
    return any(marker in raw_lower for marker in _FORFEIT_MARKERS)


def parse_greybox_debater_result(raw_text: str) -> Tuple[Optional[float], str]:
    """Parse debater-relative ?page=clovek.debaty result cell (tds[4]) into (result_float, result_label).

    - 'vyhráli 3:0' / 'vyhráli 2:1' -> (1.0, 'W 3:0') / (1.0, 'W 2:1')
    - 'prohráli 3:0' / 'prohráli 2:1' -> (0.0, 'L 3:0') / (0.0, 'L 2:1')
    - 'remíza' -> (0.5, 'Draw')
    - forfeits/kontumace/unplayed/unknown -> (None, '')
    """
    cleaned = _WHITESPACE_ALL_RE.sub(" ", str(raw_text or "")).strip()
    low = cleaned.lower()
    if _is_forfeit_or_unplayed(low):
        return None, ""
    if "remíz" in low or "remiz" in low:
        return 0.5, "Draw"
    margin_m = _BALLOT_MARGIN_RE.search(cleaned)
    margin = margin_m.group(1) if margin_m else ""
    if low.startswith("vyhr"):
        return 1.0, (f"W {margin}" if margin else "W")
    if low.startswith("prohr"):
        return 0.0, (f"L {margin}" if margin else "L")
    return None, ""


def parse_tournament_motion_balance(
    page_html: str,
    *,
    fmt: str = "KP",
) -> Dict[str, Dict[str, Any]]:
    """Parse full-field motion balance from ?page=turnaj&turnaj_id=<id> Table 2.

    Deduplicates strictly 1 room per debata_id, counts draws ('remíza') as 0.5 each,
    excludes forfeits/kontumace/unplayed rows, and keys by canonical SHA-256 motion_hash.
    """
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup

    seen_debata_ids: Set[str] = set()
    counts_by_hash: Dict[str, List[float]] = {}  # hash -> [rooms, prop_wins, opp_wins]

    for tr in mainbody.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 6:
            continue
        debata_link = tds[5].find("a", href=True)
        if not debata_link:
            continue
        d_match = _DEBATA_ID_RE.search(debata_link["href"])
        if not d_match:
            continue
        debata_id = d_match.group(1)
        if debata_id in seen_debata_ids:
            continue
        seen_debata_ids.add(debata_id)

        raw_res = _WHITESPACE_ALL_RE.sub(" ", tds[4].get_text(" ", strip=True)).strip().lower()
        if _is_forfeit_or_unplayed(raw_res):
            continue
        if "remíz" in raw_res or "remiz" in raw_res:
            prop_inc, opp_inc = 0.5, 0.5
        elif raw_res.startswith("aff"):
            prop_inc, opp_inc = 1.0, 0.0
        elif raw_res.startswith("neg"):
            prop_inc, opp_inc = 0.0, 1.0
        else:
            continue

        teze_link = tds[3].find("a")
        if not teze_link:
            continue
        motion_text = str(teze_link.get("title") or "").strip() or teze_link.get_text(strip=True)
        m_rec = make_motion_record(motion_text, "", source="greybox")
        if m_rec is None:
            continue

        bucket = counts_by_hash.get(m_rec.motion_hash)
        if bucket is None:
            counts_by_hash[m_rec.motion_hash] = [1.0, prop_inc, opp_inc]
        else:
            bucket[0] += 1.0
            bucket[1] += prop_inc
            bucket[2] += opp_inc

    return {
        m_hash: {
            "format": fmt,
            "rooms": int(vals[0]),
            "prop_wins": round(vals[1], 3),
            "opp_wins": round(vals[2], 3),
        }
        for m_hash, vals in sorted(counts_by_hash.items())
    }


def populate_greybox_room_links(tournaments: Sequence[TournamentData]) -> None:
    """Attach teammates (same side) and opponents (opposite side) in-place by grouping on room_id."""
    for tournament in tournaments:
        by_room: Dict[str, List[SpeechRecord]] = defaultdict(list)
        for sp in tournament.speeches:
            sp.teammates = []
            sp.opponents = []
            if sp.room_id:
                by_room[sp.room_id].append(sp)

        for room_speeches in by_room.values():
            for sp in room_speeches:
                if sp.side not in ("prop", "opp"):
                    continue
                self_id = sp.source_speaker_id or sp.speaker_name.strip()
                tm_names: Set[str] = set()
                op_names: Set[str] = set()
                for other in room_speeches:
                    if other.side not in ("prop", "opp"):
                        continue
                    other_id = other.source_speaker_id or other.speaker_name.strip()
                    if other_id == self_id:
                        continue
                    other_name = other.speaker_name.strip()
                    if not other_name:
                        continue
                    if other.side == sp.side:
                        tm_names.add(other_name)
                    else:
                        op_names.add(other_name)
                sp.teammates = sorted(tm_names)
                sp.opponents = sorted(op_names)


def parse_tournament_kidy_html(
    page_html: str,
    *,
    tournament_name: str,
    fmt: str,
    date_str: str,
) -> List[SpeakerTournamentResult]:
    """Parse ?page=turnaj.kidy&turnaj_id=<id> speaker point standings."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return []

    results: List[SpeakerTournamentResult] = []
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 5:
            continue

        rank_text = tds[0].get_text(strip=True)
        rank = int(rank_text) if rank_text.isdigit() else None

        speaker_link = tds[1].find("a", href=True)
        if not speaker_link:
            continue
        raw_name = speaker_link.get_text()
        if not raw_name or not raw_name.strip():
            continue

        clovek_match = _CLOVEK_ID_RE.search(speaker_link["href"])
        clovek_id = clovek_match.group(1) if clovek_match else None

        club = tds[2].get_text(strip=True) or None

        try:
            avg_score = float(tds[3].get_text(strip=True).replace(",", "."))
            speeches = int(tds[4].get_text(strip=True))
        except ValueError:
            continue

        if speeches <= 0:
            continue

        results.append(
            SpeakerTournamentResult(
                speaker_name=raw_name,
                tournament_name=tournament_name,
                format=fmt,
                date=date_str,
                avg_score=avg_score,
                speeches=speeches,
                rank=rank,
                source="greybox",
                source_speaker_id=clovek_id,
                club_or_team=club,
            )
        )

    return results


def parse_clovek_debaty_positions(page_html: str) -> Dict[str, int]:
    """Parse ?page=clovek.debaty&clovek_id=<id> and count Karl Popper positions (A1-A3, N1-N3)."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return {}

    counts: Dict[str, int] = defaultdict(int)
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 7:
            continue
        role = tds[6].get_text(strip=True).upper()
        if role in _KP_POSITIONS:
            counts[role] += 1
    return dict(counts)


def season_label_from_date(date_str: str) -> Optional[str]:
    """Map a YYYY-MM-DD Greybox debate date to its Czech Debate League season label (Sept–Aug)."""
    cleaned = str(date_str or "").strip()
    m = re.match(r"^((?:19|20)\d{2})-(\d{2})", cleaned)
    if not m:
        return None
    year = int(m.group(1))
    month = int(m.group(2))
    start_year = year if month >= 9 else year - 1
    return f"{start_year}/{start_year + 1}"


def _make_klubovka_bucket(
    *,
    season_id: str,
    season_label: str,
    fmt: str = "KP",
) -> TournamentData:
    start_yr = _season_start_year(season_label)
    date_str = f"{start_yr}-09-01" if start_yr is not None else ""
    return TournamentData(
        name=f"Klubovky {season_label}",
        format=fmt,
        date=date_str,
        source="greybox",
        results=[],
        speeches=[],
        motions={},
        greybox_turnaj_id=f"klubovky:{season_id}",
        greybox_season_id=str(season_id),
        greybox_debates_count=0,
        is_klubovka_bucket=True,
    )


def parse_debaty_list_html(page_html: str) -> List[Dict[str, str]]:
    """Parse ?page=debaty (active season debate list) into [{debata_id, date, motion_text, raw_result}]."""
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return []

    debates: List[Dict[str, str]] = []
    seen: Set[str] = set()
    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 6:
            continue
        d_link = tds[5].find("a", href=True)
        if not d_link:
            continue
        d_match = _DEBATA_ID_RE.search(d_link["href"])
        if not d_match:
            continue
        debata_id = d_match.group(1)
        if debata_id in seen:
            continue
        seen.add(debata_id)

        date_str = tds[0].get_text(strip=True)
        teze_link = tds[3].find("a")
        motion_text = ""
        if teze_link:
            motion_text = str(teze_link.get("title") or "").strip() or teze_link.get_text(strip=True)
        raw_res = _WHITESPACE_ALL_RE.sub(" ", tds[4].get_text(" ", strip=True)).strip()
        debates.append(
            {
                "debata_id": debata_id,
                "date": date_str,
                "motion_text": motion_text,
                "raw_result": raw_res,
            }
        )
    return debates


def _side_result_from_aff_neg_outcome(
    raw_outcome: str,
    side: str,
) -> Tuple[Optional[float], str]:
    """Convert room-level outcome ('aff 3:0', 'neg 2:1', 'remíza') to debater-relative (result, label)."""
    cleaned = _WHITESPACE_ALL_RE.sub(" ", str(raw_outcome or "")).strip()
    low = cleaned.lower()
    if _is_forfeit_or_unplayed(low):
        return None, ""
    if "remíz" in low or "remiz" in low:
        return 0.5, "Draw"
    margin_m = _BALLOT_MARGIN_RE.search(cleaned)
    margin = margin_m.group(1) if margin_m else ""
    if low.startswith("aff"):
        won = side == "prop"
        return (1.0, f"W {margin}" if margin else "W") if won else (0.0, f"L {margin}" if margin else "L")
    if low.startswith("neg"):
        won = side == "opp"
        return (1.0, f"W {margin}" if margin else "W") if won else (0.0, f"L {margin}" if margin else "L")
    return None, ""


def parse_debata_detail_html(
    page_html: str,
    *,
    debata_id: str,
    tournament_name: str,
    fmt: str = "KP",
    fallback_date: str = "",
    fallback_motion: str = "",
    fallback_raw_result: str = "",
) -> Tuple[bool, List[SpeechRecord], Optional[MotionRecord]]:
    """Parse ?page=debata&debata_id=<id> for a non-tournament klubovka debate.

    Returns (is_tournament_debate, speeches, motion_record).
    If the page links to a turnaj_id, returns (True, [], None) so tournament debates never leak into klubovky.
    Supports both scored and unscored (score=None) klubovka speeches.
    """
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup

    # Any link to ?page=turnaj&turnaj_id=... means this debate belongs to a tournament, not a klubovka.
    for a in mainbody.find_all("a", href=True):
        if _TURNAJ_ID_RE.search(a["href"]):
            return True, [], None

    # Extract datum & teze metadata from mainbody text/links
    body_text = mainbody.get_text("\n", strip=True)
    date_str = fallback_date
    date_m = re.search(r"datum:\s*((?:19|20)\d{2}-\d{2}-\d{2})", body_text, re.IGNORECASE)
    if date_m:
        date_str = date_m.group(1)

    motion_text = ""
    teze_a = mainbody.find("a", href=re.compile(r"page=teze"))
    if teze_a:
        motion_text = str(teze_a.get("title") or "").strip() or teze_a.get_text(strip=True)
    if not motion_text:
        teze_m = re.search(r"teze:\s*\n([^\n]+)", body_text, re.IGNORECASE)
        if teze_m:
            motion_text = teze_m.group(1).strip()
    if not motion_text:
        motion_text = fallback_motion.strip()

    m_rec = make_motion_record(motion_text, "", source="greybox") if motion_text else None
    motion_id = m_rec.motion_hash if m_rec is not None else None

    tables = mainbody.find_all("table")
    if not tables:
        return False, [], m_rec

    main_table = tables[0]
    aff_res_val: Optional[float] = None
    aff_res_lbl: str = ""
    neg_res_val: Optional[float] = None
    neg_res_lbl: str = ""

    if fallback_raw_result:
        aff_res_val, aff_res_lbl = _side_result_from_aff_neg_outcome(fallback_raw_result, "prop")
        neg_res_val, neg_res_lbl = _side_result_from_aff_neg_outcome(fallback_raw_result, "opp")

    # Fallback: parse Table 0 'výsledek' row if fallback_raw_result was empty
    if aff_res_val is None and neg_res_val is None:
        for tr in main_table.find_all("tr"):
            cells = tr.find_all(["th", "td"])
            if len(cells) >= 5 and "výsledek" in cells[0].get_text(strip=True).lower():
                aff_txt = cells[2].get_text(" ", strip=True)
                neg_txt = cells[4].get_text(" ", strip=True)
                if "remíz" in aff_txt.lower() or "remiz" in aff_txt.lower() or "remíz" in neg_txt.lower():
                    aff_res_val, aff_res_lbl = 0.5, "Draw"
                    neg_res_val, neg_res_lbl = 0.5, "Draw"
                elif aff_txt.lower().startswith("vyhr"):
                    aff_res_val, aff_res_lbl = parse_greybox_debater_result(aff_txt)
                    margin_m = _BALLOT_MARGIN_RE.search(aff_txt)
                    neg_res_val, neg_res_lbl = 0.0, (f"L {margin_m.group(1)}" if margin_m else "L")
                elif neg_txt.lower().startswith("vyhr"):
                    neg_res_val, neg_res_lbl = parse_greybox_debater_result(neg_txt)
                    margin_m = _BALLOT_MARGIN_RE.search(neg_txt)
                    aff_res_val, aff_res_lbl = 0.0, (f"L {margin_m.group(1)}" if margin_m else "L")
                break

    speeches: List[SpeechRecord] = []
    room_id = f"gb:{debata_id}"
    for tr in main_table.find_all("tr"):
        cells = tr.find_all(["th", "td"])
        if len(cells) < 6:
            continue
        first_txt = cells[0].get_text(strip=True).lower()
        slot_m = re.match(r"^([123])\.\s*řeč", first_txt)
        if not slot_m:
            continue
        slot_num = slot_m.group(1)

        side_specs = (
            ("prop", f"A{slot_num}", cells[2], cells[3], aff_res_val, aff_res_lbl),
            ("opp", f"N{slot_num}", cells[4], cells[5], neg_res_val, neg_res_lbl),
        )
        for side, pos, spk_cell, pts_cell, r_val, r_lbl in side_specs:
            spk_link = spk_cell.find("a", href=True)
            if not spk_link:
                continue
            spk_name = spk_link.get_text().strip()
            if not spk_name:
                continue
            cid_m = _CLOVEK_ID_RE.search(spk_link["href"])
            cid = cid_m.group(1) if cid_m else None

            pts_raw = pts_cell.get_text(strip=True).replace(",", ".")
            score_val: Optional[float] = None
            if pts_raw:
                try:
                    score_val = float(pts_raw)
                except ValueError:
                    score_val = None

            speeches.append(
                SpeechRecord(
                    speaker_name=spk_name,
                    tournament_name=tournament_name,
                    format=fmt,
                    date=date_str,
                    score=score_val,
                    motion_id=motion_id,
                    is_reply=False,
                    round_label=f"debata:{debata_id}",
                    source="greybox",
                    source_speaker_id=cid,
                    side=side,
                    result=r_val,
                    result_label=r_lbl,
                    room_id=room_id,
                    position=pos,
                    is_klubovka=True,
                )
            )

    return False, speeches, m_rec


def parse_clovek_debaty_speeches(
    page_html: str,
    *,
    speaker_name: str,
    debata_to_tournament: Dict[str, TournamentData],
    fmt: str = "KP",
    source_speaker_id: Optional[str] = None,
    excluded_tournament_debate_ids: Optional[Set[str]] = None,
    klubovka_buckets_by_season: Optional[Dict[str, TournamentData]] = None,
) -> Tuple[List[Tuple[TournamentData, SpeechRecord]], Dict[str, MotionRecord], List[str]]:
    """Extract speeches and linked motions from ?page=clovek.debaty&clovek_id=<id>.

    - Tournament debates (debata_id in debata_to_tournament) require speaker points and link strictly by debata_id.
    - Non-tournament klubovky (when klubovka_buckets_by_season is provided and debata_id is not in
      excluded_tournament_debate_ids) are captured for both scored and unscored (score=None) rows,
      marked is_klubovka=True, and placed into the matching season bucket.
    """
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return [], {}, []

    linked: List[Tuple[TournamentData, SpeechRecord]] = []
    motions: Dict[str, MotionRecord] = {}
    warnings: List[str] = []
    excluded_dids = excluded_tournament_debate_ids or set()

    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 8:
            continue
        role = tds[6].get_text(strip=True).upper()
        if role not in _KP_POSITIONS:
            continue

        debata_link = tds[5].find("a", href=True)
        if not debata_link:
            continue
        d_match = _DEBATA_ID_RE.search(debata_link["href"])
        if not d_match:
            continue
        debata_id = d_match.group(1)

        pts_text = tds[7].get_text(strip=True).replace(",", ".")
        score_val: Optional[float] = None
        if pts_text:
            try:
                score_val = float(pts_text)
            except ValueError:
                score_val = None

        tournament = debata_to_tournament.get(debata_id)
        is_klubovka = False
        if tournament is not None:
            if score_val is None:
                continue
        else:
            if not klubovka_buckets_by_season or debata_id in excluded_dids:
                continue
            row_date = tds[0].get_text(strip=True)
            s_label = season_label_from_date(row_date)
            if not s_label or s_label not in klubovka_buckets_by_season:
                continue
            tournament = klubovka_buckets_by_season[s_label]
            is_klubovka = True

        date_str = tds[0].get_text(strip=True) or tournament.date
        side = "prop" if role.startswith("A") else "opp"
        res_val, res_label = parse_greybox_debater_result(tds[4].get_text(" ", strip=True))
        room_id = f"gb:{debata_id}"

        motion_text = ""
        teze_link = tds[3].find("a")
        if teze_link:
            motion_text = str(teze_link.get("title") or "").strip() or teze_link.get_text(strip=True)

        motion_id: Optional[str] = None
        if motion_text:
            m_rec = make_motion_record(motion_text, "", source="greybox")
            if m_rec is not None:
                motion_id = m_rec.motion_hash
                motions[m_rec.motion_hash] = m_rec
        elif not is_klubovka:
            warnings.append(
                f"[UNLINKED_MOTION] Greybox debate {debata_id} ({tournament.name}): missing motion text; setting motion_id=null."
            )

        linked.append(
            (
                tournament,
                SpeechRecord(
                    speaker_name=speaker_name,
                    tournament_name=tournament.name,
                    format=fmt,
                    date=date_str,
                    score=score_val,
                    motion_id=motion_id,
                    is_reply=False,
                    round_label=f"debata:{debata_id}",
                    source="greybox",
                    source_speaker_id=source_speaker_id,
                    side=side,
                    result=res_val,
                    result_label=res_label,
                    room_id=room_id,
                    position=role,
                    is_klubovka=is_klubovka,
                ),
            )
        )

    return linked, motions, warnings


def _season_start_year(label: str) -> Optional[int]:
    match = _YEAR_4_RE.search(label or "")
    return int(match.group(1)) if match else None


def _select_seasons(
    all_seasons: List[Tuple[str, str]],
    filter_spec: Optional[Sequence[str] | str],
) -> List[Tuple[str, str]]:
    if not filter_spec or filter_spec == "all":
        return all_seasons
    if isinstance(filter_spec, str):
        spec = filter_spec.strip()
        if spec.startswith("latest:"):
            try:
                n = int(spec.split(":", 1)[1])
                return all_seasons[-n:] if n > 0 else []
            except ValueError:
                return all_seasons
        if "-" in spec and "," not in spec:
            left, _, right = spec.partition("-")
            start_y = _season_start_year(left)
            end_y = _season_start_year(right)
            if start_y is not None and end_y is not None:
                lo, hi = min(start_y, end_y), max(start_y, end_y)
                return [
                    (sid, label)
                    for sid, label in all_seasons
                    if (sy := _season_start_year(label)) is not None and lo <= sy <= hi
                ]
        wanted = {s.strip() for s in spec.split(",") if s.strip()}
    else:
        wanted = {str(s).strip() for s in filter_spec if str(s).strip()}

    return [
        (sid, label)
        for sid, label in all_seasons
        if sid in wanted or label in wanted
    ]


def scrape_greybox(
    client: CachedHttpClient,
    greybox_cfg: Dict[str, Any],
    *,
    seasons_override: Optional[Sequence[str] | str] = None,
    fetch_positions: bool = True,
) -> GreyboxScrapeResult:
    """Scrape Greybox across configured seasons, including exact debate->tournament motion links & lifetime IB."""
    if not greybox_cfg.get("enabled", True):
        return GreyboxScrapeResult()

    base_url = str(greybox_cfg.get("base_url", "https://statistiky.debatovani.cz/"))
    if not base_url.endswith("/"):
        base_url += "/"
    fmt = str(greybox_cfg.get("format", "KP")).upper()

    season_page_url = urljoin(base_url, "?page=season")
    season_html = client.get_text(season_page_url)
    if not season_html:
        logger.warning("Could not fetch Greybox seasons list (%s) — skipping Greybox.", season_page_url)
        return GreyboxScrapeResult()

    all_seasons = parse_seasons_html(season_html)
    selected_seasons = _select_seasons(
        all_seasons,
        seasons_override if seasons_override is not None else greybox_cfg.get("seasons", "all"),
    )
    selected_ids = {sid for sid, _ in selected_seasons}
    logger.info("Scraping Greybox (%s): %d/%d seasons selected.", fmt, len(selected_seasons), len(all_seasons))

    seen_tournament_ids: Set[str] = set()
    discovered_tournaments: List[Dict[str, Any]] = []

    for season_id, season_label in selected_seasons:
        turnaje_url = urljoin(base_url, "?page=turnaje")
        turnaje_cache_key = f"{turnaje_url}#season={season_id}"

        if not client.has_cache(turnaje_cache_key):
            # Switch active season in the PHP session before requesting ?page=turnaje
            set_season_url = urljoin(base_url, f"?page=season&set_season={season_id}")
            if client.get_text(set_season_url, skip_cache=True) is None:
                logger.warning("Failed to switch Greybox season to %s (%s) — skipping.", season_label, season_id)
                continue

        turnaje_html = client.get_text(turnaje_url, cache_key=turnaje_cache_key)
        if not turnaje_html:
            continue

        season_tournaments = parse_tournaments_html(turnaje_html)
        for t in season_tournaments:
            if t["debates"] <= 0:
                continue
            if t["id"] in seen_tournament_ids:
                continue
            seen_tournament_ids.add(t["id"])
            t["season"] = season_label
            t["season_id"] = season_id
            discovered_tournaments.append(t)

    logger.info("Discovered %d Greybox tournaments with debates.", len(discovered_tournaments))

    tournaments: List[TournamentData] = []
    tournaments_by_id: Dict[str, TournamentData] = {}
    # Map clovek_id -> one observed raw name for position & speech attribution
    speaker_ids: Dict[str, str] = {}

    for t in discovered_tournaments:
        kidy_url = urljoin(base_url, f"?page=turnaj.kidy&turnaj_id={t['id']}")
        kidy_html = client.get_text(kidy_url)
        if not kidy_html:
            continue

        date_str = t["start_date"] or t.get("season", "")[:4]
        results = parse_tournament_kidy_html(
            kidy_html,
            tournament_name=t["name"],
            fmt=fmt,
            date_str=date_str,
        )
        if not results:
            continue

        for r in results:
            if r.source_speaker_id and r.source_speaker_id not in speaker_ids:
                speaker_ids[r.source_speaker_id] = r.speaker_name

        t_data = TournamentData(
            name=t["name"],
            format=fmt,
            date=date_str,
            source="greybox",
            results=results,
            greybox_turnaj_id=str(t["id"]),
            greybox_season_id=str(t.get("season_id") or "") or None,
            greybox_debates_count=int(t.get("debates") or 0),
        )
        tournaments.append(t_data)
        tournaments_by_id[t["id"]] = t_data

    # Count excluded pre-window speakers & collect any cached tournament debate IDs (0 extra HTTP requests)
    pre_window_ids: Set[str] = set()
    all_known_tournament_dids: Set[str] = set()
    for t_meta in discovered_tournaments:
        tid = str(t_meta["id"])
        if tid not in tournaments_by_id:
            t_url = urljoin(base_url, f"?page=turnaj&turnaj_id={tid}")
            if client.has_cache(t_url):
                t_html = client.get_text(t_url)
                if t_html:
                    all_known_tournament_dids.update(parse_tournament_debate_ids(t_html))

    for season_id, season_label in all_seasons:
        if season_id in selected_ids:
            continue
        turnaje_url = urljoin(base_url, "?page=turnaje")
        t_key = f"{turnaje_url}#season={season_id}"
        if not client.has_cache(t_key):
            continue
        t_html = client.get_text(turnaje_url, cache_key=t_key)
        if not t_html:
            continue
        for t in parse_tournaments_html(t_html):
            if t["debates"] <= 0:
                continue
            t_url = urljoin(base_url, f"?page=turnaj&turnaj_id={t['id']}")
            if client.has_cache(t_url):
                p_html = client.get_text(t_url)
                if p_html:
                    all_known_tournament_dids.update(parse_tournament_debate_ids(p_html))
            k_url = urljoin(base_url, f"?page=turnaj.kidy&turnaj_id={t['id']}")
            if not client.has_cache(k_url):
                continue
            k_html = client.get_text(k_url)
            if not k_html:
                continue
            for r in parse_tournament_kidy_html(
                k_html, tournament_name=t["name"], fmt=fmt, date_str=t["start_date"]
            ):
                if r.source_speaker_id and r.source_speaker_id not in speaker_ids:
                    pre_window_ids.add(r.source_speaker_id)

    positions_by_speaker: Dict[str, Dict[str, int]] = {}
    positions_by_source_id: Dict[str, Dict[str, int]] = {}
    klubovka_buckets_by_season: Dict[str, TournamentData] = {
        s_label: _make_klubovka_bucket(season_id=str(s_id), season_label=s_label, fmt=fmt)
        for s_id, s_label in selected_seasons
    }
    if fetch_positions and speaker_ids:
        # Build exact debata_id -> TournamentData index from ?page=turnaj&turnaj_id=<id>
        debata_to_tournament: Dict[str, TournamentData] = {}
        turnaj_items = list(tournaments_by_id.items())
        uncached_turnaj = sum(
            1
            for tid, _ in turnaj_items
            if not client.has_cache(urljoin(base_url, f"?page=turnaj&turnaj_id={tid}"))
        )
        logger.info(
            "Fetching Greybox tournament debate indexes (?page=turnaj) for %d tournaments (%d uncached)...",
            len(turnaj_items),
            uncached_turnaj,
        )
        for idx, (turnaj_id, t_data) in enumerate(turnaj_items, start=1):
            turnaj_url = urljoin(base_url, f"?page=turnaj&turnaj_id={turnaj_id}")
            turnaj_html = client.get_text(turnaj_url)
            if not turnaj_html:
                continue
            t_data.motion_balance = parse_tournament_motion_balance(turnaj_html, fmt=fmt)
            for debata_id in parse_tournament_debate_ids(turnaj_html):
                debata_to_tournament[debata_id] = t_data
                all_known_tournament_dids.add(debata_id)
            if idx % 25 == 0 or idx == len(turnaj_items):
                logger.info("  ?page=turnaj progress: %d/%d tournaments...", idx, len(turnaj_items))

        logger.info(
            "Mapped %d Greybox tournament debates; parsing speaking positions, tournament speeches & klubovky for %d speakers...",
            len(debata_to_tournament),
            len(speaker_ids),
        )
        for idx, (clovek_id, raw_name) in enumerate(sorted(speaker_ids.items()), start=1):
            debaty_url = urljoin(base_url, f"?page=clovek.debaty&clovek_id={clovek_id}")
            debaty_html = client.get_text(debaty_url)
            if debaty_html:
                pos_counts = parse_clovek_debaty_positions(debaty_html)
                if pos_counts:
                    positions_by_source_id[clovek_id] = pos_counts
                    positions_by_speaker[raw_name] = pos_counts

                linked_speeches, found_motions, warnings = parse_clovek_debaty_speeches(
                    debaty_html,
                    speaker_name=raw_name,
                    debata_to_tournament=debata_to_tournament,
                    fmt=fmt,
                    source_speaker_id=clovek_id,
                    excluded_tournament_debate_ids=all_known_tournament_dids,
                    klubovka_buckets_by_season=klubovka_buckets_by_season,
                )
                for t_data, speech in linked_speeches:
                    t_data.speeches.append(speech)
                    if speech.motion_id and speech.motion_id in found_motions:
                        t_data.motions[speech.motion_id] = found_motions[speech.motion_id]
                if warnings and linked_speeches:
                    linked_speeches[0][0].unlinked_motion_warnings.extend(warnings)

            if idx % 250 == 0:
                logger.info("  Greybox speaker history progress: %d/%d speakers...", idx, len(speaker_ids))

        # Populate teammates/opponents ONLY for real tournaments (never klubovky!)
        populate_greybox_room_links(tournaments)

        for k_bucket in klubovka_buckets_by_season.values():
            if k_bucket.speeches:
                unique_k_dids = {sp.room_id for sp in k_bucket.speeches if sp.room_id}
                k_bucket.greybox_debates_count = len(unique_k_dids)
                tournaments.append(k_bucket)

    # Lifetime career IB for ALL Greybox people (ADK + non-ADK) by summing ?page=lide&kdo=vsichni across all 24 seasons
    ib_sum_by_id: Dict[str, float] = defaultdict(float)
    ib_name_by_id: Dict[str, str] = {}
    ib_by_season: Dict[str, Dict[str, Tuple[str, float]]] = {}
    vsichni_url = urljoin(base_url, "?page=lide&kdo=vsichni")
    uncached_vsichni = sum(
        1 for sid, _ in all_seasons if not client.has_cache(f"{vsichni_url}#season={sid}")
    )
    logger.info(
        "Collecting lifetime career IB (?page=lide&kdo=vsichni across %d seasons, %d uncached)...",
        len(all_seasons),
        uncached_vsichni,
    )
    seasons_parsed = 0
    for idx, (season_id, season_label) in enumerate(all_seasons, start=1):
        v_key = f"{vsichni_url}#season={season_id}"
        if not client.has_cache(v_key):
            set_season_url = urljoin(base_url, f"?page=season&set_season={season_id}")
            if client.get_text(set_season_url, skip_cache=True) is None:
                logger.warning("Failed to switch Greybox season to %s for IB — skipping.", season_label)
                continue
        v_html = client.get_text(vsichni_url, cache_key=v_key)
        if not v_html:
            continue
        parsed_season_ib = parse_lide_vsichni_html(v_html)
        ib_by_season[str(season_id)] = {
            cid: (raw_name, val) for cid, (raw_name, val) in parsed_season_ib.items() if val > 0.0
        }
        for cid, (raw_name, val) in parsed_season_ib.items():
            ib_sum_by_id[cid] += val
            ib_name_by_id[cid] = raw_name
        seasons_parsed += 1
        if idx % 6 == 0 or idx == len(all_seasons):
            logger.info("  ?page=lide&kdo=vsichni progress: %d/%d seasons...", idx, len(all_seasons))

    ib_by_source_id: Dict[str, float] = {
        cid: round(val, 3) for cid, val in ib_sum_by_id.items() if val > 0.0
    }
    ib_by_speaker: Dict[str, float] = {
        ib_name_by_id[cid]: val for cid, val in ib_by_source_id.items() if cid in ib_name_by_id
    }

    # Cross-check summed seasonal IB against cached ?page=lide&kdo=ibody (ADK members, 0 live requests if cached)
    reconciliation_note = ""
    ibody_url = urljoin(base_url, "?page=lide&kdo=ibody")
    ibody_html = client.get_text(ibody_url)
    if ibody_html:
        ibody_map = parse_lide_ibody_html(ibody_html)
        exact_matches = 0
        mismatches = 0
        for cid, (raw_name, adk_total) in ibody_map.items():
            if cid in ib_by_source_id:
                if abs(ib_by_source_id[cid] - adk_total) < 0.01:
                    exact_matches += 1
                else:
                    mismatches += 1
            else:
                # Fallback if seasonal pages were partially unavailable
                ib_by_source_id[cid] = round(adk_total, 3)
                ib_by_speaker[raw_name] = round(adk_total, 3)
        c3394_sum = ib_by_source_id.get("3394")
        c3394_adk = ibody_map.get("3394", ("", None))[1]
        reconciliation_note = (
            f"clovek_id=3394 summed={c3394_sum} vs ibody={c3394_adk}; "
            f"ADK cross-check: {exact_matches}/{len(ibody_map)} exact matches, {mismatches} diffs; "
            f"total people with >0 IB (ADK+non-ADK): {len(ib_by_source_id)}"
        )
        logger.info("Career IB reconciliation: %s", reconciliation_note)

    return GreyboxScrapeResult(
        tournaments=tournaments,
        positions_by_speaker=positions_by_speaker,
        positions_by_source_id=positions_by_source_id,
        ib_by_source_id=ib_by_source_id,
        ib_by_speaker=ib_by_speaker,
        ib_by_season=ib_by_season,
        pre_window_excluded_speakers=len(pre_window_ids),
        ib_seasons_parsed=seasons_parsed,
        ib_reconciliation_note=reconciliation_note,
    )


def scrape_greybox_incremental(
    client: CachedHttpClient,
    greybox_cfg: Dict[str, Any],
    archive: Dict[str, Any],
    *,
    fetch_positions: bool = True,
    refresh_active_season: bool = True,
) -> GreyboxScrapeResult:
    """Stateless-CI incremental Greybox refresh backed by archive_snapshot.

    - Restores all archived Greybox tournaments, positions, and explicit per-season IB maps.
    - Probes ONLY the active season (auto-detected latest season on ?page=season, or explicit
      greybox_cfg['active_season']).
    - Skips already-archived tournaments whose debate count has not increased (0 requests!).
    - Fetches ?page=turnaj.kidy, ?page=turnaj, and ?page=clovek.debaty ONLY for newly added
      or updated tournaments and their speakers.
    - Refreshes ONLY greybox_ib_by_season[active_season_id] via ?page=lide&kdo=vsichni so
      season rollovers (e.g. 2026/2027 -> 2027/2028) never drop or double-count IB.
    """
    from scraper.archive import deserialize_greybox_tournament, sum_ib_by_season

    tournaments_by_id: Dict[str, TournamentData] = {
        str(tid): deserialize_greybox_tournament(str(tid), t_obj)
        for tid, t_obj in (archive.get("greybox_tournaments") or {}).items()
    }
    positions_by_source_id: Dict[str, Dict[str, int]] = {
        str(cid): {str(p): int(c) for p, c in pmap.items()}
        for cid, pmap in (archive.get("greybox_positions_by_source_id") or {}).items()
    }
    ib_by_season: Dict[str, Dict[str, Tuple[str, float]]] = {
        str(sid): {
            str(cid): (str(entry[0]), float(entry[1]))
            for cid, entry in season_map.items()
            if isinstance(entry, (list, tuple)) and len(entry) >= 2 and float(entry[1]) > 0.0
        }
        for sid, season_map in (archive.get("greybox_ib_by_season") or {}).items()
    }

    if not greybox_cfg.get("enabled", True):
        ib_by_id, ib_by_spk = sum_ib_by_season(ib_by_season)
        return GreyboxScrapeResult(
            tournaments=list(tournaments_by_id.values()),
            positions_by_source_id=positions_by_source_id,
            ib_by_source_id=ib_by_id,
            ib_by_speaker=ib_by_spk,
            ib_by_season=ib_by_season,
            ib_seasons_parsed=len(ib_by_season),
        )

    base_url = str(greybox_cfg.get("base_url", "https://statistiky.debatovani.cz/"))
    if not base_url.endswith("/"):
        base_url += "/"
    fmt = str(greybox_cfg.get("format", "KP")).upper()

    season_page_url = urljoin(base_url, "?page=season")
    season_html = client.get_text(season_page_url, skip_cache=refresh_active_season)
    active_season_label = ""
    new_or_updated_count = 0

    if not season_html:
        logger.warning(
            "Incremental Greybox: could not reach %s — preserving %d archived tournaments intact.",
            season_page_url,
            len(tournaments_by_id),
        )
    else:
        all_seasons = parse_seasons_html(season_html)
        active_spec = greybox_cfg.get("active_season") or "latest:1"
        selected = _select_seasons(all_seasons, active_spec)
        if not selected and all_seasons:
            selected = [all_seasons[-1]]

        for active_sid, active_label in selected:
            active_season_label = active_label
            logger.info(
                "Incremental Greybox: probing active season %s (season_id=%s)...",
                active_label,
                active_sid,
            )
            set_season_url = urljoin(base_url, f"?page=season&set_season={active_sid}")
            if client.get_text(set_season_url, skip_cache=True) is None:
                logger.warning(
                    "Incremental Greybox: failed switching to season %s — preserving archived data.",
                    active_label,
                )
                continue

            # 1. Refresh active-season IB table (replaces ONLY this season_id bucket -> rollover-safe!)
            vsichni_url = urljoin(base_url, "?page=lide&kdo=vsichni")
            v_html = client.get_text(vsichni_url, skip_cache=refresh_active_season)
            if v_html:
                parsed_active_ib = parse_lide_vsichni_html(v_html)
                if parsed_active_ib:
                    ib_by_season[str(active_sid)] = {
                        cid: (raw_name, val)
                        for cid, (raw_name, val) in parsed_active_ib.items()
                        if val > 0.0
                    }
                    logger.info(
                        "Incremental Greybox: refreshed active-season IB for %d speakers in %s.",
                        len(ib_by_season[str(active_sid)]),
                        active_label,
                    )

            # 2. Probe active-season tournaments and fetch ONLY new or updated tournaments
            turnaje_url = urljoin(base_url, "?page=turnaje")
            turnaje_html = client.get_text(turnaje_url, skip_cache=refresh_active_season)
            if not turnaje_html:
                continue

            live_tournaments = parse_tournaments_html(turnaje_html)
            pending_tournaments: List[Dict[str, Any]] = []
            for t in live_tournaments:
                if t["debates"] <= 0:
                    continue
                tid = str(t["id"])
                existing = tournaments_by_id.get(tid)
                if existing is not None and existing.greybox_debates_count >= t["debates"]:
                    continue
                t["season"] = active_label
                t["season_id"] = active_sid
                pending_tournaments.append(t)

            logger.info(
                "Incremental Greybox: %d/%d active-season tournaments need live refresh (%d unchanged archived).",
                len(pending_tournaments),
                sum(1 for t in live_tournaments if t["debates"] > 0),
                sum(1 for t in live_tournaments if t["debates"] > 0) - len(pending_tournaments),
            )

            fresh_tournaments_by_id: Dict[str, TournamentData] = {}
            fresh_speaker_ids: Dict[str, str] = {}
            for t in pending_tournaments:
                tid = str(t["id"])
                kidy_url = urljoin(base_url, f"?page=turnaj.kidy&turnaj_id={tid}")
                kidy_html = client.get_text(kidy_url, skip_cache=refresh_active_season)
                if not kidy_html:
                    continue
                date_str = t["start_date"] or active_label[:4]
                results = parse_tournament_kidy_html(
                    kidy_html,
                    tournament_name=t["name"],
                    fmt=fmt,
                    date_str=date_str,
                )
                if not results:
                    continue
                for r in results:
                    if r.source_speaker_id and r.source_speaker_id not in fresh_speaker_ids:
                        fresh_speaker_ids[r.source_speaker_id] = r.speaker_name

                t_data = TournamentData(
                    name=t["name"],
                    format=fmt,
                    date=date_str,
                    source="greybox",
                    results=results,
                    greybox_turnaj_id=tid,
                    greybox_season_id=str(active_sid),
                    greybox_debates_count=int(t["debates"]),
                )
                fresh_tournaments_by_id[tid] = t_data

            if fetch_positions and fresh_tournaments_by_id and fresh_speaker_ids:
                debata_to_tournament: Dict[str, TournamentData] = {}
                for tid, t_data in fresh_tournaments_by_id.items():
                    turnaj_url = urljoin(base_url, f"?page=turnaj&turnaj_id={tid}")
                    turnaj_html = client.get_text(turnaj_url, skip_cache=refresh_active_season)
                    if not turnaj_html:
                        continue
                    t_data.motion_balance = parse_tournament_motion_balance(turnaj_html, fmt=fmt)
                    for debata_id in parse_tournament_debate_ids(turnaj_html):
                        debata_to_tournament[debata_id] = t_data

                logger.info(
                    "Incremental Greybox: fetching ?page=clovek.debaty for %d speakers across %d new/updated tournaments...",
                    len(fresh_speaker_ids),
                    len(fresh_tournaments_by_id),
                )
                for cid, raw_name in sorted(fresh_speaker_ids.items()):
                    debaty_url = urljoin(base_url, f"?page=clovek.debaty&clovek_id={cid}")
                    debaty_html = client.get_text(debaty_url, skip_cache=refresh_active_season)
                    if not debaty_html:
                        continue
                    pos_counts = parse_clovek_debaty_positions(debaty_html)
                    if pos_counts:
                        positions_by_source_id[cid] = pos_counts
                    linked_speeches, found_motions, warnings = parse_clovek_debaty_speeches(
                        debaty_html,
                        speaker_name=raw_name,
                        debata_to_tournament=debata_to_tournament,
                        fmt=fmt,
                        source_speaker_id=cid,
                    )
                    for t_data, speech in linked_speeches:
                        t_data.speeches.append(speech)
                        if speech.motion_id and speech.motion_id in found_motions:
                            t_data.motions[speech.motion_id] = found_motions[speech.motion_id]
                    if warnings and linked_speeches:
                        linked_speeches[0][0].unlinked_motion_warnings.extend(warnings)

                populate_greybox_room_links(list(fresh_tournaments_by_id.values()))

            for tid, t_data in fresh_tournaments_by_id.items():
                tournaments_by_id[tid] = t_data
                new_or_updated_count += 1

            # 3. Probe active-season ?page=debaty to discover any new non-tournament klubovky
            if fetch_positions:
                debaty_list_url = urljoin(base_url, "?page=debaty")
                debaty_list_html = client.get_text(debaty_list_url, skip_cache=refresh_active_season)
                if debaty_list_html:
                    active_debates = parse_debaty_list_html(debaty_list_html)
                    known_tourn_dids: Set[str] = set()
                    for t_obj in tournaments_by_id.values():
                        if t_obj.is_klubovka_bucket:
                            continue
                        for sp in t_obj.speeches:
                            if sp.room_id and sp.room_id.startswith("gb:"):
                                known_tourn_dids.add(sp.room_id[3:])

                    kb_key = f"klubovky:{active_sid}"
                    active_kb = tournaments_by_id.get(kb_key)
                    if active_kb is None:
                        active_kb = _make_klubovka_bucket(
                            season_id=str(active_sid),
                            season_label=active_label,
                            fmt=fmt,
                        )
                    existing_kb_dids: Set[str] = {
                        sp.room_id[3:]
                        for sp in active_kb.speeches
                        if sp.room_id and sp.room_id.startswith("gb:")
                    }
                    existing_kb_keys: Set[Tuple[str, str]] = {
                        (sp.room_id or "", str(sp.source_speaker_id or sp.speaker_name))
                        for sp in active_kb.speeches
                    }

                    candidate_kb = [
                        row
                        for row in active_debates
                        if row["debata_id"] not in known_tourn_dids
                        and row["debata_id"] not in existing_kb_dids
                    ]
                    if candidate_kb:
                        logger.info(
                            "Incremental Greybox: inspecting %d new active-season debate(s) for klubovky...",
                            len(candidate_kb),
                        )
                        added_kb_debates = 0
                        for row in candidate_kb:
                            did = row["debata_id"]
                            detail_url = urljoin(base_url, f"?page=debata&debata_id={did}")
                            detail_html = client.get_text(detail_url, skip_cache=refresh_active_season)
                            if not detail_html:
                                continue
                            is_tourn_d, kb_speeches, kb_motion = parse_debata_detail_html(
                                detail_html,
                                debata_id=did,
                                tournament_name=active_kb.name,
                                fmt=fmt,
                                fallback_date=row["date"],
                                fallback_motion=row["motion_text"],
                                fallback_raw_result=row["raw_result"],
                            )
                            if is_tourn_d or not kb_speeches:
                                continue
                            added_any = False
                            for sp in kb_speeches:
                                dedup_key = (sp.room_id or "", str(sp.source_speaker_id or sp.speaker_name))
                                if dedup_key in existing_kb_keys:
                                    continue
                                existing_kb_keys.add(dedup_key)
                                active_kb.speeches.append(sp)
                                added_any = True
                            if added_any:
                                added_kb_debates += 1
                                if kb_motion is not None:
                                    active_kb.motions[kb_motion.motion_hash] = kb_motion
                        if active_kb.speeches:
                            active_kb.greybox_debates_count = len(
                                {sp.room_id for sp in active_kb.speeches if sp.room_id}
                            )
                            tournaments_by_id[kb_key] = active_kb
                        if added_kb_debates:
                            logger.info(
                                "Incremental Greybox: added %d new klubovka debate(s) to %s.",
                                added_kb_debates,
                                active_kb.name,
                            )

    ib_by_source_id, ib_by_speaker = sum_ib_by_season(ib_by_season)
    ordered_tournaments = [
        tournaments_by_id[tid]
        for tid in sorted(tournaments_by_id, key=lambda x: (int(x) if x.isdigit() else 0, x))
    ]
    return GreyboxScrapeResult(
        tournaments=ordered_tournaments,
        positions_by_speaker={},
        positions_by_source_id=positions_by_source_id,
        ib_by_source_id=ib_by_source_id,
        ib_by_speaker=ib_by_speaker,
        ib_by_season=ib_by_season,
        ib_seasons_parsed=len(ib_by_season),
        active_season_label=active_season_label,
        new_or_updated_tournaments=new_or_updated_count,
    )
