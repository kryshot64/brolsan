/**
 * Visual Paginated Rules Deck (Page 1..5 with bottom arrows, bullet points) &
 * Truly Interactive Learn-by-Doing 2-Phase Guide for Buzernat v4.0 Fantasy.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { clear, el, renderShieldToken, svgEl, svgIcon } from "./ui_dom.js?v=14";
import { sfx } from "./ui_motion.js?v=16";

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

const DEMO_CAPTAIN = { id: "_rc1", display_name: "Kapitán", overall_rating: 89, wsdc_count: 0, eurosdc_count: 1, ib_tier: "gold" };
const DEMO_STAR = { id: "_rc2", display_name: "WSDC hvězda", overall_rating: 97, wsdc_count: 2, ib_tier: "ruby" };
const DEMO_VALUE = { id: "_rc3", display_name: "Talent", overall_rating: 78, wsdc_count: 0, ib_tier: "silver" };

const SPEAKER_TIERS = [
  { label: "Podprůměr", z: "< 0.00σ", pts: "0", pct: 6, tone: "muted" },
  { label: "Nadprůměr", z: "0.00-0.49σ", pts: "+1", pct: 18, tone: "blue" },
  { label: "Solidní", z: "0.50-0.99σ", pts: "+2", pct: 32, tone: "blue" },
  { label: "Silný", z: "1.00-1.49σ", pts: "+3", pct: 46, tone: "blue" },
  { label: "Skvělý", z: "1.50-1.99σ", pts: "+5", pct: 66, tone: "lime" },
  { label: "Elitní", z: "2.00-2.49σ", pts: "+7", pct: 84, tone: "lime" },
  { label: "Historický", z: "≥ 2.50σ", pts: "+9", pct: 100, tone: "lime" },
];

function buildPage1Squad() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-squad");
  const topRow = el("div", "f-tut-mini-cap-row");
  const capWrap = el("div", "f-tut-mini-slot is-cap");
  capWrap.appendChild(renderShieldToken(DEMO_CAPTAIN, { size: "sm", isCaptain: true, interactive: false }));
  capWrap.appendChild(el("span", "f-tut-mini-tag mono is-lime", "2× KAPITÁN"));
  topRow.appendChild(capWrap);
  visual.appendChild(topRow);

  const flankRow = el("div", "f-tut-mini-flank-row");
  const s1 = el("div", "f-tut-mini-slot");
  s1.appendChild(renderShieldToken(DEMO_STAR, { size: "sm", interactive: false }));
  s1.appendChild(el("span", "f-tut-mini-tag mono is-warn", "WSDC ★ (BEZ C)"));
  flankRow.appendChild(s1);

  const s2 = el("div", "f-tut-mini-slot");
  s2.appendChild(renderShieldToken(DEMO_VALUE, { size: "sm", interactive: false }));
  s2.appendChild(el("span", "f-tut-mini-tag mono", "STARTER"));
  flankRow.appendChild(s2);
  visual.appendChild(flankRow);

  const benchRow = el("div", "f-tut-mini-bench mono");
  benchRow.appendChild(el("span", "f-tut-mini-pill", "1. NÁHRADNÍK"));
  benchRow.appendChild(el("span", "f-tut-mini-pill", "2. NÁHRADNÍK"));
  benchRow.appendChild(el("span", "f-tut-mini-pill is-lime", "LIMIT 100.0M"));
  visual.appendChild(benchRow);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "01 TÝM"));
  copy.appendChild(el("h3", "f-tut-heading", "5 debatérů do 100M"));
  copy.appendChild(
    el(
      "p",
      "f-tut-body",
      "Skládáš 3 hráče do základu a 2 náhradníky z aktivních debatérů, kteří mají za sebou alespoň 2 turnaje. Kapitán získává dvojnásobek bodů, ale nemůže jím být debatér se zlatou WSDC hvězdou (★/☆)."
    )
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
  p1.appendChild(el("span", "", "Účast (≥ 2 kola)"));
  statStrip.appendChild(p1);

  const p2 = el("div", "f-tut-score-pill");
  p2.appendChild(el("strong", "mono is-blue", "+1 / výhra"));
  p2.appendChild(el("span", "", "KP a WSDC (+1.5 1. / +0.75 2. místo BP)"));
  statStrip.appendChild(p2);
  visual.appendChild(statStrip);

  const ladder = el("div", "f-tut-ladder");
  ladder.appendChild(el("div", "f-tut-ladder-head mono", "ŘEČNICKÉ BODY PROTI PRŮMĚRU TURNAJE"));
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
  copy.appendChild(el("div", "f-eyebrow mono is-blue", "02 BODOVÁNÍ"));
  copy.appendChild(el("h3", "f-tut-heading", "Jak sbíráš body"));
  copy.appendChild(
    el(
      "p",
      "f-tut-body",
      "Každý hráč v základu sbírá body za účast, výhry a řečnické body oproti průměru turnaje. U Kapitána se celý výsledek násobí dvěma."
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
  boxA.appendChild(el("strong", "", "Nedorazí (DNP)"));
  flow.appendChild(boxA);

  flow.appendChild(el("span", "f-tut-flow-arrow mono", "→"));

  const boxB = el("div", "f-tut-flow-box is-lime");
  boxB.appendChild(el("span", "mono f-tut-flow-kicker", "AUTO-NÁHRADA ↑"));
  boxB.appendChild(el("strong", "", "Nastoupí 1. aktivní náhradník"));
  flow.appendChild(boxB);
  visual.appendChild(flow);

  const chips = el("div", "f-tut-stat-grid");
  [
    { k: "1 ZDARMA", v: "Přestup za půlsezónu", tone: "lime" },
    { k: "−8 B.", v: "Každý přestup navíc", tone: "orange" },
    { k: "ZDARMA", v: "Přeskládání tvojí 5", tone: "blue" },
    { k: "UZÁVĚRKA", v: "Hlídaná serverem", tone: "neutral" },
  ].forEach((c) => {
    const card = el("div", `f-tut-mini-stat tone-${c.tone}`);
    card.appendChild(el("strong", "mono", c.k));
    card.appendChild(el("span", "", c.v));
    chips.appendChild(card);
  });
  visual.appendChild(chips);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "03 LAVIČKA A PŘESTUPY"));
  copy.appendChild(el("h3", "f-tut-heading", "Náhradníci a přestupy"));
  copy.appendChild(
    el(
      "p",
      "f-tut-body",
      "Když někdo ze základu vynechá turnaj, nastoupí za něj první dostupný náhradník. Pokud nedorazí Kapitán, dvojnásobek přejde na dalšího vhodného startera. Přeskládání vlastní pětice je zdarma, ale nový nákup ti vezme přestup zdarma a každý další stojí 8 bodů."
    )
  );
  wrap.appendChild(copy);

  return wrap;
}

function buildPage4Finales() {
  const wrap = el("div", "f-tut-slide");

  const visual = el("div", "f-tut-visual f-tut-vis-finales");
  const cardW = el("div", "f-tut-finale-card tone-blue");
  cardW.appendChild(el("span", "f-eyebrow mono is-blue", "ZIMNÍ FINÁLE"));
  cardW.appendChild(el("strong", "f-tut-finale-title", "Repre tryouts"));
  const wRows = el("div", "f-tut-finale-rows mono");
  wRows.appendChild(el("div", "", "+20 b. Reprezentace (WSDC)"));
  wRows.appendChild(el("div", "", "+10 b. EuroSDC tým / náhradník"));
  wRows.appendChild(el("div", "", "+5 b. Účast na tryouts"));
  cardW.appendChild(wRows);
  visual.appendChild(cardW);

  const cardS = el("div", "f-tut-finale-card tone-lime");
  cardS.appendChild(el("span", "f-eyebrow mono is-lime", "LETNÍ FINÁLE"));
  cardS.appendChild(el("strong", "f-tut-finale-title", "Násobky šampionátů"));
  const sRows = el("div", "f-tut-finale-rows mono");
  sRows.appendChild(el("div", "", "1.5× Celkové skóre EuroSDC"));
  sRows.appendChild(el("div", "", "2.0× Celkové skóre WSDC"));
  cardS.appendChild(sRows);
  visual.appendChild(cardS);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-orange", "04 VELKÉ AKCE"));
  copy.appendChild(el("h3", "f-tut-heading", "Zimní a letní finále"));
  copy.appendChild(
    el(
      "p",
      "f-tut-body",
      "Na zimních tryouts získáš bonus za nominaci (+20, +10 nebo +5 bodů, s Kapitánem dvojnásobek). V létě má pak EuroSDC váhu 1,5× a WSDC 2×."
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
  mockTop.appendChild(el("span", "f-tut-pk-q", "Bude na turnaji nějaký tým, který ani jednou neprohraje (5-0)?"));
  mockQ.appendChild(mockTop);
  const mockOpts = el("div", "f-tut-pk-opts");
  const optY = el("span", "f-tut-pk-opt is-selected");
  optY.appendChild(svgIcon("check", 12));
  optY.appendChild(el("span", "", "Ano"));
  mockOpts.appendChild(optY);
  mockOpts.appendChild(el("span", "f-tut-pk-opt", "Ne"));
  mockQ.appendChild(mockOpts);
  visual.appendChild(mockQ);

  const prizeBanner = el("div", "f-tut-pk-prize mono");
  prizeBanner.appendChild(svgIcon("swap", 15));
  prizeBanner.appendChild(el("span", "", "#1 V TVÉ LIZE → +1 PŘESTUP ZDARMA"));
  visual.appendChild(prizeBanner);
  wrap.appendChild(visual);

  const copy = el("div", "f-tut-copy");
  copy.appendChild(el("div", "f-eyebrow mono is-lime", "05 TIPOVAČKA"));
  copy.appendChild(el("h3", "f-tut-heading", "Tipovačka"));
  copy.appendChild(
    el(
      "p",
      "f-tut-body",
      "Tipovačka nedává přímé body do tabulky, ale nejlepší tipér v lize vyhraje přestup zdarma navíc. Případnou shodu řeší rozhodující otázka, a pokud všichni ve 3 a vícečlenné lize natipují stejně, bonus se neuděluje."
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

  const head = el("div", "f-modal-head f-tut-head");
  const headLeft = el("div");
  headLeft.appendChild(el("div", "f-eyebrow mono", "JAK HRÁT"));
  headLeft.appendChild(el("h2", "f-modal-title", "Pravidla Buzernat Fantasy"));
  head.appendChild(headLeft);

  const headRight = el("div", "f-tut-head-actions");
  if (canReplayTour && onReplayTour) {
    const tourBtn = el("button", "f-mini-btn", "Zopakovat tutoriál");
    tourBtn.type = "button";
    tourBtn.addEventListener("click", () => {
      sfx.pick();
      onReplayTour();
    });
    headRight.appendChild(tourBtn);
  }
  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Zavřít pravidla");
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
  prevBtn.setAttribute("aria-label", "Předchozí strana");
  prevBtn.appendChild(el("span", "mono", "←"));
  prevBtn.appendChild(el("span", "f-tut-arrow-lbl", "Zpět"));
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
    dot.setAttribute("aria-label", `Přejít na stranu ${i + 1}`);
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
  nextBtn.setAttribute("aria-label", isLast ? "Zavřít pravidla" : "Další strana");
  nextBtn.appendChild(el("span", "f-tut-arrow-lbl", isLast ? "Hotovo" : "Další"));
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
//    - Phase 1: 5-card intro carousel -> Captain -> Starters -> Subs -> SAVE
//    - Success beat (1.5s) + automatic recovery if a required slot is emptied
//    - No budget alert modal (global "can't finish" guard prevents stranding)
//    - Phase 2: Team Ready pause -> Tournament & Transfers -> Pick'ems intro ->
//               Sample Pick'em -> Inline League -> All Set
// ---------------------------------------------------------------------------

function resolveVisibleTarget(selectors) {
  if (!Array.isArray(selectors) || selectors.length === 0) return null;
  const vw = window.innerWidth || 1024;
  const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight || 768;
  for (const sel of selectors) {
    const node = document.querySelector(sel);
    if (!node) continue;
    const style = window.getComputedStyle(node);
    if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") < 0.05) {
      continue;
    }
    const rect = node.getBoundingClientRect();
    const inViewport = rect.bottom > 0 && rect.top < vh && rect.right > 0 && rect.left < vw;
    if (rect.width > 8 && rect.height > 8 && inViewport) return node;
  }
  return null;
}

function attachHorizontalSwipe(container, { onPrev, onNext }) {
  let sx = null;
  let sy = null;
  container.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length !== 1) return;
      sx = ev.touches[0].clientX;
      sy = ev.touches[0].clientY;
    },
    { passive: true }
  );
  container.addEventListener(
    "touchend",
    (ev) => {
      if (sx === null || ev.changedTouches.length !== 1) return;
      const dx = ev.changedTouches[0].clientX - sx;
      const dy = ev.changedTouches[0].clientY - sy;
      sx = null;
      sy = null;
      if (Math.abs(dx) < 40 || Math.abs(dx) < Math.abs(dy) * 1.2) return;
      if (dx < 0 && onNext) onNext();
      else if (dx > 0 && onPrev) onPrev();
    },
    { passive: true }
  );
}

export const TOUR_DEMO_EVENT_ID = "__tour_olsanuv_pohar__";

export const SAMPLE_PICKEM_QUESTION = {
  id: "__tour_sample_q1",
  prompt: "Bude na Olšanově poháru nějaký tým, který ani jednou neprohraje (5-0)?",
  options: ["Ano", "Ne"],
};

const TOUR_FAKE_DEBATERS = [
  { id: "__tour_deb_olsan_robot", display_name: "Olšan Robot", overall_rating: 88, wsdc_count: 0, eurosdc_count: 1, ib_tier: "gold" },
  { id: "__tour_deb_brolda_olda", display_name: "Brolda Olda", overall_rating: 92, wsdc_count: 1, eurosdc_count: 0, ib_tier: "ruby" },
  { id: "__tour_deb_brolsan_buzernat", display_name: "Brolšan Buzernat", overall_rating: 81, wsdc_count: 0, eurosdc_count: 0, ib_tier: "silver" },
  { id: "__tour_deb_ben_domansky", display_name: "Ben Domanský", overall_rating: 86, wsdc_count: 0, eurosdc_count: 0, ib_tier: "gold" },
  { id: "__tour_deb_yuri_perina", display_name: "Yuri Peřina", overall_rating: 84, wsdc_count: 0, eurosdc_count: 0, ib_tier: "silver" },
  { id: "__tour_deb_katerina_ugo", display_name: "Kateřina Ugo", overall_rating: 79, wsdc_count: 0, eurosdc_count: 0, ib_tier: "bronze" },
  { id: "__tour_deb_jarda_zimak", display_name: "Jarda Zimák", overall_rating: 82, wsdc_count: 0, eurosdc_count: 0, ib_tier: "silver" },
  { id: "__tour_deb_petr_zimak", display_name: "Petr Zimák", overall_rating: 77, wsdc_count: 0, eurosdc_count: 0, ib_tier: "bronze" },
  { id: "__tour_deb_jarka_zimakova", display_name: "Jarka Zimáková", overall_rating: 73, wsdc_count: 0, eurosdc_count: 0, ib_tier: "white" },
];

const TOUR_BOT_DEFS = [
  {
    uid: "__tour_bot_1",
    display_name: "Brolin Šándor",
    pickem_correct: 0,
    captain_id: "__tour_deb_olsan_robot",
    starters: ["__tour_deb_olsan_robot", "__tour_deb_brolda_olda", "__tour_deb_brolsan_buzernat"],
    subs: [],
    scores: {
      cap: { attendance: 2, speaker_perf: 5, round_wins: 2, tournament_z: 1.72, base_points: 9, final_points: 18 },
      s1: { attendance: 2, speaker_perf: 3, round_wins: 3, tournament_z: 1.15, base_points: 8, final_points: 8 },
      s2: { attendance: 2, speaker_perf: 1, round_wins: 2, tournament_z: 0.35, base_points: 5, final_points: 5 },
    },
    total: 31,
  },
  {
    uid: "__tour_bot_2",
    display_name: "Čikita Domanská",
    pickem_correct: 0,
    captain_id: "__tour_deb_ben_domansky",
    starters: ["__tour_deb_ben_domansky", "__tour_deb_yuri_perina", "__tour_deb_katerina_ugo"],
    subs: [],
    scores: {
      cap: { attendance: 2, speaker_perf: 3, round_wins: 2, tournament_z: 1.25, base_points: 7, final_points: 14 },
      s1: { attendance: 2, speaker_perf: 2, round_wins: 3, tournament_z: 0.74, base_points: 7, final_points: 7 },
      s2: { attendance: 2, speaker_perf: 1, round_wins: 2, tournament_z: 0.22, base_points: 5, final_points: 5 },
    },
    total: 26,
  },
  {
    uid: "__tour_bot_3",
    display_name: "Petra Zimáková",
    pickem_correct: 0,
    captain_id: "__tour_deb_jarda_zimak",
    starters: ["__tour_deb_jarda_zimak", "__tour_deb_petr_zimak", "__tour_deb_jarka_zimakova"],
    subs: [],
    scores: {
      cap: { attendance: 2, speaker_perf: 1, round_wins: 2, tournament_z: 0.42, base_points: 5, final_points: 10 },
      s1: { attendance: 2, speaker_perf: 1, round_wins: 2, tournament_z: 0.28, base_points: 5, final_points: 5 },
      s2: { attendance: 2, speaker_perf: 0, round_wins: 2, tournament_z: -0.18, base_points: 4, final_points: 4 },
    },
    total: 19,
  },
];

/**
 * Returns the 3 fake competitor squads made solely of dedicated fake debaters
 * so they never overlap with real debaters drafted by the user.
 */
