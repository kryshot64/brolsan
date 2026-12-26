"""Unit tests for scraper/add_tab.py CLI and Phase C GitHub Actions workflow validation."""

from __future__ import annotations

import json
import socket
from pathlib import Path
from typing import Any, Dict, List, Tuple
from unittest.mock import MagicMock, patch

import pytest

from scraper.add_tab import (
    DuplicateTabError,
    UnsafeTabUrlError,
    add_tab,
    infer_tab_format,
    load_greybox_roster_from_archive,
    main as add_tab_main,
    probe_candidate_tab,
    validate_public_https_url,
)
from scraper.archive import build_archive_payload, save_archive_snapshot
from scraper.models import SpeakerTournamentResult, TournamentData


def _make_sample_archive(tmp_path: Path) -> Path:
    """Create a small deterministic Archive v2 snapshot with known Czech debaters & collision cases."""
    gb_2025 = TournamentData(
        name="DL 2025",
        format="KP",
        date="2025-11-10",
        source="greybox",
        results=[
            SpeakerTournamentResult("Kryštof Olša", "DL 2025", "KP", "2025-11-10", 83.0, 4, source="greybox", source_speaker_id="3619"),
            SpeakerTournamentResult("Julie Domanská", "DL 2025", "KP", "2025-11-10", 80.0, 4, source="greybox", source_speaker_id="3538"),
            SpeakerTournamentResult("Jan Novotný", "DL 2025", "KP", "2025-11-10", 79.0, 4, source="greybox", source_speaker_id="2317"),
            SpeakerTournamentResult("Jan Novotný", "DL 2025", "KP", "2025-11-10", 76.0, 4, source="greybox", source_speaker_id="3559"),
        ],
        greybox_turnaj_id="101",
        greybox_season_id="25",
    )
    gb_2014 = TournamentData(
        name="DL 2014",
        format="KP",
        date="2014-03-10",
        source="greybox",
        results=[
            SpeakerTournamentResult("Petr Starý", "DL 2014", "KP", "2014-03-10", 78.0, 4, source="greybox", source_speaker_id="101"),
        ],
        greybox_turnaj_id="20",
        greybox_season_id="14",
    )
    payload = build_archive_payload(
        greybox_tournaments=[gb_2025, gb_2014],
        greybox_positions_by_source_id={"3619": {"A1": 4}},
        greybox_ib_by_season={"25": {"3619": ("Kryštof Olša", 100.0)}},
        tabbycat_entries=[],
    )
    arch_path = tmp_path / "archive_snapshot.json.gz"
    save_archive_snapshot(payload, arch_path)
    return arch_path


def _make_sample_sources(tmp_path: Path) -> Path:
    sources = {
        "greybox": {
            "enabled": True,
            "name": "Czech Debate League (Greybox)",
            "base_url": "https://statistiky.debatovani.cz/",
            "format": "KP",
        },
        "name_disambiguation": {
            "matej marek": "2991",
        },
        "manual_special_events": [],
        "tabbycat": [
            {
                "name": "Prague Open 2026",
                "url": "https://pragueopen26.calicotab.com/_/",
                "format": "BP",
                "year": 2026,
                "special_event": None,
            }
        ],
    }
    p = tmp_path / "sources.json"
    p.write_text(json.dumps(sources, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return p


def _fake_public_dns(host, port, type=0):
    return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("104.21.10.20", port))]


