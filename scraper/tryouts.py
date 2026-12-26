"""Tryouts Selections CLI: apply blank WSDC/EuroSDC stars & evaluate Fantasy Tryouts in one step.

Responsibilities:
  1. Resolve comma-separated debater names (with/without diacritics) OR slugs against data/debaters.json.
  2. Persist upcoming WSDC (National Team) & EuroSDC selections in scraper/sources.json["pending_special_events"].
  3. Refresh pending_wsdc_count & pending_eurosdc_count in data/debaters.json immediately (auto-resolving
     any edition that has already been scraped/completed, and enforcing the 1-silver-star-per-profile rule).
  4. Update scraper/fantasy_season.json Tryouts manual_bonuses (+20 NT / +10 EuroSDC / +5 Attendee)
     and optional Pick'ems answers so fantasy_sync.py compiles & publishes Tryouts scores seamlessly.
"""

from __future__ import annotations

import argparse
import difflib
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Sequence, Set, Tuple

from scraper.fantasy_admin import (
    DEFAULT_DEBATERS_PATH,
    DEFAULT_SEASON_PATH,
    _get_split_and_event,
    apply_grade_pickems,
    apply_set_tryouts,
    load_season,
    save_season,
)
from scraper.fantasy_net import utc_now
from scraper.merge import extract_year
from scraper.normalize import normalize_name

DEFAULT_SOURCES_PATH: Path = Path("scraper/sources.json")


def _sorted_name_tokens(raw_name: str) -> Tuple[str, ...]:
    norm = normalize_name(raw_name)
    tokens = norm.split()
    return tuple(sorted(tokens)) if len(tokens) >= 2 else ()


def _atomic_write_json(path: Path, data: Any, *, compact: bool = False) -> None:
    if compact:
        encoded = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
    else:
        encoded = json.dumps(data, indent=2, ensure_ascii=False) + "\n"
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(encoded, encoding="utf-8")
    try:
        tmp.replace(path)
    except PermissionError:
        path.write_text(encoded, encoding="utf-8")
        try:
            tmp.unlink()
        except OSError:
            pass


def _is_clear_sentinel(raw_items: Sequence[str]) -> bool:
    cleaned = [str(x or "").strip() for x in raw_items if str(x or "").strip()]
    return len(cleaned) == 1 and cleaned[0].upper() == "CLEAR"


def _resolve_tryouts_event_id(season: Mapping[str, Any], requested_id: str) -> str:
    """Resolve requested Tryouts event_id, falling back to latest kind=='tryouts' if default 'winter_tryouts' was renamed."""
    splits = season.get("splits") or {}
    for cfg in splits.values():
        if not isinstance(cfg, Mapping):
            continue
        for ev in cfg.get("events") or ():
            if isinstance(ev, Mapping) and ev.get("event_id") == requested_id:
                return requested_id
    if requested_id in ("winter_tryouts", "auto"):
        tryouts_candidates: List[str] = []
        for cfg in splits.values():
            if not isinstance(cfg, Mapping):
                continue
            for ev in cfg.get("events") or ():
                if isinstance(ev, Mapping) and str(ev.get("kind") or "").lower() == "tryouts" and ev.get("event_id"):
                    tryouts_candidates.append(str(ev["event_id"]))
        if tryouts_candidates:
            return tryouts_candidates[-1]
    return requested_id


def parse_csv_tokens(raw: Optional[str]) -> List[str]:
    """Split a comma- or newline-separated string of names/slugs into clean non-empty items."""
    if not raw:
        return []
    out: List[str] = []
    for chunk in str(raw).replace("\r", "\n").replace(";", ",").replace("\n", ",").split(","):
        cleaned = chunk.strip()
        if cleaned:
            out.append(cleaned)
    return out


