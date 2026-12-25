# Kartičky — Project Status (v2.0 Live on `main` + Post-Audit Math Hardening Complete)

## 1. Repo Layout & Frontend Snapshot (`?v=13`)
- **Static runtime files** (zero-build vanilla HTML/CSS/JS for GitHub Pages; **never touch root `CNAME`**): `index.html`, `styles.css`, `app.js`, `card_canvas.js`, `ico.ico`, `CNAME`, `data/debaters.json`, `data/motion_tags.json`, `data/speeches.json`.
- **Design system**: Classic matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` off-white text, `1px` hairlines), Helvetica Neue + `IBM Plex Mono` (`tabular-nums`) + `Outfit` (crests) + `Inter` (list names); Czech triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
- **Glow quarantine**: Only IB crest borders and championship stars glow (plus momentary 3D pack reveal); Ruby's bloom renders behind the opaque shield face. All v2.0 panels are strictly matte with zero glow and use safe DOM APIs (`textContent`).
- **Crests, IB tiers & stars (untouched)**: Rounded-top U-bottom crest with speaker-role splits (`1st`/`2nd`/`3rd`), 4 format ratings (`KP`/`BP`, `WS`/`RP`; `??` if unspoken — no extra stats on the shield), IB border tiers (`white <25`, `bronze 25–<50`, `silver 50–<100`, `gold 100–<250`, `ruby >=250` with 1/2/3 rings), and stars (`wsdc_count >= 1` gold overrides EuroSDC; else `eurosdc_count >= 1` renders 1 silver).
- **Phase D1 & D2 Frontend**:
  - Leaderboard `"Last updated"` Prague date + tooltip, matte weekly rank delta pills (`▲N` / `▼N` / `NEW`), `"Missing a tab?"` modal (centralized `CONTACT_EMAIL` + 1-click copy), updated `#methodology-modal`.
  - Lazy-loaded `data/speeches.json` + `data/motion_tags.json` powering clickable **Topic Breakdown** drill-down drawers (paired WSDC substantive + reply collapsed into 1 card matching `n`, collapsible infoslides, KP/WSDC χ² & BP Friedman Q balance pills, `Speaks Δ` / `Win Δ` / `Combined Δ`) and jump-to-topic Suit buttons.
  - **Topic consistency** (`40–99`) in the **Topic suits** panel footer; **Result consistency** (`40–99`) in the **Career trajectory** panel footer; per-tournament **`Cons.`** column in **Tournament history** and trajectory tooltips.
  - **Synergies & Rivals** (`Teammates | Rivals`) tabbed panel opening Head-to-Head Compare on click, with format-adjusted `z_lift`, pairwise BP Rival W/L, and `Low sample` suppression below `n = 5`.
  - **Career trajectory** inline SVG plotting exact cumulative FIFA rating (`rating_after`) with Silver `75` / Gold `85` hairlines, peak callout, thinned X-axis ticks, and clamped tooltips.
  - **Collapsible Tournament history** (collapsed by default) with expandable per-tournament debate cards.
  - **Head-to-Head Compare view (`#compare=<slugA>&<slugB>`)** with soccer-style scoreboard, Ratings & career splits table (including `Topic consistency` and `Result consistency`), monotonically sorted **Topics comparison**, and deduplicated client-side shared-room history (Opponents + Teammates).

## 2. Disk-Verified Dataset & Archive v2 State (`main` @ `32ffdcd` / `v3-audit-fixes` @ `6cdd41d`)
- **`data/debaters.json`**: **1,812** exported Greybox debaters across **268** tournaments (**5,661,948 B / 5.40 MB**).
  - Enriched per debater with v2.0 convex-blend `topic_stats` / `strong_suits` / `weak_suits` (**984** with suits at `±0.06σ`), REML `topic_consistency` (**718** populated), format/panel-normalized `result_consistency` (**1,234** populated) + per-tournament `consistency` (**8,365 / 8,920** tournament entries), exact cumulative `rating_after` per tournament, `synergies`, `rivals`, and 8-view `rank_deltas`.
