"""Unit tests for Tryouts selections, blank WSDC/EuroSDC stars, auto-fill-in lifecycle & Fantasy integration."""

from __future__ import annotations

import json
from pathlib import Path

import pytest

from scraper.fantasy_pricing import build_gold_star_set, has_gold_star, is_captain_eligible
from scraper.fantasy_score import compile_split
from scraper.merge import build_debaters_dataset
from scraper.models import SpeakerTournamentResult, TournamentData
from scraper.tryouts import (
    apply_tryouts_selections,
    resolve_debater_references,
    sync_pending_stars_into_debaters,
)


def _sample_debaters_payload() -> dict:
    return {
        "generated_at": "2026-12-20T00:00:00Z",
        "debaters": [
            {
                "id": "petr-kosicka",
                "display_name": "Petr Kosička",
                "overall_rating": 104,
                "wsdc_count": 2,
                "eurosdc_count": 1,
                "pending_wsdc_count": 0,
                "pending_eurosdc_count": 0,
                "recent_tournaments": [
                    {"name": "DL1 2026", "format": "KP", "date": "2026-10-10"},
                    {"name": "WSDC 2026", "format": "WSDC", "date": "2026-07-20"},
                ],
            },
            {
                "id": "anna-novakova",
                "display_name": "Anna Nováková",
                "overall_rating": 86,
                "wsdc_count": 0,
                "eurosdc_count": 0,
                "pending_wsdc_count": 0,
                "pending_eurosdc_count": 0,
                "recent_tournaments": [
                    {"name": "DL1 2026", "format": "KP", "date": "2026-10-10"},
                    {"name": "DL2 2026", "format": "KP", "date": "2026-11-10"},
                ],
            },
            {
                "id": "jan-dvorak",
                "display_name": "Jan Dvořák",
                "overall_rating": 82,
                "wsdc_count": 0,
                "eurosdc_count": 1,
                "pending_wsdc_count": 0,
                "pending_eurosdc_count": 0,
                "recent_tournaments": [
                    {"name": "DL1 2026", "format": "KP", "date": "2026-10-10"},
                    {"name": "EuroSDC 2025", "format": "WSDC", "date": "2025-07-10"},
                ],
            },
            {
                "id": "eva-svobodova",
                "display_name": "Eva Svobodová",
                "overall_rating": 79,
                "wsdc_count": 0,
                "eurosdc_count": 0,
                "pending_wsdc_count": 0,
                "pending_eurosdc_count": 0,
                "recent_tournaments": [
                    {"name": "DL1 2026", "format": "KP", "date": "2026-10-10"},
                    {"name": "DL2 2026", "format": "KP", "date": "2026-11-10"},
                ],
            },
            {
                "id": "tomas-maly",
                "display_name": "Tomáš Malý",
                "overall_rating": 76,
                "wsdc_count": 0,
                "eurosdc_count": 0,
                "pending_wsdc_count": 0,
                "pending_eurosdc_count": 0,
                "recent_tournaments": [
                    {"name": "DL1 2026", "format": "KP", "date": "2026-10-10"},
                    {"name": "DL2 2026", "format": "KP", "date": "2026-11-10"},
                ],
            },
        ],
    }


def _sample_sources_payload() -> dict:
    return {
        "manual_special_events": [],
        "pending_special_events": [],
        "tabbycat": [
            {"name": "WSDC 2026", "format": "WSDC", "year": 2026, "special_event": "wsdc"},
            {"name": "EuroSDC 2025", "format": "WSDC", "year": 2025, "special_event": "eurosdc"},
        ],
    }


def _sample_season_payload() -> dict:
    return {
        "schema_version": 1,
        "version": "4.0",
        "budget": 100.0,
        "free_transfers_per_split": 1,
        "extra_transfer_cost": 8.0,
        "min_draft_tournaments": 2,
        "tryouts_bonuses": {"nt_selected": 20, "eurosdc_backups": 10, "attendees": 5},
        "splits": {
            "winter": {
                "label": "Winter Split",
                "active": True,
                "events": [
                    {
                        "event_id": "winter_tryouts",
                        "split": "winter",
                        "label": "Czech NT Tryouts",
                        "tournament_name": "Czech NT Tryouts",
                        "format": "WSDC",
                        "kind": "tryouts",
                        "lock_at": None,
                        "unlock_at": None,
                        "weight": 1.0,
                        "pickems": [
                            {
                                "id": "q1",
                                "prompt": "Top club?",
                                "options": ["Prague", "Brno"],
                                "correct_option": None,
                            }
                        ],
                        "manual_bonuses": {
                            "nt_selected": [],
                            "eurosdc_backups": [],
                            "attendees": [],
                        },
                    }
                ],
            }
        },
    }


