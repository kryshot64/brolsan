"""Scale-aware per-tournament z-scores, 4 FIFA ratings, and Empirical Bayes topic suits."""

from __future__ import annotations

import math
from collections import defaultdict
from typing import Any, Dict, List, Mapping, Optional, Sequence, Tuple

from scraper.models import SpeakerTournamentResult, SpeechRecord, TournamentData, VALID_FORMATS

SHRINKAGE_PRIOR: float = 5.0
RATING_BASE: float = 72.0
RATING_SCALE: float = 10.0
RATING_FLOOR: int = 40
RATING_CEILING: int = 99
WSDC_REPLY_WEIGHT: float = 0.5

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


def effective_weight(result: SpeakerTournamentResult) -> float:
    """Return the speech weight of a tournament result for weighted z-score aggregation."""
    if result.format == "WSDC":
        return float(result.speeches) + WSDC_REPLY_WEIGHT * float(result.reply_speeches)
    return float(result.speeches)


def aggregate_z_score(
    results: Sequence[SpeakerTournamentResult],
    prior: float = SHRINKAGE_PRIOR,
) -> Tuple[float, float]:
    """Compute (shrunk_z, raw_z) across tournament results using speech weights and Bayesian shrinkage."""
    total_weight = 0.0
    weighted_z_sum = 0.0
    for r in results:
        if r.z_score is None:
            continue
        w = effective_weight(r)
        if w <= 0.0:
            continue
        total_weight += w
        weighted_z_sum += w * r.z_score

    if total_weight <= 0.0:
        return 0.0, 0.0

    raw_z = weighted_z_sum / total_weight
    shrunk_z = weighted_z_sum / (total_weight + prior)
    return shrunk_z, raw_z


def z_to_fifa_rating(shrunk_z: float) -> int:
    """Map a shrunk z-score into a FIFA-style 0-99 integer rating clamped to [40, 99]."""
    raw_rating = int(round(RATING_BASE + RATING_SCALE * shrunk_z))
    return max(RATING_FLOOR, min(RATING_CEILING, raw_rating))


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
) -> Tuple[int, Dict[str, Optional[int]], Dict[str, Dict[str, object]]]:
    """Compute overall + KP/WSDC/BP/RP FIFA ratings and per-format stats dictionary."""
    overall_shrunk_z, _ = aggregate_z_score(results, prior=prior)
    overall_rating = z_to_fifa_rating(overall_shrunk_z)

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
                reply_z_num = sum(
                    r.reply_speeches * float(r.reply_z_score)
                    for r in fmt_results
                    if r.reply_speeches > 0 and r.reply_z_score is not None
                )
                reply_z_den = sum(
                    r.reply_speeches
                    for r in fmt_results
                    if r.reply_speeches > 0 and r.reply_z_score is not None
                )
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
