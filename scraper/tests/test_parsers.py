"""Offline parser and resilience tests using realistic Tabbycat and Greybox HTML snippets."""

import json
from pathlib import Path
from unittest.mock import MagicMock

from scraper.greybox import (
    _select_seasons,
    parse_clovek_debaty_positions,
    parse_clovek_debaty_speeches,
    parse_clovek_total_ib,
    parse_greybox_debater_result,
    parse_lide_ibody_html,
    parse_lide_vsichni_html,
    parse_seasons_html,
    parse_tournament_debate_ids,
    parse_tournament_kidy_html,
    parse_tournament_motion_balance,
    parse_tournaments_html,
    populate_greybox_room_links,
)
from scraper.http_client import CachedHttpClient
from scraper.models import SpeechRecord, TournamentData
from scraper.motions import compute_motion_hash
from scraper.tabbycat import (
    build_tabbycat_motion_index,
    extract_speaker_tab_round_speeches,
    extract_team_record_speeches,
    parse_speaker_tab_html,
    parse_special_event,
    parse_team_record_html,
    populate_tabbycat_motion_balance_and_opponents,
    resolve_tabbycat_root,
    scrape_tabbycat_tournament,
)


def test_resolve_tabbycat_root_variants():
    assert resolve_tabbycat_root("https://wsdc2026.calicotab.com/_/") == "https://wsdc2026.calicotab.com/_/"
    assert resolve_tabbycat_root("https://zagrebpreeudc2025.calicotab.com/_/results/") == "https://zagrebpreeudc2025.calicotab.com/_/"
    assert resolve_tabbycat_root("https://example.calicotab.com/eudc2025/tab/speaker/") == "https://example.calicotab.com/eudc2025/"
    assert resolve_tabbycat_root("https://example.calicotab.com/") == "https://example.calicotab.com/_/"


def test_parse_tabbycat_wsdc_and_bp_speaker_tabs():
    wsdc_payload = [
        {
            "head": [
                {"key": "Rk", "tooltip": "Rank"},
                {"key": "name", "tooltip": "Name"},
                {"key": "team", "tooltip": "Team"},
                {"key": "R1", "title": "R1"},
                {"key": "R2", "title": "R2"},
                {"key": "Avg", "title": "Avg"},
                {"key": "Num", "title": "Num"},
            ],
            "data": [
                [
                    {"text": "1=", "sort": 1},
                    {"text": "Kryštof Olša"},
                    {
                        "text": "Czechia",
                        "popover": {
                            "content": [
                                {"text": "View Czechia's Record", "link": "/_/participants/team/387200/"}
                            ]
                        },
                    },
                    {"text": '73<small class="text-muted">.50</small>'},
                    {"text": "—"},
                    {"text": '73<small class="text-muted">.50</small>', "sort": 73.5},
                    {"text": "5", "sort": 5.0},
                ]
            ],
        }
    ]
    wsdc_html = f'<script id="vue-tables-data" type="application/json">{json.dumps(wsdc_payload)}</script>'
    results, team_urls = parse_speaker_tab_html(
        wsdc_html,
        tournament_name="WSDC 2026",
        fmt="WSDC",
        date_str="2026",
        base_origin="https://wsdc2026.calicotab.com",
    )
    assert len(results) == 1
    assert results[0].speaker_name == "Kryštof Olša"
    assert results[0].avg_score == 73.5
    assert results[0].speeches == 5
    assert results[0].rank == 1
    assert team_urls == {"https://wsdc2026.calicotab.com/_/participants/team/387200/"}

    # BP tab has no Num column -> speeches counted from non-dash round cells
    bp_payload = [
        {
            "head": [
                {"key": "Rk", "tooltip": "Rank"},
                {"key": "name", "tooltip": "Name"},
                {"key": "team", "tooltip": "Team"},
                {"key": "R1", "title": "R1"},
                {"key": "R2", "title": "R2"},
                {"key": "R3", "title": "R3"},
                {"key": "Avg", "title": "Avg"},
            ],
            "data": [
                [
                    {"text": "1=", "sort": 1},
                    {"text": "Guy Wolf"},
                    {"text": "Technion A", "popover": {"content": []}},
                    {"text": "81"},
                    {"text": "83"},
                    {"text": "—"},
                    {"text": "82.00", "sort": 82.0},
                ]
            ],
        }
    ]
    bp_html = f'<script id="vue-tables-data" type="application/json">{json.dumps(bp_payload)}</script>'
    bp_results, _ = parse_speaker_tab_html(
        bp_html,
        tournament_name="Zagreb Pre-EUDC 2025",
        fmt="BP",
        date_str="2025",
        base_origin="https://zagrebpreeudc2025.calicotab.com",
    )
    assert len(bp_results) == 1
    assert bp_results[0].speeches == 2
    assert bp_results[0].avg_score == 82.0


