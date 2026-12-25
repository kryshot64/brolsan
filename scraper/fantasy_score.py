"""Pure-Python Fantasy Debate v4.0 scoring & Pick'ems engine.

Zero live network calls. Operates strictly on static JSON datasets (`data/debaters.json`,
`data/speeches.json`), `fantasy_season.json`, and Firestore entry/league/manager records.
"""

from __future__ import annotations

import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Collection, Dict, List, Mapping, Optional, Sequence, Set, Tuple

from scraper.fantasy_net import parse_utc_timestamp
from scraper.fantasy_pricing import (
    DEFAULT_BUDGET,
    EXTRA_TRANSFER_COST,
    FREE_TRANSFERS_PER_SPLIT,
    MIN_DRAFT_TOURNAMENTS,
    build_eligible_set,
    build_gold_star_set,
    build_price_table,
    compute_transfer_diff,
    settle_transfers,
    validate_roster,
)

# Compact 14-element tuple layout in data/speeches.json["by_debater"][slug]
SP_M_IDX: int = 0
SP_T_IDX: int = 1
SP_DATE: int = 2
SP_FMT: int = 3
SP_ROUND_LABEL: int = 4
SP_SIDE: int = 5
SP_RESULT: int = 6
SP_RESULT_LABEL: int = 7
SP_SCORE: int = 8
SP_SPEAK_DELTA: int = 9
SP_WIN_DELTA: int = 10
SP_COMBINED_DELTA: int = 11
SP_ROOM_ID: int = 12
SP_IS_REPLY: int = 13

APPEARANCE_MIN_ROUNDS: int = 2
APPEARANCE_POINTS: int = 2
BP_FIRST_POINTS: float = 1.5
BP_SECOND_POINTS: float = 0.75
WSDC_REPLY_WEIGHT: float = 0.5

DEFAULT_TRYOUTS_BONUSES: Dict[str, int] = {
    "nt_selected": 20,
    "eurosdc_backups": 10,
    "attendees": 5,
}


def _compute_mean_std(values: Sequence[float]) -> Tuple[float, float]:
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    mean = sum(values) / float(n)
    var = sum((v - mean) ** 2 for v in values) / float(n)
    return mean, math.sqrt(var)


@dataclass(frozen=True)
class EventRound:
    """Deduplicated per-round observation for a debater at a single fantasy event."""

    t_idx: int
    m_idx: Optional[int]
    fmt: str
    round_label: Optional[str]
    side: Optional[str]
    result: Optional[float]
    result_label: str
    score: Optional[float]
    room_id: Optional[str]
    raw_speech_count: int
    has_reply: bool


def extract_event_speeches(
    speeches_data: Mapping[str, Any],
    *,
    tournament_name: str,
    event_format: str,
) -> Dict[str, List[Sequence[Any]]]:
    """Match all speech rows belonging to (tournament_name, format) — never by single-day date."""
    tournaments = speeches_data.get("tournaments") or []
    by_debater = speeches_data.get("by_debater") or {}
    fmt_u = event_format.upper()

    matching_t_indices: Set[int] = {
        idx for idx, name in enumerate(tournaments) if name == tournament_name
    }
    if not matching_t_indices:
        return {}

    matched: Dict[str, List[Sequence[Any]]] = {}
    for slug, rows in by_debater.items():
        ev_rows = [
            row
            for row in rows
            if len(row) >= 14
            and row[SP_T_IDX] in matching_t_indices
            and str(row[SP_FMT] or "").upper() == fmt_u
        ]
        if ev_rows:
            matched[slug] = ev_rows
    return matched


def collapse_debater_event_rounds(raw_speeches: Sequence[Sequence[Any]]) -> List[EventRound]:
    """Collapse same-round WSDC substantive + reply speeches into 1 deduplicated EventRound."""
    rounds: List[EventRound] = []
    wsdc_buckets: Dict[Tuple[Any, ...], Dict[str, List[Sequence[Any]]]] = {}
    wsdc_order: List[Tuple[Any, ...]] = []

    for row in raw_speeches:
        fmt = str(row[SP_FMT] or "").upper()
        t_idx = int(row[SP_T_IDX])
        m_idx = row[SP_M_IDX] if isinstance(row[SP_M_IDX], int) else None
        round_label = str(row[SP_ROUND_LABEL]) if row[SP_ROUND_LABEL] is not None else None
        room_id = str(row[SP_ROOM_ID]) if row[SP_ROOM_ID] else None
        is_reply = bool(row[SP_IS_REPLY])

        if fmt == "WSDC" and (round_label or room_id):
            key: Tuple[Any, ...] = (
                ("rl", t_idx, round_label, m_idx) if round_label else ("rm", t_idx, room_id, m_idx)
            )
            if key not in wsdc_buckets:
                wsdc_buckets[key] = {"sub": [], "rep": []}
                wsdc_order.append(key)
            wsdc_buckets[key]["rep" if is_reply else "sub"].append(row)
        else:
            rounds.append(
                EventRound(
                    t_idx=t_idx,
                    m_idx=m_idx,
                    fmt=fmt,
                    round_label=round_label,
                    side=str(row[SP_SIDE]) if row[SP_SIDE] is not None else None,
                    result=float(row[SP_RESULT]) if row[SP_RESULT] is not None else None,
                    result_label=str(row[SP_RESULT_LABEL] or ""),
                    score=float(row[SP_SCORE]) if row[SP_SCORE] is not None else None,
                    room_id=room_id,
                    raw_speech_count=1,
                    has_reply=is_reply,
                )
            )

    for key in wsdc_order:
        subs = wsdc_buckets[key]["sub"]
        reps = wsdc_buckets[key]["rep"]
        all_rows = subs + reps
        primary = subs[0] if subs else reps[0]
        sub_scores = [float(r[SP_SCORE]) for r in subs if r[SP_SCORE] is not None]
        score = (
            (sum(sub_scores) / len(sub_scores))
            if sub_scores
            else (float(reps[0][SP_SCORE]) if reps and reps[0][SP_SCORE] is not None else None)
        )
        rounds.append(
            EventRound(
                t_idx=int(primary[SP_T_IDX]),
                m_idx=primary[SP_M_IDX] if isinstance(primary[SP_M_IDX], int) else None,
                fmt="WSDC",
                round_label=str(primary[SP_ROUND_LABEL]) if primary[SP_ROUND_LABEL] is not None else None,
                side=next((str(r[SP_SIDE]) for r in all_rows if r[SP_SIDE] is not None), None),
                result=next((float(r[SP_RESULT]) for r in all_rows if r[SP_RESULT] is not None), None),
                result_label=next((str(r[SP_RESULT_LABEL]) for r in all_rows if r[SP_RESULT_LABEL]), ""),
                score=score,
                room_id=next((str(r[SP_ROOM_ID]) for r in all_rows if r[SP_ROOM_ID]), None),
                raw_speech_count=len(all_rows),
                has_reply=bool(reps),
            )
        )

    return rounds


