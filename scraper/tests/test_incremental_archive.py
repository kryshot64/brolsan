"""Unit tests for deterministic archive snapshots, --incremental mode, circuit breaker, and Pages staging."""

from __future__ import annotations

from datetime import datetime, timezone
import json
import os
import time
from pathlib import Path
from unittest.mock import MagicMock, patch

import pytest

from scraper.archive import (
    ARCHIVE_SCHEMA_VERSION,
    CircuitBreakerError,
    build_archive_payload,
    deserialize_greybox_tournament,
    deserialize_tabbycat_tournament,
    load_archive_snapshot,
    purge_speaker_from_archive,
    save_archive_snapshot,
    serialize_tabbycat_tournament_pre_scored,
    sum_ib_by_season,
    tabbycat_archive_key,
    validate_and_commit_output,
    validate_and_commit_speeches,
)
from scraper.greybox import scrape_greybox_incremental
from scraper.http_client import CachedHttpClient
from scraper.merge import (
    apply_weekly_rank_deltas,
    build_debaters_dataset,
    compute_leaderboard_ranks,
    get_wednesday_week_id,
)
from scraper.models import MotionRecord, SpeakerTournamentResult, SpeechRecord, TournamentData
from scraper.run import run_pipeline
from scraper.stage_pages import stage_pages
from scraper.tagger import get_gemini_config, tag_motions


def _sample_greybox_tournament(tid: str = "101", season_id: str = "26", debates: int = 40) -> TournamentData:
    m = MotionRecord(motion_hash="h_kp_1", motion_text="THW tax carbon", sources=["greybox"])
    return TournamentData(
        name="DL 2025/2026",
        format="KP",
        date="2025-11-10",
        source="greybox",
        results=[
            SpeakerTournamentResult(
                "Kryštof Olša", "DL 2025/2026", "KP", "2025-11-10", 83.0, 4,
                rank=1, source="greybox", source_speaker_id="3619",
            ),
            SpeakerTournamentResult(
                "Julie Domanská", "DL 2025/2026", "KP", "2025-11-10", 80.0, 4,
                rank=2, source="greybox", source_speaker_id="3538",
            ),
            SpeakerTournamentResult(
                "Jan Novák", "DL 2025/2026", "KP", "2025-11-10", 74.0, 4,
                rank=3, source="greybox", source_speaker_id="4000",
            ),
        ],
        speeches=[
            SpeechRecord("Kryštof Olša", "DL 2025/2026", "KP", "2025-11-10", 83.0, motion_id="h_kp_1", round_label="debata:1", source="greybox", source_speaker_id="3619"),
            SpeechRecord("Julie Domanská", "DL 2025/2026", "KP", "2025-11-10", 80.0, motion_id="h_kp_1", round_label="debata:1", source="greybox", source_speaker_id="3538"),
        ],
        motions={"h_kp_1": m},
        greybox_turnaj_id=tid,
        greybox_season_id=season_id,
        greybox_debates_count=debates,
    )


def _sample_wsdc_2025() -> TournamentData:
    m = MotionRecord(motion_hash="h_wsdc_25", motion_text="THW reform UN", sources=["tabbycat:WSDC 2025"])
    return TournamentData(
        name="World Schools Debating Championships 2025",
        format="WSDC",
        date="2025",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Krystof Olsa", "World Schools Debating Championships 2025", "WSDC", "2025", 73.0, 6, rank=20, source="tabbycat"),
            SpeakerTournamentResult("International Opponent A", "World Schools Debating Championships 2025", "WSDC", "2025", 70.0, 6, rank=100, source="tabbycat"),
            SpeakerTournamentResult("International Opponent B", "World Schools Debating Championships 2025", "WSDC", "2025", 68.0, 6, rank=180, source="tabbycat"),
        ],
        positions={"Krystof Olsa": {"1st": 3, "2nd": 3}},
        speeches=[
            SpeechRecord("Krystof Olsa", "World Schools Debating Championships 2025", "WSDC", "2025", 73.0, motion_id="h_wsdc_25", round_label="R1", source="tabbycat"),
            SpeechRecord("International Opponent A", "World Schools Debating Championships 2025", "WSDC", "2025", 70.0, motion_id="h_wsdc_25", round_label="R1", source="tabbycat"),
        ],
        motions={"h_wsdc_25": m},
    )


def test_deterministic_archive_gzip_produces_zero_byte_diff(tmp_path: Path):
    gb = _sample_greybox_tournament()
    wsdc = _sample_wsdc_2025()
    wsdc_cfg = {
        "name": "World Schools Debating Championships 2025",
        "url": "https://wsdc2025.calicotab.com/_/",
        "format": "WSDC",
        "year": 2025,
        "special_event": "wsdc",
    }
    payload = build_archive_payload(
        greybox_tournaments=[gb],
        greybox_positions_by_source_id={"3619": {"A2": 4}, "3538": {"N3": 4}},
        greybox_ib_by_season={"25": {"3619": ("Kryštof Olša", 120.0)}, "26": {"3619": ("Kryštof Olša", 50.0)}},
        tabbycat_entries=[(tabbycat_archive_key(wsdc_cfg), wsdc)],
    )

    p1 = tmp_path / "a1.json.gz"
    p2 = tmp_path / "a2.json.gz"
    save_archive_snapshot(payload, p1)
    time.sleep(0.05)
    save_archive_snapshot(payload, p2)

    assert p1.read_bytes() == p2.read_bytes()
    # Non-Greybox international opponents were trimmed from archived Tabbycat results while keeping full-field z_score!
    loaded = load_archive_snapshot(p1)
    tab_obj = loaded["tabbycat_tournaments"][tabbycat_archive_key(wsdc_cfg)]
    assert len(tab_obj["results"]) == 1
    assert tab_obj["results"][0]["n"] == "Krystof Olsa"
    assert tab_obj["results"][0]["z"] > 1.0  # computed against all 3 speakers before trimming


