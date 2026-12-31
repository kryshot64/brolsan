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
from scraper.stage_pages import stage_pages
from scraper.tagger import (
    DEFAULT_BATCH_SIZE,
    DEFAULT_FLEX_TIMEOUT,
    DEFAULT_GEMINI_MODEL,
    DEFAULT_PROMPT_PATH,
    DEFAULT_SERVICE_TIER,
    DEFAULT_THINKING_LEVEL,
    MAX_INFOSLIDE_CHARS,
    MotionTagBatchResponse,
    MotionTagDebugBatchResponse,
    MotionTagDebugItem,
    MotionTagItem,
    MotionTagOverride,
    TOPIC_LABELS,
    build_batch_prompt,
    format_retag_sample_report,
    get_gemini_config,
    get_gemini_service_tier,
    get_gemini_thinking_level,
    load_motion_tag_overrides,
    load_system_instruction,
    retag_sample,
    tag_motions,
    truncate_infoslide,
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

    # 2. When m1 (cached) + m2 (uncached) are passed, ONLY m2 is sent to LLM (using compact integer id=0, no 64-char hash!)
    batch_json = json.dumps(
        {
            "tags": [
                {
                    "id": 0,
                    "primary_topic": "Sports",
                    "secondary_topic": "Health & Bioethics",
                    "confidence": 0.91,
                }
            ]
        }
    )
    mock_client.interactions.create.return_value = SimpleNamespace(output_text=batch_json)

    res_updated = tag_motions(
        [m1, m2],
        cache_path=cache_path,
        client=mock_client,
        model="gemini-3.8-flash",
        overrides_path=tmp_path / "empty_overrides.json",
        inter_batch_delay=0.0,
    )
    assert mock_client.interactions.create.call_count == 1
    call_kwargs = mock_client.interactions.create.call_args.kwargs
    assert "THW ban boxing" in call_kwargs["input"]
    assert "THW tax carbon" not in call_kwargs["input"]
    assert m2_hash not in call_kwargs["input"]
    assert m1_hash not in call_kwargs["input"]
    assert call_kwargs["generation_config"] == {"thinking_level": "low"}
    assert call_kwargs["service_tier"] == "flex"
    assert call_kwargs["timeout"] == DEFAULT_FLEX_TIMEOUT
    for forbidden_param in ("thinking_budget", "temperature", "top_p", "top_k"):
        assert forbidden_param not in call_kwargs["generation_config"]
    assert res_updated[m2_hash]["primary_topic"] == "Sports"
    assert res_updated[m1_hash]["primary_topic"] == "Environment"
    assert res_updated[m1_hash]["model"] == "gemini-3.5-flash-lite"  # existing cached entry untouched!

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


def test_external_prompt_loaded_at_runtime_and_passed_to_api(tmp_path: Path):
    # Default repo prompt file exists and loads cleanly
    default_prompt = load_system_instruction(DEFAULT_PROMPT_PATH)
    assert "Economics" in default_prompt
    assert "secondary_topic" in default_prompt

    # Custom prompt path is read dynamically at call time
    custom_prompt_path = tmp_path / "custom_prompt.md"
    custom_prompt_path.write_text("CUSTOM RUNTIME PROMPT MARKER v2", encoding="utf-8")

    cache_path = tmp_path / "motion_tags.json"
    m_hash = compute_motion_hash("THW subsidize solar", "")
    m = MotionRecord(motion_hash=m_hash, motion_text="THW subsidize solar")

    mock_client = MagicMock()
    mock_client.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {
                        "id": 0,
                        "primary_topic": "Environment",
                        "secondary_topic": "Economics",
                        "confidence": 0.92,
                    }
                ]
            }
        )
    )

    tag_motions(
        [m],
        cache_path=cache_path,
        client=mock_client,
        prompt_path=custom_prompt_path,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
    )
    assert mock_client.interactions.create.call_count == 1
    assert mock_client.interactions.create.call_args.kwargs["system_instruction"] == "CUSTOM RUNTIME PROMPT MARKER v2"


