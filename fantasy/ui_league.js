/**
 * Two-Column Master-Detail League Standings & Visual Matchday Scorecard.
 * Replaces the 11-column spreadsheet with scannable per-debater breakdown pills,
 * an inline tournament switcher inside the Scorecard, and animated point counters.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import {
  clear,
  copyTextWithFallback,
  el,
  friendlyEventLabel,
  friendlySplitLabel,
  getTokenDisplay,
  humanizeSlug,
  renderShieldToken,
  svgIcon,
} from "./ui_dom.js";
import { animateNumber, sfx, staggerReveal } from "./ui_motion.js";

const BREAK_LABELS = {
  partial_double_octos: "Partial Double Octos",
  octos: "Octofinals",
  quarters: "Quarterfinals",
  semis: "Semifinals",
  finals: "Grand Final",
  champion: "Champion",
};

const TRYOUTS_LABELS = {
  nt_selected: "National Team",
  eurosdc_backups: "EuroSDC Backup",
  attendees: "Tryouts Attendee",
};

function speakerZPillLabel(pts, zVal, compact = false) {
  const zTxt = typeof zVal === "number" && Number.isFinite(zVal) ? ` (${zVal >= 0 ? "+" : ""}${zVal.toFixed(2)}σ)` : "";
  if (compact) return `+${pts} Z${zTxt}`;
  if (pts >= 9) return `+${pts} Historic Z${zTxt}`;
  if (pts >= 7) return `+${pts} Elite Z${zTxt}`;
  if (pts >= 5) return `+${pts} Top Z${zTxt}`;
  if (pts >= 3) return `+${pts} Strong Z${zTxt}`;
  if (pts >= 2) return `+${pts} Solid Z${zTxt}`;
  return `+${pts} Avg Z${zTxt}`;
}

function friendlyNameForId(debId, debatersById) {
  const d = debatersById && debatersById.get(debId);
  return d ? d.display_name : humanizeSlug(debId);
}

let lastScorecardTotal = null;

/**
 * Renders Tab 3: Two-Column Master-Detail League Standings (left) + Matchday Scorecard (right).
 */
