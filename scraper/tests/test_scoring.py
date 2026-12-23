"""Unit tests for scale-aware z-score math and 4 FIFA-style 0-99 ratings."""

import math
import pytest

from scraper.merge import build_debaters_dataset
from scraper.models import SpeakerTournamentResult, SpeechRecord, TournamentData
from scraper.scoring import (
    MIN_TOPIC_SPEECHES,
    RATING_CEILING,
    RATING_FLOOR,
    SHRINKAGE_PRIOR,
    WSDC_REPLY_WEIGHT,
    aggregate_z_score,
    compute_debater_ratings,
    compute_debater_topic_suits,
    compute_ib_tier,
    compute_special_stars,
    compute_tournament_z_scores,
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


def test_fifa_rating_mapping_and_clamping():
    assert z_to_fifa_rating(0.0) == 72
    assert z_to_fifa_rating(2.0) == 92
    assert z_to_fifa_rating(2.7) == 99
    assert z_to_fifa_rating(5.0) == RATING_CEILING  # clamped at 99
    assert z_to_fifa_rating(-3.2) == RATING_FLOOR   # clamped at 40
    assert z_to_fifa_rating(-10.0) == RATING_FLOOR  # clamped at 40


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
    # Politics delta = 0.25, adjusted = (2 / 5) * 0.25 = 0.10 <= 0.15 -> not strong suit
    assert topic_stats["Politics"]["adjusted_delta"] == pytest.approx(0.1)
    assert strong_suits == []
    assert weak_suits == []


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

