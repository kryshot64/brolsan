"""Firestore sync & split compilation CLI for Kartičky Fantasy v4.0."""

from __future__ import annotations

import argparse
import gzip
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional

from scraper.fantasy_net import (
    fetch_entries,
    fetch_leagues,
    fetch_managers,
    init_firestore_client,
    publish_compiled,
    upsert_event,
)
from scraper.fantasy_score import compile_split

DEFAULT_SEASON_PATH = Path("scraper/fantasy_season.json")
DEFAULT_DEBATERS_PATH = Path("data/debaters.json")
DEFAULT_SPEECHES_PATH = Path("data/speeches.json")
DEFAULT_ARCHIVE_PATH = Path("scraper/archive_snapshot.json.gz")


def sanitize_event_for_client(event: Mapping[str, Any]) -> Dict[str, Any]:
    """Prepare an `events/{eventId}` document safe for authenticated client reads.

    Exposes Pick'em questions/options and featured Prize Token, plus lock/unlock times,
    while omitting internal admin fields (correct_option stays hidden until explicitly graded,
    and coi_judged_rounds are only surfaced post-compile inside compiled/{splitId}).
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
        "prize_token": event.get("prize_token"),
        "pickems": public_pickems,
    }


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
) -> Dict[str, Any]:
    """Sync scheduled events to Firestore `events/*` and publish `compiled/{splitId}`."""
    splits_cfg = season_config.get("splits") or {}
    if target_splits:
        selected = [s for s in target_splits if s in splits_cfg]
    else:
        active = [sid for sid, cfg in splits_cfg.items() if cfg.get("active")]
        selected = active if active else sorted(splits_cfg.keys())

    synced_events: List[str] = []
    skipped_unscheduled: List[str] = []

    for sid in selected:
        for ev in (splits_cfg[sid].get("events") or []):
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
                season_config=season_config,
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
        "compiled": compiled_summary,
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Sync Kartičky Fantasy v4.0 events & compiled splits to Firestore.")
    parser.add_argument("--season", type=Path, default=DEFAULT_SEASON_PATH)
    parser.add_argument("--debaters", type=Path, default=DEFAULT_DEBATERS_PATH)
    parser.add_argument("--speeches", type=Path, default=DEFAULT_SPEECHES_PATH)
    parser.add_argument("--archive", type=Path, default=DEFAULT_ARCHIVE_PATH)
    parser.add_argument("--split", action="append", dest="splits", help="Specific split ID(s) to sync.")
    parser.add_argument("--sync-events-only", action="store_true", help="Only sync events/* without compiling.")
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
    result["project_id"] = project_id
    print(json.dumps(result, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
