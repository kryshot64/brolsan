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
    is_legacy_debater,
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
    assert price_from_ovr(100) == 34.0
    assert price_from_ovr(104) == 39.0

    # Archetype A: 1 Petr Kosička (104, 39.0M) + 4 solid silvers (80, 81, 82, 82) <= 100.0M
    cost_a = price_from_ovr(104) + price_from_ovr(80) + price_from_ovr(81) + price_from_ovr(82) + price_from_ovr(82)
    assert 95.0 <= cost_a <= DEFAULT_BUDGET

    # Archetype B: 2 WSDC icons (104, 100 = 73.0M) + 3 bronzes (70, 72, 73) <= 100.0M
    cost_b = price_from_ovr(104) + price_from_ovr(100) + price_from_ovr(70) + price_from_ovr(72) + price_from_ovr(73)
    assert 95.0 <= cost_b <= DEFAULT_BUDGET

    # Archetype C: 3 Golds (91, 90, 89) + 2 high silvers (83, 83) <= 100.0M
    cost_c = price_from_ovr(91) + price_from_ovr(90) + price_from_ovr(89) + price_from_ovr(83) + price_from_ovr(83)
    assert 95.0 <= cost_c <= DEFAULT_BUDGET

    # Anti-3-icon stack: Petr (104) + Kryštof (100) + Marie (98) + 2 min (5.0M) > 100.0M
    cost_stack = price_from_ovr(104) + price_from_ovr(100) + price_from_ovr(98) + 2 * price_from_ovr(60)
    assert cost_stack > DEFAULT_BUDGET

    # Extended speaker z-score brackets above 1.5
    assert speaker_perf_points(-0.1) == 0
    assert speaker_perf_points(0.0) == 1
    assert speaker_perf_points(0.5) == 2
    assert speaker_perf_points(1.0) == 3
    assert speaker_perf_points(1.5) == 5
    assert speaker_perf_points(2.0) == 7
    assert speaker_perf_points(2.5) == 9
    assert speaker_perf_points(3.2) == 9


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
# 2. Itemized Scoring, Attendance, Speaker Z-Score, Wins, Synergy & Auto-Sub
# ---------------------------------------------------------------------------