def test_season_rollover_ib_by_season_never_drops_or_double_counts(tmp_path: Path):
    gb = _sample_greybox_tournament(tid="101", season_id="26", debates=40)
    archive = build_archive_payload(
        greybox_tournaments=[gb],
        greybox_positions_by_source_id={"3619": {"A2": 4}},
        greybox_ib_by_season={
            "25": {"3619": ("Kryštof Olša", 150.0), "3538": ("Julie Domanská", 80.0)},
            "26": {"3619": ("Kryštof Olša", 100.0), "3538": ("Julie Domanská", 90.0)},
        },
        tabbycat_entries=[],
    )

    # Simulate rollover from 2026/2027 (season 26) -> new 2027/2028 (season 27) opening on Greybox!
    seasons_html = (
        '<div id="mainbody"><p>'
        '<a href="./?page=season&amp;set_season=25">2025/2026</a>'
        '<a href="./?page=season&amp;set_season=26">2026/2027</a>'
        '<a href="./?page=season&amp;set_season=27">2027/2028</a>'
        "</p></div>"
    )
    vsichni_27_html = (
        '<div id="mainbody"><table>'
        "<tr><th>jméno</th><th>klub</th><th>člen</th><th>IB</th></tr>"
        '<tr><td><a href="./?page=clovek&amp;clovek_id=3619">Kryštof Olša</a></td><td>K</td><td>ano</td><td>25.5</td></tr>'
        "</table></div>"
    )
    empty_turnaje_html = '<div id="mainbody"><table><tr><th>t</th><th>od</th><th>do</th><th>s</th><th>d</th></tr></table></div>'

    client = CachedHttpClient(cache_dir=tmp_path, use_cache=False, delay=0.0)

    def fake_get_text(url: str, **kwargs):
        if "set_season=27" in url:
            return "<html>ok</html>"
        if "?page=season" in url:
            return seasons_html
        if "kdo=vsichni" in url:
            return vsichni_27_html
        if "?page=turnaje" in url:
            return empty_turnaje_html
        return None

    client.get_text = MagicMock(side_effect=fake_get_text)
    res = scrape_greybox_incremental(
        client,
        {"enabled": True, "base_url": "https://statistiky.debatovani.cz/", "format": "KP"},
        archive,
        fetch_positions=True,
    )

    # Season 25 + 26 preserved intact; season 27 added cleanly with ZERO double-counting!
    assert set(res.ib_by_season.keys()) == {"25", "26", "27"}
    assert res.ib_by_source_id["3619"] == pytest.approx(275.5)  # 150 + 100 + 25.5
    assert res.ib_by_source_id["3538"] == pytest.approx(170.0)  # 80 + 90 (retired/no 2027 IB yet -> preserved!)

    # Re-running the exact same season 27 fetch with updated 30.0 replaces season 27 rather than adding 25.5 + 30.0
    res.ib_by_season["27"]["3619"] = ("Kryštof Olša", 30.0)
    totals_after, _ = sum_ib_by_season(res.ib_by_season)
    assert totals_after["3619"] == pytest.approx(280.0)


def test_incremental_preserves_wsdc_2025_stars_without_cache_or_manual_tabs_and_overlays_special_event(tmp_path: Path):
    gb = _sample_greybox_tournament()
    wsdc = _sample_wsdc_2025()
    wsdc_cfg = {
        "name": "World Schools Debating Championships 2025",
        "url": "https://wsdc2025.calicotab.com/_/",
        "format": "WSDC",
        "year": 2025,
        "special_event": "wsdc",
        "manual_speaker_csv": str(tmp_path / "missing_manual_tabs" / "wsdc2025.csv"),
    }
    refresh_fail_cfg = {
        "name": "EuroSDC 2025",
        "url": "https://eurosdc25.calicotab.com/eurosdc-25/",
        "format": "WSDC",
        "year": 2025,
        "special_event": "eurosdc",
        "refresh_weekly": True,
    }
    euro = TournamentData(
        name="EuroSDC 2025",
        format="WSDC",
        date="2025",
        source="tabbycat",
        special_event=None,  # deliberately None when archived to prove sources.json overlays "eurosdc"!
        results=[
            SpeakerTournamentResult("Julie Domanska", "EuroSDC 2025", "WSDC", "2025", 72.0, 5, source="tabbycat"),
            SpeakerTournamentResult("Foreign Debater", "EuroSDC 2025", "WSDC", "2025", 69.0, 5, source="tabbycat"),
        ],
    )

    archive_path = tmp_path / "archive_snapshot.json.gz"
    archive_payload = build_archive_payload(
        greybox_tournaments=[gb],
        greybox_positions_by_source_id={"3619": {"A2": 4}, "3538": {"N3": 4}},
        greybox_ib_by_season={"25": {"3619": ("Kryštof Olša", 252.0), "3538": ("Julie Domanská", 176.0)}},
        tabbycat_entries=[
            (tabbycat_archive_key(wsdc_cfg), wsdc),
            (tabbycat_archive_key(refresh_fail_cfg), euro),
        ],
    )
    save_archive_snapshot(archive_payload, archive_path)

    sources_path = tmp_path / "sources.json"
    sources_path.write_text(
        json.dumps(
            {
                "greybox": {"enabled": True, "base_url": "https://statistiky.debatovani.cz/", "format": "KP"},
                "tabbycat": [wsdc_cfg, refresh_fail_cfg],
            }
        ),
        encoding="utf-8",
    )
    cname = tmp_path / "CNAME"
    cname.write_text("buzernat.cz\n", encoding="utf-8")
    opt_out = tmp_path / "opt_out.txt"
    opt_out.write_text("# Remove Jan Novák\nclovek_id:4000\n", encoding="utf-8")
    out_json = tmp_path / "debaters.json"
    tags_json = tmp_path / "motion_tags.json"

    # Simulate stateless runner: NO cache dir, NO manual_tabs dir, AND offline/failed HTTP for Greybox & refresh_weekly tab!
    with patch("scraper.http_client.CachedHttpClient.get_text", return_value=None), patch(
        "scraper.http_client.CachedHttpClient.get_json", return_value=None
    ):
        dataset = run_pipeline(
            sources_path=sources_path,
            output_path=out_json,
            motion_tags_path=tags_json,
            unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "empty_cache",
            archive_path=archive_path,
            incremental=True,
            skip_tagging=True,
            print_audit=False,
            cname_path=cname,
            opt_out_txt_path=opt_out,
            opt_out_json_path=tmp_path / "missing_opt_out.json",
        )

    by_id = {d["id"]: d for d in dataset["debaters"]}
    # Opt-out still removed clovek_id:4000 in incremental mode!
    assert "jan-novak" not in by_id
    # WSDC 2025 star & IB preserved without scraper/manual_tabs/ or scraper/.cache/!
    assert by_id["krystof-olsa"]["wsdc_count"] == 1
    assert by_id["krystof-olsa"]["total_ib"] == pytest.approx(252.0)
    assert by_id["krystof-olsa"]["ib_tier"] == "ruby"
    # refresh_weekly tab fell back cleanly to archive AND overlaid special_event="eurosdc" from sources.json!
    assert by_id["julie-domanska"]["eurosdc_count"] == 1
    assert by_id["julie-domanska"]["total_ib"] == pytest.approx(176.0)