export function buildTourDemoBots(_debaters = [], _excludeIds = []) {
  return TOUR_BOT_DEFS.map((def) => ({
    uid: def.uid,
    display_name: def.display_name,
    starters: [...def.starters],
    subs: [...def.subs],
    captain_id: def.captain_id,
    scores: def.scores,
    total: def.total,
  }));
}

function buildDemoStarterEntry(debId, debatersById, { isCaptain = false, evaluated = false, score = null }) {
  const deb = debatersById && debId ? debatersById.get(debId) : null;
  const displayName = (deb && deb.display_name) || debId || "Debatér";
  if (!evaluated) {
    return {
      debater_id: debId,
      display_name: displayName,
      is_captain: isCaptain,
      did_play: true,
      attendance: 0,
      speaker_perf: 0,
      round_wins: 0,
      tryouts_bonus: 0,
      tournament_z: null,
      base_points: 0,
      multiplier: isCaptain ? 2 : 1,
      final_points: 0,
    };
  }
  const s = score || {
    attendance: 2,
    speaker_perf: 1,
    round_wins: 2,
    tournament_z: 0.3,
    base_points: 5,
    final_points: isCaptain ? 10 : 5,
  };
  return {
    debater_id: debId,
    display_name: displayName,
    is_captain: isCaptain,
    did_play: true,
    attendance: s.attendance,
    speaker_perf: s.speaker_perf,
    round_wins: s.round_wins,
    tryouts_bonus: 0,
    tournament_z: s.tournament_z,
    base_points: s.base_points,
    multiplier: isCaptain ? 2 : 1,
    final_points: s.final_points,
  };
}

