"""One-command CLI to validate, probe, and add a new Tabbycat URL or manual CSV tab to sources.json."""

from __future__ import annotations

import argparse
import ipaddress
import json
import logging
import re
import socket
import statistics
import sys
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Set, Tuple
from urllib.parse import urljoin, urlparse

from scraper.archive import DEFAULT_ARCHIVE_PATH, load_archive_snapshot, tabbycat_archive_key
from scraper.http_client import CachedHttpClient
from scraper.merge import CAREER_OVERLAP_TOLERANCE_YEARS, extract_year
from scraper.normalize import is_placeholder_speaker, normalize_name
from scraper.probe import (
    DEFAULT_SOURCES_PATH,
    InboxEntry,
    _extract_html_title,
    has_czech_institution_marker,
    infer_tournament_year,
    normalize_inbox_url,
    resolve_true_tabbycat_slug,
)
from scraper.tabbycat import (
    parse_manual_speaker_csv,
    parse_speaker_tab_html,
    parse_special_event,
)

logger = logging.getLogger("scraper.add_tab")

_UNSAFE_URL_CHARS_RE = re.compile(r"[\s;`$|&<>'\"\\]")
_WSDC_TITLE_CUES_RE = re.compile(
    r"\b(?:wsdc|eurosdc|world\s+schools?|schools?\s+(?:open|cup|debating|championship)|"
    r"europen|thistle\s+cup|prague\s+debate\s+spring|idtl|eco\s*20\d\d|english\s+college\s+open)\b",
    re.IGNORECASE,
)
_BP_TITLE_CUES_RE = re.compile(
    r"\b(?:bp|british\s+parliamentary|wudc|eudc|pre-?wudc|pre-?eudc|"
    r"iv|intervarsity|am[cč]sr)\b",
    re.IGNORECASE,
)
_BLOCKED_HOST_SUFFIXES: Tuple[str, ...] = (".localhost", ".local", ".internal", ".home.arpa")
_BLOCKED_HOST_EXACT: Set[str] = {"localhost", "ip6-localhost", "ip6-loopback"}


class AddTabError(RuntimeError):
    """Raised when a candidate tab URL/CSV fails safety, deduplication, or probe validation."""


class UnsafeTabUrlError(AddTabError):
    """Raised when a candidate remote URL violates HTTPS/public-host SSRF safety guards."""


class DuplicateTabError(AddTabError):
    """Raised when a tournament already exists in scraper/sources.json and --force was not passed."""


@dataclass
class TabProbeSummary:
    """Structured probe & Greybox roster-matching summary for a single candidate tournament."""

    target: str
    is_csv: bool
    canonical_url: Optional[str]
    resolved_url: Optional[str]
    manual_speaker_csv: Optional[str]
    tournament_name: str
    format: str
    year: Optional[int]
    special_event: Optional[str]
    total_speakers: int
    matched_speakers: List[Dict[str, Any]] = field(default_factory=list)
    duplicate_collisions: List[Dict[str, Any]] = field(default_factory=list)
    career_span_collisions: List[Dict[str, Any]] = field(default_factory=list)
    pinned_disambiguations: Dict[str, str] = field(default_factory=dict)

    def to_sources_entry(self) -> Dict[str, Any]:
        """Build a scraper/sources.json tabbycat entry with canonical key order."""
        entry: Dict[str, Any] = {
            "name": self.tournament_name,
            "url": self.resolved_url,
            "format": self.format,
            "year": self.year,
            "special_event": self.special_event,
        }
        if self.manual_speaker_csv:
            entry["manual_speaker_csv"] = self.manual_speaker_csv
        return entry

    def to_summary_dict(self) -> Dict[str, Any]:
        return {
            "target": self.target,
            "is_csv": self.is_csv,
            "canonical_url": self.canonical_url,
            "resolved_url": self.resolved_url,
            "manual_speaker_csv": self.manual_speaker_csv,
            "tournament_name": self.tournament_name,
            "format": self.format,
            "year": self.year,
            "special_event": self.special_event,
            "total_speakers": self.total_speakers,
            "matched_count": len(self.matched_speakers),
            "matched_speakers": self.matched_speakers,
            "duplicate_collisions": self.duplicate_collisions,
            "career_span_collisions": self.career_span_collisions,
            "pinned_disambiguations": self.pinned_disambiguations,
        }


