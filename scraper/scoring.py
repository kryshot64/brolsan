"""Scale-aware per-tournament z-scores, 4 FIFA ratings, and Empirical Bayes topic suits."""

from __future__ import annotations

import math
import re
from collections import defaultdict
from dataclasses import dataclass
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from scraper.models import SpeakerTournamentResult, SpeechRecord, TournamentData, VALID_FORMATS

_YEAR_RE = re.compile(r"(19\d{2}|20\d{2})")

SHRINKAGE_PRIOR: float = 5.0
RATING_BASE: float = 74.0
RATING_SCALE: float = 13.0
RATING_FLOOR: int = 40
WSDC_REPLY_WEIGHT: float = 0.5

# Per-format exponential recency weighting (relative to each debater's own latest year in that format)
RECENCY_DECAY_PER_YEAR: float = 0.60
RECENCY_WEIGHT_FLOOR: float = 0.15

# Special championship weighting & field-strength prestige offsets
WSDC_EVENT_WEIGHT_MULT: float = 5.0
EUROSDC_EVENT_WEIGHT_MULT: float = 3.0
WSDC_EVENT_Z_BOOST: float = 1.10
EUROSDC_EVENT_Z_BOOST: float = 0.65

# Format versatility edge & championship star bonuses (allow breaking 100 like FIFA icons)
MULTI_FORMAT_BONUS: Dict[int, float] = {1: 0.0, 2: 2.5, 3: 5.5}
FORMAT_VERSATILITY_FULL_SPEECHES: float = 10.0
WSDC_STAR_BONUS: float = 3.0
EUROSDC_STAR_BONUS: float = 1.5

# Progressive inactivity regression starting immediately after the current year (2025 dropoff);
# bypassed completely by the GOAT mechanic for WSDC gold-starred debaters (wsdc_count >= 1).
INACTIVITY_GRACE_YEARS: int = 0
INACTIVITY_LINEAR_PER_YEAR: float = 3.5
INACTIVITY_QUAD_PER_YEAR: float = 0.25
INACTIVITY_MAX_PENALTY: float = 16.0

# Topic strong/weak suits constants (calibrated for v2.0 within-tournament convex-blend deltas)
MIN_TOPIC_SPEECHES: int = 3
MIN_TOPIC_EFFECTIVE_WEIGHT: float = 2.0
TOPIC_SHRINKAGE_PRIOR: float = 3.0
STRONG_SUIT_THRESHOLD: float = 0.06
WEAK_SUIT_THRESHOLD: float = -0.06
PRIMARY_TOPIC_WEIGHT: float = 1.0
SECONDARY_TOPIC_WEIGHT: float = 0.5
OTHER_TOPIC: str = "Other"

# Consistency scores (40-99 FIFA-style scale; never affects overall/format ratings or shield)
CONSISTENCY_FLOOR: int = 40
CONSISTENCY_CEIL: int = 99
MIN_TOPIC_CONSISTENCY_TOPICS: int = 3
TOPIC_CONSISTENCY_BASE: float = 75.0
TOPIC_CONSISTENCY_SLOPE: float = 38.0
TOPIC_CONSISTENCY_PRIOR_STD: float = 0.088
TOPIC_CONSISTENCY_PRIOR_LOG_SD: float = 0.65
TOPIC_CONSISTENCY_PRIOR_WEIGHT: float = 15.0
TOPIC_CONSISTENCY_WITHIN_VAR: float = 0.3389
TOPIC_CONSISTENCY_WITHIN_PRIOR_DF: float = 15.0
_TOPIC_CONSISTENCY_TAU_GRID: Tuple[float, ...] = tuple(
    0.02 * ((0.45 / 0.02) ** (i / 39.0)) for i in range(40)
)
MIN_RESULT_CONSISTENCY_TOURNAMENTS: int = 2
MIN_RESULT_CONSISTENCY_DF: int = 4
RESULT_CONSISTENCY_BASE: float = 74.0
RESULT_CONSISTENCY_SLOPE: float = 54.0
RESULT_CONSISTENCY_PRIOR_STD: float = 0.69
RESULT_CONSISTENCY_PRIOR_DF: float = 5.0
TOURN_CONSISTENCY_PRIOR_DF: float = 1.5
# Empirical per-format/regime within-tournament RMS std baselines (panel-size & reply-collapse normalization)
RESULT_CONSISTENCY_FORMAT_STD: Dict[str, float] = {
    "KP": 0.747,
    "BP": 0.686,
    "WSDC": 0.610,
}
RESULT_CONSISTENCY_WSDC_COLLAPSED_STD: float = 0.520

# Phase B: Full-field round_z, motion-balance statistics, and strict convex topic blend
MIN_ROUND_SPEECHES: int = 6
MIN_FULL_FIELD_BUCKET_REF: int = 12
OUTROUND_BUCKET_RATIO: float = 0.50
_OUTROUND_LABEL_RE = re.compile(
    r"(?:^|[\s_\-/:(])("
    r"grand\s*final|final|finals|semi(?:[\s\-]*final)?s?|quarter(?:[\s\-]*final)?s?|"
    r"octo(?:[\s\-]*final)?s?|double[\s\-]*octo(?:[\s\-]*final)?s?|"
    r"break|elim(?:ination)?|play[\s\-]*off|gf|sf|qf|of|"
    r"fin[aá]le|semifin[aá]le|[cč]tvrtfin[aá]le|osmifin[aá]le"
    r")(?:$|[\s_\-/:)\d])",
    re.IGNORECASE,
)
MIN_BALANCE_LOO_ROOMS: int = 6
EXACT_BINOMIAL_MAX_N: int = 30
CHI2_CRIT_DF1: float = 3.841
BP_SEAT_NULL_VAR: float = 1.25  # exact uniform null variance of raw BP seat points {0, 1, 2, 3}
WIN_SURPRISE_STD_2TEAM: float = 0.50
WIN_SURPRISE_STD_BP: float = 0.373
TOPIC_SPEAK_MIX_LAMBDA: float = 0.65
BP_SEATS: Tuple[str, ...] = ("OG", "OO", "CG", "CO")


def compute_mean_std(values: Sequence[float]) -> Tuple[float, float]:
    """Compute population mean and standard deviation for a sequence of floats."""
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    mean = sum(values) / n
    variance = sum((v - mean) ** 2 for v in values) / n
    return mean, math.sqrt(variance)


def compute_tournament_z_scores(
    tournament: TournamentData,
    *,
    speech_fallback_mean_std: Optional[Tuple[float, float]] = None,
) -> None:
    """Populate scale-aware z-scores in-place for all speakers in a tournament.

    - KP (50-100) and BP (50-100): z-scored on that tournament's speaker averages.
    - WSDC: substantive speeches (60-80) and reply speeches (30-40) are z-scored
      separately on their own tournament distributions, then combined using
      weight 1.0 per substantive speech and 0.5 per reply speech.
    """
    sub_results = [r for r in tournament.results if r.speeches > 0]
    sub_scores = [r.avg_score for r in sub_results]
    sub_mean, sub_std = compute_mean_std(sub_scores)

    for r in tournament.results:
        if r.special_event is None and tournament.special_event is not None:
            r.special_event = tournament.special_event
        if r.speeches > 0 and len(sub_results) >= 2 and sub_std > 0.0:
            r.substantive_z_score = (r.avg_score - sub_mean) / sub_std
        elif r.speeches > 0:
            r.substantive_z_score = 0.0
        else:
            r.substantive_z_score = None

    if tournament.format == "WSDC":
        rep_results = [
            r
            for r in tournament.results
            if r.reply_speeches > 0 and r.reply_avg_score is not None
        ]
        rep_scores = [float(r.reply_avg_score) for r in rep_results if r.reply_avg_score is not None]
        rep_mean, rep_std = compute_mean_std(rep_scores)

        for r in tournament.results:
            if r.reply_speeches > 0 and r.reply_avg_score is not None:
                if len(rep_results) >= 2 and rep_std > 0.0:
                    r.reply_z_score = (r.reply_avg_score - rep_mean) / rep_std
                else:
                    r.reply_z_score = 0.0
            else:
                r.reply_z_score = None

            w_sub = float(r.speeches) if r.substantive_z_score is not None else 0.0
            w_rep = (
                WSDC_REPLY_WEIGHT * float(r.reply_speeches)
                if r.reply_z_score is not None
                else 0.0
            )
            total_w = w_sub + w_rep
            if total_w > 0.0:
                weighted_z = (
                    (w_sub * (r.substantive_z_score or 0.0))
                    + (w_rep * (r.reply_z_score or 0.0))
                )
                r.z_score = weighted_z / total_w
            else:
                r.z_score = 0.0
    else:
        for r in tournament.results:
            r.reply_z_score = None
            r.z_score = r.substantive_z_score if r.substantive_z_score is not None else 0.0

    # Also compute speech-level tournament-normalized z-scores and round-normalized z-scores
    compute_tournament_speech_z_scores(tournament, fallback_mean_std=speech_fallback_mean_std)
    compute_tournament_round_z_scores(tournament)


