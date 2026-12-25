/**
 * Buzernat v4.0 Temporary Splitscreen Test Mode (password: "brolsan").
 * Mounts the EXACT shared redesigned Fantasy UI & heavy-token drag physics modules
 * in the left pane while keeping the instant Variable Control Deck on the right.
 * Zero Firestore writes; strict safe DOM APIs only (createElement / textContent).
 */

import {
  DEFAULT_BUDGET,
  EXTRA_TRANSFER_COST,
  FREE_TRANSFERS_PER_SPLIT,
  computeLastKpWsMs,
  computeTransferDiff,
  debaterTournamentCount,
  hasGoldStar,
  isDraftEligible,
  isLegacyDebater,
  normalizeSearch,
  priceFromOvr,
  validateRoster,
} from "./pricing.js";
import {
  clear,
  debaterSparkColor,
  el,
  svgIcon,
} from "./ui_dom.js";
import {
  captureSocketRects,
  playFlipSwaps,
  sfx,
  triggerSocketImpact,
  triggerSocketRejectFlash,
  triggerSquadCompleteWave,
} from "./ui_motion.js";
import { renderAuthGate, renderOnboardingFlow } from "./ui_onboarding.js";
import {
  renderCurrentTournamentBanner,
  renderNonCaModal,
  renderPitchView,
  renderStickySaveBar,
  resolveFormationOrder,
} from "./ui_pitch.js";
import { renderMarketPanel } from "./ui_market.js";
import { renderPickemsView } from "./ui_pickems.js";
import { renderLeagueView } from "./ui_league.js";

const TEST_PASSWORD = "brolsan";
const PINNED_STORAGE_KEY = "karticky_pinned_debater_id";
const $ = (id) => document.getElementById(id);

function getPinnedDebaterForSim() {
  try {
    const id = window.localStorage.getItem(PINNED_STORAGE_KEY);
    return id ? sim.debatersById.get(id) || null : null;
  } catch (_err) {
    return null;
  }
}

const TRYOUTS_PTS = { none: 0, attendees: 5, eurosdc_backups: 10, nt_selected: 20 };
const BREAK_PTS = {
  WSDC: { none: 0, partial_double_octos: 4, octos: 8, quarters: 14, semis: 20, finals: 26, champion: 32 },
  EUROSDC: { none: 0, octos: 2, quarters: 4, semis: 6, finals: 10, champion: 12 },
};

function speakerPerfPts(z) {
  if (z === null || !Number.isFinite(z)) return 0;
  if (z < 0.0) return 0;
  if (z < 0.5) return 1;
  if (z < 1.0) return 2;
  if (z < 1.5) return 3;
  return 5;
}

function combinations(arr, k) {
  const out = [];
  function walk(start, acc) {
    if (acc.length === k) {
      out.push([...acc]);
      return;
    }
    for (let i = start; i < arr.length; i += 1) {
      acc.push(arr[i]);
      walk(i + 1, acc);
      acc.pop();
    }
  }
  walk(0, []);
  return out;
}

// ---------------------------------------------------------------------------
// In-Memory Sandbox State
// ---------------------------------------------------------------------------

const sim = {
  debaters: [],
  debatersById: new Map(),
  activeManagerUid: "you",
  selectedScorecardUid: "you",
  activeTab: "roster",
  previewOnboarding: false,
  onboardingMode: "step1", // "auth" | "step1" | "step2"
  onboardingCreatedLeague: null,

  targetSlot: null,
  marketSheetOpen: false,
  nonCaModalOpen: false,
  marketFilters: {
    query: "",
    affordableOnly: false,
    fitAvgOnly: false,
    sort: "price_desc",
  },

  event: {
    event_id: "sim_event",
    label: "DL1 Weekend · Bohemia",
    kind: "standard",
    format: "KP",
    weight: 1.0,
    locked: false,
    lock_at: new Date(Date.now() + 2 * 86400000 + 5 * 3600000).toISOString(),
    prize_token: "double_bonus",
    pickems: [
      { id: "q1", prompt: "Who tops the speaker tab?", options: ["Petr Kosička", "Kryštof Olša", "Field"], correct_option: "Petr Kosička", graded: true },
      { id: "q2", prompt: "Will Prop win more than 50% of rooms?", options: ["Yes", "No"], correct_option: "Yes", graded: true },
      { id: "q3", prompt: "Any undefeated 4-0 team?", options: ["Yes", "No"], correct_option: "Yes", graded: true },
    ],
  },

  managers: {
    you: {
      uid: "you",
      name: "You (Icon Build)",
      caBanned: false,
      nonCaAttested: true,
      freeTransfers: FREE_TRANSFERS_PER_SPLIT,
      prevRoster: null,
      starters: [],
      subs: [],
      captainId: null,
      pickemAnswers: { q1: "Petr Kosička", q2: "Yes", q3: "Yes" },
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
      coiJudged: {},
    },
    bob: {
      uid: "bob",
      name: "Bob (2-WSDC Build)",
      caBanned: false,
      nonCaAttested: true,
      freeTransfers: 1,
      prevRoster: null,
      starters: [],
      subs: [],
      captainId: null,
      pickemAnswers: { q1: "Kryštof Olša", q2: "Yes", q3: "No" },
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
      coiJudged: {},
    },
    cyril: {
      uid: "cyril",
      name: "Cyril (3-Gold Build)",
      caBanned: false,
      nonCaAttested: true,
      freeTransfers: 1,
      prevRoster: null,
      starters: [],
      subs: [],
      captainId: null,
      pickemAnswers: { q1: "Field", q2: "No", q3: "No" },
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
      coiJudged: {},
    },
    ca_user: {
      uid: "ca_user",
      name: "CA Member",
      caBanned: true,
      nonCaAttested: true,
      freeTransfers: 1,
      prevRoster: null,
      starters: [],
      subs: [],
      captainId: null,
      pickemAnswers: { q1: "Petr Kosička", q2: "Yes", q3: "Yes" },
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
      coiJudged: {},
    },
  },
  perf: {},
};

let tmToastTimer = null;

function setTmToast(msg, tone = "info") {
  const box = $("tm-toast");
  if (!box) return;
  box.textContent = msg;
  box.dataset.tone = tone;
  box.classList.remove("hidden");
  if (tmToastTimer) window.clearTimeout(tmToastTimer);
  tmToastTimer = window.setTimeout(() => box.classList.add("hidden"), 3800);
}

function defaultPerf(idx = 0) {
  const presets = [
    { attended: true, rounds: 4, z: 1.55, wins: 3, bpSeconds: 0, imbalanced: 1, giantKiller: 1, synergyGroup: "A", tryoutsTier: "nt_selected", breakTier: "none" },
    { attended: true, rounds: 4, z: 0.72, wins: 2, bpSeconds: 1, imbalanced: 0, giantKiller: 1, synergyGroup: "A", tryoutsTier: "eurosdc_backups", breakTier: "none" },
    { attended: true, rounds: 4, z: 0.25, wins: 2, bpSeconds: 1, imbalanced: 0, giantKiller: 0, synergyGroup: "", tryoutsTier: "attendees", breakTier: "none" },
    { attended: true, rounds: 4, z: 1.65, wins: 4, bpSeconds: 0, imbalanced: 1, giantKiller: 1, synergyGroup: "", tryoutsTier: "attendees", breakTier: "none" },
    { attended: true, rounds: 3, z: -0.15, wins: 1, bpSeconds: 0, imbalanced: 0, giantKiller: 0, synergyGroup: "", tryoutsTier: "none", breakTier: "none" },
  ];
  return { ...presets[idx % presets.length] };
}

function getPerf(debId, fallbackIdx = 0) {
  if (!sim.perf[debId]) sim.perf[debId] = defaultPerf(fallbackIdx);
  return sim.perf[debId];
}

