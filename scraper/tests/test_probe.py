"""Unit tests for Phase 2.5b Stage 1 Tabbycat URL normalization, cheap roster probe, and CSV fallback."""

import csv
import json
from pathlib import Path
from unittest.mock import MagicMock

from scraper.merge import build_debaters_dataset
from scraper.models import SpeakerTournamentResult, TournamentData
from scraper.probe import (
    InboxEntry,
    has_czech_institution_marker,
    load_inbox_entries,
    normalize_inbox_url,
    probe_single_entry,
    resolve_true_tabbycat_slug,
    write_review_queue_csv,
)
from scraper.tabbycat import parse_manual_speaker_csv, scrape_tabbycat_tournament


def _make_speaker_tab_html(rows_spec, title="Sample Open 2025"):
    """Build minimal realistic Tabbycat /tab/speaker/ HTML with vue-tables-data."""
    payload = [
        {
            "head": [
                {"key": "Rk", "tooltip": "Rank"},
                {"key": "name", "tooltip": "Name"},
                {"key": "team", "tooltip": "Team"},
                {"key": "Avg", "title": "Avg"},
                {"key": "Num", "title": "Num"},
            ],
            "data": [
                [
                    {"text": str(i), "sort": i},
                    {"text": name},
                    {"text": team, "popover": {"content": [{"text": "Rec", "link": f"/_/participants/team/{i}/"}]}},
                    {"text": f"{avg:.2f}", "sort": avg},
                    {"text": "5", "sort": 5},
                ]
                for i, (name, team, avg) in enumerate(rows_spec, start=1)
            ],
        }
    ]
    return (
        f"<html><head><title>{title} | Speaker Tab</title></head><body>"
        f'<script id="vue-tables-data" type="application/json">{json.dumps(payload)}</script>'
        f"</body></html>"
    )


def test_url_normalization_strips_sections_and_underscore_but_preserves_shared_slugs():
    # Single-host /_/ and section paths collapse to canonical bare root (never treating '_' as literal slug)
    assert normalize_inbox_url("https://wsdc2026.calicotab.com/_/") == ("https://wsdc2026.calicotab.com/", None)
    assert normalize_inbox_url("https://wsdc2026.calicotab.com/_/tab/speaker/") == ("https://wsdc2026.calicotab.com/", None)
    assert normalize_inbox_url("https://ottawasummer2026.calicotab.com/_/tab/team/") == ("https://ottawasummer2026.calicotab.com/", None)
    assert normalize_inbox_url("http://europen2026.calicotab.com") == ("https://europen2026.calicotab.com/", None)

    # Real path slugs on named or shared hosts are preserved while stripping section tails
    assert normalize_inbox_url("https://berkeleyiv2026.calicotab.com/berkeleyiv26/motions/statistics/") == (
        "https://berkeleyiv2026.calicotab.com/berkeleyiv26/",
        "berkeleyiv26",
    )
    assert normalize_inbox_url("https://tab.debate.si/eursdc24/tab/team/") == (
        "https://tab.debate.si/eursdc24/",
        "eursdc24",
    )
    assert normalize_inbox_url("https://tab.debate.si/pds-2026/results/") == (
        "https://tab.debate.si/pds-2026/",
        "pds-2026",
    )

    # Single-tournament bare host resolves real slug from /api/v1/tournaments (no trailing slash)
    mock_client = MagicMock()
    mock_client.get_json.return_value = [
        {"slug": "europen2026", "name": "EurOpen 2026", "url": "https://europen2026.calicotab.com/api/v1/tournaments/europen2026"}
    ]
    entry = InboxEntry("https://europen2026.calicotab.com/", "https://europen2026.calicotab.com", "WSDC", None, None)
    slug, name, year, err = resolve_true_tabbycat_slug(mock_client, entry)
    assert slug == "europen2026"
    assert name == "EurOpen 2026"
    assert year == 2026
    assert err is None
    mock_client.get_json.assert_called_once_with("https://europen2026.calicotab.com/api/v1/tournaments")


def test_load_inbox_entries_deduplicates_against_inbox_and_sources(tmp_path: Path):
    sources_path = tmp_path / "sources.json"
    sources_path.write_text(
        json.dumps({"tabbycat": [{"name": "WSDC 2026", "url": "https://wsdc2026.calicotab.com/_/", "format": "WSDC"}]}),
        encoding="utf-8",
    )
    inbox_path = tmp_path / "inbox.csv"
    inbox_path.write_text(
        "# Comment line\n"
        "\n"
        "https://wsdc2026.calicotab.com/_/tab/speaker/,WSDC,wsdc\n"
        "https://berkeleyiv2026.calicotab.com/berkeleyiv26/motions/statistics/,BP,\n"
        "https://berkeleyiv2026.calicotab.com/berkeleyiv26/,BP,\n"
        "https://tab.debate.si/eursdc24/tab/team/,WSDC,eurosdc\n",
        encoding="utf-8",
    )
    entries, stats = load_inbox_entries(inbox_path, sources_path)
    assert stats["total_inbox_rows"] == 4
    assert stats["already_in_sources"] == 1
    assert stats["duplicates_within_inbox"] == 1
    assert [e.canonical_url for e in entries] == [
        "https://berkeleyiv2026.calicotab.com/berkeleyiv26/",
        "https://tab.debate.si/eursdc24/",
    ]
    assert entries[1].special_event == "eurosdc"


