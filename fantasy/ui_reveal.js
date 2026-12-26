/**
 * Skippable Matchday Reveal Ceremony ("Pack Opening" for your weekend Fantasy score).
 * Runs once per newly scored event (persisted in localStorage) and can be replayed anytime.
 * Pure GPU transform/opacity animations (60fps on every phone), safe DOM APIs only.
 */

import {
  clear,
  el,
  formatFantasyPoints,
  humanizeSlug,
  renderShieldToken,
  speakerTierLabel,
  svgIcon,
} from "./ui_dom.js?v=10";
import { animateNumber, prefersReducedMotion, sfx, spawnTierSparks } from "./ui_motion.js?v=11";

const REVEAL_STORAGE_PREFIX = "karticky_reveal_seen_v1:";

export function hasSeenMatchdayReveal(uid, eventId) {
  if (!uid || !eventId) return true;
  try {
    return window.localStorage.getItem(`${REVEAL_STORAGE_PREFIX}${uid}:${eventId}`) === "1";
  } catch (_err) {
    return false;
  }
}

export function markMatchdayRevealSeen(uid, eventId) {
  if (!uid || !eventId) return;
  try {
    window.localStorage.setItem(`${REVEAL_STORAGE_PREFIX}${uid}:${eventId}`, "1");
  } catch (_err) {
    // Ignore storage errors
  }
}

let activeRevealTimers = [];

function clearRevealTimers() {
  activeRevealTimers.forEach((id) => window.clearTimeout(id));
  activeRevealTimers = [];
}

/**
 * Renders the skippable Matchday Reveal Ceremony overlay.
 */
