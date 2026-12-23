"""Czech Debate League (statistiky.debatovani.cz / Greybox) scraper with speech-to-motion linking."""

from __future__ import annotations

import logging
import math
import re
from collections import defaultdict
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


def parse_clovek_debaty_speeches(
    page_html: str,
    *,
    speaker_name: str,
    debata_to_tournament: Dict[str, TournamentData],
    fmt: str = "KP",
) -> Tuple[List[Tuple[TournamentData, SpeechRecord]], Dict[str, MotionRecord], List[str]]:
    """Extract scored speeches and linked motions from ?page=clovek.debaty&clovek_id=<id>.

    Only debates whose exact debata_id belongs to a scraped tournament in debata_to_tournament
    are linked (zero guessing by date). Missing motions leave motion_id=None and emit a warning.
    """
    soup = BeautifulSoup(page_html, "html.parser")
    mainbody = soup.find("div", id="mainbody") or soup
    table = mainbody.find("table")
    if not table:
        return [], {}, []

    linked: List[Tuple[TournamentData, SpeechRecord]] = []
    motions: Dict[str, MotionRecord] = {}
    warnings: List[str] = []

    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if len(tds) < 8:
            continue
        role = tds[6].get_text(strip=True).upper()
        if role not in _KP_POSITIONS:
            continue

        pts_text = tds[7].get_text(strip=True).replace(",", ".")
        if not pts_text:
            continue
        try:
            score_val = float(pts_text)
        except ValueError:
            continue

        debata_link = tds[5].find("a", href=True)
        if not debata_link:
            continue
        d_match = _DEBATA_ID_RE.search(debata_link["href"])
        if not d_match:
            continue
        debata_id = d_match.group(1)

        tournament = debata_to_tournament.get(debata_id)
        if tournament is None:
            # Debate is either a non-tournament practice debate or outside the selected seasons
            continue

        date_str = tds[0].get_text(strip=True) or tournament.date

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
        else:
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
                ),
            )
        )

    return linked, motions, warnings


def _select_seasons(
    all_seasons: List[Tuple[str, str]],
    filter_spec: Optional[Sequence[str] | str],
) -> List[Tuple[str, str]]:
    if not filter_spec or filter_spec == "all":
        return all_seasons
    if isinstance(filter_spec, str):
        if filter_spec.startswith("latest:"):
            try:
                n = int(filter_spec.split(":", 1)[1])
                return all_seasons[-n:] if n > 0 else []
            except ValueError:
                return all_seasons
        wanted = {s.strip() for s in filter_spec.split(",") if s.strip()}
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
) -> Tuple[List[TournamentData], Dict[str, Dict[str, int]], Dict[str, float], Dict[str, float]]:
    """Scrape Greybox across configured seasons, including exact debate->tournament motion links & IB.

    Returns:
      - tournaments: list of TournamentData objects (one per Greybox tournament with scores)
      - positions_by_speaker: {raw_speaker_name: {position: count}} from clovek.debaty
      - ib_by_source_id: {clovek_id: total_ib} from ?page=lide&kdo=ibody (1 request, all-time celkem)
      - ib_by_speaker: {raw_speaker_name: total_ib} fallback lookup from ?page=lide&kdo=ibody
    """
    if not greybox_cfg.get("enabled", True):
        return [], {}, {}, {}

    base_url = str(greybox_cfg.get("base_url", "https://statistiky.debatovani.cz/"))
    if not base_url.endswith("/"):
        base_url += "/"
    fmt = str(greybox_cfg.get("format", "KP")).upper()

    season_page_url = urljoin(base_url, "?page=season")
    season_html = client.get_text(season_page_url)
    if not season_html:
        logger.warning("Could not fetch Greybox seasons list (%s) — skipping Greybox.", season_page_url)
        return [], {}, {}, {}

    all_seasons = parse_seasons_html(season_html)
    selected_seasons = _select_seasons(
        all_seasons,
        seasons_override if seasons_override is not None else greybox_cfg.get("seasons", "all"),
    )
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
        )
        tournaments.append(t_data)
        tournaments_by_id[t["id"]] = t_data

    positions_by_speaker: Dict[str, Dict[str, int]] = {}
    if fetch_positions and speaker_ids:
        # Build exact debata_id -> TournamentData index from ?page=turnaj&turnaj_id=<id>
        debata_to_tournament: Dict[str, TournamentData] = {}
        logger.info(
            "Fetching Greybox tournament debate indexes (?page=turnaj) for %d tournaments...",
            len(tournaments_by_id),
        )
        for turnaj_id, t_data in tournaments_by_id.items():
            turnaj_url = urljoin(base_url, f"?page=turnaj&turnaj_id={turnaj_id}")
            turnaj_html = client.get_text(turnaj_url)
            if not turnaj_html:
                continue
            for debata_id in parse_tournament_debate_ids(turnaj_html):
                debata_to_tournament[debata_id] = t_data

        logger.info(
            "Mapped %d Greybox tournament debates; parsing speaking positions & speeches for %d speakers...",
            len(debata_to_tournament),
            len(speaker_ids),
        )
        for idx, (clovek_id, raw_name) in enumerate(sorted(speaker_ids.items()), start=1):
            debaty_url = urljoin(base_url, f"?page=clovek.debaty&clovek_id={clovek_id}")
            debaty_html = client.get_text(debaty_url)
            if debaty_html:
                pos_counts = parse_clovek_debaty_positions(debaty_html)
                if pos_counts:
                    positions_by_speaker[raw_name] = pos_counts

                linked_speeches, found_motions, warnings = parse_clovek_debaty_speeches(
                    debaty_html,
                    speaker_name=raw_name,
                    debata_to_tournament=debata_to_tournament,
                    fmt=fmt,
                )
                for t_data, speech in linked_speeches:
                    t_data.speeches.append(speech)
                    if speech.motion_id and speech.motion_id in found_motions:
                        t_data.motions[speech.motion_id] = found_motions[speech.motion_id]
                if warnings and linked_speeches:
                    linked_speeches[0][0].unlinked_motion_warnings.extend(warnings)

            if idx % 250 == 0:
                logger.info("  Greybox speaker history progress: %d/%d speakers...", idx, len(speaker_ids))

    # Fetch career IB leaderboard (?page=lide&kdo=ibody) in 1 single cached request
    ib_by_source_id: Dict[str, float] = {}
    ib_by_speaker: Dict[str, float] = {}
    ibody_url = urljoin(base_url, "?page=lide&kdo=ibody")
    ibody_html = client.get_text(ibody_url)
    if ibody_html:
        parsed_ib = parse_lide_ibody_html(ibody_html)
        for clovek_id, (raw_name, ib_val) in parsed_ib.items():
            ib_by_source_id[clovek_id] = ib_val
            ib_by_speaker[raw_name] = ib_val
        logger.info("Parsed %d career IB totals from Greybox ?page=lide&kdo=ibody.", len(parsed_ib))
    else:
        logger.warning("Could not fetch Greybox career IB leaderboard (%s).", ibody_url)

    return tournaments, positions_by_speaker, ib_by_source_id, ib_by_speaker