def test_parse_tabbycat_team_records_wsdc_replies_and_bp_positions():
    wsdc_team_payload = [
        {
            "head": [{"key": "round"}, {"key": "speaks"}, {"key": "side"}],
            "data": [
                [
                    {"text": "R1"},
                    {
                        "tooltip": (
                            '72<small>.50</small> for Quazi Ishaan<br>'
                            '72<small>.17</small> for Aaron Tian<br>'
                            '73<small>.67</small> for Aayush Appan<br>'
                            '36<small>.00</small> for Quazi Ishaan'
                        )
                    },
                    {"text": "Proposition"},
                ],
                [
                    {"text": "QF"},
                    {
                        "tooltip": (
                            '74<small>.00</small> for Quazi Ishaan<br>'
                            '73<small>.00</small> for Aaron Tian<br>'
                            '74<small>.00</small> for Aayush Appan<br>'
                            '37<small>.50</small> for Quazi Ishaan'
                        )
                    },
                    {"text": "Opposition"},
                ],
            ],
        }
    ]
    html_wsdc = f'<script id="vue-tables-data" type="application/json">{json.dumps(wsdc_team_payload)}</script>'
    positions, prelim_replies = parse_team_record_html(html_wsdc, fmt="WSDC")
    assert positions["Quazi Ishaan"] == {"1st": 2, "Reply": 2}
    assert positions["Aaron Tian"] == {"2nd": 2}
    assert positions["Aayush Appan"] == {"3rd": 2}
    # Only prelim R1 reply (36.0) is included in prelim_replies; QF break reply (37.5) is excluded
    assert prelim_replies["quazi ishaan"] == [36.0]

    bp_team_payload = [
        {
            "head": [{"key": "round"}, {"key": "speaks"}, {"key": "side"}],
            "data": [
                [
                    {"text": "R1"},
                    {"tooltip": '80<small>.00</small> for Nadav Barak<br>81<small>.00</small> for Guy Wolf'},
                    {"text": "Closing Government"},
                ],
                [
                    {"text": "R2"},
                    {"tooltip": '79<small>.00</small> for Nadav Barak<br>81<small>.00</small> for Guy Wolf'},
                    {"text": "Opening Government"},
                ],
            ],
        }
    ]
    html_bp = f'<script id="vue-tables-data" type="application/json">{json.dumps(bp_team_payload)}</script>'
    bp_positions, _ = parse_team_record_html(html_bp, fmt="BP")
    assert bp_positions["Nadav Barak"] == {"MG": 1, "PM": 1}
    assert bp_positions["Guy Wolf"] == {"GW": 1, "DPM": 1}


def test_parse_greybox_seasons_tournaments_kidy_and_positions():
    seasons_html = (
        '<div id="mainbody"><p>'
        '<a href="./?page=season&amp;set_season=3">2003/2004</a><br />'
        '<a href="./?page=season&amp;set_season=26">2026/2027</a>'
        "</p></div>"
    )
    assert parse_seasons_html(seasons_html) == [("3", "2003/2004"), ("26", "2026/2027")]

    turnaje_html = (
        '<div id="mainbody"><table>'
        "<tr><th>turnaj</th><th>od</th><th>do</th><th>soutěž</th><th>debaty</th></tr>"
        '<tr><td><a href="./?page=turnaj&amp;turnaj_id=331">První turnaj DL</a></td>'
        "<td>2026-10-16</td><td>2026-10-18</td><td>DL</td><td>75</td></tr>"
        "</table></div>"
    )
    tournaments = parse_tournaments_html(turnaje_html)
    assert len(tournaments) == 1
    assert tournaments[0]["id"] == "331"
    assert tournaments[0]["debates"] == 75

    kidy_html = (
        '<div id="mainbody"><table>'
        "<tr><th>#</th><th>debatér</th><th>klub</th><th>průměr</th><th>vzorků</th></tr>"
        '<tr><td>1</td><td><a href="./?page=clovek&amp;clovek_id=3619">Kryštof Olša</a></td>'
        "<td>GJŠ Přerov</td><td>82.7500</td><td>4</td></tr>"
        '<tr class="inactive"><td>2</td><td><a href="./?page=clovek&amp;clovek_id=4324">Anita Bíróczi</a></td>'
        "<td>Nový PORG</td><td>78.2500</td><td>4</td></tr>"
        "</table></div>"
    )
    results = parse_tournament_kidy_html(
        kidy_html, tournament_name="První turnaj DL", fmt="KP", date_str="2026-10-16"
    )
    assert len(results) == 2
    assert results[0].speaker_name == "Kryštof Olša"
    assert results[0].source_speaker_id == "3619"
    assert results[1].avg_score == 78.25

    debaty_html = (
        '<div id="mainbody"><table>'
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>"
        "<tr><td>2026-11-29</td><td>A</td><td>B</td><td>T</td><td>W</td><td>d</td><td>N2</td><td>84</td></tr>"
        "<tr><td>2026-11-28</td><td>A</td><td>B</td><td>T</td><td>L</td><td>d</td><td>A2</td><td>85</td></tr>"
        "<tr><td>2026-11-27</td><td>A</td><td>B</td><td>T</td><td>W</td><td>d</td><td>rozhodčí</td><td>N+</td></tr>"
        "</table></div>"
    )
    assert parse_clovek_debaty_positions(debaty_html) == {"N2": 1, "A2": 1}


