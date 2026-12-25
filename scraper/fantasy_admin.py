"""Schema-validated CLI for manual Fantasy v4.0 insertions (driven by GitHub Actions).

Supports:
  - add-event:         schedule or update a tournament event (dynamic lock_at/unlock_at, zero hardcoded Tryouts date)
  - set-pickems:       attach manual Pick'em questions/options and featured Prize Token to an event
  - grade-pickems:     set correct_option answers on an event's Pick'em questions
  - set-tryouts:       record Tryouts manual selection bonuses (nt_selected, eurosdc_backups, attendees)
  - set-break-bonuses: record EuroSDC / WSDC break tiers per debater
  - set-ca-bans:       manage global or event-level CA ban UID lists
  - set-coi:           record/remove DM-reported Judge COI round neutralizations
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Tuple

from scraper.fantasy_net import parse_utc_timestamp
from scraper.fantasy_score import (
    DEFAULT_BREAK_BONUS_TABLES,
    VALID_PRIZE_TOKENS,
)

DEFAULT_SEASON_PATH: Path = Path("scraper/fantasy_season.json")
VALID_FORMATS = ("KP", "WSDC", "BP")
VALID_EVENT_KINDS = ("standard", "tryouts", "eurosdc", "wsdc")


def load_season(path: Path = DEFAULT_SEASON_PATH) -> Dict[str, Any]:
    return json.loads(path.read_text(encoding="utf-8"))


def save_season(data: Mapping[str, Any], path: Path = DEFAULT_SEASON_PATH) -> None:
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    tmp.replace(path)


def _get_split_and_event(
    season: Dict[str, Any],
    split_id: str,
    event_id: str,
) -> Tuple[Dict[str, Any], Dict[str, Any]]:
    splits = season.setdefault("splits", {})
    if split_id not in splits:
        raise ValueError(f"Unknown split '{split_id}'. Existing splits: {sorted(splits.keys())}")
    split_obj = splits[split_id]
    for ev in split_obj.get("events") or []:
        if ev.get("event_id") == event_id:
            return split_obj, ev
    raise ValueError(f"Event '{event_id}' not found in split '{split_id}'.")


def apply_add_event(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    if not split_id or not event_id:
        raise ValueError("add-event requires non-empty 'split' and 'event_id'.")
    if "/" in event_id or (event_id.startswith("__") and event_id.endswith("__")):
        raise ValueError(f"Invalid Firestore event_id: {event_id!r}")

    fmt = str(payload.get("format") or "KP").upper()
    if fmt not in VALID_FORMATS:
        raise ValueError(f"format must be one of {VALID_FORMATS}, got {fmt!r}")

    kind = str(payload.get("kind") or "standard").lower()
    if kind not in VALID_EVENT_KINDS:
        raise ValueError(f"kind must be one of {VALID_EVENT_KINDS}, got {kind!r}")

    prize_token = payload.get("prize_token")
    if prize_token is not None and prize_token not in VALID_PRIZE_TOKENS:
        raise ValueError(f"prize_token must be one of {VALID_PRIZE_TOKENS}, got {prize_token!r}")

    # Validate ISO timestamps if provided (None allowed for TBA Tryouts)
    lock_at = payload.get("lock_at")
    unlock_at = payload.get("unlock_at")
    if lock_at is not None:
        lock_at = parse_utc_timestamp(str(lock_at)).isoformat().replace("+00:00", "Z")
    if unlock_at is not None:
        unlock_at = parse_utc_timestamp(str(unlock_at)).isoformat().replace("+00:00", "Z")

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
        "coi_judged_rounds": [],
    }
    base["split"] = split_id
    base["label"] = str(payload.get("label") or base.get("label") or payload.get("tournament_name") or event_id)
    base["tournament_name"] = str(payload.get("tournament_name") or base.get("tournament_name") or base["label"])
    base["format"] = fmt
    base["kind"] = kind
    base["lock_at"] = lock_at
    base["unlock_at"] = unlock_at
    base["weight"] = float(payload.get("weight", base.get("weight", 1.0)))
    if "prize_token" in payload:
        base["prize_token"] = prize_token
    elif "prize_token" not in base:
        base["prize_token"] = "free_transfer"

    if existing is not None:
        idx = events.index(existing)
        events[idx] = base
    else:
        events.append(base)

    return {"action": "add-event", "split": split_id, "event_id": event_id, "updated": existing is not None}


def apply_set_pickems(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    _, ev = _get_split_and_event(season, split_id, event_id)

    if "prize_token" in payload and payload["prize_token"] is not None:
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

    ev["pickems"] = cleaned
    return {"action": "set-pickems", "event_id": event_id, "questions": len(cleaned), "prize_token": ev.get("prize_token")}


def apply_grade_pickems(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    _, ev = _get_split_and_event(season, split_id, event_id)

    answers = payload.get("answers")
    if not isinstance(answers, Mapping) or not answers:
        raise ValueError("grade-pickems requires a non-empty 'answers' map {question_id: correct_option}.")

    questions = ev.get("pickems") or []
    by_id = {str(q["id"]): q for q in questions if isinstance(q, Mapping) and q.get("id")}
    graded = 0
    for qid, ans in answers.items():
        if qid not in by_id:
            raise ValueError(f"Unknown pickem question id {qid!r} on event {event_id!r}.")
        ans_str = str(ans).strip()
        opts = [str(o).strip() for o in (by_id[qid].get("options") or [])]
        if ans_str not in opts:
            raise ValueError(f"Answer {ans_str!r} for {qid!r} is not among allowed options {opts}.")
        by_id[qid]["correct_option"] = ans_str
        graded += 1

    return {"action": "grade-pickems", "event_id": event_id, "graded": graded}


def apply_set_tryouts(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    _, ev = _get_split_and_event(season, split_id, event_id)

    manual = ev.setdefault("manual_bonuses", {"nt_selected": [], "eurosdc_backups": [], "attendees": []})
    for key in ("nt_selected", "eurosdc_backups", "attendees"):
        if key in payload:
            vals = payload[key]
            if not isinstance(vals, list):
                raise ValueError(f"'{key}' must be a list of debater slugs.")
            manual[key] = sorted({str(x).strip() for x in vals if str(x).strip()})

    return {
        "action": "set-tryouts",
        "event_id": event_id,
        "counts": {k: len(manual.get(k, [])) for k in ("nt_selected", "eurosdc_backups", "attendees")},
    }


def apply_set_break_bonuses(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    _, ev = _get_split_and_event(season, split_id, event_id)

    raw_breaks = payload.get("break_bonuses")
    if not isinstance(raw_breaks, Mapping):
        raise ValueError("set-break-bonuses requires a 'break_bonuses' map {debater_id: tier}.")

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

    return {"action": "set-break-bonuses", "event_id": event_id, "entries": len(breaks)}


def apply_set_ca_bans(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    uids = [str(u).strip() for u in (payload.get("uids") or []) if str(u).strip()]
    mode = str(payload.get("mode") or "add").lower()
    if mode not in ("add", "remove", "replace"):
        raise ValueError("mode must be 'add', 'remove', or 'replace'.")

    split_id = payload.get("split")
    event_id = payload.get("event_id")
    if split_id and event_id:
        _, target_obj = _get_split_and_event(season, str(split_id), str(event_id))
        scope = f"{split_id}/{event_id}"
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


def apply_set_coi(season: Dict[str, Any], payload: Mapping[str, Any]) -> Dict[str, Any]:
    """Record or remove a DM-reported Judge COI round neutralization for an event."""
    split_id = str(payload.get("split") or "").strip()
    event_id = str(payload.get("event_id") or "").strip()
    uid = str(payload.get("uid") or "").strip()
    debater_id = str(payload.get("debater_id") or "").strip()
    round_label = payload.get("round_label")
    round_val = str(round_label).strip() if round_label is not None and str(round_label).strip() else None
    mode = str(payload.get("mode") or "add").lower()

    if not uid or not debater_id:
        raise ValueError("set-coi requires non-empty 'uid' and 'debater_id'.")
    if mode not in ("add", "remove"):
        raise ValueError("set-coi mode must be 'add' or 'remove'.")

    _, ev = _get_split_and_event(season, split_id, event_id)
    coi_list: List[Dict[str, Any]] = list(ev.get("coi_judged_rounds") or [])
    entry = {"uid": uid, "debater_id": debater_id, "round_label": round_val}

    if mode == "add":
        if entry not in coi_list:
            coi_list.append(entry)
    else:
        coi_list = [c for c in coi_list if c != entry]

    ev["coi_judged_rounds"] = coi_list
    return {"action": "set-coi", "event_id": event_id, "mode": mode, "total_coi_records": len(coi_list)}


ACTION_HANDLERS = {
    "add-event": apply_add_event,
    "set-pickems": apply_set_pickems,
    "grade-pickems": apply_grade_pickems,
    "set-tryouts": apply_set_tryouts,
    "set-break-bonuses": apply_set_break_bonuses,
    "set-ca-bans": apply_set_ca_bans,
    "set-coi": apply_set_coi,
}


def apply_admin_action(
    action: str,
    payload: Mapping[str, Any],
    *,
    season_path: Path = DEFAULT_SEASON_PATH,
    dry_run: bool = False,
) -> Dict[str, Any]:
    if action not in ACTION_HANDLERS:
        raise ValueError(f"Unsupported action {action!r}. Valid actions: {sorted(ACTION_HANDLERS.keys())}")
    season = load_season(season_path)
    summary = ACTION_HANDLERS[action](season, payload)
    summary["dry_run"] = dry_run
    if not dry_run:
        save_season(season, season_path)
    return summary


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(description="Kartičky Fantasy v4.0 admin CLI (GitHub Actions).")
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
