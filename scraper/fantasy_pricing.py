"""Deterministic salary-cap pricing, draft eligibility, and transfer accounting (Kartičky v4.0)."""

from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Any, Collection, Dict, List, Mapping, Optional, Sequence, Set

DEFAULT_BUDGET: float = 100.0
STARTER_COUNT: int = 3  # 1 Captain + 2 Starters
BENCH_COUNT: int = 2    # 2 Ordered Substitutes
ROSTER_SIZE: int = STARTER_COUNT + BENCH_COUNT
MIN_PRICE: float = 5.0
MIN_DRAFT_TOURNAMENTS: int = 2
FREE_TRANSFERS_PER_SPLIT: int = 1
EXTRA_TRANSFER_COST: float = 8.0


def round_to_half(value: float) -> float:
    """Round a non-negative price to the nearest 0.5M using deterministic half-up rounding."""
    return math.floor(float(value) * 2.0 + 0.5) / 2.0


def price_from_ovr(overall_rating: float | int) -> float:
    """Map FIFA overall_rating to a deterministic 0.5M-stepped v4.0 Fantasy price.

    Calibrated on the active eligible Czech pool (budget = 100.0M for 5 debaters):
      - ovr < 65:       5.0M
      - 65 <= ovr < 75: 5.0 + 0.5 * (ovr - 65)   [5.0M -> 10.0M, Bronze]
      - 75 <= ovr < 85: 10.0 + 0.7 * (ovr - 75)  [10.0M -> 17.0M, Silver]
      - 85 <= ovr < 95: 17.0 + 1.1 * (ovr - 85)  [17.0M -> 28.0M, Gold]
      - ovr >= 95:      28.0 + 2.6 * (ovr - 95)  [28.0M -> 41.0M @100 -> 51.5M @104]

    Supports all 3 target archetypes cleanly under 100.0M:
      - 1 Petr Kosička (104) + 4 low/mid silvers (76-79) ~= 98.5M
      - 2 WSDC attendees (95-96) + 3 mid/high silvers (79-82) ~= 96.5M-100.0M
      - 3 Golds (88-91) + 2 high silvers (83-84) ~= 94.0M-98.5M
    While preventing Petr (104) + 100-OVR icon stacking (107.5M > 100.0M).
    """
    ovr = float(overall_rating)
    if not math.isfinite(ovr) or ovr < 65.0:
        raw = MIN_PRICE
    elif ovr < 75.0:
        raw = 5.0 + 0.5 * (ovr - 65.0)
    elif ovr < 85.0:
        raw = 10.0 + 0.7 * (ovr - 75.0)
    elif ovr < 95.0:
        raw = 17.0 + 1.1 * (ovr - 85.0)
    else:
        raw = 28.0 + 2.6 * (ovr - 95.0)
    return max(MIN_PRICE, round_to_half(raw))


def debater_tournament_count(debater: Mapping[str, Any]) -> int:
    """Return total recorded tournaments for a debater (used for draft eligibility floor)."""
    recent = debater.get("recent_tournaments")
    if isinstance(recent, list) and len(recent) > 0:
        return len(recent)
    stats = debater.get("stats")
    if isinstance(stats, Mapping):
        total = 0
        for entry in stats.values():
            if isinstance(entry, Mapping):
                total += int(entry.get("tournaments") or 0)
        return total
    return 0


def has_gold_star(debater: Mapping[str, Any]) -> bool:
    """Return True iff debater bears a golden star (wsdc_count >= 1)."""
    return int(debater.get("wsdc_count") or 0) >= 1


def is_captain_eligible(debater: Mapping[str, Any]) -> bool:
    """Golden-star debaters (WSDC veterans) cannot wear the Captain 2x armband."""
    return not has_gold_star(debater)


def build_gold_star_set(debaters: Sequence[Mapping[str, Any]]) -> Set[str]:
    """Return the set of debater IDs bearing a golden star (wsdc_count >= 1)."""
    return {
        str(d["id"])
        for d in debaters
        if isinstance(d, Mapping) and isinstance(d.get("id"), str) and d["id"] and has_gold_star(d)
    }


def is_draft_eligible(
    debater: Mapping[str, Any],
    *,
    min_tournaments: int = MIN_DRAFT_TOURNAMENTS,
) -> bool:
    """Return True iff debater meets the anti-insider-trading draft floor (>=2 prior tournaments)."""
    return debater_tournament_count(debater) >= int(min_tournaments)


def build_price_table(debaters: Sequence[Mapping[str, Any]]) -> Dict[str, float]:
    """Build a {debater_id: price} lookup map from debaters.json records."""
    table: Dict[str, float] = {}
    for deb in debaters:
        deb_id = deb.get("id")
        if not isinstance(deb_id, str) or not deb_id:
            continue
        ovr = deb.get("overall_rating")
        table[deb_id] = price_from_ovr(ovr if isinstance(ovr, (int, float)) else 0.0)
    return table


def build_eligible_set(
    debaters: Sequence[Mapping[str, Any]],
    *,
    min_tournaments: int = MIN_DRAFT_TOURNAMENTS,
) -> Set[str]:
    """Return the set of debater IDs meeting the draft eligibility floor."""
    return {
        str(d["id"])
        for d in debaters
        if isinstance(d, Mapping)
        and isinstance(d.get("id"), str)
        and d["id"]
        and is_draft_eligible(d, min_tournaments=min_tournaments)
    }


