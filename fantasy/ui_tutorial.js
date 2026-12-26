/**
 * Visual Paginated Rules Deck (Page 1..N with bottom arrows) &
 * 2-Phase Active Spotlight Coach-Mark Tour for Buzernat v4.0 Fantasy.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { clear, el, renderShieldToken, svgIcon } from "./ui_dom.js?v=10";
import { sfx } from "./ui_motion.js?v=11";

// ---------------------------------------------------------------------------
// 1. Visual Paginated Rules Card Deck (Replaces dense wall-of-text Rules modal)
// ---------------------------------------------------------------------------

const DEMO_CAPTAIN = { id: "_rc1", display_name: "Captain", overall_rating: 89, wsdc_count: 0, eurosdc_count: 1, ib_tier: "gold" };
const DEMO_STAR = { id: "_rc2", display_name: "WSDC Star", overall_rating: 97, wsdc_count: 2, ib_tier: "ruby" };
const DEMO_VALUE = { id: "_rc3", display_name: "Sleeper", overall_rating: 78, wsdc_count: 0, ib_tier: "silver" };

const SPEAKER_TIERS = [
  { label: "Below Avg", z: "< 0.00σ", pts: "0", pct: 6, tone: "muted" },
  { label: "Above Avg", z: "0.00 – 0.49σ", pts: "+1", pct: 18, tone: "blue" },
  { label: "Solid", z: "0.50 – 0.99σ", pts: "+2", pct: 32, tone: "blue" },
  { label: "Strong", z: "1.00 – 1.49σ", pts: "+3", pct: 46, tone: "blue" },
  { label: "Top", z: "1.50 – 1.99σ", pts: "+5", pct: 66, tone: "lime" },
  { label: "Elite", z: "2.00 – 2.49σ", pts: "+7", pct: 84, tone: "lime" },
  { label: "Historic", z: "≥ 2.50σ", pts: "+9", pct: 100, tone: "lime" },
];

function buildPage1Squad() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-squad");
  const topRow = el("div", "f-tut-mini-cap-row");
  const capWrap = el("div", "f-tut-mini-slot is-cap");
  capWrap.appendChild(renderShieldToken(DEMO_CAPTAIN, { size: "sm", isCaptain: true, interactive: false }));
  capWrap.appendChild(el("span", "f-tut-mini-tag mono is-lime", "2× CAPTAIN"));
  topRow.appendChild(capWrap);
  visual.appendChild(topRow);

  const flankRow = el("div", "f-tut-mini-flank-row");
  const s1 = el("div", "f-tut-mini-slot");
  s1.appendChild(renderShieldToken(DEMO_STAR, { size: "sm", interactive: false }));
  s1.appendChild(el("span", "f-tut-mini-tag mono is-warn", "WSDC ★ · NO C"));
  flankRow.appendChild(s1);

  const s2 = el("div", "f-tut-mini-slot");
  s2.appendChild(renderShieldToken(DEMO_VALUE, { size: "sm", interactive: false }));
  s2.appendChild(el("span", "f-tut-mini-tag mono", "STARTER"));
  flankRow.appendChild(s2);
  visual.appendChild(flankRow);

  const benchRow = el("div", "f-tut-mini-bench mono");
  benchRow.appendChild(el("span", "f-tut-mini-pill", "1ST SUB"));
  benchRow.appendChild(el("span", "f-tut-mini-pill", "2ND SUB"));
  benchRow.appendChild(el("span", "f-tut-mini-pill is-lime", "100.0M CAP"));
  visual.appendChild(benchRow);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "01 · YOUR SQUAD"));
  copy.appendChild(el("h3", "f-tut-heading", "Draft 5 Active Debaters Under 100M"));
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Pick 3 Starters (including your 2× Captain) plus 2 Bench Auto-Subs from active debaters with at least 2 prior tournaments."
    )
  );
  const callout = el("div", "f-tut-callout tone-orange");
  callout.appendChild(svgIcon("crown", 15));
  callout.appendChild(
    el(
      "span",
      "",
      "Captain Rule: Only non-WSDC-starred debaters can wear the 2× armband. WSDC ★/☆ stars can still start or sit on your bench."
    )
  );
  copy.appendChild(callout);
  wrap.appendChild(copy);

  return wrap;
}

function buildPage2Scoring() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-scoring");
  const statStrip = el("div", "f-tut-score-pills");

  const p1 = el("div", "f-tut-score-pill");
  p1.appendChild(el("strong", "mono is-lime", "+2"));
  p1.appendChild(el("span", "", "Attendance (≥ 2 rounds)"));
  statStrip.appendChild(p1);

  const p2 = el("div", "f-tut-score-pill");
  p2.appendChild(el("strong", "mono is-blue", "+1 / win"));
  p2.appendChild(el("span", "", "KP & WSDC (+1.5 1st / +0.75 2nd BP)"));
  statStrip.appendChild(p2);
  visual.appendChild(statStrip);

  const ladder = el("div", "f-tut-ladder");
  ladder.appendChild(el("div", "f-tut-ladder-head mono", "SPEAKER PERFORMANCE VS. TOURNAMENT AVG"));
  SPEAKER_TIERS.forEach((tier) => {
    const row = el("div", "f-tut-ladder-row mono");
    row.appendChild(el("span", "f-tut-ladder-lbl", tier.label));
    row.appendChild(el("span", "f-tut-ladder-z", tier.z));
    const track = el("div", "f-tut-ladder-track");
    const fill = el("div", `f-tut-ladder-fill tone-${tier.tone}`);
    fill.style.width = `${tier.pct}%`;
    track.appendChild(fill);
    row.appendChild(track);
    row.appendChild(el("strong", `f-tut-ladder-pts tone-${tier.tone}`, tier.pts));
    ladder.appendChild(row);
  });
  visual.appendChild(ladder);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-blue", "02 · SCORING"));
  copy.appendChild(el("h3", "f-tut-heading", "Every Round & Speaker Point Counts"));
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Each active starter scores from Attendance, Round Wins, and how far above the tournament average they spoke (z-score). Your Captain doubles their total."
    )
  );
  wrap.appendChild(copy);

  return wrap;
}

function buildPage3SubsTransfers() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-flow");
  const flow = el("div", "f-tut-flow-diagram");

  const boxA = el("div", "f-tut-flow-box is-muted");
  boxA.appendChild(el("span", "mono f-tut-flow-kicker", "STARTER"));
  boxA.appendChild(el("strong", "", "0 Rounds (DNP)"));
  flow.appendChild(boxA);

  flow.appendChild(el("span", "f-tut-flow-arrow mono", "→"));

  const boxB = el("div", "f-tut-flow-box is-lime");
  boxB.appendChild(el("span", "mono f-tut-flow-kicker", "AUTO-SUB ↑"));
  boxB.appendChild(el("strong", "", "1st Active Sub Steps In"));
  flow.appendChild(boxB);
  visual.appendChild(flow);

  const chips = el("div", "f-tut-stat-grid");
  [
    { k: "1 FREE", v: "Transfer per split", tone: "lime" },
    { k: "−8 PTS", v: "Each extra swap", tone: "orange" },
    { k: "FREE", v: "Reordering your 5", tone: "blue" },
    { k: "LOCK", v: "Server-side deadline", tone: "neutral" },
  ].forEach((c) => {
    const card = el("div", `f-tut-mini-stat tone-${c.tone}`);
    card.appendChild(el("strong", "mono", c.k));
    card.appendChild(el("span", "", c.v));
    chips.appendChild(card);
  });
  visual.appendChild(chips);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "03 · SUBS & TRANSFERS"));
  copy.appendChild(el("h3", "f-tut-heading", "Auto-Subs Have Your Back"));
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "If a starter skips a tournament (0 rounds), your 1st available bench sub steps in automatically — and if your Captain misses out, the 2× armband passes to the first eligible active starter."
    )
  );
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Swapping roles among your 5 debaters is always free. Buying a new debater uses your 1 Free Transfer per split (extra swaps cost −8 pts)."
    )
  );
  wrap.appendChild(copy);

  return wrap;
}

function buildPage4Finales() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-finales");
  const cardW = el("div", "f-tut-finale-card tone-blue");
  cardW.appendChild(el("span", "f-eyebrow mono is-blue", "WINTER FINALE"));
  cardW.appendChild(el("strong", "f-tut-finale-title", "Czech NT Tryouts"));
  const wRows = el("div", "f-tut-finale-rows mono");
  wRows.appendChild(el("div", "", "+20 pts · National Team (WSDC)"));
  wRows.appendChild(el("div", "", "+10 pts · EuroSDC Selected / Backup"));
  wRows.appendChild(el("div", "", "+5 pts  · Tryouts Attendee"));
  cardW.appendChild(wRows);
  visual.appendChild(cardW);

  const cardS = el("div", "f-tut-finale-card tone-lime");
  cardS.appendChild(el("span", "f-eyebrow mono is-lime", "SUMMER FINALES"));
  cardS.appendChild(el("strong", "f-tut-finale-title", "Championship Multipliers"));
  const sRows = el("div", "f-tut-finale-rows mono");
  sRows.appendChild(el("div", "", "1.5× · EuroSDC Total Score"));
  sRows.appendChild(el("div", "", "2.0× · WSDC Total Score"));
  cardS.appendChild(sRows);
  visual.appendChild(cardS);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-orange", "04 · BIG EVENTS"));
  copy.appendChild(el("h3", "f-tut-heading", "Split Finales Swing Standings"));
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Save a Free Transfer or plan your roster around high-stakes split finales: Tryouts selection bonuses double with Captain 2×, and Summer international championships apply 1.5× (EuroSDC) and 2.0× (WSDC) multipliers."
    )
  );
  wrap.appendChild(copy);

  return wrap;
}

function buildPage5Pickems() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-pickems");
  const mockQ = el("div", "f-tut-pk-mock");
  const mockTop = el("div", "f-tut-pk-top");
  mockTop.appendChild(el("span", "f-tut-pk-num mono", "01"));
  mockTop.appendChild(el("span", "f-tut-pk-q", "Will the finals break before 22:00?"));
  mockQ.appendChild(mockTop);
  const mockOpts = el("div", "f-tut-pk-opts");
  const optY = el("span", "f-tut-pk-opt is-selected");
  optY.appendChild(svgIcon("check", 12));
  optY.appendChild(el("span", "", "Yes"));
  mockOpts.appendChild(optY);
  mockOpts.appendChild(el("span", "f-tut-pk-opt", "No"));
  mockQ.appendChild(mockOpts);
  visual.appendChild(mockQ);

  const prizeBanner = el("div", "f-tut-pk-prize mono");
  prizeBanner.appendChild(svgIcon("swap", 15));
  prizeBanner.appendChild(el("span", "", "#1 IN YOUR LEAGUE → +1 FREE TRANSFER"));
  visual.appendChild(prizeBanner);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "05 · PICK'EMS"));
  copy.appendChild(el("h3", "f-tut-heading", "Predict Weekend Drama, Win Free Swaps"));
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Pick'ems give 0 direct Fantasy points — they exist for bragging rights and winning +1 extra Free Transfer (saving −8 pts). Every tap auto-saves immediately, even before you finish drafting your squad."
    )
  );
  copy.appendChild(
    el(
      "p",
      "f-tut-desc",
      "Numeric tiebreakers settle #1 ties; unanimous identical ballots in 3+ player leagues void the bonus transfer."
    )
  );
  wrap.appendChild(copy);

  return wrap;
}

const RULES_PAGES = [
  buildPage1Squad,
  buildPage2Scoring,
  buildPage3SubsTransfers,
  buildPage4Finales,
  buildPage5Pickems,
];

export function renderRulesCarouselModal(
  modalEl,
  {
    isOpen = false,
    page = 0,
    canReplayTour = false,
    onPageChange,
    onClose,
    onReplayTour,
  }
) {
  if (!modalEl) return;
  if (!isOpen) {
    modalEl.classList.add("hidden");
    if (modalEl._keyHandler) {
      window.removeEventListener("keydown", modalEl._keyHandler);
      modalEl._keyHandler = null;
    }
    return;
  }

  const total = RULES_PAGES.length;
  const idx = Math.max(0, Math.min(total - 1, Number(page) || 0));

  modalEl.classList.remove("hidden");
  clear(modalEl);

  const card = el("div", "f-modal-card f-tut-modal-card");

  // Header
  const head = el("div", "f-modal-head f-tut-head");
  const headLeft = el("div");
  headLeft.appendChild(el("div", "f-eyebrow mono", "HOW TO PLAY · VISUAL GUIDE"));
  headLeft.appendChild(el("h2", "f-modal-title", "Buzernat Fantasy Guide"));
  head.appendChild(headLeft);

  const headRight = el("div", "f-tut-head-actions");
  if (canReplayTour && onReplayTour) {
    const tourBtn = el("button", "f-mini-btn", "Replay Tour");
    tourBtn.type = "button";
    tourBtn.addEventListener("click", () => {
      sfx.pick();
      onReplayTour();
    });
    headRight.appendChild(tourBtn);
  }
  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close guide");
  closeBtn.appendChild(svgIcon("close", 16));
  closeBtn.addEventListener("click", () => {
    sfx.pick();
    if (onClose) onClose();
  });
  headRight.appendChild(closeBtn);
  head.appendChild(headRight);
  card.appendChild(head);

  // Slide body with horizontal swipe support
  const body = el("div", "f-tut-stage");
  body.appendChild(RULES_PAGES[idx]());

  let swipeStartX = null;
  let swipeStartY = null;
  body.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length !== 1) return;
      swipeStartX = ev.touches[0].clientX;
      swipeStartY = ev.touches[0].clientY;
    },
    { passive: true }
  );
  body.addEventListener(
    "touchend",
    (ev) => {
      if (swipeStartX === null || ev.changedTouches.length !== 1) return;
      const dx = ev.changedTouches[0].clientX - swipeStartX;
      const dy = ev.changedTouches[0].clientY - swipeStartY;
      swipeStartX = null;
      swipeStartY = null;
      if (Math.abs(dx) < 42 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (dx < 0 && idx < total - 1 && onPageChange) {
        sfx.pick();
        onPageChange(idx + 1);
      } else if (dx > 0 && idx > 0 && onPageChange) {
        sfx.pick();
        onPageChange(idx - 1);
      }
    },
    { passive: true }
  );
  card.appendChild(body);

  // Bottom arrow navigation bar (Page 1 .. Page N)
  const nav = el("div", "f-tut-nav");

  const prevBtn = el("button", "f-btn f-btn-secondary f-tut-arrow-btn");
  prevBtn.type = "button";
  prevBtn.disabled = idx === 0;
  prevBtn.setAttribute("aria-label", "Previous page");
  prevBtn.appendChild(el("span", "mono", "←"));
  prevBtn.appendChild(el("span", "f-tut-arrow-lbl", "Prev"));
  prevBtn.addEventListener("click", () => {
    if (idx > 0 && onPageChange) {
      sfx.pick();
      onPageChange(idx - 1);
    }
  });
  nav.appendChild(prevBtn);

  const center = el("div", "f-tut-nav-center");
  const dots = el("div", "f-tut-dots");
  for (let i = 0; i < total; i += 1) {
    const dot = el("button", `f-tut-dot${i === idx ? " is-active" : ""}`);
    dot.type = "button";
    dot.setAttribute("aria-label", `Go to page ${i + 1}`);
    dot.setAttribute("aria-current", i === idx ? "step" : "false");
    dot.addEventListener("click", () => {
      if (i !== idx && onPageChange) {
        sfx.pick();
        onPageChange(i);
      }
    });
    dots.appendChild(dot);
  }
  center.appendChild(dots);
  center.appendChild(el("span", "f-tut-page-num mono", `${idx + 1} / ${total}`));
  nav.appendChild(center);

  const isLast = idx === total - 1;
  const nextBtn = el("button", `f-btn ${isLast ? "f-btn-primary" : "f-btn-secondary"} f-tut-arrow-btn`);
  nextBtn.type = "button";
  nextBtn.setAttribute("aria-label", isLast ? "Finish guide" : "Next page");
  nextBtn.appendChild(el("span", "f-tut-arrow-lbl", isLast ? "Done" : "Next"));
  if (!isLast) nextBtn.appendChild(el("span", "mono", "→"));
  nextBtn.addEventListener("click", () => {
    sfx.pick();
    if (isLast) {
      if (onClose) onClose();
    } else if (onPageChange) {
      onPageChange(idx + 1);
    }
  });
  nav.appendChild(nextBtn);
  card.appendChild(nav);

  modalEl.appendChild(card);

  // Keyboard navigation (← / → / Esc)
  if (modalEl._keyHandler) {
    window.removeEventListener("keydown", modalEl._keyHandler);
  }
  modalEl._keyHandler = (ev) => {
    if (modalEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (onClose) onClose();
    } else if (ev.key === "ArrowRight" && idx < total - 1 && onPageChange) {
      ev.preventDefault();
      sfx.pick();
      onPageChange(idx + 1);
    } else if (ev.key === "ArrowLeft" && idx > 0 && onPageChange) {
      ev.preventDefault();
      sfx.pick();
      onPageChange(idx - 1);
    }
  };
  window.addEventListener("keydown", modalEl._keyHandler);
}

// ---------------------------------------------------------------------------
// 2. Two-Phase Active UI Spotlight Tour
//    Phase 1 (3 steps during Initial Draft): Pitch/Captain, Budget, Market & "Hot"
//    Phase 2 (2 steps right after first squad saved): Next Tournament, Pick'ems & League
// ---------------------------------------------------------------------------

function resolveVisibleTarget(selectors) {
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const rect = node.getBoundingClientRect();
    if (rect.width > 8 && rect.height > 8) return node;
  }
  return null;
}

export function getSpotlightSteps(phase, { hasLeague = false } = {}) {
  if (phase === 1) {
    return [
      {
        id: "draft_pitch",
        kicker: "QUICK GUIDE · 1 OF 3",
        title: "Your Pitch & 2× Captain",
        body:
          "Draft 3 Starters + 2 Bench Auto-Subs. Your top Captain scores 2× points — WSDC-starred debaters (★ / ☆) cannot wear the Captain armband.",
        selectors: [".f-formation-captain-row", "#pitch-mount"],
      },
      {
        id: "draft_budget",
        kicker: "QUICK GUIDE · 2 OF 3",
        title: "100.0M Salary Cap",
        body:
          "Build all 5 slots within 100.0M. Top-rated stars cost more, so mix heavy hitters with affordable value picks.",
        selectors: [".f-tel-budget-wide", ".f-telemetry-strip-v2", "#pitch-mount"],
      },
      {
        id: "draft_market",
        kicker: "QUICK GUIDE · 3 OF 3",
        title: "Tap or Drag Any Row · 'Hot' Form",
        body:
          "Tap anywhere on a debater row to draft instantly — or drag any row onto a specific slot (tap ↗ for full Analytics). '🔥 Hot' badges highlight debaters outperforming their own average lately.",
        selectors: [".f-pitch-mkt-btn", ".f-market-panel", "#market-mount"],
      },
    ];
  }

  return [
    {
      id: "hub_tournament",
      kicker: "UNLOCKED · 1 OF 2",
      title: "Next Tournament & Lock Timer",
      body:
        "Your squad is saved! Here is the next scheduled tournament and its lock deadline — you can freely reorder or adjust before lock.",
      selectors: ["#tournament-hero-mount .f-event-hero", "#tournament-hero-mount"],
    },
    {
      id: "hub_tabs",
      kicker: "UNLOCKED · 2 OF 2",
      title: "Pick'ems & Friend Leagues",
      body: hasLeague
        ? "Switch to Pick'ems to make auto-saved weekend predictions (+1 Free Transfer for #1 in your league), and track your friends in the League tab."
        : "Switch to Pick'ems for auto-saved weekend predictions (+1 Free Transfer for #1), and join or create a Friend League to compete together!",
      selectors: [".f-tabs"],
      showLeagueCta: !hasLeague,
    },
  ];
}

export function renderSpotlightTour(
  overlayEl,
  {
    active = false,
    phase = 1,
    stepIndex = 0,
    hasLeague = false,
    onNext,
    onBack,
    onSkip,
    onOpenLeague,
  }
) {
  if (!overlayEl) return;

  const cleanupListeners = () => {
    if (overlayEl._repositionHandler) {
      window.removeEventListener("resize", overlayEl._repositionHandler);
      window.removeEventListener("scroll", overlayEl._repositionHandler, true);
      overlayEl._repositionHandler = null;
    }
    if (overlayEl._keyHandler) {
      window.removeEventListener("keydown", overlayEl._keyHandler);
      overlayEl._keyHandler = null;
    }
  };

  if (!active) {
    cleanupListeners();
    overlayEl.classList.add("hidden");
    clear(overlayEl);
    return;
  }

  const steps = getSpotlightSteps(phase, { hasLeague });
  const idx = Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0));
  const step = steps[idx];
  const isLast = idx === steps.length - 1;

  overlayEl.classList.remove("hidden");
  clear(overlayEl);

  const backdrop = el("div", "f-tour-backdrop");
  overlayEl.appendChild(backdrop);

  const spotlight = el("div", "f-tour-spotlight");
  spotlight.setAttribute("aria-hidden", "true");
  overlayEl.appendChild(spotlight);

  const card = el("div", "f-tour-card");
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", "true");
  card.setAttribute("aria-label", step.title);

  const head = el("div", "f-tour-card-head");
  head.appendChild(el("span", "f-eyebrow mono is-lime", step.kicker));
  const skipBtn = el("button", "f-tour-skip mono", "Skip");
  skipBtn.type = "button";
  skipBtn.addEventListener("click", () => {
    sfx.pick();
    if (onSkip) onSkip();
  });
  head.appendChild(skipBtn);
  card.appendChild(head);

  card.appendChild(el("h3", "f-tour-title", step.title));
  card.appendChild(el("p", "f-tour-body", step.body));

  if (step.showLeagueCta && onOpenLeague) {
    const lgBtn = el("button", "f-btn f-btn-secondary f-tour-league-cta");
    lgBtn.type = "button";
    lgBtn.appendChild(svgIcon("users", 14));
    lgBtn.appendChild(el("span", "", "Create or Join Friend League"));
    lgBtn.addEventListener("click", () => {
      sfx.pick();
      onOpenLeague();
    });
    card.appendChild(lgBtn);
  }

  const foot = el("div", "f-tour-foot");
  const dots = el("div", "f-tut-dots");
  steps.forEach((_, i) => {
    dots.appendChild(el("span", `f-tut-dot is-static${i === idx ? " is-active" : ""}`));
  });
  foot.appendChild(dots);

  const btns = el("div", "f-tour-btns");
  if (idx > 0) {
    const backBtn = el("button", "f-mini-btn", "← Back");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      sfx.pick();
      if (onBack) onBack();
    });
    btns.appendChild(backBtn);
  }
  const nextBtn = el(
    "button",
    "f-btn f-btn-primary f-tour-next",
    isLast ? (phase === 1 ? "Start Drafting →" : "Got It ✓") : "Next →"
  );
  nextBtn.type = "button";
  nextBtn.addEventListener("click", () => {
    sfx.pick();
    if (onNext) onNext();
  });
  btns.appendChild(nextBtn);
  foot.appendChild(btns);
  card.appendChild(foot);

  overlayEl.appendChild(card);

  const positionElements = (shouldScroll = false) => {
    const target = resolveVisibleTarget(step.selectors);
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 14;

    if (!target) {
      spotlight.classList.add("is-hidden");
      backdrop.classList.add("is-solid");
      card.style.left = "50%";
      card.style.top = "50%";
      card.style.transform = "translate(-50%, -50%)";
      return;
    }

    if (shouldScroll) {
      const r0 = target.getBoundingClientRect();
      if (r0.top < 72 || r0.bottom > vh - 120) {
        target.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }

    const rect = target.getBoundingClientRect();
    const pad = 8;
    const sx = Math.max(4, rect.left - pad);
    const sy = Math.max(4, rect.top - pad);
    const sw = Math.min(vw - sx - 4, rect.width + pad * 2);
    const sh = Math.min(vh - sy - 4, rect.height + pad * 2);

    spotlight.classList.remove("is-hidden");
    backdrop.classList.remove("is-solid");
    spotlight.style.left = `${sx.toFixed(1)}px`;
    spotlight.style.top = `${sy.toFixed(1)}px`;
    spotlight.style.width = `${Math.max(24, sw).toFixed(1)}px`;
    spotlight.style.height = `${Math.max(24, sh).toFixed(1)}px`;

    // Measure card and position cleanly without overflowing viewport
    card.style.transform = "none";
    const cardW = Math.min(350, vw - margin * 2);
    card.style.width = `${cardW}px`;
    const cardH = card.offsetHeight || 190;

    const spaceBelow = vh - (sy + sh) - margin;
    const spaceAbove = sy - margin;
    const spaceRight = vw - (sx + sw) - margin;
    const spaceLeft = sx - margin;

    let cx;
    let cy;
    if (spaceBelow >= cardH + 12) {
      cy = sy + sh + 12;
      cx = Math.max(margin, Math.min(vw - cardW - margin, sx + sw / 2 - cardW / 2));
    } else if (spaceAbove >= cardH + 12) {
      cy = sy - cardH - 12;
      cx = Math.max(margin, Math.min(vw - cardW - margin, sx + sw / 2 - cardW / 2));
    } else if (spaceLeft >= cardW + 14) {
      cx = sx - cardW - 14;
      cy = Math.max(margin, Math.min(vh - cardH - margin, sy + sh / 2 - cardH / 2));
    } else if (spaceRight >= cardW + 14) {
      cx = sx + sw + 14;
      cy = Math.max(margin, Math.min(vh - cardH - margin, sy + sh / 2 - cardH / 2));
    } else {
      cx = Math.max(margin, (vw - cardW) / 2);
      cy = Math.max(margin, vh - cardH - margin - 64);
    }

    card.style.left = `${cx.toFixed(1)}px`;
    card.style.top = `${cy.toFixed(1)}px`;
  };

  positionElements(true);
  window.setTimeout(() => positionElements(false), 260);

  cleanupListeners();
  overlayEl._repositionHandler = () => positionElements(false);
  window.addEventListener("resize", overlayEl._repositionHandler);
  window.addEventListener("scroll", overlayEl._repositionHandler, true);

  overlayEl._keyHandler = (ev) => {
    if (overlayEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (onSkip) onSkip();
    } else if (ev.key === "ArrowRight" || ev.key === "Enter") {
      ev.preventDefault();
      sfx.pick();
      if (onNext) onNext();
    } else if (ev.key === "ArrowLeft" && idx > 0 && onBack) {
      ev.preventDefault();
      sfx.pick();
      onBack();
    }
  };
  window.addEventListener("keydown", overlayEl._keyHandler);
}
