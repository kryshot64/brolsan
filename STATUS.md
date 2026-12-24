# Kartičky — Project Status (v2.0 Phases A, B & C Complete on `v2`)

## 1. Repo Layout & Frontend Snapshot (v1.0 Runtime Untouched Through Phase C)
- **Static runtime files** (zero-build vanilla HTML/CSS/JS for GitHub Pages; **never touch root `CNAME`**): `index.html`, `styles.css`, `app.js`, `card_canvas.js`, `ico.ico`, `CNAME`, `data/debaters.json`, `data/motion_tags.json`, `data/speeches.json`.
- **Design system**: Classic matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` off-white text, `1px` hairlines), Helvetica Neue + `IBM Plex Mono` (`tabular-nums`) + `Outfit` (crests) + `Inter` (list names); Czech triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
- **Glow quarantine**: Only IB crest borders and championship stars glow (plus momentary 3D pack reveal); Ruby's bloom renders behind the opaque shield face.
- **Crests, IB tiers & stars**: Rounded-top U-bottom crest with speaker-role splits (`1st`/`2nd`/`3rd`), 4 format ratings (`KP`/`BP`, `WS`/`RP`; `??` if unspoken), IB border tiers (`white <25`, `bronze 25–<50`, `silver 50–<100`, `gold 100–<250`, `ruby >=250` with 1/2/3 rings), and stars (`wsdc_count >= 1` gold overrides EuroSDC; else `eurosdc_count >= 1` renders 1 silver).

## 2. Disk-Verified Dataset & Archive v2 State (`v2` Branch — Phase B Complete)
- **`data/debaters.json`**: **1,812** exported Greybox debaters across **268** tournaments (**4,932,101 B / 4.70 MB**; **0 rating diffs** on `overall_rating`, `format_ratings`, stars, and IB vs. v1.0).
  - Enriched per debater with v2.0 convex-blend `topic_stats` / `strong_suits` / `weak_suits` (**633** with suits), `synergies` (**1,447** with top-5 `n >= 3` teammates), `rivals` (**425** with top-5 `n >= 3` opponents), and compact 8-view `rank_deltas` (`a_ALL`, `a_KP`, `a_WSDC`, `a_BP`, `l_ALL`, `l_KP`, `l_WSDC`, `l_BP`).
- **`data/speeches.json`**: **3,643,017 B (3.47 MB)** compact lazy-loaded speech store (**1,812** debaters, **34,013** speech rows, **267** tournaments, **906** unique motions via integer lookup tables, **873** global `motion_balance` entries, **0** untagged motions; respects `greybox_only` and `opt_out.txt`).
- **`data/motion_tags.json`**: **1,149** SHA-256 cached motions (14-topic enum; `1,149/1,149` have `motion_text`, `240` have non-empty `infoslide`) — **655,339 B (640.0 KB)**.
- **`scraper/archive_snapshot.json.gz` (Archive v2)**:
  - **Schema version**: `2` (backward-compatible v1 reader; deterministic gzip `mtime=0`, `filename=""`, `sort_keys=True`; **1,273,744 B / 1.21 MB**).
  - **Full-field `round_z` (`rz`)**: **32,028 / 32,028** Greybox speeches and **1,985 / 1,985** archived Tabbycat speeches populated before `greybox_only` pruning (`MIN_ROUND_SPEECHES = 6` fallback to `speech_z`, separate substantive vs. WSDC reply scales).
  - **Wednesday weekly rank baseline**: `weekly_rank_baseline` anchored to `Europe/Prague` Wednesday `00:00` (initialized for `2026-12-23`), with mid-week accumulation, quiet-Wednesday zero-diff preservation, and `--dry-run` side-effect safety.
  - **GDPR / privacy verified**: `tm` / `op` store canonical Greybox `clovek_id` strings only (**0** raw foreign names); `purge_speaker_from_archive()` scrubs purged IDs from all `tm`/`op` lists.

## 3. Scoring Engine Summary (Phase B)
- **FIFA ratings**: 100% pure speaker-point z-scores (`overall_rating` & `format_ratings` never altered by W/L or motion balance).
- **Motion balance (pure stdlib `math`)**:
  - KP/WSDC (`df=1`): LOO expected side rate (`< 6` remaining rooms → `0.50`), exact two-sided binomial `p` via `math.comb` for `N <= 30` (asymptotic `erfc` for `N > 30`), shrunk at `CHI2_CRIT_DF1 = 3.841`.
  - BP (`df=3`): exact Friedman `Q` on raw points `(3, 2, 1, 0)`, closed-form `chi2_3` `p`, LOO seat rate (`< 6` → `0.50`) shrunk at `CHI2_CRIT_DF3 = 7.815`.
- **Topic suits**: strict convex blend `0.65 * S_r + 0.35 * W_r` (tournament-centered, `0.50` KP/WSDC vs. `0.373` BP win-surprise scaling, standardized `round_z` WSDC sub+reply collapse, `1.0 * S_r` fallback when W/L or side is missing) + Empirical Bayes shrinkage (`eff_w / (eff_w + 3.0)`, `MIN_TOPIC_SPEECHES = 3`, `MIN_TOPIC_EFFECTIVE_WEIGHT = 2.0`, `"Other"` excluded).
- **Synergies & Rivals**: resolved strictly to exported, non-opted-out Greybox `clovek_id`s, deduplicated per `(tournament_name, room_id)`, `rounds >= 3`, top 5 each, `z_lift = None` + `low_sample_lift = True` below `rounds = 5`.

## 4. Admin Tooling & CI Automation (Phase C Complete)
- **`scraper/add_tab.py`**: one-command CLI (`python -m scraper.add_tab <url_or_csv> [--format auto|WSDC|BP] [--wsdc|--eurosdc] [--name ...] [--year ...] [--run] [--yes] [--dry-run] [--force]`).
  - Strict `https://` public-host SSRF guard (rejects non-HTTPS, localhost, private/loopback/link-local IP literals & DNS-resolved non-global targets, shell metacharacters).
  - Deduplicates against `scraper/sources.json`, auto-detects title/year/format via `scraper/probe.py`, cross-matches speakers against Archive v2 Greybox roster (**0 Greybox HTTP requests**), surfaces duplicate-name & ±4-year collisions (interactive local pin prompt; non-interactive log under `--yes`), preserves `sources.json` key order/formatting, zero disk writes on `--dry-run`, optional `--run` incremental refresh.
