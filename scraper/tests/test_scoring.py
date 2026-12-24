"""Unit tests for scale-aware z-score math and 4 FIFA-style 0-99 ratings."""

import math
import pytest

from scraper.merge import (
    build_debaters_dataset,
    collect_greybox_matched_motion_hashes,
    load_opt_out_rules,
)
from scraper.models import SpeakerTournamentResult, SpeechRecord, TournamentData
from scraper.scoring import (
    CHI2_CRIT_DF1,
    CHI2_CRIT_DF3,
    CONSISTENCY_CEIL,
    CONSISTENCY_FLOOR,
    EUROSDC_EVENT_WEIGHT_MULT,
    EUROSDC_EVENT_Z_BOOST,
    MIN_BALANCE_LOO_ROOMS,
    MIN_ROUND_SPEECHES,
    MIN_TOPIC_SPEECHES,
    RATING_BASE,
    RATING_FLOOR,
    RATING_SCALE,
    SHRINKAGE_PRIOR,
    STRONG_SUIT_THRESHOLD,
    TOPIC_SPEAK_MIX_LAMBDA,
    WEAK_SUIT_THRESHOLD,
    WIN_SURPRISE_STD_2TEAM,
    WIN_SURPRISE_STD_BP,
    WSDC_EVENT_WEIGHT_MULT,
    WSDC_EVENT_Z_BOOST,
    WSDC_REPLY_WEIGHT,
    aggregate_motion_balance,
    aggregate_z_score,
    chi2_df1_p_value,
    chi2_df3_p_value,
    compute_2team_chi2,
    compute_bp_friedman_q,
    compute_bp_seat_chi2,
    compute_debater_ratings,
    compute_debater_result_consistency,
    compute_debater_topic_consistency,
    compute_debater_topic_suits,
    compute_format_versatility_bonus,
    compute_ib_tier,
    compute_inactivity_penalty,
    compute_loo_expected_rate,
    compute_recency_multiplier,
    compute_special_stars,
    compute_star_rating_bonus,
    compute_tournament_round_z_scores,
    compute_tournament_z_scores,
    exact_two_sided_binomial_p,
    z_to_fifa_rating,
)


def test_per_tournament_z_scores_keep_wsdc_and_bp_scales_separate():
    # WSDC tournament (60-80 substantive scale): mean = 70.0, std = 2.0
    wsdc = TournamentData(
        name="WSDC Sample",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Alice", "WSDC Sample", "WSDC", "2026", avg_score=72.0, speeches=6),
            SpeakerTournamentResult("Bob", "WSDC Sample", "WSDC", "2026", avg_score=68.0, speeches=6),
        ],
    )
    # BP tournament (50-100 scale): mean = 78.0, std = 2.0
    bp = TournamentData(
        name="BP Sample",
        format="BP",
        date="2025",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Alice", "BP Sample", "BP", "2025", avg_score=80.0, speeches=5),
            SpeakerTournamentResult("Carol", "BP Sample", "BP", "2025", avg_score=76.0, speeches=5),
        ],
    )

    compute_tournament_z_scores(wsdc)
    compute_tournament_z_scores(bp)

    # Even though raw averages are 72 (WSDC) vs 80 (BP), both are exactly +1.0 sigma!
    assert wsdc.results[0].z_score == pytest.approx(1.0)
    assert wsdc.results[1].z_score == pytest.approx(-1.0)
    assert bp.results[0].z_score == pytest.approx(1.0)
    assert bp.results[1].z_score == pytest.approx(-1.0)


def test_wsdc_reply_scores_z_scored_separately_on_30_40_scale():
    # Substantive: mean = 70.0, std = 2.0 -> Alice = +1.0, Bob = -1.0
    # Reply (30-40 scale): mean = 35.0, std = 1.0 -> Alice = +1.0 (36.0), Bob = -1.0 (34.0)
    # Note: if raw reply (36.0) were ever mixed with substantive (72.0), Alice's score would plummet!
    wsdc = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult(
                "Alice", "WSDC 2026", "WSDC", "2026",
                avg_score=72.0, speeches=6, reply_avg_score=36.0, reply_speeches=2,
            ),
            SpeakerTournamentResult(
                "Bob", "WSDC 2026", "WSDC", "2026",
                avg_score=68.0, speeches=6, reply_avg_score=34.0, reply_speeches=2,
            ),
            SpeakerTournamentResult(
                "Dave", "WSDC 2026", "WSDC", "2026",
                avg_score=70.0, speeches=5, reply_avg_score=None, reply_speeches=0,
            ),
        ],
    )
    compute_tournament_z_scores(wsdc)

    alice, bob, dave = wsdc.results
    # Substantive mean=70, std=sqrt((4+4+0)/3) = sqrt(8/3)
    expected_sub_z = 2.0 / math.sqrt(8.0 / 3.0)
    assert alice.substantive_z_score == pytest.approx(expected_sub_z)
    # Reply mean=35, std=1.0 -> Alice reply_z = +1.0
    assert alice.reply_z_score == pytest.approx(1.0)
    assert bob.reply_z_score == pytest.approx(-1.0)
    assert dave.reply_z_score is None

    # Combined WSDC tournament z-score weights substantive by 1.0 and reply by 0.5
    w_sub = 6.0
    w_rep = WSDC_REPLY_WEIGHT * 2.0
    expected_combined = (w_sub * expected_sub_z + w_rep * 1.0) / (w_sub + w_rep)
    assert alice.z_score == pytest.approx(expected_combined)
    assert dave.z_score == pytest.approx(0.0)


def test_zero_std_and_single_speaker_tournament_safe():
    t = TournamentData(
        name="Flat Tournament",
        format="KP",
        date="2026-01-01",
        source="greybox",
        results=[
            SpeakerTournamentResult("A", "Flat Tournament", "KP", "2026-01-01", avg_score=75.0, speeches=4),
            SpeakerTournamentResult("B", "Flat Tournament", "KP", "2026-01-01", avg_score=75.0, speeches=4),
        ],
    )
    compute_tournament_z_scores(t)
    assert t.results[0].z_score == 0.0
    assert t.results[1].z_score == 0.0


def test_bayesian_shrinkage_dampens_low_sample_size():
    # Two speakers both at +2.0 sigma, one with 1 speech vs one with 20 speeches
    one_speech = [
        SpeakerTournamentResult("Newbie", "T1", "KP", "2026", avg_score=85.0, speeches=1, z_score=2.0)
    ]
    veteran = [
        SpeakerTournamentResult("Veteran", "T1", "KP", "2026", avg_score=85.0, speeches=20, z_score=2.0)
    ]
    z_new, raw_new = aggregate_z_score(one_speech)
    z_vet, raw_vet = aggregate_z_score(veteran)

    assert raw_new == pytest.approx(2.0)
    assert raw_vet == pytest.approx(2.0)
    assert z_new == pytest.approx(2.0 * 1.0 / (1.0 + SHRINKAGE_PRIOR))
    assert z_vet == pytest.approx(2.0 * 20.0 / (20.0 + SHRINKAGE_PRIOR))
    assert z_to_fifa_rating(z_vet) > z_to_fifa_rating(z_new)


def test_fifa_rating_mapping_breaks_100_and_clamps_floor():
    assert z_to_fifa_rating(0.0) == int(round(RATING_BASE))  # 74
    assert z_to_fifa_rating(1.0) == int(round(RATING_BASE + RATING_SCALE))  # 87
    assert z_to_fifa_rating(2.0) == 100
    assert z_to_fifa_rating(2.5) > 100  # 100+ bar is breakable (no 99 cap!)
    assert z_to_fifa_rating(1.5, bonus=8.5) > 100
    assert z_to_fifa_rating(-3.2) == RATING_FLOOR  # clamped at 40
    assert z_to_fifa_rating(-10.0) == RATING_FLOOR


def test_versatility_star_bonuses_wsdc_eurosdc_weights_and_goat_inactivity_mechanic():
    # 1. Multi-format versatility edge: 3 formats > 2 formats > 1 format,
    #    and smooth scaling rewards full experience (>=10 speeches) over tiny 1-tournament cameos
    assert compute_format_versatility_bonus(3) > compute_format_versatility_bonus(2) > compute_format_versatility_bonus(1) == 0.0
    assert compute_format_versatility_bonus(3, format_speech_counts=[70, 4, 5]) < compute_format_versatility_bonus(3, format_speech_counts=[70, 20, 20])
    assert compute_format_versatility_bonus(3, format_speech_counts=[70, 20, 20]) == pytest.approx(5.5)

    # 2. Star bonuses: WSDC stars scale linearly and override EuroSDC
    assert compute_star_rating_bonus(0, 0) == 0.0
    assert compute_star_rating_bonus(0, 2) == 1.5
    assert compute_star_rating_bonus(1, 3) == 3.0
    assert compute_star_rating_bonus(3, 0) == 9.0

    # 3. Progressive inactivity decay starting immediately in 2025 (grace=0) vs. WSDC GOAT mechanic
    assert compute_inactivity_penalty(2026, reference_year=2026, has_star=False) == 0.0
    p_2025 = compute_inactivity_penalty(2025, reference_year=2026, has_star=False)
    p_2024 = compute_inactivity_penalty(2024, reference_year=2026, has_star=False)
    p_2020 = compute_inactivity_penalty(2020, reference_year=2026, has_star=False)
    assert 0.0 < p_2025 < p_2024 < p_2020 <= 16.0
    # GOAT mechanic: even 12 years inactive, a WSDC gold-starred debater has ZERO decay
    assert compute_inactivity_penalty(2014, reference_year=2026, has_star=True) == 0.0

    # 4. End-to-end comparison: WSDC/EuroSDC weight & prestige + 3-format bonus break 100,
    #    while inactive KP-only and EuroSDC-only speakers fade and a retired WSDC GOAT does not!
    kp_only_active = [
        SpeakerTournamentResult("KPOnly", "DL", "KP", "2026", 82.0, 40, z_score=1.2)
    ]
    two_fmt_eurosdc = [
        SpeakerTournamentResult("Euro", "DL", "KP", "2026", 82.0, 40, z_score=1.2),
        SpeakerTournamentResult("Euro", "EuroSDC", "WSDC", "2026", 72.0, 6, z_score=0.4, special_event="eurosdc"),
    ]
    three_fmt_wsdc_goat = [
        SpeakerTournamentResult("Goat", "DL", "KP", "2018", 82.0, 40, z_score=1.2),
        SpeakerTournamentResult("Goat", "WSDC 1", "WSDC", "2018", 73.0, 12, z_score=0.6, special_event="wsdc"),
        SpeakerTournamentResult("Goat", "BP", "BP", "2018", 80.0, 12, z_score=1.0),
    ]

    r_kp_active, _, _ = compute_debater_ratings(kp_only_active, last_active_year=2026, reference_year=2026)
    r_kp_retired, _, _ = compute_debater_ratings(kp_only_active, last_active_year=2018, reference_year=2026)
    r_euro_2026, _, _ = compute_debater_ratings(two_fmt_eurosdc, eurosdc_count=1, last_active_year=2026, reference_year=2026)
    r_euro_2025, _, _ = compute_debater_ratings(two_fmt_eurosdc, eurosdc_count=1, last_active_year=2025, reference_year=2026)
    r_goat_retired, _, _ = compute_debater_ratings(
        three_fmt_wsdc_goat, wsdc_count=2, last_active_year=2018, reference_year=2026
    )

    assert WSDC_EVENT_WEIGHT_MULT > EUROSDC_EVENT_WEIGHT_MULT > 1.0
    assert WSDC_EVENT_Z_BOOST > EUROSDC_EVENT_Z_BOOST > 0.0
    assert r_kp_retired < r_kp_active  # retired KP-only decays
    assert r_euro_2026 > r_kp_active   # active EuroSDC + 2-format versatility + star beats KP-only
    assert r_euro_2025 < r_euro_2026   # EuroSDC-only feels the 2025 recency dropoff
    assert r_goat_retired >= 100       # 3-format 2x WSDC GOAT breaks 100 and does NOT fade!