def test_circuit_breaker_rejects_shrink_and_star_or_ib_drops_unless_allowed(tmp_path: Path):
    cname = tmp_path / "CNAME"
    cname.write_text("buzernat.cz\n", encoding="utf-8")
    out_path = tmp_path / "debaters.json"

    def _make_dataset(n: int, wsdc_stars: int = 2, euro_stars: int = 1, ib_count: int = 10):
        debs = []
        for i in range(n):
            debs.append(
                {
                    "id": f"deb-{i}",
                    "display_name": f"Debater {i}",
                    "overall_rating": 80,
                    "formats": ["KP"],
                    "wsdc_count": wsdc_stars if i == 0 else 0,
                    "eurosdc_count": euro_stars if i == 1 else 0,
                    "total_ib": 50.0 if i < ib_count else None,
                    "ib_tier": "silver" if i < ib_count else "white",
                }
            )
        return {"total_debaters": len(debs), "debaters": debs}

    baseline = _make_dataset(10, wsdc_stars=2, euro_stars=1, ib_count=10)
    validate_and_commit_output(baseline, out_path, cname_path=cname)
    original_bytes = out_path.read_bytes()

    # 1. >10% debater shrink must abort without modifying debaters.json
    with pytest.raises(CircuitBreakerError, match="debater count dropped"):
        validate_and_commit_output(_make_dataset(8, wsdc_stars=2, euro_stars=1, ib_count=8), out_path, cname_path=cname)
    assert out_path.read_bytes() == original_bytes

    # 2. Silent WSDC star drop must abort
    with pytest.raises(CircuitBreakerError, match="WSDC stars dropped"):
        validate_and_commit_output(_make_dataset(10, wsdc_stars=1, euro_stars=1, ib_count=10), out_path, cname_path=cname)
    assert out_path.read_bytes() == original_bytes

    # 3. Silent EuroSDC displayed silver star drop must abort (note: WSDC speaker with eurosdc_count=2
    #    contributes 0 silver stars, while EuroSDC-only speaker with eurosdc_count=3 contributes 1 silver star!)
    baseline_with_override = _make_dataset(10, wsdc_stars=2, euro_stars=3, ib_count=10)
    baseline_with_override["debaters"][0]["eurosdc_count"] = 2
    res_check = validate_and_commit_output(baseline_with_override, out_path, dry_run=True, cname_path=cname)
    assert res_check["current"]["total_wsdc_stars"] == 2
    assert res_check["current"]["total_eurosdc_stars"] == 1

    with pytest.raises(CircuitBreakerError, match="EuroSDC stars dropped"):
        validate_and_commit_output(_make_dataset(10, wsdc_stars=2, euro_stars=0, ib_count=10), out_path, cname_path=cname)
    assert out_path.read_bytes() == original_bytes

    # 4. >10% non-null IB drop must abort
    with pytest.raises(CircuitBreakerError, match="non-null IB coverage dropped"):
        validate_and_commit_output(_make_dataset(10, wsdc_stars=2, euro_stars=1, ib_count=7), out_path, cname_path=cname)
    assert out_path.read_bytes() == original_bytes

    # 5. --allow-shrink overrides cleanly
    res = validate_and_commit_output(
        _make_dataset(8, wsdc_stars=1, euro_stars=0, ib_count=7),
        out_path,
        allow_shrink=True,
        cname_path=cname,
    )
    assert res["committed"] is True
    assert json.loads(out_path.read_text(encoding="utf-8"))["total_debaters"] == 8


def test_dry_run_is_side_effect_free_and_whitespace_api_key_treated_as_missing(tmp_path: Path, monkeypatch):
    # Empty / whitespace GEMINI_API_KEY must be treated identically to unset
    monkeypatch.setenv("GEMINI_API_KEY", "   ")
    api_key, _ = get_gemini_config(env_path=tmp_path / "no_env")
    assert api_key is None

    tags_path = tmp_path / "motion_tags.json"
    tags_path.write_text('{"tags": {}}\n', encoding="utf-8")
    tags_before = tags_path.read_bytes()
    status_info = {}
    tag_motions(
        [MotionRecord(motion_hash="h1", motion_text="THW test")],
        cache_path=tags_path,
        env_path=tmp_path / "no_env",
        persist_cache=False,
        status_out=status_info,
    )
    assert status_info["status"] == "skipped_missing_api_key"
    assert tags_path.read_bytes() == tags_before

    # Full dry_run check on validate_and_commit_output
    cname = tmp_path / "CNAME"
    cname.write_text("buzernat.cz\n", encoding="utf-8")
    out_path = tmp_path / "debaters.json"
    out_path.write_text('{"total_debaters":1,"debaters":[{"id":"a","display_name":"A","overall_rating":80,"formats":["KP"],"wsdc_count":0,"eurosdc_count":0,"ib_tier":"white","total_ib":10.0}]}', encoding="utf-8")
    before = out_path.read_bytes()
    res = validate_and_commit_output(
        {"total_debaters": 1, "debaters": [{"id": "b", "display_name": "B", "overall_rating": 85, "formats": ["KP"], "wsdc_count": 0, "eurosdc_count": 0, "ib_tier": "silver", "total_ib": 60.0}]},
        out_path,
        dry_run=True,
        cname_path=cname,
    )
    assert res["committed"] is False
    assert out_path.read_bytes() == before


def test_purge_speaker_from_archive_removes_all_traces():
    gb = _sample_greybox_tournament()
    wsdc = _sample_wsdc_2025()
    archive = build_archive_payload(
        greybox_tournaments=[gb],
        greybox_positions_by_source_id={"3619": {"A2": 4}, "3538": {"N3": 4}},
        greybox_ib_by_season={"26": {"3619": ("Kryštof Olša", 250.0), "3538": ("Julie Domanská", 170.0)}},
        tabbycat_entries=[("url:https://wsdc2025.calicotab.com/_/", wsdc)],
    )
    removed = purge_speaker_from_archive(archive, clovek_id="3619", speaker_name="Kryštof Olša")
    assert removed >= 5
    assert "3619" not in archive["greybox_positions_by_source_id"]
    assert "3619" not in archive["greybox_ib_by_season"]["26"]
    gb_names = [r["n"] for r in archive["greybox_tournaments"]["101"]["results"]]
    assert "Kryštof Olša" not in gb_names
    tab_names = [r["n"] for r in archive["tabbycat_tournaments"]["url:https://wsdc2025.calicotab.com/_/"]["results"]]
    assert "Krystof Olsa" not in tab_names