def test_default_model_thinking_level_and_no_deprecated_sampling_params(monkeypatch, tmp_path: Path):
    monkeypatch.delenv("GEMINI_MODEL", raising=False)
    monkeypatch.delenv("GEMINI_THINKING_LEVEL", raising=False)
    monkeypatch.delenv("GEMINI_SERVICE_TIER", raising=False)
    monkeypatch.delenv("GEMINI_API_KEY", raising=False)

    assert DEFAULT_GEMINI_MODEL == "gemini-3.8-flash"
    assert DEFAULT_THINKING_LEVEL == "low"
    assert DEFAULT_SERVICE_TIER == "flex"
    assert DEFAULT_BATCH_SIZE == 12

    _, model = get_gemini_config(env_path=tmp_path / "missing.env")
    level = get_gemini_thinking_level(env_path=tmp_path / "missing.env")
    tier = get_gemini_service_tier(env_path=tmp_path / "missing.env")
    assert model == "gemini-3.8-flash"
    assert level == "low"
    assert tier == "flex"

    # Compatible with env overrides (e.g. gemini-4-hydrogen + high + standard)
    monkeypatch.setenv("GEMINI_MODEL", "gemini-4-hydrogen")
    monkeypatch.setenv("GEMINI_THINKING_LEVEL", "high")
    monkeypatch.setenv("GEMINI_SERVICE_TIER", "standard")
    _, model_ov = get_gemini_config(env_path=tmp_path / "missing.env")
    level_ov = get_gemini_thinking_level(env_path=tmp_path / "missing.env")
    tier_ov = get_gemini_service_tier(env_path=tmp_path / "missing.env")
    assert model_ov == "gemini-4-hydrogen"
    assert level_ov == "high"
    assert tier_ov == "standard"

    # Invalid thinking level or service tier fails loudly
    monkeypatch.setenv("GEMINI_THINKING_LEVEL", "extreme")
    with pytest.raises(ValueError):
        get_gemini_thinking_level(env_path=tmp_path / "missing.env")
    monkeypatch.setenv("GEMINI_SERVICE_TIER", "turbo")
    with pytest.raises(ValueError):
        get_gemini_service_tier(env_path=tmp_path / "missing.env")


def test_infoslide_included_and_truncated_in_batch_prompt_while_preserved_in_cache(tmp_path: Path):
    long_info = "Context sentence. " * 200  # ~3600 chars > MAX_INFOSLIDE_CHARS
    truncated = truncate_infoslide(long_info)
    assert len(truncated) <= MAX_INFOSLIDE_CHARS
    assert truncated.endswith("... [truncated]")

    m_hash = compute_motion_hash("THW reform UNSC", long_info)
    m = MotionRecord(motion_hash=m_hash, motion_text="THW reform UNSC", infoslide=long_info)
    prompt_str = build_batch_prompt([m])
    assert '"infoslide"' in prompt_str
    assert "... [truncated]" in prompt_str
    assert len(long_info) > len(prompt_str)

    # Full infoslide is still preserved verbatim in saved cache
    cache_path = tmp_path / "motion_tags.json"
    mock_client = MagicMock()
    mock_client.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {
                        "id": 0,
                        "primary_topic": "International Relations & Military",
                        "secondary_topic": None,
                        "confidence": 0.95,
                    }
                ]
            }
        )
    )
    res = tag_motions(
        [m],
        cache_path=cache_path,
        client=mock_client,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
    )
    assert res[m_hash]["infoslide"] == long_info


