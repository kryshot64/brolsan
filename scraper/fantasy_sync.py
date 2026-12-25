"""Firestore sync & split compilation CLI for Buzernat Fantasy v4.0."""

from __future__ import annotations

import argparse
import copy
import gzip
import json
import sys
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Set, Tuple

from scraper.fantasy_net import (
    fetch_entries,
    fetch_leagues,
    fetch_managers,
    format_prague_timestamp,
    get_prague_tz,
    init_firestore_client,
    parse_utc_timestamp,
    publish_compiled,
    upsert_event,
    utc_now,
)
from scraper.fantasy_score import SP_DATE, SP_FMT, SP_T_IDX, compile_split

DEFAULT_SEASON_PATH = Path("scraper/fantasy_season.json")
DEFAULT_DEBATERS_PATH = Path("data/debaters.json")
DEFAULT_SPEECHES_PATH = Path("data/speeches.json")
DEFAULT_ARCHIVE_PATH = Path("scraper/archive_snapshot.json.gz")


def sanitize_event_for_client(event: Mapping[str, Any]) -> Dict[str, Any]:
    """Prepare an `events/{eventId}` document safe for authenticated client reads.

    Exposes Pick'em questions/options plus lock/unlock times, while keeping
    `correct_option` and `actual_value` hidden until explicitly graded.
    """
    public_pickems = []
    for q in event.get("pickems") or ():
        if not isinstance(q, Mapping) or not q.get("id"):
            continue
        item: Dict[str, Any] = {
            "id": str(q["id"]),
            "prompt": str(q.get("prompt") or ""),
            "options": list(q.get("options") or []),
            "graded": q.get("correct_option") is not None,
        }
        if q.get("correct_option") is not None:
            item["correct_option"] = str(q["correct_option"])
        public_pickems.append(item)

    public_tb = None
    raw_tb = event.get("pickem_tiebreaker")
    if isinstance(raw_tb, Mapping) and raw_tb.get("id") and raw_tb.get("prompt"):
        public_tb = {
            "id": str(raw_tb["id"]),
            "prompt": str(raw_tb["prompt"]),
            "graded": raw_tb.get("actual_value") is not None,
        }
        if raw_tb.get("actual_value") is not None:
            public_tb["actual_value"] = float(raw_tb["actual_value"])

    return {
        "event_id": str(event["event_id"]),
        "split": str(event.get("split") or ""),
        "label": str(event.get("label") or event.get("tournament_name") or event["event_id"]),
        "tournament_name": str(event.get("tournament_name") or ""),
        "format": str(event.get("format") or "KP").upper(),
        "kind": str(event.get("kind") or "standard"),
        "lock_at": event.get("lock_at"),
        "unlock_at": event.get("unlock_at"),
        "weight": float(event.get("weight", 1.0)),
        "pickems": public_pickems,
        "pickem_tiebreaker": public_tb,
    }


def _parse_iso_date(raw: Any) -> Optional[date]:
    s = str(raw or "").strip()
    if len(s) >= 10 and s[4] == "-" and s[7] == "-":
        try:
            return date.fromisoformat(s[:10])
        except ValueError:
            return None
    return None


def _index_scraped_tournaments(
    speeches_data: Mapping[str, Any],
) -> Dict[Tuple[str, str], Dict[str, Any]]:
    """Build {(tournament_name, FORMAT): {min_date, max_date, speeches}} from speeches.json."""
    tournaments = speeches_data.get("tournaments") or []
    by_debater = speeches_data.get("by_debater") or {}
    index: Dict[Tuple[str, str], Dict[str, Any]] = {}

    for rows in by_debater.values():
        for row in rows:
            if len(row) <= SP_FMT:
                continue
            t_idx = row[SP_T_IDX]
            if not isinstance(t_idx, int) or t_idx < 0 or t_idx >= len(tournaments):
                continue
            t_name = str(tournaments[t_idx])
            fmt = str(row[SP_FMT] or "").upper()
            if not t_name or not fmt:
                continue
            key = (t_name, fmt)
            rec = index.get(key)
            if rec is None:
                rec = {"name": t_name, "format": fmt, "min_date": None, "max_date": None, "speeches": 0}
                index[key] = rec
            rec["speeches"] += 1
            d = _parse_iso_date(row[SP_DATE])
            if d is not None:
                if rec["min_date"] is None or d < rec["min_date"]:
                    rec["min_date"] = d
                if rec["max_date"] is None or d > rec["max_date"]:
                    rec["max_date"] = d

    return index