def compute_event_tournament_metrics(
    debaters_by_id: Mapping[str, Mapping[str, Any]],
    event_speeches_by_debater: Mapping[str, Sequence[Sequence[Any]]],
    *,
    tournament_name: str,
    event_format: str,
) -> Dict[str, Dict[str, Optional[float]]]:
    """Resolve per-debater {z_score, avg_score} at (tournament_name, format)."""
    fmt_u = event_format.upper()
    metrics: Dict[str, Dict[str, Optional[float]]] = {}

    for slug, deb in debaters_by_id.items():
        for rt in deb.get("recent_tournaments") or ():
            if rt.get("name") == tournament_name and str(rt.get("format") or "").upper() == fmt_u:
                z_val = rt.get("z_score")
                avg_val = rt.get("avg_score")
                metrics[slug] = {
                    "z_score": float(z_val) if isinstance(z_val, (int, float)) else None,
                    "avg_score": float(avg_val) if isinstance(avg_val, (int, float)) else None,
                }
                break

    sub_avgs: Dict[str, float] = {}
    sub_counts: Dict[str, int] = {}
    rep_avgs: Dict[str, float] = {}
    rep_counts: Dict[str, int] = {}
    for slug, rows in event_speeches_by_debater.items():
        subs = [float(r[SP_SCORE]) for r in rows if not r[SP_IS_REPLY] and r[SP_SCORE] is not None]
        reps = [float(r[SP_SCORE]) for r in rows if r[SP_IS_REPLY] and r[SP_SCORE] is not None]
        if subs:
            sub_avgs[slug] = sum(subs) / len(subs)
            sub_counts[slug] = len(subs)
        if reps:
            rep_avgs[slug] = sum(reps) / len(reps)
            rep_counts[slug] = len(reps)

    sub_mean, sub_std = _compute_mean_std(list(sub_avgs.values()))
    rep_mean, rep_std = _compute_mean_std(list(rep_avgs.values()))

    for slug in event_speeches_by_debater:
        existing = metrics.get(slug)
        if existing and existing["z_score"] is not None:
            if existing["avg_score"] is None and slug in sub_avgs:
                existing["avg_score"] = round(sub_avgs[slug], 2)
            continue

        z_sub = (
            (sub_avgs[slug] - sub_mean) / sub_std
            if (slug in sub_avgs and len(sub_avgs) >= 2 and sub_std > 0.0)
            else (0.0 if slug in sub_avgs else None)
        )
        z_rep = (
            (rep_avgs[slug] - rep_mean) / rep_std
            if (fmt_u == "WSDC" and slug in rep_avgs and len(rep_avgs) >= 2 and rep_std > 0.0)
            else (0.0 if (fmt_u == "WSDC" and slug in rep_avgs) else None)
        )
        if fmt_u == "WSDC":
            w_sub = float(sub_counts.get(slug, 0)) if z_sub is not None else 0.0
            w_rep = WSDC_REPLY_WEIGHT * float(rep_counts.get(slug, 0)) if z_rep is not None else 0.0
            tot_w = w_sub + w_rep
            z_final = ((w_sub * (z_sub or 0.0)) + (w_rep * (z_rep or 0.0))) / tot_w if tot_w > 0.0 else 0.0
        else:
            z_final = z_sub if z_sub is not None else 0.0

        metrics[slug] = {
            "z_score": round(z_final, 4),
            "avg_score": round(sub_avgs[slug], 2) if slug in sub_avgs else None,
        }

    return metrics