function buildDemoSubEntry(debId, debatersById) {
  const deb = debatersById && debId ? debatersById.get(debId) : null;
  return {
    debater_id: debId,
    display_name: (deb && deb.display_name) || debId || "Náhradník",
    status: "unused",
  };
}

/**
 * Pure builder for the "Olšanův Pohár" example tournament used during the walkthrough.
 * User always scores 12×2 + 8 + 5 = 37 pts (#1) when evaluated.
 */
export function buildTourDemoBundle({
  bots = [],
  starters = [null, null, null],
  subs = [null, null],
  captainId = null,
  debatersById = new Map(),
  myUid = "me",
  myDisplayName = "Ty",
  pickemChoice = null,
  evaluated = false,
  splitId = "winter",
} = {}) {
  const evId = TOUR_DEMO_EVENT_ID;
  const lockAt = new Date(
    Date.now() + (evaluated ? -2 * 60 * 60 * 1000 : 3 * 24 * 60 * 60 * 1000)
  ).toISOString();
  const resolvedPickem = pickemChoice || "Ano";
  const otherOption = SAMPLE_PICKEM_QUESTION.options.find((o) => o !== resolvedPickem) || "Ne";

  const event = {
    event_id: evId,
    split: splitId,
    label: "Olšanův Pohár",
    tournament_name: "Olšanův Pohár",
    format: "KP",
    kind: "standard",
    weight: 1,
    lock_at: lockAt,
    unlock_at: null,
    pickems: [
      {
        ...SAMPLE_PICKEM_QUESTION,
        ...(evaluated ? { graded: true, correct_option: resolvedPickem } : {}),
      },
    ],
  };

  // Resolve user starters ordered: Captain first, then Starter A, Starter B.
  const validStarters = (starters || []).filter(Boolean);
  const myCapId = captainId && validStarters.includes(captainId) ? captainId : validStarters[0] || null;
  const myFlanks = validStarters.filter((id) => id !== myCapId);
  const myOrderedStarters = [myCapId, ...myFlanks].filter(Boolean);
  const myValidSubs = (subs || []).filter(Boolean);

  const myStarterEntries = myOrderedStarters.map((id, idx) => {
    if (idx === 0) {
      return buildDemoStarterEntry(id, debatersById, {
        isCaptain: true,
        evaluated,
        score: { attendance: 2, speaker_perf: 7, round_wins: 3, tournament_z: 2.15, base_points: 12, final_points: 24 },
      });
    }
    if (idx === 1) {
      return buildDemoStarterEntry(id, debatersById, {
        isCaptain: false,
        evaluated,
        score: { attendance: 2, speaker_perf: 3, round_wins: 3, tournament_z: 1.2, base_points: 8, final_points: 8 },
      });
    }
    return buildDemoStarterEntry(id, debatersById, {
      isCaptain: false,
      evaluated,
      score: { attendance: 2, speaker_perf: 1, round_wins: 2, tournament_z: 0.3, base_points: 5, final_points: 5 },
    });
  });

  const mySubEntries = myValidSubs.map((id) => buildDemoSubEntry(id, debatersById));
  const myTotal = evaluated ? myStarterEntries.reduce((sum, s) => sum + Number(s.final_points || 0), 0) : 0;

  const myReceipt = {
    valid_entry: true,
    is_preview_roster: !evaluated,
    event_weight: 1,
    transfer_penalty: 0,
    raw_squad_points: myTotal,
    weighted_points: myTotal,
    final_points: myTotal,
    banked_free_transfer_won: evaluated,
    roster_ids: [...myOrderedStarters, ...myValidSubs],
    starters: myStarterEntries,
    subs: mySubEntries,
  };

  const receiptsForEvent = { [myUid]: myReceipt };
  const standings = [
    {
      uid: myUid,
      display_name: myDisplayName || "Ty",
      total_points: myTotal,
      rank: 1,
      rank_delta: null,
      free_transfers_remaining: evaluated ? 2 : 1,
      free_transfers_won_events: evaluated ? [evId] : [],
      event_points: evaluated ? { [evId]: myTotal } : {},
    },
  ];

  const pickemByUid = {
    [myUid]: {
      correct: evaluated ? 1 : 0,
      total: 1,
      items: [{ id: SAMPLE_PICKEM_QUESTION.id, picked: pickemChoice || resolvedPickem }],
    },
  };

  const mergedDebatersById = new Map(debatersById);
  TOUR_FAKE_DEBATERS.forEach((fakeDeb) => {
    mergedDebatersById.set(fakeDeb.id, fakeDeb);
  });

  (bots || []).forEach((bot, idx) => {
    const botCap = bot.captain_id || bot.starters[0] || null;
    const botFlanks = (bot.starters || []).filter((id) => id !== botCap);
    const botOrdered = [botCap, ...botFlanks].filter(Boolean);
    const botStarterEntries = botOrdered.map((id, sIdx) => {
      if (sIdx === 0) {
        return buildDemoStarterEntry(id, mergedDebatersById, {
          isCaptain: true,
          evaluated,
          score: bot.scores.cap,
        });
      }
      if (sIdx === 1) {
        return buildDemoStarterEntry(id, mergedDebatersById, {
          isCaptain: false,
          evaluated,
          score: bot.scores.s1,
        });
      }
      return buildDemoStarterEntry(id, mergedDebatersById, {
        isCaptain: false,
        evaluated,
        score: bot.scores.s2,
      });
    });
    const botSubEntries = (bot.subs || []).filter(Boolean).map((id) => buildDemoSubEntry(id, mergedDebatersById));
    const botTotal = evaluated ? Number(bot.total || 0) : 0;

    receiptsForEvent[bot.uid] = {
      valid_entry: true,
      is_preview_roster: !evaluated,
      event_weight: 1,
      transfer_penalty: 0,
      raw_squad_points: botTotal,
      weighted_points: botTotal,
      final_points: botTotal,
      banked_free_transfer_won: false,
      roster_ids: [...botOrdered, ...(bot.subs || []).filter(Boolean)],
      starters: botStarterEntries,
      subs: botSubEntries,
    };

    standings.push({
      uid: bot.uid,
      display_name: bot.display_name,
      total_points: botTotal,
      rank: idx + 2,
      rank_delta: null,
      free_transfers_remaining: 1,
      free_transfers_won_events: [],
      event_points: evaluated ? { [evId]: botTotal } : {},
    });

    pickemByUid[bot.uid] = {
      correct: 0,
      total: 1,
      items: [{ id: SAMPLE_PICKEM_QUESTION.id, picked: otherOption }],
    };
  });

  if (evaluated) {
    standings.sort((a, b) => b.total_points - a.total_points);
    standings.forEach((row, i) => {
      row.rank = i + 1;
    });
  }

  const topStarter = [...myStarterEntries].sort(
    (a, b) => Number(b.final_points || 0) - Number(a.final_points || 0)
  )[0];

  const mvpByEvent = evaluated
    ? {
        [evId]: {
          uid: myUid,
          display_name: myDisplayName || "Ty",
          points: myTotal,
          top_debater_id: topStarter ? topStarter.debater_id : null,
          top_debater_name: topStarter ? topStarter.display_name : null,
          top_debater_points: topStarter ? topStarter.final_points : 0,
        },
      }
    : {};

  const pickemLeaderboard = evaluated
    ? standings.map((s, idx) => ({
        uid: s.uid,
        display_name: s.display_name,
        rank: s.uid === myUid ? 1 : Math.max(2, idx + 1),
        correct: s.uid === myUid ? 1 : 0,
        total: 1,
        accuracy_pct: s.uid === myUid ? 100 : 0,
        transfers_won: s.uid === myUid ? 1 : 0,
      })).sort((a, b) => a.rank - b.rank)
    : [];

  const leagueMeta = {
    name: "Ukázková liga (Olšanův Pohár)",
    invite_code: "",
    member_uids: standings.map((s) => s.uid),
  };

  const compiledLeague = {
    name: leagueMeta.name,
    invite_code: "",
    standings,
    receipts: { [evId]: receiptsForEvent },
    mvp_by_event: mvpByEvent,
    pickems: {
      [evId]: {
        by_uid: pickemByUid,
        winners: evaluated ? [myUid] : [],
        collusion_voided: false,
        tiebreaker_applied: false,
      },
    },
    pickem_leaderboard: pickemLeaderboard,
  };

  return {
    event,
    leagueMeta,
    compiledLeague,
    myReceipt,
    debatersById: mergedDebatersById,
    pickemResult: evaluated ? { correct: 1, total: 1, wonTransfer: true } : null,
  };
}

