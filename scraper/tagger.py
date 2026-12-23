"""Structured 14-topic motion tagger using google-genai Interactions API and Pydantic."""

from __future__ import annotations

import json
import logging
import os
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable, Dict, Iterable, List, Literal, Optional, Sequence, Tuple

from pydantic import BaseModel, field_validator, model_validator

from scraper.models import MotionRecord
from scraper.motions import load_motion_tags_cache, save_motion_tags_cache

logger = logging.getLogger(__name__)

DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite"
DEFAULT_BATCH_SIZE = 30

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


class MotionTagBatchResponse(BaseModel):
    """Batch response envelope validated via model_validate_json()."""

    tags: List[MotionTagItem]


SYSTEM_INSTRUCTION = """You are an expert parliamentary debate motion classifier.
Classify each debate motion (in English or Czech, using the infoslide when provided) ONLY by its substantive TOPIC DOMAIN into the exact 14-topic closed taxonomy below.

ALLOWED TOPICS (exact strings only):
1. Economics
2. International Relations & Military
3. Politics
4. Law & Criminal Justice
5. Science & Technology
6. Health & Bioethics
7. Environment
8. Social Justice & Identity
9. Education & Academia
10. Philosophy & Religion
11. Culture & Relationships
12. Media & Arts
13. Sports
14. Other

STRICT RULES:
- NEVER classify by debate format or motion mechanic. Forbidden concepts/labels: Proposal, Policy, Value, Actor, Regret, THW, THBT, THS, Prepared, Impromptu.
- Output exactly 1 primary_topic (required) and up to 1 secondary_topic (null unless a second domain is genuinely central to the debate; must NEVER equal primary_topic).
- Output confidence between 0.0 and 1.0.
- Preserve each item's exact motion_hash verbatim.
- Classify both Czech and English motions into the same English taxonomy.

OVERLAP DISAMBIGUATION:
- Social Justice & Identity (gender equality/feminism, racial/ethnic/Indigenous/disability/LGBTQ+ rights, systemic inequality, activism, class) vs. Culture & Relationships (traditions, national identity, heritage, everyday norms, family, marriage, dating, romance, personal sexuality).
- Media & Arts (journalism, social media, advertising, entertainment industry, film, music, literature, fine art, museums, censorship) vs. Culture & Relationships (customs, heritage, norms, interpersonal/romantic life).
- Health & Bioethics (healthcare systems, pandemics, abortion, euthanasia, organ markets, pharma, mental health) vs. Philosophy & Religion (abstract ethics, morality, faith, secularism, organized religion).
- International Relations & Military (diplomacy, treaties, sanctions, NATO, warfare, defense, conscription, weapons) vs. Politics (domestic elections, parties, democracy, public institutions).
- Other: use ONLY when a motion genuinely fits none of the 13 substantive buckets (e.g. pure fantasy/fictional RPG dilemmas with no real-world domain).

FEW-SHOT EXAMPLES:
- Motion: "This House Supports Kenya's Special Economic Zones"
  -> primary_topic: "Economics", secondary_topic: null, confidence: 0.96
- Motion: "Za nenásilné trestné činy by stát neměl udělovat tresty odnětí svobody"
  -> primary_topic: "Law & Criminal Justice", secondary_topic: null, confidence: 0.98
- Motion: "This House Believes That it is in the interest of AI companies to abandon sycophancy as a design strategy"
  -> primary_topic: "Science & Technology", secondary_topic: "Economics", confidence: 0.93
- Motion: "Evropské demokratické politické strany by měly odmítnout spolupráci s extremistickými a antisystémovými stranami"
  -> primary_topic: "Politics", secondary_topic: null, confidence: 0.97
- Motion: "This house supports the increasing use of private military companies in global conflict zones"
  -> primary_topic: "International Relations & Military", secondary_topic: null, confidence: 0.97
- Motion: "This House Believes That Western progressives adopting cultural relativism on feminist issues has done more harm than good"
  -> primary_topic: "Social Justice & Identity", secondary_topic: "Culture & Relationships", confidence: 0.92
- Motion: "Úbytek počtu dlouhodobých romantických vztahů v západním světě přináší více škody než užitku"
  -> primary_topic: "Culture & Relationships", secondary_topic: null, confidence: 0.95
- Motion: "The culture of biohacking brings more harm than good"
  -> primary_topic: "Health & Bioethics", secondary_topic: "Science & Technology", confidence: 0.91
- Motion: "Czech public universities should start charging tuition fees"
  -> primary_topic: "Education & Academia", secondary_topic: "Economics", confidence: 0.96
- Motion: "This House Regrets the predominant belief that suffering builds character"
  -> primary_topic: "Philosophy & Religion", secondary_topic: "Culture & Relationships", confidence: 0.89
- Motion: "Přístup na sociální sítě by měly mít pouze osoby starší 18 let."
  -> primary_topic: "Media & Arts", secondary_topic: "Law & Criminal Justice", confidence: 0.90
- Motion: "This House Would allow fans to veto player personnel decisions of sports clubs"
  -> primary_topic: "Sports", secondary_topic: null, confidence: 0.98
"""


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


def build_batch_prompt(batch: Sequence[MotionRecord]) -> str:
    """Serialize a batch of motions (with infoslides when present) into a compact JSON input."""
    payload = []
    for m in batch:
        item: Dict[str, str] = {
            "motion_hash": m.motion_hash,
            "motion_text": m.motion_text,
        }
        if m.infoslide:
            item["infoslide"] = m.infoslide
        payload.append(item)
    return (
        "Classify every motion below into the 14-topic taxonomy. "
        "Return a JSON object with a 'tags' array containing one entry per motion_hash.\n\n"
        + json.dumps(payload, ensure_ascii=False, indent=2)
    )