def test_full_itemized_receipt_synergy_and_auto_sub():
    t_name = "DL Weekend 2026"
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
        "motions": ["m0", "m1"],
        "by_debater": {
            "alice": [
                _sp(0, 0, "2026-11-06", "KP", "R1", "opp", 1.0, "W 3:0", 85.0, "gb:r1_a"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L 2:1", 82.0, "gb:r2_a"),
                _sp(1, 0, "2026-11-08", "KP", "R3", "opp", 1.0, "W 3:0", 86.0, "gb:r3_a"),
            ],
            "bob": [
                _sp(0, 0, "2026-11-06", "KP", "R1", "opp", 1.0, "W 3:0", 80.0, "gb:r1_a"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L 2:1", 79.0, "gb:r2_a"),
            ],
            "sub-live": [
                _sp(1, 0, "2026-11-06", "KP", "R1", "opp", 0.0, "L", 72.0, "gb:r1_c"),
                _sp(1, 0, "2026-11-07", "KP", "R2", "prop", 0.0, "L", 72.0, "gb:r2_b"),
            ],
        },
    }

    # Verify multi-day extraction captures Fri + Sat + Sun
    ev_sp = extract_event_speeches(speeches_data, tournament_name=t_name, event_format="KP")
    assert len(ev_sp["alice"]) == 3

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

    # Normal scoring (no token; pure 3-stat: Attendance + Speaker Z + Wins, no Synergy)
    rec = score_manager_event(entry, event, debaters_by_id=debs, speeches_data=speeches_data)
    s_alice = rec["starters"][0]
    # Alice: attendance(2) + perf(5) + wins(2) = 9 -> 2x = 18
    assert s_alice["attendance"] == 2
    assert s_alice["speaker_perf"] == 5
    assert s_alice["round_wins"] == 2
    assert "same_event_synergy" not in s_alice
    assert s_alice["base_points"] == 9
    assert s_alice["final_points"] == 18

    # sub-live replaced charlie-dnp (skipping sub-dnp)
    assert rec["starters"][2]["debater_id"] == "sub-live"
    assert rec["starters"][2]["subbed_in_for"] == "charlie-dnp"
    assert rec["starters"][0]["multiplier"] == 2
    assert rec["starters"][0]["final_points"] == 18


def test_bp_exact_decimal_wins_no_rounding_jump():
    t_name = "Prague BP Open"
    debs = {
        "bp-star": _deb("bp-star", 84, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "BP", "date": "2026-10-05", "z_score": 0.6},
        ]),
        "p2": _deb("p2", 78, tourns=3),
        "p3": _deb("p3", 76, tourns=3),
        "s1": _deb("s1", 72, tourns=3),
        "s2": _deb("s2", 70, tourns=3),
    }
    speeches_data = {
        "tournaments": [t_name],
        "by_debater": {
            "bp-star": [
                _sp(0, 0, "2026-10-05", "BP", "R1", "OG", 1.0, "1st", 82.0, "tc:1"),
                _sp(1, 0, "2026-10-05", "BP", "R2", "OO", 0.67, "2nd", 79.0, "tc:2"),
                _sp(2, 0, "2026-10-05", "BP", "R3", "CG", 0.0, "4th", 74.0, "tc:3"),
            ],
        },
    }
    ev = {"event_id": "bp1", "tournament_name": t_name, "format": "BP", "weight": 1.0}
    entry = {
        "uid": "u1",
        "event_id": "bp1",
        "payload": {
            "starters": ["bp-star", "p2", "p3"],
            "subs": ["s1", "s2"],
            "captain_id": "bp-star",
            "non_ca_attested": True,
        },
    }
    rec = score_manager_event(entry, ev, debaters_by_id=debs, speeches_data=speeches_data)
    st = rec["starters"][0]
    # Exact 1.5 (1st) + 0.75 (2nd) = 2.25 (NO half-up jump!)
    assert st["round_wins"] == 2.25
    # Attendance(2) + Speaker Z(0.6 -> 2) + Wins(2.25) = 6.25 base -> 2x Captain = 12.5
    assert st["base_points"] == 6.25
    assert st["final_points"] == 12.5
    assert rec["final_points"] == 12.5


# ---------------------------------------------------------------------------
# 3. Server-Side 365-Day Legacy Parity (KP/WSDC only; BP-only stays hidden)
# ---------------------------------------------------------------------------


