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
} from "./pricing.js";
import {
  buildInviteLink,
  clear,
  copyTextWithFallback,
  el,
  formatCountdown,
  formatShortDate,
  friendlyEventLabel,
  friendlyEventWeight,
  friendlySplitLabel,
  parseEventLockDate,
  parseEventUnlockDate,
  renderShieldSocketCavity,
  renderShieldToken,
  svgIcon,
} from "./ui_dom.js";
import {
  animateNumber,
  attachSheetSwipeDismiss,
  attachShieldDrag,
  attachShieldHoverTilt,
  sfx,
} from "./ui_motion.js";

let prevRemainingBudget = null;

export function resolveFormationOrder(starters, captainId) {
  const capIdx = captainId ? starters.indexOf(captainId) : -1;
  const topIdx = capIdx >= 0 ? capIdx : 0;
  const flankIndices = [0, 1, 2].filter((i) => i !== topIdx);
  return { topIdx, flankIndices };
}

/**
 * Loudly proclaims the current tournament + active split (auto-controlled via GitHub Actions).
 * Single-league badge on the right (no multi-league swapper).
 */
export function renderCurrentTournamentBanner(
  mountEl,
  {
    splitId = "winter",
    event = null,
    events = [],
    selectedEventId = null,
    locked = false,
    league = undefined, // undefined hides league pill (Test Mode); null = not enrolled yet; obj = enrolled 1 league
    onSelectEvent,
    onManageLeague,
  }
) {
  if (!mountEl) return;
  clear(mountEl);

  const banner = el(
    "section",
    `f-event-hero tone-${!event ? "neutral" : locked ? "locked" : "open"}`
  );

  const left = el("div", "f-event-hero-main");
  const badges = el("div", "f-event-hero-badges");
  badges.appendChild(el("span", "f-tag-pill tone-blue mono", friendlySplitLabel(splitId).toUpperCase()));
  if (event) {
    badges.appendChild(
      el("span", "f-tag-pill tone-neutral mono", `${event.format || "KP"} · ${friendlyEventWeight(event)}`)
    );
    const lockDt = parseEventLockDate(event);
    const isUrgent = Boolean(!locked && lockDt && lockDt.getTime() - Date.now() > 0 && lockDt.getTime() - Date.now() <= 24 * 3600 * 1000);
    const cdPill = el(
      "span",
      `f-countdown-pill mono${locked ? " is-locked" : isUrgent ? " is-urgent" : ""}`,
      locked ? "LOCKED" : lockDt ? `Locks in ${formatCountdown(lockDt)}` : "OPEN · DATE TBA"
    );
    cdPill.dataset.lockCountdown = lockDt ? String(lockDt.getTime()) : "";
    badges.appendChild(cdPill);
  } else {
    badges.appendChild(el("span", "f-tag-pill tone-neutral mono", "SCHEDULE TBA"));
  }
  left.appendChild(badges);

  const titleRow = el("div", "f-event-hero-title-row");
  titleRow.appendChild(
    el(
      "h1",
      "f-event-hero-title",
      event ? friendlyEventLabel(event) : "Next Tournament Coming Soon"
    )
  );
  if (Array.isArray(events) && events.length >= 2 && onSelectEvent) {
    const evSel = el("select", "f-select f-hero-ev-select");
    evSel.setAttribute("aria-label", "Switch tournament");
    events.forEach((evItem) => {
      const ldt = parseEventLockDate(evItem);
      const isLck = ldt ? Date.now() >= ldt.getTime() : false;
      const opt = el(
        "option",
        "",
        `${friendlyEventLabel(evItem)} (${isLck ? "Locked" : "Open"})`
      );
      opt.value = evItem.event_id;
      evSel.appendChild(opt);
    });
    evSel.value = selectedEventId || (event && event.event_id) || "";
    evSel.addEventListener("change", (e) => {
      sfx.pick();
      onSelectEvent(e.target.value);
    });
    titleRow.appendChild(evSel);
  }
  left.appendChild(titleRow);

  const lockDt = event ? parseEventLockDate(event) : null;
  const unlockDt = event ? parseEventUnlockDate(event) : null;
  left.appendChild(
    el(
      "p",
      "f-event-hero-sub mono",
      !event
        ? "Draft your 5-debater squad now — confirm entry once the next tournament is announced."
        : locked
          ? unlockDt && Date.now() < unlockDt.getTime()
            ? `Locked for tournament weekend · Unlocks ${formatShortDate(unlockDt)}`
            : `Lineup frozen (${formatShortDate(lockDt)})`
          : lockDt
            ? `Open · Locks ${formatShortDate(lockDt)}`
            : "Open · Free reshuffles until lock"
    )
  );
  banner.appendChild(left);

  if (league !== undefined) {
    const right = el("div", "f-event-hero-league");
    if (league) {
      const chip = el("div", "f-single-league-chip");
      const info = el("div", "f-single-league-info");
      info.appendChild(el("span", "f-ctx-lbl mono", "YOUR LEAGUE"));
      info.appendChild(el("strong", "f-single-league-name", league.name));
      chip.appendChild(info);

      const copyBtn = el("button", "f-code-pill mono");
      copyBtn.type = "button";
      copyBtn.title = "Copy shareable invite link";
      copyBtn.appendChild(svgIcon("copy", 12));
      const codeTxt = el("span", "", league.invite_code);
      copyBtn.appendChild(codeTxt);
      copyBtn.addEventListener("click", async () => {
        if (await copyTextWithFallback(buildInviteLink(league.invite_code))) {
          sfx.pick();
          codeTxt.textContent = "Link Copied!";
          window.setTimeout(() => {
            codeTxt.textContent = league.invite_code;
          }, 1400);
        }
      });
      chip.appendChild(copyBtn);
      right.appendChild(chip);
    } else if (onManageLeague) {
      const joinBtn = el("button", "f-btn f-btn-secondary", "Join or Create League");
      joinBtn.type = "button";
      joinBtn.addEventListener("click", () => onManageLeague());
      right.appendChild(joinBtn);
    }
    banner.appendChild(right);
  }

  mountEl.appendChild(banner);
}

