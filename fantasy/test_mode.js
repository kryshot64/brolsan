/**
 * Buzernat v4.0 Fantasy Sandbox & Lifecycle Simulator (password: "brolsan").
 *
 * Features:
 *  - Full fake tournament lifecycle: Schedule -> Start (Lock) -> Evaluate (Score + Reveal)
 *  - Multi-tournament split simulation (cumulative standings, rank deltas, transfers, Pick'ems FT)
 *  - 1:1 Native Display Mode ("Hide Test Screen", shortcut Shift+T) mirroring fantasy.html
 *  - Zero Firestore writes; strict safe DOM APIs only (createElement / textContent).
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
} from "./pricing.js?v=10";
import {
  clear,
  debaterSparkColor,
  el,
  formatCountdown,
  formatFantasyPoints,
  friendlyEventLabel,
  friendlySplitLabel,
  parseEventLockDate,
  svgIcon,
} from "./ui_dom.js?v=10";
import {
  captureSocketRects,
  playFlipSwaps,
  sfx,
  triggerSocketImpact,
  triggerSocketRejectFlash,
  triggerSquadCompleteWave,
} from "./ui_motion.js?v=11";
import {
  renderAuthGate,
  renderLeagueProfileModal,
  renderOnboardingFlow,
} from "./ui_onboarding.js?v=11";
import {
  renderCurrentTournamentBanner,
  renderMobileSlotActionSheet,
  renderPitchView,
  renderStickySaveBar,
  resolveFormationOrder,
} from "./ui_pitch.js?v=11";
import { renderMarketPanel } from "./ui_market.js?v=11";
import { renderPickemsView } from "./ui_pickems.js?v=11";
import { renderLeagueView } from "./ui_league.js?v=10";
import { shareH2HCard, shareScorecardCard, shareSquadCard } from "./share_card.js?v=10";
import { renderMatchdayReveal } from "./ui_reveal.js?v=10";

const TEST_PASSWORD = "brolsan";
const PINNED_STORAGE_KEY = "karticky_pinned_debater_id";
const $ = (id) => document.getElementById(id);

const TRYOUTS_PTS = { none: 0, attendees: 5, eurosdc_backups: 10, nt_selected: 20 };

function speakerPerfPts(z) {
  if (z === null || !Number.isFinite(z)) return 0;
  if (z < 0.0) return 0;
  if (z < 0.5) return 1;
  if (z < 1.0) return 2;
  if (z < 1.5) return 3;
  if (z < 2.0) return 5;
  if (z < 2.5) return 7;
  return 9;
}

function parseNumericGuess(raw) {
  if (raw === null || raw === undefined || typeof raw === "boolean") return null;
  const s = String(raw).trim().replace(",", ".");
  if (!s) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function splitForKind(kind) {
  return kind === "wsdc" || kind === "eurosdc" ? "summer" : "winter";
}

function defaultWeightForKind(kind) {
  if (kind === "wsdc") return 2.0;
  if (kind === "eurosdc") return 1.5;
  return 1.0;
}

function defaultMondayUnlockIso(lockIso) {
  const base = lockIso ? new Date(lockIso) : new Date();
  const daysUntilMon = (8 - base.getDay()) % 7 || 7;
  const mon = new Date(base.getTime() + daysUntilMon * 86400000);
  mon.setHours(8, 0, 0, 0);
  return mon.toISOString();
}

function slugifyId(label, seq) {
  const base = normalizeSearch(label).replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return `${(base || "event").slice(0, 40)}_${seq}`;
}

function getPinnedDebaterForSim() {
  try {
    const id = window.localStorage.getItem(PINNED_STORAGE_KEY);
    return id ? sim.debatersById.get(id) || null : null;
  } catch (_err) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// In-Memory Sandbox State (Multi-Tournament Split + Native Display Toggle)
// ---------------------------------------------------------------------------

const sim = {
  debaters: [],
  debatersById: new Map(),

  // View mode
  testDeckHidden: false,
  activeManagerUid: "you",
  selectedScorecardUid: "you",
  activeTab: "roster",
  previewOnboarding: false,
  onboardingMode: "step1", // "auth" | "step1" | "step2"
  onboardingCreatedLeague: null,
  accountModalOpen: false,
  autoRevealOnEval: true,
  showAllManagersPerfs: false,

  // Pitch / Market / League UI state
  targetSlot: null,
  activeActionSlot: null,
  marketSheetOpen: false,
  scorecardSheetOpen: false,
  compareMode: false,
  revealEventId: null,
  marketFilters: {
    query: "",
    affordableOnly: false,
    fitAvgOnly: false,
    sort: "price_desc",
  },

  // Simulated Friend League (null if user leaves it via Account Modal)
  league: {
    invite_code: "SIM420",
    name: "Sandbox Friends League",
    member_uids: ["you", "bob", "cyril"],
  },

  // Simulated Season & Events (Schedule -> Start -> Evaluate)
  activeSplit: "winter",
  eventSeq: 0,
  events: [],
  selectedEventId: null,
  selectedScorecardEventId: null,

  // Simulated Managers
  managers: {
    you: {
      uid: "you",
      name: "You (Icon Build)",
      linked_debater_id: null,
      bonusFreeTransfers: 0,
      draftSquad: { starters: [null, null, null], subs: [null, null], captainId: null },
      // Working editor state for currently selected event (or draft if no events)
      starters: [null, null, null],
      subs: [null, null],
      captainId: null,
      pickemAnswers: {},
      hasSavedEntry: false,
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
    },
    bob: {
      uid: "bob",
      name: "Bob (2-WSDC Build)",
      linked_debater_id: null,
      bonusFreeTransfers: 0,
      draftSquad: { starters: [null, null, null], subs: [null, null], captainId: null },
      starters: [null, null, null],
      subs: [null, null],
      captainId: null,
      pickemAnswers: {},
      hasSavedEntry: false,
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
    },
    cyril: {
      uid: "cyril",
      name: "Cyril (3-Gold Build)",
      linked_debater_id: null,
      bonusFreeTransfers: 0,
      draftSquad: { starters: [null, null, null], subs: [null, null], captainId: null },
      starters: [null, null, null],
      subs: [null, null],
      captainId: null,
      pickemAnswers: {},
      hasSavedEntry: false,
      savedSig: "",
      savedPickemsSig: "",
      savedSnapshot: null,
    },
  },
};

let tmToastTimer = null;
let countdownTimer = null;

function setTmToast(msg, tone = "info", durationMs = 4000) {
  const box = $("tm-toast");
  if (!box) return;
  box.textContent = msg;
  box.dataset.tone = tone;
  box.classList.remove("hidden");
  if (tmToastTimer) window.clearTimeout(tmToastTimer);
  if (durationMs > 0) {
    tmToastTimer = window.setTimeout(() => box.classList.add("hidden"), durationMs);
  }
}

// Viewport helpers matching fantasy/app.js 1-to-1 when in Native Display Mode
function useMarketSheetMode() {
  if (typeof window === "undefined") return true;
  return !sim.testDeckHidden || window.innerWidth < 1040;
}

function useLeagueSheetMode() {
  return typeof window !== "undefined" && window.innerWidth < 960;
}

function useMobileSlotSheet() {
  return typeof window !== "undefined" && window.innerWidth <= 640;
}

function isDragEnabled() {
  if (typeof window === "undefined") return false;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  return !coarse;
}

function activeMgr() {
  return sim.managers[sim.activeManagerUid];
}

function getSelectedEvent() {
  if (!sim.selectedEventId) return null;
  return sim.events.find((e) => e.event_id === sim.selectedEventId) || null;
}

function getSplitEvents(splitId = sim.activeSplit) {
  return sim.events.filter((e) => e.split === splitId);
}

function isEventLocked(ev) {
  if (!ev) return false;
  return ev.status === "live" || ev.status === "evaluated";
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

function pickemsSig(answers) {
  const sorted = {};
  Object.keys(answers || {})
    .sort()
    .forEach((k) => {
      sorted[k] = answers[k];
    });
  return JSON.stringify(sorted);
}

function snapshotManagerSaved(mgr) {
  mgr.savedSig = JSON.stringify({ s: mgr.starters, b: mgr.subs, c: mgr.captainId });
  mgr.savedPickemsSig = pickemsSig(mgr.pickemAnswers);
  mgr.savedSnapshot = JSON.stringify({
    starters: [...mgr.starters],
    subs: [...mgr.subs],
    captainId: mgr.captainId,
    pickemAnswers: { ...mgr.pickemAnswers },
  });
}

function getManagerDirty(mgr) {
  const rChanged = JSON.stringify({ s: mgr.starters, b: mgr.subs, c: mgr.captainId }) !== mgr.savedSig;
  const pChanged = pickemsSig(mgr.pickemAnswers) !== mgr.savedPickemsSig;
  return { isDirty: rChanged || pChanged, rosterChanged: rChanged, pickemsChanged: pChanged };
}

function restoreManagerFromSaved(mgr) {
  if (!mgr.savedSnapshot) return;
  try {
    const snap = JSON.parse(mgr.savedSnapshot);
    mgr.starters = Array.isArray(snap.starters) ? [...snap.starters] : [null, null, null];
    mgr.subs = Array.isArray(snap.subs) ? [...snap.subs] : [null, null];
    mgr.captainId = snap.captainId || null;
    mgr.pickemAnswers = snap.pickemAnswers ? { ...snap.pickemAnswers } : {};
  } catch (_err) {
    // Ignore
  }
}

function loadManagerEditorForEvent(mgr, ev) {
  if (!ev) {
    const latestPrior = getLatestSavedRosterForManager(mgr);
    const d = mgr.draftEditedAfterEval ? mgr.draftSquad : latestPrior || mgr.draftSquad;
    mgr.starters = [d.starters[0] || null, d.starters[1] || null, d.starters[2] || null];
    mgr.subs = [d.subs[0] || null, d.subs[1] || null];
    mgr.captainId = d.captainId || firstNonStarStarter(mgr.starters);
    mgr.pickemAnswers = {};
    mgr.hasSavedEntry = [...mgr.starters, ...mgr.subs].filter(Boolean).length === 5;
    snapshotManagerSaved(mgr);
    return;
  }

  const entry = ev.entries && ev.entries[mgr.uid];
  if (entry) {
    mgr.starters = [entry.starters[0] || null, entry.starters[1] || null, entry.starters[2] || null];
    mgr.subs = [entry.subs[0] || null, entry.subs[1] || null];
    mgr.captainId = entry.captainId || firstNonStarStarter(mgr.starters);
    mgr.pickemAnswers = entry.pickemAnswers ? { ...entry.pickemAnswers } : {};
    mgr.hasSavedEntry = true;
  } else {
    // Carry forward from most recent prior event entry or draft squad (mirrors app.js)
    const fallback = getLatestSavedRosterForManager(mgr, ev.event_id) || mgr.draftSquad;
    mgr.starters = [fallback.starters[0] || null, fallback.starters[1] || null, fallback.starters[2] || null];
    mgr.subs = [fallback.subs[0] || null, fallback.subs[1] || null];
    mgr.captainId = fallback.captainId || firstNonStarStarter(mgr.starters);
    mgr.pickemAnswers = {};
    mgr.hasSavedEntry = false;
  }
  snapshotManagerSaved(mgr);
}

function syncAllManagersToSelectedEvent() {
  const ev = getSelectedEvent();
  Object.values(sim.managers).forEach((m) => loadManagerEditorForEvent(m, ev));
  sim.targetSlot = null;
  sim.activeActionSlot = null;
}

function getLatestSavedRosterForManager(mgr, beforeEventId = null) {
  let latest = null;
  for (const ev of sim.events) {
    if (beforeEventId && ev.event_id === beforeEventId) break;
    if (ev.entries && ev.entries[mgr.uid]) {
      latest = ev.entries[mgr.uid];
    }
  }
  return latest;
}

function saveManagerEditorState(mgr) {
  const ev = getSelectedEvent();
  if (!ev) {
    mgr.draftSquad = {
      starters: [...mgr.starters],
      subs: [...mgr.subs],
      captainId: mgr.captainId,
    };
    mgr.draftEditedAfterEval = true;
    mgr.hasSavedEntry = true;
    snapshotManagerSaved(mgr);
    return { mode: "draft" };
  }

  ev.entries[mgr.uid] = {
    starters: [...mgr.starters],
    subs: [...mgr.subs],
    captainId: mgr.captainId,
    pickemAnswers: { ...mgr.pickemAnswers },
  };
  // Also keep draft squad in sync if it was empty
  if ([...mgr.draftSquad.starters, ...mgr.draftSquad.subs].filter(Boolean).length < 5) {
    mgr.draftSquad = {
      starters: [...mgr.starters],
      subs: [...mgr.subs],
      captainId: mgr.captainId,
    };
  }
  ensurePerfForRoster(ev, [...mgr.starters, ...mgr.subs]);
  mgr.hasSavedEntry = true;
  snapshotManagerSaved(mgr);
  return { mode: "entry", event: ev };
}

// ---------------------------------------------------------------------------
// Realistic Fake Performance & Pick'ems Generators
// ---------------------------------------------------------------------------

function generateRealisticPerf(debater, format = "KP", kind = "standard") {
  const ovr = debater ? Number(debater.overall_rating || 78) : 78;
  // Center z-score around OVR relative to ~78 average, plus realistic tournament swing
  const expectedZ = Math.max(-1.0, Math.min(2.4, (ovr - 78) / 11));
  const noise = (Math.random() - 0.5) * 1.8;
  const z = Math.round(Math.max(-1.8, Math.min(3.1, expectedZ + noise)) * 100) / 100;
  const attended = Math.random() > 0.12; // ~88% attendance rate
  const rounds = !attended ? 0 : kind === "wsdc" ? 6 : format === "BP" ? 5 : 4;

  let wins = 0;
  let bpSeconds = 0;
  if (attended) {
    if (format === "BP") {
      const firstRate = Math.max(0.1, Math.min(0.65, 0.22 + z * 0.15));
      for (let r = 0; r < rounds; r += 1) {
        const roll = Math.random();
        if (roll < firstRate) wins += 1;
        else if (roll < firstRate + 0.28) bpSeconds += 1;
      }
    } else {
      const winRate = Math.max(0.15, Math.min(0.9, 0.48 + z * 0.18));
      for (let r = 0; r < rounds; r += 1) {
        if (Math.random() < winRate) wins += 1;
      }
    }
  }

  let tryoutsTier = "none";
  if (kind === "tryouts") {
    const score = ovr + (Math.random() - 0.5) * 14;
    if (score >= 92) tryoutsTier = "nt_selected";
    else if (score >= 84) tryoutsTier = "eurosdc_backups";
    else if (attended) tryoutsTier = "attendees";
  }

  return { attended, rounds, z, wins, bpSeconds, tryoutsTier };
}

function getEventPerf(ev, debId) {
  if (!ev) return { attended: true, rounds: 4, z: 0.5, wins: 2, bpSeconds: 0, tryoutsTier: "none" };
  if (!ev.perf) ev.perf = {};
  if (!ev.perf[debId]) {
    ev.perf[debId] = generateRealisticPerf(sim.debatersById.get(debId), ev.format, ev.kind);
  }
  return ev.perf[debId];
}

function ensurePerfForRoster(ev, rosterIds) {
  if (!ev) return;
  (rosterIds || []).filter(Boolean).forEach((id) => getEventPerf(ev, id));
}

function randomizeEventStats(ev) {
  if (!ev) return;
  const ids = new Set();
  Object.values(sim.managers).forEach((m) => {
    const entry = ev.entries && ev.entries[m.uid];
    const list = entry ? [...entry.starters, ...entry.subs] : [...m.starters, ...m.subs];
    list.filter(Boolean).forEach((id) => ids.add(id));
  });
  ev.perf = {};
  ids.forEach((id) => {
    ev.perf[id] = generateRealisticPerf(sim.debatersById.get(id), ev.format, ev.kind);
  });
}

function buildPickemsForTournament({ format, kind, mode }) {
  if (mode === "none") return { pickems: [], pickem_tiebreaker: null };

  const activeTop = sim.debaters
    .filter((d) => d._eligible && !d._isLegacy)
    .sort((a, b) => b.overall_rating - a.overall_rating);
  const topA = (activeTop[0] && activeTop[0].display_name) || "Petr Kosička";
  const topB = (activeTop[1] && activeTop[1].display_name) || "Kryštof Olša";
  const topC = (activeTop[2] && activeTop[2].display_name) || "Top Contender";

  let questions;
  if (kind === "tryouts") {
    questions = [
      { id: "q1", prompt: "How many first-time NT members get selected?", options: ["0–1", "2", "3+"], correct_option: null, graded: false },
      { id: "q2", prompt: "Will the top speaker come from Prague clubs?", options: ["Yes", "No"], correct_option: null, graded: false },
      { id: "q3", prompt: "Will at least 15 debaters attend Tryouts?", options: ["Yes", "No"], correct_option: null, graded: false },
    ];
  } else if (format === "BP") {
    questions = [
      { id: "q1", prompt: "Who finishes #1 on the BP speaker tab?", options: [topA, topB, "Field"], correct_option: null, graded: false },
      { id: "q2", prompt: "Which bench wins the Grand Final?", options: ["Opening Gov", "Opening Opp", "Closing Gov", "Closing Opp"], correct_option: null, graded: false },
      { id: "q3", prompt: "Will any team sweep 3+ straight 1sts?", options: ["Yes", "No"], correct_option: null, graded: false },
    ];
  } else if (kind === "wsdc" || kind === "eurosdc") {
    questions = [
      { id: "q1", prompt: "How far does Team Czechia advance?", options: ["Prelims", "Octos / Quarters", "Semis / Final"], correct_option: null, graded: false },
      { id: "q2", prompt: "Top Czech speaker at the tournament?", options: [topA, topB, topC, "Field"], correct_option: null, graded: false },
      { id: "q3", prompt: "Will Czechia win 5+ preliminary rounds?", options: ["Yes", "No"], correct_option: null, graded: false },
    ];
  } else {
    questions = [
      { id: "q1", prompt: "Who tops the speaker tab?", options: [topA, topB, "Field"], correct_option: null, graded: false },
      { id: "q2", prompt: "Will Proposition win more than 50% of rooms?", options: ["Yes", "No"], correct_option: null, graded: false },
      { id: "q3", prompt: "Any undefeated 4-0 team in prelims?", options: ["Yes", "No"], correct_option: null, graded: false },
    ];
  }

  const tiebreaker =
    mode === "full"
      ? {
          id: "tb",
          prompt:
            format === "BP"
              ? "Highest speaker average at the tournament (e.g. 81.5)?"
              : kind === "tryouts"
                ? "Total debaters attending Tryouts (integer)?"
                : "Top speaker's average score (e.g. 74.5)?",
          actual_value: null,
          graded: false,
        }
      : null;

  return { pickems: questions, pickem_tiebreaker: tiebreaker };
}

function randomizeRivalPickems(ev, { includeActive = false } = {}) {
  if (!ev) return;
  const pickRandom = (arr) => arr[Math.floor(Math.random() * arr.length)];
  Object.values(sim.managers).forEach((m) => {
    if (!includeActive && m.uid === sim.activeManagerUid) return;
    const entry = ev.entries[m.uid];
    if (!entry) return;
    const ans = {};
    (ev.pickems || []).forEach((q) => {
      ans[q.id] = pickRandom(q.options);
    });
    if (ev.pickem_tiebreaker) {
      const base = ev.kind === "tryouts" ? 18 : ev.format === "BP" ? 80 : 73;
      ans[ev.pickem_tiebreaker.id] = String(
        Math.round((base + (Math.random() - 0.5) * 6) * 10) / 10
      );
    }
    entry.pickemAnswers = ans;
    if (m.uid === sim.activeManagerUid) {
      m.pickemAnswers = { ...ans };
      snapshotManagerSaved(m);
    }
  });
}

// ---------------------------------------------------------------------------
// Pure v4.0 Scoring & Split Compilation Engine (Mirrors scraper/fantasy_score.py)
// ---------------------------------------------------------------------------

function gradeEventPickems(ev, memberUids) {
  const questions = (ev.pickems || []).filter((q) => q && q.id && q.correct_option);
  const tb = ev.pickem_tiebreaker;
  const tbId = tb && tb.id ? tb.id : null;
  const tbActual = tb ? parseNumericGuess(tb.actual_value) : null;

  const byUid = {};
  const ballotsByUid = {};
  let best = 0;

  memberUids.forEach((uid) => {
    const mgr = sim.managers[uid];
    const entry = (ev.entries && ev.entries[uid]) || {};
    const answers = entry.pickemAnswers || {};
    let correct = 0;
    let answeredAny = false;
    const items = [];
    const ballotParts = [];

    (ev.pickems || []).forEach((q) => {
      const picked = answers[q.id] ? String(answers[q.id]).trim() : "";
      if (picked) answeredAny = true;
      ballotParts.push(`${q.id}:${picked}`);
      const expected = q.correct_option ? String(q.correct_option).trim() : null;
      const hit = Boolean(expected && picked && picked === expected);
      if (hit) correct += 1;
      items.push({
        id: q.id,
        prompt: q.prompt,
        picked: picked || null,
        correct_option: expected,
        hit,
      });
    });

    let tbPick = null;
    let tbDiff = null;
    if (tbId) {
      tbPick = parseNumericGuess(answers[tbId]);
      if (tbPick !== null && tbActual !== null) {
        tbDiff = Math.round(Math.abs(tbPick - tbActual) * 10000) / 10000;
      }
      ballotParts.push(`${tbId}:${tbPick}`);
    }

    if (correct > best) best = correct;
    if (answeredAny) ballotsByUid[uid] = ballotParts.join("|");

    byUid[uid] = {
      uid,
      display_name: mgr ? mgr.name : uid,
      correct,
      total: questions.length,
      items,
      tiebreaker_pick: tbPick,
      tiebreaker_diff: tbDiff,
      wonFreeTransfer: false,
    };
  });

  let winners = [];
  let collusionVoided = false;
  let tiebreakerApplied = false;

  if (questions.length > 0 && best >= 1) {
    let topUids = memberUids.filter((u) => byUid[u].correct === best);

    // Numeric tiebreaker breaks #1 ties when actual_value is set
    if (topUids.length >= 2 && tbActual !== null) {
      const withDiff = topUids.filter((u) => byUid[u].tiebreaker_diff !== null);
      if (withDiff.length > 0) {
        const minDiff = Math.min(...withDiff.map((u) => byUid[u].tiebreaker_diff));
        const closest = withDiff.filter((u) => Math.abs(byUid[u].tiebreaker_diff - minDiff) < 1e-9);
        if (closest.length < topUids.length) {
          topUids = closest;
          tiebreakerApplied = true;
        }
      }
    }

    // Anti-collusion guard: >= 3 active entrants all tied #1 with 100% identical ballots
    const activeEntrants = Object.keys(ballotsByUid);
    if (
      activeEntrants.length >= 3 &&
      topUids.length === activeEntrants.length &&
      new Set(Object.values(ballotsByUid)).size === 1
    ) {
      collusionVoided = true;
      winners = [];
    } else {
      winners = topUids;
      winners.forEach((u) => {
        byUid[u].wonFreeTransfer = true;
      });
    }
  }

  return {
    best,
    winners,
    collusion_voided: collusionVoided,
    tiebreaker_applied: tiebreakerApplied,
    byUid,
    by_uid: byUid,
  };
}

function resolveAutoSubsForEvent(ev, starters, subs) {
  const attending = (id) => {
    const p = getEventPerf(ev, id);
    if (ev.kind === "tryouts") return p.tryoutsTier !== "none";
    return Boolean(p.attended && p.rounds >= 2);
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

function scoreLineupForEvent(ev, slots, captainId) {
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
        tryouts_bonus: 0,
        tryouts_tier: null,
        base_points: 0,
      };
    }

    const p = getEventPerf(ev, slot.debId);
    const isTryoutsOnly = ev.kind === "tryouts";
    const attendance = !isTryoutsOnly && p.rounds >= 2 ? 2 : 0;
    const perfPts = !isTryoutsOnly && p.rounds > 0 ? speakerPerfPts(p.z) : 0;
    let winPts = 0;
    if (!isTryoutsOnly) {
      winPts =
        ev.format === "BP"
          ? Math.round((p.wins * 1.5 + (p.bpSeconds || 0) * 0.75) * 100) / 100
          : p.wins;
    }
    const tryoutPts = ev.kind === "tryouts" ? TRYOUTS_PTS[p.tryoutsTier] || 0 : 0;
    const base = Math.round((attendance + perfPts + winPts + tryoutPts) * 100) / 100;

    return {
      debater_id: slot.debId,
      display_name: displayName,
      subbed_in_for: slot.subbedInFor,
      did_play: true,
      tournament_z: !isTryoutsOnly && p.rounds > 0 ? Math.round(p.z * 100) / 100 : null,
      attendance,
      speaker_perf: perfPts,
      round_wins: winPts,
      tryouts_bonus: tryoutPts,
      tryouts_tier: tryoutPts > 0 ? p.tryoutsTier : null,
      base_points: base,
    };
  });

  const isStar = (id) => hasGoldStar(sim.debatersById.get(id));
  let effCap = captainId && !isStar(captainId) ? captainId : "";
  let capFallback = false;
  const origPlayed = prelim.some((x) => x.did_play && x.debater_id === effCap);
  if (!origPlayed && effCap) {
    const subForCap = prelim.find(
      (x) => x.did_play && x.subbed_in_for === captainId && !isStar(x.debater_id)
    );
    const fb = subForCap || prelim.find((x) => x.did_play && !isStar(x.debater_id));
    if (fb) {
      effCap = fb.debater_id;
      capFallback = true;
    }
  }

  let squadRaw = 0;
  const rows = prelim.map((item) => {
    const isCap = item.did_play && item.debater_id === effCap;
    const mult = isCap ? 2 : 1;
    const finalPts = Math.round(item.base_points * mult * 100) / 100;
    squadRaw = Math.round((squadRaw + finalPts) * 100) / 100;
    return {
      ...item,
      is_captain: isCap,
      captain_fallback: Boolean(isCap && capFallback),
      multiplier: mult,
      final_points: finalPts,
    };
  });

  return { rows, squadRaw, effCap };
}

/**
 * Chronologically compiles all evaluated events in `splitId` (plus live crowd splits for locked events).
 * Returns { compiledLeague, eventOrder, evaluatedEvents, managerStateByUid }.
 */
