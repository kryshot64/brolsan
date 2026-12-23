"""Motion text normalization, deterministic SHA-256 hashing, and persistent tag cache I/O."""

from __future__ import annotations

import hashlib
import html
import json
import re
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional

from scraper.models import MotionRecord

_HTML_TAG_RE = re.compile(r"<[^>]+>")
_HORIZ_WS_RE = re.compile(r"[ \t]+")
_MULTI_NL_RE = re.compile(r"\n{2,}")


def clean_motion_display_text(text: str) -> str:
    """Strip HTML tags and normalize whitespace while preserving original casing for display."""
    if not text:
        return ""
    cleaned = html.unescape(_HTML_TAG_RE.sub(" ", text))
    cleaned = cleaned.replace("\r\n", "\n").replace("\r", "\n")
    lines = [_HORIZ_WS_RE.sub(" ", line).strip() for line in cleaned.split("\n")]
    joined = "\n".join(line for line in lines if line)
    return _MULTI_NL_RE.sub("\n", joined).strip()


def normalize_motion_field(text: str) -> str:
    """Normalize a motion text or infoslide for deterministic hashing (lowercase, clean whitespace)."""
    return clean_motion_display_text(text).lower()


def compute_motion_hash(motion_text: str, infoslide: str = "") -> str:
    """Compute deterministic SHA-256 hash of normalized lowercase (motion_text + '\\n' + infoslide)."""
    norm_motion = normalize_motion_field(motion_text)
    norm_info = normalize_motion_field(infoslide)
    payload = f"{norm_motion}\n{norm_info}".encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def make_motion_record(
    motion_text: str,
    infoslide: str = "",
    *,
    source: Optional[str] = None,
) -> Optional[MotionRecord]:
    """Build a MotionRecord if motion_text is non-empty after cleaning."""
    clean_text = clean_motion_display_text(motion_text)
    if not clean_text:
        return None
    clean_info = clean_motion_display_text(infoslide)
    m_hash = compute_motion_hash(clean_text, clean_info)
    sources = [source] if source else []
    return MotionRecord(
        motion_hash=m_hash,
        motion_text=clean_text,
        infoslide=clean_info,
        sources=sources,
    )


def load_motion_tags_cache(cache_path: Path) -> Dict[str, Dict[str, Any]]:
    """Load persistent motion tags cache (data/motion_tags.json) keyed by motion_hash."""
    if not cache_path.is_file():
        return {}
    data = json.loads(cache_path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        return {}
    return data


def save_motion_tags_cache(cache_path: Path, cache: Dict[str, Dict[str, Any]]) -> None:
    """Atomically persist motion tags cache to disk with deterministic sorted keys."""
    cache_path.parent.mkdir(parents=True, exist_ok=True)
    tmp_path = cache_path.with_suffix(cache_path.suffix + ".tmp")
    ordered = {k: cache[k] for k in sorted(cache)}
    tmp_path.write_text(
        json.dumps(ordered, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    tmp_path.replace(cache_path)


def export_untagged_motions(
    motions: Iterable[MotionRecord],
    cache: Dict[str, Dict[str, Any]],
    export_path: Path,
    *,
    force_retag: bool = False,
) -> List[Dict[str, Any]]:
    """Export untagged motions to JSON for offline inspection or manual tagging without an API key."""
    untagged: List[Dict[str, Any]] = []
    seen: set[str] = set()
    for m in sorted(motions, key=lambda x: x.motion_hash):
        if m.motion_hash in seen:
            continue
        seen.add(m.motion_hash)
        if not force_retag and m.motion_hash in cache:
            continue
        untagged.append(
            {
                "motion_hash": m.motion_hash,
                "motion_text": m.motion_text,
                "infoslide": m.infoslide,
                "sources": sorted(set(m.sources)),
            }
        )

    export_path.parent.mkdir(parents=True, exist_ok=True)
    export_path.write_text(
        json.dumps(untagged, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )
    return untagged