def _check_ip_is_public(ip_str: str, host: str) -> None:
    try:
        ip = ipaddress.ip_address(ip_str)
    except ValueError as exc:
        raise UnsafeTabUrlError(f"Invalid IP address '{ip_str}' resolved for host '{host}'.") from exc

    if isinstance(ip, ipaddress.IPv6Address) and ip.ipv4_mapped is not None:
        ip = ip.ipv4_mapped

    if (
        not ip.is_global
        or ip.is_private
        or ip.is_loopback
        or ip.is_link_local
        or ip.is_multicast
        or ip.is_reserved
        or ip.is_unspecified
    ):
        raise UnsafeTabUrlError(
            f"Rejected non-public target address '{ip_str}' for host '{host}'."
        )


def validate_public_https_url(raw_url: str, *, resolve_dns: bool = True) -> str:
    """Strictly validate that raw_url is a public https:// URL (blocks SSRF, non-HTTPS, private/loopback targets)."""
    url = (raw_url or "").strip()
    if not url:
        raise UnsafeTabUrlError("Tab URL cannot be empty.")
    if _UNSAFE_URL_CHARS_RE.search(url) or any(ord(ch) < 32 for ch in url):
        raise UnsafeTabUrlError("Tab URL contains disallowed whitespace, control, or shell characters.")

    parsed = urlparse(url)
    if parsed.scheme.lower() != "https":
        raise UnsafeTabUrlError(
            f"Only https:// URLs are permitted (got scheme '{parsed.scheme or 'none'}')."
        )
    if parsed.username or parsed.password:
        raise UnsafeTabUrlError("URLs with embedded credentials are not permitted.")

    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        raise UnsafeTabUrlError("Tab URL is missing a valid hostname.")
    if host in _BLOCKED_HOST_EXACT or any(host.endswith(sfx) for sfx in _BLOCKED_HOST_SUFFIXES):
        raise UnsafeTabUrlError(f"Rejected local/internal hostname '{host}'.")

    # If host is a literal IP address, validate it directly; otherwise require a public FQDN with a dot
    try:
        ipaddress.ip_address(host)
    except ValueError:
        if "." not in host:
            raise UnsafeTabUrlError(f"Rejected single-label non-public hostname '{host}'.")
    else:
        _check_ip_is_public(host, host)

    if resolve_dns:
        port = parsed.port or 443
        try:
            infos = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
        except socket.gaierror as exc:
            raise UnsafeTabUrlError(f"Could not resolve hostname '{host}': {exc}") from exc
        if not infos:
            raise UnsafeTabUrlError(f"Hostname '{host}' resolved to zero addresses.")
        for _fam, _type, _proto, _canon, sockaddr in infos:
            _check_ip_is_public(str(sockaddr[0]), host)

    return url


def is_local_csv_target(target: str) -> bool:
    """Return True if target is a local .csv path (never matches URLs with a scheme like file:// or http://)."""
    s = (target or "").strip()
    if not s or "://" in s:
        return False
    return s.lower().endswith(".csv")


def load_greybox_roster_from_archive(
    archive_path: Path = DEFAULT_ARCHIVE_PATH,
) -> Tuple[
    Dict[str, List[Tuple[str, str, Optional[int], Optional[int]]]],
    Dict[Tuple[str, ...], List[Tuple[str, str, Optional[int], Optional[int]]]],
    Dict[str, Tuple[str, Optional[int], Optional[int]]],
]:
    """Load Greybox speaker roster & career-year spans from archive_snapshot.json.gz (0 Greybox HTTP requests).

    Returns (by_norm_name, by_sorted_tokens, by_cid).
    """
    archive = load_archive_snapshot(archive_path)
    if not archive or not isinstance(archive.get("greybox_tournaments"), Mapping):
        raise AddTabError(
            f"Could not load Greybox roster from archive snapshot at {archive_path}. "
            "Ensure scraper/archive_snapshot.json.gz exists."
        )

    years_by_cid: Dict[str, List[int]] = defaultdict(list)
    name_by_cid: Dict[str, str] = {}

    for t_obj in archive["greybox_tournaments"].values():
        if not isinstance(t_obj, Mapping):
            continue
        t_year = extract_year(str(t_obj.get("date") or ""))
        for r in t_obj.get("results") or ():
            cid = str(r.get("sid") or "").strip()
            raw_name = str(r.get("n") or "").strip()
            if not cid or not raw_name or is_placeholder_speaker(raw_name):
                continue
            if cid not in name_by_cid:
                name_by_cid[cid] = raw_name
            yr = extract_year(str(r.get("d") or "")) or t_year
            if yr is not None:
                years_by_cid[cid].append(yr)
        for sp in t_obj.get("speeches") or ():
            cid = str(sp.get("sid") or "").strip()
            if cid and cid in name_by_cid:
                yr = extract_year(str(sp.get("d") or "")) or t_year
                if yr is not None:
                    years_by_cid[cid].append(yr)

    by_norm_name: Dict[str, List[Tuple[str, str, Optional[int], Optional[int]]]] = defaultdict(list)
    by_sorted_tokens: Dict[Tuple[str, ...], List[Tuple[str, str, Optional[int], Optional[int]]]] = defaultdict(list)
    by_cid: Dict[str, Tuple[str, Optional[int], Optional[int]]] = {}

    for cid, raw_name in sorted(name_by_cid.items()):
        yrs = years_by_cid.get(cid, [])
        first_yr = min(yrs) if yrs else None
        last_yr = max(yrs) if yrs else None
        entry = (cid, raw_name, first_yr, last_yr)
        by_cid[cid] = (raw_name, first_yr, last_yr)
        norm = normalize_name(raw_name)
        if not norm:
            continue
        by_norm_name[norm].append(entry)
        toks = tuple(sorted(norm.split()))
        if len(toks) >= 2:
            by_sorted_tokens[toks].append(entry)

    return dict(by_norm_name), dict(by_sorted_tokens), by_cid