function compileSimulatedSplit(splitId = sim.activeSplit) {
  const splitEvents = getSplitEvents(splitId);
  const evaluatedEvents = splitEvents.filter((e) => e.status === "evaluated");
  const memberUids = sim.league ? [...sim.league.member_uids] : [sim.activeManagerUid];

  const mgrAcc = {};
  memberUids.forEach((uid) => {
    const m = sim.managers[uid];
    mgrAcc[uid] = {
      uid,
      display_name: m ? m.name : uid,
      prevRoster: null,
      freeTransfers: FREE_TRANSFERS_PER_SPLIT + Number((m && m.bonusFreeTransfers) || 0),
      totalPoints: 0,
      bestEventPoints: 0,
      eventPoints: {},
      ftWonEvents: [],
      pkCorrect: 0,
      pkTotal: 0,
      pkTransfersWon: 0,
    };
  });

  const receipts = {};
  const pickemsByEvent = {};
  const mvpByEvent = {};
  let priorStandingsSnapshot = null;

  evaluatedEvents.forEach((ev, evIdx) => {
    // Capture prior rank snapshot before the LAST evaluated event so rank_delta arrows work naturally!
    if (evIdx === evaluatedEvents.length - 1 && evIdx >= 1) {
      const priorSorted = memberUids
        .map((uid) => ({
          uid,
          tot: mgrAcc[uid].totalPoints,
          best: mgrAcc[uid].bestEventPoints,
        }))
        .sort((a, b) => b.tot - a.tot || b.best - a.best || a.uid.localeCompare(b.uid));
      priorStandingsSnapshot = {};
      priorSorted.forEach((r, idx) => {
        priorStandingsSnapshot[r.uid] = idx + 1;
      });
    }

    const pkSummary = gradeEventPickems(ev, memberUids);
    pickemsByEvent[ev.event_id] = pkSummary;
    receipts[ev.event_id] = {};

    let bestMvp = null;

    memberUids.forEach((uid) => {
      const acc = mgrAcc[uid];
      const pkRow = pkSummary.byUid[uid];
      acc.pkCorrect += pkRow.correct;
      acc.pkTotal += pkRow.total;
      if (pkRow.wonFreeTransfer) {
        acc.pkTransfersWon += 1;
        acc.ftWonEvents.push(ev.event_id);
      }

      const entry = ev.entries && ev.entries[uid];
      if (!entry) {
        receipts[ev.event_id][uid] = {
          uid,
          event_id: ev.event_id,
          valid_entry: false,
          validation_errors: ["No saved squad submitted before tournament lock."],
          raw_squad_points: 0,
          event_weight: ev.weight,
          weighted_points: 0,
          transfer_penalty: 0,
          final_points: 0,
          banked_free_transfer_won: pkRow.wonFreeTransfer,
          starters: [],
          subs: [],
        };
        if (pkRow.wonFreeTransfer) acc.freeTransfers += 1;
        acc.eventPoints[ev.event_id] = 0;
        return;
      }

      const check = validateRoster({
        starters: entry.starters,
        subs: entry.subs,
        captainId: entry.captainId,
        debatersById: sim.debatersById,
        budget: DEFAULT_BUDGET,
      });

      if (!check.valid) {
        receipts[ev.event_id][uid] = {
          uid,
          event_id: ev.event_id,
          valid_entry: false,
          validation_errors: [...check.errors],
          raw_squad_points: 0,
          event_weight: ev.weight,
          weighted_points: 0,
          transfer_penalty: 0,
          final_points: 0,
          banked_free_transfer_won: pkRow.wonFreeTransfer,
          starters: [],
          subs: [],
        };
        if (pkRow.wonFreeTransfer) acc.freeTransfers += 1;
        acc.eventPoints[ev.event_id] = 0;
        return;
      }

      const all5 = [...entry.starters, ...entry.subs];
      const diff = computeTransferDiff(acc.prevRoster, all5);
      const freeUsed = Math.min(diff.transferCount, acc.freeTransfers);
      const paid = Math.max(0, diff.transferCount - freeUsed);
      const penalty = paid * EXTRA_TRANSFER_COST;
      acc.freeTransfers -= freeUsed;
      if (pkRow.wonFreeTransfer) acc.freeTransfers += 1;
      acc.prevRoster = all5;

      const { resolved, subReceipt } = resolveAutoSubsForEvent(ev, entry.starters, entry.subs);
      const scored = scoreLineupForEvent(ev, resolved, entry.captainId);
      const weighted = Math.round(scored.squadRaw * ev.weight * 100) / 100;
      const finalPts = Math.round((weighted - penalty) * 100) / 100;

      acc.totalPoints = Math.round((acc.totalPoints + finalPts) * 100) / 100;
      if (finalPts > acc.bestEventPoints) acc.bestEventPoints = finalPts;
      acc.eventPoints[ev.event_id] = finalPts;

      const rec = {
        uid,
        event_id: ev.event_id,
        valid_entry: true,
        validation_errors: [],
        roster_ids: all5,
        captain_id: scored.effCap,
        transfers: {
          transfer_count: diff.transferCount,
          free_used: freeUsed,
          paid_transfers: paid,
          penalty_points: penalty,
          remaining_free_transfers: acc.freeTransfers,
        },
        raw_squad_points: scored.squadRaw,
        event_weight: ev.weight,
        weighted_points: weighted,
        transfer_penalty: penalty,
        final_points: finalPts,
        banked_free_transfer_won: pkRow.wonFreeTransfer,
        starters: scored.rows,
        subs: subReceipt,
      };
      receipts[ev.event_id][uid] = rec;

      if (!bestMvp || finalPts > bestMvp.points) {
        const topSt = [...scored.rows].sort((a, b) => Number(b.final_points || 0) - Number(a.final_points || 0))[0];
        bestMvp = {
          uid,
          display_name: acc.display_name,
          points: finalPts,
          top_debater_id: topSt ? topSt.debater_id : null,
          top_debater_name: topSt ? topSt.display_name : null,
          top_debater_points: topSt ? topSt.final_points : 0,
        };
      }
    });

    if (bestMvp) mvpByEvent[ev.event_id] = bestMvp;
  });

  // Also build ungraded crowd split summaries for any LIVE (locked) events so Pick'ems shows crowd splits
  splitEvents
    .filter((e) => e.status === "live")
    .forEach((ev) => {
      pickemsByEvent[ev.event_id] = gradeEventPickems(ev, memberUids);
    });

  const standings =
    evaluatedEvents.length === 0
      ? []
      : memberUids
          .map((uid) => {
            const acc = mgrAcc[uid];
            return {
              uid,
              display_name: acc.display_name,
              total_points: acc.totalPoints,
              best_event_points: acc.bestEventPoints,
              event_points: { ...acc.eventPoints },
              free_transfers_remaining: acc.freeTransfers,
              free_transfers_won_events: [...acc.ftWonEvents],
            };
          })
          .sort(
            (a, b) =>
              b.total_points - a.total_points ||
              b.best_event_points - a.best_event_points ||
              a.uid.localeCompare(b.uid)
          );

  standings.forEach((row, idx) => {
    row.rank = idx + 1;
    row.rank_delta =
      priorStandingsSnapshot && priorStandingsSnapshot[row.uid] !== undefined
        ? priorStandingsSnapshot[row.uid] - row.rank
        : null;
  });

  const pickemLeaderboard =
    evaluatedEvents.length === 0
      ? []
      : memberUids
          .map((uid) => {
            const acc = mgrAcc[uid];
            return {
              uid,
              display_name: acc.display_name,
              correct: acc.pkCorrect,
              total: acc.pkTotal,
              accuracy_pct:
                acc.pkTotal > 0 ? Math.round((acc.pkCorrect / acc.pkTotal) * 1000) / 10 : 0,
              transfers_won: acc.pkTransfersWon,
            };
          })
          .sort(
            (a, b) =>
              b.correct - a.correct ||
              b.transfers_won - a.transfers_won ||
              a.uid.localeCompare(b.uid)
          );
  pickemLeaderboard.forEach((r, idx) => {
    r.rank = idx + 1;
  });

  const compiledLeague = sim.league
    ? {
        invite_code: sim.league.invite_code,
        name: sim.league.name,
        member_count: memberUids.length,
        standings,
        pickem_leaderboard: pickemLeaderboard,
        pickems: pickemsByEvent,
        mvp_by_event: mvpByEvent,
        receipts,
      }
    : null;

  return {
    compiledLeague,
    eventOrder: evaluatedEvents.map((e) => e.event_id),
    evaluatedEvents,
    mgrAcc,
  };
}

