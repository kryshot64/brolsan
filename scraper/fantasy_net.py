"""Firebase Admin / Cloud Firestore transport layer for Kartičky Fantasy (netcode only).

Handles service-account authentication (via FIREBASE_SERVICE_ACCOUNT_JSON in CI or
FIREBASE_SERVICE_ACCOUNT_PATH in local .env) and game-agnostic CRUD primitives across
the five Firestore collections:
  - events/{eventId}
  - managers/{uid}
  - leagues/{inviteCode}
  - entries/{eventId}_{uid}
  - compiled/{splitId}

Never prints secrets and defensively strips any accidental `email` field on manager reads.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import sys
from datetime import datetime, timedelta, timezone, tzinfo
from pathlib import Path
from typing import Any, Dict, List, Mapping, Optional, Tuple
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

COLLECTIONS: Tuple[str, ...] = ("events", "managers", "leagues", "entries", "compiled")
DEFAULT_APP_NAME: str = "karticky-fantasy"
SMOKE_DOC_ID: str = "net_smoke_sentinel"
PRAGUE_TZ_NAME: str = "Europe/Prague"


def _last_sunday(year: int, month: int) -> datetime:
    """Return the last Sunday of (year, month) as a naive date at 00:00."""
    if month == 12:
        nxt = datetime(year + 1, 1, 1)
    else:
        nxt = datetime(year, month + 1, 1)
    last_day = nxt - timedelta(days=1)
    # weekday(): Mon=0 .. Sun=6
    offset = (last_day.weekday() + 1) % 7
    return last_day - timedelta(days=offset)


class _PragueFallbackTZ(tzinfo):
    """Exact EU Central European Time (CET UTC+1 / CEST UTC+2) fallback when system tzdata is absent."""

    def _is_dst(self, dt: Optional[datetime]) -> bool:
        if dt is None:
            return False
        # EU DST: last Sunday of March 01:00 UTC -> last Sunday of October 01:00 UTC
        # In local naive terms: March last Sunday 02:00 CET -> October last Sunday 03:00 CEST
        y = dt.year
        dst_start = _last_sunday(y, 3).replace(hour=2, minute=0, second=0, microsecond=0)
        dst_end = _last_sunday(y, 10).replace(hour=3, minute=0, second=0, microsecond=0)
        naive = dt.replace(tzinfo=None)
        return dst_start <= naive < dst_end

    def utcoffset(self, dt: Optional[datetime]) -> timedelta:
        return timedelta(hours=2 if self._is_dst(dt) else 1)

    def dst(self, dt: Optional[datetime]) -> timedelta:
        return timedelta(hours=1 if self._is_dst(dt) else 0)

    def tzname(self, dt: Optional[datetime]) -> str:
        return "CEST" if self._is_dst(dt) else "CET"


def get_prague_tz() -> tzinfo:
    """Return Europe/Prague tzinfo (ZoneInfo when tzdata exists, exact CET/CEST fallback otherwise)."""
    try:
        return ZoneInfo(PRAGUE_TZ_NAME)
    except ZoneInfoNotFoundError:
        return _PragueFallbackTZ()


def _validate_doc_id(doc_id: str, label: str = "document ID") -> None:
    """Reject empty, slash-containing, or Firestore-reserved `__*__` document IDs."""
    if not isinstance(doc_id, str) or not doc_id.strip():
        raise ValueError(f"{label} must be a non-empty string.")
    if "/" in doc_id or doc_id in (".", "..") or (doc_id.startswith("__") and doc_id.endswith("__")):
        raise ValueError(f"{label} {doc_id!r} is invalid or reserved by Firestore.")


def utc_now() -> datetime:
    """Return current timezone-aware UTC datetime."""
    return datetime.now(timezone.utc)


def parse_utc_timestamp(value: str | datetime) -> datetime:
    """Parse an ISO-8601 string or datetime into a timezone-aware UTC datetime."""
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=timezone.utc)
        return value.astimezone(timezone.utc)
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Timestamp must be a non-empty ISO-8601 string or datetime.")
    raw = value.strip()
    if raw.endswith("Z"):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


_FLEX_ISO_RE = re.compile(
    r"^(?P<y>\d{4})-(?P<m>\d{1,2})-(?P<d>\d{1,2})"
    r"(?:[T\s]+(?P<H>\d{1,2}):(?P<M>\d{1,2})(?::(?P<S>\d{1,2})(?P<frac>\.\d+)?)?)?"
    r"(?P<tz>[Zz]|[+-]\d{2}:?\d{2})?$"
)
_CZECH_DT_RE = re.compile(
    r"^(?P<d>\d{1,2})\.\s*(?P<m>\d{1,2})\.\s*(?P<y>\d{4})"
    r"(?:[,\s]+(?P<H>\d{1,2}):(?P<M>\d{1,2})(?::(?P<S>\d{1,2}))?)?$"
)


def _normalize_flexible_timestamp(raw: str) -> str:
    """Zero-pad single-digit month/day/hour/minute in ISO-like or Czech dd.mm.yyyy strings."""
    s = raw.strip()
    m = _FLEX_ISO_RE.match(s) or _CZECH_DT_RE.match(s)
    if not m:
        return s
    y = int(m.group("y"))
    mo = int(m.group("m"))
    d = int(m.group("d"))
    date_part = f"{y:04d}-{mo:02d}-{d:02d}"
    if m.group("H") is None:
        return date_part
    hh = int(m.group("H"))
    mm = int(m.group("M"))
    ss_raw = m.group("S")
    frac = m.groupdict().get("frac") or ""
    tz = m.groupdict().get("tz") or ""
    if tz in ("Z", "z"):
        tz = "+00:00"
    time_part = f"{hh:02d}:{mm:02d}" + (f":{int(ss_raw):02d}{frac}" if ss_raw is not None else "")
    return f"{date_part}T{time_part}{tz}"


def parse_prague_timestamp(value: str | datetime) -> datetime:
    """Parse a Prague wall-clock or ISO-8601 timestamp into a timezone-aware UTC datetime.

    Naive inputs (e.g. '2026-10-16 16:00', '2027-1-8 20:00', or '8. 1. 2027 20:00') are
    interpreted in Europe/Prague (automatically handling CET +01:00 vs CEST +02:00).
    Explicit offsets (e.g. 'Z' or '+02:00') are respected and converted to UTC.
    """
    prague = get_prague_tz()
    if isinstance(value, datetime):
        if value.tzinfo is None:
            return value.replace(tzinfo=prague).astimezone(timezone.utc)
        return value.astimezone(timezone.utc)
    if not isinstance(value, str) or not value.strip():
        raise ValueError("Timestamp must be a non-empty Prague or ISO-8601 datetime string.")
    raw = _normalize_flexible_timestamp(value)
    if raw.endswith(("Z", "z")):
        raw = raw[:-1] + "+00:00"
    dt = datetime.fromisoformat(raw)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=prague)
    return dt.astimezone(timezone.utc)


def format_prague_timestamp(value: str | datetime) -> str:
    """Format a UTC/ISO timestamp as a readable Europe/Prague string (e.g. '2026-10-16 16:00 CEST')."""
    utc_dt = parse_utc_timestamp(value)
    local_dt = utc_dt.astimezone(get_prague_tz())
    tz_label = local_dt.tzname() or "Prague"
    return f"{local_dt.strftime('%Y-%m-%d %H:%M')} {tz_label}"


def load_dotenv_file(env_path: Path = Path(".env")) -> Dict[str, str]:
    """Parse key=value pairs from a local .env file without overwriting existing env vars."""
    loaded: Dict[str, str] = {}
    if not env_path.is_file():
        return loaded
    for raw_line in env_path.read_text(encoding="utf-8").splitlines():
        line = raw_line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, val = line.split("=", 1)
        key = key.strip()
        val = val.strip()
        if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
            val = val[1:-1]
        if key:
            loaded[key] = val
            os.environ.setdefault(key, val)
    return loaded


def resolve_service_account_source(
    *,
    env: Optional[Mapping[str, str]] = None,
    env_file: Optional[Path] = Path(".env"),
) -> Tuple[str, Any]:
    """Resolve Firebase Admin credentials from env vars (JSON string or file path).

    Returns ("dict", parsed_json) or ("path", Path). Never logs credential contents.
    """
    if env is None:
        if env_file is not None:
            load_dotenv_file(env_file)
        source_env: Mapping[str, str] = os.environ
    else:
        source_env = env

    raw_json = (source_env.get("FIREBASE_SERVICE_ACCOUNT_JSON") or "").strip()
    if raw_json:
        try:
            parsed = json.loads(raw_json)
        except json.JSONDecodeError as exc:
            raise ValueError("FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.") from exc
        if not isinstance(parsed, dict) or not parsed.get("project_id"):
            raise ValueError("FIREBASE_SERVICE_ACCOUNT_JSON must be a service account JSON object.")
        return "dict", parsed

    raw_path = (source_env.get("FIREBASE_SERVICE_ACCOUNT_PATH") or "").strip()
    if raw_path:
        sa_path = Path(raw_path).expanduser()
        if not sa_path.is_file():
            raise FileNotFoundError(
                f"FIREBASE_SERVICE_ACCOUNT_PATH does not point to an existing file: {sa_path}"
            )
        return "path", sa_path

    raise RuntimeError(
        "Missing Firebase credentials: set FIREBASE_SERVICE_ACCOUNT_JSON or FIREBASE_SERVICE_ACCOUNT_PATH."
    )


def init_firestore_client(
    *,
    env_file: Optional[Path] = Path(".env"),
    app_name: str = DEFAULT_APP_NAME,
) -> Tuple[Any, str]:
    """Initialize Firebase Admin SDK (idempotently) and return (firestore_client, project_id)."""
    import firebase_admin
    from firebase_admin import credentials, firestore

    try:
        app = firebase_admin.get_app(app_name)
    except ValueError:
        kind, payload = resolve_service_account_source(env_file=env_file)
        cred = credentials.Certificate(payload if kind == "dict" else str(payload))
        app = firebase_admin.initialize_app(cred, name=app_name)

    db = firestore.client(app=app)
    return db, str(app.project_id)


def health_check(db: Any, project_id: str) -> Dict[str, Any]:
    """Perform a read-only Firestore connectivity check listing top-level collection IDs."""
    collection_ids = sorted(str(col.id) for col in db.collections())
    return {
        "ok": True,
        "project_id": project_id,
        "collections": collection_ids,
    }


def inspect_counts(db: Any, project_id: str) -> Dict[str, Any]:
    """Read-only document count inspection across the 5 standard collections (no PII returned)."""
    counts: Dict[str, int] = {}
    for col_name in COLLECTIONS:
        counts[col_name] = sum(1 for _ in db.collection(col_name).stream())
    return {
        "ok": True,
        "project_id": project_id,
        "counts": counts,
    }


def upsert_event(
    db: Any,
    event_id: str,
    event_data: Mapping[str, Any],
    *,
    merge: bool = True,
) -> Dict[str, Any]:
    """Write or update `events/{eventId}` ensuring `lock_at` is stored as a UTC Timestamp."""
    _validate_doc_id(event_id, "event_id")
    doc = dict(event_data)
    doc["event_id"] = event_id
    if "lock_at" in doc and doc["lock_at"] is not None:
        doc["lock_at"] = parse_utc_timestamp(doc["lock_at"])
    doc["updated_at"] = utc_now()
    db.collection("events").document(event_id).set(doc, merge=merge)
    return doc


def fetch_events(
    db: Any,
    *,
    split: Optional[str] = None,
) -> Dict[str, Dict[str, Any]]:
    """Fetch all documents from `events/*`, optionally filtered by `split`."""
    ref = db.collection("events")
    docs = ref.where("split", "==", split).stream() if split else ref.stream()
    out: Dict[str, Dict[str, Any]] = {}
    for snap in docs:
        data = snap.to_dict() or {}
        data.setdefault("event_id", snap.id)
        out[str(snap.id)] = data
    return out


def fetch_entries(
    db: Any,
    *,
    event_id: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Fetch documents from `entries/*`, optionally filtered by `event_id`."""
    ref = db.collection("entries")
    docs = ref.where("event_id", "==", event_id).stream() if event_id else ref.stream()
    out: List[Dict[str, Any]] = []
    for snap in docs:
        data = snap.to_dict() or {}
        data["_doc_id"] = str(snap.id)
        out.append(data)
    return out


