# Buzernat Fantasy — Tutorial Rework, Czech Localization & Safeguards Handoff

This document summarizes the reworked 2-phase Czech onboarding/tutorial, global budget guard, inline Friend League UI, in-app browser sign-in protection, mobile market declutter, localhost preview mode, and current cache-bust versions.

---

## 1. Summary of Changes Implemented

### A. Reworked 2-Phase Interactive Tutorial (`fantasy/ui_tutorial.js`, `fantasy/app.js`, `fantasy/fantasy.css`)
- **Step-ID-based tour orchestration:** All tour locks, target-slot routing, action permissions, and tab transitions now use stable step IDs (`getCurrentTourStep().id`) instead of numeric indices. Dead duplicate tour-lock code inside `handleDropOnSocket` was removed.
- **Phase 1 — First-Principles Intro & Guided Draft:**
  - **`intro` (5-card swipeable carousel):** Centered blocking modal (≤ 460px, `max-height: 86vh`, touch swipe + `←`/`→` + dots + Prev/Next) explaining the game from first principles without assuming familiarity with fantasy football:
    1. *Jsi manažer* (5 empty → filled shields)
    2. *Skutečné výsledky = tvoje body* (tournament → attendance/wins/speaker score → points)
    3. *Tvůj tým* (1 Kapitán 2× + 2 starteři + 2 náhradníci + highlighted **PRAVIDLO**: gold-star WSDC ★/☆ debaters can never be Captain)
    4. *Tvoje peníze* (100M bar split into 5 segments, `Hvězda 32M + čtyři × 17M = 100M`)
    5. *Sezóna* (3-event timeline + private league trophy)
  - **New draft order:** **`pick_captain` → `draft_starters` → `draft_subs` → `save_squad`**.
    - During `pick_captain`, WSDC-starred rows are dimmed with a `WSDC ★ · Nemůže být Kapitán` / `Bez C` tag (mobile: `WSDC ★ · Bez C`), and clicking/dropping them triggers the explicit **PRAVIDLO** rejection message.
  - **Unified `syncTourProgress()` (1.5s success beat + recovery):**
    - Completing a step displays a 1.5s green confirmation state (`✓ <jméno> je tvůj Kapitán — 2× body!` with a pulsing gold ring `.f-tour-captain-glow`, `✓ Starteři přidáni!`, `✓ Lavička hotová!`) before advancing.
    - Progress counters update immediately on every drop/remove.
    - Emptying any slot belonging to an earlier step during drafting immediately jumps the tour back to that step and targets the open slot (eliminates the out-of-money / stuck-in-a-loop bug).
  - **Removed `< 20.0M` budget alert popup:** Replaced by the global "can't finish" budget guard below.
  - **Skipping Phase 1 suppresses Phase 2:** Clicking `Přeskočit` during Phase 1 (non-replay) marks both `:p1` and `:p2` seen so `Tvůj tým je připravený!` does not pop unexpectedly after saving.