def _make_vue_tab_html(
    title: str,
    rows: List[Tuple[int, str, str, float, int, Optional[float], int]],
    *,
    include_reply: bool = False,
) -> str:
    head: List[Dict[str, Any]] = [
        {"key": "Rk", "tooltip": "Rank"},
        {"key": "name", "tooltip": "Name"},
        {"key": "team", "tooltip": "Team"},
        {"key": "Avg", "title": "Avg"},
        {"key": "Num", "title": "Num"},
    ]
    if include_reply:
        head.extend(
            [
                {"key": "RepAvg", "title": "Reply Avg"},
                {"key": "RepNum", "title": "Reply"},
            ]
        )
    data = []
    for rk, name, team, avg, num, rep_avg, rep_num in rows:
        row_cells: List[Dict[str, Any]] = [
            {"text": str(rk)},
            {"text": name},
            {"text": team},
            {"text": f"{avg:.2f}"},
            {"text": str(num)},
        ]
        if include_reply:
            row_cells.extend(
                [
                    {"text": f"{rep_avg:.2f}" if rep_avg is not None else "-"},
                    {"text": str(rep_num) if rep_num else "0"},
                ]
            )
        data.append(row_cells)
    payload = [{"head": head, "data": data}]
    return (
        f"<!doctype html><html><head><title>{title} | Speaker Tab</title></head><body>"
        f'<script id="vue-tables-data" type="application/json">{json.dumps(payload)}</script>'
        "</body></html>"
    )


def _fake_wsdc_tab_html() -> str:
    return _make_vue_tab_html(
        "Prague Debate Spring 2026",
        [
            (1, "Krystof Olsa", "Czech Republic A", 72.50, 6, 36.00, 2),
            (2, "Julie Domanska", "Prague Schools", 71.00, 6, 35.50, 1),
            (3, "Jan Novotny", "Team Bohemia", 70.00, 6, None, 0),
            (4, "Petr Stary", "Alumni Guest", 69.50, 6, None, 0),
            (5, "Foreign Opponent", "Team Germany", 70.50, 6, None, 0),
        ],
        include_reply=True,
    )


def _fake_bp_tab_html() -> str:
    return _make_vue_tab_html(
        "Berlin IV 2026",
        [
            (1, "Krystof Olsa", "Charles A", 81.00, 5, None, 0),
            (2, "Foreign Speaker", "Oxford A", 79.00, 5, None, 0),
        ],
        include_reply=False,
    )


@pytest.mark.parametrize(
    "bad_url",
    [
        "",
        "http://example.calicotab.com/_/",
        "file:///etc/passwd",
        "ftp://example.calicotab.com/_/",
        "https://localhost/tab/",
        "https://sub.localhost/tab/",
        "https://printer.local/tab/",
        "https://metadata.internal/tab/",
        "https://intranet/tab/",
        "https://127.0.0.1/_/",
        "https://10.0.0.5/_/",
        "https://172.16.0.1/_/",
        "https://192.168.1.20/_/",
        "https://169.254.169.254/latest/meta-data/",
        "https://[::1]/_/",
        "https://[fc00::1]/_/",
        "https://[::ffff:127.0.0.1]/_/",
        "https://user:pass@example.calicotab.com/_/",
        "https://example.calicotab.com/_/;rm -rf /",
        "https://example.calicotab.com/_/ && echo hi",
    ],
)
def test_validate_public_https_url_rejects_unsafe_schemes_and_private_targets(bad_url: str):
    with pytest.raises(UnsafeTabUrlError):
        validate_public_https_url(bad_url, resolve_dns=False)


def test_validate_public_https_url_checks_dns_resolution_against_private_ips():
    # Hostname resolving to loopback/private IP (DNS rebinding / SSRF) must be blocked!
    def _private_dns(host, port, type=0):
        return [(socket.AF_INET, socket.SOCK_STREAM, 6, "", ("192.168.10.5", port))]

    with patch("socket.getaddrinfo", side_effect=_private_dns):
        with pytest.raises(UnsafeTabUrlError, match="non-public"):
            validate_public_https_url("https://rebind.calicotab.com/_/", resolve_dns=True)

    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        clean = validate_public_https_url("https://pds2026.calicotab.com/pds2026/tab/speaker/", resolve_dns=True)
        assert clean == "https://pds2026.calicotab.com/pds2026/tab/speaker/"


