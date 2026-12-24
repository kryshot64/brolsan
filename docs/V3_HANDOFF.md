# Kartičky — v3.0 Master Handoff & Architecture Dossier

> **Purpose**: Single comprehensive starting document for beginning **Kartičky v3.0** in a fresh session. Every path, commit SHA, schema, formula, constant, file size, and test count below is **disk-verified** as of **2026-12-24**.

---

## 1. Executive Snapshot & Git / Release State

| Item | Verified Value |
|---|---|
| **Workspace** | `c:\Users\tofif\Documents\brolsan` (Windows; PowerShell 5.1) |
| **Python environment** | `.\.venv\Scripts\python.exe` / `.\.venv\Scripts\pytest.exe` (never invoke bare `python`) |
| **Current branch & HEAD** | `main` @ `d5b666d` (`Merge branch 'v2' into main — release Kartičky v2.0`), matching `v2` @ `dad566b` (`git diff v2..main` = empty) |
| **Remote sync status** | `origin/v2` is up to date at `dad566b`; `main` is ahead of `origin/main` by 13 commits (ready for `git push origin main` once Git Credential Manager approves) |
| **Unit tests** | `.\.venv\Scripts\pytest.exe scraper\tests -q` → **145 passed** (`~0.9–1.1s`) across 7 test modules |
| **Dataset scale** | **1,812** exported Greybox debaters · **268** tournaments (**216** Greybox + **52** Tabbycat/manual) · **34,013** speeches (**33,957/33,957** linked speeches tagged) · **1,149** cached motions (**0** `"Other"`, **100%** Pydantic-validated) |
| **Static runtime payload** | `data/debaters.json` (`5.39 MB`) + lazy-loaded `data/speeches.json` (`3.47 MB`) + `data/motion_tags.json` (`712.8 KB`) + `app.js` (`197.6 KB`) + `styles.css` (`80.6 KB`) + `card_canvas.js` (`35.7 KB`) + `index.html` (`24.6 KB`) |
| **Frontend cache-bust tag** | `?v=13` in `index.html` |

### Non-Negotiable Guardrails (Always Enforce)
1. **NEVER delete, move, or modify root `CNAME`** (`git diff -- CNAME` must always be empty).
2. **NEVER commit `.env` or hardcode `GEMINI_API_KEY`**. Secrets come strictly from environment variables (`.env` locally, GitHub Secrets in Actions).
3. **Static GitHub Pages only**: zero-build vanilla HTML/CSS/JS. No live scraping or client-side API calls on user search.
4. **FIFA Shield sanctity**:
   - `overall_rating` and `format_ratings` (`KP`, `WSDC`, `BP`, `RP`) are **100% pure speaker-point z-scores** — win/loss, motion balance, and consistency scores NEVER alter FIFA ratings.
   - Do **not** add extra stats into the FIFA shield (`renderShieldMarkup` in `app.js` and `card_canvas.js` stay strictly OVR + KP/BP/WS/RP + stars + IB border/rings + speaker-role split).
5. **Visual design & glow quarantine**:
   - Strict matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` text, `1px` hairlines), Czech triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
   - **Glow quarantine**: ONLY IB crest borders, championship stars, and the momentary 3D pack reveal may glow (and Ruby's bloom renders behind the opaque shield face). Every analytics/profile/compare panel stays flat matte with zero glow.
   - **XSS safety**: Always render scraped text (names, motions, infoslides, tournament titles) via `textContent` or `escapeHtml` — never unescaped `innerHTML`.
6. **Privacy & GDPR**:
   - `greybox_only` export rule: keep ALL speakers (including non-Greybox international Tabbycat opponents) when computing full-field means, stds, `z_score`, and `round_z`, then filter to debaters with ≥1 Greybox debate ONLY at final export.
   - Archive v2 `tm` / `op` peer lists store canonical Greybox `clovek_id` strings ONLY (**0** raw foreign names).
   - Respect `scraper/opt_out.txt` (blank lines & `#` comments ignored; supports normalized names and `clovek_id:<id>`).

---

## 2. Complete Repository Map

### A. Public Static Frontend (Staged to GitHub Pages via `scraper/stage_pages.py`)
Only files in `REQUIRED_FILES` + `OPTIONAL_FILES` (`ico.ico`) + `OPTIONAL_DIRS` (`assets/`) are published to GitHub Pages (`scraper/`, `.github/`, `.env`, `GEMINI.md`, `motion_tag_overrides.json`, `motion_tagger_prompt.md`, and `archive_snapshot.json.gz` are strictly excluded):