def speaker_perf_points(tournament_z: Optional[float]) -> int:
    """Map tournament_z (delta vs. THAT tournament's average speaker score, in SDs) to +0..+9 pts."""
    if tournament_z is None or not math.isfinite(float(tournament_z)):
        return 0
    z = float(tournament_z)
    if z < 0.0:
        return 0
    if z < 0.5:
        return 1
    if z < 1.0:
        return 2
    if z < 1.5:
        return 3
    if z < 2.0:
        return 5
    if z < 2.5:
        return 7
    return 9


def score_round_wins(rounds: Sequence[EventRound], event_format: str) -> Tuple[float, float]:
    """KP/WSDC: +1/win; BP: exact +1.5 (1st) / +0.75 (2nd) with no rounding distortion."""
    fmt_u = event_format.upper()
    raw = 0.0
    if fmt_u == "BP":
        for rnd in rounds:
            if rnd.result is None:
                continue
            if rnd.result >= 0.99 or rnd.result_label == "1st":
                raw += BP_FIRST_POINTS
            elif rnd.result >= 0.60 or rnd.result_label == "2nd":
                raw += BP_SECOND_POINTS
        exact = round(raw, 2)
        return exact, round(raw, 3)

    for rnd in rounds:
        if rnd.result is not None and rnd.result >= 0.99:
            raw += 1.0
    return int(raw), round(raw, 3)


def resolve_auto_subs(
    starters: Sequence[str],
    subs: Sequence[str],
    attending_debater_ids: Collection[str],
) -> Tuple[List[Dict[str, Any]], List[Dict[str, str]]]:
    """FPL-style ordered auto-subs from the 2 bench slots for 0-appearance starters."""
    attending = set(attending_debater_ids)
    used_subs: Set[str] = set()
    resolved_slots: List[Dict[str, Any]] = []

    for starter_id in starters:
        if starter_id in attending:
            resolved_slots.append({"debater_id": starter_id, "subbed_in_for": None, "did_play": True})
            continue
        replacement: Optional[str] = None
        for sub_id in subs:
            if sub_id in attending and sub_id not in used_subs:
                replacement = sub_id
                used_subs.add(sub_id)
                break
        if replacement is not None:
            resolved_slots.append({"debater_id": replacement, "subbed_in_for": starter_id, "did_play": True})
        else:
            resolved_slots.append({"debater_id": starter_id, "subbed_in_for": None, "did_play": False})

    sub_receipt: List[Dict[str, str]] = []
    for sub_id in subs:
        if sub_id in used_subs:
            status = "subbed_in"
        elif sub_id in attending:
            status = "unused"
        else:
            status = "dnp"
        sub_receipt.append({"debater_id": sub_id, "status": status})

    return resolved_slots, sub_receipt


def _extract_tryouts_bonus(
    deb_id: str,
    event: Mapping[str, Any],
    tryouts_bonuses: Mapping[str, int],
) -> Tuple[int, Optional[str]]:
    manual = event.get("manual_bonuses") or {}
    if not isinstance(manual, Mapping):
        return 0, None
    if deb_id in set(manual.get("nt_selected") or ()):
        return int(tryouts_bonuses.get("nt_selected", DEFAULT_TRYOUTS_BONUSES["nt_selected"])), "nt_selected"
    if deb_id in set(manual.get("eurosdc_backups") or ()):
        return int(tryouts_bonuses.get("eurosdc_backups", DEFAULT_TRYOUTS_BONUSES["eurosdc_backups"])), "eurosdc_backups"
    if deb_id in set(manual.get("attendees") or ()):
        return int(tryouts_bonuses.get("attendees", DEFAULT_TRYOUTS_BONUSES["attendees"])), "attendees"
    return 0, None