def test_four_fifa_ratings_and_cross_source_merge():
    kp = TournamentData(
        name="Czech League 1",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult("Kryštof Olša", "Czech League 1", "KP", "2026-10-16", 83.0, 5, rank=1, source="greybox"),
            SpeakerTournamentResult("Jan Novák", "Czech League 1", "KP", "2026-10-16", 73.0, 5, rank=2, source="greybox"),
        ],
    )
    wsdc = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Krystof Olsa", "WSDC 2026", "WSDC", "2026", 73.0, 6, rank=10, reply_avg_score=36.5, reply_speeches=2, source="tabbycat"),
            SpeakerTournamentResult("Other Speaker", "WSDC 2026", "WSDC", "2026", 69.0, 6, rank=100, reply_avg_score=34.5, reply_speeches=2, source="tabbycat"),
        ],
        positions={"Krystof Olsa": {"1st": 3, "2nd": 3, "Reply": 2}},
    )

    dataset, _warnings = build_debaters_dataset(
        [kp, wsdc],
        extra_positions={"Kryštof Olša": {"A2": 4, "N1": 1}},
    )

    krystof = next(d for d in dataset["debaters"] if d["id"] == "krystof-olsa")
    assert krystof["display_name"] == "Kryštof Olša"
    assert krystof["formats"] == ["KP", "WSDC"]
    # 5 FIFA ratings: overall + KP, WSDC, BP (null since not spoken), RP (WSDC reply)
    assert isinstance(krystof["overall_rating"], int)
    assert set(krystof["format_ratings"].keys()) == {"KP", "WSDC", "BP", "RP"}
    assert krystof["format_ratings"]["KP"] is not None
    assert krystof["format_ratings"]["WSDC"] is not None
    assert krystof["format_ratings"]["BP"] is None
    assert krystof["format_ratings"]["RP"] is not None
    assert krystof["stats"]["WSDC"]["reply_rating"] == krystof["format_ratings"]["RP"]
    assert krystof["positions_spoken"] == {"1st": 3, "2nd": 3, "A2": 4, "N1": 1, "Reply": 2}
    assert krystof["stats"]["WSDC"]["reply_avg_score"] == pytest.approx(36.5)
    assert len(krystof["recent_tournaments"]) == 2


def test_topic_multi_label_weighting_1_0_primary_and_0_5_secondary():
    motion_tags = {
        "m1": {"primary_topic": "Economics", "secondary_topic": "Politics"},
        "m2": {"primary_topic": "Economics", "secondary_topic": "Politics"},
        "m3": {"primary_topic": "Politics", "secondary_topic": None},
    }
    speeches = [
        SpeechRecord("Alice", "T1", "KP", "2026", 80.0, motion_id="m1", speech_z=1.0),
        SpeechRecord("Alice", "T1", "KP", "2026", 82.0, motion_id="m2", speech_z=2.0),
        SpeechRecord("Alice", "T1", "KP", "2026", 76.0, motion_id="m3", speech_z=0.0),
    ]
    topic_stats, strong_suits, weak_suits = compute_debater_topic_suits(
        speeches, motion_tags, speaker_overall_z=0.5
    )

    # Economics: 2 primary speeches -> effective_weight = 2.0, avg_z = (1.0 + 2.0) / 2.0 = 1.5
    assert topic_stats["Economics"]["speeches_count"] == 2
    assert topic_stats["Economics"]["effective_weight"] == pytest.approx(2.0)
    assert topic_stats["Economics"]["avg_z"] == pytest.approx(1.5)

    # Politics: 2 secondary (0.5 each) + 1 primary (1.0) -> speeches_count = 3, effective_weight = 2.0
    # weighted_z = 0.5*1.0 + 0.5*2.0 + 1.0*0.0 = 1.5 -> avg_z = 1.5 / 2.0 = 0.75
    assert topic_stats["Politics"]["speeches_count"] == 3
    assert topic_stats["Politics"]["effective_weight"] == pytest.approx(2.0)
    assert topic_stats["Politics"]["avg_z"] == pytest.approx(0.75)
    # Politics delta = 0.25, adjusted = (2 / 5) * 0.25 = 0.10 > 0.06 -> qualifies as strong suit
    assert STRONG_SUIT_THRESHOLD == pytest.approx(0.06)
    assert WEAK_SUIT_THRESHOLD == pytest.approx(-0.06)
    assert topic_stats["Politics"]["adjusted_delta"] == pytest.approx(0.1)
    assert strong_suits == ["Politics"]
    assert weak_suits == []

    # Verify below-threshold delta (<= 0.06) is NOT surfaced as a suit
    _, s_flat, w_flat = compute_debater_topic_suits(
        speeches, motion_tags, speaker_overall_z=0.65
    )
    # Politics delta = 0.10 -> adjusted = (2 / 5) * 0.10 = 0.04 <= 0.06
    assert s_flat == []
    assert w_flat == []


def test_other_topic_is_never_surfaced_in_strong_or_weak_suits():
    motion_tags = {
        "m_other_hi": {"primary_topic": "Other", "secondary_topic": None},
        "m_other_lo": {"primary_topic": "Other", "secondary_topic": None},
        "m_econ": {"primary_topic": "Economics", "secondary_topic": None},
        "m_sports": {"primary_topic": "Sports", "secondary_topic": None},
    }
    # High performance on Other (5 speeches at +2.0) and Economics (4 speeches at +1.5),
    # low performance on Sports (4 speeches at -1.5)
    speeches = (
        [SpeechRecord("Alice", "T1", "KP", "2026", 85.0, motion_id="m_other_hi", speech_z=2.0) for _ in range(5)]
        + [SpeechRecord("Alice", "T1", "KP", "2026", 83.0, motion_id="m_econ", speech_z=1.5) for _ in range(4)]
        + [SpeechRecord("Alice", "T1", "KP", "2026", 70.0, motion_id="m_sports", speech_z=-1.5) for _ in range(4)]
    )
    topic_stats, strong_suits, weak_suits = compute_debater_topic_suits(
        speeches, motion_tags, speaker_overall_z=0.0
    )

    assert "Other" in topic_stats
    assert "Other" not in strong_suits
    assert "Other" not in weak_suits
    assert strong_suits == ["Economics"]
    assert weak_suits == ["Sports"]

    # Also test negative Other is excluded from weak_suits
    speeches_neg_other = [
        SpeechRecord("Bob", "T1", "KP", "2026", 65.0, motion_id="m_other_lo", speech_z=-2.5)
        for _ in range(5)
    ]
    _, s2, w2 = compute_debater_topic_suits(speeches_neg_other, motion_tags, speaker_overall_z=0.0)
    assert s2 == []
    assert w2 == []


def test_empirical_bayes_shrinkage_ranks_consistent_10_speeches_above_single_spike():
    motion_tags = {
        "m_spike": {"primary_topic": "Sports", "secondary_topic": None},
        "m_consistent": {"primary_topic": "Economics", "secondary_topic": None},
    }
    speeches = (
        [SpeechRecord("Alice", "T1", "KP", "2026", 90.0, motion_id="m_spike", speech_z=2.5)]
        + [SpeechRecord("Alice", "T1", "KP", "2026", 80.0, motion_id="m_consistent", speech_z=1.0) for _ in range(10)]
    )
    topic_stats, strong_suits, _ = compute_debater_topic_suits(
        speeches, motion_tags, speaker_overall_z=0.0
    )

    # Sports: 1/(1+3) * 2.5 = 0.625
    # Economics: 10/(10+3) * 1.0 = 0.7692
    assert topic_stats["Sports"]["adjusted_delta"] == pytest.approx(0.625)
    assert topic_stats["Economics"]["adjusted_delta"] == pytest.approx(10.0 / 13.0, rel=1e-3)
    assert topic_stats["Economics"]["adjusted_delta"] > topic_stats["Sports"]["adjusted_delta"]

    # And with MIN_TOPIC_SPEECHES = 3, the 1-speech spike doesn't even qualify for strong_suits
    assert MIN_TOPIC_SPEECHES == 3
    assert strong_suits == ["Economics"]


def test_wsdc_same_round_substantive_and_reply_combines_into_single_observation():
    motion_tags = {
        "m_r1": {"primary_topic": "Economics", "secondary_topic": None},
        "m_r2": {"primary_topic": "Economics", "secondary_topic": None},
    }
    # 2 WSDC rounds where the speaker gave BOTH substantive (z=1.5) and reply (z=0.9) on the same motion
    # Combined per round = (1.0 * 1.5 + 0.5 * 0.9) / 1.5 = 1.3; speeches_count must be 2 (NOT 4!)
    speeches = [
        SpeechRecord("Alice", "WSDC 2026", "WSDC", "2026", 73.0, motion_id="m_r1", is_reply=False, round_label="R1", speech_z=1.5),
        SpeechRecord("Alice", "WSDC 2026", "WSDC", "2026", 36.5, motion_id="m_r1", is_reply=True, round_label="R1", speech_z=0.9),
        SpeechRecord("Alice", "WSDC 2026", "WSDC", "2026", 73.0, motion_id="m_r2", is_reply=False, round_label="R2", speech_z=1.5),
        SpeechRecord("Alice", "WSDC 2026", "WSDC", "2026", 36.5, motion_id="m_r2", is_reply=True, round_label="R2", speech_z=0.9),
    ]
    topic_stats, strong_suits, _ = compute_debater_topic_suits(
        speeches, motion_tags, speaker_overall_z=0.0
    )
    assert topic_stats["Economics"]["speeches_count"] == 2
    assert topic_stats["Economics"]["effective_weight"] == pytest.approx(2.0)
    assert topic_stats["Economics"]["avg_z"] == pytest.approx(1.3)
    # Only 2 unique rounds -> must NOT clear MIN_TOPIC_SPEECHES = 3
    assert strong_suits == []