def compute_tournament_speech_z_scores(
    tournament: TournamentData,
    *,
    fallback_mean_std: Optional[Tuple[float, float]] = None,
) -> None:
    """Populate tournament-normalized speech_z in-place for individual scored speeches.

    Substantive (or KP/BP) speeches and WSDC reply speeches (30-40 scale) are normalized
    strictly against their own per-tournament speech distributions. Unscored speeches
    (score is None, e.g. unscored klubovky) remain speech_z=None, round_z=None.
    """
    if not tournament.speeches:
        return

    for s in tournament.speeches:
        if s.score is None:
            s.speech_z = None
            s.round_z = None

    sub_speeches = [s for s in tournament.speeches if not s.is_reply and s.score is not None]
    rep_speeches = [s for s in tournament.speeches if s.is_reply and s.score is not None]

    for group in (sub_speeches, rep_speeches):
        if not group:
            continue
        if (
            tournament.is_klubovka_bucket
            and len(group) < MIN_FULL_FIELD_BUCKET_REF
            and fallback_mean_std is not None
            and fallback_mean_std[1] > 0.0
        ):
            mean, std = fallback_mean_std
            for s in group:
                s.speech_z = (float(s.score) - mean) / std
            continue
        scores = [float(s.score) for s in group]
        mean, std = compute_mean_std(scores)
        for s in group:
            if len(group) >= 2 and std > 0.0:
                s.speech_z = (float(s.score) - mean) / std
            else:
                s.speech_z = 0.0


def _is_outround_label(round_label: Optional[str]) -> bool:
    """Return True if a round label explicitly denotes an elimination / break outround."""
    if not round_label:
        return False
    return bool(_OUTROUND_LABEL_RE.search(str(round_label).strip()))


def compute_tournament_round_z_scores(
    tournament: TournamentData,
    *,
    min_round_speeches: int = MIN_ROUND_SPEECHES,
) -> None:
    """Populate full-field round-normalized round_z in-place before any greybox_only pruning.

    - Substantive and WSDC reply (30-40 scale) speeches are always bucketed separately.
    - Unscored speeches (score is None) remain round_z=None and never enter round buckets.
    - Tabbycat groups by (round_label, is_reply) (falling back to motion_id if round_label is empty).
    - Greybox groups by (motion_id, is_reply) within the tournament (falling back to round_label if unlinked).
    - Outrounds (explicit elimination labels OR partial-field buckets < 50% of the tournament's full-field
      round size when max bucket size >= 12) are NEVER re-centered to mean=0; they fall back cleanly to
      full-field tournament speech_z so finalists are not penalized by top-truncation.
    - Buckets with fewer than min_round_speeches (default 6) or round_std == 0 also fall back to speech_z.
    """
    if not tournament.speeches:
        return

    buckets: Dict[Tuple[str, str, bool], List[SpeechRecord]] = defaultdict(list)
    unbucketed: List[SpeechRecord] = []
    is_greybox = tournament.source == "greybox"
    is_kb_bucket = bool(tournament.is_klubovka_bucket)

    for s in tournament.speeches:
        if s.score is None:
            s.round_z = None
            continue
        is_rep = bool(s.is_reply)
        if is_greybox:
            if s.motion_id:
                buckets[("m", s.motion_id, is_rep)].append(s)
            elif s.round_label:
                buckets[("rl", s.round_label, is_rep)].append(s)
            else:
                unbucketed.append(s)
        else:
            if s.round_label:
                buckets[("rl", s.round_label, is_rep)].append(s)
            elif s.motion_id:
                buckets[("m", s.motion_id, is_rep)].append(s)
            else:
                unbucketed.append(s)

    for s in unbucketed:
        s.round_z = s.speech_z

    # Reference full-field bucket size per (is_reply) stratum to detect partial-field elimination buckets
    max_bucket_by_reply: Dict[bool, int] = defaultdict(int)
    for (_kind, _key, is_rep), group in buckets.items():
        if len(group) > max_bucket_by_reply[is_rep]:
            max_bucket_by_reply[is_rep] = len(group)

    for (kind, key, is_rep), group in buckets.items():
        ref_size = max_bucket_by_reply[is_rep]
        is_explicit_outround = (
            (kind == "rl" and _is_outround_label(key))
            or any(_is_outround_label(s.round_label) for s in group)
        )
        is_partial_field = (
            not is_kb_bucket
            and ref_size >= MIN_FULL_FIELD_BUCKET_REF
            and len(group) < OUTROUND_BUCKET_RATIO * float(ref_size)
        )
        if not is_explicit_outround and not is_partial_field and len(group) >= min_round_speeches:
            mean, std = compute_mean_std([float(s.score) for s in group])
            if std > 0.0:
                for s in group:
                    s.round_z = (float(s.score) - mean) / std
                continue
        for s in group:
            s.round_z = s.speech_z


def exact_two_sided_binomial_p(k_wins: float, n_rooms: float) -> float:
    """Exact two-sided binomial p-value against p0 = 0.5 using stdlib math.comb (for small N <= 30)."""
    if n_rooms <= 0.0:
        return 1.0
    n_int = int(round(n_rooms))
    if n_int <= 0:
        return 1.0
    other_wins = n_rooms - k_wins
    if abs(k_wins - other_wins) < 1e-9:
        return 1.0
    min_side = max(0.0, min(k_wins, other_wins))
    # Half-away-from-zero rounding on the smaller tail count stays symmetric on half-point draws
    k_int = int(math.floor(min_side + 0.5))
    if 2 * k_int >= n_int:
        return 1.0
    tail = sum(math.comb(n_int, i) for i in range(k_int + 1))
    return min(1.0, (2.0 * tail) / float(1 << n_int))


def compute_2team_chi2(prop_wins: float, opp_wins: float) -> float:
    """Pearson chi-square (df=1) against 50/50 split for 2-team formats (KP / WSDC)."""
    n = prop_wins + opp_wins
    if n <= 0.0:
        return 0.0
    return ((prop_wins - opp_wins) ** 2) / n


def chi2_df1_p_value(
    chi2: float,
    *,
    n_rooms: Optional[float] = None,
    prop_wins: Optional[float] = None,
) -> float:
    """Exact two-sided binomial p-value for N <= 30; asymptotic erfc(sqrt(chi2/2)) for N > 30."""
    if n_rooms is not None and prop_wins is not None and n_rooms <= EXACT_BINOMIAL_MAX_N:
        return exact_two_sided_binomial_p(prop_wins, n_rooms)
    if chi2 <= 0.0:
        return 1.0
    return min(1.0, max(0.0, math.erfc(math.sqrt(chi2 / 2.0))))


