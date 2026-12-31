/**
 * Buzernat v4.0 Fantasy Hub Controller (Live Firebase Auth + Firestore).
 * Orchestrates shared matte UI & tactile shield-physics modules.
 * Split switching is automatic (controlled via GitHub Actions).
 * Strict safe DOM APIs only (createElement / textContent); zero email persistence.
 */

import * as liveAuth from "./firebase.js?v=10";
import * as liveApi from "./api.js?v=13";

const _locParams = new URLSearchParams(
  typeof window !== "undefined" ? window.location.search : ""
);
const _previewParam = _locParams.get("preview") || "";
const IS_PREVIEW =
  typeof window !== "undefined" &&
  (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1") &&
  (_previewParam === "tutorial" || _previewParam === "signin");
const _previewMod = IS_PREVIEW ? await import("./preview_backend.js?v=4") : null;
const _authMod = _previewMod || liveAuth;
const _apiMod = _previewMod || liveApi;

const { isFirebaseConfigured, onAuthChange, signInWithGoogle, signOutUser } = _authMod;
const {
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
} = _apiMod;

import {
  DEFAULT_BUDGET,
  EXTRA_TRANSFER_COST,
  FREE_TRANSFERS_PER_SPLIT,
  MIN_PRICE,
  ROSTER_SIZE,
  checkPickLeavesRoom,
  computeLastKpWsMs,
  computeTransferDiff,
  debaterTournamentCount,
  hasGoldStar,
  isDraftEligible,
  isLegacyDebater,
  normalizeSearch,
  priceFromOvr,
  validateRoster,
} from "./pricing.js?v=13";
import {
  clear,
  debaterSparkColor,
  el,
  formatCountdown,
  formatFantasyPoints,
  friendlyEventLabel,
  friendlySplitLabel,
  parseEventLockDate,
  parseEventUnlockDate,
  plural,
  svgIcon,
} from "./ui_dom.js?v=14";
import {
  captureSocketRects,
  playFlipSwaps,
  sfx,
  triggerSocketImpact,
  triggerSocketRejectFlash,
  triggerSquadCompleteWave,
} from "./ui_motion.js?v=16";
import {
  renderAuthGate,
  renderLeagueProfileModal,
  renderOnboardingFlow,
} from "./ui_onboarding.js?v=20";
import {
  renderCurrentTournamentBanner,
  renderMobileSlotActionSheet,
  renderPitchView,
  renderStickySaveBar,
  resolveFormationOrder,
} from "./ui_pitch.js?v=20";
import { renderMarketPanel } from "./ui_market.js?v=20";
import {
  SAMPLE_PICKEM_QUESTION,
  TOUR_DEMO_EVENT_ID,
  buildTourDemoBots,
  buildTourDemoBundle,
  getSpotlightSteps,
  renderRulesCarouselModal,
  renderSpotlightTour,
} from "./ui_tutorial.js?v=24";

// Lazy-loaded non-initial UI modules (keeps initial JS critical path lean)
let _shareCardModPromise = null;
function loadShareCardModule() {
  if (!_shareCardModPromise) _shareCardModPromise = import("./share_card.js?v=13");
  return _shareCardModPromise;
}

let _pickemsMod = null;
let _pickemsModPromise = null;
function loadPickemsModule() {
  if (!_pickemsModPromise) {
    _pickemsModPromise = import("./ui_pickems.js?v=15").then((m) => {
      _pickemsMod = m;
      return m;
    });
  }
  return _pickemsModPromise;
}

let _leagueMod = null;
let _leagueModPromise = null;
function loadLeagueModule() {
  if (!_leagueModPromise) {
    _leagueModPromise = import("./ui_league.js?v=19").then((m) => {
      _leagueMod = m;
      return m;
    });
  }
  return _leagueModPromise;
}

let _revealMod = null;
let _revealModPromise = null;
function loadRevealModule() {
  if (!_revealModPromise) {
    _revealModPromise = import("./ui_reveal.js?v=16").then((m) => {
      _revealMod = m;
      return m;
    });
  }
  return _revealModPromise;
}

const REVEAL_STORAGE_PREFIX = "karticky_reveal_seen_v1:";
const INITIAL_DRAFT_DONE_PREFIX = "bz_fantasy_initial_draft_done_v1:";
const TOUR_SEEN_PREFIX = "bz_fantasy_tour_seen_v1:";

function hasLocalFlag(prefix, uid, suffix = "") {
  if (!uid) return false;
  try {
    return window.localStorage.getItem(`${prefix}${uid}${suffix}`) === "1";
  } catch (_err) {
    return false;
  }
}

function setLocalFlag(prefix, uid, suffix = "") {
  if (!uid) return;
  try {
    window.localStorage.setItem(`${prefix}${uid}${suffix}`, "1");
  } catch (_err) {
    // Ignore storage errors
  }
}

function clearLocalFlag(prefix, uid, suffix = "") {
  if (!uid) return;
  try {
    window.localStorage.removeItem(`${prefix}${uid}${suffix}`);
  } catch (_err) {
    // Ignore storage errors
  }
}

function hasSeenMatchdayRevealLocal(uid, eventId) {
  if (!uid || !eventId) return true;
  try {
    return window.localStorage.getItem(`${REVEAL_STORAGE_PREFIX}${uid}:${eventId}`) === "1";
  } catch (_err) {
    return false;
  }
}

const $ = (id) => document.getElementById(id);
const PINNED_STORAGE_KEY = "karticky_pinned_debater_id";
const PENDING_JOIN_KEY = "karticky_fantasy_pending_join";
const SESSION_HINT_KEY = "bz_fantasy_session_hint";
const BOOT_CACHE_KEY = "bz_fantasy_boot_cache_v1";
const DATA_CACHE_NAME = "bz-fantasy-data-v2";
const FANTASY_DEBATERS_URL = "./data/fantasy_debaters.json";
const FULL_DEBATERS_URL = "./data/debaters.json";
const BOOT_CACHE_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

function writeSessionHint(signedIn) {
  if (IS_PREVIEW) return;
  try {
    if (signedIn) window.localStorage.setItem(SESSION_HINT_KEY, "1");
    else window.localStorage.removeItem(SESSION_HINT_KEY);
  } catch (_err) {
    // Ignore storage errors (private browsing / quota)
  }
}

function readBootCache() {
  try {
    const raw = window.localStorage.getItem(BOOT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || !parsed.uid) return null;
    if (parsed.savedAt && Date.now() - Number(parsed.savedAt) > BOOT_CACHE_MAX_AGE_MS) {
      window.localStorage.removeItem(BOOT_CACHE_KEY);
      return null;
    }
    return parsed;
  } catch (_err) {
    return null;
  }
}

function serializeEventForCache(ev) {
  if (!ev || typeof ev !== "object") return null;
  const ldt = parseEventLockDate(ev);
  const udt = parseEventUnlockDate(ev);
  return {
    event_id: ev.event_id,
    label: ev.label || null,
    tournament_name: ev.tournament_name || null,
    split: ev.split || null,
    format: ev.format || null,
    kind: ev.kind || null,
    weight: ev.weight || 1,
    lock_at: ldt ? ldt.toISOString() : null,
    unlock_at: udt ? udt.toISOString() : null,
  };
}

function writeBootCache() {
  if (IS_PREVIEW || !state.user || state.user._cached || state.hydrating) return;
  try {
    const ev = getSelectedEvent();
    const lg = getSelectedLeagueMeta();
    const payload = {
      uid: state.user.uid,
      displayName: (state.profile && state.profile.display_name) || "Trenér",
      linkedDebaterId: (state.profile && state.profile.linked_debater_id) || null,
      activeSplit: state.activeSplit,
      selectedEventId: state.selectedEventId,
      selectedLeagueCode: state.selectedLeagueCode,
      hasLeague: state.leagues.length > 0,
      league: lg
        ? {
            invite_code: lg.invite_code,
            name: lg.name || "",
            member_uids: Array.isArray(lg.member_uids) ? lg.member_uids : [],
          }
        : null,
      event: serializeEventForCache(ev),
      starters: [...state.starters],
      subs: [...state.subs],
      captainId: state.captainId || null,
      hasSavedEntryForEvent: Boolean(state.hasSavedEntryForEvent),
      savedAt: Date.now(),
    };
    window.localStorage.setItem(BOOT_CACHE_KEY, JSON.stringify(payload));
  } catch (_err) {
    // Ignore storage errors
  }
}

function clearBootCache() {
  writeSessionHint(false);
  try {
    window.localStorage.removeItem(BOOT_CACHE_KEY);
  } catch (_err) {
    // Ignore
  }
}

function hideBootSkeleton() {
  const skel = $("boot-skeleton");
  if (skel) skel.classList.add("hidden");
}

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
  cheapestEligiblePrice: MIN_PRICE,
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
  savedEntryRoster: { starters: [null, null, null], subs: [null, null], captain_id: null },
  hasSavedEntryForEvent: false,
  hasSavedSquadForEvent: false,
  pickemSaveState: "idle", // "idle" | "saving" | "saved" | "error"
  savedSnapshot: null,
  savedRosterSig: "",
  savedPickemsSig: "",

  // UI view state
  activeTab: "roster",
  hydrating: false,
  liveLoaded: false,
  debatersGeneratedAt: null,
  hasCompletedInitialDraft: true,
  onboardingSkipped: true,
  onboardingStep: 1,
  onboardingCreatedLeague: null,
  pendingInviteCode: "",
  joinedViaInviteLink: false,
  onboardingBusy: false,
  onboardingError: "",
  accountModalOpen: false,
  rulesModalOpen: false,
  rulesPage: 0,
  tourActive: false,
  tourPhase: 1,
  tourStep: 0,
  tourIntroPage: 0,
  tourSamplePickem: null,
  tourMobileIntroOpen: true,
  tourReplaySnapshot: null,
  tourDemo: null,
  savingEntry: false,
  justSaved: false,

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
let justSavedTimer = null;
let countdownTimer = null;
let pickemDebounceTimer = null;
let pickemSaveSeq = 0;
let debatersLoadPromise = null;
let authSeq = 0;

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
  return typeof window !== "undefined";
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

function isEventEvaluated(evId) {
  if (!evId) return false;
  const lg = getSelectedLeagueCompiled();
  const evRecs = lg && lg.receipts && lg.receipts[evId];
  return Boolean(evRecs && Object.keys(evRecs).length > 0);
}

function getMyEventReceipt(evId) {
  if (!evId || !state.user) return null;
  const lg = getSelectedLeagueCompiled();
  return (lg && lg.receipts && lg.receipts[evId] && lg.receipts[evId][state.user.uid]) || null;
}

function getMyPickemResult(evId) {
  if (!evId || !state.user) return null;
  const lg = getSelectedLeagueCompiled();
  const evPk = lg && lg.pickems && lg.pickems[evId];
  if (!evPk || !evPk.by_uid) return null;
  const mine = evPk.by_uid[state.user.uid];
  if (!mine) return null;
  const winners = Array.isArray(evPk.winners) ? evPk.winners : [];
  return {
    correct: Number(mine.correct || 0),
    total: Number(mine.total || 0),
    wonTransfer: winners.includes(state.user.uid) && !evPk.collusion_voided,
  };
}

function triggerSavedCelebration() {
  state.justSaved = true;
  if (justSavedTimer) window.clearTimeout(justSavedTimer);
  const pitchRoot = $("pitch-mount");
  if (pitchRoot) triggerSquadCompleteWave(pitchRoot);
  justSavedTimer = window.setTimeout(() => {
    state.justSaved = false;
    renderSaveBarAndModals();
  }, 1350);
}

function getLatestEvaluatedEventId() {
  const order = (state.compiled && state.compiled.event_order) || [];
  for (let i = order.length - 1; i >= 0; i -= 1) {
    if (isEventEvaluated(order[i])) return order[i];
  }
  return null;
}

function hasOpenUpcomingEvent() {
  const splitEvents = state.events.filter((e) => !e.split || e.split === state.activeSplit);
  return splitEvents.some((e) => !isEventLocked(e) && !isEventEvaluated(e.event_id));
}

function enterDraftMode() {
  state.selectedEventId = null;
  state.activeActionSlot = null;
  state.targetSlot = null;
  applyLoadedEntry(null);
  writeBootCache();
  renderAll();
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
    isDirty: rosterChanged,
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
    sfx.pick();
    renderAll();
    if (state.tourActive && state.tourPhase === 1) {
      syncTourProgress();
    }
  } catch (_err) {
    // Ignore
  }
}

function shouldShowOnboarding() {
  return false;
}

