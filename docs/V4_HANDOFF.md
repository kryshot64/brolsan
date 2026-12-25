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

## 3. MANDATORY NEXT-SESSION INSTRUCTIONS: Commit More Steelman Counter-Arguments

**Directive for the next agent:** Do NOT start adding new features. Your primary mission is to **act as a ruthless product editor and commit MORE steelman counter-arguments** — actively challenging every remaining piece of complexity in Buzernat v4.0 Fantasy, presenting sharp "cut vs. keep" trade-offs to the user (ideally via `/grill-me`), and surgically deleting/simplifying everything the user agrees isn't pulling its weight before merging `V4` into `main`.

### Concrete Steelman Hit-List to Challenge & Cut Next

1. **Challenge `Same-Event Synergy` (+1 for sharing a room & side ONCE):**
   - *Steelman case to cut it:* In Czech KP, school teams are fixed 3-person squads—so Synergy is just a silent `+4 pts` (with Captain) subsidy for stacking one school team, AND it currently triggers even from a single swing round. It adds mental overhead (`synergy_partners` pills, `compute_same_event_synergy()`) without meaningful strategic skill.
   - *Alternative if kept:* Require `>= 2` shared rounds in the same tournament, or delete it completely to make scoring a pure 3-line formula (`Attendance + Speaker Z + Wins`).

2. **Challenge `1 Free Transfer per Split` + Manual Pick'ems vs. `1 Free Transfer per Tournament`:**
   - *Steelman case to rethink/cut:* Czech DL tournaments happen ~once a month. Giving only 1 free transfer for an entire semester discourages friends from logging in between events, while requiring the commissioner to manually invent, enter, and grade 3 Pick'em questions via GitHub Actions every weekend just to hand out `+1 Free Transfer` is a prime burnout vector.
   - *Steelman proposal:* Either (a) give **1 Free Transfer per tournament** (like FPL's 1 FT/gameweek) and make Pick'ems **100% pure bragging rights** (zero impact on Fantasy gameplay, so skipping Pick'ems on a busy Sunday never breaks the game), OR (b) auto-generate 2–3 zero-effort standard Pick'em questions from the scraped tab so the commissioner never has to write/grade them manually.

3. **Challenge the WSDC Gold-Star Captain Ban (`has_gold_star`):**
   - *Steelman case to cut it:* Now that `Star Captain` is gone and top-end pricing is flattened (`34M–39M`), banning WSDC stars from Captaincy adds a confusing UI exception (`"WSDC ★ · No C"`, disabled Captain rail button, special filtering banner in Market, `firstNonStarStarter` auto-pick quirks) while EuroSDC silver stars (`František Jemelka 26.0M`, `Patrik Prokeš 21.5M`) still captain freely.
   - *Steelman proposal:* Test whether simply letting **any** starter wear the 2× Captain armband (possibly nudging `ovr >= 95` slope slightly to `+1.5M/OVR`) feels 10× cleaner and removes 200+ lines of special-case UI & validation logic.

4. **Challenge `fantasy_test.html`, `fantasy/test_mode.js`, `fantasy/test_mode.css`, and `fantasy/net_test.js`:**
   - *Steelman case to cut/quarantine:* `fantasy/test_mode.js` is ~1,500 lines of duplicated JS scoring logic with a hardcoded plaintext password (`"brolsan"`) that currently gets copied into `_site/fantasy/` by `stage_pages.py`! `fantasy/net_test.js` is an unlinked netcode diagnostics file from early prototyping. Every future scoring tweak has to be duplicated in both Python and `test_mode.js`.
   - *Steelman proposal:* Either delete `fantasy/net_test.js` and exclude `test_mode.*` in `stage_pages.py`, or remove `fantasy_test.html` / `test_mode.*` completely before merging `V4` to `main`.

5. **Challenge Pre-Schedule `draft_squad` Saving (`managers/{uid}/private/draft`):**
   - *Steelman case to cut it:* Saving a pre-schedule draft before any tournament exists still creates a two-step mental model (*"I saved my draft, why didn't I get scored in Event 1?"* because they never came back to submit `entries/{eventId}_{uid}` + Non-CA attestation).
   - *Steelman proposal:* Either always keep the next split's upcoming event scheduled in `fantasy_season.json` (even with a tentative far-future lock date) OR drop `draft_squad` Firestore persistence completely (use local draft state only until an event is open) so `"SAVE"` ALWAYS means *"you are entered in this tournament."*

6. **Challenge Manual Split-Finale Tables (`Winter Tryouts` + `EuroSDC`/`WSDC Break Bonuses`):**
   - *Steelman case to simplify:* Maintaining `apply_set_tryouts`, `apply_set_break_bonuses`, `DEFAULT_TRYOUTS_BONUSES`, `DEFAULT_BREAK_BONUS_TABLES`, and 4 extra inputs in `fantasy-resolve-event.yml` is complex for 1–2 events per year. Ask whether `weight` (`1.5×` / `2.0×`) alone is enough—or if Tryouts/Break bonuses truly drive peak excitement and earn their keep.

7. **Challenge BP Win Rounding (`+1.5` 1st / `+0.75` 2nd Rounded Half-Up):**
   - *Steelman case to fix or cut:* Rounding `1.5 → 2` gives a 33% phantom bonus for a single 1st place while two 1sts give `3` (`+1` marginal). Either keep exact `.5`/`.25` decimals (`round(..., 2)` — receipts already display 2 decimals!) or simplify BP to `+2` (1st) / `+1` (2nd) with `weight` or round cap.

8. **Challenge Tabbycat Weekend Auto-Matching Dead Code (`fantasy_sync.py`):**
   - Tabbycat speeches in `data/speeches.json` only store 4-digit years (`"2026"`), so `_parse_iso_date()` returns `None` and weekend auto-match **only ever works for Greybox KP**. Either document/scope it clearly as Greybox-only or remove the false promise that Tabbycat weekends auto-match.

### Workflow for the Next Agent
1. Read this file (`docs/V4_HANDOFF.md`) and run `.\.venv\Scripts\pytest.exe scraper\tests -q` + `git status` to orient.
2. Walk the user through the Steelman Hit-List above (starting with the highest-bloat items: #1 Synergy, #2 Pick'ems/Free-Transfer cadence, #3 WSDC Captain ban, #4 Test Mode cleanup, #5 `draft_squad`).
3. Surgically execute the approved cuts, delete dead code/CSS/tests, verify `100%` pytest pass + `git diff -- CNAME` empty + live Mobile (`390×844`) check.
4. Update `STATUS.md` and prepare a clean, squash-ready `V4` → `main` merge checklist (including the Firebase Rules publish verification).