def resolve_debater_references(
    raw_items: Sequence[str],
    debaters: Sequence[Mapping[str, Any]],
    *,
    field_name: str = "speakers",
) -> List[Dict[str, str]]:
    """Resolve debater slugs OR display names (diacritic-insensitive) against data/debaters.json."""
    by_slug: Dict[str, Mapping[str, Any]] = {}
    by_norm_name: Dict[str, List[Mapping[str, Any]]] = {}
    by_sorted_tokens: Dict[Tuple[str, ...], List[Mapping[str, Any]]] = {}

    for deb in debaters:
        if not isinstance(deb, Mapping):
            continue
        slug = str(deb.get("id") or "").strip()
        dname = str(deb.get("display_name") or "").strip()
        if not slug:
            continue
        by_slug[slug.lower()] = deb
        norm = normalize_name(dname)
        if norm:
            by_norm_name.setdefault(norm, []).append(deb)
        toks = _sorted_name_tokens(dname)
        if toks:
            by_sorted_tokens.setdefault(toks, []).append(deb)

    all_searchable = list(by_slug.keys()) + list(by_norm_name.keys())
    resolved: List[Dict[str, str]] = []
    seen_slugs: Set[str] = set()

    for raw in raw_items:
        item = str(raw or "").strip()
        if not item:
            continue

        match: Optional[Mapping[str, Any]] = by_slug.get(item.lower())
        if match is None:
            norm_q = normalize_name(item)
            cands = by_norm_name.get(norm_q, [])
            if len(cands) == 1:
                match = cands[0]
            elif len(cands) > 1:
                opts = ", ".join(f"{c.get('display_name')} ({c.get('id')})" for c in cands)
                raise ValueError(
                    f"Ambiguous debater name {item!r} in '{field_name}'. "
                    f"Use an exact slug instead: {opts}"
                )
            else:
                tok_cands = by_sorted_tokens.get(_sorted_name_tokens(item), [])
                if len(tok_cands) == 1:
                    match = tok_cands[0]
                elif len(tok_cands) > 1:
                    opts = ", ".join(f"{c.get('display_name')} ({c.get('id')})" for c in tok_cands)
                    raise ValueError(
                        f"Ambiguous debater name {item!r} in '{field_name}'. "
                        f"Use an exact slug instead: {opts}"
                    )

        if match is None:
            hints = difflib.get_close_matches(normalize_name(item) or item.lower(), all_searchable, n=4, cutoff=0.55)
            hint_txt = f" Did you mean: {', '.join(hints)}?" if hints else ""
            raise ValueError(f"Unknown debater {item!r} in '{field_name}' (not found in data/debaters.json).{hint_txt}")

        slug = str(match["id"])
        if slug not in seen_slugs:
            seen_slugs.add(slug)
            resolved.append({"id": slug, "display_name": str(match.get("display_name") or slug)})

    resolved.sort(key=lambda x: x["id"])
    return resolved


def _collect_completed_special_years(
    debaters_data: Mapping[str, Any],
    sources_data: Mapping[str, Any],
) -> Set[Tuple[str, int]]:
    """Determine which (special_event, year) championships already have recorded results."""
    completed: Set[Tuple[str, int]] = set()

    # 1. Manual historical championship rosters (always completed)
    for ev in sources_data.get("manual_special_events") or ():
        if not isinstance(ev, Mapping):
            continue
        kind = str(ev.get("special_event") or "").strip().lower()
        if kind in ("wsdc", "eurosdc"):
            yr = extract_year(str(ev.get("year") or "")) or extract_year(str(ev.get("name") or ""))
            if yr is not None:
                completed.add((kind, yr))

    # 2. Scraped Tabbycat tournaments that appear in at least one debater's recent_tournaments
    scraped_names: Set[str] = set()
    for deb in debaters_data.get("debaters") or ():
        if not isinstance(deb, Mapping):
            continue
        for rt in deb.get("recent_tournaments") or ():
            if isinstance(rt, Mapping) and rt.get("name"):
                scraped_names.add(normalize_name(str(rt["name"])))

    for tab in sources_data.get("tabbycat") or ():
        if not isinstance(tab, Mapping):
            continue
        kind = str(tab.get("special_event") or "").strip().lower()
        if kind not in ("wsdc", "eurosdc"):
            continue
        t_name = str(tab.get("name") or "").strip()
        if normalize_name(t_name) not in scraped_names:
            continue
        yr = extract_year(str(tab.get("year") or "")) or extract_year(t_name)
        if yr is not None:
            completed.add((kind, yr))

    return completed