- **`.github/workflows/weekly-update.yml`**: Wednesday Prague schedule (`17 5 * * 3`, `Europe/Prague`), job-level concurrency `group: update-data` (`cancel-in-progress: false`, `queue: max`), `data/speeches.json` JSON validation + 4-file staged allowlist.
- **`.github/workflows/add-tab.yml`**: manual `workflow_dispatch` (`tab_url`, `format`, `special_event`, `custom_name`, `year`, `dry_run` default `true`), shared `group: update-data` (`cancel-in-progress: false`, `queue: max`), public `https://` URL validation, `pytest`, `add_tab`, `--incremental --greybox-motions-only`, Job Summary, strict 5-file staged allowlist, Pages deploy gated on `dry_run != true`.
- **`.github/workflows/pages-deploy.yml`** & **`scraper/stage_pages.py`**: include `data/speeches.json` in trigger paths and `REQUIRED_FILES`.

## 5. Next Phase & Verification
- **Ready for Phase D (Frontend Analytics & UI)** in a fresh conversation: see `docs/V2_PLAN.md` Phase D (leaderboard movement badges + updated date + "Missing a tab?" modal, clickable topic drill-down lazy-loading `data/speeches.json` + `data/motion_tags.json`, Synergies & Rivals panel, Career Trajectory inline SVG, `#compare=<slugA>&<slugB>` Head-to-Head view, methodology copy update, visual verification).
- **Pre-Phase-D privacy decision**: decide whether to keep or replace `mailto:krystofolsa@gmail.com` in public HTML/JS with a GitHub Issue form or forwarding alias.
- **Verification**:
  ```powershell
  .\.venv\Scripts\pytest.exe scraper\tests -q
  ```
  - **Current status**: **132 passed** (`0.82s`), `git diff -- CNAME` empty (`CNAME` untouched).