def resolve_event_tournament_matches(
    season_config: Mapping[str, Any],
    speeches_data: Mapping[str, Any],
    *,
    selected_splits: List[str],
    now_utc: Optional[datetime] = None,
) -> Tuple[Dict[str, Any], List[Dict[str, Any]], List[Dict[str, Any]]]:
    """Verify locked events match scraped tournaments; auto-match unambiguous Greybox KP weekend events.

    Note: Greybox KP speeches carry YYYY-MM-DD dates and auto-match cleanly by weekend window;
    Tabbycat WSDC/BP speeches only store 4-digit years and should be linked explicitly via
    `add-tab.yml` or `link-tournament`.
    Returns (resolved_season_config, auto_matched, unmatched_warnings).
    """
    resolved = copy.deepcopy(dict(season_config))
    now = now_utc or utc_now()
    prague = get_prague_tz()
    scraped = _index_scraped_tournaments(speeches_data)

    auto_matched: List[Dict[str, Any]] = []
    unmatched_warnings: List[Dict[str, Any]] = []

    splits_cfg = resolved.get("splits") or {}
    for sid in selected_splits:
        events = list((splits_cfg.get(sid) or {}).get("events") or [])
        claimed: Set[Tuple[str, str]] = set()
        for ev in events:
            t_name = str(ev.get("tournament_name") or "")
            fmt = str(ev.get("format") or "KP").upper()
            if (t_name, fmt) in scraped:
                claimed.add((t_name, fmt))

        for ev in events:
            if not ev.get("lock_at"):
                continue
            if str(ev.get("kind") or "standard").lower() == "tryouts":
                continue
            try:
                lock_dt = parse_utc_timestamp(ev["lock_at"])
            except ValueError:
                continue
            if lock_dt > now:
                # Upcoming unlocked event: not played yet
                continue

            t_name = str(ev.get("tournament_name") or "")
            fmt = str(ev.get("format") or "KP").upper()
            if (t_name, fmt) in scraped:
                continue

            # Locked past event whose tournament_name didn't match speeches.json -> try exact 1-to-1 weekend match
            lock_date = lock_dt.astimezone(prague).date()
            win_start = lock_date - timedelta(days=1)
            unlock_date = lock_date + timedelta(days=3)
            if ev.get("unlock_at"):
                try:
                    unlock_date = parse_utc_timestamp(ev["unlock_at"]).astimezone(prague).date()
                except ValueError:
                    pass
            win_end = max(unlock_date, lock_date + timedelta(days=4))

            candidates = []
            for (cand_name, cand_fmt), info in scraped.items():
                if cand_fmt != fmt or (cand_name, cand_fmt) in claimed:
                    continue
                d0 = info["min_date"]
                d1 = info["max_date"]
                if d0 is None or d1 is None:
                    continue
                if d0 <= win_end and d1 >= win_start:
                    candidates.append(info)

            if len(candidates) == 1:
                chosen = candidates[0]["name"]
                ev["tournament_name"] = chosen
                claimed.add((chosen, fmt))
                auto_matched.append(
                    {
                        "split": sid,
                        "event_id": ev.get("event_id"),
                        "previous_name": t_name,
                        "matched_name": chosen,
                        "format": fmt,
                        "window": f"{win_start.isoformat()}..{win_end.isoformat()}",
                    }
                )
            else:
                # Build helpful list of newest scraped tournaments of this format for quick copy-paste
                recent_same_fmt = sorted(
                    [info for (_, c_fmt), info in scraped.items() if c_fmt == fmt],
                    key=lambda x: (x["max_date"] or date(1900, 1, 1), x["speeches"]),
                    reverse=True,
                )[:8]
                unmatched_warnings.append(
                    {
                        "split": sid,
                        "event_id": ev.get("event_id"),
                        "label": ev.get("label"),
                        "configured_tournament_name": t_name,
                        "format": fmt,
                        "lock_at_prague": format_prague_timestamp(lock_dt),
                        "weekend_candidates": [c["name"] for c in candidates],
                        "recent_scraped_tournaments": [r["name"] for r in recent_same_fmt],
                    }
                )

    return resolved, auto_matched, unmatched_warnings


def _load_optional_archive(path: Optional[Path]) -> Optional[Dict[str, Any]]:
    if path is None or not path.is_file():
        return None
    with gzip.open(path, "rt", encoding="utf-8") as fh:
        return json.load(fh)


