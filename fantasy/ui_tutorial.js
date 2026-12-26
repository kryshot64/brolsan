/**
 * Visual Paginated Rules Deck (Page 1..5 with bottom arrows, bullet points) &
 * Truly Interactive Learn-by-Doing 2-Phase Guide for Buzernat v4.0 Fantasy.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { clear, el, renderShieldToken, svgEl, svgIcon } from "./ui_dom.js?v=10";
import { sfx } from "./ui_motion.js?v=12";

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
      { bold: "Tap or drag any row", text: " to draft; drag back into the orange Market to sell." },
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
// 2. Truly Interactive Learn-by-Doing 2-Phase Guide
//    - Never locks you out while drafting (multi-target highlight rings!)
//    - Dynamic < 20.0M budget alert pops up automatically when budget gets low
//    - Phase 2 walks you into the REAL Pick'ems tab (live sample question!) and REAL League tab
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

export const SAMPLE_PICKEM_QUESTION = {
  id: "__tour_sample_q1",
  prompt: "WILL THERE BE A TEAM WITH A PERFECT 5-0 SCORE THIS TOURNAMENT?",
  options: ["Yes", "No"],
};

export function getSpotlightSteps(phase, { hasLeague = false, isMobile = false } = {}) {
  if (phase === 1) {
    return [
      {
        id: "welcome",
        kicker: "WELCOME",
        title: "Welcome to Buzernat Fantasy!",
        centered: true,
        blocking: true,
        bullets: [
          { bold: "Build a 5-debater team", text: " from real active Czech debaters." },
          { bold: "Score points every tournament", text: " for attendance, wins, and speaker scores." },
          { bold: "Compete with friends", text: " in private Leagues & weekend Pick'ems." },
        ],
        nextLabel: "Let's draft your team →",
        highlightGroups: [],
      },
      {
        id: "draft_starters",
        kicker: "STEP 1 · STARTERS",
        title: "Draft 2 Starters",
        blocking: false,
        goalKind: "starters",
        bullets: isMobile
          ? [
              { bold: "In BUZERNAT,", text: " you build your team using real debaters — try doing that now!" },
              { bold: "Tap a STARTER slot", text: " (or Browse Market) to pick 2 debaters." },
              { bold: "🔥 Hot badges", text: " show strong recent form; tap ↗ on any row for full Analytics." },
            ]
          : [
              { bold: "In BUZERNAT,", text: " you build your team using real debaters — try doing that now!" },
              { bold: "Drag or tap 2 debaters", text: " into the highlighted STARTER slots." },
              { bold: "🔥 Hot badges", text: " show strong recent form; tap ↗ on any row for full Analytics." },
            ],
        nextLabel: "Next: Captain →",
        highlightGroups: [
          [".f-formation-starters-row"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "pick_captain",
        kicker: "STEP 2 · CAPTAIN",
        title: "Select Your 2× Captain",
        blocking: false,
        goalKind: "captain",
        bullets: isMobile
          ? [
              { bold: "Double points:", text: " your Captain earns 2× points every tournament." },
              { bold: "Beware!", text: " People who have been to WSDC (★) or are going to be (☆) cannot be Captains." },
              { bold: "Tap the CAPTAIN slot", text: " and pick any non-starred debater!" },
            ]
          : [
              { bold: "Double points:", text: " your Captain earns 2× points every tournament." },
              { bold: "Beware!", text: " People who have been to WSDC (★) or are going to be (☆) cannot be Captains." },
              { bold: "Pick any non-starred debater", text: " for the CAPTAIN slot!" },
            ],
        nextLabel: "Next: Substitutes →",
        highlightGroups: [
          [".f-formation-captain-row"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "draft_subs",
        kicker: "STEP 3 · SUBSTITUTES",
        title: "Fill In Your Substitutes",
        blocking: false,
        goalKind: "subs",
        bullets: isMobile
          ? [
              { bold: "Tap the 2 bench slots", text: " below to pick your substitutes." },
              { bold: "Swap your roster freely:", text: " your subs let you rotate starters anytime." },
              { bold: "Build a varied pool:", text: " nobody attends every tournament — good subs keep your team full!" },
            ]
          : [
              { bold: "Select 2 substitutes", text: " in the highlighted bench slots below." },
              { bold: "Swap your roster freely:", text: " your subs let you rotate starters anytime." },
              { bold: "Build a varied pool:", text: " nobody attends every tournament — good subs keep your team full!" },
            ],
        nextLabel: "Next: Save Team →",
        highlightGroups: [
          [".f-bench-tray"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "save_squad",
        kicker: "STEP 4 · LOCK IT IN",
        title: "Save Your First Team",
        blocking: false,
        goalKind: "save",
        shinySave: true,
        scrimAlpha: 0.86,
        bullets: [
          { bold: "Tap SAVE below", text: " to lock in your 5-debater squad and unlock the rest of Fantasy!" },
        ],
        hideNextBtn: true,
        highlightGroups: [
          ["#sticky-save-bar"],
        ],
      },
    ];
  }

  return [
    {
      id: "hub_tournament",
      kicker: "UNLOCKED · 1 OF 5",
      title: "Next Tournament & Transfers",
      blocking: false,
      mobileManualNext: true,
      bullets: [
        { bold: "Next Tournament:", text: " check the upcoming event and its lock countdown up top." },
        { bold: "Transfers:", text: " reordering is free; you get 1 Free Transfer per split (−8 pts extra)." },
      ],
      nextLabel: "Next →",
      highlightGroups: [
        ["#tournament-hero-mount .f-event-hero", "#tournament-hero-mount"],
      ],
    },
    {
      id: "hub_go_pickems",
      kicker: "UNLOCKED · 2 OF 5 · PICK'EMS",
      title: "Open the Pick'ems Tab",
      blocking: false,
      goalKind: "click_pickems_tab",
      scrimAlpha: 0.84,
      hideNextBtn: true,
      bullets: [
        { bold: isMobile ? "Tap Pick'ems below" : "Click on Pick'ems", text: " to open weekend predictions." },
        { bold: "Win +1 Free Transfer:", text: " finish #1 in your league's Pick'ems to bank an extra free swap." },
      ],
      highlightGroups: [
        ['[data-tab-btn="pickems"]'],
      ],
    },
    {
      id: "hub_pickems_live",
      kicker: "UNLOCKED · 3 OF 5 · PICK'EMS",
      title: "Try a Sample Pick'em!",
      blocking: false,
      mobileManualNext: true,
      goalKind: "sample_pickem",
      bullets: [
        { bold: "Fill in the sample question", text: " right here on the Pick'ems page — tap Yes or No!" },
        { bold: "Auto-saved:", text: " every pick saves immediately and costs 0 Fantasy points." },
      ],
      nextLabel: "Next →",
      highlightGroups: [
        [".f-pickem-list", "#pickems-mount .f-panel"],
      ],
    },
    {
      id: "hub_go_league",
      kicker: "UNLOCKED · 4 OF 5 · LEAGUE",
      title: "Open the League Tab",
      blocking: false,
      goalKind: "click_league_tab",
      scrimAlpha: 0.84,
      hideNextBtn: true,
      bullets: [
        { bold: isMobile ? "Tap League below" : "Click on League", text: " to check standings and matchday scorecards." },
        { bold: "Play with friends:", text: " join an existing Friend League or create your own." },
      ],
      highlightGroups: [
        ['[data-tab-btn="league"]'],
      ],
    },
    {
      id: "hub_league_live",
      kicker: "UNLOCKED · 5 OF 5 · LEAGUE",
      title: hasLeague ? "Welcome to Your Friend League!" : "Join or Create a Friend League",
      blocking: false,
      mobileManualNext: true,
      bullets: [
        { bold: "Compete with friends:", text: " create a private league or join one with a 6-character code right here." },
        { bold: "Live scorecards:", text: " compare lineups, standings, and Pick'em accuracy after every tournament." },
      ],
      nextLabel: "Done — Let's Play! ✓",
      mobileNextLabel: "Done ✓",
      highlightGroups: [
        ["#league-mount .f-panel", "#league-mount"],
      ],
    },
  ];
}

function getMobileStripLabel(step, { startersDrafted, captainDrafted, subsDrafted, samplePickemChoice }) {
  switch (step.id) {
    case "draft_starters":
      return startersDrafted >= 2 ? "✓ Starters drafted!" : `Starters · ${startersDrafted}/2 — tap slot`;
    case "pick_captain":
      return captainDrafted ? "✓ Captain selected!" : "Captain (2×) — tap top slot";
    case "draft_subs":
      return subsDrafted >= 2 ? "✓ Bench filled!" : `Subs · ${subsDrafted}/2 — tap bench`;
    case "save_squad":
      return "Tap SAVE below ↓";
    case "hub_tournament":
      return "Next Tournament";
    case "hub_go_pickems":
      return "Tap Pick'ems below ↓";
    case "hub_pickems_live":
      return samplePickemChoice ? `✓ Picked "${samplePickemChoice}"` : "Sample Pick'em — tap Yes/No";
    case "hub_go_league":
      return "Tap League below ↓";
    case "hub_league_live":
      return "Friend League";
    default:
      return step.title;
  }
}

function isFixedElementOrAncestor(node) {
  let cur = node;
  while (cur && cur !== document.body && cur instanceof Element) {
    if (window.getComputedStyle(cur).position === "fixed") return true;
    cur = cur.parentElement;
  }
  return false;
}

export function renderSpotlightTour(
  overlayEl,
  {
    active = false,
    phase = 1,
    stepIndex = 0,
    hasLeague = false,
    startersDrafted = 0,
    captainDrafted = false,
    subsDrafted = 0,
    remainingBudget = 100.0,
    budgetAlertOpen = false,
    allowSellExisting = false,
    mobileIntroOpen = true,
    samplePickemChoice = null,
    onDismissBudgetAlert,
    onDismissMobileIntro,
    onOpenMobileIntro,
    onNext,
    onBack,
    onSkip,
  }
) {
  if (!overlayEl) return;

  const cleanupListeners = () => {
    if (overlayEl._syncRafId) {
      window.cancelAnimationFrame(overlayEl._syncRafId);
      overlayEl._syncRafId = 0;
    }
    if (overlayEl._keyHandler) {
      window.removeEventListener("keydown", overlayEl._keyHandler);
      overlayEl._keyHandler = null;
    }
    if (overlayEl._guardHandler) {
      ["pointerdown", "mousedown", "touchstart", "click", "dblclick", "contextmenu"].forEach((evt) => {
        document.removeEventListener(evt, overlayEl._guardHandler, true);
      });
      overlayEl._guardHandler = null;
    }
    if (overlayEl._keyGuardHandler) {
      document.removeEventListener("keydown", overlayEl._keyGuardHandler, true);
      overlayEl._keyGuardHandler = null;
    }
    document.body.classList.remove("f-tour-active", "f-tour-save-shiny", "f-tour-allow-sell", "f-tour-mobile-bar");
    delete document.body.dataset.tourStep;
  };

  if (!active) {
    cleanupListeners();
    overlayEl.classList.add("hidden");
    overlayEl.classList.remove("is-nonblocking");
    clear(overlayEl);
    return;
  }

  const isMobile = typeof window !== "undefined" && window.innerWidth < 1040;
  const steps = getSpotlightSteps(phase, { hasLeague, isMobile });
  const idx = Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0));

  // If the dynamic <20M Budget Alert popped up during Phase 1, show it seamlessly over the current step!
  const step = budgetAlertOpen
    ? {
        id: "budget_alert",
        kicker: "BUDGET HEADS-UP",
        title: `Only ${Math.max(0, Number(remainingBudget)).toFixed(1)}M Left!`,
        centered: isMobile,
        blocking: isMobile,
        isBudgetAlert: true,
        bullets: isMobile
          ? [
              { bold: "100.0M Salary Cap:", text: " all 5 debaters must fit under 100.0M total." },
              { bold: "Filter by budget:", text: " check '≤ avg/slot' in the Market to find affordable sleepers." },
              { bold: "Need more room?", text: " Tap any drafted debater → Remove (or press & hold to sell in the orange zone)." },
            ]
          : [
              { bold: "100.0M Salary Cap:", text: " all 5 debaters must fit under 100.0M total." },
              { bold: "Filter by budget:", text: " check '≤ avg/slot' in the Market to find affordable sleepers." },
              { bold: "Need more room?", text: " Drag any drafted debater back into the Market (turns orange!) to sell them." },
            ],
        nextLabel: "Got it — keep drafting →",
        highlightGroups: [
          [".f-tel-budget-wide", ".f-telemetry-strip-v2"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      }
    : steps[idx];

  const isMobileIntroModal = Boolean(isMobile && !step.centered && !step.isBudgetAlert && mobileIntroOpen);
  const isMobileSlimBar = Boolean(isMobile && !step.centered && !step.isBudgetAlert && !mobileIntroOpen);
  const isCenteredModal = Boolean(step.centered || isMobileIntroModal || (isMobile && step.isBudgetAlert));
  const isBlocking = Boolean(step.blocking || isCenteredModal);

  cleanupListeners();
  overlayEl.classList.remove("hidden");
  overlayEl.classList.toggle("is-nonblocking", !isBlocking);
  document.body.classList.add("f-tour-active");
  document.body.dataset.tourStep = step.id;
  document.body.classList.toggle("f-tour-save-shiny", Boolean(step.shinySave && !isMobileIntroModal));
  document.body.classList.toggle("f-tour-allow-sell", Boolean(allowSellExisting));
  document.body.classList.toggle("f-tour-mobile-bar", isMobileSlimBar);
  clear(overlayEl);

  // Full-viewport SVG dark scrim with razor-sharp transparent cutouts for EACH highlighted area!
  // pointer-events: none so highlighted areas stay 100% live, clickable & draggable while everything else is dark.
  const scrimAlpha = typeof step.scrimAlpha === "number" ? step.scrimAlpha : 0.8;
  const maskId = "f-tour-cutout-mask";
  const scrimSvg = svgEl("svg", {
    class: "f-tour-scrim-svg",
    "aria-hidden": "true",
    preserveAspectRatio: "none",
  });
  const defs = svgEl("defs");
  const mask = svgEl("mask", {
    id: maskId,
    maskUnits: "userSpaceOnUse",
    maskContentUnits: "userSpaceOnUse",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
  });
  const maskBg = svgEl("rect", { x: 0, y: 0, width: 1, height: 1, fill: "white" });
  mask.appendChild(maskBg);
  defs.appendChild(mask);
  scrimSvg.appendChild(defs);

  const scrimFill = svgEl("rect", {
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    fill: `rgba(5, 7, 11, ${scrimAlpha})`,
    mask: `url(#${maskId})`,
  });
  scrimSvg.appendChild(scrimFill);

  const cutouts = (step.highlightGroups || []).map((selectors, rIdx) => {
    const strokeColor = step.isBudgetAlert
      ? "#d88230"
      : step.shinySave
        ? "#22c55e"
        : rIdx === 0
          ? "#d1d626"
          : "#23a3dd";
    const holeRect = svgEl("rect", {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rx: 10,
      ry: 10,
      fill: "black",
    });
    mask.appendChild(holeRect);

    const borderRect = svgEl("rect", {
      x: 0,
      y: 0,
      width: 0,
      height: 0,
      rx: 10,
      ry: 10,
      fill: "none",
      stroke: strokeColor,
      "stroke-width": 2.25,
      opacity: 0,
    });
    scrimSvg.appendChild(borderRect);

    return { selectors, holeRect, borderRect, prevKey: "" };
  });

  // Dedicated extra cutout slot for open mobile bottom sheets (Market / Slot Action Sheet)
  const mobileSheetHole = svgEl("rect", { x: 0, y: 0, width: 0, height: 0, rx: 14, ry: 14, fill: "black" });
  const mobileSheetBorder = svgEl("rect", {
    x: 0,
    y: 0,
    width: 0,
    height: 0,
    rx: 14,
    ry: 14,
    fill: "none",
    stroke: "#23a3dd",
    "stroke-width": 2.25,
    opacity: 0,
  });
  mask.appendChild(mobileSheetHole);
  scrimSvg.appendChild(mobileSheetBorder);

  if (isBlocking) {
    overlayEl.appendChild(el("div", "f-tour-backdrop is-solid"));
  } else {
    overlayEl.appendChild(scrimSvg);
  }

  let card = null;
  let mobileBar = null;

  if (isMobileSlimBar) {
    // Slim 1-line mobile coach bar docked at top: 0 (covering blocked topbar -> 0px vertical space stolen!)
    mobileBar = el("div", "f-tour-topbar");
    mobileBar.setAttribute("role", "region");
    mobileBar.setAttribute("aria-label", step.title);

    const barLeft = el("div", "f-tour-topbar-left");
    const isDonePill =
      (step.goalKind === "starters" && startersDrafted >= 2) ||
      (step.goalKind === "captain" && captainDrafted) ||
      (step.goalKind === "subs" && subsDrafted >= 2) ||
      (step.goalKind === "sample_pickem" && Boolean(samplePickemChoice));
    barLeft.appendChild(el("span", `f-tour-topbar-dot${isDonePill ? " is-done" : ""}`));
    barLeft.appendChild(
      el(
        "span",
        "f-tour-topbar-text mono",
        getMobileStripLabel(step, { startersDrafted, captainDrafted, subsDrafted, samplePickemChoice })
      )
    );
    mobileBar.appendChild(barLeft);

    const barRight = el("div", "f-tour-topbar-actions");
    const infoBtn = el("button", "f-tour-topbar-ico mono", "?");
    infoBtn.type = "button";
    infoBtn.setAttribute("aria-label", "Show step guide");
    infoBtn.title = "Show step guide";
    infoBtn.addEventListener("click", () => {
      sfx.pick();
      if (onOpenMobileIntro) onOpenMobileIntro();
    });
    barRight.appendChild(infoBtn);

    if (step.mobileManualNext) {
      const ready = step.goalKind !== "sample_pickem" || Boolean(samplePickemChoice);
      const nextBtn = el(
        "button",
        `f-btn ${ready ? "f-btn-primary" : "f-btn-secondary"} f-tour-topbar-next`,
        step.mobileNextLabel || "Next →"
      );
      nextBtn.type = "button";
      nextBtn.addEventListener("click", () => {
        sfx.pick();
        if (onNext) onNext();
      });
      barRight.appendChild(nextBtn);
    }

    const skipBtn = el("button", "f-tour-topbar-skip", "");
    skipBtn.type = "button";
    skipBtn.setAttribute("aria-label", "Skip guide");
    skipBtn.title = "Skip guide";
    skipBtn.appendChild(svgIcon("close", 14));
    skipBtn.addEventListener("click", () => {
      sfx.pick();
      if (onSkip) onSkip();
    });
    barRight.appendChild(skipBtn);

    mobileBar.appendChild(barRight);
    overlayEl.appendChild(mobileBar);
  } else {
    card = el(
      "div",
      `f-tour-card${isCenteredModal ? " is-welcome" : " is-docked"}${step.isBudgetAlert ? " is-budget-alert" : ""}`
    );
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", isBlocking ? "true" : "false");
    card.setAttribute("aria-label", step.title);

    const head = el("div", "f-tour-card-head");
    head.appendChild(
      el("span", `f-eyebrow mono ${step.isBudgetAlert ? "is-orange" : "is-lime"}`, step.kicker)
    );
    if (!step.isBudgetAlert) {
      const skipBtn = el("button", "f-tour-skip mono", "Skip guide");
      skipBtn.type = "button";
      skipBtn.addEventListener("click", () => {
        sfx.pick();
        if (onSkip) onSkip();
      });
      head.appendChild(skipBtn);
    }
    card.appendChild(head);

    card.appendChild(el("h3", "f-tour-title", step.title));
    if (Array.isArray(step.bullets) && step.bullets.length > 0) {
      card.appendChild(buildBulletList(step.bullets, "f-tour-bullets"));
    }

    // Live Goal Status Pill for learn-by-doing steps (shown on desktop docked card and mobile intro card)
    if (!isMobileIntroModal) {
      if (step.goalKind === "starters") {
        const done = startersDrafted >= 2;
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${done ? " is-done" : ""}`,
            done
              ? "✓ Both Starters drafted!"
              : `Starters drafted: ${startersDrafted} / 2 — drag or tap debaters into STARTER slots`
          )
        );
      } else if (step.goalKind === "captain") {
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${captainDrafted ? " is-done" : ""}`,
            captainDrafted
              ? "✓ Captain selected!"
              : "→ Drag or tap any non-WSDC-starred debater into the CAPTAIN slot"
          )
        );
      } else if (step.goalKind === "subs") {
        const done = subsDrafted >= 2;
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${done ? " is-done" : ""}`,
            done
              ? "✓ Bench filled!"
              : `Substitutes drafted: ${subsDrafted} / 2 — fill both bench slots`
          )
        );
      } else if (step.goalKind === "click_pickems_tab") {
        card.appendChild(
          el("div", "f-tour-try-pill mono", "→ Click the highlighted Pick'ems tab to continue")
        );
      } else if (step.goalKind === "click_league_tab") {
        card.appendChild(
          el("div", "f-tour-try-pill mono", "→ Click the highlighted League tab to continue")
        );
      } else if (step.goalKind === "sample_pickem") {
        const answered = Boolean(samplePickemChoice);
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${answered ? " is-done" : ""}`,
            answered
              ? `✓ Picked "${samplePickemChoice}"! Hit Next to continue.`
              : "→ Tap Yes or No on the Pick'em card above to try it!"
          )
        );
      }
    }

    const foot = el("div", "f-tour-foot");
    if (!step.isBudgetAlert) {
      const dots = el("div", "f-tut-dots");
      steps.forEach((_, i) => {
        dots.appendChild(el("span", `f-tut-dot is-static${i === idx ? " is-active" : ""}`));
      });
      foot.appendChild(dots);
    } else {
      foot.appendChild(el("span", ""));
    }

    const btns = el("div", "f-tour-btns");
    if (!step.isBudgetAlert && idx > 0) {
      const backBtn = el("button", "f-mini-btn", "← Back");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => {
        sfx.pick();
        if (onBack) onBack();
      });
      btns.appendChild(backBtn);
    }

    if (step.isBudgetAlert) {
      const okBtn = el("button", "f-btn f-btn-primary f-tour-next", step.nextLabel);
      okBtn.type = "button";
      okBtn.addEventListener("click", () => {
        sfx.pick();
        if (onDismissBudgetAlert) onDismissBudgetAlert();
      });
      btns.appendChild(okBtn);
    } else if (isMobileIntroModal) {
      const gotItBtn = el("button", "f-btn f-btn-primary f-tour-next", "Got it →");
      gotItBtn.type = "button";
      gotItBtn.addEventListener("click", () => {
        sfx.pick();
        if (onDismissMobileIntro) onDismissMobileIntro();
      });
      btns.appendChild(gotItBtn);
    } else if (!step.hideNextBtn) {
      const nextBtn = el("button", "f-btn f-btn-primary f-tour-next", step.nextLabel || "Next →");
      nextBtn.type = "button";
      if (step.goalKind === "sample_pickem" && !samplePickemChoice) {
        nextBtn.classList.remove("f-btn-primary");
        nextBtn.classList.add("f-btn-secondary");
      }
      nextBtn.addEventListener("click", () => {
        sfx.pick();
        if (onNext) onNext();
      });
      btns.appendChild(nextBtn);
    }
    foot.appendChild(btns);
    card.appendChild(foot);

    overlayEl.appendChild(card);
  }

  // Scroll primary target into view once on step entry (skip fixed elements like mobile bottom tabs or Save bar)
  if (!isCenteredModal && cutouts.length > 0) {
    const primaryTarget = resolveVisibleTarget(cutouts[0].selectors);
    if (primaryTarget && !isFixedElementOrAncestor(primaryTarget)) {
      const r0 = primaryTarget.getBoundingClientRect();
      if (r0.top < 72 || r0.bottom > window.innerHeight - 120) {
        primaryTarget.scrollIntoView({ behavior: "auto", block: "center" });
      }
    }
  }

  let prevSvgKey = "";
  let prevCardKey = "";
  let prevMobileSheetKey = "";

  // Continuous 60fps exact-pixel tracker: catches EVERY layout shift (toasts, banners, FLIP, scroll, resize, sheets)
  const syncPositions = () => {
    const vw = window.innerWidth;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const margin = 14;

    if (isCenteredModal && card) {
      const cardW = Math.min(430, vw - margin * 2);
      const cardH = card.offsetHeight || 240;
      const cx = Math.max(margin, (vw - cardW) / 2);
      const cy = Math.max(margin, (vh - cardH) / 2);
      const ck = `${cardW.toFixed(0)}:${cx.toFixed(1)}:${cy.toFixed(1)}`;
      if (ck !== prevCardKey) {
        prevCardKey = ck;
        card.style.width = `${cardW}px`;
        card.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
      }
      return;
    }

    const svgRect = scrimSvg.getBoundingClientRect();
    const swFull = Math.max(1, svgRect.width || vw);
    const shFull = Math.max(1, svgRect.height || vh);
    const svgKey = `${swFull.toFixed(1)}:${shFull.toFixed(1)}`;
    if (svgKey !== prevSvgKey) {
      prevSvgKey = svgKey;
      const wStr = swFull.toFixed(1);
      const hStr = shFull.toFixed(1);
      scrimSvg.setAttribute("viewBox", `0 0 ${wStr} ${hStr}`);
      mask.setAttribute("width", wStr);
      mask.setAttribute("height", hStr);
      maskBg.setAttribute("width", wStr);
      maskBg.setAttribute("height", hStr);
      scrimFill.setAttribute("width", wStr);
      scrimFill.setAttribute("height", hStr);
    }

    // On mobile slim-bar mode, if a bottom sheet (Market or Slot Action Sheet) is open,
    // spotlight ONLY that sheet so covered pitch borders never bleed across the sheet!
    let activeMobileSheet = null;
    if (isMobileSlimBar) {
      const openSlotSheet = document.querySelector("#slot-action-sheet:not(.hidden)");
      const openMktSheet = document.querySelector("#market-mount.is-sheet-mode.is-sheet-open .f-market-panel");
      if (openSlotSheet && openSlotSheet.getBoundingClientRect().height > 20) {
        activeMobileSheet = openSlotSheet;
      } else if (openMktSheet && openMktSheet.getBoundingClientRect().height > 20) {
        activeMobileSheet = openMktSheet;
      }
    }

    if (activeMobileSheet) {
      const sr = activeMobileSheet.getBoundingClientRect();
      const sx = Math.max(0, sr.left - svgRect.left);
      const sy = Math.max(0, sr.top - svgRect.top);
      const sw = Math.max(0, sr.width);
      const sh = Math.max(0, sr.height);
      const sKey = `${sx.toFixed(1)}:${sy.toFixed(1)}:${sw.toFixed(1)}:${sh.toFixed(1)}`;
      if (sKey !== prevMobileSheetKey) {
        prevMobileSheetKey = sKey;
        mobileSheetHole.setAttribute("x", sx.toFixed(1));
        mobileSheetHole.setAttribute("y", sy.toFixed(1));
        mobileSheetHole.setAttribute("width", sw.toFixed(1));
        mobileSheetHole.setAttribute("height", sh.toFixed(1));
        mobileSheetBorder.setAttribute("x", (sx + 1).toFixed(1));
        mobileSheetBorder.setAttribute("y", (sy + 1).toFixed(1));
        mobileSheetBorder.setAttribute("width", Math.max(0, sw - 2).toFixed(1));
        mobileSheetBorder.setAttribute("height", Math.max(0, sh - 2).toFixed(1));
        mobileSheetBorder.setAttribute("opacity", "1");
      }
      cutouts.forEach((item) => {
        if (item.prevKey !== "hidden") {
          item.prevKey = "hidden";
          item.holeRect.setAttribute("width", "0");
          item.holeRect.setAttribute("height", "0");
          item.borderRect.setAttribute("opacity", "0");
        }
      });
      return;
    } else if (prevMobileSheetKey !== "hidden") {
      prevMobileSheetKey = "hidden";
      mobileSheetHole.setAttribute("width", "0");
      mobileSheetHole.setAttribute("height", "0");
      mobileSheetBorder.setAttribute("opacity", "0");
    }

    let primaryRect = null;
    cutouts.forEach((item, cIdx) => {
      const target = resolveVisibleTarget(item.selectors);
      if (!target) {
        if (item.prevKey !== "hidden") {
          item.prevKey = "hidden";
          item.holeRect.setAttribute("width", "0");
          item.holeRect.setAttribute("height", "0");
          item.borderRect.setAttribute("opacity", "0");
        }
        return;
      }

      const rect = target.getBoundingClientRect();
      const pad = step.shinySave ? 0 : 6;
      const rx = step.shinySave ? 0 : 10;
      const x = rect.left - svgRect.left - pad;
      const y = rect.top - svgRect.top - pad;
      const w = Math.max(0, rect.width + pad * 2);
      const h = Math.max(0, rect.height + pad * 2);

      const offscreen = rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw;
      if (offscreen || w < 4 || h < 4) {
        if (item.prevKey !== "hidden") {
          item.prevKey = "hidden";
          item.holeRect.setAttribute("width", "0");
          item.holeRect.setAttribute("height", "0");
          item.borderRect.setAttribute("opacity", "0");
        }
        return;
      }

      if (cIdx === 0) primaryRect = { x, y, w, h };

      const key = `${x.toFixed(1)}:${y.toFixed(1)}:${w.toFixed(1)}:${h.toFixed(1)}`;
      if (key !== item.prevKey) {
        item.prevKey = key;
        const xStr = x.toFixed(1);
        const yStr = y.toFixed(1);
        const wStr = w.toFixed(1);
        const hStr = h.toFixed(1);

        item.holeRect.setAttribute("x", xStr);
        item.holeRect.setAttribute("y", yStr);
        item.holeRect.setAttribute("width", wStr);
        item.holeRect.setAttribute("height", hStr);
        item.holeRect.setAttribute("rx", String(rx));
        item.holeRect.setAttribute("ry", String(rx));

        // Inset border stroke slightly when flush with viewport edges so all 4 edges render crisply
        const inset = step.shinySave ? 1.5 : 0;
        const bx = Math.max(inset, x + inset);
        const by = Math.max(inset, y + inset);
        const bw = Math.max(0, Math.min(swFull - bx - inset, w - inset * 2));
        const bh = Math.max(0, Math.min(shFull - by - inset, h - inset * 2));
        item.borderRect.setAttribute("x", bx.toFixed(1));
        item.borderRect.setAttribute("y", by.toFixed(1));
        item.borderRect.setAttribute("width", bw.toFixed(1));
        item.borderRect.setAttribute("height", bh.toFixed(1));
        item.borderRect.setAttribute("rx", String(rx));
        item.borderRect.setAttribute("ry", String(rx));
        item.borderRect.setAttribute("opacity", "1");
      }
    });

    if (!card) return;

    // Desktop docked guide card positioning (over darkened zone so it never covers highlighted areas)
    const cardW = Math.min(360, vw - margin * 2);
    const cardH = card.offsetHeight || 200;
    const saveBarEl = document.getElementById("sticky-save-bar");
    const saveBarVisible = Boolean(saveBarEl && !saveBarEl.classList.contains("hidden"));
    const saveBarH = saveBarVisible ? saveBarEl.getBoundingClientRect().height || 66 : 0;
    const bottomReserve = saveBarH + 16;

    let cx;
    let cy;
    if (step.shinySave) {
      cx = Math.max(margin, (vw - cardW) / 2);
      cy = Math.max(76, vh - cardH - bottomReserve - 12);
    } else if (phase === 1) {
      cx = margin + 4;
      const primaryInBottomHalf = Boolean(primaryRect && primaryRect.y + primaryRect.h / 2 > vh * 0.54);
      cy = primaryInBottomHalf
        ? 76
        : Math.max(76, vh - cardH - bottomReserve);
    } else {
      cx = Math.max(margin, vw - cardW - margin - 4);
      cy = Math.max(76, vh - cardH - bottomReserve);
    }

    const ck = `${cardW.toFixed(0)}:${cx.toFixed(1)}:${cy.toFixed(1)}`;
    if (ck !== prevCardKey) {
      prevCardKey = ck;
      card.style.width = `${cardW}px`;
      card.style.transform = `translate3d(${cx.toFixed(1)}px, ${cy.toFixed(1)}px, 0)`;
    }
  };

  syncPositions();

  const tick = () => {
    if (overlayEl.classList.contains("hidden")) {
      overlayEl._syncRafId = 0;
      return;
    }
    syncPositions();
    overlayEl._syncRafId = window.requestAnimationFrame(tick);
  };
  overlayEl._syncRafId = window.requestAnimationFrame(tick);

  overlayEl._keyHandler = (ev) => {
    if (overlayEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (step.isBudgetAlert && onDismissBudgetAlert) onDismissBudgetAlert();
      else if (onSkip) onSkip();
    }
  };
  window.addEventListener("keydown", overlayEl._keyHandler);

  // Capture-phase interaction lock: block all clicks, touches, and keyboard activations
  // outside the tour card / mobile top coach bar and the currently highlighted interactive cutout(s).
  const isNodeAllowed = (node) => {
    if (!node || !(node instanceof Element)) return false;
    if (card && card.contains(node)) return true;
    if (mobileBar && mobileBar.contains(node)) return true;
    if (isBlocking || step.isBudgetAlert || step.id === "hub_tournament") return false;

    for (const item of cutouts) {
      const target = resolveVisibleTarget(item.selectors);
      if (target && target.contains(node)) return true;
    }

    const isDraftStep =
      step.id === "draft_starters" || step.id === "pick_captain" || step.id === "draft_subs";
    if (isDraftStep) {
      const mktMount = document.getElementById("market-mount");
      if (mktMount && mktMount.classList.contains("is-sheet-mode") && mktMount.contains(node)) {
        return true;
      }
      const mktBackdrop = document.getElementById("market-sheet-backdrop");
      if (mktBackdrop && !mktBackdrop.classList.contains("hidden") && mktBackdrop.contains(node)) {
        return true;
      }
      const slotSheet = document.getElementById("slot-action-sheet");
      if (slotSheet && !slotSheet.classList.contains("hidden") && slotSheet.contains(node)) {
        return true;
      }
      const slotBackdrop = document.getElementById("slot-sheet-backdrop");
      if (slotBackdrop && !slotBackdrop.classList.contains("hidden") && slotBackdrop.contains(node)) {
        return true;
      }
      if (allowSellExisting) {
        const startersRow = document.querySelector(".f-formation-starters-row");
        const capRow = document.querySelector(".f-formation-captain-row");
        if ((startersRow && startersRow.contains(node)) || (capRow && capRow.contains(node))) {
          return true;
        }
      }
    }
    return false;
  };

  overlayEl._guardHandler = (ev) => {
    if (overlayEl.classList.contains("hidden")) return;
    if (isNodeAllowed(ev.target)) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  };
  ["pointerdown", "mousedown", "touchstart", "click", "dblclick", "contextmenu"].forEach((evt) => {
    document.addEventListener(evt, overlayEl._guardHandler, true);
  });

  overlayEl._keyGuardHandler = (ev) => {
    if (overlayEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") return;
    if (ev.key !== "Enter" && ev.key !== " ") return;
    if (isNodeAllowed(ev.target) || isNodeAllowed(document.activeElement)) return;
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
  };
  document.addEventListener("keydown", overlayEl._keyGuardHandler, true);
}
