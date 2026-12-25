/**
 * Netcode Diagnostics Console for fantasy.html (strictly Auth & Firestore transport checks).
 * Uses safe DOM APIs (textContent only — no raw HTML injection) and zero game mechanics.
 */

import {
  FIREBASE_CONFIG,
  isFirebaseConfigured,
  onAuthChange,
  signInWithGoogle,
  signOutUser,
} from "./firebase.js";
import {
  createLeague,
  deleteMyEntry,
  getCompiledSplit,
  getManagerProfile,
  getMyEntry,
  joinLeague,
  leaveLeague,
  listEvents,
  listMyLeagues,
  saveManagerProfile,
  saveMyEntry,
} from "./api.js";

const $ = (id) => document.getElementById(id);

let currentUser = null;

function logLine(level, message, data = null) {
  const logEl = $("net-log");
  if (!logEl) return;
  const row = document.createElement("div");
  row.className = `net-log-row net-log-${level}`;

  const ts = new Date().toISOString().slice(11, 19);
  const prefix = `[${ts}] [${level.toUpperCase()}] `;
  row.textContent = data !== null
    ? `${prefix}${message} ${JSON.stringify(data)}`
    : `${prefix}${message}`;

  logEl.prepend(row);
}

function setBanner(text, tone = "neutral") {
  const el = $("config-status");
  if (!el) return;
  el.textContent = text;
  el.dataset.tone = tone;
}

function setAuthUI(user) {
  currentUser = user;
  const authed = Boolean(user);

  $("auth-state").textContent = authed ? `Signed in (${user.uid})` : "Signed out";
  $("auth-name").textContent = authed ? (user.displayName || "—") : "—";
  $("btn-signin").disabled = authed || !isFirebaseConfigured();
  $("btn-signout").disabled = !authed;

  document.querySelectorAll("[data-requires-auth]").forEach((el) => {
    el.disabled = !authed;
  });

  if (authed) {
    loadInitialData(user).catch((err) => logLine("error", err.message));
  } else {
    $("events-list").textContent = "Sign in to read events/*";
    $("leagues-list").textContent = "Sign in to list leagues/*";
  }
}

async function loadInitialData(user) {
  try {
    const profile = await getManagerProfile(user.uid);
    if (profile) {
      $("input-display-name").value = profile.display_name || "";
      $("input-debater-id").value = profile.linked_debater_id || "";
      logLine("ok", "Loaded managers/{uid}", { display_name: profile.display_name });
    } else {
      $("input-display-name").value = user.displayName || "";
      logLine("info", "No managers/{uid} profile yet — save one below.");
    }
  } catch (err) {
    logLine("error", `managers/{uid} read failed: ${err.message}`);
  }

  await refreshLeagues();
  await refreshEvents();
}

async function refreshLeagues() {
  if (!currentUser) return;
  const container = $("leagues-list");
  container.textContent = "";
  try {
    const leagues = await listMyLeagues(currentUser.uid);
    if (leagues.length === 0) {
      container.textContent = "No joined leagues yet.";
    } else {
      leagues.forEach((lg) => {
        const item = document.createElement("div");
        item.className = "net-item";
        const count = Array.isArray(lg.member_uids) ? lg.member_uids.length : 0;
        item.textContent = `${lg.invite_code} — ${lg.name} (${count} member${count === 1 ? "" : "s"})`;
        container.appendChild(item);
      });
    }
    logLine("ok", `Fetched ${leagues.length} league(s)`);
  } catch (err) {
    container.textContent = `Error: ${err.message}`;
    logLine("error", `listMyLeagues failed: ${err.message}`);
  }
}

async function refreshEvents() {
  if (!currentUser) return;
  const container = $("events-list");
  container.textContent = "";
  try {
    const events = await listEvents();
    if (events.length === 0) {
      container.textContent = "No events synced in events/* yet.";
    } else {
      events.forEach((ev) => {
        const item = document.createElement("div");
        item.className = "net-item";
        const lockText = ev.lock_at && typeof ev.lock_at.toDate === "function"
          ? ev.lock_at.toDate().toISOString()
          : String(ev.lock_at || "no lock_at");
        item.textContent = `${ev.event_id} · lock_at=${lockText}`;
        container.appendChild(item);
      });
    }
    logLine("ok", `Fetched ${events.length} event(s) from events/*`);
  } catch (err) {
    container.textContent = `Error: ${err.message}`;
    logLine("error", `listEvents failed: ${err.message}`);
  }
}