def test_overrides_validation_and_precedence_over_llm_and_force_retag(tmp_path: Path):
    m1_hash = compute_motion_hash("THW ban junk food ads", "")
    m2_hash = compute_motion_hash("THW fund public transit", "")
    m1 = MotionRecord(motion_hash=m1_hash, motion_text="THW ban junk food ads")
    m2 = MotionRecord(motion_hash=m2_hash, motion_text="THW fund public transit")

    # 1. Invalid override topic is rejected by Pydantic
    bad_path = tmp_path / "bad_overrides.json"
    bad_path.write_text(
        json.dumps({m1_hash: {"primary_topic": "Policy", "secondary_topic": None}}),
        encoding="utf-8",
    )
    with pytest.raises(ValidationError):
        load_motion_tag_overrides(bad_path)

    # 2. Override with secondary == primary is rejected
    dup_path = tmp_path / "dup_overrides.json"
    dup_path.write_text(
        json.dumps({m1_hash: {"primary_topic": "Economics", "secondary_topic": "Economics"}}),
        encoding="utf-8",
    )
    with pytest.raises(ValidationError):
        load_motion_tag_overrides(dup_path)

    # 3. Valid override skips LLM even under force_retag=True and locks tags deterministically
    overrides_path = tmp_path / "motion_tag_overrides.json"
    overrides_path.write_text(
        json.dumps(
            {
                m1_hash: {
                    "primary_topic": "Health & Bioethics",
                    "secondary_topic": "Media & Arts",
                    "note": "Pinned by human review",
                }
            }
        ),
        encoding="utf-8",
    )
    cache_path = tmp_path / "motion_tags.json"
    save_motion_tags_cache(
        cache_path,
        {
            m1_hash: {
                "motion_hash": m1_hash,
                "motion_text": m1.motion_text,
                "infoslide": "",
                "primary_topic": "Law & Criminal Justice",
                "secondary_topic": None,
                "confidence": 0.7,
                "model": "old-model",
                "tagged_at": "2026-01-01T00:00:00Z",
            }
        },
    )

    mock_client = MagicMock()
    mock_client.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {
                        "id": 0,
                        "primary_topic": "Environment",
                        "secondary_topic": "Economics",
                        "confidence": 0.9,
                    }
                ]
            }
        )
    )

    res = tag_motions(
        [m1, m2],
        cache_path=cache_path,
        force_retag=True,
        client=mock_client,
        overrides_path=overrides_path,
        inter_batch_delay=0.0,
    )
    assert mock_client.interactions.create.call_count == 1
    sent_input = mock_client.interactions.create.call_args.kwargs["input"]
    assert "THW fund public transit" in sent_input
    assert "THW ban junk food ads" not in sent_input  # pinned motion never wasted an LLM call
    assert res[m1_hash]["primary_topic"] == "Health & Bioethics"
    assert res[m1_hash]["secondary_topic"] == "Media & Arts"
    assert res[m1_hash]["model"] == "manual-override"
    assert res[m2_hash]["primary_topic"] == "Environment"


def test_inter_batch_pacing_sleeps_between_batches_only(tmp_path: Path):
    motions = [
        MotionRecord(motion_hash=compute_motion_hash(f"Motion {i}", ""), motion_text=f"Motion {i}")
        for i in range(3)
    ]
    cache_path = tmp_path / "motion_tags.json"
    sleep_calls = []

    def fake_create(**kwargs):
        # Extract compact integer IDs from input JSON
        payload_start = kwargs["input"].index("[")
        items = json.loads(kwargs["input"][payload_start:])
        return SimpleNamespace(
            output_text=json.dumps(
                {
                    "tags": [
                        {
                            "id": it["id"],
                            "primary_topic": "Politics",
                            "secondary_topic": None,
                            "confidence": 0.9,
                        }
                        for it in items
                    ]
                }
            )
        )

    mock_client = MagicMock()
    mock_client.interactions.create.side_effect = fake_create

    tag_motions(
        motions,
        cache_path=cache_path,
        batch_size=1,
        client=mock_client,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=6.5,
        sleep_fn=sleep_calls.append,
    )
    assert mock_client.interactions.create.call_count == 3
    assert sleep_calls == [6.5, 6.5]  # between batch 1->2 and 2->3 only


