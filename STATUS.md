# Kartičky — Project Status (v2.0 Phase A Complete on `v2`)

## 1. Repo Layout & Frontend Snapshot (v1.0 Runtime Untouched in Phase A)
- **Static runtime files** (zero-build vanilla HTML/CSS/JS for GitHub Pages; **never touch root `CNAME`**): `index.html`, `styles.css`, `app.js` (removal email updated to `krystofolsa@gmail.com`), `card_canvas.js`, `ico.ico`, `CNAME`, `data/debaters.json`, `data/motion_tags.json`.
- **Design system**: Classic matte dark mode (`#0C0F14` canvas, `#13171F` panels, `#1A202B` hover, `#E8EAED`/`#9AA3B0`/`#6E7785` off-white text, `1px` hairlines), Helvetica Neue + `IBM Plex Mono` (`tabular-nums`) + `Outfit` (crests) + `Inter` (list names); Czech triad (`--brand-lime: #d1d626`, `--brand-orange: #d88230`, `--brand-blue: #23a3dd`).
- **Glow quarantine**: Only IB crest borders and championship stars glow (plus momentary 3D pack reveal); Ruby's bloom renders behind the opaque shield face.
- **Crests, IB tiers & stars**: Rounded-top U-bottom crest with speaker-role splits (`1st`/`2nd`/`3rd`), 4 format ratings (`KP`/`BP`, `WS`/`RP`; `??` if unspoken), IB border tiers (`white <25`, `bronze 25–<50`, `silver 50–<100`, `gold 100–<250`, `ruby >=250` with 1/2/3 rings), and stars (`wsdc_count >= 1` gold overrides EuroSDC; else `eurosdc_count >= 1` renders 1 silver).

## 2. Disk-Verified Dataset & Archive v2 State (`v2` Branch)
- **`data/debaters.json`**: **1,812** exported Greybox debaters across **268** tournaments (**3,927,910 B / 3.75 MB**; untouched in Phase A, 0 ID/rating diffs verified in-memory against Archive v2).
- **`data/motion_tags.json`**: **1,149** SHA-256 cached motions (14-topic enum; `1,149/1,149` have `motion_text`, `240` have non-empty `infoslide`) — **655,339 B (640.0 KB)**.
- **`scraper/archive_snapshot.json.gz` (Archive v2 — Phase A Complete)**:
  - **Schema version**: `2` (backward-compatible v1 reader; deterministic gzip `mtime=0`, `filename=""`, `sort_keys=True`).
  - **Size on disk**: **1,172,025 B (1,144.6 KB)** (up from `817,584 B` in v1).
  - **Serialized compact speech keys**: existing `n, d, sc, m, rp, rl, sid, z` + optional v2 keys `rz` (`round_z`, currently `0` non-null — left `None` pending Phase B), `sd` (`side`: `"prop"|"opp"` or `"OG"|"OO"|"CG"|"CO"`), `res` (`result`: `1.0|0.5|0.0` or BP `(4-place)/3`), `rlb` (`result_label`), `rm` (`room_id`: `"gb:<debata_id>"` or `"tc:<slug>:<round>:<ids>"`), `pos` (`position`), `tm` (teammates), `op` (opponents).
  - **Tournament `mb` (`motion_balance`) schema** (keyed by canonical SHA-256 `motion_hash`, identical across Greybox & Tabbycat):
    - KP / WSDC: `{"format": "KP"|"WSDC", "rooms": int, "prop_wins": float, "opp_wins": float}`
    - BP: RAW BP points (`3, 2, 1, 0`) in `{"format": "BP", "rooms": int, "seats": {"OG": [sum_raw_pts, count], "OO": [...], "CG": [...], "CO": [...]}}`
  - **Reserved field**: optional `weekly_rank_baseline` supported in `build_archive_payload()` / `run.py` for Phase B.
  - **GDPR / privacy verified**: `tm` (`61,749` entries) and `op` (`81,205` entries) store canonical Greybox-matched `clovek_id` strings **only** (**0** raw foreign names or invalid IDs anywhere in the archive); `purge_speaker_from_archive()` scrubs purged IDs from all `tm`/`op` lists.