/**
 * Renders the My Squad view:
 * - 3-Wide Budget Remaining tile (draining bar) + 1-Wide Free Transfers tile
 * - Minimalist 5-Socket Formation Pitch (shield + name only; drag to Left edge = SWAP, Right edge = SELL)
 */
export function renderPitchView(
  mountEl,
  {
    locked = false,
    starters = [null, null, null],
    subs = [null, null],
    captainId = null,
    debatersById,
    freeTransfers = 1,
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

  // 1. Telemetry Strip: 3-Wide Draining Budget Remaining + 1-Wide Free Transfers
  const kpiStrip = el("div", "f-telemetry-strip-v2");

  const budgetKpi = el("div", "f-tel-card f-tel-budget-wide");
  const budgetTop = el("div", "f-tel-top");
  budgetTop.appendChild(el("span", "f-tel-lbl", "Budget Remaining"));

  const rightMeta = el("span", "f-tel-sub mono");
  const avgTxt =
    emptyCount > 0 && check.remainingBudget > 0
      ? ` · ~${(check.remainingBudget / emptyCount).toFixed(1)}M avg/slot`
      : "";
  rightMeta.textContent = `${check.totalCost.toFixed(1)}M spent of 100.0M${avgTxt}`;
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

  const ftKpi = el("div", "f-tel-card f-tel-ft");
  ftKpi.appendChild(el("span", "f-tel-lbl", "Free Transfers"));
  ftKpi.appendChild(el("div", "f-tel-val mono", `${freeTransfers} banked`));
  ftKpi.appendChild(el("span", "f-tel-foot", "Extra swaps −8 pts"));
  kpiStrip.appendChild(ftKpi);

  mountEl.appendChild(kpiStrip);

  // 2. Minimalist 5-Socket Formation Pitch Board
  const pitchBoard = el("section", "f-pitch-board");

  const pitchHeader = el("div", "f-pitch-head");
  const pitchTitleWrap = el("div");
  pitchTitleWrap.appendChild(el("h2", "f-pitch-title", "Starting Lineup"));
  pitchTitleWrap.appendChild(
    el(
      "p",
      "f-pitch-hint",
      locked
        ? "Lineup frozen until tournament ends."
        : enableDrag
          ? "Click any shield for Swap / Remove / Captain · Drag to reorder or edge-remove"
          : "Tap any shield for Swap, Remove, Captain, or Move to Starter"
    )
  );
  pitchHeader.appendChild(pitchTitleWrap);

  const headActions = el("div", "f-pitch-head-actions");
  if (filledIds.length === 5 && onShareSquad) {
    const shareBtn = el("button", "f-mini-btn f-share-pill-btn");
    shareBtn.type = "button";
    shareBtn.title = "Export crisp 4:5 Squad Card PNG for WhatsApp / Instagram";
    shareBtn.appendChild(svgIcon("share", 13));
    shareBtn.appendChild(el("span", "", "Share"));
    shareBtn.addEventListener("click", () => {
      sfx.pick();
      onShareSquad();
    });
    headActions.appendChild(shareBtn);
  }
  if (showOpenMarketBtn && !locked) {
    const mktBtn = el("button", "f-btn f-btn-secondary f-pitch-mkt-btn");
    mktBtn.type = "button";
    mktBtn.appendChild(svgIcon("search", 14));
    mktBtn.appendChild(el("span", "", "Market"));
    mktBtn.addEventListener("click", () => onOpenMarket && onOpenMarket());
    headActions.appendChild(mktBtn);
  }
  if (headActions.childElementCount > 0) pitchHeader.appendChild(headActions);
  pitchBoard.appendChild(pitchHeader);

  const buildSocketCard = ({ group, idx, debId, isCaptainSlot = false }) => {
    const deb = debId ? debatersById.get(debId) : null;
    const isTargeted =
      activeTargetSlot && activeTargetSlot.group === group && activeTargetSlot.idx === idx;
    const hasActionRail =
      Boolean(deb) &&
      !locked &&
      !useMobileSlotSheet &&
      activeActionSlot &&
      activeActionSlot.group === group &&
      activeActionSlot.idx === idx;
    const roleName =
      group === "starter"
        ? isCaptainSlot
          ? "CAPTAIN · 2×"
          : "STARTER"
        : idx === 0
          ? "1ST SUB"
          : "2ND SUB";

    const card = el(
      "div",
      `f-socket-card role-${isCaptainSlot ? "captain" : group}${deb ? " is-occupied" : " is-empty"}${isTargeted ? " is-targeted" : ""}${hasActionRail ? " has-action-rail" : ""}`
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

    const topBar = el("div", "f-socket-top");
    const rolePill = el("span", `f-role-pill mono${isCaptainSlot ? " is-captain" : ""}`);
    if (isCaptainSlot) {
      const crownBadge = el("span", "f-captain-crown-badge");
      crownBadge.appendChild(svgIcon("crown", 12));
      rolePill.appendChild(crownBadge);
    }
    rolePill.appendChild(el("span", "", roleName));
    topBar.appendChild(rolePill);

    if (deb) {
      topBar.appendChild(el("span", "f-socket-price mono", `${deb._price.toFixed(1)}M`));
    } else if (emptyCount > 0 && check.remainingBudget > 0) {
      topBar.appendChild(
        el("span", "f-socket-budget-cue mono", `~${(check.remainingBudget / emptyCount).toFixed(1)}M`)
      );
    }
    card.appendChild(topBar);

    const well = el("div", `f-shield-well${isCaptainSlot ? " is-featured" : ""}`);
    well.appendChild(el("div", "f-socket-ripple"));
    well.appendChild(renderShieldSocketCavity({ role: group, isCaptain: isCaptainSlot }));

    if (deb) {
      const canDragHere = !locked && enableDrag;
      const token = renderShieldToken(deb, {
        size: isCaptainSlot ? "lg" : "md",
        isCaptain: isCaptainSlot,
        interactive: canDragHere,
      });
      if (canDragHere) {
        attachShieldHoverTilt(token);
        attachShieldDrag(token, {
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
          disabled: locked,
        });
      }
      well.appendChild(token);
    }
    card.appendChild(well);

    // Left-side pop-out action rail when an occupied roster shield is clicked
    // Captain: 2 buttons (Swap, Remove)
    // Starter: 3 buttons (Swap, Remove, Make Captain)
    // Bench Sub: 3 buttons (Swap, Remove, Move to Starter)
    if (hasActionRail && deb) {
      const rail = el("div", "f-slot-action-rail");
      rail.setAttribute("role", "menu");
      rail.setAttribute("aria-label", `Actions for ${deb.display_name}`);

      const addRailBtn = (label, iconName, cls, onClick, { disabled = false, title = "" } = {}) => {
        const b = el("button", `f-rail-btn ${cls}`);
        b.type = "button";
        b.disabled = disabled;
        if (title) b.title = title;
        b.appendChild(svgIcon(iconName, 13));
        b.appendChild(el("span", "", label));
        b.addEventListener("click", (ev) => {
          ev.stopPropagation();
          if (!disabled && onClick) onClick();
        });
        rail.appendChild(b);
      };

      addRailBtn("Swap", "swap", "is-swap", () => {
        sfx.pick();
        if (onSelectSlot) onSelectSlot({ group, idx, isCaptain: isCaptainSlot });
      });

      addRailBtn("Remove", "close", "is-remove", () => {
        if (onRemoveSlot) onRemoveSlot(group, idx);
      });

      if (!isCaptainSlot && group === "starter") {
        const starred = hasGoldStar(deb);
        const starGlyph = Math.floor(Number(deb.wsdc_count || 0)) >= 1 ? "WSDC ★" : "WSDC ☆";
        addRailBtn(
          starred ? starGlyph : "Captain",
          "crown",
          "is-captain",
          () => {
            if (onMakeCaptain) onMakeCaptain(deb.id);
          },
          {
            disabled: starred,
            title: starred ? "WSDC-starred debaters cannot be Captain" : "Make 2× Captain",
          }
        );
      } else if (group === "sub") {
        addRailBtn("To Starter", "arrowUp", "is-promote", () => {
          if (onPromoteSub) onPromoteSub(idx);
        });
      }

      card.appendChild(rail);
    }

    if (!deb) {
      const emptyInfo = el("div", "f-socket-empty-copy");
      emptyInfo.appendChild(
        el(
          "div",
          "f-socket-empty-title",
          isCaptainSlot
            ? "Draft Captain"
            : group === "starter"
              ? "Draft Starter"
              : `Draft ${idx === 0 ? "1st" : "2nd"} Sub`
        )
      );
      if (isCaptainSlot && !locked) {
        emptyInfo.appendChild(el("div", "f-socket-empty-sub", "Non-WSDC-starred only"));
      }
      card.appendChild(emptyInfo);

      if (!locked) {
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        const triggerPick = () => {
          sfx.pick();
          if (onSelectSlot) onSelectSlot({ group, idx, isCaptain: isCaptainSlot });
        };
        card.addEventListener("click", triggerPick);
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            triggerPick();
          }
        });
      }
    } else {
      card.appendChild(el("div", "f-socket-name", deb.display_name));

      if (!locked) {
        card.classList.add("is-clickable");
        card.setAttribute("role", "button");
        card.tabIndex = 0;
        card.title = enableDrag ? "Click for actions · Drag to reorder" : "Tap for Swap, Remove, or role change";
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
        card.addEventListener("click", triggerActions);
        card.addEventListener("keydown", (ev) => {
          if (ev.key === "Enter" || ev.key === " ") {
            ev.preventDefault();
            triggerActions(ev);
          }
        });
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
  benchLeft.appendChild(el("h3", "f-bench-title mono", "BENCH · ORDERED AUTO-SUBS"));
  benchLeft.appendChild(
    el("p", "f-bench-sub", "Steps in automatically (1st → 2nd) if a starter misses the tournament.")
  );
  benchHead.appendChild(benchLeft);

  if (!locked) {
    const reorderBtn = el("button", "f-mini-btn");
    reorderBtn.type = "button";
    reorderBtn.disabled = !subs[0] && !subs[1];
    reorderBtn.appendChild(svgIcon("swap", 12));
    reorderBtn.appendChild(el("span", "", "1st ↔ 2nd"));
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

  if (check.errors.length > 0 && filledIds.length === 5) {
    const warn = el("div", "f-inline-alert is-error", check.errors[0]);
    pitchBoard.appendChild(warn);
  }

  mountEl.appendChild(pitchBoard);
}

/**
 * Big Green SAVE Bottom Banner (pops up once all 5 debaters are drafted or edits are unsaved).
 * Clearly confirms the 1 Free Transfer per split rule (extra transfers cost -8 pts or are earned via Pick'ems).
 */
export function renderStickySaveBar(
  barEl,
  {
    visible = false,
    rosterValid = false,
    rosterError = "",
    filledCount = 5,
    isSavedClean = false,
    isDraftOnly = false,
    transferCount = 0,
    paidSwaps = 0,
    estPenalty = 0,
    saving = false,
    onDiscard,
    onSaveClick,
  }
) {
  if (!barEl) return;
  // Hide completely when clean/saved so zero screen height is wasted on phones!
  if (!visible || isSavedClean) {
    barEl.classList.add("hidden");
    barEl.classList.remove("is-incomplete", "is-saved");
    clear(barEl);
    return;
  }

  barEl.classList.remove("hidden");
  const isIncomplete = filledCount < 5 || !rosterValid;
  barEl.classList.toggle("is-incomplete", isIncomplete);
  barEl.classList.remove("is-saved");
  clear(barEl);

  const inner = el("div", "f-savebar-inner");

  const left = el("div", "f-savebar-info");
  left.appendChild(
    el("span", `f-savebar-dot${isIncomplete ? " is-muted" : " is-green"}`)
  );

  const summary = el("div", "f-savebar-copy");
  let titleText = isDraftOnly ? "Draft ready (not entered yet)" : "Unsaved lineup changes";
  if (filledCount < 5) {
    const need = 5 - filledCount;
    titleText = `Draft ${need} more (${filledCount}/5)`;
  } else if (!rosterValid && rosterError) {
    titleText = rosterError;
  } else if (paidSwaps > 0) {
    titleText = `${transferCount} swaps (−${estPenalty} pts)`;
  }
  summary.appendChild(el("div", "f-savebar-title", titleText));
  left.appendChild(summary);
  inner.appendChild(left);

  const actions = el("div", "f-savebar-actions");
  if (onDiscard) {
    const discardBtn = el("button", "f-btn f-btn-ghost f-savebar-discard", "Discard");
    discardBtn.type = "button";
    discardBtn.disabled = saving;
    discardBtn.addEventListener("click", () => onDiscard());
    actions.appendChild(discardBtn);
  }

  const saveLabel = saving ? "SAVING…" : isDraftOnly ? "SAVE DRAFT" : "SAVE";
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
 * Replaces the narrow side-rail on phones with spacious 48px thumb buttons + debater quick stats.
 */
export function renderMobileSlotActionSheet(
  sheetEl,
  backdropEl,
  {
    isOpen = false,
    slot = null, // { group, idx, isCaptain }
    debater = null,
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
        ? "CAPTAIN · 2×"
        : "STARTER"
      : slot.idx === 0
        ? "1ST SUB"
        : "2ND SUB";
  meta.appendChild(el("div", `f-eyebrow mono${slot.isCaptain ? " is-lime" : ""}`, roleLabel));
  meta.appendChild(el("div", "f-slot-sheet-name", debater.display_name));

  const statRow = el("div", "f-slot-sheet-stats mono");
  statRow.appendChild(el("span", "", `${debater._price.toFixed(1)}M`));
  const form = computeRecentForm(debater);
  if (form !== null) {
    statRow.appendChild(el("span", "f-dot-sep", "·"));
    statRow.appendChild(el("span", form >= 0.75 ? "is-hot" : "", `Form ${form >= 0 ? "+" : ""}${form.toFixed(2)}σ`));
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
  const profileLink = el("a", "f-icon-btn");
  profileLink.href = `./index.html#debater=${encodeURIComponent(debater.id)}`;
  profileLink.target = "_blank";
  profileLink.rel = "noopener noreferrer";
  profileLink.title = `View ${debater.display_name} in Analytics`;
  profileLink.setAttribute("aria-label", `View ${debater.display_name} in Analytics`);
  profileLink.appendChild(svgIcon("external", 15));
  headRight.appendChild(profileLink);

  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.appendChild(svgIcon("close", 16));
  closeBtn.addEventListener("click", () => onClose && onClose());
  headRight.appendChild(closeBtn);
  head.appendChild(headRight);
  sheetEl.appendChild(head);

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
    "Swap from Market",
    "Browse active debaters that fit your budget",
    "swap",
    "is-swap",
    () => onSwap && onSwap(slot)
  );

  if (slot.group === "starter" && !slot.isCaptain) {
    const starred = hasGoldStar(debater);
    const starGlyph = Math.floor(Number((debater && debater.wsdc_count) || 0)) >= 1 ? "WSDC ★" : "WSDC ☆";
    addAction(
      starred ? `${starGlyph} Cannot Captain` : "Make 2× Captain",
      starred ? "Only non-WSDC-starred debaters can wear the armband" : "Doubles all points for this debater",
      "crown",
      "is-captain",
      () => onMakeCaptain && onMakeCaptain(debater.id),
      { disabled: starred }
    );
  } else if (slot.group === "sub") {
    addAction(
      "Move to Starting Lineup",
      "Swaps directly into an active starter slot (free)",
      "arrowUp",
      "is-promote",
      () => onPromoteSub && onPromoteSub(slot.idx)
    );
  }

  addAction(
    "Remove from Squad",
    `Refunds ${debater._price.toFixed(1)}M to your budget`,
    "close",
    "is-remove",
    () => onRemove && onRemove(slot.group, slot.idx)
  );

  sheetEl.appendChild(actions);
}
