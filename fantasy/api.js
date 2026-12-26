/**
 * Game-agnostic Cloud Firestore data-access layer (netcode only).
 *
 * Matches firestore.rules:
 *  - events/{eventId}         (auth read, admin write)
 *  - compiled/{splitId}       (auth read, admin write)
 *  - managers/{uid}           (auth read, owner write, NO email stored)
 *  - leagues/{inviteCode}     (auth read, 6-char code, commissioner / self join-leave)
 *  - entries/{eventId}_{uid}  (owner write gated by server clock request.time < event.lock_at)
 */

import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";
import { getFirebaseDb } from "./firebase.js?v=10";

const INVITE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const INVITE_CODE_RE = /^[A-Z0-9]{6}$/;

export function normalizeInviteCode(code) {
  return String(code || "").trim().toUpperCase();
}

export function generateInviteCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  let out = "";
  for (let i = 0; i < 6; i += 1) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
  }
  return out;
}

// ---- Managers (Public profile only; never store email) ----

export async function getManagerProfile(uid) {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "managers", uid));
  if (!snap.exists()) return null;
  const data = snap.data();
  delete data.email;
  return { uid: snap.id, ...data };
}

export async function saveManagerProfile(uid, { display_name, linked_debater_id = null }) {
  const cleanName = String(display_name || "").trim();
  if (!cleanName || cleanName.length > 60) {
    throw new Error("Display name must be 1–60 characters.");
  }
  const cleanDebater = linked_debater_id ? String(linked_debater_id).trim() : null;
  const db = getFirebaseDb();
  const ref = doc(db, "managers", uid);
  const existing = await getDoc(ref);

  const payload = {
    display_name: cleanName,
    linked_debater_id: cleanDebater,
    updated_at: serverTimestamp(),
  };
  if (!existing.exists()) {
    payload.created_at = serverTimestamp();
  }
  await setDoc(ref, payload, { merge: true });
  return getManagerProfile(uid);
}

export async function getDraftSquad(uid) {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "managers", uid, "private", "draft"));
  if (!snap.exists()) return null;
  return snap.data();
}

export async function saveDraftSquad(uid, { starters, subs, captain_id, after_event_id = null }) {
  const db = getFirebaseDb();
  const ref = doc(db, "managers", uid, "private", "draft");
  const draft = {
    starters: Array.isArray(starters) ? starters : [],
    subs: Array.isArray(subs) ? subs : [],
    captain_id: captain_id || null,
    after_event_id: after_event_id || null,
    updated_at: serverTimestamp(),
  };
  await setDoc(ref, draft);
  return getDraftSquad(uid);
}

// ---- Events & Compiled Snapshots (Admin write-only) ----

export async function listEvents() {
  const db = getFirebaseDb();
  const snaps = await getDocs(collection(db, "events"));
  return snaps.docs
    .map((d) => ({ event_id: d.id, ...d.data() }))
    .sort((a, b) => String(a.event_id).localeCompare(String(b.event_id)));
}

export async function getEvent(eventId) {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "events", eventId));
  return snap.exists() ? { event_id: snap.id, ...snap.data() } : null;
}

export async function getCompiledSplit(splitId) {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "compiled", splitId));
  return snap.exists() ? { split_id: snap.id, ...snap.data() } : null;
}

export async function getCompiledLeague(splitId, inviteCode) {
  const code = normalizeInviteCode(inviteCode);
  if (!splitId || !INVITE_CODE_RE.test(code)) return null;
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "compiled", splitId, "leagues", code));
  return snap.exists() ? { invite_code: snap.id, ...snap.data() } : null;
}

// ---- Private Friend Leagues ----

export async function getLeague(inviteCode) {
  const code = normalizeInviteCode(inviteCode);
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Invite code must be 6 uppercase letters/digits.");
  }
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "leagues", code));
  return snap.exists() ? { invite_code: snap.id, ...snap.data() } : null;
}

export async function listMyLeagues(uid) {
  const db = getFirebaseDb();
  const q = query(collection(db, "leagues"), where("member_uids", "array-contains", uid));
  const snaps = await getDocs(q);
  return snaps.docs
    .map((d) => ({ invite_code: d.id, ...d.data() }))
    .sort((a, b) => String(a.name || "").localeCompare(String(b.name || "")));
}

export async function createLeague(uid, { name, settings = null, inviteCode = null }) {
  const cleanName = String(name || "").trim();
  if (!cleanName || cleanName.length > 60) {
    throw new Error("League name must be 1–60 characters.");
  }
  const code = inviteCode ? normalizeInviteCode(inviteCode) : generateInviteCode();
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Invite code must be 6 uppercase letters/digits.");
  }

  const db = getFirebaseDb();
  const ref = doc(db, "leagues", code);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    throw new Error(`Invite code ${code} already exists. Retry with a fresh code.`);
  }

  await setDoc(ref, {
    name: cleanName,
    commissioner_uid: uid,
    member_uids: [uid],
    member_joined_at: { [uid]: serverTimestamp() },
    settings: settings && typeof settings === "object" ? settings : null,
    created_at: serverTimestamp(),
  });
  return getLeague(code);
}

export async function joinLeague(inviteCode, uid) {
  const code = normalizeInviteCode(inviteCode);
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Invite code must be 6 uppercase letters/digits.");
  }
  const db = getFirebaseDb();
  await updateDoc(doc(db, "leagues", code), {
    member_uids: arrayUnion(uid),
    [`member_joined_at.${uid}`]: serverTimestamp(),
  });
  return getLeague(code);
}

export async function leaveLeague(inviteCode, uid) {
  const code = normalizeInviteCode(inviteCode);
  if (!INVITE_CODE_RE.test(code)) {
    throw new Error("Invite code must be 6 uppercase letters/digits.");
  }
  const db = getFirebaseDb();
  await updateDoc(doc(db, "leagues", code), {
    member_uids: arrayRemove(uid),
  });
  return getLeague(code);
}

// ---- Per-Event Entries (Server-clock lock_at enforced by Firestore Rules) ----

export function entryDocId(eventId, uid) {
  return `${eventId}_${uid}`;
}

export async function getMyEntry(eventId, uid) {
  const db = getFirebaseDb();
  const snap = await getDoc(doc(db, "entries", entryDocId(eventId, uid)));
  return snap.exists() ? { doc_id: snap.id, ...snap.data() } : null;
}

export async function saveMyEntry(eventId, uid, payload) {
  if (!eventId || typeof eventId !== "string") {
    throw new Error("eventId is required.");
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    throw new Error("Entry payload must be a plain JSON object.");
  }
  const db = getFirebaseDb();
  const ref = doc(db, "entries", entryDocId(eventId, uid));
  await setDoc(ref, {
    uid,
    event_id: eventId,
    payload,
    updated_at: serverTimestamp(),
  });
  return getMyEntry(eventId, uid);
}

export async function deleteMyEntry(eventId, uid) {
  const db = getFirebaseDb();
  await deleteDoc(doc(db, "entries", entryDocId(eventId, uid)));
}