def _score_active_lineup(
    *,
    resolved_slots: Sequence[Mapping[str, Any]],
    captain_id: str,
    event: Mapping[str, Any],
    debaters_by_id: Mapping[str, Mapping[str, Any]],
    rounds_by_debater: Mapping[str, Sequence[EventRound]],
    tournament_metrics: Mapping[str, Mapping[str, Optional[float]]],
    tryouts_bonuses: Mapping[str, int],
    gold_star_ids: Collection[str] = (),
) -> Tuple[List[Dict[str, Any]], float, bool, bool]:
    """Score a resolved list of active slots with pure 3-stat scoring (Attendance + Speaker Z + Wins) + Tryouts."""
    event_format = str(event.get("format") or "KP").upper()

    # First pass: compute base breakdown for each slot
    prelim: List[Dict[str, Any]] = []
    for slot in resolved_slots:
        deb_id = str(slot["debater_id"])
        subbed_in_for = slot.get("subbed_in_for")
        did_play = bool(slot["did_play"])
        deb_obj = debaters_by_id.get(deb_id) or {}
        display_name = str(deb_obj.get("display_name") or deb_id)

        if not did_play:
            prelim.append(
                {
                    "debater_id": deb_id,
                    "display_name": display_name,
                    "subbed_in_for": subbed_in_for,
                    "did_play": False,
                    "speeches_count": 0,
                    "rounds_count": 0,
                    "tournament_z": None,
                    "attendance": 0,
                    "speaker_perf": 0,
                    "round_wins": 0,
                    "round_wins_raw": 0.0,
                    "tryouts_bonus": 0,
                    "tryouts_tier": None,
                    "base_points": 0,
                }
            )
            continue

        eff_rounds = list(rounds_by_debater.get(deb_id, ()))
        eff_z = (tournament_metrics.get(deb_id) or {}).get("z_score")

        raw_speeches = sum(r.raw_speech_count for r in eff_rounds)
        rounds_count = len(eff_rounds)
        attendance = APPEARANCE_POINTS if rounds_count >= APPEARANCE_MIN_ROUNDS else 0
        perf = speaker_perf_points(eff_z) if rounds_count > 0 else 0
        wins_pts, wins_raw = score_round_wins(eff_rounds, event_format)
        tryouts_pts, tryouts_tier = _extract_tryouts_bonus(deb_id, event, tryouts_bonuses)

        base_points = round(
            attendance
            + perf
            + wins_pts
            + tryouts_pts,
            2,
        )
        if base_points == int(base_points):
            base_points = int(base_points)

        prelim.append(
            {
                "debater_id": deb_id,
                "display_name": display_name,
                "subbed_in_for": subbed_in_for,
                "did_play": True,
                "speeches_count": raw_speeches,
                "rounds_count": rounds_count,
                "tournament_z": round(float(eff_z), 3) if (eff_z is not None and rounds_count > 0) else None,
                "attendance": attendance,
                "speaker_perf": perf,
                "round_wins": wins_pts,
                "round_wins_raw": wins_raw,
                "tryouts_bonus": tryouts_pts,
                "tryouts_tier": tryouts_tier,
                "base_points": base_points,
            }
        )

    # Resolve effective captain:
    # 1. WSDC gold-star debaters cannot captain.
    # 2. If the designated captain missed the event (DNP), pass the 2x armband automatically
    #    to the sub who replaced them (if non-gold-star) or the first eligible active starter.
    gold_set = set(gold_star_ids)
    effective_captain_id = captain_id if captain_id not in gold_set else ""
    captain_fallback = False

    orig_played = any(p["did_play"] and p["debater_id"] == effective_captain_id for p in prelim)
    if not orig_played and effective_captain_id:
        sub_for_cap = next(
            (
                p for p in prelim
                if p["did_play"]
                and p.get("subbed_in_for") == captain_id
                and p["debater_id"] not in gold_set
            ),
            None,
        )
        fallback_cand = sub_for_cap or next(
            (p for p in prelim if p["did_play"] and p["debater_id"] not in gold_set),
            None,
        )
        if fallback_cand is not None:
            effective_captain_id = str(fallback_cand["debater_id"])
            captain_fallback = True

    captain_dnp = not any(p["did_play"] and p["debater_id"] == effective_captain_id for p in prelim)
    raw_squad_total = 0.0
    receipts: List[Dict[str, Any]] = []

    for item in prelim:
        is_cap = bool(item["did_play"] and item["debater_id"] == effective_captain_id)
        mult = 2 if is_cap else 1
        final_pts = round(item["base_points"] * mult, 2)
        if final_pts == int(final_pts):
            final_pts = int(final_pts)
        raw_squad_total += float(final_pts)
        receipts.append(
            {
                **item,
                "is_captain": is_cap,
                "captain_fallback": bool(is_cap and captain_fallback),
                "multiplier": mult,
                "final_points": final_pts,
            }
        )

    return receipts, round(raw_squad_total, 2), captain_dnp, captain_fallback


def _parse_numeric_guess(raw: Any) -> Optional[float]:
    if raw is None or isinstance(raw, bool):
        return None
    try:
        val = float(str(raw).strip().replace(",", "."))
        return val if math.isfinite(val) else None
    except ValueError:
        return None