// Intro Carousel Slides (First-Principles, 5 cards)
const INTRO_DEMO_STAR = { id: "_ic1", display_name: "Hvězda", overall_rating: 96, wsdc_count: 1, ib_tier: "ruby" };
const INTRO_DEMO_CAP = { id: "_ic2", display_name: "Kapitán", overall_rating: 88, wsdc_count: 0, ib_tier: "gold" };
const INTRO_DEMO_S1 = { id: "_ic3", display_name: "Starter", overall_rating: 80, wsdc_count: 0, ib_tier: "silver" };

function buildIntroCard1Manager() {
  const wrap = el("div", "f-intro-slide");
  const vis = el("div", "f-intro-vis f-intro-vis-sockets");
  const row = el("div", "f-intro-socket-row");
  ["?", "?", "?", "?", "?"].forEach((q, idx) => {
    const slot = el("div", `f-intro-ghost-sock${idx === 2 ? " is-cap" : ""}`);
    slot.appendChild(el("span", "f-intro-ghost-q mono", q));
    row.appendChild(slot);
  });
  vis.appendChild(row);
  vis.appendChild(el("div", "f-intro-vis-arrow mono", "↓ VYBÍRÁŠ SKUTEČNÉ DEBATÉRY"));
  const filledRow = el("div", "f-intro-socket-row is-filled");
  [INTRO_DEMO_S1, INTRO_DEMO_STAR, INTRO_DEMO_CAP, DEMO_VALUE, DEMO_CAPTAIN].forEach((d, idx) => {
    const mini = el("div", `f-intro-filled-chip${idx === 1 ? " is-star" : idx === 2 ? " is-cap" : ""}`);
    mini.appendChild(renderShieldToken(d, { size: "sm", isCaptain: idx === 2, interactive: false }));
    filledRow.appendChild(mini);
  });
  vis.appendChild(filledRow);
  wrap.appendChild(vis);

  wrap.appendChild(el("div", "f-eyebrow mono is-lime", "1 Z 5"));
  wrap.appendChild(el("h3", "f-tour-title", "Jsi trenér"));
  wrap.appendChild(
    el(
      "p",
      "f-intro-body",
      "Poskládáš si vlastní tým ze skutečných českých debatérů. Sám za ně nedebatuješ, jen vybíráš lidi, kterým se na turnajích zadaří."
    )
  );
  return wrap;
}

function buildIntroCard2Points() {
  const wrap = el("div", "f-intro-slide");
  const vis = el("div", "f-intro-vis f-intro-vis-flow");
  const step1 = el("div", "f-intro-flow-pill");
  step1.appendChild(svgIcon("trophy", 14));
  step1.appendChild(el("span", "", "Skutečný turnaj"));
  vis.appendChild(step1);
  vis.appendChild(el("span", "f-intro-flow-arr mono", "→"));
  const step2 = el("div", "f-intro-flow-pill is-blue");
  step2.appendChild(el("span", "", "Účast + výhry + řečnické body"));
  vis.appendChild(step2);
  vis.appendChild(el("span", "f-intro-flow-arr mono", "→"));
  const step3 = el("div", "f-intro-flow-pill is-lime");
  step3.appendChild(el("span", "mono", "TVOJE BODY"));
  vis.appendChild(step3);
  wrap.appendChild(vis);

  wrap.appendChild(el("div", "f-eyebrow mono is-blue", "2 Z 5"));
  wrap.appendChild(el("h3", "f-tour-title", "Skutečné výsledky = tvoje body"));
  wrap.appendChild(
    el(
      "p",
      "f-intro-body",
      "Tvoji debatéři jezdí na opravdové turnaje a ty za jejich výkony sbíráš body do tabulky."
    )
  );
  return wrap;
}

