"""Offline unit tests for Fantasy v4.0 admin CLI, sync orchestrator, and GitHub Actions workflows."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import pytest

from scraper.fantasy_admin import apply_admin_action, load_season, slugify_event_id
from scraper.fantasy_net import format_prague_timestamp, parse_prague_timestamp
from scraper.fantasy_sync import (
    resolve_event_tournament_matches,
    run_sync,
    sanitize_event_for_client,
)
from scraper.tests.test_add_tab import _parse_workflow_yaml
from scraper.tests.test_fantasy_net import _FakeFirestoreDB


def _base_season(tmp_path: Path) -> Path:
    src = Path(__file__).resolve().parents[1] / "fantasy_season.json"
    dst = tmp_path / "fantasy_season.json"
    dst.write_text(src.read_text(encoding="utf-8"), encoding="utf-8")
    return dst


def test_admin_cli_all_manual_insertion_actions(tmp_path: Path):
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
            "prize_token": "free_transfer",
        },
        season_path=season_path,
    )
    assert res_add["event_id"] == "dl1_2026"

    # Removed tokens (triple_captain, bench_boost) must be rejected by add-event / set-pickems
    with pytest.raises(ValueError):
        apply_admin_action(
            "set-pickems",
            {
                "split": "winter",
                "event_id": "dl1_2026",
                "prize_token": "triple_captain",
                "pickems": [{"id": "q1", "prompt": "A?", "options": ["X", "Y"]}],
            },
            season_path=season_path,
        )

    # 2. set-pickems (including optional numeric tiebreaker & merge preservation)
    res_p = apply_admin_action(
        "set-pickems",
        {
            "split": "winter",
            "event_id": "dl1_2026",
            "prize_token": "free_transfer",
            "pickems": [
                {"id": "q1", "prompt": "Top team?", "options": ["Team A", "Team B"]},
                {"id": "q2", "prompt": "Prop majority?", "options": ["Yes", "No"]},
            ],
            "pickem_tiebreaker": {"id": "tb", "prompt": "Highest speaker total?"},
        },
        season_path=season_path,
    )
    assert res_p["questions"] == 2
    assert res_p["has_tiebreaker"] is True
    assert res_p["prize_token"] == "free_transfer"

    # Partial merge update on q2 MUST preserve q1!
    res_p_merge = apply_admin_action(
        "set-pickems",
        {
            "split": "winter",
            "event_id": "dl1_2026",
            "merge": True,
            "pickems": [
                {"id": "q2", "prompt": "Prop majority (updated)?", "options": ["Yes", "No"]},
            ],
        },
        season_path=season_path,
    )
    assert res_p_merge["questions"] == 2

    # 3. grade-pickems (rejects invalid option, accepts valid options + tiebreaker_value)
    with pytest.raises(ValueError):
        apply_admin_action(
            "grade-pickems",
            {"split": "winter", "event_id": "dl1_2026", "answers": {"q1": "Invalid"}},
            season_path=season_path,
        )
    res_g = apply_admin_action(
        "grade-pickems",
        {
            "split": "winter",
            "event_id": "dl1_2026",
            "answers": {"q1": "Team A", "q2": "Yes"},
            "tiebreaker_value": 318.5,
        },
        season_path=season_path,
    )
    assert res_g["graded"] == 2
    assert res_g["tiebreaker_graded"] is True

    # 4. set-tryouts (rejects unknown debater slug typos!)
    with pytest.raises(ValueError, match="Unknown debater slug"):
        apply_admin_action(
            "set-tryouts",
            {"split": "winter", "event_id": "winter_tryouts", "nt_selected": ["nonexistent-typo-slug"]},
            season_path=season_path,
        )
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

    # 5. set-break-bonuses (validates tier name AND debater slug!)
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
    with pytest.raises(ValueError, match="Unknown debater slug"):
        apply_admin_action(
            "set-break-bonuses",
            {"split": "summer", "event_id": "wsdc_2027", "break_bonuses": {"typo-slug": "octos"}},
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

    # 6. set-ca-bans (global + event) + dry_run check
    res_ca = apply_admin_action(
        "set-ca-bans",
        {"uids": ["ca1", "ca2"], "mode": "add"},
        season_path=season_path,
    )
    assert res_ca["count"] == 2
    apply_admin_action(
        "set-ca-bans",
        {"uids": ["ca1"], "mode": "remove"},
        season_path=season_path,
        dry_run=True,
    )
    saved = load_season(season_path)
    assert saved["ca_banned_uids"] == ["ca1", "ca2"]

    # set-coi has been removed
    with pytest.raises(ValueError):
        apply_admin_action("set-coi", {}, season_path=season_path)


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
                    },
                ],
            }
        },
    }

    sanitized = sanitize_event_for_client(season_cfg["splits"]["winter"]["events"][1])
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
    assert db.collection("compiled").document("winter").collection("leagues").document("ABC123").get().exists
    assert "leagues" not in (db.collection("compiled").document("winter").get().to_dict() or {})


def test_prague_time_auto_event_id_preserves_lock_and_link_tournament(tmp_path: Path):
    # CEST (October before last Sunday = UTC+2) vs CET (November = UTC+1)
    dt_cest = parse_prague_timestamp("2026-10-16 16:00")
    assert dt_cest == datetime(2026, 10, 16, 14, 0, tzinfo=timezone.utc)
    assert "16:00" in format_prague_timestamp(dt_cest)

    dt_cet = parse_prague_timestamp("2026-11-16 16:00")
    assert dt_cet == datetime(2026, 11, 16, 15, 0, tzinfo=timezone.utc)
    assert "16:00" in format_prague_timestamp(dt_cet)

    assert slugify_event_id("DL1 Čechy · Brno", dt_cest) == "dl1_cechy_brno_2026_10"

    season_path = _base_season(tmp_path)

    # Schedule without event_id or unlock_at -> auto event_id + auto Monday 08:00 Prague unlock
    res = apply_admin_action(
        "add-event",
        {
            "split": "auto",
            "label": "DL1 Čechy · Brno",
            "format": "KP",
            "kind": "standard",
            "lock_at": "2026-10-16 16:00",
            "prize_token": "free_transfer",
        },
        season_path=season_path,
    )
    assert res["split"] == "winter"
    assert res["event_id"] == "dl1_cechy_brno_2026_10"
    assert res["lock_at_utc"] == "2026-10-16T14:00:00Z"
    assert res["unlock_at_prague"].startswith("2026-10-19 08:00")

    # Updating existing event without passing lock_at MUST preserve lock_at!
    apply_admin_action(
        "add-event",
        {
            "event_id": "dl1_cechy_brno_2026_10",
            "label": "DL1 Brno (Updated)",
            "format": "KP",
        },
        season_path=season_path,
    )
    saved = load_season(season_path)
    ev = next(e for e in saved["splits"]["winter"]["events"] if e["event_id"] == "dl1_cechy_brno_2026_10")
    assert ev["lock_at"] == "2026-10-16T14:00:00Z"

    # link-tournament binds exact scraped name using event_id="latest" without touching lock_at
    res_link = apply_admin_action(
        "link-tournament",
        {"event_id": "latest", "tournament_name": "Žába na prameni Berounky", "format": "KP"},
        season_path=season_path,
    )
    assert res_link["event_id"] == "dl1_cechy_brno_2026_10"
    assert res_link["tournament_name"] == "Žába na prameni Berounky"

    # set-active-split flips winter -> summer cleanly
    res_sw = apply_admin_action("set-active-split", {"split": "summer"}, season_path=season_path)
    assert res_sw["active_split"] == "summer"
    saved2 = load_season(season_path)
    assert saved2["splits"]["summer"]["active"] is True
    assert saved2["splits"]["winter"]["active"] is False


def test_weekend_greybox_auto_match_and_mismatch_warnings():
    season_cfg: Dict[str, Any] = {
        "splits": {
            "winter": {
                "active": True,
                "events": [
                    {
                        "event_id": "dl1_2026",
                        "split": "winter",
                        "label": "DL1 Weekend",
                        "tournament_name": "DL1 Weekend",
                        "format": "KP",
                        "kind": "standard",
                        "lock_at": "2026-10-16T14:00:00Z",  # Fri 16:00 CEST
                        "unlock_at": "2026-10-19T06:00:00Z",
                    },
                    {
                        "event_id": "dl2_2026",
                        "split": "winter",
                        "label": "DL2 Missing",
                        "tournament_name": "DL2 Missing",
                        "format": "KP",
                        "kind": "standard",
                        "lock_at": "2026-11-06T15:00:00Z",  # Locked, no scraped tournament that weekend
                        "unlock_at": "2026-11-09T07:00:00Z",
                    },
                ],
            }
        }
    }
    speeches = {
        "tournaments": ["Žába na prameni Berounky"],
        "by_debater": {
            "alice": [
                [0, 0, "2026-10-17", "KP", "R1", "prop", 1.0, "W", 80.0, 0.2, 0.1, 0.15, "gb:1", False]
            ]
        },
    }
    resolved, auto_matched, warnings = resolve_event_tournament_matches(
        season_cfg,
        speeches,
        selected_splits=["winter"],
        now_utc=datetime(2026, 11, 20, 12, 0, tzinfo=timezone.utc),
    )
    assert len(auto_matched) == 1
    assert auto_matched[0]["event_id"] == "dl1_2026"
    assert auto_matched[0]["matched_name"] == "Žába na prameni Berounky"
    assert resolved["splits"]["winter"]["events"][0]["tournament_name"] == "Žába na prameni Berounky"

    # dl2_2026 has 0 matches -> loud warning with recent scraped names for copy-paste
    assert len(warnings) == 1
    assert warnings[0]["event_id"] == "dl2_2026"
    assert "Žába na prameni Berounky" in warnings[0]["recent_scraped_tournaments"]


def test_github_actions_fantasy_workflows_well_formed():
    root = Path(__file__).resolve().parents[2]
    admin_wf = (root / ".github" / "workflows" / "fantasy-admin.yml").read_text(encoding="utf-8")
    sync_wf = (root / ".github" / "workflows" / "fantasy-sync.yml").read_text(encoding="utf-8")
    sched_wf = (root / ".github" / "workflows" / "fantasy-schedule-event.yml").read_text(encoding="utf-8")
    pick_wf = (root / ".github" / "workflows" / "fantasy-set-pickems.yml").read_text(encoding="utf-8")
    res_wf = (root / ".github" / "workflows" / "fantasy-resolve-event.yml").read_text(encoding="utf-8")
    add_tab_wf = (root / ".github" / "workflows" / "add-tab.yml").read_text(encoding="utf-8")
    weekly_wf = (root / ".github" / "workflows" / "weekly-update.yml").read_text(encoding="utf-8")

    for act in ("add-event", "link-tournament", "set-active-split", "set-pickems", "grade-pickems", "set-tryouts", "set-break-bonuses", "set-ca-bans"):
        assert act in admin_wf
    assert "set-coi" not in admin_wf
    assert "coi_judged" not in res_wf
    assert "FIREBASE_SERVICE_ACCOUNT_JSON" in admin_wf
    assert "git diff --exit-code -- CNAME" in admin_wf
    assert "python -m scraper.fantasy_sync" in sync_wf

    # All data & fantasy workflows share the unified data-and-fantasy concurrency group
    for wf_text in (admin_wf, sync_wf, sched_wf, pick_wf, res_wf, add_tab_wf, weekly_wf):
        assert "group: data-and-fantasy" in wf_text

    # Cut tokens removed from workflow dropdowns (free_transfer is the sole Pick'em reward)
    for cut_tok in ("double_bonus", "star_captain", "autopilot", "triple_captain", "bench_boost"):
        assert cut_tok not in sched_wf
        assert cut_tok not in pick_wf

    # Commit happens before Firestore sync in fantasy-resolve-event.yml
    assert res_wf.index("git push") < res_wf.index("python -m scraper.fantasy_sync")

    for wf_name in (
        "fantasy-admin.yml",
        "fantasy-sync.yml",
        "fantasy-schedule-event.yml",
        "fantasy-set-pickems.yml",
        "fantasy-resolve-event.yml",
        "add-tab.yml",
        "weekly-update.yml",
    ):
        parsed = _parse_workflow_yaml(root / ".github" / "workflows" / wf_name)
        inps = (parsed.get("on") or {}).get("workflow_dispatch", {}).get("inputs") or {}
        assert len(inps) <= 10, f"{wf_name} exceeds GitHub Actions 10-input limit ({len(inps)})"

    for wf in (sched_wf, pick_wf, res_wf):
        assert "git diff --exit-code -- CNAME" in wf
        assert "python -m scraper.fantasy_sync" in wf
    assert "lock_at_prague" in sched_wf
    assert "--persist-auto-matches" in res_wf
    assert "fantasy_event_id" in add_tab_wf
    assert "link-tournament" in add_tab_wf
    assert "python -m scraper.fantasy_sync" in weekly_wf