def infer_tab_format(
    *,
    requested_format: str = "auto",
    special_event: Optional[str] = None,
    tournament_name: str = "",
    url_or_path: str = "",
    parsed_results: Sequence[Any] = (),
) -> str:
    """Resolve tournament format ('WSDC' or 'BP') from explicit flag, special event, metadata, and score scale."""
    req = (requested_format or "auto").strip().upper()
    if req in ("WSDC", "BP"):
        return req
    if special_event in ("wsdc", "eurosdc"):
        return "WSDC"

    # Explicit WSDC reply speeches in speaker tab definitively prove WSDC format
    if any(
        (getattr(r, "reply_speeches", 0) or 0) > 0 or getattr(r, "reply_avg_score", None) is not None
        for r in parsed_results
    ):
        return "WSDC"

    combined_meta = f"{tournament_name} {url_or_path}"
    has_wsdc_cue = bool(_WSDC_TITLE_CUES_RE.search(combined_meta))
    has_bp_cue = bool(_BP_TITLE_CUES_RE.search(combined_meta))

    if has_wsdc_cue and not has_bp_cue:
        return "WSDC"
    if has_bp_cue and not has_wsdc_cue:
        return "BP"

    # Score-scale fallback: WSDC substantive averages cluster around 65-73, BP averages around 73-84
    avgs = [
        float(getattr(r, "avg_score"))
        for r in parsed_results
        if getattr(r, "avg_score", None) is not None and float(getattr(r, "avg_score")) > 0.0
    ]
    if avgs:
        med = statistics.median(avgs)
        if med < 73.0:
            return "WSDC"
        return "BP"

    return "WSDC" if has_wsdc_cue else "BP"