def test_suit_threshold_requires_min_effective_weight_2_0():
    motion_tags = {
        "m_sec": {"primary_topic": "Economics", "secondary_topic": "Politics"},
        "m_pri": {"primary_topic": "Politics", "secondary_topic": None},
    }
    # 3 secondary-only Politics mentions -> speeches_count=3, effective_weight=1.5 (< 2.0) -> excluded!
    sec_only = [
        SpeechRecord("Alice", "T1", "KP", "2026", 84.0, motion_id="m_sec", round_label=f"R{i}", speech_z=2.0)
        for i in range(1, 4)
    ]
    stats1, strong1, _ = compute_debater_topic_suits(sec_only, motion_tags, speaker_overall_z=0.0)
    assert stats1["Politics"]["speeches_count"] == 3
    assert stats1["Politics"]["effective_weight"] == pytest.approx(1.5)
    assert "Politics" not in strong1
    assert "Economics" in strong1

    # 1 primary + 2 secondary Politics mentions -> speeches_count=3, effective_weight=2.0 -> qualifies!
    mixed = [
        SpeechRecord("Bob", "T1", "KP", "2026", 84.0, motion_id="m_sec", round_label="R1", speech_z=2.0),
        SpeechRecord("Bob", "T1", "KP", "2026", 84.0, motion_id="m_sec", round_label="R2", speech_z=2.0),
        SpeechRecord("Bob", "T1", "KP", "2026", 84.0, motion_id="m_pri", round_label="R3", speech_z=2.0),
    ]
    stats2, strong2, _ = compute_debater_topic_suits(mixed, motion_tags, speaker_overall_z=0.0)
    assert stats2["Politics"]["speeches_count"] == 3
    assert stats2["Politics"]["effective_weight"] == pytest.approx(2.0)
    assert "Politics" in strong2


def test_placeholder_speakers_excluded_from_export_but_logged():
    bp = TournamentData(
        name="Zagreb",
        format="BP",
        date="2025",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Real Debater", "Zagreb", "BP", "2025", 80.0, 5, rank=1, source="tabbycat"),
            SpeakerTournamentResult("Swing speaker 1", "Zagreb", "BP", "2025", 74.0, 5, rank=2, source="tabbycat"),
            SpeakerTournamentResult("Speaker 2", "Zagreb", "BP", "2025", 72.0, 5, rank=3, source="tabbycat"),
        ],
    )
    dataset, warnings = build_debaters_dataset([bp])
    assert [d["display_name"] for d in dataset["debaters"]] == ["Real Debater"]
    joined = "\n".join(warnings)
    assert "[PLACEHOLDER_SKIPPED]" in joined
    assert "Swing speaker 1" in joined
    assert "Speaker 2" in joined


def test_opt_out_ids_exclude_profiles_without_affecting_other_debaters():
    kp = TournamentData(
        name="Czech League",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult("Kryštof Olša", "Czech League", "KP", "2026-10-16", 83.0, 5, rank=1, source="greybox"),
            SpeakerTournamentResult("Jan Novák", "Czech League", "KP", "2026-10-16", 73.0, 5, rank=2, source="greybox"),
        ],
    )
    dataset, _ = build_debaters_dataset([kp], opt_out_ids={"jan-novak"})
    assert [d["id"] for d in dataset["debaters"]] == ["krystof-olsa"]
    assert dataset["debaters"][0]["format_ratings"]["RP"] is None


@pytest.mark.parametrize(
    ("total_ib", "expected_tier"),
    [
        (None, "white"),
        (0.0, "white"),
        (24.99, "white"),
        (25.0, "bronze"),
        (49.995, "bronze"),
        (50.0, "silver"),
        (99.999, "silver"),
        (100.0, "gold"),
        (249.999, "gold"),
        (250.0, "ruby"),
        (1252.457, "ruby"),
        (float("nan"), "white"),
    ],
)
def test_ib_tier_gap_free_boundaries(total_ib, expected_tier):
    assert compute_ib_tier(total_ib) == expected_tier


def test_special_stars_wsdc_overrides_eurosdc_and_eurosdc_collapses_to_one():
    assert compute_special_stars(0, 0) == ("none", 0)
    assert compute_special_stars(0, 1) == ("silver", 1)
    assert compute_special_stars(0, 3) == ("silver", 1)
    assert compute_special_stars(1, 0) == ("gold", 1)
    assert compute_special_stars(1, 3) == ("gold", 1)
    assert compute_special_stars(2, 0) == ("gold", 2)
    assert compute_special_stars(3, 2) == ("gold", 3)


def test_special_event_distinct_editions_and_explicit_tag_only():
    # Tagged WSDC editions (with duplicate tab for WSDC 2026 to test deduplication)
    wsdc_2025 = TournamentData(
        name="WSDC 2025",
        format="WSDC",
        date="2025",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Alice", "WSDC 2025", "WSDC", "2025", 72.0, 6, source="tabbycat"),
            SpeakerTournamentResult("JudgeOnly", "WSDC 2025", "WSDC", "2025", 0.0, 0, reply_speeches=0, source="tabbycat"),
        ],
    )
    wsdc_2026 = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Alice", "WSDC 2026", "WSDC", "2026", 73.0, 5, reply_avg_score=36.0, reply_speeches=2, source="tabbycat"),
        ],
    )
    wsdc_2026_dup = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Alice", "WSDC 2026", "WSDC", "2026", 73.0, 5, source="tabbycat"),
        ],
    )
    # Two distinct EuroSDC editions for Bob (and Alice also spoke at both)
    euro_2024 = TournamentData(
        name="EuroSDC 2024",
        format="WSDC",
        date="2024",
        source="tabbycat",
        special_event="eurosdc",
        results=[
            SpeakerTournamentResult("Alice", "EuroSDC 2024", "WSDC", "2024", 71.0, 5, source="tabbycat"),
            SpeakerTournamentResult("Bob", "EuroSDC 2024", "WSDC", "2024", 70.0, 5, source="tabbycat"),
        ],
    )
    euro_2025 = TournamentData(
        name="EuroSDC 2025",
        format="WSDC",
        date="2025",
        source="tabbycat",
        special_event="eurosdc",
        results=[
            SpeakerTournamentResult("Alice", "EuroSDC 2025", "WSDC", "2025", 71.5, 5, source="tabbycat"),
            SpeakerTournamentResult("Bob", "EuroSDC 2025", "WSDC", "2025", 70.5, 5, source="tabbycat"),
        ],
    )
    # Untagged WSDC-named Open / Trials must NOT grant national-team stars
    wsdc_open = TournamentData(
        name="WSDC Open Trials 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event=None,
        results=[
            SpeakerTournamentResult("Carol", "WSDC Open Trials 2026", "WSDC", "2026", 72.0, 6, source="tabbycat"),
            SpeakerTournamentResult("Bob", "WSDC Open Trials 2026", "WSDC", "2026", 71.0, 6, source="tabbycat"),
        ],
    )

    dataset, _ = build_debaters_dataset(
        [wsdc_2025, wsdc_2026, wsdc_2026_dup, euro_2024, euro_2025, wsdc_open],
        ib_by_speaker={"Alice": 251.992, "Bob": 84.6},
    )
    by_name = {d["display_name"]: d for d in dataset["debaters"]}

    # Alice: 2 distinct WSDC editions (duplicate 2026 tab deduplicated), 2 EuroSDC editions -> 2 golden stars
    assert by_name["Alice"]["wsdc_count"] == 2
    assert by_name["Alice"]["eurosdc_count"] == 2
    assert compute_special_stars(by_name["Alice"]["wsdc_count"], by_name["Alice"]["eurosdc_count"]) == ("gold", 2)
    assert by_name["Alice"]["total_ib"] == pytest.approx(251.992)
    assert by_name["Alice"]["ib_tier"] == "ruby"

    # Bob: 0 WSDC (untagged WSDC Open ignored!), 2 EuroSDC -> collapses to 1 silver star
    assert by_name["Bob"]["wsdc_count"] == 0
    assert by_name["Bob"]["eurosdc_count"] == 2
    assert compute_special_stars(by_name["Bob"]["wsdc_count"], by_name["Bob"]["eurosdc_count"]) == ("silver", 1)
    assert by_name["Bob"]["total_ib"] == pytest.approx(84.6)
    assert by_name["Bob"]["ib_tier"] == "silver"

    # Carol: only spoke in untagged WSDC Open Trials -> 0 stars, null IB -> white
    assert by_name["Carol"]["wsdc_count"] == 0
    assert by_name["Carol"]["eurosdc_count"] == 0
    assert by_name["Carol"]["total_ib"] is None
    assert by_name["Carol"]["ib_tier"] == "white"

    # JudgeOnly: 0 speeches -> 0 stars
    assert by_name["JudgeOnly"]["wsdc_count"] == 0


def test_ib_lookup_prefers_exact_source_speaker_id_over_name_collision():
    kp = TournamentData(
        name="Czech League",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult(
                "Jan Novotný", "Czech League", "KP", "2026-10-16", 78.0, 4,
                source="greybox", source_speaker_id="3559",
            ),
        ],
    )
    # Both IDs normalize to "jan novotny", with 2317 having higher IB; ID 3559 must win!
    dataset, _ = build_debaters_dataset(
        [kp],
        ib_by_source_id={"2317": 178.91, "3559": 87.8},
        ib_by_speaker={'Jan "Mensa" Novotný': 178.91, "Jan Novotný": 87.8},
    )
    jan = dataset["debaters"][0]
    assert jan["total_ib"] == pytest.approx(87.8)
    assert jan["ib_tier"] == "silver"


def test_greybox_only_keeps_international_opponents_in_z_scores_but_strips_from_export():
    kp = TournamentData(
        name="Czech League 1",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult(
                "Kryštof Olša", "Czech League 1", "KP", "2026-10-16", 82.0, 4,
                source="greybox", source_speaker_id="3619",
            ),
            SpeakerTournamentResult(
                "Jan Novák", "Czech League 1", "KP", "2026-10-16", 74.0, 4,
                source="greybox", source_speaker_id="4000",
            ),
        ],
    )
    # WSDC field: 1 Czech speaker (73.0) + 2 international opponents (71.0, 69.0) -> mean=71.0, std=sqrt(8/3)
    wsdc = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Krystof Olsa", "WSDC 2026", "WSDC", "2026", 73.0, 6, source="tabbycat"),
            SpeakerTournamentResult("International One", "WSDC 2026", "WSDC", "2026", 71.0, 6, source="tabbycat"),
            SpeakerTournamentResult("International Two", "WSDC 2026", "WSDC", "2026", 69.0, 6, source="tabbycat"),
        ],
    )

    dataset, _ = build_debaters_dataset([kp, wsdc], greybox_only=True)

    # International opponents MUST be excluded from exported debaters.json
    exported_names = {d["display_name"] for d in dataset["debaters"]}
    assert exported_names == {"Kryštof Olša", "Jan Novák"}
    assert dataset["_audit"]["excluded_non_greybox_speakers"] == 2

    # Yet Kryštof's WSDC z-score MUST have been computed against all 3 speakers (not 0.0 from a 1-speaker field!)
    krystof = next(d for d in dataset["debaters"] if d["id"] == "krystof-olsa")
    expected_wsdc_z = 2.0 / math.sqrt(8.0 / 3.0)
    wsdc_entry = next(t for t in krystof["recent_tournaments"] if t["name"] == "WSDC 2026")
    assert wsdc_entry["z_score"] == pytest.approx(expected_wsdc_z, abs=1e-3)
    assert krystof["wsdc_count"] == 1
    assert krystof["last_active_year"] == 2026


