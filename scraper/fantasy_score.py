"""Pure-Python Fantasy Debate v4.0 scoring, Pick'ems, Prize Tokens, and COI engine.

Zero live network calls. Operates strictly on static JSON datasets (`data/debaters.json`,
`data/speeches.json`, optional `scraper/archive_snapshot.json.gz`), `fantasy_season.json`,
and Firestore entry/league/manager records.
"""

from __future__ import annotations

import itertools
import math
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Collection, Dict, List, Mapping, Optional, Sequence, Set, Tuple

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
IMBALANCED_WIN_P_THRESHOLD: float = 0.05
BP_FIRST_POINTS: float = 1.5
BP_SECOND_POINTS: float = 0.75
WSDC_REPLY_WEIGHT: float = 0.5
GIANT_KILLER_TOP_N: int = 4

# Prize Tokens won via Pick'ems:
# - ASSOCIATED_EVENT_TOKENS apply automatically to the tournament in which they were earned.
# - "free_transfer" increments the manager's banked free_transfers counter by +1 (use whenever).
ASSOCIATED_EVENT_TOKENS: Tuple[str, ...] = (
    "triple_captain",
    "autopilot",
    "bench_boost",
    "double_bonus",
    "star_captain",
)
BANKABLE_TOKENS: Tuple[str, ...] = ("free_transfer",)
VALID_PRIZE_TOKENS: Tuple[str, ...] = ASSOCIATED_EVENT_TOKENS + BANKABLE_TOKENS

DEFAULT_TRYOUTS_BONUSES: Dict[str, int] = {
    "nt_selected": 20,
    "eurosdc_backups": 10,
    "attendees": 5,
}

# Base break bonuses added BEFORE Captain (2x) and event weight (WSDC 2.0x -> +8 PDO, +16 Octos, ..., +64 Champ;
# EuroSDC 1.5x -> +3 Octos, +6 Quarters, +9 Semis, +15 Finals, +18 Champ).
DEFAULT_BREAK_BONUS_TABLES: Dict[str, Dict[str, int]] = {
    "WSDC": {
        "partial_double_octos": 4,
        "octos": 8,
        "quarters": 14,
        "semis": 20,
        "finals": 26,
        "champion": 32,
    },
    "EUROSDC": {
        "octos": 2,
        "quarters": 4,
        "semis": 6,
        "finals": 10,
        "champion": 12,
    },
}


def _round_half_up(value: float) -> int:
    if value >= 0.0:
        return int(math.floor(value + 0.5))
    return -int(math.floor(-value + 0.5))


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


def _compute_per_round_z_lookup(
    event_speeches_by_debater: Mapping[str, Sequence[Sequence[Any]]],
) -> Dict[str, Dict[Tuple[Optional[str], Optional[str]], float]]:
    """Compute per-speech tournament-normalized z-scores for COI round-level neutralization."""
    sub_scores: List[float] = []
    rep_scores: List[float] = []
    for rows in event_speeches_by_debater.values():
        for r in rows:
            if r[SP_SCORE] is None:
                continue
            if r[SP_IS_REPLY]:
                rep_scores.append(float(r[SP_SCORE]))
            else:
                sub_scores.append(float(r[SP_SCORE]))

    sub_mean, sub_std = _compute_mean_std(sub_scores)
    rep_mean, rep_std = _compute_mean_std(rep_scores)

    out: Dict[str, Dict[Tuple[Optional[str], Optional[str]], float]] = {}
    for slug, rows in event_speeches_by_debater.items():
        by_key: Dict[Tuple[Optional[str], Optional[str]], List[Tuple[float, float]]] = defaultdict(list)
        for r in rows:
            if r[SP_SCORE] is None:
                continue
            is_rep = bool(r[SP_IS_REPLY])
            if is_rep:
                z = (float(r[SP_SCORE]) - rep_mean) / rep_std if rep_std > 0.0 else 0.0
                w = WSDC_REPLY_WEIGHT
            else:
                z = (float(r[SP_SCORE]) - sub_mean) / sub_std if sub_std > 0.0 else 0.0
                w = 1.0
            rk = (
                str(r[SP_ROUND_LABEL]) if r[SP_ROUND_LABEL] is not None else None,
                str(r[SP_ROOM_ID]) if r[SP_ROOM_ID] else None,
            )
            by_key[rk].append((z, w))
        out[slug] = {
            rk: sum(z * w for z, w in items) / sum(w for _, w in items)
            for rk, items in by_key.items()
            if items
        }
    return out


# ---------------------------------------------------------------------------
# Top-4 Team Reconstruction for Giant Killer (+1 / defeating a Top 4 team)
# ---------------------------------------------------------------------------


