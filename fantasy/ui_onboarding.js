/**
 * Auth Gate, Guided 2-Step First-Time Onboarding, and League & Profile Settings Modal.
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { normalizeSearch } from "./pricing.js?v=13";
import {
  buildInviteLink,
  clear,
  copyTextWithFallback,
  detectInAppBrowser,
  el,
  plural,
  renderShieldToken,
  svgEl,
  svgIcon,
} from "./ui_dom.js?v=14";
import { attachShieldHoverTilt, sfx } from "./ui_motion.js?v=16";

function buildGoogleGIcon() {
  const svg = svgEl("svg", {
    width: 18,
    height: 18,
    viewBox: "0 0 24 24",
    "aria-hidden": "true",
    class: "f-google-g-ico",
  });
  svg.appendChild(
    svgEl("path", {
      fill: "#4285F4",
      d: "M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3h3.88c2.27-2.09 3.54-5.17 3.54-8.87Z",
    })
  );
  svg.appendChild(
    svgEl("path", {
      fill: "#34A853",
      d: "M12 24c3.24 0 5.95-1.07 7.94-2.86l-3.88-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.96H1.28v3.09A12 12 0 0 0 12 24Z",
    })
  );
  svg.appendChild(
    svgEl("path", {
      fill: "#FBBC05",
      d: "M5.28 14.33a7.21 7.21 0 0 1 0-4.66V6.58H1.28a12 12 0 0 0 0 10.84l4-3.09Z",
    })
  );
  svg.appendChild(
    svgEl("path", {
      fill: "#EA4335",
      d: "M12 4.75c1.76 0 3.34.61 4.58 1.8l3.43-3.43C17.95 1.19 15.24 0 12 0 7.31 0 3.25 2.69 1.28 6.58l4 3.09c.95-2.85 3.6-4.92 6.72-4.92Z",
    })
  );
  return svg;
}

const AUTH_TEASER_DEBATERS = [
  { id: "_t1", display_name: "Hvězda", overall_rating: 97, wsdc_count: 2, ib_tier: "ruby" },
  { id: "_t2", display_name: "Kapitán", overall_rating: 89, wsdc_count: 0, eurosdc_count: 1, ib_tier: "gold" },
  { id: "_t3", display_name: "Talent", overall_rating: 79, wsdc_count: 0, ib_tier: "silver" },
];

/**
 * Renders the matte dark Google Sign-In landing gate with a live 3-shield formation teaser.
 */
