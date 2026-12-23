"""Name cleaning, Czech/Latin diacritic normalization, slugs, and ambiguity detection."""

from __future__ import annotations

import re
import unicodedata
from collections import Counter, defaultdict
from typing import Dict, Iterable, List, Set, Tuple

# Characters that do not decompose to ASCII base letters under Unicode NFKD.
_NON_DECOMPOSING_MAP = str.maketrans(
    {
        "đ": "d",
        "Đ": "D",
        "ł": "l",
        "Ł": "L",
        "ø": "o",
        "Ø": "O",
        "ß": "ss",
        "þ": "th",
        "Þ": "Th",
        "æ": "ae",
        "Æ": "Ae",
        "œ": "oe",
        "Œ": "Oe",
    }
)

# Quoted nicknames such as: František "Nuance" Jemelka, Martin „Kapitán“ Šnejdar, Jan 'Honza' Novák
_DOUBLE_QUOTED_NICKNAME_RE = re.compile(r'["„“”«»][^"„“”«»]+["„“”«»]')
_SINGLE_QUOTED_NICKNAME_RE = re.compile(r"(?:(?<=^)|(?<=\s))'[^'\s][^']*'(?=$|\s)")
_WHITESPACE_RE = re.compile(r"\s+")
_NON_ALNUM_RE = re.compile(r"[^a-z0-9\s]+")
_PLACEHOLDER_SPEAKER_RE = re.compile(
    r"^(?:swing(?:\s+speaker)?|speaker|iron(?:\s*person)?|anonymous|anon|tba|tbd|unknown)(?:\s*\d+)?$"
)


def is_placeholder_speaker(raw_name: str) -> bool:
    """Return True for Tabbycat anonymous/swing placeholder names (e.g. 'Swing speaker 1', 'Speaker 2')."""
    norm = normalize_name(raw_name)
    return not norm or bool(_PLACEHOLDER_SPEAKER_RE.match(norm))


def clean_display_name(raw_name: str) -> str:
    """Strip quoted nicknames and normalize whitespace while preserving original diacritics."""
    if not raw_name:
        return ""
    cleaned = _DOUBLE_QUOTED_NICKNAME_RE.sub(" ", raw_name)
    cleaned = _SINGLE_QUOTED_NICKNAME_RE.sub(" ", cleaned)
    cleaned = _WHITESPACE_RE.sub(" ", cleaned).strip()
    cleaned = cleaned.rstrip("*†‡ ").strip()
    if not cleaned:
        # Fallback if the entire input was inside quotes
        cleaned = _WHITESPACE_RE.sub(" ", raw_name.strip("\"'„“”«» ")).strip()
    return cleaned


def strip_diacritics(text: str) -> str:
    """Transliterate Czech and extended Latin diacritics to plain ASCII equivalents."""
    mapped = text.translate(_NON_DECOMPOSING_MAP)
    decomposed = unicodedata.normalize("NFKD", mapped)
    return "".join(ch for ch in decomposed if unicodedata.category(ch) != "Mn")


def normalize_name(raw_name: str) -> str:
    """Return diacritic-insensitive, lowercased, whitespace-normalized matching key."""
    cleaned = clean_display_name(raw_name)
    ascii_text = strip_diacritics(cleaned).lower()
    ascii_text = _NON_ALNUM_RE.sub(" ", ascii_text)
    return _WHITESPACE_RE.sub(" ", ascii_text).strip()


def slugify_name(normalized_name: str) -> str:
    """Convert a normalized ASCII name into a URL-safe slug ID."""
    base = normalize_name(normalized_name)
    slug = re.sub(r"[^a-z0-9]+", "-", base).strip("-")
    return slug or "unknown"


def has_diacritics(text: str) -> bool:
    """Return True if text contains any non-ASCII alphabetic characters."""
    return any(ord(ch) > 127 and ch.isalpha() for ch in text)


