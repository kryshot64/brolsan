/**
 * Buzernat v4.0 Fantasy Hub Controller (Live Firebase Auth + Firestore).
 * Orchestrates shared matte UI & tactile shield-physics modules.
 * Split switching is automatic (controlled via GitHub Actions).
 * Strict safe DOM APIs only (createElement / textContent); zero email persistence.
 */

import {
  isFirebaseConfigured,
  onAuthChange,
  signInWithGoogle,
  signOutUser,
} from "./firebase.js";
import {
  createLeague,
  getCompiledLeague,
  getCompiledSplit,
  getDraftSquad,
  getManagerProfile,
  getMyEntry,
  joinLeague,
  leaveLeague,
  listEvents,
  listMyLeagues,
  saveDraftSquad,
  saveManagerProfile,
  saveMyEntry,
} from "./api.js";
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
  formatCountdown,
  friendlyEventLabel,
  friendlySplitLabel,
  parseEventLockDate,
  parseEventUnlockDate,
  svgIcon,
} from "./ui_dom.js";
import {
  shareH2HCard,
  shareScorecardCard,
  shareSquadCard,
} from "./share_card.js";
import {
  hasSeenMatchdayReveal,
  markMatchdayRevealSeen,
  renderMatchdayReveal,
} from "./ui_reveal.js";
import {
  captureSocketRects,
  playFlipSwaps,
  sfx,
  triggerSocketImpact,
  triggerSocketRejectFlash,
  triggerSquadCompleteWave,
} from "./ui_motion.js";
import {
  renderAuthGate,
  renderLeagueProfileModal,
  renderOnboardingFlow,
} from "./ui_onboarding.js";
import {
  renderCurrentTournamentBanner,
  renderMobileSlotActionSheet,
  renderPitchView,
  renderStickySaveBar,
  resolveFormationOrder,
} from "./ui_pitch.js";
import { renderMarketPanel } from "./ui_market.js";
import { renderPickemsView } from "./ui_pickems.js";
import { renderLeagueView } from "./ui_league.js";

const $ = (id) => document.getElementById(id);
const PINNED_STORAGE_KEY = "karticky_pinned_debater_id";
const PENDING_JOIN_KEY = "karticky_fantasy_pending_join";

function readPendingInviteCode() {
  try {
    const params = new URLSearchParams(window.location.search);
    const fromUrl = String(params.get("join") || "").trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (/^[A-Z0-9]{6}$/.test(fromUrl)) {
      window.sessionStorage.setItem(PENDING_JOIN_KEY, fromUrl);
      const cleanUrl = new URL(window.location.href);
      cleanUrl.searchParams.delete("join");
      window.history.replaceState({}, "", cleanUrl.toString());
      return fromUrl;
    }
    const stored = String(window.sessionStorage.getItem(PENDING_JOIN_KEY) || "").trim().toUpperCase();
    return /^[A-Z0-9]{6}$/.test(stored) ? stored : "";
  } catch (_err) {
    return "";
  }
}

function clearPendingInviteCode() {
  state.pendingInviteCode = "";
  try {
    window.sessionStorage.removeItem(PENDING_JOIN_KEY);
  } catch (_err) {
    // Ignore
  }
}

function getAnalyticsPinnedDebater(debatersById) {
  try {
    const pinnedId = window.localStorage.getItem(PINNED_STORAGE_KEY);
    if (!pinnedId || !debatersById) return null;
    return debatersById.get(pinnedId) || null;
  } catch (_err) {
    return null;
  }
}

const state = {
  user: null,
  profile: null,
  draftSquad: null,
  debaters: [],
  debatersById: new Map(),
  events: [],
  leagues: [],
  activeSplit: "winter",
  selectedEventId: null,
  selectedLeagueCode: null,
  compiled: null,

  // Editable draft state for current event
  starters: [null, null, null],
  subs: [null, null],
  captainId: null,
  pickemAnswers: {},
  hasSavedEntryForEvent: false,
  savedSnapshot: null,
  savedRosterSig: "",
  savedPickemsSig: "",

  // UI view state
  activeTab: "roster",
  onboardingSkipped: false,
  onboardingStep: 1,
  onboardingCreatedLeague: null,
  pendingInviteCode: "",
  onboardingBusy: false,
  onboardingError: "",
  accountModalOpen: false,
  savingEntry: false,

  // Market & targeting
  targetSlot: null,
  activeActionSlot: null,
  marketSheetOpen: false,
  marketFilters: {
    query: "",
    affordableOnly: false,
    fitAvgOnly: false,
    sort: "price_desc",
  },

  // League master-detail selection
  selectedManagerUid: null,
  selectedScorecardEventId: null,
  scorecardSheetOpen: false,
  leagueCompareMode: false,
  revealEventId: null,
};

let toastTimer = null;
let countdownTimer = null;

function isCompactViewport() {
  return typeof window !== "undefined" && window.innerWidth < 1040;
}

function isLeagueSheetViewport() {
  return typeof window !== "undefined" && window.innerWidth < 960;
}

function isMobileSlotSheetViewport() {
  return typeof window !== "undefined" && window.innerWidth <= 640;
}

function isDragEnabledViewport() {
  if (typeof window === "undefined") return false;
  const coarse = typeof window.matchMedia === "function" && window.matchMedia("(pointer: coarse)").matches;
  return !coarse && window.innerWidth >= 1040;
}

function setToast(msg, tone = "info", autoHideMs = 4500) {
  const box = $("fantasy-toast");
  if (!box) return;
  box.textContent = msg;
  box.dataset.tone = tone;
  box.classList.remove("hidden");
  if (toastTimer) window.clearTimeout(toastTimer);
  if (autoHideMs > 0) {
    toastTimer = window.setTimeout(() => box.classList.add("hidden"), autoHideMs);
  }
}

function clearToast() {
  const box = $("fantasy-toast");
  if (box) box.classList.add("hidden");
}

function isEventLocked(ev) {
  const dt = parseEventLockDate(ev);
  if (!dt) return false;
  return Date.now() >= dt.getTime();
}

function getSelectedEvent() {
  return state.events.find((e) => e.event_id === state.selectedEventId) || null;
}

function getSelectedLeagueMeta() {
  return state.leagues.find((l) => l.invite_code === state.selectedLeagueCode) || null;
}

function getSelectedLeagueCompiled() {
  if (!state.compiled || !state.compiled.leagues || !state.selectedLeagueCode) return null;
  return state.compiled.leagues[state.selectedLeagueCode] || null;
}

function getMyPreviousRosterAndTransfers() {
  const lg = getSelectedLeagueCompiled();
  if (!lg || !state.user) {
    return { prevRoster: null, freeTransfers: FREE_TRANSFERS_PER_SPLIT };
  }
  const standing = (lg.standings || []).find((s) => s.uid === state.user.uid);
  const freeTransfers = standing
    ? Number(standing.free_transfers_remaining)
    : FREE_TRANSFERS_PER_SPLIT;

  let prevRoster = null;
  const order = (state.compiled && state.compiled.event_order) || [];
  for (const evId of order) {
    if (evId === state.selectedEventId) break;
    const rec = lg.receipts && lg.receipts[evId] && lg.receipts[evId][state.user.uid];
    if (rec && rec.valid_entry && Array.isArray(rec.roster_ids)) {
      prevRoster = rec.roster_ids;
    }
  }
  return { prevRoster, freeTransfers };
}