export function renderAuthGate(mountEl, { onSignIn, forceInApp = null, pendingInviteCode = "" } = {}) {
  clear(mountEl);
  const card = el("div", "f-auth-card");

  const rule = el("div", "brand-rule");
  rule.setAttribute("aria-hidden", "true");
  rule.appendChild(el("span", "brand-rule-seg seg-lime"));
  rule.appendChild(el("span", "brand-rule-seg seg-orange"));
  rule.appendChild(el("span", "brand-rule-seg seg-blue"));
  card.appendChild(rule);

  const body = el("div", "f-auth-body");
  body.appendChild(el("div", "f-eyebrow mono", "BUZERNAT FANTASY 2026/27"));

  // Live 3-shield metallic formation teaser (hover tilt enabled!)
  const teaser = el("div", "f-auth-teaser");
  teaser.setAttribute("aria-hidden", "true");
  AUTH_TEASER_DEBATERS.forEach((sample, idx) => {
    const isCap = idx === 1;
    const slot = el("div", `f-auth-teaser-slot${isCap ? " is-center" : ""}`);
    const tok = renderShieldToken(sample, {
      size: isCap ? "md" : "sm",
      isCaptain: isCap,
      interactive: false,
    });
    attachShieldHoverTilt(tok);
    slot.appendChild(tok);
    slot.appendChild(
      el("span", `f-auth-teaser-tag mono${isCap ? " is-cap" : ""}`, isCap ? "2× KAPITÁN" : idx === 0 ? "WSDC HVĚZDA" : "DOBRÝ POMĚR")
    );
    teaser.appendChild(slot);
  });
  body.appendChild(teaser);

  body.appendChild(el("h1", "f-auth-title", "DEBATNÍ FANTASY"));
  body.appendChild(
    el(
      "p",
      "f-auth-sub",
      "Poskládej tým 5 debatérů do 100M, tipuj turnaje a poraz kamarády."
    )
  );

  const detected = forceInApp || detectInAppBrowser();
  if (detected && detected.inApp) {
    const panel = el("div", "f-inapp-warning");
    panel.setAttribute("role", "alert");
    panel.appendChild(el("div", "f-inapp-kicker mono", "OTEVŘI V PROHLÍŽEČI"));
    panel.appendChild(
      el(
        "p",
        "f-inapp-body",
        detected.name && detected.name !== "aplikaci"
          ? `V aplikaci ${detected.name} nejde přihlásit přes Google. Otevři stránku v Chrome nebo Safari.`
          : "V téhle aplikaci nejde přihlásit přes Google. Otevři stránku v Chrome nebo Safari."
      )
    );
    const openUrl = (() => {
      try {
        const u = new URL(window.location.href);
        if (pendingInviteCode && !u.searchParams.get("join")) {
          u.searchParams.set("join", pendingInviteCode);
        }
        return u;
      } catch (_err) {
        return null;
      }
    })();
    const externalHref = openUrl ? openUrl.toString() : window.location.href;

    const actions = el("div", "f-inapp-actions");
    const copyBtn = el("button", "f-btn f-btn-primary f-btn-sm");
    copyBtn.type = "button";
    copyBtn.appendChild(svgIcon("copy", 14));
    const copyTxt = el("span", "", "Zkopírovat odkaz");
    copyBtn.appendChild(copyTxt);
    copyBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(externalHref)) {
        sfx.pick();
        copyTxt.textContent = "Odkaz zkopírován!";
        window.setTimeout(() => {
          copyTxt.textContent = "Zkopírovat odkaz";
        }, 1600);
      }
    });
    actions.appendChild(copyBtn);

    if (detected.platform === "android") {
      const intentHostPath = openUrl
        ? `${openUrl.host}${openUrl.pathname}${openUrl.search}`
        : `${window.location.host}${window.location.pathname}${window.location.search}`;
      const intentUrl = `intent://${intentHostPath}#Intent;scheme=https;package=com.android.chrome;end`;
      const chromeLink = el("a", "f-btn f-btn-secondary f-btn-sm", "Otevřít v Chrome");
      chromeLink.href = intentUrl;
      actions.appendChild(chromeLink);
    }
    panel.appendChild(actions);

    if (detected.platform === "ios") {
      panel.appendChild(
        el("p", "f-inapp-hint mono", "Klepni na ⋯ / sdílet → Otevřít v Safari")
      );
    }
    body.appendChild(panel);
  } else {
    const btn = el("button", "f-btn f-btn-primary f-btn-lg f-auth-cta");
    btn.type = "button";
    btn.id = "btn-google-signin";
    const gWrap = el("span", "f-google-g-badge");
    gWrap.appendChild(buildGoogleGIcon());
    btn.appendChild(gWrap);
    btn.appendChild(el("span", "", "Pokračovat přes Google"));
    btn.addEventListener("click", () => {
      if (onSignIn) onSignIn();
    });
    body.appendChild(btn);
  }

  card.appendChild(body);
  mountEl.appendChild(card);
}

/**
 * Helper: lightweight debater name autocomplete input (replaces raw debater slug typing).
 */