def test_dead_or_private_tabbycat_url_skips_gracefully(tmp_path: Path):
    client = CachedHttpClient(cache_dir=tmp_path, use_cache=False, delay=0.0)
    client.get_text = MagicMock(return_value=None)  # simulates 404/timeout
    result = scrape_tabbycat_tournament(
        client,
        {"name": "Dead Tab", "url": "https://dead.calicotab.com/_/", "format": "BP", "year": 2024},
    )
    assert result is None


def test_tabbycat_motion_linking_attaches_infoslide_and_handles_vetoes_as_null():
    rounds_json = [
        {"seq": 1, "abbreviation": "R1", "name": "Round 1", "motions_released": True},
        {"seq": 2, "abbreviation": "R2", "name": "Round 2", "motions_released": True},
        {"seq": 3, "abbreviation": "R3", "name": "Round 3", "motions_released": False},
    ]
    motions_json = [
        {
            "id": 1,
            "text": "THW ban AI sycophancy",
            "reference": "AI",
            "info_slide_plain": "<span>Sycophancy means agreeing with users.</span>",
            "rounds": [{"round": "https://ex.calicotab.com/api/v1/tournaments/_/rounds/1", "seq": 1}],
        },
        # Round 2 has 2 motions (motion vetoes!)
        {
            "id": 2,
            "text": "Motion 2A",
            "reference": "2A",
            "info_slide_plain": "",
            "rounds": [{"round": "https://ex.calicotab.com/api/v1/tournaments/_/rounds/2", "seq": 1}],
        },
        {
            "id": 3,
            "text": "Motion 2B",
            "reference": "2B",
            "info_slide_plain": "",
            "rounds": [{"round": "https://ex.calicotab.com/api/v1/tournaments/_/rounds/2", "seq": 2}],
        },
        {
            "id": 4,
            "text": "Hidden R3 motion",
            "reference": "R3",
            "info_slide_plain": "",
            "rounds": [{"round": "https://ex.calicotab.com/api/v1/tournaments/_/rounds/3", "seq": 1}],
        },
    ]
    idx = build_tabbycat_motion_index(motions_json, rounds_json, tournament_name="Test Tab")

    # Fast mode: R1 links cleanly with infoslide; R2 (vetoes) and R3 (unreleased) MUST be motion_id=None
    spk_payload = [
        {
            "head": [
                {"key": "name"},
                {"key": "R1", "title": "R1"},
                {"key": "R2", "title": "R2"},
                {"key": "R3", "title": "R3"},
            ],
            "data": [[{"text": "Alice"}, {"text": "78"}, {"text": "80"}, {"text": "79"}]],
        }
    ]
    spk_html = f'<script id="vue-tables-data" type="application/json">{json.dumps(spk_payload)}</script>'
    speeches, warnings = extract_speaker_tab_round_speeches(
        spk_html, tournament_name="Test Tab", fmt="BP", date_str="2026", motion_index=idx
    )
    by_round = {s.round_label: s for s in speeches}
    expected_r1_hash = compute_motion_hash("THW ban AI sycophancy", "Sycophancy means agreeing with users.")
    assert by_round["R1"].motion_id == expected_r1_hash
    assert by_round["R2"].motion_id is None
    assert by_round["R3"].motion_id is None
    assert len(warnings) == 2

    # Team record mode: R2 with room-level motion resolves cleanly; missing motion stays None
    team_payload = [
        {
            "head": [{"key": "round"}, {"key": "speaks"}, {"key": "motion"}],
            "data": [
                [
                    {"text": "R2"},
                    {"tooltip": "80.00 for Alice<br>79.00 for Bob"},
                    {"text": "2B", "popover": {"content": [{"text": "Motion 2B"}]}},
                ],
                [
                    {"text": "R2"},
                    {"tooltip": "77.00 for Carol"},
                    {"text": ""},
                ],
            ],
        }
    ]
    team_html = f'<script id="vue-tables-data" type="application/json">{json.dumps(team_payload)}</script>'
    t_speeches, _, t_warnings = extract_team_record_speeches(
        team_html, tournament_name="Test Tab", fmt="BP", date_str="2026", motion_index=idx
    )
    assert t_speeches[0].motion_id == compute_motion_hash("Motion 2B", "")
    assert t_speeches[2].speaker_name == "Carol"
    assert t_speeches[2].motion_id is None
    assert len(t_warnings) == 1