def sync_pending_stars_into_debaters(
    debaters_data: Dict[str, Any],
    sources_data: Mapping[str, Any],
) -> Dict[str, Any]:
    """Recompute pending_wsdc_count & pending_eurosdc_count on every debater in debaters_data in-place."""
    debaters_list = debaters_data.get("debaters") or []
    completed_years = _collect_completed_special_years(debaters_data, sources_data)

    by_slug: Dict[str, Dict[str, Any]] = {}
    by_norm_name: Dict[str, List[Dict[str, Any]]] = {}
    for deb in debaters_list:
        if not isinstance(deb, dict) or not deb.get("id"):
            continue
        by_slug[str(deb["id"]).lower()] = deb
        norm = normalize_name(str(deb.get("display_name") or ""))
        if norm:
            by_norm_name.setdefault(norm, []).append(deb)

    pending_wsdc_editions: Dict[str, Set[Tuple[str, str]]] = {}
    pending_euro_editions: Dict[str, Set[Tuple[str, str]]] = {}
    resolved_completed: List[str] = []

    for ev in sources_data.get("pending_special_events") or ():
        if not isinstance(ev, Mapping):
            continue
        kind = str(ev.get("special_event") or "").strip().lower()
        if kind not in ("wsdc", "eurosdc"):
            continue
        ev_name = str(ev.get("name") or f"{kind.upper()} {ev.get('year') or ''}").strip()
        ev_year_str = str(ev.get("year")).strip() if ev.get("year") is not None else ""
        ev_year = extract_year(ev_year_str) or extract_year(ev_name)
        if ev_year is not None and (kind, ev_year) in completed_years:
            resolved_completed.append(ev_name)
            continue

        ed_key = (normalize_name(ev_name), ev_year_str)
        for raw_spk in ev.get("speakers") or ():
            spk_str = str(raw_spk).strip()
            if not spk_str:
                continue
            target = by_slug.get(spk_str.lower())
            if target is None:
                cands = by_norm_name.get(normalize_name(spk_str), [])
                if len(cands) == 1:
                    target = cands[0]
            if target is None:
                continue
            tid = str(target["id"])
            if kind == "wsdc":
                pending_wsdc_editions.setdefault(tid, set()).add(ed_key)
            else:
                pending_euro_editions.setdefault(tid, set()).add(ed_key)

    gold_blank_profiles: List[Dict[str, Any]] = []
    silver_blank_profiles: List[Dict[str, Any]] = []
    silver_suppressed_existing: List[Dict[str, Any]] = []

    for deb in debaters_list:
        if not isinstance(deb, dict) or not deb.get("id"):
            continue
        did = str(deb["id"])
        wsdc_cnt = int(deb.get("wsdc_count") or 0)
        euro_cnt = int(deb.get("eurosdc_count") or 0)
        p_wsdc = len(pending_wsdc_editions.get(did, ()))
        raw_p_euro = len(pending_euro_editions.get(did, ()))
        # One silver star per profile rule: no blank silver star if already competed at EuroSDC
        p_euro = 0 if euro_cnt >= 1 else (1 if raw_p_euro >= 1 else 0)

        deb["pending_wsdc_count"] = p_wsdc
        deb["pending_eurosdc_count"] = p_euro

        if p_wsdc >= 1:
            gold_blank_profiles.append(
                {
                    "id": did,
                    "display_name": deb.get("display_name"),
                    "wsdc_count": wsdc_cnt,
                    "pending_wsdc_count": p_wsdc,
                }
            )
        if raw_p_euro >= 1:
            if p_euro == 1 and wsdc_cnt == 0 and p_wsdc == 0:
                silver_blank_profiles.append(
                    {
                        "id": did,
                        "display_name": deb.get("display_name"),
                        "eurosdc_count": euro_cnt,
                        "pending_eurosdc_count": p_euro,
                    }
                )
            else:
                reason = (
                    "already has WSDC star"
                    if (wsdc_cnt >= 1 or p_wsdc >= 1)
                    else "already has filled EuroSDC silver star (1-silver-star rule)"
                )
                silver_suppressed_existing.append(
                    {
                        "id": did,
                        "display_name": deb.get("display_name"),
                        "reason": reason,
                    }
                )

    return {
        "gold_blank_stars": gold_blank_profiles,
        "silver_blank_stars": silver_blank_profiles,
        "silver_suppressed": silver_suppressed_existing,
        "auto_resolved_completed_events": resolved_completed,
    }


def _upsert_pending_event(
    sources_data: Dict[str, Any],
    *,
    special_event: str,
    year: int,
    speaker_slugs: List[str],
) -> None:
    label = f"{'WSDC' if special_event == 'wsdc' else 'EuroSDC'} {year}"
    pending_list: List[Dict[str, Any]] = list(sources_data.get("pending_special_events") or [])
    kept = [
        ev
        for ev in pending_list
        if not (
            isinstance(ev, Mapping)
            and str(ev.get("special_event") or "").strip().lower() == special_event
            and extract_year(str(ev.get("year") or "")) == year
        )
    ]
    if speaker_slugs:
        kept.append(
            {
                "name": label,
                "year": int(year),
                "special_event": special_event,
                "speakers": sorted(set(speaker_slugs)),
            }
        )
    sources_data["pending_special_events"] = kept