function buildDebaterAutocomplete({ debaters = [], initialId = null, onSelect }) {
  const wrap = el("div", "f-ac-wrap");
  const current = (debaters || []).find((d) => d.id === initialId) || null;
  let selectedId = current ? current.id : null;

  const input = el("input", "f-input");
  input.type = "search";
  input.placeholder = "Najdi své jméno (nepovinné)…";
  input.autocomplete = "off";
  input.value = current ? current.display_name : "";
  wrap.appendChild(input);

  const list = el("div", "f-ac-list hidden");
  wrap.appendChild(list);

  const updateList = () => {
    clear(list);
    const q = normalizeSearch(input.value);
    if (!q || q.length < 2) {
      list.classList.add("hidden");
      return;
    }
    const matches = (debaters || [])
      .filter((d) => d._search && d._search.includes(q))
      .slice(0, 6);
    if (matches.length === 0) {
      list.classList.add("hidden");
      return;
    }
    matches.forEach((deb) => {
      const item = el("button", "f-ac-item");
      item.type = "button";
      item.appendChild(el("span", "", deb.display_name));
      item.appendChild(el("span", "mono f-ac-ovr", `OVR ${deb.overall_rating}`));
      item.addEventListener("click", () => {
        selectedId = deb.id;
        input.value = deb.display_name;
        list.classList.add("hidden");
        if (onSelect) onSelect(selectedId);
      });
      list.appendChild(item);
    });
    list.classList.remove("hidden");
  };

  input.addEventListener("input", () => {
    selectedId = null;
    if (onSelect) onSelect(null);
    updateList();
  });

  input.addEventListener("blur", () => {
    window.setTimeout(() => list.classList.add("hidden"), 150);
  });

  return {
    node: wrap,
    getSelectedId: () => selectedId,
  };
}

/**
 * Renders the guided 2-step First-Time Onboarding Flow:
 * Step 1: Set Manager Display Name (+ optional debater link)
 * Step 2: Create or Join a Friend League (+ Skip & draft solo option)
 */