def build_top4_teams_index(
    rounds_by_debater: Mapping[str, Sequence[EventRound]],
    *,
    event_format: str,
    archive_tournament: Optional[Mapping[str, Any]] = None,
    top_n: int = GIANT_KILLER_TOP_N,
) -> Dict[str, Any]:
    """Reconstruct tournament teams and identify the Top 4 finishing teams for Giant Killer.

    Uses full-field `archive_tournament` when available (preventing greybox_only pruning from
    hiding international Top 4 teams), falling back cleanly to `rounds_by_debater` connected
    `(room_id, side)` teammate clusters.
    Returns:
      - `top4_teams`: set of team_ids in the Top 4
      - `room_side_team`: {(room_id, side_lower): team_id}
      - `top4_rooms_by_side`: {room_id: {side_lower: bool_is_top4}}
    """
    # Build unified observation rows: (speaker_key, room_id, side_lower, result, score, explicit_team)
    obs: List[Tuple[str, str, str, Optional[float], float, Optional[str]]] = []

    if archive_tournament and isinstance(archive_tournament, Mapping):
        sp_team_map: Dict[str, str] = {}
        for r in archive_tournament.get("results") or ():
            name = str(r.get("n") or "")
            sid = str(r.get("sid") or name)
            cl = str(r.get("cl") or "").strip()
            if cl:
                sp_team_map[sid] = cl
                if name:
                    sp_team_map[name] = cl

        for sp in archive_tournament.get("speeches") or ():
            rm = str(sp.get("rm") or "")
            sd = str(sp.get("sd") or "").lower()
            if not rm or not sd or sp.get("rep"):
                continue
            sid = str(sp.get("sid") or sp.get("n") or "")
            res = float(sp["res"]) if sp.get("res") is not None else None
            sc = float(sp.get("sc") or 0.0)
            # Only use explicit club/team for Tabbycat (on Greybox multiple teams share a club name)
            explicit_team = sp_team_map.get(sid) if not rm.startswith("gb:") else None
            obs.append((sid, rm, sd, res, sc, explicit_team))

    if not obs:
        for slug, rnds in rounds_by_debater.items():
            for rnd in rnds:
                if not rnd.room_id or not rnd.side:
                    continue
                obs.append(
                    (
                        slug,
                        rnd.room_id,
                        rnd.side.lower(),
                        rnd.result,
                        float(rnd.score or 0.0),
                        None,
                    )
                )

    if not obs:
        return {"top4_teams": set(), "room_side_team": {}, "top4_rooms_by_side": {}}

    # Union-Find to cluster teammates sharing (room_id, side) or identical Tabbycat team names
    parent: Dict[str, str] = {}

    def find(x: str) -> str:
        while parent.get(x, x) != x:
            parent[x] = parent.get(parent[x], parent[x])
            x = parent[x]
        return x

    def union(a: str, b: str) -> None:
        ra, rb = find(a), find(b)
        if ra != rb:
            if ra < rb:
                parent[rb] = ra
            else:
                parent[ra] = rb

    room_side_speakers: Dict[Tuple[str, str], List[str]] = defaultdict(list)
    explicit_team_speakers: Dict[str, List[str]] = defaultdict(list)

    for sp_key, rm, sd, _res, _sc, exp_team in obs:
        parent.setdefault(sp_key, sp_key)
        room_side_speakers[(rm, sd)].append(sp_key)
        if exp_team:
            explicit_team_speakers[exp_team].append(sp_key)

    for members in room_side_speakers.values():
        for m in members[1:]:
            union(members[0], m)
    for members in explicit_team_speakers.values():
        for m in members[1:]:
            union(members[0], m)

    # Aggregate team points (wins or BP points) and total speaker scores per unique (team, room_id)
    team_room_result: Dict[Tuple[str, str], float] = {}
    team_speaker_sum: Dict[str, float] = defaultdict(float)
    room_side_team: Dict[Tuple[str, str], str] = {}

    for sp_key, rm, sd, res, sc, _exp in obs:
        tid = find(sp_key)
        room_side_team[(rm, sd)] = tid
        team_speaker_sum[tid] += sc
        if res is not None:
            pts = (3.0 * res) if event_format.upper() == "BP" else res
            prev = team_room_result.get((tid, rm))
            if prev is None or pts > prev:
                team_room_result[(tid, rm)] = pts

    team_wins: Dict[str, float] = defaultdict(float)
    for (tid, _rm), pts in team_room_result.items():
        team_wins[tid] += pts

    all_teams = sorted(
        set(room_side_team.values()),
        key=lambda t: (-round(team_wins.get(t, 0.0), 4), -round(team_speaker_sum.get(t, 0.0), 4), t),
    )
    top4 = set(all_teams[:top_n])

    top4_rooms_by_side: Dict[str, Dict[str, bool]] = defaultdict(dict)
    for (rm, sd), tid in room_side_team.items():
        top4_rooms_by_side[rm][sd] = tid in top4

    return {
        "top4_teams": top4,
        "room_side_team": room_side_team,
        "top4_rooms_by_side": dict(top4_rooms_by_side),
    }


