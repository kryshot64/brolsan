"""Offline unit tests for Fantasy v4.0 admin CLI, sync orchestrator, and GitHub Actions workflows."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Dict

import pytest

from scraper.fantasy_admin import apply_admin_action, load_season
from scraper.fantasy_sync import run_sync, sanitize_event_for_client
from scraper.tests.test_fantasy_net import _FakeFirestoreDB


def _base_season(tmp_path: Path) -> Path:
    src = Path(__file__).resolve().parents[1] / "fantasy_season.json"
    dst = tmp_path / "fantasy_season.json"
    dst.write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
    return dst


def test_admin_cli_all_seven_manual_insertion_actions(tmp_path: Path):
    season_path = _base_season(tmp_path)

    # 1. add-event (dynamic Tryouts date or regular tournament)
    res_add = apply_admin_action(
        "add-event",
        {
            "split": "winter",
            "event_id": "dl1_2026",
            "label": "DL1 Cechy",
            "tournament_name": "DL1 Cechy",
            "format": "KP",
            "kind": "standard",
            "lock_at": "2026-11-06T16:00:00Z",
            "unlock_at": "2026-11-09T08:00:00Z",
            "weight": 1.0,
            "prize_token": "autopilot",
        },
        season_path=season_path,
    )
    assert res_add["event_id"] == "dl1_2026"

    # 2. set-pickems
    res_p = apply_admin_action(
        "set-pickems",
        {
            "split": "winter",
            "event_id": "dl1_2026",
            "prize_token": "double_bonus",
            "pickems": [
                {"id": "q1", "prompt": "Top team?", "options": ["Team A", "Team B"]},
                {"id": "q2", "prompt": "Prop majority?", "options": ["Yes", "No"]},
            ],
        },
        season_path=season_path,
    )
    assert res_p["questions"] == 2
    assert res_p["prize_token"] == "double_bonus"

    # 3. grade-pickems (rejects invalid option, accepts valid options)
    with pytest.raises(ValueError):
        apply_admin_action(
            "grade-pickems",
            {"split": "winter", "event_id": "dl1_2026", "answers": {"q1": "Invalid"}},
            season_path=season_path,
        )
    res_g = apply_admin_action(
        "grade-pickems",
        {"split": "winter", "event_id": "dl1_2026", "answers": {"q1": "Team A", "q2": "Yes"}},
        season_path=season_path,
    )
    assert res_g["graded"] == 2

    # 4. set-tryouts
    res_t = apply_admin_action(
        "set-tryouts",
        {
            "split": "winter",
            "event_id": "winter_tryouts",
            "nt_selected": ["petr-kosicka"],
            "eurosdc_backups": ["julie-domanska"],
            "attendees": ["krystof-olsa"],
        },
        season_path=season_path,
    )
    assert res_t["counts"] == {"nt_selected": 1, "eurosdc_backups": 1, "attendees": 1}

    # 5. set-break-bonuses (validates tier name)
    apply_admin_action(
        "add-event",
        {
            "split": "summer",
            "event_id": "wsdc_2027",
            "tournament_name": "WSDC 2027",
            "format": "WSDC",
            "kind": "wsdc",
            "lock_at": "2027-07-18T10:00:00Z",
            "weight": 2.0,
        },
        season_path=season_path,
    )
    res_b = apply_admin_action(
        "set-break-bonuses",
        {"split": "summer", "event_id": "wsdc_2027", "break_bonuses": {"petr-kosicka": "partial_double_octos"}},
        season_path=season_path,
    )
    assert res_b["entries"] == 1
    with pytest.raises(ValueError):
        apply_admin_action(
            "set-break-bonuses",
            {"split": "summer", "event_id": "wsdc_2027", "break_bonuses": {"petr-kosicka": "made_up_tier"}},
            season_path=season_path,
        )

    # 6. set-ca-bans (global + event)
    res_ca = apply_admin_action(
        "set-ca-bans",
        {"uids": ["ca1", "ca2"], "mode": "add"},
        season_path=season_path,
    )
    assert res_ca["count"] == 2

    # 7. set-coi (DM-reported Judge COI round neutralization)
    res_coi = apply_admin_action(
        "set-coi",
        {"split": "winter", "event_id": "dl1_2026", "uid": "judge1", "debater_id": "alice", "round_label": "R2"},
        season_path=season_path,
    )
    assert res_coi["total_coi_records"] == 1

    # Dry run does not modify file
    apply_admin_action(
        "set-coi",
        {"split": "winter", "event_id": "dl1_2026", "uid": "judge1", "debater_id": "alice", "round_label": "R2", "mode": "remove"},
        season_path=season_path,
        dry_run=True,
    )
    saved = load_season(season_path)
    dl1 = next(e for e in saved["splits"]["winter"]["events"] if e["event_id"] == "dl1_2026")
    assert len(dl1["coi_judged_rounds"]) == 1


def test_fantasy_sync_skips_tba_events_sanitizes_and_publishes():
    db = _FakeFirestoreDB()
    season_cfg: Dict[str, Any] = {
        "budget": 100.0,
        "free_transfers_per_split": 1,
        "extra_transfer_cost": 8.0,
        "min_draft_tournaments": 2,
        "splits": {
            "winter": {
                "label": "Winter",
                "active": True,
                "events": [
                    {
                        "event_id": "winter_tryouts",
                        "split": "winter",
                        "tournament_name": "Czech NT Tryouts",
                        "format": "WSDC",
                        "kind": "tryouts",
                        "lock_at": None,  # Unscheduled TBA -> skipped from events/* sync!
                        "weight": 1.0,
                    },
                    {
                        "event_id": "dl1",
                        "split": "winter",
                        "tournament_name": "DL1",
                        "format": "KP",
                        "kind": "standard",
                        "lock_at": "2026-11-06T16:00:00Z",
                        "weight": 1.0,
                        "prize_token": "free_transfer",
                        "pickems": [
                            {"id": "q1", "prompt": "Who wins?", "options": ["A", "B"], "correct_option": None}
                        ],
                        "coi_judged_rounds": [{"uid": "j1", "debater_id": "d1", "round_label": "R1"}],
                    },
                ],
            }
        },
    }

    sanitized = sanitize_event_for_client(season_cfg["splits"]["winter"]["events"][1])
    assert "coi_judged_rounds" not in sanitized
    assert sanitized["pickems"][0]["graded"] is False
    assert "correct_option" not in sanitized["pickems"][0]

    db.collection("leagues").document("ABC123").set(
        {"name": "Test League", "commissioner_uid": "u1", "member_uids": ["u1"]}
    )
    db.collection("managers").document("u1").set({"display_name": "Alice", "email": "never@leak.test"})

    res = run_sync(
        db,
        season_config=season_cfg,
        debaters_data={"debaters": []},
        speeches_data={"tournaments": [], "by_debater": {}},
    )
    assert res["ok"] is True
    assert res["synced_events"] == ["dl1"]
    assert res["skipped_unscheduled"] == ["winter_tryouts"]
    assert res["compiled"]["winter"]["leagues"] == 1
    assert db.collection("compiled").document("winter").get().exists


def test_github_actions_fantasy_workflows_well_formed():
    root = Path(__file__).resolve().parents[2]
    admin_wf = (root / ".github" / "workflows" / "fantasy-admin.yml").read_text(encoding="utf-8")
    sync_wf = (root / ".github" / "workflows" / "fantasy-sync.yml").read_text(encoding="utf-8")

    for act in ("add-event", "set-pickems", "grade-pickems", "set-tryouts", "set-break-bonuses", "set-ca-bans", "set-coi"):
        assert act in admin_wf
    assert "FIREBASE_SERVICE_ACCOUNT_JSON" in admin_wf
    assert "git diff --exit-code -- CNAME" in admin_wf
    assert "python -m scraper.fantasy_sync" in sync_wf
