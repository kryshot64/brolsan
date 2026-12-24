"""Unit tests for deterministic archive snapshots, --incremental mode, circuit breaker, and Pages staging."""

from __future__ import annotations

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
    sum_ib_by_season,
    tabbycat_archive_key,
    validate_and_commit_output,
)
from scraper.greybox import scrape_greybox_incremental
from scraper.http_client import CachedHttpClient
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
    for rel in ("index.html", "styles.css", "app.js", "card_canvas.js", "ico.ico", "CNAME", "data/debaters.json", "data/motion_tags.json"):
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
    assert not (site_dir / "scraper").exists()
    assert not (site_dir / ".github").exists()
    assert not (site_dir / ".env").exists()
    assert not (site_dir / "GEMINI.md").exists()

    # Missing required asset must fail loudly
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