- **`data/speeches.json`**: **3,644,002 B (3.48 MB)** compact lazy-loaded speech store (**1,812** debaters, **34,013** speech rows, **33,957/33,957** linked speeches tagged, **267** tournaments, **906** unique motions, **873** global `motion_balance` entries; respects `greybox_only` and `opt_out.txt`).
- **`data/motion_tags.json`**: **1,149** SHA-256 cached motions stored as a flat `{motion_hash: {...}}` JSON object (**729,947 B / 712.8 KB**), retagged with `gemini-3.8-flash` (`thinking_level=medium`), externalized prompt in `scraper/motion_tagger_prompt.md`, validated manual pins in `scraper/motion_tag_overrides.json`, **0** remaining `"Other"` motions (all 12 fictional/thought-experiment/meta motions retagged to `Philosophy & Religion`).
- **`scraper/archive_snapshot.json.gz` (Archive v2)**:
  - **Schema version**: `2` (backward-compatible v1 reader; deterministic gzip `mtime=0`, `filename=""`, `sort_keys=True`; **1,273,744 B / 1.21 MB**).
  - **Full-field `round_z` (`rz`)**: **32,028 / 32,028** Greybox speeches and **1,985 / 1,985** archived Tabbycat speeches populated before `greybox_only` pruning (`MIN_ROUND_SPEECHES = 6` and outround/partial-field `< 50%` guard falling back to `speech_z`, separate substantive vs. WSDC reply scales).
  - **Wednesday weekly rank baseline**: `weekly_rank_baseline` anchored to `Europe/Prague` Wednesday `00:00`, with mid-week accumulation, quiet-Wednesday zero-diff preservation, and `--dry-run` side-effect safety.
  - **GDPR / privacy verified**: `tm` / `op` store canonical Greybox `clovek_id` strings only (**0** raw foreign names); `purge_speaker_from_archive()` scrubs purged IDs from all `tm`/`op` lists.

## 3. Scoring & Tagging Engine Summary (`scraper/scoring.py`, `scraper/merge.py`)
- **FIFA ratings**: 100% pure speaker-point z-scores (`overall_rating` & `format_ratings` never altered by W/L, motion balance, or consistency scores). Decouples per-format recency weighting (`0.60/yr`, floor `0.15` inside `raw_z`) from undecayed sample-size evidence (`raw_weight_sum / (raw_weight_sum + 5.0)`) to eliminate comeback reverse-monotonicity.
- **Full-field `round_z` outround guard**: explicit elimination labels (`_OUTROUND_LABEL_RE`) or partial-field buckets (`< 50%` of full-field round size when max bucket `>= 12`) fall back cleanly to tournament `speech_z` so finalists are not penalized by top-truncation.
- **Motion balance (pure stdlib `math`)**:
  - KP/WSDC (`df=1`): LOO expected side rate (`< 6` remaining rooms → `0.50`), exact two-sided binomial `p` via `math.comb` for `N <= 30` (asymptotic `erfc` for `N > 30`), shrunk at `CHI2_CRIT_DF1 = 3.841`.
  - BP: global display uses exact Friedman `Q` (handling per-seat counts `0.75 * sum((O_s - 1.5*c_s)^2 / (1.25*c_s))`) + closed-form `chi2_3` `p`-value; both `expected_seats` and per-room LOO seat rates (`< 6` remaining rooms or seat count → `0.50`) use exact per-seat 1-df `compute_bp_seat_chi2` (`BP_SEAT_NULL_VAR = 1.25`) shrunk at `CHI2_CRIT_DF1 = 3.841` (zero other-seat leakage or omnibus cross-contamination).