function firstNonStarStarter(starters) {
  return (
    starters.find((id) => {
      if (!id) return false;
      const d = sim.debatersById.get(id);
      return d && !hasGoldStar(d);
    }) || null
  );
}

function snapshotManagerSaved(mgr) {
  mgr.savedSig = JSON.stringify({ s: mgr.starters, b: mgr.subs, c: mgr.captainId });
  mgr.savedPickemsSig = JSON.stringify(mgr.pickemAnswers);
  mgr.savedSnapshot = JSON.stringify({
    starters: [...mgr.starters],
    subs: [...mgr.subs],
    captainId: mgr.captainId,
    pickemAnswers: { ...mgr.pickemAnswers },
  });
}

function getManagerDirty(mgr) {
  const rChanged = JSON.stringify({ s: mgr.starters, b: mgr.subs, c: mgr.captainId }) !== mgr.savedSig;
  const pChanged = JSON.stringify(mgr.pickemAnswers) !== mgr.savedPickemsSig;
  return { isDirty: rChanged || pChanged, rosterChanged: rChanged, pickemsChanged: pChanged };
}

// ---------------------------------------------------------------------------
// Pure v4.0 Scoring Simulator (Mirrors scraper/fantasy_score.py 1-to-1)
// ---------------------------------------------------------------------------

function gradeLeaguePickems() {
  const qs = sim.event.pickems;
  let best = 0;
  const byUid = {};

  Object.values(sim.managers).forEach((m) => {
    let correct = 0;
    qs.forEach((q) => {
      if (!m.caBanned && q.correct_option && m.pickemAnswers[q.id] === q.correct_option) correct += 1;
    });
    if (!m.caBanned && correct > best) best = correct;
    byUid[m.uid] = { uid: m.uid, display_name: m.name, correct, total: qs.length, caExcluded: m.caBanned, wonToken: null };
  });

  const winners = [];
  if (best >= 1 && sim.event.prize_token) {
    Object.values(byUid).forEach((r) => {
      if (!r.caExcluded && r.correct === best) {
        r.wonToken = sim.event.prize_token;
        winners.push(r.uid);
      }
    });
  }
  return { best, winners, byUid };
}

function scoreLineupForManager(mgr, slots, captainId, activeToken) {
  const ev = sim.event;
  const activeIds = slots.filter((s) => s.didPlay).map((s) => s.debId);

  const groupMembers = {};
  activeIds.forEach((id) => {
    const g = (getPerf(id).synergyGroup || "").trim();
    if (g) {
      if (!groupMembers[g]) groupMembers[g] = [];
      groupMembers[g].push(id);
    }
  });

  const prelim = slots.map((slot) => {
    const deb = sim.debatersById.get(slot.debId);
    const displayName = deb ? deb.display_name : slot.debId;
    if (!slot.didPlay) {
      return {
        debater_id: slot.debId,
        display_name: displayName,
        subbed_in_for: slot.subbedInFor,
        did_play: false,
        tournament_z: null,
        attendance: 0,
        speaker_perf: 0,
        round_wins: 0,
        imbalanced_win: 0,
        giant_killer: 0,
        double_bonus_extra: 0,
        same_event_synergy: 0,
        synergy_partners: [],
        tryouts_bonus: 0,
        tryouts_tier: null,
        break_bonus: 0,
        break_tier: null,
        coi_neutralized_rounds: [],
        base_points: 0,
      };
    }

    const p = getPerf(slot.debId);
    const coiCount = Math.min(Number(mgr.coiJudged[slot.debId] || 0), p.rounds);
    const nonCoiRounds = Math.max(0, p.rounds - coiCount);
    const effZ = p.rounds > 0 ? (nonCoiRounds * p.z + coiCount * 0.0) / p.rounds : 0.0;
    const effWinsRaw = Math.max(0, p.wins - coiCount);
    const effImb = Math.max(0, p.imbalanced - coiCount);
    const effGk = Math.max(0, p.giantKiller - coiCount);

    const isTryoutsOnly = ev.kind === "tryouts";
    const attendance = !isTryoutsOnly && p.rounds >= 2 ? 2 : 0;
    const perfPts = !isTryoutsOnly && p.rounds > 0 ? speakerPerfPts(effZ) : 0;
    let winPts = 0;
    if (!isTryoutsOnly) {
      winPts = ev.format === "BP" ? Math.floor(effWinsRaw * 1.5 + p.bpSeconds * 0.75 + 0.5) : effWinsRaw;
    }
    const imbPts = !isTryoutsOnly ? effImb : 0;
    const gkPts = !isTryoutsOnly ? effGk : 0;
    const dblExtra = activeToken === "double_bonus" ? imbPts + gkPts : 0;
    const g = (p.synergyGroup || "").trim();
    const partners =
      !isTryoutsOnly && g && groupMembers[g] && groupMembers[g].length >= 2
        ? groupMembers[g].filter((x) => x !== slot.debId)
        : [];
    const synPts = partners.length > 0 ? 1 : 0;
    const tryoutPts = ev.kind === "tryouts" ? TRYOUTS_PTS[p.tryoutsTier] || 0 : 0;
    const brkTable = ev.kind === "eurosdc" ? BREAK_PTS.EUROSDC : ev.kind === "wsdc" ? BREAK_PTS.WSDC : null;
    const brkPts = brkTable ? brkTable[p.breakTier] || 0 : 0;

    const base = attendance + perfPts + winPts + imbPts + gkPts + dblExtra + synPts + tryoutPts + brkPts;
    const coiLabels = Array.from({ length: coiCount }, (_, i) => `R${i + 1}`);

    return {
      debater_id: slot.debId,
      display_name: displayName,
      subbed_in_for: slot.subbedInFor,
      did_play: true,
      tournament_z: !isTryoutsOnly && p.rounds > 0 ? Math.round(effZ * 100) / 100 : null,
      attendance,
      speaker_perf: perfPts,
      round_wins: winPts,
      imbalanced_win: imbPts,
      giant_killer: gkPts,
      double_bonus_extra: dblExtra,
      same_event_synergy: synPts,
      synergy_partners: partners,
      tryouts_bonus: tryoutPts,
      tryouts_tier: tryoutPts > 0 ? p.tryoutsTier : null,
      break_bonus: brkPts,
      break_tier: brkPts > 0 ? p.breakTier : null,
      coi_neutralized_rounds: coiLabels,
      base_points: base,
    };
  });

  const isStar = (id) => hasGoldStar(sim.debatersById.get(id));
  let effCap = captainId && !isStar(captainId) ? captainId : "";
  if (activeToken === "star_captain") {
    const orig = prelim.find((x) => x.did_play && x.debater_id === effCap) || null;
    const origPts = orig ? orig.base_points : 0;
    const starActives = prelim.filter((x) => x.did_play && isStar(x.debater_id));
    if (starActives.length > 0) {
      const bestStar = starActives.reduce((a, b) => (b.base_points > a.base_points ? b : a));
      if (bestStar.base_points > origPts) {
        effCap = bestStar.debater_id;
      }
    }
  }

  let squadRaw = 0;
  const rows = prelim.map((item) => {
    const isCap = item.did_play && item.debater_id === effCap;
    const mult = isCap ? (activeToken === "triple_captain" ? 3 : 2) : 1;
    const finalPts = item.base_points * mult;
    squadRaw += finalPts;
    return { ...item, is_captain: isCap, multiplier: mult, final_points: finalPts };
  });

  return { rows, squadRaw, effCap };
}

