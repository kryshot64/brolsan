"""Offline parser and resilience tests using realistic Tabbycat and Greybox HTML snippets."""

import json
from pathlib import Path
from unittest.mock import MagicMock

from scraper.greybox import (
    _select_seasons,
    parse_clovek_debaty_positions,
    parse_clovek_debaty_speeches,
    parse_clovek_total_ib,
    parse_lide_ibody_html,
    parse_lide_vsichni_html,
    parse_seasons_html,
    parse_tournament_debate_ids,
    parse_tournament_kidy_html,
    parse_tournaments_html,
)
from scraper.http_client import CachedHttpClient
from scraper.models import TournamentData
from scraper.motions import compute_motion_hash
from scraper.tabbycat import (
    build_tabbycat_motion_index,
    extract_speaker_tab_round_speeches,
    extract_team_record_speeches,
    parse_speaker_tab_html,
    parse_special_event,
    parse_team_record_html,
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