def test_resolve_debater_references_supports_names_diacritics_and_slugs():
    debaters = _sample_debaters_payload()["debaters"]
    resolved = resolve_debater_references(
        ["Petr Kosicka", "anna-novakova", "Dvořák Jan"],
        debaters,
        field_name="nt_selected",
    )
    assert [r["id"] for r in resolved] == ["anna-novakova", "jan-dvorak", "petr-kosicka"]

    with pytest.raises(ValueError, match="Unknown debater"):
        resolve_debater_references(["Nonexistent Person"], debaters, field_name="nt_selected")


def test_apply_tryouts_selections_grants_blank_stars_respects_one_silver_rule_and_evaluates_fantasy(
    tmp_path: Path,
):
    debaters_path = tmp_path / "debaters.json"
    sources_path = tmp_path / "sources.json"
    season_path = tmp_path / "fantasy_season.json"

    debaters_path.write_text(json.dumps(_sample_debaters_payload()), encoding="utf-8")
    sources_path.write_text(json.dumps(_sample_sources_payload()), encoding="utf-8")
    season_path.write_text(json.dumps(_sample_season_payload()), encoding="utf-8")

    # 1. Dry-run must NOT mutate any file
    dry_res = apply_tryouts_selections(
        wsdc_year=2027,
        eurosdc_year=2026,
        nt_selected=["Petr Kosička", "Anna Novakova"],
        eurosdc_selected=["Jan Dvořák", "eva-svobodova"],
        attendees=["Tomáš Malý"],
        pickem_answers={"q1": "Prague"},
        sources_path=sources_path,
        debaters_path=debaters_path,
        season_path=season_path,
        dry_run=True,
    )
    assert dry_res["dry_run"] is True
    assert json.loads(sources_path.read_text(encoding="utf-8"))["pending_special_events"] == []

    # 2. Live apply
    res = apply_tryouts_selections(
        wsdc_year=2027,
        eurosdc_year=2026,
        nt_selected=["Petr Kosička", "Anna Novakova"],
        eurosdc_selected=["Jan Dvořák", "eva-svobodova"],
        attendees=["Tomáš Malý"],
        pickem_answers={"q1": "Prague"},
        sources_path=sources_path,
        debaters_path=debaters_path,
        season_path=season_path,
        dry_run=False,
    )
    assert res["wsdc_year"] == 2027
    assert res["eurosdc_year"] == 2026
    assert res["fantasy"]["lock_auto_set"] is True
    assert res["fantasy"]["counts"] == {"nt_selected": 2, "eurosdc_backups": 2, "attendees": 1}

    updated_debaters = {
        d["id"]: d for d in json.loads(debaters_path.read_text(encoding="utf-8"))["debaters"]
    }
    # Petr already has 2 filled WSDC stars -> now ALSO gets 1 blank gold star
    assert updated_debaters["petr-kosicka"]["wsdc_count"] == 2
    assert updated_debaters["petr-kosicka"]["pending_wsdc_count"] == 1
    # Anna has 0 WSDC stars -> gets 1 blank gold star
    assert updated_debaters["anna-novakova"]["wsdc_count"] == 0
    assert updated_debaters["anna-novakova"]["pending_wsdc_count"] == 1
    # Jan already went to EuroSDC (eurosdc_count == 1) -> NO blank silver star (1-silver-star rule!)
    assert updated_debaters["jan-dvorak"]["eurosdc_count"] == 1
    assert updated_debaters["jan-dvorak"]["pending_eurosdc_count"] == 0
    # Eva never went to EuroSDC -> gets 1 blank silver star
    assert updated_debaters["eva-svobodova"]["eurosdc_count"] == 0
    assert updated_debaters["eva-svobodova"]["pending_eurosdc_count"] == 1
    # Tomáš only participated -> no blank stars
    assert updated_debaters["tomas-maly"]["pending_wsdc_count"] == 0
    assert updated_debaters["tomas-maly"]["pending_eurosdc_count"] == 0

    # Blank gold star debaters CANNOT be Captain going forward; blank silver star debaters CAN be Captain!
    assert has_gold_star(updated_debaters["anna-novakova"]) is True
    assert is_captain_eligible(updated_debaters["anna-novakova"]) is False
    assert has_gold_star(updated_debaters["eva-svobodova"]) is False
    assert is_captain_eligible(updated_debaters["eva-svobodova"]) is True
    assert "anna-novakova" in build_gold_star_set(list(updated_debaters.values()))

    # 3. Seamless Fantasy Tryouts evaluation via compile_split:
    #    - At winter_tryouts itself, managers who legally captained Anna BEFORE she won Tryouts are NOT retroactively disqualified!
    #    - At any subsequent event (e.g. Summer Split EuroSDC), Anna's blank gold star BLOCKS her from being Captain!
    season_cfg = json.loads(season_path.read_text(encoding="utf-8"))
    season_cfg["splits"]["summer"] = {
        "label": "Summer Split",
        "active": False,
        "events": [
            {
                "event_id": "summer_eurosdc",
                "split": "summer",
                "label": "EuroSDC 2027",
                "tournament_name": "EuroSDC 2027",
                "format": "WSDC",
                "kind": "eurosdc",
                "lock_at": "2027-06-01T12:00:00Z",
                "unlock_at": "2027-06-08T08:00:00Z",
                "weight": 1.5,
                "pickems": [],
            }
        ],
    }
    debaters_data = json.loads(debaters_path.read_text(encoding="utf-8"))
    compiled_winter = compile_split(
        split_id="winter",
        season_config=season_cfg,
        debaters_data=debaters_data,
        speeches_data={"tournaments": [], "by_debater": {}},
        leagues={"TRY123": {"invite_code": "TRY123", "name": "Test League", "member_uids": ["u1", "u2"]}},
        managers_by_uid={
            "u1": {"display_name": "Manager 1"},
            "u2": {"display_name": "Manager 2"},
        },
        entries=[
            {
                "event_id": "winter_tryouts",
                "uid": "u1",
                "payload": {
                    # Captain = Eva (+10 * 2 = 20) + Anna (+20) + Tomáš (+5) = 45 pts
                    "starters": ["anna-novakova", "eva-svobodova", "tomas-maly"],
                    "subs": ["jan-dvorak", "petr-kosicka"],
                    "captain_id": "eva-svobodova",
                    "pickem_answers": {"q1": "Prague"},
                },
            },
            {
                "event_id": "winter_tryouts",
                "uid": "u2",
                "payload": {
                    # Captain = Anna (+20 * 2 = 40) + Eva (+10) + Tomáš (+5) = 55 pts (valid at Tryouts itself!)
                    "starters": ["anna-novakova", "eva-svobodova", "tomas-maly"],
                    "subs": ["jan-dvorak", "petr-kosicka"],
                    "captain_id": "anna-novakova",
                    "pickem_answers": {"q1": "Brno"},
                },
            },
        ],
    )
    rec_u1 = compiled_winter["leagues"]["TRY123"]["receipts"]["winter_tryouts"]["u1"]
    assert rec_u1["valid_entry"] is True
    assert rec_u1["final_points"] == 45
    assert rec_u1["banked_free_transfer_won"] is True

    rec_u2 = compiled_winter["leagues"]["TRY123"]["receipts"]["winter_tryouts"]["u2"]
    assert rec_u2["valid_entry"] is True
    assert rec_u2["final_points"] == 55

    # In the Summer Split (post-Tryouts), captaining blank-gold-star Anna MUST be rejected!
    compiled_summer = compile_split(
        split_id="summer",
        season_config=season_cfg,
        debaters_data=debaters_data,
        speeches_data={"tournaments": [], "by_debater": {}},
        leagues={"TRY123": {"invite_code": "TRY123", "name": "Test League", "member_uids": ["u1", "u2"]}},
        managers_by_uid={
            "u1": {"display_name": "Manager 1"},
            "u2": {"display_name": "Manager 2"},
        },
        entries=[
            {
                "event_id": "summer_eurosdc",
                "uid": "u1",
                "payload": {
                    # Captain = Eva (blank silver star -> valid!)
                    "starters": ["anna-novakova", "eva-svobodova", "tomas-maly"],
                    "subs": ["jan-dvorak", "petr-kosicka"],
                    "captain_id": "eva-svobodova",
                },
            },
            {
                "event_id": "summer_eurosdc",
                "uid": "u2",
                "payload": {
                    # Captain = Anna (blank gold star -> INVALID!)
                    "starters": ["anna-novakova", "eva-svobodova", "tomas-maly"],
                    "subs": ["jan-dvorak", "petr-kosicka"],
                    "captain_id": "anna-novakova",
                },
            },
        ],
    )
    assert compiled_summer["leagues"]["TRY123"]["receipts"]["summer_eurosdc"]["u1"]["valid_entry"] is True
    rec_bad = compiled_summer["leagues"]["TRY123"]["receipts"]["summer_eurosdc"]["u2"]
    assert rec_bad["valid_entry"] is False
    assert any("cannot be Captain" in e for e in rec_bad["validation_errors"])


