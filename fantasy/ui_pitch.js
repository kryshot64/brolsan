/**
 * Tactile 5-Socket Formation Pitch (Minimalist Shield + Name cards, drag-to-edge SWAP/SELL),
 * Loud Current Tournament Banner (1 league per profile, no league swapper),
 * 3-Wide Draining Budget Bar + 1-Wide Free Transfers, Big Green SAVE Banner, and Non-CA Modal.
 * Strict safe DOM APIs only (createElement / textContent).
 */

import {
  DEFAULT_BUDGET,
  computeRecentForm,
  hasGoldStar,
  validateRoster,
} from "./pricing.js?v=12";
import {
  avgBudgetPerSlot,
  clear,
  el,
  formatCountdown,
  formatFantasyPoints,
  formatFormBadge,
  formatShortDate,
  friendlyEventLabel,
  friendlyEventWeight,
  friendlySplitLabel,
  parseEventLockDate,
  parseEventUnlockDate,
  plural,
  renderShieldSocketCavity,
  renderShieldToken,
  speakerTierLabel,
  svgIcon,
} from "./ui_dom.js?v=12";
import {
  animateNumber,
  attachSheetSwipeDismiss,
  attachShieldDrag,
  attachShieldHoverTilt,
  sfx,
} from "./ui_motion.js?v=13";

let prevRemainingBudget = null;

export function resolveFormationOrder(starters, captainId) {
  const capIdx = captainId ? starters.indexOf(captainId) : -1;
  const topIdx = capIdx >= 0 ? capIdx : 0;
  const flankIndices = [0, 1, 2].filter((i) => i !== topIdx);
  return { topIdx, flankIndices };
}

/**
 * Slim unified Tournament Hero Banner:
 * - When 2+ events exist, the tournament title itself acts as an inline switcher (zero duplicate title).
 * - Lock / Results status merged into 1 crisp line.
 * - League chip lives strictly in League tab & Account modal (zero Hero duplication).
 */
export function renderCurrentTournamentBanner(
  mountEl,
  {
    splitId = "winter",
    event = null,
    events = [],
    selectedEventId = null,
    locked = false,
    isEvaluated = false,
    evaluatedPoints = null,
    allowDraftMode = false,
    onSelectEvent,
  }
) {
  if (!mountEl) return;
  clear(mountEl);

  const inDraftMode = !event && allowDraftMode;
  const tone = inDraftMode ? "open" : !event ? "neutral" : isEvaluated ? "evaluated" : locked ? "locked" : "open";
  const banner = el("section", `f-event-hero tone-${tone}`);

  const main = el("div", "f-event-hero-main");
  const badges = el("div", "f-event-hero-badges");
  badges.appendChild(el("span", "f-tag-pill tone-blue mono", friendlySplitLabel(splitId).toUpperCase()));
  if (event) {
    const wt = friendlyEventWeight(event);
    badges.appendChild(
      el(
        "span",
        "f-tag-pill tone-neutral mono",
        wt === "1×" ? event.format || "KP" : `${event.format || "KP"} · ${wt}`
      )
    );
    const lockDt = parseEventLockDate(event);
    const unlockDt = parseEventUnlockDate(event);
    if (isEvaluated) {
      const resLabel =
        evaluatedPoints !== null && evaluatedPoints !== undefined
          ? `VÝSLEDKY · ${formatFantasyPoints(evaluatedPoints)} b.`
          : "VÝSLEDKY · Konečné skóre";
      badges.appendChild(el("span", "f-countdown-pill mono is-evaluated", resLabel));
    } else if (locked) {
      const lockMsg =
        unlockDt && Date.now() < unlockDt.getTime()
          ? `UZAVŘENO · Odemkne se ${formatShortDate(unlockDt)}`
          : "UZAVŘENO · Sestava zamčena";
      badges.appendChild(el("span", "f-countdown-pill mono is-locked", lockMsg));
    } else if (lockDt) {
      const diffMs = lockDt.getTime() - Date.now();
      const isUrgent = diffMs > 0 && diffMs <= 24 * 3600 * 1000;
      const cdPill = el(
        "span",
        `f-countdown-pill mono${isUrgent ? " is-urgent" : ""}`,
        `Uzávěrka za ${formatCountdown(lockDt)} · ${formatShortDate(lockDt)}`
      );
      cdPill.dataset.lockCountdown = String(lockDt.getTime());
      cdPill.dataset.lockShort = formatShortDate(lockDt);
      badges.appendChild(cdPill);
    } else {
      badges.appendChild(el("span", "f-countdown-pill mono", "OTEVŘENO · Termín brzy"));
    }
  } else if (inDraftMode) {
    badges.appendChild(el("span", "f-countdown-pill mono", "NÁVRH · OTEVŘENO"));
  } else {
    badges.appendChild(el("span", "f-tag-pill tone-neutral mono", "HARMONOGRAM BRZY"));
  }
  main.appendChild(badges);

  const titleRow = el("div", "f-event-hero-title-row");
  const titleText = event
    ? friendlyEventLabel(event)
    : inDraftMode
      ? "Další turnaj · Režim návrhu"
      : "Další turnaj už brzy";
  const showSwitcher =
    Boolean(onSelectEvent) &&
    Array.isArray(events) &&
    (events.length >= 2 || (events.length >= 1 && allowDraftMode));

  if (showSwitcher) {
    const switcherWrap = el("div", "f-hero-title-switcher");
    const h1 = el("h1", "f-event-hero-title", titleText);
    h1.setAttribute("aria-hidden", "true");
    switcherWrap.appendChild(h1);
    const chev = el("span", "f-hero-title-caret mono", "▾");
    chev.setAttribute("aria-hidden", "true");
    switcherWrap.appendChild(chev);

    const evSel = el("select", "f-hero-title-select");
    evSel.setAttribute("aria-label", "Přepnout turnaj");
    if (allowDraftMode) {
      const draftOpt = el("option", "", "Další turnaj · Režim návrhu (otevřeno)");
      draftOpt.value = "__draft__";
      evSel.appendChild(draftOpt);
    }
    events.forEach((evItem) => {
      const ldt = parseEventLockDate(evItem);
      const isLck = ldt ? Date.now() >= ldt.getTime() : false;
      const opt = el(
        "option",
        "",
        `${friendlyEventLabel(evItem)} (${evItem._evaluated ? "Výsledky" : isLck ? "Uzavřeno" : "Otevřeno"})`
      );
      opt.value = evItem.event_id;
      evSel.appendChild(opt);
    });
    evSel.value = selectedEventId || (allowDraftMode ? "__draft__" : (event && event.event_id) || "");
    evSel.addEventListener("change", (e) => {
      sfx.pick();
      onSelectEvent(e.target.value);
    });
    switcherWrap.appendChild(evSel);
    titleRow.appendChild(switcherWrap);
  } else {
    titleRow.appendChild(el("h1", "f-event-hero-title", titleText));
  }
  main.appendChild(titleRow);

  if (!event) {
    main.appendChild(
      el(
        "p",
        "f-event-hero-sub mono",
        inDraftMode
          ? "Připrav si sestavu na další turnaj."
          : "Sestavu si můžeš poskládat už teď."
      )
    );
  }
  banner.appendChild(main);
  mountEl.appendChild(banner);
}