def test_collision_guard_blocks_over_4_year_span_and_duplicate_greybox_names():
    # Old Greybox speaker active only in 2012-2014 + two distinct Greybox speakers both named "Jan Novotný"
    kp_2014 = TournamentData(
        name="DL 2014",
        format="KP",
        date="2014-03-10",
        source="greybox",
        results=[
            SpeakerTournamentResult("Petr Starý", "DL 2014", "KP", "2014-03-10", 78.0, 4, source="greybox", source_speaker_id="101"),
            SpeakerTournamentResult("Karel Mladý", "DL 2014", "KP", "2014-03-10", 74.0, 4, source="greybox", source_speaker_id="102"),
        ],
    )
    kp_2025 = TournamentData(
        name="DL 2025",
        format="KP",
        date="2025-10-15",
        source="greybox",
        results=[
            SpeakerTournamentResult('Jan "Mensa" Novotný', "DL 2025", "KP", "2025-10-15", 80.0, 4, source="greybox", source_speaker_id="2317"),
            SpeakerTournamentResult("Jan Novotný", "DL 2025", "KP", "2025-10-15", 76.0, 4, source="greybox", source_speaker_id="3559"),
        ],
    )
    # Tabbycat 2026:
    # - "Petr Stary" is 12 years after 2014 (> 4 years) -> MUST NOT auto-merge!
    # - "Jan Novotny" matches 2 distinct Greybox profiles -> MUST NOT auto-merge!
    tab_2026 = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Petr Stary", "WSDC 2026", "WSDC", "2026", 73.0, 6, source="tabbycat"),
            SpeakerTournamentResult("Jan Novotny", "WSDC 2026", "WSDC", "2026", 72.0, 6, source="tabbycat"),
        ],
    )

    dataset, warnings = build_debaters_dataset([kp_2014, kp_2025, tab_2026], greybox_only=True)
    by_id = {d["id"]: d for d in dataset["debaters"]}

    # Petr Starý stays KP-only (no WSDC merged, last_active_year=2014)
    assert by_id["petr-stary"]["formats"] == ["KP"]
    assert by_id["petr-stary"]["wsdc_count"] == 0
    assert by_id["petr-stary"]["last_active_year"] == 2014

    # Both Jan Novotný profiles stay distinct and neither gets WSDC merged
    jan_profiles = [d for d in dataset["debaters"] if d["display_name"] == "Jan Novotný"]
    assert len(jan_profiles) == 2
    assert all(d["formats"] == ["KP"] and d["wsdc_count"] == 0 for d in jan_profiles)

    joined = "\n".join(warnings)
    assert "[COLLISION_CAREER_SPAN]" in joined
    assert "[COLLISION_DUPLICATE_GREYBOX_NAME]" in joined
    assert dataset["_audit"]["collision_warnings"] == 2


def test_opt_out_txt_excludes_clovek_id_and_normalized_name_ignoring_comments(tmp_path):
    opt_file = tmp_path / "opt_out.txt"
    opt_file.write_text(
        "# Comment line to ignore\n"
        "\n"
        "clovek_id:3619\n"
        "   # Indented comment\n"
        "julie domanska\n",
        encoding="utf-8",
    )
    cids, names = load_opt_out_rules(txt_path=opt_file, json_path=tmp_path / "missing.json")
    assert cids == {"3619"}
    assert "julie domanska" in names

    kp = TournamentData(
        name="DL 2026",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult("Kryštof Olša", "DL 2026", "KP", "2026-10-16", 83.0, 4, source="greybox", source_speaker_id="3619"),
            SpeakerTournamentResult("Julie Domanská", "DL 2026", "KP", "2026-10-16", 80.0, 4, source="greybox", source_speaker_id="3538"),
            SpeakerTournamentResult("Jonáš Houdek", "DL 2026", "KP", "2026-10-16", 79.0, 4, source="greybox", source_speaker_id="4393"),
        ],
    )
    dataset, _ = build_debaters_dataset(
        [kp],
        opt_out_ids=names,
        opt_out_clovek_ids=cids,
        greybox_only=True,
    )
    assert [d["display_name"] for d in dataset["debaters"]] == ["Jonáš Houdek"]
    assert dataset["_audit"]["excluded_opt_out_speakers"] == 2


def test_collect_greybox_matched_motion_hashes_skips_non_greybox_tabbycat_rooms():
    kp = TournamentData(
        name="DL 2026",
        format="KP",
        date="2026-10-16",
        source="greybox",
        results=[
            SpeakerTournamentResult("Kryštof Olša", "DL 2026", "KP", "2026-10-16", 83.0, 4, source="greybox", source_speaker_id="3619"),
        ],
        speeches=[
            SpeechRecord("Kryštof Olša", "DL 2026", "KP", "2026-10-16", 83.0, motion_id="h_kp", source="greybox", source_speaker_id="3619"),
        ],
    )
    wsdc = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Krystof Olsa", "WSDC 2026", "WSDC", "2026", 73.0, 4, source="tabbycat"),
            SpeakerTournamentResult("International Only", "WSDC 2026", "WSDC", "2026", 71.0, 4, source="tabbycat"),
        ],
        speeches=[
            SpeechRecord("Krystof Olsa", "WSDC 2026", "WSDC", "2026", 73.0, motion_id="h_tab_matched", source="tabbycat"),
            SpeechRecord("International Only", "WSDC 2026", "WSDC", "2026", 71.0, motion_id="h_tab_unused", source="tabbycat"),
        ],
    )
    matched, skipped = collect_greybox_matched_motion_hashes([kp, wsdc])
    assert matched == {"h_kp", "h_tab_matched"}
    assert skipped == {"h_tab_unused"}


def test_name_disambiguation_pins_duplicate_greybox_name_without_loosening_guard():
    kp = TournamentData(
        name="DL 2024",
        format="KP",
        date="2024-03-24",
        source="greybox",
        results=[
            SpeakerTournamentResult("Matěj Marek", "DL 2024", "KP", "2024-03-24", 82.0, 4, source="greybox", source_speaker_id="2991"),
            SpeakerTournamentResult("Matěj Marek", "DL 2024", "KP", "2024-03-24", 77.0, 4, source="greybox", source_speaker_id="4224"),
            SpeakerTournamentResult("Jan Novotný", "DL 2024", "KP", "2024-03-24", 79.0, 4, source="greybox", source_speaker_id="2317"),
            SpeakerTournamentResult("Jan Novotný", "DL 2024", "KP", "2024-03-24", 75.0, 4, source="greybox", source_speaker_id="3559"),
        ],
    )
    tab = TournamentData(
        name="Prague Debate Spring 2024",
        format="WSDC",
        date="2024",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Matej Marek", "Prague Debate Spring 2024", "WSDC", "2024", 73.0, 6, source="tabbycat"),
            SpeakerTournamentResult("Jan Novotny", "Prague Debate Spring 2024", "WSDC", "2024", 71.0, 6, source="tabbycat"),
        ],
    )

    dataset, warnings = build_debaters_dataset(
        [kp, tab],
        ib_by_source_id={"2991": 258.15, "4224": 49.6},
        greybox_only=True,
        name_disambiguation={"matej marek": "2991"},
    )
    mareks = [d for d in dataset["debaters"] if d["display_name"] == "Matěj Marek"]
    open_gate = next(d for d in mareks if d["total_ib"] == pytest.approx(258.15))
    kepler = next(d for d in mareks if d["total_ib"] == pytest.approx(49.6))

    assert open_gate["formats"] == ["KP", "WSDC"]
    assert kepler["formats"] == ["KP"]

    # Unpinned duplicate name (Jan Novotný) MUST still be blocked by the collision guard!
    jans = [d for d in dataset["debaters"] if d["display_name"] == "Jan Novotný"]
    assert all(d["formats"] == ["KP"] for d in jans)
    assert any("[COLLISION_DUPLICATE_GREYBOX_NAME]" in w and "Jan Novotny" in w for w in warnings)
    assert not any("Matej Marek" in w for w in warnings)


def test_name_disambiguation_supports_middle_name_alias_pin():
    kp = TournamentData(
        name="DL 2022",
        format="KP",
        date="2022-03-20",
        source="greybox",
        results=[
            SpeakerTournamentResult("Charlotte Comstock", "DL 2022", "KP", "2022-03-20", 78.0, 4, source="greybox", source_speaker_id="3270"),
        ],
    )
    wsdc = TournamentData(
        name="WSDC 2023",
        format="WSDC",
        date="2023",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Charlotte Mireya Comstock", "WSDC 2023", "WSDC", "2023", 71.28, 3, source="tabbycat"),
        ],
    )
    dataset, _ = build_debaters_dataset(
        [kp, wsdc],
        greybox_only=True,
        name_disambiguation={"charlotte mireya comstock": "3270"},
    )
    assert len(dataset["debaters"]) == 1
    charlotte = dataset["debaters"][0]
    assert charlotte["formats"] == ["KP", "WSDC"]
    assert charlotte["wsdc_count"] == 1
    assert charlotte["last_active_year"] == 2023


def test_per_format_recency_weighting_reduces_novice_year_drag():
    # Multiplier decays by 0.60 per year within a format and floors at 0.15
    assert compute_recency_multiplier(2026, 2026) == pytest.approx(1.0)
    assert compute_recency_multiplier(2025, 2026) == pytest.approx(0.60)
    assert compute_recency_multiplier(2024, 2026) == pytest.approx(0.36)
    assert compute_recency_multiplier(2020, 2026) == pytest.approx(0.15)

    # A rising speaker (2021 novice at -0.5 -> 2026 peak at +1.8) must score much higher
    # than an unweighted lifetime average (+0.65), and higher than a declining speaker with swapped years.
    rising = [
        SpeakerTournamentResult("Rising", "DL 2021", "KP", "2021-10-01", 72.0, 20, z_score=-0.5),
        SpeakerTournamentResult("Rising", "DL 2026", "KP", "2026-10-01", 83.0, 20, z_score=1.8),
    ]
    declining = [
        SpeakerTournamentResult("Declining", "DL 2021", "KP", "2021-10-01", 83.0, 20, z_score=1.8),
        SpeakerTournamentResult("Declining", "DL 2026", "KP", "2026-10-01", 72.0, 20, z_score=-0.5),
    ]
    shrunk_rising, raw_rising = aggregate_z_score(rising)
    shrunk_declining, raw_declining = aggregate_z_score(declining)
    assert raw_rising > 1.3  # well above unweighted +0.65
    assert shrunk_rising > shrunk_declining

    # Format-relative: a retired KP veteran (2023 peak) who later enters 2025 BP keeps full 1.0 weight on 2023 KP!
    retired_kp_then_bp = [
        SpeakerTournamentResult("Vet", "DL 2023", "KP", "2023-04-01", 83.0, 20, z_score=1.5),
        SpeakerTournamentResult("Vet", "BP 2025", "BP", "2025", 77.0, 5, z_score=0.2),
    ]
    _, raw_vet = aggregate_z_score(retired_kp_then_bp)
    # 2023 KP weight=20*1.0, 2025 BP weight=5*1.0 -> exact (20*1.5 + 5*0.2)/25 = 1.24
    assert raw_vet == pytest.approx(1.24)