def test_format_year_title_autodetection_and_roster_collisions_zero_greybox_http(tmp_path: Path):
    arch_path = _make_sample_archive(tmp_path)
    sources_path = _make_sample_sources(tmp_path)

    # Confirm Archive v2 roster loads cleanly with 0 HTTP requests
    gb_norm, _gb_sorted, gb_cid = load_greybox_roster_from_archive(arch_path)
    assert "krystof olsa" in gb_norm
    assert len(gb_norm["jan novotny"]) == 2
    assert "3619" in gb_cid

    mock_client = MagicMock()
    mock_client.get_json.return_value = {"name": "Prague Debate Spring 2026", "slug": "pds2026"}
    mock_client.get_text.return_value = _fake_wsdc_tab_html()

    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        summary = probe_candidate_tab(
            "https://pds2026.calicotab.com/pds2026/tab/speaker/",
            sources_path=sources_path,
            archive_path=arch_path,
            client=mock_client,
        )

    assert summary.tournament_name == "Prague Debate Spring 2026"
    assert summary.format == "WSDC"
    assert summary.year == 2026
    assert summary.resolved_url == "https://pds2026.calicotab.com/pds2026/"
    assert summary.total_speakers == 5

    # Clean matches: Kryštof Olša + Julie Domanská
    matched_cids = {m["clovek_id"] for m in summary.matched_speakers}
    assert matched_cids == {"3619", "3538"}

    # Collisions flagged cleanly: Jan Novotný (2 duplicate Greybox profiles) & Petr Starý (2014 vs 2026 > 4y span)
    assert len(summary.duplicate_collisions) == 1
    assert summary.duplicate_collisions[0]["normalized_name"] == "jan novotny"
    assert {c["clovek_id"] for c in summary.duplicate_collisions[0]["candidates"]} == {"2317", "3559"}

    assert len(summary.career_span_collisions) == 1
    assert summary.career_span_collisions[0]["clovek_id"] == "101"
    assert summary.career_span_collisions[0]["greybox_span"] == "2014-2014"

    # Zero Greybox HTTP requests were ever made
    for call in mock_client.get_text.call_args_list + mock_client.get_json.call_args_list:
        assert "statistiky.debatovani.cz" not in str(call)

    # Also verify BP auto-detection
    mock_bp_client = MagicMock()
    mock_bp_client.get_json.return_value = [{"name": "Berlin IV 2026", "slug": "berlin2026"}]
    mock_bp_client.get_text.return_value = _fake_bp_tab_html()
    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        bp_summary = probe_candidate_tab(
            "https://berliniv2026.calicotab.com/_/",
            sources_path=sources_path,
            archive_path=arch_path,
            client=mock_bp_client,
        )
    assert bp_summary.format == "BP"
    assert bp_summary.year == 2026
    assert bp_summary.tournament_name == "Berlin IV 2026"
    assert bp_summary.resolved_url == "https://berliniv2026.calicotab.com/berlin2026/"
    assert infer_tab_format(requested_format="WSDC", tournament_name="Berlin IV 2026") == "WSDC"