- **`CNAME`** (`11 B`): Custom domain record — **NEVER MODIFY**.
- **`index.html`** (`24.6 KB`): Single-page shell with identity onboarding gate, 3D pack reveal stage, search + format filter bar (`ALL`/`KP`/`WSDC`/`BP`), discovery view (`#personal-hero` + `#leaderboard-section` with Active/Legacy dot toggle + `"Last updated"`), search results view, `#profile-view`, `#compare-view`, `#methodology-modal`, `#missing-tab-modal`, `#download-modal` (2-step portrait upload + canvas PNG export). Asset version: `?v=13`.
- **`styles.css`** (`80.6 KB`): Complete design system, matte dark palette, Swiss almanac tables, FIFA crest SVG + IB glow/Ruby ring animations, 3D pack reveal, topic drill-down accordions, Synergies/Rivals tabs, SVG trajectory chart, soccer-style compare scoreboard, responsive breakpoints (`860px`, `640px`, `480px`).
- **`app.js`** (`197.6 KB`, ~5,120 lines): Monolithic IIFE client app:
  - Centralized `CONTACT_EMAIL` (`"krystofolsa@gmail.com"` — candidate to swap to a `buzernat.cz` forwarding alias).
  - Onboarding gate (requires ≥2 name tokens before showing redacted `??` matches so ratings aren't leaked pre-reveal) + FLIP 3D pack reveal animation.
  - Czech diacritics + non-decomposing Latin (`đ/ł/ø/ß/æ/œ`) search normalization (`normalizeSearch`).
  - Leaderboard (`renderLeaderboard`): excludes Bronze crests (`< 75`), Active default = KP or WSDC tournament within past 365 days of `generated_at`, infinite scroll + `"Show 25 more"`, 8-view weekly rank delta pills (`▲N` / `▼N` / `NEW`).
  - Lazy loader (`ensureMotionDetailsLoaded`) fetching `data/speeches.json` + `data/motion_tags.json` on profile/compare open.
  - Full profile (`renderProfile`): FIFA shield, identity KPIs (`Tournaments`, `Speeches`, `WSDC replies`, positions), Format splits table, **Topic suits** (clickable jump-to-topic badges + **Topic consistency** footer), **Topic breakdown** (diverging bars + clickable motion drill-down drawers with collapsed WSDC sub+reply cards, infoslides, balance pills, `Speaks Δ` / `Win Δ` / `Combined Δ`), **Synergies & Rivals** (`Teammates | Rivals` tabs, clicking any peer opens Head-to-Head Compare directly, format-adjusted directional `z_lift`, `Low sample` suppression below `n = 5`), **Career trajectory** (inline SVG plotting exact cumulative `rating_after` + Silver `75`/Gold `85` hairlines + peak callout + clamped tooltips + **Result consistency** footer), **Collapsible Tournament history** (collapsed by default; `Avg`, `Cons.`, `Rank`, `Rating`; expandable per-tournament debate cards matching weekend Fri/Sat/Sun rounds via ±1 year check).
  - **Head-to-Head Compare (`#compare=<slugA>&<slugB>`)**: Debater A/B mini cards + quick-pick picker from teammates & rivals, Swap A↔B button, soccer-style top scoreboard, Ratings & career splits table (including `Topic consistency` and `Result consistency`), monotonically sorted **Topics comparison** diverging edge chart, and client-side deduplicated Direct Shared-Room History (Opponents + Teammates).
  - Read-only `?demo=showcase` mode rendering 7 mock crests covering all IB border tiers & Ruby rings.
- **`card_canvas.js`** (`35.7 KB`): High-DPI HTML5 Canvas (`856×1240`) PNG card generator (`window.FifaCardRenderer`) with optional local portrait upload, zoom/offset sliders, monogram fallback, IB border/Ruby rings, and championship stars.
- **`data/debaters.json`** (`5,653,219 B / 5.39 MB`): Primary eagerly loaded dataset (minified JSON).
- **`data/speeches.json`** (`3,643,017 B / 3.47 MB`): Lazy-loaded compact speech store with integer lookup tables & global `motion_balance`.
- **`data/motion_tags.json`** (`729,947 B / 712.8 KB`): SHA-256 cached motion texts, infoslides, and validated topic tags.

### B. Offline Python Pipeline (`scraper/`)
- **`scraper/run.py`**: Main CLI entrypoint supporting full scrape, `--incremental` (stateless CI), `--rebuild-from-archive` (0-HTTP offline rebuild), `--skip-tagging`, `--force-retag`, `--retag-sample N`, `--export-untagged`, `--import-tags`, `--build-archive`, `--dry-run`, `--allow-shrink`, `--summary-json`, `--purge-archive-speaker`.
- **`scraper/scoring.py`**: All mathematical scoring — per-tournament z-scores (separate KP/BP vs WSDC substantive vs WSDC reply), full-field `round_z`, LOO motion balance (KP/WSDC exact binomial + $\chi^2$, BP Friedman $Q$), FIFA ratings + recency + versatility + stars + GOAT inactivity guard, convex topic suits (`±0.06`), **Topic consistency**, and **Result consistency** (per-tournament + recency-weighted overall).
- **`scraper/merge.py`**: Cross-source entity resolution, ±4-year & duplicate-name collision guard, `name_disambiguation` pins, manual special events, Synergies & Rivals, exact chronological cumulative `rating_after`, Europe/Prague Wednesday-anchored 8-view `rank_deltas`, `greybox_only` + `opt_out.txt` filtering, compact `speeches.json` builder, and `unmatched.log` writer.
- **`scraper/archive.py`**: Archive v2 (`schema_version: 2`) deterministic gzip (`mtime=0`, `filename=""`, `sort_keys=True`, `1.21 MB`) serializer/deserializer, GDPR `clovek_id`-only peer resolution, `purge_speaker_from_archive()`, and circuit-breaker validators (`validate_and_commit_output`, `validate_and_commit_speeches`).
- **`scraper/tagger.py`**: `google-genai` Interactions API batch tagger (`gemini-3.8-flash`, `thinking_level=medium`, batch size `12`, `6.5s` pacing, `1500`-char infoslide prompt truncation), runtime prompt loading from `scraper/motion_tagger_prompt.md`, validated manual pins in `scraper/motion_tag_overrides.json`, resumable atomic per-batch `--force-retag` keyed by `(model, thinking_level, prompt_hash)`, and `--retag-sample N` dry-run diffing.
- **`scraper/greybox.py`** & **`scraper/tabbycat.py`**: Polite sequential scrapers (`robots.txt` aware, backoff on 429/5xx, 5–15s delay on Greybox, local cache in `scraper/.cache/`), extracting speaker tabs, per-round speeches, motions, infoslides, room IDs, sides, W/L/BP points, and teammates/opponents.
- **`scraper/add_tab.py`** & **`scraper/probe.py`**: One-command Tabbycat onboarding CLI with strict public-HTTPS SSRF guard (blocks non-HTTPS, localhost, private/loopback/link-local IPs & DNS targets, shell metacharacters), format/year/title autodetection, 0-HTTP Archive v2 Greybox roster matching, collision surfacing, and safe `sources.json` insertion.
- **`scraper/models.py`**, **`scraper/motions.py`**, **`scraper/normalize.py`**, **`scraper/http_client.py`**, **`scraper/stage_pages.py`**: Dataclasses, SHA-256 motion hashing, Czech diacritic normalization & placeholder filtering, cached HTTP client, and GitHub Pages staging hygiene script.
- **Config / Operational Files**:
  - `scraper/sources.json`: Greybox config, 52 Tabbycat/manual tournament entries, `name_disambiguation` pins, `manual_special_events`.
  - `scraper/motion_tagger_prompt.md`: Externalized LLM system prompt (includes user's disambiguation rules, `"Other"` → `Philosophy & Religion` rule for fictional/thought-experiment/meta motions, and few-shot examples).
  - `scraper/motion_tag_overrides.json`: Validated manual tag pins (currently `{}`; takes precedence over LLM & `--force-retag`; excluded from public Pages).
  - `scraper/opt_out.txt`: Active opt-out list (`clovek_id:<id>` or normalized names).
  - `scraper/unmatched.log`: Entity-resolution & unlinked-motion audit log (currently 8 warnings, 0 collisions).
  - `scraper/tabbycat_inbox.csv`, `scraper/review_queue.csv`, `scraper/probe_cache.json`, `scraper/skipped_sources.log`: Historical discovery/triage artifacts from v1/v2 tab hunting.

### C. Tests & CI Workflows
- **Tests (`scraper/tests/`, 145 passed)**:
  - `test_scoring.py` (z-scores, WSDC reply scale, shrinkage, FIFA ratings, versatility/stars/GOAT, round_z, motion balance $\chi^2$/Friedman $Q$/LOO, convex topic suits, `±0.06` threshold, cumulative `rating_after`, Topic & Result consistency + 3-day weekend regression, opt-out, collision guard, `greybox_only`).
  - `test_tagger.py` (14-topic Pydantic validation, forbidden mechanic & deprecated label rejection, `secondary != primary`, external prompt loading, `thinking_level` only, infoslide truncation, overrides precedence, inter-batch pacing, `--retag-sample`, resumable `--force-retag`, `stage_pages` hygiene).
  - `test_incremental_archive.py` (Archive v2 determinism, season rollover IB safety, WSDC star preservation, circuit breaker, `--dry-run` side-effect safety, GDPR purge, Wednesday weekly rank rollover & quiet-Wednesday guard, `speeches.json` validation).
  - `test_add_tab.py` (SSRF guard, autodetection, collision detection, duplicate URL handling, local CSV, GitHub Actions YAML structural validation).
  - `test_parsers.py`, `test_probe.py`, `test_normalize.py`.
- **GitHub Actions (`.github/workflows/`)**:
  - `pages-deploy.yml`: Push to `main` (filtered to public runtime paths including `data/speeches.json`) → `stage_pages.py` → deploy Pages.
  - `weekly-update.yml`: Wednesday `05:17 Europe/Prague` cron + manual dispatch, `concurrency: {group: update-data, cancel-in-progress: false, queue: max}`, runs `pytest`, `--incremental --greybox-motions-only`, verifies `CNAME` & all 3 JSON files (now properly checking `m.get("motions", m)`), strict 4-file staged allowlist, deploys Pages.
  - `add-tab.yml`: Manual `workflow_dispatch` (`tab_url`, `format`, `special_event`, `custom_name`, `year`, `dry_run` default `true`), shared `update-data` concurrency queue, SSRF validation, `pytest`, `add_tab`, `--incremental`, Job Summary, strict 5-file staged allowlist, Pages deploy gated on `dry_run != true`.

---

## 3. Data Schemas & Mathematical Engine (Single Source of Truth)

### A. `data/debaters.json` Schema (per debater object)
```json
{
  "id": "krystof-olsa",
  "display_name": "Kryštof Olša",
  "overall_rating": 100,
  "format_ratings": { "KP": 96, "WSDC": 94, "BP": 87, "RP": 91 },
  "formats": ["KP", "WSDC", "BP"],
  "last_active_year": 2026,
  "wsdc_count": 2,
  "eurosdc_count": 1,
  "total_ib": 642.5,
  "ib_tier": "ruby",
  "stats": {
    "KP": { "rating": 96, "avg_score": 84.1, "z_score": 1.69, "raw_z_score": 1.72, "tournaments": 45, "speeches": 180 },
    "WSDC": { "rating": 94, "avg_score": 72.8, "z_score": 1.54, "raw_z_score": 1.61, "tournaments": 12, "speeches": 58, "reply_avg_score": 36.2, "reply_rating": 91, "reply_speeches": 14 }
  },
  "positions_spoken": { "A1": 34, "N1": 28, "1st": 20 },
  "topic_stats": {
    "Media & Arts": { "speeches_count": 41, "effective_weight": 37.5, "avg_z": 0.7812, "delta_vs_own_baseline": 0.1186, "adjusted_delta": 0.1098 }
  },
  "strong_suits": ["Media & Arts"],
  "weak_suits": ["Education & Academia", "Philosophy & Religion"],
  "topic_consistency": 92,
  "topic_variance": 0.0623,
  "topic_consistency_topics": 13,
  "result_consistency": 76,
  "result_variance": 0.6612,
  "result_consistency_tournaments": 61,
  "synergies": [{ "id": "...", "display_name": "...", "rounds": 24, "wins": 18, "losses": 6, "draws": 0, "win_rate": 0.75, "z_lift": 0.142, "low_sample_lift": false }],
  "rivals": [{ "id": "...", "display_name": "...", "rounds": 12, "wins": 8, "losses": 4, "draws": 0, "win_rate": 0.667, "z_lift": 0.085, "low_sample_lift": false }],
  "rank_deltas": { "a_ALL": 2, "l_WSDC": "NEW" },
  "recent_tournaments": [
    {
      "name": "...", "format": "KP", "date": "2026-03-13",
      "avg_score": 84.5, "speeches": 5, "rank": 1, "z_score": 1.85,
      "rating_after": 100, "consistency": 77, "within_std": 0.612
    }
  ]
}
```

### B. `data/speeches.json` Schema
```json
{
  "schema_version": 1,
  "generated_at": "2026-12-24T17:55:59Z",
  "tournaments": ["Tournament A", "..."],
  "motions": ["<sha256_0>", "..."],
  "untagged_motions": { "<m_idx>": ["motion_text", "infoslide"] },
  "motion_balance": {
    "<m_idx>": { "fmt": "KP", "n": 18, "pw": 12.0, "ow": 6.0, "chi2": 2.0, "p": 0.2379, "ep": 0.5571 }
  },
  "by_debater": {
    "<slug>": [
      [m_idx, t_idx, date, fmt, round_label, side, result, result_label, score, speak_delta, win_delta, combined_delta, room_id, is_reply]
    ]
  }
}
```

### C. Key Formulas & Calibrated Constants (`scraper/scoring.py`)
- **FIFA Ratings (strictly invariant to W/L, motion balance & consistency)**:
  - Per-tournament z-scores on full field (`WSDC_REPLY_WEIGHT = 0.5`; KP/BP 50–100, WSDC sub 60–80, WSDC reply 30–40 never mixed).
  - Per-format recency decay: `max(0.15, 0.60^age)` relative to the speaker's latest active year in that format.
  - Championship weighting & prestige: WSDC `5.0× / +1.10σ`, EuroSDC `3.0× / +0.65σ`.
  - Bayesian shrinkage: `shrunk_z = sum(w * adj_z) / (sum(w) + 5.0)`.
  - Mapping: `max(40, round(74 + 13 * shrunk_z + versatility_bonus + star_bonus - inactivity_penalty))` (no 99 cap).
  - Versatility bonus: up to `+2.5` (2 formats) / `+5.5` (3 formats), ramping linearly to 10 speeches per extra format.
  - Stars: `+3.0 * wsdc_count` (gold, overrides EuroSDC) or `+1.5` (silver, EuroSDC).
  - Inactivity penalty: `min(16.0, 3.5*x + 0.25*x^2)` for non-WSDC-starred speakers (`grace = 0`); **0 for WSDC gold-starred speakers (GOAT mechanic)**.
  - IB tiers (half-open): `< 25` white, `[25, 50)` bronze, `[50, 100)` silver, `[100, 250)` gold, `>= 250` ruby (`[250, 500)` 1 ring, `[500, 1000)` 2 rings, `>= 1000` 3 rings).
- **Topic Suits**:
  - `round_z` (`MIN_ROUND_SPEECHES = 6`, fallback `speech_z`), same-round WSDC sub+reply collapsed via `(1.0*z_sub + 0.5*z_rep)/1.5`.
  - `M_r = 0.65 * S_r + 0.35 * W_r` (fallback `1.0 * S_r` when side/result missing; `WIN_SURPRISE_STD_2TEAM = 0.50`, `WIN_SURPRISE_STD_BP = 0.373`; LOO motion balance guard `N' < 6` → `0.50`).
  - Weight `1.0` primary / `0.5` secondary; shrinkage `eff_w / (eff_w + 3.0)`.
  - Eligibility: `topic != "Other"`, `speeches_count >= 3`, `effective_weight >= 2.0`, **`|adjusted_delta| > 0.06`** (top 2 strong, bottom 2 weak). Currently **950 / 1,812** debaters have suits.
- **Topic Consistency (`40–99`, excluded from shield)**:
  - Requires `>= 3` qualifying non-`"Other"` topics. Weighted variance of `adjusted_delta` shrunk toward `prior_std = 0.105` with `prior_weight = 15.0`, mapped via `clamp(40, 99, round(75.0 - 34.0 * ln(max(0.015, shrunk_std) / 0.105)))`. Currently **718 / 1,812** populated.
- **Result Consistency (`40–99`, excluded from shield)**:
  - Groups collapsed round observations by **`(tournament_name, format)`** (keeps multi-day weekend tournaments intact!).
  - For every tournament with `k >= 2` rounds: unbiased sample variance `var_t` (`ddof=1`, `df = k - 1`) + per-tournament `consistency` (shrunk with `TOURN_CONSISTENCY_PRIOR_DF = 1.5` toward `0.69`). Currently **8,365 / 8,920** tournament entries populated.
  - Overall debater `result_consistency` (requires `>= 2` multi-round tournaments or `total_df >= 4`): pools `var_t` weighted by `df * compute_recency_multiplier(yr, max_year)` (`0.60/yr`, floor `0.15`), shrunk with `prior_df = 5.0` toward `prior_std = 0.69`, mapped via `clamp(40, 99, round(74.0 - 54.0 * ln(max(0.10, shrunk_std) / 0.69)))`. Currently **1,234 / 1,812** populated.

---

## 4. Operational Runbook (Windows PowerShell)

```powershell
# 1. Run full test suite (always verify 144+ passed)
.\.venv\Scripts\pytest.exe scraper\tests -q

# 2. Strictly offline 0-HTTP rebuild after scoring/merge/override changes
.\.venv\Scripts\python.exe -m scraper.run --rebuild-from-archive --skip-tagging

# 3. Add a new Tabbycat tournament locally (dry-run first, then real + refresh)
.\.venv\Scripts\python.exe -m scraper.add_tab "https://example.calicotab.com/_/" --dry-run
.\.venv\Scripts\python.exe -m scraper.add_tab "https://example.calicotab.com/_/" --run

# 4. A/B test prompt tweaks without writing motion_tags.json (requires GEMINI_API_KEY in .env)
.\.venv\Scripts\python.exe -m scraper.run --retag-sample 20

# 5. Manual motion pin: add "<motion_hash>": {"primary_topic": "...", "secondary_topic": null}
#    to scraper/motion_tag_overrides.json, then run #2 above.

# 6. GDPR opt-out + archive purge
#    Add normalized name or clovek_id:<id> to scraper/opt_out.txt, then:
.\.venv\Scripts\python.exe -m scraper.run --purge-archive-speaker "clovek_id:1234"
.\.venv\Scripts\python.exe -m scraper.run --rebuild-from-archive --skip-tagging

# 7. Stage public GitHub Pages bundle locally & check CNAME guardrail
.\.venv\Scripts\python.exe scraper\stage_pages.py --output _site_preview
git diff -- CNAME

# 8. Preview static site locally
.\.venv\Scripts\python.exe -m http.server 8000
```

---

## 5. Known Gotchas, Tech Debt & Audit Lessons (Read Before Coding v3!)

1. **Multi-day weekend tournaments have distinct per-day `sp.date` strings**:
   - **199 / 268** tournaments (Czech Debate League Fri/Sat/Sun weekends) store different `YYYY-MM-DD` dates on individual speeches vs. `tournament.date` (Friday start).
   - **Rule**: NEVER group or filter speeches within a tournament by exact `YYYY-MM-DD` equality! Group by `(tournament_name, format)` in Python and match by `±1` year in JS.
2. **`GEMINI.md` drift from v2.0 calibrations**:
   - `GEMINI.md` still references Phase 1 values (`±0.15` suit threshold, `gemini-3.5-flash-lite` default model, and `"Other"` phrasing). In early v3, sync `GEMINI.md` with the actual v2.0 defaults (`±0.06`, `gemini-3.8-flash` + `thinking_level=medium`, `Philosophy & Religion` guidance for fictional/meta motions, and consistency scores) so agent rules and code never contradict each other.
3. **Payload & JS maintainability pressure**:
   - `data/debaters.json` is **`5.39 MB`** uncompressed (loaded eagerly on page boot!), and `app.js` is **`197.6 KB` (~5,120 lines)** in a single IIFE. Splitting the initial index from full profile payloads and modularizing `app.js` is the single highest-leverage engineering upgrade for v3.
4. **Minor housekeeping items spotted during v2 audit**:
   - `app.js` still queries two removed DOM IDs (`brand-home`, `dataset-meta` — safely null-guarded, can be deleted).
   - Root `.gitignore.txt`, legacy `scraper/opt_out.json`, and duplicate `scraper/requirements.txt` (CI uses root `requirements.txt`) can be cleaned up after confirming no tests reference them.
   - `CONTACT_EMAIL` in `app.js` is still `"krystofolsa@gmail.com"` (optional swap to a `buzernat.cz` forwarding alias or GitHub Issue template).
   - `data/motion_tags.json` wraps entries under `"motions"` (not `"tags"`), with `schema_version` at top level.

---

## 6. Strategic Roadmap Ideas for Kartičky v3.0

Choose and prioritize tracks with the user at the start of v3 (use `/plan` or `/grill-me` to lock scope before coding):

### Track A — Performance, Modularity & UX Polish
- **Split eager vs. lazy data**: Export a tiny `data/index.json` (~250–400 KB: `id`, `display_name`, `overall_rating`, `format_ratings`, `formats`, `wsdc_count`, `eurosdc_count`, `total_ib`, `ib_tier`, `positions_spoken`, `rank_deltas`, `last_active_year`, `last_kp_ws_date`, career counts) for instant boot/search/leaderboard, and load full profiles lazily (or chunked shards) on profile/compare open.
- **Modularize frontend**: Split `app.js` into clean vanilla ES modules (`js/state.js`, `js/leaderboard.js`, `js/profile.js`, `js/compare.js`, `js/charts.js`, `js/modals.js`) with zero build step (GitHub Pages serves native `<script type="module">` directly).
- **Czech / English UI toggle (`CS | EN`)**: Keep English canonical topic keys in JSON while offering localized Czech UI labels & topic names for Czech high school debaters.
- **Deep links & sharing**: Copy-link button on profiles & `#compare=A&B` matchups; improve mobile touch ergonomics on SVG trajectory chart and compare tables.

### Track B — New Analytical Views & Explorer Pages
- **Global Motion Explorer (`#motions`)**: Browse/search/filter all **1,149** motions by topic (13 substantive topics), format (`KP`/`WSDC`/`BP`), year, or **most skewed motions** (`p < 0.05` via $\chi^2$ / Friedman $Q$), showing full-field Prop vs. Opp or OG/OO/CG/CO win rates and infoslides!
- **Tournament & Season Explorer (`#tournaments`)**: Click any tournament name from a profile's Tournament History to open that tournament's full Czech standings, average speaks, motion list, and balance stats.
- **Club / School Analytics (`#clubs`)**: Aggregate Greybox club/school affiliations (`club_or_team` is already serialized in Archive v2!) into club power rankings, active rosters, and historical alumni trees.
- **Speaker Role / Position Splits**: Analyze performance by speaking slot (`1st` vs `2nd` vs `3rd` vs `Reply`, or `OG`/`OO`/`CG`/`CO` in BP) — `position` is already captured in Archive v2 `SpeechRecord`!
- **Rating Explainer / Breakdown Drawer**: Interactive breakdown showing how a debater's `overall_rating` is composed (base `74` + recency-weighted z-score + versatility bonus + championship stars − inactivity decay).
- **Consistency Leaderboards / Badges**: Optional filter or secondary sort on the leaderboard / Explorer (e.g., "Most consistent all-rounders" or "Steadiest speakers" with min-sample gates).

### Track C — Data Expansion, Privacy & CI Hardening
- **Privacy upgrade**: Replace public `krystofolsa@gmail.com` with a `buzernat.cz` forwarding alias or prefilled GitHub Issue form for `"Missing a tab?"` and `"Request Profile Removal"`.
- **Tabbycat backlog triage**: Review `scraper/tabbycat_inbox.csv` and `scraper/review_queue.csv` to onboard remaining public WSDC/BP/EUDC/Worlds tabs with Czech speakers.
- **Adjudicator / Judge stats (optional opt-in scope)**: Explore whether Greybox judge records (debates judged, panels chaired) belong as a separate tab without mixing into speaker ratings.
- **CI frontend checks**: Add a lightweight Node `node --check` / headless Playwright smoke test job to CI catching JS syntax errors, broken DOM bindings, or uncaught console errors before Pages deploy.

---

## 7. Ready-to-Paste Starter Prompt for v3 Session

```text
We are starting Kartičky v3.0 in `c:\Users\tofif\Documents\brolsan`.

First read `GEMINI.md` and `docs/V3_HANDOFF.md`, then check `git status`, `git branch -vv`, and run `.\.venv\Scripts\pytest.exe scraper\tests -q` to verify our baseline.

Remember all guardrails: never touch `CNAME`, never commit `.env`, keep FIFA shield & ratings pure speaker-point z-scores, keep the matte dark zero-glow design system, and always invoke `.venv\Scripts\python.exe` / `.venv\Scripts\pytest.exe`.

Once verified, let's plan the v3.0 branch (`v3`) and pick which tracks from `docs/V3_HANDOFF.md` to build first.
```
