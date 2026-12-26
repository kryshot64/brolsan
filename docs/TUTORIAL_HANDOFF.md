# Buzernat Fantasy — Tutorial, Playtest UX & Safeguards Handoff

This document summarizes everything implemented and fixed in the Fantasy onboarding/tutorial & playtest polish pass so another agent can pick up seamlessly.

---

## 1. Summary of Changes Implemented

### A. Truly Interactive 2-Phase Learn-by-Doing Tutorial (`fantasy/ui_tutorial.js`, `fantasy/app.js`, `fantasy/fantasy.css`)
- **Zero-wall sign-in & pure Initial Draft mode:**
  - Removed the blocking 2-step Manager Name / League onboarding form (`shouldShowOnboarding()` now returns `false`). New sign-ins auto-use their pinned Analytics debater name or Google display name, and auto-join Friend Leagues seamlessly if arriving via `?join=CODE`.
  - Until a player saves their first 5-debater squad (`isInitialDraftMode()`), the **Next Tournament hero banner**, **Squad / Pick'ems / League tabs**, and **Free Transfers card** are hidden — zero upper banner clutter, just the `100.0M` Budget bar, 5-Socket Pitch, Market, and Save Bar.
  - Completion persists in `localStorage` under `bz_fantasy_initial_draft_done_v1:{uid}` (and is automatically inferred as completed if the player already has a saved 5-debater Firestore entry, a saved 5-debater draft squad, or any compiled receipt).
- **Phase 1 — Learn-by-Doing Draft Guide (never locks out the site after Welcome):**
  - **Step 0 (`welcome`):** Centered welcoming modal (`Welcome to Buzernat Fantasy!`) with 3 crisp bullets + `Let's draft your team →` / `Skip guide`.
  - **Step 1 (`draft_starters`):** Simultaneously spotlights **both** `.f-formation-starters-row` and the Market (`.f-market-panel` / `.f-pitch-mkt-btn`). Tracks `Starters drafted: X / 2`, routes clicks into flanking Starter slots first, and auto-advances once both Starters are drafted.
  - **Step 2 (`pick_captain`):** Spotlights **both** `.f-formation-captain-row` and the Market. Explains `2×` points and the WSDC past (`★`) / upcoming (`☆`) restriction without locking the site; auto-advances once a non-starred Captain is placed.
  - **Step 3 (`draft_subs`):** Spotlights **both** `.f-bench-tray` and the Market. Explains rotating rosters and building a varied pool of subs; tracks `Subs drafted: X / 2` and auto-advances once all 5 slots are filled.
  - **Step 4 (`save_squad`):** Deeply darkens everything (`0.86` scrim) **except** `#sticky-save-bar`, adds `.f-tour-save-shiny` to `document.body` so the green **SAVE** button displays a continuous diagonal shine sweep + emerald pulse, and focuses purely on hitting **SAVE** below.
  - **Dynamic `< 20.0M` Budget Alert (`budgetAlertOpen`):** Triggers automatically at any time during Phase 1 if `remainingBudget < 20.0` (once per tour), spotlighting `.f-tel-budget-wide` + Market with tips on `≤ avg/slot` and dragging drafted debaters back into the red Market to sell.
- **Phase 2 — Live Tab Walkthrough (auto-starts right after saving first squad):**
  - **Step 0 (`hub_tournament`):** Spotlights the newly revealed `#tournament-hero-mount` (Next Tournament & lock timer + Free Transfers). Clicking `Try Pick'ems →` switches directly into the real Pick'ems tab.
  - **Step 1 (`hub_pickems_live`):** Runs live inside the **actual Pick'ems tab** with a single interactive sample question (`WILL THERE BE A TEAM WITH A PERFECT 5-0 SCORE THIS TOURNAMENT?`, `Yes` / `No`, handled locally without touching Firestore). Once answered (or clicked through), `Move to League →` switches into the real League tab.
  - **Step 2 (`hub_league_live`):** Runs live inside the **actual League tab**, spotlighting `#league-mount` so the player can join or create a Friend League right there.