export function renderLeagueView(
  mountEl,
  {
    splitId = "winter",
    leagueMeta = null,        // { name, invite_code, member_count? }
    compiledLeague = null,    // compiled.leagues[code]
    events = [],              // list of friendly event objects in split
    eventOrder = [],          // chronological event_ids
    selectedManagerUid = null,
    selectedScorecardEventId = null,
    currentUid = null,
    debatersById,
    isSheetMode = false,      // true on mobile (<960px): scorecard opens as slide-up bottom sheet
    scorecardOpen = false,
    onSelectManager,          // (uid) => void
    onSelectScorecardEvent,   // (eventId) => void
    onCloseScorecard,         // () => void
    onOpenLeagueModal,        // () => void
  }
) {
  clear(mountEl);

  if (!leagueMeta && !compiledLeague) {
    const emptyCard = el("section", "f-panel f-empty-cta-card");
    emptyCard.appendChild(svgIcon("users", 24, "f-empty-ico"));
    emptyCard.appendChild(el("h2", "f-section-title", "Join or Create a Friend League"));
    emptyCard.appendChild(
      el(
        "p",
        "f-section-sub",
        "Draft solo anytime, or create a private league with a 6-character invite code to track split standings and matchday scorecards with friends."
      )
    );
    if (onOpenLeagueModal) {
      const btn = el("button", "f-btn f-btn-primary", "Create or Join League");
      btn.type = "button";
      btn.addEventListener("click", () => onOpenLeagueModal());
      emptyCard.appendChild(btn);
    }
    mountEl.appendChild(emptyCard);
    return;
  }

  const splitWrap = el("div", "f-league-master-detail");

  // =========================================================================
  // LEFT COLUMN: Cumulative Split Standings
  // =========================================================================
  const leftCol = el("section", "f-panel f-standings-col");

  const lgName = (leagueMeta && leagueMeta.name) || (compiledLeague && compiledLeague.name) || "Friend League";
  const inviteCode = (leagueMeta && leagueMeta.invite_code) || (compiledLeague && compiledLeague.invite_code) || "";
  const standings = (compiledLeague && Array.isArray(compiledLeague.standings) && compiledLeague.standings) || [];

  const stHead = el("div", "f-league-header");
  const stHeadCopy = el("div");
  stHeadCopy.appendChild(el("div", "f-eyebrow mono", `${friendlySplitLabel(splitId).toUpperCase()} STANDINGS`));
  stHeadCopy.appendChild(el("h2", "f-league-name", lgName));
  stHead.appendChild(stHeadCopy);

  if (inviteCode) {
    const codeBtn = el("button", "f-code-pill mono");
    codeBtn.type = "button";
    codeBtn.title = "Copy 6-character invite code";
    codeBtn.appendChild(svgIcon("copy", 12));
    const codeText = el("span", "", inviteCode);
    codeBtn.appendChild(codeText);
    codeBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(inviteCode)) {
        sfx.pick();
        codeText.textContent = "Copied!";
        window.setTimeout(() => {
          codeText.textContent = inviteCode;
        }, 1400);
      }
    });
    stHead.appendChild(codeBtn);
  }
  leftCol.appendChild(stHead);

  if (standings.length === 0) {
    leftCol.appendChild(
      el(
        "div",
        "f-empty",
        `No scored tournaments in ${friendlySplitLabel(splitId)} yet. Standings update automatically after each weekend locks and compiles.`
      )
    );
  } else {
    const list = el("div", "f-standings-list");
    standings.forEach((row) => {
      const isSelected = row.uid === selectedManagerUid;
      const isMe = currentUid && row.uid === currentUid;

      const card = el("button", `f-standing-row${isSelected ? " is-selected" : ""}`);
      card.type = "button";

      const rowLeft = el("div", "f-st-left");
      rowLeft.appendChild(
        el("span", `f-rank-badge rank-${row.rank <= 3 ? row.rank : "other"} mono`, `#${row.rank}`)
      );

      const info = el("div", "f-st-info");
      const nameLine = el("div", "f-st-name-line");
      nameLine.appendChild(el("span", "f-st-name", row.display_name));
      if (isMe) nameLine.appendChild(el("span", "f-tag-pill tone-blue mono", "You"));
      if (row.ca_banned) nameLine.appendChild(el("span", "f-tag-pill tone-orange mono", "CA Excluded"));
      info.appendChild(nameLine);

      const subLine = el("div", "f-st-sub mono");
      subLine.appendChild(el("span", "", `Best ${Number(row.best_event_points || 0).toFixed(1)}`));
      subLine.appendChild(el("span", "f-dot-sep", "·"));
      subLine.appendChild(el("span", "", `${row.free_transfers_remaining} FT`));
      info.appendChild(subLine);

      const tokens = Array.isArray(row.tokens_history) ? row.tokens_history : [];
      if (tokens.length > 0) {
        const tokStrip = el("div", "f-st-tokens");
        tokens.forEach((t) => {
          const td = getTokenDisplay(t.token);
          if (!td) return;
          const pill = el("span", `f-mini-tok-pill tone-${td.tone} mono`);
          pill.appendChild(svgIcon(td.icon, 11));
          pill.appendChild(el("span", "", td.name));
          tokStrip.appendChild(pill);
        });
        info.appendChild(tokStrip);
      }

      rowLeft.appendChild(info);
      card.appendChild(rowLeft);

      const rowRight = el("div", "f-st-right");
      rowRight.appendChild(el("div", "f-st-pts mono", Number(row.total_points || 0).toFixed(2)));
      rowRight.appendChild(el("div", "f-st-pts-lbl mono", "PTS"));
      card.appendChild(rowRight);

      card.addEventListener("click", () => {
        sfx.pick();
        if (onSelectManager) onSelectManager(row.uid);
      });

      list.appendChild(card);
    });
    leftCol.appendChild(list);
  }
  splitWrap.appendChild(leftCol);

  // =========================================================================
  // RIGHT COLUMN (Desktop) / SLIDE-UP SHEET (Mobile <960px): Matchday Scorecard
  // =========================================================================
  const rightCol = el(
    "section",
    `f-panel f-scorecard-col${isSheetMode ? " is-sheet-mode" : ""}${isSheetMode && scorecardOpen ? " is-sheet-open" : ""}`
  );

  const receiptsByEvent = (compiledLeague && compiledLeague.receipts) || {};
  const availableEvIds =
    eventOrder && eventOrder.length > 0
      ? eventOrder
      : Object.keys(receiptsByEvent);

  const activeEvId =
    selectedScorecardEventId && availableEvIds.includes(selectedScorecardEventId)
      ? selectedScorecardEventId
      : availableEvIds[availableEvIds.length - 1] || null;

  const targetUid =
    selectedManagerUid ||
    (currentUid && standings.some((s) => s.uid === currentUid) ? currentUid : null) ||
    (standings[0] && standings[0].uid) ||
    null;

  const mgrRow = standings.find((s) => s.uid === targetUid) || null;
  const rec = activeEvId && targetUid && receiptsByEvent[activeEvId]
    ? receiptsByEvent[activeEvId][targetUid]
    : null;

  // Scorecard Header + Inline Event Switcher + Mobile Close Button
  const scHead = el("div", "f-sc-head");
  const scTitleGroup = el("div");
  scTitleGroup.appendChild(el("div", "f-eyebrow mono", "MATCHDAY SCORECARD"));
  scTitleGroup.appendChild(
    el("h2", "f-sc-manager-name", mgrRow ? mgrRow.display_name : "Select a Manager")
  );
  scHead.appendChild(scTitleGroup);

  const scHeadRight = el("div", "f-sc-head-right");
  if (availableEvIds.length > 0) {
    const switcher = el("div", "f-sc-ev-switcher");
    if (availableEvIds.length <= 4 && !isSheetMode) {
      availableEvIds.forEach((evId) => {
        const btn = el(
          "button",
          `f-chip-btn${evId === activeEvId ? " is-active" : ""}`,
          friendlyEventLabel(evId, events)
        );
        btn.type = "button";
        btn.addEventListener("click", () => {
          sfx.pick();
          if (onSelectScorecardEvent) onSelectScorecardEvent(evId);
        });
        switcher.appendChild(btn);
      });
    } else if (availableEvIds.length > 1) {
      const sel = el("select", "f-select f-sc-ev-select");
      availableEvIds.forEach((evId) => {
        const opt = el("option", "", friendlyEventLabel(evId, events));
        opt.value = evId;
        sel.appendChild(opt);
      });
      sel.value = activeEvId || "";
      sel.addEventListener("change", (e) => {
        sfx.pick();
        if (onSelectScorecardEvent) onSelectScorecardEvent(e.target.value);
      });
      switcher.appendChild(sel);
    }
    if (switcher.childElementCount > 0) scHeadRight.appendChild(switcher);
  }
  if (isSheetMode && onCloseScorecard) {
    const closeBtn = el("button", "f-icon-btn");
    closeBtn.type = "button";
    closeBtn.setAttribute("aria-label", "Close scorecard");
    closeBtn.appendChild(svgIcon("close", 16));
    closeBtn.addEventListener("click", () => onCloseScorecard());
    scHeadRight.appendChild(closeBtn);
  }
  if (scHeadRight.childElementCount > 0) scHead.appendChild(scHeadRight);
  rightCol.appendChild(scHead);

  if (!rec) {
    rightCol.appendChild(
      el(
        "div",
        "f-empty",
        targetUid
          ? "No scorecard recorded for this manager on the selected tournament."
          : "Tap any friend in the standings to inspect their itemized matchday scorecard."
      )
    );
    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

  // Event Modifiers / Token Strip (no duplicate tournament name when switcher already displays it)
  const metaStrip = el("div", "f-sc-badges");
  if (availableEvIds.length <= 1) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-neutral mono", friendlyEventLabel(activeEvId, events)));
  }
  metaStrip.appendChild(
    el("span", "f-tag-pill tone-neutral mono", `Weight ${Number(rec.event_weight || 1)}×`)
  );
  if (rec.applied_token) {
    const td = getTokenDisplay(rec.applied_token);
    const pill = el("span", `f-tag-pill tone-${td ? td.tone : "blue"} mono`);
    if (td) pill.appendChild(svgIcon(td.icon, 11));
    pill.appendChild(el("span", "", `Token: ${td ? td.name : humanizeSlug(rec.applied_token)}`));
    metaStrip.appendChild(pill);
  }
  if (rec.banked_free_transfer_won) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-lime mono", "Won +1 Free Transfer"));
  }
  rightCol.appendChild(metaStrip);

  if (!rec.valid_entry) {
    const errWrap = el("div", "f-inline-alert is-error");
    const msgs = Array.isArray(rec.validation_errors) && rec.validation_errors.length > 0
      ? rec.validation_errors
      : ["Entry was not eligible for scoring on this tournament."];
    errWrap.textContent = msgs.join(" ");
    rightCol.appendChild(errWrap);
    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

  // Per-Debater Visual Score Cards (Zero cramped spreadsheet columns!)
  const cardsList = el("div", "f-sc-cards");
  const cardNodes = [];

  (rec.starters || []).forEach((s) => {
    const deb = debatersById && debatersById.get(s.debater_id);
    const isCap = Boolean(s.is_captain || Number(s.multiplier) > 1);
    const didPlay = s.did_play !== false;

    const dCard = el(
      "article",
      `f-sc-deb-card${isCap ? " is-captain" : ""}${!didPlay ? " is-dnp" : ""}`
    );

    const rowTop = el("div", "f-sc-deb-top");
    const debLeft = el("div", "f-sc-deb-left");

    if (deb) {
      debLeft.appendChild(renderShieldToken(deb, { size: "sm", isCaptain: isCap, interactive: false }));
    }

    const nameBlock = el("div", "f-sc-deb-nameblock");
    const nLine = el("div", "f-sc-deb-nameline");
    nLine.appendChild(el("span", "f-sc-deb-name", s.display_name || friendlyNameForId(s.debater_id, debatersById)));
    if (isCap) {
      const capTag = el("span", "f-tag-pill tone-lime mono");
      capTag.appendChild(svgIcon("crown", 11));
      capTag.appendChild(
        el("span", "", `${s.multiplier || 2}× Captain${s.captain_fallback ? " (Fallback)" : ""}`)
      );
      nLine.appendChild(capTag);
    }
    if (s.subbed_in_for) {
      nLine.appendChild(
        el(
          "span",
          "f-tag-pill tone-blue mono",
          `Auto-Sub for ${friendlyNameForId(s.subbed_in_for, debatersById)}`
        )
      );
    }
    if (!didPlay) {
      nLine.appendChild(el("span", "f-tag-pill tone-neutral mono", "Did Not Attend"));
    }
    nameBlock.appendChild(nLine);

    // Crisp Point-Breakdown Pills
    const pills = el("div", "f-sc-pills");
    const addPill = (text, tone = "neutral") => {
      pills.appendChild(el("span", `f-pts-pill tone-${tone} mono`, text));
    };

    if (!didPlay) {
      addPill("0 rds", "muted");
    } else {
      if (Number(s.attendance) > 0) addPill(isSheetMode ? `+${s.attendance} Att` : `+${s.attendance} Attended`, "neutral");
      if (Number(s.speaker_perf) > 0) {
        addPill(speakerZPillLabel(Number(s.speaker_perf), s.tournament_z, isSheetMode), Number(s.speaker_perf) >= 3 ? "lime" : "blue");
      } else if (typeof s.tournament_z === "number") {
        addPill(`0 Z (${s.tournament_z.toFixed(2)}σ)`, "muted");
      }
      if (Number(s.round_wins) > 0) {
        addPill(isSheetMode ? `+${s.round_wins} W` : `+${s.round_wins} Wins`, "neutral");
      }
      if (Number(s.same_event_synergy) > 0) {
        const partners = Array.isArray(s.synergy_partners) && s.synergy_partners.length > 0
          ? ` w/ ${s.synergy_partners.map((pid) => friendlyNameForId(pid, debatersById).split(" ")[0]).join(", ")}`
          : "";
        addPill(isSheetMode ? `+${s.same_event_synergy} Syn${partners}` : `+${s.same_event_synergy} Synergy${partners}`, "lime");
      }
      if (Number(s.tryouts_bonus) > 0) {
        const tLbl = (s.tryouts_tier && TRYOUTS_LABELS[s.tryouts_tier]) || "Tryouts";
        addPill(`+${s.tryouts_bonus} ${tLbl}`, "lime");
      }
      if (Number(s.break_bonus) > 0) {
        const bLbl = (s.break_tier && BREAK_LABELS[s.break_tier]) || "Break";
        addPill(`+${s.break_bonus} ${bLbl}`, "lime");
      }
      if (pills.childElementCount === 0) {
        addPill("0 pts", "muted");
      }
    }

    nameBlock.appendChild(pills);
    debLeft.appendChild(nameBlock);
    rowTop.appendChild(debLeft);

    // Right-aligned score total
    const scoreCol = el("div", "f-sc-deb-score");
    scoreCol.appendChild(
      el(
        "div",
        `f-sc-deb-pts mono${Number(s.final_points) > 0 ? " is-pos" : ""}`,
        `${Number(s.final_points) > 0 ? "+" : ""}${s.final_points}`
      )
    );
    if (isCap && Number(s.base_points) > 0) {
      scoreCol.appendChild(el("div", "f-sc-deb-math mono", `${s.base_points} × ${s.multiplier}×`));
    }
    rowTop.appendChild(scoreCol);

    dCard.appendChild(rowTop);
    cardsList.appendChild(dCard);
    cardNodes.push(dCard);
  });

  rightCol.appendChild(cardsList);
  staggerReveal(cardNodes, 35);

  // Compact Unused / DNP Bench Strip
  const unusedSubs = (rec.subs || []).filter((sb) => sb.status !== "subbed_in");
  if (unusedSubs.length > 0) {
    const benchNote = el("div", "f-sc-bench-strip");
    benchNote.appendChild(el("span", "f-sc-bench-lbl mono", "BENCH"));
    unusedSubs.forEach((sb) => {
      const statusTxt = sb.status === "dnp" ? "DNP" : "Unused";
      benchNote.appendChild(
        el("span", "f-pts-pill tone-muted mono", `${sb.display_name || friendlyNameForId(sb.debater_id, debatersById)} · ${statusTxt}`)
      );
    });
    rightCol.appendChild(benchNote);
  }

  // Final Math Summary Bar (with animated point counter)
  const eqBar = el("div", "f-sc-equation");
  const eqLeft = el("div", "f-sc-eq-formula mono");
  const pen = Number(rec.transfer_penalty || 0);
  eqLeft.textContent =
    `Squad ${rec.raw_squad_points} × ${rec.event_weight}× = ${Number(rec.weighted_points).toFixed(2)}` +
    (pen > 0 ? ` − ${pen.toFixed(2)} transfer penalty` : "");
  eqBar.appendChild(eqLeft);

  const eqTotal = el("div", "f-sc-eq-total mono");
  const finalVal = Number(rec.final_points || 0);
  if (lastScorecardTotal !== null && lastScorecardTotal !== finalVal) {
    animateNumber(eqTotal, lastScorecardTotal, finalVal, (v) => `${v.toFixed(2)} pts`, 280);
  } else {
    eqTotal.textContent = `${finalVal.toFixed(2)} pts`;
  }
  lastScorecardTotal = finalVal;
  eqBar.appendChild(eqTotal);
  rightCol.appendChild(eqBar);

  splitWrap.appendChild(rightCol);
  mountEl.appendChild(splitWrap);
}
