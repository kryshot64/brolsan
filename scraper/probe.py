"""Stage 1 cheap resumable Tabbycat inbox normalizer & roster probe (no rounds/motions/LLM calls)."""

from __future__ import annotations

import argparse
import csv
import json
import logging
import re
import sys
import time
import zipfile
from collections import Counter, defaultdict
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Set, Tuple
from urllib.parse import urljoin, urlparse
from xml.etree import ElementTree as ET

from bs4 import BeautifulSoup

from scraper.greybox import (
    _select_seasons,
    parse_seasons_html,
    parse_tournament_kidy_html,
    parse_tournaments_html,
)
from scraper.http_client import CachedHttpClient
from scraper.merge import CAREER_OVERLAP_TOLERANCE_YEARS, extract_year
from scraper.normalize import is_placeholder_speaker, normalize_name, strip_diacritics
from scraper.tabbycat import (
    parse_manual_speaker_csv,
    parse_speaker_tab_html,
    parse_special_event,
)

logger = logging.getLogger("scraper.probe")

DEFAULT_INBOX_PATH = Path("scraper/tabbycat_inbox.csv")
DEFAULT_SOURCES_PATH = Path("scraper/sources.json")
DEFAULT_PROBE_CACHE_PATH = Path("scraper/probe_cache.json")
DEFAULT_REVIEW_QUEUE_PATH = Path("scraper/review_queue.csv")
DEFAULT_SKIPPED_LOG_PATH = Path("scraper/skipped_sources.log")
DEFAULT_MANUAL_TABS_DIR = Path("scraper/manual_tabs")

_SECTION_PATH_RE = re.compile(
    r"/(?:tab|results|motions|break|participants|checkins|feedback|adjudicators|teams|draw|public|private)(?:/.*)?$",
    re.IGNORECASE,
)
_TRAILING_UNDERSCORE_RE = re.compile(r"/_/?$")
_YEAR_RE = re.compile(r"(?:^|[^0-9])(20[0-2]\d)(?:[^0-9]|$)")
_SHORT_YEAR_RE = re.compile(r"(?:^|[-_/a-z])(2[0-6])(?:$|[-_/])", re.IGNORECASE)

SUPPORTED_FORMATS = frozenset({"WSDC", "BP"})
UNSUPPORTED_HOSTS = frozenset({"www.tabroom.com", "tabroom.com", "bp.tabbr.co", "tabbr.co"})

# Czech institution/team cue markers (checked on normalized diacritic-stripped lowercase text)
CZECH_INSTITUTION_MARKERS: Tuple[str, ...] = (
    "czech",
    "cze",
    "czechia",
    "prague",
    "praha",
    "brno",
    "charles",
    "muni",
    "adk",
    "gymn",
    "olomouc",
    "ostrava",
    "plzen",
    "liberec",
)
_CZECH_MARKER_PATTERNS = tuple(
    re.compile(rf"(?:^|[^a-z0-9]){re.escape(marker)}(?:$|[^a-z0-9])")
    if len(marker) <= 4
    else re.compile(re.escape(marker))
    for marker in CZECH_INSTITUTION_MARKERS
)

# Hints of unsupported debate formats (AP / Czech KP on Tabbycat)
_UNSUPPORTED_FORMAT_TITLE_RE = re.compile(
    r"\b(?:asian\s+parliamentary|karl\s+popper|debatn[ií]\s+liga|debatn[ií]\s+poh[aá]r)\b",
    re.IGNORECASE,
)

REVIEW_QUEUE_COLUMNS = [
    "url",
    "tournament_name",
    "year",
    "format",
    "matched_name",
    "greybox_span",
    "team_institution",
    "decision",
]


@dataclass
class InboxEntry:
    """Normalized, deduplicated candidate tournament from scraper/tabbycat_inbox.csv."""

    canonical_url: str
    raw_url: str
    format: str
    special_event: Optional[str] = None
    path_slug: Optional[str] = None


def normalize_inbox_url(raw_url: str) -> Tuple[str, Optional[str]]:
    """Normalize a Tabbycat URL for deduplication without treating '_' as a literal slug.

    Strips trailing section paths (/tab/..., /results/..., /motions/..., /break/..., /participants/...,
    /checkins/..., /feedback/...) and trailing /_/. Preserves real non-'_' path slugs on shared hosts.
    Returns (canonical_url, explicit_path_slug_or_None).
    """
    url = (raw_url or "").strip()
    if not url:
        return "", None
    if not re.match(r"^https?://", url, re.IGNORECASE):
        url = "https://" + url

    parsed = urlparse(url)
    host = parsed.netloc.lower().strip()
    if not host:
        return "", None
    scheme = "https" if host.endswith(".calicotab.com") else parsed.scheme.lower()

    path = parsed.path or "/"
    path = _SECTION_PATH_RE.sub("", path)
    path = _TRAILING_UNDERSCORE_RE.sub("/", path)
    segs = [s for s in path.split("/") if s]

    if not segs or segs[0] == "_":
        return f"{scheme}://{host}/", None

    slug = segs[0]
    return f"{scheme}://{host}/{slug}/", slug