def apply_tryouts_selections(
    *,
    wsdc_year: int,
    eurosdc_year: Optional[int] = None,
    nt_selected: Sequence[str] = (),
    eurosdc_selected: Sequence[str] = (),
    attendees: Sequence[str] = (),
    fantasy_event_id: Optional[str] = "winter_tryouts",
    pickem_answers: Optional[Mapping[str, str]] = None,
    sources_path: Path = DEFAULT_SOURCES_PATH,
    debaters_path: Path = DEFAULT_DEBATERS_PATH,
    season_path: Path = DEFAULT_SEASON_PATH,
    dry_run: bool = False,
) -> Dict[str, Any]:
    """Tag Tryouts selections -> blank stars in sources.json & debaters.json + Fantasy evaluation."""
    if not (2000 <= int(wsdc_year) <= 2099):
        raise ValueError(f"wsdc_year must be a 4-digit year (2000-2099), got {wsdc_year!r}")
    eff_euro_year = int(eurosdc_year) if eurosdc_year is not None else int(wsdc_year)
    if not (2000 <= eff_euro_year <= 2099):
        raise ValueError(f"eurosdc_year must be a 4-digit year (2000-2099), got {eff_euro_year!r}")

    if not debaters_path.is_file():
        raise FileNotFoundError(f"Missing debaters dataset: {debaters_path}")
    if not sources_path.is_file():
        raise FileNotFoundError(f"Missing sources config: {sources_path}")

    debaters_data = json.loads(debaters_path.read_text(encoding="utf-8"))
    sources_data = json.loads(sources_path.read_text(encoding="utf-8"))
    debaters_list = debaters_data.get("debaters") or []

    nt_clear = _is_clear_sentinel(nt_selected)
    euro_clear = _is_clear_sentinel(eurosdc_selected)
    att_clear = _is_clear_sentinel(attendees)

    nt_resolved = [] if nt_clear else resolve_debater_references(nt_selected, debaters_list, field_name="nt_selected")
    euro_resolved = [] if euro_clear else resolve_debater_references(eurosdc_selected, debaters_list, field_name="eurosdc_selected")
    att_resolved = [] if att_clear else resolve_debater_references(attendees, debaters_list, field_name="attendees")

    if not (nt_resolved or euro_resolved or att_resolved or nt_clear or euro_clear or att_clear):
        raise ValueError("Provide at least one debater in nt_selected, eurosdc_selected, or attendees (or CLEAR).")

    nt_slugs = [x["id"] for x in nt_resolved]
    euro_slugs = [x["id"] for x in euro_resolved]
    att_slugs = [x["id"] for x in att_resolved]

    # 1. Update sources.json["pending_special_events"] for WSDC & EuroSDC blank stars
    if nt_resolved or nt_clear:
        _upsert_pending_event(
            sources_data,
            special_event="wsdc",
            year=int(wsdc_year),
            speaker_slugs=nt_slugs,
        )
    if euro_resolved or euro_clear:
        _upsert_pending_event(
            sources_data,
            special_event="eurosdc",
            year=eff_euro_year,
            speaker_slugs=euro_slugs,
        )

    # 2. Immediately recompute pending star counts on data/debaters.json and bump generated_at for cache invalidation
    star_summary = sync_pending_stars_into_debaters(debaters_data, sources_data)
    debaters_data["generated_at"] = utc_now().strftime("%Y-%m-%dT%H:%M:%SZ")

    # 3. Seamlessly integrate with Buzernat Fantasy Tryouts evaluation
    #    Only overwrite tiers that were explicitly provided (or CLEAR) so partial follow-up runs never wipe other tiers!
    fantasy_summary: Optional[Dict[str, Any]] = None
    clean_ev_id = str(fantasy_event_id or "").strip()
    if clean_ev_id and clean_ev_id.lower() != "none" and season_path.is_file():
        season = load_season(season_path)
        resolved_ev_id = _resolve_tryouts_event_id(season, clean_ev_id)
        known_slugs = {str(d["id"]) for d in debaters_list if isinstance(d, Mapping) and d.get("id")}
        tr_payload: Dict[str, Any] = {"event_id": resolved_ev_id}
        if nt_resolved or nt_clear:
            tr_payload["nt_selected"] = nt_slugs
        if euro_resolved or euro_clear:
            tr_payload["eurosdc_backups"] = euro_slugs
        if att_resolved or att_clear:
            tr_payload["attendees"] = att_slugs
        tr_res = apply_set_tryouts(season, tr_payload, known_slugs=known_slugs)

        # Ensure the Tryouts event has a lock_at timestamp so fantasy_sync compiles & publishes it
        _, target_ev = _get_split_and_event(season, None, tr_res["event_id"], prefer_latest="locked")
        lock_auto_set = False
        if not target_ev.get("lock_at"):
            now_iso = utc_now().isoformat().replace("+00:00", "Z")
            target_ev["lock_at"] = now_iso
            target_ev["unlock_at"] = now_iso
            lock_auto_set = True

        pk_res = None
        if pickem_answers:
            clean_answers: Dict[str, str] = {}
            tb_val: Optional[float] = None
            for k, v in pickem_answers.items():
                if str(k).strip().lower() in ("tb", "q4", "tiebreaker"):
                    tb_val = float(str(v).strip().replace(",", "."))
                else:
                    clean_answers[str(k).strip()] = str(v).strip()
            grade_payload: Dict[str, Any] = {"event_id": tr_res["event_id"], "answers": clean_answers}
            if tb_val is not None:
                grade_payload["tiebreaker_value"] = tb_val
            pk_res = apply_grade_pickems(season, grade_payload)

        if not dry_run:
            save_season(season, season_path)

        fantasy_summary = {
            "event_id": tr_res["event_id"],
            "counts": tr_res["counts"],
            "lock_auto_set": lock_auto_set,
            "pickems": pk_res,
        }

    if not dry_run:
        _atomic_write_json(sources_path, sources_data, compact=False)
        _atomic_write_json(debaters_path, debaters_data, compact=True)

    return {
        "dry_run": dry_run,
        "wsdc_year": int(wsdc_year),
        "eurosdc_year": eff_euro_year,
        "nt_selected": nt_resolved,
        "eurosdc_selected": euro_resolved,
        "attendees": att_resolved,
        "stars": star_summary,
        "fantasy": fantasy_summary,
    }