function buildIntroCard3Team() {
  const wrap = el("div", "f-intro-slide");
  const vis = el("div", "f-tut-visual f-tut-vis-squad f-intro-vis-compact");

  const capRow = el("div", "f-tut-mini-cap-row");
  const capWrap = el("div", "f-tut-mini-slot is-cap");
  capWrap.appendChild(renderShieldToken(INTRO_DEMO_CAP, { size: "sm", isCaptain: true, interactive: false }));
  capWrap.appendChild(el("span", "f-tut-mini-tag mono is-lime", "KAPITÁN (2×)"));
  capRow.appendChild(capWrap);
  vis.appendChild(capRow);

  const flankRow = el("div", "f-tut-mini-flank-row");
  const s1 = el("div", "f-tut-mini-slot");
  s1.appendChild(renderShieldToken(INTRO_DEMO_STAR, { size: "sm", interactive: false }));
  s1.appendChild(el("span", "f-tut-mini-tag mono is-warn", "WSDC ★ (BEZ C)"));
  flankRow.appendChild(s1);
  const s2 = el("div", "f-tut-mini-slot");
  s2.appendChild(renderShieldToken(INTRO_DEMO_S1, { size: "sm", interactive: false }));
  s2.appendChild(el("span", "f-tut-mini-tag mono", "STARTER (1×)"));
  flankRow.appendChild(s2);
  vis.appendChild(flankRow);

  const benchRow = el("div", "f-tut-mini-bench mono");
  benchRow.appendChild(el("span", "f-tut-mini-pill", "NÁHRADNÍK 1 (LAVIČKA)"));
  benchRow.appendChild(el("span", "f-tut-mini-pill", "NÁHRADNÍK 2 (LAVIČKA)"));
  vis.appendChild(benchRow);
  wrap.appendChild(vis);

  wrap.appendChild(el("div", "f-eyebrow mono is-lime", "3 Z 5"));
  wrap.appendChild(el("h3", "f-tour-title", "Tvůj tým"));
  wrap.appendChild(
    el(
      "p",
      "f-intro-body",
      "Body ti přináší 3 hráči v základu, přičemž jeden z nich je Kapitán s dvojnásobným bodováním. Dva náhradníci čekají na lavičce a nastoupí jen tehdy, když někdo ze základu na turnaj nedorazí."
    )
  );
  wrap.appendChild(
    el(
      "p",
      "f-intro-note",
      "Debatéři se zlatou WSDC hvězdou (★/☆) nemohou být Kapitán."
    )
  );
  return wrap;
}

function buildIntroCard4Money() {
  const wrap = el("div", "f-intro-slide");
  const vis = el("div", "f-intro-vis f-intro-vis-money");
  const barHead = el("div", "f-intro-money-head mono");
  barHead.appendChild(el("span", "", "ROZPOČET"));
  barHead.appendChild(el("strong", "is-lime", "100M CELKEM"));
  vis.appendChild(barHead);

  const segBar = el("div", "f-intro-money-bar");
  const segs = [
    { lbl: "32M", w: 32, cls: "is-star" },
    { lbl: "17M", w: 17, cls: "" },
    { lbl: "17M", w: 17, cls: "" },
    { lbl: "17M", w: 17, cls: "" },
    { lbl: "17M", w: 17, cls: "" },
  ];
  segs.forEach((sg) => {
    const seg = el("div", `f-intro-money-seg mono ${sg.cls}`, sg.lbl);
    seg.style.width = `${sg.w}%`;
    segBar.appendChild(seg);
  });
  vis.appendChild(segBar);
  vis.appendChild(
    el("div", "f-intro-money-ex mono", "Příklad: Hvězda 32M + čtyři × 17M = 100M")
  );
  wrap.appendChild(vis);

  wrap.appendChild(el("div", "f-eyebrow mono is-orange", "4 Z 5"));
  wrap.appendChild(el("h3", "f-tour-title", "Tvoje peníze"));
  wrap.appendChild(
    el(
      "p",
      "f-intro-body",
      "Na nákup 5 debatérů máš rozpočet 100M, tedy zhruba 20M na jednoho. Když si koupíš drahou hvězdu, musíš ušetřit jinde."
    )
  );
  return wrap;
}

function buildIntroCard5Season() {
  const wrap = el("div", "f-intro-slide");
  const vis = el("div", "f-intro-vis f-intro-vis-season");
  const line = el("div", "f-intro-timeline");
  ["Turnaj 1", "Turnaj 2", "Turnaj 3"].forEach((lbl, idx) => {
    const node = el("div", "f-intro-tl-node");
    node.appendChild(el("span", `f-intro-tl-dot${idx === 0 ? " is-active" : ""}`));
    node.appendChild(el("span", "f-intro-tl-lbl mono", lbl));
    line.appendChild(node);
    if (idx < 2) line.appendChild(el("span", "f-intro-tl-link"));
  });
  vis.appendChild(line);

  const trophyPill = el("div", "f-intro-season-trophy mono");
  trophyPill.appendChild(svgIcon("trophy", 16));
  trophyPill.appendChild(el("span", "", "KAMARÁDSKÁ LIGA"));
  vis.appendChild(trophyPill);
  wrap.appendChild(vis);

  wrap.appendChild(el("div", "f-eyebrow mono is-blue", "5 Z 5"));
  wrap.appendChild(el("h3", "f-tour-title", "Sezóna"));
  wrap.appendChild(
    el(
      "p",
      "f-intro-body",
      "Během sezóny se hraje víc turnajů, mezi kterými můžeš sestavu upravovat a měřit se s kamarády v soukromé lize."
    )
  );
  return wrap;
}

export const INTRO_CAROUSEL_PAGES = [
  buildIntroCard1Manager,
  buildIntroCard2Points,
  buildIntroCard3Team,
  buildIntroCard4Money,
  buildIntroCard5Season,
];