def is_giant_killer_round(
    rnd: EventRound,
    top4_index: Mapping[str, Any],
) -> bool:
    """Return True iff the debater WON this round defeating a Top 4 team at the tournament."""
    if rnd.room_id is None or rnd.side is None or rnd.result is None:
        return False
    if rnd.result < 0.99:
        return False

    sides_map = (top4_index.get("top4_rooms_by_side") or {}).get(rnd.room_id)
    if not isinstance(sides_map, Mapping):
        return False

    own_side = rnd.side.lower()
    return any(
        is_top4 for side, is_top4 in sides_map.items() if side != own_side and is_top4
    )


def is_imbalanced_win_round(
    rnd: EventRound,
    motion_balance: Mapping[str, Mapping[str, Any]],
    event_format: str,
) -> bool:
    """Return True iff the round is a win on a statistically disadvantaged side (p < 0.05)."""
    if rnd.m_idx is None or rnd.side is None or rnd.result is None:
        return False
    if rnd.result < 0.99:
        return False

    entry = motion_balance.get(str(rnd.m_idx))
    if not isinstance(entry, Mapping):
        return False

    p_val = entry.get("p")
    if not isinstance(p_val, (int, float)) or float(p_val) >= IMBALANCED_WIN_P_THRESHOLD:
        return False

    fmt_u = event_format.upper()
    entry_fmt = str(entry.get("fmt") or entry.get("format") or fmt_u).upper()
    if entry_fmt != fmt_u:
        return False

    if fmt_u == "BP":
        seat = rnd.side.upper()
        es = entry.get("es") or entry.get("expected_seats") or {}
        if isinstance(es, Mapping) and seat in es and isinstance(es[seat], (int, float)):
            return float(es[seat]) < 0.5
        seats = entry.get("seats") or {}
        if isinstance(seats, Mapping) and seat in seats:
            pair = seats[seat]
            if isinstance(pair, (list, tuple)) and len(pair) >= 2 and float(pair[1]) > 0.0:
                return (float(pair[0]) / float(pair[1])) < 1.5
        return False

    side_l = rnd.side.lower()
    if side_l not in ("prop", "opp"):
        return False
    ep = entry.get("ep") if "ep" in entry else entry.get("expected_prop")
    if isinstance(ep, (int, float)):
        return (float(ep) < 0.5) if side_l == "prop" else (float(ep) > 0.5)

    pw = entry.get("pw") if "pw" in entry else entry.get("prop_wins")
    ow = entry.get("ow") if "ow" in entry else entry.get("opp_wins")
    if isinstance(pw, (int, float)) and isinstance(ow, (int, float)):
        return (float(pw) < float(ow)) if side_l == "prop" else (float(ow) < float(pw))
    return False


def speaker_perf_points(tournament_z: Optional[float]) -> int:
    """Map tournament_z to speaker performance points (+0 / +1 / +2 / +3 / +5)."""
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
    return 5


def score_round_wins(rounds: Sequence[EventRound], event_format: str) -> Tuple[int, float]:
    """KP/WSDC: +1/win; BP: +1.5 1st / +0.75 2nd rounded half-up at tournament end."""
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
        return _round_half_up(raw), round(raw, 3)

    for rnd in rounds:
        if rnd.result is not None and rnd.result >= 0.99:
            raw += 1.0
    return int(raw), round(raw, 3)


def compute_same_event_synergy(
    active_starter_ids: Sequence[str],
    rounds_by_debater: Mapping[str, Sequence[EventRound]],
) -> Dict[str, List[str]]:
    """Find same-event synergy partners sharing (t_idx, room_id, side) among active starters (+1/tournament)."""
    room_side_members: Dict[Tuple[int, str, str], Set[str]] = defaultdict(set)
    for deb_id in active_starter_ids:
        for rnd in rounds_by_debater.get(deb_id, ()):
            if rnd.room_id and rnd.side:
                room_side_members[(rnd.t_idx, rnd.room_id, rnd.side.lower())].add(deb_id)

    partners: Dict[str, Set[str]] = {deb_id: set() for deb_id in active_starter_ids}
    for members in room_side_members.values():
        if len(members) >= 2:
            for m in members:
                partners[m].update(members - {m})

    return {deb_id: sorted(p) for deb_id, p in partners.items()}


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


def _extract_break_bonus(
    deb_id: str,
    event: Mapping[str, Any],
    break_bonus_tables: Mapping[str, Mapping[str, int]],
) -> Tuple[int, Optional[str]]:
    breaks = event.get("break_bonuses") or {}
    if not isinstance(breaks, Mapping):
        return 0, None
    tier = breaks.get(deb_id)
    if not tier:
        return 0, None
    if isinstance(tier, (int, float)):
        return int(tier), "custom"
    tier_str = str(tier).strip().lower()
    kind = str(event.get("kind") or event.get("format") or "WSDC").upper()
    table_key = "EUROSDC" if "EURO" in kind else ("WSDC" if "WSDC" in kind else kind)
    table = break_bonus_tables.get(table_key) or DEFAULT_BREAK_BONUS_TABLES.get(table_key) or {}
    return int(table.get(tier_str, 0)), tier_str if tier_str in table else None