/**
 * Returns { prevRoster, freeTransfers } for `mgr` entering `targetEventId` (mirrors app.js).
 */
function getPrevRosterAndTransfersForEvent(mgr, targetEventId) {
  const { mgrAcc } = compileSimulatedSplit(sim.activeSplit);
  const acc = mgrAcc[mgr.uid];
  if (!acc) {
    return {
      prevRoster: null,
      freeTransfers: FREE_TRANSFERS_PER_SPLIT + Number(mgr.bonusFreeTransfers || 0),
    };
  }
  // If viewing an already-evaluated event, we want the transfers before it; for open events, current acc is exact!
  const targetEv = sim.events.find((e) => e.event_id === targetEventId);
  if (!targetEv || targetEv.status !== "evaluated") {
    return { prevRoster: acc.prevRoster, freeTransfers: acc.freeTransfers };
  }
  return { prevRoster: acc.prevRoster, freeTransfers: acc.freeTransfers };
}

// ---------------------------------------------------------------------------
// Fake Tournament Lifecycle Operations (Schedule -> Start -> Evaluate)
// ---------------------------------------------------------------------------

function scheduleFakeTournament({
  label,
  kind = "standard",
  format = "KP",
  weight = 1.0,
  lockPreset = "2d",
  pickemsMode = "full",
  silent = false,
}) {
  sim.eventSeq += 1;
  const cleanLabel = String(label || "").trim() || `DL${sim.eventSeq} Weekend`;
  const split = splitForKind(kind);

  let lockAt = null;
  let unlockAt = null;
  if (lockPreset === "2d") {
    lockAt = new Date(Date.now() + 2 * 86400000 + 5 * 3600000).toISOString();
    unlockAt = defaultMondayUnlockIso(lockAt);
  } else if (lockPreset === "6h") {
    lockAt = new Date(Date.now() + 6 * 3600000).toISOString();
    unlockAt = defaultMondayUnlockIso(lockAt);
  } else if (lockPreset === "90s") {
    lockAt = new Date(Date.now() + 90 * 1000).toISOString();
    unlockAt = defaultMondayUnlockIso(lockAt);
  }

  const { pickems, pickem_tiebreaker } = buildPickemsForTournament({
    format,
    kind,
    mode: pickemsMode,
  });

  const ev = {
    event_id: slugifyId(cleanLabel, sim.eventSeq),
    split,
    label: cleanLabel,
    kind,
    format,
    weight: Number(weight) || defaultWeightForKind(kind),
    status: "scheduled",
    lock_at: lockAt,
    unlock_at: unlockAt,
    pickems,
    pickem_tiebreaker,
    entries: {},
    perf: {},
  };

  // Carry over each manager's latest valid roster (or post-eval Draft Mode edits!) into the new tournament
  Object.values(sim.managers).forEach((m) => {
    const prior = m.draftEditedAfterEval ? m.draftSquad : getLatestSavedRosterForManager(m) || m.draftSquad;
    m.draftEditedAfterEval = false;
    const all5 = [...prior.starters, ...prior.subs].filter(Boolean);
    if (all5.length === 5) {
      ev.entries[m.uid] = {
        starters: [...prior.starters],
        subs: [...prior.subs],
        captainId: prior.captainId || firstNonStarStarter(prior.starters),
        pickemAnswers: {},
      };
      ensurePerfForRoster(ev, all5);
    }
  });

  // Rivals submit realistic Pick'em guesses so crowd splits work once started
  randomizeRivalPickems(ev, { includeActive: false });

  sim.events.push(ev);
  sim.activeSplit = split;
  sim.selectedEventId = ev.event_id;
  syncAllManagersToSelectedEvent();

  if (!silent) {
    sfx.pick();
    setTmToast(`Scheduled "${ev.label}" (${ev.format} · ${ev.weight}×) — open for lineup & Pick'em edits!`, "ok");
    renderAll();
  }
  return ev;
}

function startTournament(eventId = sim.selectedEventId, { silent = false } = {}) {
  const ev = sim.events.find((e) => e.event_id === eventId);
  if (!ev) return;

  const mgr = activeMgr();
  const wasDirty = ev.event_id === sim.selectedEventId && getManagerDirty(mgr).isDirty;

  // Freeze entries at lock: unsaved local edits are discarded, matching server-clock Firestore rules!
  if (wasDirty) {
    restoreManagerFromSaved(mgr);
  }

  ev.status = "live";
  ev.lock_at = new Date(Date.now() - 60 * 1000).toISOString();
  ev.unlock_at = new Date(Date.now() + 2 * 86400000 + 12 * 3600000).toISOString();

  sim.marketSheetOpen = false;
  sim.activeActionSlot = null;
  sim.targetSlot = null;

  if (!silent) {
    sfx.thud();
    setTmToast(
      wasDirty
        ? `"${ev.label}" started & locked! Unsaved local edits were discarded.`
        : `"${ev.label}" is LIVE! Lineups locked & Pick'em crowd splits revealed.`,
      "warn"
    );
    renderAll();
  }
}