def compute_bp_seat_chi2(seat_raw_total: float, seat_count: float) -> float:
    """Exact 1-df chi-square for a single BP seat against uniform null E[pts]=1.5, Var[pts]=1.25."""
    if seat_count <= 0.0:
        return 0.0
    diff = float(seat_raw_total) - 1.5 * float(seat_count)
    return (diff * diff) / (BP_SEAT_NULL_VAR * float(seat_count))


def compute_bp_friedman_q(
    seat_raw_totals: Mapping[str, float],
    n_rooms: float,
    *,
    seat_counts: Optional[Mapping[str, float]] = None,
) -> float:
    """Exact Friedman Q statistic (df=3) on raw BP seat points (3, 2, 1, 0) summing to 6 per room.

    When per-seat counts `seat_counts` are provided (handling incomplete rooms where some seats were
    absent/unmatched), evaluates 0.75 * sum((O_s - 1.5 * c_s)^2 / (1.25 * c_s)), which reduces
    identically to (3 / (5N)) * sum((O_s - 1.5N)^2) whenever all c_s == N while preventing missing
    seats from creating artificial motion skew.
    """
    if seat_counts is not None:
        total = 0.0
        for seat in BP_SEATS:
            cnt = float(seat_counts.get(seat, 0.0))
            if cnt > 0.0:
                total += compute_bp_seat_chi2(float(seat_raw_totals.get(seat, 0.0)), cnt)
        return 0.75 * total

    if n_rooms <= 0.0:
        return 0.0
    expected = 1.5 * n_rooms
    ss = sum((float(seat_raw_totals.get(seat, 0.0)) - expected) ** 2 for seat in BP_SEATS)
    return (3.0 / (5.0 * n_rooms)) * ss


def chi2_df3_p_value(q_stat: float) -> float:
    """Exact closed-form asymptotic chi2_3 p-value: erfc(sqrt(Q/2)) + sqrt(2Q/pi) * exp(-Q/2)."""
    if q_stat <= 0.0:
        return 1.0
    p = math.erfc(math.sqrt(q_stat / 2.0)) + math.sqrt((2.0 * q_stat) / math.pi) * math.exp(-q_stat / 2.0)
    return min(1.0, max(0.0, p))


def aggregate_motion_balance(
    tournaments: Sequence[TournamentData],
) -> Dict[Tuple[str, str], Dict[str, Any]]:
    """Aggregate global full-field motion balance per (motion_hash, format) across all tournaments."""
    acc: Dict[Tuple[str, str], Dict[str, Any]] = {}

    for t in tournaments:
        for m_hash, entry in (t.motion_balance or {}).items():
            if not isinstance(entry, Mapping):
                continue
            fmt = str(entry.get("format") or t.format or "KP").upper()
            rooms = int(entry.get("rooms") or 0)
            if rooms <= 0:
                continue
            key = (str(m_hash), fmt)
            if fmt == "BP" or "seats" in entry:
                bucket = acc.setdefault(
                    key,
                    {
                        "format": "BP",
                        "rooms": 0,
                        "seats": {seat: [0.0, 0] for seat in BP_SEATS},
                    },
                )
                bucket["rooms"] += rooms
                raw_seats = entry.get("seats") or {}
                for seat in BP_SEATS:
                    vals = raw_seats.get(seat)
                    if isinstance(vals, (list, tuple)) and len(vals) >= 2:
                        bucket["seats"][seat][0] += float(vals[0])
                        bucket["seats"][seat][1] += int(vals[1])
            else:
                bucket = acc.setdefault(
                    key,
                    {
                        "format": fmt,
                        "rooms": 0,
                        "prop_wins": 0.0,
                        "opp_wins": 0.0,
                    },
                )
                bucket["rooms"] += rooms
                bucket["prop_wins"] += float(entry.get("prop_wins") or 0.0)
                bucket["opp_wins"] += float(entry.get("opp_wins") or 0.0)

    out: Dict[Tuple[str, str], Dict[str, Any]] = {}
    for key, bucket in sorted(acc.items()):
        fmt = bucket["format"]
        rooms = int(bucket["rooms"])
        if fmt == "BP":
            seats = bucket["seats"]
            seat_raw_totals = {seat: float(seats[seat][0]) for seat in BP_SEATS}
            seat_counts_map = {seat: float(seats[seat][1]) for seat in BP_SEATS}
            q_stat = compute_bp_friedman_q(
                seat_raw_totals,
                float(rooms),
                seat_counts=seat_counts_map,
            )
            p_val = chi2_df3_p_value(q_stat)
            expected_seats: Dict[str, float] = {}
            for seat in BP_SEATS:
                raw_sum, cnt = float(seats[seat][0]), int(seats[seat][1])
                if rooms < MIN_BALANCE_LOO_ROOMS or cnt < MIN_BALANCE_LOO_ROOMS:
                    expected_seats[seat] = 0.5
                else:
                    chi2_s = compute_bp_seat_chi2(raw_sum, float(cnt))
                    w_s = (chi2_s / (chi2_s + CHI2_CRIT_DF1)) if chi2_s > 0.0 else 0.0
                    r_bar = max(0.0, min(1.0, (raw_sum / float(cnt)) / 3.0))
                    expected_seats[seat] = 0.5 + w_s * (r_bar - 0.5)
            out[key] = {
                "format": "BP",
                "rooms": rooms,
                "seats": {
                    seat: [round(float(seats[seat][0]), 3), int(seats[seat][1])]
                    for seat in BP_SEATS
                },
                "q": q_stat,
                "p": p_val,
                "expected_seats": expected_seats,
            }
        else:
            pw = float(bucket["prop_wins"])
            ow = float(bucket["opp_wins"])
            n_eff = pw + ow if (pw + ow) > 0.0 else float(rooms)
            chi2 = compute_2team_chi2(pw, ow)
            p_val = chi2_df1_p_value(chi2, n_rooms=n_eff, prop_wins=pw)
            if n_eff < MIN_BALANCE_LOO_ROOMS or n_eff <= 0.0:
                ep = 0.5
            else:
                w = (chi2 / (chi2 + CHI2_CRIT_DF1)) if chi2 > 0.0 else 0.0
                ep = 0.5 + w * ((pw / n_eff) - 0.5)
            out[key] = {
                "format": fmt,
                "rooms": rooms,
                "prop_wins": round(pw, 3),
                "opp_wins": round(ow, 3),
                "chi2": chi2,
                "p": p_val,
                "expected_prop": ep,
            }
    return out


