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
  plural,
  renderShieldToken,
  speakerTierLabel,
  svgIcon,
} from "./ui_dom.js?v=13";
import {
  animateNumber,
  attachSheetSwipeDismiss,
  sfx,
  staggerReveal,
  triggerHeroCelebration,
} from "./ui_motion.js?v=13";

const TRYOUTS_LABELS = {
  nt_selected: "Reprezentace",
  eurosdc_backups: "EuroSDC náhradník",
  attendees: "Účast na tryouts",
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
    onJoinLeague,             // async (code) => { ok, error? }
    onCreateLeague,           // async (name) => { ok, error? }
    onShareScorecard,         // ({ receipt, eventLabel, mgrRow, rankDelta, isMvp }) => void
    onShareH2H,               // ({ myReceipt, rivalReceipt, myRow, rivalRow, eventLabel }) => void
  }
) {
  clear(mountEl);

  if (!leagueMeta && !compiledLeague) {
    const emptyWrap = el("section", "f-panel f-league-onboarding-panel");
    const head = el("div", "f-league-onboarding-head");
    head.appendChild(svgIcon("users", 24, "f-empty-ico"));
    head.appendChild(el("h2", "f-section-title", "Kamarádská liga"));
    head.appendChild(
      el(
        "p",
        "f-section-sub",
        "Soutěž s kamarády v soukromé lize, nebo hraj sólo."
      )
    );
    emptyWrap.appendChild(head);

    const dual = el("div", "f-league-dual-grid");

    const joinCard = el("form", "f-league-choice-card");
    joinCard.appendChild(el("h3", "f-league-choice-title", "Připojit se do ligy"));
    joinCard.appendChild(
      el("p", "f-league-choice-sub", "Zadej 6znakový kód pozvánky.")
    );
    const joinRow = el("div", "f-league-choice-row");
    const jInput = el("input", "f-input mono f-league-code-input");
    jInput.type = "text";
    jInput.maxLength = 6;
    jInput.placeholder = "ABC123";
    jInput.autocomplete = "off";
    jInput.autocapitalize = "characters";
    jInput.spellcheck = false;
    jInput.setAttribute("aria-label", "6znakový kód pozvánky");
    const jBtn = el("button", "f-btn f-btn-primary", "Připojit");
    jBtn.type = "submit";
    jBtn.disabled = true;
    const jErr = el("p", "f-inline-error hidden", "");
    jErr.setAttribute("role", "alert");

    const syncJoinValidity = () => {
      const cleaned = jInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
      if (jInput.value !== cleaned) jInput.value = cleaned;
      jBtn.disabled = !/^[A-Z0-9]{6}$/.test(cleaned);
    };
    jInput.addEventListener("input", () => {
      jErr.classList.add("hidden");
      syncJoinValidity();
    });
    joinRow.appendChild(jInput);
    joinRow.appendChild(jBtn);
    joinCard.appendChild(joinRow);
    joinCard.appendChild(jErr);

    joinCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      syncJoinValidity();
      const code = jInput.value.trim().toUpperCase();
      if (!/^[A-Z0-9]{6}$/.test(code) || !onJoinLeague) return;
      jBtn.disabled = true;
      jBtn.textContent = "Připojuji…";
      jErr.classList.add("hidden");
      try {
        const res = await onJoinLeague(code);
        if (res && res.ok === false && res.error) {
          jErr.textContent = res.error;
          jErr.classList.remove("hidden");
        }
      } catch (err) {
        jErr.textContent = (err && err.message) || "Nepodařilo se připojit do ligy.";
        jErr.classList.remove("hidden");
      } finally {
        jBtn.textContent = "Připojit";
        syncJoinValidity();
      }
    });
    dual.appendChild(joinCard);

    const createCard = el("form", "f-league-choice-card");
    createCard.appendChild(el("h3", "f-league-choice-title", "Vytvořit ligu"));
    createCard.appendChild(
      el("p", "f-league-choice-sub", "Vyber název a pošli pozvánku kamarádům.")
    );
    const createRow = el("div", "f-league-choice-row");
    const cInput = el("input", "f-input");
    cInput.type = "text";
    cInput.maxLength = 60;
    cInput.placeholder = "Název ligy…";
    cInput.setAttribute("aria-label", "Název nové ligy");
    const cBtn = el("button", "f-btn f-btn-secondary", "Vytvořit");
    cBtn.type = "submit";
    cBtn.disabled = true;
    const cErr = el("p", "f-inline-error hidden", "");
    cErr.setAttribute("role", "alert");

    const syncCreateValidity = () => {
      cBtn.disabled = cInput.value.trim().length === 0;
    };
    cInput.addEventListener("input", () => {
      cErr.classList.add("hidden");
      syncCreateValidity();
    });
    createRow.appendChild(cInput);
    createRow.appendChild(cBtn);
    createCard.appendChild(createRow);
    createCard.appendChild(cErr);

    createCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      const name = cInput.value.trim();
      if (!name || !onCreateLeague) return;
      cBtn.disabled = true;
      cBtn.textContent = "Vytvářím…";
      cErr.classList.add("hidden");
      try {
        const res = await onCreateLeague(name);
        if (res && res.ok === false && res.error) {
          cErr.textContent = res.error;
          cErr.classList.remove("hidden");
        }
      } catch (err) {
        cErr.textContent = (err && err.message) || "Nepodařilo se vytvořit ligu.";
        cErr.classList.remove("hidden");
      } finally {
        cBtn.textContent = "Vytvořit";
        syncCreateValidity();
      }
    });
    dual.appendChild(createCard);

    emptyWrap.appendChild(dual);
    if (!onJoinLeague && !onCreateLeague && onOpenLeagueModal) {
      const btn = el("button", "f-btn f-btn-primary", "Vytvořit nebo připojit ligu");
      btn.type = "button";
      btn.addEventListener("click", () => onOpenLeagueModal());
      emptyWrap.appendChild(btn);
    }
    mountEl.appendChild(emptyWrap);
    return;
  }

  const lgName = (leagueMeta && leagueMeta.name) || (compiledLeague && compiledLeague.name) || "Kamarádská liga";
  const inviteCode = (leagueMeta && leagueMeta.invite_code) || (compiledLeague && compiledLeague.invite_code) || "";
  const memberCount =
    leagueMeta && Array.isArray(leagueMeta.member_uids)
      ? leagueMeta.member_uids.length
      : (leagueMeta && leagueMeta.member_count) ||
        (compiledLeague && Array.isArray(compiledLeague.standings) ? compiledLeague.standings.length : 1);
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
  const hasAnyScoredPoints = standings.some((s) => Number(s.total_points || 0) !== 0);

  // =========================================================================
  // TOP RIVALRY & MATCHDAY SPOTLIGHT STRIP
  // =========================================================================
  if (standings.length >= 2 && hasAnyScoredPoints) {
    const myIdx = currentUid ? standings.findIndex((s) => s.uid === currentUid) : -1;
    const myRow = myIdx >= 0 ? standings[myIdx] : null;
    const rivalryStrip = el("div", "f-rivalry-strip");

    // 1. Your Chase / Lead Callout
    if (myRow) {
      const chaseCard = el("div", `f-rivalry-card ${myIdx === 0 ? "is-leader" : "is-chasing"}`);
      const kicker = el("div", "f-rivalry-kicker mono");
      kicker.appendChild(svgIcon(myIdx === 0 ? "crown" : "flame", 13));
      kicker.appendChild(
        el("span", "", myIdx === 0 ? "OBHAJUJEŠ #1" : `ÚTOČÍŠ NA #${myIdx}`)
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
              ? `Vedeš před ${runnerUp.display_name} o +${formatFantasyPoints(lead)} b.`
              : `Shoda na #1 s ${runnerUp.display_name}!`
          )
        );
      } else {
        const rival = standings[myIdx - 1];
        const gap = Math.max(0, Number(rival.total_points || 0) - Number(myRow.total_points || 0));
        chaseCard.appendChild(
          el(
            "div",
            "f-rivalry-headline",
            `Ztrácíš ${formatFantasyPoints(gap)} b. na ${rival.display_name}`
          )
        );
      }

      const myDelta = rankDeltas[myRow.uid];
      const chaseSub = el("div", "f-rivalry-sub mono");
      if (typeof myDelta === "number" && myDelta > 0) {
        chaseSub.appendChild(el("span", "f-delta-up", `▲ Nahoru o ${myDelta} ${plural(myDelta, "místo", "místa", "míst")} v posledním kole`));
      } else if (typeof myDelta === "number" && myDelta < 0) {
        const absD = Math.abs(myDelta);
        chaseSub.appendChild(el("span", "f-delta-down", `▼ Dolů o ${absD} ${plural(absD, "místo", "místa", "míst")} v posledním kole`));
      } else {
        chaseSub.appendChild(el("span", "", `${formatFantasyPoints(myRow.total_points)} b. · ${myRow.free_transfers_remaining} PZ`));
      }
      chaseCard.appendChild(chaseSub);
      rivalryStrip.appendChild(chaseCard);
    }

    const mvpObj = activeMvp || latestMvp;
    const mvpEvId = activeMvp ? activeEvId : latestScoredEvId;
    if (mvpObj) {
      const mvpCard = el("button", "f-rivalry-card f-rivalry-mvp");
      mvpCard.type = "button";
      const mKicker = el("div", "f-rivalry-kicker mono");
      mKicker.appendChild(svgIcon("trophy", 13));
      mKicker.appendChild(
        el("span", "", `MVP KOLA · ${friendlyEventLabel(mvpEvId, events).toUpperCase()}`)
      );
      mvpCard.appendChild(mKicker);

      mvpCard.appendChild(
        el("div", "f-rivalry-headline", `${mvpObj.display_name} · ${formatFantasyPoints(mvpObj.points)} b.`)
      );
      if (mvpObj.top_debater_name) {
        mvpCard.appendChild(
          el(
            "div",
            "f-rivalry-sub mono",
            `Tahal/a ${mvpObj.top_debater_name} (+${formatFantasyPoints(mvpObj.top_debater_points)}) · Klepni pro detail`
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
  stHeadCopy.appendChild(el("div", "f-eyebrow mono", `POŘADÍ · ${friendlySplitLabel(splitId).toUpperCase()}`));
  stHeadCopy.appendChild(el("h2", "f-league-name", lgName));
  stHead.appendChild(stHeadCopy);

  if (inviteCode) {
    const codeBtn = el("button", "f-code-pill mono");
    codeBtn.type = "button";
    codeBtn.title = "Zkopírovat odkaz s pozvánkou";
    codeBtn.appendChild(svgIcon("copy", 12));
    const codeText = el("span", "", inviteCode);
    codeBtn.appendChild(codeText);
    codeBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(buildInviteLink(inviteCode))) {
        sfx.pick();
        codeText.textContent = "Zkopírováno!";
        window.setTimeout(() => {
          codeText.textContent = inviteCode;
        }, 1400);
      }
    });
    stHead.appendChild(codeBtn);
  }
  leftCol.appendChild(stHead);

  if (inviteCode && memberCount <= 1) {
    const inviteUrl = buildInviteLink(inviteCode);
    const inviteBox = el("div", "f-league-invite-box");
    inviteBox.appendChild(
      el("p", "f-league-invite-desc", "Pozvi kamarády odkazem:")
    );
    const linkRow = el("div", "f-league-invite-link-row");
    const linkInput = el("input", "f-input mono f-league-invite-url");
    linkInput.type = "text";
    linkInput.readOnly = true;
    linkInput.value = inviteUrl;
    linkInput.setAttribute("aria-label", "Odkaz s pozvánkou do ligy");
    linkInput.addEventListener("focus", () => linkInput.select());
    linkRow.appendChild(linkInput);

    const copyLinkBtn = el("button", "f-btn f-btn-primary f-league-copy-btn");
    copyLinkBtn.type = "button";
    copyLinkBtn.appendChild(svgIcon("copy", 14));
    const copyLbl = el("span", "", "Zkopírovat pozvánku");
    copyLinkBtn.appendChild(copyLbl);
    copyLinkBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(inviteUrl)) {
        sfx.pick();
        copyLbl.textContent = "Zkopírováno!";
        window.setTimeout(() => {
          copyLbl.textContent = "Zkopírovat pozvánku";
        }, 1600);
      }
    });
    linkRow.appendChild(copyLinkBtn);

    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      const shareBtn = el("button", "f-btn f-btn-secondary", "Sdílet");
      shareBtn.type = "button";
      shareBtn.addEventListener("click", async () => {
        try {
          await navigator.share({
            title: `Přidej se do ${lgName} v Buzernat Fantasy`,
            text: `Přidej se do mojí ligy „${lgName}“ v Buzernat Fantasy (kód: ${inviteCode}):`,
            url: inviteUrl,
          });
        } catch (_err) {
          // User cancelled share sheet
        }
      });
      linkRow.appendChild(shareBtn);
    }

    inviteBox.appendChild(linkRow);
    leftCol.appendChild(inviteBox);
  }

  if (standings.length === 0) {
    leftCol.appendChild(
      el(
        "div",
        "f-empty",
        "Zatím není vyhodnocený žádný turnaj. Pořadí se doplní po prvním kole."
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
      if (isMe) nameLine.appendChild(el("span", "f-tag-pill tone-blue mono", "Ty"));
      if (isLatestMvp) nameLine.appendChild(el("span", "f-tag-pill tone-lime mono", "MVP"));
      info.appendChild(nameLine);

      const subLine = el("div", "f-st-sub mono");
      if (lastPts !== null) {
        const lastSign = lastPts > 0 ? "+" : "";
        subLine.appendChild(el("span", lastPts > 0 ? "is-last-pos" : "", `${lastSign}${formatFantasyPoints(lastPts)} posl.`));
        subLine.appendChild(el("span", "f-dot-sep", "·"));
      }
      subLine.appendChild(el("span", "", `${row.free_transfers_remaining} PZ`));
      if (isSheetMode) {
        subLine.appendChild(el("span", "f-dot-sep", "·"));
        subLine.appendChild(el("span", "f-tap-cue", hasAnyScoredPoints ? "Detail kola" : "Sestava"));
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
        pill.appendChild(el("span", "", `+${ftWins} ${plural(ftWins, "Přestup zdarma", "Přestupy zdarma", "Přestupů zdarma")}`));
        ftStrip.appendChild(pill);
        info.appendChild(ftStrip);
      }

      rowLeft.appendChild(info);
      card.appendChild(rowLeft);

      const rowRight = el("div", "f-st-right");
      rowRight.appendChild(el("div", "f-st-pts mono", formatFantasyPoints(row.total_points)));
      rowRight.appendChild(el("div", "f-st-pts-lbl mono", "B."));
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
  const isPreviewRoster = Boolean(rec && rec.is_preview_roster);
  const isTargetMvp = Boolean(!isPreviewRoster && activeMvp && targetUid && activeMvp.uid === targetUid);
  const canCompare = Boolean(
    !isPreviewRoster &&
      currentUid &&
      targetUid &&
      targetUid !== currentUid &&
      rec &&
      rec.valid_entry &&
      myRec &&
      myRec.valid_entry
  );
  const showH2H = Boolean(compareMode && canCompare);

  // Scorecard Header + Compare Toggle + Replay Reveal + Share PNG + Event Switcher + Close
  const scHead = el("div", "f-sc-head");
  const scTitleGroup = el("div");
  scTitleGroup.appendChild(
    el(
      "div",
      `f-eyebrow mono${isTargetMvp || showH2H ? " is-lime" : ""}`,
      isPreviewRoster
        ? targetUid === currentUid
          ? "TVOJE SESTAVA"
          : "SESTAVA SOUPEŘE"
        : showH2H
          ? "SROVNÁNÍ HLAVA PROTI HLAVĚ"
          : isTargetMvp
            ? "★ VÝSLEDKY MVP KOLA"
            : "VÝSLEDKY KOLA"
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
          : "Vyber trenéra"
    )
  );
  if (!showH2H && rec && rec.banked_free_transfer_won) {
    scNameLine.appendChild(el("span", "f-tag-pill tone-lime mono", "Výhra +1 PZ"));
  }
  scTitleGroup.appendChild(scNameLine);
  scHead.appendChild(scTitleGroup);

  const scHeadRight = el("div", "f-sc-head-right");
  if (canCompare && onToggleCompareMode) {
    const cmpToggle = el("div", "f-h2h-toggle");
    const b1 = el("button", `f-h2h-seg mono${!showH2H ? " is-active" : ""}`, "Karta");
    b1.type = "button";
    b1.addEventListener("click", () => {
      sfx.pick();
      onToggleCompareMode(false);
    });
    const b2 = el("button", `f-h2h-seg mono${showH2H ? " is-active" : ""}`, "vs. Ty");
    b2.type = "button";
    b2.addEventListener("click", () => {
      sfx.pick();
      onToggleCompareMode(true);
    });
    cmpToggle.appendChild(b1);
    cmpToggle.appendChild(b2);
    scHeadRight.appendChild(cmpToggle);
  }
  if (!isPreviewRoster && !showH2H && rec && rec.valid_entry && currentUid && targetUid === currentUid && onReplayReveal) {
    const revBtn = el("button", "f-mini-btn");
    revBtn.type = "button";
    revBtn.title = "Přehrát znovu animaci kola";
    revBtn.appendChild(svgIcon("bolt", 12));
    revBtn.appendChild(el("span", "", "Přehrát"));
    revBtn.addEventListener("click", () => {
      sfx.pick();
      onReplayReveal();
    });
    scHeadRight.appendChild(revBtn);
  }
  if (showH2H && onShareH2H) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Sdílet PNG kartu srovnání";
    shareBtn.appendChild(svgIcon("share", 12));
    shareBtn.appendChild(el("span", "", "Sdílet H2H"));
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
  } else if (!isPreviewRoster && rec && rec.valid_entry && onShareScorecard) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Sdílet PNG kartu výsledků kola";
    shareBtn.appendChild(svgIcon("share", 12));
    shareBtn.appendChild(el("span", "", "Sdílet"));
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
    closeBtn.setAttribute("aria-label", "Zavřít výsledky");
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
          ? "Pro tento turnaj není uložený výsledek."
          : "Vyber trenéra v tabulce."
      )
    );
    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

  const metaStrip = el("div", "f-sc-badges");
  if (availableEvIds.length <= 1) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-neutral mono", friendlyEventLabel(activeEvId, events)));
  }
  const evWeightNum = Number(rec.event_weight || 1);
  if (evWeightNum !== 1) {
    metaStrip.appendChild(el("span", "f-tag-pill tone-blue mono", `Váha ${evWeightNum}×`));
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
          ? `${tCount} ${plural(tCount, "přestup", "přestupy", "přestupů")} · −${formatFantasyPoints(tPen)} b.`
          : `−${formatFantasyPoints(tPen)} penalizace`
      )
    );
  } else if (tCount > 0) {
    metaStrip.appendChild(
      el(
        "span",
        "f-tag-pill tone-neutral mono",
        `${tCount} ${plural(tCount, "přestup zdarma", "přestupy zdarma", "přestupů zdarma")}`
      )
    );
  }
  if (!isPreviewRoster && !showH2H && rec.valid_entry) {
    const mathToggle = el("button", "f-mini-btn f-math-toggle-btn mono", "Ukázat σ");
    mathToggle.type = "button";
    mathToggle.setAttribute("aria-pressed", "false");
    mathToggle.addEventListener("click", () => {
      const on = rightCol.classList.toggle("is-showing-math");
      mathToggle.setAttribute("aria-pressed", on ? "true" : "false");
      mathToggle.textContent = on ? "Skrýt σ" : "Ukázat σ";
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
        : ["Sestava nesplňovala pravidla pro bodování tohoto turnaje."];
    errWrap.textContent = msgs.join(" ");
    rightCol.appendChild(errWrap);
    splitWrap.appendChild(rightCol);
    mountEl.appendChild(splitWrap);
    return;
  }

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
    bLeft.appendChild(el("span", "f-h2h-who mono", "TY"));
    bLeft.appendChild(el("strong", `f-h2h-score mono${myWon || tied ? " is-lime" : ""}`, formatFantasyPoints(myPts)));
    banner.appendChild(bLeft);

    const bMid = el("div", "f-h2h-verdict");
    bMid.appendChild(
      el(
        "span",
        `f-tag-pill mono ${myWon ? "tone-lime" : tied ? "tone-blue" : "tone-orange"}`,
        tied
          ? "REMÍZA"
          : myWon
            ? `TY +${formatFantasyPoints(margin)}`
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
        if (shared) sub.appendChild(el("span", "is-sh", "Společný"));
        if (!shared && !isCap) sub.appendChild(el("span", "is-swing", "Rozdílový"));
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

    cols.appendChild(renderCol("TVOJE SESTAVA", myStarters, rvSet));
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
        el("span", "", `${s.multiplier || 2}× Kapitán${s.captain_fallback ? " (záložní)" : ""}`)
      );
      nLine.appendChild(capTag);
    }
    if (s.subbed_in_for) {
      nLine.appendChild(
        el(
          "span",
          "f-tag-pill tone-blue mono",
          `Auto-náhrada za ${friendlyNameForId(s.subbed_in_for, debatersById)}`
        )
      );
    }
    if (!didPlay) {
      nLine.appendChild(el("span", "f-tag-pill tone-neutral mono", "Neúčast"));
    }
    nameBlock.appendChild(nLine);

    const pills = el("div", "f-sc-pills");
    const addPill = (text, tone = "neutral", title = "") => {
      const p = el("span", `f-pts-pill tone-${tone} mono`, text);
      if (title) p.title = title;
      pills.appendChild(p);
    };

    if (isPreviewRoster) {
      addPill("Připraven", "muted");
    } else if (!didPlay) {
      addPill("0 kol", "muted");
    } else {
      if (Number(s.attendance) > 0) {
        addPill(isSheetMode ? `+${s.attendance} Úč.` : `+${s.attendance} Účast`, "neutral");
      }
      const zTooltip =
        typeof s.tournament_z === "number"
          ? `Řečnické body proti průměru turnaje: ${s.tournament_z >= 0 ? "+" : ""}${s.tournament_z.toFixed(2)}σ`
          : "Řečnické body proti průměru turnaje";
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
        spZero.appendChild(el("span", "", "Podprůměr"));
        spZero.appendChild(el("span", "f-math-inline", ` (${s.tournament_z.toFixed(2)}σ)`));
        pills.appendChild(spZero);
      }
      if (Number(s.round_wins) > 0) {
        addPill(isSheetMode ? `+${formatFantasyPoints(s.round_wins)} V` : `+${formatFantasyPoints(s.round_wins)} Výhry`, "neutral");
      }
      if (Number(s.tryouts_bonus) > 0) {
        const tLbl = (s.tryouts_tier && TRYOUTS_LABELS[s.tryouts_tier]) || "Tryouts";
        addPill(`+${s.tryouts_bonus} ${tLbl}`, "lime");
      }
      if (pills.childElementCount === 0) {
        addPill("0 b.", "muted");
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
        `f-sc-deb-pts mono${!isPreviewRoster && Number(s.final_points) > 0 ? " is-pos" : ""}`,
        isPreviewRoster
          ? "—"
          : `${Number(s.final_points) > 0 ? "+" : ""}${formatFantasyPoints(s.final_points)}`
      )
    );
    if (!isPreviewRoster && isCap && Number(s.base_points) > 0) {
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
    benchNote.appendChild(el("span", "f-sc-bench-lbl mono", "LAVIČKA"));
    unusedSubs.forEach((sb) => {
      const statusTxt = sb.status === "dnp" ? "DNP" : "Nevyužit";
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

  const eqBar = el("div", "f-sc-equation");
  const eqLeft = el("div", "f-sc-eq-formula mono");
  const pen = Number(rec.transfer_penalty || 0);
  const wVal = Number(rec.event_weight || 1);
  if (isPreviewRoster) {
    eqLeft.textContent = "Čeká na vyhodnocení";
  } else if (wVal === 1 && pen === 0) {
    eqLeft.textContent = "Celkem za kolo";
  } else {
    eqLeft.textContent =
      `Tým ${formatFantasyPoints(rec.raw_squad_points)}` +
      (wVal !== 1 ? ` × ${wVal}× = ${formatFantasyPoints(rec.weighted_points)}` : "") +
      (pen > 0 ? ` − ${formatFantasyPoints(pen)} penalizace` : "");
  }
  eqBar.appendChild(eqLeft);

  const eqTotal = el("div", "f-sc-eq-total mono");
  const finalVal = Number(rec.final_points || 0);
  const scKey = `${activeEvId}:${targetUid}`;
  const isNewReveal = scKey !== lastScorecardKey;
  if (isPreviewRoster) {
    eqTotal.textContent = "0 b.";
  } else if (isNewReveal && finalVal > 0) {
    animateNumber(eqTotal, 0, finalVal, (v) => `${formatFantasyPoints(v)} b.`, 420);
  } else if (lastScorecardTotal !== null && lastScorecardTotal !== finalVal) {
    animateNumber(eqTotal, lastScorecardTotal, finalVal, (v) => `${formatFantasyPoints(v)} b.`, 320);
  } else {
    eqTotal.textContent = `${formatFantasyPoints(finalVal)} b.`;
  }
  if (!isPreviewRoster) {
    lastScorecardTotal = finalVal;
    lastScorecardKey = scKey;
  }
  eqBar.appendChild(eqTotal);
  rightCol.appendChild(eqBar);

  splitWrap.appendChild(rightCol);
  mountEl.appendChild(splitWrap);

  if (!isPreviewRoster && isNewReveal && celebrateNode && (!isSheetMode || scorecardOpen)) {
    window.setTimeout(() => triggerHeroCelebration(celebrateNode, "#d1d626"), 260);
  }
}