def is_mixed_case(text: str) -> bool:
    """Return True if text has both uppercase and lowercase letters."""
    return any(ch.isupper() for ch in text) and any(ch.islower() for ch in text)


def pick_best_display_name(candidates: Iterable[str]) -> str:
    """Pick the best human-readable display name from variants sharing a normalized key.

    Prefers mixed-case names that preserve Czech/Latin diacritics, then most frequent.
    """
    cleaned_counts: Counter[str] = Counter()
    for raw in candidates:
        cleaned = clean_display_name(raw)
        if cleaned:
            cleaned_counts[cleaned] += 1

    if not cleaned_counts:
        return ""

    def score(item: Tuple[str, int]) -> Tuple[int, int, int, str]:
        name, count = item
        return (
            1 if is_mixed_case(name) else 0,
            1 if has_diacritics(name) else 0,
            count,
            # Invert alphabetical tie-break isn't needed; deterministic max is fine
            name,
        )

    return max(cleaned_counts.items(), key=score)[0]


def detect_ambiguities(
    raw_names_by_key: Dict[str, Set[str]],
    sources_by_key: Dict[str, Set[str]],
) -> List[str]:
    """Detect single-token, comma-inverted, reversed, and middle-name partial matches.

    Returns human-readable warning lines suitable for writing to scraper/unmatched.log.
    """
    warnings: List[str] = []

    # 1. Single-token names and comma-formatted names
    for key in sorted(raw_names_by_key):
        raws = sorted(raw_names_by_key[key])
        srcs = ", ".join(sorted(sources_by_key.get(key, set())))
        tokens = key.split()
        if len(tokens) == 1:
            warnings.append(
                f"[SINGLE_TOKEN] '{raws[0]}' (key='{key}', sources={srcs}) — "
                "single-word name cannot be reliably matched across tournaments."
            )
        for raw in raws:
            if "," in raw:
                warnings.append(
                    f"[COMMA_FORMAT] '{raw}' (key='{key}', sources={srcs}) — "
                    "possible 'LAST, First' ordering; verify against standard name order."
                )

    # 2. Reversed token order (e.g., 'jan novak' vs 'novak jan')
    by_sorted_tokens: Dict[Tuple[str, ...], List[str]] = defaultdict(list)
    for key in raw_names_by_key:
        tokens = key.split()
        if len(tokens) >= 2:
            by_sorted_tokens[tuple(sorted(tokens))].append(key)

    for token_sig, keys in sorted(by_sorted_tokens.items()):
        if len(keys) > 1:
            unique_keys = sorted(set(keys))
            if len(unique_keys) > 1:
                desc = " vs ".join(
                    f"'{sorted(raw_names_by_key[k])[0]}' ({', '.join(sorted(sources_by_key.get(k, set())))})"
                    for k in unique_keys
                )
                warnings.append(
                    f"[REVERSED_ORDER] Possible same person with reordered name tokens: {desc}"
                )

    # 3. Shared (first, last) token with middle-name difference (e.g., 'anna bagarova' vs 'anna marie bagarova')
    by_first_last: Dict[Tuple[str, str], List[str]] = defaultdict(list)
    for key in raw_names_by_key:
        tokens = key.split()
        if len(tokens) >= 2:
            by_first_last[(tokens[0], tokens[-1])].append(key)

    for (first, last), keys in sorted(by_first_last.items()):
        unique_keys = sorted(set(keys))
        if len(unique_keys) > 1:
            # Only flag if at least one has 2 tokens and another has >= 3 tokens
            lengths = {len(k.split()) for k in unique_keys}
            if len(lengths) > 1:
                desc = " vs ".join(
                    f"'{sorted(raw_names_by_key[k])[0]}' ({', '.join(sorted(sources_by_key.get(k, set())))})"
                    for k in unique_keys
                )
                warnings.append(
                    f"[PARTIAL_MIDDLE_NAME] Possible middle-name match for '{first} ... {last}': {desc}"
                )

    return warnings