def fetch_managers(db: Any) -> Dict[str, Dict[str, Any]]:
    """Fetch `managers/*` profiles, defensively stripping any accidental `email` field."""
    out: Dict[str, Dict[str, Any]] = {}
    for snap in db.collection("managers").stream():
        data = dict(snap.to_dict() or {})
        data.pop("email", None)
        out[str(snap.id)] = data
    return out


def fetch_leagues(db: Any) -> Dict[str, Dict[str, Any]]:
    """Fetch all private leagues keyed by 6-char invite code."""
    out: Dict[str, Dict[str, Any]] = {}
    for snap in db.collection("leagues").stream():
        out[str(snap.id)] = dict(snap.to_dict() or {})
    return out


def publish_compiled(
    db: Any,
    split_id: str,
    payload: Mapping[str, Any],
) -> Dict[str, Any]:
    """Write split metadata to `compiled/{splitId}` and private per-league docs to `compiled/{splitId}/leagues/{inviteCode}`."""
    _validate_doc_id(split_id, "split_id")
    now = utc_now()
    doc = dict(payload)
    leagues_map = doc.pop("leagues", None)
    doc["split_id"] = split_id
    doc["updated_at"] = now

    split_ref = db.collection("compiled").document(split_id)
    if isinstance(leagues_map, Mapping):
        doc["league_count"] = len(leagues_map)
        doc["per_league_subcollection"] = True
        split_ref.set(doc)

        leagues_col = split_ref.collection("leagues")
        written_codes = set()
        for invite_code, lg_payload in leagues_map.items():
            code_str = str(invite_code)
            _validate_doc_id(code_str, "invite_code")
            lg_doc = dict(lg_payload) if isinstance(lg_payload, Mapping) else {"data": lg_payload}
            lg_doc["split_id"] = split_id
            lg_doc["invite_code"] = code_str
            lg_doc["updated_at"] = now
            leagues_col.document(code_str).set(lg_doc)
            written_codes.add(code_str)

        # Clean up stale league snapshots that no longer exist
        for existing in list(leagues_col.stream()):
            if str(existing.id) not in written_codes:
                leagues_col.document(str(existing.id)).delete()
    else:
        split_ref.set(doc)

    return doc