def test_greybox_tournament_debate_linking_and_speech_extraction():
    turnaj_html = (
        '<div id="mainbody"><table>'
        '<tr><td>2026-10-18</td><td><a href="./?page=debata&amp;debata_id=12010">více</a></td></tr>'
        "</table></div>"
    )
    debate_ids = parse_tournament_debate_ids(turnaj_html)
    assert debate_ids == {"12010"}

    t_data = TournamentData(name="DL1", format="KP", date="2026-10-16", source="greybox")
    debaty_html = (
        '<div id="mainbody"><table>'
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>"
        '<tr><td>2026-10-18</td><td>A</td><td>B</td>'
        '<td><a href="./?page=teze.detaily&amp;teze_id=1680" title="AI surveillance brings more harm than good">Flock</a></td>'
        '<td>W</td><td><a href="./?page=debata&amp;debata_id=12010">detaily</a></td><td>N2</td><td>84</td></tr>'
        '<tr><td>2026-10-19</td><td>A</td><td>B</td>'
        '<td><a href="./?page=teze.detaily&amp;teze_id=1681" title="Practice motion">Practice</a></td>'
        '<td>W</td><td><a href="./?page=debata&amp;debata_id=99999">detaily</a></td><td>A1</td><td>80</td></tr>'
        "</table></div>"
    )
    linked, motions, warnings = parse_clovek_debaty_speeches(
        debaty_html,
        speaker_name="Kryštof Olša",
        debata_to_tournament={"12010": t_data},
    )
    assert len(linked) == 1
    assert linked[0][1].score == 84.0
    assert linked[0][1].motion_id == compute_motion_hash("AI surveillance brings more harm than good", "")
    assert len(motions) == 1
    assert warnings == []


def test_parse_lide_ibody_and_clovek_total_ib():
    ibody_html = (
        '<div id="mainbody"><p class="cp_switch">sezóna: 2026/2027 | celkem</p>'
        "<table><tr><th>#</th><th>jméno</th><th>klub</th><th>IB</th></tr>"
        '<tr><td>21</td><td><a href="./?page=clovek&amp;clovek_id=3619">Kryštof Olša</a></td>'
        '<td>GJŠ Přerov</td><td><a href="./?page=clovek&amp;clovek_id=3619#ibody">251.992</a></td></tr>'
        '<tr><td>26</td><td><a href="./?page=clovek&amp;clovek_id=3394">Markéta Ambrozková</a></td>'
        '<td>JCMM</td><td><a href="./?page=clovek&amp;clovek_id=3394#ibody">209,023</a></td></tr>'
        "</table></div>"
    )
    parsed = parse_lide_ibody_html(ibody_html)
    assert parsed["3619"] == ("Kryštof Olša", 251.992)
    assert parsed["3394"] == ("Markéta Ambrozková", 209.023)

    clovek_with_ib = (
        '<div id="mainbody"><h2 id="ibody">přehled IB</h2>'
        "<table><tr><th>sezóna</th><th>role</th><th>IB</th></tr>"
        "<tr><td>2025/2026</td><td>celkem</td><td>64.060</td></tr>"
        '<tr class="hr"><td> Celkem </td><td> </td><td> 209,023 </td></tr>'
        "</table></div>"
    )
    assert parse_clovek_total_ib(clovek_with_ib) == 209.023

    # Missing h2#ibody section must return None cleanly instead of raising
    clovek_no_ib = '<div id="mainbody"><h2 id="debaty">debaty</h2><table></table></div>'
    assert parse_clovek_total_ib(clovek_no_ib) is None


def test_parse_special_event_explicit_config_only():
    assert parse_special_event("wsdc") == "wsdc"
    assert parse_special_event(" WSDC ") == "wsdc"
    assert parse_special_event("eurosdc") == "eurosdc"
    assert parse_special_event(None) is None
    assert parse_special_event("") is None
    assert parse_special_event("wsdc_open") is None
    assert parse_special_event("eudc") is None


def test_parse_lide_vsichni_includes_non_adk_and_season_range_selector():
    vsichni_html = (
        '<div id="mainbody"><table>'
        "<tr><th>jméno</th><th>klub</th><th>člen ADK</th><th>IB</th></tr>"
        '<tr class="inactive"><td><a href="./?page=clovek&amp;clovek_id=3357">Petr Kosička</a></td>'
        "<td>Klub</td><td>ne</td><td> 35,500 </td></tr>"
        '<tr><td><a href="./?page=clovek&amp;clovek_id=3394">Markéta Ambrozková</a></td>'
        "<td>JCMM</td><td>ano</td><td>64.060</td></tr>"
        '<tr class="inactive"><td><a href="./?page=clovek&amp;clovek_id=1480">Zero IB</a></td>'
        "<td>Open Gate</td><td>ne</td><td></td></tr>"
        "</table></div>"
    )
    parsed = parse_lide_vsichni_html(vsichni_html)
    assert parsed == {
        "3357": ("Petr Kosička", 35.5),
        "3394": ("Markéta Ambrozková", 64.06),
    }

    seasons = [
        ("9", "2009/2010"),
        ("10", "2010/2011"),
        ("25", "2025/2026"),
        ("26", "2026/2027"),
    ]
    assert _select_seasons(seasons, "2010/2011-2026/2027") == [
        ("10", "2010/2011"),
        ("25", "2025/2026"),
        ("26", "2026/2027"),
    ]