def test_stage1_rejects_zero_match_and_era_mismatch_without_fetching_rounds():
    gb_by_norm = {
        "petr stary": [("101", "Petr Starý", 2012, 2014)],
    }
    gb_by_sorted = {
        ("petr", "stary"): [("101", "Petr Starý", 2012, 2014)],
    }

    # Case 1: 0 matches -> rejected, NEVER fetches team records or motions/rounds
    client_zero = MagicMock()
    client_zero.get_json.return_value = {"name": "Random Open 2025", "slug": "ro2025"}
    client_zero.get_text.return_value = _make_speaker_tab_html(
        [("John Smith", "Oxford A", 78.0), ("Jane Doe", "Cambridge B", 77.0)],
        title="Random Open 2025",
    )
    e_zero = InboxEntry("https://ro.calicotab.com/ro2025/", "https://ro.calicotab.com/ro2025/", "BP", None, "ro2025")
    v_zero = probe_single_entry(client_zero, e_zero, gb_by_norm=gb_by_norm, gb_by_sorted=gb_by_sorted)
    assert v_zero["decision"] == "rejected"
    assert v_zero["reason"] == "zero_greybox_matches"
    # Verify strictly 1 HTML GET (/tab/speaker/) and zero team-record / motion fetches
    fetched_urls = [c.args[0] for c in client_zero.get_text.call_args_list]
    assert fetched_urls == ["https://ro.calicotab.com/ro2025/tab/speaker/"]
    assert all("/participants/team/" not in u and "/motions" not in u for u in fetched_urls)

    # Case 2: Name matches Petr Starý (span 2012-2014), but tournament is 2025 (> 4 years out!) -> rejected
    client_era = MagicMock()
    client_era.get_json.return_value = {"name": "Future Open 2025", "slug": "fo2025"}
    client_era.get_text.return_value = _make_speaker_tab_html(
        [("Petr Stary", "Czechia A", 79.0)],
        title="Future Open 2025",
    )
    e_era = InboxEntry("https://fo.calicotab.com/fo2025/", "https://fo.calicotab.com/fo2025/", "BP", None, "fo2025")
    v_era = probe_single_entry(client_era, e_era, gb_by_norm=gb_by_norm, gb_by_sorted=gb_by_sorted)
    assert v_era["decision"] == "rejected"
    assert v_era["reason"] == "era_mismatch_only"
    assert v_era["era_mismatch_count"] == 1


def test_stage1_auto_admits_two_matches_or_czech_cue_and_quarantines_ambiguous_single(tmp_path: Path):
    gb_by_norm = {
        "krystof olsa": [("3619", "Kryštof Olša", 2022, 2026)],
        "julie domanska": [("3538", "Julie Domanská", 2021, 2026)],
        "ly bao long": [("3492", "Lý Bao Long", 2021, 2025)],
    }
    gb_by_sorted = {
        ("krystof", "olsa"): [("3619", "Kryštof Olša", 2022, 2026)],
        ("domanska", "julie"): [("3538", "Julie Domanská", 2021, 2026)],
        ("bao", "long", "ly"): [("3492", "Lý Bao Long", 2021, 2025)],
    }

    # 1) >= 2 era-compatible matches (including reversed-token Bao Long Lý <-> Lý Bao Long) -> auto_admit
    c_two = MagicMock()
    c_two.get_json.return_value = {"name": "Vienna Open 2025", "slug": "vienna25"}
    c_two.get_text.return_value = _make_speaker_tab_html(
        [("Krystof Olsa", "Mixed A", 80.0), ("Bao Long Ly", "Mixed B", 78.0)],
        title="Vienna Open 2025",
    )
    v_two = probe_single_entry(
        c_two,
        InboxEntry("https://v.calicotab.com/vienna25/", "https://v.calicotab.com/vienna25/", "BP", None, "vienna25"),
        gb_by_norm=gb_by_norm,
        gb_by_sorted=gb_by_sorted,
    )
    assert v_two["decision"] == "auto_admit"
    assert v_two["matched_count"] == 2

    # 2) Single match WITH Czech institution marker ("Charles University A") -> auto_admit
    assert has_czech_institution_marker("Charles University A") is True
    assert has_czech_institution_marker("Oxford Union A") is False
    c_cue = MagicMock()
    c_cue.get_json.return_value = {"name": "London Open 2025", "slug": "lon25"}
    c_cue.get_text.return_value = _make_speaker_tab_html(
        [("Julie Domanska", "Charles University A", 79.0)],
        title="London Open 2025",
    )
    v_cue = probe_single_entry(
        c_cue,
        InboxEntry("https://l.calicotab.com/lon25/", "https://l.calicotab.com/lon25/", "BP", None, "lon25"),
        gb_by_norm=gb_by_norm,
        gb_by_sorted=gb_by_sorted,
    )
    assert v_cue["decision"] == "auto_admit"
    assert v_cue["reason"] == "single_match_with_czech_institution_cue"

    # 3) Single match with NO Czech institution marker -> quarantined to review_queue.csv
    c_rev = MagicMock()
    c_rev.get_json.return_value = {"name": "Paris IV 2025", "slug": "paris25"}
    c_rev.get_text.return_value = _make_speaker_tab_html(
        [("Julie Domanska", "Sorbonne Mixed A", 78.5)],
        title="Paris IV 2025",
    )
    v_rev = probe_single_entry(
        c_rev,
        InboxEntry("https://p.calicotab.com/paris25/", "https://p.calicotab.com/paris25/", "BP", None, "paris25"),
        gb_by_norm=gb_by_norm,
        gb_by_sorted=gb_by_sorted,
    )
    assert v_rev["decision"] == "review"
    assert v_rev["reason"] == "single_match_no_czech_cue"

    rq_path = tmp_path / "review_queue.csv"
    write_review_queue_csv([v_rev], rq_path)
    rows = list(csv.DictReader(rq_path.open("r", encoding="utf-8")))
    assert len(rows) == 1
    assert rows[0]["matched_name"] == "Julie Domanská"
    assert rows[0]["greybox_span"] == "2021-2026"
    assert rows[0]["team_institution"] == "Sorbonne Mixed A"
    assert rows[0]["decision"] == ""


