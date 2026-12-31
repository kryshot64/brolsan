"""Structured 14-topic motion tagger using google-genai Interactions API and Pydantic."""

from __future__ import annotations

import argparse
import hashlib
import json
import logging
import os
import random
import sys
import time
from collections import defaultdict
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Literal, Mapping, Optional, Sequence, Tuple

from pydantic import BaseModel, field_validator, model_validator

from scraper.models import MotionRecord
from scraper.motions import load_motion_tags_cache, save_motion_tags_cache

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-3.8-flash"
DEFAULT_THINKING_LEVEL = "low"
VALID_THINKING_LEVELS: Tuple[str, ...] = ("minimal", "low", "medium", "high")
DEFAULT_SERVICE_TIER = "flex"
VALID_SERVICE_TIERS: Tuple[str, ...] = ("flex", "standard", "priority")
DEFAULT_FLEX_TIMEOUT = 600.0
DEFAULT_BATCH_POLL_INTERVAL = 15.0
DEFAULT_BATCH_POLL_TIMEOUT = 900.0
_BATCH_TERMINAL_STATES = frozenset(
    {
        "JOB_STATE_SUCCEEDED",
        "JOB_STATE_PARTIALLY_SUCCEEDED",
        "JOB_STATE_FAILED",
        "JOB_STATE_CANCELLED",
        "JOB_STATE_EXPIRED",
    }
)
DEFAULT_BATCH_SIZE = 12
DEFAULT_INTER_BATCH_DELAY = 6.5
MAX_INFOSLIDE_CHARS = 1500

DEFAULT_PROMPT_PATH = Path(__file__).resolve().parent / "motion_tagger_prompt.md"
DEFAULT_OVERRIDES_PATH = Path(__file__).resolve().parent / "motion_tag_overrides.json"

TOPIC_LABELS: Tuple[str, ...] = (
    "Economics",
    "International Relations & Military",
    "Politics",
    "Law & Criminal Justice",
    "Science & Technology",
    "Health & Bioethics",
    "Environment",
    "Social Justice & Identity",
    "Education & Academia",
    "Philosophy & Religion",
    "Culture & Relationships",
    "Media & Arts",
    "Sports",
    "Other",
)

TopicLabel = Literal[
    "Economics",
    "International Relations & Military",
    "Politics",
    "Law & Criminal Justice",
    "Science & Technology",
    "Health & Bioethics",
    "Environment",
    "Social Justice & Identity",
    "Education & Academia",
    "Philosophy & Religion",
    "Culture & Relationships",
    "Media & Arts",
    "Sports",
    "Other",
]


class MotionTagItem(BaseModel):
    """Flat, validated structured tag for one debate motion."""

    motion_hash: str
    primary_topic: TopicLabel
    secondary_topic: Optional[TopicLabel] = None
    confidence: float

    @field_validator("confidence")
    @classmethod
    def validate_confidence_bounds(cls, v: float) -> float:
        if not (0.0 <= v <= 1.0):
            raise ValueError(f"confidence must be within [0.0, 1.0], got {v}")
        return float(v)

    @model_validator(mode="after")
    def validate_secondary_differs_from_primary(self) -> "MotionTagItem":
        if self.secondary_topic is not None and self.secondary_topic == self.primary_topic:
            raise ValueError(
                f"secondary_topic ({self.secondary_topic!r}) must differ from primary_topic"
            )
        return self


class MotionTagDebugItem(MotionTagItem):
    """Extended sample dry-run item including an optional brief debug rationale."""

    reason: Optional[str] = None


class MotionTagOverride(BaseModel):
    """Validated manual topic override pin from scraper/motion_tag_overrides.json."""

    primary_topic: TopicLabel
    secondary_topic: Optional[TopicLabel] = None
    note: Optional[str] = None

    @model_validator(mode="after")
    def validate_secondary_differs_from_primary(self) -> "MotionTagOverride":
        if self.secondary_topic is not None and self.secondary_topic == self.primary_topic:
            raise ValueError(
                f"override secondary_topic ({self.secondary_topic!r}) must differ from primary_topic"
            )
        return self


class MotionTagBatchResponse(BaseModel):
    """Batch response envelope validated via model_validate_json()."""

    tags: List[MotionTagItem]


class MotionTagDebugBatchResponse(BaseModel):
    """Batch response envelope for --retag-sample dry runs with brief debug reasons."""

    tags: List[MotionTagDebugItem]


class _WireMotionTagItem(BaseModel):
    """Compact wire schema sent to/from Gemini using short integer IDs instead of 64-char SHA-256 hashes."""

    id: int
    primary_topic: TopicLabel
    secondary_topic: Optional[TopicLabel] = None
    confidence: float

    @field_validator("confidence")
    @classmethod
    def validate_confidence_bounds(cls, v: float) -> float:
        if not (0.0 <= v <= 1.0):
            raise ValueError(f"confidence must be within [0.0, 1.0], got {v}")
        return float(v)

    @model_validator(mode="after")
    def validate_secondary_differs_from_primary(self) -> "_WireMotionTagItem":
        if self.secondary_topic is not None and self.secondary_topic == self.primary_topic:
            raise ValueError(
                f"secondary_topic ({self.secondary_topic!r}) must differ from primary_topic"
            )
        return self


class _WireMotionTagDebugItem(_WireMotionTagItem):
    """Compact wire item with optional brief debug rationale for --retag-sample."""

    reason: Optional[str] = None


class _WireMotionTagBatchResponse(BaseModel):
    """Compact wire batch response envelope using integer IDs."""

    tags: List[_WireMotionTagItem]


class _WireMotionTagDebugBatchResponse(BaseModel):
    """Compact wire debug batch response envelope using integer IDs."""

    tags: List[_WireMotionTagDebugItem]


def load_system_instruction(prompt_path: Optional[Path] = None) -> str:
    """Load the motion tagger system prompt from scraper/motion_tagger_prompt.md at runtime."""
    target = Path(prompt_path) if prompt_path is not None else DEFAULT_PROMPT_PATH
    if not target.is_file():
        raise FileNotFoundError(f"Motion tagger prompt file not found: {target}")
    text = target.read_text(encoding="utf-8").strip()
    if not text:
        raise ValueError(f"Motion tagger prompt file is empty: {target}")
    return text


def compute_prompt_hash(prompt_text: str) -> str:
    """Return a short deterministic SHA-256 fingerprint of the active system prompt."""
    return hashlib.sha256(prompt_text.encode("utf-8")).hexdigest()[:16]