def test_stage_pages_copies_only_public_files_and_fails_loudly_on_missing_required(tmp_path: Path):
    # Create mock repo with public + private/forbidden files
    for rel in (
        "index.html",
        "styles.css",
        "app.js",
        "card_canvas.js",
        "ico.ico",
        "CNAME",
        "data/debaters.json",
        "data/motion_tags.json",
        "data/speeches.json",
    ):
        p = tmp_path / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(f"content:{rel}", encoding="utf-8")
    for secret_rel in (".env", "GEMINI.md", "requirements.txt", "scraper/run.py", ".github/workflows/weekly-update.yml"):
        p = tmp_path / secret_rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text("private", encoding="utf-8")

    site_dir = tmp_path / "_site"
    staged = stage_pages(root_dir=tmp_path, output_dir=site_dir)
    assert "index.html" in staged
    assert "CNAME" in staged
    assert "data/debaters.json" in staged
    assert "data/speeches.json" in staged
    assert not (site_dir / "scraper").exists()
    assert not (site_dir / ".github").exists()
    assert not (site_dir / ".env").exists()
    assert not (site_dir / "GEMINI.md").exists()

    # Missing required data/speeches.json must fail loudly
    (tmp_path / "data/speeches.json").unlink()
    with pytest.raises(FileNotFoundError, match="data/speeches.json"):
        stage_pages(root_dir=tmp_path, output_dir=site_dir)
    (tmp_path / "data/speeches.json").write_text("{}", encoding="utf-8")

    # Missing required CNAME must fail loudly
    (tmp_path / "CNAME").unlink()
    with pytest.raises(FileNotFoundError, match="CNAME"):
        stage_pages(root_dir=tmp_path, output_dir=site_dir)


def test_archive_v1_backward_compatible_read_and_v2_deterministic_roundtrip(tmp_path: Path):
    # v1 archive payload lacking v2 fields (mb, sd, res, rlb, rm, pos, tm, op, rz, weekly_rank_baseline)
    v1_payload = {
        "schema_version": 1,
        "greybox_tournaments": {
            "101": {
                "name": "DL 2025",
                "format": "KP",
                "date": "2025-11-10",
                "season_id": "25",
                "debates_count": 10,
                "results": [{"n": "Kryštof Olša", "d": "2025-11-10", "a": 83.0, "s": 4, "sid": "3619"}],
                "speeches": [{"n": "Kryštof Olša", "d": "2025-11-10", "sc": 83.0, "m": "h1", "rl": "debata:1", "sid": "3619"}],
                "motions": {"h1": {"t": "THW test"}},
                "warnings": [],
            }
        },
        "greybox_positions_by_source_id": {"3619": {"A1": 4}},
        "greybox_ib_by_season": {"25": {"3619": ["Kryštof Olša", 100.0]}},
        "tabbycat_tournaments": {
            "url:https://ex.calicotab.com/_/": {
                "name": "Ex Tab",
                "format": "WSDC",
                "date": "2025",
                "pre_scored": True,
                "results": [{"n": "Krystof Olsa", "d": "2025", "a": 73.0, "s": 4, "z": 1.2}],
                "positions": {"Krystof Olsa": {"1st": 4}},
                "speeches": [{"n": "Krystof Olsa", "d": "2025", "sc": 73.0, "m": "h2", "rl": "R1", "z": 1.2}],
                "motions": {"h2": {"t": "THW wsdc"}},
                "warnings": [],
            }
        },
    }
    v1_path = tmp_path / "v1.json.gz"
    save_archive_snapshot(v1_payload, v1_path)
    loaded_v1 = load_archive_snapshot(v1_path)
    gb_t = deserialize_greybox_tournament("101", loaded_v1["greybox_tournaments"]["101"])
    tc_t = deserialize_tabbycat_tournament(
        loaded_v1["tabbycat_tournaments"]["url:https://ex.calicotab.com/_/"],
        special_event_overlay="wsdc",
    )
    assert gb_t.motion_balance == {}
    assert gb_t.speeches[0].side is None
    assert gb_t.speeches[0].room_id is None
    assert gb_t.speeches[0].teammates == []
    assert tc_t.motion_balance == {}
    assert tc_t.speeches[0].round_z is None

    # Now verify v2 deterministic write & round-trip with enriched fields + weekly_rank_baseline
    gb_t.motion_balance = {"h1": {"format": "KP", "rooms": 12, "prop_wins": 7.5, "opp_wins": 4.5}}
    gb_t.speeches[0].side = "prop"
    gb_t.speeches[0].result = 1.0
    gb_t.speeches[0].result_label = "W 3:0"
    gb_t.speeches[0].room_id = "gb:1"
    gb_t.speeches[0].position = "A1"

    v2_payload = build_archive_payload(
        greybox_tournaments=[gb_t],
        greybox_positions_by_source_id={"3619": {"A1": 4}},
        greybox_ib_by_season={"25": {"3619": ("Kryštof Olša", 100.0)}},
        tabbycat_entries=[("url:https://ex.calicotab.com/_/", tc_t)],
        weekly_rank_baseline={"week_id": "2026-12-23", "ranks": {"a_ALL": {"krystof-olsa": 1}}},
    )
    assert v2_payload["schema_version"] == ARCHIVE_SCHEMA_VERSION == 2
    p1 = tmp_path / "v2_a.json.gz"
    p2 = tmp_path / "v2_b.json.gz"
    save_archive_snapshot(v2_payload, p1)
    time.sleep(0.05)
    save_archive_snapshot(v2_payload, p2)
    assert p1.read_bytes() == p2.read_bytes()

    reloaded = load_archive_snapshot(p1)
    gb_rt = deserialize_greybox_tournament("101", reloaded["greybox_tournaments"]["101"])
    assert gb_rt.motion_balance == {"h1": {"format": "KP", "rooms": 12, "prop_wins": 7.5, "opp_wins": 4.5}}
    assert gb_rt.speeches[0].side == "prop"
    assert gb_rt.speeches[0].result == 1.0
    assert gb_rt.speeches[0].result_label == "W 3:0"
    assert gb_rt.speeches[0].room_id == "gb:1"
    assert gb_rt.speeches[0].position == "A1"
    assert reloaded["weekly_rank_baseline"]["week_id"] == "2026-12-23"