def compute_loo_expected_rate(
    balance_entry: Optional[Mapping[str, Any]],
    *,
    fmt: str,
    side: str,
    result: float,
    min_loo_rooms: int = MIN_BALANCE_LOO_ROOMS,
) -> float:
    """Compute leave-one-room-out (LOO) shrunk expected side/seat rate for room r.

    Subtracts room r's own outcome before computing chi2_LOO (KP/WSDC) or Friedman Q_LOO (BP)
    to eliminate self-contamination; falls back to 0.50 whenever remaining rooms N' < min_loo_rooms (6).
    """
    if not balance_entry or not side:
        return 0.5

    fmt_u = fmt.upper()
    if fmt_u == "BP":
        side_u = side.upper()
        if side_u not in BP_SEATS:
            return 0.5
        rooms = float(balance_entry.get("rooms") or 0)
        seats = balance_entry.get("seats") or {}
        seat_pair = seats.get(side_u)
        if not isinstance(seat_pair, (list, tuple)) or len(seat_pair) < 2:
            return 0.5
        orig_raw = float(seat_pair[0])
        seat_cnt = float(seat_pair[1])
        n_rem = rooms - 1.0
        c_rem = seat_cnt - 1.0
        if n_rem < float(min_loo_rooms) or c_rem < float(min_loo_rooms):
            return 0.5

        # Exact per-seat LOO: subtract only room r's own points on seat s, then apply seat s's own
        # 1-df chi2 significance gate (zero other-seat leakage, zero omnibus cross-contamination,
        # and exact handling of incomplete seat counts).
        raw_pts_r = max(0.0, min(3.0, 3.0 * float(result)))
        rem_raw_s = max(0.0, orig_raw - raw_pts_r)
        chi2_s_loo = compute_bp_seat_chi2(rem_raw_s, c_rem)
        w_s = (chi2_s_loo / (chi2_s_loo + CHI2_CRIT_DF1)) if chi2_s_loo > 0.0 else 0.0
        mean_raw_s = rem_raw_s / c_rem
        r_bar_s = max(0.0, min(1.0, mean_raw_s / 3.0))
        return 0.5 + w_s * (r_bar_s - 0.5)

    side_l = side.lower()
    if side_l not in ("prop", "opp"):
        return 0.5
    o_prop = float(balance_entry.get("prop_wins") or 0.0)
    o_opp = float(balance_entry.get("opp_wins") or 0.0)
    res_clamped = max(0.0, min(1.0, float(result)))

    if side_l == "prop":
        rem_prop = max(0.0, o_prop - res_clamped)
        rem_opp = max(0.0, o_opp - (1.0 - res_clamped))
    else:
        rem_opp = max(0.0, o_opp - res_clamped)
        rem_prop = max(0.0, o_prop - (1.0 - res_clamped))

    n_rem = rem_prop + rem_opp
    if n_rem < float(min_loo_rooms):
        return 0.5

    chi2_loo = compute_2team_chi2(rem_prop, rem_opp)
    w = (chi2_loo / (chi2_loo + CHI2_CRIT_DF1)) if chi2_loo > 0.0 else 0.0
    p_prop = 0.5 + w * ((rem_prop / n_rem) - 0.5)
    return p_prop if side_l == "prop" else (1.0 - p_prop)


def event_weight_multiplier(special_event: Optional[str]) -> float:
    """Return tournament weight multiplier (WSDC and EuroSDC count much higher than domestic tabs)."""
    if special_event == "wsdc":
        return WSDC_EVENT_WEIGHT_MULT
    if special_event == "eurosdc":
        return EUROSDC_EVENT_WEIGHT_MULT
    return 1.0


def event_z_prestige_boost(special_event: Optional[str]) -> float:
    """Return field-strength z-score offset for elite international championship fields."""
    if special_event == "wsdc":
        return WSDC_EVENT_Z_BOOST
    if special_event == "eurosdc":
        return EUROSDC_EVENT_Z_BOOST
    return 0.0


def effective_weight(result: SpeakerTournamentResult) -> float:
    """Return speech weight of a tournament result, amplified for WSDC and EuroSDC."""
    base_w = (
        float(result.speeches) + WSDC_REPLY_WEIGHT * float(result.reply_speeches)
        if result.format == "WSDC"
        else float(result.speeches)
    )
    return base_w * event_weight_multiplier(result.special_event)


def _extract_result_year(date_str: Optional[str]) -> Optional[int]:
    if not date_str:
        return None
    m = _YEAR_RE.search(str(date_str))
    return int(m.group(1)) if m else None


def compute_recency_multiplier(
    result_year: Optional[int],
    format_latest_year: Optional[int],
    *,
    decay: float = RECENCY_DECAY_PER_YEAR,
    floor: float = RECENCY_WEIGHT_FLOOR,
) -> float:
    """Exponential recency multiplier within a format, relative to the debater's own latest active year in it."""
    if result_year is None or format_latest_year is None:
        return 1.0
    age = max(0, int(format_latest_year) - int(result_year))
    if age == 0:
        return 1.0
    return max(floor, decay**age)


def aggregate_z_score(
    results: Sequence[SpeakerTournamentResult],
    prior: float = SHRINKAGE_PRIOR,
) -> Tuple[float, float]:
    """Compute (shrunk_z, raw_z) using event-amplified, per-format recency-weighted z-scores & Bayesian shrinkage.

    Decouples recency weighting (relative temporal weights inside `raw_z`) from undecayed sample-size
    evidence (`raw_weight_sum` in `raw_weight_sum / (raw_weight_sum + prior)`), eliminating comeback
    reverse-monotonicity (where returning after a hiatus caused bombing to gain rating or elite
    comebacks to lose rating purely from shrinking the denominator).
    """
    fmt_max_year: Dict[str, int] = {}
    for r in results:
        yr = _extract_result_year(r.date)
        if yr is not None:
            prev = fmt_max_year.get(r.format)
            if prev is None or yr > prev:
                fmt_max_year[r.format] = yr

    total_weight = 0.0
    raw_weight_sum = 0.0
    weighted_z_sum = 0.0
    for r in results:
        if r.z_score is None:
            continue
        w = effective_weight(r)
        if w <= 0.0:
            continue
        yr = _extract_result_year(r.date)
        rec_mult = compute_recency_multiplier(yr, fmt_max_year.get(r.format))
        eff_w = w * rec_mult
        adj_z = float(r.z_score) + event_z_prestige_boost(r.special_event)
        total_weight += eff_w
        raw_weight_sum += w
        weighted_z_sum += eff_w * adj_z

    if total_weight <= 0.0:
        return 0.0, 0.0

    raw_z = weighted_z_sum / total_weight
    shrunk_z = (raw_weight_sum / (raw_weight_sum + prior)) * raw_z
    return shrunk_z, raw_z


def z_to_fifa_rating(shrunk_z: float, *, bonus: float = 0.0, penalty: float = 0.0) -> int:
    """Map shrunk z-score + bonuses - inactivity penalty into an uncapped (100+ breakable) FIFA rating."""
    raw_rating = int(round(RATING_BASE + RATING_SCALE * shrunk_z + bonus - penalty))
    return max(RATING_FLOOR, raw_rating)


def compute_inactivity_penalty(
    last_active_year: Optional[int],
    *,
    reference_year: Optional[int] = None,
    has_star: bool = False,
) -> float:
    """Progressive inactivity regression for non-starred debaters; starred debaters never fade (GOAT mechanic)."""
    if has_star or last_active_year is None or reference_year is None:
        return 0.0
    inactive_years = max(0, int(reference_year) - int(last_active_year))
    excess = max(0, inactive_years - INACTIVITY_GRACE_YEARS)
    if excess <= 0:
        return 0.0
    return min(
        INACTIVITY_MAX_PENALTY,
        INACTIVITY_LINEAR_PER_YEAR * excess + INACTIVITY_QUAD_PER_YEAR * (excess**2),
    )


def compute_format_versatility_bonus(
    formats_count: int,
    format_speech_counts: Optional[Sequence[int]] = None,
) -> float:
    """Reward debaters who compete across 2 or all 3 debate formats (KP, WSDC, BP).

    When per-format speech counts are provided, additional formats beyond the debater's primary
    format scale smoothly up to full credit at FORMAT_VERSATILITY_FULL_SPEECHES (10 speeches),
    preventing single-tournament cameos from jumping straight to the full +5.5 veteran bonus.
    """
    if format_speech_counts is not None:
        positive = sorted((int(c) for c in format_speech_counts if c > 0), reverse=True)
        if len(positive) <= 1:
            return MULTI_FORMAT_BONUS[1]
        extra = sum(min(1.0, c / FORMAT_VERSATILITY_FULL_SPEECHES) for c in positive[1:])
        if extra <= 1.0:
            return MULTI_FORMAT_BONUS[2] * extra
        return MULTI_FORMAT_BONUS[2] + (MULTI_FORMAT_BONUS[3] - MULTI_FORMAT_BONUS[2]) * min(1.0, extra - 1.0)

    if formats_count <= 1:
        return MULTI_FORMAT_BONUS[1]
    if formats_count == 2:
        return MULTI_FORMAT_BONUS[2]
    return MULTI_FORMAT_BONUS[3]