def _entry_matches_run_signature(
    entry: Optional[Mapping[str, Any]],
    *,
    model: str,
    thinking_level: str,
    prompt_hash: str,
) -> bool:
    if not isinstance(entry, Mapping):
        return False
    return (
        entry.get("model") == model
        and entry.get("thinking_level") == thinking_level
        and entry.get("prompt_hash") == prompt_hash
    )


# Expose loaded prompt for any callers inspecting module-level SYSTEM_INSTRUCTION
SYSTEM_INSTRUCTION: str = (
    load_system_instruction(DEFAULT_PROMPT_PATH) if DEFAULT_PROMPT_PATH.is_file() else ""
)


def load_dotenv_file(env_path: Path = Path(".env")) -> None:
    """Safely load KEY=VALUE pairs from a local .env file into os.environ without overwriting.

    Never prints or logs secret values.
    """
    if not env_path.is_file():
        return
    try:
        for raw_line in env_path.read_text(encoding="utf-8").splitlines():
            line = raw_line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export ") :].strip()
            key, _, val = line.partition("=")
            key = key.strip()
            val = val.strip()
            if not key:
                continue
            if len(val) >= 2 and val[0] == val[-1] and val[0] in ("'", '"'):
                val = val[1:-1]
            if key not in os.environ:
                os.environ[key] = val
    except OSError as exc:
        logger.warning("Could not read %s: %s", env_path, exc)


def get_gemini_config(env_path: Path = Path(".env")) -> Tuple[Optional[str], str]:
    """Return (api_key, model_name) from environment (loading .env if present).

    Treats empty or whitespace-only GEMINI_API_KEY identically to unset (None).
    """
    load_dotenv_file(env_path)
    raw_key = os.environ.get("GEMINI_API_KEY")
    api_key = raw_key.strip() if isinstance(raw_key, str) and raw_key.strip() else None
    raw_model = os.environ.get("GEMINI_MODEL")
    model = raw_model.strip() if isinstance(raw_model, str) and raw_model.strip() else DEFAULT_GEMINI_MODEL
    return api_key, model


def get_gemini_thinking_level(env_path: Path = Path(".env")) -> str:
    """Return validated thinking_level from GEMINI_THINKING_LEVEL (default: 'low')."""
    load_dotenv_file(env_path)
    raw_level = os.environ.get("GEMINI_THINKING_LEVEL")
    if isinstance(raw_level, str) and raw_level.strip():
        level = raw_level.strip().lower()
        if level not in VALID_THINKING_LEVELS:
            raise ValueError(
                f"Invalid GEMINI_THINKING_LEVEL={level!r}; expected one of {', '.join(VALID_THINKING_LEVELS)}"
            )
        return level
    return DEFAULT_THINKING_LEVEL


def get_gemini_service_tier(env_path: Path = Path(".env")) -> str:
    """Return validated service_tier from GEMINI_SERVICE_TIER (default: 'flex' for 50% off)."""
    load_dotenv_file(env_path)
    raw_tier = os.environ.get("GEMINI_SERVICE_TIER")
    if isinstance(raw_tier, str) and raw_tier.strip():
        tier = raw_tier.strip().lower()
        if tier not in VALID_SERVICE_TIERS:
            raise ValueError(
                f"Invalid GEMINI_SERVICE_TIER={tier!r}; expected one of {', '.join(VALID_SERVICE_TIERS)}"
            )
        return tier
    return DEFAULT_SERVICE_TIER


def get_inter_batch_delay(env_path: Path = Path(".env")) -> float:
    """Return inter-batch delay in seconds from GEMINI_BATCH_DELAY (default: 6.5s for ~10 RPM pacing)."""
    load_dotenv_file(env_path)
    raw_delay = os.environ.get("GEMINI_BATCH_DELAY")
    if isinstance(raw_delay, str) and raw_delay.strip():
        val = float(raw_delay.strip())
        if val < 0.0:
            raise ValueError(f"GEMINI_BATCH_DELAY must be >= 0, got {val}")
        return val
    return DEFAULT_INTER_BATCH_DELAY


def load_motion_tag_overrides(
    overrides_path: Optional[Path] = None,
    *,
    create_if_missing: bool = False,
) -> Dict[str, MotionTagOverride]:
    """Load and Pydantic-validate manual motion tag pins from scraper/motion_tag_overrides.json."""
    target = Path(overrides_path) if overrides_path is not None else DEFAULT_OVERRIDES_PATH
    if not target.is_file():
        if create_if_missing:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text("{}\n", encoding="utf-8")
        return {}

    raw = json.loads(target.read_text(encoding="utf-8"))
    if not isinstance(raw, dict):
        raise ValueError(f"Overrides file {target} must contain a JSON object mapping motion_hash -> tag object.")

    validated: Dict[str, MotionTagOverride] = {}
    for motion_hash, entry in raw.items():
        key = str(motion_hash).strip()
        if not key or key.startswith("_"):
            continue
        validated[key] = MotionTagOverride.model_validate(entry)
    return validated


def apply_motion_tag_overrides(
    cache: Dict[str, Dict[str, Any]],
    overrides: Mapping[str, MotionTagOverride],
    motions_by_hash: Optional[Mapping[str, MotionRecord]] = None,
) -> int:
    """Overlay validated manual pins onto cache deterministically; return count applied."""
    if not overrides:
        return 0
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    applied = 0
    for m_hash, pin in overrides.items():
        existing = cache.get(m_hash) or {}
        m_rec = (motions_by_hash or {}).get(m_hash)
        motion_text = (m_rec.motion_text if m_rec and m_rec.motion_text else str(existing.get("motion_text", "")))
        infoslide = (m_rec.infoslide if m_rec and m_rec.infoslide else str(existing.get("infoslide", "")))
        cache[m_hash] = {
            "motion_hash": m_hash,
            "motion_text": motion_text,
            "infoslide": infoslide,
            "primary_topic": pin.primary_topic,
            "secondary_topic": pin.secondary_topic,
            "confidence": 1.0,
            "model": "manual-override",
            "tagged_at": str(existing.get("tagged_at") or now_iso)
            if existing.get("model") == "manual-override"
            and existing.get("primary_topic") == pin.primary_topic
            and existing.get("secondary_topic") == pin.secondary_topic
            else now_iso,
        }
        applied += 1
    return applied


def truncate_infoslide(infoslide: str, max_chars: int = MAX_INFOSLIDE_CHARS) -> str:
    """Trim whitespace and sensibly truncate huge infoslides for the LLM tagging prompt."""
    clean = str(infoslide or "").strip()
    if not clean or len(clean) <= max_chars:
        return clean
    suffix = " ... [truncated]"
    keep = max(1, max_chars - len(suffix))
    return clean[:keep].rstrip() + suffix


