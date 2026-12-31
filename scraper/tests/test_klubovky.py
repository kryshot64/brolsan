"""Unit tests for non-tournament Greybox 'klubovky' scraping, archive round-trip, scoring isolation, and speeches.json."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import MagicMock

import pytest

from scraper.archive import (
    build_archive_payload,
    deserialize_greybox_tournament,
    load_archive_snapshot,
    save_archive_snapshot,
    validate_and_commit_speeches,
)
from scraper.greybox import (
    _make_klubovka_bucket,
    parse_clovek_debaty_speeches,
    parse_debata_detail_html,
    parse_debaty_list_html,
    scrape_greybox_incremental,
    season_label_from_date,
)
from scraper.http_client import CachedHttpClient
from scraper.merge import (
    build_debaters_dataset,
    collect_greybox_matched_motion_hashes,
)
from scraper.models import MotionRecord, SpeakerTournamentResult, SpeechRecord, TournamentData
from scraper.motions import compute_motion_hash


def test_season_label_from_date_boundaries():
    assert season_label_from_date("2025-09-01") == "2025/2026"
    assert season_label_from_date("2026-08-31") == "2025/2026"
    assert season_label_from_date("2026-09-01") == "2026/2027"
    assert season_label_from_date("2010-08-15") == "2009/2010"
    assert season_label_from_date("invalid") is None


def test_parse_clovek_debaty_captures_scored_and_unscored_klubovky_and_excludes_tournaments():
    html = """
    <div id="mainbody"><table>
      <tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>
      <tr>
        <td>2025-11-10</td><td>T1</td><td>T2</td>
        <td><a title="Tournament motion">Tourn</a></td>
        <td>vyhráli 3:0</td><td><a href="./?page=debata&amp;debata_id=100">detaily</a></td><td>A1</td><td>82</td>
      </tr>
      <tr>
        <td>2025-11-18</td><td>K1</td><td>K2</td>
        <td><a title="Scored klubovka motion">Klub1</a></td>
        <td>vyhráli 3:0</td><td><a href="./?page=debata&amp;debata_id=200">detaily</a></td><td>N2</td><td>80</td>
      </tr>
      <tr>
        <td>2025-11-25</td><td>K1</td><td>K2</td>
        <td><a title="Unscored klubovka motion">Klub2</a></td>
        <td>remíza</td><td><a href="./?page=debata&amp;debata_id=201">detaily</a></td><td>A3</td><td></td>
      </tr>
      <tr>
        <td>2025-10-05</td><td>T3</td><td>T4</td>
        <td><a title="Empty-kidy tournament motion">EmptyKidy</a></td>
        <td>vyhráli 3:0</td><td><a href="./?page=debata&amp;debata_id=300">detaily</a></td><td>A2</td><td>79</td>
      </tr>
      <tr>
        <td>2009-12-01</td><td>Old1</td><td>Old2</td>
        <td><a title="Pre-window klubovka">Old</a></td>
        <td>vyhráli 3:0</td><td><a href="./?page=debata&amp;debata_id=400">detaily</a></td><td>A1</td><td>75</td>
      </tr>
    </table></div>
    """
    real_tourn = TournamentData(
        name="DL 2025/2026",
        format="KP",
        date="2025-11-10",
        source="greybox",
        greybox_turnaj_id="500",
        greybox_season_id="25",
    )
    kb_bucket = _make_klubovka_bucket(season_id="25", season_label="2025/2026")

    linked, motions, _warnings = parse_clovek_debaty_speeches(
        html,
        speaker_name="Jan Novák",
        debata_to_tournament={"100": real_tourn},
        source_speaker_id="3001",
        excluded_tournament_debate_ids={"100", "300"},
        klubovka_buckets_by_season={"2025/2026": kb_bucket},
    )

    assert len(linked) == 3
    by_did = {sp.round_label: (t, sp) for t, sp in linked}
    # 100 -> real tournament
    assert by_did["debata:100"][0] is real_tourn
    assert by_did["debata:100"][1].is_klubovka is False
    assert by_did["debata:100"][1].score == 82.0
    # 200 -> scored klubovka
    assert by_did["debata:200"][0] is kb_bucket
    assert by_did["debata:200"][1].is_klubovka is True
    assert by_did["debata:200"][1].score == 80.0
    assert by_did["debata:200"][1].result == 1.0
    # 201 -> unscored klubovka (score=None)
    assert by_did["debata:201"][0] is kb_bucket
    assert by_did["debata:201"][1].is_klubovka is True
    assert by_did["debata:201"][1].score is None
    assert by_did["debata:201"][1].result == 0.5
    # 300 (excluded tournament) and 400 (pre-window 2009/2010) skipped
    assert "debata:300" not in by_did
    assert "debata:400" not in by_did
    assert len(motions) == 3


def test_parse_debaty_list_and_debata_detail_handles_scored_unscored_and_tournament_guard():
    list_html = """
    <div id="mainbody"><table>
      <tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th></tr>
      <tr>
        <td>2026-09-17</td><td>T1</td><td>T2</td>
        <td><a title="Obecní volby od 16">volby</a></td><td>aff 3:0</td>
        <td><a href="./?page=debata&amp;debata_id=11902">více</a></td>
      </tr>
      <tr>
        <td>2026-09-18</td><td>A</td><td>N</td>
        <td><a title="Hranolková daň">daň</a></td><td>remíza</td>
        <td><a href="./?page=debata&amp;debata_id=11903">více</a></td>
      </tr>
    </table></div>
    """
    rows = parse_debaty_list_html(list_html)
    assert [r["debata_id"] for r in rows] == ["11902", "11903"]

    scored_detail_html = """
    <div id="mainbody">
      <p>soutěž: Debatní pohár XXX.</p>
      <p>datum: 2026-09-17 15:30:00</p>
      <p>teze: <a href="./?page=teze.detaily&amp;teze_id=1" title="Aktivní volební právo od 16 let">volby</a></p>
      <table>
        <tr><th></th><th>afirmace</th><th>negace</th></tr>
        <tr><td>výsledek</td><td>body</td><td>vyhráli 3:0</td><td>8</td><td></td><td>4</td></tr>
        <tr><td>1. řečník</td><td>řečnické body</td>
          <td><a href="./?page=clovek&amp;clovek_id=3982">Ondřej Martinák</a></td><td>77</td>
          <td><a href="./?page=clovek&amp;clovek_id=4693">Barbora Bobčiaková</a></td><td>75</td></tr>
        <tr><td>2. řečník</td><td>řečnické body</td>
          <td><a href="./?page=clovek&amp;clovek_id=3529">Hana Požárová</a></td><td>83</td>
          <td><a href="./?page=clovek&amp;clovek_id=3800">Stefanie Fabiánová</a></td><td>71</td></tr>
      </table>
    </div>
    """
    is_tourn, speeches, m_rec = parse_debata_detail_html(
        scored_detail_html,
        debata_id="11902",
        tournament_name="Klubovky 2026/2027",
        fallback_raw_result="aff 3:0",
    )
    assert is_tourn is False
    assert m_rec is not None and m_rec.motion_text == "Aktivní volební právo od 16 let"
    assert len(speeches) == 4
    assert all(sp.is_klubovka for sp in speeches)
    by_cid = {sp.source_speaker_id: sp for sp in speeches}
    assert by_cid["3982"].side == "prop" and by_cid["3982"].result == 1.0 and by_cid["3982"].score == 77.0
    assert by_cid["4693"].side == "opp" and by_cid["4693"].result == 0.0 and by_cid["4693"].score == 75.0

    # Unscored detail page (empty score cells)
    unscored_detail_html = """
    <div id="mainbody">
      <p>datum: 2026-09-18 14:00:00</p>
      <table>
        <tr><td>výsledek</td><td>body</td><td>remíza</td><td>6</td><td>remíza</td><td>6</td></tr>
        <tr><td>1. řečník</td><td>řečnické body</td>
          <td><a href="./?page=clovek&amp;clovek_id=3358">Jakub Novák</a></td><td></td>
          <td><a href="./?page=clovek&amp;clovek_id=2636">Barbora Lacinová</a></td><td></td></tr>
      </table>
    </div>
    """
    is_tourn2, speeches2, _ = parse_debata_detail_html(
        unscored_detail_html,
        debata_id="11903",
        tournament_name="Klubovky 2026/2027",
        fallback_motion="Hranolková daň",
        fallback_raw_result="remíza",
    )
    assert is_tourn2 is False
    assert len(speeches2) == 2
    assert all(sp.score is None and sp.result == 0.5 and sp.is_klubovka for sp in speeches2)

    # Debate belonging to a tournament (has turnaj_id link) must be rejected as tournament debate
    tourn_detail_html = """
    <div id="mainbody">
      <p>turnaj: <a href="./?page=turnaj&amp;turnaj_id=500">DL 2026</a></p>
      <table><tr><td>1. řečník</td><td>b</td><td><a href="./?page=clovek&amp;clovek_id=1">X</a></td><td>80</td><td></td><td></td></tr></table>
    </div>
    """
    is_tourn3, speeches3, _ = parse_debata_detail_html(
        tourn_detail_html,
        debata_id="11999",
        tournament_name="Klubovky 2026/2027",
    )
    assert is_tourn3 is True
    assert speeches3 == []


def test_klubovky_expand_topics_but_never_alter_ratings_consistency_synergies_or_unscored_tagging(tmp_path: Path):
    h_econ = compute_motion_hash("THW tax carbon", "")
    h_pol = compute_motion_hash("THW lower voting age", "")
    h_kb_econ = compute_motion_hash("THW subsidize nuclear", "")
    h_kb_unscored = compute_motion_hash("Unscored practice motion", "")

    motion_tags = {
        h_econ: {"motion_hash": h_econ, "motion_text": "THW tax carbon", "primary_topic": "Economics", "secondary_topic": None},
        h_pol: {"motion_hash": h_pol, "motion_text": "THW lower voting age", "primary_topic": "Politics", "secondary_topic": None},
        h_kb_econ: {"motion_hash": h_kb_econ, "motion_text": "THW subsidize nuclear", "primary_topic": "Economics", "secondary_topic": None},
    }

    # Base real tournament (2024) with 2 speakers
    tourn = TournamentData(
        name="DL 2024/2025",
        format="KP",
        date="2024-11-10",
        source="greybox",
        greybox_turnaj_id="101",
        greybox_season_id="25",
        results=[
            SpeakerTournamentResult("Alice Nová", "DL 2024/2025", "KP", "2024-11-10", 80.0, 2, rank=1, source="greybox", source_speaker_id="10"),
            SpeakerTournamentResult("Bob Starý", "DL 2024/2025", "KP", "2024-11-10", 72.0, 2, rank=2, source="greybox", source_speaker_id="20"),
        ],
        speeches=[
            SpeechRecord("Alice Nová", "DL 2024/2025", "KP", "2024-11-10", 84.0, motion_id=h_econ, round_label="debata:1", source="greybox", source_speaker_id="10", side="prop", result=1.0, result_label="W 3:0", room_id="gb:1", teammates=["20"]),
            SpeechRecord("Alice Nová", "DL 2024/2025", "KP", "2024-11-10", 76.0, motion_id=h_pol, round_label="debata:2", source="greybox", source_speaker_id="10", side="opp", result=0.0, result_label="L 3:0", room_id="gb:2", teammates=["20"]),
            SpeechRecord("Bob Starý", "DL 2024/2025", "KP", "2024-11-10", 72.0, motion_id=h_econ, round_label="debata:1", source="greybox", source_speaker_id="20", side="prop", result=1.0, result_label="W 3:0", room_id="gb:1", teammates=["10"]),
            SpeechRecord("Bob Starý", "DL 2024/2025", "KP", "2024-11-10", 72.0, motion_id=h_pol, round_label="debata:2", source="greybox", source_speaker_id="20", side="opp", result=0.0, result_label="L 3:0", room_id="gb:2", teammates=["10"]),
        ],
        motions={
            h_econ: MotionRecord(h_econ, "THW tax carbon", sources=["greybox"]),
            h_pol: MotionRecord(h_pol, "THW lower voting age", sources=["greybox"]),
        },
    )

    # Klubovka bucket in 2026 (2 years later!) with 2 scored Economics klubovky + 1 unscored klubovka for Alice & Bob in same rooms
    kb = _make_klubovka_bucket(season_id="26", season_label="2025/2026")
    kb.speeches = [
        SpeechRecord("Alice Nová", kb.name, "KP", "2026-03-01", 86.0, motion_id=h_kb_econ, round_label="debata:901", source="greybox", source_speaker_id="10", side="prop", result=1.0, result_label="W 3:0", room_id="gb:901", is_klubovka=True),
        SpeechRecord("Alice Nová", kb.name, "KP", "2026-03-10", 85.0, motion_id=h_kb_econ, round_label="debata:902", source="greybox", source_speaker_id="10", side="prop", result=1.0, result_label="W 3:0", room_id="gb:902", is_klubovka=True),
        SpeechRecord("Alice Nová", kb.name, "KP", "2026-03-20", None, motion_id=h_kb_unscored, round_label="debata:903", source="greybox", source_speaker_id="10", side="prop", result=0.5, result_label="Draw", room_id="gb:903", is_klubovka=True),
        SpeechRecord("Bob Starý", kb.name, "KP", "2026-03-01", 70.0, motion_id=h_kb_econ, round_label="debata:901", source="greybox", source_speaker_id="20", side="prop", result=1.0, result_label="W 3:0", room_id="gb:901", is_klubovka=True),
        SpeechRecord("Bob Starý", kb.name, "KP", "2026-03-10", 71.0, motion_id=h_kb_econ, round_label="debata:902", source="greybox", source_speaker_id="20", side="prop", result=1.0, result_label="W 3:0", room_id="gb:902", is_klubovka=True),
    ]
    kb.motions = {
        h_kb_econ: MotionRecord(h_kb_econ, "THW subsidize nuclear", sources=["greybox"]),
        h_kb_unscored: MotionRecord(h_kb_unscored, "Unscored practice motion", sources=["greybox"]),
    }

    # Verify unscored-only klubovka motion is excluded from Gemini tagging scope
    matched_hashes, _ = collect_greybox_matched_motion_hashes([tourn, kb])
    assert h_kb_econ in matched_hashes
    assert h_kb_unscored not in matched_hashes

    base_speeches = {}
    base_ds, _ = build_debaters_dataset([tourn], motion_tags=motion_tags, greybox_only=True, speeches_out=base_speeches)

    full_speeches = {}
    full_ds, _ = build_debaters_dataset([tourn, kb], motion_tags=motion_tags, greybox_only=True, speeches_out=full_speeches)

    alice_base = next(d for d in base_ds["debaters"] if d["id"] == "alice-nova")
    alice_full = next(d for d in full_ds["debaters"] if d["id"] == "alice-nova")

    # 1. Pure tournament fields are 100% untouched by klubovky
    assert alice_full["overall_rating"] == alice_base["overall_rating"]
    assert alice_full["format_ratings"] == alice_base["format_ratings"]
    assert alice_full["stats"] == alice_base["stats"]
    assert alice_full["last_active_year"] == alice_base["last_active_year"] == 2024
    assert alice_full["recent_tournaments"] == alice_base["recent_tournaments"]
    assert alice_full["result_consistency"] == alice_base["result_consistency"]
    assert alice_full["synergies"] == alice_base["synergies"] == []  # 2 tourn rooms < MIN_PEER_ROUNDS (3); klubovky skipped!
    assert alice_full["rivals"] == alice_base["rivals"] == []

    # 2. Scored klubovky expand topic sample size (1 -> 3 Economics speeches!), unlocking strong_suits
    assert alice_base["topic_stats"]["Economics"]["speeches_count"] == 1
    assert alice_full["topic_stats"]["Economics"]["speeches_count"] == 3
    assert alice_full["klubovky_count"] == 3
    assert alice_full["klubovky_scored_count"] == 2

    # 3. speeches.json contains both scored & unscored klubovky with row[14]=True and untagged text fallback
    alice_rows = full_speeches["by_debater"]["alice-nova"]
    kb_rows = [r for r in alice_rows if r[14] is True]
    assert len(kb_rows) == 3
    unscored_rows = [r for r in kb_rows if r[8] is None]
    assert len(unscored_rows) == 1
    assert unscored_rows[0][9] is None and unscored_rows[0][11] is None  # no topic deltas for unscored!
    m_idx = unscored_rows[0][0]
    assert full_speeches["untagged_motions"][str(m_idx)] == ["Unscored practice motion", ""]

    # Validate speeches.json passes circuit breaker
    validate_and_commit_speeches(
        full_speeches,
        tmp_path / "speeches.json",
        expected_slugs={"alice-nova", "bob-stary"},
    )

    # 4. Archive v2 round-trip preserves klubovka bucket, unscored score=None, and zero peers
    payload = build_archive_payload(
        greybox_tournaments=[tourn, kb],
        greybox_positions_by_source_id={},
        greybox_ib_by_season={},
        tabbycat_entries=[],
    )
    arch_path = tmp_path / "arch.json.gz"
    save_archive_snapshot(payload, arch_path)
    loaded = load_archive_snapshot(arch_path)
    kb_restored = deserialize_greybox_tournament("klubovky:26", loaded["greybox_tournaments"]["klubovky:26"])
    assert kb_restored.is_klubovka_bucket is True
    assert len(kb_restored.speeches) == 5
    assert any(s.score is None and s.is_klubovka for s in kb_restored.speeches)
    assert all(s.teammates == [] and s.opponents == [] for s in kb_restored.speeches)


def test_incremental_discovers_new_active_season_klubovky_via_debaty(tmp_path: Path):
    base_tourn = TournamentData(
        name="DL 2026/2027",
        format="KP",
        date="2026-10-01",
        source="greybox",
        greybox_turnaj_id="600",
        greybox_season_id="27",
        greybox_debates_count=1,
        results=[
            SpeakerTournamentResult("Ondřej Martinák", "DL 2026/2027", "KP", "2026-10-01", 80.0, 1, source="greybox", source_speaker_id="3982"),
        ],
        speeches=[
            SpeechRecord("Ondřej Martinák", "DL 2026/2027", "KP", "2026-10-01", 80.0, round_label="debata:12000", source="greybox", source_speaker_id="3982", room_id="gb:12000"),
        ],
    )
    archive = build_archive_payload(
        greybox_tournaments=[base_tourn],
        greybox_positions_by_source_id={"3982": {"A1": 1}},
        greybox_ib_by_season={"27": {"3982": ("Ondřej Martinák", 10.0)}},
        tabbycat_entries=[],
    )

    seasons_html = '<div id="mainbody"><a href="./?page=season&amp;set_season=27">2026/2027</a></div>'
    turnaje_html = (
        '<div id="mainbody"><table><tr><th>t</th><th>od</th><th>do</th><th>s</th><th>d</th></tr>'
        '<tr><td><a href="./?page=turnaj&amp;turnaj_id=600">DL 2026/2027</a></td><td>2026-10-01</td><td>2026-10-02</td><td>DL</td><td>1</td></tr>'
        "</table></div>"
    )
    debaty_html = (
        '<div id="mainbody"><table><tr><th>d</th><th>a</th><th>n</th><th>t</th><th>v</th><th></th></tr>'
        '<tr><td>2026-10-01</td><td>A</td><td>N</td><td><a title="Tourn">T</a></td><td>aff 3:0</td><td><a href="./?page=debata&amp;debata_id=12000">více</a></td></tr>'
        '<tr><td>2026-12-28</td><td>A</td><td>N</td><td><a title="New klubovka motion">NK</a></td><td>aff 3:0</td><td><a href="./?page=debata&amp;debata_id=12188">více</a></td></tr>'
        "</table></div>"
    )
    detail_12188 = (
        '<div id="mainbody"><p>datum: 2026-12-28 16:00:00</p>'
        '<p>teze: <a href="./?page=teze.detaily&amp;teze_id=5" title="New klubovka motion">NK</a></p>'
        '<table><tr><td>1. řečník</td><td>b</td>'
        '<td><a href="./?page=clovek&amp;clovek_id=3982">Ondřej Martinák</a></td><td>81</td>'
        '<td><a href="./?page=clovek&amp;clovek_id=9999">Other</a></td><td></td></tr></table></div>'
    )

    client = CachedHttpClient(cache_dir=tmp_path, use_cache=False, delay=0.0)

    def fake_get_text(url: str, **kwargs):
        if "set_season=27" in url:
            return "ok"
        if "?page=season" in url:
            return seasons_html
        if "kdo=vsichni" in url:
            return ""
        if "?page=turnaje" in url:
            return turnaje_html
        if "?page=debaty" in url:
            return debaty_html
        if "debata_id=12188" in url:
            return detail_12188
        return None

    client.get_text = MagicMock(side_effect=fake_get_text)
    res = scrape_greybox_incremental(
        client,
        {"enabled": True, "base_url": "https://statistiky.debatovani.cz/", "format": "KP"},
        archive,
        fetch_positions=True,
    )

    kb_buckets = [t for t in res.tournaments if t.is_klubovka_bucket]
    assert len(kb_buckets) == 1
    assert kb_buckets[0].name == "Klubovky 2026/2027"
    assert len(kb_buckets[0].speeches) == 2
    assert any(sp.source_speaker_id == "3982" and sp.score == 81.0 and sp.is_klubovka for sp in kb_buckets[0].speeches)
    assert any(sp.source_speaker_id == "9999" and sp.score is None and sp.is_klubovka for sp in kb_buckets[0].speeches)