def test_server_side_legacy_filter_matches_analytics_and_hides_bp_only():
    ref_iso = "2026-12-24T21:27:18Z"
    active_kp = _deb("active-kp", 82, recent_tournaments=[
        {"name": "Old", "format": "KP", "date": "2025-02-01", "z_score": 0.0},
        {"name": "DL1", "format": "KP", "date": "2026-11-06", "z_score": 0.5},
    ])
    active_wsdc = _deb("active-wsdc", 84, recent_tournaments=[
        {"name": "Old", "format": "WSDC", "date": "2025-02-01", "z_score": 0.0},
        {"name": "EurOpen", "format": "WSDC", "date": "2026", "z_score": 0.6},
    ])
    bp_only = _deb("bp-only", 91, recent_tournaments=[
        {"name": "Old KP", "format": "KP", "date": "2024-03-01", "z_score": 0.0},
        {"name": "Prague Open", "format": "BP", "date": "2026", "z_score": 1.2},
    ])
    old_legacy = _deb("old-legacy", 88, recent_tournaments=[
        {"name": "Old KP 1", "format": "KP", "date": "2024-03-01", "z_score": 0.0},
        {"name": "Old KP 2", "format": "KP", "date": "2025-05-01", "z_score": 0.0},
    ])

    assert is_legacy_debater(active_kp, reference_iso=ref_iso) is False
    assert is_legacy_debater(active_wsdc, reference_iso=ref_iso) is False
    assert is_legacy_debater(bp_only, reference_iso=ref_iso) is True
    assert is_legacy_debater(old_legacy, reference_iso=ref_iso) is True

    elig = build_eligible_set([active_kp, active_wsdc, bp_only, old_legacy], reference_iso=ref_iso)
    assert elig == {"active-kp", "active-wsdc"}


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

    # WSDC event: pure weight=2.0x multiplier (manual break bonus tables removed!)
    # Also verify WSDC same-round substantive + reply deduplication!
    wsdc_ev = {
        "event_id": "wsdc_2027",
        "tournament_name": "WSDC 2027",
        "format": "WSDC",
        "kind": "wsdc",
        "weight": 2.0,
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
    # 2 unique rounds -> attendance(2) + perf(z=1.0 -> 3) + 2 wins(2) = 7 base
    # Captain 2x = 14 -> WSDC 2.0x weight = 28.0
    assert st_w["rounds_count"] == 2
    assert st_w["round_wins"] == 2
    assert "break_bonus" not in st_w
    assert st_w["base_points"] == 7
    assert st_w["final_points"] == 14
    assert rec_wsdc["weighted_points"] == 28.0


# ---------------------------------------------------------------------------
# 5. Pick'ems (Zero Fantasy Points) & Banked Free Transfer (Sole Reward)
# ---------------------------------------------------------------------------


def test_compile_split_pickems_sole_free_transfer_reward():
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
                        "pickems": [
                            {"id": "q1", "prompt": "Best speaker?", "options": ["X", "Y"], "correct_option": "X"},
                        ],
                    },
                ],
            }
        },
    }

    # mgrA & mgrB pick the EXACT SAME starters/subs on e1 (with exploding d4 stuck on bench!).
    # mgrA wins e1 Pick'ems (2/2 vs 0/2) -> banks +1 Free Transfer (0 direct fantasy points!).
    # mgrB wins e2 Pick'ems (1/1) -> banks +1 Free Transfer onto their account!
    entries = [
        {
            "uid": "mgrA",
            "event_id": "e1",
            "payload": {
                "starters": ["d1", "d2", "d3"],
                "subs": ["d4", "d5"],
                "captain_id": "d1",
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
                "pickem_answers": {"q1": "B", "q2": "No"},
            },
        },
        {
            "uid": "mgrB",
            "event_id": "e2",
            "payload": {
                # Swaps 2 debaters (d4,d5 -> d6,d7): uses initial 1 free transfer + pays -8 pts for 2nd swap,
                # THEN wins e2 Pick'em Free Transfer -> ends with free_transfers_remaining == 1!
                "starters": ["d1", "d2", "d3"],
                "subs": ["d6", "d7"],
                "captain_id": "d1",
                "pickem_answers": {"q1": "X"},
            },
        },
    ]

    compiled = compile_split(
        "winter",
        season_config=season_cfg,
        entries=entries,
        leagues={"FRIENDS": {"name": "Friends", "member_uids": ["mgrA", "mgrB"]}},
        managers_by_uid={
            "mgrA": {"display_name": "Alice"},
            "mgrB": {"display_name": "Bob"},
        },
        debaters_data={"debaters": debs_list},
        speeches_data=speeches_data,
    )

    lg = compiled["leagues"]["FRIENDS"]
    r_a1 = lg["receipts"]["e1"]["mgrA"]
    r_b1 = lg["receipts"]["e1"]["mgrB"]

    assert lg["pickems"]["e1"]["winners"] == ["mgrA"]

    # mgrA won e1 Pick'ems -> banked +1 Free Transfer (0 direct fantasy points; same score as mgrB!)
    assert r_a1["banked_free_transfer_won"] is True
    assert r_a1["final_points"] == r_b1["final_points"]
    alice_standing = next(s for s in lg["standings"] if s["uid"] == "mgrA")
    assert alice_standing["free_transfers_remaining"] == 2
    assert alice_standing["free_transfers_won_events"] == ["e1"]

    # mgrB paid -8 on e2 for 2nd swap, then banked +1 Free Transfer from winning e2 Pick'ems!
    r_b2 = lg["receipts"]["e2"]["mgrB"]
    assert r_b2["transfers"]["free_used"] == 1
    assert r_b2["transfers"]["paid_transfers"] == 1
    assert r_b2["transfer_penalty"] == 8.0
    assert r_b2["banked_free_transfer_won"] is True
    bob_standing = next(s for s in lg["standings"] if s["uid"] == "mgrB")
    assert bob_standing["free_transfers_remaining"] == 1

    # Pick'em leaderboard tracks bragging rights & transfers won separately
    assert lg["pickem_leaderboard"][0]["uid"] == "mgrA"
    assert lg["pickem_leaderboard"][0]["correct"] == 2
    assert lg["pickem_leaderboard"][0]["transfers_won"] == 1

    # Rivalry & Matchday Juice metadata: MVP and rank_delta!
    assert lg["mvp_by_event"]["e1"]["uid"] == "mgrA"
    assert lg["mvp_by_event"]["e2"]["uid"] == "mgrB"
    assert bob_standing["rank_delta"] is not None