def _apply_judge_coi_to_debater_rounds(
    deb_id: str,
    deb_rounds: Sequence[EventRound],
    coi_round_labels: Optional[Set[Optional[str]]],
    base_tournament_z: Optional[float],
    per_round_z: Mapping[Tuple[Optional[str], Optional[str]], float],
) -> Tuple[List[EventRound], Optional[float], List[str]]:
    """Neutralize judged rounds for a manager's receipt: draw (0.5) + average speaker z (0.0)."""
    if not coi_round_labels or not deb_rounds:
        return list(deb_rounds), base_tournament_z, []

    neutralize_all = None in coi_round_labels
    new_rounds: List[EventRound] = []
    neutralized_labels: List[str] = []
    round_z_terms: List[float] = []

    for rnd in deb_rounds:
        is_neut = neutralize_all or (rnd.round_label in coi_round_labels) or (rnd.room_id in coi_round_labels)
        rk = (rnd.round_label, rnd.room_id)
        if is_neut:
            neutralized_labels.append(str(rnd.round_label or rnd.room_id or "all"))
            new_rounds.append(
                EventRound(
                    t_idx=rnd.t_idx,
                    m_idx=rnd.m_idx,
                    fmt=rnd.fmt,
                    round_label=rnd.round_label,
                    side=rnd.side,
                    result=0.5,  # Neutralized to draw -> 0 wins, 0 Imbalanced, 0 Giant Killer
                    result_label="COI Neutralized (Draw)",
                    score=rnd.score,
                    room_id=rnd.room_id,
                    raw_speech_count=rnd.raw_speech_count,
                    has_reply=rnd.has_reply,
                )
            )
            round_z_terms.append(0.0)
        else:
            new_rounds.append(rnd)
            if rk in per_round_z:
                round_z_terms.append(float(per_round_z[rk]))
            elif base_tournament_z is not None:
                round_z_terms.append(float(base_tournament_z))
            else:
                round_z_terms.append(0.0)

    if not neutralized_labels:
        return list(deb_rounds), base_tournament_z, []

    eff_z = sum(round_z_terms) / float(len(round_z_terms)) if round_z_terms else 0.0
    return new_rounds, round(eff_z, 4), neutralized_labels