def test_archive_v2_privacy_zero_non_greybox_names_in_peers_and_gdpr_purge():
    gb = _sample_greybox_tournament()
    # Add an old 2012 Greybox debater to trigger the ±4-year collision guard on a 2025 Tabbycat tab
    gb_old = TournamentData(
        name="DL 2012",
        format="KP",
        date="2012-10-01",
        source="greybox",
        results=[
            SpeakerTournamentResult(
                "Old Alumni", "DL 2012", "KP", "2012-10-01", 78.0, 4,
                source="greybox", source_speaker_id="9999",
            )
        ],
        speeches=[],
        greybox_turnaj_id="50",
        greybox_season_id="12",
    )
    # Enrich Greybox speeches with raw teammate/opponent names + an unknown guest
    gb.speeches[0].side = "prop"
    gb.speeches[0].room_id = "gb:1"
    gb.speeches[0].teammates = ["Julie Domanská", "Unknown Slovak Guest"]
    gb.speeches[0].opponents = ["Jan Novák", "Another Guest"]
    gb.speeches[1].side = "prop"
    gb.speeches[1].room_id = "gb:1"
    gb.speeches[1].teammates = ["Kryštof Olša"]
    gb.speeches[1].opponents = ["Jan Novák"]

    # Tabbycat WSDC speech where Krystof Olsa debates with Julie Domanska (Greybox),
    # International Student X (non-Greybox), and Old Alumni (2012 vs 2025 -> collision guard!)
    wsdc = _sample_wsdc_2025()
    wsdc.speeches[0].side = "prop"
    wsdc.speeches[0].result = 1.0
    wsdc.speeches[0].room_id = "tc:wsdc2025:R1:10-20"
    wsdc.speeches[0].teammates = ["Julie Domanska", "International Teammate"]
    wsdc.speeches[0].opponents = ["International Opponent A", "Old Alumni", "Jan Novak"]
    wsdc.motion_balance = {"h_wsdc_25": {"format": "WSDC", "rooms": 40, "prop_wins": 22.0, "opp_wins": 18.0}}

    archive = build_archive_payload(
        greybox_tournaments=[gb, gb_old],
        greybox_positions_by_source_id={"3619": {"A2": 4}, "3538": {"N3": 4}},
        greybox_ib_by_season={"26": {"3619": ("Kryštof Olša", 250.0), "3538": ("Julie Domanská", 170.0)}},
        tabbycat_entries=[("url:https://wsdc2025.calicotab.com/_/", wsdc)],
    )

    valid_cids = {"3619", "3538", "4000", "9999"}
    # Assert ONLY valid Greybox clovek_ids appear in tm/op — ZERO raw names, ZERO international students, ZERO 2012 collisions!
    gb_sp0 = next(s for s in archive["greybox_tournaments"]["101"]["speeches"] if s["sid"] == "3619")
    assert gb_sp0["tm"] == ["3538"]
    assert gb_sp0["op"] == ["4000"]

    tc_sp0 = archive["tabbycat_tournaments"]["url:https://wsdc2025.calicotab.com/_/"]["speeches"][0]
    assert tc_sp0["tm"] == ["3538"]
    assert tc_sp0["op"] == ["4000"]  # "International Opponent A" and 2012 "Old Alumni" both excluded!
    assert archive["tabbycat_tournaments"]["url:https://wsdc2025.calicotab.com/_/"]["mb"]["h_wsdc_25"]["rooms"] == 40

    for section in ("greybox_tournaments", "tabbycat_tournaments"):
        for t_obj in archive[section].values():
            for sp in t_obj.get("speeches", []):
                for key in ("tm", "op"):
                    for peer in sp.get(key, []):
                        assert peer in valid_cids
                        assert peer.isdigit()

    # GDPR purge by speaker_name ("Julie Domanská" -> clovek_id 3538) must scrub 3538 from ALL tm/op lists!
    removed = purge_speaker_from_archive(archive, speaker_name="Julie Domanská")
    assert removed >= 5
    gb_sp0_after = next(s for s in archive["greybox_tournaments"]["101"]["speeches"] if s["sid"] == "3619")
    assert "tm" not in gb_sp0_after  # 3538 scrubbed and empty list removed!
    tc_sp0_after = archive["tabbycat_tournaments"]["url:https://wsdc2025.calicotab.com/_/"]["speeches"][0]
    assert "tm" not in tc_sp0_after
    # And purging Jan Novák by clovek_id:4000 scrubs op everywhere too
    removed2 = purge_speaker_from_archive(archive, clovek_id="4000")
    assert removed2 >= 3
    assert "op" not in gb_sp0_after
    assert "op" not in tc_sp0_after


def test_pre_scored_archive_persists_full_field_round_z_before_pruning():
    gb = _sample_greybox_tournament()
    # Full Tabbycat WSDC field with 6 speakers in R1 (1 Czech + 5 international) -> round_z must be computed on ALL 6!
    wsdc = TournamentData(
        name="Euro Open 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Krystof Olsa", "Euro Open 2026", "WSDC", "2026", 74.0, 2, source="tabbycat"),
        ]
        + [
            SpeakerTournamentResult(f"Intl {i}", "Euro Open 2026", "WSDC", "2026", 69.0 + i, 2, source="tabbycat")
            for i in range(5)
        ],
        speeches=[
            SpeechRecord("Krystof Olsa", "Euro Open 2026", "WSDC", "2026", 74.0, motion_id="m1", round_label="R1", source="tabbycat"),
            SpeechRecord("Intl 0", "Euro Open 2026", "WSDC", "2026", 68.0, motion_id="m1", round_label="R1", source="tabbycat"),
            SpeechRecord("Intl 1", "Euro Open 2026", "WSDC", "2026", 69.0, motion_id="m1", round_label="R1", source="tabbycat"),
            SpeechRecord("Intl 2", "Euro Open 2026", "WSDC", "2026", 70.0, motion_id="m1", round_label="R1", source="tabbycat"),
            SpeechRecord("Intl 3", "Euro Open 2026", "WSDC", "2026", 71.0, motion_id="m1", round_label="R1", source="tabbycat"),
            SpeechRecord("Intl 4", "Euro Open 2026", "WSDC", "2026", 72.0, motion_id="m1", round_label="R1", source="tabbycat"),
            # R2 has higher scores overall so speech_z != round_z for R1!
            SpeechRecord("Krystof Olsa", "Euro Open 2026", "WSDC", "2026", 78.0, motion_id="m2", round_label="R2", source="tabbycat"),
        ],
    )
    serialized = serialize_tabbycat_tournament_pre_scored(wsdc, greybox_tournaments=[gb])
    # Only Krystof Olsa survived pruning, yet R1 rz reflects the full 6-speaker R1 distribution!
    r1_sp = next(s for s in serialized["speeches"] if s["rl"] == "R1")
    assert "rz" in r1_sp
    assert r1_sp["rz"] > 1.5
    assert r1_sp["rz"] != r1_sp["z"]

    restored = deserialize_tabbycat_tournament(serialized, special_event_overlay=None)
    restored_r1 = next(s for s in restored.speeches if s.round_label == "R1")
    assert restored_r1.round_z == pytest.approx(r1_sp["rz"])


