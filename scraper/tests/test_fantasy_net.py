"""Offline unit tests for Kartičky Fantasy Firebase/Firestore netcode (zero network calls)."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

import pytest

from scraper.fantasy_net import (
    SMOKE_DOC_ID,
    delete_document,
    fetch_entries,
    fetch_events,
    fetch_leagues,
    fetch_managers,
    health_check,
    inspect_counts,
    load_dotenv_file,
    parse_utc_timestamp,
    publish_compiled,
    resolve_service_account_source,
    smoke_roundtrip,
    upsert_event,
)
from scraper.stage_pages import stage_pages


# ---------------------------------------------------------------------------
# In-memory fake Firestore client for 100% offline unit tests
# ---------------------------------------------------------------------------


class _FakeSnapshot:
    def __init__(self, doc_id: str, data: Optional[Dict[str, Any]]):
        self.id = doc_id
        self._data = dict(data) if data is not None else None

    @property
    def exists(self) -> bool:
        return self._data is not None

    def to_dict(self) -> Optional[Dict[str, Any]]:
        return dict(self._data) if self._data is not None else None


class _FakeDocRef:
    def __init__(
        self,
        store: Dict[str, Dict[str, Any]],
        doc_id: str,
        subcols: Optional[Dict[str, Dict[str, Dict[str, Any]]]] = None,
    ):
        self._store = store
        self.id = doc_id
        self._subcols = subcols if subcols is not None else {}

    def set(self, data: Dict[str, Any], merge: bool = False) -> None:
        if merge and self.id in self._store:
            merged = dict(self._store[self.id])
            merged.update(data)
            self._store[self.id] = merged
        else:
            self._store[self.id] = dict(data)

    def get(self) -> _FakeSnapshot:
        return _FakeSnapshot(self.id, self._store.get(self.id))

    def delete(self) -> None:
        self._store.pop(self.id, None)

    def collection(self, name: str) -> "_FakeCollection":
        sub_store = self._subcols.setdefault(f"{self.id}/{name}", {})
        return _FakeCollection(name, sub_store, self._subcols)


class _FakeQuery:
    def __init__(self, store: Dict[str, Dict[str, Any]], field: str, op: str, value: Any):
        self._store = store
        self._field = field
        self._op = op
        self._value = value

    def stream(self) -> Iterable[_FakeSnapshot]:
        for doc_id, data in sorted(self._store.items()):
            if self._op == "==" and data.get(self._field) == self._value:
                yield _FakeSnapshot(doc_id, data)


class _FakeCollection:
    def __init__(
        self,
        col_id: str,
        store: Dict[str, Dict[str, Any]],
        subcols: Optional[Dict[str, Dict[str, Dict[str, Any]]]] = None,
    ):
        self.id = col_id
        self._store = store
        self._subcols = subcols if subcols is not None else {}

    def document(self, doc_id: str) -> _FakeDocRef:
        return _FakeDocRef(self._store, doc_id, self._subcols)

    def where(self, field: str, op: str, value: Any) -> _FakeQuery:
        return _FakeQuery(self._store, field, op, value)

    def stream(self) -> Iterable[_FakeSnapshot]:
        for doc_id, data in sorted(self._store.items()):
            yield _FakeSnapshot(doc_id, data)


class _FakeFirestoreDB:
    def __init__(self) -> None:
        self._cols: Dict[str, Dict[str, Dict[str, Any]]] = {}
        self._subcols: Dict[str, Dict[str, Dict[str, Any]]] = {}

    def collection(self, name: str) -> _FakeCollection:
        store = self._cols.setdefault(name, {})
        return _FakeCollection(name, store, self._subcols)

    def collections(self) -> List[_FakeCollection]:
        return [
            _FakeCollection(name, store, self._subcols)
            for name, store in sorted(self._cols.items())
            if store
        ]


# ---------------------------------------------------------------------------
# 1. Credential resolution & timestamp parsing
# ---------------------------------------------------------------------------


def test_resolve_service_account_prefers_json_env_over_path(tmp_path: Path):
    sa_file = tmp_path / "sa.json"
    sa_file.write_text('{"project_id": "from-file"}', encoding="utf-8")

    kind, payload = resolve_service_account_source(
        env={
            "FIREBASE_SERVICE_ACCOUNT_JSON": '{"project_id": "from-json"}',
            "FIREBASE_SERVICE_ACCOUNT_PATH": str(sa_file),
        }
    )
    assert kind == "dict"
    assert payload["project_id"] == "from-json"


def test_resolve_service_account_path_and_errors(tmp_path: Path):
    sa_file = tmp_path / "sa.json"
    sa_file.write_text('{"project_id": "from-file"}', encoding="utf-8")

    kind, payload = resolve_service_account_source(
        env={"FIREBASE_SERVICE_ACCOUNT_PATH": str(sa_file)}
    )
    assert kind == "path"
    assert payload == sa_file

    with pytest.raises(FileNotFoundError):
        resolve_service_account_source(
            env={"FIREBASE_SERVICE_ACCOUNT_PATH": str(tmp_path / "missing.json")}
        )

    with pytest.raises(ValueError):
        resolve_service_account_source(env={"FIREBASE_SERVICE_ACCOUNT_JSON": "{bad json"})

    with pytest.raises(RuntimeError):
        resolve_service_account_source(env={})


def test_load_dotenv_file_parses_quotes_without_clobbering(tmp_path: Path, monkeypatch):
    env_file = tmp_path / ".env"
    env_file.write_text(
        '# comment\n'
        'TEST_NET_A="quoted_val"\n'
        "TEST_NET_B='single_val'\n"
        "TEST_NET_EXISTING=from_file\n",
        encoding="utf-8",
    )
    monkeypatch.delenv("TEST_NET_A", raising=False)
    monkeypatch.delenv("TEST_NET_B", raising=False)
    monkeypatch.setenv("TEST_NET_EXISTING", "already_set")

    loaded = load_dotenv_file(env_file)
    assert loaded["TEST_NET_A"] == "quoted_val"
    assert loaded["TEST_NET_B"] == "single_val"
    assert Path(env_file).exists()
    import os

    assert os.environ["TEST_NET_A"] == "quoted_val"
    assert os.environ["TEST_NET_EXISTING"] == "already_set"


def test_parse_utc_timestamp_handles_iso_z_and_offsets():
    dt_z = parse_utc_timestamp("2026-11-06T16:00:00Z")
    assert dt_z == datetime(2026, 11, 6, 16, 0, 0, tzinfo=timezone.utc)

    dt_cet = parse_utc_timestamp("2026-11-06T17:00:00+01:00")
    assert dt_cet == datetime(2026, 11, 6, 16, 0, 0, tzinfo=timezone.utc)

    with pytest.raises(ValueError):
        parse_utc_timestamp("")


# ---------------------------------------------------------------------------
# 2. Firestore Netcode CRUD & Privacy Guardrails
# ---------------------------------------------------------------------------


def test_firestore_netcode_crud_and_email_stripping():
    db = _FakeFirestoreDB()

    # Empty project health check
    hc0 = health_check(db, "buzernatfantasy")
    assert hc0 == {"ok": True, "project_id": "buzernatfantasy", "collections": []}

    # Upsert events with ISO lock_at -> stored as UTC datetime Timestamp
    ev1 = upsert_event(
        db,
        "ev_1",
        {"split": "pilot", "lock_at": "2026-11-06T16:00:00Z", "label": "Event 1"},
    )
    assert isinstance(ev1["lock_at"], datetime)
    assert ev1["lock_at"].tzinfo == timezone.utc

    upsert_event(db, "ev_2", {"split": "other", "lock_at": "2026-12-01T16:00:00Z"})

    all_events = fetch_events(db)
    assert set(all_events.keys()) == {"ev_1", "ev_2"}
    pilot_events = fetch_events(db, split="pilot")
    assert list(pilot_events.keys()) == ["ev_1"]

    # Managers: defensively strips any accidental email field
    db.collection("managers").document("uid1").set(
        {"display_name": "Alice", "linked_debater_id": "alice-novak", "email": "leak@example.com"}
    )
    mgrs = fetch_managers(db)
    assert mgrs["uid1"]["display_name"] == "Alice"
    assert "email" not in mgrs["uid1"]

    # Leagues & Entries
    db.collection("leagues").document("ABC123").set(
        {"name": "Friends", "commissioner_uid": "uid1", "member_uids": ["uid1"]}
    )
    assert "ABC123" in fetch_leagues(db)

    db.collection("entries").document("ev_1_uid1").set(
        {"uid": "uid1", "event_id": "ev_1", "payload": {"ping": True}}
    )
    db.collection("entries").document("ev_2_uid1").set(
        {"uid": "uid1", "event_id": "ev_2", "payload": {"ping": False}}
    )
    assert len(fetch_entries(db)) == 2
    ev1_entries = fetch_entries(db, event_id="ev_1")
    assert len(ev1_entries) == 1
    assert ev1_entries[0]["_doc_id"] == "ev_1_uid1"

    # Compiled snapshot (split metadata + per-league private subcollection + stale cleanup)
    pub = publish_compiled(
        db,
        "pilot",
        {"version": "4.0", "event_order": ["ev_1"], "leagues": {"ABC123": {"name": "Friends"}, "OLD999": {"name": "Old"}}},
    )
    assert pub["split_id"] == "pilot"
    assert pub["per_league_subcollection"] is True
    assert "leagues" not in pub
    assert isinstance(pub["updated_at"], datetime)
    assert db.collection("compiled").document("pilot").collection("leagues").document("ABC123").get().exists
    assert db.collection("compiled").document("pilot").collection("leagues").document("OLD999").get().exists

    # Republishing without OLD999 cleans up stale league doc
    publish_compiled(
        db,
        "pilot",
        {"version": "4.0", "event_order": ["ev_1"], "leagues": {"ABC123": {"name": "Friends"}}},
    )
    assert not db.collection("compiled").document("pilot").collection("leagues").document("OLD999").get().exists

    counts = inspect_counts(db, "buzernatfantasy")
    assert counts["counts"] == {
        "events": 2,
        "managers": 1,
        "leagues": 1,
        "entries": 2,
        "compiled": 1,
    }

    # Smoke roundtrip writes and cleans up cleanly (and doc ID is never Firestore-reserved __*__)
    assert not (SMOKE_DOC_ID.startswith("__") and SMOKE_DOC_ID.endswith("__"))
    rt = smoke_roundtrip(db, "buzernatfantasy")
    assert rt["ok"] is True
    assert rt["cleaned_up"] is True
    assert rt["lock_at_is_datetime"] is True
    assert SMOKE_DOC_ID not in fetch_events(db)

    # Firestore-reserved __*__ document IDs rejected client-side
    with pytest.raises(ValueError):
        upsert_event(db, "__reserved__", {"split": "pilot"})
    with pytest.raises(ValueError):
        publish_compiled(db, "__reserved__", {})

    # Unsupported collection rejected
    with pytest.raises(ValueError):
        delete_document(db, "unknown_col", "doc1")


# ---------------------------------------------------------------------------
# 3. Security Rules, Browser Safety & Staging Hygiene
# ---------------------------------------------------------------------------


def test_firestore_rules_security_invariants():
    root = Path(__file__).resolve().parents[2]
    rules = (root / "firestore.rules").read_text(encoding="utf-8")

    assert "rules_version = '2';" in rules
    assert "!('email' in request.resource.data)" in rules
    assert "!('draft_squad' in request.resource.data)" in rules
    assert "match /private/{docId}" in rules
    assert "match /leagues/{inviteCode}" in rules
    assert "allow get: if isSignedIn();" in rules
    assert "allow list: if isSignedIn() && request.auth.uid in resource.data.member_uids;" in rules
    assert "request.resource.data.member_uids.size() == resource.data.member_uids.size() - 1" in rules
    assert "request.time < get(/databases/$(database)/documents/events/$(request.resource.data.event_id)).data.lock_at" in rules
    assert "match /events/{eventId}" in rules
    assert "match /compiled/{splitId}" in rules
    assert "allow write: if false;" in rules
    # Strictly netcode-only: no game-mechanic fields coupled into rules
    for mechanic_key in ("starters", "captain_id", "active_chip", "prop_slip"):
        assert mechanic_key not in rules


def test_browser_netcode_files_use_safe_dom_and_no_email_writes():
    root = Path(__file__).resolve().parents[2]
    js_files = sorted((root / "fantasy").glob("*.js"))
    assert len(js_files) >= 6, "Expected fantasy/*.js modules to exist"
    for path in js_files:
        rel = path.relative_to(root).as_posix()
        src = path.read_text(encoding="utf-8")
        assert "innerHTML" not in src, f"Unsafe innerHTML found in {rel}"
        assert "outerHTML" not in src, f"Unsafe outerHTML found in {rel}"
        assert "document.write" not in src, f"Unsafe document.write found in {rel}"

    # Workflow exists and references FIREBASE_SERVICE_ACCOUNT_JSON secret
    wf = (root / ".github" / "workflows" / "fantasy-sync.yml").read_text(encoding="utf-8")
    assert "FIREBASE_SERVICE_ACCOUNT_JSON" in wf
    assert "python -m scraper.fantasy_net" in wf
    assert "python -m scraper.fantasy_sync" in wf


def test_stage_pages_includes_fantasy_netcode_and_excludes_rules(tmp_path: Path):
    root = Path(__file__).resolve().parents[2]
    staged = stage_pages(root_dir=root, output_dir=tmp_path / "_site")

    for required in (
        "fantasy.html",
        "fantasy/firebase.js",
        "fantasy/api.js",
        "fantasy/pricing.js",
        "fantasy/app.js",
        "fantasy/ui_dom.js",
        "fantasy/ui_motion.js",
        "fantasy/ui_onboarding.js",
        "fantasy/ui_pitch.js",
        "fantasy/ui_market.js",
        "fantasy/ui_pickems.js",
        "fantasy/ui_league.js",
        "data/fantasy_debaters.json",
        "CNAME",
    ):
        assert required in staged, f"Missing staged file: {required}"
    assert "firestore.rules" not in staged
    assert not (tmp_path / "_site" / "firestore.rules").exists()

    # Verify slim fantasy_debaters.json size and exact count parity with debaters.json
    full_bytes = (root / "data" / "debaters.json").read_bytes()
    slim_bytes = (tmp_path / "_site" / "data" / "fantasy_debaters.json").read_bytes()
    assert len(slim_bytes) < len(full_bytes) * 0.15, (
        f"Expected slim fantasy_debaters.json < 15% of debaters.json, got {len(slim_bytes)} vs {len(full_bytes)}"
    )
    full_payload = json.loads(full_bytes.decode("utf-8"))
    slim_payload = json.loads(slim_bytes.decode("utf-8"))
    assert slim_payload.get("generated_at") == full_payload.get("generated_at")
    assert len(slim_payload["debaters"]) == len(full_payload["debaters"])
    # Ensure heavy Analytics-only fields are stripped
    for heavy_key in ("recent_tournaments", "topic_stats", "synergies", "rivals", "stats", "positions_spoken"):
        assert all(heavy_key not in row for row in slim_payload["debaters"])