function resolveAutoSubs(starters, subs) {
  const attending = (id) => {
    const p = getPerf(id);
    if (sim.event.kind === "tryouts") return p.tryoutsTier !== "none";
    return Boolean(p.attended && p.rounds > 0);
  };
  const used = new Set();
  const resolved = starters.map((id) => {
    if (attending(id)) return { debId: id, subbedInFor: null, didPlay: true };
    const rep = subs.find((s) => attending(s) && !used.has(s));
    if (rep) {
      used.add(rep);
      return { debId: rep, subbedInFor: id, didPlay: true };
    }
    return { debId: id, subbedInFor: null, didPlay: false };
  });
  const subReceipt = subs.map((s) => {
    const d = sim.debatersById.get(s);
    return {
      debater_id: s,
      display_name: d ? d.display_name : s,
      status: used.has(s) ? "subbed_in" : attending(s) ? "unused" : "dnp",
    };
  });
  return { resolved, subReceipt };
}

function scoreManager(mgr, pickemSummary) {
  const check = validateRoster({
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
    budget: DEFAULT_BUDGET,
  });

  if (mgr.caBanned || !mgr.nonCaAttested || !check.valid) {
    const errs = [...check.errors];
    if (mgr.caBanned) errs.push("Manager is excluded under CA safeguard rules for this tournament.");
    if (!mgr.nonCaAttested) errs.push("Confirm the Non-CA fair-play attestation on save.");
    return {
      uid: mgr.uid,
      event_id: sim.event.event_id,
      valid_entry: false,
      ca_excluded: mgr.caBanned,
      validation_errors: errs,
      raw_squad_points: 0,
      event_weight: sim.event.weight,
      weighted_points: 0,
      transfer_penalty: 0,
      final_points: 0,
      applied_token: null,
      banked_free_transfer_won: false,
      coi_applied: false,
      freeLeft: mgr.freeTransfers,
      starters: [],
      subs: [],
    };
  }

  const all5 = [...mgr.starters, ...mgr.subs];
  const diff = computeTransferDiff(mgr.prevRoster, all5);
  const freeUsed = Math.min(diff.transferCount, mgr.freeTransfers);
  const paid = Math.max(0, diff.transferCount - freeUsed);
  const penalty = paid * EXTRA_TRANSFER_COST;
  let freeLeft = mgr.freeTransfers - freeUsed;

  const wonThisEvent = pickemSummary.winners.includes(mgr.uid);
  const token = wonThisEvent ? sim.event.prize_token : null;
  const instToken = token && token !== "free_transfer" ? token : null;
  const bankedFt = token === "free_transfer";
  if (bankedFt) freeLeft += 1;

  let scored;
  let subReceipt = [];
  if (instToken === "bench_boost") {
    const allSlots = all5.map((id) => {
      const p = getPerf(id);
      const didPlay = sim.event.kind === "tryouts" ? p.tryoutsTier !== "none" : Boolean(p.attended && p.rounds > 0);
      return { debId: id, subbedInFor: null, didPlay };
    });
    scored = scoreLineupForManager(mgr, allSlots, mgr.captainId, "bench_boost");
    subReceipt = mgr.subs.map((id) => ({
      debater_id: id,
      display_name: (sim.debatersById.get(id) || {}).display_name || id,
      status: "bench_boost",
    }));
  } else if (instToken === "autopilot") {
    let best = null;
    for (const comb of combinations(all5, 3)) {
      const rem = all5.filter((x) => !comb.includes(x));
      const { resolved, subReceipt: sr } = resolveAutoSubs(comb, rem);
      const eligCaps = comb.filter((id) => !hasGoldStar(sim.debatersById.get(id)));
      for (const cap of eligCaps) {
        const res = scoreLineupForManager(mgr, resolved, cap, null);
        if (!best || res.squadRaw > best.scored.squadRaw) {
          best = { scored: res, subReceipt: sr };
        }
      }
    }
    scored = best.scored;
    subReceipt = best.subReceipt;
  } else {
    const { resolved, subReceipt: sr } = resolveAutoSubs(mgr.starters, mgr.subs);
    scored = scoreLineupForManager(mgr, resolved, mgr.captainId, instToken);
    subReceipt = sr;
  }

  const weighted = Math.round(scored.squadRaw * sim.event.weight * 100) / 100;
  const finalPts = Math.round((weighted - penalty) * 100) / 100;

  return {
    uid: mgr.uid,
    event_id: sim.event.event_id,
    valid_entry: true,
    ca_excluded: false,
    validation_errors: [],
    raw_squad_points: scored.squadRaw,
    event_weight: sim.event.weight,
    weighted_points: weighted,
    transfer_penalty: penalty,
    final_points: finalPts,
    applied_token: instToken,
    banked_free_transfer_won: bankedFt,
    coi_applied: scored.rows.some((r) => r.coi_neutralized_rounds.length > 0),
    freeLeft,
    starters: scored.rows,
    subs: subReceipt,
  };
}

function buildSimulatedCompiledLeague(pickemSummary, receiptsByUid) {
  const standings = Object.values(sim.managers).map((m) => {
    const rec = receiptsByUid[m.uid];
    const pk = pickemSummary.byUid[m.uid];
    return {
      uid: m.uid,
      display_name: m.name,
      total_points: rec.final_points,
      best_event_points: rec.final_points,
      free_transfers_remaining: rec.freeLeft,
      tokens_history: pk.wonToken ? [{ event_id: sim.event.event_id, token: pk.wonToken }] : [],
      ca_banned: m.caBanned,
    };
  });
  standings.sort((a, b) => b.total_points - a.total_points || a.uid.localeCompare(b.uid));
  standings.forEach((row, i) => { row.rank = i + 1; });

  const pickemLeaderboard = Object.values(pickemSummary.byUid)
    .map((r) => ({
      uid: r.uid,
      display_name: r.display_name,
      correct: r.correct,
      total: r.total,
      accuracy_pct: r.total > 0 ? Math.round((r.correct / r.total) * 1000) / 10 : 0,
      tokens_won: r.wonToken ? 1 : 0,
    }))
    .sort((a, b) => b.correct - a.correct || b.tokens_won - a.tokens_won || a.uid.localeCompare(b.uid));
  pickemLeaderboard.forEach((row, i) => { row.rank = i + 1; });

  return {
    invite_code: "SIM420",
    name: "Sandbox Friends League",
    member_count: standings.length,
    standings,
    pickem_leaderboard: pickemLeaderboard,
    receipts: { [sim.event.event_id]: receiptsByUid },
  };
}

// ---------------------------------------------------------------------------
// Archetype Seeding (Strictly Non-Legacy, <= 100.0M, Non-Gold-Star Captain!)
// ---------------------------------------------------------------------------