def test_manual_only_wsdc_csv_with_manual_motions_and_deduplication(tmp_path: Path):
    csv_file = tmp_path / "wsdc2023.csv"
    csv_file.write_text(
        "Rank,Name,Team,R1,R2,Avg,Stdev,Num\n"
        "89,Nicolas Ivanov,Czech Republic,70.5,72.0,71.25,0.75,2\n"
        "244=,Zero Speaker,Canada,—,—,—,—,0\n"
        "\n"
        "Rank,Name,Team,R1,R2,Avg,Stdev,Num\n"
        "1,Nicolas Ivanov,Czech Republic,70.5,72.0,71.25,0.75,2\n",
        encoding="utf-8",
    )
    client = CachedHttpClient(cache_dir=tmp_path, use_cache=False, delay=0.0)
    client.get_text = MagicMock(side_effect=AssertionError("Should not make HTTP calls when url is None"))
    client.get_json = MagicMock(side_effect=AssertionError("Should not make HTTP calls when url is None"))

    t = scrape_tabbycat_tournament(
        client,
        {
            "name": "WSDC 2023",
            "url": None,
            "format": "WSDC",
            "year": 2023,
            "special_event": "wsdc",
            "manual_speaker_csv": str(csv_file),
            "manual_motions": [
                {"round": 1, "text": "THBT the World Bank should reform"},
                {"round": 2, "text": "THS nine planetary boundaries"},
                {"round": None, "label": "Final", "text": "THP a benevolent AI"},
            ],
        },
    )
    assert t is not None
    assert t.special_event == "wsdc"
    assert len(t.results) == 1  # deduplicated + zero-speech skipped
    assert t.results[0].speaker_name == "Nicolas Ivanov"
    assert len(t.speeches) == 2
    assert all(sp.motion_id is not None for sp in t.speeches)
    # All 3 motions (2 prelims + 1 outround Final) retained for topic tagging
    assert len(t.motions) == 3


def test_parse_tabbycat_v2_window_vue_data_tables_fallback():
    payload = [
        {
            "head": [
                {"key": "Rk", "tooltip": "Rank"},
                {"key": "name", "tooltip": "Name"},
                {"key": "team", "tooltip": "Team"},
                {"key": "R1", "title": "R1"},
                {"key": "R2", "title": "R2"},
                {"key": "Avg", "tooltip": "Average"},
                {"key": "Num", "tooltip": "Number of speeches"},
            ],
            "data": [
                [
                    {"text": "1", "sort": 1},
                    {"text": "Petr Kosička"},
                    {"text": "Team Czech Republic"},
                    {"text": "72", "sort": 72.0},
                    {"text": "73", "sort": 73.0},
                    {"text": "72.5", "sort": 72.5},
                    {"text": "2", "sort": 2},
                ]
            ],
        }
    ]
    html_v2 = (
        "<html><body><script>\n"
        "// Set table data as a global from template variable\n"
        f"window.vueData = {{\n  tablesData: {json.dumps(payload)},\n  extra: true\n}};\n"
        "</script></body></html>"
    )
    results, _ = parse_speaker_tab_html(
        html_v2,
        tournament_name="Helsinki Schools Open 2026",
        fmt="WSDC",
        date_str="2026",
        base_origin="https://tab.debates.fi",
    )
    assert len(results) == 1
    assert results[0].speaker_name == "Petr Kosička"
    assert results[0].avg_score == 72.5
    assert results[0].speeches == 2
    assert results[0].rank == 1


def test_greybox_turnaj_table2_motion_balance_draws_forfeits_and_dedup():
    m1_text = "Stát by měl zavést uhlíkovou daň"
    m2_text = "Školy by měly zakázat mobily"
    h1 = compute_motion_hash(m1_text, "")
    h2 = compute_motion_hash(m2_text, "")

    turnaj_html = (
        '<div id="mainbody">'
        "<table><tr><th>role</th><th>člověk</th><th>faktor</th></tr>"
        "<tr><td>organizátor</td><td>Václav</td><td>1</td></tr></table>"
        "<table>"
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th></tr>"
        f'<tr><td>2025-11-01</td><td>A</td><td>B</td><td><a href="?page=teze" title="{m1_text}">Uhlík</a></td>'
        '<td>aff 3:0</td><td><a href="./?page=debata&amp;debata_id=101">více</a></td></tr>'
        # Duplicate debata_id=101 must NOT be double-counted
        f'<tr><td>2025-11-01</td><td>A</td><td>B</td><td><a href="?page=teze" title="{m1_text}">Uhlík</a></td>'
        '<td>aff 3:0</td><td><a href="./?page=debata&amp;debata_id=101">více</a></td></tr>'
        f'<tr><td>2025-11-01</td><td>C</td><td>D</td><td><a href="?page=teze" title="{m1_text}">Uhlík</a></td>'
        '<td>neg 2:1</td><td><a href="./?page=debata&amp;debata_id=102">více</a></td></tr>'
        f'<tr><td>2025-11-01</td><td>E</td><td>F</td><td><a href="?page=teze" title="{m1_text}">Uhlík</a></td>'
        '<td>remíza</td><td><a href="./?page=debata&amp;debata_id=103">více</a></td></tr>'
        # Forfeit / kontumace must be excluded cleanly
        f'<tr><td>2025-11-01</td><td>G</td><td>H</td><td><a href="?page=teze" title="{m1_text}">Uhlík</a></td>'
        '<td>aff kontumace</td><td><a href="./?page=debata&amp;debata_id=104">více</a></td></tr>'
        f'<tr><td>2025-11-01</td><td>I</td><td>J</td><td><a href="?page=teze" title="{m2_text}">Mobily</a></td>'
        '<td>neg 3:0</td><td><a href="./?page=debata&amp;debata_id=105">více</a></td></tr>'
        "</table></div>"
    )
    mb = parse_tournament_motion_balance(turnaj_html, fmt="KP")
    assert set(mb.keys()) == {h1, h2}
    assert mb[h1] == {"format": "KP", "rooms": 3, "prop_wins": 1.5, "opp_wins": 1.5}
    assert mb[h2] == {"format": "KP", "rooms": 1, "prop_wins": 0.0, "opp_wins": 1.0}


