/**
 * Visual Paginated Rules Deck (Page 1..5 with bottom arrows, bullet points) &
 * 2-Phase Learn-by-Doing Interactive Guide for Buzernat v4.0 Fantasy.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { clear, el, renderShieldToken, svgIcon } from "./ui_dom.js?v=10";
import { sfx } from "./ui_motion.js?v=11";

// Helper: clean bullet list (supports plain strings or { bold, text } items)
function buildBulletList(items, className = "f-tut-bullets") {
  const ul = el("ul", className);
  items.forEach((item) => {
    const li = el("li", "");
    if (typeof item === "string") {
      li.textContent = item;
    } else if (item && typeof item === "object") {
      if (item.bold) li.appendChild(el("strong", "", item.bold));
      if (item.text) li.appendChild(document.createTextNode(item.text));
    }
    ul.appendChild(li);
  });
  return ul;
}

// ---------------------------------------------------------------------------
// 1. Visual Paginated Rules Card Deck (Page 1..5 with bottom arrows)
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
  copy.appendChild(el("h3", "f-tut-heading", "5 Active Debaters · 100.0M Cap"));
  copy.appendChild(
    buildBulletList([
      { bold: "3 Starters + 2 Substitutes", text: " drafted from active debaters (≥ 2 tournaments)." },
      { bold: "Captain earns 2× points", text: " — WSDC debaters (past ★ or upcoming ☆) cannot be Captain." },
      { bold: "Tap or drag any row", text: " in the market straight onto your pitch." },
    ])
  );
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
  copy.appendChild(el("h3", "f-tut-heading", "How Your Starters Score"));
  copy.appendChild(
    buildBulletList([
      { bold: "Attendance + Wins + Speaker Tier", text: " combine for each active starter." },
      { bold: "Captain 2×", text: " doubles that debater's entire matchday score." },
    ])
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
  boxA.appendChild(el("strong", "", "Skips Event (DNP)"));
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
  copy.appendChild(el("h3", "f-tut-heading", "Auto-Subs & Transfers"));
  copy.appendChild(
    buildBulletList([
      { bold: "Auto-Subs:", text: " if a starter skips a tournament, your 1st available bench sub steps in automatically." },
      { bold: "Captain fallback:", text: " if your Captain skips, 2× passes to your first eligible active starter." },
      { bold: "Free reordering:", text: " moving your 5 debaters around is always free; new buys use Free Transfers (−8 pts extra)." },
    ])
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
    buildBulletList([
      { bold: "Winter Tryouts:", text: " selection bonuses (+20 / +10 / +5) double with your 2× Captain." },
      { bold: "Summer Championships:", text: " EuroSDC scores 1.5× and WSDC scores 2.0×." },
    ])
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
  mockTop.appendChild(el("span", "f-tut-pk-q", "Will there be a team with a perfect 5-0 score?"));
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
  copy.appendChild(el("h3", "f-tut-heading", "Weekend Pick'ems"));
  copy.appendChild(
    buildBulletList([
      { bold: "0 direct Fantasy points", text: " — finish #1 in your league to bank +1 Free Transfer." },
      { bold: "Auto-saves every tap", text: " — even before you finish drafting your squad." },
      { bold: "Tiebreakers & fair play:", text: " numeric tiebreakers settle #1 ties; unanimous identical ballots in 3+ leagues void the bonus." },
    ])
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
    const tourBtn = el("button", "f-mini-btn", "Redo Tutorial");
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
// 2. Two-Phase Learn-by-Doing Interactive Guide (Zero-Lag Scroll Tracking)
// ---------------------------------------------------------------------------

function resolveVisibleTarget(selectors) {
  if (!Array.isArray(selectors) || selectors.length === 0) return null;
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
        id: "welcome",
        kicker: "WELCOME",
        title: "Welcome to Buzernat Fantasy!",
        centered: true,
        bullets: [
          { bold: "Build a 5-debater team", text: " from real active Czech debaters." },
          { bold: "Earn points every tournament", text: " for attendance, wins, and speaker scores." },
          { bold: "Compete with friends", text: " in private Leagues & weekend Pick'ems." },
        ],
        nextLabel: "Let's draft your team →",
        selectors: [],
      },
      {
        id: "try_draft",
        kicker: "1 / 4 · TRY IT OUT",
        title: "Build your team using debaters",
        interactive: true,
        interactiveKind: "draft_one",
        bullets: [
          { bold: "In BUZERNAT", text: ", you build your team out of real debaters — try doing that right now!" },
          { bold: "Tap or drag any row", text: " from the market onto your pitch (use ↗ for Analytics)." },
          { bold: "🔥 Hot badges", text: " flag debaters performing above their usual average lately." },
        ],
        nextLabel: "Next: Captain →",
        selectors: [".f-pitch-mkt-btn", ".f-market-panel", "#market-mount"],
      },
      {
        id: "captain_rule",
        kicker: "2 / 4 · CAPTAIN",
        title: "Pick your 2× Captain",
        bullets: [
          { bold: "Double points:", text: " your Captain earns 2× points every tournament." },
          { bold: "Beware!", text: " People who have been to WSDC (★) or are going to be (☆) cannot be Captains." },
          { bold: "Pick a strong non-WSDC debater", text: " here to maximize your score." },
        ],
        nextLabel: "Next: Substitutes →",
        selectors: [".f-formation-captain-row", "#pitch-mount"],
      },
      {
        id: "subs_rule",
        kicker: "3 / 4 · SUBSTITUTES",
        title: "Build a varied bench",
        bullets: [
          { bold: "Swap your roster anytime:", text: " your 2 substitutes let you rotate starters freely." },
          { bold: "Auto-Sub safety net:", text: " nobody attends every tournament — build a varied pool of subs so you always have a full team!" },
        ],
        nextLabel: "Next: Salary Cap →",
        selectors: [".f-bench-tray", "#pitch-mount"],
      },
      {
        id: "salary_cap",
        kicker: "4 / 4 · SALARY CAP",
        title: "Stay under 100.0M",
        bullets: [
          { bold: "100.0M total budget", text: " across all 5 debaters." },
          { bold: "Balance your squad:", text: " top stars cost more, so pair them with high-value sleepers." },
          { bold: "Hit SAVE at the bottom", text: " once all 5 slots are filled to unlock the rest of Fantasy!" },
        ],
        nextLabel: "Finish my team →",
        selectors: [".f-tel-budget-wide", ".f-telemetry-strip-v2", "#pitch-mount"],
      },
    ];
  }

  return [
    {
      id: "hub_tournament",
      kicker: "1 / 3 · UNLOCKED",
      title: "Your team is locked in!",
      bullets: [
        { bold: "Next Tournament:", text: " track the upcoming event and its lock countdown right here." },
        { bold: "Reordering is free", text: " before lock; you get 1 Free Transfer per split (−8 pts extra)." },
      ],
      nextLabel: "Next: Pick'ems →",
      selectors: ["#tournament-hero-mount .f-event-hero", "#tournament-hero-mount"],
    },
    {
      id: "hub_pickems_practice",
      kicker: "2 / 3 · TRY PICK'EMS",
      title: "Predict weekend drama",
      samplePickem: {
        prompt: "WILL THERE BE A TEAM WITH A PERFECT 5-0 SCORE THIS TOURNAMENT?",
        options: ["Yes", "No"],
      },
      bullets: [
        { bold: "Win +1 Free Transfer:", text: " finish #1 in your league's Pick'ems (0 direct Fantasy points)." },
        { bold: "Auto-saves instantly:", text: " try a sample question below!" },
      ],
      nextLabel: "Next: Leagues →",
      selectors: ['[data-tab-btn="pickems"]', ".f-tabs"],
    },
    {
      id: "hub_league",
      kicker: "3 / 3 · FRIEND LEAGUES",
      title: "Head into your League",
      bullets: [
        { bold: "Compete with friends:", text: " create a private league or join one with a 6-character code." },
        { bold: "Live scorecards:", text: " compare lineups, standings, and Pick'em accuracy after every tournament." },
      ],
      showLeagueCta: true,
      leagueCtaLabel: hasLeague ? "Go to My League →" : "Create or Join a League →",
      nextLabel: "Explore on my own",
      selectors: ['[data-tab-btn="league"]', ".f-tabs"],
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
    draftedCount = 0,
    samplePickemChoice = null,
    onSamplePickemSelect,
    onNext,
    onBack,
    onSkip,
    onOpenLeague,
  }
) {
  if (!overlayEl) return;

  const cleanupListeners = () => {
    if (overlayEl._rafId) {
      window.cancelAnimationFrame(overlayEl._rafId);
      overlayEl._rafId = 0;
    }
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
    overlayEl.classList.remove("is-interactive");
    clear(overlayEl);
    return;
  }

  const steps = getSpotlightSteps(phase, { hasLeague });
  const idx = Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0));
  const step = steps[idx];
  const isInteractive = Boolean(step.interactive);

  overlayEl.classList.remove("hidden");
  overlayEl.classList.toggle("is-interactive", isInteractive);
  clear(overlayEl);

  const backdrop = el("div", `f-tour-backdrop${isInteractive ? " is-passthrough" : ""}`);
  overlayEl.appendChild(backdrop);

  const spotlight = el("div", `f-tour-spotlight${isInteractive ? " is-interactive" : ""}`);
  spotlight.setAttribute("aria-hidden", "true");
  overlayEl.appendChild(spotlight);

  const card = el("div", `f-tour-card${step.centered ? " is-welcome" : ""}`);
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-modal", isInteractive ? "false" : "true");
  card.setAttribute("aria-label", step.title);

  const head = el("div", "f-tour-card-head");
  head.appendChild(el("span", "f-eyebrow mono is-lime", step.kicker));
  const skipBtn = el("button", "f-tour-skip mono", "Skip guide");
  skipBtn.type = "button";
  skipBtn.addEventListener("click", () => {
    sfx.pick();
    if (onSkip) onSkip();
  });
  head.appendChild(skipBtn);
  card.appendChild(head);

  card.appendChild(el("h3", "f-tour-title", step.title));
  if (Array.isArray(step.bullets) && step.bullets.length > 0) {
    card.appendChild(buildBulletList(step.bullets, "f-tour-bullets"));
  }

  // Interactive "Try drafting a debater!" status badge
  if (step.interactiveKind === "draft_one") {
    const done = draftedCount >= 1;
    const status = el(
      "div",
      `f-tour-try-pill mono${done ? " is-done" : ""}`,
      done
        ? `✓ Nice pick! (${draftedCount}/5 drafted) — continue whenever you're ready.`
        : "→ Try tapping or dragging a debater onto your pitch!"
    );
    card.appendChild(status);
  }

  // Interactive Sample Pick'em inside Phase 2 Step 1
  if (step.samplePickem) {
    const box = el("div", "f-tour-sample-pk");
    box.appendChild(el("div", "f-tour-sample-label mono", "SAMPLE PICK'EM"));
    box.appendChild(el("div", "f-tour-sample-q", step.samplePickem.prompt));
    const optsRow = el("div", "f-tour-sample-opts");
    step.samplePickem.options.forEach((opt) => {
      const selected = samplePickemChoice === opt;
      const b = el("button", `f-tour-sample-btn${selected ? " is-selected" : ""}`);
      b.type = "button";
      if (selected) b.appendChild(svgIcon("check", 13));
      b.appendChild(el("span", "", opt));
      b.addEventListener("click", () => {
        sfx.pick();
        if (onSamplePickemSelect) onSamplePickemSelect(opt);
      });
      optsRow.appendChild(b);
    });
    box.appendChild(optsRow);
    if (samplePickemChoice) {
      box.appendChild(
        el(
          "div",
          "f-tour-sample-done mono",
          `✓ Picked "${samplePickemChoice}" — real Pick'ems auto-save just like this!`
        )
      );
    }
    card.appendChild(box);
  }

  if (step.showLeagueCta && onOpenLeague) {
    const lgBtn = el("button", "f-btn f-btn-primary f-tour-league-cta");
    lgBtn.type = "button";
    lgBtn.appendChild(svgIcon("users", 14));
    lgBtn.appendChild(el("span", "", step.leagueCtaLabel || "Create or Join a League →"));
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
  const primaryNext = !step.showLeagueCta;
  const nextBtn = el(
    "button",
    `f-btn ${primaryNext ? "f-btn-primary" : "f-btn-secondary"} f-tour-next`,
    step.nextLabel || "Next →"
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

  // Synchronous zero-lag positioning using GPU transform: translate3d (NO CSS transition on scroll!)
  const positionElements = (shouldScroll = false) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const margin = 14;
    const cardW = Math.min(step.centered ? 420 : 365, vw - margin * 2);
    card.style.width = `${cardW}px`;

    const target = step.centered ? null : resolveVisibleTarget(step.selectors);

    if (!target) {
      spotlight.classList.add("is-hidden");
      backdrop.classList.toggle("is-solid", !isInteractive);
      const cardH = card.offsetHeight || 220;
      const cx = Math.max(margin, (vw - cardW) / 2);
      const cy = Math.max(margin, (vh - cardH) / 2);
      card.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      return;
    }

    if (shouldScroll) {
      const r0 = target.getBoundingClientRect();
      if (r0.top < 72 || r0.bottom > vh - 120) {
        target.scrollIntoView({ behavior: "auto", block: "center" });
      }
    }

    const rect = target.getBoundingClientRect();
    const pad = 6;
    const offscreen = rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw;
    const sx = rect.left - pad;
    const sy = rect.top - pad;
    const sw = Math.max(24, rect.width + pad * 2);
    const sh = Math.max(24, rect.height + pad * 2);

    if (offscreen) {
      spotlight.classList.add("is-hidden");
      backdrop.classList.toggle("is-solid", !isInteractive);
    } else {
      spotlight.classList.remove("is-hidden");
      backdrop.classList.remove("is-solid");
      spotlight.style.transform = `translate3d(${sx.toFixed(1)}px, ${sy.toFixed(1)}px, 0)`;
      spotlight.style.width = `${sw.toFixed(1)}px`;
      spotlight.style.height = `${sh.toFixed(1)}px`;
    }

    const cardH = card.offsetHeight || 210;

    // For interactive step 1 (drafting from market), dock the guide card cleanly on the opposite side or bottom-left so it never blocks the Market rows or Pitch!
    let cx;
    let cy;
    if (isInteractive && vw >= 1040) {
      // Market is on the right -> anchor card bottom-left neatly below/beside pitch
      cx = margin + 6;
      cy = Math.max(76, Math.min(vh - cardH - margin, vh - cardH - 84));
    } else if (offscreen) {
      cx = Math.max(margin, (vw - cardW) / 2);
      cy = Math.max(72, Math.min(vh - cardH - margin, (vh - cardH) / 2));
    } else {
      const clampedTop = Math.max(4, sy);
      const clampedBot = Math.min(vh - 4, sy + sh);
      const spaceBelow = vh - clampedBot - margin;
      const spaceAbove = clampedTop - margin;
      const spaceLeft = sx - margin;
      const spaceRight = vw - (sx + sw) - margin;

      if (spaceBelow >= cardH + 12) {
        cy = clampedBot + 12;
        cx = Math.max(margin, Math.min(vw - cardW - margin, sx + sw / 2 - cardW / 2));
      } else if (spaceAbove >= cardH + 12) {
        cy = clampedTop - cardH - 12;
        cx = Math.max(margin, Math.min(vw - cardW - margin, sx + sw / 2 - cardW / 2));
      } else if (spaceLeft >= cardW + 14) {
        cx = sx - cardW - 14;
        cy = Math.max(72, Math.min(vh - cardH - margin, clampedTop + (clampedBot - clampedTop) / 2 - cardH / 2));
      } else if (spaceRight >= cardW + 14) {
        cx = sx + sw + 14;
        cy = Math.max(72, Math.min(vh - cardH - margin, clampedTop + (clampedBot - clampedTop) / 2 - cardH / 2));
      } else {
        cx = Math.max(margin, (vw - cardW) / 2);
        cy = Math.max(72, vh - cardH - margin - 64);
      }
    }

    card.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
  };

  positionElements(true);

  cleanupListeners();
  overlayEl._repositionHandler = () => positionElements(false);
  window.addEventListener("resize", overlayEl._repositionHandler, { passive: true });
  window.addEventListener("scroll", overlayEl._repositionHandler, { passive: true, capture: true });

  overlayEl._keyHandler = (ev) => {
    if (overlayEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (onSkip) onSkip();
    } else if (ev.key === "ArrowRight" && !isInteractive && idx < steps.length - 1 && onNext) {
      ev.preventDefault();
      sfx.pick();
      onNext();
    } else if (ev.key === "ArrowLeft" && !isInteractive && idx > 0 && onBack) {
      ev.preventDefault();
      sfx.pick();
      onBack();
    }
  };
  window.addEventListener("keydown", overlayEl._keyHandler);
}