def test_merge_blank_stars_do_not_alter_ovr_and_auto_fill_when_wsdc_happens():
    base_kp = TournamentData(
        name="DL1 2026",
        format="KP",
        date="2026-10-10",
        source="greybox",
        results=[
            SpeakerTournamentResult(
                speaker_name="Anna Nováková",
                tournament_name="DL1 2026",
                format="KP",
                date="2026-10-10",
                avg_score=78.0,
                speeches=4,
                source="greybox",
                source_speaker_id="101",
            ),
            SpeakerTournamentResult(
                speaker_name="Eva Svobodová",
                tournament_name="DL1 2026",
                format="KP",
                date="2026-10-10",
                avg_score=74.0,
                speeches=4,
                source="greybox",
                source_speaker_id="102",
            ),
        ],
    )

    pending = [
        {"name": "WSDC 2027", "year": 2027, "special_event": "wsdc", "speakers": ["anna-novakova"]},
        {"name": "EuroSDC 2027", "year": 2027, "special_event": "eurosdc", "speakers": ["eva-svobodova"]},
    ]

    # Without pending stars (baseline OVR check)
    ds_base, _ = build_debaters_dataset([base_kp], greybox_only=True)
    base_by_id = {d["id"]: d for d in ds_base["debaters"]}

    # With pending stars BEFORE WSDC/EuroSDC 2027 occur
    ds_pending, _ = build_debaters_dataset([base_kp], greybox_only=True, pending_special_events=pending)
    pend_by_id = {d["id"]: d for d in ds_pending["debaters"]}

    assert pend_by_id["anna-novakova"]["wsdc_count"] == 0
    assert pend_by_id["anna-novakova"]["pending_wsdc_count"] == 1
    assert pend_by_id["anna-novakova"]["overall_rating"] == base_by_id["anna-novakova"]["overall_rating"]

    assert pend_by_id["eva-svobodova"]["eurosdc_count"] == 0
    assert pend_by_id["eva-svobodova"]["pending_eurosdc_count"] == 1
    assert pend_by_id["eva-svobodova"]["overall_rating"] == base_by_id["eva-svobodova"]["overall_rating"]

    # Now WSDC 2027 & EuroSDC 2027 actually happen and get scraped!
    wsdc_2027 = TournamentData(
        name="WSDC 2027",
        format="WSDC",
        date="2027-07-20",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult(
                speaker_name="Anna Nováková",
                tournament_name="WSDC 2027",
                format="WSDC",
                date="2027-07-20",
                avg_score=71.5,
                speeches=6,
                source="tabbycat",
            ),
            SpeakerTournamentResult(
                speaker_name="Intl Opponent",
                tournament_name="WSDC 2027",
                format="WSDC",
                date="2027-07-20",
                avg_score=70.0,
                speeches=6,
                source="tabbycat",
            ),
        ],
    )
    eurosdc_2027 = TournamentData(
        name="EuroSDC 2027",
        format="WSDC",
        date="2027-08-10",
        source="tabbycat",
        special_event="eurosdc",
        results=[
            SpeakerTournamentResult(
                speaker_name="Eva Svobodová",
                tournament_name="EuroSDC 2027",
                format="WSDC",
                date="2027-08-10",
                avg_score=70.5,
                speeches=5,
                source="tabbycat",
            ),
            SpeakerTournamentResult(
                speaker_name="Intl Opponent 2",
                tournament_name="EuroSDC 2027",
                format="WSDC",
                date="2027-08-10",
                avg_score=69.0,
                speeches=5,
                source="tabbycat",
            ),
        ],
    )

    ds_after, _ = build_debaters_dataset(
        [base_kp, wsdc_2027, eurosdc_2027],
        greybox_only=True,
        pending_special_events=pending,
    )
    after_by_id = {d["id"]: d for d in ds_after["debaters"]}

    # Blank stars automatically filled in & cleared!
    assert after_by_id["anna-novakova"]["wsdc_count"] == 1
    assert after_by_id["anna-novakova"]["pending_wsdc_count"] == 0
    assert after_by_id["eva-svobodova"]["eurosdc_count"] == 1
    assert after_by_id["eva-svobodova"]["pending_eurosdc_count"] == 0