def run_sync(
    db: Any,
    *,
    season_config: Mapping[str, Any],
    debaters_data: Mapping[str, Any],
    speeches_data: Mapping[str, Any],
    archive_data: Optional[Mapping[str, Any]] = None,
    target_splits: Optional[List[str]] = None,
    sync_events_only: bool = False,
    dry_run: bool = False,
    now_utc: Optional[datetime] = None,
) -> Dict[str, Any]:
    """Sync scheduled events to Firestore `events/*` and publish `compiled/{splitId}`."""
    splits_cfg = season_config.get("splits") or {}
    if target_splits:
        selected = [s for s in target_splits if s in splits_cfg]
    else:
        active = [sid for sid, cfg in splits_cfg.items() if cfg.get("active")]
        selected = active if active else sorted(splits_cfg.keys())

    resolved_season, auto_matched, unmatched_warnings = resolve_event_tournament_matches(
        season_config,
        speeches_data,
        selected_splits=selected,
        now_utc=now_utc,
    )
    resolved_splits = resolved_season.get("splits") or {}

    synced_events: List[str] = []
    skipped_unscheduled: List[str] = []

    for sid in selected:
        for ev in (resolved_splits[sid].get("events") or []):
            ev_id = str(ev.get("event_id") or "")
            if not ev_id:
                continue
            if ev.get("lock_at") is None:
                skipped_unscheduled.append(ev_id)
                continue
            doc = sanitize_event_for_client({**ev, "split": sid})
            if not dry_run:
                upsert_event(db, ev_id, doc, merge=False)
            synced_events.append(ev_id)

    compiled_summary: Dict[str, Any] = {}
    if not sync_events_only:
        all_entries = fetch_entries(db)
        all_leagues = fetch_leagues(db)
        all_managers = fetch_managers(db)

        for sid in selected:
            compiled = compile_split(
                sid,
                season_config=resolved_season,
                entries=all_entries,
                leagues=all_leagues,
                managers_by_uid=all_managers,
                debaters_data=debaters_data,
                speeches_data=speeches_data,
                archive_data=archive_data,
            )
            if not dry_run:
                publish_compiled(db, sid, compiled)
            compiled_summary[sid] = {
                "events": len(compiled["event_order"]),
                "leagues": len(compiled["leagues"]),
            }

    return {
        "ok": True,
        "dry_run": dry_run,
        "sync_events_only": sync_events_only,
        "splits": selected,
        "synced_events": synced_events,
        "skipped_unscheduled": skipped_unscheduled,
        "auto_matched": auto_matched,
        "unmatched_warnings": unmatched_warnings,
        "compiled": compiled_summary,
        "_resolved_season": resolved_season,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Sync Buzernat Fantasy v4.0 events & compiled splits to Firestore.")
    parser.add_argument("--season", type=Path, default=DEFAULT_SEASON_PATH)
    parser.add_argument("--debaters", type=Path, default=DEFAULT_DEBATERS_PATH)
    parser.add_argument("--speeches", type=Path, default=DEFAULT_SPEECHES_PATH)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE_PATH)
    parser.add_argument("--split", action="append", dest="splits", help="Specific split ID(s) to sync.")
    parser.add_argument("--sync-events-only", action="store_true", help="Only sync events/* without compiling.")
    parser.add_argument("--persist-auto-matches", action="store_true", help="Write unambiguous auto-matched tournament names back to fantasy_season.json.")
    parser.add_argument("--summary-json", type=Path, default=None, help="Optional path to write sync result JSON.")
    parser.add_argument("--dry-run", action="store_true", help="Compute everything without writing to Firestore.")
    args = parser.parse_args(argv)

    season_cfg = json.loads(args.season.read_text(encoding="utf-8"))
    debaters_data = json.loads(args.debaters.read_text(encoding="utf-8"))
    speeches_data = json.loads(args.speeches.read_text(encoding="utf-8"))
    archive_data = _load_optional_archive(args.archive)

    db, project_id = init_firestore_client()
    result = run_sync(
        db,
        season_config=season_cfg,
        debaters_data=debaters_data,
        speeches_data=speeches_data,
        archive_data=archive_data,
        target_splits=args.splits,
        sync_events_only=args.sync_events_only,
        dry_run=args.dry_run,
    )
    resolved_season = result.pop("_resolved_season", None)
    if args.persist_auto_matches and not args.dry_run and result["auto_matched"] and resolved_season:
        tmp = args.season.with_suffix(args.season.suffix + ".tmp")
        tmp.write_text(json.dumps(resolved_season, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        tmp.replace(args.season)

    for w in result["unmatched_warnings"]:
        cands = w["weekend_candidates"] or w["recent_scraped_tournaments"][:5]
        print(
            f"::warning::Fantasy event '{w['event_id']}' ({w['format']}, locked {w['lock_at_prague']}) "
            f"tournament_name={w['configured_tournament_name']!r} not found in speeches.json. "
            f"Nearby/recent scraped names: {cands}",
            file=sys.stderr,
        )

    result["project_id"] = project_id
    if args.summary_json:
        args.summary_json.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
