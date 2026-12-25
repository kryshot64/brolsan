# Kartičky — v3.0 Master Handoff & Architecture Dossier

> **Purpose**: Single comprehensive starting document for beginning **Kartičky v3.0** in a fresh session. Every path, commit SHA, schema, formula, constant, file size, and test count below is **disk-verified** as of **2026-12-25** (post-methodology-audit hardening, Step 0 repo hygiene complete).

---

## 1. Executive Snapshot & Git / Release State

| Item | Verified Value |
|---|---|
| **Workspace** | `c:\Users\tofif\Documents\brolsan` (Windows; PowerShell 5.1) |
| **Python environment** | `.\.venv\Scripts\python.exe` / `.\.venv\Scripts\pytest.exe` (never invoke bare `python`) |
| **Branch & HEAD** | `main` @ `32ffdcd` (`Merge pull request #2 from kryshot64/v3-audit-fixes`); `v3-audit-fixes` @ `6cdd41d` (`Fix 7 statistical bugs from methodology audit while preserving intentional design`) |
| **Unit tests** | `.\.venv\Scripts\pytest.exe scraper\tests -q` → **151 passed** (`~1.2s`) across 7 test modules |
| **Dataset scale** | **1,812** exported Greybox debaters · **268** tournaments (**216** Greybox + **52** Tabbycat/manual) · **34,013** speeches (**33,957/33,957** linked speeches tagged) · **1,149** cached motions (**0** `"Other"`, **100%** Pydantic-validated) |
| **Static runtime payload** | `data/debaters.json` (`5.40 MB`) + lazy-loaded `data/speeches.json` (`3.48 MB`) + `data/motion_tags.json` (`712.8 KB`) + `app.js` (`197.9 KB`) + `styles.css` (`80.6 KB`) + `card_canvas.js` (`35.7 KB`) + `index.html` (`24.8 KB`) |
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
   - **"Request Profile Removal" must remain strictly on a private email channel** (`SITE_CONFIG.removalEmail` in `app.js`, optionally swappable later to a private `buzernat.cz` forwarding alias) — NEVER route profile removal requests to a public GitHub Issue form.

---

## 2. Complete Repository Map

### A. Public Static Frontend (Staged to GitHub Pages via `scraper/stage_pages.py`)
Only files in `REQUIRED_FILES` + `OPTIONAL_FILES` (`ico.ico`) + `OPTIONAL_DIRS` (`assets/`) are published to GitHub Pages (`scraper/`, `.github/`, `.env`, `GEMINI.md`, `motion_tag_overrides.json`, `motion_tagger_prompt.md`, and `archive_snapshot.json.gz` are strictly excluded; v3 Fantasy will add `fantasy.html` and `fantasy/` explicitly to `stage_pages.py` and `pages-deploy.yml`):