def test_greybox_clovek_debaty_v2_fields_and_room_links():
    assert parse_greybox_debater_result("vyhráli 3:0") == (1.0, "W 3:0")
    assert parse_greybox_debater_result("prohráli 2:1") == (0.0, "L 2:1")
    assert parse_greybox_debater_result("remíza") == (0.5, "Draw")
    assert parse_greybox_debater_result("kontumace") == (None, "")
    assert parse_greybox_debater_result("") == (None, "")

    t_data = TournamentData(name="DL1", format="KP", date="2026-10-16", source="greybox")
    html_a1 = (
        '<div id="mainbody"><table>'
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>"
        '<tr><td>2026-10-18</td><td>T1</td><td>T2</td>'
        '<td><a title="Motion Alpha">Alpha</a></td>'
        '<td>vyhráli 3:0</td><td><a href="?page=debata&amp;debata_id=5001">detaily</a></td><td>A1</td><td>84</td></tr>'
        '<tr><td>2026-10-18</td><td>T1</td><td>T3</td>'
        '<td><a title="Motion Beta">Beta</a></td>'
        '<td>remíza</td><td><a href="?page=debata&amp;debata_id=5002">detaily</a></td><td>A2</td><td>81</td></tr>'
        '<tr><td>2026-10-18</td><td>T1</td><td>T4</td>'
        '<td><a title="Motion Gamma">Gamma</a></td>'
        '<td>kontumace</td><td><a href="?page=debata&amp;debata_id=5003">detaily</a></td><td>A3</td><td>75</td></tr>'
        "</table></div>"
    )
    html_a2 = (
        '<div id="mainbody"><table>'
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>"
        '<tr><td>2026-10-18</td><td>T1</td><td>T2</td>'
        '<td><a title="Motion Alpha">Alpha</a></td>'
        '<td>vyhráli 3:0</td><td><a href="?page=debata&amp;debata_id=5001">detaily</a></td><td>A2</td><td>82</td></tr>'
        "</table></div>"
    )
    html_n1 = (
        '<div id="mainbody"><table>'
        "<tr><th>datum</th><th>aff</th><th>neg</th><th>teze</th><th>výsledek</th><th></th><th>role</th><th></th></tr>"
        '<tr><td>2026-10-18</td><td>T1</td><td>T2</td>'
        '<td><a title="Motion Alpha">Alpha</a></td>'
        '<td>prohráli 2:1</td><td><a href="?page=debata&amp;debata_id=5001">detaily</a></td><td>N1</td><td>79</td></tr>'
        "</table></div>"
    )
    dmap = {"5001": t_data, "5002": t_data, "5003": t_data}
    for html_src, spk, cid in ((html_a1, "Kryštof Olša", "3619"), (html_a2, "Julie Domanská", "3538"), (html_n1, "Jan Novák", "4000")):
        linked, _, _ = parse_clovek_debaty_speeches(
            html_src, speaker_name=spk, debata_to_tournament=dmap, source_speaker_id=cid
        )
        for td, sp in linked:
            td.speeches.append(sp)

    # Also add an unlinked speech (room_id=None) to prove the `if room_id:` guard never mis-groups it
    t_data.speeches.append(
        SpeechRecord("Ghost Speaker", "DL1", "KP", "2026-10-18", 70.0, side="prop", room_id=None)
    )
    populate_greybox_room_links([t_data])

    by_key = {(s.speaker_name, s.room_id): s for s in t_data.speeches}
    s_k = by_key[("Kryštof Olša", "gb:5001")]
    assert s_k.side == "prop"
    assert s_k.position == "A1"
    assert s_k.result == 1.0
    assert s_k.result_label == "W 3:0"
    assert s_k.teammates == ["Julie Domanská"]
    assert s_k.opponents == ["Jan Novák"]

    s_draw = by_key[("Kryštof Olša", "gb:5002")]
    assert s_draw.result == 0.5
    assert s_draw.result_label == "Draw"

    s_forfeit = by_key[("Kryštof Olša", "gb:5003")]
    assert s_forfeit.result is None
    assert s_forfeit.result_label == ""

    s_n1 = by_key[("Jan Novák", "gb:5001")]
    assert s_n1.side == "opp"
    assert s_n1.result == 0.0
    assert s_n1.result_label == "L 2:1"
    assert s_n1.teammates == []
    assert s_n1.opponents == ["Julie Domanská", "Kryštof Olša"]

    s_ghost = by_key[("Ghost Speaker", None)]
    assert s_ghost.teammates == []
    assert s_ghost.opponents == []