def test_duplicate_url_rejection_force_update_clean_sources_insert_and_dry_run(tmp_path: Path):
    arch_path = _make_sample_archive(tmp_path)
    sources_path = _make_sample_sources(tmp_path)
    orig_bytes = sources_path.read_bytes()

    mock_client = MagicMock()
    mock_client.get_json.return_value = [{"name": "Prague Open 2026", "slug": "_"}]
    mock_client.get_text.return_value = _fake_bp_tab_html()

    # 1. Duplicate URL (even with /tab/speaker/ suffix!) must raise DuplicateTabError without --force
    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        with pytest.raises(DuplicateTabError):
            add_tab(
                "https://pragueopen26.calicotab.com/_/tab/speaker/",
                sources_path=sources_path,
                archive_path=arch_path,
                yes=True,
                client=mock_client,
            )
    assert sources_path.read_bytes() == orig_bytes

    # 2. --dry-run on a brand-new URL (even with --run!) leaves sources.json byte-for-byte untouched & skips pipeline
    mock_new = MagicMock()
    mock_new.get_json.return_value = {"name": "Prague Debate Spring 2026", "slug": "pds2026"}
    mock_new.get_text.return_value = _fake_wsdc_tab_html()
    summary_out = tmp_path / "add_tab_summary.json"

    with patch("socket.getaddrinfo", side_effect=_fake_public_dns), patch("scraper.run.run_pipeline") as mock_run:
        add_tab(
            "https://pds2026.calicotab.com/pds2026/",
            sources_path=sources_path,
            archive_path=arch_path,
            yes=True,
            dry_run=True,
            run_after=True,
            summary_json_path=summary_out,
            client=mock_new,
        )
    assert sources_path.read_bytes() == orig_bytes
    mock_run.assert_not_called()
    written_summary = json.loads(summary_out.read_text(encoding="utf-8"))
    assert written_summary["action"] == "dry_run"
    assert written_summary["matched_count"] == 2

    # 3. Real insert preserves top-level key order and 2-space JSON formatting
    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        add_tab(
            "https://pds2026.calicotab.com/pds2026/",
            sources_path=sources_path,
            archive_path=arch_path,
            special_event="eurosdc",
            yes=True,
            client=mock_new,
        )
    raw_after = sources_path.read_text(encoding="utf-8")
    assert raw_after.endswith("\n")
    assert '\n  "greybox": {' in raw_after
    parsed_after = json.loads(raw_after)
    assert list(parsed_after.keys()) == ["greybox", "name_disambiguation", "manual_special_events", "tabbycat"]
    assert len(parsed_after["tabbycat"]) == 2
    added_entry = parsed_after["tabbycat"][-1]
    assert list(added_entry.keys()) == ["name", "url", "format", "year", "special_event"]
    assert added_entry == {
        "name": "Prague Debate Spring 2026",
        "url": "https://pds2026.calicotab.com/pds2026/",
        "format": "WSDC",
        "year": 2026,
        "special_event": "eurosdc",
    }

    # 4. --force updates existing entry in-place without duplicating it
    with patch("socket.getaddrinfo", side_effect=_fake_public_dns):
        add_tab(
            "https://pds2026.calicotab.com/pds2026/",
            sources_path=sources_path,
            archive_path=arch_path,
            custom_name="PDS 2026 Renamed",
            special_event="wsdc",
            force=True,
            yes=True,
            client=mock_new,
        )
    parsed_forced = json.loads(sources_path.read_text(encoding="utf-8"))
    assert len(parsed_forced["tabbycat"]) == 2
    assert parsed_forced["tabbycat"][-1]["name"] == "PDS 2026 Renamed"
    assert parsed_forced["tabbycat"][-1]["special_event"] == "wsdc"


def test_add_tab_supports_local_csv_and_cli_exit_codes(tmp_path: Path):
    arch_path = _make_sample_archive(tmp_path)
    sources_path = _make_sample_sources(tmp_path)
    csv_path = tmp_path / "WSDC_2026_Manual.csv"
    csv_path.write_text(
        "Rk,Name,Team,R1,R2,Avg,Num\n"
        "1,Kryštof Olša,Czech Republic,72.0,72.8,72.4,2\n"
        "2,Julie Domanská,Czech Republic,71.0,71.4,71.2,2\n",
        encoding="utf-8",
    )

    rc = add_tab_main(
        [
            str(csv_path),
            "--wsdc",
            "--year",
            "2026",
            "--yes",
            "--sources",
            str(sources_path),
            "--archive-path",
            str(arch_path),
        ]
    )
    assert rc == 0
    parsed = json.loads(sources_path.read_text(encoding="utf-8"))
    entry = parsed["tabbycat"][-1]
    assert entry["url"] is None
    assert entry["format"] == "WSDC"
    assert entry["special_event"] == "wsdc"
    assert entry["manual_speaker_csv"].endswith("WSDC_2026_Manual.csv")

    # Unsafe http:// URL returns non-zero exit code cleanly
    bad_rc = add_tab_main(["http://insecure.calicotab.com/_/", "--yes", "--sources", str(sources_path), "--archive-path", str(arch_path)])
    assert bad_rc == 1


