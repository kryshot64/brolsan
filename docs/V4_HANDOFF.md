# Buzernat — v4.0 Fantasy Handoff & Next-Session Steelman Pruning Guide

> **Purpose**: Single source of truth for continuing **Buzernat v4.0 — Friends-League Fantasy Debate** on branch `V4` in a fresh session. Everything below reflects disk-verified code, rules, workflows, and test results as of **2026-12-25**.

---

## 1. Current Branch Snapshot (`V4`)

| Item | Verified State |
|---|---|
| **Workspace / Shell** | `c:\Users\tofif\Documents\brolsan` (Windows; PowerShell 5.1) |
| **Python / Tests** | `.\.venv\Scripts\python.exe` · `.\.venv\Scripts\pytest.exe scraper\tests -q` → **175 passed** |
| **Critical Guardrails** | **NEVER touch root `CNAME`** (`git diff -- CNAME` must be empty); never commit `.env` or secrets; zero `innerHTML`/`outerHTML`/`document.write` in `fantasy/*.js`; keep BP-only inactive debaters hidden under the 365-day KP/WSDC legacy rule. |
| **Firebase Project** | `buzernatfantasy` (`fantasy/firebase.js`, public web config only; Admin SDK via `FIREBASE_SERVICE_ACCOUNT_JSON` secret in CI) |

---

## 2. What Is Already Implemented & Verified on `V4`

