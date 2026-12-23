# Project Rules: Debater Profile & Rating Site

## Hosting, Safety & Privacy
- Hosting: GitHub Pages (static frontend only).
- CRITICAL: NEVER delete, move, or modify the `CNAME` file in the root directory.
- Architecture: Offline Python scraper generates static JSON (`data/debaters.json` and `data/motion_tags.json`). The frontend reads these JSON files client-side. No live scraping or client-side API calls on user search.
- Secrets: Read `GEMINI_API_KEY` (and optional `GEMINI_MODEL`) from environment variables only. NEVER hardcode API keys or expose them in frontend code or committed files.
- Privacy: Include a discreet "Request Profile Removal" opt-out link on the frontend and keep a simple opt-out check in the pipeline so removed profiles are not re-added on subsequent runs.

## Local Environment
- On Windows, always invoke `.venv\Scripts\python.exe` (and `.venv\Scripts\pytest.exe`) directly rather than bare `python` or `python3`, which can hit legacy `C:\Python27` or Microsoft Store stubs.
- Target Python 3.14 in `.venv` when possible to stay aligned with GitHub Actions `ubuntu-latest`.

## Scraping Etiquette & Resilience
- Keep Tabbycat tournament sources configurable in `scraper/sources.json`.
- Respect `robots.txt` directives (`Disallow`, `Crawl-delay`).
- Use sequential (single-threaded) requests with polite delays (5–15s on small hosts such as `statistiky.debatovani.cz`), timeouts, and error handling/backoff on `HTTP 429` or `5xx` responses. If a tournament URL is dead or its speaker tab is private, log it and skip it without crashing the pipeline.
- Cache raw HTML/JSON responses locally during development so parser debugging runs offline without repeatedly hitting live servers.
- Do not guess round-to-motion links when ballots are hidden, motion vetoes apply, or the link is ambiguous—set `motion_id = null` and log it.