# ---------------------------------------------------------------------------
# Zero-dependency YAML structural validator & parser for .github/workflows/*.yml
# ---------------------------------------------------------------------------


def _parse_yaml_scalar(raw: str) -> Any:
    s = raw.strip()
    if not s:
        return ""
    if (s.startswith("'") and s.endswith("'") and len(s) >= 2) or (
        s.startswith('"') and s.endswith('"') and len(s) >= 2
    ):
        return s[1:-1]
    # Strip trailing unquoted comment
    if " #" in s:
        s = s.split(" #", 1)[0].strip()
    low = s.lower()
    if low == "true":
        return True
    if low == "false":
        return False
    if low in ("null", "~"):
        return None
    if s.isdigit() or (s.startswith("-") and s[1:].isdigit()):
        return int(s)
    return s


def _parse_workflow_yaml(path: Path) -> Dict[str, Any]:
    """Strict zero-dependency YAML validator & parser for GitHub Actions workflow files."""
    text = path.read_text(encoding="utf-8")
    lines = text.splitlines()
    root: Dict[str, Any] = {}
    # Stack of (indent, container) where container is dict or list
    stack: List[Tuple[int, Any]] = [(-1, root)]

    idx = 0
    n = len(lines)
    while idx < n:
        line = lines[idx]
        if "\t" in line:
            raise ValueError(f"{path}:{idx + 1}: tabs are forbidden in YAML")
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            idx += 1
            continue

        indent = len(line) - len(line.lstrip(" "))
        while len(stack) > 1 and indent <= stack[-1][0]:
            stack.pop()

        parent = stack[-1][1]

        # Sequence item
        if stripped.startswith("- ") or stripped == "-":
            if not isinstance(parent, list):
                raise ValueError(f"{path}:{idx + 1}: unexpected sequence item under non-list")
            item_rest = stripped[2:].strip() if stripped.startswith("- ") else ""
            if ":" in item_rest and not item_rest.startswith(("'", '"')):
                k, v = item_rest.split(":", 1)
                k = k.strip()
                v_s = v.strip()
                obj: Dict[str, Any] = {}
                parent.append(obj)
                stack.append((indent + 1, obj))
                if v_s in ("|", ">", "|-", ">-"):
                    block_lines: List[str] = []
                    idx += 1
                    while idx < n:
                        nxt = lines[idx]
                        if nxt.strip() and (len(nxt) - len(nxt.lstrip(" "))) <= indent + 2:
                            break
                        block_lines.append(nxt)
                        idx += 1
                    obj[k] = "\n".join(block_lines)
                    continue
                elif v_s == "":
                    # Peek next non-empty line to choose list vs dict
                    nxt_container: Any = {}
                    for j in range(idx + 1, n):
                        ns = lines[j].strip()
                        if not ns or ns.startswith("#"):
                            continue
                        if ns.startswith("- ") or ns == "-":
                            nxt_container = []
                        break
                    obj[k] = nxt_container
                    stack.append((indent + 2, nxt_container))
                else:
                    obj[k] = _parse_yaml_scalar(v_s)
            else:
                parent.append(_parse_yaml_scalar(item_rest))
            idx += 1
            continue

        # Mapping key: value
        if ":" not in stripped:
            raise ValueError(f"{path}:{idx + 1}: expected 'key: value' mapping entry, got {stripped!r}")
        if not isinstance(parent, dict):
            raise ValueError(f"{path}:{idx + 1}: unexpected mapping entry under non-dict")

        key, val_raw = stripped.split(":", 1)
        key = key.strip()
        val_s = val_raw.strip()

        if val_s in ("|", ">", "|-", ">-"):
            block_lines = []
            idx += 1
            while idx < n:
                nxt = lines[idx]
                if nxt.strip() and (len(nxt) - len(nxt.lstrip(" "))) <= indent:
                    break
                block_lines.append(nxt)
                idx += 1
            parent[key] = "\n".join(block_lines)
            continue

        if val_s == "":
            # Peek next non-empty line to decide whether child is dict, list, or empty mapping
            nxt_container = {}
            for j in range(idx + 1, n):
                ns = lines[j].strip()
                if not ns or ns.startswith("#"):
                    continue
                n_ind = len(lines[j]) - len(lines[j].lstrip(" "))
                if n_ind <= indent:
                    nxt_container = None
                elif ns.startswith("- ") or ns == "-":
                    nxt_container = []
                break
            parent[key] = nxt_container
            if isinstance(nxt_container, (dict, list)):
                stack.append((indent, nxt_container))
        else:
            parent[key] = _parse_yaml_scalar(val_s)
        idx += 1

    return root