def test_retag_sample_is_strict_dry_run_with_sample_hashes_and_stats(tmp_path: Path):
    cache_path = tmp_path / "motion_tags.json"
    h1 = compute_motion_hash("THW ban private jets", "")
    h2 = compute_motion_hash("THW abolish tuition", "Context info")
    h3 = compute_motion_hash("THW adopt ranked choice voting", "")

    save_motion_tags_cache(
        cache_path,
        {
            h1: {
                "motion_hash": h1,
                "motion_text": "THW ban private jets",
                "infoslide": "",
                "primary_topic": "Law & Criminal Justice",
                "secondary_topic": "Environment",
                "confidence": 0.8,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-01-01T00:00:00Z",
            },
            h2: {
                "motion_hash": h2,
                "motion_text": "THW abolish tuition",
                "infoslide": "Context info",
                "primary_topic": "Education & Academia",
                "secondary_topic": "Economics",
                "confidence": 0.9,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-01-01T00:00:00Z",
            },
            h3: {
                "motion_hash": h3,
                "motion_text": "THW adopt ranked choice voting",
                "infoslide": "",
                "primary_topic": "Politics",
                "secondary_topic": "Law & Criminal Justice",
                "confidence": 0.85,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-01-01T00:00:00Z",
            },
        },
    )
    before_bytes = cache_path.read_bytes()

    mock_client = MagicMock()
    mock_client.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {
                        "id": 0,
                        "primary_topic": "Environment",
                        "secondary_topic": None,
                        "confidence": 0.95,
                        "reason": "Core clash is carbon emissions, not criminal law.",
                    },
                    {
                        "id": 1,
                        "primary_topic": "Education & Academia",
                        "secondary_topic": "Economics",
                        "confidence": 0.93,
                        "reason": "Core clash splits evenly between university access and public finance.",
                    },
                ]
            }
        )
    )

    # Force h1 via 10-char prefix into a 2-motion sample
    report = retag_sample(
        2,
        cache_path=cache_path,
        sample_hashes=[h1[:10], h2],
        client=mock_client,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
    )

    # Strict dry-run invariant: motion_tags.json on disk is byte-identical
    assert cache_path.read_bytes() == before_bytes
    assert report["total_sampled"] == 2
    assert report["diffs"][0]["motion_hash"] == h1
    assert report["changed_count"] == 1
    assert report["changed_pct"] == 50.0
    assert report["primary_changed_count"] == 1
    assert report["primary_changed_pct"] == 50.0
    assert report["old_secondary_pct"] == 100.0
    assert report["new_secondary_pct"] == 50.0
    assert "carbon emissions" in (report["diffs"][0]["reason"] or "")

    # Verify generation_config has thinking_level only, service_tier=flex, and no deprecated params
    gen_cfg = mock_client.interactions.create.call_args.kwargs["generation_config"]
    assert gen_cfg == {"thinking_level": "low"}
    assert mock_client.interactions.create.call_args.kwargs["service_tier"] == "flex"

    formatted = format_retag_sample_report(report)
    assert "PRIMARY CHANGED" in formatted
    assert "Strict dry-run" in formatted
    assert "100.0%" in formatted and "50.0%" in formatted


def test_stage_pages_excludes_prompt_and_overrides(tmp_path: Path):
    out_dir = tmp_path / "_site"
    staged = stage_pages(root_dir=Path("."), output_dir=out_dir)
    assert "data/motion_tags.json" in staged
    assert not (out_dir / "scraper").exists()
    assert not any("motion_tagger_prompt" in p or "motion_tag_overrides" in p for p in staged)