function rosterSignature() {
  return JSON.stringify({ s: state.starters, b: state.subs, c: state.captainId });
}

function pickemsSignature() {
  const sorted = {};
  Object.keys(state.pickemAnswers || {})
    .sort()
    .forEach((k) => {
      sorted[k] = state.pickemAnswers[k];
    });
  return JSON.stringify(sorted);
}

function snapshotSavedState() {
  state.savedRosterSig = rosterSignature();
  state.savedPickemsSig = pickemsSignature();
  state.savedSnapshot = JSON.stringify({
    starters: [...state.starters],
    subs: [...state.subs],
    captainId: state.captainId,
    pickemAnswers: { ...state.pickemAnswers },
  });
}

function getDirtyStatus() {
  const rosterChanged = rosterSignature() !== state.savedRosterSig;
  const pickemsChanged = pickemsSignature() !== state.savedPickemsSig;
  return {
    isDirty: rosterChanged || pickemsChanged,
    rosterChanged,
    pickemsChanged,
  };
}

function discardUnsavedChanges() {
  if (!state.savedSnapshot) return;
  try {
    const snap = JSON.parse(state.savedSnapshot);
    state.starters = Array.isArray(snap.starters) ? [...snap.starters] : [null, null, null];
    state.subs = Array.isArray(snap.subs) ? [...snap.subs] : [null, null];
    state.captainId = snap.captainId || null;
    state.pickemAnswers = snap.pickemAnswers ? { ...snap.pickemAnswers } : {};
    sfx.pick();
    renderAll();
  } catch (_err) {
    // Ignore
  }
}

function shouldShowOnboarding() {
  if (!state.user) return false;
  if (state.onboardingCreatedLeague) return true;
  if (state.leagues.length > 0) return false;
  return !state.onboardingSkipped;
}

function firstNonStarStarter(starters) {
  return (
    starters.find((id) => {
      if (!id) return false;
      const d = state.debatersById.get(id);
      return d && !hasGoldStar(d);
    }) || null
  );
}

// ---------------------------------------------------------------------------
// Data Loading (Exact Analytics Legacy Filter + Automatic Split Detection)
// ---------------------------------------------------------------------------