function bindHandlers() {
  $("btn-signin").addEventListener("click", async () => {
    try {
      await signInWithGoogle();
      logLine("ok", "Google Sign-In succeeded");
    } catch (err) {
      logLine("error", `Google Sign-In failed: ${err.message}`);
    }
  });

  $("btn-signout").addEventListener("click", async () => {
    try {
      await signOutUser();
      logLine("info", "Signed out");
    } catch (err) {
      logLine("error", `Sign-Out failed: ${err.message}`);
    }
  });

  $("form-profile").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      const saved = await saveManagerProfile(currentUser.uid, {
        display_name: $("input-display-name").value,
        linked_debater_id: $("input-debater-id").value || null,
      });
      logLine("ok", "Saved managers/{uid} (no email stored)", saved);
    } catch (err) {
      logLine("error", `Save profile failed: ${err.message}`);
    }
  });

  $("form-create-league").addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    try {
      const lg = await createLeague(currentUser.uid, {
        name: $("input-league-name").value,
      });
      $("input-league-name").value = "";
      logLine("ok", `Created league ${lg.invite_code}`, { name: lg.name });
      await refreshLeagues();
    } catch (err) {
      logLine("error", `Create league failed: ${err.message}`);
    }
  });

  $("btn-join-league").addEventListener("click", async () => {
    if (!currentUser) return;
    try {
      const lg = await joinLeague($("input-invite-code").value, currentUser.uid);
      logLine("ok", `Joined league ${lg ? lg.invite_code : ""}`);
      await refreshLeagues();
    } catch (err) {
      logLine("error", `Join league failed: ${err.message}`);
    }
  });

  $("btn-leave-league").addEventListener("click", async () => {
    if (!currentUser) return;
    try {
      const lg = await leaveLeague($("input-invite-code").value, currentUser.uid);
      logLine("ok", `Left league ${lg ? lg.invite_code : ""}`);
      await refreshLeagues();
    } catch (err) {
      logLine("error", `Leave league failed: ${err.message}`);
    }
  });

  $("btn-refresh-events").addEventListener("click", () => refreshEvents());

  $("btn-read-compiled").addEventListener("click", async () => {
    if (!currentUser) return;
    const splitId = ($("input-split-id").value || "").trim();
    if (!splitId) return;
    try {
      const doc = await getCompiledSplit(splitId);
      $("compiled-preview").textContent = doc
        ? JSON.stringify(doc, null, 2)
        : `compiled/${splitId} does not exist yet.`;
      logLine("ok", `Read compiled/${splitId}`, { exists: Boolean(doc) });
    } catch (err) {
      logLine("error", `Read compiled/${splitId} failed: ${err.message}`);
    }
  });

  $("btn-entry-write").addEventListener("click", async () => {
    if (!currentUser) return;
    const eventId = ($("input-entry-event").value || "").trim();
    try {
      const payload = JSON.parse($("input-entry-payload").value || "{}");
      const saved = await saveMyEntry(eventId, currentUser.uid, payload);
      logLine("ok", `Wrote entries/${eventId}_${currentUser.uid}`, saved);
    } catch (err) {
      logLine("error", `Entry write rejected/failed: ${err.message}`);
    }
  });

  $("btn-entry-read").addEventListener("click", async () => {
    if (!currentUser) return;
    const eventId = ($("input-entry-event").value || "").trim();
    try {
      const entry = await getMyEntry(eventId, currentUser.uid);
      logLine("ok", `Read entries/${eventId}_${currentUser.uid}`, entry || { exists: false });
    } catch (err) {
      logLine("error", `Entry read failed: ${err.message}`);
    }
  });

  $("btn-entry-delete").addEventListener("click", async () => {
    if (!currentUser) return;
    const eventId = ($("input-entry-event").value || "").trim();
    try {
      await deleteMyEntry(eventId, currentUser.uid);
      logLine("ok", `Deleted entries/${eventId}_${currentUser.uid}`);
    } catch (err) {
      logLine("error", `Entry delete rejected/failed: ${err.message}`);
    }
  });
}

function boot() {
  bindHandlers();
  if (!isFirebaseConfigured()) {
    setBanner(
      "Pending config: paste your public firebaseConfig into fantasy/firebase.js to enable Google Sign-In & Firestore.",
      "warn"
    );
    setAuthUI(null);
    logLine("info", "Netcode console ready (waiting for public firebaseConfig in fantasy/firebase.js)");
    return;
  }

  setBanner(`Firebase Web SDK ready · project: ${FIREBASE_CONFIG.projectId}`, "ok");
  onAuthChange((user) => setAuthUI(user));
}

boot();