## Data & Math Rules
- Name Matching: Always normalize Czech diacritics (e.g., `č -> c`, `š -> s`, `ř -> r`, `á -> a`) and lowercase for search indexing and cross-source merging. Always preserve the original diacritic spelling for display.
- Score Normalization: Never average raw WSDC and BP speaker points together. Compute per-tournament z-scores (relative to that tournament's mean and standard deviation) before combining them into a unified 0–99 FIFA-style rating.

## Motion Topic Tagging Rules
- Tag ONLY by substantive **topic domain**, strictly using this closed 14-topic enum:
  `Economics`, `International Relations & Military`, `Politics`, `Law & Criminal Justice`, `Science & Technology`, `Health & Bioethics`, `Environment`, `Social Justice & Identity`, `Education & Academia`, `Philosophy & Religion`, `Culture & Relationships`, `Media & Arts`, `Sports`, `Other`.
- NEVER output debate-format or motion-mechanic tags (strictly forbidden: `Proposal`, `Policy`, `Value`, `Actor`, `Regret`, `THW`, `THBT`, `THS`, `Prepared`, `Impromptu`).
- Use multi-label classification: 1 `primary_topic` (required) + up to 1 `secondary_topic` (nullable, must differ from `primary_topic`, included only if genuinely central). Pass `infoslide` alongside `motion_text` when available, and classify both Czech and English motions into the same English enum.
- Overlap disambiguation:
  - `Social Justice & Identity` (gender equality/feminism, racial/ethnic/Indigenous/disability/LGBTQ+ rights, systemic inequality, activism, class) vs. `Culture & Relationships` (traditions, national identity, heritage, everyday norms, family, marriage, dating, romance, personal sexuality).
  - `Media & Arts` (journalism, social media, advertising, entertainment industry, film, music, literature, fine art, museums, censorship) vs. `Culture & Relationships` (customs, heritage, norms, interpersonal/romantic life).
  - `Health & Bioethics` (healthcare systems, pandemics, abortion, euthanasia, organ markets, pharma, mental health) vs. `Philosophy & Religion` (abstract ethics, morality, faith, secularism, organized religion).
  - `International Relations & Military` (diplomacy, treaties, sanctions, NATO, warfare, defense, conscription, weapons) vs. `Politics` (domestic elections, parties, democracy, public institutions).
  - `Other` is only for motions that genuinely fit none of the 13 substantive buckets; NEVER surface `Other` in `strong_suits` or `weak_suits`.
- Always cache classifications in `data/motion_tags.json` keyed by SHA-256 hash of normalized lowercase `(motion_text + "\n" + infoslide)`. Never re-call the LLM API for an already-cached motion unless `--force-retag` is explicitly passed.
- Tagging implementation: Use the `google-genai` SDK (`client.interactions.create`) with the model configurable via `GEMINI_MODEL` (defaulting to `gemini-3.5-flash-lite`). Enforce the closed 14-topic enum via Pydantic structured JSON output and validate both `confidence` (`0.0`–`1.0`) and `secondary_topic != primary_topic` in Pydantic after parsing. Include an `--export-untagged` mode for offline inspection/tagging without an API key.
- Strong/Weak Suits math: Attribute each tagged speech's tournament-normalized z-score with weight `1.0` for `primary_topic` and `0.5` for `secondary_topic`. Compute `adjusted_delta` relative to the speaker's own overall z-score using Empirical Bayes shrinkage:
  `adjusted_delta = (effective_weight / (effective_weight + 3.0)) * (topic_avg_z - speaker_overall_z)`
  Keep `MIN_TOPIC_SPEECHES = 3` as a configurable constant. Populate `strong_suits` (up to top 2 non-`Other` topics with `adjusted_delta > 0.15`) and `weak_suits` (up to bottom 2 non-`Other` topics with `adjusted_delta < -0.15`) only when `speeches_count >= MIN_TOPIC_SPEECHES` (otherwise return empty arrays).

## Code Style & Testing
- Keep dependencies minimal. Do not install heavy frameworks unless approved in the plan.
- Always write and run `pytest` unit tests covering name normalization, WSDC/BP z-score math, 0–99 rating mapping, Pydantic motion-tag validation (accepting all 14 canonical labels, rejecting forbidden mechanic labels, rejecting old unmerged labels, and rejecting `secondary_topic == primary_topic`), cache-hit skipping, multi-label weighting, `Other` exclusion from suits, and Empirical Bayes shrinkage.

## Phase 2.5+ Scope, Identity & Status Rules
- `greybox_only` export rule: Keep ALL speakers (including non-Greybox international opponents) when computing Tabbycat tournament means, standard deviations, and z-scores. Filter down to debaters with at least 1 logged debate on `statistiky.debatovani.cz` (Greybox) ONLY at the final export step for `data/debaters.json`.
- Tagging scope: Skip calling the Gemini tagger for any Tabbycat motion that has zero Greybox-matched speeches (log it as skipped rather than tagging unused rooms).
- Historical collision guard: Before merging a Tabbycat speaker into a Greybox profile by normalized name, verify career-year overlap. If the Tabbycat tournament year falls more than 4 years outside that Greybox debater's recorded debate span, or if multiple Greybox profiles share the same normalized name, do NOT auto-merge — log the candidate to `scraper/unmatched.log`.
- Preserve `last_active_year` per debater in `data/debaters.json`.
- Special tournament stars: Count distinct tournament editions where the debater actually spoke (not speeches, duplicate tabs, or judge roles), controlled strictly by explicit `"special_event": "wsdc" | "eurosdc" | null` in `scraper/sources.json` (never infer from tournament names). `wsdc_count >= 1` overrides EuroSDC completely (`wsdc_count` gold stars); otherwise `eurosdc_count >= 1` shows 1 silver star.
- Career IB (`Individuální body`): Store `total_ib` (`float | null`) and `ib_tier` using gap-free half-open intervals: `null` or `< 25` → `"white"`, `25–<50` → `"bronze"`, `50–<100` → `"silver"`, `100–<250` → `"gold"`, `>= 250` → `"ruby"`. Guard HTML selectors against missing `h2#ibody` sections.
- Opt-out list: If `scraper/opt_out.txt` exists, ignore blank lines and `#` comments, and exclude any listed normalized name or `clovek_id` from `data/debaters.json` on every run.