- **Multi-Cutout SVG Dark Scrim & Zero-Lag 60fps Alignment:**
  - Replaced CSS `left`/`top` transitioned rings with a single `position: fixed` full-viewport `<svg class="f-tour-scrim-svg">` using `<mask maskUnits="userSpaceOnUse" maskContentUnits="userSpaceOnUse">` so **everything outside the 1–2 highlighted areas is darkened** (`rgba(5, 7, 11, 0.80)` / `0.86`), while `pointer-events: none` lets clicks and drags pass right through the holes.
  - Raised `.f-fx-layer` to `z-index: 160` so dragged shield tokens fly brightly over the `z-index: 140` dark scrim.
  - Runs a lightweight `requestAnimationFrame` tracker while `active === true`, subtracting `scrimSvg.getBoundingClientRect()` from each target's `getBoundingClientRect()` so borders stay pixel-locked (`0.00px–0.05px` verified in live browser) across scrolling, resizing, toasts, FLIP animations, and mobile sheets.
- **Redo Tutorial Button (for testing / replaying):**
  - Available in **Rules modal header** (`fantasy/ui_tutorial.js`) and **Account / Manager Profile modal footer** (`fantasy/ui_onboarding.js`).
  - `redoFullTutorial()` in `fantasy/app.js` clears local tutorial/initial-draft flags, hides the tournament banner & tabs, resets the local editable pitch (without touching Firestore unless the user clicks SAVE), and replays from `Welcome to Buzernat Fantasy!` through Phase 2.