/**
 * Helper: map a compiled receipt's starters & subs by debater_id for FPL-style Pitch stamps.
 */
function buildReceiptMap(eventReceipt) {
  const map = new Map();
  if (!eventReceipt || !eventReceipt.valid_entry) return map;
  for (const s of eventReceipt.starters || []) {
    map.set(s.debater_id, { kind: "starter", ...s });
  }
  for (const sb of eventReceipt.subs || []) {
    if (!map.has(sb.debater_id)) {
      map.set(sb.debater_id, { kind: "sub", ...sb });
    }
  }
  return map;
}

/**
 * Renders the My Squad view:
 * - Open events: Single-source Budget Remaining + Free Transfers telemetry bar.
 * - Locked events: Clean pitch without dead budget chrome.
 * - Evaluated events: FPL-style Results Pitch with earned points stamped on every shield!
 */
export function renderPitchView(
  mountEl,
  {
    locked = false,
    isEvaluated = false,
    eventReceipt = null,
    myRank = null,
    starters = [null, null, null],
    subs = [null, null],
    captainId = null,
    debatersById,
    freeTransfers = 1,
    transferCount = 0,
    paidSwaps = 0,
    estPenalty = 0,
    hideFreeTransfers = false,
    activeTargetSlot = null,
    activeActionSlot = null,
    showOpenMarketBtn = false,
    useMobileSlotSheet = false,
    enableDrag = true,
    dragScopeRoot = null,
    onSelectSlot,
    onToggleActionSlot,
    onRemoveSlot,
    onMakeCaptain,
    onPromoteSub,
    onSwapSubsOrder,
    onDropOnSocket,
    onCanDropOnSocket,
    onRejectDrag,
    onOpenMarket,
    onShareSquad,
    onViewScorecard,
    onEnterDraftMode,
  }
) {
  clear(mountEl);

  const check = validateRoster({
    starters,
    subs,
    captainId,
    debatersById,
    budget: DEFAULT_BUDGET,
  });
  const filledIds = [...starters, ...subs].filter(Boolean);
  const emptyCount = 5 - filledIds.length;
  const avgPerSlot = avgBudgetPerSlot(check.remainingBudget, emptyCount);
  const receiptMap = isEvaluated ? buildReceiptMap(eventReceipt) : new Map();
  const hasResults = isEvaluated && Boolean(eventReceipt && eventReceipt.valid_entry);

  // 1. Telemetry Strip: Shown ONLY while drafting is open (hidden when Locked or Evaluated!)
  if (!locked && !isEvaluated) {
    const kpiStrip = el("div", `f-telemetry-strip-v2${hideFreeTransfers ? " is-single" : ""}`);

    const budgetKpi = el("div", "f-tel-card f-tel-budget-wide");
    const budgetTop = el("div", "f-tel-top");
    budgetTop.appendChild(el("span", "f-tel-lbl", "Zbývá rozpočet"));

    const rightMeta = el("span", "f-tel-sub mono");
    const avgTxt = emptyCount > 0 && avgPerSlot > 0 ? ` · ~${avgPerSlot.toFixed(1)}M/místo` : "";
    rightMeta.textContent = `${check.totalCost.toFixed(1)}M / 100M${avgTxt}`;
    budgetTop.appendChild(rightMeta);
    budgetKpi.appendChild(budgetTop);

    const budgetValRow = el("div", "f-tel-budget-row");
    const budgetVal = el("div", `f-tel-val f-tel-val-lg mono${check.remainingBudget < 0 ? " is-over" : ""}`);
    if (prevRemainingBudget !== null && prevRemainingBudget !== check.remainingBudget) {
      animateNumber(budgetVal, prevRemainingBudget, check.remainingBudget, (v) => `${v.toFixed(1)}M`, 280);
    } else {
      budgetVal.textContent = `${check.remainingBudget.toFixed(1)}M`;
    }
    prevRemainingBudget = check.remainingBudget;
    budgetValRow.appendChild(budgetVal);

    const barTrack = el("div", "f-budget-track f-budget-track-lg");
    const pctLeft = Math.max(0, Math.min(100, (check.remainingBudget / DEFAULT_BUDGET) * 100));
    const barFill = el(
      "div",
      `f-budget-fill${check.remainingBudget < 0 ? " is-over" : check.remainingBudget <= 12 ? " is-low" : ""}`
    );
    barFill.style.width = check.remainingBudget < 0 ? "100%" : `${pctLeft.toFixed(1)}%`;
    barTrack.appendChild(barFill);
    budgetValRow.appendChild(barTrack);
    budgetKpi.appendChild(budgetValRow);
    kpiStrip.appendChild(budgetKpi);

    if (!hideFreeTransfers) {
      const freeUsed = Math.min(transferCount, freeTransfers);
      const freeLeftAfter = Math.max(0, freeTransfers - freeUsed);
      const ftTone = paidSwaps > 0 ? " is-penalty" : transferCount > 0 ? " is-using-free" : "";
      const ftKpi = el("div", `f-tel-card f-tel-ft${ftTone}`);
      ftKpi.appendChild(el("span", "f-tel-lbl", paidSwaps > 0 ? "Penalizace za přestup" : "Přestupy zdarma"));
      if (paidSwaps > 0) {
        ftKpi.appendChild(el("div", "f-tel-val mono is-over", `−${formatFantasyPoints(estPenalty)} b.`));
        ftKpi.appendChild(
          el(
            "span",
            "f-tel-foot mono",
            freeUsed > 0
              ? `${freeUsed} zdarma · ${paidSwaps} plac.`
              : `${paidSwaps} ${plural(paidSwaps, "placený přestup", "placené přestupy", "placených přestupů")}`
          )
        );
      } else if (transferCount > 0) {
        ftKpi.appendChild(el("div", "f-tel-val mono is-lime", `Zbývá ${freeLeftAfter}`));
        ftKpi.appendChild(el("span", "f-tel-foot mono", `Čerpáš ${freeUsed} zdarma`));
      } else {
        ftKpi.appendChild(el("div", "f-tel-val mono", `${freeTransfers} zdarma`));
        ftKpi.appendChild(
          el("span", "f-tel-foot", freeTransfers > 0 ? "Extra −8 b." : "Přestup −8 b.")
        );
      }
      kpiStrip.appendChild(ftKpi);
    }

    mountEl.appendChild(kpiStrip);
  } else if (hasResults) {
    // FPL-style Matchday Score Summary Banner above the Results Pitch
    const resBar = el("div", "f-results-pitch-bar");
    const resLeft = el("div", "f-results-pitch-meta");
    resLeft.appendChild(el("span", "f-eyebrow mono is-lime", "TVOJE BODY V KOLE"));
    const scoreLine = el("div", "f-results-pitch-score-line");
    scoreLine.appendChild(
      el("strong", "f-results-pitch-pts mono", `${formatFantasyPoints(eventReceipt.final_points)} b.`)
    );
    if (myRank !== null && myRank !== undefined) {
      scoreLine.appendChild(el("span", "f-tag-pill tone-blue mono", `Pořadí #${myRank}`));
    }
    if (Number(eventReceipt.transfer_penalty || 0) > 0) {
      scoreLine.appendChild(
        el(
          "span",
          "f-tag-pill tone-orange mono",
          `−${formatFantasyPoints(eventReceipt.transfer_penalty)} penalizace`
        )
      );
    }
    if (eventReceipt.banked_free_transfer_won) {
      scoreLine.appendChild(el("span", "f-tag-pill tone-lime mono", "+1 Přestup zdarma"));
    }
    resLeft.appendChild(scoreLine);
    resBar.appendChild(resLeft);

    const resActions = el("div", "f-results-pitch-actions");
    if (onEnterDraftMode) {
      const draftBtn = el("button", "f-btn f-btn-primary f-results-sc-btn", "Další sestava →");
      draftBtn.type = "button";
      draftBtn.addEventListener("click", () => {
        sfx.pick();
        onEnterDraftMode();
      });
      resActions.appendChild(draftBtn);
    }
    if (onViewScorecard) {
      const scBtn = el("button", "f-btn f-btn-secondary f-results-sc-btn", "Celý přehled →");
      scBtn.type = "button";
      scBtn.addEventListener("click", () => {
        sfx.pick();
        onViewScorecard();
      });
      resActions.appendChild(scBtn);
    }
    if (resActions.childElementCount > 0) resBar.appendChild(resActions);
    mountEl.appendChild(resBar);
  } else if (locked && onEnterDraftMode) {
    const lockedBar = el("div", "f-results-pitch-bar is-locked-exit");
    const lLeft = el("div", "f-results-pitch-meta");
    lLeft.appendChild(el("span", "f-eyebrow mono", "Sestava je zamčená"));
    lockedBar.appendChild(lLeft);
    const draftBtn = el("button", "f-btn f-btn-secondary f-results-sc-btn", "Připravit další sestavu →");
    draftBtn.type = "button";
    draftBtn.addEventListener("click", () => {
      sfx.pick();
      onEnterDraftMode();
    });
    lockedBar.appendChild(draftBtn);
    mountEl.appendChild(lockedBar);
  }

  // 2. Minimalist 5-Socket Formation Pitch Board
  const pitchBoard = el("section", `f-pitch-board${hasResults ? " is-results-mode" : ""}`);

  const pitchHeader = el("div", "f-pitch-head");
  const pitchTitleWrap = el("div");
  pitchTitleWrap.appendChild(
    el("h2", "f-pitch-title", hasResults ? "Body z kola" : "Základní sestava")
  );
  if (hasResults) {
    pitchTitleWrap.appendChild(el("p", "f-pitch-hint", "Klepni na štít pro podrobný rozpis bodů."));
  }
  pitchHeader.appendChild(pitchTitleWrap);

  const headActions = el("div", "f-pitch-head-actions");
  if (filledIds.length === 5 && onShareSquad && !hasResults) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Exportovat PNG kartu týmu pro WhatsApp / Instagram";
    shareBtn.appendChild(svgIcon("share", 13));
    shareBtn.appendChild(el("span", "", "Sdílet"));
    shareBtn.addEventListener("click", () => {
      sfx.pick();
      onShareSquad();
    });
    headActions.appendChild(shareBtn);
  }
  if (showOpenMarketBtn && !locked && !isEvaluated) {
    const mktBtn = el("button", "f-btn f-btn-secondary f-pitch-mkt-btn");
    mktBtn.type = "button";
    mktBtn.appendChild(svgIcon("search", 14));
    mktBtn.appendChild(el("span", "", "Burza"));
    mktBtn.addEventListener("click", () => onOpenMarket && onOpenMarket());
    headActions.appendChild(mktBtn);
  }
  if (headActions.childElementCount > 0) pitchHeader.appendChild(headActions);
  pitchBoard.appendChild(pitchHeader);

  const buildSocketCard = ({ group, idx, debId, isCaptainSlot = false }) => {
    const deb = debId ? debatersById.get(debId) : null;
    const recItem = deb && hasResults ? receiptMap.get(deb.id) || null : null;
    const isTargeted =
      activeTargetSlot && activeTargetSlot.group === group && activeTargetSlot.idx === idx;
    const isActivePopover =
      Boolean(deb) &&
      !useMobileSlotSheet &&
      activeActionSlot &&
      activeActionSlot.group === group &&
      activeActionSlot.idx === idx &&
      (!locked || hasResults);

    const roleName =
      group === "starter"
        ? isCaptainSlot
          ? "KAPITÁN · 2×"
          : "STARTER"
        : idx === 0
          ? "1. NÁHRADNÍK"
          : "2. NÁHRADNÍK";

    const card = el(
      "div",
      `f-socket-card role-${isCaptainSlot ? "captain" : group}${deb ? " is-occupied" : " is-empty"}${isTargeted ? " is-targeted" : ""}${isActivePopover ? " has-action-rail" : ""}${recItem && recItem.did_play === false ? " is-dnp" : ""}`
    );
    card.dataset.shieldSocket = `${group}:${idx}`;
    card.dataset.slotGroup = group;
    card.dataset.slotIdx = String(idx);
    card.dataset.occupied = deb ? "true" : "false";

    const accentTier = deb
      ? isCaptainSlot
        ? "captain"
        : deb.overall_rating >= 95
          ? "wsdc"
          : deb.overall_rating >= 85
            ? "gold"
            : deb.overall_rating >= 75
              ? "silver"
              : "bronze"
      : isCaptainSlot
        ? "captain"
        : group;
    card.dataset.accent = accentTier;

    // Inner clickable trigger wrapper (strictly sibling to popover buttons — ZERO nested buttons!)
    const interactiveCard = (!locked && !isEvaluated) || (hasResults && Boolean(deb));
    const bodyTrigger = el("div", `f-socket-trigger${interactiveCard ? " is-clickable" : ""}`);
    if (interactiveCard) {
      bodyTrigger.setAttribute("role", "button");
      bodyTrigger.tabIndex = 0;
      if (!deb) {
        const triggerPick = () => {
          sfx.pick();
          if (onSelectSlot) onSelectSlot({ group, idx, isCaptain: isCaptainSlot });
        };
        bodyTrigger.addEventListener("click", triggerPick);
        bodyTrigger.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            triggerPick();
          }
        });
      } else {
        bodyTrigger.title = hasResults
          ? "Klikni pro rozpis bodů"
          : enableDrag
            ? "Klikni pro akce · Přetáhni pro přesun"
            : "Klepni pro výměnu, odebrání nebo změnu role";
        const triggerActions = (ev) => {
          ev.stopPropagation();
          const endedAt = Number(card.dataset.dragEndedAt || 0);
          if (endedAt && Date.now() - endedAt < 250) return;
          sfx.pick();
          if (onToggleActionSlot) {
            onToggleActionSlot({ group, idx, isCaptain: isCaptainSlot });
          } else if (onSelectSlot) {
            onSelectSlot({ group, idx, isCaptain: isCaptainSlot });
          }
        };
        bodyTrigger.addEventListener("click", triggerActions);
        bodyTrigger.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            triggerActions(ev);
          }
        });
      }
    }

    const topBar = el("div", "f-socket-top");
    const rolePill = el("span", `f-role-pill mono${isCaptainSlot ? " is-captain" : ""}`);
    if (isCaptainSlot) {
      const crownBadge = el("span", "f-captain-crown-badge");
      crownBadge.appendChild(svgIcon("crown", 12));
      rolePill.appendChild(crownBadge);
    }
    rolePill.appendChild(el("span", "", roleName));
    topBar.appendChild(rolePill);

    if (hasResults && recItem) {
      if (recItem.kind === "starter") {
        const ptsNum = Number(recItem.final_points || 0);
        const ptsPill = el(
          "span",
          `f-socket-pts-stamp mono${ptsNum > 0 ? " is-pos" : ""}${recItem.did_play === false ? " is-dnp" : ""}`,
          recItem.did_play === false ? "DNP" : `${ptsNum > 0 ? "+" : ""}${formatFantasyPoints(ptsNum)}`
        );
        topBar.appendChild(ptsPill);
      } else {
        const stTxt = recItem.status === "subbed_in" ? "Nastoupil ↑" : recItem.status === "dnp" ? "DNP" : "Lavička";
        topBar.appendChild(
          el("span", `f-socket-pts-stamp mono${recItem.status === "subbed_in" ? " is-sub-in" : " is-dnp"}`, stTxt)
        );
      }
    } else if (deb) {
      topBar.appendChild(el("span", "f-socket-price mono", `${deb._price.toFixed(1)}M`));
    }
    bodyTrigger.appendChild(topBar);

    const well = el("div", `f-shield-well${isCaptainSlot ? " is-featured" : ""}`);
    well.appendChild(el("div", "f-socket-ripple"));
    well.appendChild(renderShieldSocketCavity({ role: group, isCaptain: isCaptainSlot }));

    if (deb) {
      const canDragHere = !locked && !isEvaluated && enableDrag;
      const token = renderShieldToken(deb, {
        size: isCaptainSlot ? "lg" : "md",
        isCaptain: isCaptainSlot,
        interactive: canDragHere,
      });
      if (canDragHere) {
        attachShieldHoverTilt(token);
        bodyTrigger.classList.add("is-draggable");
        attachShieldDrag(bodyTrigger, {
          debater: deb,
          source: { kind: "slot", group, idx, debaterId: deb.id, isCaptain: isCaptainSlot },
          scopeRoot: dragScopeRoot || mountEl,
          canDropOnSocket: (target) =>
            onCanDropOnSocket ? onCanDropOnSocket({ kind: "slot", group, idx, debaterId: deb.id }, target) : { ok: true },
          onDropOnSocket: (src, target) => onDropOnSocket && onDropOnSocket(src, target),
          onEdgeSell: () => {
            if (onRemoveSlot) onRemoveSlot(group, idx);
          },
          onReject: (reason) => onRejectDrag && onRejectDrag(reason),
          disabled: locked || isEvaluated,
        });
      }
      well.appendChild(token);
    }
    bodyTrigger.appendChild(well);

    if (!deb) {
      const emptyInfo = el("div", "f-socket-empty-copy");
      emptyInfo.appendChild(
        el(
          "div",
          "f-socket-empty-title",
          isCaptainSlot
            ? "Vybrat Kapitána"
            : group === "starter"
              ? "Vybrat Startera"
              : `${idx === 0 ? "1." : "2."} náhradník`
        )
      );
      if (isCaptainSlot && !locked) {
        emptyInfo.appendChild(el("div", "f-socket-empty-sub", "Jen bez hvězdy WSDC"));
      }
      bodyTrigger.appendChild(emptyInfo);
    } else {
      bodyTrigger.appendChild(el("div", "f-socket-name", deb.display_name));
      if (hasResults && recItem && recItem.kind === "starter") {
        const subMeta = [];
        if (recItem.subbed_in_for) subMeta.push("Auto-náhrada ↑");
        if (recItem.captain_fallback) subMeta.push("Záložní 2×");
        if (subMeta.length > 0) {
          bodyTrigger.appendChild(el("div", "f-socket-result-tag mono", subMeta.join(" · ")));
        }
      }
    }

    card.appendChild(bodyTrigger);

    // Desktop crisp sibling action/breakdown popover (NO nested buttons inside bodyTrigger!)
    if (isActivePopover && deb) {
      if (hasResults && recItem) {
        const pop = el("div", "f-slot-breakdown-pop");
        pop.setAttribute("role", "dialog");
        pop.setAttribute("aria-label", `Rozpis bodů pro ${deb.display_name}`);
        pop.addEventListener("click", (ev) => ev.stopPropagation());

        const popHead = el("div", "f-slot-pop-head");
        popHead.appendChild(el("strong", "", deb.display_name));
        const ptsBadge =
          recItem.kind === "starter"
            ? `${Number(recItem.final_points) > 0 ? "+" : ""}${formatFantasyPoints(recItem.final_points)} b.`
            : recItem.status === "subbed_in"
              ? "Nastoupil"
              : recItem.status === "dnp"
                ? "DNP"
                : "Nevyužit";
        popHead.appendChild(el("span", "mono is-lime", ptsBadge));
        pop.appendChild(popHead);

        const lines = el("div", "f-slot-pop-lines mono");
        if (recItem.kind !== "starter") {
          lines.appendChild(
            el("div", "", recItem.status === "dnp" ? "Nedorazil/a na turnaj." : "Zůstal/a na lavičce.")
          );
        } else if (recItem.did_play === false) {
          lines.appendChild(el("div", "", "Neúčast (0 kol)."));
        } else {
          if (Number(recItem.attendance) > 0) lines.appendChild(el("div", "", `+${recItem.attendance} Účast`));
          if (Number(recItem.speaker_perf) > 0) {
            lines.appendChild(el("div", "", speakerTierLabel(recItem.speaker_perf)));
          }
          if (Number(recItem.round_wins) > 0) lines.appendChild(el("div", "", `+${recItem.round_wins} Výhry`));
          if (Number(recItem.tryouts_bonus) > 0) lines.appendChild(el("div", "", `+${recItem.tryouts_bonus} Tryouts bonus`));
          if (isCaptainSlot && Number(recItem.base_points) > 0) {
            lines.appendChild(el("div", "is-lime", `Kapitán ${recItem.multiplier || 2}× (${recItem.base_points} × ${recItem.multiplier || 2})`));
          }
          if (typeof recItem.tournament_z === "number" && Number.isFinite(recItem.tournament_z)) {
            const mathNote = el(
              "div",
              "f-slot-pop-math",
              `Řečnické z-skóre: ${recItem.tournament_z >= 0 ? "+" : ""}${recItem.tournament_z.toFixed(2)}σ oproti průměru turnaje`
            );
            lines.appendChild(mathNote);
          }
        }
        pop.appendChild(lines);
        card.appendChild(pop);
      } else if (!locked && !isEvaluated) {
        const rail = el("div", "f-slot-action-rail");
        rail.setAttribute("role", "menu");
        rail.setAttribute("aria-label", `Akce pro ${deb.display_name}`);
        rail.addEventListener("click", (ev) => ev.stopPropagation());

        const addRailBtn = (label, iconName, cls, onClick, { disabled = false, title = "", sub = "" } = {}) => {
          const b = el("button", `f-rail-btn ${cls}`);
          b.type = "button";
          b.disabled = disabled;
          if (title) b.title = title;
          b.appendChild(svgIcon(iconName, 13));
          const lblWrap = el("span", "f-rail-btn-copy");
          lblWrap.appendChild(el("span", "", label));
          if (sub) lblWrap.appendChild(el("small", "f-rail-btn-sub", sub));
          b.appendChild(lblWrap);
          b.addEventListener("click", (ev) => {
            ev.stopPropagation();
            if (!disabled && onClick) onClick();
          });
          rail.appendChild(b);
        };

        addRailBtn("Vyměnit", "swap", "is-swap", () => {
          sfx.pick();
          if (onSelectSlot) onSelectSlot({ group, idx, isCaptain: isCaptainSlot });
        });

        addRailBtn("Odebrat", "close", "is-remove", () => {
          if (onRemoveSlot) onRemoveSlot(group, idx);
        });

        if (!isCaptainSlot && group === "starter" && onMakeCaptain) {
          const starred = hasGoldStar(deb);
          const starGlyph = Math.floor(Number(deb.wsdc_count || 0)) >= 1 ? "WSDC ★" : "WSDC ☆";
          addRailBtn(
            starred ? "Bez C" : "Zvolit Kapitána",
            "crown",
            "is-captain",
            () => {
              if (onMakeCaptain) onMakeCaptain(deb.id);
            },
            {
              disabled: starred,
              title: starred ? "Debatéři se zlatou hvězdou (WSDC) nemohou být Kapitán" : "Nastavit jako 2× Kapitána",
              sub: starred ? `${starGlyph} blokováno` : "",
            }
          );
        } else if (group === "sub" && onPromoteSub) {
          addRailBtn("Do základu", "arrowUp", "is-promote", () => {
            if (onPromoteSub) onPromoteSub(idx);
          });
        }

        card.appendChild(rail);
      }
    }

    return card;
  };

  const { topIdx, flankIndices } = resolveFormationOrder(starters, captainId);
  const captainRow = el("div", "f-formation-captain-row");
  captainRow.appendChild(
    buildSocketCard({
      group: "starter",
      idx: topIdx,
      debId: starters[topIdx],
      isCaptainSlot: true,
    })
  );
  pitchBoard.appendChild(captainRow);

  const startersRow = el("div", "f-formation-starters-row");
  flankIndices.forEach((sIdx) => {
    startersRow.appendChild(
      buildSocketCard({
        group: "starter",
        idx: sIdx,
        debId: starters[sIdx],
        isCaptainSlot: false,
      })
    );
  });
  pitchBoard.appendChild(startersRow);

  const benchTray = el("div", "f-bench-tray");
  const benchHead = el("div", "f-bench-head");
  const benchLeft = el("div");
  benchLeft.appendChild(el("h3", "f-bench-title mono", "LAVIČKA (1. → 2.)"));
  benchHead.appendChild(benchLeft);

  if (!locked && !isEvaluated) {
    const reorderBtn = el("button", "f-mini-btn");
    reorderBtn.type = "button";
    reorderBtn.disabled = !subs[0] && !subs[1];
    reorderBtn.appendChild(svgIcon("swap", 12));
    reorderBtn.appendChild(el("span", "", "1. ↔ 2."));
    reorderBtn.addEventListener("click", () => {
      if (onSwapSubsOrder) onSwapSubsOrder();
    });
    benchHead.appendChild(reorderBtn);
  }
  benchTray.appendChild(benchHead);

  const benchGrid = el("div", "f-bench-grid");
  subs.forEach((debId, bIdx) => {
    benchGrid.appendChild(
      buildSocketCard({
        group: "sub",
        idx: bIdx,
        debId,
        isCaptainSlot: false,
      })
    );
  });
  benchTray.appendChild(benchGrid);
  pitchBoard.appendChild(benchTray);

  if (check.errors.length > 0 && filledIds.length === 5 && !hasResults) {
    const warn = el("div", "f-inline-alert is-error", check.errors[0]);
    pitchBoard.appendChild(warn);
  }

  mountEl.appendChild(pitchBoard);
}