def match_speakers_with_collisions(
    speakers: Sequence[Tuple[str, Optional[str]]],
    *,
    tournament_year: Optional[int],
    gb_by_norm: Mapping[str, Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    gb_by_sorted: Mapping[Tuple[str, ...], Sequence[Tuple[str, str, Optional[int], Optional[int]]]],
    gb_by_cid: Mapping[str, Tuple[str, Optional[int], Optional[int]]],
    name_disambiguation: Optional[Mapping[str, str]] = None,
    tolerance_years: int = CAREER_OVERLAP_TOLERANCE_YEARS,
) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Cross-match speakers against Greybox archive roster, separating clean matches, duplicate collisions, and span collisions."""
    norm_disambig = {
        normalize_name(k): str(v).strip()
        for k, v in (name_disambiguation or {}).items()
        if normalize_name(k) and str(v).strip()
    }

    matched_by_cid: Dict[str, Dict[str, Any]] = {}
    dup_by_norm: Dict[str, Dict[str, Any]] = {}
    span_by_norm: Dict[str, Dict[str, Any]] = {}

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

        # Support explicit alias pin (e.g. middle-name alias in name_disambiguation)
        if not cands and norm in norm_disambig:
            pinned_cid = norm_disambig[norm]
            if pinned_cid in gb_by_cid:
                gb_name, f_yr, l_yr = gb_by_cid[pinned_cid]
                cands = [(pinned_cid, gb_name, f_yr, l_yr)]

        if not cands:
            continue

        # Check explicit disambiguation pin when >= 2 candidates exist
        if len(cands) > 1:
            pinned_cid = norm_disambig.get(norm)
            if pinned_cid:
                pinned = [c for c in cands if c[0] == pinned_cid]
                if pinned:
                    cands = pinned

        if len(cands) > 1:
            if norm not in dup_by_norm:
                dup_by_norm[norm] = {
                    "tab_name": raw_name.strip(),
                    "normalized_name": norm,
                    "team_institution": team_or_inst or "",
                    "candidates": [
                        {
                            "clovek_id": cid,
                            "display_name": gb_name,
                            "span": f"{f_yr}-{l_yr}" if f_yr is not None and l_yr is not None else "unknown",
                        }
                        for cid, gb_name, f_yr, l_yr in cands
                    ],
                }
            continue

        cid, gb_name, f_yr, l_yr = cands[0]
        span_str = f"{f_yr}-{l_yr}" if f_yr is not None and l_yr is not None else "unknown"
        if (
            tournament_year is not None
            and f_yr is not None
            and l_yr is not None
            and (tournament_year < f_yr - tolerance_years or tournament_year > l_yr + tolerance_years)
        ):
            if norm not in span_by_norm:
                span_by_norm[norm] = {
                    "tab_name": raw_name.strip(),
                    "normalized_name": norm,
                    "clovek_id": cid,
                    "greybox_name": gb_name,
                    "greybox_span": span_str,
                    "tournament_year": tournament_year,
                    "team_institution": team_or_inst or "",
                }
            continue

        if cid not in matched_by_cid:
            matched_by_cid[cid] = {
                "clovek_id": cid,
                "matched_name": gb_name,
                "tab_name": raw_name.strip(),
                "greybox_span": span_str,
                "team_institution": team_or_inst or "",
                "has_czech_cue": has_czech_institution_marker(team_or_inst),
            }

    matched = sorted(matched_by_cid.values(), key=lambda m: (m["matched_name"], m["clovek_id"]))
    dups = sorted(dup_by_norm.values(), key=lambda d: d["normalized_name"])
    spans = sorted(span_by_norm.values(), key=lambda s: s["normalized_name"])
    return matched, dups, spans


def find_existing_source_index(
    tabbycat_sources: Sequence[Mapping[str, Any]],
    *,
    canonical_url: Optional[str] = None,
    resolved_url: Optional[str] = None,
    manual_csv: Optional[str] = None,
    tournament_name: Optional[str] = None,
    year: Optional[int] = None,
) -> Optional[int]:
    """Return index of an already-configured matching entry in sources['tabbycat'], or None."""
    target_urls: Set[str] = set()
    target_keys: Set[str] = set()
    for u in (canonical_url, resolved_url):
        if u:
            cu, _ = normalize_inbox_url(u)
            if cu:
                target_urls.add(cu)
            target_keys.add(tabbycat_archive_key({"url": u}))

    norm_csv = Path(manual_csv).as_posix().lower() if manual_csv else None
    norm_name = normalize_name(tournament_name or "")

    for idx, src in enumerate(tabbycat_sources):
        src_url = src.get("url")
        if isinstance(src_url, str) and src_url.strip():
            cu, _ = normalize_inbox_url(src_url)
            if cu and cu in target_urls:
                return idx
            if tabbycat_archive_key(src) in target_keys:
                return idx
        src_csv = src.get("manual_speaker_csv")
        if norm_csv and isinstance(src_csv, str) and Path(src_csv).as_posix().lower() == norm_csv:
            return idx
        if not target_urls and norm_name:
            if normalize_name(str(src.get("name") or "")) == norm_name and str(src.get("year") or "") == str(year or ""):
                return idx
    return None


def probe_candidate_tab(
    target: str,
    *,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    archive_path: Path = DEFAULT_ARCHIVE_PATH,
    cache_dir: Path = Path("scraper/.cache"),
    requested_format: str = "auto",
    special_event: Optional[str] = None,
    custom_name: Optional[str] = None,
    custom_year: Optional[int] = None,
    force: bool = False,
    resolve_dns: bool = True,
    client: Optional[CachedHttpClient] = None,
) -> TabProbeSummary:
    """Validate, deduplicate, probe speaker tab, and match against Archive v2 Greybox roster."""
    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    tabbycat_list = sources.get("tabbycat") or []
    name_disambiguation = sources.get("name_disambiguation") or {}
    parsed_special = parse_special_event(special_event)

    gb_by_norm, gb_by_sorted, gb_by_cid = load_greybox_roster_from_archive(archive_path)

    if is_local_csv_target(target):
        csv_path = Path(target)
        if not csv_path.is_file():
            raise AddTabError(f"Manual speaker CSV file not found: {csv_path}")
        csv_rel = csv_path.as_posix()
        inferred_name = (custom_name or csv_path.stem.replace("_", " ").strip()).strip()
        inferred_year = custom_year if custom_year is not None else infer_tournament_year(inferred_name, csv_rel)

        dup_idx = find_existing_source_index(
            tabbycat_list,
            manual_csv=csv_rel,
            tournament_name=inferred_name,
            year=inferred_year,
        )
        if dup_idx is not None and not force:
            existing_name = tabbycat_list[dup_idx].get("name", csv_rel)
            raise DuplicateTabError(
                f"CSV tab '{csv_rel}' already exists in {sources_path} as '{existing_name}'. "
                "Pass --force to update it."
            )

        parsed_results, _, _ = parse_manual_speaker_csv(
            csv_path,
            tournament_name=inferred_name,
            fmt=requested_format.upper() if requested_format.upper() in ("WSDC", "BP") else "WSDC",
            date_str=str(inferred_year) if inferred_year is not None else "",
        )
        if not parsed_results:
            raise AddTabError(f"No speaker rows could be parsed from CSV: {csv_path}")

        detected_format = infer_tab_format(
            requested_format=requested_format,
            special_event=parsed_special,
            tournament_name=inferred_name,
            url_or_path=csv_rel,
            parsed_results=parsed_results,
        )
        roster = [(r.speaker_name, r.club_or_team) for r in parsed_results]
        matched, dups, spans = match_speakers_with_collisions(
            roster,
            tournament_year=inferred_year,
            gb_by_norm=gb_by_norm,
            gb_by_sorted=gb_by_sorted,
            gb_by_cid=gb_by_cid,
            name_disambiguation=name_disambiguation,
        )
        return TabProbeSummary(
            target=target,
            is_csv=True,
            canonical_url=None,
            resolved_url=None,
            manual_speaker_csv=csv_rel,
            tournament_name=inferred_name,
            format=detected_format,
            year=inferred_year,
            special_event=parsed_special,
            total_speakers=len(roster),
            matched_speakers=matched,
            duplicate_collisions=dups,
            career_span_collisions=spans,
        )

    # Remote Tabbycat URL path
    validated_url = validate_public_https_url(target, resolve_dns=resolve_dns)
    canonical_url, path_slug = normalize_inbox_url(validated_url)
    if not canonical_url:
        raise UnsafeTabUrlError(f"Could not normalize Tabbycat URL: {target}")

    dup_idx = find_existing_source_index(tabbycat_list, canonical_url=canonical_url)
    if dup_idx is not None and not force:
        existing_name = tabbycat_list[dup_idx].get("name", canonical_url)
        raise DuplicateTabError(
            f"Tab URL '{canonical_url}' already exists in {sources_path} as '{existing_name}'. "
            "Pass --force to update it."
        )

    http = client if client is not None else CachedHttpClient(cache_dir=cache_dir, use_cache=True, delay=0.2)
    inbox_entry = InboxEntry(
        canonical_url=canonical_url,
        raw_url=validated_url,
        format=requested_format.upper() if requested_format.upper() in ("WSDC", "BP") else "",
        special_event=parsed_special,
        path_slug=path_slug,
    )
    slug, api_name, api_year, slug_err = resolve_true_tabbycat_slug(http, inbox_entry)
    if slug_err:
        raise AddTabError(
            f"Could not resolve a single tournament slug for '{canonical_url}': {slug_err}. "
            "Provide the full tournament URL including its slug."
        )

    parsed_canon = urlparse(canonical_url)
    origin = f"{parsed_canon.scheme}://{parsed_canon.netloc}"
    resolved_root = f"{origin}/{slug}/"

    dup_idx_resolved = find_existing_source_index(
        tabbycat_list,
        canonical_url=canonical_url,
        resolved_url=resolved_root,
    )
    if dup_idx_resolved is not None and not force:
        existing_name = tabbycat_list[dup_idx_resolved].get("name", resolved_root)
        raise DuplicateTabError(
            f"Resolved Tab URL '{resolved_root}' already exists in {sources_path} as '{existing_name}'. "
            "Pass --force to update it."
        )

    speaker_tab_url = urljoin(resolved_root, "tab/speaker/")
    tab_html = http.get_text(speaker_tab_url)
    if not tab_html:
        raise AddTabError(
            f"Could not fetch public speaker tab at {speaker_tab_url} (private, unavailable, or unreachable)."
        )

    html_title = _extract_html_title(tab_html)
    tournament_name = (custom_name or api_name or html_title or slug or parsed_canon.netloc).strip()
    year = (
        custom_year
        if custom_year is not None
        else (api_year or infer_tournament_year(html_title, tournament_name, resolved_root))
    )

    prelim_fmt = requested_format.upper() if requested_format.upper() in ("WSDC", "BP") else "WSDC"
    parsed_results, _team_urls = parse_speaker_tab_html(
        tab_html,
        tournament_name=tournament_name,
        fmt=prelim_fmt,
        date_str=str(year) if year is not None else "",
        base_origin=origin,
    )
    if not parsed_results:
        raise AddTabError(
            f"Speaker tab at {speaker_tab_url} parsed 0 speakers (may be empty or private)."
        )

    detected_format = infer_tab_format(
        requested_format=requested_format,
        special_event=parsed_special,
        tournament_name=tournament_name,
        url_or_path=resolved_root,
        parsed_results=parsed_results,
    )
    roster = [(r.speaker_name, r.club_or_team) for r in parsed_results]
    matched, dups, spans = match_speakers_with_collisions(
        roster,
        tournament_year=year,
        gb_by_norm=gb_by_norm,
        gb_by_sorted=gb_by_sorted,
        gb_by_cid=gb_by_cid,
        name_disambiguation=name_disambiguation,
    )

    return TabProbeSummary(
        target=target,
        is_csv=False,
        canonical_url=canonical_url,
        resolved_url=resolved_root,
        manual_speaker_csv=None,
        tournament_name=tournament_name,
        format=detected_format,
        year=year,
        special_event=parsed_special,
        total_speakers=len(roster),
        matched_speakers=matched,
        duplicate_collisions=dups,
        career_span_collisions=spans,
    )


def format_probe_summary_table(summary: TabProbeSummary) -> str:
    """Format a concise terminal summary table for operator review."""
    loc = summary.manual_speaker_csv if summary.is_csv else (summary.resolved_url or summary.canonical_url or "")
    lines = [
        "",
        "=== ADD TAB PROBE SUMMARY ===",
        f"  Tournament:          {summary.tournament_name}",
        f"  Format:              {summary.format}",
        f"  Year:                {summary.year if summary.year is not None else 'unknown'}",
        f"  Special event:       {summary.special_event or 'none'}",
        f"  Source:              {loc}",
        f"  Total speakers:      {summary.total_speakers}",
        f"  Matched Greybox:     {len(summary.matched_speakers)}",
        f"  Duplicate collisions:{len(summary.duplicate_collisions)}",
        f"  Span (>4y) warnings: {len(summary.career_span_collisions)}",
    ]
    if summary.matched_speakers:
        lines.append("\nMatched Greybox Debaters:")
        for m in summary.matched_speakers:
            team = f" [{m['team_institution']}]" if m.get("team_institution") else ""
            lines.append(
                f"  - {m['matched_name']} (clovek_id:{m['clovek_id']}, span {m['greybox_span']}){team}"
            )
    if summary.duplicate_collisions:
        lines.append("\nDuplicate-Name Collisions (NOT auto-merged without clovek_id pin):")
        for c in summary.duplicate_collisions:
            cands = ", ".join(
                f"{cand['display_name']} (clovek_id:{cand['clovek_id']}, {cand['span']})"
                for cand in c["candidates"]
            )
            lines.append(f"  ! {c['tab_name']} -> {cands}")
    if summary.career_span_collisions:
        lines.append("\nCareer-Span (>4 years) Collisions (blocked by collision guard):")
        for s in summary.career_span_collisions:
            lines.append(
                f"  ! {s['tab_name']} ({s['tournament_year']}) vs "
                f"{s['greybox_name']} (clovek_id:{s['clovek_id']}, span {s['greybox_span']})"
            )
    lines.append("=============================")
    return "\n".join(lines)


def resolve_interactive_disambiguations(
    summary: TabProbeSummary,
    *,
    yes: bool = False,
    dry_run: bool = False,
) -> Dict[str, str]:
    """Prompt locally for duplicate-name clovek_id pins; log cleanly without blocking under --yes / non-TTY."""
    pins: Dict[str, str] = {}
    if not summary.duplicate_collisions:
        return pins

    if yes or dry_run or not sys.stdin.isatty():
        for col in summary.duplicate_collisions:
            logger.warning(
                "[COLLISION_DUPLICATE_GREYBOX_NAME] '%s' matches %d Greybox profiles (%s) — "
                "skipping auto-merge (non-interactive mode).",
                col["tab_name"],
                len(col["candidates"]),
                ", ".join(f"{c['clovek_id']}:{c['display_name']}" for c in col["candidates"]),
            )
        return pins

    for col in summary.duplicate_collisions:
        valid_cids = {str(c["clovek_id"]): c["display_name"] for c in col["candidates"]}
        choices = ", ".join(f"{cid} ({name})" for cid, name in valid_cids.items())
        prompt = f"Pin '{col['tab_name']}' to clovek_id [{choices}] (Enter to skip): "
        try:
            ans = input(prompt).strip()
        except EOFError:
            break
        if ans and ans in valid_cids:
            pins[col["normalized_name"]] = ans
        elif ans:
            logger.warning("Ignoring unknown clovek_id '%s' for '%s'.", ans, col["tab_name"])

    summary.pinned_disambiguations.update(pins)
    return pins


def write_entry_to_sources(
    summary: TabProbeSummary,
    *,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    force: bool = False,
    dry_run: bool = False,
    pinned_disambiguations: Optional[Mapping[str, str]] = None,
) -> str:
    """Append (or update with --force) the validated entry in scraper/sources.json preserving formatting/key order.

    Performs zero disk writes when dry_run=True. Returns 'dry_run', 'added', or 'updated'.
    """
    sources = json.loads(sources_path.read_text(encoding="utf-8"))
    tabbycat_list: List[Dict[str, Any]] = list(sources.get("tabbycat") or [])

    dup_idx = find_existing_source_index(
        tabbycat_list,
        canonical_url=summary.canonical_url,
        resolved_url=summary.resolved_url,
        manual_csv=summary.manual_speaker_csv,
        tournament_name=summary.tournament_name,
        year=summary.year,
    )
    if dup_idx is not None and not force:
        raise DuplicateTabError(
            f"Tournament already exists in {sources_path} at index {dup_idx}. Pass --force to replace it."
        )

    new_entry = summary.to_sources_entry()
    action = "updated" if dup_idx is not None else "added"
    if dup_idx is not None:
        # Preserve any manual_motions on an updated entry if not replaced
        if "manual_motions" in tabbycat_list[dup_idx] and "manual_motions" not in new_entry:
            new_entry["manual_motions"] = tabbycat_list[dup_idx]["manual_motions"]
        tabbycat_list[dup_idx] = new_entry
    else:
        tabbycat_list.append(new_entry)

    if dry_run:
        return "dry_run"

    if pinned_disambiguations:
        disambig = dict(sources.get("name_disambiguation") or {})
        for norm_name, cid in sorted(pinned_disambiguations.items()):
            disambig[norm_name] = str(cid).strip()
        sources["name_disambiguation"] = disambig

    sources["tabbycat"] = tabbycat_list
    sources_path.write_text(
        json.dumps(sources, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return action


def add_tab(
    target: str,
    *,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    archive_path: Path = DEFAULT_ARCHIVE_PATH,
    cache_dir: Path = Path("scraper/.cache"),
    requested_format: str = "auto",
    special_event: Optional[str] = None,
    custom_name: Optional[str] = None,
    custom_year: Optional[int] = None,
    run_after: bool = False,
    yes: bool = False,
    dry_run: bool = False,
    force: bool = False,
    resolve_dns: bool = True,
    summary_json_path: Optional[Path] = None,
    client: Optional[CachedHttpClient] = None,
) -> TabProbeSummary:
    """End-to-end add_tab operation: validate, probe, display, update sources.json, and optionally run pipeline."""
    summary = probe_candidate_tab(
        target,
        sources_path=sources_path,
        archive_path=archive_path,
        cache_dir=cache_dir,
        requested_format=requested_format,
        special_event=special_event,
        custom_name=custom_name,
        custom_year=custom_year,
        force=force,
        resolve_dns=resolve_dns,
        client=client,
    )

    print(format_probe_summary_table(summary))
    pins = resolve_interactive_disambiguations(summary, yes=yes, dry_run=dry_run)

    if not yes and not dry_run and sys.stdin.isatty():
        try:
            confirm = input(f"Add '{summary.tournament_name}' ({summary.format}) to {sources_path}? [y/N]: ").strip().lower()
        except EOFError:
            confirm = "n"
        if confirm not in ("y", "yes"):
            print("Aborted — no files modified.")
            return summary

    action = write_entry_to_sources(
        summary,
        sources_path=sources_path,
        force=force,
        dry_run=dry_run,
        pinned_disambiguations=pins,
    )
    if action == "dry_run":
        logger.info("Dry-run complete — %s was NOT modified.", sources_path)
    else:
        logger.info("%s '%s' in %s.", action.capitalize(), summary.tournament_name, sources_path)

    if summary_json_path is not None:
        payload = summary.to_summary_dict()
        payload["action"] = action
        payload["dry_run"] = dry_run
        summary_json_path.parent.mkdir(parents=True, exist_ok=True)
        summary_json_path.write_text(
            json.dumps(payload, ensure_ascii=False, indent=2) + "\n",
            encoding="utf-8",
        )

    if run_after and not dry_run:
        from scraper.run import run_pipeline

        logger.info("Running incremental pipeline (--run) to refresh archive & public JSON outputs...")
        run_pipeline(
            sources_path=sources_path,
            archive_path=archive_path,
            cache_dir=cache_dir,
            incremental=True,
            tag_all_motions=False,
        )

    return summary


def build_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Validate, probe against Greybox archive roster, and add a Tabbycat URL or manual CSV to scraper/sources.json."
    )
    parser.add_argument(
        "target",
        help="Public https:// Tabbycat tournament URL or local manual speaker CSV path.",
    )
    parser.add_argument(
        "--format",
        choices=["auto", "WSDC", "BP", "wsdc", "bp"],
        default="auto",
        help="Debate format (default: auto-detect WSDC vs BP).",
    )
    ev_group = parser.add_mutually_exclusive_group()
    ev_group.add_argument("--wsdc", action="store_true", help="Tag tournament with special_event='wsdc'.")
    ev_group.add_argument("--eurosdc", action="store_true", help="Tag tournament with special_event='eurosdc'.")
    ev_group.add_argument(
        "--special-event",
        choices=["none", "wsdc", "eurosdc"],
        default=None,
        help="Explicit special_event override (none|wsdc|eurosdc).",
    )
    parser.add_argument("--name", dest="custom_name", default=None, help="Override detected tournament title.")
    parser.add_argument("--year", dest="custom_year", type=int, default=None, help="Override detected tournament year.")
    parser.add_argument(
        "--run",
        action="store_true",
        help="Run incremental pipeline immediately after updating sources.json (skipped on --dry-run).",
    )
    parser.add_argument("--yes", action="store_true", help="Non-interactive mode (accept add, log collisions without prompting).")
    parser.add_argument("--dry-run", action="store_true", help="Probe and print summary without modifying any files.")
    parser.add_argument("--force", action="store_true", help="Update existing matching entry in sources.json instead of failing.")
    parser.add_argument("--sources", type=Path, default=DEFAULT_SOURCES_PATH, help="Path to sources.json.")
    parser.add_argument("--archive-path", type=Path, default=DEFAULT_ARCHIVE_PATH, help="Path to archive_snapshot.json.gz.")
    parser.add_argument("--cache-dir", type=Path, default=Path("scraper/.cache"), help="HTTP cache directory.")
    parser.add_argument("--summary-json", type=Path, default=None, help="Write structured probe summary JSON (for CI Job Summary).")
    parser.add_argument("--verbose", action="store_true", help="Enable debug logging.")
    return parser


def main(argv: Optional[Sequence[str]] = None) -> int:
    parser = build_arg_parser()
    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.DEBUG if args.verbose else logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )

    if args.wsdc:
        special_event: Optional[str] = "wsdc"
    elif args.eurosdc:
        special_event = "eurosdc"
    elif args.special_event and args.special_event != "none":
        special_event = args.special_event
    else:
        special_event = None

    try:
        add_tab(
            args.target,
            sources_path=args.sources,
            archive_path=args.archive_path,
            cache_dir=args.cache_dir,
            requested_format=args.format,
            special_event=special_event,
            custom_name=args.custom_name,
            custom_year=args.custom_year,
            run_after=args.run,
            yes=args.yes,
            dry_run=args.dry_run,
            force=args.force,
            summary_json_path=args.summary_json,
        )
    except AddTabError as exc:
        logger.error("Error: %s", exc)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
