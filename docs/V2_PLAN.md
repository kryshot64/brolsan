# Kartičky v2.0 — Remaining Execution Spec (Phases B, C, D)

Phase A (models, Greybox/Tabbycat v2 parsers, GDPR-safe Archive v2 backfill + 9-tab fetch) is complete on branch `v2` (see `STATUS.md`). Execute Phases B → C → D sequentially with full `pytest` verification at each boundary. Never modify root `CNAME`.

---

## Phase B — Analytics & Scoring Engine (Backend Math, Weekly Rankings & Export)

### B1. Pure FIFA Ratings + Full-Field `round_z` Seeding
- **Strict invariance**: `compute_tournament_z_scores()` (tournament-level speaker z-scores) and `compute_debater_ratings()` stay **100% pure individual speaker-point z-scores**. Win/loss, team results, and motion balance must **never** alter `overall_rating` or `format_ratings` (`KP`, `WSDC`, `BP`, `RP`).
- **Full-field `round_z`** (`scraper/scoring.py`):
  - Compute `round_z = (score - round_mean) / round_std` across the full field of each round *before* `greybox_only` pruning (separately for substantive speeches and WSDC reply speeches):
    - Tabbycat: group by `(round_label, is_reply)`.
    - Greybox: group by `(motion_id, is_reply)` within each tournament.
  - **Empirical fallback floor** (calibrated from A1 audit: `19.4%` of Greybox `(tournament, motion_id)` buckets have `< 6` speeches; `0%` of Tabbycat rounds have `< 6`): set `MIN_ROUND_SPEECHES = 6`. When a round bucket has `< 6` scored speeches or `round_std == 0`, fall back cleanly to tournament `speech_z`.
  - **Offline Archive v2 re-seed**: re-run the strictly offline backfill from `scraper/.cache/` (0 live HTTP requests) so full-field `round_z` (`rz`) is computed across all 47 cached Tabbycat tabs + 216 Greybox tournaments and persisted into `scraper/archive_snapshot.json.gz`.

### B2. Motion-Balance Statistics (Tabbycat $\chi^2$ + Friedman $Q$ + LOO)
All statistics use Python stdlib `math` only (`math.erfc`, `math.exp`, `math.comb` — zero external dependencies). Aggregate global motion balance per `(motion_hash, format)` across all tournaments' `motion_balance` (`mb`) dicts:

