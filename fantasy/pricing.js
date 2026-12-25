/**
 * Client-side mirror of scraper/fantasy_pricing.py (Buzernat v4.0).
 * Pure math & validation — zero network calls, zero DOM access.
 */

export const DEFAULT_BUDGET = 100.0;
export const STARTER_COUNT = 3; // 1 Captain + 2 Starters
export const BENCH_COUNT = 2;   // 2 Ordered Substitutes
export const ROSTER_SIZE = STARTER_COUNT + BENCH_COUNT;
export const MIN_PRICE = 5.0;
export const MIN_DRAFT_TOURNAMENTS = 2;
export const FREE_TRANSFERS_PER_SPLIT = 1;
export const EXTRA_TRANSFER_COST = 8.0;

export const TOKEN_META = {
  free_transfer: {
    name: "Free Transfer (+1)",
    timing: "Banked on account (use anytime in split)",
    desc: "Banks +1 Free Transfer on your account so you can buy/sell a debater without paying -8 pts.",
  },
  triple_captain: {
    name: "3× Captain",
    timing: "Auto-applied to this tournament",
    desc: "Upgrades your active Captain from 2× to 3× points on this tournament.",
  },
  autopilot: {
    name: "Autopilot",
    timing: "Auto-applied to this tournament",
    desc: "After the tournament, calculates the most optimal lineup from your 5 debaters and gives you points as if you had played it.",
  },
  bench_boost: {
    name: "Bench Boost",
    timing: "Auto-applied to this tournament",
    desc: "All 5 debaters on your squad score points on this tournament, instead of the normal 3 starters.",
  },
  double_bonus: {
    name: "Double Bonus",
    timing: "Auto-applied to this tournament",
    desc: "Doubles bonus points for winning imbalanced motions and defeating Top-4 teams.",
  },
  star_captain: {
    name: "Star Captain",
    timing: "Auto-applied to this tournament",
    desc: "Unlocks WSDC-starred debaters for Captaincy on this tournament — upgrades your highest-scoring starred starter to 2× Captain only if they score more points than your current Captain.",
  },
};

export function roundToHalf(value) {
  return Math.floor(Number(value) * 2.0 + 0.5) / 2.0;
}

export function priceFromOvr(overallRating) {
  const ovr = Number(overallRating);
  let raw;
  if (!Number.isFinite(ovr) || ovr < 65.0) {
    raw = MIN_PRICE;
  } else if (ovr < 75.0) {
    raw = 5.0 + 0.5 * (ovr - 65.0);
  } else if (ovr < 85.0) {
    raw = 10.0 + 0.7 * (ovr - 75.0);
  } else if (ovr < 95.0) {
    raw = 17.0 + 1.1 * (ovr - 85.0);
  } else {
    raw = 28.0 + 2.6 * (ovr - 95.0);
  }
  return Math.max(MIN_PRICE, roundToHalf(raw));
}

export function debaterTournamentCount(debater) {
  if (Array.isArray(debater.recent_tournaments) && debater.recent_tournaments.length > 0) {
    return debater.recent_tournaments.length;
  }
  if (debater.stats && typeof debater.stats === "object") {
    return Object.values(debater.stats).reduce((acc, st) => acc + Number((st && st.tournaments) || 0), 0);
  }
  return 0;
}

export function hasGoldStar(debater) {
  return Math.floor(Number((debater && debater.wsdc_count) || 0)) >= 1;
}

export function isCaptainEligible(debater) {
  return !hasGoldStar(debater);
}

export function isDraftEligible(debater, minTournaments = MIN_DRAFT_TOURNAMENTS) {
  return debaterTournamentCount(debater) >= minTournaments;
}

/**
 * Mean z-score across the debater's most recent scored tournaments (newest-first).
 * Returns null if no scored tournaments are present.
 */
export function computeRecentForm(debater, windowSize = 3) {
  const rec = (debater && Array.isArray(debater.recent_tournaments) && debater.recent_tournaments) || [];
  const zs = [];
  for (const t of rec) {
    if (t && typeof t.z_score === "number" && Number.isFinite(t.z_score)) {
      zs.push(t.z_score);
      if (zs.length >= windowSize) break;
    }
  }
  if (zs.length === 0) return null;
  const sum = zs.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / zs.length) * 1000) / 1000;
}

/**
 * Matches Analytics' exact legacy-debater rule:
 * A debater is legacy if they have NO KP or WSDC debate within the past 365 days
 * relative to dataset `generated_at`.
 */
