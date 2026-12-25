"""Schema-validated CLI for manual Fantasy v4.0 insertions (driven by GitHub Actions).

Supports:
  - add-event:         schedule or update a tournament event (Prague time, auto event_id, preserves lock_at on updates)
  - link-tournament:   bind a scraped Greybox/Tabbycat tournament_name to an existing event (never touches lock_at)
  - set-active-split:  switch active split (winter / summer)
  - set-pickems:       attach manual Pick'em questions/options and featured Prize Token to an event
  - grade-pickems:     set correct_option answers on an event's Pick'em questions
  - set-tryouts:       record Tryouts manual selection bonuses (nt_selected, eurosdc_backups, attendees)
  - set-break-bonuses: record EuroSDC / WSDC break tiers per debater
  - set-ca-bans:       manage global or event-level CA ban UID lists
"""

from __future__ import annotations

import argparse
import json
import re
import sys
import unicodedata
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Tuple

from scraper.fantasy_net import (
    format_prague_timestamp,
    get_prague_tz,
    parse_prague_timestamp,
    parse_utc_timestamp,
    utc_now,
)
from scraper.fantasy_score import (
    DEFAULT_BREAK_BONUS_TABLES,
    VALID_PRIZE_TOKENS,
)

DEFAULT_SEASON_PATH: Path = Path("scraper/fantasy_season.json")
DEFAULT_DEBATERS_PATH: Path = Path("data/debaters.json")
VALID_FORMATS = ("KP", "WSDC", "BP")
VALID_EVENT_KINDS = ("standard", "tryouts", "eurosdc", "wsdc")


def _load_known_debater_slugs(debaters_path: Optional[Path] = DEFAULT_DEBATERS_PATH) -> Optional[set[str]]:
    if debaters_path is None or not debaters_path.is_file():
        return None
    raw = json.loads(debaters_path.read_text(encoding="utf-8"))
    debs = raw.get("debaters") if isinstance(raw, Mapping) else raw
    if not isinstance(debs, list):
        return None
    return {str(d["id"]) for d in debs if isinstance(d, Mapping) and isinstance(d.get("id"), str) and d["id"]}


def _validate_debater_slugs(
    slugs: List[str],
    *,
    field_name: str,
    known_slugs: Optional[set[str]],
) -> None:
    if known_slugs is None or not slugs:
        return
    unknown = sorted({s for s in slugs if s not in known_slugs})
    if unknown:
        raise ValueError(
            f"Unknown debater slug(s) in '{field_name}' (not found in data/debaters.json): {', '.join(unknown)}"
        )


def load_season(path: Path = DEFAULT_SEASON_PATH) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def save_season(data: Mapping[str, Any], path: Path = DEFAULT_SEASON_PATH) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def get_active_split_id(season: Mapping[str, Any]) -> str:
    splits = season.get("splits") or {}
    for sid, cfg in splits.items():
        if isinstance(cfg, Mapping) and cfg.get("active"):
            return str(sid)
    if "winter" in splits:
        return "winter"
    if splits:
        return sorted(splits.keys())[0]
    return "winter"


def slugify_event_id(label: str, lock_at_utc: Optional[datetime] = None) -> str:
    """Generate a clean Firestore-safe event_id from a display label and optional lock date."""
    decomposed = unicodedata.normalize("NFKD", str(label or ""))
    ascii_only = "".join(ch for ch in decomposed if not unicodedata.combining(ch))
    slug = re.sub(r"[^a-z0-9]+", "_", ascii_only.lower()).strip("_")
    if not slug:
        slug = "event"
    if lock_at_utc is not None:
        local = lock_at_utc.astimezone(get_prague_tz())
        yr = str(local.year)
        if yr not in slug:
            slug = f"{slug}_{local.strftime('%Y_%m')}"
    return slug[:60].strip("_")


def _default_monday_unlock_utc(lock_at_utc: datetime) -> datetime:
    """Return the following Monday at 08:00 Europe/Prague (in UTC)."""
    prague = get_prague_tz()
    local = lock_at_utc.astimezone(prague)
    days_until_mon = (7 - local.weekday()) % 7
    if days_until_mon == 0:
        days_until_mon = 7
    mon = (local + timedelta(days=days_until_mon)).replace(hour=8, minute=0, second=0, microsecond=0)
    return mon.astimezone(parse_utc_timestamp("2000-01-01T00:00:00Z").tzinfo)