1. **KP / WSDC (2-team, `df = 1`, `CHI2_CRIT_DF1 = 3.841`)**:
   - Observed room totals: $O_{\text{prop}}, O_{\text{opp}}$, $N = O_{\text{prop}} + O_{\text{opp}}$ (draws count $0.5$ each).
   - Display / global test statistic:
     $$\chi^2 = \frac{(O_{\text{prop}} - O_{\text{opp}})^2}{N}$$
   - **Exact small-sample p-value**: when $N \le 30$, compute the exact two-sided binomial p-value via `math.comb` on integer/rounded wins against $p_0 = 0.5$ (falling back to $\operatorname{erfc}(\sqrt{\chi^2 / 2})$ for $N > 30$).
   - **Leave-one-room-out (LOO) expected side rate for room $r$**:
     - Subtract room $r$'s own contribution ($1.0/0.0$ or $0.5/0.5$) from $(O_{\text{prop}}, O_{\text{opp}}, N)$ to get $(O'_{\text{prop}}, O'_{\text{opp}}, N')$ with $N' = N - 1$, eliminating self-contamination.
     - **Small-sample guard**: if $N' < 6$, fall back to $\hat{p}_{\text{prop}} = \hat{p}_{\text{opp}} = 0.50$.
     - Otherwise compute LOO $\chi^2_{\text{LOO}} = \frac{(O'_{\text{prop}} - O'_{\text{opp}})^2}{N'}$, confidence $w = \frac{\chi^2_{\text{LOO}}}{\chi^2_{\text{LOO}} + 3.841}$, and:
       $$\hat{p}_{\text{prop}} = 0.5 + w\left(\frac{O'_{\text{prop}}}{N'} - 0.5\right), \qquad \hat{p}_{\text{opp}} = 1 - \hat{p}_{\text{prop}}$$

2. **BP (4-team, `df = 3`, `CHI2_CRIT_DF3 = 7.815`)**:
   - Archive v2 `mb[motion_hash]["seats"]` stores **RAW BP points** (`3, 2, 1, 0`) per seat $s \in \{\text{OG}, \text{OO}, \text{CG}, \text{CO}\}$: `[O_s_raw, count_s]`, with $N$ rooms.
   - Use the exact **Friedman test statistic** (NOT naive Pearson $\chi^2$, since the 4 seats within a room sum to a constant `6` and are negatively correlated):
     $$Q = \frac{3}{5 N} \sum_{s \in \{\text{OG}, \text{OO}, \text{CG}, \text{CO}\}} (O_{s,\text{raw}} - 1.5 N)^2$$
   - Asymptotic $\chi^2_3$ p-value (exact closed form):
     $$p = \operatorname{erfc}\!\left(\sqrt{\frac{Q}{2}}\right) + \sqrt{\frac{2 Q}{\pi}}\,e^{-Q/2}$$
   - For room $r$ on seat $s$: subtract room $r$'s own raw seat points when computing LOO seat average (falling back to $0.50$ when remaining rooms $N' < 6$). Convert remaining mean raw points $\bar{p}'_s \in [0, 3]$ to normalized $\bar{r}'_s = \bar{p}'_s / 3.0$, weight by $w = \frac{Q_{\text{LOO}}}{Q_{\text{LOO}} + 7.815}$, and set:
     $$\hat{p}_s = 0.5 + w(\bar{r}'_s - 0.5)$$

### B3. Strict Convex Mixing for Topic Suits (`scraper/scoring.py`)
- **Same-round WSDC collapse**: collapse a speaker's substantive + reply speeches in the same `(tournament_name, round_label, motion_id)` by averaging **standardized `round_z` values** (`(1.0 * round_z_sub + 0.5 * round_z_rep) / 1.5`, falling back to `speech_z` if `round_z` is absent) — **never** average raw 70 + 35 speaker points! Preserve `side`, `result`, `room_id` once per collapsed round.
- **Signal 1 — Round-relative outspeaking ($S_r$)**:
  - $S_r = z_{\text{round}}(r) - \bar{z}_{\text{speaker, tournament}}$ (within-tournament baseline eliminates KP-vs-WSDC Simpson's paradox while staying balanced relative to the speaker).
  - If the speaker has only 1 observation in that tournament, fall back to their career mean $\bar{z}_{\text{speaker}}$.
- **Signal 2 — Centered $\chi^2$/Friedman balance-adjusted win/loss & prep credit ($W_r$)**:
  - Raw win surprise: $\Delta_{\text{win}}(r) = \text{actual}_r - \hat{p}_{\text{side}(r)}$ (using LOO expected rate).
  - Center against the speaker's own mean $\bar{\Delta}_{\text{win}}$ in that tournament (fallback to career mean if 1 round) so strong winners are never all green.
  - Scale to $\sigma$-units using format-specific theoretical standard deviations:
    - `WIN_SURPRISE_STD_2TEAM = 0.50` (KP / WSDC `{0, 1}`)
    - `WIN_SURPRISE_STD_BP = 0.373` (BP `{0, 1/3, 2/3, 1}`, matching $\sqrt{1.25 / 9}$)
    $$W_r = \frac{\Delta_{\text{win}}(r) - \bar{\Delta}_{\text{win, speaker}}}{\sigma_{\text{win, fmt}}}$$
- **Strict convex blend ($M_r$)**:
  - `TOPIC_SPEAK_MIX_LAMBDA = 0.65` (`65%` speaks + `35%` win/prep):
    $$M_r = 0.65 \cdot S_r + 0.35 \cdot W_r$$
  - Rounds missing `side` or `result` (manual CSVs, Sofia Open 2022, Bye) cleanly use $M_r = 1.0 \cdot S_r$ (`win_delta = None`).
- **Empirical Bayes topic shrinkage**: apply existing primary (`1.0`) / secondary (`0.5`) weighting, shrinkage `eff_w / (eff_w + 3.0)`, `MIN_TOPIC_SPEECHES = 3`, `MIN_TOPIC_EFFECTIVE_WEIGHT = 2.0`, thresholds `±0.15`, and exclude `"Other"` from `strong_suits` / `weak_suits`.
- Return per-observation `(speak_delta, win_delta, combined_delta)` alongside `topic_stats` so `data/speeches.json` uses the exact same single source of truth.

### B4. Synergies, Rivals & Wednesday Weekly Rank Deltas (`scraper/merge.py`)
- **Synergies & Rivals**:
  - Resolve archived `clovek_id`s in `tm` / `op` strictly to **exported, non-opted-out Greybox profiles** (`slug` + `display_name`).
  - Deduplicate co-debated/opposed rounds by unique `(tournament_name, room_id)` (skipping `room_id is None`) so same-round WSDC substantive + reply counts as **1 round**.
  - Require `rounds >= 3`, cap at **top 5** teammates (`synergies`) and **top 5** opponents (`rivals`), sorted by `(-rounds, -win_rate, display_name)`.
  - Fields per entry: `id`, `display_name`, `rounds`, `wins`, `losses`, `draws`, `win_rate`, `z_lift`, `low_sample_lift` (`rounds < 5` → set `z_lift = None` or flag `low_sample_lift: true` so noisy `n=3..4` lifts are suppressed/flagged in UI).
- **Wednesday-anchored weekly rank baseline (`Europe/Prague`)**:
  - Compute `wed_week_id` = `YYYY-MM-DD` of the most recent Wednesday `00:00 Europe/Prague` (week spans Wed 00:00 → Tue 23:59).
  - Compute 1-based leaderboard ranks across all 8 views matching frontend eligibility (exclude Bronze `< 75`; active = KP/WSDC in past 365 days vs. legacy = all-time; across `ALL`, `KP`, `WSDC`, `BP` → keys `a_ALL`, `a_KP`, `a_WSDC`, `a_BP`, `l_ALL`, `l_KP`, `l_WSDC`, `l_BP`).
  - Rollover rule:
    - If `existing_baseline.week_id != current_wed_week` (first run of a new Wednesday week): snapshot pre-run standings from existing `data/debaters.json` as the new week's baseline, then compute movement against it (so Wednesday's update immediately shows arrows).
    - If `existing_baseline.week_id == current_wed_week` (mid-week manual tab addition): **preserve** existing baseline so arrows accumulate through Tuesday.
    - **Quiet-Wednesday handling**: in `run.py`'s `data_semantically_changed` check, if ratings/tournaments are unchanged AND the previous week already had zero movement (all `rank_deltas == {}`), avoid creating empty rollover commits; if the previous week *did* have non-empty arrows, clearing them on the new Wednesday counts as an intentional reset (never touching disk on `--dry-run`).
  - Store `weekly_rank_baseline` in `archive_snapshot.json.gz` and compact non-zero `rank_deltas` per debater in `data/debaters.json` (`+N`, `-N`, or `"NEW"`).

### B5. Compact `data/speeches.json` Export & Staging (`scraper/merge.py`, `run.py`, `stage_pages.py`)
- Export lazy-loaded **`data/speeches.json`** (respecting `greybox_only` and `opt_out.txt`):
  - Use integer lookup tables `"tournaments": [name, ...]` (`t_idx`) AND `"motions": [motion_hash, ...]` (`m_idx`) instead of repeating 64-char SHA-256 hashes per speech row.
  - **Text/infoslide source of truth**: `motion_text`, `infoslide`, `primary_topic`, and `secondary_topic` come from **`data/motion_tags.json`** (already public on GitHub Pages at `640 KB`, 100% populated for all `1,149` motions). Only include an optional `"untagged_motions": {m_idx: [text, infoslide]}` fallback for any freshly scraped untagged motion.
  - Include `"motion_balance"` keyed by `m_idx` (string index) with `{fmt, n, pw, ow, chi2, p, ep}` (or BP `{fmt, n, seats, q, p, es}`).
  - Compact per-debater tuple rows under `"by_debater": {slug: [[m_idx, t_idx, date, fmt, round_label, side, res, res_label, score, speak_delta, win_delta, combined_delta, room_id, is_reply], ...]}`.
- Wire atomic write + round-trip validation of `data/speeches.json` into `run.py` (strictly skipped on `--dry-run`) and add `"data/speeches.json"` to `REQUIRED_FILES` in `scraper/stage_pages.py`.
- **Phase B verification**: unit tests in `scraper/tests/test_scoring.py` & `test_incremental_archive.py` covering FIFA rating invariance, Friedman $Q$ (`df=3`), exact binomial $p$ (`N<=30`), LOO expected rate + `< 6` fallback, `WIN_SURPRISE_STD_BP = 0.373` vs `0.50`, `MIN_ROUND_SPEECHES = 6`, WSDC sub+reply `round_z` collapse, synergies/rivals (`n>=3`, `z_lift` guard `< 5`), Wednesday rollover + quiet-Wednesday + `--dry-run`, and `stage_pages.py`.

---

## Phase C — Admin Tooling & CI Automation (DevOps / Workflows)

### C1. One-Command Local CLI (`scraper/add_tab.py`)
- Usage: `.\.venv\Scripts\python.exe -m scraper.add_tab <url_or_csv> [--format WSDC|BP] [--wsdc|--eurosdc] [--name "..."] [--year YYYY] [--run] [--yes] [--dry-run]`.
- Rejects non-`https://` URLs and private/loopback/non-public hosts; deduplicates against `scraper/sources.json`.
- Probes speaker tab via `scraper/probe.py` against Greybox roster loaded from `archive_snapshot.json.gz` (0 Greybox HTTP requests), prints detected name/format/year, Czech matches, and any duplicate-name/career-span collisions (interactive `name_disambiguation` prompt locally; non-interactive log with `--yes`).
- Appends validated entry to `scraper/sources.json` and optionally runs `run_pipeline(incremental=True, ...)`.

### C2. GitHub Actions Workflows (`.github/workflows/`)
- **`weekly-update.yml`**:
  - Switch cron from Monday to **Wednesday**: `cron: '17 5 * * 3'` (`timezone: 'Europe/Prague'`).
  - Keep `concurrency: group: weekly-update` (`cancel-in-progress: false`) — rename/share as `update-data` across both data-mutating workflows.
  - Add `data/speeches.json` to JSON verification and the strict staged-file allowlist (`data/debaters.json`, `data/motion_tags.json`, `data/speeches.json`, `scraper/archive_snapshot.json.gz`).
- **NEW `add-tab.yml`** (`workflow_dispatch`):
  - Inputs: `tab_url` (required), `format` (`auto|WSDC|BP`), `special_event` (`none|wsdc|eurosdc`), `custom_name`, `year`, `dry_run` (default `true`).
  - **Required safety fixes**:
    - Share the **exact same `update-data` concurrency group** with `weekly-update.yml` (in addition to sharing `github-pages-deploy`) so concurrent data commits/pushes never race.
    - Strictly validate `tab_url` to `https://` public hosts only (reject `http://`, `file://`, localhost/private IP ranges, or shell metacharacters) before invoking `python -m scraper.add_tab`.
  - Runs `pytest`, adds tab, runs `--incremental --greybox-motions-only`, prints Job Summary, enforces staged-file allowlist (`scraper/sources.json` + the 4 data/archive outputs), commits, pushes, and deploys Pages.
- **`pages-deploy.yml`**: add `'data/speeches.json'` to `on.push.paths`.
- **Phase C verification**: add `scraper/tests/test_add_tab.py` covering URL validation (`https://` public-only), deduplication, auto-detection, collision reporting, clean `sources.json` append, and `--dry-run`.

---

## Phase D — Frontend Analytics & UI (Vanilla HTML / CSS / JS)

Strict adherence to matte dark mode (`#0C0F14` / `#13171F`, `IBM Plex Mono` tabular numerals, Czech triad accents) and **glow quarantine** (zero glow on arrows, drawers, SVG charts, compare view, or modals). Bump static asset cache-busters (`?v=9`).

1. **Leaderboard Upgrades** (`index.html`, `app.js`, `styles.css`):
   - Keep rows **without `#1/#2` rank numbers**; render green `▲N` / red `▼N` / `NEW` weekly movement badges next to mini-shield/name using the active view key (`(showLegacy ? "l_" : "a_") + activeFormat`).
   - Display `"Updated <MMM D, YYYY>"` from `debaters.json` `generated_at`.
   - Add discreet **"Missing a tab?"** button (header + footer) opening a matte submission modal.
   - > [!WARNING]
     > **Pre-Phase-D Privacy Check**: Before implementing Phase D, decide whether to replace the plain personal Gmail `mailto:krystofolsa@gmail.com` in public HTML/JS (for both "Missing a tab?" and "Request Profile Removal") with a safer anti-spam option (e.g., a pre-filled GitHub Issue form URL or a dedicated forwarding alias).
2. **Clickable Topic Drill-Down** (`app.js`, `styles.css`):
   - Lazy-load `data/speeches.json` + `data/motion_tags.json` in parallel on first profile/compare open.
   - Make Topic Breakdown rows clickable accordions (`aria-expanded`) and make Strongest/Lowest suit badges scroll to & expand that topic.
   - Each expanded round card shows: motion text + collapsible infoslide, Primary/Secondary topic tags (for tag auditing), tournament/date/format/round, side pill, result pill (`W 3:0`, `L 2:1`, `1st`–`4th`), Tabbycat-style motion balance pill (`Prop 68% · χ²=3.24 (p=0.07)` or BP Friedman `Q`), raw score, `Speaks Δ`, `Win/Bal Δ`, and `Combined Δ`.
3. **Synergies & Rivals Panel** (`app.js`, `styles.css`):
   - Tabbed profile card (`Teammates` | `Rivals`, top 5 each, `n >= 3`), clickable links jumping to their profile, showing rounds, W–L / win %, and `z_lift` (suppressed/flagged below `n = 5`).
4. **Career Trajectory Chart** (`app.js`, `styles.css`):
   - Matte inline SVG plotting chronological tournament `z_score`s (color-coded KP lime / WSDC blue / BP orange, dashed `0.0σ` line, peak callout, interactive hover/focus tooltips, omitted if `< 2` tournaments).
5. **Head-to-Head Compare View (`#compare=<slugA>&<slugB>`)**:
   - `"Compare"` button in profile topbar → debater picker + quick-pick chips from Synergies/Rivals.
   - Side-by-side crests/ratings, format splits, shared topic delta bars, and **live client-side shared-room history** computed by intersecting `room_id`s from `data/speeches.json` (both Head-to-Head as Opponents and Co-Debated as Teammates).
6. **Methodology Modal & Visual Verification**:
   - Update `How ratings work` copy for v2.0 math; verify desktop (`1440×900`) & mobile (`390×844`), `?demo=showcase`, and PNG **Download card** with zero regressions.