def test_tabbycat_wsdc_government_bye_missing_popover_and_canonical_room_id():
    m_hash = compute_motion_hash("THW subsidize nuclear fusion", "")
    motion_index = build_tabbycat_motion_index(
        [
            {
                "id": 1,
                "text": "THW subsidize nuclear fusion",
                "reference": "Fusion",
                "info_slide_plain": "",
                "rounds": [{"round": "https://ex.calicotab.com/api/v1/tournaments/_/rounds/1", "seq": 1}],
            }
        ],
        [{"seq": 1, "abbreviation": "R1", "name": "Round 1", "motions_released": True}],
        tournament_name="Euro Test 2026",
    )

    # Team 100 (Government -> prop, Won vs team 200) + R2 Bye + R3 missing popover
    t100_payload = [
        {
            "head": [{"key": "round"}, {"key": "result"}, {"key": "speaks"}, {"key": "side"}, {"key": "motion"}],
            "data": [
                [
                    {"text": "R1"},
                    {
                        "text": " vs Opp Team",
                        "icon": "chevron-up",
                        "sort": 2,
                        "popover": {
                            "title": "Won against Opp Team",
                            "content": [
                                {"text": "Foreign One, Foreign Two"},
                                {"text": "View Opp Team's Record", "link": "/euro2026/participants/team/200/"},
                            ],
                        },
                    },
                    {"tooltip": "73.00 for Alice<br>72.00 for Bob<br>71.00 for Carol<br>36.00 for Alice"},
                    {"text": "Government"},
                    {"text": "Fusion", "popover": {"content": [{"text": "THW subsidize nuclear fusion"}]}},
                ],
                [
                    {"text": "R2"},
                    {"text": "—", "icon": None, "sort": None},
                    {"tooltip": "70.00 for Alice"},
                    {"text": "Bye"},
                    {"text": "Fusion", "popover": {"content": [{"text": "THW subsidize nuclear fusion"}]}},
                ],
                [
                    {"text": "R3"},
                    {"text": " vs Unknown", "icon": "chevron-down", "sort": 1},
                    {"tooltip": "71.00 for Alice"},
                    {"text": "Opposition"},
                    {"text": "Fusion", "popover": {"content": [{"text": "THW subsidize nuclear fusion"}]}},
                ],
            ],
        }
    ]
    # Team 200 (Opposition -> opp, Lost to team 100, using /_/ prefix to test canonical ID matching!)
    t200_payload = [
        {
            "head": [{"key": "round"}, {"key": "result"}, {"key": "speaks"}, {"key": "side"}, {"key": "motion"}],
            "data": [
                [
                    {"text": "R1"},
                    {
                        "text": " vs Prop Team",
                        "icon": "chevron-down",
                        "sort": 1,
                        "popover": {
                            "title": "Lost to Prop Team",
                            "content": [
                                {"text": "Alice, Bob, Carol"},
                                {"text": "View Prop Team's Record", "link": "/_/participants/team/100/"},
                            ],
                        },
                    },
                    {"tooltip": "69.00 for Foreign One<br>68.00 for Foreign Two"},
                    {"text": "Opposition"},
                    {"text": "Fusion", "popover": {"content": [{"text": "THW subsidize nuclear fusion"}]}},
                ]
            ],
        }
    ]
    h100 = f'<script id="vue-tables-data" type="application/json">{json.dumps(t100_payload)}</script>'
    h200 = f'<script id="vue-tables-data" type="application/json">{json.dumps(t200_payload)}</script>'

    sp100, m100, _ = extract_team_record_speeches(
        h100,
        tournament_name="Euro Test 2026",
        fmt="WSDC",
        date_str="2026",
        motion_index=motion_index,
        team_url="https://ex.calicotab.com/_/participants/team/100/",
    )
    sp200, m200, _ = extract_team_record_speeches(
        h200,
        tournament_name="Euro Test 2026",
        fmt="WSDC",
        date_str="2026",
        motion_index=motion_index,
        team_url="https://ex.calicotab.com/euro2026/participants/team/200/",
    )

    t_out = TournamentData(
        name="Euro Test 2026",
        format="WSDC",
        date="2026",
        source="tabbycat",
        speeches=sp100 + sp200,
        motions={**m100, **m200},
    )
    populate_tabbycat_motion_balance_and_opponents(t_out)

    # Team 100 R1 ("Government" -> "prop") and Team 200 R1 ("Opposition" -> "opp") share identical canonical room_id!
    r1_alice = next(s for s in sp100 if s.round_label == "R1" and s.speaker_name == "Alice" and not s.is_reply)
    r1_f1 = next(s for s in sp200 if s.round_label == "R1" and s.speaker_name == "Foreign One")
    assert r1_alice.side == "prop"
    assert r1_alice.result == 1.0
    assert r1_alice.result_label == "W"
    assert r1_alice.position == "1st"
    assert r1_alice.room_id == "tc:euro-test-2026:R1:100-200"
    assert r1_f1.room_id == r1_alice.room_id
    assert r1_alice.teammates == ["Bob", "Carol"]
    assert r1_alice.opponents == ["Foreign One", "Foreign Two"]

    # Bye row MUST have side=None, result=None, room_id=None
    r2_bye = next(s for s in sp100 if s.round_label == "R2")
    assert r2_bye.side is None
    assert r2_bye.result is None
    assert r2_bye.room_id is None
    assert r2_bye.teammates == []

    # Missing popover row MUST have room_id=None (excluded from room balance)
    r3_nopop = next(s for s in sp100 if s.round_label == "R3")
    assert r3_nopop.side == "opp"
    assert r3_nopop.result == 0.0
    assert r3_nopop.room_id is None

    # Full-field motion_balance counts ONLY the 1 valid deduplicated R1 room (not Bye, not R3 missing room_id, not 6 speeches)
    assert t_out.motion_balance == {
        m_hash: {"format": "WSDC", "rooms": 1, "prop_wins": 1.0, "opp_wins": 0.0}
    }