- **Topic suits**: strict convex blend `0.65 * S_r + 0.35 * W_r` using topic-balanced tournament macro-means (preventing repeated prepared-motion topics from cancelling their own credit; single-topic tournaments fall back to career mean), `0.50` KP/WSDC vs. `0.373` BP win-surprise scaling, standardized `round_z` WSDC sub+reply collapse, and `1.0 * S_r` fallback when side/result is missing or tournament win-surprise variance is zero (`max - min < 1e-6`). Empirical Bayes shrinkage `eff_w / (eff_w + 3.0)`, requiring `MIN_TOPIC_SPEECHES = 3`, `MIN_TOPIC_EFFECTIVE_WEIGHT = 2.0`, `|adjusted_delta| > 0.06`, `"Other"` excluded.
- **Topic & Result consistency (`40–99`, excluded from FIFA shield)**:
  - **Topic consistency**: exact Empirical-Bayes **REML** marginal-likelihood posterior over true between-topic SD `tau` on **unshrunk** topic means (`delta_vs_own_baseline`, un-shrinking `adjusted_delta` if absent) across `>= 3` qualifying non-`"Other"` topics, using speaker's shrunk within-topic variance (`TOPIC_CONSISTENCY_WITHIN_VAR = 0.3389`, `prior_df = 15`), log-normal prior (`prior_std = 0.088`, `prior_log_sd = 0.65`), mapped via `base = 75.0, slope = 38.0`.
  - **Result consistency**: per-tournament unbiased within-tournament sample variance (`ddof=1`) on standardized `round_z` grouped by `(tournament_name, format)`, normalized against empirical format/panel-regime baselines (`KP: 0.747`, `BP: 0.686`, `WSDC: 0.610`, collapsed WSDC sub+reply: `0.520` onto canonical `0.69`), pooled with exponential recency weighting (`0.60/yr`, floor `0.15`), and shrunk with **undecayed `total_df`** (`prior_df = 5.0`) to prevent comeback shrinkage collapse.
- **Synergies & Rivals**: resolved strictly to exported, non-opted-out Greybox `clovek_id`s, deduplicated per `(tournament_name, room_id)`, `rounds >= 3`, top 5 each; pairwise BP opponent Rival W/L (`rA > rB`) matching Head-to-Head Compare, consistent W-L `win_rate`, format-adjusted `z_lift` suppressed (`None` + `low_sample_lift = True`) below `rounds = 5`.
- **Motion tagger (`scraper/tagger.py`)**: `gemini-3.8-flash`, `thinking_level=medium`, batch size `12`, `6.5s` pacing, 1500-char infoslide truncation, external prompt (`scraper/motion_tagger_prompt.md`), manual overrides (`scraper/motion_tag_overrides.json`), resumable atomic `--force-retag`, `--retag-sample N`, and 0-HTTP `--rebuild-from-archive --skip-tagging`.

## 4. Admin Tooling & CI Automation
- **`scraper/add_tab.py`**: one-command CLI with strict `https://` public-host SSRF guard, `sources.json` deduplication, auto-detection via `scraper/probe.py`, Archive v2 speaker cross-matching (0 Greybox HTTP requests), collision guard, `--dry-run`, and optional `--run`.
- **`.github/workflows/weekly-update.yml`**, **`.github/workflows/add-tab.yml`**, **`.github/workflows/pages-deploy.yml`**, and **`scraper/stage_pages.py`**: Wednesday Prague schedule, serialized `group: update-data` concurrency, strict staged file allowlists (excluding `scraper/motion_tag_overrides.json` from Pages), and `data/speeches.json` validation/staging.

## 5. Verification & Next Phase (v3.0 Fantasy Debate)
- **Tests**:
  ```powershell
  .\.venv\Scripts\pytest.exe scraper\tests -q
  ```
  - **Current status**: **151 passed**, `git diff -- CNAME` empty (`CNAME` untouched).
- **Next step**: Begin Kartičky v3.0 (friends-league Fantasy Debate platform on `fantasy.html` + `fantasy/*.js` + Firebase Spark; see `docs/V3_HANDOFF.md`).
- **Optional follow-up**: Swap `CONTACT_EMAIL` in `app.js` to a private `buzernat.cz` forwarding alias.