def test_gold_star_debaters_cannot_captain():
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
    assert prices["petr-kosicka"] == 39.0
    assert speaker_perf_points(1.5) == 5
    assert speaker_perf_points(2.0) == 7
    assert speaker_perf_points(2.5) == 9


def test_captain_dnp_fallback_and_one_round_swing_autosub():
    t_name = "Fallback Open"
    debs = {
        "cap-dnp": _deb("cap-dnp", 82, tourns=3),
        "swing-1rd": _deb("swing-1rd", 80, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-10-10", "z_score": 0.5},
        ]),
        "wsdc-starter": {
            **_deb("wsdc-starter", 96, recent_tournaments=[
                {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
                {"name": t_name, "format": "KP", "date": "2026-10-10", "z_score": 1.2},
            ]),
            "wsdc_count": 1,
        },
        "sub1-active": _deb("sub1-active", 76, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-10-10", "z_score": 0.6},
        ]),
        "sub2-active": _deb("sub2-active", 74, recent_tournaments=[
            {"name": "Past", "format": "KP", "date": "2025-10-01", "z_score": 0.0},
            {"name": t_name, "format": "KP", "date": "2026-10-10", "z_score": 0.1},
        ]),
    }
    speeches_data = {
        "tournaments": [t_name],
        "motions": ["m0"],
        "motion_balance": {},
        "by_debater": {
            # swing-1rd only gave 1 round (<2 APPEARANCE_MIN_ROUNDS) -> treated as DNP so sub2 steps in!
            "swing-1rd": [_sp(0, 0, "2026-10-10", "KP", "R1", "prop", 0.0, "L", 75.0, "gb:1")],
            "wsdc-starter": [
                _sp(0, 0, "2026-10-10", "KP", "R1", "prop", 1.0, "W", 85.0, "gb:2"),
                _sp(0, 0, "2026-10-10", "KP", "R2", "opp", 1.0, "W", 85.0, "gb:3"),
            ],
            "sub1-active": [
                _sp(0, 0, "2026-10-10", "KP", "R1", "prop", 1.0, "W", 80.0, "gb:4"),
                _sp(0, 0, "2026-10-10", "KP", "R2", "opp", 0.0, "L", 80.0, "gb:5"),
            ],
            "sub2-active": [
                _sp(0, 0, "2026-10-10", "KP", "R1", "prop", 1.0, "W", 77.0, "gb:6"),
                _sp(0, 0, "2026-10-10", "KP", "R2", "opp", 0.0, "L", 77.0, "gb:7"),
            ],
        },
    }
    ev = {"event_id": "fb1", "tournament_name": t_name, "format": "KP", "weight": 1.0}
    entry = {
        "uid": "u1",
        "event_id": "fb1",
        "payload": {
            "starters": ["cap-dnp", "swing-1rd", "wsdc-starter"],
            "subs": ["sub1-active", "sub2-active"],
            "captain_id": "cap-dnp",
            "non_ca_attested": True,
        },
    }
    rec = score_manager_event(entry, ev, debaters_by_id=debs, speeches_data=speeches_data)
    # cap-dnp was replaced by sub1-active, who inherits the 2x Captain armband!
    assert rec["starters"][0]["debater_id"] == "sub1-active"
    assert rec["starters"][0]["subbed_in_for"] == "cap-dnp"
    assert rec["starters"][0]["is_captain"] is True
    assert rec["starters"][0]["captain_fallback"] is True
    assert rec["starters"][0]["multiplier"] == 2
    assert rec["captain_id"] == "sub1-active"
    assert rec["captain_fallback"] is True
    assert rec["captain_dnp"] is False

    # swing-1rd (<2 rounds) was replaced by sub2-active!
    assert rec["starters"][1]["debater_id"] == "sub2-active"
    assert rec["starters"][1]["subbed_in_for"] == "swing-1rd"


