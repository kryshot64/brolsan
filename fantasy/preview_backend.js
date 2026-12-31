/**
 * Localhost-only in-memory preview backend for testing Buzernat Fantasy UI & tutorial
 * without touching Firebase Auth or Firestore.
 * Activated ONLY when running on localhost/127.0.0.1 with ?preview=tutorial or ?preview=signin.
 * Excluded from production builds in scraper/stage_pages.py.
 */

const INVITE_CODE_RE = /^[A-Z0-9]{6}$/;

const _params = new URLSearchParams(
  typeof window !== "undefined" ? window.location.search : ""
);
const _previewMode = _params.get("preview") || "tutorial";
const _previewUid = "preview-user";

let _profile = null;
let _draftSquad = null;
let _leagues = [];
let _entries = new Map();

function normalizeInviteCode(code) {
  return String(code || "").trim().toUpperCase();
}

function makePreviewEvent() {
  const lockAt = new Date(Date.now() + 3 * 24 * 60 * 60 * 1000).toISOString();
  return {
    event_id: "preview_cup_01",
    split: "winter",
    label: "Ukázkový pohár",
    tournament_name: "Ukázkový pohár (ukázka)",
    kind: "standard",
    weight: 1,
    lock_at: lockAt,
    unlock_at: null,
    pickems: [
      {
        id: "q1",
        prompt: "Bude na tomto turnaji nějaký tým, který ani jednou neprohraje (5-0)?",
        options: ["Ano", "Ne"],
      },
    ],
  };
}

const _events = [makePreviewEvent()];

// ---- Auth stubs (firebase.js surface used by app.js) ----

export function isFirebaseConfigured() {
  return true;
}

export function onAuthChange(callback) {
  const timer = window.setTimeout(() => {
    if (_previewMode === "signin") {
      callback(null);
    } else {
      callback({
        uid: _previewUid,
        displayName: "Ukázkový trenér",
      });
    }
  }, 40);
  return () => window.clearTimeout(timer);
}

export async function signInWithGoogle() {
  return {
    uid: _previewUid,
    displayName: "Ukázkový trenér",
  };
}

export async function signOutUser() {
  return undefined;
}

// ---- Firestore stubs (api.js surface used by app.js) ----

export async function getManagerProfile(uid) {
  if (!_profile || _profile.uid !== uid) return null;
  return { ..._profile };
}

export async function saveManagerProfile(uid, { display_name, linked_debater_id = null }) {
  const cleanName = String(display_name || "").trim();
  if (!cleanName || cleanName.length > 60) {
    throw new Error("Jméno trenéra musí mít 1 až 60 znaků.");
  }
  const cleanDebater = linked_debater_id ? String(linked_debater_id).trim() : null;
  _profile = {
    uid,
    display_name: cleanName,
    linked_debater_id: cleanDebater,
    updated_at: new Date().toISOString(),
  };
  return { ..._profile };
}

export async function getDraftSquad(_uid) {
  return _draftSquad ? { ..._draftSquad } : null;
}

export async function saveDraftSquad(_uid, { starters, subs, captain_id, after_event_id = null }) {
  _draftSquad = {
    starters: Array.isArray(starters) ? [...starters] : [],
    subs: Array.isArray(subs) ? [...subs] : [],
    captain_id: captain_id || null,
    after_event_id: after_event_id || null,
    updated_at: new Date().toISOString(),
  };
  return { ..._draftSquad };
}

export async function listEvents() {
  return _events.map((ev) => ({ ...ev }));
}

export async function getCompiledSplit(_splitId) {
  return null;
}

export async function getCompiledLeague(_splitId, _inviteCode) {
  return null;
}

export async function listMyLeagues(uid) {
  return _leagues
    .filter((lg) => Array.isArray(lg.member_uids) && lg.member_uids.includes(uid))
    .map((lg) => ({ ...lg, member_uids: [...lg.member_uids] }));
}

export async function createLeague(uid, { name, settings = null, inviteCode = null }) {
  const cleanName = String(name || "").trim();
  if (!cleanName || cleanName.length > 60) {
    throw new Error("Název ligy musí mít 1 až 60 znaků.");
  }
  const code = inviteCode ? normalizeInviteCode(inviteCode) : "PREV01";
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Kód pozvánky musí mít 6 velkých písmen nebo číslic.");
  }
  if (_leagues.some((lg) => lg.invite_code === code)) {
    throw new Error(`Kód pozvánky ${code} už existuje. Zkus to znovu.`);
  }
  const lg = {
    invite_code: code,
    name: cleanName,
    commissioner_uid: uid,
    member_uids: [uid],
    settings: settings && typeof settings === "object" ? settings : null,
    created_at: new Date().toISOString(),
  };
  _leagues.push(lg);
  return { ...lg, member_uids: [...lg.member_uids] };
}

export async function joinLeague(inviteCode, uid) {
  const code = normalizeInviteCode(inviteCode);
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Kód pozvánky musí mít 6 velkých písmen nebo číslic.");
  }
  let lg = _leagues.find((item) => item.invite_code === code);
  if (!lg) {
    lg = {
      invite_code: code,
      name: "Kamarádi (ukázka)",
      commissioner_uid: "someone",
      member_uids: ["someone", uid],
      created_at: new Date().toISOString(),
    };
    _leagues.push(lg);
  } else if (!lg.member_uids.includes(uid)) {
    lg.member_uids.push(uid);
  }
  return { ...lg, member_uids: [...lg.member_uids] };
}

export async function leaveLeague(inviteCode, uid) {
  const code = normalizeInviteCode(inviteCode);
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Kód pozvánky musí mít 6 velkých písmen nebo číslic.");
  }
  const lg = _leagues.find((item) => item.invite_code === code);
  if (!lg) return null;
  lg.member_uids = lg.member_uids.filter((m) => m !== uid);
  if (lg.member_uids.length === 0) {
    _leagues = _leagues.filter((item) => item.invite_code !== code);
  }
  return { ...lg, member_uids: [...lg.member_uids] };
}

export async function getMyEntry(eventId, uid) {
  const key = `${eventId}_${uid}`;
  const doc = _entries.get(key);
  return doc ? { ...doc, payload: { ...doc.payload } } : null;
}

export async function saveMyEntry(eventId, uid, payload) {
  if (!eventId || typeof eventId !== "string") {
    throw new Error("Chybí identifikátor turnaje.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Neplatný formát sestavy.");
  }
  const key = `${eventId}_${uid}`;
  const doc = {
    doc_id: key,
    uid,
    event_id: eventId,
    payload: { ...payload },
    updated_at: new Date().toISOString(),
  };
  _entries.set(key, doc);
  return getMyEntry(eventId, uid);
}