def _resolve_latest_event(
    season: Dict[str, Any],
    *,
    split_id: Optional[str] = None,
    fmt: Optional[str] = None,
    prefer: str = "locked",
) -> Tuple[str, Dict[str, Any]]:
    """Resolve event_id='latest' to the most relevant event in the target/active split.

    prefer='locked': most recently locked event (great for post-tournament resolve/link).
    prefer='upcoming': next upcoming unlocked event (great for set-pickems).
    """
    splits = season.get("splits") or {}
    candidate_splits = [split_id] if (split_id and split_id in splits) else [get_active_split_id(season)]
    for sid in splits:
        if sid not in candidate_splits:
            candidate_splits.append(sid)

    now = utc_now()
    fmt_u = fmt.upper() if fmt else None

    for sid in candidate_splits:
        events = list((splits.get(sid) or {}).get("events") or [])
        if fmt_u:
            events = [e for e in events if str(e.get("format") or "").upper() == fmt_u]
        scheduled = []
        for ev in events:
            if ev.get("lock_at"):
                try:
                    scheduled.append((parse_utc_timestamp(ev["lock_at"]), ev))
                except ValueError:
                    pass
        if prefer == "upcoming":
            upcoming = sorted([(dt, ev) for dt, ev in scheduled if dt > now], key=lambda x: x[0])
            if upcoming:
                return sid, upcoming[0][1]
        else:
            locked = sorted([(dt, ev) for dt, ev in scheduled if dt <= now], key=lambda x: x[0], reverse=True)
            if locked:
                return sid, locked[0][1]
        # Fallback: latest scheduled event in this split, or last event in list
        if scheduled:
            scheduled.sort(key=lambda x: x[0], reverse=True)
            return sid, scheduled[0][1]
        if events:
            return sid, events[-1]

    raise ValueError("No matching Fantasy event found for 'latest'.")