def _extract_xlsx_rows(xlsx_path: Path) -> List[List[str]]:
    """Extract rows (including embedded hyperlinks) from an .xlsx workbook using stdlib zipfile+XML."""
    rows: List[List[str]] = []
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        shared_strings: List[str] = []
        if "xl/sharedStrings.xml" in zf.namelist():
            ss_root = ET.fromstring(zf.read("xl/sharedStrings.xml"))
            for si in ss_root.findall(".//{*}si"):
                text = "".join(t.text or "" for t in si.findall(".//{*}t"))
                shared_strings.append(text)

        sheet_names = sorted(n for n in zf.namelist() if re.match(r"xl/worksheets/sheet\d+\.xml$", n))
        for sheet_name in sheet_names:
            rel_name = sheet_name.replace("xl/worksheets/", "xl/worksheets/_rels/") + ".rels"
            rels: Dict[str, str] = {}
            if rel_name in zf.namelist():
                rel_root = ET.fromstring(zf.read(rel_name))
                for rel in rel_root.findall(".//{*}Relationship"):
                    rid = rel.attrib.get("Id")
                    target = rel.attrib.get("Target")
                    if rid and target:
                        rels[rid] = target

            ws_root = ET.fromstring(zf.read(sheet_name))
            hyperlink_by_ref: Dict[str, str] = {}
            for hl in ws_root.findall(".//{*}hyperlink"):
                ref = hl.attrib.get("ref")
                rid = next((v for k, v in hl.attrib.items() if k.endswith("}id") or k == "r:id"), None)
                if ref and rid and rid in rels:
                    hyperlink_by_ref[ref] = rels[rid]

            for row_el in ws_root.findall(".//{*}sheetData/{*}row"):
                cells: List[str] = []
                for c in row_el.findall("{*}c"):
                    ref = c.attrib.get("r", "")
                    if ref in hyperlink_by_ref:
                        cells.append(hyperlink_by_ref[ref])
                        continue
                    c_type = c.attrib.get("t", "")
                    v_el = c.find("{*}v")
                    val = v_el.text if v_el is not None and v_el.text is not None else ""
                    if c_type == "s" and val.isdigit():
                        idx = int(val)
                        val = shared_strings[idx] if idx < len(shared_strings) else ""
                    elif c_type == "inlineStr":
                        val = "".join(t.text or "" for t in c.findall(".//{*}t"))
                    cells.append(val.strip())
                if any(cells):
                    rows.append(cells)
    return rows


def load_inbox_entries(
    inbox_path: Path = DEFAULT_INBOX_PATH,
    sources_path: Path = DEFAULT_SOURCES_PATH,
) -> Tuple[List[InboxEntry], Dict[str, int]]:
    """Parse CSV/XLSX inbox, normalize URLs, and deduplicate against inbox & existing sources.json."""
    existing_canonical: Set[str] = set()
    if sources_path.is_file():
        sources_data = json.loads(sources_path.read_text(encoding="utf-8"))
        for src in sources_data.get("tabbycat", []):
            cu, _ = normalize_inbox_url(str(src.get("url", "")))
            if cu:
                existing_canonical.add(cu)

    raw_rows: List[List[str]] = []
    if inbox_path.suffix.lower() == ".xlsx":
        raw_rows = _extract_xlsx_rows(inbox_path)
    else:
        for line in inbox_path.read_text(encoding="utf-8-sig").splitlines():
            stripped = line.strip()
            if not stripped or stripped.startswith("#"):
                continue
            parsed = [p.strip() for p in next(csv.reader([stripped]))]
            if parsed:
                raw_rows.append(parsed)

    total_rows = 0
    dup_existing = 0
    dup_inbox = 0
    by_canonical: Dict[str, InboxEntry] = {}
    order: List[str] = []

    for parts in raw_rows:
        if not parts or not parts[0]:
            continue
        if parts[0].lower() in ("url", "link", "tab_url"):
            continue
        total_rows += 1
        raw_url = parts[0].strip()
        fmt = (parts[1].strip().upper() if len(parts) > 1 and parts[1].strip() else "")
        spec = parse_special_event(parts[2] if len(parts) > 2 else None)

        canonical, slug = normalize_inbox_url(raw_url)
        if not canonical:
            continue
        if canonical in existing_canonical:
            dup_existing += 1
            continue
        if canonical in by_canonical:
            dup_inbox += 1
            # Preserve explicit special_event if a duplicate row provides one
            if spec and not by_canonical[canonical].special_event:
                by_canonical[canonical].special_event = spec
            continue

        by_canonical[canonical] = InboxEntry(
            canonical_url=canonical,
            raw_url=raw_url,
            format=fmt,
            special_event=spec,
            path_slug=slug,
        )
        order.append(canonical)

    entries = [by_canonical[k] for k in order]
    stats = {
        "total_inbox_rows": total_rows,
        "already_in_sources": dup_existing,
        "duplicates_within_inbox": dup_inbox,
        "unique_to_probe": len(entries),
    }
    return entries, stats