def _score_active_lineup(
    *,
    resolved_slots: Sequence[Mapping[str, Any]],
    captain_id: str,
    event: Mapping[str, Any],
    debaters_by_id: Mapping[str, Mapping[str, Any]],
    rounds_by_debater: Mapping[str, Sequence[EventRound]],
    tournament_metrics: Mapping[str, Mapping[str, Optional[float]]],
    per_round_z_by_debater: Mapping[str, Mapping[Tuple[Optional[str], Optional[str]], float]],
    motion_balance: Mapping[str, Mapping[str, Any]],
    top4_index: Mapping[str, Any],
    coi_by_debater: Mapping[str, Set[Optional[str]]],
    tryouts_bonuses: Mapping[str, int],
    break_bonus_tables: Mapping[str, Mapping[str, int]],
    gold_star_ids: Collection[str] = (),
    active_token: Optional[str] = None,
) -> Tuple[List[Dict[str, Any]], float, bool]:
    """Score a resolved list of active slots with itemized receipts and optional instant token."""
    event_format = str(event.get("format") or "KP").upper()
    active_ids = [str(s["debater_id"]) for s in resolved_slots if s["did_play"] and s["debater_id"]]
    synergy_map = compute_same_event_synergy(active_ids, rounds_by_debater)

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
                    "imbalanced_win": 0,
                    "giant_killer": 0,
                    "double_bonus_extra": 0,
                    "same_event_synergy": 0,
                    "synergy_partners": [],
                    "tryouts_bonus": 0,
                    "tryouts_tier": None,
                    "break_bonus": 0,
                    "break_tier": None,
                    "coi_neutralized_rounds": [],
                    "base_points": 0,
                }
            )
            continue

        raw_rounds = rounds_by_debater.get(deb_id, ())
        base_z = (tournament_metrics.get(deb_id) or {}).get("z_score")
        eff_rounds, eff_z, coi_labels = _apply_judge_coi_to_debater_rounds(
            deb_id,
            raw_rounds,
            coi_by_debater.get(deb_id),
            base_z,
            per_round_z_by_debater.get(deb_id, {}),
        )

        raw_speeches = sum(r.raw_speech_count for r in eff_rounds)
        rounds_count = len(eff_rounds)
        attendance = APPEARANCE_POINTS if rounds_count >= APPEARANCE_MIN_ROUNDS else 0
        perf = speaker_perf_points(eff_z) if rounds_count > 0 else 0
        wins_pts, wins_raw = score_round_wins(eff_rounds, event_format)
        imb_pts = sum(1 for r in eff_rounds if is_imbalanced_win_round(r, motion_balance, event_format))
        gk_pts = sum(1 for r in eff_rounds if is_giant_killer_round(r, top4_index))

        # double_bonus doubles Imbalanced Win + Giant Killer ONLY (never Same-Event Synergy!)
        double_extra = (imb_pts + gk_pts) if active_token == "double_bonus" else 0

        syn_partners = synergy_map.get(deb_id, [])
        syn_pts = 1 if syn_partners else 0

        tryouts_pts, tryouts_tier = _extract_tryouts_bonus(deb_id, event, tryouts_bonuses)
        break_pts, break_tier = _extract_break_bonus(deb_id, event, break_bonus_tables)

        base_points = (
            attendance
            + perf
            + wins_pts
            + imb_pts
            + gk_pts
            + double_extra
            + syn_pts
            + tryouts_pts
            + break_pts
        )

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
                "imbalanced_win": imb_pts,
                "giant_killer": gk_pts,
                "double_bonus_extra": double_extra,
                "same_event_synergy": syn_pts,
                "synergy_partners": syn_partners,
                "tryouts_bonus": tryouts_pts,
                "tryouts_tier": tryouts_tier,
                "break_bonus": break_pts,
                "break_tier": break_tier,
                "coi_neutralized_rounds": coi_labels,
                "base_points": base_points,
            }
        )

    # Resolve effective captain:
    # Normally WSDC gold-star debaters cannot captain; winning "star_captain" unlocks them
    # and upgrades the highest-scoring active gold-star starter to 2x Captain (when it helps).
    gold_set = set(gold_star_ids)
    effective_captain_id = captain_id if captain_id not in gold_set else ""
    if active_token == "star_captain":
        orig_item = next(
            (p for p in prelim if p["did_play"] and p["debater_id"] == effective_captain_id),
            None,
        )
        orig_pts = orig_item["base_points"] if orig_item is not None else 0
        star_candidates = [p for p in prelim if p["did_play"] and p["debater_id"] in gold_set]
        if star_candidates:
            best_star = max(star_candidates, key=lambda p: (p["base_points"], p["debater_id"]))
            if best_star["base_points"] > orig_pts:
                effective_captain_id = str(best_star["debater_id"])

    captain_dnp = not any(p["did_play"] and p["debater_id"] == effective_captain_id for p in prelim)
    raw_squad_total = 0.0
    receipts: List[Dict[str, Any]] = []

    for item in prelim:
        is_cap = bool(item["did_play"] and item["debater_id"] == effective_captain_id)
        mult = (3 if active_token == "triple_captain" else 2) if is_cap else 1
        final_pts = item["base_points"] * mult
        raw_squad_total += float(final_pts)
        receipts.append(
            {
                **item,
                "is_captain": is_cap,
                "multiplier": mult,
                "final_points": final_pts,
            }
        )

    return receipts, round(raw_squad_total, 2), captain_dnp