def build_batch_prompt(
    batch: Sequence[MotionRecord],
    *,
    include_reason: bool = False,
    max_infoslide_chars: int = MAX_INFOSLIDE_CHARS,
) -> str:
    """Serialize a batch of motions using compact integer IDs (0..N-1) instead of 64-char hashes."""
    payload = []
    for idx, m in enumerate(batch):
        item: Dict[str, Any] = {
            "id": idx,
            "motion_text": m.motion_text,
        }
        if m.infoslide and m.infoslide.strip():
            item["infoslide"] = truncate_infoslide(m.infoslide, max_chars=max_infoslide_chars)
        payload.append(item)

    extra = (
        " Include a concise 1-sentence 'reason' explaining why the primary (and optional secondary) topic was chosen."
        if include_reason
        else ""
    )
    return (
        "Classify every motion below into the 14-topic taxonomy. "
        "Return a JSON object with a 'tags' array containing one entry per id."
        f"{extra}\n\n"
        + json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    )


def _is_rate_limit_or_transient_error(exc: Exception) -> bool:
    if isinstance(exc, TimeoutError):
        return True
    if isinstance(exc, ValueError):
        return False
    status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if status in (429, 500, 502, 503, 504):
        return True
    msg = str(exc).lower()
    return any(
        tok in msg
        for tok in (
            "429",
            "rate limit",
            "resource_exhausted",
            "temporarily unavailable",
            "service unavailable",
            "overloaded",
            "deadline_exceeded",
            "timed out",
            "timeout",
            "503",
            "504",
        )
    )