- **`CNAME`** (`11 B`): Custom domain record — **NEVER MODIFY**.
- **`index.html`** (`24.8 KB`): Single-page shell with identity onboarding gate, 3D pack reveal stage, search + format filter bar (`ALL`/`KP`/`WSDC`/`BP`), discovery view (`#personal-hero` + `#leaderboard-section` with Active/Legacy dot toggle + `"Last updated"`), search results view, `#profile-view`, `#compare-view`, `#methodology-modal`, `#missing-tab-modal`, `#download-modal` (2-step portrait upload + canvas PNG export). Asset version: `?v=13`.
- **`styles.css`** (`80.6 KB`): Complete design system, matte dark palette, Swiss almanac tables, FIFA crest SVG + IB glow/Ruby ring animations, 3D pack reveal, topic drill-down accordions, Synergies/Rivals tabs, SVG trajectory chart, soccer-style compare scoreboard, responsive breakpoints (`860px`, `640px`, `480px`).
- **`app.js`** (`197.9 KB`, ~5,120 lines): Monolithic IIFE client app:
  - Centralized `CONTACT_EMAIL` (`"krystofolsa@gmail.com"` — candidate to swap to a private `buzernat.cz` forwarding alias).
  - Onboarding gate (requires ≥2 name tokens before showing redacted `??` matches so ratings aren't leaked pre-reveal) + FLIP 3D pack reveal animation.
  - Czech diacritics + non-decomposing Latin (`đ/ł/ø/ß/æ/œ`) search normalization (`normalizeSearch`).
  - Leaderboard (`renderLeaderboard`): excludes Bronze crests (`< 75`), Active default = KP or WSDC tournament within past 365 days of `generated_at`, infinite scroll + `"Show 25 more"`, 8-view weekly rank delta pills (`▲N` / `▼N` / `NEW`).
  - Lazy loader (`ensureMotionDetailsLoaded`) fetching `data/speeches.json` + `data/motion_tags.json` on profile/compare open.
  - Full profile (`renderProfile`): FIFA shield, identity KPIs (`Tournaments`, `Speeches`, `WSDC replies`, positions), Format splits table, **Topic suits** (clickable jump-to-topic badges + **Topic consistency** footer), **Topic breakdown** (diverging bars + clickable motion drill-down drawers with collapsed WSDC sub+reply cards, infoslides, balance pills, `Speaks Δ` / `Win Δ` / `Combined Δ`), **Synergies & Rivals** (`Teammates | Rivals` tabs, clicking any peer opens Head-to-Head Compare directly, format-adjusted directional `z_lift`, pairwise BP Rival W/L, `Low sample` suppression below `n = 5`), **Career trajectory** (inline SVG plotting exact cumulative `rating_after` + Silver `75`/Gold `85` hairlines + peak callout + clamped tooltips + **Result consistency** footer), **Collapsible Tournament history** (collapsed by default; `Avg`, `Cons.`, `Rank`, `Rating`; expandable per-tournament debate cards matching weekend Fri/Sat/Sun rounds via ±1 year check).
  - **Head-to-Head Compare (`#compare=<slugA>&<slugB>`)**: Debater A/B mini cards + quick-pick picker from teammates & rivals, Swap A↔B button, soccer-style top scoreboard, Ratings & career splits table (including `Topic consistency` and `Result consistency`), monotonically sorted **Topics comparison** diverging edge chart, and client-side deduplicated Direct Shared-Room History (Opponents + Teammates).
  - Read-only `?demo=showcase` mode rendering 7 mock crests covering all IB border tiers & Ruby rings.
- **`card_canvas.js`** (`35.7 KB`): High-DPI HTML5 Canvas (`856×1240`) PNG card generator (`window.FifaCardRenderer`) with optional local portrait upload, zoom/offset sliders, monogram fallback, IB border/Ruby rings, and championship stars.
- **`data/debaters.json`** (`5,661,948 B / 5.40 MB`): Primary eagerly loaded dataset (minified JSON).
- **`data/speeches.json`** (`3,644,002 B / 3.48 MB`): Lazy-loaded compact speech store with integer lookup tables & global `motion_balance`.
- **`data/motion_tags.json`** (`729,947 B / 712.8 KB`): Flat `{motion_hash: {...}}` SHA-256 cached map of motion texts, infoslides, and validated topic tags.

### B. Offline Python Pipeline (`scraper/`)
- **`scraper/run.py`**: Main CLI entrypoint supporting full scrape, `--incremental` (stateless CI), `--rebuild-from-archive` (0-HTTP offline rebuild), `--skip-tagging`, `--force-retag`, `--retag-sample N`, `--export-untagged`, `--import-tags`, `--build-archive`, `--dry-run`, `--allow-shrink`, `--summary-json`, `--purge-archive-speaker`.
- **`scraper/scoring.py`**: All mathematical scoring — per-tournament z-scores (separate KP/BP vs WSDC substantive vs WSDC reply), full-field `round_z` with outround guard, LOO motion balance (KP/WSDC exact binomial + $\chi^2$, BP Friedman $Q$ display + exact per-seat 1-df LOO), FIFA ratings + decoupled recency/shrinkage + versatility + stars + GOAT inactivity guard, topic-balanced convex topic suits (`±0.06`), REML **Topic consistency**, and format/panel-normalized **Result consistency**.
- **`scraper/merge.py`**: Cross-source entity resolution, ±4-year & duplicate-name collision guard, `name_disambiguation` pins, manual special events, Synergies & Rivals (including pairwise BP opponent W/L), exact chronological cumulative `rating_after`, Europe/Prague Wednesday-anchored 8-view `rank_deltas`, `greybox_only` + `opt_out.txt` filtering, compact `speeches.json` builder, and `unmatched.log` writer.
- **`scraper/archive.py`**: Archive v2 (`schema_version: 2`) deterministic gzip (`mtime=0`, `filename=""`, `sort_keys=True`, `1.21 MB`) serializer/deserializer, GDPR `clovek_id`-only peer resolution, `purge_speaker_from_archive()`, and circuit-breaker validators (`validate_and_commit_output`, `validate_and_commit_speeches`).
- **`scraper/tagger.py`**: `google-genai` Interactions API batch tagger (`gemini-3.8-flash`, `thinking_level=medium`, batch size `12`, `6.5s` pacing, `1500`-char infoslide prompt truncation), runtime prompt loading from `scraper/motion_tagger_prompt.md`, validated manual pins in `scraper/motion_tag_overrides.json`, resumable atomic per-batch `--force-retag` keyed by `(model, thinking_level, prompt_hash)`, and `--retag-sample N` dry-run diffing.
- **`scraper/greybox.py`** & **`scraper/tabbycat.py`**: Polite sequential scrapers (`robots.txt` aware, backoff on 429/5xx, 5–15s delay on Greybox, local cache in `scraper/.cache/`), extracting speaker tabs, per-round speeches, motions, infoslides, room IDs, sides, W/L/BP points, and teammates/opponents.
- **`scraper/add_tab.py`** & **`scraper/probe.py`**: One-command Tabbycat onboarding CLI with strict public-HTTPS SSRF guard (blocks non-HTTPS, localhost, private/loopback/link-local IPs & DNS targets, shell metacharacters), format/year/title autodetection, 0-HTTP Archive v2 Greybox roster matching, collision surfacing, and safe `sources.json` insertion.
- **`scraper/models.py`**, **`scraper/motions.py`**, **`scraper/normalize.py`**, **`scraper/http_client.py`**, **`scraper/stage_pages.py`**: Dataclasses, SHA-256 motion hashing, Czech diacritic normalization & placeholder filtering, cached HTTP client, and GitHub Pages staging hygiene script.
- **Config / Operational Files**:
  - `scraper/sources.json`: Greybox config, 52 Tabbycat/manual tournament entries, `name_disambiguation` pins, `manual_special_events`.
  - `scraper/motion_tagger_prompt.md`: Externalized LLM system prompt (includes disambiguation rules, `"Other"` → `Philosophy & Religion` rule for fictional/thought-experiment/meta motions, and few-shot examples).
  - `scraper/motion_tag_overrides.json`: Validated manual tag pins (currently `{}`; takes precedence over LLM & `--force-retag`; excluded from public Pages).
  - `scraper/opt_out.txt` (primary) & `scraper/opt_out.json` (legacy fallback still referenced in `merge.py`, `run.py`, and tests).
  - `scraper/unmatched.log`: Entity-resolution & unlinked-motion audit log (currently 8 warnings, 0 collisions).
  - `scraper/tabbycat_inbox.csv`, `scraper/review_queue.csv`, `scraper/probe_cache.json`, `scraper/skipped_sources.log`: Historical discovery/triage artifacts from v1/v2 tab hunting.

### C. Tests & CI Workflows
- **Tests (`scraper/tests/`, 151 passed)**:
  - `test_scoring.py` (z-scores, WSDC reply scale, decoupled recency/shrinkage, FIFA ratings, versatility/stars/GOAT, round_z + outround guard, motion balance $\chi^2$/Friedman $Q$/per-seat 1-df BP LOO, topic-balanced convex topic suits + zero win-var fallback, `±0.06` threshold, cumulative `rating_after`, REML Topic Consistency, format/panel-normalized Result Consistency + 3-day weekend regression, opt-out, collision guard, `greybox_only`).
  - `test_tagger.py` (14-topic Pydantic validation, forbidden mechanic & deprecated label rejection, `secondary != primary`, external prompt loading, `thinking_level` only, infoslide truncation, overrides precedence, inter-batch pacing, `--retag-sample`, resumable `--force-retag`, `stage_pages` hygiene).
  - `test_incremental_archive.py` (Archive v2 determinism, season rollover IB safety, WSDC star preservation, circuit breaker, `--dry-run` side-effect safety, GDPR purge, Wednesday weekly rank rollover & quiet-Wednesday guard, format-adjusted synergies `z_lift`, `speeches.json` validation).
  - `test_add_tab.py` (SSRF guard, autodetection, collision detection, duplicate URL handling, local CSV, GitHub Actions YAML structural validation).
  - `test_parsers.py`, `test_probe.py`, `test_normalize.py`.
- **GitHub Actions (`.github/workflows/`)**:
  - `pages-deploy.yml`: Push to `main` (filtered to public runtime paths including `data/speeches.json`) → `stage_pages.py` → deploy Pages.
  - `weekly-update.yml`: Wednesday `05:17 Europe/Prague` cron + manual dispatch, `concurrency: {group: update-data, cancel-in-progress: false, queue: max}`, runs `pytest`, `--incremental --greybox-motions-only`, verifies `CNAME` & all 3 JSON files, strict 4-file staged allowlist, deploys Pages.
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

### B. `data/speeches.json` & `data/motion_tags.json` Schemas
- **`data/speeches.json`**:
  ```json
  {
    "schema_version": 1,
    "generated_at": "2026-12-24T22:55:00Z",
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
- **`data/motion_tags.json`**: **Flat** top-level dictionary `{ "<sha256_hash>": { "motion_hash", "motion_text", "infoslide", "primary_topic", "secondary_topic", "confidence", "model", "thinking_level", "prompt_hash", "tagged_at" }, ... }` (1,149 keys; no `"motions"` or `"schema_version"` wrapper).

### C. Key Formulas & Calibrated Constants (`scraper/scoring.py`)
- **FIFA Ratings (strictly invariant to W/L, motion balance & consistency)**:
  - Per-tournament z-scores on full field (`WSDC_REPLY_WEIGHT = 0.5`; KP/BP 50–100, WSDC sub 60–80, WSDC reply 30–40 never mixed).
  - Per-format recency decay: `max(0.15, 0.60^age)` relative to the speaker's latest active year in that format, decoupled from undecayed sample-size shrinkage (`raw_weight_sum / (raw_weight_sum + 5.0)`) so returning after a hiatus cannot cause reverse-monotonicity.
  - Championship weighting & prestige: WSDC `5.0× / +1.10σ`, EuroSDC `3.0× / +0.65σ`.
  - Mapping: `max(40, round(74 + 13 * shrunk_z + versatility_bonus + star_bonus - inactivity_penalty))` (no 99 cap).
  - Versatility bonus: up to `+2.5` (2 formats) / `+5.5` (3 formats), ramping linearly to 10 speeches per extra format.
  - Stars: `+3.0 * wsdc_count` (gold, overrides EuroSDC) or `+1.5` (silver, EuroSDC).
  - Inactivity penalty: `min(16.0, 3.5*x + 0.25*x^2)` for non-WSDC-starred speakers (`grace = 0`); **0 for WSDC gold-starred speakers (GOAT mechanic)**.
  - IB tiers (half-open): `< 25` white, `[25, 50)` bronze, `[50, 100)` silver, `[100, 250)` gold, `>= 250` ruby (`[250, 500)` 1 ring, `[500, 1000)` 2 rings, `>= 1000` 3 rings).
- **Full-Field `round_z` & Motion Balance**:
  - `MIN_ROUND_SPEECHES = 6`; explicit outround labels (`_OUTROUND_LABEL_RE`) or partial-field buckets (`< 50%` when max bucket `>= 12`) fall back to `speech_z`.
  - KP/WSDC (`df=1`): exact binomial `p` for `N <= 30`, Pearson $\chi^2$ shrunk at `CHI2_CRIT_DF1 = 3.841`, LOO guard `N' < 6` → `0.50`.
  - BP: Friedman `Q` (per-seat counts) + $\chi^2_3$ `p` for global display; per-seat 1-df `compute_bp_seat_chi2` (`BP_SEAT_NULL_VAR = 1.25`) shrunk at `CHI2_CRIT_DF1 = 3.841` for `expected_seats` and LOO (`N' < 6` or `c' < 6` → `0.50`).
- **Topic Suits**:
  - Same-round WSDC sub+reply collapsed via `(1.0*z_sub + 0.5*z_rep)/1.5`.
  - Topic-balanced tournament macro-mean for `S_r` and `W_r` (single-topic tournaments fall back to career mean); `M_r = 0.65 * S_r + 0.35 * W_r` (`WIN_SURPRISE_STD_2TEAM = 0.50`, `WIN_SURPRISE_STD_BP = 0.373`; falls back to `1.0 * S_r` when side/result missing or tournament win-surprise variance is zero).
  - Weight `1.0` primary / `0.5` secondary; shrinkage `eff_w / (eff_w + 3.0)`.
  - Eligibility: `topic != "Other"`, `speeches_count >= 3`, `effective_weight >= 2.0`, **`|adjusted_delta| > 0.06`** (top 2 strong, bottom 2 weak). Currently **984 / 1,812** debaters have suits.
- **Topic Consistency (`40–99`, excluded from shield)**:
  - Exact Empirical-Bayes **REML** marginal-likelihood posterior over true between-topic SD `tau` on **unshrunk** `delta_vs_own_baseline` across `>= 3` qualifying non-`"Other"` topics, using speaker's shrunk within-topic variance (`prior_var = 0.3389`, `prior_df = 15`), log-normal prior `prior_std = 0.088`, `prior_log_sd = 0.65`, mapped via `clamp(40, 99, round(75.0 - 38.0 * ln(max(0.015, shrunk_std) / 0.088)))`. Currently **718 / 1,812** populated.
- **Result Consistency (`40–99`, excluded from shield)**:
  - Groups collapsed round observations by **`(tournament_name, format)`** (keeps multi-day weekend tournaments intact).
  - Normalizes each tournament's unbiased sample variance (`ddof=1`) against empirical format/panel-regime baselines (`KP: 0.747`, `BP: 0.686`, `WSDC: 0.610`, collapsed WSDC sub+reply: `0.520` onto canonical `0.69`). Per-tournament score shrinks with `TOURN_CONSISTENCY_PRIOR_DF = 1.5` (**8,365 / 8,920** tournament entries populated).
  - Overall debater `result_consistency` (requires `>= 2` multi-round tournaments or `total_df >= 4`): pools normalized `var_t` weighted by `df * compute_recency_multiplier(yr, max_year)` (`0.60/yr`, floor `0.15`), shrunk with **undecayed `total_df`** (`prior_df = 5.0`) toward `prior_std = 0.69`, mapped via `clamp(40, 99, round(74.0 - 54.0 * ln(max(0.10, shrunk_std) / 0.69)))`. Currently **1,234 / 1,812** populated.
- **Synergies & Rivals**:
  - Pairwise BP head-to-head Rival W/L (`rA > rB`), consistent W-L `win_rate`, format-adjusted `z_lift` suppressed below `rounds = 5`.

---

## 4. Operational Runbook (Windows PowerShell)

```powershell
# 1. Run full test suite (verify 151+ passed)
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
2. **`compute_motion_hash()` whitespace-newline quirk (`scraper/motions.py`)**:
   - `clean_motion_display_text()` collapses horizontal spaces per line and collapses `\n{2,}` to `\n`, **preserving single `\n` line breaks inside infoslides**. As a result, identical motions whose infoslides differ only in line wrapping can produce distinct SHA-256 hashes.
   - **Rule**: Do **not** casually alter `compute_motion_hash()` — fixing this requires a dedicated, coordinated key migration across both `scraper/archive_snapshot.json.gz` and `data/motion_tags.json` (plus `scraper/motion_tag_overrides.json`).
3. **`data/motion_tags.json` top-level schema**:
   - On disk, `data/motion_tags.json` is a **flat** `{motion_hash: {...}}` JSON object (`1,149` SHA-256 keys at root — NOT wrapped in `"motions"` or `"schema_version"`). Frontend (`app.js`) and CI (`weekly-update.yml`) defensively support both flat and wrapped shapes via `m.motions || m` / `m.get("motions", m)`.
4. **Payload & JS isolation**:
   - `data/debaters.json` is **`5.40 MB`** uncompressed and `app.js` is **`197.9 KB`** (~5,120 lines) in a single IIFE. In v3.0, keep Fantasy Debate cleanly decoupled (`fantasy.html` + `fantasy/*.js` ES modules) so `index.html` and `app.js` remain untouched and risk-free.
5. **Housekeeping status**:
   - `CHI2_CRIT_DF3`, root `.gitignore.txt`, and `scraper/requirements.txt` have been removed (Step 0).
   - `scraper/opt_out.json` is retained as a legacy fallback still referenced by `scraper/merge.py`, `scraper/run.py`, and tests.
   - `app.js` still queries two removed DOM IDs (`brand-home`, `dataset-meta` — safely null-guarded).
   - `CONTACT_EMAIL` in `app.js` is `"krystofolsa@gmail.com"` (optional swap to a private `buzernat.cz` forwarding alias; `"Request Profile Removal"` must stay strictly email-only for GDPR).

---

## 6. Kartičky v3.0 Roadmap — Friends-League Fantasy Debate Platform

### Primary v3.0 Direction (Agreed Scope)
Build a **friends-league Fantasy Debate platform** on top of Kartičky's existing static GitHub Pages + offline Python scraper infrastructure, while keeping the core v2.0 scouting app (`index.html`, `app.js`, `styles.css`, `card_canvas.js`) **untouched**:

- **Decoupled Frontend (`fantasy.html` + `fantasy/*.js`)**:
  - Native vanilla ES modules (`<script type="module">`, zero build step) sharing Kartičky's matte dark design system (`#0C0F14` / `#13171F`, `1px` hairlines, Czech triad accents, zero glow on data panels).
  - Add `fantasy.html` and `fantasy/**` to `scraper/stage_pages.py` and `.github/workflows/pages-deploy.yml` when ready to ship.
- **Backend — Firebase Spark (Free Tier)**:
  - **Authentication**: Firebase Google Sign-In.
  - **Firestore Data Model**:
    - `events/{eventId}` — scheduled tournament / split definitions, roster lock deadlines, scoring rules, and status.
    - `managers/{uid}` — authenticated user display profile and joined league references.
    - `leagues/{inviteCode}` — private friends leagues (invite-code join, league settings, member roster).
    - `entries/{eventId}_{uid}` — per-event user lineup picks (roster lock enforced via Firestore Security Rules against `events/{eventId}` deadline).
    - `compiled/{splitId}` — single auth-gated compiled leaderboard/scoring document written offline by a Python GitHub Actions job (minimizing Firestore client read quota on Spark!).
- **Offline Scoring & Sync (Python + GitHub Actions)**:
  - Python job computes Fantasy points directly from Kartičky's scraped tournament/speech outputs and publishes the compiled split snapshot (`compiled/{splitId}`) to Firestore via Firebase Admin credentials stored in GitHub Secrets.

### Optional / Post-Fantasy Backlog (Explicitly Deferred — Do Not Mix Into Initial v3.0 Build)
The following core-site analytics & refactor ideas are documented strictly as optional post-Fantasy work so future sessions never confuse them with the v3.0 Fantasy spec:
- **Core-site performance & modularization**: split `data/debaters.json` into lightweight eager `data/index.json` + lazy full profiles; refactor `app.js` into ES modules; Czech/English UI toggle (`CS | EN`); deep-link copy buttons; delete null-guarded `brand-home`/`dataset-meta` refs.
- **New analytics explorers**: Global Motion Explorer (`#motions` with skew filter), Tournament & Season Explorer (`#tournaments`), Club/School Analytics (`#clubs` via `club_or_team`), Speaker Position Splits (`1st`/`2nd`/`3rd`/`Reply` & BP seats), Rating Breakdown Explainer drawer, Consistency leaderboards.
- **Ops & data expansion**: swap `CONTACT_EMAIL` to a private `buzernat.cz` forwarding alias (never public issues for profile removal); triage `scraper/tabbycat_inbox.csv` & `review_queue.csv`; optional judge stats tab; headless Playwright CI smoke test; coordinated `compute_motion_hash()` newline migration.

---

## 7. Ready-to-Paste Starter Prompt for v3 Session

```text
We are starting Kartičky v3.0 (Friends-League Fantasy Debate) in `c:\Users\tofif\Documents\brolsan`.

First read `GEMINI.md` and `docs/V3_HANDOFF.md`, then check `git status`, `git branch -vv`, and run `.\.venv\Scripts\pytest.exe scraper\tests -q` to verify our baseline (151 passed).

Remember all guardrails: never touch `CNAME`, never commit `.env` or Firebase Admin service-account keys, keep `index.html` and `app.js` untouched for the decoupled `fantasy.html` + `fantasy/*.js` build, keep FIFA shield & ratings pure speaker-point z-scores, keep Profile Removal strictly on private email, and always invoke `.\.venv\Scripts\python.exe` / `.\.venv\Scripts\pytest.exe`.

Let's plan Phase 1 of the Fantasy Debate platform (Firebase Spark schema, Firestore security rules, `events`/`managers`/`leagues`/`entries`/`compiled` contract, and `fantasy.html` scaffold).
```