def test_manual_special_events_stack_distinct_wsdc_stars_and_respect_disambiguation():
    kp = TournamentData(
        name="DL 2022",
        format="KP",
        date="2022-03-20",
        source="greybox",
        results=[
            SpeakerTournamentResult("Nicolas Ivanov", "DL 2022", "KP", "2022-03-20", 83.0, 4, source="greybox", source_speaker_id="2500"),
            SpeakerTournamentResult("Matěj Marek", "DL 2022", "KP", "2022-03-20", 82.0, 4, source="greybox", source_speaker_id="2991"),
            SpeakerTournamentResult("Matěj Marek", "DL 2022", "KP", "2024-03-20", 78.0, 4, source="greybox", source_speaker_id="4224"),
        ],
    )
    wsdc_2023 = TournamentData(
        name="WSDC 2023",
        format="WSDC",
        date="2023",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Nicolas Ivanov", "WSDC 2023", "WSDC", "2023", 71.8, 8, source="tabbycat"),
        ],
    )
    manual_events = [
        {"name": "WSDC 2022", "year": 2022, "special_event": "wsdc", "speakers": ["Nicolas Ivanov"]},
        {"name": "WSDC 2021", "year": 2021, "special_event": "wsdc", "speakers": ["Nicolas Ivanov", "Matej Marek", "Viktor Riha"]},
    ]
    dataset, _ = build_debaters_dataset(
        [kp, wsdc_2023],
        ib_by_source_id={"2500": 469.9, "2991": 258.15, "4224": 49.6},
        greybox_only=True,
        name_disambiguation={"matej marek": "2991"},
        manual_special_events=manual_events,
    )
    by_ib = {d["total_ib"]: d for d in dataset["debaters"]}
    # Nicolas gets WSDC 2021 + 2022 + 2023 = 3 distinct WSDC stars
    assert by_ib[469.9]["wsdc_count"] == 3
    # Open Gate Matěj Marek (2991) gets 1 WSDC star; Kepler (4224) gets 0
    assert by_ib[258.15]["wsdc_count"] == 1
    assert by_ib[49.6]["wsdc_count"] == 0


def test_fifa_ratings_strictly_invariant_to_win_loss_and_motion_balance():
    def _make_tournaments(with_balance_and_wl: bool):
        kp = TournamentData(
            name="DL 2026",
            format="KP",
            date="2026-03-10",
            source="greybox",
            results=[
                SpeakerTournamentResult("Alice", "DL 2026", "KP", "2026-03-10", 84.0, 4, source="greybox", source_speaker_id="1"),
                SpeakerTournamentResult("Bob", "DL 2026", "KP", "2026-03-10", 74.0, 4, source="greybox", source_speaker_id="2"),
            ],
            speeches=[
                SpeechRecord(
                    "Alice", "DL 2026", "KP", "2026-03-10", 84.0, motion_id="m1", round_label="R1",
                    source="greybox", source_speaker_id="1",
                    side="prop" if with_balance_and_wl else None,
                    result=0.0 if with_balance_and_wl else None,
                    room_id="gb:1" if with_balance_and_wl else None,
                ),
                SpeechRecord(
                    "Bob", "DL 2026", "KP", "2026-03-10", 74.0, motion_id="m1", round_label="R1",
                    source="greybox", source_speaker_id="2",
                    side="opp" if with_balance_and_wl else None,
                    result=1.0 if with_balance_and_wl else None,
                    room_id="gb:1" if with_balance_and_wl else None,
                ),
            ],
            motion_balance=(
                {"m1": {"format": "KP", "rooms": 20, "prop_wins": 18.0, "opp_wins": 2.0}}
                if with_balance_and_wl
                else {}
            ),
        )
        return [kp]

    ds_plain, _ = build_debaters_dataset(_make_tournaments(False), greybox_only=True)
    ds_wl, _ = build_debaters_dataset(_make_tournaments(True), greybox_only=True)

    for d1, d2 in zip(ds_plain["debaters"], ds_wl["debaters"]):
        assert d1["id"] == d2["id"]
        assert d1["overall_rating"] == d2["overall_rating"]
        assert d1["format_ratings"] == d2["format_ratings"]
        assert d1["stats"] == d2["stats"]


def test_full_field_round_z_separate_sub_reply_and_min_round_speeches_fallback():
    assert MIN_ROUND_SPEECHES == 6
    # Tabbycat WSDC:
    # - R1 substantive: 6 speeches [68, 69, 70, 71, 72, 74] -> uses R1 round distribution
    # - R1 reply (30-40 scale): 6 speeches [33, 34, 35, 35, 36, 37] -> separate reply distribution!
    # - R2 substantive: only 4 speeches (< 6) -> must fall back cleanly to tournament speech_z!
    wsdc = TournamentData(
        name="WSDC RoundZ",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult(f"S{i}", "WSDC RoundZ", "WSDC", "2026", 70.0 + i, 2, source="tabbycat")
            for i in range(6)
        ],
        speeches=[
            SpeechRecord(f"S{i}", "WSDC RoundZ", "WSDC", "2026", sc, motion_id="m_r1", is_reply=False, round_label="R1", source="tabbycat")
            for i, sc in enumerate([68.0, 69.0, 70.0, 71.0, 72.0, 74.0])
        ]
        + [
            SpeechRecord(f"S{i}", "WSDC RoundZ", "WSDC", "2026", sc, motion_id="m_r1", is_reply=True, round_label="R1", source="tabbycat")
            for i, sc in enumerate([33.0, 34.0, 35.0, 35.0, 36.0, 37.0])
        ]
        + [
            SpeechRecord(f"S{i}", "WSDC RoundZ", "WSDC", "2026", sc, motion_id="m_r2", is_reply=False, round_label="R2", source="tabbycat")
            for i, sc in enumerate([76.0, 77.0, 78.0, 79.0])
        ],
    )
    compute_tournament_z_scores(wsdc)

    r1_subs = [s for s in wsdc.speeches if s.round_label == "R1" and not s.is_reply]
    r1_reps = [s for s in wsdc.speeches if s.round_label == "R1" and s.is_reply]
    r2_subs = [s for s in wsdc.speeches if s.round_label == "R2"]

    # R1 substantive mean = 70.6667 (NOT dragged up by R2's 76-79 or down by 33-37 replies!)
    r1_sub_mean = sum(s.score for s in r1_subs) / 6.0
    r1_sub_std = math.sqrt(sum((s.score - r1_sub_mean) ** 2 for s in r1_subs) / 6.0)
    assert r1_subs[5].round_z == pytest.approx((74.0 - r1_sub_mean) / r1_sub_std)
    assert r1_subs[5].round_z != pytest.approx(r1_subs[5].speech_z)

    # R1 reply normalized strictly on 30-40 scale: mean=35.0, std=sqrt((4+1+0+0+1+4)/6)=sqrt(10/6)
    assert r1_reps[5].round_z == pytest.approx(2.0 / math.sqrt(10.0 / 6.0))

    # R2 has only 4 speeches (< MIN_ROUND_SPEECHES=6) -> exact fallback to speech_z
    for s in r2_subs:
        assert s.round_z == pytest.approx(s.speech_z)

    # Greybox: groups by (motion_id, is_reply) and falls back to speech_z on std == 0
    gb = TournamentData(
        name="DL Flat",
        format="KP",
        date="2026-03-01",
        source="greybox",
        speeches=[
            SpeechRecord(f"G{i}", "DL Flat", "KP", "2026-03-01", 80.0, motion_id="m_flat", round_label=f"d:{i}", source="greybox")
            for i in range(6)
        ]
        + [
            SpeechRecord("G_hi", "DL Flat", "KP", "2026-03-01", 90.0, motion_id="m_small", round_label="d:99", source="greybox")
        ],
    )
    compute_tournament_z_scores(gb)
    for s in gb.speeches:
        assert s.round_z == pytest.approx(s.speech_z)


def test_kp_wsdc_motion_balance_exact_binomial_chi2_and_loo_guard():
    # Exact two-sided binomial p-value for N <= 30 via math.comb
    assert exact_two_sided_binomial_p(10, 10) == pytest.approx(2.0 / 1024.0)
    assert exact_two_sided_binomial_p(0, 10) == pytest.approx(2.0 / 1024.0)
    assert exact_two_sided_binomial_p(5, 10) == pytest.approx(1.0)
    assert exact_two_sided_binomial_p(5.5, 10.0) == pytest.approx(1.0)  # 5.5 vs 4.5 with 1 draw
    # For N > 30: asymptotic erfc(sqrt(chi2/2))
    chi2_big = compute_2team_chi2(30.0, 10.0)  # (20^2)/40 = 10.0
    assert chi2_big == pytest.approx(10.0)
    assert chi2_df1_p_value(chi2_big, n_rooms=40.0, prop_wins=30.0) == pytest.approx(math.erfc(math.sqrt(5.0)))

    # LOO guard: N = 6 -> N' = 5 (< MIN_BALANCE_LOO_ROOMS=6) -> exact 0.50 fallback
    assert MIN_BALANCE_LOO_ROOMS == 6
    bal_small = {"format": "KP", "rooms": 6, "prop_wins": 6.0, "opp_wins": 0.0}
    assert compute_loo_expected_rate(bal_small, fmt="KP", side="prop", result=1.0) == pytest.approx(0.5)
    assert compute_loo_expected_rate(bal_small, fmt="KP", side="opp", result=0.0) == pytest.approx(0.5)

    # LOO subtraction eliminates self-contamination:
    # Global: 11 rooms (9 prop wins, 2 opp wins).
    # Room r where prop won -> LOO remaining = 10 rooms (8 prop, 2 opp) -> chi2_loo = 36/10 = 3.6
    bal_11 = {"format": "WSDC", "rooms": 11, "prop_wins": 9.0, "opp_wins": 2.0}
    chi2_loo = 36.0 / 10.0
    w = chi2_loo / (chi2_loo + CHI2_CRIT_DF1)
    expected_prop = 0.5 + w * (0.8 - 0.5)
    assert compute_loo_expected_rate(bal_11, fmt="WSDC", side="prop", result=1.0) == pytest.approx(expected_prop)
    # Opp losing in that same room leaves identical LOO totals (8 prop, 2 opp) -> expected_opp = 1 - expected_prop
    assert compute_loo_expected_rate(bal_11, fmt="WSDC", side="opp", result=0.0) == pytest.approx(1.0 - expected_prop)