def _call_gemini_interactions_batch(
    client: Any,
    *,
    model: str,
    batch: Sequence[MotionRecord],
    thinking_level: str = DEFAULT_THINKING_LEVEL,
    service_tier: str = DEFAULT_SERVICE_TIER,
    system_instruction: Optional[str] = None,
    prompt_path: Optional[Path] = None,
    include_reason: bool = False,
    max_retries: int = 4,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> MotionTagBatchResponse | MotionTagDebugBatchResponse:
    """Invoke client.interactions.create with compact integer IDs, thinking_level, and service_tier."""
    if thinking_level not in VALID_THINKING_LEVELS:
        raise ValueError(
            f"Invalid thinking_level={thinking_level!r}; expected one of {', '.join(VALID_THINKING_LEVELS)}"
        )
    if service_tier not in VALID_SERVICE_TIERS:
        raise ValueError(
            f"Invalid service_tier={service_tier!r}; expected one of {', '.join(VALID_SERVICE_TIERS)}"
        )

    sys_prompt = (
        system_instruction
        if system_instruction is not None
        else load_system_instruction(prompt_path)
    )
    prompt = build_batch_prompt(batch, include_reason=include_reason)
    wire_cls = _WireMotionTagDebugBatchResponse if include_reason else _WireMotionTagBatchResponse
    schema = wire_cls.model_json_schema()

    # Strictly pass thinking_level only — never thinking_budget, temperature, top_p, or top_k
    generation_config = {"thinking_level": thinking_level}
    create_kwargs: Dict[str, Any] = {
        "model": model,
        "system_instruction": sys_prompt,
        "input": prompt,
        "generation_config": generation_config,
        "service_tier": service_tier,
        "response_format": {
            "type": "text",
            "mime_type": "application/json",
            "schema": schema,
        },
    }
    if service_tier == "flex":
        create_kwargs["timeout"] = DEFAULT_FLEX_TIMEOUT

    last_exc: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        try:
            interaction = client.interactions.create(**create_kwargs)
            raw_json = interaction.output_text
            if not raw_json:
                raise ValueError("Empty output_text returned by Gemini Interactions API.")
            wire_resp = wire_cls.model_validate_json(raw_json)
            if include_reason:
                debug_items: List[MotionTagDebugItem] = []
                for w_item in wire_resp.tags:
                    if not (0 <= w_item.id < len(batch)):
                        logger.warning("Ignoring out-of-range motion id returned by model: %s", w_item.id)
                        continue
                    debug_items.append(
                        MotionTagDebugItem(
                            motion_hash=batch[w_item.id].motion_hash,
                            primary_topic=w_item.primary_topic,
                            secondary_topic=w_item.secondary_topic,
                            confidence=w_item.confidence,
                            reason=getattr(w_item, "reason", None),
                        )
                    )
                return MotionTagDebugBatchResponse(tags=debug_items)

            mapped_items: List[MotionTagItem] = []
            for w_item in wire_resp.tags:
                if not (0 <= w_item.id < len(batch)):
                    logger.warning("Ignoring out-of-range motion id returned by model: %s", w_item.id)
                    continue
                mapped_items.append(
                    MotionTagItem(
                        motion_hash=batch[w_item.id].motion_hash,
                        primary_topic=w_item.primary_topic,
                        secondary_topic=w_item.secondary_topic,
                        confidence=w_item.confidence,
                    )
                )
            return MotionTagBatchResponse(tags=mapped_items)
        except Exception as exc:
            last_exc = exc
            if attempt < max_retries and _is_rate_limit_or_transient_error(exc):
                backoff = max(6.0, 2.0 * (2**attempt))
                logger.warning(
                    "Gemini API transient/rate-limit error (attempt %d/%d): %s — backing off %.1fs.",
                    attempt + 1,
                    max_retries + 1,
                    type(exc).__name__,
                    backoff,
                )
                sleep_fn(backoff)
                continue
            raise

    assert last_exc is not None
    raise last_exc


def _extract_batch_job_state(batch_job: Any) -> str:
    state = getattr(batch_job, "state", "")
    if hasattr(state, "value"):
        return str(state.value)
    return str(state or "")


def _extract_inlined_response_text(inlined_resp: Any) -> Optional[str]:
    resp = getattr(inlined_resp, "response", None)
    if resp is None:
        return None
    text = getattr(resp, "text", None)
    if isinstance(text, str) and text.strip():
        return text
    candidates = getattr(resp, "candidates", None) or []
    for cand in candidates:
        content = getattr(cand, "content", None)
        parts = getattr(content, "parts", None) or []
        chunks = [getattr(p, "text", "") for p in parts if isinstance(getattr(p, "text", None), str)]
        joined = "".join(chunks).strip()
        if joined:
            return joined
    return None


def _submit_and_collect_batch_api(
    client: Any,
    *,
    model: str,
    chunks: Sequence[Sequence[MotionRecord]],
    thinking_level: str,
    system_instruction: str,
    prompt_hash: str,
    cache: Dict[str, Dict[str, Any]],
    overrides: Mapping[str, MotionTagOverride],
    by_hash: Mapping[str, MotionRecord],
    cache_path: Path,
    persist_cache: bool,
    poll_interval: float = DEFAULT_BATCH_POLL_INTERVAL,
    poll_timeout: float = DEFAULT_BATCH_POLL_TIMEOUT,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> Tuple[str, Optional[str]]:
    """Submit remaining motion chunks via Gemini Batch API (50% off) when Flex is unavailable.

    Returns (status_code, batch_job_name) where status_code is one of:
      - 'ok_batch_api'
      - 'partial_batch_api'
      - 'submitted_batch_api'
      - 'batch_api_failed'
    """
    schema = _WireMotionTagBatchResponse.model_json_schema()
    inlined_requests: List[Dict[str, Any]] = []
    for chunk in chunks:
        inlined_requests.append(
            {
                "contents": build_batch_prompt(chunk, include_reason=False),
                "config": {
                    "system_instruction": system_instruction,
                    "response_mime_type": "application/json",
                    "response_json_schema": schema,
                    "thinking_config": {"thinking_level": thinking_level.upper()},
                },
            }
        )

    batch_job = client.batches.create(
        model=model,
        src=inlined_requests,
        config={"display_name": f"brolsan-motion-tags-{prompt_hash}"},
    )
    job_name = str(getattr(batch_job, "name", "") or "")
    state = _extract_batch_job_state(batch_job)
    logger.info(
        "Submitted %d motion batch(es) (%d motions) to Gemini Batch API fallback: job=%s (state=%s).",
        len(chunks),
        sum(len(c) for c in chunks),
        job_name or "<unnamed>",
        state or "UNKNOWN",
    )

    elapsed = 0.0
    while state not in _BATCH_TERMINAL_STATES and elapsed < poll_timeout and job_name:
        wait_s = min(poll_interval, max(0.0, poll_timeout - elapsed))
        if wait_s > 0.0:
            sleep_fn(wait_s)
        elapsed += wait_s if wait_s > 0.0 else max(poll_interval, 1.0)
        batch_job = client.batches.get(name=job_name)
        state = _extract_batch_job_state(batch_job)
        logger.info("  Batch API job %s state=%s (elapsed %.0fs).", job_name, state, elapsed)

    if state not in _BATCH_TERMINAL_STATES:
        logger.warning(
            "Batch API job %s is still %s after %.0fs — leaving job queued on Gemini servers.",
            job_name,
            state,
            elapsed,
        )
        return "submitted_batch_api", job_name

    if state not in ("JOB_STATE_SUCCEEDED", "JOB_STATE_PARTIALLY_SUCCEEDED"):
        logger.warning("Batch API job %s ended with non-success state=%s.", job_name, state)
        return "batch_api_failed", job_name

    dest = getattr(batch_job, "dest", None)
    inlined_responses = getattr(dest, "inlined_responses", None) or []
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    total_expected = sum(len(c) for c in chunks)
    total_tagged = 0

    for chunk_idx, (chunk, inlined_resp) in enumerate(zip(chunks, inlined_responses), start=1):
        err = getattr(inlined_resp, "error", None)
        if err:
            logger.warning("Batch API chunk %d/%d returned error: %s", chunk_idx, len(chunks), err)
            continue
        raw_json = _extract_inlined_response_text(inlined_resp)
        if not raw_json:
            logger.warning("Batch API chunk %d/%d returned empty response text.", chunk_idx, len(chunks))
            continue
        try:
            wire_resp = _WireMotionTagBatchResponse.model_validate_json(raw_json)
        except Exception as exc:
            logger.warning("Batch API chunk %d/%d failed schema validation: %s", chunk_idx, len(chunks), exc)
            continue

        for w_item in wire_resp.tags:
            if not (0 <= w_item.id < len(chunk)):
                logger.warning("Ignoring out-of-range Batch API id=%s in chunk %d.", w_item.id, chunk_idx)
                continue
            m_rec = chunk[w_item.id]
            cache[m_rec.motion_hash] = {
                "motion_hash": m_rec.motion_hash,
                "motion_text": m_rec.motion_text,
                "infoslide": m_rec.infoslide,
                "primary_topic": w_item.primary_topic,
                "secondary_topic": w_item.secondary_topic,
                "confidence": round(w_item.confidence, 4),
                "model": model,
                "thinking_level": thinking_level,
                "prompt_hash": prompt_hash,
                "tagged_at": now_iso,
            }
            total_tagged += 1

    apply_motion_tag_overrides(cache, overrides, by_hash)
    if persist_cache and total_tagged > 0:
        save_motion_tags_cache(cache_path, cache)
    logger.info(
        "Batch API job %s complete: %d/%d motions tagged and saved.",
        job_name,
        total_tagged,
        total_expected,
    )
    if total_tagged >= total_expected and state == "JOB_STATE_SUCCEEDED":
        return "ok_batch_api", job_name
    return "partial_batch_api", job_name


def tag_motions(
    motions: Iterable[MotionRecord],
    cache_path: Path = Path("data/motion_tags.json"),
    *,
    force_retag: bool = False,
    resume_retag: bool = True,
    batch_size: int = DEFAULT_BATCH_SIZE,
    env_path: Path = Path(".env"),
    client: Any = None,
    model: Optional[str] = None,
    thinking_level: Optional[str] = None,
    service_tier: Optional[str] = None,
    inter_batch_delay: Optional[float] = None,
    prompt_path: Optional[Path] = None,
    overrides_path: Optional[Path] = None,
    sleep_fn: Callable[[float], None] = time.sleep,
    persist_cache: bool = True,
    status_out: Optional[Dict[str, Any]] = None,
    batch_poll_interval: float = DEFAULT_BATCH_POLL_INTERVAL,
    batch_poll_timeout: float = DEFAULT_BATCH_POLL_TIMEOUT,
) -> Dict[str, Dict[str, Any]]:
    """Tag all untagged motions via Gemini Interactions API, updating data/motion_tags.json per batch.

    - Loads system prompt from scraper/motion_tagger_prompt.md at runtime.
    - Never re-calls the LLM for already-cached motion_hash entries unless force_retag=True.
    - When force_retag=True and resume_retag=True (default), skips motions already tagged with
      the exact current (model, thinking_level, prompt_hash) so interrupted runs resume cleanly
      from the last completed batch without re-paying for completed batches.
    - Never calls the LLM for motions pinned in scraper/motion_tag_overrides.json, and always
      applies validated manual pins deterministically after tagging.
    - Atomically checkpoints data/motion_tags.json after every batch (skipped when persist_cache=False).
    """
    cache = load_motion_tags_cache(cache_path)
    overrides = load_motion_tag_overrides(overrides_path)

    api_key, resolved_model = get_gemini_config(env_path)
    active_model = model or resolved_model
    active_thinking = (
        thinking_level.strip().lower()
        if isinstance(thinking_level, str) and thinking_level.strip()
        else get_gemini_thinking_level(env_path)
    )
    active_service_tier = (
        service_tier.strip().lower()
        if isinstance(service_tier, str) and service_tier.strip()
        else get_gemini_service_tier(env_path)
    )
    active_delay = (
        float(inter_batch_delay)
        if inter_batch_delay is not None
        else get_inter_batch_delay(env_path)
    )

    by_hash: Dict[str, MotionRecord] = {}
    for m in motions:
        if m.motion_hash not in by_hash:
            by_hash[m.motion_hash] = m

    sys_prompt: Optional[str] = None
    prompt_hash: str = ""
    if force_retag:
        sys_prompt = load_system_instruction(prompt_path)
        prompt_hash = compute_prompt_hash(sys_prompt)

    resumed_skipped = 0
    to_tag: List[MotionRecord] = []
    for h in sorted(by_hash):
        if h in overrides:
            continue
        if force_retag:
            if resume_retag and _entry_matches_run_signature(
                cache.get(h),
                model=active_model,
                thinking_level=active_thinking,
                prompt_hash=prompt_hash,
            ):
                resumed_skipped += 1
                continue
            to_tag.append(by_hash[h])
        elif h not in cache:
            to_tag.append(by_hash[h])

    if not to_tag:
        override_applied = apply_motion_tag_overrides(cache, overrides, by_hash)
        if override_applied and persist_cache:
            save_motion_tags_cache(cache_path, cache)
        if status_out is not None:
            status_out["status"] = "all_cached"
            status_out["untagged_remaining"] = 0
            status_out["resumed_skipped"] = resumed_skipped
        logger.info(
            "All %d motions are already cached/overridden in %s (resumed_skipped=%d) — skipping LLM calls.",
            len(by_hash),
            cache_path,
            resumed_skipped,
        )
        return cache

    if client is None:
        if not api_key:
            override_applied = apply_motion_tag_overrides(cache, overrides, by_hash)
            if override_applied and persist_cache:
                save_motion_tags_cache(cache_path, cache)
            if status_out is not None:
                status_out["status"] = "skipped_missing_api_key"
                status_out["untagged_remaining"] = len(to_tag)
            logger.warning(
                "GEMINI_API_KEY is not set in environment or %s; %d untagged motions skipped "
                "(use --export-untagged for offline tagging).",
                env_path,
                len(to_tag),
            )
            return cache
        from google import genai
        from google.genai import types

        # Avoid compounding SDK-level retries with tagger's own backoff loop on shed Flex 503s
        client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                retry_options=types.HttpRetryOptions(attempts=1),
            ),
        )

    if sys_prompt is None:
        sys_prompt = load_system_instruction(prompt_path)
        prompt_hash = compute_prompt_hash(sys_prompt)

    logger.info(
        "Tagging %d motions (%d cached/overridden, %d resumed-already-done) with model '%s' "
        "(thinking_level=%s, service_tier=%s, prompt_hash=%s) in batches of %d...",
        len(to_tag),
        len(by_hash) - len(to_tag),
        resumed_skipped,
        active_model,
        active_thinking,
        active_service_tier,
        prompt_hash,
        batch_size,
    )

    total_batches = (len(to_tag) + batch_size - 1) // batch_size
    rate_limited = False
    batch_api_status: Optional[str] = None
    batch_api_job_name: Optional[str] = None
    for b_idx in range(total_batches):
        if b_idx > 0 and active_delay > 0.0:
            sleep_fn(active_delay)

        chunk = to_tag[b_idx * batch_size : (b_idx + 1) * batch_size]
        chunk_map = {m.motion_hash: m for m in chunk}
        logger.info("  Tagging batch %d/%d (%d motions)...", b_idx + 1, total_batches, len(chunk))

        try:
            response = _call_gemini_interactions_batch(
                client,
                model=active_model,
                batch=chunk,
                thinking_level=active_thinking,
                service_tier=active_service_tier,
                system_instruction=sys_prompt,
                sleep_fn=sleep_fn,
            )
        except Exception as exc:
            if _is_rate_limit_or_transient_error(exc):
                if active_service_tier == "flex" and hasattr(client, "batches"):
                    remaining_chunks = [
                        to_tag[idx * batch_size : (idx + 1) * batch_size]
                        for idx in range(b_idx, total_batches)
                    ]
                    logger.warning(
                        "Flex tier unavailable on batch %d/%d (%s) — falling back to Gemini Batch API "
                        "for remaining %d batch(es)...",
                        b_idx + 1,
                        total_batches,
                        type(exc).__name__,
                        len(remaining_chunks),
                    )
                    try:
                        batch_api_status, batch_api_job_name = _submit_and_collect_batch_api(
                            client,
                            model=active_model,
                            chunks=remaining_chunks,
                            thinking_level=active_thinking,
                            system_instruction=sys_prompt,
                            prompt_hash=prompt_hash,
                            cache=cache,
                            overrides=overrides,
                            by_hash=by_hash,
                            cache_path=cache_path,
                            persist_cache=persist_cache,
                            poll_interval=batch_poll_interval,
                            poll_timeout=batch_poll_timeout,
                            sleep_fn=sleep_fn,
                        )
                        if batch_api_status == "batch_api_failed":
                            rate_limited = True
                            apply_motion_tag_overrides(cache, overrides, by_hash)
                            if persist_cache:
                                save_motion_tags_cache(cache_path, cache)
                        break
                    except Exception as batch_exc:
                        logger.warning(
                            "Gemini Batch API fallback also failed (%s: %s) — saving progress cleanly.",
                            type(batch_exc).__name__,
                            batch_exc,
                        )
                rate_limited = True
                logger.warning(
                    "Gemini API rate-limit/quota exhausted on batch %d/%d (%s) — "
                    "saving progress (%d total cached tags) and stopping tagging cleanly.",
                    b_idx + 1,
                    total_batches,
                    type(exc).__name__,
                    len(cache),
                )
                apply_motion_tag_overrides(cache, overrides, by_hash)
                if persist_cache:
                    save_motion_tags_cache(cache_path, cache)
                break
            raise

        now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        matched_in_batch = 0
        for item in response.tags:
            m_rec = chunk_map.get(item.motion_hash)
            if m_rec is None:
                logger.warning("Ignoring unknown motion_hash returned by model: %s", item.motion_hash)
                continue
            cache[item.motion_hash] = {
                "motion_hash": item.motion_hash,
                "motion_text": m_rec.motion_text,
                "infoslide": m_rec.infoslide,
                "primary_topic": item.primary_topic,
                "secondary_topic": item.secondary_topic,
                "confidence": round(item.confidence, 4),
                "model": active_model,
                "thinking_level": active_thinking,
                "prompt_hash": prompt_hash,
                "tagged_at": now_iso,
            }
            matched_in_batch += 1

        # Always overlay overrides deterministically before checkpointing
        apply_motion_tag_overrides(cache, overrides, by_hash)
        if persist_cache:
            save_motion_tags_cache(cache_path, cache)
        logger.info("  Saved batch %d/%d (%d/%d tagged).", b_idx + 1, total_batches, matched_in_batch, len(chunk))

    if status_out is not None:
        remaining = sum(
            1
            for h in by_hash
            if h not in overrides
            and (
                not _entry_matches_run_signature(
                    cache.get(h),
                    model=active_model,
                    thinking_level=active_thinking,
                    prompt_hash=prompt_hash,
                )
                if force_retag
                else h not in cache
            )
        )
        if batch_api_status in ("ok_batch_api", "partial_batch_api", "submitted_batch_api"):
            status_out["status"] = batch_api_status
            if batch_api_job_name:
                status_out["batch_job_name"] = batch_api_job_name
        else:
            status_out["status"] = "partial_rate_limited_429" if rate_limited else "ok"
        status_out["untagged_remaining"] = remaining
        status_out["resumed_skipped"] = resumed_skipped

    return cache