function isInitialDraftMode() {
  if (!state.user || state.hydrating) return false;
  if (state.hasCompletedInitialDraft) return false;
  const ev = getSelectedEvent();
  if (ev && (isEventLocked(ev) || isEventEvaluated(ev.event_id))) return false;
  return true;
}

function syncActiveTabDom(tabName) {
  document.querySelectorAll("[data-tab-btn]").forEach((btn) => {
    btn.classList.toggle("is-active", btn.dataset.tabBtn === tabName);
  });
  document.querySelectorAll("[data-tab-panel]").forEach((panel) => {
    panel.classList.toggle("hidden", panel.dataset.tabPanel !== tabName);
  });
}

function userHasAnyCompiledReceipt() {
  if (!state.user) return false;
  const lg = getSelectedLeagueCompiled();
  if (!lg || !lg.receipts) return false;
  for (const evRecs of Object.values(lg.receipts)) {
    const rec = evRecs && evRecs[state.user.uid];
    if (rec && rec.valid_entry) return true;
  }
  return false;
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

function applyDebatersPayload(data) {
  const genMs = data.generated_at ? Date.parse(data.generated_at) : Date.now();
  const refMs = Number.isFinite(genMs) ? genMs : Date.now();
  const refYear = new Date(refMs).getUTCFullYear();

  state.debatersGeneratedAt = data.generated_at || null;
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
  const eligiblePrices = state.debaters
    .filter((d) => d._eligible && !d._isLegacy)
    .map((d) => d._price)
    .filter((p) => Number.isFinite(p) && p > 0);
  state.cheapestEligiblePrice = eligiblePrices.length > 0 ? Math.min(...eligiblePrices) : MIN_PRICE;
}

async function purgeStaleDataCaches() {
  if (typeof window === "undefined" || !("caches" in window)) return;
  try {
    const keys = await window.caches.keys();
    await Promise.all(
      keys
        .filter((k) => k.startsWith("bz-fantasy-data-") && k !== DATA_CACHE_NAME)
        .map((k) => window.caches.delete(k))
    );
  } catch (_err) {
    // Ignore cache cleanup errors
  }
}

async function fetchDebatersNetwork() {
  let resp = await fetch(FANTASY_DEBATERS_URL, { cache: "no-cache" });
  let fromSlim = resp.ok;
  if (!resp.ok) {
    resp = await fetch(FULL_DEBATERS_URL, { cache: "no-cache" });
  }
  if (!resp.ok) throw new Error(`Nepodařilo se načíst hodnocení debatérů (HTTP ${resp.status})`);
  const rawText = await resp.text();
  const parsed = JSON.parse(rawText);
  if (fromSlim && typeof window !== "undefined" && "caches" in window) {
    try {
      const cache = await window.caches.open(DATA_CACHE_NAME);
      await cache.put(
        FANTASY_DEBATERS_URL,
        new Response(rawText, { headers: { "Content-Type": "application/json; charset=utf-8" } })
      );
    } catch (_err) {
      // Ignore cache write failures
    }
  }
  return { data: parsed, rawText };
}

async function loadDebatersDataset() {
  purgeStaleDataCaches();
  // Stale-while-revalidate via Cache Storage for instant repeat visits (~5ms)
  if (typeof window !== "undefined" && "caches" in window) {
    try {
      const cache = await window.caches.open(DATA_CACHE_NAME);
      const cachedResp = await cache.match(FANTASY_DEBATERS_URL);
      if (cachedResp && cachedResp.ok) {
        const cachedText = await cachedResp.text();
        const cachedData = JSON.parse(cachedText);
        if (cachedData && Array.isArray(cachedData.debaters)) {
          applyDebatersPayload(cachedData);
          // Revalidate via HTTP ETag in the background and re-render on ANY payload byte change
          fetchDebatersNetwork()
            .then(({ data: freshData, rawText: freshText }) => {
              if (!freshData || !Array.isArray(freshData.debaters)) return;
              if (freshText === cachedText) return;
              applyDebatersPayload(freshData);
              if (
                state.liveLoaded &&
                state.user &&
                !document.body.classList.contains("f-is-dragging-shield")
              ) {
                renderAll();
              }
            })
            .catch(() => {
              // Offline or transient failure: cached dataset remains valid
            });
          return;
        }
      }
    } catch (_err) {
      // Fall through to network fetch
    }
  }

  const { data } = await fetchDebatersNetwork();
  applyDebatersPayload(data);
}

function applyCompiledResult(meta, lgDoc, leagueCode) {
  if (!meta) {
    state.compiled = null;
    return;
  }
  const leaguesMap = meta.leagues && typeof meta.leagues === "object" ? { ...meta.leagues } : {};
  if (leagueCode && lgDoc) {
    leaguesMap[leagueCode] = lgDoc;
  }
  state.compiled = { ...meta, leagues: leaguesMap };
}

async function loadCompiledForSelectedLeague() {
  try {
    const [meta, lgDoc] = await Promise.all([
      getCompiledSplit(state.activeSplit),
      state.selectedLeagueCode
        ? getCompiledLeague(state.activeSplit, state.selectedLeagueCode).catch(() => null)
        : Promise.resolve(null),
    ]);
    applyCompiledResult(meta, lgDoc, state.selectedLeagueCode);
  } catch (_err) {
    state.compiled = null;
  }
}

function chooseDefaultEvent(events) {
  // Automatically determine active split & default tournament from Firestore events.
  // Respects unlock_at: if a locked event is still inside its tournament weekend, keep it selected
  // by default while users can switch to any upcoming/other event via the Hero dropdown.
  const nowMs = Date.now();
  const inWeekend = events.find((e) => {
    const ldt = parseEventLockDate(e);
    const udt = parseEventUnlockDate(e);
    return Boolean(ldt && nowMs >= ldt.getTime() && udt && nowMs < udt.getTime());
  });
  const upcoming = events.find((e) => !isEventLocked(e));
  return inWeekend || upcoming || events[events.length - 1] || null;
}

function applyLoadedEntry(entry) {
  state.starters = [null, null, null];
  state.subs = [null, null];
  state.captainId = null;
  state.pickemAnswers = {};
  state.savedEntryRoster = { starters: [null, null, null], subs: [null, null], captain_id: null };
  state.hasSavedEntryForEvent = false;
  state.hasSavedSquadForEvent = false;
  state.pickemSaveState = "idle";
  state.targetSlot = null;
  state.activeActionSlot = null;

  if (!state.user) {
    snapshotSavedState();
    return;
  }
  if (!state.selectedEventId) {
    const draft = state.draftSquad || (state.profile && state.profile.draft_squad);
    const latestEvalId = getLatestEvaluatedEventId();
    const draftIsFreshForNext = Boolean(
      draft &&
        Array.isArray(draft.starters) &&
        Array.isArray(draft.subs) &&
        [...draft.starters, ...draft.subs].filter(Boolean).length > 0 &&
        (!latestEvalId || draft.after_event_id === latestEvalId)
    );
    if (draftIsFreshForNext) {
      state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
      state.subs = [draft.subs[0] || null, draft.subs[1] || null];
      state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
      const isComplete = [...state.starters, ...state.subs].filter(Boolean).length === 5;
      state.hasSavedEntryForEvent = isComplete;
      state.hasSavedSquadForEvent = isComplete;
      if (isComplete) {
        state.savedEntryRoster = { starters: [...state.starters], subs: [...state.subs], captain_id: state.captainId };
      }
    } else {
      const { prevRoster } = getMyPreviousRosterAndTransfers();
      if (prevRoster && prevRoster.length === 5) {
        state.starters = prevRoster.slice(0, 3);
        state.subs = prevRoster.slice(3, 5);
        state.captainId = firstNonStarStarter(state.starters);
        state.hasSavedEntryForEvent = true;
        state.hasSavedSquadForEvent = true;
      } else if (draft && Array.isArray(draft.starters) && Array.isArray(draft.subs)) {
        state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
        state.subs = [draft.subs[0] || null, draft.subs[1] || null];
        state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
        const isComplete = [...state.starters, ...state.subs].filter(Boolean).length === 5;
        state.hasSavedEntryForEvent = isComplete;
        state.hasSavedSquadForEvent = isComplete;
      }
    }
    snapshotSavedState();
    return;
  }

  const populateFallbackRoster = () => {
    const draft = state.draftSquad || (state.profile && state.profile.draft_squad);
    const latestEvalId = getLatestEvaluatedEventId();
    const usePostEvalDraft = Boolean(
      draft &&
        latestEvalId &&
        draft.after_event_id === latestEvalId &&
        Array.isArray(draft.starters) &&
        Array.isArray(draft.subs) &&
        [...draft.starters, ...draft.subs].filter(Boolean).length === 5
    );
    if (usePostEvalDraft) {
      state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
      state.subs = [draft.subs[0] || null, draft.subs[1] || null];
      state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
    } else {
      const { prevRoster } = getMyPreviousRosterAndTransfers();
      if (prevRoster && prevRoster.length === 5) {
        state.starters = prevRoster.slice(0, 3);
        state.subs = prevRoster.slice(3, 5);
        state.captainId = firstNonStarStarter(state.starters);
      } else if (draft && Array.isArray(draft.starters) && Array.isArray(draft.subs)) {
        state.starters = [draft.starters[0] || null, draft.starters[1] || null, draft.starters[2] || null];
        state.subs = [draft.subs[0] || null, draft.subs[1] || null];
        state.captainId = draft.captain_id || firstNonStarStarter(state.starters);
      }
    }
  };

  if (entry && entry.payload) {
    const p = entry.payload;
    const st = Array.isArray(p.starters) ? p.starters : [];
    const sb = Array.isArray(p.subs) ? p.subs : [];
    const normSt = [st[0] || null, st[1] || null, st[2] || null];
    const normSb = [sb[0] || null, sb[1] || null];
    const filledInEntry = [...normSt, ...normSb].filter(Boolean).length;

    state.pickemAnswers =
      p.pickem_answers && typeof p.pickem_answers === "object" ? { ...p.pickem_answers } : {};
    state.savedEntryRoster = {
      starters: normSt,
      subs: normSb,
      captain_id: p.captain_id || firstNonStarStarter(normSt),
    };

    if (filledInEntry > 0) {
      state.starters = [...normSt];
      state.subs = [...normSb];
      state.captainId = p.captain_id || firstNonStarStarter(state.starters);
      state.hasSavedSquadForEvent = filledInEntry === 5;
      state.hasSavedEntryForEvent = filledInEntry === 5;
    } else {
      // Pick'ems-only entry saved before drafting: keep Pick'ems & offer fallback roster if any
      state.hasSavedSquadForEvent = false;
      state.hasSavedEntryForEvent = false;
      populateFallbackRoster();
    }
  } else {
    populateFallbackRoster();
  }
  snapshotSavedState();
}

async function loadEntryForSelectedEvent() {
  if (!state.user || !state.selectedEventId) {
    applyLoadedEntry(null);
    return;
  }
  let entry = null;
  try {
    entry = await getMyEntry(state.selectedEventId, state.user.uid);
  } catch (err) {
    setToast(`Nepodařilo se načíst uložený tým: ${err.message}`, "error");
  }
  applyLoadedEntry(entry);
}

async function loadFantasyStateForUser(user, seq) {
  clearToast();
  try {
    // Round-trip 1: profile + events + leagues + draft squad all in parallel (while debaters loads too)
    const [profileRaw, eventsRaw, leaguesRaw, draftSquad] = await Promise.all([
      getManagerProfile(user.uid),
      listEvents(),
      listMyLeagues(user.uid),
      getDraftSquad(user.uid).catch(() => null),
    ]);
    if (seq !== authSeq) return;

    // Ensure debaters dataset is ready before resolving pinned debater or rendering
    if (debatersLoadPromise) {
      await debatersLoadPromise;
      if (seq !== authSeq) return;
    }

    const isBrandNewProfile = !profileRaw;
    const pinnedDeb = getAnalyticsPinnedDebater(state.debatersById);
    let profileSavePromise = Promise.resolve(profileRaw);
    if (!profileRaw) {
      const initialName = (
        (pinnedDeb && pinnedDeb.display_name) ||
        user.displayName ||
        "Trenér"
      ).slice(0, 60);
      state.profile = {
        uid: user.uid,
        display_name: initialName,
        linked_debater_id: pinnedDeb ? pinnedDeb.id : null,
      };
      profileSavePromise = saveManagerProfile(user.uid, {
        display_name: initialName,
        linked_debater_id: pinnedDeb ? pinnedDeb.id : null,
      });
    } else if (pinnedDeb && !profileRaw.linked_debater_id) {
      state.profile = {
        ...profileRaw,
        linked_debater_id: pinnedDeb.id,
      };
    } else {
      state.profile = profileRaw;
    }

    $("user-badge-name").textContent = state.profile.display_name || "Trenér";
    state.onboardingStep = isBrandNewProfile ? 1 : 2;
    state.draftSquad = draftSquad || (state.profile && state.profile.draft_squad) || null;
    state.events = eventsRaw.sort((a, b) => {
      const da = parseEventLockDate(a);
      const db = parseEventLockDate(b);
      return (da ? da.getTime() : 9e15) - (db ? db.getTime() : 9e15);
    });
    state.leagues = leaguesRaw;

    // Auto-join Friend League seamlessly if visitor arrived via an invite link (?join=CODE)
    if (state.pendingInviteCode && state.leagues.length === 0) {
      const codeToJoin = state.pendingInviteCode;
      try {
        const joinedLg = await joinLeague(codeToJoin, user.uid);
        if (seq !== authSeq) return;
        state.leagues = await listMyLeagues(user.uid);
        if (seq !== authSeq) return;
        clearPendingInviteCode();
        if (joinedLg) {
          state.joinedViaInviteLink = true;
          setToast(`Připojeno do „${joinedLg.name}“!`, "ok");
        }
      } catch (err) {
        clearPendingInviteCode();
        setToast(`Nepodařilo se automaticky připojit do ligy ${codeToJoin}: ${err.message}`, "warn");
      }
    } else if (state.pendingInviteCode) {
      clearPendingInviteCode();
    }

    if (
      state.leagues.length > 0 &&
      !state.leagues.some((l) => l.invite_code === state.selectedLeagueCode)
    ) {
      state.selectedLeagueCode = state.leagues[0].invite_code;
    } else if (state.leagues.length === 0) {
      state.selectedLeagueCode = null;
    }
    state.selectedManagerUid = user.uid;

    // Round-trip 2: compiled split + compiled league + user's entry (+ brand-new profile write) all in parallel!
    const chosen = chooseDefaultEvent(state.events);
    if (chosen) {
      state.activeSplit = chosen.split || "winter";
      state.selectedEventId = chosen.event_id;
      state.selectedScorecardEventId = chosen.event_id;

      const [savedProfile, compMeta, compLeague, entry] = await Promise.all([
        profileSavePromise,
        getCompiledSplit(state.activeSplit).catch(() => null),
        state.selectedLeagueCode
          ? getCompiledLeague(state.activeSplit, state.selectedLeagueCode).catch(() => null)
          : Promise.resolve(null),
        getMyEntry(state.selectedEventId, user.uid).catch((err) => {
          setToast(`Nepodařilo se načíst uložený tým: ${err.message}`, "error");
          return null;
        }),
      ]);
      if (seq !== authSeq) return;
      if (isBrandNewProfile && savedProfile) state.profile = savedProfile;
      applyCompiledResult(compMeta, compLeague, state.selectedLeagueCode);
      applyLoadedEntry(entry);
    } else {
      state.selectedEventId = null;
      state.selectedScorecardEventId = null;

      const [savedProfile, compSummer, compWinter] = await Promise.all([
        profileSavePromise,
        getCompiledSplit("summer").catch(() => null),
        getCompiledSplit("winter").catch(() => null),
      ]);
      if (seq !== authSeq) return;
      if (isBrandNewProfile && savedProfile) state.profile = savedProfile;

      const summerDropMs = Date.parse("2027-01-09T23:59:00+01:00");
      const useSummer = Boolean(
        (compSummer && (compSummer.event_order || []).length > 0) || Date.now() >= summerDropMs
      );
      state.activeSplit = useSummer ? "summer" : "winter";
      const chosenMeta = useSummer ? compSummer : compWinter;
      let compLeague = null;
      if (chosenMeta && state.selectedLeagueCode) {
        compLeague = await getCompiledLeague(state.activeSplit, state.selectedLeagueCode).catch(() => null);
        if (seq !== authSeq) return;
      }
      applyCompiledResult(chosenMeta, compLeague, state.selectedLeagueCode);
      applyLoadedEntry(null);
    }

    state.hydrating = false;
    state.liveLoaded = true;

    const hasDraftFive = Boolean(
      state.draftSquad &&
        Array.isArray(state.draftSquad.starters) &&
        Array.isArray(state.draftSquad.subs) &&
        [...state.draftSquad.starters, ...state.draftSquad.subs].filter(Boolean).length === 5
    );
    const alreadyOnboarded =
      state.hasSavedSquadForEvent ||
      hasDraftFive ||
      userHasAnyCompiledReceipt() ||
      hasLocalFlag(INITIAL_DRAFT_DONE_PREFIX, user.uid);
    state.hasCompletedInitialDraft = alreadyOnboarded;
    if (alreadyOnboarded) {
      setLocalFlag(INITIAL_DRAFT_DONE_PREFIX, user.uid);
    } else {
      state.activeTab = "roster";
      const chosenEv = getSelectedEvent();
      if (chosenEv && (isEventLocked(chosenEv) || isEventEvaluated(chosenEv.event_id))) {
        state.selectedEventId = null;
        applyLoadedEntry(null);
      }
    }

    writeBootCache();
    hideBootSkeleton();
    maybeTriggerUnseenMatchdayReveal();
    renderAll();

    // Auto-start Phase 1 active spotlight tour for brand-new drafters
    if (isInitialDraftMode() && !hasLocalFlag(TOUR_SEEN_PREFIX, user.uid, ":p1")) {
      window.setTimeout(() => {
        if (!state.user || !isInitialDraftMode()) return;
        startSpotlightTour(1);
      }, 220);
    }
  } catch (err) {
    if (seq !== authSeq) return;
    state.hydrating = false;
    state.liveLoaded = true;
    hideBootSkeleton();
    setToast(`Nepodařilo se načíst tvoji Fantasy sezónu: ${err.message}`, "error");
    renderAll();
  }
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
  if (ev && isEventLocked(ev)) {
    return { ok: false, reason: "Sestava je zamčená." };
  }

  const capSlotIdx = currentTopCaptainSlotIdx();
  const targetIsCaptainPos = target.group === "starter" && target.idx === capSlotIdx;

  // Enforce Phase 1 guided tour step locks by step id
  if (state.tourActive && state.tourPhase === 1) {
    const curStep = getCurrentTourStep();
    const stepId = curStep ? curStep.id : "";
    if (stepId === "intro") {
      return { ok: false, reason: "Nejdřív projdi úvod." };
    }
    if (stepId === "pick_captain" && !targetIsCaptainPos) {
      return { ok: false, reason: "Nejdřív vyber svého 2× Kapitána na horní pole!" };
    }
    if (stepId === "draft_starters" && !(target.group === "starter" && !targetIsCaptainPos)) {
      return { ok: false, reason: "Teď vyber 2 startery!" };
    }
    if (stepId === "draft_subs" && target.group !== "sub") {
      return { ok: false, reason: "Vyplň 2 místa pro náhradníky!" };
    }
    if (stepId === "save_squad") {
      return { ok: false, reason: "Klepni na ULOŽIT dole a zamkni svůj tým!" };
    }
  }

  const incomingDeb = state.debatersById.get(source.debaterId);
  if (!incomingDeb) return { ok: false, reason: "Neznámý debatér." };

  if (targetIsCaptainPos && hasGoldStar(incomingDeb)) {
    return {
      ok: false,
      reason: "Debatéři se zlatou WSDC hvězdou nemohou být Kapitán.",
    };
  }

  if (source.kind === "slot") {
    const srcIsCaptainPos = source.group === "starter" && source.idx === capSlotIdx;
    if (srcIsCaptainPos) {
      const targetDebId = getSlotValue(target.group, target.idx);
      const targetDeb = targetDebId ? state.debatersById.get(targetDebId) : null;
      if (targetDeb && hasGoldStar(targetDeb)) {
        return {
          ok: false,
          reason: "Debatéři se zlatou WSDC hvězdou nemohou být Kapitán.",
        };
      }
    }
    return { ok: true };
  }

  const all = [...state.starters, ...state.subs].filter(Boolean);
  if (all.includes(source.debaterId)) {
    return { ok: false, reason: "Už je v tvém týmu." };
  }
  const displacedId = getSlotValue(target.group, target.idx);
  const displaced = displacedId ? state.debatersById.get(displacedId) : null;
  const currentCost = all.reduce((s, id) => s + ((state.debatersById.get(id) || {})._price || 0), 0);
  const nextCost = Math.round((currentCost - (displaced ? displaced._price : 0) + incomingDeb._price) * 10) / 10;
  if (nextCost > DEFAULT_BUDGET + 1e-9) {
    return {
      ok: false,
      reason: `Překračuje rozpočet 100.0M o +${(nextCost - DEFAULT_BUDGET).toFixed(1)}M.`,
    };
  }

  const filledAfter = displaced ? all.length : all.length + 1;
  const cheapest = state.cheapestEligiblePrice || MIN_PRICE;
  const room = checkPickLeavesRoom({
    costAfter: nextCost,
    filledAfter,
    cheapestPrice: cheapest,
    budget: DEFAULT_BUDGET,
  });
  if (!room.ok) {
    return {
      ok: false,
      reason: `Zbylo by ti jen ${Math.max(0, room.remaining).toFixed(1)}M na ${room.openSlots} ${plural(room.openSlots, "dalšího debatéra", "další debatéry", "dalších debatérů")}, ale nejlevnější stojí ${cheapest.toFixed(1)}M.`,
    };
  }
  return { ok: true };
}

function getPhase1RequiredStepId() {
  const { topIdx, flankIndices } = resolveFormationOrder(state.starters, state.captainId);
  const capDeb = state.starters[topIdx] ? state.debatersById.get(state.starters[topIdx]) : null;
  const capFilled = Boolean(capDeb && !hasGoldStar(capDeb));
  if (!capFilled) return "pick_captain";
  const startersFilled = flankIndices.filter((i) => Boolean(state.starters[i])).length;
  if (startersFilled < 2) return "draft_starters";
  const subsFilled = state.subs.filter(Boolean).length;
  const totalFilled = [...state.starters, ...state.subs].filter(Boolean).length;
  if (subsFilled < 2 || totalFilled < ROSTER_SIZE) return "draft_subs";
  return "save_squad";
}

function getStepIndexById(phase, stepId) {
  const steps = getSpotlightSteps(phase, { hasLeague: state.leagues.length > 0 });
  return steps.findIndex((s) => s.id === stepId);
}

function setTourTargetForStepId(stepId) {
  const { topIdx, flankIndices } = resolveFormationOrder(state.starters, state.captainId);
  if (stepId === "pick_captain") {
    state.targetSlot = !state.starters[topIdx] ? { group: "starter", idx: topIdx } : null;
  } else if (stepId === "draft_starters") {
    const openFlank = flankIndices.find((i) => !state.starters[i]);
    state.targetSlot = openFlank !== undefined ? { group: "starter", idx: openFlank } : null;
  } else if (stepId === "draft_subs") {
    const openSub = state.subs.indexOf(null);
    state.targetSlot = openSub !== -1 ? { group: "sub", idx: openSub } : null;
  } else {
    state.targetSlot = null;
  }
}

function triggerCaptainGlow() {
  const capSlotIdx = currentTopCaptainSlotIdx();
  const pitchRoot = $("pitch-mount");
  const sock = pitchRoot && pitchRoot.querySelector(`[data-shield-socket="starter:${capSlotIdx}"]`);
  if (!sock) return;
  sock.classList.remove("f-tour-captain-glow");
  void sock.offsetWidth;
  sock.classList.add("f-tour-captain-glow");
  window.setTimeout(() => sock.classList.remove("f-tour-captain-glow"), 1550);
}

function syncTourProgress() {
  if (!state.tourActive || state.tourPhase !== 1) return;
  const curStep = getCurrentTourStep();
  const curId = curStep ? curStep.id : "";
  if (curId === "intro") return;

  const order = ["pick_captain", "draft_starters", "draft_subs", "save_squad"];
  const curOrder = order.indexOf(curId);
  const reqId = getPhase1RequiredStepId();
  const reqOrder = order.indexOf(reqId);

  if (reqOrder !== curOrder) {
    if (curId === "pick_captain" && reqOrder > curOrder) {
      window.setTimeout(triggerCaptainGlow, 40);
    }
    const nextIdx = getStepIndexById(1, reqId);
    if (nextIdx >= 0) state.tourStep = nextIdx;
    state.tourMobileIntroOpen = true;
    setTourTargetForStepId(reqId);
    renderRosterAndMarket();
    renderTourOverlay();
    return;
  }

  // Update live progress counters immediately (e.g., Starters drafted: 0 / 2 -> 1 / 2)
  renderTourOverlay();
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
  if (state.tourActive && state.tourPhase === 1) {
    syncTourProgress();
  }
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
  if (state.tourActive && state.tourPhase === 1) {
    const curStep = getCurrentTourStep();
    const stepId = curStep ? curStep.id : "";
    const { topIdx, flankIndices } = resolveFormationOrder(state.starters, state.captainId);
    if (stepId === "pick_captain") {
      if (!state.starters[topIdx]) return { group: "starter", idx: topIdx };
    } else if (stepId === "draft_starters") {
      const openFlank = flankIndices.find((i) => !state.starters[i]);
      if (openFlank !== undefined) return { group: "starter", idx: openFlank };
    } else if (stepId === "draft_subs") {
      const openSub = state.subs.indexOf(null);
      if (openSub !== -1) return { group: "sub", idx: openSub };
    }
  }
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
    setToast("Všech 5 míst už máš obsazených. Pokud chceš někoho vyměnit, klikni na něj v sestavě.", "warn");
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
    state.captainId =
      state.tourActive && state.tourPhase === 1 ? null : firstNonStarStarter(state.starters);
  }
  state.activeActionSlot = null;
  state.targetSlot = { group, idx };
  sfx.pick();
  renderRosterAndMarket();
  renderSaveBarAndModals();
  renderTabBadges();

  if (state.tourActive && state.tourPhase === 1) {
    syncTourProgress();
  }
}