export function renderOnboardingFlow(
  mountEl,
  {
    step = 1,
    profile = null,
    debaters = [],
    createdLeague = null,
    pendingInviteCode = "",
    busy = false,
    errorMsg = "",
    onStepChange,
    onSaveProfile,
    onCreateLeague,
    onJoinLeague,
    onSkip,
    onFinish,
  }
) {
  clear(mountEl);

  const shell = el("section", "f-onb-shell");
  const card = el("div", "f-onb-card");

  // Progress bar header
  const head = el("div", "f-onb-head");
  const stepper = el("div", "f-onb-stepper mono");
  const s1 = el("span", `f-onb-pill${step === 1 ? " is-active" : step > 1 ? " is-done" : ""}`, "1. Profil trenéra");
  const s2 = el("span", `f-onb-pill${step === 2 ? " is-active" : ""}`, "2. Kamarádská liga");
  stepper.appendChild(s1);
  stepper.appendChild(el("span", "f-onb-sep", "→"));
  stepper.appendChild(s2);
  head.appendChild(stepper);
  card.appendChild(head);

  const body = el("div", "f-onb-body");

  if (errorMsg) {
    body.appendChild(el("div", "f-inline-alert is-error", errorMsg));
  }

  if (step === 1) {
    body.appendChild(el("h2", "f-onb-title", "Vítej v Buzernat Fantasy"));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Zvol si veřejné jméno trenéra, které uvidí kamarádi v tabulce ligy a v Tipovačce."
      )
    );

    const form = el("form", "f-onb-form");
    const nameField = el("label", "f-field");
    nameField.appendChild(el("span", "", "Veřejné jméno trenéra"));
    const nameInput = el("input", "f-input f-input-lg");
    nameInput.type = "text";
    nameInput.maxLength = 60;
    nameInput.required = true;
    nameInput.placeholder = "např. Honza Novák";
    nameInput.value = (profile && profile.display_name) || "";
    nameField.appendChild(nameInput);
    form.appendChild(nameField);

    const debField = el("div", "f-field");
    debField.appendChild(el("span", "", "Tvůj debatérský profil (nepovinné)"));
    let chosenDebaterId = (profile && profile.linked_debater_id) || null;
    const ac = buildDebaterAutocomplete({
      debaters,
      initialId: chosenDebaterId,
      onSelect: (id) => {
        chosenDebaterId = id;
      },
    });
    debField.appendChild(ac.node);
    debField.appendChild(el("span", "f-field-hint", "Slouží jen k propojení s tvým profilem a není povinné."));
    form.appendChild(debField);

    const actions = el("div", "f-onb-actions");
    const nextBtn = el("button", "f-btn f-btn-primary f-btn-lg", busy ? "Ukládám…" : "Pokračovat do kamarádské ligy →");
    nextBtn.type = "submit";
    nextBtn.disabled = busy;
    actions.appendChild(nextBtn);
    form.appendChild(actions);

    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onSaveProfile) {
        await onSaveProfile({
          display_name: nameInput.value,
          linked_debater_id: chosenDebaterId,
        });
      }
    });

    body.appendChild(form);
  } else if (createdLeague) {
    body.appendChild(el("div", "f-eyebrow mono", "LIGA VYTVOŘENA"));
    body.appendChild(el("h2", "f-onb-title", createdLeague.name));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Pošli tento 6znakový kód kamarádům, aby se mohli přidat do tvé ligy před uzávěrkou."
      )
    );

    const codeBox = el("div", "f-invite-showcase");
    codeBox.appendChild(el("span", "f-invite-code mono", createdLeague.invite_code));
    const copyBtn = el("button", "f-btn f-btn-secondary");
    copyBtn.type = "button";
    copyBtn.appendChild(svgIcon("copy", 14));
    const copyLbl = el("span", "", "Zkopírovat pozvánku");
    copyBtn.appendChild(copyLbl);
    copyBtn.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(buildInviteLink(createdLeague.invite_code));
      if (ok) {
        sfx.pick();
        copyLbl.textContent = "Odkaz zkopírován!";
        window.setTimeout(() => {
          copyLbl.textContent = "Zkopírovat pozvánku";
        }, 1600);
      }
    });
    codeBox.appendChild(copyBtn);
    body.appendChild(codeBox);

    const actions = el("div", "f-onb-actions");
    const startBtn = el("button", "f-btn f-btn-primary f-btn-lg", "Poskládat můj tým (5 debatérů) →");
    startBtn.type = "button";
    startBtn.addEventListener("click", () => {
      sfx.save();
      if (onFinish) onFinish();
    });
    actions.appendChild(startBtn);
    body.appendChild(actions);
  } else {
    body.appendChild(el("h2", "f-onb-title", "Připoj se nebo založ kamarádskou ligu"));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Porovnej body za celou půlsezónu a vyhraj extra Přestupy zdarma díky Tipovačce v soukromé lize s kamarády."
      )
    );

    const grid = el("div", "f-onb-split");

    const joinCard = el("form", `f-onb-choice${pendingInviteCode ? " is-invited" : ""}`);
    joinCard.appendChild(
      el("div", "f-eyebrow mono", pendingInviteCode ? "NAČTEN ODKAZ S POZVÁNKOU" : "MÁŠ KÓD POZVÁNKY?")
    );
    joinCard.appendChild(el("h3", "f-onb-choice-title", "Připojit se do kamarádské ligy"));
    const codeInput = el("input", "f-input f-input-code mono");
    codeInput.type = "text";
    codeInput.maxLength = 6;
    codeInput.required = true;
    codeInput.placeholder = "ABC123";
    if (pendingInviteCode) codeInput.value = pendingInviteCode;
    codeInput.addEventListener("input", () => {
      codeInput.value = codeInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    });
    joinCard.appendChild(codeInput);
    const joinBtn = el(
      "button",
      "f-btn f-btn-primary",
      busy ? "Připojuji…" : pendingInviteCode ? `Připojit se k ${pendingInviteCode}` : "Připojit se"
    );
    joinBtn.type = "submit";
    joinBtn.disabled = busy;
    joinCard.appendChild(joinBtn);
    joinCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onJoinLeague) await onJoinLeague(codeInput.value);
    });
    grid.appendChild(joinCard);

    const createCard = el("form", "f-onb-choice");
    createCard.appendChild(el("div", "f-eyebrow mono", "ZALOŽ SI VLASTNÍ"));
    createCard.appendChild(el("h3", "f-onb-choice-title", "Vytvořit kamarádskou ligu"));
    const lgNameInput = el("input", "f-input");
    lgNameInput.type = "text";
    lgNameInput.maxLength = 60;
    lgNameInput.required = true;
    lgNameInput.placeholder = "např. Debatní klub Brno";
    createCard.appendChild(lgNameInput);
    const createBtn = el("button", "f-btn f-btn-secondary", busy ? "Vytvářím…" : "Vytvořit ligu");
    createBtn.type = "submit";
    createBtn.disabled = busy;
    createCard.appendChild(createBtn);
    createCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onCreateLeague) await onCreateLeague(lgNameInput.value);
    });
    grid.appendChild(createCard);

    body.appendChild(grid);

    const foot = el("div", "f-onb-footer");
    const backBtn = el("button", "f-link-btn", "← Upravit jméno");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      if (onStepChange) onStepChange(1);
    });
    foot.appendChild(backBtn);

    const skipBtn = el("button", "f-link-btn f-link-muted", "Přeskočit a hrát sólo →");
    skipBtn.type = "button";
    skipBtn.addEventListener("click", () => {
      if (onSkip) onSkip();
    });
    foot.appendChild(skipBtn);
    body.appendChild(foot);
  }

  card.appendChild(body);
  shell.appendChild(card);
  mountEl.appendChild(shell);
}