def test_sync_pending_stars_auto_resolves_when_tabbycat_year_exists():
    debaters_data = _sample_debaters_payload()
    sources_data = _sample_sources_payload()
    # WSDC 2026 is already in sources_data["tabbycat"] AND in recent_tournaments
    sources_data["pending_special_events"] = [
        {"name": "WSDC 2026", "year": 2026, "special_event": "wsdc", "speakers": ["anna-novakova"]},
        {"name": "WSDC 2027", "year": 2027, "special_event": "wsdc", "speakers": ["eva-svobodova"]},
    ]
    summary = sync_pending_stars_into_debaters(debaters_data, sources_data)
    by_id = {d["id"]: d for d in debaters_data["debaters"]}
    assert "WSDC 2026" in summary["auto_resolved_completed_events"]
    assert by_id["anna-novakova"]["pending_wsdc_count"] == 0
    assert by_id["eva-svobodova"]["pending_wsdc_count"] == 1


def test_tryouts_partial_update_preserves_other_tiers_supports_clear_and_writes_compact_debaters(
    tmp_path: Path,
):
    debaters_path = tmp_path / "debaters.json"
    sources_path = tmp_path / "sources.json"
    season_path = tmp_path / "fantasy_season.json"

    season_data = _sample_season_payload()
    # Rename default event_id to verify fallback to latest kind=="tryouts"
    season_data["splits"]["winter"]["events"][0]["event_id"] = "czech_tryouts_2027"

    debaters_path.write_text(json.dumps(_sample_debaters_payload()), encoding="utf-8")
    sources_path.write_text(json.dumps(_sample_sources_payload()), encoding="utf-8")
    season_path.write_text(json.dumps(season_data), encoding="utf-8")

    # Run 1: tag NT + EuroSDC
    res1 = apply_tryouts_selections(
        wsdc_year=2027,
        nt_selected=["Anna Nováková"],
        eurosdc_selected=["Eva Svobodová"],
        sources_path=sources_path,
        debaters_path=debaters_path,
        season_path=season_path,
        dry_run=False,
    )
    assert res1["fantasy"]["event_id"] == "czech_tryouts_2027"
    # Verify debaters.json is written compactly (single-line minified, matching scraper/run.py)
    raw_deb = debaters_path.read_text(encoding="utf-8")
    assert "\n" not in raw_deb.strip()

    # Run 2: partial follow-up adding ONLY attendees must NOT wipe nt_selected or eurosdc_backups!
    res2 = apply_tryouts_selections(
        wsdc_year=2027,
        attendees=["Tomáš Malý"],
        sources_path=sources_path,
        debaters_path=debaters_path,
        season_path=season_path,
        dry_run=False,
    )
    assert res2["fantasy"]["counts"] == {"nt_selected": 1, "eurosdc_backups": 1, "attendees": 1}

    # Run 3: explicit CLEAR removes eurosdc blank star & Fantasy eurosdc_backups without touching NT
    res3 = apply_tryouts_selections(
        wsdc_year=2027,
        eurosdc_selected=["CLEAR"],
        sources_path=sources_path,
        debaters_path=debaters_path,
        season_path=season_path,
        dry_run=False,
    )
    assert res3["fantasy"]["counts"] == {"nt_selected": 1, "eurosdc_backups": 0, "attendees": 1}
    by_id = {d["id"]: d for d in json.loads(debaters_path.read_text(encoding="utf-8"))["debaters"]}
    assert by_id["anna-novakova"]["pending_wsdc_count"] == 1
    assert by_id["eva-svobodova"]["pending_eurosdc_count"] == 0