function handleMakeCaptain(debaterId) {
  if (state.tourActive && state.tourPhase === 1) {
    const curStep = getCurrentTourStep();
    if (curStep && (curStep.id === "intro" || curStep.id === "pick_captain" || curStep.id === "draft_starters" || curStep.id === "draft_subs")) {
      return;
    }
  }
  if (!state.starters.includes(debaterId)) return;
  const deb = state.debatersById.get(debaterId);
  if (deb && hasGoldStar(deb)) {
    sfx.reject();
    setToast("Debatéři se zlatou WSDC hvězdou nemohou být Kapitán.", "warn");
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
  if (state.tourActive && state.tourPhase === 1) {
    const curStep = getCurrentTourStep();
    if (curStep && (curStep.id === "intro" || curStep.id === "pick_captain" || curStep.id === "draft_starters" || curStep.id === "draft_subs")) {
      return;
    }
  }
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
    setToast("Tento turnaj už je uzavřený.", "error");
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

function restoreTourReplaySnapshot() {
  const snap = state.tourReplaySnapshot;
  state.tourReplaySnapshot = null;
  if (!snap) return;
  state.selectedEventId = snap.selectedEventId;
  state.starters = [...snap.starters];
  state.subs = [...snap.subs];
  state.captainId = snap.captainId;
  state.hasSavedSquadForEvent = snap.hasSavedSquadForEvent;
  state.hasSavedEntryForEvent = snap.hasSavedEntryForEvent;
  state.savedEntryRoster = {
    starters: [...snap.savedEntryRoster.starters],
    subs: [...snap.savedEntryRoster.subs],
    captain_id: snap.savedEntryRoster.captain_id,
  };
  state.savedSnapshot = snap.savedSnapshot;
  state.savedRosterSig = snap.savedRosterSig;
  state.hasCompletedInitialDraft = snap.hasCompletedInitialDraft;
  if (state.user && snap.hasCompletedInitialDraft) {
    setLocalFlag(INITIAL_DRAFT_DONE_PREFIX, state.user.uid);
  }
}

function completeInitialDraftAndStartPhase2() {
  if (!state.user) return;
  const uid = state.user.uid;
  state.hasCompletedInitialDraft = true;
  state.tourReplaySnapshot = null;
  setLocalFlag(INITIAL_DRAFT_DONE_PREFIX, uid);
  setLocalFlag(TOUR_SEEN_PREFIX, uid, ":p1");
  state.tourActive = false;
  if (!hasLocalFlag(TOUR_SEEN_PREFIX, uid, ":p2")) {
    window.setTimeout(() => {
      if (!state.user || state.hasCompletedInitialDraft !== true) return;
      startSpotlightTour(2);
    }, 1200);
  }
}

async function executeDraftSquadSave() {
  if (!state.user) return;
  const wasInitial = isInitialDraftMode();
  state.savingEntry = true;
  renderSaveBarAndModals();
  try {
    state.draftSquad = await saveDraftSquad(state.user.uid, {
      starters: state.starters,
      subs: state.subs,
      captain_id: state.captainId,
      after_event_id: getLatestEvaluatedEventId(),
    });
    state.savedEntryRoster = {
      starters: [...state.starters],
      subs: [...state.subs],
      captain_id: state.captainId,
    };
    state.hasSavedEntryForEvent = true;
    state.hasSavedSquadForEvent = true;
    state.savingEntry = false;
    snapshotSavedState();
    if (wasInitial) completeInitialDraftAndStartPhase2();
    writeBootCache();
    sfx.save();
    triggerSavedCelebration();
    setToast(
      wasInitial
        ? "Tým uložen!"
        : "Návrh uložen.",
      "ok"
    );
    renderAll();
  } catch (err) {
    state.savingEntry = false;
    sfx.reject();
    setToast(`Sestavu se teď nepodařilo uložit: ${err.message}`, "error");
    renderSaveBarAndModals();
  }
}

async function executeEntrySave() {
  const ev = getSelectedEvent();
  if (!state.user || !ev) return;
  const wasInitial = isInitialDraftMode();
  state.savingEntry = true;
  renderSaveBarAndModals();
  try {
    await saveMyEntry(ev.event_id, state.user.uid, {
      starters: state.starters,
      subs: state.subs,
      captain_id: state.captainId,
      pickem_answers: state.pickemAnswers,
    });
    state.savedEntryRoster = {
      starters: [...state.starters],
      subs: [...state.subs],
      captain_id: state.captainId,
    };
    state.hasSavedEntryForEvent = true;
    state.hasSavedSquadForEvent = true;
    state.savingEntry = false;
    snapshotSavedState();
    if (wasInitial) completeInitialDraftAndStartPhase2();
    writeBootCache();
    sfx.save();
    triggerSavedCelebration();
    setToast(
      `Tým uložen pro ${friendlyEventLabel(ev)}!`,
      "ok"
    );
    renderAll();
  } catch (err) {
    state.savingEntry = false;
    sfx.reject();
    setToast(`Teď se nepodařilo uložit: ${err.message}`, "error");
    renderSaveBarAndModals();
  }
}

function updatePickemSavePillDom(saveState) {
  const pill = document.querySelector("[data-pickem-save-pill]");
  if (!pill) return;
  pill.classList.remove("is-saving", "is-saved", "is-error");
  pill.classList.add(`is-${saveState}`);
  pill.textContent =
    saveState === "saving" ? "Ukládám…" : saveState === "saved" ? "Uloženo ✓" : "Chyba uložení";
}

async function autoSavePickems({ silent = false } = {}) {
  const ev = getSelectedEvent();
  if (!state.user || !ev || isEventLocked(ev)) return;
  const seq = ++pickemSaveSeq;
  state.pickemSaveState = "saving";
  if (silent) {
    updatePickemSavePillDom("saving");
  } else {
    renderPickemsTab();
  }
  try {
    const baseRoster = state.savedEntryRoster || {
      starters: [null, null, null],
      subs: [null, null],
      captain_id: null,
    };
    await saveMyEntry(ev.event_id, state.user.uid, {
      starters: baseRoster.starters,
      subs: baseRoster.subs,
      captain_id: baseRoster.captain_id,
      pickem_answers: { ...state.pickemAnswers },
    });
    if (seq !== pickemSaveSeq) return;
    state.savedPickemsSig = pickemsSignature();
    state.pickemSaveState = "saved";
    if (silent) {
      updatePickemSavePillDom("saved");
    } else {
      renderPickemsTab();
    }
    renderTabBadges();
  } catch (err) {
    if (seq !== pickemSaveSeq) return;
    state.pickemSaveState = "error";
    if (silent) {
      updatePickemSavePillDom("error");
    } else {
      renderPickemsTab();
    }
    setToast(`Tipovačku se nepodařilo uložit: ${err.message}`, "error");
  }
}

function scheduleTiebreakerAutoSave() {
  if (pickemDebounceTimer) window.clearTimeout(pickemDebounceTimer);
  state.pickemSaveState = "saving";
  updatePickemSavePillDom("saving");
  pickemDebounceTimer = window.setTimeout(() => {
    pickemDebounceTimer = null;
    autoSavePickems({ silent: true });
  }, 600);
}

function flushTiebreakerAutoSave() {
  if (pickemDebounceTimer) {
    window.clearTimeout(pickemDebounceTimer);
    pickemDebounceTimer = null;
    autoSavePickems({ silent: true });
  }
}

// ---------------------------------------------------------------------------
// Active Spotlight Tour & Visual Rules Carousel Controllers
// ---------------------------------------------------------------------------

function getCurrentTourStep() {
  if (!state.tourActive) return null;
  const steps = getSpotlightSteps(state.tourPhase, {
    hasLeague: state.leagues.length > 0,
    joinedViaInviteLink: Boolean(state.joinedViaInviteLink),
  });
  return steps[Math.max(0, Math.min(steps.length - 1, state.tourStep))] || null;
}

function isTourDemoActive() {
  return Boolean(state.tourActive && state.tourDemo);
}

function getTourDemoBundle() {
  if (!isTourDemoActive() || !state.user) return null;
  return buildTourDemoBundle({
    bots: state.tourDemo.bots || [],
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
    myUid: state.user.uid,
    myDisplayName: (state.profile && state.profile.display_name) || "Ty",
    pickemChoice: state.tourSamplePickem,
    evaluated: Boolean(state.tourDemo.evaluated),
    splitId: state.activeSplit,
  });
}

function isTutorialPickemsDemoActive() {
  if (isTourDemoActive()) return true;
  const step = getCurrentTourStep();
  return Boolean(step && step.id === "hub_pickems_live");
}

function startSpotlightTour(phase) {
  state.tourPhase = phase;
  state.tourStep = 0;
  state.tourIntroPage = 0;
  state.tourMobileIntroOpen = true;
  state.activeTab = "roster";
  state.marketSheetOpen = false;
  state.scorecardSheetOpen = false;
  state.activeActionSlot = null;
  state.accountModalOpen = false;
  state.rulesModalOpen = false;
  syncActiveTabDom("roster");
  if (phase === 1) {
    state.tourSamplePickem = null;
    state.tourDemo = {
      bots: buildTourDemoBots(state.debaters, [...state.starters, ...state.subs].filter(Boolean)),
      evaluated: false,
    };
  } else if (!state.tourDemo) {
    state.tourDemo = {
      bots: buildTourDemoBots(state.debaters, [...state.starters, ...state.subs].filter(Boolean)),
      evaluated: false,
    };
  }
  state.tourActive = true;
  renderAll();
}

function finishSpotlightTour({ nextTab = null } = {}) {
  const wasPhase1Skip = Boolean(state.tourPhase === 1 && state.tourReplaySnapshot);
  const wasPhase2 = state.tourPhase === 2;
  if (state.user) {
    setLocalFlag(TOUR_SEEN_PREFIX, state.user.uid, state.tourPhase === 1 ? ":p1" : ":p2");
    if (state.tourPhase === 1 && !wasPhase1Skip) {
      // If user explicitly skipped Phase 1, don't auto-pop Phase 2 right after their first save
      setLocalFlag(TOUR_SEEN_PREFIX, state.user.uid, ":p2");
    }
  }
  state.tourActive = false;
  state.tourDemo = null;
  state.scorecardSheetOpen = false;
  if (state.revealEventId === TOUR_DEMO_EVENT_ID) {
    state.revealEventId = null;
  }
  state.selectedScorecardEventId = state.selectedEventId;
  if (state.user) state.selectedManagerUid = state.user.uid;
  if (wasPhase1Skip) {
    restoreTourReplaySnapshot();
    renderAll();
    return;
  }
  if (nextTab) {
    state.activeTab = nextTab;
    syncActiveTabDom(nextTab);
  } else if (wasPhase2 && state.activeTab !== "roster") {
    state.activeTab = "roster";
    syncActiveTabDom("roster");
  }
  renderAll();
}

function applyTourStepSideEffects() {
  if (!state.tourActive) return;
  const step = getCurrentTourStep();
  if (!step) return;
  if (state.tourPhase === 1) {
    setTourTargetForStepId(step.id);
    renderRosterAndMarket();
  } else if (state.tourPhase === 2) {
    if (step.id === "hub_pickems_live" && state.activeTab === "pickems") {
      renderPickemsTab();
    } else if (step.id === "hub_league_live" && state.activeTab === "league") {
      renderLeagueTab();
    }
  }
}

function buildTeamReadySummary() {
  const { topIdx, flankIndices } = resolveFormationOrder(state.starters, state.captainId);
  const members = [];
  const capId = state.starters[topIdx];
  if (capId && state.debatersById.get(capId)) {
    members.push({ debater: state.debatersById.get(capId), isCaptain: true, tag: "C (2×)" });
  }
  flankIndices.forEach((i) => {
    const id = state.starters[i];
    if (id && state.debatersById.get(id)) {
      members.push({ debater: state.debatersById.get(id), isCaptain: false, tag: "Starter" });
    }
  });
  state.subs.forEach((id, i) => {
    if (id && state.debatersById.get(id)) {
      members.push({ debater: state.debatersById.get(id), isCaptain: false, tag: `Náhr. ${i + 1}` });
    }
  });
  const check = validateRoster({
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
    budget: DEFAULT_BUDGET,
  });
  const ev = getSelectedEvent();
  const lockDt = ev ? parseEventLockDate(ev) : null;
  const eventLine = isTourDemoActive()
    ? "Ukázkový turnaj: Olšanův Pohár"
    : ev
      ? `Další turnaj: ${friendlyEventLabel(ev)} (uzávěrka za ${formatCountdown(lockDt)})`
      : "Zatím není vypsaný žádný turnaj, takže tvůj uložený tým jen čeká.";
  return {
    members,
    totalCost: check.totalCost,
    eventLine,
  };
}

function renderTourOverlay() {
  const overlayEl = $("tour-overlay");
  if (!overlayEl) return;
  const { topIdx, flankIndices } = resolveFormationOrder(state.starters, state.captainId);
  const startersDrafted = flankIndices.filter((i) => Boolean(state.starters[i])).length;
  const capDeb = state.starters[topIdx] ? state.debatersById.get(state.starters[topIdx]) : null;
  const captainDrafted = Boolean(capDeb && !hasGoldStar(capDeb));
  const subsDrafted = state.subs.filter(Boolean).length;
  const curStep = getCurrentTourStep();
  const teamReadySummary = curStep && curStep.id === "team_ready" ? buildTeamReadySummary() : null;

  renderSpotlightTour(overlayEl, {
    active: Boolean(
      state.tourActive &&
        state.user &&
        !state.rulesModalOpen &&
        !state.accountModalOpen &&
        !state.revealEventId
    ),
    phase: state.tourPhase,
    stepIndex: state.tourStep,
    introPage: state.tourIntroPage,
    hasLeague: state.leagues.length > 0,
    joinedViaInviteLink: Boolean(state.joinedViaInviteLink),
    startersDrafted,
    captainDrafted,
    subsDrafted,
    teamReadySummary,
    mobileIntroOpen: Boolean(state.tourMobileIntroOpen),
    samplePickemChoice: state.tourSamplePickem,
    onIntroPageChange: (nextPage) => {
      state.tourIntroPage = nextPage;
      renderTourOverlay();
    },
    onDismissMobileIntro: () => {
      state.tourMobileIntroOpen = false;
      renderTourOverlay();
    },
    onOpenMobileIntro: () => {
      state.tourMobileIntroOpen = true;
      renderTourOverlay();
    },
    onNext: () => {
      const steps = getSpotlightSteps(state.tourPhase, {
        hasLeague: state.leagues.length > 0,
        joinedViaInviteLink: Boolean(state.joinedViaInviteLink),
      });
      const activeStep = steps[state.tourStep];
      if (state.tourPhase === 2 && activeStep) {
        if (activeStep.id === "pickems_intro") {
          state.tourStep += 1;
          state.tourMobileIntroOpen = true;
          renderTourOverlay();
          return;
        }
        if (activeStep.id === "pickems_open_tab") {
          switchTab("pickems");
          return;
        }
        if (activeStep.id === "hub_pickems_live") {
          state.tourStep = Math.min(steps.length - 1, state.tourStep + 1);
          state.tourMobileIntroOpen = true;
          state.selectedManagerUid = "__tour_bot_1";
          state.scorecardSheetOpen = false;
          switchTab("league");
          return;
        }
        if (activeStep.id === "hub_scout_league") {
          if (state.tourDemo) state.tourDemo.evaluated = true;
          state.scorecardSheetOpen = false;
          state.selectedManagerUid = state.user.uid;
          state.selectedScorecardEventId = TOUR_DEMO_EVENT_ID;
          state.tourStep = Math.min(steps.length - 1, state.tourStep + 1);
          state.tourMobileIntroOpen = true;
          state.revealEventId = TOUR_DEMO_EVENT_ID;
          renderAll();
          return;
        }
        if (activeStep.id === "hub_standings_after") {
          state.tourDemo = null;
          state.selectedScorecardEventId = state.selectedEventId;
          state.selectedManagerUid = state.user.uid;
          state.scorecardSheetOpen = false;
          state.tourStep = Math.min(steps.length - 1, state.tourStep + 1);
          state.tourMobileIntroOpen = true;
          renderAll();
          return;
        }
        if (activeStep.id === "all_set") {
          const promptLeague = state.leagues.length === 0 && !state.joinedViaInviteLink;
          finishSpotlightTour({ nextTab: promptLeague ? "league" : "roster" });
          return;
        }
      }
      if (state.tourStep < steps.length - 1) {
        state.tourStep += 1;
        state.tourMobileIntroOpen = true;
        applyTourStepSideEffects();
        renderTourOverlay();
      } else {
        finishSpotlightTour();
      }
    },
    onSecondary: () => {
      finishSpotlightTour({ nextTab: "roster" });
    },
    onBack: () => {
      if (state.tourStep > 0) {
        const steps = getSpotlightSteps(state.tourPhase, {
          hasLeague: state.leagues.length > 0,
          joinedViaInviteLink: Boolean(state.joinedViaInviteLink),
        });
        const activeStep = steps[state.tourStep];
        state.tourStep -= 1;
        state.tourMobileIntroOpen = true;
        if (state.tourPhase === 2 && activeStep) {
          if (activeStep.id === "hub_scout_league") {
            switchTab("pickems");
            return;
          }
          if (activeStep.id === "hub_pickems_live") {
            switchTab("roster");
            return;
          }
        }
        applyTourStepSideEffects();
        renderTourOverlay();
      }
    },
    onSkip: () => finishSpotlightTour(),
  });
}

function redoFullTutorial() {
  if (!state.user) return;
  const uid = state.user.uid;
  clearLocalFlag(INITIAL_DRAFT_DONE_PREFIX, uid);
  clearLocalFlag(TOUR_SEEN_PREFIX, uid, ":p1");
  clearLocalFlag(TOUR_SEEN_PREFIX, uid, ":p2");

  // Snapshot prior state only for rollback if the user clicks "Skip guide" before saving.
  // When the user hits SAVE at the end of Phase 1, their drafted team is saved for real!
  if (!state.tourReplaySnapshot) {
    state.tourReplaySnapshot = {
      selectedEventId: state.selectedEventId,
      starters: [...state.starters],
      subs: [...state.subs],
      captainId: state.captainId,
      hasSavedSquadForEvent: state.hasSavedSquadForEvent,
      hasSavedEntryForEvent: state.hasSavedEntryForEvent,
      savedEntryRoster: {
        starters: [...(state.savedEntryRoster.starters || [null, null, null])],
        subs: [...(state.savedEntryRoster.subs || [null, null])],
        captain_id: state.savedEntryRoster.captain_id || null,
      },
      savedSnapshot: state.savedSnapshot,
      savedRosterSig: state.savedRosterSig,
      hasCompletedInitialDraft: state.hasCompletedInitialDraft,
    };
  }

  // Ensure an unlocked draftable target so Phase 1 drafting & SAVE genuinely work
  // (prefer an open upcoming event, otherwise Draft Mode).
  const currentEv = getSelectedEvent();
  if (currentEv && (isEventLocked(currentEv) || isEventEvaluated(currentEv.event_id))) {
    const openEv = state.events.find((e) => !isEventLocked(e) && !isEventEvaluated(e.event_id)) || null;
    state.selectedEventId = openEv ? openEv.event_id : null;
  }

  state.rulesModalOpen = false;
  state.accountModalOpen = false;
  state.hasCompletedInitialDraft = false;
  state.activeTab = "roster";
  state.targetSlot = null;
  state.activeActionSlot = null;
  state.marketSheetOpen = false;
  state.scorecardSheetOpen = false;
  state.starters = [null, null, null];
  state.subs = [null, null];
  state.captainId = null;
  state.hasSavedSquadForEvent = false;
  state.hasSavedEntryForEvent = false;
  snapshotSavedState();
  syncActiveTabDom("roster");

  renderAll();
  window.setTimeout(() => {
    startSpotlightTour(1);
  }, 80);
}

function renderRulesModal() {
  renderRulesCarouselModal($("rules-modal"), {
    isOpen: Boolean(state.rulesModalOpen),
    page: state.rulesPage,
    canReplayTour: Boolean(state.user),
    onPageChange: (nextPage) => {
      state.rulesPage = nextPage;
      renderRulesModal();
    },
    onClose: () => {
      state.rulesModalOpen = false;
      renderRulesModal();
    },
    onReplayTour: () => redoFullTutorial(),
  });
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
  btn.title = on ? "Zvuky zapnuty (klikni pro ztlumení)" : "Zvuky ztlumeny (klikni pro zapnutí)";
  btn.classList.toggle("is-active", on);
}

function renderAll() {
  renderSoundButton();

  if (!state.user) {
    $("auth-gate").classList.remove("hidden");
    $("onboarding-view").classList.add("hidden");
    $("fantasy-hub").classList.add("hidden");
    $("btn-open-account").classList.add("hidden");
    const forceInAppParam = IS_PREVIEW ? _locParams.get("inapp") : null;
    const forceInApp =
      forceInAppParam === "discord"
        ? { inApp: true, name: "Discord", platform: "android" }
        : forceInAppParam === "ios"
          ? { inApp: true, name: "Discord", platform: "ios" }
          : null;
    renderAuthGate($("auth-gate"), {
      forceInApp,
      pendingInviteCode: state.pendingInviteCode,
      onSignIn: async () => {
        try {
          await signInWithGoogle();
        } catch (err) {
          const code = (err && err.code) || "";
          if (code === "auth/popup-blocked") {
            setToast("Prohlížeč zablokoval vyskakovací okno. Povol pop-up okna pro tento web a zkus to znovu.", "warn", 7000);
          } else if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
            setToast("Přihlášení zrušeno.", "info", 3500);
          } else if (
            code === "auth/operation-not-supported-in-this-environment" ||
            code === "auth/web-storage-unsupported"
          ) {
            setToast("Tento prohlížeč blokuje přihlášení přes Google. Otevři stránku v Chrome nebo Safari.", "warn", 8000);
          } else if (code === "auth/network-request-failed") {
            setToast("Chyba sítě. Zkontroluj připojení a zkus to znovu.", "error", 6000);
          } else if (code === "auth/unauthorized-domain") {
            setToast("Na této doméně není přihlášení povolené, otevři prosím buzernat.cz.", "error", 8000);
          } else {
            setToast(`Přihlášení přes Google selhalo: ${(err && err.message) || "Neznámá chyba"}`, "error");
          }
        }
      },
    });
    renderSaveBarAndModals();
    return;
  }

  $("auth-gate").classList.add("hidden");
  $("btn-open-account").classList.remove("hidden");
  $("user-badge-name").textContent = (state.profile && state.profile.display_name) || "Trenér";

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
          setToast(`Připojeno do „${lg ? lg.name : code}“!`, "ok");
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
  const hubEl = $("fantasy-hub");
  hubEl.classList.remove("hidden");
  hubEl.classList.toggle("is-hydrating", Boolean(state.hydrating));
  hubEl.setAttribute("aria-busy", state.hydrating ? "true" : "false");

  const initialDraft = isInitialDraftMode();
  hubEl.classList.toggle("is-initial-draft", initialDraft);
  if (initialDraft && state.activeTab !== "roster") {
    state.activeTab = "roster";
    syncActiveTabDom("roster");
  }

  const heroMount = $("tournament-hero-mount");
  const tabsNav = document.querySelector(".f-tabs");
  const showDemoHero = isTourDemoActive();
  if (heroMount) heroMount.classList.toggle("hidden", initialDraft && !showDemoHero);
  if (tabsNav) tabsNav.classList.toggle("hidden", initialDraft);

  if (!initialDraft || showDemoHero) {
    renderTournamentHero();
  }
  renderTabBadges();
  if (state.activeTab === "roster") {
    renderRosterAndMarket();
  } else if (state.activeTab === "pickems") {
    renderPickemsTab();
  } else if (state.activeTab === "league") {
    renderLeagueTab();
  }
  renderSaveBarAndModals();
  renderRulesModal();
  renderTourOverlay();
  renderMatchdayRevealOverlay();
}

function renderTournamentHero() {
  if (isTourDemoActive()) {
    const bundle = getTourDemoBundle();
    const demoEv = bundle && bundle.event;
    if (demoEv) {
      const evaluated = Boolean(state.tourDemo && state.tourDemo.evaluated);
      renderCurrentTournamentBanner($("tournament-hero-mount"), {
        splitId: state.activeSplit,
        event: demoEv,
        events: [],
        selectedEventId: demoEv.event_id,
        locked: evaluated,
        isEvaluated: evaluated,
        evaluatedPoints: evaluated && bundle.myReceipt ? bundle.myReceipt.final_points : null,
        allowDraftMode: false,
      });
      return;
    }
  }
  const ev = getSelectedEvent();
  const splitEvents = state.events
    .filter((e) => !e.split || e.split === state.activeSplit)
    .map((e) => ({ ...e, _evaluated: isEventEvaluated(e.event_id) }));
  const evaluated = ev ? isEventEvaluated(ev.event_id) : false;
  const myRec = ev && evaluated ? getMyEventReceipt(ev.event_id) : null;
  const allowDraftMode = splitEvents.length > 0 && !hasOpenUpcomingEvent();

  renderCurrentTournamentBanner($("tournament-hero-mount"), {
    splitId: state.activeSplit,
    event: ev,
    events: splitEvents,
    selectedEventId: state.selectedEventId,
    locked: ev ? isEventLocked(ev) : false,
    isEvaluated: evaluated,
    evaluatedPoints: myRec && myRec.valid_entry ? myRec.final_points : null,
    allowDraftMode,
    onSelectEvent: async (nextEvId) => {
      if (!nextEvId) return;
      if (nextEvId === "__draft__") {
        enterDraftMode();
        return;
      }
      if (nextEvId === state.selectedEventId) return;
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
  });
}

function renderTabBadges() {
  const filled = [...state.starters, ...state.subs].filter(Boolean).length;
  const rBadge = $("tab-badge-roster");
  if (rBadge) {
    rBadge.textContent = `${filled}/5`;
    rBadge.classList.toggle("is-complete", filled === 5);
  }
  if (isTourDemoActive()) {
    const pBadgeDemo = $("tab-badge-pickems");
    if (pBadgeDemo) {
      const done = Boolean(state.tourSamplePickem);
      pBadgeDemo.textContent = `${done ? 1 : 0}/1`;
      pBadgeDemo.classList.remove("hidden");
      pBadgeDemo.classList.toggle("is-complete", done);
    }
    const lBadgeDemo = $("tab-badge-league");
    if (lBadgeDemo) {
      if (state.tourDemo && state.tourDemo.evaluated) {
        lBadgeDemo.textContent = "#1";
        lBadgeDemo.classList.remove("hidden");
        lBadgeDemo.classList.add("is-complete");
      } else {
        lBadgeDemo.classList.add("hidden");
      }
    }
    return;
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
  const evaluated = ev ? isEventEvaluated(ev.event_id) : false;
  const myRec = ev && evaluated ? getMyEventReceipt(ev.event_id) : null;
  const lgCompiled = getSelectedLeagueCompiled();
  const myStanding =
    lgCompiled && state.user ? (lgCompiled.standings || []).find((s) => s.uid === state.user.uid) : null;
  const { prevRoster: realPrevRoster, freeTransfers } = getMyPreviousRosterAndTransfers();
  const prevRoster = isInitialDraftMode() ? null : realPrevRoster;
  const diff = computeTransferDiff(prevRoster, [...state.starters, ...state.subs].filter(Boolean));
  const paidSwaps = Math.max(0, diff.transferCount - freeTransfers);
  const estPenalty = paidSwaps * EXTRA_TRANSFER_COST;
  const canExitToDraft = Boolean(ev && (locked || evaluated) && !hasOpenUpcomingEvent());
  const compact = isCompactViewport();
  const mobileSlotSheet = isMobileSlotSheetViewport();
  const workspaceRoot = document.querySelector('[data-tab-panel="roster"]');
  if (workspaceRoot) {
    workspaceRoot.classList.toggle("is-single-col", locked || evaluated);
  }
  const capSlotIdx = currentTopCaptainSlotIdx();
  const isTargetingCaptain = Boolean(
    state.targetSlot &&
      state.targetSlot.group === "starter" &&
      state.targetSlot.idx === capSlotIdx
  );

  const curTourStep = getCurrentTourStep();
  const curTourStepId = state.tourActive && state.tourPhase === 1 && curTourStep ? curTourStep.id : "";
  const inTourDraftStep =
    curTourStepId === "pick_captain" ||
    curTourStepId === "draft_starters" ||
    curTourStepId === "draft_subs";
  const allowCaptainAction = !inTourDraftStep && curTourStepId !== "intro";
  const allowPromoteSub = !inTourDraftStep && curTourStepId !== "intro";
  const captainPickMode = curTourStepId === "pick_captain" || isTargetingCaptain;

  renderPitchView($("pitch-mount"), {
    event: ev,
    locked,
    isEvaluated: evaluated,
    eventReceipt: myRec,
    myRank: myStanding ? myStanding.rank : null,
    starters: state.starters,
    subs: state.subs,
    captainId: state.captainId,
    debatersById: state.debatersById,
    freeTransfers,
    transferCount: diff.transferCount,
    paidSwaps,
    estPenalty,
    hideFreeTransfers: isInitialDraftMode(),
    activeTargetSlot: state.targetSlot,
    activeActionSlot: state.activeActionSlot,
    showOpenMarketBtn: compact,
    useMobileSlotSheet: mobileSlotSheet,
    enableDrag: isDragEnabledViewport(),
    dragScopeRoot: workspaceRoot,
    onEnterDraftMode: canExitToDraft ? enterDraftMode : null,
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
    onMakeCaptain: allowCaptainAction ? handleMakeCaptain : null,
    onPromoteSub: allowPromoteSub ? handlePromoteSub : null,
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
    onViewScorecard: () => {
      if (ev) state.selectedScorecardEventId = ev.event_id;
      if (state.user) state.selectedManagerUid = state.user.uid;
      if (isLeagueSheetViewport()) state.scorecardSheetOpen = true;
      switchTab("league");
    },
    onShareSquad: async () => {
      try {
        const { shareSquadCard } = await loadShareCardModule();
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
          managerName: (state.profile && state.profile.display_name) || "Trenér",
          totalCost: check.totalCost,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Karta týmu uložena.", "ok");
        } else if (mode === "shared") {
          sfx.save();
        }
      } catch (err) {
        setToast(`Nepodařilo se exportovat kartu týmu: ${err.message}`, "error");
      }
    },
  });

  // Mobile Bottom Slot Action Sheet (<= 640px) — supports both Edit actions & Evaluated Breakdown
  const slotSheetEl = $("slot-action-sheet");
  const slotBackdropEl = $("slot-sheet-backdrop");
  const activeSlotDebId =
    state.activeActionSlot ? getSlotValue(state.activeActionSlot.group, state.activeActionSlot.idx) : null;
  const activeSlotDeb = activeSlotDebId ? state.debatersById.get(activeSlotDebId) : null;
  let activeReceiptItem = null;
  if (evaluated && myRec && myRec.valid_entry && activeSlotDebId) {
    const stMatch = (myRec.starters || []).find((s) => s.debater_id === activeSlotDebId);
    if (stMatch) {
      activeReceiptItem = { kind: "starter", ...stMatch };
    } else {
      const sbMatch = (myRec.subs || []).find((sb) => sb.debater_id === activeSlotDebId);
      if (sbMatch) activeReceiptItem = { kind: "sub", ...sbMatch };
    }
  }
  renderMobileSlotActionSheet(slotSheetEl, slotBackdropEl, {
    isOpen: Boolean(
      mobileSlotSheet &&
        (!locked || evaluated) &&
        state.activeActionSlot &&
        activeSlotDeb &&
        !state.marketSheetOpen
    ),
    slot: state.activeActionSlot,
    debater: activeSlotDeb,
    receiptItem: activeReceiptItem,
    isEvaluated: evaluated,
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
    onMakeCaptain: allowCaptainAction ? handleMakeCaptain : null,
    onPromoteSub: allowPromoteSub ? handlePromoteSub : null,
    onRemove: handleRemoveFromSlot,
  });

  const mktMount = $("market-mount");
  const backdrop = $("market-sheet-backdrop");
  const hideMarket = locked || evaluated;
  if (hideMarket) {
    state.marketSheetOpen = false;
    mktMount.classList.add("hidden");
    if (backdrop) backdrop.classList.add("hidden");
    return;
  }
  mktMount.classList.remove("hidden");
  if (backdrop) {
    backdrop.classList.toggle("hidden", !(compact && state.marketSheetOpen));
  }
  mktMount.classList.toggle("is-sheet-mode", compact);

  // Compute effective max spend for the next pick so Market rows stay in sync with the global budget guard
  const rosterIdsNow = [...state.starters, ...state.subs].filter(Boolean);
  const spentNow = rosterIdsNow.reduce((sum, id) => {
    const d = state.debatersById.get(id);
    return sum + (d ? d._price : 0);
  }, 0);
  const replacingIdNow = state.targetSlot ? getSlotValue(state.targetSlot.group, state.targetSlot.idx) : null;
  const replacingPriceNow =
    replacingIdNow && state.debatersById.get(replacingIdNow)
      ? state.debatersById.get(replacingIdNow)._price
      : 0;
  const filledAfterPick = replacingIdNow ? rosterIdsNow.length : Math.min(ROSTER_SIZE, rosterIdsNow.length + 1);
  const openSlotsAfterPick = Math.max(0, ROSTER_SIZE - filledAfterPick);
  const cheapestForGuard = state.cheapestEligiblePrice || MIN_PRICE;
  const maxSpendForPick = Math.max(
    0,
    Math.round((DEFAULT_BUDGET - (spentNow - replacingPriceNow) - openSlotsAfterPick * cheapestForGuard) * 10) / 10
  );

  renderMarketPanel(mktMount, {
    debaters: state.debaters,
    debatersById: state.debatersById,
    starters: state.starters,
    subs: state.subs,
    locked,
    targetSlot: state.targetSlot,
    isTargetingCaptain,
    captainPickMode,
    inTourDraftStep,
    maxSpendForPick,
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
  if (!_pickemsMod) {
    loadPickemsModule()
      .then(() => {
        if (state.activeTab === "pickems" && state.user && !shouldShowOnboarding()) {
          renderPickemsTab();
          if (state.tourActive && state.tourPhase === 2) renderTourOverlay();
        }
      })
      .catch((err) => setToast(`Nepodařilo se načíst Tipovačku: ${err.message}`, "error"));
    return;
  }

  if (isTutorialPickemsDemoActive()) {
    const bundle = getTourDemoBundle();
    const demoEvaluated = Boolean(bundle && state.tourDemo && state.tourDemo.evaluated);
    const sampleEv =
      (bundle && bundle.event) || {
        event_id: TOUR_DEMO_EVENT_ID,
        label: "Olšanův Pohár",
        pickems: [SAMPLE_PICKEM_QUESTION],
        pickem_tiebreaker: null,
      };
    const sampleAnswers = state.tourSamplePickem
      ? { [SAMPLE_PICKEM_QUESTION.id]: state.tourSamplePickem }
      : {};
    _pickemsMod.renderPickemsView($("pickems-mount"), {
      event: sampleEv,
      locked: demoEvaluated,
      pickemAnswers: sampleAnswers,
      pickemLeaderboard: (bundle && bundle.compiledLeague && bundle.compiledLeague.pickem_leaderboard) || [],
      pickemEventSummary:
        (bundle &&
          bundle.compiledLeague &&
          bundle.compiledLeague.pickems &&
          bundle.compiledLeague.pickems[TOUR_DEMO_EVENT_ID]) ||
        null,
      currentUid: state.user && state.user.uid,
      winnerUids: demoEvaluated && state.user ? [state.user.uid] : [],
      collusionVoided: false,
      tiebreakerApplied: false,
      pickemSaveState: state.tourSamplePickem ? "saved" : "idle",
      hasSquadSaved: true,
      onSelectAnswer: (_qid, val) => {
        if (demoEvaluated) return;
        state.tourSamplePickem = val;
        renderPickemsTab();
        renderTabBadges();
        renderTourOverlay();
      },
    });
    return;
  }

  const ev = getSelectedEvent();
  const locked = ev ? isEventLocked(ev) : false;
  const lg = getSelectedLeagueCompiled();
  const evPk = lg && lg.pickems && ev && lg.pickems[ev.event_id];

  _pickemsMod.renderPickemsView($("pickems-mount"), {
    event: ev,
    locked,
    pickemAnswers: state.pickemAnswers,
    pickemLeaderboard: (lg && lg.pickem_leaderboard) || [],
    pickemEventSummary: evPk || null,
    currentUid: state.user && state.user.uid,
    winnerUids: (evPk && evPk.winners) || [],
    collusionVoided: Boolean(evPk && evPk.collusion_voided),
    tiebreakerApplied: Boolean(evPk && evPk.tiebreaker_applied),
    pickemSaveState: state.pickemSaveState,
    hasSquadSaved: Boolean(state.hasSavedSquadForEvent),
    onGoToSquad: () => switchTab("roster"),
    onSelectAnswer: (qid, val) => {
      state.pickemAnswers[qid] = val;
      renderPickemsTab();
      renderTabBadges();
      autoSavePickems({ silent: false });
    },
    onTiebreakerInput: (qid, val) => {
      state.pickemAnswers[qid] = val;
      renderTabBadges();
      scheduleTiebreakerAutoSave();
    },
    onTiebreakerBlur: () => {
      flushTiebreakerAutoSave();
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
  if (latestScored && !hasSeenMatchdayRevealLocal(state.user.uid, latestScored)) {
    state.revealEventId = latestScored;
  }
}

function renderMatchdayRevealOverlay() {
  const modal = $("matchday-reveal-modal");
  if (!modal) return;
  const evId = state.revealEventId;
  const isDemoReveal = Boolean(evId === TOUR_DEMO_EVENT_ID && isTourDemoActive());
  const demoBundle = isDemoReveal ? getTourDemoBundle() : null;
  const lg = isDemoReveal && demoBundle ? demoBundle.compiledLeague : getSelectedLeagueCompiled();
  if (!evId || !lg || !state.user) {
    if (_revealMod) {
      _revealMod.renderMatchdayReveal(modal, { isOpen: false });
    } else {
      modal.classList.add("hidden");
    }
    return;
  }
  const rec = lg.receipts && lg.receipts[evId] && lg.receipts[evId][state.user.uid];
  if (!rec || !rec.valid_entry) {
    state.revealEventId = null;
    if (_revealMod) {
      _revealMod.renderMatchdayReveal(modal, { isOpen: false });
    } else {
      modal.classList.add("hidden");
    }
    return;
  }
  if (!_revealMod) {
    loadRevealModule()
      .then(() => {
        if (state.revealEventId === evId) renderMatchdayRevealOverlay();
      })
      .catch(() => {
        state.revealEventId = null;
      });
    return;
  }
  const standings = lg.standings || [];
  const myIdx = standings.findIndex((s) => s.uid === state.user.uid);
  const myRow = myIdx >= 0 ? standings[myIdx] : null;
  const compiledEvents =
    isDemoReveal && demoBundle ? [demoBundle.event] : (state.compiled && state.compiled.events) || state.events;
  const eventLabel = isDemoReveal ? "Olšanův Pohár" : friendlyEventLabel(evId, compiledEvents);
  const mvp = lg.mvp_by_event && lg.mvp_by_event[evId];
  const isMvp = Boolean(mvp && mvp.uid === state.user.uid);
  let rivalCallout = "";
  if (myRow && standings.length >= 2) {
    if (myIdx === 0) {
      const lead = Math.max(0, Number(myRow.total_points || 0) - Number(standings[1].total_points || 0));
      rivalCallout = lead > 0.005 ? `Vedeš před ${standings[1].display_name} o +${formatFantasyPoints(lead)} b.` : `Shoda na #1 s ${standings[1].display_name}!`;
    } else if (myIdx > 0) {
      const gap = Math.max(0, Number(standings[myIdx - 1].total_points || 0) - Number(myRow.total_points || 0));
      rivalCallout = `Ztrácíš ${formatFantasyPoints(gap)} b. na ${standings[myIdx - 1].display_name}`;
    }
  }
  const lgMeta = isDemoReveal && demoBundle ? demoBundle.leagueMeta : getSelectedLeagueMeta();
  const dismiss = () => {
    if (!isDemoReveal) {
      _revealMod.markMatchdayRevealSeen(state.user.uid, evId);
    }
    state.revealEventId = null;
    if (isDemoReveal) {
      state.activeTab = "league";
      state.selectedManagerUid = state.user.uid;
      state.selectedScorecardEventId = TOUR_DEMO_EVENT_ID;
      syncActiveTabDom("league");
      renderAll();
      return;
    }
    renderMatchdayRevealOverlay();
  };

  _revealMod.renderMatchdayReveal(modal, {
    isOpen: true,
    receipt: rec,
    eventLabel,
    leagueName: (lgMeta && lgMeta.name) || lg.name || "",
    rank: myRow ? myRow.rank : null,
    rankDelta: myRow ? myRow.rank_delta : null,
    isMvp,
    rivalCallout,
    pickemResult: isDemoReveal && demoBundle ? demoBundle.pickemResult : getMyPickemResult(evId),
    debatersById: state.debatersById,
    onClose: dismiss,
    onViewLeague: () => {
      dismiss();
      if (!isDemoReveal) {
        state.selectedScorecardEventId = evId;
        state.selectedManagerUid = state.user.uid;
        switchTab("league");
      }
    },
    onShare: isDemoReveal
      ? null
      : async () => {
          try {
            const { shareScorecardCard } = await loadShareCardModule();
            const mode = await shareScorecardCard({
              receipt: rec,
              eventLabel,
              splitLabel: friendlySplitLabel(state.activeSplit),
              leagueName: (lgMeta && lgMeta.name) || lg.name || "",
              managerName: (myRow && myRow.display_name) || (state.profile && state.profile.display_name) || "Trenér",
              rank: myRow ? myRow.rank : null,
              rankDelta: myRow ? myRow.rank_delta : null,
              isMvp,
              debatersById: state.debatersById,
            });
            if (mode === "downloaded") {
              sfx.save();
              setToast("Karta kola uložena.", "ok");
            }
          } catch (err) {
            setToast(`Nepodařilo se exportovat kartu kola: ${err.message}`, "error");
          }
        },
  });
}

async function handleCreateLeague(name) {
  if (state.leagues.length >= 1) {
    const msg = "Nejdřív opusť svoji současnou ligu (1 liga na profil).";
    setToast(msg, "warn");
    return { ok: false, error: msg };
  }
  try {
    const lg = await createLeague(state.user.uid, { name });
    state.leagues = await listMyLeagues(state.user.uid);
    state.selectedLeagueCode = lg.invite_code;
    await loadCompiledForSelectedLeague();
    writeBootCache();
    sfx.save();
    setToast(`Liga „${lg.name}“ je vytvořená. Pošli kamarádům kód ${lg.invite_code}.`, "ok");
    renderAll();
    return { ok: true };
  } catch (err) {
    const msg = `Nepodařilo se vytvořit ligu: ${err.message}`;
    setToast(msg, "error");
    return { ok: false, error: err.message };
  }
}

async function handleJoinLeague(code) {
  if (state.leagues.length >= 1) {
    const msg = "Nejdřív opusť svoji současnou ligu (1 liga na profil).";
    setToast(msg, "warn");
    return { ok: false, error: msg };
  }
  try {
    const lg = await joinLeague(code, state.user.uid);
    state.leagues = await listMyLeagues(state.user.uid);
    if (lg) state.selectedLeagueCode = lg.invite_code;
    await loadCompiledForSelectedLeague();
    writeBootCache();
    sfx.save();
    setToast(`Připojeno do „${lg ? lg.name : code}“!`, "ok");
    renderAll();
    return { ok: true };
  } catch (err) {
    const msg = `Nepodařilo se připojit do ligy: ${err.message}`;
    setToast(msg, "error");
    return { ok: false, error: err.message };
  }
}

function renderLeagueTab() {
  const scBackdrop = $("scorecard-sheet-backdrop");
  const sheetMode = isLeagueSheetViewport();
  if (scBackdrop) {
    scBackdrop.classList.toggle("hidden", !(sheetMode && state.scorecardSheetOpen && state.activeTab === "league"));
  }
  if (!_leagueMod) {
    loadLeagueModule()
      .then(() => {
        if (state.activeTab === "league" && state.user && !shouldShowOnboarding()) {
          renderLeagueTab();
          if (state.tourActive && state.tourPhase === 2) renderTourOverlay();
        }
      })
      .catch((err) => setToast(`Nepodařilo se načíst Ligu: ${err.message}`, "error"));
    return;
  }
  const isDemo = isTourDemoActive();
  const demoBundle = isDemo ? getTourDemoBundle() : null;
  const lgMeta = isDemo && demoBundle ? demoBundle.leagueMeta : getSelectedLeagueMeta();
  const lgCompiled = isDemo && demoBundle ? demoBundle.compiledLeague : getSelectedLeagueCompiled();
  const compiledEvents =
    isDemo && demoBundle ? [demoBundle.event] : (state.compiled && state.compiled.events) || state.events;
  const eventOrder =
    isDemo ? [TOUR_DEMO_EVENT_ID] : (state.compiled && state.compiled.event_order) || [];

  _leagueMod.renderLeagueView($("league-mount"), {
    splitId: state.activeSplit,
    leagueMeta: lgMeta,
    compiledLeague: lgCompiled,
    events: compiledEvents,
    eventOrder,
    selectedManagerUid: state.selectedManagerUid || (isDemo ? "__tour_bot_1" : state.user && state.user.uid),
    selectedScorecardEventId: isDemo ? TOUR_DEMO_EVENT_ID : state.selectedScorecardEventId || state.selectedEventId,
    currentUid: state.user && state.user.uid,
    debatersById: isDemo && demoBundle && demoBundle.debatersById ? demoBundle.debatersById : state.debatersById,
    isSheetMode: sheetMode,
    scorecardOpen: state.scorecardSheetOpen,
    compareMode: isDemo ? false : state.leagueCompareMode,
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
    onToggleCompareMode: isDemo
      ? null
      : (flag) => {
          state.leagueCompareMode = Boolean(flag);
          renderLeagueTab();
        },
    onReplayReveal: isDemo
      ? null
      : () => {
          state.revealEventId = state.selectedScorecardEventId || state.selectedEventId;
          renderMatchdayRevealOverlay();
        },
    onOpenLeagueModal: () => {
      state.accountModalOpen = true;
      renderSaveBarAndModals();
      renderTourOverlay();
    },
    onJoinLeague: isDemo ? null : handleJoinLeague,
    onCreateLeague: isDemo ? null : handleCreateLeague,
    onShareH2H: isDemo
      ? null
      : async ({ myReceipt, rivalReceipt, myRow, rivalRow, eventLabel }) => {
      try {
        const { shareH2HCard } = await loadShareCardModule();
        const mode = await shareH2HCard({
          myReceipt,
          rivalReceipt,
          myName: (myRow && myRow.display_name) || "Ty",
          rivalName: (rivalRow && rivalRow.display_name) || "Soupeř",
          eventLabel,
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || (lgCompiled && lgCompiled.name) || "",
          debatersById: state.debatersById,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Karta H2H uložena.", "ok");
        }
      } catch (err) {
        setToast(`Nepodařilo se exportovat H2H kartu: ${err.message}`, "error");
      }
    },
    onShareScorecard: isDemo
      ? null
      : async ({ receipt, eventLabel, mgrRow, rankDelta, isMvp }) => {
      try {
        const { shareScorecardCard } = await loadShareCardModule();
        const mode = await shareScorecardCard({
          receipt,
          eventLabel,
          splitLabel: friendlySplitLabel(state.activeSplit),
          leagueName: (lgMeta && lgMeta.name) || (lgCompiled && lgCompiled.name) || "",
          managerName: (mgrRow && mgrRow.display_name) || "Trenér",
          rank: mgrRow ? mgrRow.rank : null,
          rankDelta,
          isMvp,
          debatersById: state.debatersById,
        });
        if (mode === "downloaded") {
          sfx.save();
          setToast("Karta kola uložena.", "ok");
        } else if (mode === "shared") {
          sfx.save();
        }
      } catch (err) {
        setToast(`Nepodařilo se exportovat kartu kola: ${err.message}`, "error");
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
  const { prevRoster: realPrevRoster, freeTransfers } = getMyPreviousRosterAndTransfers();
  const prevRoster = isInitialDraftMode() ? null : realPrevRoster;
  const diff = computeTransferDiff(prevRoster, [...state.starters, ...state.subs].filter(Boolean));
  const paidSwaps = Math.max(0, diff.transferCount - freeTransfers);
  const estPenalty = paidSwaps * EXTRA_TRANSFER_COST;

  const filledCount = [...state.starters, ...state.subs].filter(Boolean).length;
  const isSavedClean =
    state.hasSavedSquadForEvent && !dirty.rosterChanged && filledCount === 5 && check.valid;
  const showSaveBar =
    Boolean(state.user) &&
    !state.hydrating &&
    !shouldShowOnboarding() &&
    !locked &&
    state.activeTab === "roster";

  renderStickySaveBar($("sticky-save-bar"), {
    visible: showSaveBar,
    rosterValid: check.valid,
    rosterError: check.errors[0] || "",
    filledCount,
    isSavedClean,
    justSaved: state.justSaved,
    isDraftOnly: !ev,
    rosterChanged: dirty.rosterChanged,
    pickemsChanged: false,
    freeTransfers,
    transferCount: diff.transferCount,
    paidSwaps,
    estPenalty,
    saving: state.savingEntry,
    onDiscard: dirty.rosterChanged && !(state.tourActive && state.tourPhase === 1) ? discardUnsavedChanges : null,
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
      renderTourOverlay();
    },
    onSaveProfile: async ({ display_name, linked_debater_id }) => {
      try {
        state.profile = await saveManagerProfile(state.user.uid, { display_name, linked_debater_id });
        writeBootCache();
        setToast("Profil trenéra aktualizován.", "ok");
        renderAll();
      } catch (err) {
        setToast(`Úprava profilu selhala: ${err.message}`, "error");
      }
    },
    onGoToLeagueTab: () => {
      state.accountModalOpen = false;
      renderSaveBarAndModals();
      switchTab("league");
    },
    onLeaveLeague: async (code) => {
      try {
        await leaveLeague(code, state.user.uid);
        state.leagues = await listMyLeagues(state.user.uid);
        state.selectedLeagueCode = state.leagues[0] ? state.leagues[0].invite_code : null;
        await loadCompiledForSelectedLeague();
        writeBootCache();
        sfx.pick();
        setToast("Opustil/a jsi ligu. Teď se můžeš připojit k jiné nebo založit vlastní.", "info");
        renderAll();
      } catch (err) {
        setToast(`Nepodařilo se opustit ligu: ${err.message}`, "error");
      }
    },
    onRedoTutorial: () => redoFullTutorial(),
    onSignOut: async () => {
      state.accountModalOpen = false;
      clearBootCache();
      await signOutUser();
    },
  });
}

function switchTab(tabName) {
  if (state.activeTab === "pickems" && tabName !== "pickems") {
    flushTiebreakerAutoSave();
  }
  if (isInitialDraftMode() && tabName !== "roster") {
    tabName = "roster";
  }
  state.activeTab = tabName;
  state.activeActionSlot = null;
  if (tabName !== "league") state.scorecardSheetOpen = false;

  // Phase 2 guided tour: advance when the user taps the Pick'ems tab directly!
  let tourAdvanced = false;
  if (state.tourActive && state.tourPhase === 2) {
    const curStep = getCurrentTourStep();
    if (curStep && curStep.id === "pickems_open_tab" && tabName === "pickems") {
      state.tourStep += 1;
      state.tourMobileIntroOpen = true;
      tourAdvanced = true;
    }
  }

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
  if (state.user && !shouldShowOnboarding()) {
    if (tabName === "roster") renderRosterAndMarket();
    else if (tabName === "pickems") renderPickemsTab();
    else if (tabName === "league") renderLeagueTab();
  }
  renderSaveBarAndModals();
  if (tourAdvanced || state.tourActive) {
    renderTourOverlay();
  }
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
      pill.textContent = "Uzavřeno, sestava je zamčená";
      pill.classList.add("is-locked");
      pill.classList.remove("is-urgent");
      return;
    }
    pill.classList.toggle("is-urgent", diff <= 24 * 3600 * 1000);
    const shortDt = pill.dataset.lockShort;
    pill.textContent = shortDt
      ? `Uzávěrka za ${formatCountdown(new Date(ms))} (${shortDt})`
      : `Uzávěrka za ${formatCountdown(new Date(ms))}`;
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
    if (
      e.target &&
      e.target.closest &&
      e.target.closest("[data-shield-socket], #slot-action-sheet, .f-slot-action-rail, .f-slot-breakdown-pop")
    ) {
      return;
    }
    state.activeActionSlot = null;
    if (state.user && !shouldShowOnboarding()) renderRosterAndMarket();
  });

  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if (state.rulesModalOpen) {
      e.preventDefault();
      e.stopPropagation();
      state.rulesModalOpen = false;
      renderRulesModal();
      renderTourOverlay();
      return;
    }
    if (state.accountModalOpen) {
      e.preventDefault();
      e.stopPropagation();
      state.accountModalOpen = false;
      renderSaveBarAndModals();
      renderTourOverlay();
      return;
    }
    if (state.revealEventId) {
      e.preventDefault();
      e.stopPropagation();
      const isDemoReveal = Boolean(state.revealEventId === TOUR_DEMO_EVENT_ID && isTourDemoActive());
      if (!isDemoReveal && _revealMod && state.user) {
        _revealMod.markMatchdayRevealSeen(state.user.uid, state.revealEventId);
      }
      state.revealEventId = null;
      if (isDemoReveal) {
        state.activeTab = "league";
        if (state.user) state.selectedManagerUid = state.user.uid;
        state.selectedScorecardEventId = TOUR_DEMO_EVENT_ID;
        syncActiveTabDom("league");
        renderAll();
      } else {
        renderMatchdayRevealOverlay();
      }
      return;
    }
    if (state.scorecardSheetOpen) {
      e.preventDefault();
      e.stopPropagation();
      state.scorecardSheetOpen = false;
      renderLeagueTab();
      return;
    }
    if (state.marketSheetOpen) {
      e.preventDefault();
      e.stopPropagation();
      state.marketSheetOpen = false;
      renderRosterAndMarket();
      return;
    }
    if (state.activeActionSlot) {
      e.preventDefault();
      e.stopPropagation();
      state.activeActionSlot = null;
      if (state.user && !shouldShowOnboarding()) renderRosterAndMarket();
      return;
    }
    if (state.tourActive) {
      e.preventDefault();
      e.stopPropagation();
      finishSpotlightTour();
    }
  });

  $("account-modal").addEventListener("click", (e) => {
    if (e.target === $("account-modal")) {
      state.accountModalOpen = false;
      renderSaveBarAndModals();
      renderTourOverlay();
    }
  });

  $("btn-open-rules").addEventListener("click", () => {
    sfx.pick();
    state.rulesPage = 0;
    state.rulesModalOpen = true;
    renderRulesModal();
    renderTourOverlay();
  });
  $("rules-modal").addEventListener("click", (e) => {
    if (e.target === $("rules-modal")) {
      state.rulesModalOpen = false;
      renderRulesModal();
      renderTourOverlay();
    }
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
      if (state.tourActive) renderTourOverlay();
    }
    if (nowLeagueSheet !== lastLeagueSheet) {
      lastLeagueSheet = nowLeagueSheet;
      state.scorecardSheetOpen = false;
      if (state.user && !shouldShowOnboarding()) renderLeagueTab();
    }
  });
}

function tryHydrateCachedShell() {
  if (state.liveLoaded) return;
  try {
    const cache = readBootCache();
    if (!cache || !cache.hasLeague || state.debaters.length === 0) return;
    if (state.user && !state.user._cached && state.user.uid !== cache.uid) return;

    state.hydrating = true;
    if (!state.user) {
      state.user = { uid: cache.uid, _cached: true };
    }
    state.profile = {
      uid: cache.uid,
      display_name: cache.displayName || "Trenér",
      linked_debater_id: cache.linkedDebaterId || null,
    };
    state.leagues = cache.league ? [cache.league] : [];
    state.selectedLeagueCode = cache.selectedLeagueCode || (cache.league && cache.league.invite_code) || null;
    state.events = cache.event ? [cache.event] : [];
    state.activeSplit = cache.activeSplit || "winter";
    state.selectedEventId = cache.selectedEventId || (cache.event && cache.event.event_id) || null;
    state.selectedScorecardEventId = state.selectedEventId;
    state.selectedManagerUid = cache.uid;
    state.starters = Array.isArray(cache.starters)
      ? [cache.starters[0] || null, cache.starters[1] || null, cache.starters[2] || null]
      : [null, null, null];
    state.subs = Array.isArray(cache.subs) ? [cache.subs[0] || null, cache.subs[1] || null] : [null, null];
    state.captainId = cache.captainId || firstNonStarStarter(state.starters);
    state.hasSavedEntryForEvent = Boolean(cache.hasSavedEntryForEvent);
    snapshotSavedState();

    hideBootSkeleton();
    renderAll();
  } catch (_err) {
    clearBootCache();
    state.hydrating = false;
  }
}

const FANTASY_PW_STORAGE_KEY = "bz_fantasy_pw_v1";
const FANTASY_PW_HASH = "921b25d3cca46d7939584cf847ec67b59c9d9bf38d6126a75c23ce518e96b288";

function isFantasyPasswordUnlocked() {
  try {
    return window.sessionStorage.getItem(FANTASY_PW_STORAGE_KEY) === FANTASY_PW_HASH;
  } catch (_err) {
    return false;
  }
}

async function boot() {
  if (!IS_PREVIEW && !isFantasyPasswordUnlocked()) {
    document.body.classList.add("f-pw-locked");
    return;
  }
  if (IS_PREVIEW) {
    try {
      const toRemove = [];
      for (let i = 0; i < window.localStorage.length; i += 1) {
        const k = window.localStorage.key(i);
        if (k && k.includes("preview-user")) toRemove.push(k);
      }
      toRemove.forEach((k) => window.localStorage.removeItem(k));
    } catch (_err) {}
    const topActions = document.querySelector(".f-top-actions");
    if (topActions && !document.getElementById("preview-mode-pill")) {
      const pill = el("span", "f-preview-pill mono", "Náhled (nic se neukládá)");
      pill.id = "preview-mode-pill";
      topActions.insertBefore(pill, topActions.firstChild);
    }
  }
  window.__bzFantasyBooted = true;
  state.pendingInviteCode = readPendingInviteCode();
  bindStaticEvents();
  renderSoundButton();
  startCountdownTicker();

  // Start slim dataset load in parallel with Firebase Auth (never block Auth on debaters JSON!)
  debatersLoadPromise = loadDebatersDataset()
    .then(() => {
      tryHydrateCachedShell();
    })
    .catch((err) => {
      setToast(err.message, "error");
    });

  if (!isFirebaseConfigured()) {
    hideBootSkeleton();
    setToast("Připojení k Firebase ještě není nastavené.", "error");
    return;
  }

  let authResolved = false;
  const authWatchdog = window.setTimeout(() => {
    if (authResolved || state.liveLoaded) return;
    hideBootSkeleton();
    renderAll();
    setToast("Kontrola přihlášení trvá déle než obvykle. Klepni na Pokračovat přes Google nebo obnov stránku.", "warn", 8000);
  }, 6000);

  try {
    onAuthChange(async (user) => {
      authResolved = true;
      window.clearTimeout(authWatchdog);
      const seq = ++authSeq;
      if (user) {
        writeSessionHint(true);
        state.user = user;
        await loadFantasyStateForUser(user, seq);
      } else {
        clearBootCache();
        state.user = null;
        state.hydrating = false;
        state.liveLoaded = true;
        state.profile = null;
        state.draftSquad = null;
        state.leagues = [];
        state.events = [];
        state.compiled = null;
        state.hasCompletedInitialDraft = true;
        state.hasSavedSquadForEvent = false;
        state.hasSavedEntryForEvent = false;
        state.savedEntryRoster = { starters: [null, null, null], subs: [null, null], captain_id: null };
        state.pickemSaveState = "idle";
        state.tourActive = false;
        state.tourReplaySnapshot = null;
        state.rulesModalOpen = false;
        state.onboardingSkipped = true;
        state.onboardingCreatedLeague = null;
        hideBootSkeleton();
        renderAll();
      }
    });
  } catch (err) {
    authResolved = true;
    window.clearTimeout(authWatchdog);
    hideBootSkeleton();
    state.user = null;
    state.hydrating = false;
    state.liveLoaded = true;
    setToast(`Nepodařilo se spustit přihlášení: ${err.message}`, "error", 0);
    renderAll();
  }
}

boot();