def grade_event_pickems(
    event: Mapping[str, Any],
    entries_by_uid: Mapping[str, Mapping[str, Any]],
    *,
    member_uids: Collection[str],
) -> Dict[str, Any]:
    """Grade manual Pick'ems for a league on one event (ZERO direct Fantasy points).

    Returns per-uid scores and the list of #1 Pick'em winner UIDs earning +1 banked Free Transfer:
      - Optional numeric `event.pickem_tiebreaker` breaks #1 ties by closest prediction.
      - Anti-collusion guard: in leagues with >= 3 active entrants who submitted
        picks, if EVERY active entrant tied #1 with 100% identical ballots, the transfer reward is voided.
    """
    questions = [
        q for q in (event.get("pickems") or ())
        if isinstance(q, Mapping) and q.get("id") and q.get("correct_option") is not None
    ]

    raw_tb = event.get("pickem_tiebreaker")
    tb_id: Optional[str] = None
    tb_actual: Optional[float] = None
    if isinstance(raw_tb, Mapping) and raw_tb.get("id"):
        tb_id = str(raw_tb["id"]).strip() or None
        tb_actual = _parse_numeric_guess(raw_tb.get("actual_value"))

    results_by_uid: Dict[str, Dict[str, Any]] = {}
    ballots_by_uid: Dict[str, Tuple[Any, ...]] = {}
    best_correct = 0

    for uid in sorted(set(member_uids)):
        entry = entries_by_uid.get(uid) or {}
        payload = entry.get("payload") if isinstance(entry.get("payload"), Mapping) else entry
        answers = payload.get("pickem_answers") if isinstance(payload.get("pickem_answers"), Mapping) else {}

        correct = 0
        answered_any = False
        graded_items: List[Dict[str, Any]] = []
        ballot_parts: List[Any] = []
        for q in questions:
            qid = str(q["id"])
            expected = str(q["correct_option"]).strip()
            picked = str(answers.get(qid) or "").strip()
            if picked:
                answered_any = True
            ballot_parts.append((qid, picked))
            hit = bool(picked) and picked == expected
            if hit:
                correct += 1
            graded_items.append(
                {
                    "id": qid,
                    "prompt": str(q.get("prompt") or qid),
                    "picked": picked or None,
                    "correct_option": expected,
                    "hit": hit,
                }
            )

        tb_pick: Optional[float] = None
        tb_diff: Optional[float] = None
        if tb_id:
            tb_pick = _parse_numeric_guess(answers.get(tb_id))
            if tb_pick is not None and tb_actual is not None:
                tb_diff = round(abs(tb_pick - tb_actual), 4)
            ballot_parts.append((tb_id, tb_pick))

        if answered_any:
            ballots_by_uid[uid] = tuple(ballot_parts)

        if correct > best_correct:
            best_correct = correct

        results_by_uid[uid] = {
            "correct": correct,
            "total": len(questions),
            "items": graded_items,
            "tiebreaker_pick": tb_pick,
            "tiebreaker_diff": tb_diff,
            "won_free_transfer": False,
        }

    winners: List[str] = []
    tiebreaker_applied = False
    collusion_voided = False

    if questions and best_correct >= 1:
        top_uids = [
            uid
            for uid, res in sorted(results_by_uid.items())
            if res["correct"] == best_correct
        ]

        # 1. Numeric tiebreaker (closest guess to actual_value breaks #1 ties)
        if len(top_uids) > 1 and tb_id and tb_actual is not None:
            scored_tb = [
                (results_by_uid[uid]["tiebreaker_diff"], uid)
                for uid in top_uids
                if results_by_uid[uid]["tiebreaker_diff"] is not None
            ]
            if scored_tb:
                best_diff = min(d for d, _ in scored_tb)
                winners = [uid for d, uid in scored_tb if abs(d - best_diff) <= 1e-9]
                tiebreaker_applied = len(winners) < len(top_uids)
            else:
                winners = top_uids
        else:
            winners = top_uids

        # 2. Anti-collusion guard: >=3 active entrants ALL submitting byte-identical winning ballots
        active_uids = sorted(ballots_by_uid.keys())
        if (
            len(active_uids) >= 3
            and len(winners) == len(active_uids)
            and len({ballots_by_uid[u] for u in active_uids}) == 1
        ):
            winners = []
            collusion_voided = True

        for uid in winners:
            results_by_uid[uid]["won_free_transfer"] = True

    return {
        "graded_questions": len(questions),
        "best_correct": best_correct,
        "tiebreaker_applied": tiebreaker_applied,
        "collusion_voided": collusion_voided,
        "winners": winners,
        "by_uid": results_by_uid,
    }