@dataclass(frozen=True)
class RosterValidationResult:
    """Outcome of validating a 5-debater v4.0 Fantasy roster."""

    valid: bool
    total_cost: float
    remaining_budget: float
    budget: float
    prices: Dict[str, float] = field(default_factory=dict)
    errors: List[str] = field(default_factory=list)

    def to_dict(self) -> Dict[str, Any]:
        return {
            "valid": self.valid,
            "total_cost": self.total_cost,
            "remaining_budget": self.remaining_budget,
            "budget": self.budget,
            "prices": dict(self.prices),
            "errors": list(self.errors),
        }


def validate_roster(
    starters: Sequence[str],
    subs: Sequence[str],
    captain_id: str,
    price_table: Mapping[str, float],
    *,
    eligible_ids: Optional[Collection[str]] = None,
    gold_star_ids: Optional[Collection[str]] = None,
    budget: float = DEFAULT_BUDGET,
) -> RosterValidationResult:
    """Validate a 5-person roster (3 starters including 1 non-gold-star Captain + 2 ordered subs)."""
    errors: List[str] = []

    starter_list = list(starters)
    sub_list = list(subs)

    if len(starter_list) != STARTER_COUNT:
        errors.append(f"Expected {STARTER_COUNT} starters (1 captain + 2 teammates), got {len(starter_list)}.")
    if len(sub_list) != BENCH_COUNT:
        errors.append(f"Expected {BENCH_COUNT} substitutes, got {len(sub_list)}.")

    all_ids = starter_list + sub_list
    if any(not isinstance(d, str) or not d.strip() for d in all_ids):
        errors.append("All roster debater IDs must be non-empty strings.")

    if len(set(all_ids)) != len(all_ids):
        errors.append("Duplicate debater detected across starters and substitutes.")

    gold_set = set(gold_star_ids) if gold_star_ids is not None else set()
    if not isinstance(captain_id, str) or captain_id not in starter_list:
        errors.append("Captain must be one of the 3 starters.")
    elif captain_id in gold_set:
        errors.append("Golden-star debaters (WSDC veterans) cannot be Captain.")

    prices: Dict[str, float] = {}
    unknown: List[str] = []
    ineligible: List[str] = []
    elig_set = set(eligible_ids) if eligible_ids is not None else None

    for deb_id in all_ids:
        if deb_id in price_table:
            prices[deb_id] = float(price_table[deb_id])
        else:
            unknown.append(str(deb_id))
        if elig_set is not None and deb_id not in elig_set:
            ineligible.append(str(deb_id))

    if unknown:
        errors.append(f"Unknown debater ID(s): {', '.join(sorted(set(unknown)))}.")
    if ineligible:
        errors.append(
            f"Ineligible debater(s) (<{MIN_DRAFT_TOURNAMENTS} prior tournaments): {', '.join(sorted(set(ineligible)))}."
        )

    total_cost = round(sum(float(price_table[d]) for d in all_ids if d in price_table), 2)
    remaining = round(float(budget) - total_cost, 2)

    if total_cost > float(budget) + 1e-9:
        errors.append(f"Roster cost {total_cost:.1f}M exceeds budget {float(budget):.1f}M.")

    return RosterValidationResult(
        valid=len(errors) == 0,
        total_cost=total_cost,
        remaining_budget=remaining,
        budget=round(float(budget), 2),
        prices=prices,
        errors=errors,
    )


def compute_transfer_diff(
    prev_roster_ids: Optional[Sequence[str]],
    curr_roster_ids: Sequence[str],
) -> Dict[str, Any]:
    """Compute buy/sell transfers between two 5-person rosters.

    Starter/Captain/Sub reshuffling among the SAME 5 debaters produces transfer_count = 0.
    The initial draft of a split (prev_roster_ids is None) produces transfer_count = 0.
    """
    if prev_roster_ids is None:
        return {"added": [], "removed": [], "transfer_count": 0}
    prev_set = set(str(x) for x in prev_roster_ids if x)
    curr_set = set(str(x) for x in curr_roster_ids if x)
    added = sorted(curr_set - prev_set)
    removed = sorted(prev_set - curr_set)
    return {
        "added": added,
        "removed": removed,
        "transfer_count": max(len(added), len(removed)),
    }


def settle_transfers(
    transfer_count: int,
    available_free_transfers: int,
    *,
    extra_transfer_cost: float = EXTRA_TRANSFER_COST,
) -> Dict[str, Any]:
    """Apply free transfers first, charging extra_transfer_cost (-8 pts) per excess swap."""
    count = max(0, int(transfer_count))
    avail = max(0, int(available_free_transfers))
    free_used = min(count, avail)
    paid = max(0, count - free_used)
    penalty = round(float(paid) * float(extra_transfer_cost), 2)
    return {
        "transfer_count": count,
        "free_used": free_used,
        "paid_transfers": paid,
        "penalty_points": penalty,
        "remaining_free_transfers": avail - free_used,
    }