def delete_document(db: Any, collection: str, doc_id: str) -> None:
    """Delete a single document by collection and ID."""
    if collection not in COLLECTIONS:
        raise ValueError(f"Unsupported collection: {collection}")
    db.collection(collection).document(doc_id).delete()


def smoke_roundtrip(db: Any, project_id: str) -> Dict[str, Any]:
    """Verify Admin SDK write -> read -> delete on a temporary sentinel document."""
    doc_ref = db.collection("events").document(SMOKE_DOC_ID)
    sentinel = {
        "split": "net_smoke",
        "lock_at": utc_now(),
        "smoke": True,
    }
    try:
        upsert_event(db, SMOKE_DOC_ID, sentinel, merge=False)
        snap = doc_ref.get()
        exists_after_write = bool(snap.exists)
        read_back = snap.to_dict() if snap.exists else None
    finally:
        doc_ref.delete()

    snap_after_delete = doc_ref.get()
    return {
        "ok": bool(exists_after_write and not snap_after_delete.exists),
        "project_id": project_id,
        "wrote_and_read": exists_after_write,
        "cleaned_up": not bool(snap_after_delete.exists),
        "lock_at_is_datetime": isinstance((read_back or {}).get("lock_at"), datetime),
    }


def main(argv: Optional[List[str]] = None) -> int:
    parser = argparse.ArgumentParser(
        description="Kartičky Fantasy Firebase Admin / Firestore netcode CLI."
    )
    group = parser.add_mutually_exclusive_group(required=True)
    group.add_argument(
        "--check",
        action="store_true",
        help="Run a read-only Firestore connectivity check (project_id + collections).",
    )
    group.add_argument(
        "--inspect",
        action="store_true",
        help="Run a read-only document count summary across Fantasy collections.",
    )
    group.add_argument(
        "--smoke-roundtrip",
        action="store_true",
        help="Write, read back, and delete a temporary Admin SDK sentinel in events/net_smoke_sentinel.",
    )
    args = parser.parse_args(argv)

    db, project_id = init_firestore_client()
    if args.check:
        result = health_check(db, project_id)
    elif args.inspect:
        result = inspect_counts(db, project_id)
    else:
        result = smoke_roundtrip(db, project_id)

    print(json.dumps(result, indent=2, default=str))
    return 0 if result.get("ok") else 1


if __name__ == "__main__":
    sys.exit(main())
