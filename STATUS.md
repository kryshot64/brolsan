# Kartičky — Project Status (v1.0 / Phase 3 Complete)

## 1. Repo Layout & Frontend Snapshot
- **Static runtime files** (zero-build vanilla HTML/CSS/JS for GitHub Pages; **never touch root `CNAME`**): `index.html`, `styles.css`, `app.js`, `card_canvas.js`, `ico.ico` (bold silver U-shield with 3rd-speaker triad border), `CNAME`, `data/debaters.json`, `data/motion_tags.json`.
- **Design system**: Classic matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` off-white text, `1px` hairlines), Helvetica Neue + `IBM Plex Mono` (`tabular-nums`) + `Outfit` (crests) + `Inter` (list names). Flat `2px` segmented header rule & topic bars use the Czech debate triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
- **Glow quarantine**: Only IB crest borders and championship stars glow (plus momentary 3D pack reveal). Ruby's large neon bloom renders behind the opaque shield face so Gold faces stay pure gold.
- **Crests, IB tiers & stars**:
  - Rounded-top, U-bottom crest with speaker-role border splits (`1st` continuous, `2nd` halves, `3rd` thirds) and 4 format ratings (`KP`/`BP` row 1, `WS`/`RP` row 2; `??` if unspoken).
  - Career Czech IB border tiers: `white` (`null`/`<25`, rendered matte black `#090c12`), `bronze` (`25–<50`), `silver` (`50–<100`), `gold` (`100–<250`, glowing), `ruby` (`>=250`, equal-width thick neon tubes layered behind stars: 1 ring `250–<500`, 2 rings `500–<1000`, 3 rings `>=1000`).
  - Stars: `wsdc_count >= 1` renders `wsdc_count` gold stars (overrides EuroSDC); else `eurosdc_count >= 1` renders 1 silver star.
- **UX & query flags**: Opening surname-gated Identity Gate (`>= 2` tokens, redacted `??`) → 3D pack reveal replacing Featured; **Top rated** uses 1-ring U-shaped mini-shields with borderless `● Show legacy debaters` toggle (OFF by default, hides debaters without KP/WSDC in past year) and infinite scroll (excludes Bronze `<75`); client-side PNG **Download card** (`<canvas>`, up to `1152×1452`). Flags: `?demo=showcase` (7-card tier/ring/star view, bypasses gate) and `#debater=<slug>`.

## 2. Disk-Verified Dataset Stats
- **`data/debaters.json`**: **1,812** exported Greybox debaters across **268** tournaments (216 Greybox KP `2010/2011–2026/2027` + 52 Tabbycat/manual WSDC/BP; + 2 star-only `manual_special_events` WSDC 2021/2022) — **3,927,910 B (3.75 MB)**.
- **Stars & IB**: **29** WSDC gold stars across **18** debaters; **5** displayed EuroSDC silver stars (EuroSDC-only); **1,812 / 1,812** non-null `total_ib` (Ruby rings: `22` 1-ring, `4` 2-ring, `1` 3-ring).
- **`data/motion_tags.json`**: **1,149** SHA-256 cached motions (14-topic enum) — **655,339 B (640.0 KB)**.
- **`scraper/archive_snapshot.json.gz`**: **817,584 B (798.4 KB)**.
- **Debater object keys (16)**: `id`, `display_name`, `overall_rating`, `format_ratings`, `formats`, `last_active_year`, `wsdc_count`, `eurosdc_count`, `total_ib`, `ib_tier`, `stats`, `positions_spoken`, `topic_stats`, `strong_suits`, `weak_suits`, `recent_tournaments`.