def test_tabbycat_bp_raw_points_motion_balance_and_room_opponents():
    m_hash = compute_motion_hash("THW abolish private tutoring", "")
    motion_index = build_tabbycat_motion_index(
        [
            {
                "id": 1,
                "text": "THW abolish private tutoring",
                "reference": "Tutoring",
                "info_slide_plain": "",
                "rounds": [{"round": "https://bp.calicotab.com/api/v1/tournaments/_/rounds/1", "seq": 1}],
            }
        ],
        [{"seq": 1, "abbreviation": "R1", "name": "Round 1", "motions_released": True}],
        tournament_name="BP Test 2025",
    )

    def _bp_team_html(side_full: str, place: str, spk1: str, spk2: str, highlight_idx: int) -> str:
        teams = ["Team Alpha (OG)", "Team Beta (OO)", "Team Gamma (CG)", "Team Delta (CO)"]
        rendered = [f"<strong>{t}</strong>" if i == highlight_idx else t for i, t in enumerate(teams)]
        payload = [
            {
                "head": [{"key": "round"}, {"key": "result"}, {"key": "speaks"}, {"key": "side"}, {"key": "motion"}],
                "data": [
                    [
                        {"text": "R1"},
                        {
                            "text": place,
                            "popover": {
                                "title": f"Placed {place}",
                                "content": [{"text": "Teams in debate:<br />" + "<br />".join(rendered)}],
                            },
                        },
                        {"tooltip": f"80.00 for {spk1}<br>79.00 for {spk2}"},
                        {"text": side_full},
                        {"text": "Tutoring", "popover": {"content": [{"text": "THW abolish private tutoring"}]}},
                    ]
                ],
            }
        ]
        return f'<script id="vue-tables-data" type="application/json">{json.dumps(payload)}</script>'

    all_sp = []
    all_m = {}
    room_specs = [
        ("Opening Government", "1st", "P1", "P2", 0),
        ("Opening Opposition", "2nd", "P3", "P4", 1),
        ("Closing Government", "3rd", "P5", "P6", 2),
        ("Closing Opposition", "4th", "P7", "P8", 3),
    ]
    for side_full, place, s1, s2, hi in room_specs:
        sp, m, _ = extract_team_record_speeches(
            _bp_team_html(side_full, place, s1, s2, hi),
            tournament_name="BP Test 2025",
            fmt="BP",
            date_str="2025",
            motion_index=motion_index,
        )
        all_sp.extend(sp)
        all_m.update(m)

    t_bp = TournamentData(
        name="BP Test 2025",
        format="BP",
        date="2025",
        source="tabbycat",
        speeches=all_sp,
        motions=all_m,
    )
    populate_tabbycat_motion_balance_and_opponents(t_bp)

    # All 8 speakers across the 4 teams share the exact same canonical BP room_id
    room_ids = {s.room_id for s in t_bp.speeches}
    assert len(room_ids) == 1
    assert None not in room_ids

    p1 = next(s for s in t_bp.speeches if s.speaker_name == "P1")
    assert p1.side == "OG"
    assert p1.position == "PM"
    assert p1.result == 1.0
    assert p1.result_label == "1st"
    assert p1.teammates == ["P2"]
    assert p1.opponents == ["P3", "P4", "P5", "P6", "P7", "P8"]

    # RAW BP points (3, 2, 1, 0) stored in motion_balance["seats"] for Phase B Friedman Q test!
    assert t_bp.motion_balance == {
        m_hash: {
            "format": "BP",
            "rooms": 1,
            "seats": {
                "OG": [3.0, 1],
                "OO": [2.0, 1],
                "CG": [1.0, 1],
                "CO": [0.0, 1],
            },
        }
    }



