/**
 * Clean Side-by-Side Desktop Market Dock & Mobile Slide-Up Sheet.
 * Strictly excludes ALL legacy debaters (exact Analytics 365-day KP/WSDC rule) and
 * filters out WSDC-starred debaters when drafting Captain.
 * Streamlined controls: Search + Sort dropdown + Affordable-only ticker only.
 *
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { DEFAULT_BUDGET, computeRecentForm, hasGoldStar, normalizeSearch } from "./pricing.js?v=13";
import {
  avgBudgetPerSlot,
  clear,
  el,
  formatFormBadge,
  plural,
  renderShieldToken,
  svgIcon,
} from "./ui_dom.js?v=14";
import { attachSheetSwipeDismiss, attachShieldDrag, sfx } from "./ui_motion.js?v=16";

export function renderMarketPanel(
  mountEl,
  {
    debaters = [],
    debatersById,
    starters = [null, null, null],
    subs = [null, null],
    locked = false,
    targetSlot = null,
    isTargetingCaptain = false,
    captainPickMode = false,
    inTourDraftStep = false,
    maxSpendForPick = null,
    filters = { query: "", affordableOnly: false, fitAvgOnly: false, sort: "price_desc" },
    isSheetMode = false,
    isSheetOpen = false,
    dragScopeRoot = null,
    onFilterChange,
    onPickDebater,
    onClearTargetSlot,
    onCloseSheet,
    onDropOnSocket,
    onCanDropOnSocket,
    onRejectDrag,
  }
) {
  if (!mountEl) return;

  const rosterIds = [...starters, ...subs].filter(Boolean);
  const inRoster = new Set(rosterIds);
  const totalCost = rosterIds.reduce((sum, id) => {
    const d = debatersById.get(id);
    return sum + (d ? d._price : 0);
  }, 0);
  const remaining = Math.round((DEFAULT_BUDGET - totalCost) * 10) / 10;
  const emptyCount = 5 - rosterIds.length;

  let replacingDeb = null;
  if (targetSlot) {
    const existingId = targetSlot.group === "starter" ? starters[targetSlot.idx] : subs[targetSlot.idx];
    replacingDeb = existingId ? debatersById.get(existingId) : null;
  }
  const rawAvailableForPick =
    Math.round((remaining + (replacingDeb ? replacingDeb._price : 0)) * 10) / 10;
  const availableForPick =
    typeof maxSpendForPick === "number" && Number.isFinite(maxSpendForPick)
      ? Math.max(0, Math.round(maxSpendForPick * 10) / 10)
      : rawAvailableForPick;

  const squadFullNoTarget = emptyCount === 0 && !replacingDeb;

  const effectiveCaptainDim = Boolean(captainPickMode || isTargetingCaptain);

  let contextTitle = "Burza debatérů";
  let coachText = "";
  if (replacingDeb) {
    contextTitle = isTargetingCaptain
      ? `Vyměnit Kapitána (${replacingDeb.display_name})`
      : `Vyměnit: ${replacingDeb.display_name}`;
    coachText = `K dispozici ${availableForPick.toFixed(1)}M`;
  } else if (targetSlot) {
    const slotLabel = isTargetingCaptain
      ? "Kapitána (2×)"
      : targetSlot.group === "starter"
        ? "Startera"
        : `${targetSlot.idx === 0 ? "1." : "2."} náhradníka`;
    contextTitle = `Vybrat ${slotLabel}`;
    coachText = effectiveCaptainDim
      ? "Jen bez WSDC hvězdy"
      : isSheetMode
        ? ""
        : emptyCount > 0
          ? `Zbývá ${emptyCount} ${plural(emptyCount, "volné místo", "volná místa", "volných míst")}`
          : "";
  } else if (effectiveCaptainDim) {
    coachText = "Jen bez WSDC hvězdy";
  } else if (squadFullNoTarget) {
    coachText = "Tým je plný, klikni na hráče pro výměnu";
  } else if (!isSheetMode && emptyCount > 0) {
    coachText = `Zbývá ${emptyCount} ${plural(emptyCount, "volné místo", "volná místa", "volných míst")}`;
  }

  if (isSheetMode) {
    mountEl.classList.toggle("is-sheet-open", Boolean(isSheetOpen));
    if (!isSheetOpen) return;
  }

  mountEl._mktCb = {
    onFilterChange,
    onClearTargetSlot,
    onCloseSheet,
  };

  let listEl = mountEl.querySelector("[data-market-rows]");
  let countEl = mountEl.querySelector("[data-market-count]");
  let coachEl = mountEl.querySelector("[data-market-coach]");
  let titleEl = mountEl.querySelector("[data-market-title]");
  let budgetStripEl = mountEl.querySelector("[data-mkt-budget-strip]");
  let budgetValEl = mountEl.querySelector("[data-mkt-budget-val]");
  let budgetSwapEl = mountEl.querySelector("[data-mkt-budget-swap]");
  let budgetBarEl = mountEl.querySelector("[data-mkt-budget-fill]");
  let clearTargetBtn = mountEl.querySelector("[data-clear-target]");
  let tickerRow = mountEl.querySelector("[data-ticker-row]");
  let affordWrap = mountEl.querySelector("[data-afford-wrap]");
  let affordChk = mountEl.querySelector("[data-afford-chk]");
  let affordLblText = mountEl.querySelector("[data-afford-lbl]");
  let fitAvgWrap = mountEl.querySelector("[data-fit-avg-wrap]");
  let fitAvgChk = mountEl.querySelector("[data-fit-avg-chk]");
  let fitAvgLblText = mountEl.querySelector("[data-fit-avg-lbl]");

  if (!listEl) {
    clear(mountEl);

    const panel = el("div", `f-market-panel${isSheetMode ? " is-sheet" : ""}`);
    if (isSheetMode) {
      const handle = el("div", "f-sheet-handle");
      handle.setAttribute("aria-hidden", "true");
      panel.appendChild(handle);
      attachSheetSwipeDismiss(panel, {
        scrollSelector: "[data-market-rows]",
        onDismiss: () => {
          if (mountEl._mktCb && mountEl._mktCb.onCloseSheet) mountEl._mktCb.onCloseSheet();
        },
      });
    }

    const head = el("div", "f-market-head");
    const headLeft = el("div", "f-market-head-copy");
    titleEl = el("h2", "f-market-title", contextTitle);
    titleEl.dataset.marketTitle = "1";
    headLeft.appendChild(titleEl);
    coachEl = el("div", `f-market-coach mono${isSheetMode ? " is-clamped" : ""}`, coachText);
    coachEl.dataset.marketCoach = "1";
    headLeft.appendChild(coachEl);
    head.appendChild(headLeft);

    const headRight = el("div", "f-market-head-actions");
    clearTargetBtn = el("button", "f-mini-btn hidden", "Zrušit");
    clearTargetBtn.type = "button";
    clearTargetBtn.dataset.clearTarget = "1";
    clearTargetBtn.addEventListener("click", () => {
      if (mountEl._mktCb && mountEl._mktCb.onClearTargetSlot) mountEl._mktCb.onClearTargetSlot();
    });
    headRight.appendChild(clearTargetBtn);

    if (isSheetMode) {
      const closeBtn = el("button", "f-icon-btn");
      closeBtn.type = "button";
      closeBtn.setAttribute("aria-label", "Zavřít burzu");
      closeBtn.appendChild(svgIcon("close", 16));
      closeBtn.addEventListener("click", () => {
        if (mountEl._mktCb && mountEl._mktCb.onCloseSheet) mountEl._mktCb.onCloseSheet();
      });
      headRight.appendChild(closeBtn);
    }
    head.appendChild(headRight);
    panel.appendChild(head);

    // Pinned Live Budget Strip — ONLY inside Mobile bottom sheet (Desktop already shows Budget beside it!)
    budgetStripEl = el("div", `f-mkt-budget-pinned${isSheetMode ? "" : " hidden"}`);
    budgetStripEl.dataset.mktBudgetStrip = "1";
    const budgetRow = el("div", "f-mkt-budget-row");
    const budgetLeft = el("div", "f-mkt-budget-left");
    budgetLeft.appendChild(el("span", "f-mkt-budget-lbl mono", "ZBÝVÁ ROZPOČET"));
    budgetValEl = el("strong", "f-mkt-budget-val mono", `${remaining.toFixed(1)}M`);
    budgetValEl.dataset.mktBudgetVal = "1";
    budgetLeft.appendChild(budgetValEl);
    budgetRow.appendChild(budgetLeft);

    budgetSwapEl = el("span", "f-mkt-budget-swap mono hidden", "");
    budgetSwapEl.dataset.mktBudgetSwap = "1";
    budgetRow.appendChild(budgetSwapEl);
    budgetStripEl.appendChild(budgetRow);

    const track = el("div", "f-budget-track f-mkt-budget-track");
    budgetBarEl = el("div", "f-budget-fill");
    budgetBarEl.dataset.mktBudgetFill = "1";
    track.appendChild(budgetBarEl);
    budgetStripEl.appendChild(track);
    panel.appendChild(budgetStripEl);

    // Streamlined controls: Search + visibly labelled Sort chip + optional Filters toggle on mobile
    const searchRow = el("div", "f-market-search-row");
    const searchWrap = el("div", "f-search-wrap");
    searchWrap.appendChild(svgIcon("search", 14, "f-search-ico"));
    const searchInput = el("input", "f-input f-search-input");
    searchInput.type = "search";
    searchInput.placeholder = "Hledat aktivní debatéry…";
    searchInput.value = filters.query || "";
    searchInput.addEventListener("input", (e) => {
      if (mountEl._mktCb && mountEl._mktCb.onFilterChange) {
        mountEl._mktCb.onFilterChange({ query: e.target.value });
      }
    });
    searchWrap.appendChild(searchInput);
    searchRow.appendChild(searchWrap);

    const sortChip = el("label", "f-sort-chip");
    sortChip.appendChild(el("span", "f-sort-chip-lbl mono", "Řadit"));
    const sortSel = el("select", "f-select f-sort-select");
    sortSel.setAttribute("aria-label", "Seřadit debatéry");
    [
      ["price_desc", "Cena: nejvyšší → nejnižší"],
      ["price_asc", "Cena: nejnižší → nejvyšší"],
      ["ovr_desc", "Hodnocení (OVR)"],
      ["form_desc", "Forma"],
    ].forEach(([val, lbl]) => {
      const opt = el("option", "", lbl);
      opt.value = val;
      sortSel.appendChild(opt);
    });
    sortSel.value = filters.sort || "price_desc";
    sortSel.addEventListener("change", (e) => {
      if (mountEl._mktCb && mountEl._mktCb.onFilterChange) {
        mountEl._mktCb.onFilterChange({ sort: e.target.value });
      }
    });
    sortChip.appendChild(sortSel);
    searchRow.appendChild(sortChip);
    panel.appendChild(searchRow);

    tickerRow = el("div", "f-market-ticker-row");
    tickerRow.dataset.tickerRow = "1";
    const tickerChecks = el("div", "f-market-ticker-checks");

    affordWrap = el("label", "f-afford-ticker mono");
    affordWrap.dataset.affordWrap = "1";
    affordChk = el("input");
    affordChk.type = "checkbox";
    affordChk.dataset.affordChk = "1";
    affordChk.checked = Boolean(filters.affordableOnly);
    affordChk.addEventListener("change", () => {
      sfx.pick();
      if (mountEl._mktCb && mountEl._mktCb.onFilterChange) {
        mountEl._mktCb.onFilterChange({ affordableOnly: affordChk.checked });
      }
    });
    affordWrap.appendChild(affordChk);
    affordLblText = el("span", "", "Dostupní");
    affordLblText.dataset.affordLbl = "1";
    affordWrap.appendChild(affordLblText);
    tickerChecks.appendChild(affordWrap);

    fitAvgWrap = el("label", "f-afford-ticker f-avg-ticker mono hidden");
    fitAvgWrap.dataset.fitAvgWrap = "1";
    fitAvgChk = el("input");
    fitAvgChk.type = "checkbox";
    fitAvgChk.dataset.fitAvgChk = "1";
    fitAvgChk.checked = Boolean(filters.fitAvgOnly);
    fitAvgChk.addEventListener("change", () => {
      sfx.pick();
      if (mountEl._mktCb && mountEl._mktCb.onFilterChange) {
        mountEl._mktCb.onFilterChange({ fitAvgOnly: fitAvgChk.checked });
      }
    });
    fitAvgWrap.appendChild(fitAvgChk);
    fitAvgLblText = el("span", "", "≤ průměr");
    fitAvgLblText.dataset.fitAvgLbl = "1";
    fitAvgWrap.appendChild(fitAvgLblText);
    tickerChecks.appendChild(fitAvgWrap);

    tickerRow.appendChild(tickerChecks);

    countEl = el("span", "f-market-count mono", "");
    countEl.dataset.marketCount = "1";
    tickerRow.appendChild(countEl);
    panel.appendChild(tickerRow);

    listEl = el("div", "f-market-rows");
    listEl.dataset.marketRows = "1";
    panel.appendChild(listEl);

    mountEl.appendChild(panel);
  }

  titleEl.textContent = contextTitle;
  coachEl.textContent = coachText;
  coachEl.classList.toggle("hidden", !coachText || (Boolean(isSheetMode) && !effectiveCaptainDim));
  coachEl.classList.toggle("is-clamped", Boolean(isSheetMode));
  if (budgetStripEl) {
    budgetStripEl.classList.toggle("hidden", !isSheetMode);
  }
  if (budgetValEl) {
    budgetValEl.textContent = `${remaining.toFixed(1)}M`;
    budgetValEl.classList.toggle("is-over", remaining < 0);
    budgetValEl.classList.toggle("is-low", remaining >= 0 && remaining <= 12);
  }
  if (budgetSwapEl) {
    if (replacingDeb) {
      budgetSwapEl.textContent = `Max výměna: ${availableForPick.toFixed(1)}M`;
      budgetSwapEl.classList.remove("hidden");
    } else if (emptyCount > 0) {
      budgetSwapEl.textContent = `${emptyCount} ${plural(emptyCount, "volné", "volná", "volných")} (${totalCost.toFixed(1)}M / 100M)`;
      budgetSwapEl.classList.remove("hidden");
    } else {
      budgetSwapEl.textContent = `Utraceno ${totalCost.toFixed(1)}M / 100M`;
      budgetSwapEl.classList.remove("hidden");
    }
  }
  if (budgetBarEl) {
    const pctLeft = Math.max(0, Math.min(100, (remaining / DEFAULT_BUDGET) * 100));
    budgetBarEl.style.width = remaining < 0 ? "100%" : `${pctLeft.toFixed(1)}%`;
    budgetBarEl.classList.toggle("is-over", remaining < 0);
    budgetBarEl.classList.toggle("is-low", remaining >= 0 && remaining <= 12);
  }
  if (clearTargetBtn) clearTargetBtn.classList.toggle("hidden", !targetSlot || isSheetMode);

  // In tutorial draft steps, force Affordable-only ON and hide the filter row;
  // in normal gameplay, keep both filters directly visible on desktop and mobile.
  const effectiveAffordableOnly = inTourDraftStep
    ? true
    : squadFullNoTarget
      ? false
      : Boolean(filters.affordableOnly);
  if (affordWrap) affordWrap.classList.toggle("hidden", squadFullNoTarget);
  if (affordChk) affordChk.checked = effectiveAffordableOnly;
  if (affordLblText) {
    affordLblText.textContent = `Dostupní (≤ ${Math.max(0, availableForPick).toFixed(1)}M)`;
  }

  const avgPerSlot =
    !replacingDeb && emptyCount >= 1 && remaining > 0 ? avgBudgetPerSlot(remaining, emptyCount) : null;
  const showFitAvg =
    avgPerSlot !== null &&
    (emptyCount >= 2 ? avgPerSlot < availableForPick - 0.05 : Boolean(filters.fitAvgOnly));
  if (fitAvgWrap) fitAvgWrap.classList.toggle("hidden", !showFitAvg);
  if (fitAvgChk) fitAvgChk.checked = Boolean(filters.fitAvgOnly);
  if (fitAvgLblText && avgPerSlot !== null) {
    fitAvgLblText.textContent =
      emptyCount === 1
        ? `≤ ${avgPerSlot.toFixed(1)}M zbývá`
        : `≤ ${avgPerSlot.toFixed(1)}M průměr`;
  }

  if (tickerRow) {
    tickerRow.classList.toggle("hidden", Boolean(inTourDraftStep));
  }

  const q = normalizeSearch(filters.query || "");

  const pool = debaters.filter((d) => {
    if (!d._eligible) return false;
    if (d._isLegacy) return false;
    if (q && !d._search.includes(q)) return false;
    if (effectiveAffordableOnly && d._price > availableForPick + 1e-9) {
      return false;
    }
    if (showFitAvg && filters.fitAvgOnly && d._price > avgPerSlot + 1e-9) {
      return false;
    }
    return true;
  });

  if (filters.sort === "price_asc") {
    pool.sort((a, b) => a._price - b._price || b.overall_rating - a.overall_rating);
  } else if (filters.sort === "ovr_desc") {
    pool.sort((a, b) => b.overall_rating - a.overall_rating || b._price - a._price);
  } else if (filters.sort === "form_desc") {
    pool.sort((a, b) => {
      const fa = computeRecentForm(a);
      const fb = computeRecentForm(b);
      const va = fa === null ? -999 : fa;
      const vb = fb === null ? -999 : fb;
      return vb - va || b.overall_rating - a.overall_rating;
    });
  } else {
    pool.sort((a, b) => b._price - a._price || b.overall_rating - a.overall_rating);
  }

  const eligibleCapCount = pool.filter((d) => !hasGoldStar(d)).length;
  countEl.textContent = effectiveCaptainDim
    ? `${eligibleCapCount} ${plural(eligibleCapCount, "vhodný Kapitán", "vhodní Kapitáni", "vhodných Kapitánů")}`
    : `${pool.length} ${plural(pool.length, "aktivní debatér", "aktivní debatéři", "aktivních debatérů")}`;

  clear(listEl);
  listEl.scrollTop = 0;
  if (pool.length === 0) {
    listEl._mktPager = null;
    const emptyMsg = inTourDraftStep
      ? `Žádný dostupný debatér do ${availableForPick.toFixed(1)}M neodpovídá. Zkus jiné jméno nebo uvolni rozpočet.`
      : "Žádní debatéři neodpovídají. Zkus zrušit hledání nebo filtry ceny.";
    listEl.appendChild(el("div", "f-empty f-market-empty", emptyMsg));
    return;
  }

  const buildRow = (deb) => {
    const alreadyIn = inRoster.has(deb.id);
    const shortfall = Math.round((deb._price - availableForPick) * 10) / 10;
    const isOverBudget = !alreadyIn && shortfall > 0.01;
    const starred = hasGoldStar(deb);
    const blockedByCaptainRule = !alreadyIn && effectiveCaptainDim && starred;
    const canPick =
      !locked &&
      !alreadyIn &&
      !isOverBudget &&
      !blockedByCaptainRule &&
      !(emptyCount === 0 && !replacingDeb);
    const canDrag = !locked && !alreadyIn && !isSheetMode;

    const row = el(
      "div",
      `f-mkt-row${alreadyIn ? " is-in-squad" : ""}${isOverBudget ? " is-unaffordable" : ""}${blockedByCaptainRule ? " is-cap-blocked" : ""}${canPick ? " is-pickable" : ""}${canDrag ? " is-draggable" : ""}`
    );

    if (canDrag) {
      attachShieldDrag(row, {
        debater: deb,
        source: { kind: "market", debaterId: deb.id },
        scopeRoot: dragScopeRoot || document,
        canDropOnSocket: (target) =>
          onCanDropOnSocket ? onCanDropOnSocket({ kind: "market", debaterId: deb.id }, target) : { ok: true },
        onDropOnSocket: (src, target) => onDropOnSocket && onDropOnSocket(src, target),
        onReject: (reason) => onRejectDrag && onRejectDrag(reason),
        disabled: locked,
      });
    }

    if (canPick) {
      row.setAttribute("role", "button");
      row.tabIndex = 0;
      row.title = replacingDeb
        ? `Klikni pro výměnu za ${deb.display_name}, nebo přetáhni na libovolné místo`
        : `Klikni pro přidání ${deb.display_name}, nebo přetáhni na libovolné místo`;
      row.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest("[data-no-drag], a[href]")) return;
        const endedAt = Number(row.dataset.dragEndedAt || 0);
        if (endedAt && Date.now() - endedAt < 250) return;
        if (onPickDebater) onPickDebater(deb.id, targetSlot);
      });
      row.addEventListener("keydown", (ev) => {
        if (ev.key === "Enter" || ev.key === " ") {
          if (ev.target && ev.target.closest("[data-no-drag], a[href]")) return;
          ev.preventDefault();
          if (onPickDebater) onPickDebater(deb.id, targetSlot);
        }
      });
    } else if (blockedByCaptainRule) {
      row.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest("[data-no-drag], a[href]")) return;
        if (onRejectDrag) {
          onRejectDrag("Debatéři se zlatou WSDC hvězdou nemohou být Kapitán.");
        }
      });
    } else if (isOverBudget) {
      row.addEventListener("click", (ev) => {
        if (ev.target && ev.target.closest("[data-no-drag], a[href]")) return;
        if (onRejectDrag) {
          const msg =
            onCanDropOnSocket && targetSlot
              ? (onCanDropOnSocket({ kind: "market", debaterId: deb.id }, targetSlot) || {}).reason
              : null;
          onRejectDrag(
            msg ||
              `Překračuje tvůj limit pro tento výběr (max ${availableForPick.toFixed(1)}M) o +${shortfall.toFixed(1)}M.`
          );
        }
      });
    }

    const left = el("div", "f-mkt-left");
    const shield = renderShieldToken(deb, {
      size: "sm",
      interactive: canDrag,
    });
    left.appendChild(shield);

    const info = el("div", "f-mkt-info");
    const nameRow = el("div", "f-mkt-name-row");
    nameRow.appendChild(el("span", "f-mkt-name", deb.display_name));

    const profileLink = el("a", "f-mkt-profile-btn");
    profileLink.href = `./index.html#debater=${encodeURIComponent(deb.id)}`;
    profileLink.target = "_blank";
    profileLink.rel = "noopener noreferrer";
    profileLink.dataset.noDrag = "1";
    profileLink.title = `Otevřít ${deb.display_name} v Analytics`;
    profileLink.setAttribute("aria-label", `Otevřít ${deb.display_name} v Analytics`);
    profileLink.appendChild(svgIcon("external", 11));
    profileLink.addEventListener("click", (ev) => ev.stopPropagation());
    nameRow.appendChild(profileLink);
    info.appendChild(nameRow);
    const formBadge = formatFormBadge(computeRecentForm(deb));
    const hasFilledWsdc = Math.floor(Number((deb && deb.wsdc_count) || 0)) >= 1;
    const pendingEuro =
      !starred &&
      Math.floor(Number((deb && deb.eurosdc_count) || 0)) === 0 &&
      Math.floor(Number((deb && deb.pending_eurosdc_count) || 0)) >= 1;

    // Live swap delta vs outgoing debater (+OVR / ±M)
    const showSwapDeltas = Boolean(replacingDeb && !alreadyIn && replacingDeb.id !== deb.id);
    const ovrDiff = showSwapDeltas
      ? Math.round(Number(deb.overall_rating || 0)) - Math.round(Number(replacingDeb.overall_rating || 0))
      : 0;
    const priceDiff = showSwapDeltas ? Math.round((deb._price - replacingDeb._price) * 10) / 10 : 0;

    if (isSheetMode) {
      // Mobile declutter: AT MOST ONE badge (WSDC star > EuroSDC > Hot/Cold).
      if (starred || pendingEuro || formBadge) {
        const sub = el("div", "f-mkt-sub");
        if (starred) {
          const starGlyph = hasFilledWsdc ? "WSDC ★" : "WSDC ☆";
          sub.appendChild(
            el(
              "span",
              "f-star-cap-tag mono",
              `${starGlyph} (Bez C)`
            )
          );
        } else if (pendingEuro) {
          sub.appendChild(el("span", "f-form-chip mono", "EuroSDC ☆"));
        } else if (formBadge) {
          const fChip = el(
            "span",
            `f-form-chip mono ${formBadge.tone}`,
            `${formBadge.glyph} ${formBadge.label}`
          );
          fChip.title = formBadge.detail;
          sub.appendChild(fChip);
        }
        info.appendChild(sub);
      }
    } else if (starred || pendingEuro || formBadge || showSwapDeltas) {
      const sub = el("div", "f-mkt-sub");
      if (showSwapDeltas) {
        if (ovrDiff !== 0) {
          sub.appendChild(
            el(
              "span",
              `f-swap-delta mono ${ovrDiff > 0 ? "is-up" : "is-down"}`,
              `${ovrDiff > 0 ? "+" : ""}${ovrDiff} OVR`
            )
          );
        }
        if (Math.abs(priceDiff) >= 0.05) {
          sub.appendChild(
            el(
              "span",
              `f-swap-delta mono ${priceDiff < 0 ? "is-up" : "is-cost"}`,
              `${priceDiff > 0 ? "+" : ""}${priceDiff.toFixed(1)}M`
            )
          );
        }
      }
      if (starred) {
        const starGlyph = hasFilledWsdc ? "WSDC ★" : "WSDC ☆";
        sub.appendChild(
          el(
            "span",
            "f-star-cap-tag mono",
            blockedByCaptainRule ? starGlyph : `${starGlyph} (Bez C)`
          )
        );
      } else if (pendingEuro) {
        sub.appendChild(el("span", "f-form-chip mono", "EuroSDC ☆"));
      }
      if (formBadge && (formBadge.tone === "is-hot" || formBadge.tone === "is-cold" || !showSwapDeltas)) {
        const fChip = el(
          "span",
          `f-form-chip mono ${formBadge.tone}`,
          `${formBadge.glyph} ${formBadge.label}`
        );
        fChip.title = formBadge.detail;
        sub.appendChild(fChip);
      }
      info.appendChild(sub);
    }
    left.appendChild(info);
    row.appendChild(left);

    const right = el("div", "f-mkt-right");
    const priceWrap = el("div", "f-mkt-price-col");
    priceWrap.appendChild(el("span", "f-mkt-price mono", `${deb._price.toFixed(1)}M`));
    if (isOverBudget) {
      priceWrap.appendChild(el("span", "f-mkt-shortfall mono", `+${shortfall.toFixed(1)}M`));
    } else if (isSheetMode && showSwapDeltas && Math.abs(priceDiff) >= 0.05) {
      priceWrap.appendChild(
        el(
          "span",
          `f-mkt-price-delta mono ${priceDiff < 0 ? "is-save" : "is-cost"}`,
          `${priceDiff > 0 ? "+" : ""}${priceDiff.toFixed(1)}M`
        )
      );
    }
    right.appendChild(priceWrap);

    const actionLabel = alreadyIn
      ? "V týmu"
      : blockedByCaptainRule
        ? "Bez C"
        : replacingDeb
          ? "Vyměnit"
          : "+ Přidat";
    const pickBtn = el(
      "span",
      `f-mini-btn f-mkt-action-pill${alreadyIn ? " is-owned" : canPick ? " f-mini-accent" : " is-disabled"}`,
      actionLabel
    );
    pickBtn.setAttribute("aria-hidden", "true");
    right.appendChild(pickBtn);

    row.appendChild(right);
    return row;
  };

  const BATCH_SIZE = 40;
  const pager = { pool, cursor: 0, buildRow };
  const appendNextBatch = () => {
    if (pager.cursor >= pager.pool.length) return;
    const end = Math.min(pager.pool.length, pager.cursor + BATCH_SIZE);
    const frag = document.createDocumentFragment();
    for (let i = pager.cursor; i < end; i += 1) {
      frag.appendChild(pager.buildRow(pager.pool[i]));
    }
    pager.cursor = end;
    listEl.appendChild(frag);
  };
  pager.appendNextBatch = appendNextBatch;
  listEl._mktPager = pager;

  if (!listEl._mktScrollBound) {
    listEl._mktScrollBound = true;
    listEl.addEventListener(
      "scroll",
      () => {
        const activePager = listEl._mktPager;
        if (!activePager || activePager.cursor >= activePager.pool.length) return;
        if (listEl.scrollTop + listEl.clientHeight >= listEl.scrollHeight - 320) {
          activePager.appendNextBatch();
        }
      },
      { passive: true }
    );
  }

  appendNextBatch();
}