def test_bp_friedman_q_asymptotic_p_and_loo_seat_rate():
    # Balanced seats across 10 rooms -> Q = 0, p = 1.0
    assert compute_bp_friedman_q({"OG": 15.0, "OO": 15.0, "CG": 15.0, "CO": 15.0}, 10.0) == pytest.approx(0.0)
    assert chi2_df3_p_value(0.0) == pytest.approx(1.0)

    # Extreme skew across 10 rooms: OG=30, OO=20, CG=10, CO=0 -> SS = 225+25+25+225 = 500 -> Q = (3/50)*500 = 30.0
    q_extreme = compute_bp_friedman_q({"OG": 30.0, "OO": 20.0, "CG": 10.0, "CO": 0.0}, 10.0)
    assert q_extreme == pytest.approx(30.0)
    expected_p = math.erfc(math.sqrt(15.0)) + math.sqrt(60.0 / math.pi) * math.exp(-15.0)
    assert chi2_df3_p_value(q_extreme) == pytest.approx(expected_p)

    # LOO fallback when N' < 6 (6 rooms -> 5 remaining)
    bp_small = {
        "format": "BP",
        "rooms": 6,
        "seats": {"OG": [18.0, 6], "OO": [12.0, 6], "CG": [6.0, 6], "CO": [0.0, 6]},
    }
    assert compute_loo_expected_rate(bp_small, fmt="BP", side="OG", result=1.0) == pytest.approx(0.5)

    # LOO for 11 rooms where OG got 1st (result=1.0 -> raw=3.0): remaining N'=10, OG_rem=27 -> r_bar=2.7/3=0.9
    # Exact per-seat 1-df chi2 LOO depends ONLY on OG's own LOO total (zero other-seat leakage, zero omnibus contamination)
    bp_11 = {
        "format": "BP",
        "rooms": 11,
        "seats": {"OG": [30.0, 11], "OO": [20.0, 11], "CG": [10.0, 11], "CO": [6.0, 11]},
    }
    chi2_og_loo = compute_bp_seat_chi2(27.0, 10.0)
    w_og = chi2_og_loo / (chi2_og_loo + CHI2_CRIT_DF1)
    expected_og = 0.5 + w_og * ((27.0 / 10.0) / 3.0 - 0.5)
    assert compute_loo_expected_rate(bp_11, fmt="BP", side="OG", result=1.0) == pytest.approx(expected_og)

    # Zero leakage & zero omnibus cross-contamination:
    # Massive OG/CO skew (O'=(3, 17, 13, 27) over 10 rooms) must NOT contaminate insignificant OO (17 vs 15)!
    bp_skewed_og_co = {
        "format": "BP",
        "rooms": 11,
        "seats": {"OG": [4.0, 11], "OO": [19.0, 11], "CG": [14.0, 11], "CO": [29.0, 11]},
    }
    # OO got 2nd (raw=2.0) -> remaining OO = 17 over 10 rooms -> chi2 = 4/12.5 = 0.32 -> tiny w ~ 0.077 -> stays ~0.505
    oo_loo = compute_loo_expected_rate(bp_skewed_og_co, fmt="BP", side="OO", result=2.0 / 3.0)
    assert abs(oo_loo - 0.5) < 0.01

    # Incomplete seat counts: CO missing from 2 of 10 fair rooms (all seats average exact 1.5 pts) -> Q == 0.0!
    assert (
        compute_bp_friedman_q(
            {"OG": 15.0, "OO": 15.0, "CG": 15.0, "CO": 12.0},
            10.0,
            seat_counts={"OG": 10, "OO": 10, "CG": 10, "CO": 8},
        )
        == pytest.approx(0.0)
    )

    # Global aggregation sums across multiple tournaments
    t1 = TournamentData("BP1", "BP", "2025", "tabbycat", motion_balance={"m_bp": bp_small})
    t2 = TournamentData("BP2", "BP", "2026", "tabbycat", motion_balance={"m_bp": bp_small})
    agg = aggregate_motion_balance([t1, t2])
    assert agg[("m_bp", "BP")]["rooms"] == 12
    assert agg[("m_bp", "BP")]["seats"]["OG"] == [36.0, 12]
    assert agg[("m_bp", "BP")]["expected_seats"]["OG"] > 0.85


def test_convex_topic_blend_scaling_centering_wsdc_collapse_and_missing_wl_fallback():
    assert TOPIC_SPEAK_MIX_LAMBDA == pytest.approx(0.65)
    assert WIN_SURPRISE_STD_2TEAM == pytest.approx(0.50)
    assert WIN_SURPRISE_STD_BP == pytest.approx(0.373)

    tags = {
        "m_econ": {"primary_topic": "Economics", "secondary_topic": None},
        "m_law": {"primary_topic": "Law & Criminal Justice", "secondary_topic": None},
    }
    # Balanced motion (10-10) -> LOO expected rate stays ~0.50 (close to 0.5)
    # Use 20 rooms, 10 prop / 10 opp so LOO for win -> 9/10 (chi2=1/19) -> exact computable p_hat
    bal = {
        ("m_econ", "KP"): {"format": "KP", "rooms": 4, "prop_wins": 2.0, "opp_wins": 2.0},  # N'<6 -> exact 0.50
        ("m_law", "KP"): {"format": "KP", "rooms": 4, "prop_wins": 2.0, "opp_wins": 2.0},   # N'<6 -> exact 0.50
        ("m_econ", "BP"): {"format": "BP", "rooms": 4, "seats": {"OG": [6.0, 4], "OO": [6.0, 4], "CG": [6.0, 4], "CO": [6.0, 4]}},
        ("m_law", "BP"): {"format": "BP", "rooms": 4, "seats": {"OG": [6.0, 4], "OO": [6.0, 4], "CG": [6.0, 4], "CO": [6.0, 4]}},
    }

    # KP tournament: 2 rounds -> Econ (round_z=+1.0, win=1.0), Law (round_z=-1.0, loss=0.0)
    # Tournament mean z = 0.0 -> S_econ = +1.0, S_law = -1.0
    # Win surprises = +0.5, -0.5 -> tournament mean = 0.0 -> W_econ = +0.5/0.50 = +1.0, W_law = -1.0
    # Strict convex blend: M_econ = 0.65*(+1.0) + 0.35*(+1.0) = +1.0
    kp_speeches = [
        SpeechRecord("A", "T_KP", "KP", "2026", 85.0, motion_id="m_econ", round_label="R1", speech_z=0.1, round_z=1.0, side="prop", result=1.0),
        SpeechRecord("A", "T_KP", "KP", "2026", 75.0, motion_id="m_law", round_label="R2", speech_z=-0.1, round_z=-1.0, side="opp", result=0.0),
    ]
    kp_deltas = {}
    compute_debater_topic_suits(kp_speeches, tags, motion_balance=bal, speech_deltas_out=kp_deltas)
    assert kp_deltas[0] == pytest.approx((1.0, 1.0, 1.0))
    assert kp_deltas[1] == pytest.approx((-1.0, -1.0, -1.0))

    # BP tournament: 2 rounds -> Econ (round_z=0.0, 1st -> res=1.0), Law (round_z=0.0, 4th -> res=0.0)
    # S = 0.0; surprises = +0.5, -0.5; W_bp = +0.5 / 0.373 -> M_econ = 0.35 * (0.5 / 0.373)
    bp_speeches = [
        SpeechRecord("A", "T_BP", "BP", "2026", 80.0, motion_id="m_econ", round_label="R1", speech_z=0.0, round_z=0.0, side="OG", result=1.0),
        SpeechRecord("A", "T_BP", "BP", "2026", 80.0, motion_id="m_law", round_label="R2", speech_z=0.0, round_z=0.0, side="CO", result=0.0),
    ]
    bp_deltas = {}
    compute_debater_topic_suits(bp_speeches, tags, motion_balance=bal, speech_deltas_out=bp_deltas)
    expected_w_bp = 0.5 / WIN_SURPRISE_STD_BP
    assert bp_deltas[0][0] == pytest.approx(0.0)
    assert bp_deltas[0][1] == pytest.approx(expected_w_bp, abs=1e-4)
    assert bp_deltas[0][2] == pytest.approx(0.35 * expected_w_bp, abs=1e-4)

    # WSDC same-round sub + reply collapse uses standardized round_z (NOT raw 72 vs 36!) + missing W/L fallback (1.0 * S_r)
    wsdc_speeches = [
        SpeechRecord("A", "T_W", "WSDC", "2026", 72.0, motion_id="m_econ", is_reply=False, round_label="R1", speech_z=0.0, round_z=1.5, side=None, result=None),
        SpeechRecord("A", "T_W", "WSDC", "2026", 36.0, motion_id="m_econ", is_reply=True, round_label="R1", speech_z=0.0, round_z=0.9, side=None, result=None),
        SpeechRecord("A", "T_W", "WSDC", "2026", 68.0, motion_id="m_law", is_reply=False, round_label="R2", speech_z=0.0, round_z=-0.7, side=None, result=None),
    ]
    w_deltas = {}
    w_stats, _, _ = compute_debater_topic_suits(wsdc_speeches, tags, motion_balance=bal, speech_deltas_out=w_deltas)
    # R1 collapsed z = (1.0*1.5 + 0.5*0.9)/1.5 = 1.3; R2 z = -0.7; tournament mean = (1.3 - 0.7)/2 = 0.3
    # S_R1 = 1.3 - 0.3 = +1.0; missing side/result -> win_delta=None, combined_delta = 1.0 * S_R1 = +1.0
    assert w_stats["Economics"]["speeches_count"] == 1
    assert w_stats["Economics"]["avg_z"] == pytest.approx(1.3)
    assert w_deltas[0] == (1.0, None, 1.0)
    assert w_deltas[1] == (1.0, None, 1.0)  # both sub and reply rows receive identical collapsed-round delta
    assert w_deltas[2] == (-1.0, None, -1.0)


def test_recent_tournaments_include_cumulative_rating_after():
    t1 = TournamentData(
        name="DL 2024",
        format="KP",
        date="2024-03-01",
        source="greybox",
        results=[
            SpeakerTournamentResult("Anna Nová", "DL 2024", "KP", "2024-03-01", 72.0, 4, source="greybox", source_speaker_id="101"),
            SpeakerTournamentResult("Opponent One", "DL 2024", "KP", "2024-03-01", 80.0, 4, source="greybox", source_speaker_id="102"),
        ],
    )
    t2 = TournamentData(
        name="DL 2025",
        format="KP",
        date="2025-03-01",
        source="greybox",
        results=[
            SpeakerTournamentResult("Anna Nová", "DL 2025", "KP", "2025-03-01", 85.0, 4, source="greybox", source_speaker_id="101"),
            SpeakerTournamentResult("Opponent One", "DL 2025", "KP", "2025-03-01", 75.0, 4, source="greybox", source_speaker_id="102"),
        ],
    )
    t3 = TournamentData(
        name="WSDC 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Anna Nova", "WSDC 2026", "WSDC", "2026", 73.0, 6, source="tabbycat"),
            SpeakerTournamentResult("International", "WSDC 2026", "WSDC", "2026", 70.0, 6, source="tabbycat"),
        ],
    )
    dataset, _ = build_debaters_dataset([t1, t2, t3], greybox_only=True)
    anna = next(d for d in dataset["debaters"] if d["id"] == "anna-nova")
    by_name = {t["name"]: t["rating_after"] for t in anna["recent_tournaments"]}
    assert by_name["DL 2024"] < by_name["DL 2025"] < by_name["WSDC 2026"]
    assert by_name["WSDC 2026"] == anna["overall_rating"]


