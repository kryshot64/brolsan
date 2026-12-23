"""Scale-aware per-tournament z-scores, 4 FIFA ratings, and Empirical Bayes topic suits."""

from __future__ import annotations

import math
import re
from collections import defaultdict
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

# Topic strong/weak suits constants (per GEMINI.md)
MIN_TOPIC_SPEECHES: int = 3
MIN_TOPIC_EFFECTIVE_WEIGHT: float = 2.0
TOPIC_SHRINKAGE_PRIOR: float = 3.0
STRONG_SUIT_THRESHOLD: float = 0.15
WEAK_SUIT_THRESHOLD: float = -0.15
PRIMARY_TOPIC_WEIGHT: float = 1.0
SECONDARY_TOPIC_WEIGHT: float = 0.5
OTHER_TOPIC: str = "Other"


def compute_mean_std(values: Sequence[float]) -> Tuple[float, float]:
    """Compute population mean and standard deviation for a sequence of floats."""
    n = len(values)
    if n == 0:
        return 0.0, 0.0
    mean = sum(values) / n
    variance = sum((v - mean) ** 2 for v in values) / n
    return mean, math.sqrt(variance)


def compute_tournament_z_scores(tournament: TournamentData) -> None:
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

    # Also compute speech-level tournament-normalized z-scores when individual speeches exist
    compute_tournament_speech_z_scores(tournament)


def compute_tournament_speech_z_scores(tournament: TournamentData) -> None:
    """Populate tournament-normalized speech_z in-place for individual speeches.

    Substantive (or KP/BP) speeches and WSDC reply speeches (30-40 scale) are normalized
    strictly against their own per-tournament speech distributions.
    """
    if not tournament.speeches:
        return

    sub_speeches = [s for s in tournament.speeches if not s.is_reply]
    rep_speeches = [s for s in tournament.speeches if s.is_reply]

    for group in (sub_speeches, rep_speeches):
        if not group:
            continue
        scores = [s.score for s in group]
        mean, std = compute_mean_std(scores)
        for s in group:
            if len(group) >= 2 and std > 0.0:
                s.speech_z = (s.score - mean) / std
            else:
                s.speech_z = 0.0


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
    """Compute (shrunk_z, raw_z) using event-amplified, per-format recency-weighted z-scores & Bayesian shrinkage."""
    fmt_max_year: Dict[str, int] = {}
    for r in results:
        yr = _extract_result_year(r.date)
        if yr is not None:
            prev = fmt_max_year.get(r.format)
            if prev is None or yr > prev:
                fmt_max_year[r.format] = yr

    total_weight = 0.0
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
        weighted_z_sum += eff_w * adj_z

    if total_weight <= 0.0:
        return 0.0, 0.0

    raw_z = weighted_z_sum / total_weight
    shrunk_z = weighted_z_sum / (total_weight + prior)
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
                for r in fmt_results:
                    if r.reply_speeches > 0 and r.reply_z_score is not None:
                        rec_m = compute_recency_multiplier(_extract_result_year(r.date), wsdc_max_yr)
                        rw = r.reply_speeches * event_weight_multiplier(r.special_event) * rec_m
                        reply_z_num += rw * (float(r.reply_z_score) + event_z_prestige_boost(r.special_event))
                        reply_z_den += rw
                if reply_z_den > 0:
                    rp_shrunk_z = reply_z_num / (float(reply_z_den) + prior)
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