- **Phase 2 — Breather Pause & Live Tab Walkthrough (starts 1200ms after first save):**
  - **`team_ready`:** Centered pause screen (*Tvůj tým je připravený!*) with 5 mini shields, total cost, and next real tournament countdown.
  - **`hub_tournament`:** Merged spotlight covering **both** `#tournament-hero-mount .f-event-hero` and `.f-tel-ft` (Free Transfers).
  - **`pickems_intro`:** Non-blocking `forceCard` explaining *Co je Tipovačka?* (0 direct points, #1 wins +1 Přestup zdarma). On mobile it docks at the top (`y=68px`) so the bottom `Tipovačka` tab remains directly tappable; both tapping the tab directly and clicking `Otevřít Tipovačku →` advance.
  - **`hub_pickems_live`:** Live sample question (`PROJDE NA TOMTO TURNAJI NĚJAKÝ TÝM SE SKÓRE 5–0?`, `Ano` / `Ne`) inside the real Tipovačka tab. Clicking `Další: Liga →` switches straight into Liga.
  - **`hub_league_live`:** Spotlights the real inline Join/Create cards (or league standings if already enrolled).
  - **`all_set`:** Closing confirmation card pointing to *Pravidla* (top right).

### B. Global "Can't Finish" Budget Guard (`fantasy/pricing.js`, `fantasy/app.js`, `fantasy/ui_market.js`)
- Added pure helper `checkPickLeavesRoom({ costAfter, filledAfter, cheapestPrice, budget })` in `fantasy/pricing.js`.
- Applies everywhere (not just during the tutorial) for market picks; slot↔slot swaps remain exempt.
- Computes `state.cheapestEligiblePrice` on dataset load (fallback `MIN_PRICE`), rejects any pick that would leave less than `cheapestEligiblePrice` per still-empty slot with a clear Czech message (`Zbylo by ti …M na … — nejlevnější stojí …M.`), syncs `maxSpendForPick` into `Burza debatérů`, and clicking an unaffordable row now shows the exact rejection toast instead of failing silently.

### C. Inline Friend League Join/Create (`fantasy/ui_league.js`, `fantasy/ui_onboarding.js`, `fantasy/app.js`)
- Empty state of the Liga tab now renders two side-by-side cards (stacked on mobile): **Připojit se do kamarádské ligy** (auto-uppercase 6-char code, Join disabled until valid, inline busy/error) and **Vytvořit kamarádskou ligu**.
- Shared `handleJoinLeague()` / `handleCreateLeague()` handlers preserve the 1-league-per-profile rule.
- Newly created solo leagues (`memberCount <= 1`) display a highlighted **POZVI KAMARÁDY** box with the full unclipped invite URL (`flex: 1 1 100%`), `Zkopírovat pozvánku`, and `navigator.share` when available.
- Account modal removes duplicate join/create forms and shows `Otevřít záložku Liga →` when unenrolled (keeping `Opustit ligu` when enrolled).

### D. In-App Browser Detection & Auth Error Mapping (`fantasy/ui_dom.js`, `fantasy/ui_onboarding.js`, `fantasy/app.js`)
- Added `detectInAppBrowser(ua)` covering Discord, Messenger, Facebook, Instagram, TikTok, Snapchat, LinkedIn, LINE, Android WebView (`; wv)`), and iOS WKWebView.
- Auth gate displays a prominent Czech warning panel **above** the ADK disclaimer (visible above the fold on 390×844) with `Zkopírovat odkaz`, Android `Otevřít v Chrome` intent link, iOS Safari instruction, and secondary `Zkusit přesto`.
- Mapped Firebase auth `err.code` values (`popup-blocked`, `popup-closed-by-user`, `cancelled-popup-request`, `operation-not-supported-in-this-environment`, `web-storage-unsupported`, `network-request-failed`, `unauthorized-domain`) to friendly Czech messages.

### E. Mobile `Burza debatérů` Declutter (`fantasy/ui_market.js`, `fantasy/fantasy.css`)
- Sheet mode shows at most **1 badge** per row (`WSDC ★/☆` > `EuroSDC ☆` > form badge); swap price delta renders beneath the price.
- Replaced legacy `display: grid` on `.f-market-search-row` with `display: flex; flex-wrap: wrap` so the search input spans full width cleanly on both desktop and mobile (`Hledat aktivní debatéry…` unclipped), with the visibly labelled `ŘADIT` chip cleanly aligned below it.
- `Filtry` toggle collapses `Dostupní` / `≤ průměr` by default in sheet mode and hides during Phase 1 draft steps (showing `Tip: podle ceny seřadíš přes Řadit.`).
- Market coach line clamps to 1 line on mobile; WSDC pill uses `white-space: nowrap`.

### F. Full Czech Localization (Fantasy Only, Informal "ty")
- Set `<html lang="cs">`, switched date formatting to `cs-CZ`, added `plural(n, one, few, many)` in `fantasy/ui_dom.js`.
- Translated `fantasy.html`, `fantasy/api.js`, `fantasy/app.js`, `fantasy/preview_backend.js`, `fantasy/pricing.js`, `fantasy/share_card.js`, `fantasy/ui_dom.js`, `fantasy/ui_league.js`, `fantasy/ui_market.js`, `fantasy/ui_motion.js`, `fantasy/ui_onboarding.js`, `fantasy/ui_pickems.js`, `fantasy/ui_pitch.js`, `fantasy/ui_reveal.js`, and `fantasy/ui_tutorial.js`.
- Followed the approved glossary strictly (`Tým`, `Kapitán` / badge `C`, `Starter`, `Náhradník`, `Lavička`, `Burza debatérů` / `Burza`, `Přidat`, `Prodat`, `Přestup`, `Přestup zdarma`, `Tipovačka`, `Kamarádská liga`, `Půlsezóna`, `Kolo`, `Uzávěrka`, `Rozpočet` with `M`, `Uložit`, `Pravidla`, `Manažer`, `Rozhodující otázka`, `Ve formě` / `Špatná forma`, `Řečnické body`; kept `OVR`, `WSDC`, `EuroSDC`, `KP`, `BP`, `Buzernat`, `Fantasy`).
- ADK disclaimer translated to `Neoficiální komunitní projekt · není spojen s Asociací debatních klubů (ADK)`; opt-out link translated to `Žádost o odstranění profilu` (`mailto:krystofolsa@gmail.com`).
- Did **not** translate `index.html`, root `app.js`, `card_canvas.js`, `fantasy_test.html`, `fantasy/test_mode.js`, or Python code.
- Automated scans (`scan_english.mjs` + single-word scan) verified zero user-facing English leftovers.

### G. Localhost-Only Preview Mode (`fantasy/preview_backend.js`, `fantasy/app.js`, `fantasy.html`, `scraper/stage_pages.py`)
- Activated strictly on `localhost` / `127.0.0.1` via:
  - `?preview=tutorial` — fresh in-memory session with sample event `Ukázkový pohár`, `NÁHLED — nic se neukládá` topbar pill, password gate bypassed, `preview-user` localStorage flags cleared on every reload.
  - `?preview=signin&inapp=discord` (or `inapp=ios`) — signed-out auth gate with forced in-app browser warning.
- Excluded from production deployment in `scraper/stage_pages.py` (`EXCLUDED_FILES`) and asserted in `scraper/tests/test_fantasy_admin_sync.py`.

---

## 2. Current Cache-Bust Versions

| File | Current `?v=` | Notes |
|---|---|---|
| `fantasy/fantasy.css` | `v=23` | Tutorial carousel, captain glow, inline league, in-app panel, flex search/sort bar |
| `fantasy/app.js` | `v=27` | Preview wiring, step-ID tour + recovery + beat, global budget guard, Czech strings |
| `fantasy/ui_tutorial.js` | `v=12` | 5-card intro carousel, 2-phase Czech tour, 5-page Czech Rules deck |
| `fantasy/ui_pitch.js` | `v=15` | Czech pitch, Free Transfers, save bar, slot action sheet |
| `fantasy/ui_onboarding.js` | `v=16` | Czech auth gate, in-app warning above ADK disclaimer, account modal league link |
| `fantasy/ui_market.js` | `v=15` | Czech `Burza debatérů`, captain dimming, unaffordable click toast, mobile declutter |
| `fantasy/ui_league.js` | `v=13` | Inline Czech Join/Create cards, `POZVI KAMARÁDY` box, standings & H2H |
| `fantasy/ui_motion.js` | `v=13` | Czech red sell-zone overlay (identical `?v=13` across **all** 10 references) |
| `fantasy/ui_dom.js` | `v=12` | `plural()`, `detectInAppBrowser()`, `cs-CZ` dates, Czech formatters |
| `fantasy/ui_pickems.js` | `v=12` | Czech `Tipovačka` UI & auto-save status pills |
| `fantasy/ui_reveal.js` | `v=12` | Czech Matchday Reveal ceremony |
| `fantasy/share_card.js` | `v=11` | Czech PNG share cards |
| `fantasy/pricing.js` | `v=12` | `checkPickLeavesRoom()` + Czech `validateRoster` messages |
| `fantasy/api.js` | `v=11` | Czech error messages |
| `fantasy/preview_backend.js` | `v=2` | Localhost-only in-memory Czech stubs (excluded from Pages) |

---

## 3. Verification Summary

- `node --check` passes on **all** `fantasy/*.js` files.
- `check_guard.mjs` passes all `checkPickLeavesRoom` and `detectInAppBrowser` assertions.
- `.venv\Scripts\pytest.exe scraper/tests -q`: **184 passed**.
- `ui_motion.js?v=13` verified identical across all imports and `fantasy.html` modulepreload.
- Full desktop (`1440×900`) and mobile (`390×844`) Czech browser QA walkthrough passed all 13 checks with zero JS console errors (local `404` on `/data/fantasy_debaters.json` is expected in dev repo and falls back cleanly to `data/debaters.json`).
- Follow-up re-check confirmed all polish fixes: desktop search input `412.6px` unclipped, mobile search input `345px` unclipped, clean mobile Captain prompt, and Discord warning visible above the fold on `390×844` with natural Czech phrasing (`v aplikaci Discord`, `Google účet slouží jen k přihlášení`).
- `CNAME` is untouched.
