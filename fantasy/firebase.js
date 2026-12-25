/**
 * Firebase Web SDK initialization & Google Auth wrapper for Buzernat Fantasy.
 *
 * Public web config only — NEVER put service-account keys or secrets here.
 * Paste your public Firebase Web App `firebaseConfig` values below (API key is
 * domain-restricted to buzernat.cz, firebaseapp.com, localhost, and 127.0.0.1).
 */

import { initializeApp, getApps } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-app.js";
import {
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.6.1/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/11.6.1/firebase-firestore.js";

export const FIREBASE_CONFIG = {
  apiKey: "AIzaSyBUWnAWwCOIAihIIKSCwYlsXa_GcMTFANw",
  authDomain: "buzernatfantasy.firebaseapp.com",
  projectId: "buzernatfantasy",
  storageBucket: "buzernatfantasy.firebasestorage.app",
  messagingSenderId: "75674872547",
  appId: "1:75674872547:web:6af2fde3484306347033d6",
};

export function isFirebaseConfigured(config = FIREBASE_CONFIG) {
  if (!config || typeof config !== "object") return false;
  const required = ["apiKey", "authDomain", "projectId", "appId"];
  return required.every((key) => {
    const val = config[key];
    return typeof val === "string" && val.trim().length > 0 && !val.startsWith("PASTE_");
  });
}

let _app = null;
let _auth = null;
let _db = null;

function ensureInitialized() {
  if (!isFirebaseConfigured()) {
    throw new Error(
      "Firebase web config is not set yet. Paste your public firebaseConfig into fantasy/firebase.js."
    );
  }
  if (!_app) {
    _app = getApps().length > 0 ? getApps()[0] : initializeApp(FIREBASE_CONFIG);
    _auth = getAuth(_app);
    _db = getFirestore(_app);
  }
  return { app: _app, auth: _auth, db: _db };
}

export function getFirebaseAuth() {
  return ensureInitialized().auth;
}

export function getFirebaseDb() {
  return ensureInitialized().db;
}

export function onAuthChange(callback) {
  const auth = getFirebaseAuth();
  return onAuthStateChanged(auth, callback);
}

export async function signInWithGoogle() {
  const auth = getFirebaseAuth();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  const cred = await signInWithPopup(auth, provider);
  return cred.user;
}

export async function signOutUser() {
  const auth = getFirebaseAuth();
  await signOut(auth);
}