def score_manager_event(
    entry: Mapping[str, Any],
    event: Mapping[str, Any],
    *,
    debaters_by_id: Mapping[str, Mapping[str, Any]],
    speeches_data: Mapping[str, Any],
    price_table: Optional[Mapping[str, float]] = None,
    eligible_ids: Optional[Collection[str]] = None,
    gold_star_ids: Optional[Collection[str]] = None,
    archive_tournament: Optional[Mapping[str, Any]] = None,
    prev_roster_ids: Optional[Sequence[str]] = None,
    available_free_transfers: int = FREE_TRANSFERS_PER_SPLIT,
    budget: float = DEFAULT_BUDGET,
    extra_transfer_cost: float = EXTRA_TRANSFER_COST,
    tryouts_bonuses: Optional[Mapping[str, int]] = None,
) -> Dict[str, Any]:
    """Score a single manager's locked entry on an event with a fully transparent itemized receipt."""
    uid = str(entry.get("uid") or "")
    event_id = str(event.get("event_id") or entry.get("event_id") or "")
    payload = entry.get("payload") if isinstance(entry.get("payload"), Mapping) else entry

    tournament_name = str(event.get("tournament_name") or event.get("label") or event_id)
    event_format = str(event.get("format") or "KP").upper()
    event_weight = float(event.get("weight", 1.0))

    starters = list(payload.get("starters") or [])
    subs = list(payload.get("subs") or payload.get("bench") or [])
    captain_id = str(payload.get("captain_id") or "")

    debs_list = list(debaters_by_id.values())
    prices = price_table if price_table is not None else build_price_table(debs_list)
    elig = eligible_ids if eligible_ids is not None else build_eligible_set(debs_list, min_tournaments=MIN_DRAFT_TOURNAMENTS)
    gold_stars = set(gold_star_ids) if gold_star_ids is not None else build_gold_star_set(debs_list)
    roster_check = validate_roster(
        starters,
        subs,
        captain_id,
        prices,
        eligible_ids=elig,
        gold_star_ids=gold_stars,
        budget=budget,
    )

    t_bonuses = tryouts_bonuses or DEFAULT_TRYOUTS_BONUSES

    if not roster_check.valid:
        return {
            "uid": uid,
            "event_id": event_id,
            "valid_entry": False,
            "validation_errors": list(roster_check.errors),
            "roster_ids": starters + subs,
            "roster_cost": roster_check.total_cost,
            "budget": budget,
            "transfers": settle_transfers(0, available_free_transfers, extra_transfer_cost=extra_transfer_cost),
            "captain_id": captain_id,
            "captain_dnp": False,
            "starters": [],
            "subs": [],
            "raw_squad_points": 0.0,
            "event_weight": event_weight,
            "weighted_points": 0.0,
            "transfer_penalty": 0.0,
            "final_points": 0.0,
        }

    # Transfer accounting (buy/sell diffs vs previous event roster; reshuffling is 0 transfers)
    curr_roster = starters + subs
    diff = compute_transfer_diff(prev_roster_ids, curr_roster)
    transfer_summary = {
        **diff,
        **settle_transfers(
            diff["transfer_count"],
            available_free_transfers,
            extra_transfer_cost=extra_transfer_cost,
        ),
    }

    # Extract event speeches strictly by (tournament_name, format)
    event_speeches = extract_event_speeches(
        speeches_data,
        tournament_name=tournament_name,
        event_format=event_format,
    )
    rounds_by_debater: Dict[str, List[EventRound]] = {
        slug: collapse_debater_event_rounds(rows)
        for slug, rows in event_speeches.items()
    }
    tournament_metrics = compute_event_tournament_metrics(
        debaters_by_id,
        event_speeches,
        tournament_name=tournament_name,
        event_format=event_format,
    )

    # Attending set = anyone with >= APPEARANCE_MIN_ROUNDS (2) rounds OR listed in manual Tryouts bonuses.
    # Treating 1-round swing/drop appearances as DNP prevents trapping a bench auto-sub behind a 0-attendance starter.
    manual = event.get("manual_bonuses") or {}
    manual_attending: Set[str] = (
        set(manual.get("nt_selected") or ())
        | set(manual.get("eurosdc_backups") or ())
        | set(manual.get("attendees") or ())
    )
    speech_attending = {
        slug for slug, rnds in rounds_by_debater.items() if len(rnds) >= APPEARANCE_MIN_ROUNDS
    }
    attending_ids = speech_attending | manual_attending

    resolved_slots, sub_receipt = resolve_auto_subs(starters, subs, attending_ids)
    starter_receipts, raw_squad_pts, captain_dnp, captain_fallback = _score_active_lineup(
        resolved_slots=resolved_slots,
        captain_id=captain_id,
        event=event,
        debaters_by_id=debaters_by_id,
        rounds_by_debater=rounds_by_debater,
        tournament_metrics=tournament_metrics,
        tryouts_bonuses=t_bonuses,
        gold_star_ids=gold_stars,
    )
    cap_row = next((r for r in starter_receipts if r["is_captain"]), None)
    effective_captain = cap_row["debater_id"] if cap_row else captain_id

    enriched_subs = [
        {
            "debater_id": item["debater_id"],
            "display_name": str((debaters_by_id.get(item["debater_id"]) or {}).get("display_name") or item["debater_id"]),
            "status": item["status"],
        }
        for item in sub_receipt
    ]

    weighted_points = round(raw_squad_pts * event_weight, 2)
    transfer_penalty = float(transfer_summary["penalty_points"])
    final_points = round(weighted_points - transfer_penalty, 2)

    return {
        "uid": uid,
        "event_id": event_id,
        "valid_entry": True,
        "validation_errors": [],
        "roster_ids": curr_roster,
        "roster_cost": roster_check.total_cost,
        "budget": budget,
        "transfers": transfer_summary,
        "captain_id": effective_captain,
        "original_captain_id": captain_id,
        "captain_dnp": captain_dnp,
        "captain_fallback": captain_fallback,
        "starters": starter_receipts,
        "subs": enriched_subs,
        "raw_squad_points": raw_squad_pts,
        "event_weight": event_weight,
        "weighted_points": weighted_points,
        "transfer_penalty": transfer_penalty,
        "final_points": final_points,
    }


def _member_joined_before_event(joined_raw: Any, lock_at_raw: Any) -> bool:
    """Return True iff the member joined before event lock (preventing retroactive mid-split re-scoring).

    Missing timestamps (legacy league docs or unscheduled TBA events) default to eligible.
    """
    if joined_raw is None or lock_at_raw is None:
        return True
    try:
        joined_dt = parse_utc_timestamp(joined_raw)
        lock_dt = parse_utc_timestamp(lock_at_raw)
    except (ValueError, TypeError):
        return True
    return joined_dt <= lock_dt


