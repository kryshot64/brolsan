"""Unit tests for Pydantic 14-topic validation, motion hashing, cache-hit skipping, and export-untagged."""

import json
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest
from pydantic import ValidationError

from scraper.models import MotionRecord
from scraper.motions import (
    compute_motion_hash,
    export_untagged_motions,
    load_motion_tags_cache,
    save_motion_tags_cache,
)
from scraper.tagger import (
    MotionTagBatchResponse,
    MotionTagItem,
    TOPIC_LABELS,
    tag_motions,
)


def test_pydantic_accepts_all_14_canonical_topic_labels():
    assert len(TOPIC_LABELS) == 14
    for label in TOPIC_LABELS:
        item = MotionTagItem(
            motion_hash="abc123",
            primary_topic=label,
            secondary_topic=None,
            confidence=0.9,
        )
        assert item.primary_topic == label


@pytest.mark.parametrize(
    "forbidden_label",
    ["Proposal", "Policy", "Actor", "Value", "Regret", "THW", "THBT", "THS", "Prepared", "Impromptu"],
)
def test_pydantic_rejects_forbidden_mechanic_labels(forbidden_label: str):
    with pytest.raises(ValidationError):
        MotionTagItem(
            motion_hash="abc123",
            primary_topic=forbidden_label,
            secondary_topic=None,
            confidence=0.8,
        )


@pytest.mark.parametrize(
    "deprecated_label",
    [
        "Economy",
        "Tech",
        "Criminal Justice",
        "Military",
        "Feminism",
        "Science/Technology",
        "Education/Academia",
        "Romance/Sexuality",
    ],
)
def test_pydantic_rejects_deprecated_unmerged_labels(deprecated_label: str):
    with pytest.raises(ValidationError):
        MotionTagItem(
            motion_hash="abc123",
            primary_topic=deprecated_label,
            secondary_topic=None,
            confidence=0.85,
        )


def test_pydantic_rejects_secondary_equal_to_primary_and_bad_confidence():
    with pytest.raises(ValidationError):
        MotionTagItem(
            motion_hash="abc123",
            primary_topic="Politics",
            secondary_topic="Politics",
            confidence=0.9,
        )

    with pytest.raises(ValidationError):
        MotionTagItem(
            motion_hash="abc123",
            primary_topic="Politics",
            secondary_topic="Economics",
            confidence=1.5,
        )

    with pytest.raises(ValidationError):
        MotionTagItem(
            motion_hash="abc123",
            primary_topic="Politics",
            secondary_topic=None,
            confidence=-0.1,
        )


def test_motion_hash_is_deterministic_and_normalizes_html_and_case():
    h1 = compute_motion_hash("This House Supports Kenya's SEZs", "<span>Info  Slide</span>")
    h2 = compute_motion_hash("  this house supports kenya's sezs ", "info slide")
    h3 = compute_motion_hash("This House Supports Kenya's SEZs", "")
    assert h1 == h2
    assert h1 != h3
    assert len(h1) == 64


def test_cache_hits_skip_llm_calls_unless_force_retag(tmp_path: Path):
    cache_path = tmp_path / "motion_tags.json"
    m1_hash = compute_motion_hash("THW tax carbon", "")
    m2_hash = compute_motion_hash("THW ban boxing", "")

    save_motion_tags_cache(
        cache_path,
        {
            m1_hash: {
                "motion_hash": m1_hash,
                "motion_text": "THW tax carbon",
                "infoslide": "",
                "primary_topic": "Environment",
                "secondary_topic": "Economics",
                "confidence": 0.95,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-12-23T00:00:00Z",
            }
        },
    )

    m1 = MotionRecord(motion_hash=m1_hash, motion_text="THW tax carbon")
    m2 = MotionRecord(motion_hash=m2_hash, motion_text="THW ban boxing")

    # 1. When all requested motions are cached, LLM client is NEVER called
    mock_client = MagicMock()
    res_cached = tag_motions([m1], cache_path=cache_path, client=mock_client, model="gemini-3.5-flash-lite")
    assert mock_client.interactions.create.call_count == 0
    assert res_cached[m1_hash]["primary_topic"] == "Environment"

    # 2. When m1 (cached) + m2 (uncached) are passed, ONLY m2 is sent to LLM
    batch_json = MotionTagBatchResponse(
        tags=[
            MotionTagItem(
                motion_hash=m2_hash,
                primary_topic="Sports",
                secondary_topic="Health & Bioethics",
                confidence=0.91,
            )
        ]
    ).model_dump_json()
    mock_client.interactions.create.return_value = SimpleNamespace(output_text=batch_json)

    res_updated = tag_motions([m1, m2], cache_path=cache_path, client=mock_client, model="gemini-3.5-flash-lite")
    assert mock_client.interactions.create.call_count == 1
    call_kwargs = mock_client.interactions.create.call_args.kwargs
    assert m2_hash in call_kwargs["input"]
    assert m1_hash not in call_kwargs["input"]
    assert call_kwargs["generation_config"] == {"thinking_level": "minimal"}
    assert "temperature" not in call_kwargs["generation_config"]
    assert res_updated[m2_hash]["primary_topic"] == "Sports"

    # Persisted cleanly on disk
    reloaded = load_motion_tags_cache(cache_path)
    assert set(reloaded.keys()) == {m1_hash, m2_hash}


def test_export_untagged_motions_writes_only_uncached(tmp_path: Path):
    m1_hash = compute_motion_hash("Motion One", "")
    m2_hash = compute_motion_hash("Motion Two", "Some infoslide")
    m1 = MotionRecord(motion_hash=m1_hash, motion_text="Motion One", sources=["greybox"])
    m2 = MotionRecord(motion_hash=m2_hash, motion_text="Motion Two", infoslide="Some infoslide", sources=["tabbycat"])

    cache = {m1_hash: {"motion_hash": m1_hash, "primary_topic": "Politics"}}
    export_path = tmp_path / "untagged.json"
    exported = export_untagged_motions([m1, m2], cache, export_path)

    assert len(exported) == 1
    assert exported[0]["motion_hash"] == m2_hash
    assert exported[0]["infoslide"] == "Some infoslide"
    on_disk = json.loads(export_path.read_text(encoding="utf-8"))
    assert len(on_disk) == 1