async function loadDebatersDataset() {
  const resp = await fetch("./data/debaters.json", { cache: "no-cache" });
  if (!resp.ok) throw new Error(`Could not load debater ratings (HTTP ${resp.status})`);
  const data = await resp.json();
  const genMs = data.generated_at ? Date.parse(data.generated_at) : Date.now();
  const refMs = Number.isFinite(genMs) ? genMs : Date.now();
  const refYear = new Date(refMs).getUTCFullYear();

  state.debaters = (data.debaters || []).map((d) => {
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
  state.debatersById = new Map(state.debaters.map((d) => [d.id, d]));
}

async function loadCompiledForSelectedLeague() {
  try {
    const meta = await getCompiledSplit(state.activeSplit);
    if (!meta) {
      state.compiled = null;
      return;
    }
    const leaguesMap = meta.leagues && typeof meta.leagues === "object" ? { ...meta.leagues } : {};
    if (state.selectedLeagueCode) {
      try {
        const lgDoc = await getCompiledLeague(state.activeSplit, state.selectedLeagueCode);
        if (lgDoc) {
          leaguesMap[state.selectedLeagueCode] = lgDoc;
        }
      } catch (_err) {
        // Fallback to any inline legacy league snapshot
      }
    }
    state.compiled = { ...meta, leagues: leaguesMap };
  } catch (_err) {
    state.compiled = null;
  }
}

async function detectActiveSplitAndEvent() {
  // Automatically determine active split & default tournament from Firestore events.
  // Respects unlock_at: if a locked event is still inside its tournament weekend, keep it selected
  // by default while users can switch to any upcoming/other event via the Hero dropdown.
  const nowMs = Date.now();
  const inWeekend = state.events.find((e) => {
    const ldt = parseEventLockDate(e);
    const udt = parseEventUnlockDate(e);
    return Boolean(ldt && nowMs >= ldt.getTime() && udt && nowMs < udt.getTime());
  });
  const upcoming = state.events.find((e) => !isEventLocked(e));
  const chosen = inWeekend || upcoming || state.events[state.events.length - 1] || null;
  if (chosen) {
    state.activeSplit = chosen.split || "winter";
    state.selectedEventId = chosen.event_id;
    state.selectedScorecardEventId = chosen.event_id;
  } else {
    // Check compiled snapshots if no events scheduled yet
    let compSummer = null;
    try {
      compSummer = await getCompiledSplit("summer");
    } catch (_err) {
      compSummer = null;
    }
    const summerDropMs = Date.parse("2027-01-09T23:59:00+01:00");
    state.activeSplit =
      (compSummer && (compSummer.event_order || []).length > 0) || Date.now() >= summerDropMs
        ? "summer"
        : "winter";
    state.selectedEventId = null;
    state.selectedScorecardEventId = null;
  }

  await loadCompiledForSelectedLeague();
  await loadEntryForSelectedEvent();
}

async function loadFantasyStateForUser(user) {
  clearToast();
  try {
    state.profile = await getManagerProfile(user.uid);
    const isBrandNewProfile = !state.profile;
    const pinnedDeb = getAnalyticsPinnedDebater(state.debatersById);
    if (!state.profile) {
      const initialName = (
        (pinnedDeb && pinnedDeb.display_name) ||
        user.displayName ||
        "Debater"
      ).slice(0, 60);
      state.profile = await saveManagerProfile(user.uid, {
        display_name: initialName,
        linked_debater_id: pinnedDeb ? pinnedDeb.id : null,
      });
    } else if (pinnedDeb && !state.profile.linked_debater_id) {
      state.profile = {
        ...state.profile,
        linked_debater_id: pinnedDeb.id,
      };
    }
    $("user-badge-name").textContent = state.profile.display_name || "Manager";
    state.onboardingStep = isBrandNewProfile ? 1 : 2;

    const [events, leagues, draftSquad] = await Promise.all([
      listEvents(),
      listMyLeagues(user.uid),
      getDraftSquad(user.uid).catch(() => null),
    ]);
    state.draftSquad = draftSquad || (state.profile && state.profile.draft_squad) || null;
    state.events = events.sort((a, b) => {
      const da = parseEventLockDate(a);
      const db = parseEventLockDate(b);
      return (da ? da.getTime() : 9e15) - (db ? db.getTime() : 9e15);
    });
    state.leagues = leagues;

    if (
      state.leagues.length > 0 &&
      !state.leagues.some((l) => l.invite_code === state.selectedLeagueCode)
    ) {
      state.selectedLeagueCode = state.leagues[0].invite_code;
    }
    state.selectedManagerUid = user.uid;

    await detectActiveSplitAndEvent();
    maybeTriggerUnseenMatchdayReveal();
    renderAll();
  } catch (err) {
    setToast(`Couldn't load your Fantasy season: ${err.message}`, "error");
  }
}

async function loadEntryForSelectedEvent() {
  state.starters = [null, null, null];
  state.subs = [null, null];
  state.captainId = null;
  state.pickemAnswers = {};
  state.hasSavedEntryForEvent = false;
  state.targetSlot = null;
  state.activeActionSlot = null;

  if (!state.user) {
    snapshotSavedState();
    return;
  }
  if (!state.selectedEventId) {
    const draft = state.draftSquad || (state.profile && state.profile.draft_squad);
    if (draft && Array.isArray(draft.starters) && Array.isArray(draft.subs)) {
      state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
      state.subs = [draft.subs[0] || null, draft.subs[1] || null];
      state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
      state.hasSavedEntryForEvent = [...state.starters, ...state.subs].filter(Boolean).length === 5;
    }
    snapshotSavedState();
    return;
  }
  try {
    const entry = await getMyEntry(state.selectedEventId, state.user.uid);
    if (entry && entry.payload) {
      const p = entry.payload;
      const st = Array.isArray(p.starters) ? p.starters : [];
      const sb = Array.isArray(p.subs) ? p.subs : [];
      state.starters = [st[0] || null, st[1] || null, st[2] || null];
      state.subs = [sb[0] || null, sb[1] || null];
      state.captainId = p.captain_id || firstNonStarStarter(state.starters);
      state.pickemAnswers =
        p.pickem_answers && typeof p.pickem_answers === "object" ? { ...p.pickem_answers } : {};
      state.hasSavedEntryForEvent = true;
    } else {
      const { prevRoster } = getMyPreviousRosterAndTransfers();
      if (prevRoster && prevRoster.length === 5) {
        state.starters = prevRoster.slice(0, 3);
        state.subs = prevRoster.slice(3, 5);
        state.captainId = firstNonStarStarter(state.starters);
      } else {
        const draft = state.draftSquad || (state.profile && state.profile.draft_squad);
        if (draft && Array.isArray(draft.starters) && Array.isArray(draft.subs)) {
          state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
          state.subs = [draft.subs[0] || null, draft.subs[1] || null];
          state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
        }
      }
    }
  } catch (err) {
    setToast(`Couldn't load your saved squad: ${err.message}`, "error");
  }
  snapshotSavedState();
}

// ---------------------------------------------------------------------------
// Tactile Roster Mutations (Non-WSDC-Starred Captain + FLIP Swaps + Sparks)
// ---------------------------------------------------------------------------

function currentTopCaptainSlotIdx() {
  return resolveFormationOrder(state.starters, state.captainId).topIdx;
}

function getSlotValue(group, idx) {
  return group === "starter" ? state.starters[idx] : state.subs[idx];
}

function setSlotValue(group, idx, val) {
  if (group === "starter") state.starters[idx] = val;
  else state.subs[idx] = val;
}

function canDropOnSocket(source, target) {
  const ev = getSelectedEvent();
  if (ev && isEventLocked(ev)) return { ok: false, reason: "Lineup is locked." };

  const capSlotIdx = currentTopCaptainSlotIdx();
  const targetIsCaptainPos = target.group === "starter" && target.idx === capSlotIdx;

  const incomingDeb = state.debatersById.get(source.debaterId);
  if (!incomingDeb) return { ok: false, reason: "Unknown debater." };

  if (targetIsCaptainPos && hasGoldStar(incomingDeb)) {
    return {
      ok: false,
      reason: "Captains can't have WSDC stars.",
    };
  }

  if (source.kind === "slot") {
    // Prevent swapping Captain with ANY WSDC-starred debater (starter or sub)
    const srcIsCaptainPos = source.group === "starter" && source.idx === capSlotIdx;
    if (srcIsCaptainPos) {
      const targetDebId = getSlotValue(target.group, target.idx);
      const targetDeb = targetDebId ? state.debatersById.get(targetDebId) : null;
      if (targetDeb && hasGoldStar(targetDeb)) {
        return {
          ok: false,
          reason: "Captains can't have WSDC stars.",
        };
      }
    }
    return { ok: true };
  }

  const all = [...state.starters, ...state.subs].filter(Boolean);
  if (all.includes(source.debaterId)) {
    return { ok: false, reason: "Already in your squad." };
  }
  const displacedId = getSlotValue(target.group, target.idx);
  const displaced = displacedId ? state.debatersById.get(displacedId) : null;
  const currentCost = all.reduce((s, id) => s + ((state.debatersById.get(id) || {})._price || 0), 0);
  const nextCost = Math.round((currentCost - (displaced ? displaced._price : 0) + incomingDeb._price) * 10) / 10;
  if (nextCost > DEFAULT_BUDGET + 1e-9) {
    return {
      ok: false,
      reason: `Over 100.0M budget cap by +${(nextCost - DEFAULT_BUDGET).toFixed(1)}M.`,
    };
  }
  return { ok: true };
}

function handleDropOnSocket(source, target) {
  const chk = canDropOnSocket(source, target);
  if (!chk.ok) {
    sfx.reject();
    const pitchRoot = $("pitch-mount");
    const targetSock = pitchRoot && pitchRoot.querySelector(`[data-shield-socket="${target.group}:${target.idx}"]`);
    if (targetSock) triggerSocketRejectFlash(targetSock, chk.reason);
    setToast(chk.reason, "warn");
    return;
  }

  const pitchRoot = $("pitch-mount");
  const prevRects = captureSocketRects(pitchRoot);
  const wasFull = [...state.starters, ...state.subs].filter(Boolean).length === 5;
  const capSlotIdx = currentTopCaptainSlotIdx();
  const targetIsCaptainPos = target.group === "starter" && target.idx === capSlotIdx;

  let landedDebId = null;
  let promotedCaptain = false;

  if (source.kind === "slot") {
    const srcVal = getSlotValue(source.group, source.idx);
    const dstVal = getSlotValue(target.group, target.idx);
    setSlotValue(target.group, target.idx, srcVal);
    setSlotValue(source.group, source.idx, dstVal);
    landedDebId = srcVal;

    const srcDeb = srcVal ? state.debatersById.get(srcVal) : null;
    const dstDeb = dstVal ? state.debatersById.get(dstVal) : null;

    if (targetIsCaptainPos && srcVal && srcDeb && !hasGoldStar(srcDeb)) {
      state.captainId = srcVal;
      promotedCaptain = true;
    } else if (source.group === "starter" && source.idx === capSlotIdx) {
      state.captainId =
        dstVal && dstDeb && !hasGoldStar(dstDeb) ? dstVal : firstNonStarStarter(state.starters);
      promotedCaptain = Boolean(state.captainId);
    } else if (!state.captainId || !state.starters.includes(state.captainId)) {
      state.captainId = firstNonStarStarter(state.starters);
    }
  } else if (source.kind === "market") {
    const incomingDeb = state.debatersById.get(source.debaterId);
    setSlotValue(target.group, target.idx, source.debaterId);
    landedDebId = source.debaterId;
    if (
      incomingDeb &&
      !hasGoldStar(incomingDeb) &&
      (targetIsCaptainPos || (!state.captainId && target.group === "starter"))
    ) {
      state.captainId = source.debaterId;
      promotedCaptain = true;
    }
    state.targetSlot = findNextEmptySlot();
    if (isCompactViewport()) state.marketSheetOpen = false;
  }

  renderRosterAndMarket();
  renderSaveBarAndModals();
  renderTabBadges();

  const landedDeb = landedDebId ? state.debatersById.get(landedDebId) : null;
  const sockSelector = `[data-shield-socket="${target.group}:${target.idx}"]`;
  const landedSocket = pitchRoot && pitchRoot.querySelector(sockSelector);
  const isCapNow = Boolean(landedDebId && landedDebId === state.captainId && target.group === "starter");

  if (landedSocket) {
    triggerSocketImpact(landedSocket, {
      color: debaterSparkColor(landedDeb, isCapNow),
      isCaptain: isCapNow,
      sparkCount: isCapNow ? 12 : 10,
    });
  }
  playFlipSwaps(pitchRoot, prevRects, landedDebId);

  const nowFull = [...state.starters, ...state.subs].filter(Boolean).length === 5;
  const validNow = validateRoster({
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
  }).valid;

  if (!wasFull && nowFull && validNow) {
    sfx.complete();
    triggerSquadCompleteWave(pitchRoot);
  } else if (promotedCaptain) {
    sfx.captain();
  } else if (source.kind === "slot") {
    sfx.swap();
  } else {
    sfx.thud();
  }
}

function findNextEmptySlot() {
  const sIdx = state.starters.indexOf(null);
  if (sIdx !== -1) return { group: "starter", idx: sIdx };
  const bIdx = state.subs.indexOf(null);
  if (bIdx !== -1) return { group: "sub", idx: bIdx };
  return null;
}

function handlePickFromMarket(debaterId, explicitSlot) {
  const deb = state.debatersById.get(debaterId);
  let target = explicitSlot || findNextEmptySlot();
  if (!target) {
    setToast("All 5 slots are filled — click any debater in your lineup to swap them.", "warn");
    return;
  }
  // If no explicit slot and picking a WSDC-starred debater, avoid placing them in an empty Captain slot if a flanking slot is open
  if (!explicitSlot && deb && hasGoldStar(deb)) {
    const capIdx = currentTopCaptainSlotIdx();
    if (target.group === "starter" && target.idx === capIdx) {
      const altStarter = state.starters.findIndex((s, i) => s === null && i !== capIdx);
      if (altStarter !== -1) target = { group: "starter", idx: altStarter };
      else {
        const altSub = state.subs.indexOf(null);
        if (altSub !== -1) target = { group: "sub", idx: altSub };
      }
    }
  }
  handleDropOnSocket({ kind: "market", debaterId }, target);
}

function handleRemoveFromSlot(group, idx) {
  const removed = getSlotValue(group, idx);
  setSlotValue(group, idx, null);
  if (state.captainId === removed) {
    state.captainId = firstNonStarStarter(state.starters);
  }
  state.activeActionSlot = null;
  state.targetSlot = { group, idx };
  sfx.pick();
  renderRosterAndMarket();
  renderSaveBarAndModals();
  renderTabBadges();
}

function handleMakeCaptain(debaterId) {
  if (!state.starters.includes(debaterId)) return;
  const deb = state.debatersById.get(debaterId);
  if (deb && hasGoldStar(deb)) {
    sfx.reject();
    setToast("WSDC-starred debaters cannot be Captain.", "warn");
    return;
  }
  const pitchRoot = $("pitch-mount");
  const prevRects = captureSocketRects(pitchRoot);
  state.captainId = debaterId;
  state.activeActionSlot = null;
  renderRosterAndMarket();
  renderSaveBarAndModals();

  playFlipSwaps(pitchRoot, prevRects);
  const capIdx = state.starters.indexOf(debaterId);
  const capSock = pitchRoot && pitchRoot.querySelector(`[data-shield-socket="starter:${capIdx}"]`);
  if (capSock) {
    triggerSocketImpact(capSock, { color: "#d1d626", isCaptain: true, sparkCount: 12 });
  }
  sfx.captain();
}

function handlePromoteSub(subIdx) {
  const pitchRoot = $("pitch-mount");
  const prevRects = captureSocketRects(pitchRoot);
  const targetIdx = state.starters.findIndex((s) => s !== state.captainId);
  const sIdx = targetIdx >= 0 ? targetIdx : 2;
  const prevStarter = state.starters[sIdx];
  state.starters[sIdx] = state.subs[subIdx];
  state.subs[subIdx] = prevStarter;
  if (!state.captainId || !state.starters.includes(state.captainId)) {
    state.captainId = firstNonStarStarter(state.starters);
  }
  state.activeActionSlot = null;
  renderRosterAndMarket();
  renderSaveBarAndModals();
  playFlipSwaps(pitchRoot, prevRects);
  sfx.swap();
}

function handleSwapSubsOrder() {
  const pitchRoot = $("pitch-mount");
  const prevRects = captureSocketRects(pitchRoot);
  const tmp = state.subs[0];
  state.subs[0] = state.subs[1];
  state.subs[1] = tmp;
  renderRosterAndMarket();
  renderSaveBarAndModals();
  playFlipSwaps(pitchRoot, prevRects);
  sfx.swap();
}

// ---------------------------------------------------------------------------
// Entry Save & Non-CA Confirmation Flow
// ---------------------------------------------------------------------------

function handleSaveClick() {
  const ev = getSelectedEvent();
  if (!state.user) return;
  if (ev && isEventLocked(ev)) {
    setToast("This tournament is already locked.", "error");
    return;
  }
  const check = validateRoster({
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
  });
  if (!check.valid) {
    sfx.reject();
    setToast(check.errors[0], "error");
    return;
  }
  if (!ev) {
    executeDraftSquadSave();
    return;
  }
  executeEntrySave();
}

async function executeDraftSquadSave() {
  if (!state.user) return;
  state.savingEntry = true;
  renderSaveBarAndModals();
  try {
    state.draftSquad = await saveDraftSquad(state.user.uid, {
      starters: state.starters,
      subs: state.subs,
      captain_id: state.captainId,
    });
    state.hasSavedEntryForEvent = true;
    state.savingEntry = false;
    snapshotSavedState();
    sfx.save();
    setToast("Draft saved to your profile — remember to confirm entry once a tournament opens!", "ok");
    renderAll();
  } catch (err) {
    state.savingEntry = false;
    sfx.reject();
    setToast(`Couldn't save lineup right now: ${err.message}`, "error");
    renderSaveBarAndModals();
  }
}

async function executeEntrySave() {
  const ev = getSelectedEvent();
  if (!state.user || !ev) return;
  state.savingEntry = true;
  renderSaveBarAndModals();
  try {
    await saveMyEntry(ev.event_id, state.user.uid, {
      starters: state.starters,
      subs: state.subs,
      captain_id: state.captainId,
      pickem_answers: state.pickemAnswers,
    });
    state.hasSavedEntryForEvent = true;
    state.savingEntry = false;
    snapshotSavedState();
    sfx.save();
    setToast(`Saved your squad & Pick'ems for ${friendlyEventLabel(ev)}!`, "ok");
    renderAll();
  } catch (err) {
    state.savingEntry = false;
    sfx.reject();
    setToast(`Couldn't save right now: ${err.message}`, "error");
    renderSaveBarAndModals();
  }
}

// ---------------------------------------------------------------------------
// Rendering
// ---------------------------------------------------------------------------

function renderSoundButton() {
  const btn = $("btn-sfx-toggle");
  if (!btn) return;
  const on = sfx.isEnabled();
  clear(btn);
  btn.appendChild(svgIcon(on ? "soundOn" : "soundOff", 15));
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.title = on ? "Sound effects ON (click to mute)" : "Sound effects muted (click to enable)";
  btn.classList.toggle("is-active", on);
}

function renderAll() {
  renderSoundButton();

  if (!state.user) {
    $("auth-gate").classList.remove("hidden");
    $("onboarding-view").classList.add("hidden");
    $("fantasy-hub").classList.add("hidden");
    $("btn-open-account").classList.add("hidden");
    renderAuthGate($("auth-gate"), {
      onSignIn: async () => {
        try {
          await signInWithGoogle();
        } catch (err) {
          setToast(`Google Sign-In failed: ${err.message}`, "error");
        }
      },
    });
    renderSaveBarAndModals();
    return;
  }

  $("auth-gate").classList.add("hidden");
  $("btn-open-account").classList.remove("hidden");
  $("user-badge-name").textContent = (state.profile && state.profile.display_name) || "Manager";

  if (shouldShowOnboarding()) {
    $("onboarding-view").classList.remove("hidden");
    $("fantasy-hub").classList.add("hidden");
    renderOnboardingFlow($("onboarding-view"), {
      step: state.onboardingStep,
      profile: state.profile,
      debaters: state.debaters,
      createdLeague: state.onboardingCreatedLeague,
      pendingInviteCode: state.pendingInviteCode,
      busy: state.onboardingBusy,
      errorMsg: state.onboardingError,
      onStepChange: (nextStep) => {
        state.onboardingStep = nextStep;
        state.onboardingError = "";
        renderAll();
      },
      onSaveProfile: async ({ display_name, linked_debater_id }) => {
        state.onboardingBusy = true;
        state.onboardingError = "";
        renderAll();
        try {
          state.profile = await saveManagerProfile(state.user.uid, { display_name, linked_debater_id });
          state.onboardingStep = 2;
        } catch (err) {
          state.onboardingError = err.message;
        } finally {
          state.onboardingBusy = false;
          renderAll();
        }
      },
      onCreateLeague: async (name) => {
        state.onboardingBusy = true;
        state.onboardingError = "";
        renderAll();
        try {
          const lg = await createLeague(state.user.uid, { name });
          state.leagues = await listMyLeagues(state.user.uid);
          state.selectedLeagueCode = lg.invite_code;
          await loadCompiledForSelectedLeague();
          state.onboardingCreatedLeague = lg;
          sfx.save();
        } catch (err) {
          state.onboardingError = err.message;
        } finally {
          state.onboardingBusy = false;
          renderAll();
        }
      },
      onJoinLeague: async (code) => {
        state.onboardingBusy = true;
        state.onboardingError = "";
        renderAll();
        try {
          const lg = await joinLeague(code, state.user.uid);
          state.leagues = await listMyLeagues(state.user.uid);
          if (lg) state.selectedLeagueCode = lg.invite_code;
          clearPendingInviteCode();
          await loadCompiledForSelectedLeague();
          sfx.save();
          setToast(`Joined "${lg ? lg.name : code}"!`, "ok");
        } catch (err) {
          state.onboardingError = err.message;
        } finally {
          state.onboardingBusy = false;
          renderAll();
        }
      },
      onSkip: () => {
        state.onboardingSkipped = true;
        renderAll();
      },
      onFinish: () => {
        state.onboardingCreatedLeague = null;
        renderAll();
      },
    });
    renderSaveBarAndModals();
    return;
  }

  $("onboarding-view").classList.add("hidden");
  $("fantasy-hub").classList.remove("hidden");

  renderTournamentHero();
  renderTabBadges();
  renderRosterAndMarket();
  renderPickemsTab();
  renderLeagueTab();
  renderSaveBarAndModals();
  renderMatchdayRevealOverlay();
}

function renderTournamentHero() {
  const ev = getSelectedEvent();
  const splitEvents = state.events.filter((e) => !e.split || e.split === state.activeSplit);
  renderCurrentTournamentBanner($("tournament-hero-mount"), {
    splitId: state.activeSplit,
    event: ev,
    events: splitEvents,
    selectedEventId: state.selectedEventId,
    locked: ev ? isEventLocked(ev) : false,
    league: getSelectedLeagueMeta(),
    onSelectEvent: async (nextEvId) => {
      if (!nextEvId || nextEvId === state.selectedEventId) return;
      state.selectedEventId = nextEvId;
      state.selectedScorecardEventId = nextEvId;
      const chosen = getSelectedEvent();
      if (chosen && chosen.split && chosen.split !== state.activeSplit) {
        state.activeSplit = chosen.split;
        await loadCompiledForSelectedLeague();
      }
      await loadEntryForSelectedEvent();
      renderAll();
    },
    onManageLeague: () => {
      state.accountModalOpen = true;
      renderSaveBarAndModals();
    },
  });
}

function renderTabBadges() {
  const filled = [...state.starters, ...state.subs].filter(Boolean).length;
  const rBadge = $("tab-badge-roster");
  if (rBadge) {
    rBadge.textContent = `${filled}/5`;
    rBadge.classList.toggle("is-complete", filled === 5);
  }
  const ev = getSelectedEvent();
  const qs = ev && Array.isArray(ev.pickems) ? ev.pickems : [];
  const pBadge = $("tab-badge-pickems");
  if (pBadge) {
    if (qs.length > 0) {
      const answered = qs.filter((q) => Boolean(state.pickemAnswers[q.id])).length;
      pBadge.textContent = `${answered}/${qs.length}`;
      pBadge.classList.remove("hidden");
      pBadge.classList.toggle("is-complete", answered === qs.length);
    } else {
      pBadge.classList.add("hidden");
    }
  }
  const lBadge = $("tab-badge-league");
  if (lBadge) {
    const lg = getSelectedLeagueCompiled();
    const myRow = lg && state.user && (lg.standings || []).find((s) => s.uid === state.user.uid);
    if (myRow && myRow.rank) {
      lBadge.textContent = `#${myRow.rank}`;
      lBadge.classList.remove("hidden");
      lBadge.classList.toggle("is-complete", myRow.rank === 1);
    } else {
      lBadge.classList.add("hidden");
    }
  }
}

function renderRosterAndMarket() {
  const ev = getSelectedEvent();
  const locked = ev ? isEventLocked(ev) : false;
  const { freeTransfers } = getMyPreviousRosterAndTransfers();
  const compact = isCompactViewport();
  const mobileSlotSheet = isMobileSlotSheetViewport();
  const workspaceRoot = document.querySelector('[data-tab-panel="roster"]');
  const capSlotIdx = currentTopCaptainSlotIdx();
  const isTargetingCaptain = Boolean(
    state.targetSlot &&
      state.targetSlot.group === "starter" &&
      state.targetSlot.idx === capSlotIdx
  );

  renderPitchView($("pitch-mount"), {
    event: ev,
    locked,
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
    freeTransfers,
    activeTargetSlot: state.targetSlot,
    activeActionSlot: state.activeActionSlot,
    showOpenMarketBtn: compact,
    useMobileSlotSheet: mobileSlotSheet,
    enableDrag: isDragEnabledViewport(),
    dragScopeRoot: workspaceRoot,
    onSelectSlot: (slot) => {
      state.activeActionSlot = null;
      state.targetSlot = { group: slot.group, idx: slot.idx };
      if (compact) state.marketSheetOpen = true;
      renderRosterAndMarket();
    },
    onToggleActionSlot: (slot) => {
      const same =
        state.activeActionSlot &&
        state.activeActionSlot.group === slot.group &&
        state.activeActionSlot.idx === slot.idx;
      state.activeActionSlot = same
        ? null
        : { group: slot.group, idx: slot.idx, isCaptain: Boolean(slot.isCaptain) };
      renderRosterAndMarket();
    },
    onRemoveSlot: handleRemoveFromSlot,
    onMakeCaptain: handleMakeCaptain,
    onPromoteSub: handlePromoteSub,
    onSwapSubsOrder: handleSwapSubsOrder,
    onCanDropOnSocket: canDropOnSocket,
    onDropOnSocket: handleDropOnSocket,
    onRejectDrag: (reason) => setToast(reason, "warn"),
    onOpenMarket: () => {
      state.activeActionSlot = null;
      state.targetSlot = null;
      state.marketSheetOpen = true;
      renderRosterAndMarket();
    },
    onShareSquad: async () => {
      try {
        const check = validateRoster({
          starters: state.starters,
          subs: state.subs,
          captainId: state.captainId,
          debatersById: state.debatersById,
        });
        const lgMeta = getSelectedLeagueMeta();
        const mode = await shareSquadCard({
          starters: state.starters,
          subs: state.subs,
          captainId: state.captainId,
          debatersById: state.debatersById,
          eventLabel: friendlyEventLabel(ev),
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || "",
          managerName: (state.profile && state.profile.display_name) || "Manager",
          totalCost: check.totalCost,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Squad card PNG saved — drop it in your group chat!", "ok");
        } else if (mode === "shared") {
          sfx.save();
        }
      } catch (err) {
        setToast(`Could not export squad card: ${err.message}`, "error");
      }
    },
  });

  // Mobile Bottom Slot Action Sheet (<= 640px)
  const slotSheetEl = $("slot-action-sheet");
  const slotBackdropEl = $("slot-sheet-backdrop");
  const activeSlotDebId =
    state.activeActionSlot ? getSlotValue(state.activeActionSlot.group, state.activeActionSlot.idx) : null;
  const activeSlotDeb = activeSlotDebId ? state.debatersById.get(activeSlotDebId) : null;
  renderMobileSlotActionSheet(slotSheetEl, slotBackdropEl, {
    isOpen: Boolean(mobileSlotSheet && !locked && state.activeActionSlot && activeSlotDeb && !state.marketSheetOpen),
    slot: state.activeActionSlot,
    debater: activeSlotDeb,
    onClose: () => {
      state.activeActionSlot = null;
      renderRosterAndMarket();
    },
    onSwap: (slot) => {
      sfx.pick();
      state.activeActionSlot = null;
      state.targetSlot = { group: slot.group, idx: slot.idx };
      if (compact) state.marketSheetOpen = true;
      renderRosterAndMarket();
    },
    onMakeCaptain: handleMakeCaptain,
    onPromoteSub: handlePromoteSub,
    onRemove: handleRemoveFromSlot,
  });

  const mktMount = $("market-mount");
  const backdrop = $("market-sheet-backdrop");
  if (backdrop) {
    backdrop.classList.toggle("hidden", !(compact && state.marketSheetOpen));
  }
  mktMount.classList.toggle("is-sheet-mode", compact);

  renderMarketPanel(mktMount, {
    debaters: state.debaters,
    debatersById: state.debatersById,
    starters: state.starters,
    subs: state.subs,
    locked,
    targetSlot: state.targetSlot,
    isTargetingCaptain,
    filters: state.marketFilters,
    isSheetMode: compact,
    isSheetOpen: state.marketSheetOpen,
    dragScopeRoot: workspaceRoot,
    onFilterChange: (patch) => {
      state.marketFilters = { ...state.marketFilters, ...patch };
      renderRosterAndMarket();
    },
    onPickDebater: handlePickFromMarket,
    onClearTargetSlot: () => {
      state.targetSlot = null;
      renderRosterAndMarket();
    },
    onCloseSheet: () => {
      state.marketSheetOpen = false;
      renderRosterAndMarket();
    },
    onCanDropOnSocket: canDropOnSocket,
    onDropOnSocket: handleDropOnSocket,
    onRejectDrag: (reason) => setToast(reason, "warn"),
  });
}

function renderPickemsTab() {
  const ev = getSelectedEvent();
  const locked = ev ? isEventLocked(ev) : false;
  const lg = getSelectedLeagueCompiled();
  const evPk = lg && lg.pickems && ev && lg.pickems[ev.event_id];

  renderPickemsView($("pickems-mount"), {
    event: ev,
    locked,
    pickemAnswers: state.pickemAnswers,
    pickemLeaderboard: (lg && lg.pickem_leaderboard) || [],
    pickemEventSummary: evPk || null,
    currentUid: state.user && state.user.uid,
    winnerUids: (evPk && evPk.winners) || [],
    collusionVoided: Boolean(evPk && evPk.collusion_voided),
    tiebreakerApplied: Boolean(evPk && evPk.tiebreaker_applied),
    onSelectAnswer: (qid, val) => {
      state.pickemAnswers[qid] = val;
      renderPickemsTab();
      renderTabBadges();
      renderSaveBarAndModals();
    },
  });
}

function maybeTriggerUnseenMatchdayReveal() {
  if (!state.user || shouldShowOnboarding()) return;
  const lg = getSelectedLeagueCompiled();
  if (!lg || !lg.receipts) return;
  const order = (state.compiled && state.compiled.event_order) || Object.keys(lg.receipts);
  const latestScored = [...order]
    .reverse()
    .find((eid) => {
      const rec = lg.receipts[eid] && lg.receipts[eid][state.user.uid];
      return Boolean(rec && rec.valid_entry);
    });
  if (latestScored && !hasSeenMatchdayReveal(state.user.uid, latestScored)) {
    state.revealEventId = latestScored;
  }
}

function renderMatchdayRevealOverlay() {
  const modal = $("matchday-reveal-modal");
  if (!modal) return;
  const lg = getSelectedLeagueCompiled();
  const evId = state.revealEventId;
  if (!evId || !lg || !state.user) {
    renderMatchdayReveal(modal, { isOpen: false });
    return;
  }
  const rec = lg.receipts && lg.receipts[evId] && lg.receipts[evId][state.user.uid];
  if (!rec || !rec.valid_entry) {
    state.revealEventId = null;
    renderMatchdayReveal(modal, { isOpen: false });
    return;
  }
  const standings = lg.standings || [];
  const myIdx = standings.findIndex((s) => s.uid === state.user.uid);
  const myRow = myIdx >= 0 ? standings[myIdx] : null;
  const compiledEvents = (state.compiled && state.compiled.events) || state.events;
  const eventLabel = friendlyEventLabel(evId, compiledEvents);
  const mvp = lg.mvp_by_event && lg.mvp_by_event[evId];
  const isMvp = Boolean(mvp && mvp.uid === state.user.uid);
  let rivalCallout = "";
  if (myRow && standings.length >= 2) {
    if (myIdx === 0) {
      const lead = Math.max(0, Number(myRow.total_points || 0) - Number(standings[1].total_points || 0));
      rivalCallout = lead > 0.005 ? `Leading ${standings[1].display_name} by +${lead.toFixed(2)} pts` : `Tied for #1 with ${standings[1].display_name}!`;
    } else if (myIdx > 0) {
      const gap = Math.max(0, Number(standings[myIdx - 1].total_points || 0) - Number(myRow.total_points || 0));
      rivalCallout = `${gap.toFixed(2)} pts behind ${standings[myIdx - 1].display_name}`;
    }
  }
  const lgMeta = getSelectedLeagueMeta();
  const dismiss = () => {
    markMatchdayRevealSeen(state.user.uid, evId);
    state.revealEventId = null;
    renderMatchdayRevealOverlay();
  };

  renderMatchdayReveal(modal, {
    isOpen: true,
    receipt: rec,
    eventLabel,
    leagueName: (lgMeta && lgMeta.name) || lg.name || "",
    rank: myRow ? myRow.rank : null,
    rankDelta: myRow ? myRow.rank_delta : null,
    isMvp,
    rivalCallout,
    debatersById: state.debatersById,
    onClose: dismiss,
    onViewLeague: () => {
      dismiss();
      state.selectedScorecardEventId = evId;
      state.selectedManagerUid = state.user.uid;
      switchTab("league");
      renderLeagueTab();
    },
    onShare: async () => {
      try {
        const mode = await shareScorecardCard({
          receipt: rec,
          eventLabel,
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || lg.name || "",
          managerName: (myRow && myRow.display_name) || (state.profile && state.profile.display_name) || "Manager",
          rank: myRow ? myRow.rank : null,
          rankDelta: myRow ? myRow.rank_delta : null,
          isMvp,
          debatersById: state.debatersById,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Scorecard PNG saved — drop it in your group chat!", "ok");
        }
      } catch (err) {
        setToast(`Could not export scorecard: ${err.message}`, "error");
      }
    },
  });
}

function renderLeagueTab() {
  const lgMeta = getSelectedLeagueMeta();
  const lgCompiled = getSelectedLeagueCompiled();
  const compiledEvents = (state.compiled && state.compiled.events) || state.events;
  const eventOrder = (state.compiled && state.compiled.event_order) || [];
  const sheetMode = isLeagueSheetViewport();

  const scBackdrop = $("scorecard-sheet-backdrop");
  if (scBackdrop) {
    scBackdrop.classList.toggle("hidden", !(sheetMode && state.scorecardSheetOpen && state.activeTab === "league"));
  }

  renderLeagueView($("league-mount"), {
    splitId: state.activeSplit,
    leagueMeta: lgMeta,
    compiledLeague: lgCompiled,
    events: compiledEvents,
    eventOrder,
    selectedManagerUid: state.selectedManagerUid || (state.user && state.user.uid),
    selectedScorecardEventId: state.selectedScorecardEventId || state.selectedEventId,
    currentUid: state.user && state.user.uid,
    debatersById: state.debatersById,
    isSheetMode: sheetMode,
    scorecardOpen: state.scorecardSheetOpen,
    compareMode: state.leagueCompareMode,
    onSelectManager: (uid) => {
      state.selectedManagerUid = uid;
      if (uid === (state.user && state.user.uid)) state.leagueCompareMode = false;
      if (sheetMode) state.scorecardSheetOpen = true;
      renderLeagueTab();
    },
    onSelectScorecardEvent: (evId) => {
      state.selectedScorecardEventId = evId;
      renderLeagueTab();
    },
    onCloseScorecard: () => {
      state.scorecardSheetOpen = false;
      renderLeagueTab();
    },
    onToggleCompareMode: (flag) => {
      state.leagueCompareMode = Boolean(flag);
      renderLeagueTab();
    },
    onReplayReveal: () => {
      state.revealEventId = state.selectedScorecardEventId || state.selectedEventId;
      renderMatchdayRevealOverlay();
    },
    onOpenLeagueModal: () => {
      state.accountModalOpen = true;
      renderSaveBarAndModals();
    },
    onShareH2H: async ({ myReceipt, rivalReceipt, myRow, rivalRow, eventLabel }) => {
      try {
        const mode = await shareH2HCard({
          myReceipt,
          rivalReceipt,
          myName: (myRow && myRow.display_name) || "You",
          rivalName: (rivalRow && rivalRow.display_name) || "Rival",
          eventLabel,
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || (lgCompiled && lgCompiled.name) || "",
          debatersById: state.debatersById,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Head-to-head PNG saved — ready for your group chat!", "ok");
        }
      } catch (err) {
        setToast(`Could not export H2H card: ${err.message}`, "error");
      }
    },
    onShareScorecard: async ({ receipt, eventLabel, mgrRow, rankDelta, isMvp }) => {
      try {
        const mode = await shareScorecardCard({
          receipt,
          eventLabel,
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || (lgCompiled && lgCompiled.name) || "",
          managerName: (mgrRow && mgrRow.display_name) || "Manager",
          rank: mgrRow ? mgrRow.rank : null,
          rankDelta,
          isMvp,
          debatersById: state.debatersById,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Scorecard PNG saved — ready for your group chat!", "ok");
        } else if (mode === "shared") {
          sfx.save();
        }
      } catch (err) {
        setToast(`Could not export scorecard: ${err.message}`, "error");
      }
    },
  });
}

function renderSaveBarAndModals() {
  const ev = getSelectedEvent();
  const locked = ev ? isEventLocked(ev) : false;
  const dirty = getDirtyStatus();
  const check = validateRoster({
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
  });
  const { prevRoster, freeTransfers } = getMyPreviousRosterAndTransfers();
  const diff = computeTransferDiff(prevRoster, [...state.starters, ...state.subs].filter(Boolean));
  const paidSwaps = Math.max(0, diff.transferCount - freeTransfers);
  const estPenalty = paidSwaps * EXTRA_TRANSFER_COST;

  const filledCount = [...state.starters, ...state.subs].filter(Boolean).length;
  const isSavedClean =
    state.hasSavedEntryForEvent && !dirty.isDirty && filledCount === 5 && check.valid;
  const showSaveBar =
    Boolean(state.user) &&
    !shouldShowOnboarding() &&
    !locked &&
    (state.activeTab === "roster" ||
      (state.activeTab === "pickems" && (dirty.pickemsChanged || filledCount === 5)));

  renderStickySaveBar($("sticky-save-bar"), {
    visible: showSaveBar,
    rosterValid: check.valid,
    rosterError: check.errors[0] || "",
    filledCount,
    isSavedClean,
    isDraftOnly: !ev,
    transferCount: diff.transferCount,
    paidSwaps,
    estPenalty,
    saving: state.savingEntry,
    onDiscard: dirty.isDirty ? discardUnsavedChanges : null,
    onSaveClick: handleSaveClick,
  });

  renderLeagueProfileModal($("account-modal"), {
    isOpen: state.accountModalOpen,
    profile: state.profile,
    league: getSelectedLeagueMeta(),
    debaters: state.debaters,
    canSignOut: true,
    onClose: () => {
      state.accountModalOpen = false;
      renderSaveBarAndModals();
    },
    onSaveProfile: async ({ display_name, linked_debater_id }) => {
      try {
        state.profile = await saveManagerProfile(state.user.uid, { display_name, linked_debater_id });
        setToast("Manager profile updated.", "ok");
        renderAll();
      } catch (err) {
        setToast(`Profile update failed: ${err.message}`, "error");
      }
    },
    onCreateLeague: async (name) => {
      if (state.leagues.length >= 1) {
        setToast("Leave your current league first (1 league per profile).", "warn");
        return;
      }
      try {
        const lg = await createLeague(state.user.uid, { name });
        state.leagues = await listMyLeagues(state.user.uid);
        state.selectedLeagueCode = lg.invite_code;
        await loadCompiledForSelectedLeague();
        sfx.save();
        setToast(`Created "${lg.name}" — share invite code: ${lg.invite_code}`, "ok");
        renderAll();
      } catch (err) {
        setToast(`Couldn't create league: ${err.message}`, "error");
      }
    },
    onJoinLeague: async (code) => {
      if (state.leagues.length >= 1) {
        setToast("Leave your current league first (1 league per profile).", "warn");
        return;
      }
      try {
        const lg = await joinLeague(code, state.user.uid);
        state.leagues = await listMyLeagues(state.user.uid);
        if (lg) state.selectedLeagueCode = lg.invite_code;
        await loadCompiledForSelectedLeague();
        sfx.save();
        setToast(`Joined "${lg ? lg.name : code}"!`, "ok");
        renderAll();
      } catch (err) {
        setToast(`Couldn't join league: ${err.message}`, "error");
      }
    },
    onLeaveLeague: async (code) => {
      try {
        await leaveLeague(code, state.user.uid);
        state.leagues = await listMyLeagues(state.user.uid);
        state.selectedLeagueCode = state.leagues[0] ? state.leagues[0].invite_code : null;
        await loadCompiledForSelectedLeague();
        sfx.pick();
        setToast("Left league. You can now join or create another.", "info");
        renderAll();
      } catch (err) {
        setToast(`Couldn't leave league: ${err.message}`, "error");
      }
    },
    onSignOut: async () => {
      state.accountModalOpen = false;
      await signOutUser();
    },
  });
}

function switchTab(tabName) {
  state.activeTab = tabName;
  state.activeActionSlot = null;
  if (tabName !== "league") state.scorecardSheetOpen = false;
  sfx.pick();
  document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tabBtn === tabName);
  });
  document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
    const show = panel.dataset.tabPanel === tabName;
    panel.classList.toggle("hidden", !show);
    if (show) {
      panel.classList.remove("f-tab-entering");
      void panel.offsetWidth;
      panel.classList.add("f-tab-entering");
      // Remove class after fade completes so its animation doesn't trap fixed sheets behind backdrops
      window.setTimeout(() => panel.classList.remove("f-tab-entering"), 240);
    }
  });
  const scBackdrop = $("scorecard-sheet-backdrop");
  if (scBackdrop && tabName !== "league") scBackdrop.classList.add("hidden");
  renderSaveBarAndModals();
}

function startCountdownTicker() {
  if (countdownTimer) window.clearInterval(countdownTimer);
  countdownTimer = window.setInterval(() => {
    const pill = document.querySelector("[data-lock-countdown]");
    if (!pill || !pill.dataset.lockCountdown) return;
    const ms = Number(pill.dataset.lockCountdown);
    if (!Number.isFinite(ms)) return;
    const diff = ms - Date.now();
    if (diff <= 0) {
      pill.textContent = "LOCKED";
      pill.classList.add("is-locked");
      pill.classList.remove("is-urgent");
      return;
    }
    pill.classList.toggle("is-urgent", diff <= 24 * 3600 * 1000);
    pill.textContent = `Locks in ${formatCountdown(new Date(ms))}`;
  }, 1000);
}

// ---------------------------------------------------------------------------
// Event Wiring & Boot
// ---------------------------------------------------------------------------

function bindStaticEvents() {
  $("btn-sfx-toggle").addEventListener("click", () => {
    sfx.toggle();
    renderSoundButton();
  });

  $("btn-open-account").addEventListener("click", () => {
    state.accountModalOpen = true;
    renderSaveBarAndModals();
  });

  document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tabBtn));
  });

  $("market-sheet-backdrop").addEventListener("click", () => {
    state.marketSheetOpen = false;
    renderRosterAndMarket();
  });

  const scBackdrop = $("scorecard-sheet-backdrop");
  if (scBackdrop) {
    scBackdrop.addEventListener("click", () => {
      state.scorecardSheetOpen = false;
      renderLeagueTab();
    });
  }

  const slotBackdrop = $("slot-sheet-backdrop");
  if (slotBackdrop) {
    slotBackdrop.addEventListener("click", () => {
      state.activeActionSlot = null;
      renderRosterAndMarket();
    });
  }

  document.addEventListener("click", (e) => {
    if (!state.activeActionSlot) return;
    if (e.target && e.target.closest && e.target.closest("[data-shield-socket], #slot-action-sheet")) return;
    state.activeActionSlot = null;
    if (state.user && !shouldShowOnboarding()) renderRosterAndMarket();
  });

  $("account-modal").addEventListener("click", (e) => {
    if (e.target === $("account-modal")) {
      state.accountModalOpen = false;
      renderSaveBarAndModals();
    }
  });

  $("btn-open-rules").addEventListener("click", () => $("rules-modal").classList.remove("hidden"));
  $("btn-close-rules").addEventListener("click", () => $("rules-modal").classList.add("hidden"));
  $("rules-modal").addEventListener("click", (e) => {
    if (e.target === $("rules-modal")) $("rules-modal").classList.add("hidden");
  });

  let lastCompact = isCompactViewport();
  let lastLeagueSheet = isLeagueSheetViewport();
  window.addEventListener("resize", () => {
    const nowCompact = isCompactViewport();
    const nowLeagueSheet = isLeagueSheetViewport();
    if (nowCompact !== lastCompact) {
      lastCompact = nowCompact;
      state.marketSheetOpen = false;
      clear($("market-mount"));
      if (state.user && !shouldShowOnboarding()) renderRosterAndMarket();
    }
    if (nowLeagueSheet !== lastLeagueSheet) {
      lastLeagueSheet = nowLeagueSheet;
      state.scorecardSheetOpen = false;
      if (state.user && !shouldShowOnboarding()) renderLeagueTab();
    }
  });
}

async function boot() {
  state.pendingInviteCode = readPendingInviteCode();
  bindStaticEvents();
  renderSoundButton();
  startCountdownTicker();

  try {
    await loadDebatersDataset();
  } catch (err) {
    setToast(err.message, "error");
  }

  if (!isFirebaseConfigured()) {
    setToast("Firebase connection isn't configured yet.", "error");
    return;
  }

  onAuthChange(async (user) => {
    state.user = user;
    if (user) {
      await loadFantasyStateForUser(user);
    } else {
      state.profile = null;
      state.draftSquad = null;
      state.leagues = [];
      state.onboardingSkipped = false;
      state.onboardingCreatedLeague = null;
      renderAll();
    }
  });
}

boot();