function reopenTournament(eventId = sim.selectedEventId) {
  const ev = sim.events.find((e) => e.event_id === eventId);
  if (!ev) return;

  ev.status = "scheduled";
  ev.lock_at = new Date(Date.now() + 2 * 86400000 + 5 * 3600000).toISOString();
  ev.unlock_at = defaultMondayUnlockIso(ev.lock_at);
  (ev.pickems || []).forEach((q) => {
    q.graded = false;
    q.correct_option = null;
  });
  if (ev.pickem_tiebreaker) {
    ev.pickem_tiebreaker.graded = false;
    ev.pickem_tiebreaker.actual_value = null;
  }

  sfx.pick();
  setTmToast(`Reopened "${ev.label}" for editing.`, "info");
  renderAll();
}

function evaluateTournament(eventId = sim.selectedEventId, { openReveal = sim.autoRevealOnEval, silent = false } = {}) {
  const ev = sim.events.find((e) => e.event_id === eventId);
  if (!ev) return;

  const mgr = activeMgr();
  if (ev.event_id === sim.selectedEventId && getManagerDirty(mgr).isDirty) {
    // If user clicked Evaluate directly while still editing a scheduled event with a valid 5/5 roster, save first!
    const chk = validateRoster({
      starters: mgr.starters,
      subs: mgr.subs,
      captainId: mgr.captainId,
      debatersById: sim.debatersById,
    });
    if (ev.status === "scheduled" && chk.valid) {
      saveManagerEditorState(mgr);
    } else {
      restoreManagerFromSaved(mgr);
    }
  }

  ev.status = "evaluated";
  if (!ev.lock_at || Date.parse(ev.lock_at) > Date.now()) {
    ev.lock_at = new Date(Date.now() - 48 * 3600000).toISOString();
  }
  ev.unlock_at = new Date(Date.now() - 60 * 1000).toISOString();

  // Ensure every debater in every submitted entry has stats
  Object.values(ev.entries || {}).forEach((entry) => {
    ensurePerfForRoster(ev, [...entry.starters, ...entry.subs]);
  });

  // Grade any ungraded Pick'ems with realistic answers (respecting any manual key set in Section 3)
  (ev.pickems || []).forEach((q) => {
    if (!q.correct_option && q.options && q.options.length > 0) {
      q.correct_option = q.options[Math.floor(Math.random() * q.options.length)];
    }
    q.graded = Boolean(q.correct_option);
  });
  if (ev.pickem_tiebreaker) {
    if (ev.pickem_tiebreaker.actual_value === null || ev.pickem_tiebreaker.actual_value === "") {
      const base = ev.kind === "tryouts" ? 18 : ev.format === "BP" ? 80.5 : 73.5;
      ev.pickem_tiebreaker.actual_value =
        Math.round((base + (Math.random() - 0.5) * 4) * 10) / 10;
    }
    ev.pickem_tiebreaker.graded = true;
  }

  sim.marketSheetOpen = false;
  sim.activeActionSlot = null;
  sim.targetSlot = null;
  sim.selectedScorecardEventId = ev.event_id;

  if (openReveal) {
    sim.revealEventId = ev.event_id;
  }

  if (!silent) {
    sfx.complete();
    setTmToast(`Evaluated "${ev.label}"! Standings, scorecards & Pick'em Free Transfers updated.`, "ok");
    renderAll();
  }
}

function deleteTournament(eventId) {
  const idx = sim.events.findIndex((e) => e.event_id === eventId);
  if (idx === -1) return;
  const removed = sim.events.splice(idx, 1)[0];
  if (sim.revealEventId === eventId) sim.revealEventId = null;

  if (sim.selectedEventId === eventId) {
    const sameSplit = getSplitEvents(sim.activeSplit);
    const next = sameSplit[sameSplit.length - 1] || sim.events[sim.events.length - 1] || null;
    sim.selectedEventId = next ? next.event_id : null;
    if (next) sim.activeSplit = next.split;
    syncAllManagersToSelectedEvent();
  }
  if (sim.selectedScorecardEventId === eventId) {
    sim.selectedScorecardEventId = sim.selectedEventId;
  }
  sfx.pick();
  setTmToast(`Removed "${removed.label}".`, "info");
  renderAll();
}

function clearAllTournaments() {
  sim.events = [];
  sim.selectedEventId = null;
  sim.selectedScorecardEventId = null;
  sim.revealEventId = null;
  sim.activeSplit = "winter";
  syncAllManagersToSelectedEvent();
  sfx.pick();
  setTmToast("All tournaments cleared — now testing pre-season Draft-Only mode!", "info");
  renderAll();
}

// ---------------------------------------------------------------------------
// Archetype Seeding & One-Click Test Scenarios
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
      (d) =>
        !exclude.has(d.id) &&
        !hasGoldStar(d) &&
        d.overall_rating >= minOvr &&
        d.overall_rating <= maxOvr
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
    const starters = ids.slice(0, 3);
    const subs = ids.slice(3, 5);
    const cap = firstNonStarStarter(starters) || starters[0];
    mgr.draftSquad = { starters, subs, captainId: cap };
  };

  const petr = sim.debatersById.has("petr-kosicka") ? "petr-kosicka" : byOvrDesc[0].id;
  assignBuild(sim.managers.you, pickUnderBudget([petr], 75, 78, 5));

  const bobStars = byOvrDesc
    .filter((d) => d.overall_rating >= 93 && d.overall_rating <= 97)
    .slice(0, 2)
    .map((d) => d.id);
  assignBuild(sim.managers.bob, pickUnderBudget(bobStars, 78, 83, 5));

  const cyrGolds = byOvrDesc
    .filter((d) => !hasGoldStar(d) && d.overall_rating >= 85 && d.overall_rating <= 91)
    .slice(0, 3)
    .map((d) => d.id);
  assignBuild(sim.managers.cyril, pickUnderBudget(cyrGolds, 78, 84, 5));

  // Boot with 1 open scheduled tournament ready to edit, start, and evaluate!
  scheduleFakeTournament({
    label: "DL1 Weekend · Bohemia",
    kind: "standard",
    format: "KP",
    weight: 1.0,
    lockPreset: "2d",
    pickemsMode: "full",
    silent: true,
  });
}

function applyScenarioPreset(name) {
  if (name === "onboarding") {
    sim.previewOnboarding = true;
    sim.onboardingMode = "auth";
    sim.onboardingCreatedLeague = null;
    sfx.pick();
    renderAll();
    return;
  }

  sim.previewOnboarding = false;

  if (name === "empty_draft") {
    const mgr = activeMgr();
    let ev = getSelectedEvent();
    if (!ev || ev.status !== "scheduled") {
      ev = scheduleFakeTournament({
        label: `DL${sim.eventSeq + 1} Draft Test`,
        kind: "standard",
        format: "KP",
        weight: 1.0,
        lockPreset: "2d",
        pickemsMode: "standard",
        silent: true,
      });
    }
    mgr.starters = [null, null, null];
    mgr.subs = [null, null];
    mgr.captainId = null;
    mgr.pickemAnswers = {};
    mgr.hasSavedEntry = false;
    snapshotManagerSaved(mgr);
    switchTmTab("roster");
    setTmToast("Cleared active manager's 5 slots — draft from 0/5 to test budget coach & completion wave!", "info");
    return;
  }

  if (name === "multi_split") {
    sim.events = [];
    sim.eventSeq = 0;
    const ev1 = scheduleFakeTournament({
      label: "DL1 · Bohemia",
      kind: "standard",
      format: "KP",
      weight: 1.0,
      lockPreset: "2d",
      pickemsMode: "full",
      silent: true,
    });
    // Give You picks so Pick'ems leaderboard has real data
    randomizeRivalPickems(ev1, { includeActive: true });
    evaluateTournament(ev1.event_id, { openReveal: false, silent: true });

    scheduleFakeTournament({
      label: "DL2 · Moravia",
      kind: "standard",
      format: "KP",
      weight: 1.0,
      lockPreset: "6h",
      pickemsMode: "full",
      silent: true,
    });
    switchTmTab("roster");
    setTmToast("Created DL1 (Evaluated) + DL2 (Open, locks in 6h) — swap debaters now to test real transfers!", "ok");
    return;
  }

  if (name === "autosub_fallback") {
    const ev = scheduleFakeTournament({
      label: "Auto-Sub & Captain Fallback Test",
      kind: "standard",
      format: "KP",
      weight: 1.0,
      lockPreset: "2d",
      pickemsMode: "standard",
      silent: true,
    });
    const mgr = activeMgr();
    randomizeRivalPickems(ev, { includeActive: true });
    if (mgr.captainId) {
      ev.perf[mgr.captainId] = { attended: false, rounds: 0, z: 0, wins: 0, bpSeconds: 0, tryoutsTier: "none" };
    }
    if (mgr.subs[0]) {
      ev.perf[mgr.subs[0]] = { attended: true, rounds: 4, z: 2.2, wins: 4, bpSeconds: 0, tryoutsTier: "none" };
    }
    evaluateTournament(ev.event_id, { openReveal: false, silent: true });
    switchTmTab("league");
    setTmToast("Captain set to DNP & 1st Sub exploded (+2.2σ, 4W) — inspect scorecard!", "ok");
    return;
  }

  if (name === "tryouts_demo") {
    const ev = scheduleFakeTournament({
      label: "Czech NT Tryouts (Winter Finale)",
      kind: "tryouts",
      format: "WSDC",
      weight: 1.0,
      lockPreset: "2d",
      pickemsMode: "standard",
      silent: true,
    });
    const mgr = activeMgr();
    const all5 = [...mgr.starters, ...mgr.subs].filter(Boolean);
    if (all5[0]) ev.perf[all5[0]] = { ...getEventPerf(ev, all5[0]), tryoutsTier: "nt_selected" };
    if (all5[1]) ev.perf[all5[1]] = { ...getEventPerf(ev, all5[1]), tryoutsTier: "eurosdc_backups" };
    if (all5[2]) ev.perf[all5[2]] = { ...getEventPerf(ev, all5[2]), tryoutsTier: "none" };
    if (all5[3]) ev.perf[all5[3]] = { ...getEventPerf(ev, all5[3]), tryoutsTier: "attendees" };
    randomizeRivalPickems(ev, { includeActive: true });
    evaluateTournament(ev.event_id, { openReveal: sim.autoRevealOnEval, silent: true });
    switchTmTab("league");
    setTmToast("Winter Tryouts evaluated (+20 NT / +10 EuroSDC / +5 Attendee)!", "ok");
    return;
  }

  if (name === "collusion") {
    const ev = scheduleFakeTournament({
      label: "Pick'ems Collusion Guard Test",
      kind: "standard",
      format: "KP",
      weight: 1.0,
      lockPreset: "2d",
      pickemsMode: "standard",
      silent: true,
    });
    // Set all 3 managers to 100% identical winning ballots
    const identical = {};
    ev.pickems.forEach((q) => {
      q.correct_option = q.options[0];
      identical[q.id] = q.options[0];
    });
    Object.values(sim.managers).forEach((m) => {
      if (ev.entries[m.uid]) ev.entries[m.uid].pickemAnswers = { ...identical };
    });
    syncAllManagersToSelectedEvent();
    evaluateTournament(ev.event_id, { openReveal: false, silent: true });
    switchTmTab("pickems");
    setTmToast("All 3 managers submitted identical ballots — bonus Free Transfer voided!", "warn");
  }
}

// ---------------------------------------------------------------------------
// Native Display Mode Toggle (Hide / Show Test Screen)
// ---------------------------------------------------------------------------

function setTestDeckHidden(hidden) {
  const next = Boolean(hidden);
  if (sim.testDeckHidden === next) return;

  const prevMarketSheet = useMarketSheetMode();
  sim.testDeckHidden = next;

  const ws = $("tm-workspace");
  if (ws) ws.classList.toggle("is-native-view", next);
  const nativeTopbar = $("tm-native-topbar");
  if (nativeTopbar) nativeTopbar.classList.toggle("hidden", !next);
  const restorePill = $("tm-restore-pill");
  if (restorePill) restorePill.classList.toggle("hidden", !next);

  // Rebuild market DOM cleanly when transitioning between Dock and Bottom Sheet
  if (prevMarketSheet !== useMarketSheetMode()) {
    sim.marketSheetOpen = false;
    clear($("tm-market-mount"));
  }

  sfx.pick();
  renderAll();
}

// ---------------------------------------------------------------------------
// Active Manager Tactile Roster Mutations (Same Physics & Rules as Live Hub!)
// ---------------------------------------------------------------------------