def test_manual_csv_deduplicates_multi_table_sheets_and_defers_only_when_live_fails(tmp_path: Path):
    csv_path = tmp_path / "WSDC 2024 Tab - Speaker Tab.csv"
    csv_path.write_text(
        "Rank,Name,Team,R1,R2,Avg,Num\n"
        "1,Bao Long Lý,Czech Republic,71.5,72.5,72.0,2\n"
        "2,Zero Speaker,Nowhere,—,—,—,0\n"
        "\n"
        "Rank,Name,Team,R1,R2,Avg,Num\n"
        "1,Bao Long Lý,Czech Republic,71.5,72.5,72.0,2\n",
        encoding="utf-8",
    )
    results, _, _ = parse_manual_speaker_csv(
        csv_path, tournament_name="WSDC 2024", fmt="WSDC", date_str="2024"
    )
    # Duplicate row across second subtable deduplicated; Zero Speaker (Num=0) skipped
    assert len(results) == 1
    assert results[0].speaker_name == "Bao Long Lý"
    assert results[0].speeches == 2

    # When live /tab/speaker/ fails (None), scrape_tabbycat_tournament defers to manual_speaker_csv
    c_fail = MagicMock()
    c_fail.get_text.return_value = None
    c_fail.get_json.return_value = []
    t_fallback = scrape_tabbycat_tournament(
        c_fail,
        {
            "name": "WSDC 2024",
            "url": "https://wsdc2024.calicotab.com/wsdc2024/",
            "format": "WSDC",
            "year": 2024,
            "special_event": "wsdc",
            "manual_speaker_csv": str(csv_path),
        },
        fetch_positions=False,
    )
    assert t_fallback is not None
    assert len(t_fallback.results) == 1
    assert t_fallback.special_event == "wsdc"

    # When live /tab/speaker/ SUCCEEDS, it MUST use live HTML and NOT defer to manual_speaker_csv
    c_live = MagicMock()
    c_live.get_text.return_value = _make_speaker_tab_html([("Live Winner", "Live Team", 74.0)], title="WSDC 2024")
    c_live.get_json.return_value = []
    t_live = scrape_tabbycat_tournament(
        c_live,
        {
            "name": "WSDC 2024",
            "url": "https://wsdc2024.calicotab.com/wsdc2024/",
            "format": "WSDC",
            "year": 2024,
            "special_event": "wsdc",
            "manual_speaker_csv": str(csv_path),
        },
        fetch_positions=False,
    )
    assert t_live is not None
    assert [r.speaker_name for r in t_live.results] == ["Live Winner"]


def test_merge_matches_reversed_token_order_bao_long_ly():
    kp = TournamentData(
        name="Czech League",
        format="KP",
        date="2024-10-15",
        source="greybox",
        results=[
            SpeakerTournamentResult("Lý Bao Long", "Czech League", "KP", "2024-10-15", 81.0, 5, source="greybox", source_speaker_id="3492"),
        ],
    )
    wsdc = TournamentData(
        name="WSDC 2024",
        format="WSDC",
        date="2024",
        source="tabbycat",
        special_event="wsdc",
        results=[
            SpeakerTournamentResult("Bao Long Lý", "WSDC 2024", "WSDC", "2024", 71.0, 4, source="tabbycat"),
            SpeakerTournamentResult("Other Speaker", "WSDC 2024", "WSDC", "2024", 70.0, 4, source="tabbycat"),
        ],
    )
    dataset, _ = build_debaters_dataset([kp, wsdc], greybox_only=True)
    assert len(dataset["debaters"]) == 1
    d = dataset["debaters"][0]
    assert d["display_name"] == "Lý Bao Long"
    assert d["formats"] == ["KP", "WSDC"]
    assert d["wsdc_count"] == 1