def grade_event_pickems(
    event: Mapping[str, Any],
    entries_by_uid: Mapping[str, Mapping[str, Any]],
    *,
    member_uids: Collection[str],
    ca_banned_uids: Collection[str] = (),
) -> Dict[str, Any]:
    """Grade manual Pick'ems for a league on one event (ZERO direct Fantasy points).

    Returns per-uid scores and the list of #1 Pick'em winner UIDs receiving `event.prize_token`
    (all tied #1 managers with >= 1 correct pick win the token; CA-banned UIDs excluded).
    """
    questions = [
        q for q in (event.get("pickems") or ())
        if isinstance(q, Mapping) and q.get("id") and q.get("correct_option") is not None
    ]
    prize_token = event.get("prize_token")
    if prize_token not in VALID_PRIZE_TOKENS:
        prize_token = None

    banned = set(ca_banned_uids)
    results_by_uid: Dict[str, Dict[str, Any]] = {}
    best_correct = 0

    for uid in sorted(set(member_uids)):
        entry = entries_by_uid.get(uid) or {}
        payload = entry.get("payload") if isinstance(entry.get("payload"), Mapping) else entry
        answers = payload.get("pickem_answers") if isinstance(payload.get("pickem_answers"), Mapping) else {}

        correct = 0
        graded_items: List[Dict[str, Any]] = []
        for q in questions:
            qid = str(q["id"])
            expected = str(q["correct_option"]).strip()
            picked = str(answers.get(qid) or "").strip()
            hit = bool(picked) and picked == expected and (uid not in banned)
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

        if uid not in banned and correct > best_correct:
            best_correct = correct

        results_by_uid[uid] = {
            "correct": correct,
            "total": len(questions),
            "ca_excluded": uid in banned,
            "items": graded_items,
            "won_token": None,
        }

    winners: List[str] = []
    if questions and prize_token and best_correct >= 1:
        winners = [
            uid
            for uid, res in sorted(results_by_uid.items())
            if not res["ca_excluded"] and res["correct"] == best_correct
        ]
        for uid in winners:
            results_by_uid[uid]["won_token"] = prize_token

    return {
        "graded_questions": len(questions),
        "prize_token": prize_token,
        "best_correct": best_correct,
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
    archive_tournament: Optional[Mapping[str, Any]] = None,
    prev_roster_ids: Optional[Sequence[str]] = None,
    available_free_transfers: int = FREE_TRANSFERS_PER_SPLIT,
    awarded_associated_token: Optional[str] = None,
    ca_banned_uids: Collection[str] = (),
    budget: float = DEFAULT_BUDGET,
    extra_transfer_cost: float = EXTRA_TRANSFER_COST,
    tryouts_bonuses: Optional[Mapping[str, int]] = None,
    break_bonus_tables: Optional[Mapping[str, Mapping[str, int]]] = None,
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
    non_ca_attested = bool(payload.get("non_ca_attested", True))

    all_banned = set(ca_banned_uids) | set(event.get("ca_banned_uids") or ())
    is_ca_banned = (uid in all_banned) or (not non_ca_attested)

    debs_list = list(debaters_by_id.values())
    prices = price_table if price_table is not None else build_price_table(debs_list)
    elig = eligible_ids if eligible_ids is not None else build_eligible_set(debs_list, min_tournaments=MIN_DRAFT_TOURNAMENTS)
    gold_stars = build_gold_star_set(debs_list)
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
    b_tables = break_bonus_tables or DEFAULT_BREAK_BONUS_TABLES

    if is_ca_banned or not roster_check.valid:
        errors = list(roster_check.errors)
        if is_ca_banned:
            errors.append("Manager is excluded under CA safeguard rules for this event.")
        return {
            "uid": uid,
            "event_id": event_id,
            "valid_entry": False,
            "ca_excluded": is_ca_banned,
            "validation_errors": errors,
            "roster_ids": starters + subs,
            "roster_cost": roster_check.total_cost,
            "budget": budget,
            "transfers": settle_transfers(0, available_free_transfers, extra_transfer_cost=extra_transfer_cost),
            "applied_token": None,
            "captain_id": captain_id,
            "captain_dnp": False,
            "starters": [],
            "subs": [],
            "raw_squad_points": 0.0,
            "event_weight": event_weight,
            "weighted_points": 0.0,
            "transfer_penalty": 0.0,
            "final_points": 0.0,
            "coi_applied": False,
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
    per_round_z = _compute_per_round_z_lookup(event_speeches)
    motion_balance = speeches_data.get("motion_balance") or {}
    top4_index = build_top4_teams_index(
        rounds_by_debater,
        event_format=event_format,
        archive_tournament=archive_tournament,
    )

    # Attending set = anyone with >=1 speech OR listed in manual Tryouts bonuses / break bonuses
    manual = event.get("manual_bonuses") or {}
    manual_attending: Set[str] = (
        set(manual.get("nt_selected") or ())
        | set(manual.get("eurosdc_backups") or ())
        | set(manual.get("attendees") or ())
        | set((event.get("break_bonuses") or {}).keys())
    )
    attending_ids = set(rounds_by_debater.keys()) | manual_attending

    # Build Judge COI map for THIS manager on THIS event
    coi_by_debater: Dict[str, Set[Optional[str]]] = defaultdict(set)
    for item in event.get("coi_judged_rounds") or ():
        if not isinstance(item, Mapping):
            continue
        if str(item.get("uid") or "") == uid and item.get("debater_id"):
            rl = item.get("round_label")
            coi_by_debater[str(item["debater_id"])].add(str(rl) if rl else None)

    active_token = awarded_associated_token if awarded_associated_token in ASSOCIATED_EVENT_TOKENS else None

    if active_token == "bench_boost":
        # All 5 roster members score!
        resolved_slots = [
            {"debater_id": d, "subbed_in_for": None, "did_play": d in attending_ids}
            for d in curr_roster
        ]
        sub_receipt = [
            {"debater_id": d, "status": "bench_boost" if d in attending_ids else "dnp"}
            for d in subs
        ]
        starter_receipts, raw_squad_pts, captain_dnp = _score_active_lineup(
            resolved_slots=resolved_slots,
            captain_id=captain_id,
            event=event,
            debaters_by_id=debaters_by_id,
            rounds_by_debater=rounds_by_debater,
            tournament_metrics=tournament_metrics,
            per_round_z_by_debater=per_round_z,
            motion_balance=motion_balance,
            top4_index=top4_index,
            coi_by_debater=coi_by_debater,
            tryouts_bonuses=t_bonuses,
            break_bonus_tables=b_tables,
            gold_star_ids=gold_stars,
            active_token="bench_boost",
        )
        effective_captain = captain_id
    elif active_token == "autopilot":
        # Evaluate all valid (3 starters, 1 non-gold-star captain) combinations and take the optimal one!
        best_result = None
        for comb in itertools.combinations(curr_roster, 3):
            comb_list = list(comb)
            rem_subs = [d for d in curr_roster if d not in comb]
            slots_try, subs_try = resolve_auto_subs(comb_list, rem_subs, attending_ids)
            eligible_caps = [d for d in comb_list if d not in gold_stars]
            if not eligible_caps:
                continue
            for cap_try in eligible_caps:
                recs_try, raw_try, cap_dnp_try = _score_active_lineup(
                    resolved_slots=slots_try,
                    captain_id=cap_try,
                    event=event,
                    debaters_by_id=debaters_by_id,
                    rounds_by_debater=rounds_by_debater,
                    tournament_metrics=tournament_metrics,
                    per_round_z_by_debater=per_round_z,
                    motion_balance=motion_balance,
                    top4_index=top4_index,
                    coi_by_debater=coi_by_debater,
                    tryouts_bonuses=t_bonuses,
                    break_bonus_tables=b_tables,
                    gold_star_ids=gold_stars,
                    active_token=None,
                )
                sort_key = (raw_try, tuple(comb_list), cap_try)
                if best_result is None or sort_key > best_result[0]:
                    best_result = (sort_key, recs_try, raw_try, cap_dnp_try, subs_try, cap_try)
        assert best_result is not None
        _, starter_receipts, raw_squad_pts, captain_dnp, sub_receipt, effective_captain = best_result
    else:
        resolved_slots, sub_receipt = resolve_auto_subs(starters, subs, attending_ids)
        starter_receipts, raw_squad_pts, captain_dnp = _score_active_lineup(
            resolved_slots=resolved_slots,
            captain_id=captain_id,
            event=event,
            debaters_by_id=debaters_by_id,
            rounds_by_debater=rounds_by_debater,
            tournament_metrics=tournament_metrics,
            per_round_z_by_debater=per_round_z,
            motion_balance=motion_balance,
            top4_index=top4_index,
            coi_by_debater=coi_by_debater,
            tryouts_bonuses=t_bonuses,
            break_bonus_tables=b_tables,
            gold_star_ids=gold_stars,
            active_token=active_token,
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
    coi_applied = any(bool(s["coi_neutralized_rounds"]) for s in starter_receipts)

    return {
        "uid": uid,
        "event_id": event_id,
        "valid_entry": True,
        "ca_excluded": False,
        "validation_errors": [],
        "roster_ids": curr_roster,
        "roster_cost": roster_check.total_cost,
        "budget": budget,
        "transfers": transfer_summary,
        "applied_token": active_token,
        "captain_id": effective_captain,
        "original_captain_id": captain_id,
        "captain_dnp": captain_dnp,
        "starters": starter_receipts,
        "subs": enriched_subs,
        "raw_squad_points": raw_squad_pts,
        "event_weight": event_weight,
        "weighted_points": weighted_points,
        "transfer_penalty": transfer_penalty,
        "final_points": final_points,
        "coi_applied": coi_applied,
    }


def _find_archive_tournament(
    archive_data: Optional[Mapping[str, Any]],
    tournament_name: str,
    event_format: str,
) -> Optional[Mapping[str, Any]]:
    if not archive_data or not isinstance(archive_data, Mapping):
        return None
    fmt_u = event_format.upper()
    for bucket_key in ("greybox_tournaments", "tabbycat_tournaments"):
        bucket = archive_data.get(bucket_key)
        if not isinstance(bucket, Mapping):
            continue
        for t_obj in bucket.values():
            if (
                isinstance(t_obj, Mapping)
                and t_obj.get("name") == tournament_name
                and str(t_obj.get("format") or "").upper() == fmt_u
            ):
                return t_obj
    return None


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

    Compiles each private league independently so Pick'em Prize Tokens, banked free transfers,
    and cumulative standings stay 100% fair and isolated per league.
    """
    splits = season_config.get("splits") or {}
    split_cfg = splits.get(split_id) or {}
    raw_events = list(split_cfg.get("events") or ())

    budget = float(season_config.get("budget", DEFAULT_BUDGET))
    free_init = int(season_config.get("free_transfers_per_split", FREE_TRANSFERS_PER_SPLIT))
    extra_cost = float(season_config.get("extra_transfer_cost", EXTRA_TRANSFER_COST))
    min_tourns = int(season_config.get("min_draft_tournaments", MIN_DRAFT_TOURNAMENTS))
    global_ca_bans = set(season_config.get("ca_banned_uids") or ())
    tryouts_bonuses = season_config.get("tryouts_bonuses") or DEFAULT_TRYOUTS_BONUSES
    break_tables = season_config.get("break_bonus_tables") or DEFAULT_BREAK_BONUS_TABLES

    debaters_list = debaters_data.get("debaters") or []
    debaters_by_id = {
        str(d["id"]): d for d in debaters_list if isinstance(d, Mapping) and d.get("id")
    }
    price_table = build_price_table(debaters_list)
    eligible_ids = build_eligible_set(debaters_list, min_tournaments=min_tourns)

    # Sort events chronologically (unscheduled lock_at=None events placed at the end)
    ordered_events = sorted(
        raw_events,
        key=lambda ev: (ev.get("lock_at") is None, str(ev.get("lock_at") or ""), str(ev.get("event_id") or "")),
    )
    event_order = [str(ev["event_id"]) for ev in ordered_events]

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
        free_balance: Dict[str, int] = {uid: free_init for uid in member_uids}
        prev_roster: Dict[str, Optional[List[str]]] = {uid: None for uid in member_uids}
        pickem_totals: Dict[str, Dict[str, int]] = {
            uid: {"correct": 0, "total": 0, "tokens_won": 0} for uid in member_uids
        }
        tokens_history: Dict[str, List[Dict[str, str]]] = {uid: [] for uid in member_uids}
        receipts_by_event: Dict[str, Dict[str, Dict[str, Any]]] = {}
        pickems_by_event: Dict[str, Dict[str, Any]] = {}

        for ev in ordered_events:
            ev_id = str(ev["event_id"])
            ev_entries = entries_by_event.get(ev_id, {})
            ev_ca_bans = global_ca_bans | set(ev.get("ca_banned_uids") or ())
            arc_t = _find_archive_tournament(
                archive_data,
                str(ev.get("tournament_name") or ""),
                str(ev.get("format") or "KP"),
            )

            # 1. Grade Pick'ems first -> determine league Prize Token winner(s) for THIS event
            pickem_summary = grade_event_pickems(
                ev,
                ev_entries,
                member_uids=member_uids,
                ca_banned_uids=ev_ca_bans,
            )
            pickems_by_event[ev_id] = pickem_summary

            prize_token = pickem_summary["prize_token"]
            winners = set(pickem_summary["winners"])

            for uid, p_res in pickem_summary["by_uid"].items():
                pickem_totals[uid]["correct"] += int(p_res["correct"])
                pickem_totals[uid]["total"] += int(p_res["total"])
                if uid in winners and prize_token:
                    pickem_totals[uid]["tokens_won"] += 1
                    tokens_history[uid].append({"event_id": ev_id, "token": prize_token})

            # 2. Score each league member's entry on THIS event
            ev_receipts: Dict[str, Dict[str, Any]] = {}
            for uid in member_uids:
                ent = ev_entries.get(uid)
                if ent is None:
                    continue

                # Associated-event instant tokens apply right now to THIS event!
                inst_token = (
                    prize_token
                    if (uid in winners and prize_token in ASSOCIATED_EVENT_TOKENS)
                    else None
                )

                receipt = score_manager_event(
                    ent,
                    ev,
                    debaters_by_id=debaters_by_id,
                    speeches_data=speeches_data,
                    price_table=price_table,
                    eligible_ids=eligible_ids,
                    archive_tournament=arc_t,
                    prev_roster_ids=prev_roster[uid],
                    available_free_transfers=free_balance[uid],
                    awarded_associated_token=inst_token,
                    ca_banned_uids=ev_ca_bans,
                    budget=budget,
                    extra_transfer_cost=extra_cost,
                    tryouts_bonuses=tryouts_bonuses,
                    break_bonus_tables=break_tables,
                )

                if receipt["valid_entry"]:
                    prev_roster[uid] = list(receipt["roster_ids"])
                    free_balance[uid] = int(receipt["transfers"]["remaining_free_transfers"])

                # Bankable free_transfer won on this event increments counter AFTER this event's transfers
                if uid in winners and prize_token == "free_transfer":
                    free_balance[uid] += 1
                    receipt["banked_free_transfer_won"] = True
                else:
                    receipt["banked_free_transfer_won"] = False

                ev_receipts[uid] = receipt

            receipts_by_event[ev_id] = ev_receipts

        # 3. Cumulative Split Standings (no H2H)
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
                    "tokens_history": tokens_history[uid],
                    "ca_banned": uid in global_ca_bans,
                }
            )
        standings.sort(key=lambda r: (-r["total_points"], -r["best_event_points"], r["uid"]))
        for rank, row in enumerate(standings, start=1):
            row["rank"] = rank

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
                    "tokens_won": pt["tokens_won"],
                }
            )
        pickem_board.sort(key=lambda r: (-r["correct"], -r["tokens_won"], r["uid"]))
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
                "prize_token": ev.get("prize_token"),
            }
            for ev in ordered_events
        ],
        "leagues": compiled_leagues,
    }