export function renderMatchdayReveal(
  backdropEl,
  {
    isOpen = false,
    receipt = null,
    eventLabel = "Matchday",
    leagueName = "",
    rank = null,
    rankDelta = null,
    isMvp = false,
    rivalCallout = "",
    pickemResult = null, // { correct, total, wonTransfer }
    debatersById = null,
    onClose,
    onShare,
    onViewLeague,
  }
) {
  if (!backdropEl) return;
  clearRevealTimers();

  if (!isOpen || !receipt || !receipt.valid_entry) {
    backdropEl.classList.add("hidden");
    backdropEl.classList.remove("is-open");
    clear(backdropEl);
    return;
  }

  backdropEl.classList.remove("hidden");
  backdropEl.classList.add("is-open");
  clear(backdropEl);

  const reduced = prefersReducedMotion();
  const card = el("div", "f-reveal-card");

  const rule = el("div", "brand-rule");
  rule.setAttribute("aria-hidden", "true");
  rule.appendChild(el("span", "brand-rule-seg seg-lime"));
  rule.appendChild(el("span", "brand-rule-seg seg-orange"));
  rule.appendChild(el("span", "brand-rule-seg seg-blue"));
  card.appendChild(rule);

  const body = el("div", "f-reveal-body");

  // Header
  const head = el("div", "f-reveal-head");
  const headCopy = el("div");
  headCopy.appendChild(
    el(
      "div",
      `f-eyebrow mono${isMvp ? " is-lime" : ""}`,
      isMvp ? "★ MATCHDAY MVP REVEAL" : "MATCHDAY SCORE REVEAL"
    )
  );
  headCopy.appendChild(el("h2", "f-reveal-title", eventLabel));
  if (leagueName) {
    headCopy.appendChild(el("div", "f-reveal-league mono", leagueName));
  }
  head.appendChild(headCopy);

  const skipBtn = el("button", "f-icon-btn");
  skipBtn.type = "button";
  skipBtn.setAttribute("aria-label", "Close reveal");
  skipBtn.appendChild(svgIcon("close", 16));
  skipBtn.addEventListener("click", () => {
    clearRevealTimers();
    if (onClose) onClose();
  });
  head.appendChild(skipBtn);
  body.appendChild(head);

  // Staggered Starter Reveal List
  const list = el("div", "f-reveal-starters");
  const starterNodes = [];
  const starters = Array.isArray(receipt.starters) ? receipt.starters.slice(0, 3) : [];

  starters.forEach((s) => {
    const deb = debatersById && debatersById.get(s.debater_id);
    const isCap = Boolean(s.is_captain || Number(s.multiplier) > 1);
    const row = el("div", `f-reveal-row${isCap ? " is-captain" : ""}${reduced ? " is-shown" : ""}`);

    const left = el("div", "f-reveal-row-left");
    if (deb) {
      left.appendChild(renderShieldToken(deb, { size: "sm", isCaptain: isCap, interactive: false }));
    }
    const info = el("div", "f-reveal-row-info");
    const nameLine = el("div", "f-reveal-row-name-line");
    nameLine.appendChild(
      el("span", "f-reveal-row-name", s.display_name || humanizeSlug(s.debater_id))
    );
    if (isCap) {
      const cPill = el("span", "f-tag-pill tone-lime mono");
      cPill.appendChild(svgIcon("crown", 10));
      cPill.appendChild(el("span", "", `${s.multiplier || 2}× C`));
      nameLine.appendChild(cPill);
    }
    info.appendChild(nameLine);

    const bits = [];
    if (s.did_play === false) {
      bits.push("DNP");
    } else {
      if (Number(s.attendance) > 0) bits.push(`+${s.attendance} Att`);
      if (Number(s.speaker_perf) > 0) {
        bits.push(speakerTierLabel(Number(s.speaker_perf), true));
      }
      if (Number(s.round_wins) > 0) bits.push(`+${formatFantasyPoints(s.round_wins)} W`);
      if (Number(s.tryouts_bonus) > 0) bits.push(`+${s.tryouts_bonus} Tryouts`);
      if (bits.length === 0) bits.push("0 pts");
    }
    const subEl = el("div", "f-reveal-row-sub mono", bits.join(" · "));
    if (typeof s.tournament_z === "number" && Number.isFinite(s.tournament_z)) {
      subEl.title = `Speaker z-score: ${s.tournament_z >= 0 ? "+" : ""}${s.tournament_z.toFixed(2)}σ vs. tournament avg`;
    }
    info.appendChild(subEl);
    left.appendChild(info);
    row.appendChild(left);

    const ptsEl = el(
      "div",
      `f-reveal-row-pts mono${Number(s.final_points) > 0 ? " is-pos" : ""}`,
      reduced ? `+${formatFantasyPoints(s.final_points)}` : "+0"
    );
    row.appendChild(ptsEl);
    list.appendChild(row);
    starterNodes.push({ row, ptsEl, pts: Number(s.final_points || 0), isCap });
  });
  body.appendChild(list);

  // Big Total Score Hero Box
  const totalBox = el("div", `f-reveal-total-box${reduced ? " is-shown" : ""}`);
  totalBox.appendChild(el("div", "f-eyebrow mono", "NET MATCHDAY TOTAL"));
  const totalValEl = el(
    "div",
    "f-reveal-total-val mono",
    reduced ? `${formatFantasyPoints(receipt.final_points)} pts` : "0 pts"
  );
  totalBox.appendChild(totalValEl);

  const pen = Number(receipt.transfer_penalty || 0);
  const wNum = Number(receipt.event_weight || 1);
  if (wNum !== 1 || pen > 0) {
    const formula =
      `Squad ${formatFantasyPoints(receipt.raw_squad_points)}` +
      (wNum !== 1 ? ` × ${wNum}×` : "") +
      (pen > 0 ? ` − ${formatFantasyPoints(pen)} transfer penalty` : "");
    totalBox.appendChild(el("div", "f-reveal-formula mono", formula));
  }
  body.appendChild(totalBox);

  // Rank, Pick'ems & Free Transfer Bonus Stamps
  const stampWrap = el("div", `f-reveal-stamps${reduced ? " is-shown" : ""}`);
  if (rank !== null) {
    let rankTxt = `RANK #${rank}`;
    if (typeof rankDelta === "number" && rankDelta > 0) rankTxt += ` · ▲ UP ${rankDelta}`;
    else if (typeof rankDelta === "number" && rankDelta < 0) rankTxt += ` · ▼ DOWN ${Math.abs(rankDelta)}`;
    stampWrap.appendChild(
      el("span", `f-tag-pill mono ${rank === 1 || (rankDelta && rankDelta > 0) ? "tone-lime" : "tone-blue"}`, rankTxt)
    );
  }
  const wonTransfer = Boolean(receipt.banked_free_transfer_won || (pickemResult && pickemResult.wonTransfer));
  if (pickemResult && Number(pickemResult.total || 0) > 0) {
    stampWrap.appendChild(
      el(
        "span",
        `f-tag-pill mono ${wonTransfer ? "tone-lime" : "tone-neutral"}`,
        `PICK'EMS ${pickemResult.correct}/${pickemResult.total}${wonTransfer ? " · +1 FREE TRANSFER!" : ""}`
      )
    );
  } else if (wonTransfer) {
    stampWrap.appendChild(el("span", "f-tag-pill tone-lime mono", "+1 FREE TRANSFER WON"));
  }
  if (rivalCallout) {
    stampWrap.appendChild(el("div", "f-reveal-rival mono", rivalCallout));
  }
  if (stampWrap.childElementCount > 0) body.appendChild(stampWrap);

  // Instant Action Buttons (always interactive even mid-reveal)
  const actions = el("div", "f-reveal-actions");
  if (onShare) {
    const shareBtn = el("button", "f-btn f-btn-primary f-btn-lg f-reveal-cta");
    shareBtn.type = "button";
    shareBtn.appendChild(svgIcon("share", 15));
    shareBtn.appendChild(el("span", "", "Share Scorecard PNG"));
    shareBtn.addEventListener("click", () => {
      sfx.pick();
      onShare();
    });
    actions.appendChild(shareBtn);
  }

  const leagueBtn = el("button", "f-btn f-btn-secondary f-reveal-secondary", "View League Standings");
  leagueBtn.type = "button";
  leagueBtn.addEventListener("click", () => {
    clearRevealTimers();
    sfx.pick();
    if (onViewLeague) onViewLeague();
    else if (onClose) onClose();
  });
  actions.appendChild(leagueBtn);
  body.appendChild(actions);

  card.appendChild(body);
  backdropEl.appendChild(card);

  // Choreographed 60fps Reveal Sequence
  if (!reduced) {
    starterNodes.forEach(({ row, ptsEl, pts, isCap }, idx) => {
      const tid = window.setTimeout(() => {
        row.classList.add("is-shown");
        animateNumber(ptsEl, 0, pts, (v) => `${v > 0 ? "+" : ""}${formatFantasyPoints(v)}`, 260);
        if (isCap) {
          sfx.captain();
          const rect = row.getBoundingClientRect();
          if (rect.width > 0) spawnTierSparks(rect, "#d1d626", 10);
        } else {
          sfx.thud();
        }
      }, 140 + idx * 290);
      activeRevealTimers.push(tid);
    });

    const totalDelay = 140 + starterNodes.length * 290 + 120;
    activeRevealTimers.push(
      window.setTimeout(() => {
        totalBox.classList.add("is-shown");
        const finalVal = Number(receipt.final_points || 0);
        animateNumber(totalValEl, 0, finalVal, (v) => `${formatFantasyPoints(v)} pts`, 460);
        sfx.complete();
        const rect = totalBox.getBoundingClientRect();
        if (rect.width > 0 && finalVal > 0) spawnTierSparks(rect, "#d1d626", 14);
      }, totalDelay)
    );

    activeRevealTimers.push(
      window.setTimeout(() => {
        stampWrap.classList.add("is-shown");
      }, totalDelay + 340)
    );
  }
}
