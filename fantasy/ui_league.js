/**
 * Two-Column Master-Detail League Standings & Visual Matchday Scorecard
 * with Rivalry Callouts, Rank Delta Arrows, Matchday MVP Spotlight,
 * Dramatic Scorecard Roll-Up, and 1-Tap PNG Share.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import {
  buildInviteLink,
  clear,
  copyTextWithFallback,
  el,
  formatFantasyPoints,
  friendlyEventLabel,
  friendlySplitLabel,
  humanizeSlug,
  renderShieldToken,
  speakerTierLabel,
  svgIcon,
} from "./ui_dom.js?v=10";
import {
  animateNumber,
  attachSheetSwipeDismiss,
  sfx,
  staggerReveal,
  triggerHeroCelebration,
} from "./ui_motion.js?v=10";

const TRYOUTS_LABELS = {
  nt_selected: "National Team",
  eurosdc_backups: "EuroSDC Backup",
  attendees: "Tryouts Attendee",
};

function friendlyNameForId(debId, debatersById) {
  const d = debatersById && debatersById.get(debId);
  return d ? d.display_name : humanizeSlug(debId);
}

function resolveEventMvp(compiledLeague, evId, standings) {
  if (compiledLeague && compiledLeague.mvp_by_event && evId in compiledLeague.mvp_by_event) {
    return compiledLeague.mvp_by_event[evId];
  }
  const evReceipts = (compiledLeague && compiledLeague.receipts && compiledLeague.receipts[evId]) || {};
  let best = null;
  for (const [uid, rec] of Object.entries(evReceipts)) {
    if (!rec || !rec.valid_entry) continue;
    const pts = Number(rec.final_points || 0);
    if (!best || pts > best.points) {
      const stRow = standings.find((s) => s.uid === uid);
      const topSt = [...(rec.starters || [])].sort(
        (a, b) => Number(b.final_points || 0) - Number(a.final_points || 0)
      )[0];
      best = {
        uid,
        display_name: (stRow && stRow.display_name) || uid,
        points: pts,
        top_debater_id: topSt ? topSt.debater_id : null,
        top_debater_name: topSt ? topSt.display_name : null,
        top_debater_points: topSt ? topSt.final_points : 0,
      };
    }
  }
  return best;
}

function resolveRankDeltas(standings, availableEvIds) {
  const deltas = {};
  const hasPrecomputed = standings.some((s) => s.rank_delta !== undefined && s.rank_delta !== null);
  if (hasPrecomputed) {
    standings.forEach((s) => {
      deltas[s.uid] = s.rank_delta;
    });
    return deltas;
  }
  const scoredEvs = availableEvIds.filter((eid) =>
    standings.some((s) => s.event_points && Number(s.event_points[eid] || 0) !== 0)
  );
  if (scoredEvs.length < 2) return deltas;
  const priorEvs = scoredEvs.slice(0, -1);
  const priorRows = standings
    .map((s) => {
      const vals = priorEvs.map((eid) => Number((s.event_points && s.event_points[eid]) || 0));
      return {
        uid: s.uid,
        tot: vals.reduce((a, b) => a + b, 0),
        best: Math.max(0, ...vals),
      };
    })
    .sort((a, b) => b.tot - a.tot || b.best - a.best || a.uid.localeCompare(b.uid));
  const priorRank = {};
  priorRows.forEach((r, idx) => {
    priorRank[r.uid] = idx + 1;
  });
  standings.forEach((s) => {
    if (priorRank[s.uid] !== undefined) {
      deltas[s.uid] = priorRank[s.uid] - s.rank;
    }
  });
  return deltas;
}

let lastScorecardTotal = null;
let lastScorecardKey = "";

/**
 * Renders Tab 3: Rivalry Header Strip + Two-Column Master-Detail League Standings & Matchday Scorecard.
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
    compareMode = false,      // true when comparing selected friend side-by-side vs currentUid
    onSelectManager,          // (uid) => void
    onSelectScorecardEvent,   // (eventId) => void
    onCloseScorecard,         // () => void
    onToggleCompareMode,      // (flag: boolean) => void
    onReplayReveal,           // () => void
    onOpenLeagueModal,        // () => void
    onShareScorecard,         // ({ receipt, eventLabel, mgrRow, rankDelta, isMvp }) => void
    onShareH2H,               // ({ myReceipt, rivalReceipt, myRow, rivalRow, eventLabel }) => void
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
        "Draft solo anytime, or create a private league with a 6-character invite code to track split standings, rivalries, and matchday scorecards with friends."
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

  const lgName = (leagueMeta && leagueMeta.name) || (compiledLeague && compiledLeague.name) || "Friend League";
  const inviteCode = (leagueMeta && leagueMeta.invite_code) || (compiledLeague && compiledLeague.invite_code) || "";
  const standings = (compiledLeague && Array.isArray(compiledLeague.standings) && compiledLeague.standings) || [];
  const receiptsByEvent = (compiledLeague && compiledLeague.receipts) || {};
  const availableEvIds =
    eventOrder && eventOrder.length > 0 ? eventOrder : Object.keys(receiptsByEvent);

  const activeEvId =
    selectedScorecardEventId && availableEvIds.includes(selectedScorecardEventId)
      ? selectedScorecardEventId
      : availableEvIds[availableEvIds.length - 1] || null;

  const latestScoredEvId =
    [...availableEvIds]
      .reverse()
      .find((eid) => receiptsByEvent[eid] && Object.keys(receiptsByEvent[eid]).length > 0) ||
    activeEvId;

  const rankDeltas = resolveRankDeltas(standings, availableEvIds);
  const activeMvp = activeEvId ? resolveEventMvp(compiledLeague, activeEvId, standings) : null;
  const latestMvp = latestScoredEvId ? resolveEventMvp(compiledLeague, latestScoredEvId, standings) : null;

  // =========================================================================
  // TOP RIVALRY & MATCHDAY SPOTLIGHT STRIP
  // =========================================================================
  if (standings.length >= 2) {
    const myIdx = currentUid ? standings.findIndex((s) => s.uid === currentUid) : -1;
    const myRow = myIdx >= 0 ? standings[myIdx] : null;
    const rivalryStrip = el("div", "f-rivalry-strip");

    // 1. Your Chase / Lead Callout
    if (myRow) {
      const chaseCard = el("div", `f-rivalry-card ${myIdx === 0 ? "is-leader" : "is-chasing"}`);
      const kicker = el("div", "f-rivalry-kicker mono");
      kicker.appendChild(svgIcon(myIdx === 0 ? "crown" : "flame", 13));
      kicker.appendChild(
        el("span", "", myIdx === 0 ? "DEFENDING #1" : `CHASING #${myIdx}`)
      );
      chaseCard.appendChild(kicker);

      if (myIdx === 0) {
        const runnerUp = standings[1];
        const lead = Math.max(0, Number(myRow.total_points || 0) - Number(runnerUp.total_points || 0));
        chaseCard.appendChild(
          el(
            "div",
            "f-rivalry-headline",
            lead > 0.005
              ? `Leading ${runnerUp.display_name} by +${formatFantasyPoints(lead)} pts`
              : `Tied for #1 with ${runnerUp.display_name}!`
          )
        );
      } else {
        const rival = standings[myIdx - 1];
        const gap = Math.max(0, Number(rival.total_points || 0) - Number(myRow.total_points || 0));
        chaseCard.appendChild(
          el(
            "div",
            "f-rivalry-headline",
            `${formatFantasyPoints(gap)} pts behind ${rival.display_name}`
          )
        );
      }

      const myDelta = rankDeltas[myRow.uid];
      const chaseSub = el("div", "f-rivalry-sub mono");
      if (typeof myDelta === "number" && myDelta > 0) {
        chaseSub.appendChild(el("span", "f-delta-up", `▲ Up ${myDelta} spot${myDelta === 1 ? "" : "s"} last event`));
      } else if (typeof myDelta === "number" && myDelta < 0) {
        chaseSub.appendChild(el("span", "f-delta-down", `▼ Down ${Math.abs(myDelta)} spot${Math.abs(myDelta) === 1 ? "" : "s"} last event`));
      } else {
        chaseSub.appendChild(el("span", "", `${formatFantasyPoints(myRow.total_points)} pts · ${myRow.free_transfers_remaining} FT banked`));
      }
      chaseCard.appendChild(chaseSub);
      rivalryStrip.appendChild(chaseCard);
    }

    // 2. Matchday MVP Spotlight (clickable to jump straight to MVP's scorecard!)
    const mvpObj = activeMvp || latestMvp;
    const mvpEvId = activeMvp ? activeEvId : latestScoredEvId;
    if (mvpObj) {
      const mvpCard = el("button", "f-rivalry-card f-rivalry-mvp");
      mvpCard.type = "button";
      const mKicker = el("div", "f-rivalry-kicker mono");
      mKicker.appendChild(svgIcon("trophy", 13));
      mKicker.appendChild(
        el("span", "", `MATCHDAY MVP · ${friendlyEventLabel(mvpEvId, events).toUpperCase()}`)
      );
      mvpCard.appendChild(mKicker);

      mvpCard.appendChild(
        el("div", "f-rivalry-headline", `${mvpObj.display_name} · ${formatFantasyPoints(mvpObj.points)} pts`)
      );
      if (mvpObj.top_debater_name) {
        mvpCard.appendChild(
          el(
            "div",
            "f-rivalry-sub mono",
            `Carried by ${mvpObj.top_debater_name} (+${formatFantasyPoints(mvpObj.top_debater_points)}) · Tap to inspect`
          )
        );
      }
      mvpCard.addEventListener("click", () => {
        sfx.pick();
        if (mvpEvId && onSelectScorecardEvent && mvpEvId !== activeEvId) {
          onSelectScorecardEvent(mvpEvId);
        }
        if (onSelectManager) onSelectManager(mvpObj.uid);
      });
      rivalryStrip.appendChild(mvpCard);
    }

    if (rivalryStrip.childElementCount > 0) {
      mountEl.appendChild(rivalryStrip);
    }
  }

  const splitWrap = el("div", "f-league-master-detail");

  // =========================================================================
  // LEFT COLUMN: Cumulative Split Standings
  // =========================================================================
  const leftCol = el("section", "f-panel f-standings-col");

  const stHead = el("div", "f-league-header");
  const stHeadCopy = el("div");
  stHeadCopy.appendChild(el("div", "f-eyebrow mono", `${friendlySplitLabel(splitId).toUpperCase()} STANDINGS`));
  stHeadCopy.appendChild(el("h2", "f-league-name", lgName));
  stHead.appendChild(stHeadCopy);

  if (inviteCode) {
    const codeBtn = el("button", "f-code-pill mono");
    codeBtn.type = "button";
    codeBtn.title = "Copy shareable invite link";
    codeBtn.appendChild(svgIcon("copy", 12));
    const codeText = el("span", "", inviteCode);
    codeBtn.appendChild(codeText);
    codeBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(buildInviteLink(inviteCode))) {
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
      const delta = rankDeltas[row.uid];
      const isLatestMvp = Boolean(latestMvp && latestMvp.uid === row.uid);
      const lastPts =
        latestScoredEvId && row.event_points && row.event_points[latestScoredEvId] !== undefined
          ? Number(row.event_points[latestScoredEvId])
          : null;

      const card = el("button", `f-standing-row${isSelected ? " is-selected" : ""}${isMe ? " is-me" : ""}`);
      card.type = "button";

      const rowLeft = el("div", "f-st-left");
      const rankWrap = el("div", "f-rank-col");
      rankWrap.appendChild(
        el("span", `f-rank-badge rank-${row.rank <= 3 ? row.rank : "other"} mono`, `#${row.rank}`)
      );
      if (typeof delta === "number" && delta !== 0) {
        rankWrap.appendChild(
          el(
            "span",
            `f-rank-delta mono ${delta > 0 ? "is-up" : "is-down"}`,
            delta > 0 ? `▲${delta}` : `▼${Math.abs(delta)}`
          )
        );
      }
      rowLeft.appendChild(rankWrap);

      const info = el("div", "f-st-info");
      const nameLine = el("div", "f-st-name-line");
      nameLine.appendChild(el("span", "f-st-name", row.display_name));
      if (isMe) nameLine.appendChild(el("span", "f-tag-pill tone-blue mono", "You"));
      if (isLatestMvp) nameLine.appendChild(el("span", "f-tag-pill tone-lime mono", "MVP"));
      info.appendChild(nameLine);

      const subLine = el("div", "f-st-sub mono");
      if (lastPts !== null) {
        const lastSign = lastPts > 0 ? "+" : "";
        subLine.appendChild(el("span", lastPts > 0 ? "is-last-pos" : "", `${lastSign}${formatFantasyPoints(lastPts)} last`));
        subLine.appendChild(el("span", "f-dot-sep", "·"));
      }
      subLine.appendChild(el("span", "", `${row.free_transfers_remaining} FT`));
      if (isSheetMode) {
        subLine.appendChild(el("span", "f-dot-sep", "·"));
        subLine.appendChild(el("span", "f-tap-cue", "Tap receipt"));
      }
      info.appendChild(subLine);

      const ftWins = Array.isArray(row.free_transfers_won_events)
        ? row.free_transfers_won_events.length
        : Array.isArray(row.tokens_history)
          ? row.tokens_history.length
          : 0;
      if (ftWins > 0) {
        const ftStrip = el("div", "f-st-tokens");
        const pill = el("span", "f-mini-tok-pill tone-lime mono");
        pill.appendChild(svgIcon("swap", 11));
        pill.appendChild(el("span", "", `+${ftWins} Free Transfer${ftWins === 1 ? "" : "s"} Won`));
        ftStrip.appendChild(pill);
        info.appendChild(ftStrip);
      }

      rowLeft.appendChild(info);
      card.appendChild(rowLeft);

      const rowRight = el("div", "f-st-right");
      rowRight.appendChild(el("div", "f-st-pts mono", formatFantasyPoints(row.total_points)));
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
  if (isSheetMode) {
    const handle = el("div", "f-sheet-handle");
    handle.setAttribute("aria-hidden", "true");
    rightCol.appendChild(handle);
    attachSheetSwipeDismiss(rightCol, { onDismiss: () => onCloseScorecard && onCloseScorecard() });
  }

  const targetUid =
    selectedManagerUid ||
    (currentUid && standings.some((s) => s.uid === currentUid) ? currentUid : null) ||
    (standings[0] && standings[0].uid) ||
    null;

  const mgrRow = standings.find((s) => s.uid === targetUid) || null;
  const myRow = currentUid ? standings.find((s) => s.uid === currentUid) || null : null;
  const rec =
    activeEvId && targetUid && receiptsByEvent[activeEvId]
      ? receiptsByEvent[activeEvId][targetUid]
      : null;
  const myRec =
    activeEvId && currentUid && receiptsByEvent[activeEvId]
      ? receiptsByEvent[activeEvId][currentUid]
      : null;
  const isTargetMvp = Boolean(activeMvp && targetUid && activeMvp.uid === targetUid);
  const canCompare = Boolean(
    currentUid && targetUid && targetUid !== currentUid && rec && rec.valid_entry && myRec && myRec.valid_entry
  );
  const showH2H = Boolean(compareMode && canCompare);

  // Scorecard Header + Compare Toggle + Replay Reveal + Share PNG + Event Switcher + Close
  const scHead = el("div", "f-sc-head");
  const scTitleGroup = el("div");
  scTitleGroup.appendChild(
    el(
      "div",
      `f-eyebrow mono${isTargetMvp || showH2H ? " is-lime" : ""}`,
      showH2H
        ? "HEAD-TO-HEAD COMPARISON"
        : isTargetMvp
          ? "★ MATCHDAY MVP SCORECARD"
          : "MATCHDAY SCORECARD"
    )
  );
  const scNameLine = el("div", "f-sc-manager-line");
  scNameLine.appendChild(
    el(
      "h2",
      "f-sc-manager-name",
      showH2H && myRow && mgrRow
        ? `${myRow.display_name} vs. ${mgrRow.display_name}`
        : mgrRow
          ? mgrRow.display_name
          : "Select a Manager"
    )
  );
  if (!showH2H && rec && rec.banked_free_transfer_won) {
    scNameLine.appendChild(el("span", "f-tag-pill tone-lime mono", "Won +1 FT"));
  }
  scTitleGroup.appendChild(scNameLine);
  scHead.appendChild(scTitleGroup);

  const scHeadRight = el("div", "f-sc-head-right");
  if (canCompare && onToggleCompareMode) {
    const cmpToggle = el("div", "f-h2h-toggle");
    const b1 = el("button", `f-h2h-seg mono${!showH2H ? " is-active" : ""}`, "Card");
    b1.type = "button";
    b1.addEventListener("click", () => {
      sfx.pick();
      onToggleCompareMode(false);
    });
    const b2 = el("button", `f-h2h-seg mono${showH2H ? " is-active" : ""}`, "vs. You");
    b2.type = "button";
    b2.addEventListener("click", () => {
      sfx.pick();
      onToggleCompareMode(true);
    });
    cmpToggle.appendChild(b1);
    cmpToggle.appendChild(b2);
    scHeadRight.appendChild(cmpToggle);
  }
  if (!showH2H && rec && rec.valid_entry && currentUid && targetUid === currentUid && onReplayReveal) {
    const revBtn = el("button", "f-mini-btn");
    revBtn.type = "button";
    revBtn.title = "Replay Matchday Reveal animation";
    revBtn.appendChild(svgIcon("bolt", 12));
    revBtn.appendChild(el("span", "", "Reveal"));
    revBtn.addEventListener("click", () => {
      sfx.pick();
      onReplayReveal();
    });
    scHeadRight.appendChild(revBtn);
  }
  if (showH2H && onShareH2H) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Share Head-to-Head PNG card";
    shareBtn.appendChild(svgIcon("share", 12));
    shareBtn.appendChild(el("span", "", "Share H2H"));
    shareBtn.addEventListener("click", () => {
      sfx.pick();
      onShareH2H({
        myReceipt: myRec,
        rivalReceipt: rec,
        myRow,
        rivalRow: mgrRow,
        eventLabel: friendlyEventLabel(activeEvId, events),
      });
    });
    scHeadRight.appendChild(shareBtn);
  } else if (rec && rec.valid_entry && onShareScorecard) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Share Matchday Scorecard PNG";
    shareBtn.appendChild(svgIcon("share", 12));
    shareBtn.appendChild(el("span", "", "Share"));
    shareBtn.addEventListener("click", () => {
      sfx.pick();
      onShareScorecard({
        receipt: rec,
        eventLabel: friendlyEventLabel(activeEvId, events),
        mgrRow,
        rankDelta: mgrRow ? rankDeltas[mgrRow.uid] : null,
        isMvp: isTargetMvp,
      });
    });
    scHeadRight.appendChild(shareBtn);
  }
  if (availableEvIds.length >= 2) {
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

  // Event Modifiers Strip (only show non-trivial metadata + on-demand math toggle)
  const metaStrip = el("div", "f-sc-badges");
  if (availableEvIds.length <= 1) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-neutral mono", friendlyEventLabel(activeEvId, events)));
  }
  const evWeightNum = Number(rec.event_weight || 1);
  if (evWeightNum !== 1) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-blue mono", `Weight ${evWeightNum}×`));
  }
  const tMeta = rec.transfers;
  const tPen = Number(rec.transfer_penalty || (tMeta && tMeta.penalty_points) || 0);
  const tCount = Number((tMeta && tMeta.transfer_count) || 0);
  if (tPen > 0) {
    metaStrip.appendChild(
      el(
        "span",
        "f-tag-pill tone-orange mono",
        tCount > 0
          ? `${tCount} swap${tCount === 1 ? "" : "s"} · −${formatFantasyPoints(tPen)} pts`
          : `−${formatFantasyPoints(tPen)} transfer hit`
      )
    );
  } else if (tCount > 0) {
    metaStrip.appendChild(
      el(
        "span",
        "f-tag-pill tone-neutral mono",
        `${tCount} free transfer${tCount === 1 ? "" : "s"}`
      )
    );
  }
  if (!showH2H && rec.valid_entry) {
    const mathToggle = el("button", "f-mini-btn f-math-toggle-btn mono", "Show σ math");
    mathToggle.type = "button";
    mathToggle.setAttribute("aria-pressed", "false");
    mathToggle.addEventListener("click", () => {
      const on = rightCol.classList.toggle("is-showing-math");
      mathToggle.setAttribute("aria-pressed", on ? "true" : "false");
      mathToggle.textContent = on ? "Hide σ math" : "Show σ math";
      sfx.pick();
    });
    metaStrip.appendChild(mathToggle);
  }
  if (metaStrip.childElementCount > 0) rightCol.appendChild(metaStrip);

  if (!rec.valid_entry) {
    const errWrap = el("div", "f-inline-alert is-error");
    const msgs =
      Array.isArray(rec.validation_errors) && rec.validation_errors.length > 0
        ? rec.validation_errors
        : ["Entry was not eligible for scoring on this tournament."];
    errWrap.textContent = msgs.join(" ");
    rightCol.appendChild(errWrap);
    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

  // HEAD-TO-HEAD SIDE-BY-SIDE VIEW ("vs. You")
  if (showH2H) {
    const myPts = Number(myRec.final_points || 0);
    const rvPts = Number(rec.final_points || 0);
    const margin = Math.round((myPts - rvPts) * 100) / 100;
    const myWon = margin > 0.005;
    const tied = Math.abs(margin) <= 0.005;

    const banner = el(
      "div",
      `f-h2h-banner ${myWon ? "is-win" : tied ? "is-tie" : "is-loss"}`
    );
    const bLeft = el("div", "f-h2h-side");
    bLeft.appendChild(el("span", "f-h2h-who mono", "YOU"));
    bLeft.appendChild(el("strong", `f-h2h-score mono${myWon || tied ? " is-lime" : ""}`, formatFantasyPoints(myPts)));
    banner.appendChild(bLeft);

    const bMid = el("div", "f-h2h-verdict");
    bMid.appendChild(
      el(
        "span",
        `f-tag-pill mono ${myWon ? "tone-lime" : tied ? "tone-blue" : "tone-orange"}`,
        tied
          ? "DEAD HEAT"
          : myWon
            ? `YOU +${formatFantasyPoints(margin)}`
            : `${mgrRow.display_name.split(" ")[0]} +${formatFantasyPoints(Math.abs(margin))}`
      )
    );
    banner.appendChild(bMid);

    const bRight = el("div", "f-h2h-side is-right");
    bRight.appendChild(el("span", "f-h2h-who mono", mgrRow.display_name));
    bRight.appendChild(el("strong", `f-h2h-score mono${!myWon && !tied ? " is-orange" : ""}`, formatFantasyPoints(rvPts)));
    banner.appendChild(bRight);
    rightCol.appendChild(banner);

    const myStarters = myRec.starters || [];
    const rvStarters = rec.starters || [];
    const mySet = new Set(myStarters.map((s) => s.debater_id));
    const rvSet = new Set(rvStarters.map((s) => s.debater_id));

    const cols = el("div", "f-h2h-grid");
    const renderCol = (label, listItems, otherSet) => {
      const col = el("div", "f-h2h-col");
      col.appendChild(el("div", "f-h2h-col-hdr mono", label));
      listItems.forEach((s) => {
        const deb = debatersById && debatersById.get(s.debater_id);
        const isCap = Boolean(s.is_captain || Number(s.multiplier) > 1);
        const shared = otherSet.has(s.debater_id);
        const item = el(
          "div",
          `f-h2h-item${isCap ? " is-captain" : ""}${shared ? " is-shared" : ""}`
        );
        if (deb) {
          item.appendChild(renderShieldToken(deb, { size: "sm", isCaptain: isCap, interactive: false }));
        }
        const meta = el("div", "f-h2h-item-meta");
        meta.appendChild(
          el("div", "f-h2h-item-name", s.display_name || friendlyNameForId(s.debater_id, debatersById))
        );
        const sub = el("div", "f-h2h-item-tags mono");
        if (isCap) sub.appendChild(el("span", "is-cap", `${s.multiplier || 2}× C`));
        if (shared) sub.appendChild(el("span", "is-sh", "Shared"));
        if (!shared && !isCap) sub.appendChild(el("span", "is-swing", "Unique"));
        meta.appendChild(sub);
        item.appendChild(meta);

        item.appendChild(
          el(
            "div",
            `f-h2h-item-pts mono${Number(s.final_points) > 0 ? " is-pos" : ""}`,
            `${Number(s.final_points) > 0 ? "+" : ""}${formatFantasyPoints(s.final_points)}`
          )
        );
        col.appendChild(item);
      });
      return col;
    };

    cols.appendChild(renderCol("YOUR LINEUP", myStarters, rvSet));
    cols.appendChild(renderCol(mgrRow.display_name.toUpperCase(), rvStarters, mySet));
    rightCol.appendChild(cols);

    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

  // Per-Debater Visual Score Cards (Pure 3-stat pills!)
  const cardsList = el("div", "f-sc-cards");
  const cardNodes = [];
  let celebrateNode = null;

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
    nLine.appendChild(
      el("span", "f-sc-deb-name", s.display_name || friendlyNameForId(s.debater_id, debatersById))
    );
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

    // Crisp Pure 3-Stat Breakdown Pills (+ Tryouts if applicable)
    const pills = el("div", "f-sc-pills");
    const addPill = (text, tone = "neutral", title = "") => {
      const p = el("span", `f-pts-pill tone-${tone} mono`, text);
      if (title) p.title = title;
      pills.appendChild(p);
    };

    if (!didPlay) {
      addPill("0 rds", "muted");
    } else {
      if (Number(s.attendance) > 0) {
        addPill(isSheetMode ? `+${s.attendance} Att` : `+${s.attendance} Attended`, "neutral");
      }
      const zTooltip =
        typeof s.tournament_z === "number"
          ? `Speaker score vs. tournament field avg: ${s.tournament_z >= 0 ? "+" : ""}${s.tournament_z.toFixed(2)}σ`
          : "Speaker score vs. tournament field avg";
      if (Number(s.speaker_perf) > 0) {
        const spPill = el(
          "span",
          `f-pts-pill tone-${Number(s.speaker_perf) >= 3 ? "lime" : "blue"} mono`
        );
        spPill.title = zTooltip;
        spPill.appendChild(el("span", "", speakerTierLabel(Number(s.speaker_perf), isSheetMode)));
        if (typeof s.tournament_z === "number" && Number.isFinite(s.tournament_z)) {
          spPill.appendChild(
            el(
              "span",
              "f-math-inline",
              ` (${s.tournament_z >= 0 ? "+" : ""}${s.tournament_z.toFixed(2)}σ)`
            )
          );
        }
        pills.appendChild(spPill);
      } else if (typeof s.tournament_z === "number" && Number.isFinite(s.tournament_z)) {
        const spZero = el("span", "f-pts-pill tone-muted mono");
        spZero.title = zTooltip;
        spZero.appendChild(el("span", "", "Below Avg"));
        spZero.appendChild(el("span", "f-math-inline", ` (${s.tournament_z.toFixed(2)}σ)`));
        pills.appendChild(spZero);
      }
      if (Number(s.round_wins) > 0) {
        addPill(isSheetMode ? `+${formatFantasyPoints(s.round_wins)} W` : `+${formatFantasyPoints(s.round_wins)} Wins`, "neutral");
      }
      if (Number(s.tryouts_bonus) > 0) {
        const tLbl = (s.tryouts_tier && TRYOUTS_LABELS[s.tryouts_tier]) || "Tryouts";
        addPill(`+${s.tryouts_bonus} ${tLbl}`, "lime");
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
        `${Number(s.final_points) > 0 ? "+" : ""}${formatFantasyPoints(s.final_points)}`
      )
    );
    if (isCap && Number(s.base_points) > 0) {
      scoreCol.appendChild(el("div", "f-sc-deb-math mono", `${formatFantasyPoints(s.base_points)} × ${s.multiplier}×`));
    }
    rowTop.appendChild(scoreCol);

    dCard.appendChild(rowTop);
    cardsList.appendChild(dCard);
    cardNodes.push(dCard);
    if (!celebrateNode && isCap && Number(s.final_points) >= 12) {
      celebrateNode = dCard;
    }
  });

  rightCol.appendChild(cardsList);
  staggerReveal(cardNodes, 48);

  // Compact Unused / DNP Bench Strip
  const unusedSubs = (rec.subs || []).filter((sb) => sb.status !== "subbed_in");
  if (unusedSubs.length > 0) {
    const benchNote = el("div", "f-sc-bench-strip");
    benchNote.appendChild(el("span", "f-sc-bench-lbl mono", "BENCH"));
    unusedSubs.forEach((sb) => {
      const statusTxt = sb.status === "dnp" ? "DNP" : "Unused";
      benchNote.appendChild(
        el(
          "span",
          "f-pts-pill tone-muted mono",
          `${sb.display_name || friendlyNameForId(sb.debater_id, debatersById)} · ${statusTxt}`
        )
      );
    });
    rightCol.appendChild(benchNote);
  }

  // Final Math Summary Bar (hide redundant × 1× math; format cleanly)
  const eqBar = el("div", "f-sc-equation");
  const eqLeft = el("div", "f-sc-eq-formula mono");
  const pen = Number(rec.transfer_penalty || 0);
  const wVal = Number(rec.event_weight || 1);
  if (wVal === 1 && pen === 0) {
    eqLeft.textContent = "Matchday Total";
  } else {
    eqLeft.textContent =
      `Squad ${formatFantasyPoints(rec.raw_squad_points)}` +
      (wVal !== 1 ? ` × ${wVal}× = ${formatFantasyPoints(rec.weighted_points)}` : "") +
      (pen > 0 ? ` − ${formatFantasyPoints(pen)} transfer penalty` : "");
  }
  eqBar.appendChild(eqLeft);

  const eqTotal = el("div", "f-sc-eq-total mono");
  const finalVal = Number(rec.final_points || 0);
  const scKey = `${activeEvId}:${targetUid}`;
  const isNewReveal = scKey !== lastScorecardKey;
  if (isNewReveal && finalVal > 0) {
    animateNumber(eqTotal, 0, finalVal, (v) => `${formatFantasyPoints(v)} pts`, 420);
  } else if (lastScorecardTotal !== null && lastScorecardTotal !== finalVal) {
    animateNumber(eqTotal, lastScorecardTotal, finalVal, (v) => `${formatFantasyPoints(v)} pts`, 320);
  } else {
    eqTotal.textContent = `${formatFantasyPoints(finalVal)} pts`;
  }
  lastScorecardTotal = finalVal;
  lastScorecardKey = scKey;
  eqBar.appendChild(eqTotal);
  rightCol.appendChild(eqBar);

  splitWrap.appendChild(rightCol);
  mountEl.appendChild(splitWrap);

  if (isNewReveal && celebrateNode && (!isSheetMode || scorecardOpen)) {
    window.setTimeout(() => triggerHeroCelebration(celebrateNode, "#d1d626"), 260);
  }
}