/**
 * Big Green SAVE Bottom Banner with context-aware dirty copy & brief SAVED ✓ morph.
 */
export function renderStickySaveBar(
  barEl,
  {
    visible = false,
    rosterValid = false,
    rosterError = "",
    filledCount = 5,
    isSavedClean = false,
    justSaved = false,
    isDraftOnly = false,
    rosterChanged = true,
    pickemsChanged = false,
    freeTransfers = 1,
    transferCount = 0,
    paidSwaps = 0,
    estPenalty = 0,
    saving = false,
    onDiscard,
    onSaveClick,
  }
) {
  if (!barEl) return;
  if (justSaved) {
    barEl.classList.remove("hidden", "is-incomplete");
    barEl.classList.add("is-saved");
    clear(barEl);
    const inner = el("div", "f-savebar-inner f-savebar-saved-inner");
    const left = el("div", "f-savebar-info");
    left.appendChild(el("span", "f-savebar-dot is-green"));
    left.appendChild(el("div", "f-savebar-title", "Sestava uložena!"));
    inner.appendChild(left);
    const okPill = el("span", "f-btn f-btn-save-green f-savebar-done-pill", "ULOŽENO ✓");
    inner.appendChild(okPill);
    barEl.appendChild(inner);
    return;
  }

  // Hide completely when clean/saved so zero screen height is wasted on phones!
  if (!visible || isSavedClean) {
    barEl.classList.add("hidden");
    barEl.classList.remove("is-incomplete", "is-saved");
    clear(barEl);
    return;
  }

  barEl.classList.remove("hidden", "is-saved");
  const isIncomplete = filledCount < 5 || !rosterValid;
  barEl.classList.toggle("is-incomplete", isIncomplete);
  clear(barEl);

  const inner = el("div", "f-savebar-inner");

  const left = el("div", "f-savebar-info");
  left.appendChild(
    el(
      "span",
      `f-savebar-dot${isIncomplete ? " is-muted" : paidSwaps > 0 ? " is-warn" : " is-green"}`
    )
  );

  const summary = el("div", "f-savebar-copy");
  let titleText = isDraftOnly
    ? "Návrh připraven (zatím bez turnaje)"
    : pickemsChanged && !rosterChanged
      ? "Neuložená Tipovačka"
      : pickemsChanged && rosterChanged
        ? "Neuložený tým a Tipovačka"
        : "Neuložené změny";
  if (filledCount < 5) {
    const need = 5 - filledCount;
    titleText = `Přidej ještě ${need} (${filledCount}/5)`;
  } else if (!rosterValid && rosterError) {
    titleText = rosterError;
  } else if (paidSwaps > 0) {
    titleText = `${transferCount} ${plural(transferCount, "přestup", "přestupy", "přestupů")} · penalizace −${formatFantasyPoints(estPenalty)} b.`;
  } else if (transferCount > 0) {
    const leftAfter = Math.max(0, freeTransfers - transferCount);
    titleText = `${transferCount} ${plural(transferCount, "přestup zdarma", "přestupy zdarma", "přestupů zdarma")} (zbývá ${leftAfter})`;
  }
  summary.appendChild(el("div", "f-savebar-title", titleText));
  left.appendChild(summary);
  inner.appendChild(left);

  const actions = el("div", "f-savebar-actions");
  if (onDiscard) {
    const discardBtn = el("button", "f-btn f-btn-ghost f-savebar-discard", "Zahodit");
    discardBtn.type = "button";
    discardBtn.disabled = saving;
    discardBtn.addEventListener("click", () => onDiscard());
    actions.appendChild(discardBtn);
  }

  const saveLabel = saving ? "UKLÁDÁM…" : isDraftOnly ? "ULOŽIT NÁVRH" : "ULOŽIT";
  const saveBtn = el("button", "f-btn f-btn-save-green", saveLabel);
  saveBtn.type = "button";
  saveBtn.disabled = saving || !rosterValid;
  saveBtn.addEventListener("click", () => onSaveClick && onSaveClick());
  actions.appendChild(saveBtn);

  inner.appendChild(actions);
  barEl.appendChild(inner);
}