function canDropSim(source, target) {
  const ev = getSelectedEvent();
  if (ev && isEventLocked(ev)) return { ok: false, reason: "Lineup is locked." };
  const mgr = activeMgr();
  const capSlotIdx = currentSimCapIdx(mgr);
  const targetIsCap = target.group === "starter" && target.idx === capSlotIdx;

  const incoming = sim.debatersById.get(source.debaterId);
  if (!incoming) return { ok: false, reason: "Unknown debater." };

  if (targetIsCap && hasGoldStar(incoming)) {
    return { ok: false, reason: "Captains can't have WSDC stars." };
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

function findNextEmptySlot(mgr) {
  const sIdx = mgr.starters.indexOf(null);
  if (sIdx !== -1) return { group: "starter", idx: sIdx };
  const bIdx = mgr.subs.indexOf(null);
  if (bIdx !== -1) return { group: "sub", idx: bIdx };
  return null;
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
      mgr.captainId =
        dstVal && dstDeb && !hasGoldStar(dstDeb) ? dstVal : firstNonStarStarter(mgr.starters);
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
    sim.targetSlot = findNextEmptySlot(mgr);
    if (useMarketSheetMode()) sim.marketSheetOpen = false;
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
  const validNow = validateRoster({
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
  }).valid;

  if (!wasFull && nowFull && validNow) {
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
// Rendering Both Panes (Shared Fantasy UI + Control Deck)
// ---------------------------------------------------------------------------

function renderSoundButtons() {
  const on = sfx.isEnabled();
  ["tm-sfx-toggle", "tm-native-sfx-toggle"].forEach((id) => {
    const btn = $(id);
    if (!btn) return;
    clear(btn);
    btn.appendChild(svgIcon(on ? "soundOn" : "soundOff", 15));
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    btn.classList.toggle("is-active", on);
  });
}

function syncSimTryoutsBlankStars() {
  // Reflect evaluated Tryouts selections in Test Mode as live blank outline stars on shields!
  sim.debaters.forEach((d) => {
    d.pending_wsdc_count = d._basePendingWsdc || 0;
    d.pending_eurosdc_count = d._basePendingEuro || 0;
  });
  const evalTryouts = sim.events.filter((e) => e.status === "evaluated" && e.kind === "tryouts");
  evalTryouts.forEach((ev) => {
    Object.entries(ev.perf || {}).forEach(([debId, p]) => {
      const deb = sim.debatersById.get(debId);
      if (!deb || !p) return;
      if (p.tryoutsTier === "nt_selected") {
        deb.pending_wsdc_count = (deb.pending_wsdc_count || 0) + 1;
      } else if (p.tryoutsTier === "eurosdc_backups" && Number(deb.eurosdc_count || 0) === 0) {
        deb.pending_eurosdc_count = 1;
      }
    });
  });
}

function renderAll() {
  renderSoundButtons();
  syncSimTryoutsBlankStars();
  const compiled = compileSimulatedSplit(sim.activeSplit);
  renderLeftSharedUI(compiled);
  if (!sim.testDeckHidden) {
    renderRightControlDeck(compiled);
  }
}

function renderLeftSharedUI(compiled) {
  const mgr = activeMgr();
  const ev = getSelectedEvent();
  const locked = isEventLocked(ev);
  const splitEvents = getSplitEvents(sim.activeSplit);
  const compiledLeague = compiled.compiledLeague;

  // Sync Native Topbar account pill name & Test Topbar phase badge
  const nativeNameEl = $("tm-native-user-name");
  if (nativeNameEl) nativeNameEl.textContent = mgr.name;
  const nativeAccountBtn = $("tm-native-account-btn");
  if (nativeAccountBtn) {
    nativeAccountBtn.classList.toggle("hidden", sim.previewOnboarding && sim.onboardingMode === "auth");
  }

  const topPhase = $("tm-topbar-phase");
  if (topPhase) {
    topPhase.className = `tm-phase-pill mono${ev ? ` phase-${ev.status}` : ""}`;
    topPhase.textContent = !ev
      ? "DRAFT ONLY"
      : ev.status === "scheduled"
        ? `OPEN · ${ev.label}`
        : ev.status === "live"
          ? `LIVE (LOCKED) · ${ev.label}`
          : `EVALUATED · ${ev.label}`;
  }

  const onbToggleBtn = $("btn-tm-preview-onb");
  if (onbToggleBtn) {
    onbToggleBtn.textContent = sim.previewOnboarding ? "Exit Onboarding" : "Preview Onboarding";
  }

  // Manager perspective pills (shown in Splitscreen Mode)
  const pills = $("tm-mgr-pills");
  if (pills) {
    clear(pills);
    Object.values(sim.managers).forEach((m) => {
      const b = el("button", "tm-mgr-pill", m.name);
      b.type = "button";
      if (m.uid === sim.activeManagerUid) b.classList.add("is-active");
      b.addEventListener("click", () => {
        sfx.pick();
        sim.activeManagerUid = m.uid;
        sim.selectedScorecardUid = m.uid;
        sim.compareMode = false;
        renderAll();
      });
      pills.appendChild(b);
    });
  }

  // Optional Onboarding / Auth Gate Preview Mode
  const onbWrap = $("tm-onboarding-wrap");
  const onbBar = $("tm-onb-bar");
  const onbMount = $("tm-onboarding-mount");
  const hubWrap = $("tm-hub-wrap");

  if (sim.previewOnboarding) {
    onbWrap.classList.remove("hidden");
    hubWrap.classList.add("hidden");
    if (onbBar) onbBar.classList.toggle("hidden", sim.testDeckHidden);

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
          linked_debater_id: mgr.linked_debater_id || (pinned ? pinned.id : null),
        },
        debaters: sim.debaters,
        createdLeague: sim.onboardingCreatedLeague,
        onStepChange: (s) => {
          sim.onboardingMode = s === 1 ? "step1" : "step2";
          renderAll();
        },
        onSaveProfile: ({ display_name, linked_debater_id }) => {
          mgr.name = display_name;
          mgr.linked_debater_id = linked_debater_id || null;
          sim.onboardingMode = "step2";
          sfx.pick();
          renderAll();
        },
        onCreateLeague: (name) => {
          const code = "SIM420";
          sim.league = {
            invite_code: code,
            name,
            member_uids: ["you", "bob", "cyril"],
          };
          sim.onboardingCreatedLeague = { name, invite_code: code };
          sfx.save();
          renderAll();
        },
        onJoinLeague: (code) => {
          sim.league = {
            invite_code: code,
            name: `League ${code}`,
            member_uids: ["you", "bob", "cyril"],
          };
          setTmToast(`Joined simulated league ${code}!`, "ok");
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
    renderMatchdayReveal($("tm-reveal-modal"), { isOpen: false });
    renderLeagueProfileModal($("tm-account-modal"), { isOpen: false });
    return;
  }

  onbWrap.classList.add("hidden");
  hubWrap.classList.remove("hidden");

  // 1. Current Tournament Hero Banner (1:1 slim unified Hero with fantasy.html)
  const isEvaluated = Boolean(ev && ev.status === "evaluated");
  const myRecForEv =
    isEvaluated && compiledLeague && compiledLeague.receipts && compiledLeague.receipts[ev.event_id]
      ? compiledLeague.receipts[ev.event_id][mgr.uid] || null
      : null;
  const myStandingRow =
    compiledLeague && (compiledLeague.standings || []).find((s) => s.uid === mgr.uid);
  const hasOpenSimEvent = splitEvents.some((e) => e.status === "scheduled");
  const allowDraftMode = splitEvents.length > 0 && !hasOpenSimEvent;

  const enterSimDraftMode = () => {
    sim.selectedEventId = null;
    sim.activeActionSlot = null;
    sim.targetSlot = null;
    syncAllManagersToSelectedEvent();
    renderAll();
  };

  renderCurrentTournamentBanner($("tm-tournament-hero"), {
    splitId: sim.activeSplit,
    event: ev,
    events: splitEvents.map((e) => ({ ...e, _evaluated: e.status === "evaluated" })),
    selectedEventId: sim.selectedEventId,
    locked,
    isEvaluated,
    evaluatedPoints: myRecForEv && myRecForEv.valid_entry ? myRecForEv.final_points : null,
    allowDraftMode,
    onSelectEvent: (nextEvId) => {
      if (!nextEvId) return;
      if (nextEvId === "__draft__") {
        enterSimDraftMode();
        return;
      }
      if (nextEvId === sim.selectedEventId) return;
      sim.selectedEventId = nextEvId;
      const chosen = getSelectedEvent();
      if (chosen) {
        sim.activeSplit = chosen.split;
        if (chosen.status === "evaluated") sim.selectedScorecardEventId = chosen.event_id;
      }
      syncAllManagersToSelectedEvent();
      renderAll();
    },
  });

  // 2. Tab Badges (exact match to fantasy/app.js)
  const filled = [...mgr.starters, ...mgr.subs].filter(Boolean).length;
  const rBadge = $("tm-badge-roster");
  if (rBadge) {
    rBadge.textContent = `${filled}/5`;
    rBadge.classList.toggle("is-complete", filled === 5);
  }

  const pBadge = $("tm-badge-pickems");
  const qs = ev && Array.isArray(ev.pickems) ? ev.pickems : [];
  if (pBadge) {
    if (qs.length > 0) {
      const ans = qs.filter((q) => Boolean(mgr.pickemAnswers[q.id])).length;
      pBadge.textContent = `${ans}/${qs.length}`;
      pBadge.classList.remove("hidden");
      pBadge.classList.toggle("is-complete", ans === qs.length);
    } else {
      pBadge.classList.add("hidden");
    }
  }

  const lBadge = $("tm-badge-league");
  if (lBadge) {
    const myRow =
      compiledLeague && (compiledLeague.standings || []).find((s) => s.uid === mgr.uid);
    if (myRow && myRow.rank) {
      lBadge.textContent = `#${myRow.rank}`;
      lBadge.classList.remove("hidden");
      lBadge.classList.toggle("is-complete", myRow.rank === 1);
    } else {
      lBadge.classList.add("hidden");
    }
  }

  // 3. Tab 1: Shared Pitch + Responsive Market (Side-by-Side Dock in Desktop Native View, Sheet in Splitscreen/Mobile)
  const pitchRoot = $("tm-pitch-mount");
  const workspaceRoot = document.querySelector('[data-tm-panel="roster"]');
  const capSlotIdx = currentSimCapIdx(mgr);
  const isTargetingCaptain = Boolean(
    sim.targetSlot && sim.targetSlot.group === "starter" && sim.targetSlot.idx === capSlotIdx
  );
  const marketSheetMode = useMarketSheetMode();
  const leagueSheetMode = useLeagueSheetMode();
  const mobileSlotSheet = useMobileSlotSheet();
  const { prevRoster, freeTransfers } = getPrevRosterAndTransfersForEvent(mgr, sim.selectedEventId);
  const liveDiff = computeTransferDiff(prevRoster, [...mgr.starters, ...mgr.subs].filter(Boolean));
  const livePaidSwaps = Math.max(0, liveDiff.transferCount - freeTransfers);
  const liveEstPenalty = livePaidSwaps * EXTRA_TRANSFER_COST;
  const canExitSimToDraft = Boolean(ev && (locked || isEvaluated) && !hasOpenSimEvent);

  if (workspaceRoot) {
    workspaceRoot.classList.toggle("is-single-col", locked || isEvaluated);
  }

  renderPitchView(pitchRoot, {
    event: ev,
    locked,
    isEvaluated,
    eventReceipt: myRecForEv,
    myRank: myStandingRow ? myStandingRow.rank : null,
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
    freeTransfers,
    transferCount: liveDiff.transferCount,
    paidSwaps: livePaidSwaps,
    estPenalty: liveEstPenalty,
    activeTargetSlot: sim.targetSlot,
    activeActionSlot: sim.activeActionSlot,
    showOpenMarketBtn: marketSheetMode,
    useMobileSlotSheet: mobileSlotSheet,
    enableDrag: isDragEnabled(),
    dragScopeRoot: marketSheetMode ? pitchRoot : workspaceRoot,
    onEnterDraftMode: canExitSimToDraft ? enterSimDraftMode : null,
    onViewScorecard: () => {
      if (ev) sim.selectedScorecardEventId = ev.event_id;
      sim.selectedScorecardUid = mgr.uid;
      if (leagueSheetMode) sim.scorecardSheetOpen = true;
      switchTmTab("league");
    },
    onSelectSlot: (slot) => {
      sim.activeActionSlot = null;
      sim.targetSlot = { group: slot.group, idx: slot.idx };
      if (marketSheetMode) sim.marketSheetOpen = true;
      renderAll();
    },
    onToggleActionSlot: (slot) => {
      const same =
        sim.activeActionSlot &&
        sim.activeActionSlot.group === slot.group &&
        sim.activeActionSlot.idx === slot.idx;
      sim.activeActionSlot = same
        ? null
        : { group: slot.group, idx: slot.idx, isCaptain: Boolean(slot.isCaptain) };
      renderAll();
    },
    onRemoveSlot: (group, idx) => {
      const rm = getSlotVal(mgr, group, idx);
      setSlotVal(mgr, group, idx, null);
      if (mgr.captainId === rm) mgr.captainId = firstNonStarStarter(mgr.starters);
      sim.activeActionSlot = null;
      sim.targetSlot = { group, idx };
      sfx.pick();
      renderAll();
    },
    onMakeCaptain: (debId) => {
      const deb = sim.debatersById.get(debId);
      if (deb && hasGoldStar(deb)) {
        sfx.reject();
        setTmToast("WSDC-starred debaters cannot be Captain.", "warn");
        return;
      }
      const prevRects = captureSocketRects(pitchRoot);
      mgr.captainId = debId;
      sim.activeActionSlot = null;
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
      sim.activeActionSlot = null;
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
      sim.activeActionSlot = null;
      sim.targetSlot = null;
      sim.marketSheetOpen = true;
      renderAll();
    },
    onShareSquad: async () => {
      const chk = validateRoster({
        starters: mgr.starters,
        subs: mgr.subs,
        captainId: mgr.captainId,
        debatersById: sim.debatersById,
      });
      const mode = await shareSquadCard({
        starters: mgr.starters,
        subs: mgr.subs,
        captainId: mgr.captainId,
        debatersById: sim.debatersById,
        eventLabel: friendlyEventLabel(ev),
        splitLabel: friendlySplitLabel(sim.activeSplit),
        leagueName: (sim.league && sim.league.name) || "",
        managerName: mgr.name,
        totalCost: chk.totalCost,
      });
      if (mode === "downloaded") setTmToast("Squad PNG downloaded!", "ok");
    },
  });

  // Mobile Slot Action Sheet (<= 640px) — supports both Edit actions & Evaluated Breakdown
  const activeSlotDebId = sim.activeActionSlot
    ? getSlotVal(mgr, sim.activeActionSlot.group, sim.activeActionSlot.idx)
    : null;
  const activeSlotDeb = activeSlotDebId ? sim.debatersById.get(activeSlotDebId) : null;
  let activeRecItem = null;
  if (isEvaluated && myRecForEv && myRecForEv.valid_entry && activeSlotDebId) {
    const stM = (myRecForEv.starters || []).find((s) => s.debater_id === activeSlotDebId);
    if (stM) activeRecItem = { kind: "starter", ...stM };
    else {
      const sbM = (myRecForEv.subs || []).find((sb) => sb.debater_id === activeSlotDebId);
      if (sbM) activeRecItem = { kind: "sub", ...sbM };
    }
  }
  renderMobileSlotActionSheet($("tm-slot-action-sheet"), $("tm-slot-sheet-backdrop"), {
    isOpen: Boolean(
      mobileSlotSheet &&
        (!locked || isEvaluated) &&
        sim.activeActionSlot &&
        activeSlotDeb &&
        !sim.marketSheetOpen
    ),
    slot: sim.activeActionSlot,
    debater: activeSlotDeb,
    receiptItem: activeRecItem,
    isEvaluated,
    onClose: () => {
      sim.activeActionSlot = null;
      renderAll();
    },
    onSwap: (slot) => {
      sfx.pick();
      sim.activeActionSlot = null;
      sim.targetSlot = { group: slot.group, idx: slot.idx };
      if (marketSheetMode) sim.marketSheetOpen = true;
      renderAll();
    },
    onMakeCaptain: (debId) => {
      const deb = sim.debatersById.get(debId);
      if (deb && hasGoldStar(deb)) return;
      mgr.captainId = debId;
      sim.activeActionSlot = null;
      sfx.captain();
      renderAll();
    },
    onPromoteSub: (subIdx) => {
      const tIdx = mgr.starters.findIndex((s) => s !== mgr.captainId);
      const sIdx = tIdx >= 0 ? tIdx : 2;
      const prevS = mgr.starters[sIdx];
      mgr.starters[sIdx] = mgr.subs[subIdx];
      mgr.subs[subIdx] = prevS;
      sim.activeActionSlot = null;
      sfx.swap();
      renderAll();
    },
    onRemove: (group, idx) => {
      const rm = getSlotVal(mgr, group, idx);
      setSlotVal(mgr, group, idx, null);
      if (mgr.captainId === rm) mgr.captainId = firstNonStarStarter(mgr.starters);
      sim.activeActionSlot = null;
      sim.targetSlot = { group, idx };
      sfx.pick();
      renderAll();
    },
  });

  // Market Mount (Hidden when Locked/Evaluated; Docked side-by-side in Desktop Native View, Sheet in Compact)
  const mktMount = $("tm-market-mount");
  const hideMkt = locked || isEvaluated;
  if (hideMkt) {
    sim.marketSheetOpen = false;
    mktMount.classList.add("hidden");
    $("tm-sheet-backdrop").classList.add("hidden");
  } else {
    mktMount.classList.remove("hidden");
    $("tm-sheet-backdrop").classList.toggle("hidden", !(marketSheetMode && sim.marketSheetOpen));
    mktMount.classList.toggle("is-sheet-mode", marketSheetMode);

    renderMarketPanel(mktMount, {
      debaters: sim.debaters,
      debatersById: sim.debatersById,
      starters: mgr.starters,
      subs: mgr.subs,
      locked,
      targetSlot: sim.targetSlot,
      isTargetingCaptain,
      filters: sim.marketFilters,
      isSheetMode: marketSheetMode,
      isSheetOpen: sim.marketSheetOpen,
      dragScopeRoot: marketSheetMode ? pitchRoot : workspaceRoot,
      onFilterChange: (patch) => {
        sim.marketFilters = { ...sim.marketFilters, ...patch };
        renderAll();
      },
      onPickDebater: (debId, slot) => {
        const deb = sim.debatersById.get(debId);
        let target = slot || findNextEmptySlot(mgr);
        if (!target) {
          setTmToast("Squad is full — click any debater in your lineup to swap them.", "warn");
          return;
        }
        if (!slot && deb && hasGoldStar(deb) && target.group === "starter" && target.idx === capSlotIdx) {
          const altS = mgr.starters.findIndex((s, i) => s === null && i !== capSlotIdx);
          if (altS !== -1) target = { group: "starter", idx: altS };
          else {
            const altB = mgr.subs.indexOf(null);
            if (altB !== -1) target = { group: "sub", idx: altB };
          }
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
  }

  // 4. Tab 2: Pick'ems & Trophy Card
  const evPk = compiledLeague && compiledLeague.pickems && ev && compiledLeague.pickems[ev.event_id];
  renderPickemsView($("tm-pickems-mount"), {
    event: ev,
    locked,
    pickemAnswers: mgr.pickemAnswers,
    pickemLeaderboard: (compiledLeague && compiledLeague.pickem_leaderboard) || [],
    pickemEventSummary: evPk || null,
    currentUid: mgr.uid,
    winnerUids: (evPk && evPk.winners) || [],
    collusionVoided: Boolean(evPk && evPk.collusion_voided),
    tiebreakerApplied: Boolean(evPk && evPk.tiebreaker_applied),
    onSelectAnswer: (qid, val) => {
      mgr.pickemAnswers[qid] = val;
      renderAll();
    },
    onTiebreakerInput: (qid, val) => {
      mgr.pickemAnswers[qid] = val;
      const dty = getManagerDirty(mgr);
      const chk = validateRoster({
        starters: mgr.starters,
        subs: mgr.subs,
        captainId: mgr.captainId,
        debatersById: sim.debatersById,
      });
      const fCnt = [...mgr.starters, ...mgr.subs].filter(Boolean).length;
      const clean = mgr.hasSavedEntry && !dty.isDirty && fCnt === 5 && chk.valid;
      renderStickySaveBar($("tm-save-bar"), {
        visible: !locked && (sim.activeTab === "roster" || (sim.activeTab === "pickems" && (dty.pickemsChanged || fCnt === 5))),
        rosterValid: chk.valid,
        rosterError: chk.errors[0] || "",
        filledCount: fCnt,
        isSavedClean: clean,
        isDraftOnly: !ev,
        rosterChanged: dty.rosterChanged,
        pickemsChanged: dty.pickemsChanged,
        onDiscard: dty.isDirty
          ? () => {
              restoreManagerFromSaved(mgr);
              sfx.pick();
              renderAll();
            }
          : null,
        onSaveClick: () => {
          const res = saveManagerEditorState(mgr);
          sfx.save();
          setTmToast(`Saved squad & Pick'ems for ${friendlyEventLabel(res.event)}!`, "ok");
          renderAll();
        },
      });
    },
  });

  // 5. Tab 3: League Standings & Matchday Scorecard
  const scBackdrop = $("tm-scorecard-backdrop");
  if (scBackdrop) {
    scBackdrop.classList.toggle(
      "hidden",
      !(leagueSheetMode && sim.scorecardSheetOpen && sim.activeTab === "league")
    );
  }
  const latestEvaluatedId = compiled.eventOrder[compiled.eventOrder.length - 1] || null;
  const activeScorecardEvId =
    sim.selectedScorecardEventId && compiled.eventOrder.includes(sim.selectedScorecardEventId)
      ? sim.selectedScorecardEventId
      : latestEvaluatedId;

  renderLeagueView($("tm-league-mount"), {
    splitId: sim.activeSplit,
    leagueMeta: sim.league,
    compiledLeague,
    events: compiled.evaluatedEvents,
    eventOrder: compiled.eventOrder,
    selectedManagerUid: sim.selectedScorecardUid,
    selectedScorecardEventId: activeScorecardEvId,
    currentUid: mgr.uid,
    debatersById: sim.debatersById,
    isSheetMode: leagueSheetMode,
    scorecardOpen: sim.scorecardSheetOpen,
    compareMode: sim.compareMode,
    onSelectManager: (uid) => {
      sim.selectedScorecardUid = uid;
      if (uid === mgr.uid) sim.compareMode = false;
      if (leagueSheetMode) sim.scorecardSheetOpen = true;
      renderAll();
    },
    onSelectScorecardEvent: (evId) => {
      sim.selectedScorecardEventId = evId;
      renderAll();
    },
    onCloseScorecard: () => {
      sim.scorecardSheetOpen = false;
      renderAll();
    },
    onToggleCompareMode: (flag) => {
      sim.compareMode = Boolean(flag);
      renderAll();
    },
    onReplayReveal: () => {
      if (activeScorecardEvId) {
        sim.revealEventId = activeScorecardEvId;
        renderAll();
      }
    },
    onOpenLeagueModal: () => {
      sim.accountModalOpen = true;
      renderAll();
    },
    onShareH2H: async ({ myReceipt, rivalReceipt, myRow, rivalRow, eventLabel }) => {
      const mode = await shareH2HCard({
        myReceipt,
        rivalReceipt,
        myName: (myRow && myRow.display_name) || "You",
        rivalName: (rivalRow && rivalRow.display_name) || "Rival",
        eventLabel,
        splitLabel: friendlySplitLabel(sim.activeSplit),
        leagueName: (sim.league && sim.league.name) || "",
        debatersById: sim.debatersById,
      });
      if (mode === "downloaded") setTmToast("H2H PNG downloaded!", "ok");
    },
    onShareScorecard: async ({ receipt, eventLabel, mgrRow, rankDelta, isMvp }) => {
      const mode = await shareScorecardCard({
        receipt,
        eventLabel,
        splitLabel: friendlySplitLabel(sim.activeSplit),
        leagueName: (sim.league && sim.league.name) || "",
        managerName: (mgrRow && mgrRow.display_name) || "Manager",
        rank: mgrRow ? mgrRow.rank : null,
        rankDelta,
        isMvp,
        debatersById: sim.debatersById,
      });
      if (mode === "downloaded") setTmToast("Scorecard PNG downloaded!", "ok");
    },
  });

  // 6. Sticky Save Bar (identical behavior to fantasy/app.js, including Draft-Only & Transfer diffs)
  const dirty = getManagerDirty(mgr);
  const check = validateRoster({
    starters: mgr.starters,
    subs: mgr.subs,
    captainId: mgr.captainId,
    debatersById: sim.debatersById,
  });
  const diff = computeTransferDiff(prevRoster, [...mgr.starters, ...mgr.subs].filter(Boolean));
  const paidSwaps = Math.max(0, diff.transferCount - freeTransfers);
  const estPenalty = paidSwaps * EXTRA_TRANSFER_COST;

  const filledCount = [...mgr.starters, ...mgr.subs].filter(Boolean).length;
  const isSavedClean = mgr.hasSavedEntry && !dirty.isDirty && filledCount === 5 && check.valid;

  renderStickySaveBar($("tm-save-bar"), {
    visible:
      !locked &&
      (sim.activeTab === "roster" ||
        (sim.activeTab === "pickems" && (dirty.pickemsChanged || filledCount === 5))),
    rosterValid: check.valid,
    rosterError: check.errors[0] || "",
    filledCount,
    isSavedClean,
    isDraftOnly: !ev,
    rosterChanged: dirty.rosterChanged,
    pickemsChanged: dirty.pickemsChanged,
    freeTransfers,
    transferCount: diff.transferCount,
    paidSwaps,
    estPenalty,
    onDiscard: dirty.isDirty
      ? () => {
          restoreManagerFromSaved(mgr);
          sfx.pick();
          renderAll();
        }
      : null,
    onSaveClick: () => {
      const res = saveManagerEditorState(mgr);
      sfx.save();
      setTmToast(
        res.mode === "draft"
          ? "Draft squad saved locally — ready when you schedule a tournament!"
          : `Saved squad & Pick'ems for ${friendlyEventLabel(res.event)} (local sandbox)!`,
        "ok"
      );
      renderAll();
    },
  });

  // 7. Native Manager Profile & League Modal (accessible from Native Topbar pill or League CTA)
  renderLeagueProfileModal($("tm-account-modal"), {
    isOpen: sim.accountModalOpen,
    profile: {
      display_name: mgr.name,
      linked_debater_id: mgr.linked_debater_id,
    },
    league: sim.league,
    debaters: sim.debaters,
    canSignOut: true,
    onClose: () => {
      sim.accountModalOpen = false;
      renderAll();
    },
    onSaveProfile: ({ display_name, linked_debater_id }) => {
      mgr.name = display_name;
      mgr.linked_debater_id = linked_debater_id || null;
      sim.accountModalOpen = false;
      sfx.save();
      setTmToast("Simulated manager profile updated.", "ok");
      renderAll();
    },
    onCreateLeague: (name) => {
      sim.league = {
        invite_code: "SIM420",
        name,
        member_uids: ["you", "bob", "cyril"],
      };
      sfx.save();
      setTmToast(`Created "${name}" (code SIM420)!`, "ok");
      renderAll();
    },
    onJoinLeague: (code) => {
      sim.league = {
        invite_code: code,
        name: `Friends League (${code})`,
        member_uids: ["you", "bob", "cyril"],
      };
      sfx.save();
      setTmToast(`Joined simulated league ${code}!`, "ok");
      renderAll();
    },
    onLeaveLeague: () => {
      sim.league = null;
      sfx.pick();
      setTmToast("Left simulated league — you can rejoin or create a new one anytime.", "info");
      renderAll();
    },
    onSignOut: () => {
      sim.accountModalOpen = false;
      sim.previewOnboarding = true;
      sim.onboardingMode = "auth";
      sfx.pick();
      renderAll();
    },
  });

  // 8. Matchday Reveal Ceremony Overlay
  const revEvId = sim.revealEventId;
  const revRec =
    revEvId &&
    compiledLeague &&
    compiledLeague.receipts &&
    compiledLeague.receipts[revEvId] &&
    compiledLeague.receipts[revEvId][mgr.uid];

  if (revEvId && revRec && revRec.valid_entry) {
    const standings = (compiledLeague && compiledLeague.standings) || [];
    const myStIdx = standings.findIndex((s) => s.uid === mgr.uid);
    const myStRow = myStIdx >= 0 ? standings[myStIdx] : null;
    const revEventObj = sim.events.find((e) => e.event_id === revEvId) || ev;
    const revMvp = compiledLeague && compiledLeague.mvp_by_event && compiledLeague.mvp_by_event[revEvId];
    let rivalTxt = "";
    if (myStRow && standings.length >= 2) {
      if (myStIdx === 0) {
        const lead = Math.max(0, myStRow.total_points - standings[1].total_points);
        rivalTxt =
          lead > 0.005
            ? `Leading ${standings[1].display_name} by +${formatFantasyPoints(lead)} pts`
            : `Tied for #1 with ${standings[1].display_name}!`;
      } else if (myStIdx > 0) {
        const gap = Math.max(0, standings[myStIdx - 1].total_points - myStRow.total_points);
        rivalTxt = `${formatFantasyPoints(gap)} pts behind ${standings[myStIdx - 1].display_name}`;
      }
    }

    const revEvPk = compiledLeague && compiledLeague.pickems && compiledLeague.pickems[revEvId];
    const myPk = revEvPk && revEvPk.by_uid && revEvPk.by_uid[mgr.uid];
    const revPickemResult = myPk
      ? {
          correct: Number(myPk.correct || 0),
          total: Number(myPk.total || 0),
          wonTransfer: Array.isArray(revEvPk.winners) && revEvPk.winners.includes(mgr.uid) && !revEvPk.collusion_voided,
        }
      : null;

    renderMatchdayReveal($("tm-reveal-modal"), {
      isOpen: true,
      receipt: revRec,
      eventLabel: friendlyEventLabel(revEventObj),
      leagueName: (sim.league && sim.league.name) || "",
      rank: myStRow ? myStRow.rank : null,
      rankDelta: myStRow ? myStRow.rank_delta : null,
      isMvp: Boolean(revMvp && revMvp.uid === mgr.uid),
      rivalCallout: rivalTxt,
      pickemResult: revPickemResult,
      debatersById: sim.debatersById,
      onClose: () => {
        sim.revealEventId = null;
        renderAll();
      },
      onViewLeague: () => {
        sim.revealEventId = null;
        sim.selectedScorecardEventId = revEvId;
        sim.selectedScorecardUid = mgr.uid;
        switchTmTab("league");
      },
      onShare: async () => {
        const mode = await shareScorecardCard({
          receipt: revRec,
          eventLabel: friendlyEventLabel(revEventObj),
          splitLabel: friendlySplitLabel(sim.activeSplit),
          leagueName: (sim.league && sim.league.name) || "",
          managerName: mgr.name,
          rank: myStRow ? myStRow.rank : null,
          rankDelta: myStRow ? myStRow.rank_delta : null,
          isMvp: Boolean(revMvp && revMvp.uid === mgr.uid),
          debatersById: sim.debatersById,
        });
        if (mode === "downloaded") setTmToast("Scorecard PNG downloaded!", "ok");
      },
    });
  } else {
    renderMatchdayReveal($("tm-reveal-modal"), { isOpen: false });
  }
}

// ---------------------------------------------------------------------------
// Right Control Deck Rendering (Lifecycle + Schedule + Tweaks + Perfs)
// ---------------------------------------------------------------------------

function renderRightControlDeck() {
  const mgr = activeMgr();
  const ev = getSelectedEvent();

  // 1. Lifecycle Status Pill + 3-Step Pipeline
  const stPill = $("tm-active-ev-status");
  if (stPill) {
    stPill.className = `tm-phase-pill mono${ev ? ` phase-${ev.status}` : ""}`;
    stPill.textContent = !ev
      ? "NO EVENT"
      : ev.status === "scheduled"
        ? "1 · SCHEDULED (OPEN)"
        : ev.status === "live"
          ? "2 · STARTED (LOCKED)"
          : "3 · EVALUATED";
  }

  const orderIdx = !ev ? -1 : ev.status === "scheduled" ? 0 : ev.status === "live" ? 1 : 2;
  document.querySelectorAll("#tm-stepper .tm-step").forEach((stepEl, idx) => {
    stepEl.classList.toggle("is-active", idx === orderIdx);
    stepEl.classList.toggle("is-done", orderIdx > idx);
  });

  const summary = $("tm-lifecycle-summary");
  if (summary) {
    clear(summary);
    if (!ev) {
      summary.textContent =
        "No tournament scheduled yet (Draft-Only mode). Schedule a fake tournament below to test open lineups, locking, and evaluation.";
    } else if (ev.status === "scheduled") {
      summary.appendChild(el("strong", "", ev.label));
      summary.appendChild(
        document.createTextNode(
          ` is OPEN (${ev.format} · ${ev.weight}×). Edit squads & Pick'ems on the left, then click Start Tournament to simulate deadline lock.`
        )
      );
    } else if (ev.status === "live") {
      summary.appendChild(el("strong", "", ev.label));
      summary.appendChild(
        document.createTextNode(
          " is LIVE & LOCKED! Lineups are frozen and Pick'em crowd splits are visible. Tweak stats below or click Evaluate Tournament to compile scores."
        )
      );
    } else {
      summary.appendChild(el("strong", "", ev.label));
      summary.appendChild(
        document.createTextNode(
          " is EVALUATED. Standings, scorecards, and Pick'em Free Transfers are compiled. Schedule a next tournament to test multi-event transfers & rank deltas!"
        )
      );
    }
  }

  const startBtn = $("btn-tm-start");
  const evalBtn = $("btn-tm-evaluate");
  const reopenBtn = $("btn-tm-reopen");
  const replayBtn = $("btn-tm-replay-reveal");
  const randBtn = $("btn-tm-randomize");

  if (startBtn) {
    startBtn.disabled = !ev || ev.status !== "scheduled";
    startBtn.textContent =
      ev && ev.status !== "scheduled" ? "Locked" : "▶ Start (Lock)";
  }
  if (evalBtn) {
    evalBtn.disabled = !ev;
    evalBtn.textContent =
      ev && ev.status === "evaluated" ? "↻ Re-Evaluate" : "★ Evaluate";
  }
  if (reopenBtn) reopenBtn.classList.toggle("hidden", !ev || ev.status === "scheduled");
  if (replayBtn) replayBtn.classList.toggle("hidden", !ev || ev.status !== "evaluated");
  if (randBtn) randBtn.disabled = !ev;
  $("ctrl-auto-reveal").checked = sim.autoRevealOnEval;

  // Split Tournament List
  const evList = $("tm-event-list");
  clear(evList);
  if (sim.events.length === 0) {
    evList.appendChild(
      el("div", "f-empty", "No tournaments scheduled yet. Use the form below to schedule one.")
    );
  } else {
    sim.events.forEach((item) => {
      const row = el("div", `tm-ev-row${item.event_id === sim.selectedEventId ? " is-selected" : ""}`);
      const main = el("div", "tm-ev-row-main");
      main.appendChild(el("div", "tm-ev-row-name", item.label));
      main.appendChild(
        el(
          "div",
          "tm-ev-row-meta",
          `${friendlySplitLabel(item.split)} · ${item.format} · ${item.weight}×`
        )
      );
      row.appendChild(main);

      const right = el("div", "tm-ev-row-right");
      const badgeTxt =
        item.status === "scheduled" ? "OPEN" : item.status === "live" ? "LIVE" : "SCORED";
      right.appendChild(el("span", `tm-phase-pill phase-${item.status} mono`, badgeTxt));

      const delBtn = el("button", "tm-ev-del-btn", "×");
      delBtn.type = "button";
      delBtn.title = `Remove ${item.label}`;
      delBtn.setAttribute("aria-label", `Remove ${item.label}`);
      delBtn.addEventListener("click", (e) => {
        e.stopPropagation();
        deleteTournament(item.event_id);
      });
      right.appendChild(delBtn);
      row.appendChild(right);

      row.addEventListener("click", () => {
        if (item.event_id === sim.selectedEventId) return;
        sfx.pick();
        sim.selectedEventId = item.event_id;
        sim.activeSplit = item.split;
        if (item.status === "evaluated") sim.selectedScorecardEventId = item.event_id;
        syncAllManagersToSelectedEvent();
        renderAll();
      });

      evList.appendChild(row);
    });
  }

  // Suggest next default tournament name in schedule input if empty
  const schedLabelInp = $("sched-label");
  if (schedLabelInp && !schedLabelInp.value.trim()) {
    schedLabelInp.placeholder = `e.g. DL${sim.eventSeq + 1} Weekend · Moravia`;
  }

  // 3. Active Event Tweaks & Pick'ems Key
  const hasEv = Boolean(ev);
  $("ctrl-kind").disabled = !hasEv;
  $("ctrl-format").disabled = !hasEv;
  $("ctrl-weight").disabled = !hasEv;
  $("btn-tm-rand-rival-picks").disabled = !hasEv;

  if (ev) {
    $("ctrl-kind").value = ev.kind;
    $("ctrl-format").value = ev.format;
    $("ctrl-weight").value = String(ev.weight);
  }
  $("ctrl-free-ft").value = String(mgr.bonusFreeTransfers || 0);

  const gradeBox = $("ctrl-pickem-grades");
  clear(gradeBox);
  if (!ev || !ev.pickems || ev.pickems.length === 0) {
    gradeBox.appendChild(
      el(
        "div",
        "f-empty",
        !ev ? "Schedule a tournament to configure Pick'ems." : "This tournament has no Pick'em questions."
      )
    );
  } else {
    ev.pickems.forEach((q) => {
      const lbl = el("label", "tm-tiny-label");
      lbl.appendChild(el("span", "", `Answer Key · ${q.prompt}`));
      const sel = el("select", "tm-num-input");

      const ungradedOpt = el("option", "", "— Ungraded (auto on Evaluate) —");
      ungradedOpt.value = "";
      sel.appendChild(ungradedOpt);

      q.options.forEach((o) => {
        const opt = el("option", "", o);
        opt.value = o;
        sel.appendChild(opt);
      });
      sel.value = q.correct_option || "";
      sel.addEventListener("change", (e) => {
        q.correct_option = e.target.value || null;
        q.graded = Boolean(q.correct_option && ev.status === "evaluated");
        renderAll();
      });
      lbl.appendChild(sel);
      gradeBox.appendChild(lbl);
    });

    if (ev.pickem_tiebreaker) {
      const tbLbl = el("label", "tm-tiny-label");
      tbLbl.appendChild(el("span", "", `Tiebreaker Actual · ${ev.pickem_tiebreaker.prompt}`));
      const tbInp = el("input", "tm-num-input");
      tbInp.type = "number";
      tbInp.step = "any";
      tbInp.placeholder = "Auto on Evaluate…";
      tbInp.value =
        ev.pickem_tiebreaker.actual_value !== null && ev.pickem_tiebreaker.actual_value !== undefined
          ? String(ev.pickem_tiebreaker.actual_value)
          : "";
      tbInp.addEventListener("change", (e) => {
        const v = parseNumericGuess(e.target.value);
        ev.pickem_tiebreaker.actual_value = v;
        ev.pickem_tiebreaker.graded = Boolean(v !== null && ev.status === "evaluated");
        renderAll();
      });
      tbLbl.appendChild(tbInp);
      gradeBox.appendChild(tbLbl);
    }
  }

  // 4. Per-Debater Tournament Stats
  const perfBox = $("ctrl-debater-perfs");
  clear(perfBox);
  $("ctrl-all-debs").checked = sim.showAllManagersPerfs;

  if (!ev) {
    perfBox.appendChild(
      el("div", "f-empty", "Schedule a tournament to simulate per-debater stats.")
    );
    return;
  }

  const debEntries = [];
  const seen = new Set();
  const addDebList = (list, ownerLabel) => {
    list.filter(Boolean).forEach((id) => {
      if (seen.has(id)) return;
      seen.add(id);
      debEntries.push({ id, ownerLabel });
    });
  };

  addDebList([...mgr.starters, ...mgr.subs], mgr.name.split(" ")[0]);
  if (sim.showAllManagersPerfs) {
    Object.values(sim.managers).forEach((m) => {
      if (m.uid === mgr.uid) return;
      const e = ev.entries && ev.entries[m.uid];
      const list = e ? [...e.starters, ...e.subs] : [...m.starters, ...m.subs];
      addDebList(list, m.name.split(" ")[0]);
    });
  }

  if (debEntries.length === 0) {
    perfBox.appendChild(el("div", "f-empty", "Draft debaters into a squad to edit their simulated stats."));
    return;
  }

  debEntries.forEach(({ id, ownerLabel }) => {
    const d = sim.debatersById.get(id);
    const p = getEventPerf(ev, id);
    const card = el("div", "tm-deb-sim-card");

    const head = el("div", "tm-deb-sim-head");
    const nameWrap = el("div");
    nameWrap.appendChild(el("span", "", d ? d.display_name : id));
    const roleTag =
      id === mgr.captainId
        ? "C 2×"
        : mgr.starters.includes(id)
          ? "Starter"
          : mgr.subs.includes(id)
            ? `Sub ${mgr.subs.indexOf(id) + 1}`
            : ownerLabel;
    nameWrap.appendChild(el("span", "tm-deb-sim-role", roleTag));
    head.appendChild(nameWrap);

    const attLbl = el("label", "tm-check-inline");
    const attChk = el("input");
    attChk.type = "checkbox";
    attChk.checked = p.attended;
    attChk.addEventListener("change", (e) => {
      p.attended = e.target.checked;
      if (!p.attended) p.rounds = 0;
      else if (p.rounds < 2) p.rounds = ev.format === "BP" ? 5 : 4;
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
    r1.appendChild(
      makeNum(ev.format === "BP" ? "BP 1sts" : "Wins", p.wins, 1, 0, 10, (v) => {
        p.wins = v;
      })
    );
    card.appendChild(r1);

    const r2 = el("div", "tm-sim-row");
    if (ev.format === "BP") {
      r2.appendChild(
        makeNum("BP 2nds", p.bpSeconds || 0, 1, 0, 10, (v) => {
          p.bpSeconds = v;
        })
      );
    }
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
    r2.appendChild(tryLbl);

    card.appendChild(r2);
    perfBox.appendChild(card);
  });
}

function switchTmTab(tab) {
  sim.activeTab = tab;
  sim.activeActionSlot = null;
  if (tab !== "league") sim.scorecardSheetOpen = false;
  sfx.pick();
  document.querySelectorAll("[data-tm-tab]").forEach((b) => {
    b.classList.toggle("is-active", b.dataset.tmTab === tab);
  });
  document.querySelectorAll("[data-tm-panel]").forEach((p) => {
    const show = p.dataset.tmPanel === tab;
    p.classList.toggle("hidden", !show);
    if (show) {
      p.classList.remove("f-tab-entering");
      void p.offsetWidth;
      p.classList.add("f-tab-entering");
      // Remove class after fade completes so its animation doesn't trap fixed sheets behind backdrops
      window.setTimeout(() => p.classList.remove("f-tab-entering"), 240);
    }
  });
  renderAll();
}

function startSimCountdownTicker() {
  if (countdownTimer) window.clearInterval(countdownTimer);
  countdownTimer = window.setInterval(() => {
    const ev = getSelectedEvent();
    if (!ev || ev.status !== "scheduled" || !ev.lock_at) return;
    const lockDt = parseEventLockDate(ev);
    if (!lockDt) return;

    const diff = lockDt.getTime() - Date.now();
    if (diff <= 0) {
      // Auto-start when simulated live countdown hits 0!
      startTournament(ev.event_id);
      return;
    }
    const pill = document.querySelector("[data-lock-countdown]");
    if (pill) {
      pill.classList.toggle("is-urgent", diff <= 24 * 3600 * 1000);
      const shortDt = pill.dataset.lockShort;
      pill.textContent = shortDt
        ? `Locks in ${formatCountdown(lockDt)} · ${shortDt}`
        : `Locks in ${formatCountdown(lockDt)}`;
    }
  }, 1000);
}

// ---------------------------------------------------------------------------
// Event Wiring & Password Gate ("brolsan")
// ---------------------------------------------------------------------------

function bindControls() {
  // Sound toggles (Test topbar + Native topbar)
  ["tm-sfx-toggle", "tm-native-sfx-toggle"].forEach((id) => {
    const btn = $(id);
    if (btn) {
      btn.addEventListener("click", () => {
        sfx.toggle();
        renderSoundButtons();
      });
    }
  });

  // Hide / Show Test Screen (Native Display Mode)
  $("btn-tm-hide-deck").addEventListener("click", () => setTestDeckHidden(true));
  $("btn-tm-hide-deck-side").addEventListener("click", () => setTestDeckHidden(true));
  $("tm-restore-pill").addEventListener("click", () => setTestDeckHidden(false));

  // Escape key closes any open modal or sheet cleanly
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    const rulesModal = $("tm-rules-modal");
    if (rulesModal && !rulesModal.classList.contains("hidden")) {
      rulesModal.classList.add("hidden");
      return;
    }
    if (sim.accountModalOpen) {
      sim.accountModalOpen = false;
      renderAll();
      return;
    }
    if (sim.revealEventId) {
      sim.revealEventId = null;
      renderAll();
      return;
    }
    if (sim.scorecardSheetOpen) {
      sim.scorecardSheetOpen = false;
      renderAll();
      return;
    }
    if (sim.marketSheetOpen) {
      sim.marketSheetOpen = false;
      renderAll();
      return;
    }
    if (sim.activeActionSlot) {
      sim.activeActionSlot = null;
      renderAll();
    }
  });

  // Keyboard shortcut: Shift+T toggles Native Display Mode cleanly
  document.addEventListener("keydown", (e) => {
    if (!e.shiftKey || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== "T" && e.key !== "t") return;
    const tag = document.activeElement && document.activeElement.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;
    if (document.activeElement && document.activeElement.isContentEditable) return;
    if ($("tm-workspace").classList.contains("hidden")) return;
    e.preventDefault();
    setTestDeckHidden(!sim.testDeckHidden);
  });

  // Native Account & Rules Modals
  $("tm-native-account-btn").addEventListener("click", () => {
    sim.accountModalOpen = true;
    renderAll();
  });
  $("tm-account-modal").addEventListener("click", (e) => {
    if (e.target === $("tm-account-modal")) {
      sim.accountModalOpen = false;
      renderAll();
    }
  });
  const openRules = () => $("tm-rules-modal").classList.remove("hidden");
  $("tm-native-rules-btn").addEventListener("click", openRules);
  $("tm-test-rules-btn").addEventListener("click", openRules);
  $("btn-tm-close-rules").addEventListener("click", () => $("tm-rules-modal").classList.add("hidden"));
  $("tm-rules-modal").addEventListener("click", (e) => {
    if (e.target === $("tm-rules-modal")) $("tm-rules-modal").classList.add("hidden");
  });

  // Onboarding Preview Controls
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

  // Tabs
  document.querySelectorAll("[data-tm-tab]").forEach((b) => {
    b.addEventListener("click", () => switchTmTab(b.dataset.tmTab));
  });

  // Lifecycle Action Buttons: Start / Evaluate / Reopen / Replay Reveal / Randomize / Clear All
  $("btn-tm-start").addEventListener("click", () => startTournament());
  $("btn-tm-evaluate").addEventListener("click", () => evaluateTournament());
  $("btn-tm-reopen").addEventListener("click", () => reopenTournament());
  $("btn-tm-replay-reveal").addEventListener("click", () => {
    const ev = getSelectedEvent();
    if (ev && ev.status === "evaluated") {
      sim.revealEventId = ev.event_id;
      sfx.pick();
      renderAll();
    }
  });
  $("btn-tm-randomize").addEventListener("click", () => {
    const ev = getSelectedEvent();
    if (!ev) return;
    randomizeEventStats(ev);
    sfx.pick();
    setTmToast(`Randomized realistic debater stats for "${ev.label}".`, "info");
    renderAll();
  });
  $("ctrl-auto-reveal").addEventListener("change", (e) => {
    sim.autoRevealOnEval = e.target.checked;
  });
  $("btn-tm-clear-events").addEventListener("click", clearAllTournaments);

  // Schedule Form Templates & Auto-Sync
  const tplMap = {
    dl: () => ({ label: `DL${sim.eventSeq + 1} Weekend · Moravia`, kind: "standard", format: "KP", weight: "1", lock: "2d" }),
    bp: () => ({ label: `Prague BP Open #${sim.eventSeq + 1}`, kind: "standard", format: "BP", weight: "1", lock: "2d" }),
    tryouts: () => ({ label: "Czech NT Tryouts (Winter Finale)", kind: "tryouts", format: "WSDC", weight: "1", lock: "6h" }),
    eurosdc: () => ({ label: "EuroSDC 2027 (Summer 1.5×)", kind: "eurosdc", format: "WSDC", weight: "1.5", lock: "2d" }),
    wsdc: () => ({ label: "WSDC 2027 Finale (Summer 2.0×)", kind: "wsdc", format: "WSDC", weight: "2", lock: "2d" }),
  };

  document.querySelectorAll("[data-sched-tpl]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fn = tplMap[btn.dataset.schedTpl];
      if (!fn) return;
      const cfg = fn();
      $("sched-label").value = cfg.label;
      $("sched-kind").value = cfg.kind;
      $("sched-format").value = cfg.format;
      $("sched-weight").value = cfg.weight;
      $("sched-lock").value = cfg.lock;
      sfx.pick();
    });
  });

  $("sched-kind").addEventListener("change", (e) => {
    const k = e.target.value;
    $("sched-weight").value = String(defaultWeightForKind(k));
    if (k === "tryouts" || k === "eurosdc" || k === "wsdc") {
      $("sched-format").value = "WSDC";
    }
  });

  $("tm-schedule-form").addEventListener("submit", (e) => {
    e.preventDefault();
    const label = $("sched-label").value.trim() || `DL${sim.eventSeq + 1} Weekend`;
    scheduleFakeTournament({
      label,
      kind: $("sched-kind").value,
      format: $("sched-format").value,
      weight: Number($("sched-weight").value),
      lockPreset: $("sched-lock").value,
      pickemsMode: $("sched-pickems").value,
    });
    $("sched-label").value = "";
  });

  // Quick Scenario Presets
  document.querySelectorAll("[data-preset]").forEach((b) => {
    b.addEventListener("click", () => applyScenarioPreset(b.dataset.preset));
  });

  // Active Event Settings Overrides
  $("ctrl-kind").addEventListener("change", (e) => {
    const ev = getSelectedEvent();
    if (!ev) return;
    ev.kind = e.target.value;
    ev.split = splitForKind(ev.kind);
    ev.weight = defaultWeightForKind(ev.kind);
    sim.activeSplit = ev.split;
    renderAll();
  });
  $("ctrl-format").addEventListener("change", (e) => {
    const ev = getSelectedEvent();
    if (!ev) return;
    ev.format = e.target.value;
    renderAll();
  });
  $("ctrl-weight").addEventListener("change", (e) => {
    const ev = getSelectedEvent();
    if (!ev) return;
    ev.weight = Number(e.target.value);
    renderAll();
  });
  $("ctrl-free-ft").addEventListener("change", (e) => {
    activeMgr().bonusFreeTransfers = Math.max(0, Number(e.target.value) || 0);
    renderAll();
  });
  $("btn-tm-rand-rival-picks").addEventListener("click", () => {
    const ev = getSelectedEvent();
    if (!ev) return;
    randomizeRivalPickems(ev, { includeActive: false });
    sfx.pick();
    setTmToast("Randomized Bob & Cyril's Pick'em predictions.", "info");
    renderAll();
  });
  $("ctrl-all-debs").addEventListener("change", (e) => {
    sim.showAllManagersPerfs = e.target.checked;
    renderAll();
  });

  // Backdrops & Outside-Click Dismiss
  $("tm-sheet-backdrop").addEventListener("click", () => {
    sim.marketSheetOpen = false;
    renderAll();
  });
  $("tm-scorecard-backdrop").addEventListener("click", () => {
    sim.scorecardSheetOpen = false;
    renderAll();
  });
  $("tm-slot-sheet-backdrop").addEventListener("click", () => {
    sim.activeActionSlot = null;
    renderAll();
  });
  document.addEventListener("click", (e) => {
    if (!sim.activeActionSlot) return;
    if (e.target && e.target.closest && e.target.closest("[data-shield-socket], #tm-slot-action-sheet")) {
      return;
    }
    sim.activeActionSlot = null;
    renderAll();
  });

  // Responsive Resize Handling (Matches fantasy/app.js)
  let lastMarketSheet = useMarketSheetMode();
  let lastLeagueSheet = useLeagueSheetMode();
  window.addEventListener("resize", () => {
    const nowMkt = useMarketSheetMode();
    const nowLg = useLeagueSheetMode();
    if (nowMkt !== lastMarketSheet) {
      lastMarketSheet = nowMkt;
      sim.marketSheetOpen = false;
      clear($("tm-market-mount"));
      renderAll();
    } else if (nowLg !== lastLeagueSheet) {
      lastLeagueSheet = nowLg;
      sim.scorecardSheetOpen = false;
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
      _basePendingWsdc: Math.max(0, Math.floor(Number(d.pending_wsdc_count || 0))),
      _basePendingEuro: Math.max(0, Math.floor(Number(d.pending_eurosdc_count || 0))),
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
  startSimCountdownTicker();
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