### B. Visual Paginated Rules Deck (`fantasy/ui_tutorial.js`, `fantasy.html`)
- Replaced the wall-of-text `#rules-modal` with a 5-page visual card deck (**1. Squad & Captain**, **2. Scoring & Speaker Tier Bars**, **3. Auto-Subs & Transfers**, **4. Split Finales**, **5. Weekend Pick'ems**) using concise bullet points, bottom `← Prev` / dots (`1 / 5`) / `Next →` (`Done`) arrows, keyboard `←`/`→`/`Esc`, and touch swipe support.

### C. Drafting UX Fixes (`fantasy/ui_market.js`, `fantasy/ui_pitch.js`, `fantasy/ui_motion.js`, `fantasy/fantasy.css`)
- **Full-row drag & click-to-draft:** Entire `.f-mkt-row` is clickable to draft/swap immediately and draggable onto any pitch slot (`user-select: none`, `draggable="false"`, `dragstart` prevented). Moved the Analytics link off the debater name onto a compact `↗` icon button (`data-no-drag="1"`). Entire occupied `.f-socket-trigger` on the pitch is also draggable.
- **Red Full-Market Drop-to-Sell Zone (Desktop + Mobile):** Removed the bottom pill trash dock. Dragging any drafted debater turns the entire `#market-mount .f-market-panel` red (`DROP HERE TO SELL` + refund) on desktop, and slides up a matching full-width red sell zone on mobile/compact viewports (with 160ms press-and-hold touch drag on occupied pitch cards so vertical page scrolling stays smooth).
- **`≤ avg/slot` filter fix:** When `≤ avg/slot` (`fitAvgOnly`) is checked and only 1 empty slot remains, the checkbox now stays visible & checked (`≤ XX.XM left`) and keeps filtering instead of unchecking/disappearing.

### D. Auto-Saving Pick'ems Before Drafting (`fantasy/ui_pickems.js`, `fantasy/app.js`, `scraper/tests/test_fantasy_mechanics.py`)
- Tapping any Pick'em option saves immediately to Firestore (numeric tiebreaker debounces 600ms and flushes on blur/tab switch) with a live `Saving…` / `Saved ✓` pill, completely independent of squad completion.
- Auto-save preserves `state.savedEntryRoster` so unsaved draft edits are never accidentally committed and previously saved squads are never wiped.
- Added unit test `test_pickems_only_entry_before_drafting_wins_free_transfer` confirming Pick'ems-only submissions grade and win `+1 Free Transfer` cleanly.

### E. Safeguards, Disclaimers, Workflows & Data Cleanup
- **GitHub Actions `dry_run` defaults:** Switched `dry_run` to `default: false` (unchecked by default) across all 6 workflows (`add-tab.yml`, `fantasy-resolve-event.yml`, `fantasy-schedule-event.yml`, `fantasy-set-pickems.yml`, `tryouts-stars.yml`, `weekly-update.yml`) and updated workflow invariant tests.
- **ADK Non-Affiliation Disclaimers (English-only):**
  - Merged inline `UNOFFICIAL` pill (`Not affiliated with Asociace debatních klubů (ADK)`) into the topbar next to the Analytics/Fantasy switcher on both `index.html` and `fantasy.html`.
  - Added prominent non-affiliation callouts on the Portal Launcher (`index.html`), Fantasy Sign-In Gate (`fantasy/ui_onboarding.js`), and full disclaimers in both footers.
- **Profile Removal Opt-Out Link on Fantasy:** Added `Request Profile Removal` (`mailto:krystofolsa@gmail.com?subject=Buzernat%20Profile%20Removal%20Request`) to the Fantasy footer in `fantasy.html`.
- **Password Gate on Fantasy:** `fantasy.html` starts locked (`body.f-pw-locked`, hiding all Fantasy DOM at 0ms and preventing `fantasy/app.js` / Firebase from loading) until unlocked with the salted SHA-256 hash (`bz-fantasy-v4:` + password) stored in `sessionStorage` (`bz_fantasy_pw_v1`).
- **Cleared Test Blank Stars:** Emptied `scraper/sources.json["pending_special_events"]` and ran `sync_pending_stars_into_debaters` on `data/debaters.json` (`0` pending blank-star profiles remaining).

---

## 2. Key Files & Current Cache-Bust Versions

| File | Role | Current `?v=` |
|---|---|---|
| `fantasy.html` | Password gate, topbar, footer + opt-out link, `#rules-modal`, `#tour-overlay` | loads `fantasy.css?v=17`, `app.js?v=18` |
| `fantasy/app.js` | Hub controller, auto-save Pick'ems, Initial Draft mode, 2-phase tour orchestration, `redoFullTutorial()` | `v=18` |
| `fantasy/ui_tutorial.js` | 5-page visual Rules deck + 2-phase SVG-masked interactive guide + 60fps alignment tracker | `v=6` |
| `fantasy/ui_motion.js` | Full-row / touch drag physics + red Market sell overlay (desktop & mobile) | `v=12` |
| `fantasy/ui_market.js` | Full-row click/drag, dedicated `↗` Analytics link, fixed `≤ avg/slot` on last slot | `v=12` |
| `fantasy/ui_pitch.js` | Full-card drag, `hideFreeTransfers` option for Initial Draft | `v=12` |
| `fantasy/ui_pickems.js` | Auto-save status pill & pre-draft squad reminder | `v=11` |
| `fantasy/ui_onboarding.js` | Sign-In Gate ADK disclaimer, Account modal `Redo Tutorial` button | `v=12` |
| `fantasy/fantasy.css` | Styles for disclaimer, password gate, red Market sell zone, SVG scrim, shiny SAVE, Rules deck | `v=17` |
| `index.html` & `styles.css` | Portal ADK callout, merged topbar `UNOFFICIAL` pill, expanded footer | `styles.css?v=20` |
| `scraper/sources.json` & `data/debaters.json` | Cleared all test `pending_special_events` / blank stars | — |

---

## 3. Verification & Notes for the Next Agent

- **Tests:** `.venv\Scripts\pytest.exe scraper/tests -q` passes (**184 passed**). `CNAME` is untouched.
- **Module versioning gotcha:** Keep `?v=` query strings identical across all ES module imports of `ui_motion.js` (currently `?v=12` everywhere) so the browser never instantiates duplicate `sfx` singletons.
- **Password gate removal when launching publicly:** When Fantasy launches publicly (e.g. Summer Season drop), remove `f-pw-locked`, `#fantasy-pw-gate`, the inline password script in `fantasy.html` (restoring `<script type="module" src="./fantasy/app.js?v=..."></script>`), and the `isFantasyPasswordUnlocked()` check at the top of `boot()` in `fantasy/app.js`.
- **Potential polish items to test on real mobile devices:**
  1. Verify 160ms touch press-and-hold drag on iOS Safari / Android Chrome against the bottom red `.f-mobile-sell-zone` (and ensure Market sheet opening during Phase 1 Steps 1–3 highlights cleanly via the `.f-market-panel` SVG cutout).
  2. Verify card positioning of `.f-tour-card` on short viewports (`< 700px` height) during Phase 1 Step 1/2/3 so the floating guide card never crowds the bottom Save Bar.
  3. Optionally add a quick-link or mirror the new paginated Rules modal into `fantasy_test.html` (which still has the old static `#tm-rules-modal` HTML; `fantasy_test.html` is excluded from GitHub Pages by `scraper/stage_pages.py`).