## 3. Pipeline & CI Architecture
- **Incremental scraper** (`scraper/run.py --incremental`, `scraper/archive.py`, `scraper/probe.py`, `scraper/tabbycat.py`, `scraper/greybox.py`, `scraper/scoring.py`, `scraper/merge.py`, `scraper/tagger.py`):
  - Loads historical Greybox tournaments, `greybox_ib_by_season`, and archived Tabbycat/manual tabs from `scraper/archive_snapshot.json.gz`.
  - Refreshes only the active Greybox season + active-season IB (`>= 5.0s` delay) and unarchived or `refresh_weekly: true` Tabbycat tabs (falling back to archived copy on HTTP/timeout failure). Tabbycat parser supports both v3 (`vue-tables-data`) and v2 (`window.vueData.tablesData`, e.g. `tab.debates.fi`).
  - Overlays `special_event` live from `scraper/sources.json`, computes full-field tournament z-scores (per-format recency decay `0.60/yr`, WSDC/EuroSDC boosts, smooth versatility bonus, WSDC-only GOAT immunity), then applies `greybox_only` export and ±4-year + duplicate-name collision guard (`name_disambiguation` overrides in `sources.json`).
  - Tags untagged motions via `gemini-3.5-flash-lite` (`GEMINI_API_KEY` env/`.env`; blank/missing key or HTTP `429` skips cleanly without losing cached tags).
  - **Circuit breaker**: aborts write/commit if `total_debaters` drops `>10%` or `0`, or if `total_wsdc_stars`, displayed `total_eurosdc_stars`, or `ib_non_null` drops, or if `CNAME` changed (override with `--allow-shrink`; `--dry-run` writes nothing).
- **Pages staging & GitHub Actions**:
  - `scraper/stage_pages.py` copies only public frontend assets + `data/*.json` + `ico.ico` + `CNAME` into `_site/` and fails loudly on missing required assets or forbidden paths (`scraper/`, `.github/`, `.env`, `GEMINI.md`).
  - `.github/workflows/weekly-update.yml`: weekly cron (`'17 5 * * 1'`, `Europe/Prague`) + `workflow_dispatch` (`dry_run` default `true`, `allow_shrink` default `false`). Jobs: `update_data` (Python 3.14, pytest, `--incremental`, verifies staged diff is only the 3 expected outputs, pushes & emits `commit_sha` + `data_changed`) → `build_and_upload_pages` (checks out `commit_sha`, runs `stage_pages.py`) → `deploy_pages`.
  - `.github/workflows/pages-deploy.yml`: deploys on `push` to `main` for frontend/data path changes. Both workflows share job-level `concurrency: github-pages-deploy` (`cancel-in-progress: false`).

## 4. Key Decisions & Operational Caveats
- **Why `scraper/manual_tabs/` stays gitignored**: holds third-party spreadsheets (`WSDC 2023/2024/2025`, `AMČSR 2026`) that shouldn't be published; running `--incremental` locally once bakes parsed scores/motions into `scraper/archive_snapshot.json.gz` so stateless CI preserves them.
- **Why gzip uses `mtime=0`, `filename=""`, `sort_keys=True`**: keeps `archive_snapshot.json.gz` byte-deterministic so unchanged weekly CI runs produce zero diff and no fake commits.
- **GDPR / opt-out**: adding `clovek_id:<id>` or a normalized name to tracked `scraper/opt_out.txt` excludes the profile from `data/debaters.json` on every run; to permanently scrub a record from the archive, run `.\.venv\Scripts\python.exe -m scraper.run --purge-archive-speaker <target>`.
- **Known edge cases & v2.0 candidates**:
  1. **Topic suits baseline bias**: current `adjusted_delta` uses global `speaker_overall_z`, causing KP-vs-international Simpson's paradox for multi-format debaters; v2.0 candidate is switching to within-tournament delta (`speech_z - speaker_tournament_avg_z`).
  2. **Open AMČSR 2026 collision**: `Jakub Šmejkal` matched 2 Greybox profiles (`gb:4093`, `gb:4361`) and was skipped pending `name_disambiguation`.
  3. **Deferred tabs**: 14 single-match tabs in gitignored `scraper/review_queue.csv` and skipped `debate.si` tabs.
  4. **Cron & GitHub setup**: cron is still Monday (`17 5 * * 1`, candidate change to Wed/Thu for Greybox drops); GitHub auto-disables scheduled workflows after **60 days** of repo inactivity; after first push, configure Pages source = **GitHub Actions** and add `GEMINI_API_KEY` repo secret.

## 5. Verification
- Always use `.venv` on Windows (`.\.venv\Scripts\python.exe`, `.\.venv\Scripts\pytest.exe`):
  ```powershell
  .\.venv\Scripts\pytest.exe scraper\tests -q
  ```
- **Current status**: `92 passed` (0.70s), `CNAME` untouched.