def test_topic_consistency_penalizes_specialists_rewards_all_rounders_and_excludes_other():
    # All-rounder: tight deltas across 4 qualifying topics
    all_rounder_stats = {
        "Economics": {"speeches_count": 15, "effective_weight": 14.0, "adjusted_delta": 0.03},
        "Politics": {"speeches_count": 12, "effective_weight": 11.0, "adjusted_delta": -0.02},
        "Philosophy & Religion": {"speeches_count": 10, "effective_weight": 9.5, "adjusted_delta": 0.01},
        "Environment": {"speeches_count": 8, "effective_weight": 8.0, "adjusted_delta": -0.02},
        "Other": {"speeches_count": 5, "effective_weight": 5.0, "adjusted_delta": -0.85},  # must be ignored!
    }
    # Specialist: weak in Economics (-0.30), strong in Philosophy & Religion (+0.32)
    specialist_stats = {
        "Economics": {"speeches_count": 15, "effective_weight": 14.0, "adjusted_delta": -0.30},
        "Politics": {"speeches_count": 12, "effective_weight": 11.0, "adjusted_delta": 0.02},
        "Philosophy & Religion": {"speeches_count": 10, "effective_weight": 9.5, "adjusted_delta": 0.32},
        "Environment": {"speeches_count": 8, "effective_weight": 8.0, "adjusted_delta": -0.05},
    }
    # Insufficient sample (< 3 qualifying topics)
    sparse_stats = {
        "Economics": {"speeches_count": 5, "effective_weight": 5.0, "adjusted_delta": 0.25},
        "Politics": {"speeches_count": 4, "effective_weight": 4.0, "adjusted_delta": -0.25},
        "Environment": {"speeches_count": 2, "effective_weight": 2.0, "adjusted_delta": 0.10},  # n < 3
    }

    ar_score, ar_var, ar_n = compute_debater_topic_consistency(all_rounder_stats)
    sp_score, sp_var, sp_n = compute_debater_topic_consistency(specialist_stats)
    low_score, low_var, low_n = compute_debater_topic_consistency(sparse_stats)

    assert ar_n == 4
    assert sp_n == 4
    assert low_n == 2
    assert ar_score is not None and sp_score is not None
    assert CONSISTENCY_FLOOR <= sp_score < ar_score <= CONSISTENCY_CEIL
    assert ar_var < sp_var
    assert low_score is None and low_var is None