def compute_star_rating_bonus(wsdc_count: int, eurosdc_count: int) -> float:
    """Reward championship stars toward breaking the 100 rating bar (WSDC overrides EuroSDC)."""
    if wsdc_count >= 1:
        return WSDC_STAR_BONUS * float(wsdc_count)
    if eurosdc_count >= 1:
        return EUROSDC_STAR_BONUS
    return 0.0


def compute_ib_tier(total_ib: Optional[float]) -> str:
    """Map Czech career IB (Individuální body) to a gap-free border tier.

    Half-open intervals:
      - None or < 25:     "white"
      - [25, 50):         "bronze"
      - [50, 100):        "silver"
      - [100, 250):       "gold"
      - >= 250:           "ruby"
    """
    if total_ib is None or not math.isfinite(total_ib) or total_ib < 25.0:
        return "white"
    if total_ib < 50.0:
        return "bronze"
    if total_ib < 100.0:
        return "silver"
    if total_ib < 250.0:
        return "gold"
    return "ruby"


def compute_special_stars(wsdc_count: int, eurosdc_count: int) -> Tuple[str, int]:
    """Resolve crest star display from distinct championship counts.

    - wsdc_count >= 1 -> ("gold", wsdc_count), completely overriding EuroSDC
    - else eurosdc_count >= 1 -> ("silver", 1) regardless of how many EuroSDCs attended
    - else -> ("none", 0)
    """
    if wsdc_count >= 1:
        return "gold", int(wsdc_count)
    if eurosdc_count >= 1:
        return "silver", 1
    return "none", 0


def compute_debater_ratings(
    results: Sequence[SpeakerTournamentResult],
    prior: float = SHRINKAGE_PRIOR,
    *,
    wsdc_count: int = 0,
    eurosdc_count: int = 0,
    last_active_year: Optional[int] = None,
    reference_year: Optional[int] = None,
) -> Tuple[int, Dict[str, Optional[int]], Dict[str, Dict[str, object]]]:
    """Compute overall + KP/WSDC/BP/RP ratings with versatility, star bonuses, and GOAT inactivity guard."""
    overall_shrunk_z, _ = aggregate_z_score(results, prior=prior)

    format_ratings: Dict[str, Optional[int]] = {fmt: None for fmt in VALID_FORMATS}
    format_ratings["RP"] = None
    stats: Dict[str, Dict[str, object]] = {}

    for fmt in VALID_FORMATS:
        fmt_results = [r for r in results if r.format == fmt]
        if not fmt_results:
            continue

        shrunk_z, raw_z = aggregate_z_score(fmt_results, prior=prior)
        fmt_rating = z_to_fifa_rating(shrunk_z)
        format_ratings[fmt] = fmt_rating

        total_speeches = sum(r.speeches for r in fmt_results)
        avg_score = (
            sum(r.avg_score * r.speeches for r in fmt_results) / total_speeches
            if total_speeches > 0
            else 0.0
        )

        entry: Dict[str, object] = {
            "rating": fmt_rating,
            "avg_score": round(avg_score, 2),
            "z_score": round(shrunk_z, 3),
            "raw_z_score": round(raw_z, 3),
            "tournaments": len(fmt_results),
            "speeches": total_speeches,
        }

        if fmt == "WSDC":
            total_reply_speeches = sum(r.reply_speeches for r in fmt_results)
            if total_reply_speeches > 0:
                reply_avg = (
                    sum(
                        (r.reply_avg_score or 0.0) * r.reply_speeches
                        for r in fmt_results
                        if r.reply_speeches > 0 and r.reply_avg_score is not None
                    )
                    / total_reply_speeches
                )
                entry["reply_avg_score"] = round(reply_avg, 2)
                wsdc_years = [
                    yr
                    for r in fmt_results
                    for yr in (_extract_result_year(r.date),)
                    if yr is not None
                ]
                wsdc_max_yr = max(wsdc_years) if wsdc_years else None
                reply_z_num = 0.0
                reply_z_den = 0.0
                reply_raw_den = 0.0
                for r in fmt_results:
                    if r.reply_speeches > 0 and r.reply_z_score is not None:
                        rec_m = compute_recency_multiplier(_extract_result_year(r.date), wsdc_max_yr)
                        base_rw = float(r.reply_speeches) * event_weight_multiplier(r.special_event)
                        rw = base_rw * rec_m
                        reply_z_num += rw * (float(r.reply_z_score) + event_z_prestige_boost(r.special_event))
                        reply_z_den += rw
                        reply_raw_den += base_rw
                if reply_z_den > 0.0:
                    rp_raw_z = reply_z_num / reply_z_den
                    rp_shrunk_z = (reply_raw_den / (reply_raw_den + prior)) * rp_raw_z
                    rp_rating = z_to_fifa_rating(rp_shrunk_z)
                    format_ratings["RP"] = rp_rating
                    entry["reply_rating"] = rp_rating
                else:
                    entry["reply_rating"] = None
            else:
                entry["reply_avg_score"] = None
                entry["reply_rating"] = None
            entry["reply_speeches"] = total_reply_speeches

        stats[fmt] = entry

    formats_count = len(stats)
    format_speech_counts = [
        int(entry.get("speeches", 0)) + int(entry.get("reply_speeches", 0))
        for entry in stats.values()
    ]
    is_wsdc_goat = wsdc_count >= 1
    versatility_bonus = compute_format_versatility_bonus(
        formats_count,
        format_speech_counts=format_speech_counts,
    )
    star_bonus = compute_star_rating_bonus(wsdc_count, eurosdc_count)
    inactivity_pen = compute_inactivity_penalty(
        last_active_year,
        reference_year=reference_year,
        has_star=is_wsdc_goat,
    )
    overall_rating = z_to_fifa_rating(
        overall_shrunk_z,
        bonus=versatility_bonus + star_bonus,
        penalty=inactivity_pen,
    )

    return overall_rating, format_ratings, stats


@dataclass
class _RoundObservation:
    """Single collapsed debate-round observation used by the v2.0 convex topic-suit engine."""

    speech_indices: List[int]
    tournament_name: str
    format: str
    motion_id: Optional[str]
    z_value: float
    side: Optional[str]
    result: Optional[float]
    room_id: Optional[str]
    date: Optional[str] = None
    is_collapsed_wsdc_reply: bool = False