def _parse_pickem_pairs(raw: Optional[str]) -> Dict[str, str]:
    answers: Dict[str, str] = {}
    if not raw or not str(raw).strip():
        return answers
    for part in str(raw).split("|"):
        part = part.strip()
        if not part:
            continue
        if "=" not in part:
            raise ValueError(f"Invalid pickem answer chunk {part!r}; expected 'q1=Option'")
        k, v = part.split("=", 1)
        answers[k.strip()] = v.strip()
    return answers


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Apply Tryouts selections (blank WSDC/EuroSDC stars + Fantasy Tryouts evaluation)."
    )
    parser.add_argument("--wsdc-year", type=int, required=True, help="Target WSDC year for NT blank gold stars (e.g. 2027).")
    parser.add_argument("--eurosdc-year", type=int, default=None, help="Target EuroSDC year for blank silver stars (defaults to --wsdc-year).")
    parser.add_argument("--nt-selected", default="", help="Comma-separated names or slugs selected for National Team (WSDC).")
    parser.add_argument("--eurosdc-selected", default="", help="Comma-separated names or slugs selected for EuroSDC / backups.")
    parser.add_argument("--attendees", default="", help="Comma-separated names or slugs of other Tryouts participants.")
    parser.add_argument("--fantasy-event-id", default="winter_tryouts", help="Fantasy Tryouts event_id (or 'none' to skip Fantasy).")
    parser.add_argument("--pickem-answers", default="", help="Optional Tryouts Pick'ems answers as 'q1=Option | q2=Yes'.")
    parser.add_argument("--sources", type=Path, default=DEFAULT_SOURCES_PATH)
    parser.add_argument("--debaters", type=Path, default=DEFAULT_DEBATERS_PATH)
    parser.add_argument("--season", type=Path, default=DEFAULT_SEASON_PATH)
    parser.add_argument("--summary-json", type=Path, default=None, help="Optional path to write JSON summary.")
    parser.add_argument("--dry-run", action="store_true", help="Validate & preview without writing files.")
    args = parser.parse_args(argv)

    summary = apply_tryouts_selections(
        wsdc_year=args.wsdc_year,
        eurosdc_year=args.eurosdc_year,
        nt_selected=parse_csv_tokens(args.nt_selected),
        eurosdc_selected=parse_csv_tokens(args.eurosdc_selected),
        attendees=parse_csv_tokens(args.attendees),
        fantasy_event_id=args.fantasy_event_id,
        pickem_answers=_parse_pickem_pairs(args.pickem_answers),
        sources_path=args.sources,
        debaters_path=args.debaters,
        season_path=args.season,
        dry_run=args.dry_run,
    )
    rendered = json.dumps(summary, indent=2, ensure_ascii=False)
    print(rendered)
    if args.summary_json:
        args.summary_json.parent.mkdir(parents=True, exist_ok=True)
        args.summary_json.write_text(rendered + "\n", encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
