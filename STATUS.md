# Kartičky — Project Status (v2.0 Complete on `v2` — Ready to Ship)

## 1. Repo Layout & Frontend Snapshot (`?v=13`)
- **Static runtime files** (zero-build vanilla HTML/CSS/JS for GitHub Pages; **never touch root `CNAME`**): `index.html`, `styles.css`, `app.js`, `card_canvas.js`, `ico.ico`, `CNAME`, `data/debaters.json`, `data/motion_tags.json`, `data/speeches.json`.
- **Design system**: Classic matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` off-white text, `1px` hairlines), Helvetica Neue + `IBM Plex Mono` (`tabular-nums`) + `Outfit` (crests) + `Inter` (list names); Czech triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
- **Glow quarantine**: Only IB crest borders and championship stars glow (plus momentary 3D pack reveal); Ruby's bloom renders behind the opaque shield face. All v2.0 panels are strictly matte with zero glow and use safe DOM APIs (`textContent`).
- **Crests, IB tiers & stars (untouched)**: Rounded-top U-bottom crest with speaker-role splits (`1st`/`2nd`/`3rd`), 4 format ratings (`KP`/`BP`, `WS`/`RP`; `??` if unspoken — no extra stats on the shield), IB border tiers (`white <25`, `bronze 25–<50`, `silver 50–<100`, `gold 100–<250`, `ruby >=250` with 1/2/3 rings), and stars (`wsdc_count >= 1` gold overrides EuroSDC; else `eurosdc_count >= 1` renders 1 silver).
- **Phase D1 & D2 Frontend**:
  - Leaderboard `"Last updated"` Prague date + tooltip, matte weekly rank delta pills (`▲N` / `▼N` / `NEW`), `"Missing a tab?"` modal (centralized `CONTACT_EMAIL` + 1-click copy), updated `#methodology-modal`.
  - Lazy-loaded `data/speeches.json` + `data/motion_tags.json` powering clickable **Topic Breakdown** drill-down drawers (paired WSDC substantive + reply collapsed into 1 card matching `n`, collapsible infoslides, KP/WSDC χ² & BP Friedman Q balance pills, `Speaks Δ` / `Win Δ` / `Combined Δ`) and jump-to-topic Suit buttons.
  - **Topic consistency** (`40–99`) in the **Topic suits** panel footer; **Result consistency** (`40–99`) in the **Career trajectory** panel footer; per-tournament **`Cons.`** column in **Tournament history** and trajectory tooltips.
  - **Synergies & Rivals** (`Teammates | Rivals`) tabbed panel opening Head-to-Head Compare on click, with format-adjusted `z_lift` and `Low sample` suppression below `n = 5`.
  - **Career trajectory** inline SVG plotting exact cumulative FIFA rating (`rating_after`) with Silver `75` / Gold `85` hairlines, peak callout, thinned X-axis ticks, and clamped tooltips.
  - **Collapsible Tournament history** (collapsed by default) with expandable per-tournament debate cards.
  - **Head-to-Head Compare view (`#compare=<slugA>&<slugB>`)** with soccer-style scoreboard, Ratings & career splits table (including `Topic consistency` and `Result consistency`), monotonically sorted **Topics comparison**, and deduplicated client-side shared-room history (Opponents + Teammates).

## 2. Disk-Verified Dataset & Archive v2 State (`v2` Branch)
- **`data/debaters.json`**: **1,812** exported Greybox debaters across **268** tournaments (**5,653,219 B / 5.39 MB**; **0 rating diffs** on `overall_rating`, `format_ratings`, stars, and IB vs. v1.0).
  - Enriched per debater with v2.0 convex-blend `topic_stats` / `strong_suits` / `weak_suits` (**950** with suits at `±0.06σ`), `topic_consistency` (**718** populated), `result_consistency` (**1,234** populated) + per-tournament `consistency` (**8,365 / 8,920** tournament entries), exact cumulative `rating_after` per tournament, `synergies`, `rivals`, and 8-view `rank_deltas`.
- **`data/speeches.json`**: **3,643,017 B (3.47 MB)** compact lazy-loaded speech store (**1,812** debaters, **34,013** speech rows, **33,957/33,957** linked speeches tagged, **267** tournaments, **906** unique motions, **873** global `motion_balance` entries; respects `greybox_only` and `opt_out.txt`).
- **`data/motion_tags.json`**: **1,149** SHA-256 cached motions (**729,947 B / 712.8 KB**), retagged with `gemini-3.8-flash` (`thinking_level=medium`), externalized prompt in `scraper/motion_tagger_prompt.md`, validated manual pins in `scraper/motion_tag_overrides.json`, **0** remaining `"Other"` motions (all 12 fictional/thought-experiment/meta motions retagged to `Philosophy & Religion`).
- **`scraper/archive_snapshot.json.gz` (Archive v2)**:
  - **Schema version**: `2` (backward-compatible v1 reader; deterministic gzip `mtime=0`, `filename=""`, `sort_keys=True`; **1,273,744 B / 1.21 MB**).
  - **Full-field `round_z` (`rz`)**: **32,028 / 32,028** Greybox speeches and **1,985 / 1,985** archived Tabbycat speeches populated before `greybox_only` pruning (`MIN_ROUND_SPEECHES = 6` fallback to `speech_z`, separate substantive vs. WSDC reply scales).
  - **Wednesday weekly rank baseline**: `weekly_rank_baseline` anchored to `Europe/Prague` Wednesday `00:00`, with mid-week accumulation, quiet-Wednesday zero-diff preservation, and `--dry-run` side-effect safety.
  - **GDPR / privacy verified**: `tm` / `op` store canonical Greybox `clovek_id` strings only (**0** raw foreign names); `purge_speaker_from_archive()` scrubs purged IDs from all `tm`/`op` lists.