def test_pickem_numeric_tiebreaker_collusion_void_and_mid_split_join_guard():
    debs_list = [_deb(f"d{i}", 76, tourns=3) for i in range(1, 6)]
    speeches_data = {"tournaments": [], "by_debater": {}}
    season_cfg = {
        "budget": 100.0,
        "free_transfers_per_split": 1,
        "extra_transfer_cost": 8.0,
        "min_draft_tournaments": 2,
        "splits": {
            "winter": {
                "label": "Winter",
                "events": [
                    {
                        "event_id": "e1_tb",
                        "tournament_name": "T1",
                        "format": "KP",
                        "lock_at": "2026-10-01T14:00:00Z",
                        "weight": 1.0,
                        "prize_token": "free_transfer",
                        "pickems": [
                            {"id": "q1", "prompt": "Winner?", "options": ["A", "B"], "correct_option": "A"},
                        ],
                        "pickem_tiebreaker": {"id": "tb", "prompt": "Top speaks?", "actual_value": 315.0},
                    },
                    {
                        "event_id": "e2_collude",
                        "tournament_name": "T2",
                        "format": "KP",
                        "lock_at": "2026-11-01T14:00:00Z",
                        "weight": 1.0,
                        "prize_token": "free_transfer",
                        "pickems": [
                            {"id": "q1", "prompt": "Prop > 50%?", "options": ["Yes", "No"], "correct_option": "Yes"},
                            {"id": "q2", "prompt": "Any 4-0?", "options": ["Yes", "No"], "correct_option": "No"},
                        ],
                    },
                ],
            }
        },
    }
    base_roster = {"starters": ["d1", "d2", "d3"], "subs": ["d4", "d5"], "captain_id": "d1", "non_ca_attested": True}
    entries = [
        # Event 1: u1 & u2 tie 1/1; u2 guesses 314 (diff 1) vs u1 300 (diff 15).
        # u3 had an exact 315 guess on e1, BUT joined the league AFTER e1 locked -> MUST NOT retroactively steal e1!
        {"uid": "u1", "event_id": "e1_tb", "payload": {**base_roster, "pickem_answers": {"q1": "A", "tb": "300"}}},
        {"uid": "u2", "event_id": "e1_tb", "payload": {**base_roster, "pickem_answers": {"q1": "A", "tb": "314"}}},
        {"uid": "u3", "event_id": "e1_tb", "payload": {**base_roster, "pickem_answers": {"q1": "A", "tb": "315"}}},
        # Event 2: All 3 members joined before e2 lock and copy 100% identical ballots -> collusion void!
        {"uid": "u1", "event_id": "e2_collude", "payload": {**base_roster, "pickem_answers": {"q1": "Yes", "q2": "No"}}},
        {"uid": "u2", "event_id": "e2_collude", "payload": {**base_roster, "pickem_answers": {"q1": "Yes", "q2": "No"}}},
        {"uid": "u3", "event_id": "e2_collude", "payload": {**base_roster, "pickem_answers": {"q1": "Yes", "q2": "No"}}},
    ]
    leagues = {
        "L1": {
            "name": "Anti-Exploit League",
            "member_uids": ["u1", "u2", "u3"],
            "member_joined_at": {
                "u1": "2026-09-20T10:00:00Z",
                "u2": "2026-09-20T10:00:00Z",
                "u3": "2026-10-15T10:00:00Z",  # Joined mid-split AFTER e1_tb locked!
            },
        }
    }
    compiled = compile_split(
        "winter",
        season_config=season_cfg,
        entries=entries,
        leagues=leagues,
        managers_by_uid={"u1": {"display_name": "U1"}, "u2": {"display_name": "U2"}, "u3": {"display_name": "U3"}},
        debaters_data={"debaters": debs_list},
        speeches_data=speeches_data,
    )
    lg = compiled["leagues"]["L1"]

    # e1_tb: u3 excluded by member_joined_at; tiebreaker awards free_transfer strictly to u2!
    pk1 = lg["pickems"]["e1_tb"]
    assert "u3" not in pk1["by_uid"]
    assert "u3" not in lg["receipts"]["e1_tb"]
    assert pk1["tiebreaker_applied"] is True
    assert pk1["winners"] == ["u2"]

    # e2_collude: all 3 members submitted byte-identical winning ballots -> token voided!
    pk2 = lg["pickems"]["e2_collude"]
    assert pk2["collusion_voided"] is True
    assert pk2["winners"] == []