def has_czech_institution_marker(text: Optional[str]) -> bool:
    """Return True if a team/institution label contains a Czech cue marker."""
    if not text:
        return False
    norm = strip_diacritics(text).lower()
    return any(pat.search(norm) for pat in _CZECH_MARKER_PATTERNS)


def build_greybox_lookup_from_cache(
    *,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    cache_dir: Path = Path("scraper/.cache"),
    seasons_override: Optional[str] = None,
) -> Tuple[Dict[str, List[Tuple[str, str, Optional[int], Optional[int]]]], Dict[Tuple[str, ...], List[Tuple[str, str, Optional[int], Optional[int]]]]]:
    """Build in-memory Greybox lookup strictly from cached Greybox pages (0 live HTTP requests).

    Returns:
      - by_norm_name: normalized_name -> [(clovek_id, display_name, first_year, last_year), ...]
      - by_sorted_tokens: sorted multi-word tokens -> [(clovek_id, display_name, first_year, last_year), ...]
    """
    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    gb_cfg = sources.get("greybox", {})
    base_url = str(gb_cfg.get("base_url", "https://statistiky.debatovani.cz/"))
    if not base_url.endswith("/"):
        base_url += "/"
    seasons_spec = seasons_override or gb_cfg.get("seasons", "2010/2011-2026/2027")

    client = CachedHttpClient(cache_dir=cache_dir, use_cache=True)

    def _read_cached(url: str, cache_key: Optional[str] = None) -> Optional[str]:
        key = cache_key or url
        if not client.has_cache(key):
            return None
        return client.get_text(url, cache_key=cache_key)

    season_html = _read_cached(urljoin(base_url, "?page=season"))
    if not season_html:
        raise RuntimeError("Cached Greybox seasons list missing in scraper/.cache/; run Phase 2.5a first.")

    all_seasons = parse_seasons_html(season_html)
    selected = _select_seasons(all_seasons, seasons_spec)

    years_by_cid: Dict[str, List[int]] = defaultdict(list)
    name_by_cid: Dict[str, str] = {}
    seen_t: Set[str] = set()

    for sid, season_label in selected:
        t_url = urljoin(base_url, "?page=turnaje")
        t_html = _read_cached(t_url, cache_key=f"{t_url}#season={sid}")
        if not t_html:
            continue
        for t in parse_tournaments_html(t_html):
            if t["debates"] <= 0 or t["id"] in seen_t:
                continue
            seen_t.add(t["id"])
            k_url = urljoin(base_url, f"?page=turnaj.kidy&turnaj_id={t['id']}")
            k_html = _read_cached(k_url)
            if not k_html:
                continue
            date_str = t["start_date"] or season_label[:4]
            t_year = extract_year(date_str)
            for r in parse_tournament_kidy_html(
                k_html, tournament_name=t["name"], fmt="KP", date_str=date_str
            ):
                if not r.source_speaker_id:
                    continue
                cid = r.source_speaker_id
                if cid not in name_by_cid:
                    name_by_cid[cid] = r.speaker_name.strip()
                if t_year is not None:
                    years_by_cid[cid].append(t_year)

    by_norm_name: Dict[str, List[Tuple[str, str, Optional[int], Optional[int]]]] = defaultdict(list)
    by_sorted_tokens: Dict[Tuple[str, ...], List[Tuple[str, str, Optional[int], Optional[int]]]] = defaultdict(list)

    for cid, raw_name in sorted(name_by_cid.items()):
        norm = normalize_name(raw_name)
        if not norm:
            continue
        yrs = years_by_cid.get(cid, [])
        entry = (cid, raw_name, min(yrs) if yrs else None, max(yrs) if yrs else None)
        by_norm_name[norm].append(entry)
        toks = tuple(sorted(norm.split()))
        if len(toks) >= 2:
            by_sorted_tokens[toks].append(entry)

    return dict(by_norm_name), dict(by_sorted_tokens)