## 3. Phase A Enrichment Coverage & A1 Empirical Findings
- **Greybox (`216` tournaments, `32,028` speeches)**:
  - `32,028 / 32,028` (**100.00%**) enriched with `sd`, `res`, `rm` (100% cached locally: `1,812/1,812` `clovek.debaty` + `216/216` `turnaj`).
  - Full-field `mb` parsed from `?page=turnaj` **Table 2** (unbiased by `turnaj.kidy` cutoffs): **7,169** deduplicated rooms across **681** unique motions (vs. `6,574` rooms visible via `clovek.debaty`).
- **Tabbycat (`52` tournaments, `1,985` archived Greybox-matched speeches)**:
  - **47 cached full-field tabs** (`1,807` speeches): **99.34%** (`1,795 / 1,807`) enriched; only `12` `vs BYE` dummy swing-team rounds (`Ljutomer 2026`) intentionally left `None`.
  - **All 52 tabs overall**: **90.43%** (`1,795 / 1,985`) enriched; **5,737** full-field rooms across **240** unique motions (`123` WSDC, `117` BP).
  - **Status of the 9 previously uncached tabs**: **8 / 9** fetched politely (`Prague Open 2024–2026`, `ECO 2025–2026`, `Austria Pre-WSDC 2026`, `Zagreb Open 2026`, `Helsinki Schools Open 2026` [Tabbycat v2 `tab.debates.fi` — parsed cleanly with existing `tabbycat.py`]) and enriched **100%**; `Sofia Open 2022` has no `/participants/team/` links on its speaker tab and degrades cleanly (`sd/res/rm = None`, `mb = {}`) alongside the 4 spreadsheet-only `manual_tabs/` entries (`AMČSR 2026`, `WSDC 2023–2025`).
- **A1 empirical distributions (for Phase B math calibration)**:
  - **Greybox motions `< 6` rooms**: **46.8%** (`319 / 681` via Table 2; `47.3%` via `clovek.debaty`) vs. Tabbycat **0.4%** (`1 / 240`).
  - **Greybox `(tournament, motion_id)` speeches/round**: `min=1, p10=3, p25=7, median=23` (`19.4%` `< 6`, `12.8%` `< 4`); Tabbycat substantive `min=36, median=156`, WSDC reply `min=12, median=46` (`0%` `< 6`).
  - **Greybox room completeness**: `3,715 / 6,574` (`56.5%`) have all 6 cached speakers (remaining `< 6` rooms are due to guest/Slovak teams or speakers below `turnaj.kidy` cutoff — only 2 rooms had unscored speaker rows).
- **Solved HTML edge cases (do not re-litigate)**:
  - Greybox `clovek.debaty` `tds[4]` is **debater-relative** (`vyhráli 3:0`, `prohráli 2:1`, `remíza`), whereas `?page=turnaj` Table 2 `tds[4]` is **side-absolute** (`aff 3:0`, `neg 2:1`, `remíza`).
  - Tabbycat WSDC uses `"Government"` (`102` rows) as a synonym for `"Proposition"` → `"prop"`; `"Bye"` (`1` row) and `vs BYE` dummy swing teams (`12` rows in Ljutomer 2026) are stripped (`side=None, result=None, room_id=None`, excluded from `mb`).
  - Tabbycat v2 (`tab.debates.fi`) team HTML embeds `window.vueData.tablesData` with identical column/popover semantics to v3 `vue-tables-data`.

## 4. Pipeline, CI & Next Phases
- **Remaining v2.0 roadmap**: see `docs/V2_PLAN.md` (**Phase B**: scoring/balance math, `round_z` re-seed, synergies/rivals, Wednesday weekly ranks, `data/speeches.json`; **Phase C**: `scraper.add_tab` CLI + Wednesday cron + `add-tab.yml`; **Phase D**: frontend analytics & UI).
- **Existing guardrails still active**: `greybox_only` final export, ±4-year + duplicate-name collision guard (`Jakub Šmejkal` in AMČSR 2026 still open), circuit breaker, `scraper/manual_tabs/` gitignored, `scraper/stage_pages.py` allowlist.

## 5. Verification
- Always invoke `.venv` on Windows (`.\.venv\Scripts\python.exe`, `.\.venv\Scripts\pytest.exe`):
  ```powershell
  .\.venv\Scripts\pytest.exe scraper\tests -q
  ```
- **Current status**: **98 passed** (`0.58s`), `git diff -- CNAME` empty (`CNAME` untouched).