function seedRealisticRosters() {
  const elig = sim.debaters.filter((d) => d._eligible && !d._isLegacy);
  const byOvrDesc = [...elig].sort((a, b) => b.overall_rating - a.overall_rating);

  const pickUnderBudget = (anchors, minOvr, maxOvr, totalSlots = 5) => {
    const exclude = new Set(anchors);
    let spent = anchors.reduce((s, id) => s + ((sim.debatersById.get(id) || {})._price || 0), 0);
    const needed = totalSlots - anchors.length;
    const picked = [...anchors];

    const candidates = byOvrDesc.filter(
      (d) => !exclude.has(d.id) && !hasGoldStar(d) && d.overall_rating >= minOvr && d.overall_rating <= maxOvr
    );
    for (const d of candidates) {
      const remAfter = needed - (picked.length - anchors.length) - 1;
      if (spent + d._price + remAfter * 5.0 <= DEFAULT_BUDGET + 1e-9) {
        picked.push(d.id);
        exclude.add(d.id);
        spent += d._price;
        if (picked.length === totalSlots) break;
      }
    }
    if (picked.length < totalSlots) {
      const cheapest = [...elig].filter((d) => !hasGoldStar(d)).sort((a, b) => a._price - b._price);
      for (const d of cheapest) {
        if (exclude.has(d.id)) continue;
        if (spent + d._price <= DEFAULT_BUDGET + 1e-9) {
          picked.push(d.id);
          exclude.add(d.id);
          spent += d._price;
          if (picked.length === totalSlots) break;
        }
      }
    }
    return picked;
  };

  const assignBuild = (mgr, ids) => {
    mgr.starters = ids.slice(0, 3);
    mgr.subs = ids.slice(3, 5);
    // Always place a non-WSDC-starred starter as Captain!
    const nonStar = firstNonStarStarter(mgr.starters);
    mgr.captainId = nonStar || mgr.starters[0];
  };

  // Archetype A (You): 1 Petr Kosička (104, WSDC star) + 4 non-starred silvers <= 100.0M
  const petr = sim.debatersById.has("petr-kosicka") ? "petr-kosicka" : byOvrDesc[0].id;
  const you5 = pickUnderBudget([petr], 75, 78, 5);
  assignBuild(sim.managers.you, you5);

  // Archetype B (Bob): 2 WSDC stars (93-97) + 3 non-starred silvers <= 100.0M
  const bobStars = byOvrDesc.filter((d) => d.overall_rating >= 93 && d.overall_rating <= 97).slice(0, 2).map((d) => d.id);
  const bob5 = pickUnderBudget(bobStars, 78, 83, 5);
  assignBuild(sim.managers.bob, bob5);

  // Archetype C (Cyril): 3 Golds (87-91) + 2 high silvers <= 100.0M
  const cyrGolds = byOvrDesc.filter((d) => !hasGoldStar(d) && d.overall_rating >= 85 && d.overall_rating <= 91).slice(0, 3).map((d) => d.id);
  const cyr5 = pickUnderBudget(cyrGolds, 78, 84, 5);
  assignBuild(sim.managers.cyril, cyr5);

  assignBuild(sim.managers.ca_user, bob5);

  you5.forEach((id, i) => { sim.perf[id] = defaultPerf(i); });
  bob5.forEach((id, i) => { if (!sim.perf[id]) sim.perf[id] = defaultPerf(i + 1); });
  cyr5.forEach((id, i) => { if (!sim.perf[id]) sim.perf[id] = defaultPerf(i + 2); });

  Object.values(sim.managers).forEach(snapshotManagerSaved);
}

function applyPreset(name) {
  if (name === "onboarding") {
    sim.previewOnboarding = true;
    sim.onboardingMode = "auth";
    sim.onboardingCreatedLeague = null;
    sfx.pick();
    renderAll();
    return;
  }

  sim.previewOnboarding = false;
  const mgr = sim.managers[sim.activeManagerUid];
  const all5 = [...mgr.starters, ...mgr.subs].filter(Boolean);
  mgr.coiJudged = {};

  if (name === "dl_normal") {
    sim.event.label = "DL1 Weekend · Bohemia";
    sim.event.kind = "standard";
    sim.event.format = "KP";
    sim.event.weight = 1.0;
    sim.event.locked = false;
    sim.event.prize_token = "double_bonus";
    all5.forEach((id, i) => { sim.perf[id] = defaultPerf(i); });
  } else if (name === "star_captain") {
    sim.event.label = "DL2 Weekend · Star Captain";
    sim.event.kind = "standard";
    sim.event.format = "KP";
    sim.event.weight = 1.0;
    sim.event.locked = false;
    sim.event.prize_token = "star_captain";
    all5.forEach((id, i) => { sim.perf[id] = defaultPerf(i); });
    if (all5[0]) sim.perf[all5[0]] = { ...getPerf(all5[0]), attended: true, rounds: 4, z: 1.9, wins: 4, imbalanced: 1, giantKiller: 1 };
    switchTmTab("league");
  } else if (name === "tryouts") {
    sim.event.label = "Czech NT Tryouts (Winter Finale)";
    sim.event.kind = "tryouts";
    sim.event.format = "WSDC";
    sim.event.weight = 1.0;
    sim.event.locked = false;
    sim.event.prize_token = "triple_captain";
    if (all5[0]) sim.perf[all5[0]] = { ...getPerf(all5[0]), tryoutsTier: "nt_selected" };
    if (all5[1]) sim.perf[all5[1]] = { ...getPerf(all5[1]), tryoutsTier: "eurosdc_backups" };
    if (all5[2]) sim.perf[all5[2]] = { ...getPerf(all5[2]), tryoutsTier: "none" };
    if (all5[3]) sim.perf[all5[3]] = { ...getPerf(all5[3]), tryoutsTier: "attendees" };
  } else if (name === "wsdc") {
    sim.event.label = "WSDC 2027 (Summer Finale)";
    sim.event.kind = "wsdc";
    sim.event.format = "WSDC";
    sim.event.weight = 2.0;
    sim.event.locked = false;
    sim.event.prize_token = "triple_captain";
    if (all5[0]) sim.perf[all5[0]] = { ...getPerf(all5[0]), attended: true, rounds: 6, z: 1.6, wins: 5, imbalanced: 1, giantKiller: 1, breakTier: "partial_double_octos" };
    if (all5[1]) sim.perf[all5[1]] = { ...getPerf(all5[1]), attended: true, rounds: 6, z: 0.9, wins: 4, imbalanced: 0, giantKiller: 1, breakTier: "octos" };
  } else if (name === "autosub_autopilot") {
    sim.event.label = "Auto-Sub & Autopilot Showcase";
    sim.event.kind = "standard";
    sim.event.format = "KP";
    sim.event.weight = 1.0;
    sim.event.prize_token = "autopilot";
    if (all5[0]) sim.perf[all5[0]] = { ...getPerf(all5[0]), attended: true, rounds: 4, z: -0.2, wins: 1, imbalanced: 0, giantKiller: 0 };
    if (all5[2]) sim.perf[all5[2]] = { ...getPerf(all5[2]), attended: false, rounds: 0 };
    if (all5[3]) sim.perf[all5[3]] = { ...getPerf(all5[3]), attended: true, rounds: 4, z: 1.9, wins: 4, imbalanced: 2, giantKiller: 2 };
  } else if (name === "judge_coi") {
    sim.event.label = "Judge COI Neutralizer Demo";
    sim.event.kind = "standard";
    sim.event.format = "KP";
    sim.event.weight = 1.0;
    sim.event.prize_token = "free_transfer";
    if (all5[0]) {
      sim.perf[all5[0]] = { ...getPerf(all5[0]), attended: true, rounds: 4, z: 1.8, wins: 4, imbalanced: 1, giantKiller: 1 };
      mgr.coiJudged[all5[0]] = 2;
    }
  }
  sfx.pick();
  renderAll();
}

// ---------------------------------------------------------------------------
// Active Manager Tactile Roster Mutations (Same Physics & Rules as Live Hub!)
// ---------------------------------------------------------------------------

function activeMgr() {
  return sim.managers[sim.activeManagerUid];
}

function getSlotVal(mgr, group, idx) {
  return group === "starter" ? mgr.starters[idx] : mgr.subs[idx];
}

function setSlotVal(mgr, group, idx, val) {
  if (group === "starter") mgr.starters[idx] = val;
  else mgr.subs[idx] = val;
}

function currentSimCapIdx(mgr) {
  return resolveFormationOrder(mgr.starters, mgr.captainId).topIdx;
}