def test_synergies_and_rivals_clovek_id_resolution_dedup_opt_out_and_low_sample_lift():
    # Alice (100) debates with:
    # - Bob (200) in 5 unique rooms (wins 4, loses 1) -> qualifies WITH numeric z_lift (low_sample_lift=False)
    # - Carol (300) in 3 unique rooms (note: room 3 has WSDC sub+reply -> must count as 1 round, total=3!)
    #   -> qualifies with z_lift=None & low_sample_lift=True
    # - OptedOut (400) in 5 rooms -> MUST be excluded by opt-out!
    # - Dave (500) in 2 rooms -> < 3 rounds, excluded!
    # - Eve (600) as opponent in 4 rooms (wins 3, draws 1) -> rival with z_lift=None & low_sample_lift=True
    kp_results = [
        SpeakerTournamentResult("Alice", "DL 2026", "KP", "2026-03-01", 82.0, 6, source="greybox", source_speaker_id="100"),
        SpeakerTournamentResult("Bob", "DL 2026", "KP", "2026-03-01", 80.0, 5, source="greybox", source_speaker_id="200"),
        SpeakerTournamentResult("Carol", "DL 2026", "KP", "2026-03-01", 79.0, 3, source="greybox", source_speaker_id="300"),
        SpeakerTournamentResult("Opted Out", "DL 2026", "KP", "2026-03-01", 78.0, 5, source="greybox", source_speaker_id="400"),
        SpeakerTournamentResult("Dave", "DL 2026", "KP", "2026-03-01", 77.0, 2, source="greybox", source_speaker_id="500"),
        SpeakerTournamentResult("Eve", "DL 2026", "KP", "2026-03-01", 76.0, 4, source="greybox", source_speaker_id="600"),
    ]
    speeches = [
        # 5 rooms with Bob (high scores -> positive z_lift) and OptedOut (400)
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R1", source="greybox", source_speaker_id="100", side="prop", result=1.0, room_id="gb:1", teammates=["200", "400"], opponents=["600"]),
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R2", source="greybox", source_speaker_id="100", side="prop", result=1.0, room_id="gb:2", teammates=["200", "400"], opponents=["600"]),
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R3", source="greybox", source_speaker_id="100", side="prop", result=1.0, room_id="gb:3", teammates=["200", "400"], opponents=["600"]),
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R4", source="greybox", source_speaker_id="100", side="prop", result=0.5, room_id="gb:4", teammates=["200", "400"], opponents=["600"]),
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 86.0, round_label="R5", source="greybox", source_speaker_id="100", side="opp", result=0.0, room_id="gb:5", teammates=["200", "400"], opponents=["500"]),
        # 2 rooms with Carol + Dave (low scores)
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 72.0, round_label="R6", source="greybox", source_speaker_id="100", side="prop", result=1.0, room_id="gb:6", teammates=["300", "500"], opponents=[]),
        SpeechRecord("Alice", "DL 2026", "KP", "2026-03-01", 72.0, round_label="R7", source="greybox", source_speaker_id="100", side="opp", result=0.0, room_id="gb:7", teammates=["300", "500"], opponents=[]),
    ]
    # Plus 1 WSDC room where Alice gives BOTH substantive + reply with Carol -> must deduplicate to 1 round (total Carol = 3)!
    wsdc = TournamentData(
        name="WSDC Test",
        format="WSDC",
        date="2026",
        source="tabbycat",
        results=[
            SpeakerTournamentResult("Alice", "WSDC Test", "WSDC", "2026", 71.0, 1, reply_avg_score=35.0, reply_speeches=1, source="tabbycat"),
            SpeakerTournamentResult("Carol", "WSDC Test", "WSDC", "2026", 70.0, 1, source="tabbycat"),
        ],
        speeches=[
            SpeechRecord("Alice", "WSDC Test", "WSDC", "2026", 71.0, is_reply=False, round_label="R1", source="tabbycat", side="prop", result=1.0, room_id="tc:w:R1:1", teammates=["300", "ForeignGuest"]),
            SpeechRecord("Alice", "WSDC Test", "WSDC", "2026", 35.0, is_reply=True, round_label="R1", source="tabbycat", side="prop", result=1.0, room_id="tc:w:R1:1", teammates=["300", "ForeignGuest"]),
        ],
    )
    kp = TournamentData("DL 2026", "KP", "2026-03-01", "greybox", results=kp_results, speeches=speeches)

    dataset, _ = build_debaters_dataset([kp, wsdc], greybox_only=True, opt_out_clovek_ids={"400"})
    alice = next(d for d in dataset["debaters"] if d["id"] == "alice")

    syn_ids = [e["id"] for e in alice["synergies"]]
    assert syn_ids == ["bob", "carol"]  # OptedOut (400), Dave (<3), and ForeignGuest all excluded!

    bob_entry = alice["synergies"][0]
    assert bob_entry["rounds"] == 5
    assert bob_entry["wins"] == 3 and bob_entry["draws"] == 1 and bob_entry["losses"] == 1
    assert bob_entry["win_rate"] == pytest.approx(0.7)
    assert bob_entry["low_sample_lift"] is False
    assert bob_entry["z_lift"] is not None and bob_entry["z_lift"] > 0.0

    carol_entry = alice["synergies"][1]
    assert carol_entry["rounds"] == 3  # WSDC sub+reply deduplicated to 1 room!
    assert carol_entry["low_sample_lift"] is True
    assert carol_entry["z_lift"] is None

    assert len(alice["rivals"]) == 1
    eve_entry = alice["rivals"][0]
    assert eve_entry["id"] == "eve"
    assert eve_entry["rounds"] == 4
    assert eve_entry["wins"] == 3 and eve_entry["draws"] == 1 and eve_entry["losses"] == 0
    assert eve_entry["low_sample_lift"] is True
    assert eve_entry["z_lift"] is None


def test_synergies_z_lift_uses_same_format_baseline_to_avoid_cross_format_simpsons_paradox():
    # Alice dominates domestic KP (+1.5 sigma across 10 rounds) and averages +0.2 sigma across 10 international BP rounds.
    # She teams with Petr ONLY in 5 BP rounds where she scores +0.3 sigma (ABOVE her BP average of +0.2,
    # even though it is far below her KP-inflated overall mean!).
    # Format-adjusted z_lift MUST be positive (+0.10), NOT artificially negative!
    kp = TournamentData(
        name="Czech League KP",
        format="KP",
        date="2026-02-01",
        source="greybox",
        results=[
            SpeakerTournamentResult("Alice", "Czech League KP", "KP", "2026-02-01", 86.0, 10, source="greybox", source_speaker_id="100"),
            SpeakerTournamentResult("Petr", "Czech League KP", "KP", "2026-02-01", 78.0, 10, source="greybox", source_speaker_id="200"),
            SpeakerTournamentResult("Other", "Czech League KP", "KP", "2026-02-01", 74.0, 10, source="greybox", source_speaker_id="300"),
        ],
        speeches=[
            SpeechRecord("Alice", "Czech League KP", "KP", "2026-02-01", 86.0, round_label=f"R{i}", source="greybox", source_speaker_id="100", room_id=f"kp:{i}", side="prop", result=1.0, teammates=["300"])
            for i in range(1, 11)
        ]
        + [
            SpeechRecord("Petr", "Czech League KP", "KP", "2026-02-01", 78.0, round_label=f"R{i}", source="greybox", source_speaker_id="200", room_id=f"kp_p:{i}", side="prop", result=1.0)
            for i in range(1, 11)
        ]
        + [
            SpeechRecord("Other", "Czech League KP", "KP", "2026-02-01", 74.0, round_label=f"R{i}", source="greybox", source_speaker_id="300", room_id=f"kp:{i}", side="prop", result=1.0, teammates=["100"])
            for i in range(1, 11)
        ],
    )
    bp = TournamentData(
        name="Intl BP Open",
        format="BP",
        date="2026-03-01",
        source="tabbycat",
        pre_scored=True,
        results=[
            SpeakerTournamentResult("Alice", "Intl BP Open", "BP", "2026-03-01", 78.0, 10, source="tabbycat", z_score=0.2),
            SpeakerTournamentResult("Petr", "Intl BP Open", "BP", "2026-03-01", 78.0, 5, source="tabbycat", z_score=0.2),
        ],
        speeches=(
            [
                SpeechRecord("Alice", "Intl BP Open", "BP", "2026-03-01", 79.0, round_label=f"R{i}", source="tabbycat", room_id=f"bp:{i}", side="OG", result=1.0, speech_z=0.3, round_z=0.3, teammates=["200"])
                for i in range(1, 6)
            ]
            + [
                SpeechRecord("Alice", "Intl BP Open", "BP", "2026-03-01", 77.0, round_label=f"R{i}", source="tabbycat", room_id=f"bp:{i}", side="OG", result=0.67, speech_z=0.1, round_z=0.1, teammates=["300"])
                for i in range(6, 11)
            ]
        ),
    )

    dataset, _ = build_debaters_dataset([kp, bp], greybox_only=True)
    alice = next(d for d in dataset["debaters"] if d["id"] == "alice")
    petr_syn = next(s for s in alice["synergies"] if s["id"] == "petr")
    assert petr_syn["rounds"] == 5
    assert petr_syn["z_lift"] == pytest.approx(0.10, abs=1e-3)