def test_github_workflows_parse_cleanly_and_enforce_phase_c_invariants():
    wf_dir = Path(".github/workflows")
    weekly_path = wf_dir / "weekly-update.yml"
    add_tab_path = wf_dir / "add-tab.yml"
    pages_path = wf_dir / "pages-deploy.yml"

    for p in (weekly_path, add_tab_path, pages_path):
        assert p.is_file(), f"Missing workflow file: {p}"

    weekly = _parse_workflow_yaml(weekly_path)
    add_wf = _parse_workflow_yaml(add_tab_path)
    pages = _parse_workflow_yaml(pages_path)

    # 1. weekly-update.yml: Wednesday cron (Europe/Prague), shared update-data concurrency with queue: max, speeches.json
    sched = weekly["on"]["schedule"]
    assert isinstance(sched, list) and len(sched) == 1
    assert sched[0]["cron"] == "17 5 * * 3"
    assert sched[0]["timezone"] == "Europe/Prague"

    weekly_conc = weekly["jobs"]["update_data"]["concurrency"]
    assert weekly_conc == {
        "group": "data-and-fantasy",
        "cancel-in-progress": False,
        "queue": "max",
    }
    weekly_text = weekly_path.read_text(encoding="utf-8")
    assert "data/speeches.json" in weekly_text
    assert "data/debaters.json|data/motion_tags.json|data/speeches.json|scraper/archive_snapshot.json.gz" in weekly_text
    assert weekly["jobs"]["deploy_pages"]["concurrency"]["group"] == "github-pages-deploy"

    # 2. add-tab.yml: workflow_dispatch inputs, shared update-data concurrency with queue: max, dry_run default false, 5-file allowlist
    inputs = add_wf["on"]["workflow_dispatch"]["inputs"]
    assert inputs["tab_url"]["required"] is True
    assert inputs["format"]["options"] == ["auto", "WSDC", "BP"]
    assert inputs["special_event"]["options"] == ["none", "wsdc", "eurosdc"]
    assert "custom_name" in inputs
    assert "year" in inputs
    assert inputs["dry_run"]["type"] == "boolean"
    assert inputs["dry_run"]["default"] is False

    add_conc = add_wf["jobs"]["add_tab_and_update"]["concurrency"]
    assert add_conc == {
        "group": "data-and-fantasy",
        "cancel-in-progress": False,
        "queue": "max",
    }
    assert add_wf["jobs"]["deploy_pages"]["concurrency"]["group"] == "github-pages-deploy"
    assert "inputs.dry_run != true" in str(add_wf["jobs"]["build_and_upload_pages"]["if"])

    add_text = add_tab_path.read_text(encoding="utf-8")
    assert "validate_public_https_url" in add_text
    assert "pytest scraper/tests -q" in add_text
    assert "python -m scraper.add_tab" in add_text
    assert "python -m scraper.run --incremental --greybox-motions-only" in add_text
    assert "scraper/sources.json|data/debaters.json|data/motion_tags.json|data/speeches.json|scraper/archive_snapshot.json.gz" in add_text

    # 3. pages-deploy.yml: includes data/speeches.json in on.push.paths
    push_paths = pages["on"]["push"]["paths"]
    assert "data/speeches.json" in push_paths
    assert "data/debaters.json" in push_paths
    assert "data/motion_tags.json" in push_paths
    assert "CNAME" in push_paths