def _collapse_wsdc_round_observations(
    scored_speeches: Sequence[SpeechRecord],
) -> List[Tuple[Optional[str], float]]:
    """Combine a speaker's WSDC substantive + reply speech on the same round/motion into 1 observation.

    Prevents a speaker who gives both substantive and reply in the same WSDC round from
    double-counting that motion toward speeches_count / MIN_TOPIC_SPEECHES.
    Returns list of (motion_id, combined_speech_z) debate observations.
    """
    observations: List[Tuple[Optional[str], float]] = []
    # Keyed by (tournament_name, round_label, motion_id) -> {"sub": [...], "rep": [...]}
    wsdc_by_round: Dict[Tuple[str, str, Optional[str]], Dict[str, List[float]]] = {}
    wsdc_round_order: List[Tuple[str, str, Optional[str]]] = []

    for s in scored_speeches:
        if s.speech_z is None:
            continue
        z_val = float(s.speech_z)
        if s.format == "WSDC" and s.round_label:
            rkey = (s.tournament_name, s.round_label, s.motion_id)
            if rkey not in wsdc_by_round:
                wsdc_by_round[rkey] = {"sub": [], "rep": []}
                wsdc_round_order.append(rkey)
            bucket = "rep" if s.is_reply else "sub"
            wsdc_by_round[rkey][bucket].append(z_val)
        else:
            observations.append((s.motion_id, z_val))

    for rkey in wsdc_round_order:
        buckets = wsdc_by_round[rkey]
        subs = buckets["sub"]
        reps = buckets["rep"]
        motion_id = rkey[2]
        if subs and reps:
            sub_mean = sum(subs) / len(subs)
            rep_mean = sum(reps) / len(reps)
            combined_z = (1.0 * sub_mean + WSDC_REPLY_WEIGHT * rep_mean) / (1.0 + WSDC_REPLY_WEIGHT)
            observations.append((motion_id, combined_z))
        elif subs:
            for z_val in subs:
                observations.append((motion_id, z_val))
        elif reps:
            for z_val in reps:
                observations.append((motion_id, z_val))

    return observations


def compute_debater_topic_suits(
    speeches: Sequence[SpeechRecord],
    motion_tags: Mapping[str, Mapping[str, Any]],
    *,
    speaker_overall_z: Optional[float] = None,
    min_topic_speeches: int = MIN_TOPIC_SPEECHES,
    min_topic_effective_weight: float = MIN_TOPIC_EFFECTIVE_WEIGHT,
    shrinkage_prior: float = TOPIC_SHRINKAGE_PRIOR,
) -> Tuple[Dict[str, Dict[str, Any]], List[str], List[str]]:
    """Compute per-topic stats, strong_suits, and weak_suits using Empirical Bayes shrinkage.

    - Combines same-round WSDC substantive + reply speeches on the same motion into 1 debate observation
      using (1.0 * z_sub + 0.5 * z_rep) / 1.5 so a single round never double-counts.
    - Attributes each tagged observation's z-score with weight 1.0 to primary_topic and 0.5 to secondary_topic.
    - adjusted_delta = (effective_weight / (effective_weight + 3.0)) * (topic_avg_z - speaker_overall_z)
    - Never surfaces "Other" in strong_suits or weak_suits.
    - Requires speeches_count >= min_topic_speeches (3), effective_weight >= min_topic_effective_weight (2.0),
      and |adjusted_delta| > 0.15.
    """
    scored_speeches = [s for s in speeches if s.speech_z is not None]
    if not scored_speeches:
        return {}, [], []

    observations = _collapse_wsdc_round_observations(scored_speeches)
    if not observations:
        return {}, [], []

    if speaker_overall_z is None:
        baseline_z = sum(z_val for _, z_val in observations) / len(observations)
    else:
        baseline_z = float(speaker_overall_z)

    counts: Dict[str, int] = defaultdict(int)
    weights: Dict[str, float] = defaultdict(float)
    weighted_z_sums: Dict[str, float] = defaultdict(float)

    for motion_id, z_val in observations:
        if not motion_id:
            continue
        tag = motion_tags.get(motion_id)
        if not tag:
            continue
        primary = tag.get("primary_topic")
        secondary = tag.get("secondary_topic")

        if isinstance(primary, str) and primary:
            counts[primary] += 1
            weights[primary] += PRIMARY_TOPIC_WEIGHT
            weighted_z_sums[primary] += PRIMARY_TOPIC_WEIGHT * z_val

        if isinstance(secondary, str) and secondary and secondary != primary:
            counts[secondary] += 1
            weights[secondary] += SECONDARY_TOPIC_WEIGHT
            weighted_z_sums[secondary] += SECONDARY_TOPIC_WEIGHT * z_val

    topic_stats: Dict[str, Dict[str, Any]] = {}
    strong_candidates: List[Tuple[float, float, str]] = []
    weak_candidates: List[Tuple[float, float, str]] = []

    for topic in sorted(counts):
        eff_w = weights[topic]
        if eff_w <= 0.0:
            continue
        avg_z = weighted_z_sums[topic] / eff_w
        delta = avg_z - baseline_z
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