def test_wednesday_prague_week_id_rollover_midweek_quiet_wednesday_and_dry_run(tmp_path: Path):
    # 1. Europe/Prague Wednesday 00:00 boundary across winter (CET UTC+1) and summer (CEST UTC+2)
    # Winter: Tue 2026-12-22 22:59 UTC == Tue 23:59 CET -> belongs to previous Wed 2026-12-16
    assert get_wednesday_week_id(datetime(2026, 12, 22, 22, 59, tzinfo=timezone.utc)) == "2026-12-16"
    # Winter: Tue 2026-12-22 23:00 UTC == Wed 2026-12-23 00:00 CET -> new week 2026-12-23
    assert get_wednesday_week_id(datetime(2026, 12, 22, 23, 0, tzinfo=timezone.utc)) == "2026-12-23"
    # Summer CEST: Tue 2026-07-07 21:59 UTC == Tue 23:59 CEST -> previous Wed 2026-07-01
    assert get_wednesday_week_id(datetime(2026, 7, 7, 21, 59, tzinfo=timezone.utc)) == "2026-07-01"
    # Summer CEST: Tue 2026-07-07 22:00 UTC == Wed 2026-07-08 00:00 CEST -> new week 2026-07-08
    assert get_wednesday_week_id(datetime(2026, 7, 7, 22, 0, tzinfo=timezone.utc)) == "2026-07-08"

    # 2. 8-view ranking eligibility (exclude Bronze < 75; active KP/WSDC within 365 days vs legacy)
    ref_dt = datetime(2026, 12, 23, 6, 0, tzinfo=timezone.utc)
    sample_debaters = [
        {"id": "active-top", "overall_rating": 90, "formats": ["KP", "WSDC"], "recent_tournaments": [{"format": "KP", "date": "2026-10-01"}]},
        {"id": "legacy-star", "overall_rating": 88, "formats": ["KP"], "recent_tournaments": [{"format": "KP", "date": "2023-05-01"}]},
        {"id": "bronze-excluded", "overall_rating": 74, "formats": ["KP"], "recent_tournaments": [{"format": "KP", "date": "2026-11-01"}]},
    ]
    ranks = compute_leaderboard_ranks(sample_debaters, reference_dt=ref_dt)
    assert ranks["a_ALL"] == {"active-top": 1}
    assert ranks["l_ALL"] == {"active-top": 1, "legacy-star": 2}
    assert "bronze-excluded" not in ranks["l_ALL"]

    # 3. Full run_pipeline lifecycle: bootstrap -> midweek move -> next Wed clear -> quiet Wed no-op -> dry-run no-write
    gb_initial = _sample_greybox_tournament(tid="101", season_id="26", debates=40)
    archive_path = tmp_path / "archive_snapshot.json.gz"
    save_archive_snapshot(
        build_archive_payload(
            greybox_tournaments=[gb_initial],
            greybox_positions_by_source_id={"3619": {"A2": 4}, "3538": {"N3": 4}, "4000": {"N1": 4}},
            greybox_ib_by_season={"26": {"3619": ("Kryštof Olša", 120.0), "3538": ("Julie Domanská", 80.0)}},
            tabbycat_entries=[],
        ),
        archive_path,
    )
    sources_path = tmp_path / "sources.json"
    sources_path.write_text(
        json.dumps({"greybox": {"enabled": True, "base_url": "https://statistiky.debatovani.cz/", "format": "KP"}, "tabbycat": []}),
        encoding="utf-8",
    )
    cname = tmp_path / "CNAME"
    cname.write_text("buzernat.cz\n", encoding="utf-8")
    out_json = tmp_path / "debaters.json"
    sp_json = tmp_path / "speeches.json"
    tags_json = tmp_path / "motion_tags.json"

    wed1 = datetime(2026, 12, 23, 6, 0, tzinfo=timezone.utc)
    thu1 = datetime(2026, 12, 24, 12, 0, tzinfo=timezone.utc)
    wed2 = datetime(2026, 12, 30, 6, 0, tzinfo=timezone.utc)
    wed3 = datetime(2027, 1, 6, 6, 0, tzinfo=timezone.utc)

    with patch("scraper.http_client.CachedHttpClient.get_text", return_value=None), patch(
        "scraper.http_client.CachedHttpClient.get_json", return_value=None
    ):
        # Run 1 (Wed 1 bootstrap): baseline created for 2026-12-23, zero deltas
        ds1 = run_pipeline(
            sources_path=sources_path, output_path=out_json, speeches_output_path=sp_json,
            motion_tags_path=tags_json, unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "cache", archive_path=archive_path, incremental=True,
            skip_tagging=True, print_audit=False, cname_path=cname,
            opt_out_txt_path=tmp_path / "no_opt.txt", opt_out_json_path=tmp_path / "no_opt.json",
            now_utc=wed1,
        )
        assert all(d["rank_deltas"] == {} for d in ds1["debaters"])
        arch1 = load_archive_snapshot(archive_path)
        assert arch1["weekly_rank_baseline"]["week_id"] == "2026-12-23"

        # Simulate mid-week rank swap on Thursday (Julie overtakes Kryštof while both stay >= 75)
        for r_obj in arch1["greybox_tournaments"]["101"]["results"]:
            if r_obj["sid"] == "3619":
                r_obj["a"] = 80.5  # Kryštof drops to #2 (still >= 75)
            elif r_obj["sid"] == "3538":
                r_obj["a"] = 84.5  # Julie rises to #1
            elif r_obj["sid"] == "4000":
                r_obj["a"] = 70.0
        save_archive_snapshot(arch1, archive_path)

        ds2 = run_pipeline(
            sources_path=sources_path, output_path=out_json, speeches_output_path=sp_json,
            motion_tags_path=tags_json, unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "cache", archive_path=archive_path, incremental=True,
            skip_tagging=True, print_audit=False, cname_path=cname,
            opt_out_txt_path=tmp_path / "no_opt.txt", opt_out_json_path=tmp_path / "no_opt.json",
            now_utc=thu1,
        )
        by_id2 = {d["id"]: d for d in ds2["debaters"]}
        assert by_id2["julie-domanska"]["rank_deltas"]["l_ALL"] == 1
        assert by_id2["krystof-olsa"]["rank_deltas"]["l_ALL"] == -1
        # Mid-week preserves Wednesday baseline!
        assert load_archive_snapshot(archive_path)["weekly_rank_baseline"]["week_id"] == "2026-12-23"

        # Run 3 (Wed 2): no score change, but prior week had non-empty arrows -> intentionally clears arrows & advances week_id!
        ds3 = run_pipeline(
            sources_path=sources_path, output_path=out_json, speeches_output_path=sp_json,
            motion_tags_path=tags_json, unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "cache", archive_path=archive_path, incremental=True,
            skip_tagging=True, print_audit=False, cname_path=cname,
            opt_out_txt_path=tmp_path / "no_opt.txt", opt_out_json_path=tmp_path / "no_opt.json",
            now_utc=wed2,
        )
        assert all(d["rank_deltas"] == {} for d in ds3["debaters"])
        assert load_archive_snapshot(archive_path)["weekly_rank_baseline"]["week_id"] == "2026-12-30"

        deb_bytes_before_quiet = out_json.read_bytes()
        sp_bytes_before_quiet = sp_json.read_bytes()
        arch_bytes_before_quiet = archive_path.read_bytes()

        # Run 4 (Quiet Wed 3): nothing changed AND previous week already had zero arrows -> 0 byte diff across all 3 files!
        run_pipeline(
            sources_path=sources_path, output_path=out_json, speeches_output_path=sp_json,
            motion_tags_path=tags_json, unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "cache", archive_path=archive_path, incremental=True,
            skip_tagging=True, print_audit=False, cname_path=cname,
            opt_out_txt_path=tmp_path / "no_opt.txt", opt_out_json_path=tmp_path / "no_opt.json",
            now_utc=wed3,
        )
        assert out_json.read_bytes() == deb_bytes_before_quiet
        assert sp_json.read_bytes() == sp_bytes_before_quiet
        assert archive_path.read_bytes() == arch_bytes_before_quiet

        # Run 5 (--dry-run with changed scores): strictly side-effect free on disk!
        arch_mod = load_archive_snapshot(archive_path)
        arch_mod["greybox_tournaments"]["101"]["results"][0]["a"] = 88.0
        save_archive_snapshot(arch_mod, archive_path)
        arch_mod_bytes = archive_path.read_bytes()

        run_pipeline(
            sources_path=sources_path, output_path=out_json, speeches_output_path=sp_json,
            motion_tags_path=tags_json, unmatched_log_path=tmp_path / "unmatched.log",
            cache_dir=tmp_path / "cache", archive_path=archive_path, incremental=True,
            skip_tagging=True, print_audit=False, dry_run=True, cname_path=cname,
            opt_out_txt_path=tmp_path / "no_opt.txt", opt_out_json_path=tmp_path / "no_opt.json",
            now_utc=wed3,
        )
        assert out_json.read_bytes() == deb_bytes_before_quiet
        assert sp_json.read_bytes() == sp_bytes_before_quiet
        assert archive_path.read_bytes() == arch_mod_bytes


