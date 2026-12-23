# Project Rules: Debater Profile & Rating Site

## Hosting & Safety
- Hosting: GitHub Pages (static frontend only).
- CRITICAL: NEVER delete, move, or modify the `CNAME` file in the root directory.
- Architecture: Offline Python scraper generates static JSON (`data/debaters.json`). The frontend reads this JSON client-side. No live scraping on user search.

## Data & Math Rules
- Name Matching: Always normalize Czech diacritics (e.g., `č -> c`, `š -> s`, `ř -> r`, `á -> a`) and lowercase for search indexing and cross-source merging. Always preserve the original diacritic spelling for display.
- Score Normalization: Never average raw WSDC and BP speaker points together. Compute per-tournament z-scores (relative to that tournament's mean and standard deviation) before combining them into a unified 0–99 FIFA-style rating.
- Resilience: Wrap all network requests in error handling with timeouts. If a tournament URL is dead or its speaker tab is private, log it and skip it without crashing the pipeline.

## Code Style
- Keep dependencies minimal. Do not install heavy frameworks unless approved in the plan.
- Always write and run `pytest` unit tests for math and name-normalization logic.