def _resolve_requested_hashes(
    cache: Mapping[str, Mapping[str, Any]],
    requested: Sequence[str],
) -> List[str]:
    """Resolve full 64-char hashes or unique prefixes against cached motion_tags keys."""
    resolved: List[str] = []
    seen: set[str] = set()
    all_keys = sorted(cache.keys())
    for raw in requested:
        tok = str(raw or "").strip().lower()
        if not tok:
            continue
        if tok in cache:
            match = tok
        else:
            matches = [k for k in all_keys if k.startswith(tok)]
            if not matches:
                raise ValueError(f"--sample-hashes token {tok!r} matched no motion in cache.")
            if len(matches) > 1:
                raise ValueError(
                    f"--sample-hashes prefix {tok!r} is ambiguous ({len(matches)} matches); provide more characters."
                )
            match = matches[0]
        if match not in seen:
            seen.add(match)
            resolved.append(match)
    return resolved


def select_sample_motions(
    cache: Mapping[str, Mapping[str, Any]],
    sample_size: int,
    *,
    sample_hashes: Optional[Sequence[str]] = None,
    seed: int = 42,
) -> List[MotionRecord]:
    """Select up to sample_size cached motions: explicit --sample-hashes first, then topic-stratified."""
    if sample_size <= 0:
        return []

    pinned_hashes = _resolve_requested_hashes(cache, sample_hashes or ())
    chosen_hashes: List[str] = list(pinned_hashes[:sample_size])
    chosen_set = set(chosen_hashes)

    remaining_needed = sample_size - len(chosen_hashes)
    if remaining_needed > 0:
        by_topic: Dict[str, List[str]] = defaultdict(list)
        for h in sorted(cache.keys()):
            if h in chosen_set:
                continue
            entry = cache[h]
            if not str(entry.get("motion_text") or "").strip():
                continue
            topic = str(entry.get("primary_topic") or "Other")
            by_topic[topic].append(h)

        rng = random.Random(seed)
        topic_keys = sorted(by_topic.keys())
        for tk in topic_keys:
            rng.shuffle(by_topic[tk])

        # Round-robin across primary topics for balanced stratification
        while remaining_needed > 0 and topic_keys:
            next_topics: List[str] = []
            for tk in topic_keys:
                if remaining_needed <= 0:
                    break
                bucket = by_topic[tk]
                if bucket:
                    chosen_hashes.append(bucket.pop())
                    remaining_needed -= 1
                if bucket:
                    next_topics.append(tk)
            topic_keys = next_topics

    records: List[MotionRecord] = []
    for h in chosen_hashes:
        entry = cache[h]
        records.append(
            MotionRecord(
                motion_hash=h,
                motion_text=str(entry.get("motion_text") or ""),
                infoslide=str(entry.get("infoslide") or ""),
            )
        )
    return records