def infer_tournament_year(*candidates: Optional[str]) -> Optional[int]:
    """Extract a plausible tournament year (2000-2029) from API metadata, title, slug, or URL."""
    for text in candidates:
        if not text:
            continue
        m = _YEAR_RE.search(str(text))
        if m:
            return int(m.group(1))
    for text in candidates:
        if not text:
            continue
        m2 = _SHORT_YEAR_RE.search(str(text))
        if m2:
            return 2000 + int(m2.group(1))
    return None


def _extract_html_title(page_html: str) -> str:
    soup = BeautifulSoup(page_html, "html.parser")
    if soup.title and soup.title.string:
        raw = soup.title.string.strip()
        # Strip standard Tabbycat suffixes like " | Speaker Tab" or " — Tabbycat"
        raw = re.split(r"\s+[|—–-]\s+(?:Speaker Tab|Tabbycat|Standings|Results)", raw, maxsplit=1)[0]
        return raw.strip()
    return ""


def _find_manual_csv_for_entry(
    entry: InboxEntry,
    *,
    year: Optional[int],
    manual_tabs_dir: Path = DEFAULT_MANUAL_TABS_DIR,
) -> Optional[Path]:
    """Locate a matching manual speaker tab CSV in scraper/manual_tabs/ ONLY as a fallback."""
    if not manual_tabs_dir.is_dir():
        return None
    if entry.special_event == "wsdc" and year is not None:
        for candidate in sorted(manual_tabs_dir.glob("*.csv")):
            low = candidate.name.lower()
            if "wsdc" in low and str(year) in low:
                return candidate
    return None


def resolve_true_tabbycat_slug(
    client: CachedHttpClient,
    entry: InboxEntry,
) -> Tuple[str, Optional[str], Optional[int], Optional[str]]:
    """Resolve the true tournament slug, name, year, and API error note using /api/v1/tournaments.

    Never treats '_' as a literal slug on bare hosts when /api/v1/tournaments exposes a real slug.
    """
    parsed = urlparse(entry.canonical_url)
    origin = f"{parsed.scheme}://{parsed.netloc}"

    if entry.path_slug:
        meta = client.get_json(f"{origin}/api/v1/tournaments/{entry.path_slug}")
        if isinstance(meta, dict):
            name = str(meta.get("name") or meta.get("short_name") or "").strip() or None
            yr = infer_tournament_year(name, str(meta.get("slug") or ""), entry.canonical_url)
            return entry.path_slug, name, yr, None
        return entry.path_slug, None, infer_tournament_year(entry.path_slug, entry.canonical_url), None

    # Bare host (or stripped /_/): query /api/v1/tournaments (no trailing slash) to discover true slug
    tournaments_json = client.get_json(f"{origin}/api/v1/tournaments")
    if isinstance(tournaments_json, list) and len(tournaments_json) == 1 and isinstance(tournaments_json[0], dict):
        t0 = tournaments_json[0]
        slug = str(t0.get("slug") or "").strip()
        if not slug:
            t_url = str(t0.get("url") or "").rstrip("/")
            slug = t_url.rsplit("/", 1)[-1] if "/" in t_url else "_"
        name = str(t0.get("name") or t0.get("short_name") or "").strip() or None
        yr = infer_tournament_year(name, slug, entry.canonical_url)
        return (slug or "_"), name, yr, None

    if isinstance(tournaments_json, list) and len(tournaments_json) > 1:
        # Shared multi-tournament host without a slug in the URL -> ambiguous
        return "_", None, infer_tournament_year(entry.canonical_url), "multi_tournament_host_no_slug"

    # Fallback when API v1 is disabled/404 on a single-tournament host
    return "_", None, infer_tournament_year(entry.canonical_url), None