def _is_rate_limit_or_transient_error(exc: Exception) -> bool:
    status = getattr(exc, "status_code", None) or getattr(exc, "code", None)
    if status in (429, 500, 502, 503, 504):
        return True
    msg = str(exc).lower()
    return any(tok in msg for tok in ("429", "rate limit", "resource_exhausted", "temporarily unavailable", "503", "504"))


def _call_gemini_interactions_batch(
    client: Any,
    *,
    model: str,
    batch: Sequence[MotionRecord],
    max_retries: int = 4,
    sleep_fn: Callable[[float], None] = time.sleep,
) -> MotionTagBatchResponse:
    """Invoke client.interactions.create with MINIMAL thinking and strict Pydantic JSON schema."""
    prompt = build_batch_prompt(batch)
    schema = MotionTagBatchResponse.model_json_schema()

    last_exc: Optional[Exception] = None
    for attempt in range(max_retries + 1):
        try:
            interaction = client.interactions.create(
                model=model,
                system_instruction=SYSTEM_INSTRUCTION,
                input=prompt,
                generation_config={"thinking_level": "minimal"},
                response_format={
                    "type": "text",
                    "mime_type": "application/json",
                    "schema": schema,
                },
            )
            raw_json = interaction.output_text
            if not raw_json:
                raise ValueError("Empty output_text returned by Gemini Interactions API.")
            return MotionTagBatchResponse.model_validate_json(raw_json)
        except Exception as exc:
            last_exc = exc
            if attempt < max_retries and _is_rate_limit_or_transient_error(exc):
                backoff = 2.0 * (2**attempt)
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


def tag_motions(
    motions: Iterable[MotionRecord],
    cache_path: Path = Path("data/motion_tags.json"),
    *,
    force_retag: bool = False,
    batch_size: int = DEFAULT_BATCH_SIZE,
    env_path: Path = Path(".env"),
    client: Any = None,
    model: Optional[str] = None,
    sleep_fn: Callable[[float], None] = time.sleep,
    persist_cache: bool = True,
    status_out: Optional[Dict[str, Any]] = None,
) -> Dict[str, Dict[str, Any]]:
    """Tag all untagged motions via Gemini Interactions API, updating data/motion_tags.json per batch.

    Never re-calls the LLM for already-cached motion_hash entries unless force_retag=True.
    When persist_cache=False (e.g., --dry-run), never writes to cache_path on disk.
    """
    cache = load_motion_tags_cache(cache_path)

    by_hash: Dict[str, MotionRecord] = {}
    for m in motions:
        if m.motion_hash not in by_hash:
            by_hash[m.motion_hash] = m

    to_tag = [
        by_hash[h]
        for h in sorted(by_hash)
        if force_retag or h not in cache
    ]

    if not to_tag:
        if status_out is not None:
            status_out["status"] = "all_cached"
            status_out["untagged_remaining"] = 0
        logger.info(
            "All %d motions are already cached in %s — skipping LLM calls.",
            len(by_hash),
            cache_path,
        )
        return cache

    api_key, resolved_model = get_gemini_config(env_path)
    active_model = model or resolved_model

    if client is None:
        if not api_key:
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

        client = genai.Client(api_key=api_key)

    logger.info(
        "Tagging %d untagged motions (%d already cached) with model '%s' in batches of %d...",
        len(to_tag),
        len(by_hash) - len(to_tag),
        active_model,
        batch_size,
    )

    total_batches = (len(to_tag) + batch_size - 1) // batch_size
    rate_limited = False
    for b_idx in range(total_batches):
        chunk = to_tag[b_idx * batch_size : (b_idx + 1) * batch_size]
        chunk_map = {m.motion_hash: m for m in chunk}
        logger.info("  Tagging batch %d/%d (%d motions)...", b_idx + 1, total_batches, len(chunk))

        try:
            response = _call_gemini_interactions_batch(
                client,
                model=active_model,
                batch=chunk,
                sleep_fn=sleep_fn,
            )
        except Exception as exc:
            if _is_rate_limit_or_transient_error(exc):
                rate_limited = True
                logger.warning(
                    "Gemini API rate-limit/quota exhausted on batch %d/%d (%s) — "
                    "saving progress (%d total cached tags) and stopping tagging cleanly.",
                    b_idx + 1,
                    total_batches,
                    type(exc).__name__,
                    len(cache),
                )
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
                "tagged_at": now_iso,
            }
            matched_in_batch += 1

        # Persist progress after every batch (skipped during --dry-run)
        if persist_cache:
            save_motion_tags_cache(cache_path, cache)
        logger.info("  Saved batch %d/%d (%d/%d tagged).", b_idx + 1, total_batches, matched_in_batch, len(chunk))

    if status_out is not None:
        remaining = sum(1 for h in by_hash if h not in cache)
        status_out["status"] = "partial_rate_limited_429" if rate_limited else "ok"
        status_out["untagged_remaining"] = remaining

    return cache


def import_motion_tags(
    import_path: Path,
    cache_path: Path = Path("data/motion_tags.json"),
    motions_by_hash: Optional[Dict[str, MotionRecord]] = None,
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

    save_motion_tags_cache(cache_path, cache)
    logger.info("Imported and validated %d motion tags into %s.", imported, cache_path)
    return cache