def compile_split(
    split_id: str,
    *,
    season_config: Mapping[str, Any],
    entries: Sequence[Mapping[str, Any]],
    leagues: Mapping[str, Mapping[str, Any]],
    managers_by_uid: Mapping[str, Mapping[str, Any]],
    debaters_data: Mapping[str, Any],
    speeches_data: Mapping[str, Any],
    archive_data: Optional[Mapping[str, Any]] = None,
) -> Dict[str, Any]:
    """Compile a full split into the single auth-gated Firestore `compiled/{splitId}` snapshot.

    Compiles each private league independently so Pick'em Free Transfer rewards, banked free transfers,
    and cumulative standings stay 100% fair and isolated per league.
    """
    splits = season_config.get("splits") or {}
    split_cfg = splits.get(split_id) or {}
    raw_events = list(split_cfg.get("events") or ())

    budget = float(season_config.get("budget", DEFAULT_BUDGET))
    free_init = int(season_config.get("free_transfers_per_split", FREE_TRANSFERS_PER_SPLIT))
    extra_cost = float(season_config.get("extra_transfer_cost", EXTRA_TRANSFER_COST))
    min_tourns = int(season_config.get("min_draft_tournaments", MIN_DRAFT_TOURNAMENTS))
    tryouts_bonuses = season_config.get("tryouts_bonuses") or DEFAULT_TRYOUTS_BONUSES

    debaters_list = debaters_data.get("debaters") or []
    debaters_by_id = {
        str(d["id"]): d for d in debaters_list if isinstance(d, Mapping) and d.get("id")
    }
    price_table = build_price_table(debaters_list)
    reference_iso = debaters_data.get("generated_at")
    eligible_ids = build_eligible_set(
        debaters_list,
        min_tournaments=min_tourns,
        reference_iso=str(reference_iso) if reference_iso else None,
    )

    # Sort events chronologically (unscheduled lock_at=None events placed at the end)
    ordered_events = sorted(
        raw_events,
        key=lambda ev: (ev.get("lock_at") is None, str(ev.get("lock_at") or ""), str(ev.get("event_id") or "")),
    )
    event_order = [str(ev["event_id"]) for ev in ordered_events]

    # Compute per-event gold-star Captain restriction sets:
    # Filled AND blank WSDC gold stars block Captaincy going forward, while never retroactively
    # disqualifying managers who legally captained a rookie BEFORE/AT the Tryouts event that granted
    # them their blank gold star in the same split.
    base_gold_stars = build_gold_star_set(debaters_list)
    gold_stars_by_event: Dict[str, Set[str]] = {}
    for idx_ev, ev in enumerate(ordered_events):
        ev_id_k = str(ev["event_id"])
        ev_gold = set(base_gold_stars)
        for later_ev in ordered_events[idx_ev:]:
            if str(later_ev.get("kind") or "").lower() == "tryouts":
                later_nt = set((later_ev.get("manual_bonuses") or {}).get("nt_selected") or ())
                for slug in later_nt:
                    deb_obj = debaters_by_id.get(slug) or {}
                    if int(deb_obj.get("wsdc_count") or 0) == 0:
                        ev_gold.discard(slug)
        gold_stars_by_event[ev_id_k] = ev_gold

    # Index entries by (event_id, uid)
    entries_by_event: Dict[str, Dict[str, Mapping[str, Any]]] = defaultdict(dict)
    for ent in entries:
        ev_id = str(ent.get("event_id") or "")
        uid = str(ent.get("uid") or "")
        if ev_id and uid:
            entries_by_event[ev_id][uid] = ent

    def _mgr_name(uid: str) -> str:
        return str((managers_by_uid.get(uid) or {}).get("display_name") or uid)

    compiled_leagues: Dict[str, Dict[str, Any]] = {}

    for invite_code, league in sorted(leagues.items()):
        member_uids = sorted(set(str(u) for u in (league.get("member_uids") or ()) if u))
        member_joined_at = league.get("member_joined_at") if isinstance(league.get("member_joined_at"), Mapping) else {}
        free_balance: Dict[str, int] = {uid: free_init for uid in member_uids}
        prev_roster: Dict[str, Optional[List[str]]] = {uid: None for uid in member_uids}
        pickem_totals: Dict[str, Dict[str, int]] = {
            uid: {"correct": 0, "total": 0, "transfers_won": 0} for uid in member_uids
        }
        transfers_won_events: Dict[str, List[str]] = {uid: [] for uid in member_uids}
        receipts_by_event: Dict[str, Dict[str, Dict[str, Any]]] = {}
        pickems_by_event: Dict[str, Dict[str, Any]] = {}
        mvp_by_event: Dict[str, Optional[Dict[str, Any]]] = {}
        scored_event_ids: List[str] = []

        for ev in ordered_events:
            ev_id = str(ev["event_id"])
            ev_entries = entries_by_event.get(ev_id, {})
            ev_member_uids = [
                uid for uid in member_uids
                if _member_joined_before_event(member_joined_at.get(uid), ev.get("lock_at"))
            ]

            # 1. Grade Pick'ems first -> determine league #1 winner(s) earning +1 Free Transfer
            pickem_summary = grade_event_pickems(
                ev,
                ev_entries,
                member_uids=ev_member_uids,
            )
            pickems_by_event[ev_id] = pickem_summary

            winners = set(pickem_summary["winners"])

            for uid, p_res in pickem_summary["by_uid"].items():
                pickem_totals[uid]["correct"] += int(p_res["correct"])
                pickem_totals[uid]["total"] += int(p_res["total"])
                if uid in winners:
                    pickem_totals[uid]["transfers_won"] += 1
                    transfers_won_events[uid].append(ev_id)

            # 2. Score each league member's entry on THIS event (only members joined before lock)
            ev_receipts: Dict[str, Dict[str, Any]] = {}
            valid_count = 0
            mvp_cand: Optional[Dict[str, Any]] = None

            for uid in ev_member_uids:
                ent = ev_entries.get(uid)
                if ent is None:
                    continue

                receipt = score_manager_event(
                    ent,
                    ev,
                    debaters_by_id=debaters_by_id,
                    speeches_data=speeches_data,
                    price_table=price_table,
                    eligible_ids=eligible_ids,
                    gold_star_ids=gold_stars_by_event.get(ev_id),
                    prev_roster_ids=prev_roster[uid],
                    available_free_transfers=free_balance[uid],
                    budget=budget,
                    extra_transfer_cost=extra_cost,
                    tryouts_bonuses=tryouts_bonuses,
                )

                if receipt["valid_entry"]:
                    prev_roster[uid] = list(receipt["roster_ids"])
                    free_balance[uid] = int(receipt["transfers"]["remaining_free_transfers"])
                    valid_count += 1

                    # Track Matchday MVP (highest net manager score on this event)
                    top_st = max(
                        receipt.get("starters") or [],
                        key=lambda s: float(s.get("final_points", 0.0)),
                        default=None,
                    )
                    pts_val = float(receipt.get("final_points", 0.0))
                    if mvp_cand is None or pts_val > mvp_cand["points"] or (
                        pts_val == mvp_cand["points"] and uid < mvp_cand["uid"]
                    ):
                        mvp_cand = {
                            "uid": uid,
                            "display_name": _mgr_name(uid),
                            "points": round(pts_val, 2),
                            "top_debater_id": top_st["debater_id"] if top_st else None,
                            "top_debater_name": top_st["display_name"] if top_st else None,
                            "top_debater_points": top_st["final_points"] if top_st else 0,
                        }

                # Winning Pick'ems banks +1 Free Transfer AFTER this event's transfers
                if uid in winners:
                    free_balance[uid] += 1
                    receipt["banked_free_transfer_won"] = True
                else:
                    receipt["banked_free_transfer_won"] = False

                ev_receipts[uid] = receipt

            receipts_by_event[ev_id] = ev_receipts
            if valid_count > 0:
                scored_event_ids.append(ev_id)
                mvp_by_event[ev_id] = mvp_cand
            else:
                mvp_by_event[ev_id] = None

        # 3. Cumulative Split Standings (with rank delta vs prior scored event)
        prev_rank_map: Dict[str, int] = {}
        if len(scored_event_ids) >= 2:
            prior_ev_ids = scored_event_ids[:-1]
            prior_rows = []
            for uid in member_uids:
                p_pts = [
                    float((receipts_by_event.get(eid) or {}).get(uid, {}).get("final_points", 0.0))
                    for eid in prior_ev_ids
                ]
                prior_rows.append((round(sum(p_pts), 2), round(max(p_pts), 2) if p_pts else 0.0, uid))
            prior_rows.sort(key=lambda r: (-r[0], -r[1], r[2]))
            for r_idx, (_, _, uid) in enumerate(prior_rows, start=1):
                prev_rank_map[uid] = r_idx

        standings: List[Dict[str, Any]] = []
        for uid in member_uids:
            ev_pts = {
                ev_id: float((receipts_by_event.get(ev_id) or {}).get(uid, {}).get("final_points", 0.0))
                for ev_id in event_order
            }
            total_pts = round(sum(ev_pts.values()), 2)
            best_ev = round(max(ev_pts.values()), 2) if ev_pts else 0.0
            standings.append(
                {
                    "uid": uid,
                    "display_name": _mgr_name(uid),
                    "total_points": total_pts,
                    "best_event_points": best_ev,
                    "event_points": ev_pts,
                    "free_transfers_remaining": free_balance[uid],
                    "free_transfers_won_events": transfers_won_events[uid],
                }
            )
        standings.sort(key=lambda r: (-r["total_points"], -r["best_event_points"], r["uid"]))
        for rank, row in enumerate(standings, start=1):
            row["rank"] = rank
            row["rank_delta"] = (prev_rank_map[row["uid"]] - rank) if row["uid"] in prev_rank_map else None

        # 4. Separate Pick'em Bragging-Rights Leaderboard
        pickem_board: List[Dict[str, Any]] = []
        for uid in member_uids:
            pt = pickem_totals[uid]
            acc = round((pt["correct"] / pt["total"]) * 100.0, 1) if pt["total"] > 0 else 0.0
            pickem_board.append(
                {
                    "uid": uid,
                    "display_name": _mgr_name(uid),
                    "correct": pt["correct"],
                    "total": pt["total"],
                    "accuracy_pct": acc,
                    "transfers_won": pt["transfers_won"],
                }
            )
        pickem_board.sort(key=lambda r: (-r["correct"], -r["transfers_won"], r["uid"]))
        for rank, row in enumerate(pickem_board, start=1):
            row["rank"] = rank

        compiled_leagues[str(invite_code)] = {
            "invite_code": str(invite_code),
            "name": str(league.get("name") or ""),
            "member_count": len(member_uids),
            "standings": standings,
            "pickem_leaderboard": pickem_board,
            "pickems": pickems_by_event,
            "receipts": receipts_by_event,
            "mvp_by_event": mvp_by_event,
        }

    return {
        "version": "4.0",
        "split_id": split_id,
        "split_label": str(split_cfg.get("label") or split_id),
        "budget": budget,
        "extra_transfer_cost": extra_cost,
        "min_draft_tournaments": min_tourns,
        "event_order": event_order,
        "events": [
            {
                "event_id": str(ev["event_id"]),
                "label": str(ev.get("label") or ev.get("tournament_name") or ev["event_id"]),
                "tournament_name": str(ev.get("tournament_name") or ""),
                "format": str(ev.get("format") or "KP").upper(),
                "kind": str(ev.get("kind") or "standard"),
                "lock_at": ev.get("lock_at"),
                "unlock_at": ev.get("unlock_at"),
                "weight": float(ev.get("weight", 1.0)),
            }
            for ev in ordered_events
        ],
        "leagues": compiled_leagues,
    }