def _collapse_wsdc_round_observations(
    speeches: Sequence[SpeechRecord],
) -> List[_RoundObservation]:
    """Combine a speaker's WSDC substantive + reply speech on the same round/motion into 1 observation.

    Uses standardized round_z (falling back to speech_z when round_z is absent) — NEVER raw points —
    weighted as (1.0 * z_sub + 0.5 * z_rep) / 1.5, preserving side, result, room_id, and constituent
    speech indices once per collapsed round.
    """
    observations: List[_RoundObservation] = []
    # Keyed by (tournament_name, round_label, motion_id) -> {"sub": [(idx, s, z)], "rep": [(idx, s, z)]}
    wsdc_by_round: Dict[Tuple[str, str, Optional[str]], Dict[str, List[Tuple[int, SpeechRecord, float]]]] = {}
    wsdc_round_order: List[Tuple[str, str, Optional[str]]] = []

    for idx, s in enumerate(speeches):
        raw_z = s.round_z if s.round_z is not None else s.speech_z
        if raw_z is None:
            continue
        z_val = float(raw_z)
        if s.format == "WSDC" and s.round_label:
            rkey = (s.tournament_name, s.round_label, s.motion_id)
            if rkey not in wsdc_by_round:
                wsdc_by_round[rkey] = {"sub": [], "rep": []}
                wsdc_round_order.append(rkey)
            bucket = "rep" if s.is_reply else "sub"
            wsdc_by_round[rkey][bucket].append((idx, s, z_val))
        else:
            observations.append(
                _RoundObservation(
                    speech_indices=[idx],
                    tournament_name=s.tournament_name,
                    format=s.format,
                    motion_id=s.motion_id,
                    z_value=z_val,
                    side=s.side,
                    result=s.result,
                    room_id=s.room_id,
                    date=s.date,
                )
            )

    for rkey in wsdc_round_order:
        buckets = wsdc_by_round[rkey]
        subs = buckets["sub"]
        reps = buckets["rep"]
        t_name, _r_lbl, motion_id = rkey
        if subs and reps:
            sub_mean = sum(z for _, _, z in subs) / len(subs)
            rep_mean = sum(z for _, _, z in reps) / len(reps)
            combined_z = (1.0 * sub_mean + WSDC_REPLY_WEIGHT * rep_mean) / (1.0 + WSDC_REPLY_WEIGHT)
            all_items = subs + reps
            side = next((sp.side for _, sp, _ in all_items if sp.side is not None), None)
            result = next((sp.result for _, sp, _ in all_items if sp.result is not None), None)
            room_id = next((sp.room_id for _, sp, _ in all_items if sp.room_id is not None), None)
            date_val = next((sp.date for _, sp, _ in all_items if sp.date), None)
            observations.append(
                _RoundObservation(
                    speech_indices=[i for i, _, _ in all_items],
                    tournament_name=t_name,
                    format="WSDC",
                    motion_id=motion_id,
                    z_value=combined_z,
                    side=side,
                    result=result,
                    room_id=room_id,
                    date=date_val,
                    is_collapsed_wsdc_reply=True,
                )
            )
        elif subs:
            for i, sp, z_val in subs:
                observations.append(
                    _RoundObservation(
                        speech_indices=[i],
                        tournament_name=t_name,
                        format="WSDC",
                        motion_id=motion_id,
                        z_value=z_val,
                        side=sp.side,
                        result=sp.result,
                        room_id=sp.room_id,
                        date=sp.date,
                    )
                )
        elif reps:
            for i, sp, z_val in reps:
                observations.append(
                    _RoundObservation(
                        speech_indices=[i],
                        tournament_name=t_name,
                        format="WSDC",
                        motion_id=motion_id,
                        z_value=z_val,
                        side=sp.side,
                        result=sp.result,
                        room_id=sp.room_id,
                        date=sp.date,
                    )
                )

    return observations


def compute_debater_topic_suits(
    speeches: Sequence[SpeechRecord],
    motion_tags: Mapping[str, Mapping[str, Any]],
    *,
    motion_balance: Optional[Mapping[Tuple[str, str], Mapping[str, Any]]] = None,
    speaker_overall_z: Optional[float] = None,
    min_topic_speeches: int = MIN_TOPIC_SPEECHES,
    min_topic_effective_weight: float = MIN_TOPIC_EFFECTIVE_WEIGHT,
    shrinkage_prior: float = TOPIC_SHRINKAGE_PRIOR,
    speak_mix_lambda: float = TOPIC_SPEAK_MIX_LAMBDA,
    speech_deltas_out: Optional[Dict[int, Tuple[float, Optional[float], float]]] = None,
    within_topic_var_out: Optional[List[float]] = None,
) -> Tuple[Dict[str, Dict[str, Any]], List[str], List[str]]:
    """Compute per-topic stats, strong_suits, and weak_suits using v2.0 convex blend + Empirical Bayes shrinkage.

    - Combines same-round WSDC substantive + reply speeches on the same motion into 1 observation
      using standardized round_z (fallback speech_z): (1.0 * z_sub + 0.5 * z_rep) / 1.5.
    - Signal 1 (S_r): round_z minus speaker's topic-balanced tournament macro-mean (so repeated
      prepared-motion topics in KP never cancel 2/3 of their own credit; single-topic tournaments
      fall back to career mean rather than zeroing out to 0.00).
    - Signal 2 (W_r): LOO motion-balance-adjusted win surprise centered per tournament via topic-balanced
      macro-mean and scaled by 0.50 (KP/WSDC) or 0.373 (BP). If a multi-round tournament has zero win
      surprise variation (e.g. undefeated 5-0 or winless 0-5 on balanced motions), W_r is uninformative
      and falls back cleanly to 1.0 * S_r (no silent 35% attenuation).
    - Strict convex blend: M_r = 0.65 * S_r + 0.35 * W_r (falls back cleanly to 1.0 * S_r with win_delta=None
      whenever side/result is missing or tournament win-surprise variance is zero).
    - Attributes M_r with weight 1.0 to primary_topic and 0.5 to secondary_topic, applies shrinkage
      eff_w / (eff_w + 3.0), excludes "Other", and requires speeches_count >= 3, effective_weight >= 2.0,
      and |adjusted_delta| > 0.06.
    - When speech_deltas_out is provided, populates {speech_idx: (speak_delta, win_delta, combined_delta)}
      as the single source of truth for data/speeches.json.
    - When within_topic_var_out is provided, appends the speaker's empirical pooled within-topic
      variance of M_r (shrunk toward TOPIC_CONSISTENCY_WITHIN_VAR) for DerSimonian-Laird Topic Consistency.
    """
    observations = _collapse_wsdc_round_observations(speeches)
    if not observations:
        return {}, [], []

    def _obs_primary_topic(obs: _RoundObservation) -> str:
        if obs.motion_id:
            tag = motion_tags.get(obs.motion_id)
            if isinstance(tag, Mapping):
                pt = tag.get("primary_topic")
                if isinstance(pt, str) and pt:
                    return pt
        return "__untagged__"

    # Signal 1 baseline: topic-balanced tournament macro-mean (career fallback if <=1 distinct topic)
    career_z_mean = sum(obs.z_value for obs in observations) / len(observations)
    tourn_topic_z: Dict[str, Dict[str, List[float]]] = defaultdict(lambda: defaultdict(list))
    for obs in observations:
        tourn_topic_z[obs.tournament_name][_obs_primary_topic(obs)].append(obs.z_value)
    tourn_z_base: Dict[str, Optional[float]] = {}
    for t_name, tmap in tourn_topic_z.items():
        if len(tmap) >= 2:
            tourn_z_base[t_name] = sum(sum(vals) / len(vals) for vals in tmap.values()) / len(tmap)
        else:
            # Single-round OR multi-round single-prepared-motion tournament -> fall back to career mean
            tourn_z_base[t_name] = None

    # Signal 2 raw win surprises: Δ_win(r) = actual_r - p_hat_LOO(side)
    bal_map = motion_balance or {}
    raw_win_surprises: List[Optional[float]] = []
    tourn_win_vals: Dict[str, List[float]] = defaultdict(list)
    tourn_topic_w: Dict[str, Dict[str, List[float]]] = defaultdict(lambda: defaultdict(list))
    all_win_vals: List[float] = []

    for obs in observations:
        if obs.side is not None and obs.result is not None:
            bal_entry = bal_map.get((obs.motion_id, obs.format.upper())) if obs.motion_id else None
            expected = compute_loo_expected_rate(
                bal_entry,
                fmt=obs.format,
                side=obs.side,
                result=obs.result,
            )
            surprise = float(obs.result) - expected
            raw_win_surprises.append(surprise)
            tourn_win_vals[obs.tournament_name].append(surprise)
            tourn_topic_w[obs.tournament_name][_obs_primary_topic(obs)].append(surprise)
            all_win_vals.append(surprise)
        else:
            raw_win_surprises.append(None)

    career_win_mean = (sum(all_win_vals) / len(all_win_vals)) if all_win_vals else 0.0
    tourn_win_zero_var: Dict[str, bool] = {}
    tourn_win_base: Dict[str, Optional[float]] = {}
    for t_name, vals in tourn_win_vals.items():
        if len(vals) >= 2 and (max(vals) - min(vals) < 1e-6):
            tourn_win_zero_var[t_name] = True
            tourn_win_base[t_name] = None
        else:
            tourn_win_zero_var[t_name] = False
            tmap = tourn_topic_w[t_name]
            if len(tmap) >= 2:
                tourn_win_base[t_name] = sum(sum(v) / len(v) for v in tmap.values()) / len(tmap)
            else:
                tourn_win_base[t_name] = None

    counts: Dict[str, int] = defaultdict(int)
    weights: Dict[str, float] = defaultdict(float)
    weighted_z_sums: Dict[str, float] = defaultdict(float)
    weighted_delta_sums: Dict[str, float] = defaultdict(float)
    primary_topic_m_vals: Dict[str, List[float]] = defaultdict(list)

    for obs, raw_surprise in zip(observations, raw_win_surprises):
        if speaker_overall_z is not None:
            z_base = float(speaker_overall_z)
        else:
            tb = tourn_z_base.get(obs.tournament_name)
            z_base = tb if tb is not None else career_z_mean
        s_r = obs.z_value - z_base

        w_r: Optional[float] = None
        if raw_surprise is not None and not tourn_win_zero_var.get(obs.tournament_name, False):
            wb = tourn_win_base.get(obs.tournament_name)
            w_base = wb if wb is not None else career_win_mean
            sigma_win = WIN_SURPRISE_STD_BP if obs.format.upper() == "BP" else WIN_SURPRISE_STD_2TEAM
            w_r = (raw_surprise - w_base) / sigma_win
            m_r = speak_mix_lambda * s_r + (1.0 - speak_mix_lambda) * w_r
        else:
            m_r = s_r

        if speech_deltas_out is not None:
            delta_tuple = (
                round(s_r, 4),
                round(w_r, 4) if w_r is not None else None,
                round(m_r, 4),
            )
            for sp_idx in obs.speech_indices:
                speech_deltas_out[sp_idx] = delta_tuple

        if not obs.motion_id:
            continue
        tag = motion_tags.get(obs.motion_id)
        if not tag:
            continue
        primary = tag.get("primary_topic")
        secondary = tag.get("secondary_topic")

        if isinstance(primary, str) and primary:
            counts[primary] += 1
            weights[primary] += PRIMARY_TOPIC_WEIGHT
            weighted_z_sums[primary] += PRIMARY_TOPIC_WEIGHT * obs.z_value
            weighted_delta_sums[primary] += PRIMARY_TOPIC_WEIGHT * m_r
            if primary != OTHER_TOPIC:
                primary_topic_m_vals[primary].append(m_r)

        if isinstance(secondary, str) and secondary and secondary != primary:
            counts[secondary] += 1
            weights[secondary] += SECONDARY_TOPIC_WEIGHT
            weighted_z_sums[secondary] += SECONDARY_TOPIC_WEIGHT * obs.z_value
            weighted_delta_sums[secondary] += SECONDARY_TOPIC_WEIGHT * m_r

    if within_topic_var_out is not None:
        within_ss = 0.0
        within_df = 0
        for vals in primary_topic_m_vals.values():
            if len(vals) >= 2:
                m_t = sum(vals) / len(vals)
                within_ss += sum((x - m_t) ** 2 for x in vals)
                within_df += len(vals) - 1
        sp_within_var = (
            within_ss + TOPIC_CONSISTENCY_WITHIN_PRIOR_DF * TOPIC_CONSISTENCY_WITHIN_VAR
        ) / (float(within_df) + TOPIC_CONSISTENCY_WITHIN_PRIOR_DF)
        within_topic_var_out.append(sp_within_var)

    topic_stats: Dict[str, Dict[str, Any]] = {}
    strong_candidates: List[Tuple[float, float, str]] = []
    weak_candidates: List[Tuple[float, float, str]] = []

    for topic in sorted(counts):
        eff_w = weights[topic]
        if eff_w <= 0.0:
            continue
        avg_z = weighted_z_sums[topic] / eff_w
        delta = weighted_delta_sums[topic] / eff_w
        adjusted_delta = (eff_w / (eff_w + shrinkage_prior)) * delta
        sp_count = counts[topic]

        topic_stats[topic] = {
            "speeches_count": sp_count,
            "effective_weight": round(eff_w, 3),
            "avg_z": round(avg_z, 4),
            "delta_vs_own_baseline": round(delta, 4),
            "adjusted_delta": round(adjusted_delta, 4),
        }

        if (
            topic == OTHER_TOPIC
            or sp_count < min_topic_speeches
            or eff_w < min_topic_effective_weight
        ):
            continue

        if adjusted_delta > STRONG_SUIT_THRESHOLD:
            strong_candidates.append((adjusted_delta, eff_w, topic))
        elif adjusted_delta < WEAK_SUIT_THRESHOLD:
            weak_candidates.append((adjusted_delta, eff_w, topic))

    strong_candidates.sort(key=lambda item: (-item[0], -item[1], item[2]))
    weak_candidates.sort(key=lambda item: (item[0], -item[1], item[2]))

    strong_suits = [topic for _, _, topic in strong_candidates[:2]]
    weak_suits = [topic for _, _, topic in weak_candidates[:2]]
    return topic_stats, strong_suits, weak_suits