def test_result_consistency_recency_protects_veterans_and_populates_per_tournament_scores():
    # Steady speaker: tight round-to-round spread across both tournaments, plus huge skill jump from 2021 to 2026
    # (career growth from -0.8 -> +1.6 MUST NOT penalize consistency because variance is within-tournament!)
    steady_growing = [
        SpeechRecord("Steady", "DL 2021", "KP", "2021-03-01", 72.0, round_label="R1", round_z=-0.9),
        SpeechRecord("Steady", "DL 2021", "KP", "2021-03-01", 73.0, round_label="R2", round_z=-0.8),
        SpeechRecord("Steady", "DL 2021", "KP", "2021-03-01", 74.0, round_label="R3", round_z=-0.7),
        SpeechRecord("Steady", "DL 2026", "KP", "2026-03-01", 84.0, round_label="R1", round_z=1.5),
        SpeechRecord("Steady", "DL 2026", "KP", "2026-03-01", 85.0, round_label="R2", round_z=1.6),
        SpeechRecord("Steady", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R3", round_z=1.7),
    ]
    # Volatile speaker: wild round-to-round swings in 2026
    volatile = [
        SpeechRecord("Vol", "DL 2021", "KP", "2021-03-01", 75.0, round_label="R1", round_z=0.0),
        SpeechRecord("Vol", "DL 2021", "KP", "2021-03-01", 75.0, round_label="R2", round_z=0.1),
        SpeechRecord("Vol", "DL 2026", "KP", "2026-03-01", 90.0, round_label="R1", round_z=2.0),
        SpeechRecord("Vol", "DL 2026", "KP", "2026-03-01", 65.0, round_label="R2", round_z=-1.6),
        SpeechRecord("Vol", "DL 2026", "KP", "2026-03-01", 88.0, round_label="R3", round_z=1.5),
        SpeechRecord("Vol", "DL 2026", "KP", "2026-03-01", 66.0, round_label="R4", round_z=-1.4),
    ]
    # Experienced speaker who was volatile as a novice in 2020 but rock-steady in 2025-2026
    # vs reversed (steady in 2020, volatile in 2025-2026) -> recency MUST reward the maturing veteran!
    maturing_vet = [
        SpeechRecord("Vet", "DL 2020", "KP", "2020-03-01", 85.0, round_label="R1", round_z=1.6),
        SpeechRecord("Vet", "DL 2020", "KP", "2020-03-01", 65.0, round_label="R2", round_z=-1.5),
        SpeechRecord("Vet", "DL 2020", "KP", "2020-03-01", 84.0, round_label="R3", round_z=1.4),
        SpeechRecord("Vet", "DL 2026", "KP", "2026-03-01", 82.0, round_label="R1", round_z=1.1),
        SpeechRecord("Vet", "DL 2026", "KP", "2026-03-01", 82.5, round_label="R2", round_z=1.2),
        SpeechRecord("Vet", "DL 2026", "KP", "2026-03-01", 83.0, round_label="R3", round_z=1.3),
    ]
    newly_volatile = [
        SpeechRecord("Reg", "DL 2020", "KP", "2020-03-01", 82.0, round_label="R1", round_z=1.1),
        SpeechRecord("Reg", "DL 2020", "KP", "2020-03-01", 82.5, round_label="R2", round_z=1.2),
        SpeechRecord("Reg", "DL 2020", "KP", "2020-03-01", 83.0, round_label="R3", round_z=1.3),
        SpeechRecord("Reg", "DL 2026", "KP", "2026-03-01", 85.0, round_label="R1", round_z=1.6),
        SpeechRecord("Reg", "DL 2026", "KP", "2026-03-01", 65.0, round_label="R2", round_z=-1.5),
        SpeechRecord("Reg", "DL 2026", "KP", "2026-03-01", 84.0, round_label="R3", round_z=1.4),
    ]

    s_score, s_var, s_nt, s_per_t = compute_debater_result_consistency(steady_growing)
    v_score, v_var, v_nt, v_per_t = compute_debater_result_consistency(volatile)
    m_score, m_var, _, _ = compute_debater_result_consistency(maturing_vet)
    r_score, r_var, _, _ = compute_debater_result_consistency(newly_volatile)

    assert s_nt == 2 and v_nt == 2
    assert s_score is not None and v_score is not None
    assert CONSISTENCY_FLOOR <= v_score < s_score <= CONSISTENCY_CEIL
    assert s_var < v_var
    assert ("DL 2026", "KP") in s_per_t
    assert s_per_t[("DL 2026", "KP")][0] > v_per_t[("DL 2026", "KP")][0]
    # Maturing veteran whose inconsistency was 6 years ago beats a speaker volatile today
    assert m_score > r_score
    assert m_var < r_var

    # Regression: a 3-day weekend tournament (Fri/Sat/Sun distinct speech dates) MUST stay 1 tournament!
    weekend = [
        SpeechRecord("Wk", "Weekend Cup 2026", "KP", "2026-03-13", 82.0, round_label="R1", round_z=1.0),
        SpeechRecord("Wk", "Weekend Cup 2026", "KP", "2026-03-14", 82.5, round_label="R2", round_z=1.1),
        SpeechRecord("Wk", "Weekend Cup 2026", "KP", "2026-03-14", 82.0, round_label="R3", round_z=1.0),
        SpeechRecord("Wk", "Weekend Cup 2026", "KP", "2026-03-15", 83.0, round_label="R4", round_z=1.2),
        SpeechRecord("Wk", "Weekend Cup 2026", "KP", "2026-03-15", 82.0, round_label="R5", round_z=1.0),
    ]
    wk_score, wk_var, wk_nt, wk_per_t = compute_debater_result_consistency(weekend)
    assert wk_nt == 1
    assert wk_per_t[("Weekend Cup 2026", "KP")][2] == 5
    assert wk_score is not None and wk_var is not None


def test_consistency_scores_exported_on_profile_without_altering_fifa_ratings():
    kp = TournamentData(
        name="DL 2026",
        format="KP",
        date="2026-03-10",
        source="greybox",
        results=[
            SpeakerTournamentResult("Alice", "DL 2026", "KP", "2026-03-10", 82.0, 5, source="greybox", source_speaker_id="1"),
            SpeakerTournamentResult("Bob", "DL 2026", "KP", "2026-03-10", 74.0, 5, source="greybox", source_speaker_id="2"),
        ],
        speeches=[
            SpeechRecord("Alice", "DL 2026", "KP", "2026-03-10", sc, round_label=f"R{i}", source="greybox", source_speaker_id="1")
            for i, sc in enumerate([81.5, 82.0, 82.0, 82.5, 82.0], start=1)
        ]
        + [
            SpeechRecord("Bob", "DL 2026", "KP", "2026-03-10", sc, round_label=f"R{i}", source="greybox", source_speaker_id="2")
            for i, sc in enumerate([64.0, 84.0, 66.0, 82.0, 74.0], start=1)
        ],
    )
    dataset, _ = build_debaters_dataset([kp], greybox_only=True)
    by_name = {d["display_name"]: d for d in dataset["debaters"]}
    alice = by_name["Alice"]
    bob = by_name["Bob"]

    # Both have 5 rounds in 1 tournament (total_df = 4 >= MIN_RESULT_CONSISTENCY_DF)
    assert alice["result_consistency"] is not None
    assert bob["result_consistency"] is not None
    assert alice["result_consistency"] > bob["result_consistency"]
    assert alice["recent_tournaments"][0]["consistency"] == alice["result_consistency"] or isinstance(
        alice["recent_tournaments"][0]["consistency"], int
    )
    assert alice["recent_tournaments"][0]["consistency"] > bob["recent_tournaments"][0]["consistency"]
    # Topic consistency is None when no tagged topics exist
    assert alice["topic_consistency"] is None
    assert alice["topic_consistency_topics"] == 0


def test_comeback_monotonicity_no_shrinkage_collapse_or_bombing_bonus():
    # Elite debater: 20 speeches in 2020 at +1.5 sigma -> rating 90
    elite_2020 = [
        SpeakerTournamentResult("Elite", "BP 2020", "BP", "2020", 83.0, 20, z_score=1.5)
    ]
    z_before, _ = aggregate_z_score(elite_2020)
    r_before = z_to_fifa_rating(z_before)

    # Returning in 2026 and matching +1.5 (or excelling at +2.5) MUST NOT drop rating!
    elite_match = elite_2020 + [
        SpeakerTournamentResult("Elite", "BP 2026", "BP", "2026", 83.0, 1, z_score=1.5)
    ]
    elite_peak = elite_2020 + [
        SpeakerTournamentResult("Elite", "BP 2026", "BP", "2026", 87.0, 1, z_score=2.5)
    ]
    r_match = z_to_fifa_rating(aggregate_z_score(elite_match)[0])
    r_peak = z_to_fifa_rating(aggregate_z_score(elite_peak)[0])
    assert r_match >= r_before
    assert r_peak > r_before

    # Weak debater: 20 speeches in 2020 at -1.5 sigma -> rating 58
    # Returning in 2026 and bombing worse (-2.0 sigma) MUST strictly drop (never gain points!)
    weak_2020 = [
        SpeakerTournamentResult("Weak", "BP 2020", "BP", "2020", 70.0, 20, z_score=-1.5)
    ]
    weak_bomb = weak_2020 + [
        SpeakerTournamentResult("Weak", "BP 2026", "BP", "2026", 67.0, 1, z_score=-2.0)
    ]
    assert z_to_fifa_rating(aggregate_z_score(weak_bomb)[0]) < z_to_fifa_rating(aggregate_z_score(weak_2020)[0])


def test_outround_and_partial_field_buckets_do_not_truncate_finalists_round_z():
    # 24-speech KP tournament: 18 inround speeches (scores 65..82) + 6 Final speeches (scores 83..88)
    # Without the outround guard, the 6-speech Final would be re-centered to mean=0 so 84 gets -0.88!
    inround_scores = [65.0 + i for i in range(18)]
    final_scores = [83.0, 84.0, 85.0, 86.0, 87.0, 88.0]
    kp = TournamentData(
        name="Czech Nationals KP",
        format="KP",
        date="2026-04-01",
        source="greybox",
        speeches=[
            SpeechRecord(f"S{i}", "Czech Nationals KP", "KP", "2026-04-01", sc, motion_id="m_inround", round_label=f"d:{i}", source="greybox")
            for i, sc in enumerate(inround_scores)
        ]
        + [
            SpeechRecord(f"F{i}", "Czech Nationals KP", "KP", "2026-04-01", sc, motion_id="m_final", round_label=f"d:fin{i}", source="greybox")
            for i, sc in enumerate(final_scores)
        ],
    )
    compute_tournament_z_scores(kp)
    final_speeches = [s for s in kp.speeches if s.motion_id == "m_final"]
    # Final bucket (6 < 0.5 * 18) must fall back to full-field speech_z -> ALL finalists stay strongly positive!
    for s in final_speeches:
        assert s.round_z == pytest.approx(s.speech_z)
        assert s.round_z > 0.8

    # Also test explicit Tabbycat outround label ("Grand Final" with 8 speeches in BP)
    bp = TournamentData(
        name="EUDC BP",
        format="BP",
        date="2026",
        source="tabbycat",
        speeches=[
            SpeechRecord(f"I{i}", "EUDC BP", "BP", "2026", 70.0 + (i % 8), round_label="R1", source="tabbycat")
            for i in range(16)
        ]
        + [
            SpeechRecord(f"F{i}", "EUDC BP", "BP", "2026", 83.0 + 0.5 * i, round_label="Grand Final", source="tabbycat")
            for i in range(8)
        ],
    )
    compute_tournament_z_scores(bp)
    for s in bp.speeches:
        if s.round_label == "Grand Final":
            assert s.round_z == pytest.approx(s.speech_z)
            assert s.round_z > 0.8


def test_topic_suits_undefeated_no_attenuation_and_repeated_single_topic_kp_handling():
    tags = {
        "m_env": {"primary_topic": "Environment", "secondary_topic": None},
        "m_pol": {"primary_topic": "Politics", "secondary_topic": None},
    }
    bal = {}

    # 1. Undefeated (5-0) tournament on balanced motions -> zero win variance -> falls back to 1.0 * S_r (NOT 0.65 * S_r!)
    undefeated = [
        SpeechRecord("A", "T_Undef", "KP", "2026", 86.0, motion_id="m_env", round_label="R1", round_z=1.5, side="prop", result=1.0),
        SpeechRecord("A", "T_Undef", "KP", "2026", 78.0, motion_id="m_pol", round_label="R2", round_z=0.5, side="opp", result=1.0),
    ]
    deltas_u = {}
    compute_debater_topic_suits(undefeated, tags, motion_balance=bal, speech_deltas_out=deltas_u)
    assert deltas_u[0] == (0.5, None, 0.5)   # exact 1.0 * S_r, NOT 0.65 * 0.5 = 0.325!
    assert deltas_u[1] == (-0.5, None, -0.5)

    # 2. Repeated prepared-motion KP tournament (3 Environment rounds at +1.5 + 1 Politics round at +0.3):
    #    Topic-balanced macro-mean = (1.5 + 0.3)/2 = 0.9 -> symmetric +0.60 / -0.60 (NOT +0.30 / -0.90!)
    repeated_kp = [
        SpeechRecord("A", "T_Rep", "KP", "2026", 85.0, motion_id="m_env", round_label="R1", round_z=1.5),
        SpeechRecord("A", "T_Rep", "KP", "2026", 85.0, motion_id="m_env", round_label="R2", round_z=1.5),
        SpeechRecord("A", "T_Rep", "KP", "2026", 85.0, motion_id="m_env", round_label="R3", round_z=1.5),
        SpeechRecord("A", "T_Rep", "KP", "2026", 77.0, motion_id="m_pol", round_label="R4", round_z=0.3),
    ]
    deltas_r = {}
    compute_debater_topic_suits(repeated_kp, tags, motion_balance=bal, speech_deltas_out=deltas_r)
    assert deltas_r[0][0] == pytest.approx(0.6)
    assert deltas_r[3][0] == pytest.approx(-0.6)

    # 3. Single-topic 2-round KP tournament alongside another tournament: must fall back to career mean (NOT 0.00!)
    single_topic = [
        SpeechRecord("A", "T_SingleEnv", "KP", "2026", 88.0, motion_id="m_env", round_label="R1", round_z=2.0),
        SpeechRecord("A", "T_SingleEnv", "KP", "2026", 88.0, motion_id="m_env", round_label="R2", round_z=2.0),
        SpeechRecord("A", "T_Other", "KP", "2026", 75.0, motion_id="m_pol", round_label="R1", round_z=0.0),
        SpeechRecord("A", "T_Other", "KP", "2026", 75.0, motion_id="m_pol", round_label="R2", round_z=0.0),
    ]
    deltas_s = {}
    compute_debater_topic_suits(single_topic, tags, motion_balance=bal, speech_deltas_out=deltas_s)
    # Career mean = 1.0 -> Environment gets +1.0 (not 0.0!), Politics gets -1.0
    assert deltas_s[0][0] == pytest.approx(1.0)
    assert deltas_s[2][0] == pytest.approx(-1.0)


def test_dersimonian_laird_topic_consistency_does_not_penalize_small_sample_generalists():
    # Flat generalist (true tau=0) at W_T=3 across 5 topics with realistic sampling noise
    # (std of sample mean = sqrt(0.3389 / 3) = 0.336 -> deltas +/- 0.25 within noise expectation!)
    small_generalist = {
        "Economics": {"speeches_count": 3, "effective_weight": 3.0, "delta_vs_own_baseline": 0.20},
        "Politics": {"speeches_count": 3, "effective_weight": 3.0, "delta_vs_own_baseline": -0.20},
        "Environment": {"speeches_count": 3, "effective_weight": 3.0, "delta_vs_own_baseline": 0.15},
        "Sports": {"speeches_count": 3, "effective_weight": 3.0, "delta_vs_own_baseline": -0.15},
        "Education & Academia": {"speeches_count": 3, "effective_weight": 3.0, "delta_vs_own_baseline": 0.0},
    }
    # Under DerSimonian-Laird, Q = 3*(0.04+0.04+0.0225+0.0225) = 0.375 < 4 * 0.3389 = 1.356 -> tau2_hat = 0!
    g_score, g_std, g_n = compute_debater_topic_consistency(small_generalist)
    assert g_n == 5
    assert g_score is not None and g_score >= 75  # NOT penalized below prior by W_T=3 noise!


def test_result_consistency_normalizes_kp_vs_wsdc_and_reply_collapse_baselines():
    # A KP speaker with std=0.747 (KP baseline) and a WSDC collapsed sub+reply speaker with std=0.520
    # (WSDC collapsed baseline) represent IDENTICAL relative consistency -> both must map to ~74!
    def _two_point_speeches(name, fmt, std_target, with_reply=False):
        # 2 rounds at +/- std_target/sqrt(2) have exact unbiased sample std == std_target!
        d = std_target / math.sqrt(2.0)
        out = []
        for t_idx in (1, 2):
            for r_idx, z in ((1, d), (2, -d)):
                out.append(
                    SpeechRecord(name, f"{fmt}_{t_idx}", fmt, "2026", 75.0, round_label=f"R{r_idx}", round_z=z, is_reply=False)
                )
                if with_reply:
                    out.append(
                        SpeechRecord(name, f"{fmt}_{t_idx}", fmt, "2026", 35.0, round_label=f"R{r_idx}", round_z=z, is_reply=True)
                    )
        return out

    kp_score, kp_var, _, _ = compute_debater_result_consistency(_two_point_speeches("KP", "KP", 0.747))
    wsdc_sub_score, wsdc_sub_var, _, _ = compute_debater_result_consistency(_two_point_speeches("WSub", "WSDC", 0.610))
    wsdc_col_score, wsdc_col_var, _, _ = compute_debater_result_consistency(
        _two_point_speeches("WCol", "WSDC", 0.520, with_reply=True)
    )
    assert kp_score == 74
    assert wsdc_sub_score == 74
    assert wsdc_col_score == 74
    assert kp_var == pytest.approx(0.69, abs=0.005)
    assert wsdc_col_var == pytest.approx(0.69, abs=0.005)


def test_bp_rivals_use_pairwise_head_to_head_matching_h2h_compare():
    # Alice finishes 3rd (result=1/3) and Bob finishes 4th (result=0.0) in 4 shared BP rooms.
    # Previously, Alice's Rival card showed 0-4 (33%) while H2H showed 4-0 (100%)!
    # Now Alice's Rival entry for Bob MUST show 4-0 (100%) and Bob's for Alice MUST show 0-4 (0%)!
    kp_anchor = TournamentData(
        name="KP Anchor",
        format="KP",
        date="2026-01-01",
        source="greybox",
        results=[
            SpeakerTournamentResult("Alice", "KP Anchor", "KP", "2026-01-01", 80.0, 2, source="greybox", source_speaker_id="100"),
            SpeakerTournamentResult("Bob", "KP Anchor", "KP", "2026-01-01", 78.0, 2, source="greybox", source_speaker_id="200"),
        ],
    )
    bp = TournamentData(
        name="BP H2H",
        format="BP",
        date="2026-03-01",
        source="tabbycat",
        pre_scored=True,
        results=[
            SpeakerTournamentResult("Alice", "BP H2H", "BP", "2026-03-01", 76.0, 4, source="tabbycat", z_score=0.0),
            SpeakerTournamentResult("Bob", "BP H2H", "BP", "2026-03-01", 74.0, 4, source="tabbycat", z_score=-0.5),
        ],
        speeches=[
            SpeechRecord("Alice", "BP H2H", "BP", "2026-03-01", 76.0, round_label=f"R{i}", source="tabbycat", side="CG", result=1.0 / 3.0, room_id=f"bp:{i}", speech_z=0.0, round_z=0.0, opponents=["200"])
            for i in range(1, 5)
        ]
        + [
            SpeechRecord("Bob", "BP H2H", "BP", "2026-03-01", 74.0, round_label=f"R{i}", source="tabbycat", side="CO", result=0.0, room_id=f"bp:{i}", speech_z=-0.5, round_z=-0.5, opponents=["100"])
            for i in range(1, 5)
        ],
    )
    dataset, _ = build_debaters_dataset([kp_anchor, bp], greybox_only=True)
    by_id = {d["id"]: d for d in dataset["debaters"]}
    alice_rival_bob = next(r for r in by_id["alice"]["rivals"] if r["id"] == "bob")
    bob_rival_alice = next(r for r in by_id["bob"]["rivals"] if r["id"] == "alice")

    assert alice_rival_bob["wins"] == 4 and alice_rival_bob["losses"] == 0 and alice_rival_bob["win_rate"] == pytest.approx(1.0)
    assert bob_rival_alice["wins"] == 0 and bob_rival_alice["losses"] == 4 and bob_rival_alice["win_rate"] == pytest.approx(0.0)