def test_speeches_json_compact_lookup_tables_untagged_fallback_and_circuit_breaker(tmp_path: Path):
    gb = _sample_greybox_tournament()
    gb.speeches[0].side = "prop"
    gb.speeches[0].result = 1.0
    gb.speeches[0].result_label = "W 3:0"
    gb.speeches[0].room_id = "gb:1"
    gb.motion_balance = {"h_kp_1": {"format": "KP", "rooms": 10, "prop_wins": 7.0, "opp_wins": 3.0}}

    speeches_payload = {}
    dataset, _ = build_debaters_dataset(
        [gb],
        motion_tags={},  # deliberately untagged so untagged_motions fallback is exercised
        opt_out_clovek_ids={"3538"},  # Julie opted out -> must NOT appear in speeches.json!
        greybox_only=True,
        speeches_out=speeches_payload,
    )

    assert speeches_payload["tournaments"] == ["DL 2025/2026"]
    assert speeches_payload["motions"] == ["h_kp_1"]
    assert speeches_payload["untagged_motions"]["0"] == ["THW tax carbon", ""]
    assert speeches_payload["motion_balance"]["0"]["fmt"] == "KP"
    assert speeches_payload["motion_balance"]["0"]["n"] == 10
    assert "krystof-olsa" in speeches_payload["by_debater"]
    assert "julie-domanska" not in speeches_payload["by_debater"]
    row = speeches_payload["by_debater"]["krystof-olsa"][0]
    assert len(row) == 15
    assert row[14] is False
    assert row[0] == 0 and row[1] == 0  # integer m_idx and t_idx (no repeated SHA-256 hashes)
    assert row[5] == "prop" and row[6] == 1.0 and row[7] == "W 3:0" and row[12] == "gb:1" and row[13] is False

    sp_path = tmp_path / "speeches.json"
    exported_slugs = {d["id"] for d in dataset["debaters"]}
    res = validate_and_commit_speeches(speeches_payload, sp_path, expected_slugs=exported_slugs)
    assert res["committed"] is True
    assert sp_path.is_file()

    # Leaked opted-out slug must trip privacy guard
    bad_slug = dict(speeches_payload)
    bad_slug["by_debater"] = dict(speeches_payload["by_debater"], **{"julie-domanska": [row]})
    with pytest.raises(CircuitBreakerError, match="privacy guard"):
        validate_and_commit_speeches(bad_slug, sp_path, expected_slugs=exported_slugs)

    # >10% shrink in total_speeches must trip circuit breaker unless allow_shrink=True
    empty_sp = dict(speeches_payload, by_debater={})
    with pytest.raises(CircuitBreakerError, match="total_speeches dropped"):
        validate_and_commit_speeches(empty_sp, sp_path, expected_slugs=exported_slugs)
    res_override = validate_and_commit_speeches(empty_sp, sp_path, expected_slugs=exported_slugs, allow_shrink=True)
    assert res_override["committed"] is True