def intersect_roster_with_greybox(
    speakers: Sequence[Tuple[str, Optional[str]]],
    *,
    tournament_year: Optional[int],
    gb_by_norm: Mapping[str, Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    gb_by_sorted: Mapping[Tuple[str, ...], Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
) -> Tuple[List[Dict[str, Any]], int]:
    """Intersect public speakers against Greybox lookup using the ±4-year career-span guard.

    Returns (era_compatible_matches, era_mismatch_rejections).
    """
    matches_by_cid: Dict[str, Dict[str, Any]] = {}
    era_mismatches = 0

    for raw_name, team_or_inst in speakers:
        if not raw_name or is_placeholder_speaker(raw_name):
            continue
        norm = normalize_name(raw_name)
        if not norm:
            continue

        cands = list(gb_by_norm.get(norm, ()))
        if not cands:
            toks = tuple(sorted(norm.split()))
            if len(toks) >= 2:
                cands = list(gb_by_sorted.get(toks, ()))
        if not cands:
            continue

        era_ok: List[Tuple[str, str, Optional[int], Optional[int]]] = []
        for cid, gb_name, first_yr, last_yr in cands:
            if (
                tournament_year is not None
                and first_yr is not None
                and last_yr is not None
                and (tournament_year < first_yr - tolerance_years or tournament_year > last_yr + tolerance_years)
            ):
                continue
            era_ok.append((cid, gb_name, first_yr, last_yr))

        if not era_ok:
            era_mismatches += 1
            continue

        # Record the match (if duplicate Greybox names exist, keep first cid for counting distinct matched people)
        cid, gb_name, first_yr, last_yr = era_ok[0]
        span_str = f"{first_yr}-{last_yr}" if first_yr is not None and last_yr is not None else "unknown"
        if cid not in matches_by_cid:
            matches_by_cid[cid] = {
                "clovek_id": cid,
                "matched_name": gb_name,
                "tab_name": raw_name,
                "greybox_span": span_str,
                "team_institution": team_or_inst or "",
                "has_czech_cue": has_czech_institution_marker(team_or_inst),
                "ambiguous_greybox_dupes": len(era_ok) > 1,
            }
        elif has_czech_institution_marker(team_or_inst):
            matches_by_cid[cid]["has_czech_cue"] = True
            matches_by_cid[cid]["team_institution"] = team_or_inst or matches_by_cid[cid]["team_institution"]

    return list(matches_by_cid.values()), era_mismatches


def probe_single_entry(
    client: CachedHttpClient,
    entry: InboxEntry,
    *,
    gb_by_norm: Mapping[str, Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    gb_by_sorted: Mapping[Tuple[str, ...], Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    manual_tabs_dir: Path = DEFAULT_MANUAL_TABS_DIR,
) -> Dict[str, Any]:
    """Run Stage 1 cheap roster probe on one normalized inbox entry (zero round/motion/LLM calls)."""
    parsed = urlparse(entry.canonical_url)
    host = parsed.netloc.lower()
    origin = f"{parsed.scheme}://{host}"
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    def _verdict(
        decision: str,
        reason: str,
        *,
        resolved_url: str = entry.canonical_url,
        tournament_name: str = "",
        year: Optional[int] = None,
        matches: Optional[List[Dict[str, Any]]] = None,
        era_mismatches: int = 0,
        speaker_count: int = 0,
        manual_speaker_csv: Optional[str] = None,
    ) -> Dict[str, Any]:
        return {
            "canonical_url": entry.canonical_url,
            "resolved_url": resolved_url,
            "raw_url": entry.raw_url,
            "format": entry.format,
            "special_event": entry.special_event,
            "tournament_name": tournament_name,
            "year": year,
            "decision": decision,
            "reason": reason,
            "speaker_count": speaker_count,
            "matched_count": len(matches or []),
            "era_mismatch_count": era_mismatches,
            "matches": matches or [],
            "manual_speaker_csv": manual_speaker_csv,
            "probed_at": now_iso,
        }

    # 1. Non-Tabbycat host or unsupported format in CSV
    if host in UNSUPPORTED_HOSTS:
        return _verdict("rejected", "unsupported_non_tabbycat_host")
    if entry.format and entry.format not in SUPPORTED_FORMATS:
        return _verdict("rejected", f"unsupported_format:{entry.format}")

    # 2. Resolve true slug & tournament metadata via /api/v1/tournaments (no trailing slash)
    slug, api_name, api_year, slug_err = resolve_true_tabbycat_slug(client, entry)
    if slug_err:
        return _verdict("rejected", slug_err)

    resolved_root = f"{origin}/{slug}/"
    speaker_tab_url = urljoin(resolved_root, "tab/speaker/")

    # 3. Fetch public speaker standings HTML (1 GET request; never fetches team records or rounds)
    tab_html = client.get_text(speaker_tab_url)
    html_title = _extract_html_title(tab_html) if tab_html else ""
    tournament_name = api_name or html_title or slug or host
    year = api_year or infer_tournament_year(html_title, tournament_name, resolved_root)

    if _UNSUPPORTED_FORMAT_TITLE_RE.search(tournament_name):
        return _verdict(
            "rejected",
            "unsupported_format_title",
            resolved_url=resolved_root,
            tournament_name=tournament_name,
            year=year,
        )

    roster: List[Tuple[str, Optional[str]]] = []
    manual_csv_used: Optional[str] = None

    if tab_html:
        parsed_results, _team_urls = parse_speaker_tab_html(
            tab_html,
            tournament_name=tournament_name,
            fmt=entry.format or "BP",
            date_str=str(year) if year else "",
            base_origin=origin,
        )
        roster = [(r.speaker_name, r.club_or_team) for r in parsed_results]

    # 4. If live speaker tab failed/empty, check if it's private vs dead, and defer to manual CSV ONLY if present
    if not roster:
        fallback_csv = _find_manual_csv_for_entry(entry, year=year, manual_tabs_dir=manual_tabs_dir)
        if fallback_csv is not None:
            csv_results, _, _ = parse_manual_speaker_csv(
                fallback_csv,
                tournament_name=tournament_name,
                fmt=entry.format or "WSDC",
                date_str=str(year) if year else "",
            )
            if csv_results:
                roster = [(r.speaker_name, r.club_or_team) for r in csv_results]
                manual_csv_used = fallback_csv.as_posix()

    if not roster:
        # Distinguish private/redacted Tabbycat from dead/unreachable host
        if tab_html is None:
            # Check if root / API responded to tell dead vs private speaker tab
            if api_name or client.get_text(resolved_root) is not None:
                return _verdict(
                    "rejected",
                    "private_or_unavailable_speaker_tab",
                    resolved_url=resolved_root,
                    tournament_name=tournament_name,
                    year=year,
                )
            return _verdict(
                "rejected",
                "dead_or_unreachable",
                resolved_url=resolved_root,
                tournament_name=tournament_name,
                year=year,
            )
        return _verdict(
            "rejected",
            "empty_or_private_speaker_tab",
            resolved_url=resolved_root,
            tournament_name=tournament_name,
            year=year,
        )

    # 5. Intersect roster with Greybox lookup using ±4-year career-span guard
    matches, era_mismatches = intersect_roster_with_greybox(
        roster,
        tournament_year=year,
        gb_by_norm=gb_by_norm,
        gb_by_sorted=gb_by_sorted,
    )

    # 6. Classification rules
    if entry.special_event in ("wsdc", "eurosdc"):
        reason = f"explicit_special_event:{entry.special_event}" + ("+manual_csv" if manual_csv_used else "")
        return _verdict(
            "auto_admit",
            reason,
            resolved_url=resolved_root,
            tournament_name=tournament_name,
            year=year,
            matches=matches,
            era_mismatches=era_mismatches,
            speaker_count=len(roster),
            manual_speaker_csv=manual_csv_used,
        )

    if len(matches) >= 2:
        return _verdict(
            "auto_admit",
            f"matched_{len(matches)}_greybox_speakers",
            resolved_url=resolved_root,
            tournament_name=tournament_name,
            year=year,
            matches=matches,
            era_mismatches=era_mismatches,
            speaker_count=len(roster),
            manual_speaker_csv=manual_csv_used,
        )

    if len(matches) == 1:
        if matches[0].get("has_czech_cue"):
            return _verdict(
                "auto_admit",
                "single_match_with_czech_institution_cue",
                resolved_url=resolved_root,
                tournament_name=tournament_name,
                year=year,
                matches=matches,
                era_mismatches=era_mismatches,
                speaker_count=len(roster),
                manual_speaker_csv=manual_csv_used,
            )
        return _verdict(
            "review",
            "single_match_no_czech_cue",
            resolved_url=resolved_root,
            tournament_name=tournament_name,
            year=year,
            matches=matches,
            era_mismatches=era_mismatches,
            speaker_count=len(roster),
            manual_speaker_csv=manual_csv_used,
        )

    rej_reason = "era_mismatch_only" if era_mismatches > 0 else "zero_greybox_matches"
    return _verdict(
        "rejected",
        rej_reason,
        resolved_url=resolved_root,
        tournament_name=tournament_name,
        year=year,
        matches=[],
        era_mismatches=era_mismatches,
        speaker_count=len(roster),
        manual_speaker_csv=manual_csv_used,
    )


def load_probe_cache(cache_path: Path = DEFAULT_PROBE_CACHE_PATH) -> Dict[str, Dict[str, Any]]:
    if not cache_path.is_file():
        return {}
    try:
        data = json.loads(cache_path.read_text(encoding="utf-8"))
        return data if isinstance(data, dict) else {}
    except (OSError, json.JSONDecodeError):
        return {}


def save_probe_cache(cache_path: Path, cache: Mapping[str, Dict[str, Any]]) -> None:
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    cache_path.write_text(
        json.dumps(dict(sorted(cache.items())), ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def write_review_queue_csv(
    review_verdicts: Sequence[Dict[str, Any]],
    review_path: Path = DEFAULT_REVIEW_QUEUE_PATH,
) -> None:
    """Write single-match non-Czech ambiguous tabs to scraper/review_queue.csv (preserving existing decisions)."""
    existing_decisions: Dict[str, str] = {}
    if review_path.is_file():
        try:
            with review_path.open("r", encoding="utf-8-sig", newline="") as fh:
                for row in csv.DictReader(fh):
                    u = (row.get("url") or "").strip()
                    dec = (row.get("decision") or "").strip()
                    if u and dec:
                        existing_decisions[u] = dec
        except OSError:
            pass

    review_path.parent.mkdir(parents=True, exist_ok=True)
    with review_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=REVIEW_QUEUE_COLUMNS)
        writer.writeheader()
        for v in sorted(review_verdicts, key=lambda x: (str(x.get("year") or ""), x.get("resolved_url", ""))):
            m0 = (v.get("matches") or [{}])[0]
            url = v.get("resolved_url") or v.get("canonical_url", "")
            writer.writerow(
                {
                    "url": url,
                    "tournament_name": v.get("tournament_name", ""),
                    "year": v.get("year") if v.get("year") is not None else "",
                    "format": v.get("format", ""),
                    "matched_name": m0.get("matched_name", ""),
                    "greybox_span": m0.get("greybox_span", ""),
                    "team_institution": m0.get("team_institution", ""),
                    "decision": existing_decisions.get(url, ""),
                }
            )


def write_skipped_sources_log(
    rejected_verdicts: Sequence[Dict[str, Any]],
    log_path: Path = DEFAULT_SKIPPED_LOG_PATH,
) -> None:
    log_path.parent.mkdir(parents=True, exist_ok=True)
    header = [
        f"# Stage 1 Rejected Tabbycat Sources ({datetime.now(timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')})",
        f"# Total rejected: {len(rejected_verdicts)}",
        "",
    ]
    lines = [
        f"[{v.get('reason', 'rejected')}] {v.get('canonical_url')} "
        f"(name='{v.get('tournament_name', '')}', year={v.get('year')}, speakers={v.get('speaker_count', 0)}, era_mismatches={v.get('era_mismatch_count', 0)})"
        for v in sorted(rejected_verdicts, key=lambda x: (x.get("reason", ""), x.get("canonical_url", "")))
    ]
    log_path.write_text("\n".join(header + lines) + "\n", encoding="utf-8")


def promote_admitted_to_sources(
    admitted_verdicts: Sequence[Dict[str, Any]],
    sources_path: Path = DEFAULT_SOURCES_PATH,
) -> int:
    """Append newly auto_admit tournaments to scraper/sources.json without duplicating existing ones."""
    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    tabbycat_list: List[Dict[str, Any]] = list(sources.get("tabbycat", []))
    existing_canonical = {normalize_inbox_url(str(t.get("url", "")))[0] for t in tabbycat_list}

    added = 0
    for v in admitted_verdicts:
        cu = v.get("canonical_url") or normalize_inbox_url(v.get("resolved_url", ""))[0]
        if not cu or cu in existing_canonical:
            continue
        entry: Dict[str, Any] = {
            "name": v.get("tournament_name") or cu,
            "url": v.get("resolved_url") or cu,
            "format": v.get("format") or "BP",
            "year": v.get("year"),
            "special_event": v.get("special_event"),
        }
        if v.get("manual_speaker_csv"):
            entry["manual_speaker_csv"] = v["manual_speaker_csv"]
        tabbycat_list.append(entry)
        existing_canonical.add(cu)
        added += 1

    if added > 0:
        sources["tabbycat"] = tabbycat_list
        sources_path.write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return added


def run_probe(
    *,
    inbox_path: Path = DEFAULT_INBOX_PATH,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    probe_cache_path: Path = DEFAULT_PROBE_CACHE_PATH,
    review_queue_path: Path = DEFAULT_REVIEW_QUEUE_PATH,
    skipped_log_path: Path = DEFAULT_SKIPPED_LOG_PATH,
    cache_dir: Path = Path("scraper/.cache"),
    manual_tabs_dir: Path = DEFAULT_MANUAL_TABS_DIR,
    limit: Optional[int] = None,
    delay: float = 0.35,
    small_host_delay: float = 1.0,
    promote: bool = True,
    client: Optional[CachedHttpClient] = None,
) -> Dict[str, Any]:
    """Execute Stage 1 cheap resumable roster probe across inbox URLs."""
    entries, inbox_stats = load_inbox_entries(inbox_path, sources_path)
    gb_by_norm, gb_by_sorted = build_greybox_lookup_from_cache(
        sources_path=sources_path,
        cache_dir=cache_dir,
    )
    probe_cache = load_probe_cache(probe_cache_path)

    if client is None:
        host_delays = {
            "tab.debate.si": small_host_delay,
            "hdd.debate.si": small_host_delay,
            "tab.wsdc.online": small_host_delay,
        }
        client = CachedHttpClient(
            cache_dir=cache_dir,
            use_cache=True,
            delay=delay,
            host_delays=host_delays,
            timeout=(5.0, 10.0),
            max_retries=2,
            fast_fail_dead_hosts=True,
        )

    unprobed = [e for e in entries if e.canonical_url not in probe_cache]
    batch = unprobed[:limit] if limit is not None else unprobed
    logger.info(
        "Stage 1 probe: %d unique inbox URLs (%d already in probe_cache, %d unprobed, running %d now).",
        len(entries),
        len(entries) - len(unprobed),
        len(unprobed),
        len(batch),
    )

    t0 = time.monotonic()
    probed_now: List[Dict[str, Any]] = []
    for idx, entry in enumerate(batch, start=1):
        verdict = probe_single_entry(
            client,
            entry,
            gb_by_norm=gb_by_norm,
            gb_by_sorted=gb_by_sorted,
            manual_tabs_dir=manual_tabs_dir,
        )
        probe_cache[entry.canonical_url] = verdict
        save_probe_cache(probe_cache_path, probe_cache)
        probed_now.append(verdict)
        logger.info(
            "  [%d/%d] %-10s | %-34s | matches=%d | %s (%s)",
            idx,
            len(batch),
            verdict["decision"],
            verdict["reason"],
            verdict["matched_count"],
            verdict["tournament_name"] or verdict["canonical_url"],
            verdict["year"],
        )

    elapsed = time.monotonic() - t0
    sec_per_url = (elapsed / len(probed_now)) if probed_now else 0.0
    remaining = max(0, len(unprobed) - len(batch))

    # Aggregate verdicts across all entries currently in probe_cache that belong to this inbox
    inbox_urls = {e.canonical_url for e in entries}
    all_verdicts = [probe_cache[u] for u in sorted(inbox_urls) if u in probe_cache]
    admitted = [v for v in all_verdicts if v["decision"] == "auto_admit"]
    reviewed = [v for v in all_verdicts if v["decision"] == "review"]
    rejected = [v for v in all_verdicts if v["decision"] == "rejected"]

    write_review_queue_csv(reviewed, review_queue_path)
    write_skipped_sources_log(rejected, skipped_log_path)
    newly_promoted = promote_admitted_to_sources(admitted, sources_path) if promote else 0

    reason_counts = Counter(v["reason"] for v in rejected)
    summary = {
        "inbox_stats": inbox_stats,
        "probed_this_run": len(probed_now),
        "remaining_unprobed": remaining,
        "elapsed_seconds": round(elapsed, 2),
        "seconds_per_url": round(sec_per_url, 2),
        "estimated_remaining_minutes": round((remaining * sec_per_url) / 60.0, 1) if sec_per_url > 0 else 0.0,
        "auto_admit_total": len(admitted),
        "newly_promoted_to_sources": newly_promoted,
        "review_total": len(reviewed),
        "rejected_total": len(rejected),
        "rejected_by_reason": dict(reason_counts.most_common()),
        "probed_now": probed_now,
        "review_rows": reviewed,
    }
    return summary


def build_arg_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="Stage 1 cheap resumable Tabbycat inbox roster probe.")
    p.add_argument("--inbox", type=Path, default=DEFAULT_INBOX_PATH)
    p.add_argument("--sources", type=Path, default=DEFAULT_SOURCES_PATH)
    p.add_argument("--probe-cache", type=Path, default=DEFAULT_PROBE_CACHE_PATH)
    p.add_argument("--review-queue", type=Path, default=DEFAULT_REVIEW_QUEUE_PATH)
    p.add_argument("--skipped-log", type=Path, default=DEFAULT_SKIPPED_LOG_PATH)
    p.add_argument("--limit", type=int, default=None, help="Probe at most N unprobed URLs (e.g. --limit 10 smoke test).")
    p.add_argument("--delay", type=float, default=0.35, help="Polite delay on standard Tabbycat hosts (default: 0.35s).")
    p.add_argument("--small-host-delay", type=float, default=1.0, help="Polite delay on small hosts like tab.debate.si.")
    p.add_argument("--no-promote", action="store_true", help="Do not promote auto_admit entries into scraper/sources.json yet.")
    return p


def main(argv: Optional[List[str]] = None) -> int:
    args = build_arg_parser().parse_args(argv)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )
    summary = run_probe(
        inbox_path=args.inbox,
        sources_path=args.sources,
        probe_cache_path=args.probe_cache,
        review_queue_path=args.review_queue,
        skipped_log_path=args.skipped_log,
        limit=args.limit,
        delay=args.delay,
        small_host_delay=args.small_host_delay,
        promote=not args.no_promote,
    )
    print("\n=== STAGE 1 PROBE SUMMARY ===")
    print(json.dumps({k: v for k, v in summary.items() if k not in ("probed_now", "review_rows")}, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