def retag_sample(
    sample_size: int,
    *,
    cache_path: Path = Path("data/motion_tags.json"),
    sample_hashes: Optional[Sequence[str]] = None,
    seed: int = 42,
    include_reason: bool = True,
    batch_size: int = DEFAULT_BATCH_SIZE,
    env_path: Path = Path(".env"),
    client: Any = None,
    model: Optional[str] = None,
    thinking_level: Optional[str] = None,
    service_tier: Optional[str] = None,
    inter_batch_delay: Optional[float] = None,
    prompt_path: Optional[Path] = None,
    overrides_path: Optional[Path] = None,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> Dict[str, Any]:
    """Strict dry-run A/B retag on N cached motions; NEVER modifies cache_path on disk."""
    cache = load_motion_tags_cache(cache_path)
    overrides = load_motion_tag_overrides(overrides_path)
    selected = select_sample_motions(
        cache,
        sample_size=sample_size,
        sample_hashes=sample_hashes,
        seed=seed,
    )
    if not selected:
        return {
            "model": model or DEFAULT_GEMINI_MODEL,
            "thinking_level": thinking_level or DEFAULT_THINKING_LEVEL,
            "service_tier": service_tier or DEFAULT_SERVICE_TIER,
            "total_sampled": 0,
            "changed_count": 0,
            "changed_pct": 0.0,
            "primary_changed_count": 0,
            "primary_changed_pct": 0.0,
            "old_secondary_count": 0,
            "old_secondary_pct": 0.0,
            "new_secondary_count": 0,
            "new_secondary_pct": 0.0,
            "override_count": 0,
            "diffs": [],
        }

    api_key, resolved_model = get_gemini_config(env_path)
    active_model = model or resolved_model
    active_thinking = (
        thinking_level.strip().lower()
        if isinstance(thinking_level, str) and thinking_level.strip()
        else get_gemini_thinking_level(env_path)
    )
    active_service_tier = (
        service_tier.strip().lower()
        if isinstance(service_tier, str) and service_tier.strip()
        else get_gemini_service_tier(env_path)
    )
    active_delay = (
        float(inter_batch_delay)
        if inter_batch_delay is not None
        else get_inter_batch_delay(env_path)
    )

    to_query = [m for m in selected if m.motion_hash not in overrides]
    llm_results: Dict[str, MotionTagItem | MotionTagDebugItem] = {}

    if to_query:
        if client is None:
            if not api_key:
                raise RuntimeError(
                    "GEMINI_API_KEY is required for --retag-sample (set in environment or .env)."
                )
            from google import genai
            from google.genai import types

            client = genai.Client(
                api_key=api_key,
                http_options=types.HttpOptions(
                    retry_options=types.HttpRetryOptions(attempts=1),
                ),
            )

        sys_prompt = load_system_instruction(prompt_path)
        total_batches = (len(to_query) + batch_size - 1) // batch_size
        for b_idx in range(total_batches):
            if b_idx > 0 and active_delay > 0.0:
                sleep_fn(active_delay)
            chunk = to_query[b_idx * batch_size : (b_idx + 1) * batch_size]
            resp = _call_gemini_interactions_batch(
                client,
                model=active_model,
                batch=chunk,
                thinking_level=active_thinking,
                service_tier=active_service_tier,
                system_instruction=sys_prompt,
                include_reason=include_reason,
                sleep_fn=sleep_fn,
            )
            for item in resp.tags:
                llm_results[item.motion_hash] = item

    diffs: List[Dict[str, Any]] = []
    changed_count = 0
    primary_changed_count = 0
    old_secondary_count = 0
    new_secondary_count = 0
    override_count = 0

    for m in selected:
        old = cache.get(m.motion_hash) or {}
        old_p = old.get("primary_topic")
        old_s = old.get("secondary_topic")
        if old_s:
            old_secondary_count += 1

        if m.motion_hash in overrides:
            pin = overrides[m.motion_hash]
            new_p = pin.primary_topic
            new_s = pin.secondary_topic
            conf = 1.0
            reason = pin.note or "Pinned via motion_tag_overrides.json"
            overridden = True
            override_count += 1
        elif m.motion_hash in llm_results:
            item = llm_results[m.motion_hash]
            new_p = item.primary_topic
            new_s = item.secondary_topic
            conf = round(item.confidence, 4)
            reason = getattr(item, "reason", None)
            overridden = False
        else:
            new_p = old_p
            new_s = old_s
            conf = float(old.get("confidence") or 0.0)
            reason = "Missing from model batch response"
            overridden = False

        if new_s:
            new_secondary_count += 1
        p_changed = new_p != old_p
        s_changed = new_s != old_s
        changed = p_changed or s_changed
        if changed:
            changed_count += 1
        if p_changed:
            primary_changed_count += 1

        diffs.append(
            {
                "motion_hash": m.motion_hash,
                "motion_text": m.motion_text,
                "has_infoslide": bool(m.infoslide and m.infoslide.strip()),
                "old_primary": old_p,
                "old_secondary": old_s,
                "new_primary": new_p,
                "new_secondary": new_s,
                "primary_changed": p_changed,
                "secondary_changed": s_changed,
                "changed": changed,
                "overridden": overridden,
                "confidence": conf,
                "reason": reason,
            }
        )

    total = len(selected)
    return {
        "model": active_model,
        "thinking_level": active_thinking,
        "total_sampled": total,
        "changed_count": changed_count,
        "changed_pct": round((100.0 * changed_count / total), 1) if total else 0.0,
        "primary_changed_count": primary_changed_count,
        "primary_changed_pct": round((100.0 * primary_changed_count / total), 1) if total else 0.0,
        "old_secondary_count": old_secondary_count,
        "old_secondary_pct": round((100.0 * old_secondary_count / total), 1) if total else 0.0,
        "new_secondary_count": new_secondary_count,
        "new_secondary_pct": round((100.0 * new_secondary_count / total), 1) if total else 0.0,
        "override_count": override_count,
        "diffs": diffs,
    }


def format_retag_sample_report(report: Mapping[str, Any]) -> str:
    """Format a readable side-by-side diff and summary table for --retag-sample."""
    lines: List[str] = [
        "",
        f"=== RETAG SAMPLE DRY-RUN ({report['total_sampled']} motions | model={report['model']} | thinking={report['thinking_level']}) ===",
        "(Strict dry-run: data/motion_tags.json was NOT modified.)",
        "",
    ]

    for idx, d in enumerate(report.get("diffs") or (), start=1):
        old_str = f"{d['old_primary']} | {d['old_secondary'] or 'None'}"
        new_str = f"{d['new_primary']} | {d['new_secondary'] or 'None'}"
        if d.get("overridden"):
            tag = "PINNED"
        elif d["primary_changed"]:
            tag = "PRIMARY CHANGED"
        elif d["secondary_changed"]:
            tag = "SECONDARY CHANGED"
        else:
            tag = "SAME"
        info_flag = " [+infoslide]" if d.get("has_infoslide") else ""
        snippet = str(d.get("motion_text") or "").replace("\n", " ")
        if len(snippet) > 105:
            snippet = snippet[:102] + "..."
        lines.append(f"{idx:2d}. [{tag}] {d['motion_hash'][:10]}{info_flag} — {snippet}")
        lines.append(f"    OLD: {old_str}")
        lines.append(f"    NEW: {new_str}  (conf={d['confidence']:.2f})")
        if d.get("reason"):
            lines.append(f"    WHY: {d['reason']}")

    total = report["total_sampled"]
    lines.extend(
        [
            "",
            "--- Summary ---",
            f"  Sampled motions:               {total} (manual pins: {report.get('override_count', 0)})",
            f"  Total changed:                 {report['changed_count']}/{total} ({report['changed_pct']:.1f}%)",
            f"  Primary topic changed:         {report['primary_changed_count']}/{total} ({report['primary_changed_pct']:.1f}%)",
            f"  Secondary non-null (old -> new): {report['old_secondary_count']}/{total} ({report['old_secondary_pct']:.1f}%) -> {report['new_secondary_count']}/{total} ({report['new_secondary_pct']:.1f}%)",
            "=========================================================================",
        ]
    )
    return "\n".join(lines)


def import_motion_tags(
    import_path: Path,
    cache_path: Path = Path("data/motion_tags.json"),
    motions_by_hash: Optional[Dict[str, MotionRecord]] = None,
    *,
    overrides_path: Optional[Path] = None,
) -> Dict[str, Dict[str, Any]]:
    """Validate externally tagged motion JSON through Pydantic and merge into data/motion_tags.json."""
    raw = json.loads(import_path.read_text(encoding="utf-8"))
    items_raw = raw.get("tags", raw) if isinstance(raw, dict) else raw
    if not isinstance(items_raw, list):
        raise ValueError("Imported tags file must be a JSON list or an object with a 'tags' list.")

    cache = load_motion_tags_cache(cache_path)
    now_iso = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    imported = 0
    for entry in items_raw:
        validated = MotionTagItem.model_validate(entry)
        m_rec = (motions_by_hash or {}).get(validated.motion_hash)
        cache[validated.motion_hash] = {
            "motion_hash": validated.motion_hash,
            "motion_text": m_rec.motion_text if m_rec else str(entry.get("motion_text", "")),
            "infoslide": m_rec.infoslide if m_rec else str(entry.get("infoslide", "")),
            "primary_topic": validated.primary_topic,
            "secondary_topic": validated.secondary_topic,
            "confidence": round(validated.confidence, 4),
            "model": str(entry.get("model", "manual-import")),
            "tagged_at": str(entry.get("tagged_at", now_iso)),
        }
        imported += 1

    overrides = load_motion_tag_overrides(overrides_path)
    apply_motion_tag_overrides(cache, overrides, motions_by_hash)

    save_motion_tags_cache(cache_path, cache)
    logger.info("Imported and validated %d motion tags into %s.", imported, cache_path)
    return cache


def build_tagger_arg_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description="Standalone motion tagger CLI (sample A/B dry-run & full cache retag without scraping)."
    )
    parser.add_argument(
        "--cache-path",
        type=Path,
        default=Path("data/motion_tags.json"),
        help="Path to motion_tags.json cache (default: data/motion_tags.json).",
    )
    parser.add_argument(
        "--prompt-path",
        type=Path,
        default=DEFAULT_PROMPT_PATH,
        help=f"Path to system prompt markdown (default: {DEFAULT_PROMPT_PATH.name}).",
    )
    parser.add_argument(
        "--overrides-path",
        type=Path,
        default=DEFAULT_OVERRIDES_PATH,
        help=f"Path to manual overrides JSON (default: {DEFAULT_OVERRIDES_PATH.name}).",
    )
    parser.add_argument(
        "--retag-sample",
        type=int,
        default=None,
        metavar="N",
        help="Strict dry-run: retag N stratified motions and print side-by-side diffs without writing to disk.",
    )
    parser.add_argument(
        "--sample-hashes",
        type=str,
        default=None,
        help="Comma-separated motion hashes (or unique prefixes) to force into --retag-sample.",
    )
    parser.add_argument(
        "--no-reason",
        action="store_true",
        help="Omit per-motion debug rationale during --retag-sample.",
    )
    parser.add_argument(
        "--seed",
        type=int,
        default=42,
        help="Deterministic random seed for stratified --retag-sample selection (default: 42).",
    )
    parser.add_argument(
        "--force-retag",
        action="store_true",
        help="Re-tag all non-overridden motions in motion_tags.json in place (checkpoints after every batch and resumes cleanly if interrupted).",
    )
    parser.add_argument(
        "--no-resume",
        action="store_true",
        help="With --force-retag, re-tag even motions already tagged with the exact current model, thinking_level, and prompt.",
    )
    parser.add_argument(
        "--model",
        type=str,
        default=None,
        help=f"Override Gemini model (default: GEMINI_MODEL env or {DEFAULT_GEMINI_MODEL}).",
    )
    parser.add_argument(
        "--thinking-level",
        type=str,
        default=None,
        choices=VALID_THINKING_LEVELS,
        help=f"Override thinking_level (default: GEMINI_THINKING_LEVEL env or {DEFAULT_THINKING_LEVEL}).",
    )
    parser.add_argument(
        "--service-tier",
        type=str,
        default=None,
        choices=VALID_SERVICE_TIERS,
        help=f"Override service_tier (default: GEMINI_SERVICE_TIER env or {DEFAULT_SERVICE_TIER}).",
    )
    parser.add_argument(
        "--batch-size",
        type=int,
        default=DEFAULT_BATCH_SIZE,
        help=f"Motions per API batch (default: {DEFAULT_BATCH_SIZE}).",
    )
    parser.add_argument(
        "--delay",
        type=float,
        default=None,
        help=f"Inter-batch pacing delay in seconds (default: GEMINI_BATCH_DELAY env or {DEFAULT_INTER_BATCH_DELAY}s).",
    )
    return parser