def test_multi_event_free_transfers_and_minus_8_deduction_in_standings():
    """Verify free transfers bank/consume across events and excess swaps genuinely deduct -8 pts from standings."""
    debs_list = [_deb(f"d{i}", 76, tourns=4) for i in range(1, 11)]
    t_names = ["Event 1", "Event 2", "Event 3", "Event 4"]
    # Give every debater identical clean 2-round attendance (+2) + 0 wins + +1 speaker perf (z=0.0) = 3 base pts
    # (Captain 2x = 6, two starters = 3 + 3 -> raw squad = 12.0 pts per event)
    by_debater = {}
    for d in debs_list:
        slug = d["id"]
        by_debater[slug] = []
        for t_idx, _t_name in enumerate(t_names):
            day = f"2026-10-0{t_idx + 1}"
            by_debater[slug].extend(
                [
                    _sp(0, t_idx, day, "KP", "R1", "prop", 0.0, "L", 74.0, f"gb:{t_idx}:{slug}:1"),
                    _sp(0, t_idx, day, "KP", "R2", "opp", 0.0, "L", 74.0, f"gb:{t_idx}:{slug}:2"),
                ]
            )
    speeches_data = {"tournaments": t_names, "motions": ["m0"], "motion_balance": {}, "by_debater": by_debater}

    season_cfg = {
        "budget": 100.0,
        "min_draft_tournaments": 2,
        "extra_transfer_cost": 8.0,
        "splits": {
            "winter": {
                "label": "Winter",
                "events": [
                    {
                        "event_id": "e1",
                        "tournament_name": "Event 1",
                        "format": "KP",
                        "weight": 1.0,
                        "pickems": [{"id": "q1", "prompt": "P?", "options": ["A", "B"], "correct_option": "A"}],
                    },
                    {"event_id": "e2", "tournament_name": "Event 2", "format": "KP", "weight": 1.0, "pickems": []},
                    {"event_id": "e3", "tournament_name": "Event 3", "format": "KP", "weight": 1.0, "pickems": []},
                    {"event_id": "e4", "tournament_name": "Event 4", "format": "KP", "weight": 1.0, "pickems": []},
                ],
            }
        },
    }

    # u1: wins e1 Pick'ems (+1 FT -> 2 banked), makes 1 free swap in e2 (0 penalty, 1 left),
    #     makes 3 swaps in e3 (1 free + 2 paid = -16 pts -> 12 - 16 = -4 pts, 0 left),
    #     makes 1 swap in e4 with 0 free left (-8 pts -> 12 - 8 = 4 pts).
    # u2: loses e1 Pick'ems (1 FT remains), reshuffles SAME 5 debaters in e2 (0 transfers, 0 penalty, 1 left),
    #     makes 2 swaps in e3 (1 free + 1 paid = -8 pts -> 12 - 8 = 4 pts, 0 left),
    #     keeps same 5 in e4 (0 transfers -> 12 pts).
    entries = [
        {"uid": "u1", "event_id": "e1", "payload": {"starters": ["d1", "d2", "d3"], "subs": ["d4", "d5"], "captain_id": "d1", "pickem_answers": {"q1": "A"}}},
        {"uid": "u2", "event_id": "e1", "payload": {"starters": ["d1", "d2", "d3"], "subs": ["d4", "d5"], "captain_id": "d1", "pickem_answers": {"q1": "B"}}},
        # e2
        {"uid": "u1", "event_id": "e2", "payload": {"starters": ["d6", "d2", "d3"], "subs": ["d4", "d5"], "captain_id": "d6"}},
        {"uid": "u2", "event_id": "e2", "payload": {"starters": ["d4", "d5", "d1"], "subs": ["d2", "d3"], "captain_id": "d4"}},
        # e3
        {"uid": "u1", "event_id": "e3", "payload": {"starters": ["d7", "d8", "d9"], "subs": ["d4", "d5"], "captain_id": "d7"}},
        {"uid": "u2", "event_id": "e3", "payload": {"starters": ["d6", "d7", "d1"], "subs": ["d2", "d3"], "captain_id": "d6"}},
        # e4
        {"uid": "u1", "event_id": "e4", "payload": {"starters": ["d10", "d8", "d9"], "subs": ["d4", "d5"], "captain_id": "d10"}},
        {"uid": "u2", "event_id": "e4", "payload": {"starters": ["d6", "d7", "d1"], "subs": ["d2", "d3"], "captain_id": "d6"}},
    ]
    leagues = {"L1": {"name": "Transfer Test", "member_uids": ["u1", "u2"]}}

    compiled = compile_split(
        "winter",
        season_config=season_cfg,
        entries=entries,
        leagues=leagues,
        managers_by_uid={"u1": {"display_name": "U1"}, "u2": {"display_name": "U2"}},
        debaters_data={"debaters": debs_list},
        speeches_data=speeches_data,
    )
    lg = compiled["leagues"]["L1"]
    r = lg["receipts"]

    # e1: initial draft = 0 transfers, raw 12 pts; u1 won Pick'ems (+1 FT)
    assert r["e1"]["u1"]["transfer_penalty"] == 0.0
    assert r["e1"]["u1"]["final_points"] == 12.0
    assert r["e1"]["u1"]["banked_free_transfer_won"] is True

    # e2: u1 used 1 of 2 free transfers (0 penalty); u2 reshuffled same 5 (0 transfers)
    assert r["e2"]["u1"]["transfers"]["transfer_count"] == 1
    assert r["e2"]["u1"]["transfers"]["free_used"] == 1
    assert r["e2"]["u1"]["transfer_penalty"] == 0.0
    assert r["e2"]["u1"]["final_points"] == 12.0
    assert r["e2"]["u2"]["transfers"]["transfer_count"] == 0
    assert r["e2"]["u2"]["transfer_penalty"] == 0.0

    # e3: u1 made 3 swaps with 1 free left -> -16 pts (12 - 16 = -4.0!)
    assert r["e3"]["u1"]["transfers"]["transfer_count"] == 3
    assert r["e3"]["u1"]["transfers"]["free_used"] == 1
    assert r["e3"]["u1"]["transfers"]["paid_transfers"] == 2
    assert r["e3"]["u1"]["transfer_penalty"] == 16.0
    assert r["e3"]["u1"]["final_points"] == -4.0

    # e3: u2 made 2 swaps with 1 free left -> -8 pts (12 - 8 = 4.0)
    assert r["e3"]["u2"]["transfers"]["transfer_count"] == 2
    assert r["e3"]["u2"]["transfers"]["paid_transfers"] == 1
    assert r["e3"]["u2"]["transfer_penalty"] == 8.0
    assert r["e3"]["u2"]["final_points"] == 4.0

    # e4: u1 made 1 swap with 0 free left -> -8 pts (12 - 8 = 4.0)
    assert r["e4"]["u1"]["transfers"]["free_used"] == 0
    assert r["e4"]["u1"]["transfers"]["paid_transfers"] == 1
    assert r["e4"]["u1"]["transfer_penalty"] == 8.0
    assert r["e4"]["u1"]["final_points"] == 4.0

    # Standings cumulative totals genuinely reflect every -8 / -16 deduction!
    st = {row["uid"]: row for row in lg["standings"]}
    assert st["u1"]["total_points"] == 24.0  # 12 + 12 - 4 + 4
    assert st["u1"]["free_transfers_remaining"] == 0
    assert st["u2"]["total_points"] == 40.0  # 12 + 12 + 4 + 12
    assert st["u2"]["free_transfers_remaining"] == 0