export function getSpotlightSteps(
  phase,
  { hasLeague = false, joinedViaInviteLink = false, isMobile = false } = {}
) {
  if (phase === 1) {
    return [
      {
        id: "intro",
        kicker: "VÍTEJ",
        title: "Vítej v Buzernat Fantasy!",
        centered: true,
        blocking: true,
        isIntroCarousel: true,
        highlightGroups: [],
      },
      {
        id: "pick_captain",
        kicker: "KROK 1: KAPITÁN",
        title: "Vyber si Kapitána",
        blocking: false,
        goalKind: "captain",
        body:
          "Kapitán má dvojnásobné body, ale nemůže jím být debatér se zlatou WSDC hvězdou (★/☆). " +
          (isMobile
            ? "Klepni na horní pole a vyber si ho."
            : "Vyber si ho v burze, nebo ho přetáhni na horní pole."),
        hideNextBtn: true,
        highlightGroups: [
          [".f-formation-captain-row"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "draft_starters",
        kicker: "KROK 2: STARTEŘI",
        title: "Vyber 2 startery",
        blocking: false,
        goalKind: "starters",
        body: "Starteři bodují na každém turnaji a na tahle místa už můžeš vzít i WSDC hvězdy.",
        hideNextBtn: true,
        hideBackBtn: true,
        highlightGroups: [
          [".f-formation-starters-row"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "draft_subs",
        kicker: "KROK 3: NÁHRADNÍCI",
        title: "Vyber 2 náhradníky",
        blocking: false,
        goalKind: "subs",
        body: "Náhradníci zaskočí jen tehdy, když některý starter vynechá turnaj, takže se vyplatí vzít aktivní debatéry.",
        hideNextBtn: true,
        hideBackBtn: true,
        highlightGroups: [
          [".f-bench-tray"],
          [".f-market-panel", ".f-pitch-mkt-btn"],
        ],
      },
      {
        id: "save_squad",
        kicker: "KROK 4: ULOŽIT",
        title: "Ulož svůj tým",
        blocking: false,
        goalKind: "save",
        shinySave: true,
        scrimAlpha: 0.86,
        body: "Klepni dole na Uložit, čímž tým potvrdíš a odemkneš zbytek Fantasy.",
        hideNextBtn: true,
        hideBackBtn: true,
        highlightGroups: [
          ["#sticky-save-bar"],
        ],
      },
    ];
  }

  return [
    {
      id: "team_ready",
      kicker: "TÝM ULOŽEN",
      title: "Tvůj tým je připravený",
      centered: true,
      blocking: true,
      isTeamReady: true,
      nextLabel: "Pokračovat →",
      highlightGroups: [],
    },
    {
      id: "hub_tournament",
      kicker: "1 Z 6: TURNAJ A PŘESTUPY",
      title: "Olšanův Pohár a přestupy",
      blocking: false,
      mobileManualNext: true,
      body: "Nahoře vidíš aktuální turnaj a čas do uzávěrky. Svoji pětici můžeš kdykoli zdarma přeskládat, na nové nákupy máš 1 přestup zdarma za půlsezónu a každý další stojí 8 bodů.",
      nextLabel: "Další →",
      highlightGroups: [
        ["#tournament-hero-mount .f-event-hero", "#tournament-hero-mount"],
        [".f-tel-ft"],
      ],
    },
    {
      id: "pickems_intro",
      kicker: "2 Z 6: TIPOVAČKA",
      title: "Tipovačka",
      centered: true,
      blocking: true,
      body: "Před každým turnajem můžeš tipnout pár otázek. Body se nepřičítají do tabulky, ale nejlepší tipér v lize získá přestup zdarma navíc.",
      nextLabel: "Rozumím →",
      highlightGroups: [],
    },
    {
      id: "pickems_open_tab",
      kicker: "3 Z 6: OTEVŘI TIPOVAČKU",
      title: "Přepni na Tipovačku",
      blocking: false,
      forceCard: true,
      hideNextBtn: true,
      goalKind: "click_pickems_tab",
      scrimAlpha: 0.82,
      body: isMobile
        ? "Klepni dole na záložku Tipovačka."
        : "Klikni nahoře na záložku Tipovačka.",
      highlightGroups: [
        ['[data-tab-btn="pickems"]'],
      ],
    },
    {
      id: "hub_pickems_live",
      kicker: "4 Z 6: UKÁZKOVÝ TIP",
      title: "Zkus si tipnout",
      blocking: false,
      mobileManualNext: true,
      goalKind: "sample_pickem",
      body: "Zkus si odpovědět na ukázkovou otázku k Olšanovu poháru. Skutečné tipy se pak ukládají automaticky.",
      nextLabel: "Další: Liga →",
      mobileNextLabel: "Liga →",
      highlightGroups: [
        [".f-pickem-list", "#pickems-mount .f-panel"],
      ],
    },
    {
      id: "hub_scout_league",
      kicker: "5 Z 6: SOUPEŘI",
      title: "Prohlédni si soupeře",
      blocking: false,
      mobileManualNext: true,
      body: "V lize proti tobě stojí Brolin Šándor, Čikita Domanská a Petra Zimáková. Rozklikni si jejich sestavy, a až budeš připravený, spusť vyhodnocení Olšanova poháru.",
      nextLabel: "Vyhodnotit turnaj →",
      mobileNextLabel: "Vyhodnotit →",
      highlightGroups: [
        ["#league-mount"],
      ],
    },
    {
      id: "hub_standings_after",
      kicker: "6 Z 6: VÝSLEDKY",
      title: "Jsi na 1. místě!",
      blocking: false,
      mobileManualNext: true,
      hideBackBtn: true,
      body: "Takhle vypadá tabulka a rozpis bodů po turnaji. Můžeš si projít výsledky ostatních, nebo tutoriál rovnou dokončit.",
      nextLabel: "Dokončit tutoriál",
      mobileNextLabel: "Dokončit",
      highlightGroups: [
        ["#league-mount"],
      ],
    },
    {
      id: "all_set",
      kicker: "HOTOVO",
      title: "Tutoriál dokončen",
      centered: true,
      blocking: true,
      hideBackBtn: true,
      body:
        hasLeague || joinedViaInviteLink
          ? "Ukázkové body z Olšanova poháru jsme vynulovali, ale tvůj poskládaný tým zůstává uložený. Teď už je všechno připravené ke hře."
          : "Ukázkové body z Olšanova poháru jsme vynulovali, ale tvůj poskládaný tým zůstává uložený. Teď se můžeš přidat do kamarádské ligy, nebo si založit vlastní.",
      nextLabel:
        hasLeague || joinedViaInviteLink
          ? "Jdeme hrát"
          : "Připojit se do ligy →",
      secondaryLabel:
        hasLeague || joinedViaInviteLink ? null : "Zatím hrát sólo",
      highlightGroups: [],
    },
  ];
}

function getMobileStripLabel(step, { startersDrafted, captainDrafted, subsDrafted, samplePickemChoice }) {
  switch (step.id) {
    case "pick_captain":
      return captainDrafted ? "✓ Kapitán vybraný" : "Vyber Kapitána (2×) nahoře";
    case "draft_starters":
      return startersDrafted >= 2 ? "✓ Starteři přidáni" : `Vyber startery (${startersDrafted}/2)`;
    case "draft_subs":
      return subsDrafted >= 2 ? "✓ Lavička hotová" : `Vyber náhradníky (${subsDrafted}/2)`;
    case "save_squad":
      return "Klepni na ULOŽIT dole ↓";
    case "hub_tournament":
      return "Olšanův Pohár a přestupy";
    case "pickems_open_tab":
      return "Klepni na Tipovačku dole ↓";
    case "hub_pickems_live":
      return samplePickemChoice ? `✓ Vybráno „${samplePickemChoice}“` : "Tipovačka: vyber Ano nebo Ne";
    case "hub_scout_league":
      return "Prohlédni si soupeře";
    case "hub_standings_after":
      return "Jsi na 1. místě!";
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
    introPage = 0,
    hasLeague = false,
    joinedViaInviteLink = false,
    startersDrafted = 0,
    captainDrafted = false,
    subsDrafted = 0,
    teamReadySummary = null,
    mobileIntroOpen = true,
    samplePickemChoice = null,
    onIntroPageChange,
    onDismissMobileIntro,
    onOpenMobileIntro,
    onNext,
    onSecondary,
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
    document.body.classList.remove("f-tour-active", "f-tour-save-shiny", "f-tour-mobile-bar");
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
  const steps = getSpotlightSteps(phase, { hasLeague, joinedViaInviteLink, isMobile });
  const idx = Math.max(0, Math.min(steps.length - 1, Number(stepIndex) || 0));
  const step = steps[idx];

  const isForcedCard = Boolean(step.forceCard);
  const isMobileIntroModal = Boolean(
    isMobile && !step.centered && !isForcedCard && mobileIntroOpen
  );
  const isMobileSlimBar = Boolean(
    isMobile && !step.centered && !isForcedCard && !mobileIntroOpen
  );
  const isCenteredModal = Boolean(step.centered || isMobileIntroModal);
  const isBlocking = Boolean(step.blocking || isCenteredModal);

  cleanupListeners();
  overlayEl.classList.remove("hidden");
  overlayEl.classList.toggle("is-nonblocking", !isBlocking);
  document.body.classList.add("f-tour-active");
  document.body.dataset.tourStep = step.id;
  document.body.classList.toggle("f-tour-save-shiny", Boolean(step.shinySave && !isMobileIntroModal));
  document.body.classList.toggle("f-tour-mobile-bar", isMobileSlimBar);
  clear(overlayEl);

  // Full-viewport SVG dark scrim with razor-sharp transparent cutouts for EACH highlighted area!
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
    const strokeColor = step.shinySave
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
        getMobileStripLabel(step, {
          startersDrafted,
          captainDrafted,
          subsDrafted,
          samplePickemChoice,
        })
      )
    );
    mobileBar.appendChild(barLeft);

    const barRight = el("div", "f-tour-topbar-actions");
    const infoBtn = el("button", "f-tour-topbar-ico mono", "?");
    infoBtn.type = "button";
    infoBtn.setAttribute("aria-label", "Zobrazit nápovědu ke kroku");
    infoBtn.title = "Zobrazit nápovědu ke kroku";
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
        step.mobileNextLabel || "Další →"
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
    skipBtn.setAttribute("aria-label", "Přeskočit");
    skipBtn.title = "Přeskočit";
    skipBtn.appendChild(svgIcon("close", 14));
    skipBtn.addEventListener("click", () => {
      sfx.pick();
      if (onSkip) onSkip();
    });
    barRight.appendChild(skipBtn);

    mobileBar.appendChild(barRight);
    overlayEl.appendChild(mobileBar);
  } else if (step.isIntroCarousel) {
    // 5-Card Swipeable Intro Carousel (Phase 1 Step 0)
    const totalIntro = INTRO_CAROUSEL_PAGES.length;
    const pIdx = Math.max(0, Math.min(totalIntro - 1, Number(introPage) || 0));

    card = el("div", "f-tour-card is-welcome is-intro-carousel");
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", "true");
    card.setAttribute("aria-label", "Vítej v Buzernat Fantasy");

    const head = el("div", "f-tour-card-head");
    head.appendChild(el("span", "f-eyebrow mono is-lime", "BUZERNAT FANTASY"));
    const skipBtn = el("button", "f-tour-skip mono", "Přeskočit");
    skipBtn.type = "button";
    skipBtn.addEventListener("click", () => {
      sfx.pick();
      if (onSkip) onSkip();
    });
    head.appendChild(skipBtn);
    card.appendChild(head);

    const stage = el("div", "f-intro-stage");
    stage.appendChild(INTRO_CAROUSEL_PAGES[pIdx]());
    attachHorizontalSwipe(stage, {
      onPrev: () => {
        if (pIdx > 0 && onIntroPageChange) {
          sfx.pick();
          onIntroPageChange(pIdx - 1);
        }
      },
      onNext: () => {
        if (pIdx < totalIntro - 1 && onIntroPageChange) {
          sfx.pick();
          onIntroPageChange(pIdx + 1);
        }
      },
    });
    card.appendChild(stage);

    const foot = el("div", "f-tour-foot f-intro-foot");
    const dots = el("div", "f-tut-dots");
    for (let i = 0; i < totalIntro; i += 1) {
      const dot = el("button", `f-tut-dot${i === pIdx ? " is-active" : ""}`);
      dot.type = "button";
      dot.setAttribute("aria-label", `Úvodní karta ${i + 1}`);
      dot.addEventListener("click", () => {
        if (i !== pIdx && onIntroPageChange) {
          sfx.pick();
          onIntroPageChange(i);
        }
      });
      dots.appendChild(dot);
    }
    foot.appendChild(dots);

    const btns = el("div", "f-tour-btns");
    if (pIdx > 0) {
      const prevBtn = el("button", "f-mini-btn", "← Zpět");
      prevBtn.type = "button";
      prevBtn.addEventListener("click", () => {
        sfx.pick();
        if (onIntroPageChange) onIntroPageChange(pIdx - 1);
      });
      btns.appendChild(prevBtn);
    }
    const isLastIntro = pIdx === totalIntro - 1;
    const nextBtn = el(
      "button",
      "f-btn f-btn-primary f-tour-next",
      isLastIntro ? "Poskládat tým →" : "Další →"
    );
    nextBtn.type = "button";
    nextBtn.addEventListener("click", () => {
      sfx.pick();
      if (isLastIntro) {
        if (onNext) onNext();
      } else if (onIntroPageChange) {
        onIntroPageChange(pIdx + 1);
      }
    });
    btns.appendChild(nextBtn);
    foot.appendChild(btns);
    card.appendChild(foot);
    overlayEl.appendChild(card);
  } else {
    card = el(
      "div",
      `f-tour-card${isCenteredModal ? " is-welcome" : " is-docked"}${isForcedCard && isMobile ? " is-mobile-top" : ""}`
    );
    card.setAttribute("role", "dialog");
    card.setAttribute("aria-modal", isBlocking ? "true" : "false");
    card.setAttribute("aria-label", step.title);

    const head = el("div", "f-tour-card-head");
    head.appendChild(el("span", "f-eyebrow mono is-lime", step.kicker));
    if (step.id !== "all_set") {
      const skipBtn = el("button", "f-tour-skip mono", "Přeskočit");
      skipBtn.type = "button";
      skipBtn.addEventListener("click", () => {
        sfx.pick();
        if (onSkip) onSkip();
      });
      head.appendChild(skipBtn);
    }
    card.appendChild(head);

    card.appendChild(el("h3", "f-tour-title", step.title));

    if (step.isTeamReady && teamReadySummary) {
      const sum = el("div", "f-team-ready-summary");
      const shieldsRow = el("div", "f-team-ready-shields");
      (teamReadySummary.members || []).forEach((m) => {
        const slot = el("div", `f-team-ready-slot${m.isCaptain ? " is-cap" : ""}`);
        slot.appendChild(
          renderShieldToken(m.debater, { size: "sm", isCaptain: m.isCaptain, interactive: false })
        );
        slot.appendChild(
          el("span", `f-team-ready-tag mono${m.isCaptain ? " is-lime" : ""}`, m.tag)
        );
        shieldsRow.appendChild(slot);
      });
      sum.appendChild(shieldsRow);

      const meta = el("div", "f-team-ready-meta");
      meta.appendChild(
        el("span", "f-team-ready-cost mono", `Celková cena: ${Number(teamReadySummary.totalCost || 0).toFixed(1)}M / 100.0M`)
      );
      meta.appendChild(el("span", "f-team-ready-event", teamReadySummary.eventLine || ""));
      sum.appendChild(meta);
      card.appendChild(sum);
    } else if (step.body) {
      card.appendChild(el("p", "f-tour-body", step.body));
    } else if (Array.isArray(step.bullets) && step.bullets.length > 0) {
      card.appendChild(buildBulletList(step.bullets, "f-tour-bullets"));
    }

    // Live Goal Status Pill (kept only for counters and answered sample pick'em)
    if (!isMobileIntroModal) {
      if (step.goalKind === "starters") {
        const done = startersDrafted >= 2;
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${done ? " is-done" : ""}`,
            done ? "✓ Starteři přidáni" : `Vybráno ${startersDrafted} / 2`
          )
        );
      } else if (step.goalKind === "subs") {
        const done = subsDrafted >= 2;
        card.appendChild(
          el(
            "div",
            `f-tour-try-pill mono${done ? " is-done" : ""}`,
            done ? "✓ Náhradníci přidáni" : `Vybráno ${subsDrafted} / 2`
          )
        );
      } else if (step.goalKind === "sample_pickem" && samplePickemChoice) {
        card.appendChild(
          el("div", "f-tour-try-pill mono is-done", `✓ Vybráno „${samplePickemChoice}“`)
        );
      }
    }

    const foot = el("div", "f-tour-foot");
    const dots = el("div", "f-tut-dots");
    steps.forEach((_, i) => {
      dots.appendChild(el("span", `f-tut-dot is-static${i === idx ? " is-active" : ""}`));
    });
    foot.appendChild(dots);

    const btns = el("div", "f-tour-btns");
    if (idx > 0 && !step.hideBackBtn && step.id !== "all_set") {
      const backBtn = el("button", "f-mini-btn", "← Zpět");
      backBtn.type = "button";
      backBtn.addEventListener("click", () => {
        sfx.pick();
        if (onBack) onBack();
      });
      btns.appendChild(backBtn);
    }

    if (step.secondaryLabel && onSecondary && !isMobileIntroModal) {
      const secBtn = el("button", "f-btn f-btn-secondary f-tour-next", step.secondaryLabel);
      secBtn.type = "button";
      secBtn.addEventListener("click", () => {
        sfx.pick();
        onSecondary();
      });
      btns.appendChild(secBtn);
    }

    if (isMobileIntroModal) {
      const gotItBtn = el("button", "f-btn f-btn-primary f-tour-next", "Rozumím →");
      gotItBtn.type = "button";
      gotItBtn.addEventListener("click", () => {
        sfx.pick();
        if (onDismissMobileIntro) onDismissMobileIntro();
      });
      btns.appendChild(gotItBtn);
    } else if (!step.hideNextBtn) {
      const nextBtn = el("button", "f-btn f-btn-primary f-tour-next", step.nextLabel || "Další →");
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

  // Scroll primary target into view once on step entry (skip fixed elements like bottom tabs or Save bar)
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

  const syncPositions = () => {
    const vw = window.innerWidth;
    const vh = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
    const margin = 14;

    if (isCenteredModal && card) {
      const cardW = Math.min(step.isIntroCarousel ? 460 : 430, vw - margin * 2);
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

    // On mobile slim-bar mode, if a bottom sheet (Market, Slot Action Sheet, or League Scorecard) is open,
    // spotlight ONLY that sheet so covered borders never bleed across the sheet!
    let activeMobileSheet = null;
    if (isMobileSlimBar) {
      const openSlotSheet = document.querySelector("#slot-action-sheet:not(.hidden)");
      const openMktSheet = document.querySelector("#market-mount.is-sheet-mode.is-sheet-open .f-market-panel");
      const openScoreSheet = document.querySelector(".f-scorecard-col.is-sheet-mode.is-sheet-open");
      if (openSlotSheet && openSlotSheet.getBoundingClientRect().height > 20) {
        activeMobileSheet = openSlotSheet;
      } else if (openMktSheet && openMktSheet.getBoundingClientRect().height > 20) {
        activeMobileSheet = openMktSheet;
      } else if (openScoreSheet && openScoreSheet.getBoundingClientRect().height > 20) {
        activeMobileSheet = openScoreSheet;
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

    const saveBarElForCutout = document.getElementById("sticky-save-bar");
    const saveBarRectForCutout =
      saveBarElForCutout && !saveBarElForCutout.classList.contains("hidden")
        ? saveBarElForCutout.getBoundingClientRect()
        : null;
    const topClipLimit = mobileBar
      ? Math.max(0, mobileBar.getBoundingClientRect().bottom - svgRect.top + 4)
      : 0;
    const bottomClipLimit =
      !step.shinySave && saveBarRectForCutout && saveBarRectForCutout.height > 8
        ? Math.max(topClipLimit, saveBarRectForCutout.top - svgRect.top - 4)
        : shFull;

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
      const rawY = rect.top - svgRect.top - pad;
      const rawBottom = rect.bottom - svgRect.top + pad;
      const y = Math.max(topClipLimit, rawY);
      const y2 = Math.min(bottomClipLimit, rawBottom);
      const w = Math.max(0, rect.width + pad * 2);
      const h = Math.max(0, y2 - y);

      const offscreen = rect.bottom <= 0 || rect.top >= vh || rect.right <= 0 || rect.left >= vw;
      if (offscreen || w < 4 || h < 8) {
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

    const desktopCardMaxW = phase === 1 ? 330 : 352;
    const cardW = Math.min(isForcedCard && isMobile ? 420 : desktopCardMaxW, vw - margin * 2);
    const cardH = card.offsetHeight || 200;
    const saveBarEl = document.getElementById("sticky-save-bar");
    const saveBarVisible = Boolean(saveBarEl && !saveBarEl.classList.contains("hidden"));
    const saveBarH = saveBarVisible ? saveBarEl.getBoundingClientRect().height || 66 : 0;
    const bottomReserve = saveBarH + 16;

    let cx;
    let cy;
    if (isForcedCard && isMobile) {
      cx = Math.max(margin, (vw - cardW) / 2);
      cy = 68;
    } else if (step.shinySave) {
      cx = Math.max(margin, (vw - cardW) / 2);
      cy = Math.max(76, vh - cardH - bottomReserve - 12);
    } else if (phase === 1) {
      cx = margin + 4;
      const primaryInBottomHalf = Boolean(primaryRect && primaryRect.y + primaryRect.h / 2 > vh * 0.54);
      cy = primaryInBottomHalf
        ? 76
        : Math.max(76, vh - cardH - bottomReserve);
    } else if (step.id === "hub_scout_league" || step.id === "hub_standings_after") {
      // Dock bottom-left under the short standings table so the right-hand Scorecard total stays 100% visible
      cx = margin + 4;
      cy = Math.max(76, vh - cardH - bottomReserve);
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
    if (ev.defaultPrevented || overlayEl.classList.contains("hidden")) return;
    if (ev.key === "Escape") {
      ev.preventDefault();
      if (onSkip) onSkip();
    } else if (step.isIntroCarousel) {
      const totalIntro = INTRO_CAROUSEL_PAGES.length;
      const pIdx = Math.max(0, Math.min(totalIntro - 1, Number(introPage) || 0));
      if (ev.key === "ArrowRight" && pIdx < totalIntro - 1 && onIntroPageChange) {
        ev.preventDefault();
        sfx.pick();
        onIntroPageChange(pIdx + 1);
      } else if (ev.key === "ArrowLeft" && pIdx > 0 && onIntroPageChange) {
        ev.preventDefault();
        sfx.pick();
        onIntroPageChange(pIdx - 1);
      }
    }
  };
  window.addEventListener("keydown", overlayEl._keyHandler);

  // Capture-phase interaction lock: block clicks outside the card / mobile bar and highlighted cutouts.
  // During draft steps, always allow the entire pitch (captain, starters, bench), market, and sheets
  // so the user can tap any drafted debater -> Remove to recover budget anytime.
  const isNodeAllowed = (node) => {
    if (!node || !(node instanceof Element)) return false;
    if (card && card.contains(node)) return true;
    if (mobileBar && mobileBar.contains(node)) return true;
    if (isBlocking || step.id === "hub_tournament") return false;

    for (const item of cutouts) {
      const target = resolveVisibleTarget(item.selectors);
      if (target && target.contains(node)) return true;
    }

    const isDraftStep =
      step.id === "pick_captain" || step.id === "draft_starters" || step.id === "draft_subs";
    if (isDraftStep) {
      const allowedSelectors = [
        ".f-formation-captain-row",
        ".f-formation-starters-row",
        ".f-bench-tray",
        ".f-pitch-mkt-btn",
        "#market-mount",
        "#market-sheet-backdrop:not(.hidden)",
        "#slot-action-sheet:not(.hidden)",
        "#slot-sheet-backdrop:not(.hidden)",
      ];
      for (const sel of allowedSelectors) {
        const elMatch = document.querySelector(sel);
        if (elMatch && elMatch.contains(node)) return true;
      }
    }
    if (step.id === "hub_scout_league" || step.id === "hub_standings_after") {
      const leagueAllowed = [
        "#league-mount",
        ".f-scorecard-col",
        "#scorecard-sheet-backdrop:not(.hidden)",
      ];
      for (const sel of leagueAllowed) {
        const elMatch = document.querySelector(sel);
        if (elMatch && elMatch.contains(node)) return true;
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