def test_force_retag_checkpoints_per_batch_and_resumes_without_repaying(tmp_path: Path):
    cache_path = tmp_path / "motion_tags.json"
    prompt_path = tmp_path / "prompt.md"
    prompt_path.write_text("Prompt version 1", encoding="utf-8")

    m1 = MotionRecord(motion_hash=compute_motion_hash("Alpha motion", ""), motion_text="Alpha motion")
    m2 = MotionRecord(motion_hash=compute_motion_hash("Beta motion", ""), motion_text="Beta motion")
    # Ensure deterministic hash order so m_first is batch 1 and m_second is batch 2
    ordered = sorted([m1, m2], key=lambda x: x.motion_hash)
    m_first, m_second = ordered[0], ordered[1]

    save_motion_tags_cache(
        cache_path,
        {
            m_first.motion_hash: {
                "motion_hash": m_first.motion_hash,
                "motion_text": m_first.motion_text,
                "infoslide": "",
                "primary_topic": "Other",
                "secondary_topic": None,
                "confidence": 0.5,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-01-01T00:00:00Z",
            },
            m_second.motion_hash: {
                "motion_hash": m_second.motion_hash,
                "motion_text": m_second.motion_text,
                "infoslide": "",
                "primary_topic": "Other",
                "secondary_topic": None,
                "confidence": 0.5,
                "model": "gemini-3.5-flash-lite",
                "tagged_at": "2026-01-01T00:00:00Z",
            },
        },
    )

    # First run: batch 1 succeeds, batch 2 hits 429 rate limit
    call_count = {"n": 0}

    def fail_on_second(**kwargs):
        call_count["n"] += 1
        if call_count["n"] == 1:
            return SimpleNamespace(
                output_text=json.dumps(
                    {
                        "tags": [
                            {
                                "id": 0,
                                "primary_topic": "Politics",
                                "secondary_topic": None,
                                "confidence": 0.95,
                            }
                        ]
                    }
                )
            )
        raise RuntimeError("HTTP 429 RESOURCE_EXHAUSTED")

    mock_client = MagicMock()
    mock_client.interactions.create.side_effect = fail_on_second
    status1 = {}
    tag_motions(
        [m_first, m_second],
        cache_path=cache_path,
        force_retag=True,
        batch_size=1,
        client=mock_client,
        model="gemini-3.8-flash",
        thinking_level="low",
        service_tier="standard",
        prompt_path=prompt_path,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
        sleep_fn=lambda _: None,
        status_out=status1,
    )
    assert status1["status"] == "partial_rate_limited_429"
    assert status1["untagged_remaining"] == 1

    # Batch 1 was atomically checkpointed to disk; batch 2 still retains old tag (never wiped upfront)
    mid_cache = load_motion_tags_cache(cache_path)
    assert mid_cache[m_first.motion_hash]["primary_topic"] == "Politics"
    assert mid_cache[m_first.motion_hash]["model"] == "gemini-3.8-flash"
    assert mid_cache[m_second.motion_hash]["primary_topic"] == "Other"

    # Second run (resume): skips m_first and ONLY calls LLM for m_second
    mock_client2 = MagicMock()
    mock_client2.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {
                        "id": 0,
                        "primary_topic": "Economics",
                        "secondary_topic": None,
                        "confidence": 0.92,
                    }
                ]
            }
        )
    )
    status2 = {}
    tag_motions(
        [m_first, m_second],
        cache_path=cache_path,
        force_retag=True,
        batch_size=1,
        client=mock_client2,
        model="gemini-3.8-flash",
        thinking_level="low",
        prompt_path=prompt_path,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
        status_out=status2,
    )
    assert mock_client2.interactions.create.call_count == 1
    sent = mock_client2.interactions.create.call_args.kwargs["input"]
    assert m_second.motion_text in sent
    assert m_first.motion_text not in sent
    assert status2["resumed_skipped"] == 1
    assert status2["untagged_remaining"] == 0

    # Editing the prompt invalidates prompt_hash so a new --force-retag re-tags both
    prompt_path.write_text("Prompt version 2", encoding="utf-8")
    mock_client3 = MagicMock()
    mock_client3.interactions.create.return_value = SimpleNamespace(
        output_text=json.dumps(
            {
                "tags": [
                    {"id": 0, "primary_topic": "Politics", "secondary_topic": None, "confidence": 0.96},
                    {"id": 1, "primary_topic": "Economics", "secondary_topic": None, "confidence": 0.94},
                ]
            }
        )
    )
    status3 = {}
    tag_motions(
        [m_first, m_second],
        cache_path=cache_path,
        force_retag=True,
        batch_size=12,
        client=mock_client3,
        model="gemini-3.8-flash",
        thinking_level="low",
        prompt_path=prompt_path,
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
        status_out=status3,
    )
    assert mock_client3.interactions.create.call_count == 1
    assert status3["resumed_skipped"] == 0