def test_pickems_only_entry_before_drafting_wins_free_transfer():
    debs_list = [_deb(f"d{i}", 76, tourns=3) for i in range(1, 6)]
    speeches_data = {"tournaments": [], "by_debater": {}}
    season_cfg = {
        "budget": 100.0,
        "free_transfers_per_split": 1,
        "extra_transfer_cost": 8.0,
        "min_draft_tournaments": 2,
        "splits": {
            "winter": {
                "label": "Winter",
                "events": [
                    {
                        "event_id": "e1_pk_only",
                        "tournament_name": "T1",
                        "format": "KP",
                        "lock_at": "2026-10-01T14:00:00Z",
                        "weight": 1.0,
                        "pickems": [
                            {"id": "q1", "prompt": "Final before 22:00?", "options": ["Yes", "No"], "correct_option": "Yes"},
                        ],
                    }
                ],
            }
        },
    }
    # u1 submitted ONLY Pick'ems (empty starters/subs) before drafting; u2 missed the Pick'em
    entries = [
        {
            "uid": "u1",
            "event_id": "e1_pk_only",
            "payload": {"starters": [None, None, None], "subs": [None, None], "captain_id": None, "pickem_answers": {"q1": "Yes"}},
        },
        {
            "uid": "u2",
            "event_id": "e1_pk_only",
            "payload": {"starters": ["d1", "d2", "d3"], "subs": ["d4", "d5"], "captain_id": "d1", "pickem_answers": {"q1": "No"}},
        },
    ]
    leagues = {"L1": {"name": "Pickem Pre-Draft", "member_uids": ["u1", "u2"]}}
    compiled = compile_split(
        "winter",
        season_config=season_cfg,
        entries=entries,
        leagues=leagues,
        managers_by_uid={"u1": {"display_name": "U1"}, "u2": {"display_name": "U2"}},
        debaters_data={"debaters": debs_list},
        speeches_data=speeches_data,
    )
    lg = compiled["leagues"]["L1"]
    assert lg["pickems"]["e1_pk_only"]["winners"] == ["u1"]
    assert lg["receipts"]["e1_pk_only"]["u1"]["valid_entry"] is False
    assert lg["receipts"]["e1_pk_only"]["u1"]["banked_free_transfer_won"] is True
    st = {row["uid"]: row for row in lg["standings"]}
    assert st["u1"]["free_transfers_remaining"] == 2  # 1 initial + 1 won from Pick'ems!
    assert st["u2"]["free_transfers_remaining"] == 1