/**
 * Renders the Header League & Profile Management Modal for returning users.
 */
export function renderLeagueProfileModal(
  backdropEl,
  {
    isOpen = false,
    profile = null,
    league = null, // Single enrolled league per profile (null if not enrolled yet)
    debaters = [],
    canSignOut = true,
    onClose,
    onSaveProfile,
    onGoToLeagueTab,
    onLeaveLeague,
    onRedoTutorial,
    onSignOut,
  }
) {
  if (!backdropEl) return;
  if (!isOpen) {
    backdropEl.classList.add("hidden");
    clear(backdropEl);
    return;
  }

  backdropEl.classList.remove("hidden");
  clear(backdropEl);

  const dialog = el("div", "f-modal-card f-modal-wide");

  const header = el("div", "f-modal-head");
  const titleWrap = el("div");
  titleWrap.appendChild(el("div", "f-eyebrow mono", "TRENÉR A KAMARÁDSKÁ LIGA"));
  titleWrap.appendChild(el("h2", "f-modal-title", (profile && profile.display_name) || "Nastavení trenéra"));
  header.appendChild(titleWrap);

  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Zavřít");
  closeBtn.appendChild(svgIcon("close", 16));
  closeBtn.addEventListener("click", () => onClose && onClose());
  header.appendChild(closeBtn);
  dialog.appendChild(header);

  const sections = el("div", "f-modal-sections");

  const lgSec = el("section", "f-modal-section");
  lgSec.appendChild(el("h3", "f-section-kicker mono", "KAMARÁDSKÁ LIGA"));

  if (league) {
    const row = el("div", "f-league-manage-row is-active");
    const left = el("div", "f-league-manage-info");
    left.appendChild(el("div", "f-league-manage-name", league.name));
    const count = Array.isArray(league.member_uids) ? league.member_uids.length : league.member_count || 1;
    left.appendChild(
      el(
        "div",
        "f-league-manage-sub mono",
        `${count} ${plural(count, "trenér", "trenéři", "trenérů")}, kód pozvánky ${league.invite_code}`
      )
    );
    row.appendChild(left);

    const right = el("div", "f-league-manage-actions");
    const copyBtn = el("button", "f-mini-btn f-mini-accent");
    copyBtn.type = "button";
    copyBtn.appendChild(svgIcon("copy", 12));
    const cLbl = el("span", "", "Zkopírovat pozvánku");
    copyBtn.appendChild(cLbl);
    copyBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(buildInviteLink(league.invite_code))) {
        sfx.pick();
        cLbl.textContent = "Zkopírováno!";
        window.setTimeout(() => {
          cLbl.textContent = "Zkopírovat pozvánku";
        }, 1400);
      }
    });
    right.appendChild(copyBtn);

    if (onLeaveLeague) {
      const leaveBtn = el("button", "f-mini-btn", "Opustit ligu");
      leaveBtn.type = "button";
      leaveBtn.addEventListener("click", () => onLeaveLeague(league.invite_code));
      right.appendChild(leaveBtn);
    }
    row.appendChild(right);
    lgSec.appendChild(row);
    lgSec.appendChild(
      el("p", "f-field-hint", "Pro vstup do jiné ligy tuto nejdřív opusť.")
    );
  } else {
    const emptyRow = el("div", "f-league-manage-row");
    const msg = el("p", "f-empty f-league-modal-empty", "Připoj se nebo založ ligu v záložce Liga.");
    emptyRow.appendChild(msg);
    if (onGoToLeagueTab) {
      const goBtn = el("button", "f-btn f-btn-primary", "Otevřít záložku Liga →");
      goBtn.type = "button";
      goBtn.addEventListener("click", () => {
        sfx.pick();
        onGoToLeagueTab();
      });
      emptyRow.appendChild(goBtn);
    }
    lgSec.appendChild(emptyRow);
  }
  sections.appendChild(lgSec);

  const profSec = el("section", "f-modal-section");
  profSec.appendChild(el("h3", "f-section-kicker mono", "VEŘEJNÝ PROFIL TRENÉRA"));
  const profForm = el("form", "f-profile-form");

  const pName = el("label", "f-field");
  pName.appendChild(el("span", "", "Zobrazované jméno"));
  const pNameInput = el("input", "f-input");
  pNameInput.type = "text";
  pNameInput.maxLength = 60;
  pNameInput.required = true;
  pNameInput.value = (profile && profile.display_name) || "";
  pName.appendChild(pNameInput);
  profForm.appendChild(pName);

  const pDeb = el("div", "f-field");
  pDeb.appendChild(el("span", "", "Propojená karta debatéra (nepovinné)"));
  let linkedId = (profile && profile.linked_debater_id) || null;
  const ac = buildDebaterAutocomplete({
    debaters,
    initialId: linkedId,
    onSelect: (id) => {
      linkedId = id;
    },
  });
  pDeb.appendChild(ac.node);
  profForm.appendChild(pDeb);

  const profActions = el("div", "f-modal-foot");
  const footLeft = el("div", "f-modal-foot-left");
  if (canSignOut) {
    const signoutBtn = el("button", "f-btn f-btn-danger-ghost", "Odhlásit se");
    signoutBtn.type = "button";
    signoutBtn.addEventListener("click", () => {
      if (onSignOut) onSignOut();
    });
    footLeft.appendChild(signoutBtn);
  }
  if (onRedoTutorial) {
    const redoBtn = el("button", "f-btn f-btn-secondary", "Zopakovat tutoriál");
    redoBtn.type = "button";
    redoBtn.addEventListener("click", () => {
      sfx.pick();
      onRedoTutorial();
    });
    footLeft.appendChild(redoBtn);
  }
  profActions.appendChild(footLeft);
  const saveProfBtn = el("button", "f-btn f-btn-primary", "Uložit profil");
  saveProfBtn.type = "submit";
  profActions.appendChild(saveProfBtn);
  profForm.appendChild(profActions);

  profForm.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (onSaveProfile) {
      await onSaveProfile({
        display_name: pNameInput.value,
        linked_debater_id: linkedId,
      });
    }
  });

  profSec.appendChild(profForm);
  sections.appendChild(profSec);

  dialog.appendChild(sections);
  backdropEl.appendChild(dialog);
}