def test_flex_unavailable_falls_back_to_batch_api_and_collects_tags(tmp_path: Path):
    cache_path = tmp_path / "motion_tags.json"
    m1 = MotionRecord(motion_hash=compute_motion_hash("THW tax carbon", ""), motion_text="THW tax carbon")
    m2 = MotionRecord(motion_hash=compute_motion_hash("THW ban boxing", ""), motion_text="THW ban boxing")
    ordered = sorted([m1, m2], key=lambda x: x.motion_hash)

    mock_client = MagicMock()
    mock_client.interactions.create.side_effect = RuntimeError("503 Service Unavailable")
    mock_client.batches.create.return_value = SimpleNamespace(
        name="batches/job-123",
        state="JOB_STATE_PENDING",
        dest=None,
    )
    mock_client.batches.get.side_effect = [
        SimpleNamespace(name="batches/job-123", state="JOB_STATE_RUNNING", dest=None),
        SimpleNamespace(
            name="batches/job-123",
            state="JOB_STATE_SUCCEEDED",
            dest=SimpleNamespace(
                inlined_responses=[
                    SimpleNamespace(
                        error=None,
                        response=SimpleNamespace(
                            text=json.dumps(
                                {
                                    "tags": [
                                        {
                                            "id": 0,
                                            "primary_topic": "Environment",
                                            "secondary_topic": "Economics",
                                            "confidence": 0.94,
                                        },
                                        {
                                            "id": 1,
                                            "primary_topic": "Sports",
                                            "secondary_topic": None,
                                            "confidence": 0.96,
                                        },
                                    ]
                                }
                            )
                        ),
                    )
                ]
            ),
        ),
    ]

    status = {}
    res = tag_motions(
        ordered,
        cache_path=cache_path,
        batch_size=12,
        client=mock_client,
        model="gemini-3.8-flash",
        thinking_level="low",
        service_tier="flex",
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
        batch_poll_interval=1.0,
        batch_poll_timeout=10.0,
        sleep_fn=lambda _: None,
        status_out=status,
    )

    assert mock_client.batches.create.call_count == 1
    b_kwargs = mock_client.batches.create.call_args.kwargs
    assert b_kwargs["model"] == "gemini-3.8-flash"
    assert len(b_kwargs["src"]) == 1
    assert b_kwargs["src"][0]["config"]["thinking_config"] == {"thinking_level": "LOW"}
    assert b_kwargs["src"][0]["config"]["response_mime_type"] == "application/json"
    assert status["status"] == "ok_batch_api"
    assert status["batch_job_name"] == "batches/job-123"
    assert status["untagged_remaining"] == 0
    assert res[ordered[0].motion_hash]["primary_topic"] == "Environment"
    assert res[ordered[1].motion_hash]["primary_topic"] == "Sports"
    # Persisted on disk
    assert set(load_motion_tags_cache(cache_path).keys()) == {ordered[0].motion_hash, ordered[1].motion_hash}


def test_flex_batch_api_timeout_returns_submitted_status_cleanly(tmp_path: Path):
    cache_path = tmp_path / "motion_tags.json"
    m1 = MotionRecord(motion_hash=compute_motion_hash("THW reform UN", ""), motion_text="THW reform UN")

    mock_client = MagicMock()
    mock_client.interactions.create.side_effect = RuntimeError("503 Service Unavailable")
    mock_client.batches.create.return_value = SimpleNamespace(
        name="batches/job-slow",
        state="JOB_STATE_QUEUED",
        dest=None,
    )
    mock_client.batches.get.return_value = SimpleNamespace(
        name="batches/job-slow",
        state="JOB_STATE_RUNNING",
        dest=None,
    )

    status = {}
    tag_motions(
        [m1],
        cache_path=cache_path,
        client=mock_client,
        service_tier="flex",
        overrides_path=tmp_path / "none.json",
        inter_batch_delay=0.0,
        batch_poll_interval=5.0,
        batch_poll_timeout=10.0,
        sleep_fn=lambda _: None,
        status_out=status,
    )

    assert status["status"] == "submitted_batch_api"
    assert status["batch_job_name"] == "batches/job-slow"
    assert status["untagged_remaining"] == 1