def _std_to_consistency_score(
    shrunk_std: float,
    *,
    base: float,
    slope: float,
    prior_std: float,
    min_std: float = 0.015,
) -> int:
    """Map shrunk dispersion (sigma, lower = more consistent) to a 40-99 FIFA-style consistency score."""
    safe_std = max(min_std, float(shrunk_std))
    raw = int(round(base - slope * math.log(safe_std / prior_std)))
    return max(CONSISTENCY_FLOOR, min(CONSISTENCY_CEIL, raw))


def compute_debater_topic_consistency(
    topic_stats: Mapping[str, Mapping[str, Any]],
    *,
    min_topics: int = MIN_TOPIC_CONSISTENCY_TOPICS,
    min_topic_speeches: int = MIN_TOPIC_SPEECHES,
    min_topic_effective_weight: float = MIN_TOPIC_EFFECTIVE_WEIGHT,
    prior_weight: float = TOPIC_CONSISTENCY_PRIOR_WEIGHT,
    prior_std: float = TOPIC_CONSISTENCY_PRIOR_STD,
    prior_log_sd: float = TOPIC_CONSISTENCY_PRIOR_LOG_SD,
    within_var: Optional[float] = None,
) -> Tuple[Optional[int], Optional[float], int]:
    """Compute cross-topic consistency (40-99, higher = steadier across topics).

    Uses an exact Empirical-Bayes Restricted Maximum Likelihood (REML) marginal-likelihood
    posterior over the true between-topic SD `tau` in the random-effects model
    `delta_T | tau ~ Normal(mu, tau^2 + sigma_within^2 / W_T)` on unshrunk topic means
    (`delta_vs_own_baseline`, un-shrinking `adjusted_delta` if absent). This simultaneously:
      - eliminates the W_T=3 noise-peak distortion of computing variance on pre-shrunk deltas,
      - bounds topic-level degrees of freedom properly by K - 1 (preventing veteran 99-cap saturation),
      - smoothly differentiates tight all-rounders from genuine specialists without hard tau=0 clamping.
    Returns (consistency_score, shrunk_std, qualifying_topics_count).
    """
    _ = prior_weight  # retained in signature for backwards compatibility
    qualifying: List[Tuple[float, float]] = []
    for topic, st in topic_stats.items():
        if topic == OTHER_TOPIC or not isinstance(st, Mapping):
            continue
        sp_cnt = int(st.get("speeches_count") or 0)
        eff_w = float(st.get("effective_weight") or 0.0)
        raw_d = st.get("delta_vs_own_baseline")
        adj_d = st.get("adjusted_delta")
        unshrunk_d: Optional[float] = None
        if isinstance(raw_d, (int, float)) and math.isfinite(float(raw_d)):
            unshrunk_d = float(raw_d)
        elif isinstance(adj_d, (int, float)) and math.isfinite(float(adj_d)) and eff_w > 0.0:
            unshrunk_d = float(adj_d) * ((eff_w + TOPIC_SHRINKAGE_PRIOR) / eff_w)
        if (
            sp_cnt >= min_topic_speeches
            and eff_w >= min_topic_effective_weight
            and unshrunk_d is not None
        ):
            qualifying.append((unshrunk_d, eff_w))

    n_topics = len(qualifying)
    if n_topics < min_topics:
        return None, None, n_topics

    eff_within_var = (
        float(within_var)
        if within_var is not None and math.isfinite(float(within_var)) and float(within_var) >= 0.0
        else TOPIC_CONSISTENCY_WITHIN_VAR
    )
    safe_prior_std = max(0.015, float(prior_std))
    log_tau0 = math.log(safe_prior_std)
    inv_prior_var = 1.0 / (max(0.05, float(prior_log_sd)) ** 2)

    log_posts: List[float] = []
    for tau in _TOPIC_CONSISTENCY_TAU_GRID:
        t2 = tau * tau
        inv_vs = [1.0 / (t2 + eff_within_var / w) for _, w in qualifying]
        sum_inv = sum(inv_vs)
        mu_hat = sum(d_val * iv for (d_val, _), iv in zip(qualifying, inv_vs)) / sum_inv
        ll = -0.5 * sum(
            math.log(t2 + eff_within_var / w) + ((d_val - mu_hat) ** 2) * iv
            for (d_val, w), iv in zip(qualifying, inv_vs)
        ) - 0.5 * math.log(sum_inv)
        lp = -0.5 * ((math.log(tau) - log_tau0) ** 2) * inv_prior_var
        log_posts.append(ll + lp)

    max_lp = max(log_posts)
    post_weights = [math.exp(lp - max_lp) for lp in log_posts]
    z_norm = sum(post_weights)
    post_log_tau = sum(w * math.log(t) for w, t in zip(post_weights, _TOPIC_CONSISTENCY_TAU_GRID)) / z_norm
    shrunk_std = math.exp(post_log_tau)

    score = _std_to_consistency_score(
        shrunk_std,
        base=TOPIC_CONSISTENCY_BASE,
        slope=TOPIC_CONSISTENCY_SLOPE,
        prior_std=safe_prior_std,
        min_std=0.015,
    )
    return score, round(shrunk_std, 4), n_topics