export function parseTournamentDateMs(dateStr, referenceYear) {
  if (!dateStr) return 0;
  const s = String(dateStr).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const ms = Date.parse(s.slice(0, 10) + "T00:00:00Z");
    return Number.isFinite(ms) ? ms : 0;
  }
  const ym = s.match(/^(19\d{2}|20\d{2})/);
  if (ym) {
    const yr = parseInt(ym[1], 10);
    const iso = yr >= referenceYear ? `${yr}-12-31T00:00:00Z` : `${yr}-07-01T00:00:00Z`;
    const ms = Date.parse(iso);
    return Number.isFinite(ms) ? ms : 0;
  }
  return 0;
}

export function computeLastKpWsMs(debater, referenceYear) {
  let best = 0;
  for (const t of (debater && debater.recent_tournaments) || []) {
    if (t.format !== "KP" && t.format !== "WSDC") continue;
    const ms = parseTournamentDateMs(t.date, referenceYear);
    if (ms > best) best = ms;
  }
  return best;
}

export function isLegacyDebater(debater, { refMs, refYear }) {
  const cutoffMs = refMs - 365 * 24 * 60 * 60 * 1000;
  const lastMs =
    typeof debater._lastKpWsMs === "number"
      ? debater._lastKpWsMs
      : computeLastKpWsMs(debater, refYear);
  return lastMs < cutoffMs;
}

export function tierLabelFromOvr(ovr) {
  const n = Number(ovr || 0);
  if (n >= 95) return "WSDC/ICON";
  if (n >= 85) return "GOLD";
  if (n >= 75) return "SILVER";
  return "BRONZE";
}

export function normalizeSearch(str) {
  return String(str || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đð]/gi, "d")
    .replace(/[ł]/gi, "l")
    .replace(/[ø]/gi, "o")
    .replace(/ß/g, "ss")
    .toLowerCase()
    .trim();
}

export function computeTransferDiff(prevRosterIds, currRosterIds) {
  if (!Array.isArray(prevRosterIds) || prevRosterIds.length === 0) {
    return { added: [], removed: [], transferCount: 0 };
  }
  const prevSet = new Set(prevRosterIds.filter(Boolean));
  const currSet = new Set(currRosterIds.filter(Boolean));
  const added = [...currSet].filter((id) => !prevSet.has(id)).sort();
  const removed = [...prevSet].filter((id) => !currSet.has(id)).sort();
  return {
    added,
    removed,
    transferCount: Math.max(added.length, removed.length),
  };
}

export function validateRoster({ starters, subs, captainId, debatersById, budget = DEFAULT_BUDGET }) {
  const errors = [];
  const sList = Array.isArray(starters) ? starters : [];
  const bList = Array.isArray(subs) ? subs : [];

  if (sList.length !== STARTER_COUNT) errors.push("Select 3 starters (1 Captain + 2 Teammates).");
  if (bList.length !== BENCH_COUNT) errors.push("Select 2 ordered substitutes.");

  const all = [...sList, ...bList];
  if (all.some((id) => !id)) errors.push("Fill all 5 roster slots before saving.");
  if (new Set(all.filter(Boolean)).size !== all.filter(Boolean).length) {
    errors.push("Duplicate debater in roster.");
  }
  if (!captainId || !sList.includes(captainId)) {
    errors.push("Captain must be one of your 3 starters.");
  } else {
    const capDeb = debatersById.get(captainId);
    if (capDeb && hasGoldStar(capDeb)) {
      errors.push("WSDC-starred debaters cannot be Captain (unless you win Star Captain).");
    }
  }

  let totalCost = 0;
  for (const id of all) {
    if (!id) continue;
    const deb = debatersById.get(id);
    if (!deb) {
      errors.push(`Unknown debater: ${id}`);
      continue;
    }
    if (!isDraftEligible(deb)) {
      errors.push(`${deb.display_name} has < ${MIN_DRAFT_TOURNAMENTS} tournaments (ineligible).`);
    }
    totalCost += priceFromOvr(deb.overall_rating);
  }
  totalCost = Math.round(totalCost * 100) / 100;
  if (totalCost > budget + 1e-9) {
    errors.push(`Roster cost ${totalCost.toFixed(1)}M exceeds ${budget.toFixed(1)}M cap.`);
  }

  return {
    valid: errors.length === 0,
    totalCost,
    remainingBudget: Math.round((budget - totalCost) * 100) / 100,
    errors,
  };
}
