"""Offline unit tests for Kartičky v4.0 Fantasy Debate mechanics (zero network calls)."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict, List

import pytest

from scraper.fantasy_pricing import (
    DEFAULT_BUDGET,
    EXTRA_TRANSFER_COST,
    build_eligible_set,
    build_gold_star_set,
    build_price_table,
    compute_transfer_diff,
    has_gold_star,
    is_captain_eligible,
    is_draft_eligible,
    price_from_ovr,
    settle_transfers,
    validate_roster,
)
from scraper.fantasy_score import (
    compile_split,
    extract_event_speeches,
    score_manager_event,
    speaker_perf_points,
)


def _deb(
    deb_id: str,
    ovr: int,
    *,
    tourns: int = 4,
    recent_tournaments: List[Dict[str, Any]] | None = None,
) -> Dict[str, Any]:
    rts = (
        recent_tournaments
        if recent_tournaments is not None
        else [{"name": f"Past T{i}", "format": "KP", "date": "2025-10-01", "z_score": 0.0} for i in range(tourns)]
    )
    return {
        "id": deb_id,
        "display_name": deb_id.replace("-", " ").title(),
        "overall_rating": ovr,
        "last_active_year": 2026,
        "recent_tournaments": rts,
    }


def _sp(
    m_idx: int | None,
    t_idx: int,
    date: str,
    fmt: str,
    round_label: str,
    side: str | None,
    result: float | None,
    result_label: str,
    score: float,
    room_id: str | None = "gb:1",
    is_reply: bool = False,
) -> List[Any]:
    return [m_idx, t_idx, date, fmt, round_label, side, result, result_label, score, 0.0, 0.0, 0.0, room_id, is_reply]


# ---------------------------------------------------------------------------
# 1. Calibrated 100.0M Pricing Curve & Draft Eligibility Floor
# ---------------------------------------------------------------------------


def test_calibrated_100m_pricing_and_three_target_archetypes():
    assert price_from_ovr(60) == 5.0
    assert price_from_ovr(75) == 10.0
    assert price_from_ovr(85) == 17.0
    assert price_from_ovr(95) == 28.0
    assert price_from_ovr(100) == 41.0
    assert price_from_ovr(104) == 51.5

    # Archetype A: 1 Petr Kosička (104) + 4 low/mid silvers (76, 77, 78, 79) <= 100.0M
    cost_a = price_from_ovr(104) + price_from_ovr(76) + price_from_ovr(77) + price_from_ovr(78) + price_from_ovr(79)
    assert 95.0 <= cost_a <= DEFAULT_BUDGET

    # Archetype B: 2 WSDC attendees (96, 95) + 3 mid silvers (79, 80, 81) <= 100.0M
    cost_b = price_from_ovr(96) + price_from_ovr(95) + price_from_ovr(79) + price_from_ovr(80) + price_from_ovr(81)
    assert 95.0 <= cost_b <= DEFAULT_BUDGET

    # Archetype C: 3 Golds (91, 90, 89) + 2 high silvers (83, 83) <= 100.0M
    cost_c = price_from_ovr(91) + price_from_ovr(90) + price_from_ovr(89) + price_from_ovr(83) + price_from_ovr(83)
    assert 95.0 <= cost_c <= DEFAULT_BUDGET

    # Anti-stack: Petr (104) + Kryštof (100) + 3 min (5.0M) > 100.0M
    cost_stack = price_from_ovr(104) + price_from_ovr(100) + 3 * price_from_ovr(60)
    assert cost_stack > DEFAULT_BUDGET


def test_draft_eligibility_floor_rejects_novices_under_2_tournaments():
    debs = [
        _deb("vet-1", 88, tourns=10),
        _deb("vet-2", 82, tourns=5),
        _deb("vet-3", 78, tourns=2),
        _deb("vet-4", 76, tourns=3),
        _deb("rookie-1", 62, tourns=1),  # INELIGIBLE (<2 tournaments)
        _deb("rookie-0", 60, tourns=0),  # INELIGIBLE
    ]
    assert is_draft_eligible(debs[2]) is True
    assert is_draft_eligible(debs[4]) is False
    assert is_draft_eligible(debs[5]) is False

    prices = build_price_table(debs)
    elig = build_eligible_set(debs)
    res = validate_roster(
        ["vet-1", "vet-2", "vet-3"],
        ["vet-4", "rookie-1"],
        "vet-1",
        prices,
        eligible_ids=elig,
    )
    assert not res.valid
    assert any("Ineligible" in e for e in res.errors)


def test_transfer_diff_free_reshuffle_vs_paid_swaps():
    r1 = ["a", "b", "c", "d", "e"]
    # Reshuffling same 5 (different captain/starter/sub order) -> 0 transfers!
    assert compute_transfer_diff(r1, ["e", "d", "c", "b", "a"])["transfer_count"] == 0
    # Initial draft -> 0 transfers
    assert compute_transfer_diff(None, r1)["transfer_count"] == 0
    # 2 buy/sell swaps with 1 free transfer -> 1 paid (-8 pts)
    diff = compute_transfer_diff(r1, ["a", "b", "c", "x", "y"])
    assert diff["transfer_count"] == 2
    settled = settle_transfers(diff["transfer_count"], available_free_transfers=1)
    assert settled["free_used"] == 1
    assert settled["paid_transfers"] == 1
    assert settled["penalty_points"] == EXTRA_TRANSFER_COST
    assert settled["remaining_free_transfers"] == 0


# ---------------------------------------------------------------------------
# 2. Itemized Scoring, Top-4 Giant Killer, Imbalanced Win, Synergy, Double Bonus
# ---------------------------------------------------------------------------


def test_full_itemized_receipt_top4_giant_killer_and_double_bonus_excludes_synergy():
    t_name = "DL Weekend 2026"
    # Build 6 teams so Top 4 is strictly well-defined:
    # Teams T1..T4 win 2 rounds each (Top 4); T5 (alice+bob) wins 1 round (beats T1 in R1!) & loses 1 round; T6 loses 2.
    debs = {
        "alice": _deb("alice", 86, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-11-06", "z_score": 1.6},
        ]),
        "bob": _deb("bob", 80, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-11-06", "z_score": 0.55},
        ]),
        "charlie-dnp": _deb("charlie-dnp", 76, tourns=3),
        "sub-dnp": _deb("sub-dnp", 70, tourns=3),
        "sub-live": _deb("sub-live", 74, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-11-06", "z_score": 0.1},
        ]),
    }

    speeches_data = {
        "tournaments": [t_name],
        "motions": ["m_skewed", "m_even"],
        "motion_balance": {
            "0": {"fmt": "KP", "n": 20, "pw": 16.0, "ow": 4.0, "chi2": 7.2, "p": 0.0118, "ep": 0.695},
            "1": {"fmt": "KP", "n": 20, "pw": 10.0, "ow": 10.0, "chi2": 0.0, "p": 1.0, "ep": 0.5},
        },
        "by_debater": {
            # Alice & Bob (team T5) beat T1 on Friday (disadvantaged opp on p=0.0118 AND T1 is Top 4!), lose Saturday
            "alice": [
                _sp(0, 0, "2026-11-06", "KP", "R1", "opp", 1.0, "W 3:0", 85.0, "gb:r1_a"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L 2:1", 82.0, "gb:r2_a"),
            ],
            "bob": [
                _sp(0, 0, "2026-11-06", "KP", "R1", "opp", 1.0, "W 3:0", 80.0, "gb:r1_a"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L 2:1", 79.0, "gb:r2_a"),
            ],
            # T1 (Top 4: 2 wins in R2+R3, lost to Alice+Bob in R1)
            "t1_s": [
                _sp(0, 0, "2026-11-06", "KP", "R1", "prop", 0.0, "L 3:0", 84.0, "gb:r1_a"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "opp", 1.0, "W 3:0", 86.0, "gb:r2_b"),
                _sp(1, 0, "2026-11-08", "KP", "R3", "prop", 1.0, "W 3:0", 86.0, "gb:r3_b"),
            ],
            # T2, T3, T4 (Top 4: 2 wins each)
            "t2_s": [
                _sp(1, 0, "2026-11-06", "KP", "R1", "prop", 1.0, "W", 85.0, "gb:r1_c"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "opp", 1.0, "W", 85.0, "gb:r2_a"),
            ],
            "t3_s": [
                _sp(1, 0, "2026-11-06", "KP", "R1", "prop", 1.0, "W", 84.0, "gb:r1_d"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "opp", 1.0, "W", 84.0, "gb:r2_d"),
            ],
            "t4_s": [
                _sp(1, 0, "2026-11-06", "KP", "R1", "prop", 1.0, "W", 83.0, "gb:r1_e"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "opp", 1.0, "W", 83.0, "gb:r2_e"),
            ],
            # sub-live plays on bottom team T6 (0 wins)
            "sub-live": [
                _sp(1, 0, "2026-11-06", "KP", "R1", "opp", 0.0, "L", 72.0, "gb:r1_c"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L", 72.0, "gb:r2_b"),
            ],
        },
    }

    # Verify multi-day extraction captures Fri + Sat + Sun
    ev_sp = extract_event_speeches(speeches_data, tournament_name=t_name, event_format="KP")
    assert len(ev_sp["t1_s"]) == 3

    event = {"event_id": "dl1", "tournament_name": t_name, "format": "KP", "weight": 1.0}
    entry = {
        "uid": "mgr1",
        "event_id": "dl1",
        "payload": {
            "starters": ["alice", "bob", "charlie-dnp"],
            "subs": ["sub-dnp", "sub-live"],
            "captain_id": "alice",
            "non_ca_attested": True,
        },
    }

    # Normal scoring (no token)
    rec = score_manager_event(entry, event, debaters_by_id=debs, speeches_data=speeches_data)
    s_alice = rec["starters"][0]
    # Alice: attendance(2) + perf(5) + win(1) + imbalanced(1) + giant_killer(1) + synergy(1) = 11 -> 2x = 22
    assert s_alice["attendance"] == 2
    assert s_alice["speaker_perf"] == 5
    assert s_alice["round_wins"] == 1
    assert s_alice["imbalanced_win"] == 1
    assert s_alice["giant_killer"] == 1
    assert s_alice["same_event_synergy"] == 1
    assert s_alice["double_bonus_extra"] == 0
    assert s_alice["base_points"] == 11
    assert s_alice["final_points"] == 22

    # sub-live replaced charlie-dnp (skipping sub-dnp)
    assert rec["starters"][2]["debater_id"] == "sub-live"
    assert rec["starters"][2]["subbed_in_for"] == "charlie-dnp"

    # Now with double_bonus token -> doubles Imbalanced(1) + Giant Killer(1) = +2 extra,
    # MUST NOT double Same-Event Synergy(1)!
    rec_db = score_manager_event(
        entry,
        event,
        debaters_by_id=debs,
        speeches_data=speeches_data,
        awarded_associated_token="double_bonus",
    )
    a_db = rec_db["starters"][0]
    assert a_db["imbalanced_win"] == 1
    assert a_db["giant_killer"] == 1
    assert a_db["same_event_synergy"] == 1
    assert a_db["double_bonus_extra"] == 2  # NOT 3! Synergy was NOT doubled!
    assert a_db["base_points"] == 13
    assert a_db["final_points"] == 26


# ---------------------------------------------------------------------------
# 3. Round-Level Judge COI Neutralizer (Draw + Average z=0.0)
# ---------------------------------------------------------------------------


def test_judge_coi_round_neutralized_to_draw_and_average_z():
    t_name = "Judge Test Open"
    debs = {
        "target": _deb("target", 84, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 1.8},
        ]),
        "p2": _deb("p2", 75, tourns=3),
        "p3": _deb("p3", 75, tourns=3),
        "s1": _deb("s1", 70, tourns=3),
        "s2": _deb("s2", 70, tourns=3),
    }
    # Target won R1 (skewed motion p=0.01) & R2 with high scores (90 vs field 75 -> huge positive z)
    speeches_data = {
        "tournaments": [t_name],
        "motions": ["m_skewed"],
        "motion_balance": {
            "0": {"fmt": "KP", "n": 20, "pw": 16.0, "ow": 4.0, "chi2": 7.2, "p": 0.0118, "ep": 0.695},
        },
        "by_debater": {
            "target": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "opp", 1.0, "W 3:0", 90.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W 3:0", 90.0, "gb:2"),
            ],
            "opp1": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L 3:0", 72.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "prop", 0.0, "L 3:0", 72.0, "gb:2"),
            ],
        },
    }
    entry = {
        "uid": "judge-mgr",
        "event_id": "ev_j",
        "payload": {
            "starters": ["target", "p2", "p3"],
            "subs": ["s1", "s2"],
            "captain_id": "target",
            "non_ca_attested": True,
        },
    }

    # Judge-mgr judged BOTH R1 and R2 -> both rounds neutralized to draw + average z=0.0!
    ev_both = {
        "event_id": "ev_j",
        "tournament_name": t_name,
        "format": "KP",
        "weight": 1.0,
        "coi_judged_rounds": [
            {"uid": "judge-mgr", "debater_id": "target", "round_label": "R1"},
            {"uid": "judge-mgr", "debater_id": "target", "round_label": "R2"},
        ],
    }
    rec_both = score_manager_event(entry, ev_both, debaters_by_id=debs, speeches_data=speeches_data)
    st = rec_both["starters"][0]
    assert rec_both["coi_applied"] is True
    assert st["coi_neutralized_rounds"] == ["R1", "R2"]
    assert st["attendance"] == 2       # still attended 2 rounds
    assert st["round_wins"] == 0       # neutralized to draws!
    assert st["imbalanced_win"] == 0   # neutralized!
    assert st["giant_killer"] == 0     # neutralized!
    assert st["tournament_z"] == 0.0   # average speaker score!
    assert st["speaker_perf"] == 1     # z=0.0 -> +1 average bracket

    # Judge-mgr judged ONLY R1 -> R2 win + R2 imbalanced win STILL count!
    ev_r1 = {
        **ev_both,
        "coi_judged_rounds": [{"uid": "judge-mgr", "debater_id": "target", "round_label": "R1"}],
    }
    rec_r1 = score_manager_event(entry, ev_r1, debaters_by_id=debs, speeches_data=speeches_data)
    st1 = rec_r1["starters"][0]
    assert st1["coi_neutralized_rounds"] == ["R1"]
    assert st1["round_wins"] == 1
    assert st1["imbalanced_win"] == 1
    assert st1["tournament_z"] > 0.0


# ---------------------------------------------------------------------------
# 4. Tryouts (Captain 2x), EuroSDC (1.5x) & WSDC (2.0x + Doubled Break Bonuses)
# ---------------------------------------------------------------------------


def test_tryouts_captain_2x_and_wsdc_doubled_break_bonuses():
    debs = {
        "nt-star": _deb("nt-star", 90, recent_tournaments=[
            {"name": "Past", "format": "WSDC", "date": "2025-10-01", "z_score": 0.0},
            {"name": "WSDC 2027", "format": "WSDC", "date": "2027-07-20", "z_score": 1.0},
        ]),
        "backup": _deb("backup", 80, tourns=4),
        "p3": _deb("p3", 75, tourns=4),
        "s1": _deb("s1", 70, tourns=4),
        "s2": _deb("s2", 70, tourns=4),
    }

    # Tryouts event (no speeches, manual bonuses only, Captain 2x applies!)
    tryouts_ev = {
        "event_id": "winter_tryouts",
        "tournament_name": "Czech NT Tryouts",
        "format": "WSDC",
        "kind": "tryouts",
        "weight": 1.0,
        "manual_bonuses": {
            "nt_selected": ["nt-star"],
            "eurosdc_backups": ["backup"],
            "attendees": ["s1"],
        },
    }
    entry = {
        "uid": "u1",
        "event_id": "winter_tryouts",
        "payload": {
            "starters": ["nt-star", "backup", "p3"],  # p3 didn't attend Tryouts -> s1 auto-subs in!
            "subs": ["s1", "s2"],
            "captain_id": "nt-star",
            "non_ca_attested": True,
        },
    }
    rec_try = score_manager_event(entry, tryouts_ev, debaters_by_id=debs, speeches_data={"tournaments": [], "by_debater": {}})
    # nt-star: +20 * 2x Captain = 40; backup: +10; s1 (auto-sub for p3): +5 -> total = 55
    assert rec_try["starters"][0]["tryouts_bonus"] == 20
    assert rec_try["starters"][0]["final_points"] == 40
    assert rec_try["starters"][1]["final_points"] == 10
    assert rec_try["starters"][2]["debater_id"] == "s1"
    assert rec_try["starters"][2]["final_points"] == 5
    assert rec_try["final_points"] == 55.0

    # WSDC event: weight=2.0x + PDO break bonus (+4 base -> +8 after 2.0x; +16 if Captain!)
    # Also verify WSDC same-round substantive + reply deduplication!
    wsdc_ev = {
        "event_id": "wsdc_2027",
        "tournament_name": "WSDC 2027",
        "format": "WSDC",
        "kind": "wsdc",
        "weight": 2.0,
        "break_bonuses": {"nt-star": "partial_double_octos"},
    }
    wsdc_speeches = {
        "tournaments": ["WSDC 2027"],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            "nt-star": [
                # R1 substantive + reply -> deduplicated to 1 round & 1 win!
                _sp(0, 0, "2027-07-20", "WSDC", "R1", "prop", 1.0, "W", 73.0, "tc:r1", False),
                _sp(0, 0, "2027-07-20", "WSDC", "R1", "prop", 1.0, "W", 36.5, "tc:r1", True),
                _sp(0, 0, "2027-07-21", "WSDC", "R2", "opp", 1.0, "W", 73.5, "tc:r2", False),
            ]
        },
    }
    rec_wsdc = score_manager_event(
        {**entry, "event_id": "wsdc_2027"},
        wsdc_ev,
        debaters_by_id=debs,
        speeches_data=wsdc_speeches,
    )
    st_w = rec_wsdc["starters"][0]
    # 2 unique rounds -> attendance(2) + perf(z=1.0 -> 3) + 2 wins(2) + PDO base(4) = 11 base
    # Captain 2x = 22 -> WSDC 2.0x weight = 44.0 (of which PDO contributed +4*2*2 = +16 captained / +8 uncaptained!)
    assert st_w["rounds_count"] == 2
    assert st_w["round_wins"] == 2
    assert st_w["break_bonus"] == 4
    assert st_w["base_points"] == 11
    assert st_w["final_points"] == 22
    assert rec_wsdc["weighted_points"] == 44.0


# ---------------------------------------------------------------------------
# 5. Pick'ems (Zero Fantasy Points), Associated Tokens, Autopilot, Bench Boost & Banked Free Transfer
# ---------------------------------------------------------------------------


def test_compile_split_pickems_prize_tokens_autopilot_and_banked_transfer():
    debs_list = [
        _deb("d1", 80, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": "T1", "format": "KP", "date": "2026-10-01", "z_score": 0.0},
            {"name": "T2", "format": "KP", "date": "2026-11-01", "z_score": 0.0},
        ]),
        _deb("d2", 78, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": "T1", "format": "KP", "date": "2026-10-01", "z_score": 0.0},
            {"name": "T2", "format": "KP", "date": "2026-11-01", "z_score": 0.0},
        ]),
        _deb("d3", 76, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": "T1", "format": "KP", "date": "2026-10-01", "z_score": 0.0},
            {"name": "T2", "format": "KP", "date": "2026-11-01", "z_score": 0.0},
        ]),
        _deb("d4", 75, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": "T1", "format": "KP", "date": "2026-10-01", "z_score": 1.8},  # HUGE bench explosion on T1!
            {"name": "T2", "format": "KP", "date": "2026-11-01", "z_score": 0.0},
        ]),
        _deb("d5", 74, tourns=3),
        _deb("d6", 74, tourns=3),
        _deb("d7", 74, tourns=3),
    ]
    speeches_data = {
        "tournaments": ["T1", "T2"],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            "d1": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L", 75.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 75.0, "gb:2"),
                _sp(0, 1, "2026-11-01", "KP", "R1", "prop", 1.0, "W", 75.0, "gb:11"),
                _sp(0, 1, "2026-11-01", "KP", "R2", "opp", 1.0, "W", 75.0, "gb:12"),
            ],
            "d2": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L", 75.0, "gb:3"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 75.0, "gb:4"),
            ],
            "d3": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L", 75.0, "gb:5"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 75.0, "gb:6"),
            ],
            "d4": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 88.0, "gb:7"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 88.0, "gb:8"),
                _sp(0, 0, "2026-10-01", "KP", "R3", "prop", 1.0, "W", 88.0, "gb:9"),
            ],
        },
    }

    season_cfg = {
        "budget": 100.0,
        "free_transfers_per_split": 1,
        "extra_transfer_cost": 8.0,
        "min_draft_tournaments": 2,
        "ca_banned_uids": ["ca-user"],
        "splits": {
            "winter": {
                "label": "Winter",
                "events": [
                    {
                        "event_id": "e1",
                        "tournament_name": "T1",
                        "format": "KP",
                        "lock_at": "2026-10-01T15:00:00Z",
                        "weight": 1.0,
                        "prize_token": "autopilot",
                        "pickems": [
                            {"id": "q1", "prompt": "Winner?", "options": ["A", "B"], "correct_option": "A"},
                            {"id": "q2", "prompt": "Prop > 50%?", "options": ["Yes", "No"], "correct_option": "Yes"},
                        ],
                    },
                    {
                        "event_id": "e2",
                        "tournament_name": "T2",
                        "format": "KP",
                        "lock_at": "2026-11-01T15:00:00Z",
                        "weight": 1.0,
                        "prize_token": "free_transfer",
                        "pickems": [
                            {"id": "q1", "prompt": "Best speaker?", "options": ["X", "Y"], "correct_option": "X"},
                        ],
                    },
                ],
            }
        },
    }

    # mgrA & mgrB pick the EXACT SAME starters/subs on e1 (with exploding d4 stuck on bench!).
    # mgrA wins e1 Pick'ems (2/2 vs 0/2) -> automatically gets AUTOPILOT on e1 (pulls d4 off bench & captains d4!).
    # mgrB wins e2 Pick'ems (1/1) -> banks +1 free_transfer onto their account!
    # ca-user submits 2/2 on e1 -> blocked by CA ban!
    entries = [
        {
            "uid": "mgrA",
            "event_id": "e1",
            "payload": {
                "starters": ["d1", "d2", "d3"],
                "subs": ["d4", "d5"],
                "captain_id": "d1",
                "non_ca_attested": True,
                "pickem_answers": {"q1": "A", "q2": "Yes"},
            },
        },
        {
            "uid": "mgrB",
            "event_id": "e1",
            "payload": {
                "starters": ["d1", "d2", "d3"],
                "subs": ["d4", "d5"],
                "captain_id": "d1",
                "non_ca_attested": True,
                "pickem_answers": {"q1": "B", "q2": "No"},
            },
        },
        {
            "uid": "ca-user",
            "event_id": "e1",
            "payload": {
                "starters": ["d1", "d2", "d3"],
                "subs": ["d4", "d5"],
                "captain_id": "d1",
                "non_ca_attested": True,
                "pickem_answers": {"q1": "A", "q2": "Yes"},
            },
        },
        {
            "uid": "mgrB",
            "event_id": "e2",
            "payload": {
                # Swaps 2 debaters (d4,d5 -> d6,d7): uses initial 1 free transfer + pays -8 pts for 2nd swap,
                # THEN wins e2 Pick'em free_transfer -> ends with free_transfers_remaining == 1!
                "starters": ["d1", "d2", "d3"],
                "subs": ["d6", "d7"],
                "captain_id": "d1",
                "non_ca_attested": True,
                "pickem_answers": {"q1": "X"},
            },
        },
    ]

    compiled = compile_split(
        "winter",
        season_config=season_cfg,
        entries=entries,
        leagues={"FRIENDS": {"name": "Friends", "member_uids": ["mgrA", "mgrB", "ca-user"]}},
        managers_by_uid={
            "mgrA": {"display_name": "Alice"},
            "mgrB": {"display_name": "Bob"},
            "ca-user": {"display_name": "CA Person"},
        },
        debaters_data={"debaters": debs_list},
        speeches_data=speeches_data,
    )

    lg = compiled["leagues"]["FRIENDS"]
    r_a1 = lg["receipts"]["e1"]["mgrA"]
    r_b1 = lg["receipts"]["e1"]["mgrB"]
    r_ca1 = lg["receipts"]["e1"]["ca-user"]

    # CA user blocked from both scoring and Pick'em tokens
    assert r_ca1["valid_entry"] is False
    assert r_ca1["ca_excluded"] is True
    assert lg["pickems"]["e1"]["winners"] == ["mgrA"]

    # mgrA got AUTOPILOT automatically on e1 -> promoted d4 from bench to Captain!
    assert r_a1["applied_token"] == "autopilot"
    assert r_a1["captain_id"] == "d4"
    assert r_a1["final_points"] > r_b1["final_points"]
    # Zero direct Pick'em points added to mgrB or mgrA
    assert r_b1["applied_token"] is None

    # mgrB paid -8 on e2 for 2nd swap, then banked +1 free_transfer from winning e2 Pick'ems!
    r_b2 = lg["receipts"]["e2"]["mgrB"]
    assert r_b2["transfers"]["free_used"] == 1
    assert r_b2["transfers"]["paid_transfers"] == 1
    assert r_b2["transfer_penalty"] == 8.0
    assert r_b2["banked_free_transfer_won"] is True
    bob_standing = next(s for s in lg["standings"] if s["uid"] == "mgrB")
    assert bob_standing["free_transfers_remaining"] == 1

    # Pick'em leaderboard tracks bragging rights separately
    assert lg["pickem_leaderboard"][0]["uid"] == "mgrA"
    assert lg["pickem_leaderboard"][0]["correct"] == 2


def test_gold_star_debaters_cannot_captain_unless_star_captain_token():
    t_name = "DL Gold Star Rule Test"
    debs = {
        "wsdc-star": {
            **_deb("wsdc-star", 104, recent_tournaments=[
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 2.0},
            ]),
            "wsdc_count": 3,
            "eurosdc_count": 1,
        },
        "eurosdc-only": {
            **_deb("eurosdc-only", 78, recent_tournaments=[
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 0.2},
            ]),
            "wsdc_count": 0,
            "eurosdc_count": 1,  # Silver star ONLY -> CAN captain!
        },
        "silv-hot": _deb("silv-hot", 77, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 1.1},
        ]),
        "silv-3": _deb("silv-3", 76, tourns=4),
        "silv-4": _deb("silv-4", 75, tourns=4),
    }
    assert has_gold_star(debs["wsdc-star"]) is True
    assert is_captain_eligible(debs["wsdc-star"]) is False
    assert has_gold_star(debs["eurosdc-only"]) is False
    assert is_captain_eligible(debs["eurosdc-only"]) is True

    prices = build_price_table(list(debs.values()))
    golds = build_gold_star_set(list(debs.values()))
    bad = validate_roster(
        ["wsdc-star", "eurosdc-only", "silv-hot"],
        ["silv-3", "silv-4"],
        "wsdc-star",
        prices,
        gold_star_ids=golds,
    )
    assert not bad.valid
    assert any("Golden-star" in e for e in bad.errors)

    ok = validate_roster(
        ["wsdc-star", "eurosdc-only", "silv-hot"],
        ["silv-3", "silv-4"],
        "eurosdc-only",
        prices,
        gold_star_ids=golds,
    )
    assert ok.valid

    # Autopilot still respects the non-gold-star captain rule (picks silv-hot),
    # while Star Captain explicitly unlocks wsdc-star to wear the 2x Captain armband!
    speeches = {
        "tournaments": [t_name],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            "wsdc-star": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 88.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 88.0, "gb:2"),
                _sp(0, 0, "2026-10-01", "KP", "R3", "prop", 1.0, "W", 88.0, "gb:3"),
            ],
            "eurosdc-only": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L", 75.0, "gb:4"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 75.0, "gb:5"),
            ],
            "silv-hot": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 82.0, "gb:6"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 82.0, "gb:7"),
            ],
        },
    }
    ev = {"event_id": "e_gs", "tournament_name": t_name, "format": "KP", "weight": 1.0}
    entry = {
        "uid": "u1",
        "event_id": "e_gs",
        "payload": {
            "starters": ["wsdc-star", "eurosdc-only", "silv-hot"],
            "subs": ["silv-3", "silv-4"],
            "captain_id": "eurosdc-only",
            "non_ca_attested": True,
        },
    }

    rec_sc = score_manager_event(entry, ev, debaters_by_id=debs, speeches_data=speeches, awarded_associated_token="star_captain")
    assert rec_sc["captain_id"] == "wsdc-star"  # Star Captain unlocks WSDC star when they outscore current captain!

    # If the WSDC star scores <= the current captain, current captain MUST keep the 2x armband!
    debs_star_worse = {
        **debs,
        "wsdc-star": {
            **debs["wsdc-star"],
            "recent_tournaments": [
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": -0.5},
            ],
        },
        "eurosdc-only": {
            **debs["eurosdc-only"],
            "recent_tournaments": [
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 1.6},
            ],
        },
    }
    speeches_star_worse = {
        "tournaments": [t_name],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            "wsdc-star": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 0.0, "L", 70.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 70.0, "gb:2"),
            ],
            "eurosdc-only": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 88.0, "gb:4"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 88.0, "gb:5"),
                _sp(0, 0, "2026-10-01", "KP", "R3", "prop", 1.0, "W", 88.0, "gb:8"),
            ],
            "silv-hot": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 82.0, "gb:6"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 82.0, "gb:7"),
            ],
        },
    }
    rec_sc_keep = score_manager_event(
        entry, ev, debaters_by_id=debs_star_worse, speeches_data=speeches_star_worse, awarded_associated_token="star_captain"
    )
    assert rec_sc_keep["captain_id"] == "eurosdc-only"  # Never downgrades captain!

    # Exact tie -> original captain still keeps the 2x armband (only switches when starred starter scores strictly MORE)
    debs_tie = {
        **debs,
        "wsdc-star": {
            **debs["wsdc-star"],
            "recent_tournaments": [
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 0.5},
            ],
        },
        "eurosdc-only": {
            **debs["eurosdc-only"],
            "recent_tournaments": [
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-01", "z_score": 0.5},
            ],
        },
    }
    speeches_tie = {
        "tournaments": [t_name],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            "wsdc-star": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 80.0, "gb:1"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 80.0, "gb:2"),
            ],
            "eurosdc-only": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 80.0, "gb:4"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 0.0, "L", 80.0, "gb:5"),
            ],
            "silv-hot": [
                _sp(0, 0, "2026-10-01", "KP", "R1", "prop", 1.0, "W", 82.0, "gb:6"),
                _sp(0, 0, "2026-10-01", "KP", "R2", "opp", 1.0, "W", 82.0, "gb:7"),
            ],
        },
    }
    rec_sc_tie = score_manager_event(
        entry, ev, debaters_by_id=debs_tie, speeches_data=speeches_tie, awarded_associated_token="star_captain"
    )
    assert rec_sc_tie["captain_id"] == "eurosdc-only"

    rec_ap = score_manager_event(entry, ev, debaters_by_id=debs, speeches_data=speeches, awarded_associated_token="autopilot")
    assert rec_ap["captain_id"] == "silv-hot"  # Autopilot still excludes gold-star debaters!


def test_real_dataset_pricing_and_season_schema():
    root = Path(__file__).resolve().parents[2]
    season = json.loads((root / "scraper" / "fantasy_season.json").read_text(encoding="utf-8"))
    debaters = json.loads((root / "data" / "debaters.json").read_text(encoding="utf-8"))["debaters"]

    assert season["version"] == "4.0"
    assert season["budget"] == 100.0
    assert season["splits"]["winter"]["events"][0]["lock_at"] is None  # Tryouts date never hardcoded!

    prices = build_price_table(debaters)
    elig = build_eligible_set(debaters, min_tournaments=season["min_draft_tournaments"])
    assert "petr-kosicka" in elig
    assert prices["petr-kosicka"] == 51.5
    assert speaker_perf_points(1.5) == 5