def compute_debater_result_consistency(
    speeches: Sequence[SpeechRecord],
    *,
    min_tournaments: int = MIN_RESULT_CONSISTENCY_TOURNAMENTS,
    min_total_df: int = MIN_RESULT_CONSISTENCY_DF,
    prior_df: float = RESULT_CONSISTENCY_PRIOR_DF,
    tourn_prior_df: float = TOURN_CONSISTENCY_PRIOR_DF,
    prior_std: float = RESULT_CONSISTENCY_PRIOR_STD,
) -> Tuple[Optional[int], Optional[float], int, Dict[Tuple[str, str], Tuple[int, float, int]]]:
    """Compute per-tournament and recency-weighted overall Result Consistency (40-99).

    - Collapses same-round WSDC substantive + reply speeches on standardized round_z (fallback speech_z)
      so reply points (30-40) never mix with substantive points (60-80), and KP/WSDC/BP share 1 sigma scale.
    - Groups rounds by (tournament_name, format) so multi-day weekend tournaments (Fri/Sat/Sun)
      always stay together as a single tournament.
    - Normalizes each tournament's unbiased sample variance against its format/panel-regime baseline
      (KP 1-judge rooms vs. BP vs. WSDC multi-judge panels vs. WSDC collapsed sub+reply rounds) onto
      the canonical `prior_std` (0.69) scale so format/panel differences and reply averaging do not
      create artificial consistency bonuses or penalties.
    - Aggregates across tournaments using exponential recency weighting (0.60^age, floor 0.15, relative
      to the debater's latest multi-round tournament year) for `pooled_var`, while shrinking with
      undecayed `total_df` to prevent comeback shrinkage collapse.
    - Returns (overall_score, shrunk_std, multi_round_tournaments_count, per_tournament_map) where
      per_tournament_map maps (tournament_name, format) -> (tourn_score, raw_within_std, rounds).
    """
    tourn_speeches = [s for s in speeches if not s.is_klubovka]
    observations = _collapse_wsdc_round_observations(tourn_speeches)
    if not observations:
        return None, None, 0, {}

    grouped: Dict[Tuple[str, str], List[Tuple[float, bool]]] = defaultdict(list)
    grouped_years: Dict[Tuple[str, str], List[int]] = defaultdict(list)
    for obs in observations:
        t_key = (obs.tournament_name, obs.format.upper())
        grouped[t_key].append((obs.z_value, obs.is_collapsed_wsdc_reply))
        yr = _extract_result_year(obs.date)
        if yr is not None:
            grouped_years[t_key].append(yr)

    tourn_records: List[Tuple[Tuple[str, str], float, int, Optional[int]]] = []
    per_tournament: Dict[Tuple[str, str], Tuple[int, float, int]] = {}
    ref_var = prior_std ** 2

    for t_key, items in grouped.items():
        k = len(items)
        if k < 2:
            continue
        vals = [v for v, _ in items]
        mean_t = sum(vals) / k
        var_t = sum((v - mean_t) ** 2 for v in vals) / float(k - 1)
        std_t = math.sqrt(max(0.0, var_t))
        df_t = k - 1

        fmt = t_key[1]
        if fmt == "WSDC":
            f_rep = sum(1 for _, is_col in items if is_col) / float(k)
            sub_std = RESULT_CONSISTENCY_FORMAT_STD.get("WSDC", prior_std)
            base_var = (1.0 - f_rep) * (sub_std ** 2) + f_rep * (RESULT_CONSISTENCY_WSDC_COLLAPSED_STD ** 2)
        else:
            fmt_std = RESULT_CONSISTENCY_FORMAT_STD.get(fmt, prior_std)
            base_var = fmt_std ** 2

        norm_var_t = var_t * (ref_var / base_var) if base_var > 0.0 else var_t

        t_shrunk_var = (df_t * norm_var_t + tourn_prior_df * ref_var) / (df_t + tourn_prior_df)
        t_shrunk_std = math.sqrt(max(0.0, t_shrunk_var))
        t_score = _std_to_consistency_score(
            t_shrunk_std,
            base=RESULT_CONSISTENCY_BASE,
            slope=RESULT_CONSISTENCY_SLOPE,
            prior_std=prior_std,
            min_std=0.10,
        )
        per_tournament[t_key] = (t_score, round(std_t, 3), k)
        yrs_t = grouped_years.get(t_key)
        yr = max(yrs_t) if yrs_t else None
        tourn_records.append((t_key, norm_var_t, df_t, yr))

    n_tourns = len(tourn_records)
    total_df = sum(df_t for _, _, df_t, _ in tourn_records)
    if n_tourns == 0 or (n_tourns < min_tournaments and total_df < min_total_df):
        return None, None, n_tourns, per_tournament

    years = [yr for _, _, _, yr in tourn_records if yr is not None]
    max_year = max(years) if years else None

    w_sum = 0.0
    weighted_var_sum = 0.0
    for _t_key, norm_var_t, df_t, yr in tourn_records:
        rec_mult = compute_recency_multiplier(yr, max_year)
        w = float(df_t) * rec_mult
        w_sum += w
        weighted_var_sum += w * norm_var_t

    if w_sum <= 0.0:
        return None, None, n_tourns, per_tournament

    pooled_var = weighted_var_sum / w_sum
    shrunk_var = (float(total_df) * pooled_var + prior_df * ref_var) / (float(total_df) + prior_df)
    shrunk_std = math.sqrt(max(0.0, shrunk_var))
    overall_score = _std_to_consistency_score(
        shrunk_std,
        base=RESULT_CONSISTENCY_BASE,
        slope=RESULT_CONSISTENCY_SLOPE,
        prior_std=prior_std,
        min_std=0.10,
    )
    return overall_score, round(shrunk_std, 4), n_tourns, per_tournament