function canDropSim(source, target) {
  if (sim.event.locked) return { ok: false, reason: "Simulated lock active." };
  const mgr = activeMgr();
  const capSlotIdx = currentSimCapIdx(mgr);
  const targetIsCap = target.group === "starter" && target.idx === capSlotIdx;

  const incoming = sim.debatersById.get(source.debaterId);
  if (!incoming) return { ok: false, reason: "Unknown debater." };

  if (targetIsCap && hasGoldStar(incoming)) {
    return {
      ok: false,
      reason: "Captains can't have WSDC stars.",
    };
  }
  if (source.kind === "slot") {
    const srcIsCap = source.group === "starter" && source.idx === capSlotIdx;
    if (srcIsCap) {
      const dstId = getSlotVal(mgr, target.group, target.idx);
      const dstDeb = dstId ? sim.debatersById.get(dstId) : null;
      if (dstDeb && hasGoldStar(dstDeb)) {
        return { ok: false, reason: "Captains can't have WSDC stars." };
      }
    }
    return { ok: true };
  }

  const all = [...mgr.starters, ...mgr.subs].filter(Boolean);
  if (all.includes(source.debaterId)) return { ok: false, reason: "Already in squad." };
  const displacedId = getSlotVal(mgr, target.group, target.idx);
  const displaced = displacedId ? sim.debatersById.get(displacedId) : null;
  const curCost = all.reduce((s, id) => s + ((sim.debatersById.get(id) || {})._price || 0), 0);
  const nextCost = Math.round((curCost - (displaced ? displaced._price : 0) + incoming._price) * 10) / 10;
  if (nextCost > DEFAULT_BUDGET + 1e-9) {
    return { ok: false, reason: `Over 100.0M cap by +${(nextCost - DEFAULT_BUDGET).toFixed(1)}M.` };
  }
  return { ok: true };
}

function handleSimDrop(source, target) {
  const chk = canDropSim(source, target);
  if (!chk.ok) {
    sfx.reject();
    const pitchRoot = $("tm-pitch-mount");
    const sock = pitchRoot && pitchRoot.querySelector(`[data-shield-socket="${target.group}:${target.idx}"]`);
    if (sock) triggerSocketRejectFlash(sock, chk.reason);
    setTmToast(chk.reason, "warn");
    return;
  }

  const mgr = activeMgr();
  const pitchRoot = $("tm-pitch-mount");
  const prevRects = captureSocketRects(pitchRoot);
  const wasFull = [...mgr.starters, ...mgr.subs].filter(Boolean).length === 5;
  const capSlotIdx = currentSimCapIdx(mgr);
  const targetIsCap = target.group === "starter" && target.idx === capSlotIdx;

  let landedId = null;
  let promotedCap = false;

  if (source.kind === "slot") {
    const srcVal = getSlotVal(mgr, source.group, source.idx);
    const dstVal = getSlotVal(mgr, target.group, target.idx);
    setSlotVal(mgr, target.group, target.idx, srcVal);
    setSlotVal(mgr, source.group, source.idx, dstVal);
    landedId = srcVal;

    const srcDeb = srcVal ? sim.debatersById.get(srcVal) : null;
    const dstDeb = dstVal ? sim.debatersById.get(dstVal) : null;
    if (targetIsCap && srcVal && srcDeb && !hasGoldStar(srcDeb)) {
      mgr.captainId = srcVal;
      promotedCap = true;
    } else if (source.group === "starter" && source.idx === capSlotIdx) {
      mgr.captainId = dstVal && dstDeb && !hasGoldStar(dstDeb) ? dstVal : firstNonStarStarter(mgr.starters);
      promotedCap = Boolean(mgr.captainId);
    } else if (!mgr.captainId || !mgr.starters.includes(mgr.captainId)) {
      mgr.captainId = firstNonStarStarter(mgr.starters);
    }
  } else if (source.kind === "market") {
    const incDeb = sim.debatersById.get(source.debaterId);
    setSlotVal(mgr, target.group, target.idx, source.debaterId);
    landedId = source.debaterId;
    if (incDeb && !hasGoldStar(incDeb) && (targetIsCap || (!mgr.captainId && target.group === "starter"))) {
      mgr.captainId = source.debaterId;
      promotedCap = true;
    }
    sim.marketSheetOpen = false;
    sim.targetSlot = null;
  }

  renderAll();

  const deb = landedId ? sim.debatersById.get(landedId) : null;
  const sock = pitchRoot && pitchRoot.querySelector(`[data-shield-socket="${target.group}:${target.idx}"]`);
  const isCapNow = Boolean(landedId && landedId === mgr.captainId && target.group === "starter");
  if (sock) {
    triggerSocketImpact(sock, {
      color: debaterSparkColor(deb, isCapNow),
      isCaptain: isCapNow,
      sparkCount: isCapNow ? 12 : 10,
    });
  }
  playFlipSwaps(pitchRoot, prevRects, landedId);

  const nowFull = [...mgr.starters, ...mgr.subs].filter(Boolean).length === 5;
  if (!wasFull && nowFull) {
    sfx.complete();
    triggerSquadCompleteWave(pitchRoot);
  } else if (promotedCap) {
    sfx.captain();
  } else if (source.kind === "slot") {
    sfx.swap();
  } else {
    sfx.thud();
  }
}

// ---------------------------------------------------------------------------
// Rendering Both Panes
// ---------------------------------------------------------------------------

function renderTmSoundButton() {
  const btn = $("tm-sfx-toggle");
  if (!btn) return;
  const on = sfx.isEnabled();
  clear(btn);
  btn.appendChild(svgIcon(on ? "soundOn" : "soundOff", 15));
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.classList.toggle("is-active", on);
}

function renderAll() {
  renderTmSoundButton();
  const pickemSummary = gradeLeaguePickems();
  const receiptsByUid = {};
  Object.values(sim.managers).forEach((m) => {
    receiptsByUid[m.uid] = scoreManager(m, pickemSummary);
  });
  const compiledLeague = buildSimulatedCompiledLeague(pickemSummary, receiptsByUid);

  renderLeftSharedUI(pickemSummary, receiptsByUid, compiledLeague);
  renderRightControlDeck();
}