def _get_split_and_event(
    season: Dict[str, Any],
    split_id: Optional[str],
    event_id: str,
    *,
    fmt: Optional[str] = None,
    prefer_latest: str = "locked",
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    splits = season.setdefault("splits", {})
    clean_ev = str(event_id or "").strip()
    clean_split = str(split_id or "").strip()
    if clean_split.lower() == "auto":
        clean_split = ""

    if clean_ev.lower() == "latest":
        sid, ev = _resolve_latest_event(
            season,
            split_id=clean_split or None,
            fmt=fmt,
            prefer=prefer_latest,
        )
        return splits[sid], ev

    if clean_split:
        if clean_split not in splits:
            raise ValueError(f"Unknown split '{clean_split}'. Existing splits: {sorted(splits.keys())}")
        split_obj = splits[clean_split]
        for ev in split_obj.get("events") or []:
            if ev.get("event_id") == clean_ev:
                return split_obj, ev
        raise ValueError(f"Event '{clean_ev}' not found in split '{clean_split}'.")

    # Search active split first, then remaining splits
    order = [get_active_split_id(season)] + [s for s in splits if s != get_active_split_id(season)]
    for sid in order:
        split_obj = splits.get(sid)
        if not isinstance(split_obj, dict):
            continue
        for ev in split_obj.get("events") or []:
            if ev.get("event_id") == clean_ev:
                return split_obj, ev
    raise ValueError(f"Event '{clean_ev}' not found in any split.")


def apply_add_event(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    raw_split = str(payload.get("split") or "").strip()
    split_id = get_active_split_id(season) if (not raw_split or raw_split.lower() == "auto") else raw_split

    raw_label = str(payload.get("label") or "").strip()
    raw_tourn = str(payload.get("tournament_name") or "").strip()
    raw_ev_id = str(payload.get("event_id") or "").strip()

    # Parse Prague/ISO timestamps first so auto event_id can include YYYY_MM
    has_lock_key = "lock_at" in payload and payload.get("lock_at") not in (None, "")
    has_unlock_key = "unlock_at" in payload and payload.get("unlock_at") not in (None, "")
    clear_lock = "lock_at" in payload and payload.get("lock_at") is None
    clear_unlock = "unlock_at" in payload and payload.get("unlock_at") is None

    lock_dt = parse_prague_timestamp(str(payload["lock_at"])) if has_lock_key else None
    unlock_dt = parse_prague_timestamp(str(payload["unlock_at"])) if has_unlock_key else None

    event_id = raw_ev_id or slugify_event_id(raw_label or raw_tourn, lock_dt)
    if not event_id:
        raise ValueError("add-event requires 'event_id' or a non-empty 'label'/'tournament_name'.")
    if "/" in event_id or (event_id.startswith("__") and event_id.endswith("__")):
        raise ValueError(f"Invalid Firestore event_id: {event_id!r}")

    fmt = str(payload.get("format") or "KP").upper()
    if fmt not in VALID_FORMATS:
        raise ValueError(f"format must be one of {VALID_FORMATS}, got {fmt!r}")

    kind = str(payload.get("kind") or "standard").lower()
    if kind not in VALID_EVENT_KINDS:
        raise ValueError(f"kind must be one of {VALID_EVENT_KINDS}, got {kind!r}")

    prize_token = payload.get("prize_token")
    if prize_token == "":
        prize_token = None
    if prize_token is not None and prize_token not in VALID_PRIZE_TOKENS:
        raise ValueError(f"prize_token must be one of {VALID_PRIZE_TOKENS}, got {prize_token!r}")

    splits = season.setdefault("splits", {})
    split_obj = splits.setdefault(split_id, {"label": split_id.title(), "active": False, "events": []})
    events: List[Dict[str, Any]] = split_obj.setdefault("events", [])

    existing = next((ev for ev in events if ev.get("event_id") == event_id), None)
    base = dict(existing) if existing else {
        "event_id": event_id,
        "split": split_id,
        "ca_banned_uids": [],
        "pickems": [],
        "manual_bonuses": {"nt_selected": [], "eurosdc_backups": [], "attendees": []},
        "break_bonuses": {},
    }
    base["split"] = split_id
    base["label"] = raw_label or base.get("label") or raw_tourn or event_id
    base["tournament_name"] = raw_tourn or base.get("tournament_name") or base["label"]
    base["format"] = fmt
    base["kind"] = kind

    # Preserve existing lock_at/unlock_at on updates unless explicitly provided or cleared
    if has_lock_key and lock_dt is not None:
        base["lock_at"] = lock_dt.isoformat().replace("+00:00", "Z")
    elif clear_lock or existing is None:
        base["lock_at"] = None

    if has_unlock_key and unlock_dt is not None:
        base["unlock_at"] = unlock_dt.isoformat().replace("+00:00", "Z")
    elif clear_unlock:
        base["unlock_at"] = None
    elif existing is None:
        base["unlock_at"] = (
            _default_monday_unlock_utc(lock_dt).isoformat().replace("+00:00", "Z")
            if lock_dt is not None
            else None
        )

    base["weight"] = float(payload.get("weight", base.get("weight", 1.0)))
    if "prize_token" in payload and payload.get("prize_token") != "":
        base["prize_token"] = prize_token
    elif "prize_token" not in base:
        base["prize_token"] = "free_transfer"

    if existing is not None:
        idx = events.index(existing)
        events[idx] = base
    else:
        events.append(base)

    return {
        "action": "add-event",
        "split": split_id,
        "event_id": event_id,
        "label": base["label"],
        "tournament_name": base["tournament_name"],
        "lock_at_utc": base["lock_at"],
        "lock_at_prague": format_prague_timestamp(base["lock_at"]) if base["lock_at"] else None,
        "unlock_at_prague": format_prague_timestamp(base["unlock_at"]) if base["unlock_at"] else None,
        "updated": existing is not None,
    }


def apply_link_tournament(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    """Bind a scraped tournament_name to an existing event without touching lock_at/pickems."""
    t_name = str(payload.get("tournament_name") or "").strip()
    if not t_name:
        raise ValueError("link-tournament requires non-empty 'tournament_name'.")
    event_id = str(payload.get("event_id") or "latest").strip()
    split_id = str(payload.get("split") or "").strip() or None
    fmt = str(payload.get("format") or "").strip().upper() or None

    _, ev = _get_split_and_event(season, split_id, event_id, fmt=fmt, prefer_latest="locked")
    prev_name = ev.get("tournament_name")
    ev["tournament_name"] = t_name
    if fmt and fmt in VALID_FORMATS:
        ev["format"] = fmt
    return {
        "action": "link-tournament",
        "split": ev.get("split"),
        "event_id": ev.get("event_id"),
        "previous_tournament_name": prev_name,
        "tournament_name": t_name,
        "format": ev.get("format"),
    }


def apply_set_active_split(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    """Switch which split has active=True in fantasy_season.json."""
    target = str(payload.get("split") or "").strip().lower()
    splits = season.get("splits") or {}
    if target not in splits:
        raise ValueError(f"Unknown split {target!r}. Available: {sorted(splits.keys())}")
    for sid, cfg in splits.items():
        if isinstance(cfg, dict):
            cfg["active"] = (sid == target)
    return {"action": "set-active-split", "active_split": target}


def apply_set_pickems(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip() or None
    event_id = str(payload.get("event_id") or "latest").strip()
    _, ev = _get_split_and_event(season, split_id, event_id, prefer_latest="upcoming")

    if "prize_token" in payload and payload["prize_token"] not in (None, "", "keep"):
        tok = str(payload["prize_token"])
        if tok not in VALID_PRIZE_TOKENS:
            raise ValueError(f"Invalid prize_token {tok!r}; expected one of {VALID_PRIZE_TOKENS}")
        ev["prize_token"] = tok

    raw_qs = payload.get("pickems")
    if not isinstance(raw_qs, list) or len(raw_qs) == 0:
        raise ValueError("set-pickems requires a non-empty 'pickems' list.")

    seen_ids = set()
    cleaned: List[Dict[str, Any]] = []
    for q in raw_qs:
        if not isinstance(q, Mapping):
            raise ValueError("Each pickem question must be an object.")
        qid = str(q.get("id") or "").strip()
        prompt = str(q.get("prompt") or "").strip()
        options = [str(o).strip() for o in (q.get("options") or []) if str(o).strip()]
        if not qid or qid in seen_ids:
            raise ValueError(f"Duplicate or empty pickem question id: {qid!r}")
        if not prompt:
            raise ValueError(f"Pickem question {qid!r} must have a non-empty prompt.")
        if len(options) < 2:
            raise ValueError(f"Pickem question {qid!r} must have at least 2 options.")
        seen_ids.add(qid)
        correct = q.get("correct_option")
        if correct is not None and str(correct).strip() not in options:
            raise ValueError(f"correct_option {correct!r} for {qid!r} is not in options {options}.")
        cleaned.append(
            {
                "id": qid,
                "prompt": prompt,
                "options": options,
                "correct_option": str(correct).strip() if correct is not None else None,
            }
        )

    if payload.get("merge"):
        merged_by_id: Dict[str, Dict[str, Any]] = {}
        order: List[str] = []
        for old_q in ev.get("pickems") or ():
            if isinstance(old_q, Mapping) and old_q.get("id"):
                oid = str(old_q["id"])
                merged_by_id[oid] = dict(old_q)
                order.append(oid)
        for new_q in cleaned:
            nid = str(new_q["id"])
            if nid not in merged_by_id:
                order.append(nid)
            merged_by_id[nid] = new_q
        ev["pickems"] = [merged_by_id[qid] for qid in order]
    else:
        ev["pickems"] = cleaned
    if "pickem_tiebreaker" in payload:
        tb = payload["pickem_tiebreaker"]
        if tb is None or tb == "":
            ev["pickem_tiebreaker"] = None
        elif isinstance(tb, Mapping):
            tb_id = str(tb.get("id") or "tb").strip() or "tb"
            tb_prompt = str(tb.get("prompt") or "").strip()
            if not tb_prompt:
                raise ValueError("pickem_tiebreaker must have a non-empty 'prompt'.")
            actual = tb.get("actual_value")
            if actual is not None and actual != "":
                actual = float(actual)
            else:
                actual = None
            ev["pickem_tiebreaker"] = {"id": tb_id, "prompt": tb_prompt, "actual_value": actual}
        else:
            raise ValueError("pickem_tiebreaker must be an object or null.")

    return {
        "action": "set-pickems",
        "event_id": ev["event_id"],
        "questions": len(ev["pickems"]),
        "has_tiebreaker": bool(ev.get("pickem_tiebreaker")),
        "prize_token": ev.get("prize_token"),
    }


def apply_grade_pickems(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip() or None
    event_id = str(payload.get("event_id") or "latest").strip()
    _, ev = _get_split_and_event(season, split_id, event_id, prefer_latest="locked")

    answers = payload.get("answers")
    if not isinstance(answers, Mapping) or not answers:
        raise ValueError("grade-pickems requires a non-empty 'answers' map {question_id: correct_option}.")

    questions = ev.get("pickems") or []
    by_id = {str(q["id"]): q for q in questions if isinstance(q, Mapping) and q.get("id")}
    graded = 0
    for qid, ans in answers.items():
        if qid not in by_id:
            raise ValueError(f"Unknown pickem question id {qid!r} on event {ev['event_id']!r}.")
        ans_str = str(ans).strip()
        opts = [str(o).strip() for o in (by_id[qid].get("options") or [])]
        if ans_str not in opts:
            raise ValueError(f"Answer {ans_str!r} for {qid!r} is not among allowed options {opts}.")
        by_id[qid]["correct_option"] = ans_str
        graded += 1

    tiebreaker_graded = False
    if "tiebreaker_value" in payload and payload["tiebreaker_value"] not in (None, ""):
        tb = ev.get("pickem_tiebreaker")
        if not isinstance(tb, dict):
            raise ValueError(f"Event {ev['event_id']!r} has no pickem_tiebreaker configured.")
        tb["actual_value"] = float(payload["tiebreaker_value"])
        tiebreaker_graded = True

    return {
        "action": "grade-pickems",
        "event_id": ev["event_id"],
        "graded": graded,
        "tiebreaker_graded": tiebreaker_graded,
    }


def apply_set_tryouts(
    season: Dict[str, Any],
    payload: Mapping[str, Any],
    *,
    known_slugs: Optional[set[str]] = None,
) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip() or None
    event_id = str(payload.get("event_id") or "winter_tryouts").strip()
    _, ev = _get_split_and_event(season, split_id, event_id, prefer_latest="locked")

    manual = ev.setdefault("manual_bonuses", {"nt_selected": [], "eurosdc_backups": [], "attendees": []})
    for key in ("nt_selected", "eurosdc_backups", "attendees"):
        if key in payload:
            vals = payload[key]
            if not isinstance(vals, list):
                raise ValueError(f"'{key}' must be a list of debater slugs.")
            cleaned_slugs = sorted({str(x).strip() for x in vals if str(x).strip()})
            _validate_debater_slugs(cleaned_slugs, field_name=key, known_slugs=known_slugs)
            manual[key] = cleaned_slugs

    return {
        "action": "set-tryouts",
        "event_id": ev["event_id"],
        "counts": {k: len(manual.get(k, [])) for k in ("nt_selected", "eurosdc_backups", "attendees")},
    }


def apply_set_break_bonuses(
    season: Dict[str, Any],
    payload: Mapping[str, Any],
    *,
    known_slugs: Optional[set[str]] = None,
) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip() or None
    event_id = str(payload.get("event_id") or "latest").strip()
    _, ev = _get_split_and_event(season, split_id, event_id, prefer_latest="locked")

    raw_breaks = payload.get("break_bonuses")
    if not isinstance(raw_breaks, Mapping):
        raise ValueError("set-break-bonuses requires a 'break_bonuses' map {debater_id: tier}.")

    slugs = [str(k).strip() for k in raw_breaks.keys() if str(k).strip()]
    _validate_debater_slugs(slugs, field_name="break_bonuses", known_slugs=known_slugs)

    kind = str(ev.get("kind") or ev.get("format") or "WSDC").upper()
    table_key = "EUROSDC" if "EURO" in kind else "WSDC"
    tables = season.get("break_bonus_tables") or DEFAULT_BREAK_BONUS_TABLES
    allowed_tiers = set((tables.get(table_key) or DEFAULT_BREAK_BONUS_TABLES[table_key]).keys())

    breaks = ev.setdefault("break_bonuses", {})
    if payload.get("replace", False):
        breaks.clear()

    for deb_id, tier in raw_breaks.items():
        slug = str(deb_id).strip()
        if not slug:
            continue
        if isinstance(tier, (int, float)):
            breaks[slug] = int(tier)
        else:
            t_str = str(tier).strip().lower()
            if t_str not in allowed_tiers:
                raise ValueError(f"Invalid break tier {t_str!r} for {table_key}; allowed: {sorted(allowed_tiers)}")
            breaks[slug] = t_str

    return {"action": "set-break-bonuses", "event_id": ev["event_id"], "entries": len(breaks)}


def apply_set_ca_bans(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    uids = [str(u).strip() for u in (payload.get("uids") or []) if str(u).strip()]
    mode = str(payload.get("mode") or "add").lower()
    if mode not in ("add", "remove", "replace"):
        raise ValueError("mode must be 'add', 'remove', or 'replace'.")

    split_id = payload.get("split")
    event_id = payload.get("event_id")
    if event_id:
        _, target_obj = _get_split_and_event(season, str(split_id or ""), str(event_id), prefer_latest="upcoming")
        scope = f"{target_obj.get('split')}/{target_obj.get('event_id')}"
    else:
        target_obj = season
        scope = "global"

    curr = set(str(u) for u in (target_obj.get("ca_banned_uids") or []))
    if mode == "replace":
        curr = set(uids)
    elif mode == "add":
        curr |= set(uids)
    else:
        curr -= set(uids)

    target_obj["ca_banned_uids"] = sorted(curr)
    return {"action": "set-ca-bans", "scope": scope, "count": len(curr)}


ACTION_HANDLERS = {
    "add-event": apply_add_event,
    "link-tournament": apply_link_tournament,
    "set-active-split": apply_set_active_split,
    "set-pickems": apply_set_pickems,
    "grade-pickems": apply_grade_pickems,
    "set-tryouts": apply_set_tryouts,
    "set-break-bonuses": apply_set_break_bonuses,
    "set-ca-bans": apply_set_ca_bans,
}


def apply_admin_action(
    action: str,
    payload: Mapping[str, Any],
    *,
    season_path: Path = DEFAULT_SEASON_PATH,
    debaters_path: Optional[Path] = DEFAULT_DEBATERS_PATH,
    dry_run: bool = False,
) -> Dict[str, Any]:
    if action not in ACTION_HANDLERS:
        raise ValueError(f"Unsupported action {action!r}. Valid actions: {sorted(ACTION_HANDLERS.keys())}")
    season = load_season(season_path)
    if action in ("set-tryouts", "set-break-bonuses"):
        known_slugs = _load_known_debater_slugs(debaters_path)
        summary = ACTION_HANDLERS[action](season, payload, known_slugs=known_slugs)
    else:
        summary = ACTION_HANDLERS[action](season, payload)
    summary["dry_run"] = dry_run
    if not dry_run:
        save_season(season, season_path)
    return summary


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Buzernat Fantasy v4.0 admin CLI (GitHub Actions).")
    parser.add_argument("action", choices=sorted(ACTION_HANDLERS.keys()))
    parser.add_argument("--json", required=True, dest="payload_json", help="JSON payload string for the action.")
    parser.add_argument("--season", type=Path, default=DEFAULT_SEASON_PATH)
    parser.add_argument("--dry-run", action="store_true", help="Validate & preview without writing fantasy_season.json.")
    args = parser.parse_args(argv)

    payload = json.loads(args.payload_json)
    if not isinstance(payload, dict):
        raise SystemExit("ERROR: --json payload must be a JSON object.")

    summary = apply_admin_action(
        args.action,
        payload,
        season_path=args.season,
        dry_run=args.dry_run,
    )
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