## 3. Scoring & Tagging Engine Summary
- **FIFA ratings**: 100% pure speaker-point z-scores (`overall_rating` & `format_ratings` never altered by W/L, motion balance, or consistency scores).
- **Motion balance (pure stdlib `math`)**:
  - KP/WSDC (`df=1`): LOO expected side rate (`< 6` remaining rooms → `0.50`), exact two-sided binomial `p` via `math.comb` for `N <= 30` (asymptotic `erfc` for `N > 30`), shrunk at `CHI2_CRIT_DF1 = 3.841`.
  - BP (`df=3`): exact Friedman `Q` on raw points `(3, 2, 1, 0)`, closed-form `chi2_3` `p`, LOO seat rate (`< 6` → `0.50`) shrunk at `CHI2_CRIT_DF3 = 7.815`.
- **Topic suits**: strict convex blend `0.65 * S_r + 0.35 * W_r` (tournament-centered, `0.50` KP/WSDC vs. `0.373` BP win-surprise scaling, standardized `round_z` WSDC sub+reply collapse, `1.0 * S_r` fallback when W/L or side is missing) + Empirical Bayes shrinkage (`eff_w / (eff_w + 3.0)`), requiring `MIN_TOPIC_SPEECHES = 3`, `MIN_TOPIC_EFFECTIVE_WEIGHT = 2.0`, `|adjusted_delta| > 0.06`, `"Other"` excluded.
- **Topic & Result consistency (`40–99`, excluded from FIFA shield)**:
  - **Topic consistency**: Empirical-Bayes-shrunk weighted dispersion of qualifying non-`"Other"` `adjusted_delta` values (`>= 3` topics required).
  - **Result consistency**: per-tournament unbiased within-tournament sample variance (`ddof=1`) on standardized `round_z` (collapsed WSDC sub+reply), pooled across tournaments with exponential recency weighting (`0.60/yr`, floor `0.15`) + Empirical Bayes shrinkage so career improvement and early novice years never penalize experienced debaters.
- **Synergies & Rivals**: resolved strictly to exported, non-opted-out Greybox `clovek_id`s, deduplicated per `(tournament_name, room_id)`, `rounds >= 3`, top 5 each, `z_lift = None` + `low_sample_lift = True` below `rounds = 5`.
- **Motion tagger (`scraper/tagger.py`)**: `gemini-3.8-flash`, `thinking_level=medium`, batch size `12`, `6.5s` pacing, 1500-char infoslide truncation, external prompt (`scraper/motion_tagger_prompt.md`), manual overrides (`scraper/motion_tag_overrides.json`), resumable atomic `--force-retag`, `--retag-sample N`, and 0-HTTP `--rebuild-from-archive --skip-tagging`.

## 4. Admin Tooling & CI Automation
- **`scraper/add_tab.py`**: one-command CLI with strict `https://` public-host SSRF guard, `sources.json` deduplication, auto-detection via `scraper/probe.py`, Archive v2 speaker cross-matching (0 Greybox HTTP requests), collision guard, `--dry-run`, and optional `--run`.
- **`.github/workflows/weekly-update.yml`**, **`.github/workflows/add-tab.yml`**, **`.github/workflows/pages-deploy.yml`**, and **`scraper/stage_pages.py`**: Wednesday Prague schedule, serialized `group: update-data` concurrency, strict staged file allowlists (excluding `scraper/motion_tag_overrides.json` from Pages), and `data/speeches.json` validation/staging.

## 5. Verification & Release Checklist
- **Tests**:
  ```powershell
  .\.venv\Scripts\pytest.exe scraper\tests -q
  ```
  - **Current status**: **145 passed** (`0.92s`), `git diff -- CNAME` empty (`CNAME` untouched).
- **Release step**: Commit final polish on `v2`, merge `v2` into `main` (reconciling `origin/main` `0c52c0d`), and push to publish Kartičky v2.0 live on GitHub Pages.
- **Optional follow-up**: Swap `CONTACT_EMAIL` in `app.js` to a `buzernat.cz` forwarding alias.