function renderLeftSharedUI(pickemSummary, receiptsByUid, compiledLeague) {
  const mgr = activeMgr();
  const myRec = receiptsByUid[mgr.uid];

  const onbToggleBtn = $("btn-tm-preview-onb");
  if (onbToggleBtn) {
    onbToggleBtn.textContent = sim.previewOnboarding ? "Exit Onboarding Preview" : "Preview Onboarding";
  }

  const pills = $("tm-mgr-pills");
  clear(pills);
  Object.values(sim.managers).forEach((m) => {
    const b = el("button", "tm-mgr-pill", m.name + (m.caBanned ? " [CA]" : ""));
    b.type = "button";
    if (m.uid === sim.activeManagerUid) b.classList.add("is-active");
    b.addEventListener("click", () => {
      sfx.pick();
      sim.activeManagerUid = m.uid;
      sim.selectedScorecardUid = m.uid;
      renderAll();
    });
    pills.appendChild(b);
  });

  // Prominent Onboarding Preview Mode (Sign-In Gate -> Step 1 -> Step 2)
  const onbWrap = $("tm-onboarding-wrap");
  const onbMount = $("tm-onboarding-mount");
  const hubWrap = $("tm-hub-wrap");

  if (sim.previewOnboarding) {
    onbWrap.classList.remove("hidden");
    hubWrap.classList.add("hidden");

    document.querySelectorAll("[data-onb-jump]").forEach((btn) => {
      btn.classList.toggle("is-active", btn.dataset.onbJump === sim.onboardingMode);
    });

    if (sim.onboardingMode === "auth") {
      renderAuthGate(onbMount, {
        onSignIn: () => {
          sfx.pick();
          sim.onboardingMode = "step1";
          renderAll();
        },
      });
    } else {
      const pinned = getPinnedDebaterForSim();
      renderOnboardingFlow(onbMount, {
        step: sim.onboardingMode === "step1" ? 1 : 2,
        profile: {
          display_name: (pinned && pinned.display_name) || mgr.name,
          linked_debater_id: pinned ? pinned.id : null,
        },
        debaters: sim.debaters,
        createdLeague: sim.onboardingCreatedLeague,
        onStepChange: (s) => {
          sim.onboardingMode = s === 1 ? "step1" : "step2";
          renderAll();
        },
        onSaveProfile: ({ display_name }) => {
          mgr.name = display_name;
          sim.onboardingMode = "step2";
          sfx.pick();
          renderAll();
        },
        onCreateLeague: (name) => {
          sim.onboardingCreatedLeague = { name, invite_code: "SIM420" };
          sfx.save();
          renderAll();
        },
        onJoinLeague: (code) => {
          setTmToast(`Simulated joining league ${code}!`, "ok");
          sim.previewOnboarding = false;
          renderAll();
        },
        onSkip: () => {
          sim.previewOnboarding = false;
          renderAll();
        },
        onFinish: () => {
          sim.onboardingCreatedLeague = null;
          sim.previewOnboarding = false;
          renderAll();
        },
      });
    }
    renderStickySaveBar($("tm-save-bar"), { visible: false });
    return;
  }

  onbWrap.classList.add("hidden");
  hubWrap.classList.remove("hidden");

  // Loud Current Tournament Proclamation Banner
  const simEventObj = {
    ...sim.event,
    lock_at: sim.event.locked ? new Date(Date.now() - 3600000).toISOString() : sim.event.lock_at,
  };
  renderCurrentTournamentBanner($("tm-tournament-hero"), {
    splitId: sim.event.kind === "wsdc" || sim.event.kind === "eurosdc" ? "summer" : "winter",
    event: simEventObj,
    locked: sim.event.locked,
  });

  // Tab badges
  const filled = [...mgr.starters, ...mgr.subs].filter(Boolean).length;
  $("tm-badge-roster").textContent = `${filled}/5`;
  $("tm-badge-roster").classList.toggle("is-complete", filled === 5);
  const ans = sim.event.pickems.filter((q) => Boolean(mgr.pickemAnswers[q.id])).length;
  $("tm-badge-pickems").textContent = `${ans}/${sim.event.pickems.length}`;
  $("tm-badge-pickems").classList.toggle("is-complete", ans === sim.event.pickems.length);
  $("tm-badge-pts").textContent = `${myRec.final_points.toFixed(1)} pts`;

  // Tab 1: Shared Pitch + Slide-up Market Sheet
  const pitchRoot = $("tm-pitch-mount");
  const capSlotIdx = currentSimCapIdx(mgr);
  const isTargetingCaptain = Boolean(
    sim.targetSlot && sim.targetSlot.group === "starter" && sim.targetSlot.idx === capSlotIdx
  );

  renderPitchView(pitchRoot, {
    event: simEventObj,
    locked: sim.event.locked,
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
    freeTransfers: mgr.freeTransfers,
    activeTargetSlot: sim.targetSlot,
    showOpenMarketBtn: true,
    dragScopeRoot: pitchRoot,
    onSelectSlot: (slot) => {
      sim.targetSlot = { group: slot.group, idx: slot.idx };
      sim.marketSheetOpen = true;
      renderAll();
    },
    onRemoveSlot: (group, idx) => {
      const rm = getSlotVal(mgr, group, idx);
      setSlotVal(mgr, group, idx, null);
      if (mgr.captainId === rm) mgr.captainId = firstNonStarStarter(mgr.starters);
      sim.targetSlot = { group, idx };
      sfx.pick();
      renderAll();
    },
    onMakeCaptain: (debId) => {
      const deb = sim.debatersById.get(debId);
      if (deb && hasGoldStar(deb)) {
        sfx.reject();
        setTmToast("WSDC-starred debaters cannot be Captain (unless you win Star Captain).", "warn");
        return;
      }
      const prevRects = captureSocketRects(pitchRoot);
      mgr.captainId = debId;
      renderAll();
      playFlipSwaps(pitchRoot, prevRects);
      const capIdx = mgr.starters.indexOf(debId);
      const sock = pitchRoot.querySelector(`[data-shield-socket="starter:${capIdx}"]`);
      if (sock) triggerSocketImpact(sock, { color: "#d1d626", isCaptain: true, sparkCount: 12 });
      sfx.captain();
    },
    onPromoteSub: (subIdx) => {
      const prevRects = captureSocketRects(pitchRoot);
      const tIdx = mgr.starters.findIndex((s) => s !== mgr.captainId);
      const sIdx = tIdx >= 0 ? tIdx : 2;
      const prevS = mgr.starters[sIdx];
      mgr.starters[sIdx] = mgr.subs[subIdx];
      mgr.subs[subIdx] = prevS;
      if (!mgr.captainId || !mgr.starters.includes(mgr.captainId)) {
        mgr.captainId = firstNonStarStarter(mgr.starters);
      }
      renderAll();
      playFlipSwaps(pitchRoot, prevRects);
      sfx.swap();
    },
    onSwapSubsOrder: () => {
      const prevRects = captureSocketRects(pitchRoot);
      const tmp = mgr.subs[0];
      mgr.subs[0] = mgr.subs[1];
      mgr.subs[1] = tmp;
      renderAll();
      playFlipSwaps(pitchRoot, prevRects);
      sfx.swap();
    },
    onCanDropOnSocket: canDropSim,
    onDropOnSocket: handleSimDrop,
    onRejectDrag: (reason) => setTmToast(reason, "warn"),
    onOpenMarket: () => {
      sim.targetSlot = null;
      sim.marketSheetOpen = true;
      renderAll();
    },
  });

  $("tm-sheet-backdrop").classList.toggle("hidden", !sim.marketSheetOpen);
  renderMarketPanel($("tm-market-mount"), {
    debaters: sim.debaters,
    debatersById: sim.debatersById,
    starters: mgr.starters,
    subs: mgr.subs,
    locked: sim.event.locked,
    targetSlot: sim.targetSlot,
    isTargetingCaptain,
    filters: sim.marketFilters,
    isSheetMode: true,
    isSheetOpen: sim.marketSheetOpen,
    dragScopeRoot: pitchRoot,
    onFilterChange: (patch) => {
      sim.marketFilters = { ...sim.marketFilters, ...patch };
      renderAll();
    },
    onPickDebater: (debId, slot) => {
      const deb = sim.debatersById.get(debId);
      let target =
        slot ||
        (mgr.starters.indexOf(null) !== -1
          ? { group: "starter", idx: mgr.starters.indexOf(null) }
          : mgr.subs.indexOf(null) !== -1
            ? { group: "sub", idx: mgr.subs.indexOf(null) }
            : null);
      if (!target) {
        setTmToast("Squad is full — click any debater in your lineup to swap them.", "warn");
        return;
      }
      if (!slot && deb && hasGoldStar(deb) && target.group === "starter" && target.idx === capSlotIdx) {
        const altS = mgr.starters.findIndex((s, i) => s === null && i !== capSlotIdx);
        if (altS !== -1) target = { group: "starter", idx: altS };
      }
      handleSimDrop({ kind: "market", debaterId: debId }, target);
    },
    onClearTargetSlot: () => {
      sim.targetSlot = null;
      renderAll();
    },
    onCloseSheet: () => {
      sim.marketSheetOpen = false;
      renderAll();
    },
    onCanDropOnSocket: canDropSim,
    onDropOnSocket: handleSimDrop,
    onRejectDrag: (reason) => setTmToast(reason, "warn"),
  });

  // Tab 2: Pick'ems & Trophy Card
  renderPickemsView($("tm-pickems-mount"), {
    event: simEventObj,
    locked: sim.event.locked,
    pickemAnswers: mgr.pickemAnswers,
    pickemLeaderboard: compiledLeague.pickem_leaderboard,
    currentUid: mgr.uid,
    winnerUids: pickemSummary.winners,
    onSelectAnswer: (qid, val) => {
      mgr.pickemAnswers[qid] = val;
      renderAll();
    },
  });

  // Tab 3: League Standings & Matchday Scorecard
  renderLeagueView($("tm-league-mount"), {
    splitId: sim.event.kind === "wsdc" || sim.event.kind === "eurosdc" ? "summer" : "winter",
    leagueMeta: { name: "Sandbox Friends League", invite_code: "SIM420" },
    compiledLeague,
    events: [simEventObj],
    eventOrder: [sim.event.event_id],
    selectedManagerUid: sim.selectedScorecardUid,
    selectedScorecardEventId: sim.event.event_id,
    currentUid: mgr.uid,
    debatersById: sim.debatersById,
    onSelectManager: (uid) => {
      sim.selectedScorecardUid = uid;
      sim.activeManagerUid = uid;
      renderAll();
    },
    onSelectScorecardEvent: () => {},
  });

  // Sticky Save Bar & Non-CA Modal
  const dirty = getManagerDirty(mgr);
  const check = validateRoster({
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
  });
  const diff = computeTransferDiff(mgr.prevRoster, [...mgr.starters, ...mgr.subs].filter(Boolean));
  const paidSwaps = Math.max(0, diff.transferCount - mgr.freeTransfers);
  const estPenalty = paidSwaps * EXTRA_TRANSFER_COST;

  const filledCount = [...mgr.starters, ...mgr.subs].filter(Boolean).length;
  const isSavedClean = !dirty.isDirty && filledCount === 5 && check.valid && mgr.nonCaAttested;
  renderStickySaveBar($("tm-save-bar"), {
    visible:
      !sim.event.locked &&
      (sim.activeTab === "roster" ||
        (sim.activeTab === "pickems" && (dirty.pickemsChanged || filledCount === 5))),
    rosterValid: check.valid,
    rosterError: check.errors[0] || "",
    filledCount,
    isSavedClean,
    isDraftOnly: false,
    transferCount: diff.transferCount,
    paidSwaps,
    estPenalty,
    onDiscard: dirty.isDirty
      ? () => {
          if (mgr.savedSnapshot) {
            const snap = JSON.parse(mgr.savedSnapshot);
            mgr.starters = [...snap.starters];
            mgr.subs = [...snap.subs];
            mgr.captainId = snap.captainId;
            mgr.pickemAnswers = { ...snap.pickemAnswers };
            sfx.pick();
            renderAll();
          }
        }
      : null,
    onSaveClick: () => {
      if (!mgr.nonCaAttested) {
        sim.nonCaModalOpen = true;
        renderAll();
        return;
      }
      snapshotManagerSaved(mgr);
      sfx.save();
      setTmToast("Simulated entry saved locally (zero Firestore writes)!", "ok");
      renderAll();
    },
  });

  renderNonCaModal($("tm-non-ca-modal"), {
    isOpen: sim.nonCaModalOpen,
    eventLabel: sim.event.label,
    totalCost: check.totalCost,
    transferCount: diff.transferCount,
    estPenalty,
    pickemsAnswered: ans,
    pickemsTotal: sim.event.pickems.length,
    onCancel: () => {
      sim.nonCaModalOpen = false;
      renderAll();
    },
    onConfirm: () => {
      mgr.nonCaAttested = true;
      sim.nonCaModalOpen = false;
      snapshotManagerSaved(mgr);
      sfx.save();
      setTmToast("Non-CA attested & simulated entry saved locally!", "ok");
      renderAll();
    },
  });
}