### A. Economy, Scoring & Sole Pick'em Reward
- **Pricing curve (`100.0M` cap, 5 debaters: 1 non-WSDC-starred Captain 2× + 2 Starters + 2 Ordered Auto-Subs)** ([scraper/fantasy_pricing.py](file:///c:/Users/tofif/Documents/brolsan/scraper/fantasy_pricing.py), [fantasy/pricing.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/pricing.js)):
  - Flattened `ovr >= 95` slope from `+2.6M/OVR` to `+1.2M/OVR` (`OVR 95 → 28.0M`, `OVR 100 → 34.0M`, `OVR 104` Petr Kosička `→ 39.0M`), preventing 3-icon stacking while making icons viable alongside real starters.
  - Server-side `build_eligible_set(..., reference_iso=...)` now enforces the **exact Analytics 365-day KP/WSDC-only legacy cutoff** matching `fantasy/pricing.js` (BP-only inactive debaters stay hidden on both client and server).
- **Streamlined Per-Starter Scoring** ([scraper/fantasy_score.py](file:///c:/Users/tofif/Documents/brolsan/scraper/fantasy_score.py)):
  - **Attendance:** `+2` (`>= 2` rounds). Starters with `< 2` rounds are treated as DNP so 1-round swings/dropouts trigger Auto-Sub instead of trapping the bench.
  - **Speaker Z-Score:** `< 0: 0` · `0–0.49: +1` · `0.5–0.99: +2` · `1.0–1.49: +3` · `1.5–1.99: +5` · `2.0–2.49: +7` · `>= 2.5: +9`.
  - **Round Wins:** `+1` KP/WSDC (`+1.5` 1st / `+0.75` 2nd BP rounded half-up at tournament end).
  - **Same-Event Synergy:** `+1`/event when two active starters share `(t_idx, room_id, side)`.
  - **Captain DNP Fallback:** If the designated Captain DNPs, the 2× armband passes automatically to the sub who replaced them (if non-WSDC-starred) or the first eligible active starter (`captain_fallback: true`, badged `(Fallback)` on Matchday Scorecard).
  - **Split Finales:** Tryouts manual tiers (`+20` NT / `+10` EuroSDC Backup / `+5` Attendee) and EuroSDC `1.5×` / WSDC `2.0×` break tables preserved.
- **Pick'ems & Sole Reward (`free_transfer`):**
  - Pick'ems award **0 direct Fantasy points**.
  - **ALL associated event tokens have been cut** (`triple_captain`, `bench_boost`, `double_bonus`, `star_captain`, `autopilot` removed everywhere). **`free_transfer` (+1 banked Free Transfer)** is the **sole** Pick'em reward (alongside Pick'em leaderboard bragging rights).
  - Optional numeric `pickem_tiebreaker` breaks #1 ties by closest prediction; unanimous identical ballots across `>= 3` active entrants void the reward (`collusion_voided = True`).
- **Surgical Cuts Completed:**
  - Removed `giant_killer` ("Defeated a top scorer" / Top-4 team reconstruction) and `imbalanced_win` ("Won imbalanced motion").
  - Surgically removed **Judge COI Neutralization** (`set-coi`, `coi_judged`, `coi_judged_rounds`, `_apply_judge_coi_to_debater_rounds`, UI badges/controls, tests).

### B. Security Rules, Privacy & Mid-Split Integrity
- **[firestore.rules](file:///c:/Users/tofif/Documents/brolsan/firestore.rules)**:
  - Fixed **Leave League** for non-commissioners (members can remove *only themselves* from `member_uids`).
  - Blocked global league enumeration (`allow get` + `allow list: if isSignedIn() && request.auth.uid in resource.data.member_uids`).
  - Locked commissioner updates so `commissioner_uid` and `created_at` cannot be altered.
  - Moved pre-event `draft_squad` out of public `managers/{uid}` (now blocked in rules) into owner-only `managers/{uid}/private/draft`.
  - Split compiled snapshots into metadata at `compiled/{splitId}` + member-gated private league docs at `compiled/{splitId}/leagues/{inviteCode}` ([scraper/fantasy_net.py](file:///c:/Users/tofif/Documents/brolsan/scraper/fantasy_net.py), [fantasy/api.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/api.js), [fantasy/app.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/app.js)).
  - Stamped server-clock `member_joined_at.{uid}` on create/join; `compile_split()` excludes mid-split joiners from events locked prior to their join timestamp so historical Pick'ems/standings can never be retroactively altered.
- **Manual Firebase Deployment Reminder**: There is no `firebase.json` or rules-deploy workflow. The user must publish [firestore.rules](file:///c:/Users/tofif/Documents/brolsan/firestore.rules) manually in Firebase Console (`buzernatfantasy` → Firestore Database → Rules → Publish), remove any legacy `draft_squad` field from existing test `managers/*` docs if present, and run `Fantasy v4.0 Sync & Compile` (`sync-live`) once after pushing.

### C. Mobile-First Frontend UX (`390×844` & `1440×900` Verified)
- **Compact 1–2–2 FIFA Pitch Grid** on mobile (`<= 640px`), single-row tabs, zero horizontal overflow, zero console errors.
- **Left-Side Pop-Out Action Rail** on tapped occupied shields:
  - Captain: **2 buttons** (`Swap`, `Remove`)
  - Starter: **3 buttons** (`Swap`, `Remove`, `Captain` / disabled `WSDC ★`)
  - Bench Sub: **3 buttons** (`Swap`, `Remove`, `To Starter`)
- **Tap-Only on Mobile / Touchscreens** (`touch-action: pan-y`, drag & edge rails disabled on `< 1040px` or `pointer: coarse`); desktop mouse drag kept with edge rails renamed `SELL` → `REMOVE`.
- **Sticky Save Bar** completely hidden when clean/saved; compact `52px` single-row bar when unsaved/incomplete; pre-schedule drafts clearly labeled `SAVE DRAFT`.
- **Event Selector Dropdown** in Tournament Hero when `>= 2` split events exist; respects `unlock_at` during tournament weekends.
- **Shareable `?join=CODE` Invite Links** persisted in `sessionStorage` across Google Sign-In + `Copy Invite Link` buttons.
- **Mobile League Scorecard Bottom Sheet** (`< 960px`, fixed bottom overlay with Close `✕`, compact pills, no duplicate tournament badge).
- **Draft Market UX #5** (`Affordable` excludes unaffordable `In Squad` debaters too; readable single-line mobile rows) & **Pick'ems UX #6** (`✕` red/orange on missed picks vs `✓` lime on correct picks).
- **Removed broken `Test Mode` link** from [fantasy.html](file:///c:/Users/tofif/Documents/brolsan/fantasy.html) production topbar.

### D. Workflow Hardening
- All 7 workflows (`weekly-update.yml`, `add-tab.yml`, `fantasy-*.yml`) share `concurrency.group: data-and-fantasy`.
- `fantasy-resolve-event.yml` commits & pushes `scraper/fantasy_season.json` **before** syncing Firestore.
- `fantasy_admin.py` validates debater slugs against `data/debaters.json` in `set-tryouts` and `set-break-bonuses`, and supports `merge: true` in `set-pickems`.
- `fantasy-set-pickems.yml` splits options on `|` (fallback `,`) and preserves untouched questions on partial updates.
- `add-tab.yml` runs `--sync-events-only` when linking a tab so incomplete standings are never published before Pick'ems are graded.

---

## 3. Completed V4.1 Simplification, Mobile Overhaul & "Digital Heroin" Pass (2026-12-25)

All approved cuts and upgrades are implemented, tested (**177 passed**), and visually verified at `390×844` and `1440×900`:
- **Simplified Scoring & Zero Friction**: Cut Same-Event Synergy, EuroSDC/WSDC manual break bonus tables (`set-break-bonuses`, `break_bonus_tables`), **CA Safeguard** (`non-ca-modal`, `ca_banned_uids`, `set-ca-bans` — 1-tap instant Save!), and all **"Prize Token"** wording/abstractions (`prize_token`, `TOKEN_META`, `tokens_won`). Pick'ems simply award **+1 Free Transfer** (+ bragging rights). Replaced BP half-up rounding with exact `.5`/`.25` decimals (`+1.5` 1st / `+0.75` 2nd). Kept Winter Tryouts bonuses (`+20/+10/+5`), WSDC gold-star Captain restriction, and `1 Free Transfer/split` + `#1 Pick'em = +1 Free Transfer`.
- **Cleanups**: Deleted dead `fantasy/net_test.js` (0 purpose); excluded `fantasy/test_mode.*` from production GitHub Pages artifacts in [scraper/stage_pages.py](file:///c:/Users/tofif/Documents/brolsan/scraper/stage_pages.py) while keeping local `fantasy_test.html` as an offline dev simulator; scoped weekend auto-matching docstrings in [scraper/fantasy_sync.py](file:///c:/Users/tofif/Documents/brolsan/scraper/fantasy_sync.py) explicitly to dated Greybox KP speeches; kept `draft_squad` so users can draft before Event 1 is posted.
- **Thumb-First Mobile UX & 60fps Polish**: Fixed bottom navigation bar (`<= 768px`), mobile bottom Slot Action Sheet (`<= 640px`, 52px thumb buttons + debater quick stats + Analytics link), **Pinned Live Budget Strip** at the top of the Market sheet (`Budget Left` + `Max for swap` + draining bar staying pinned while scrolling), **swipe-down-to-dismiss touch physics** on all mobile sheets, smooth GPU tab transitions, Captain ambient metallic glint, 24h lock urgency pulse, **PWA `manifest.webmanifest`**, recent form (`±X.XXσ`) chips in Market, and silent haptic pulses (`navigator.vibrate`).
- **Rivalry, Matchday Reveal & H2H Juice**: Rivalry Strip (`DEFENDING #1` / `CHASING #N` gap callout + clickable `MATCHDAY MVP` card), Rank Delta arrows (`▲/▼`), **skippable Matchday Reveal Ceremony** ([fantasy/ui_reveal.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/ui_reveal.js), 1× per newly scored event + replayable), **Head-to-Head `vs. You` Compare view** ([fantasy/ui_league.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/ui_league.js)), Pick'em crowd-split bars (`X/N`), and **1-Tap Shareable 4:5 Squad, Scorecard & H2H PNG cards** ([fantasy/share_card.js](file:///c:/Users/tofif/Documents/brolsan/fantasy/share_card.js)) via Web Share API / PNG download.
- **Database Note**: Permanently removed Šimon Choma (`clovek_id:4445` / `simon choma`, Team Slovakia WSDC speaker) via [scraper/opt_out.txt](file:///c:/Users/tofif/Documents/brolsan/scraper/opt_out.txt) + archive purge + offline rebuild (**1,811** debaters).

### Pre-Merge `V4 → main` Checklist
1. Confirm `git diff -- CNAME` is empty and `.\.venv\Scripts\pytest.exe scraper\tests -q` passes (`177 passed`).
2. Publish [firestore.rules](file:///c:/Users/tofif/Documents/brolsan/firestore.rules) manually in Firebase Console (`buzernatfantasy` → Firestore Database → Rules → Publish).
3. Remove any legacy `draft_squad` field from existing test `managers/*` docs if present.
4. Squash-merge `V4` → `main` and run `Fantasy v4.0 Sync & Compile` (`sync-live`) once after pushing.