def main(argv: Optional[List[str]] = None) -> int:
    parser = build_tagger_arg_parser()
    args = parser.parse_args(argv)
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s [%(levelname)s] %(message)s",
        datefmt="%H:%M:%S",
    )

    if args.retag_sample is not None:
        hashes = (
            [h.strip() for h in args.sample_hashes.split(",") if h.strip()]
            if args.sample_hashes
            else None
        )
        report = retag_sample(
            args.retag_sample,
            cache_path=args.cache_path,
            sample_hashes=hashes,
            seed=args.seed,
            include_reason=not args.no_reason,
            batch_size=args.batch_size,
            model=args.model,
            thinking_level=args.thinking_level,
            service_tier=args.service_tier,
            inter_batch_delay=args.delay,
            prompt_path=args.prompt_path,
            overrides_path=args.overrides_path,
        )
        print(format_retag_sample_report(report))
        return 0

    if args.force_retag:
        cache = load_motion_tags_cache(args.cache_path)
        motions = [
            MotionRecord(
                motion_hash=h,
                motion_text=str(entry.get("motion_text") or ""),
                infoslide=str(entry.get("infoslide") or ""),
            )
            for h, entry in sorted(cache.items())
            if str(entry.get("motion_text") or "").strip()
        ]
        status_info: Dict[str, Any] = {}
        tag_motions(
            motions,
            cache_path=args.cache_path,
            force_retag=True,
            resume_retag=not args.no_resume,
            batch_size=args.batch_size,
            model=args.model,
            thinking_level=args.thinking_level,
            service_tier=args.service_tier,
            inter_batch_delay=args.delay,
            prompt_path=args.prompt_path,
            overrides_path=args.overrides_path,
            status_out=status_info,
        )
        logger.info(
            "Force-retag complete: status=%s, remaining=%s, resumed_skipped=%s",
            status_info.get("status", "ok"),
            status_info.get("untagged_remaining", 0),
            status_info.get("resumed_skipped", 0),
        )
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