function renderRightControlDeck() {
  const mgr = activeMgr();

  $("ctrl-kind").value = sim.event.kind;
  $("ctrl-format").value = sim.event.format;
  $("ctrl-weight").value = String(sim.event.weight);
  $("ctrl-token").value = sim.event.prize_token;
  $("ctrl-locked").checked = sim.event.locked;
  $("ctrl-ca-ban").checked = mgr.caBanned;
  $("ctrl-onboarding").checked = sim.previewOnboarding;
  $("ctrl-unattested").checked = !mgr.nonCaAttested;
  $("ctrl-free-ft").value = String(mgr.freeTransfers);

  const gradeBox = $("ctrl-pickem-grades");
  clear(gradeBox);
  sim.event.pickems.forEach((q) => {
    const lbl = el("label", "tm-tiny-label");
    lbl.appendChild(el("span", "", `Correct answer · ${q.prompt}`));
    const sel = el("select", "tm-num-input");
    q.options.forEach((o) => {
      const opt = el("option", "", o);
      opt.value = o;
      sel.appendChild(opt);
    });
    sel.value = q.correct_option;
    sel.addEventListener("change", (e) => {
      q.correct_option = e.target.value;
      renderAll();
    });
    lbl.appendChild(sel);
    gradeBox.appendChild(lbl);
  });

  const perfBox = $("ctrl-debater-perfs");
  clear(perfBox);
  const all5 = [...mgr.starters, ...mgr.subs].filter(Boolean);

  all5.forEach((id) => {
    const d = sim.debatersById.get(id);
    const p = getPerf(id);
    const card = el("div", "tm-deb-sim-card");

    const head = el("div", "tm-deb-sim-head");
    head.appendChild(el("span", "", d ? d.display_name : id));
    const attLbl = el("label", "tm-check-inline");
    const attChk = el("input");
    attChk.type = "checkbox";
    attChk.checked = p.attended;
    attChk.addEventListener("change", (e) => {
      p.attended = e.target.checked;
      renderAll();
    });
    attLbl.appendChild(attChk);
    attLbl.appendChild(el("span", "", "Attended"));
    head.appendChild(attLbl);
    card.appendChild(head);

    const makeNum = (label, val, step, min, max, onChange) => {
      const w = el("label", "tm-tiny-label");
      w.appendChild(el("span", "", label));
      const inp = el("input", "tm-num-input");
      inp.type = "number";
      inp.step = String(step);
      inp.min = String(min);
      inp.max = String(max);
      inp.value = String(val);
      inp.addEventListener("change", (e) => {
        onChange(Number(e.target.value));
        renderAll();
      });
      w.appendChild(inp);
      return w;
    };

    const r1 = el("div", "tm-sim-row");
    r1.appendChild(makeNum("Rounds", p.rounds, 1, 0, 10, (v) => { p.rounds = v; }));
    r1.appendChild(makeNum("Speaker Z", p.z, 0.1, -3, 4, (v) => { p.z = v; }));
    r1.appendChild(makeNum(sim.event.format === "BP" ? "BP 1sts" : "Wins", p.wins, 1, 0, 10, (v) => { p.wins = v; }));
    card.appendChild(r1);

    const r2 = el("div", "tm-sim-row");
    r2.appendChild(makeNum("Won imbalanced motion", p.imbalanced, 1, 0, 6, (v) => { p.imbalanced = v; }));
    r2.appendChild(makeNum("Defeated a top scorer", p.giantKiller, 1, 0, 6, (v) => { p.giantKiller = v; }));
    r2.appendChild(makeNum("COI Rds Judged", mgr.coiJudged[id] || 0, 1, 0, 6, (v) => { mgr.coiJudged[id] = v; }));
    card.appendChild(r2);

    const r3 = el("div", "tm-sim-row");
    const synLbl = el("label", "tm-tiny-label");
    synLbl.appendChild(el("span", "", "Synergy Grp"));
    const synInp = el("input", "tm-num-input");
    synInp.type = "text";
    synInp.maxLength = 4;
    synInp.value = p.synergyGroup || "";
    synInp.placeholder = "e.g. A";
    synInp.addEventListener("change", (e) => {
      p.synergyGroup = e.target.value;
      renderAll();
    });
    synLbl.appendChild(synInp);
    r3.appendChild(synLbl);

    const tryLbl = el("label", "tm-tiny-label");
    tryLbl.appendChild(el("span", "", "Tryouts Tier"));
    const trySel = el("select", "tm-num-input");
    [
      ["none", "None (0)"],
      ["attendees", "Attendee (+5)"],
      ["eurosdc_backups", "EuroSDC (+10)"],
      ["nt_selected", "NT (+20)"],
    ].forEach(([val, txt]) => {
      const o = el("option", "", txt);
      o.value = val;
      trySel.appendChild(o);
    });
    trySel.value = p.tryoutsTier;
    trySel.addEventListener("change", (e) => {
      p.tryoutsTier = e.target.value;
      renderAll();
    });
    tryLbl.appendChild(trySel);
    r3.appendChild(tryLbl);

    const brkLbl = el("label", "tm-tiny-label");
    brkLbl.appendChild(el("span", "", "Break Tier"));
    const brkSel = el("select", "tm-num-input");
    [
      ["none", "None"],
      ["partial_double_octos", "PDO (+4)"],
      ["octos", "Octos (+8/+2)"],
      ["quarters", "QF (+14/+4)"],
      ["semis", "SF (+20/+6)"],
      ["finals", "Finals (+26/+10)"],
      ["champion", "Champ (+32/+12)"],
    ].forEach(([val, txt]) => {
      const o = el("option", "", txt);
      o.value = val;
      brkSel.appendChild(o);
    });
    brkSel.value = p.breakTier;
    brkSel.addEventListener("change", (e) => {
      p.breakTier = e.target.value;
      renderAll();
    });
    brkLbl.appendChild(brkSel);
    r3.appendChild(brkLbl);

    card.appendChild(r3);
    perfBox.appendChild(card);
  });
}