/**
 * Thumb-Zone Mobile Bottom Action Sheet for tapped occupied shields (<= 640px).
 * Supports both Draft/Edit actions (open) and Matchday Score Breakdown (evaluated).
 */
export function renderMobileSlotActionSheet(
  sheetEl,
  backdropEl,
  {
    isOpen = false,
    slot = null, // { group, idx, isCaptain }
    debater = null,
    receiptItem = null,
    isEvaluated = false,
    onClose,
    onSwap,
    onMakeCaptain,
    onPromoteSub,
    onRemove,
  }
) {
  if (!sheetEl) return;
  if (!isOpen || !slot || !debater) {
    sheetEl.classList.add("hidden");
    sheetEl.classList.remove("is-open");
    if (backdropEl) backdropEl.classList.add("hidden");
    clear(sheetEl);
    return;
  }

  sheetEl.classList.remove("hidden");
  sheetEl.classList.add("is-open");
  if (backdropEl) backdropEl.classList.remove("hidden");
  clear(sheetEl);

  const handle = el("div", "f-sheet-handle");
  handle.setAttribute("aria-hidden", "true");
  sheetEl.appendChild(handle);
  attachSheetSwipeDismiss(sheetEl, { onDismiss: () => onClose && onClose() });

  const head = el("div", "f-slot-sheet-head");
  const headLeft = el("div", "f-slot-sheet-identity");
  headLeft.appendChild(
    renderShieldToken(debater, { size: "sm", isCaptain: Boolean(slot.isCaptain), interactive: false })
  );

  const meta = el("div", "f-slot-sheet-meta");
  const roleLabel =
    slot.group === "starter"
      ? slot.isCaptain
        ? "KAPITÁN · 2×"
        : "STARTER"
      : slot.idx === 0
        ? "1. NÁHRADNÍK"
        : "2. NÁHRADNÍK";
  meta.appendChild(el("div", `f-eyebrow mono${slot.isCaptain ? " is-lime" : ""}`, roleLabel));
  meta.appendChild(el("div", "f-slot-sheet-name", debater.display_name));

  const statRow = el("div", "f-slot-sheet-stats mono");
  statRow.appendChild(el("span", "", `${debater._price.toFixed(1)}M`));
  const formBadge = formatFormBadge(computeRecentForm(debater));
  if (formBadge) {
    statRow.appendChild(el("span", "f-dot-sep", "·"));
    const fb = el("span", formBadge.tone, `${formBadge.glyph} ${formBadge.label}`);
    fb.title = formBadge.detail;
    statRow.appendChild(fb);
  }
  if (Math.floor(Number((debater && debater.wsdc_count) || 0)) >= 1) {
    statRow.appendChild(el("span", "f-dot-sep", "·"));
    statRow.appendChild(el("span", "is-warn", "WSDC ★"));
  } else if (Math.floor(Number((debater && debater.pending_wsdc_count) || 0)) >= 1) {
    statRow.appendChild(el("span", "f-dot-sep", "·"));
    statRow.appendChild(el("span", "is-warn", "WSDC ☆"));
  } else if (
    Math.floor(Number((debater && debater.eurosdc_count) || 0)) === 0 &&
    Math.floor(Number((debater && debater.pending_eurosdc_count) || 0)) >= 1
  ) {
    statRow.appendChild(el("span", "f-dot-sep", "·"));
    statRow.appendChild(el("span", "", "EuroSDC ☆"));
  }
  meta.appendChild(statRow);
  headLeft.appendChild(meta);
  head.appendChild(headLeft);

  const headRight = el("div", "f-slot-sheet-head-actions");
  const profileLink = el("a", "f-mini-btn f-stats-link-btn");
  profileLink.href = `./index.html#debater=${encodeURIComponent(debater.id)}`;
  profileLink.target = "_blank";
  profileLink.rel = "noopener noreferrer";
  profileLink.title = `Zobrazit ${debater.display_name} v Analytics`;
  profileLink.appendChild(el("span", "", "Statistiky"));
  profileLink.appendChild(svgIcon("external", 12));
  headRight.appendChild(profileLink);

  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Zavřít");
  closeBtn.appendChild(svgIcon("close", 16));
  closeBtn.addEventListener("click", () => onClose && onClose());
  headRight.appendChild(closeBtn);
  head.appendChild(headRight);
  sheetEl.appendChild(head);

  if (isEvaluated && receiptItem) {
    const bdWrap = el("div", "f-slot-sheet-breakdown");
    if (receiptItem.kind !== "starter") {
      bdWrap.appendChild(
        el(
          "div",
          "f-empty",
          receiptItem.status === "dnp" ? "Nedorazil/a na tento turnaj." : "Zůstal/a na lavičce."
        )
      );
    } else if (receiptItem.did_play === false) {
      bdWrap.appendChild(el("div", "f-empty", "Neúčast (0 odehraných kol)."));
    } else {
      const pills = el("div", "f-sc-pills");
      if (Number(receiptItem.attendance) > 0) {
        pills.appendChild(el("span", "f-pts-pill tone-neutral mono", `+${receiptItem.attendance} Účast`));
      }
      if (Number(receiptItem.speaker_perf) > 0) {
        pills.appendChild(
          el(
            "span",
            `f-pts-pill tone-${Number(receiptItem.speaker_perf) >= 3 ? "lime" : "blue"} mono`,
            speakerTierLabel(receiptItem.speaker_perf)
          )
        );
      }
      if (Number(receiptItem.round_wins) > 0) {
        pills.appendChild(el("span", "f-pts-pill tone-neutral mono", `+${receiptItem.round_wins} Výhry`));
      }
      if (Number(receiptItem.tryouts_bonus) > 0) {
        pills.appendChild(el("span", "f-pts-pill tone-lime mono", `+${receiptItem.tryouts_bonus} Tryouts`));
      }
      bdWrap.appendChild(pills);

      const totalRow = el("div", "f-slot-sheet-total mono");
      totalRow.appendChild(
        el(
          "span",
          "",
          slot.isCaptain && Number(receiptItem.base_points) > 0
            ? `Kapitán 2× (${receiptItem.base_points} × ${receiptItem.multiplier || 2})`
            : "Body z kola"
        )
      );
      totalRow.appendChild(
        el("strong", "is-lime", `+${formatFantasyPoints(receiptItem.final_points)} b.`)
      );
      bdWrap.appendChild(totalRow);

      if (typeof receiptItem.tournament_z === "number" && Number.isFinite(receiptItem.tournament_z)) {
        const mathDetails = el("details", "f-math-details");
        mathDetails.appendChild(el("summary", "f-math-summary mono", "Zobrazit řečnické skóre"));
        mathDetails.appendChild(
          el(
            "p",
            "f-math-body mono",
            `Řečnické skóre na turnaji: ${receiptItem.tournament_z >= 0 ? "+" : ""}${receiptItem.tournament_z.toFixed(2)}σ oproti průměru turnaje.`
          )
        );
        bdWrap.appendChild(mathDetails);
      }
    }
    sheetEl.appendChild(bdWrap);
    return;
  }

  const actions = el("div", "f-slot-sheet-actions");

  const addAction = (label, sublabel, iconName, cls, onClick, { disabled = false } = {}) => {
    const btn = el("button", `f-slot-sheet-btn ${cls}`);
    btn.type = "button";
    btn.disabled = disabled;
    const ico = el("span", "f-slot-sheet-btn-ico");
    ico.appendChild(svgIcon(iconName, 17));
    btn.appendChild(ico);
    const copy = el("span", "f-slot-sheet-btn-copy");
    copy.appendChild(el("strong", "", label));
    if (sublabel) copy.appendChild(el("span", "", sublabel));
    btn.appendChild(copy);
    btn.addEventListener("click", () => {
      if (!disabled && onClick) onClick();
    });
    actions.appendChild(btn);
  };

  addAction(
    "Vyměnit",
    "",
    "swap",
    "is-swap",
    () => onSwap && onSwap(slot)
  );

  if (slot.group === "starter" && !slot.isCaptain && onMakeCaptain) {
    const starred = hasGoldStar(debater);
    addAction(
      starred ? "Nemůže být Kapitán" : "Zvolit Kapitána (2×)",
      starred ? "Debatér se zlatou hvězdou WSDC" : "",
      "crown",
      "is-captain",
      () => onMakeCaptain && onMakeCaptain(debater.id),
      { disabled: starred }
    );
  } else if (slot.group === "sub" && onPromoteSub) {
    addAction(
      "Poslat do základu",
      "",
      "arrowUp",
      "is-promote",
      () => onPromoteSub && onPromoteSub(slot.idx)
    );
  }

  addAction(
    `Odebrat (+${debater._price.toFixed(1)}M)`,
    "",
    "close",
    "is-remove",
    () => onRemove && onRemove(slot.group, slot.idx)
  );

  sheetEl.appendChild(actions);
}