function switchTmTab(tab) {
  sim.activeTab = tab;
  sfx.pick();
  document.querySelectorAll("[data-tm-tab]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.tmTab === tab);
  });
  document.querySelectorAll("[data-tm-panel]").forEach((p) => {
    p.classList.toggle("hidden", p.dataset.tmPanel !== tab);
  });
  renderAll();
}

// ---------------------------------------------------------------------------
// Wiring & Password Gate ("brolsan")
// ---------------------------------------------------------------------------

function bindControls() {
  $("tm-sfx-toggle").addEventListener("click", () => {
    sfx.toggle();
    renderTmSoundButton();
  });

  $("btn-tm-preview-onb").addEventListener("click", () => {
    sim.previewOnboarding = !sim.previewOnboarding;
    if (sim.previewOnboarding) {
      sim.onboardingMode = "auth";
      sim.onboardingCreatedLeague = null;
    }
    sfx.pick();
    renderAll();
  });

  $("btn-exit-onb-preview").addEventListener("click", () => {
    sim.previewOnboarding = false;
    renderAll();
  });

  document.querySelectorAll("[data-onb-jump]").forEach((btn) => {
    btn.addEventListener("click", () => {
      sim.onboardingMode = btn.dataset.onbJump;
      sim.onboardingCreatedLeague = null;
      sfx.pick();
      renderAll();
    });
  });

  document.querySelectorAll("[data-tm-tab]").forEach((b) => {
    b.addEventListener("click", () => switchTmTab(b.dataset.tmTab));
  });

  document.querySelectorAll("[data-preset]").forEach((b) => {
    b.addEventListener("click", () => applyPreset(b.dataset.preset));
  });

  $("ctrl-kind").addEventListener("change", (e) => {
    sim.event.kind = e.target.value;
    if (sim.event.kind === "wsdc") sim.event.weight = 2.0;
    else if (sim.event.kind === "eurosdc") sim.event.weight = 1.5;
    else sim.event.weight = 1.0;
    renderAll();
  });

  $("ctrl-format").addEventListener("change", (e) => {
    sim.event.format = e.target.value;
    renderAll();
  });

  $("ctrl-weight").addEventListener("change", (e) => {
    sim.event.weight = Number(e.target.value);
    renderAll();
  });

  $("ctrl-token").addEventListener("change", (e) => {
    sim.event.prize_token = e.target.value;
    renderAll();
  });

  $("ctrl-locked").addEventListener("change", (e) => {
    sim.event.locked = e.target.checked;
    renderAll();
  });

  $("ctrl-ca-ban").addEventListener("change", (e) => {
    activeMgr().caBanned = e.target.checked;
    renderAll();
  });

  $("ctrl-onboarding").addEventListener("change", (e) => {
    sim.previewOnboarding = e.target.checked;
    sim.onboardingMode = "auth";
    sim.onboardingCreatedLeague = null;
    renderAll();
  });

  $("ctrl-unattested").addEventListener("change", (e) => {
    activeMgr().nonCaAttested = !e.target.checked;
    renderAll();
  });

  $("ctrl-free-ft").addEventListener("change", (e) => {
    activeMgr().freeTransfers = Math.max(0, Number(e.target.value) || 0);
    renderAll();
  });

  $("btn-snapshot-prev").addEventListener("click", () => {
    const m = activeMgr();
    m.prevRoster = [...m.starters, ...m.subs].filter(Boolean);
    $("tm-snapshot-note").textContent = "Event 1 snapshotted — swapping debaters now tests free vs. −8 pt transfers!";
    renderAll();
  });

  $("btn-clear-prev").addEventListener("click", () => {
    activeMgr().prevRoster = null;
    $("tm-snapshot-note").textContent = "";
    renderAll();
  });

  $("tm-sheet-backdrop").addEventListener("click", () => {
    sim.marketSheetOpen = false;
    renderAll();
  });

  $("tm-non-ca-modal").addEventListener("click", (e) => {
    if (e.target === $("tm-non-ca-modal")) {
      sim.nonCaModalOpen = false;
      renderAll();
    }
  });
}

async function initSandbox() {
  const resp = await fetch("./data/debaters.json", { cache: "no-cache" });
  const data = await resp.json();
  const genMs = data.generated_at ? Date.parse(data.generated_at) : Date.now();
  const refMs = Number.isFinite(genMs) ? genMs : Date.now();
  const refYear = new Date(refMs).getUTCFullYear();

  sim.debaters = (data.debaters || []).map((d) => {
    const lastKpWsMs = computeLastKpWsMs(d, refYear);
    return {
      ...d,
      _price: priceFromOvr(d.overall_rating),
      _tourns: debaterTournamentCount(d),
      _eligible: isDraftEligible(d),
      _lastKpWsMs: lastKpWsMs,
      _isLegacy: isLegacyDebater({ ...d, _lastKpWsMs: lastKpWsMs }, { refMs, refYear }),
      _search: normalizeSearch(d.display_name),
    };
  });
  sim.debatersById = new Map(sim.debaters.map((d) => [d.id, d]));
  seedRealisticRosters();
  bindControls();
  renderAll();
}

function bootGate() {
  const form = $("tm-pass-form");
  const input = $("tm-pass-input");
  const err = $("tm-pass-err");

  const unlock = async () => {
    $("tm-gate").classList.add("hidden");
    $("tm-workspace").classList.remove("hidden");
    try {
      await initSandbox();
    } catch (e) {
      err.textContent = `Could not load debaters dataset: ${e.message}`;
    }
  };

  if (sessionStorage.getItem("karticky_tm_unlocked") === "1") {
    unlock();
    return;
  }

  form.addEventListener("submit", (e) => {
    e.preventDefault();
    if (input.value.trim() === TEST_PASSWORD) {
      sessionStorage.setItem("karticky_tm_unlocked", "1");
      unlock();
    } else {
      err.textContent = "Incorrect password.";
      input.select();
    }
  });
}

bootGate();
