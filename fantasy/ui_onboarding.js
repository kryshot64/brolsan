/**
 * Auth Gate, Guided 2-Step First-Time Onboarding, and League & Profile Settings Modal.
 * Strict safe DOM APIs only (createElement / textContent).
 */

import { normalizeSearch } from "./pricing.js?v=10";
import {
  buildInviteLink,
  clear,
  copyTextWithFallback,
  el,
  renderShieldToken,
  svgEl,
  svgIcon,
} from "./ui_dom.js?v=10";
import { attachShieldHoverTilt, sfx } from "./ui_motion.js?v=11";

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
  { id: "_t1", display_name: "Star", overall_rating: 97, wsdc_count: 2, ib_tier: "ruby" },
  { id: "_t2", display_name: "Captain", overall_rating: 89, wsdc_count: 0, eurosdc_count: 1, ib_tier: "gold" },
  { id: "_t3", display_name: "Sleeper", overall_rating: 79, wsdc_count: 0, ib_tier: "silver" },
];

/**
 * Renders the matte dark Google Sign-In landing gate with a live 3-shield formation teaser.
 */
export function renderAuthGate(mountEl, { onSignIn }) {
  clear(mountEl);
  const card = el("div", "f-auth-card");

  const rule = el("div", "brand-rule");
  rule.setAttribute("aria-hidden", "true");
  rule.appendChild(el("span", "brand-rule-seg seg-lime"));
  rule.appendChild(el("span", "brand-rule-seg seg-orange"));
  rule.appendChild(el("span", "brand-rule-seg seg-blue"));
  card.appendChild(rule);

  const body = el("div", "f-auth-body");
  body.appendChild(el("div", "f-eyebrow mono", "BUZERNAT FANTASY · SEASON 2026/27"));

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
      el("span", `f-auth-teaser-tag mono${isCap ? " is-cap" : ""}`, isCap ? "2× CAPTAIN" : idx === 0 ? "WSDC ICON" : "VALUE PICK")
    );
    teaser.appendChild(slot);
  });
  body.appendChild(teaser);

  body.appendChild(el("h1", "f-auth-title", "Friends-League Fantasy Debate"));
  body.appendChild(
    el(
      "p",
      "f-auth-sub",
      "Draft 5 active Czech debaters under 100M, play weekend Pick'ems, and outscore your friends."
    )
  );

  const disc = el("div", "f-auth-disclaimer");
  disc.setAttribute("role", "note");
  disc.setAttribute("aria-label", "Unofficial project disclaimer");
  disc.appendChild(
    el("div", "f-auth-disclaimer-kicker mono", "UNOFFICIAL COMMUNITY PROJECT · NOT AFFILIATED WITH ADK")
  );
  disc.appendChild(
    el(
      "p",
      "f-auth-disclaimer-body",
      "Buzernat is an independent community project and is NOT affiliated with, endorsed by, or operated by Asociace debatních klubů, z. s. (ADK)."
    )
  );
  body.appendChild(disc);

  const btn = el("button", "f-btn f-btn-primary f-btn-lg f-auth-cta");
  btn.type = "button";
  btn.id = "btn-google-signin";
  const gWrap = el("span", "f-google-g-badge");
  gWrap.appendChild(buildGoogleGIcon());
  btn.appendChild(gWrap);
  btn.appendChild(el("span", "", "Continue with Google"));
  btn.addEventListener("click", () => {
    if (onSignIn) onSignIn();
  });
  body.appendChild(btn);

  body.appendChild(
    el(
      "p",
      "f-auth-privacy mono",
      "Google Sign-In is for login only — your email is never stored."
    )
  );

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
  input.placeholder = "Search your name (optional)…";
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
  const s1 = el("span", `f-onb-pill${step === 1 ? " is-active" : step > 1 ? " is-done" : ""}`, "1 · Manager Profile");
  const s2 = el("span", `f-onb-pill${step === 2 ? " is-active" : ""}`, "2 · Friend League");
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
    body.appendChild(el("h2", "f-onb-title", "Welcome to Buzernat Fantasy"));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Choose the public manager name your friends will see on league standings and Pick'em leaderboards."
      )
    );

    const form = el("form", "f-onb-form");
    const nameField = el("label", "f-field");
    nameField.appendChild(el("span", "", "Public Manager Name"));
    const nameInput = el("input", "f-input f-input-lg");
    nameInput.type = "text";
    nameInput.maxLength = 60;
    nameInput.required = true;
    nameInput.placeholder = "e.g. Honza Novak";
    nameInput.value = (profile && profile.display_name) || "";
    nameField.appendChild(nameInput);
    form.appendChild(nameField);

    const debField = el("div", "f-field");
    debField.appendChild(el("span", "", "Your Debater Profile (Optional)"));
    let chosenDebaterId = (profile && profile.linked_debater_id) || null;
    const ac = buildDebaterAutocomplete({
      debaters,
      initialId: chosenDebaterId,
      onSelect: (id) => {
        chosenDebaterId = id;
      },
    });
    debField.appendChild(ac.node);
    debField.appendChild(el("span", "f-field-hint", "Only used to link your manager profile — never required."));
    form.appendChild(debField);

    const actions = el("div", "f-onb-actions");
    const nextBtn = el("button", "f-btn f-btn-primary f-btn-lg", busy ? "Saving…" : "Continue to Friend League →");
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
    // Success celebration card right after creating a league!
    body.appendChild(el("div", "f-eyebrow mono", "LEAGUE CREATED"));
    body.appendChild(el("h2", "f-onb-title", createdLeague.name));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Share this 6-character invite code with your friends so they can join your league before Friday lock."
      )
    );

    const codeBox = el("div", "f-invite-showcase");
    codeBox.appendChild(el("span", "f-invite-code mono", createdLeague.invite_code));
    const copyBtn = el("button", "f-btn f-btn-secondary");
    copyBtn.type = "button";
    copyBtn.appendChild(svgIcon("copy", 14));
    const copyLbl = el("span", "", "Copy Invite Link");
    copyBtn.appendChild(copyLbl);
    copyBtn.addEventListener("click", async () => {
      const ok = await copyTextWithFallback(buildInviteLink(createdLeague.invite_code));
      if (ok) {
        sfx.pick();
        copyLbl.textContent = "Link Copied!";
        window.setTimeout(() => {
          copyLbl.textContent = "Copy Invite Link";
        }, 1600);
      }
    });
    codeBox.appendChild(copyBtn);
    body.appendChild(codeBox);

    const actions = el("div", "f-onb-actions");
    const startBtn = el("button", "f-btn f-btn-primary f-btn-lg", "Start Drafting My 5-Debater Squad →");
    startBtn.type = "button";
    startBtn.addEventListener("click", () => {
      sfx.save();
      if (onFinish) onFinish();
    });
    actions.appendChild(startBtn);
    body.appendChild(actions);
  } else {
    // Step 2: Create OR Join a Friend League
    body.appendChild(el("h2", "f-onb-title", "Join or Create a Friend League"));
    body.appendChild(
      el(
        "p",
        "f-onb-desc",
        "Compete on cumulative split standings and win extra Free Transfers through Pick'ems inside a private friend league."
      )
    );

    const grid = el("div", "f-onb-split");

    // Card A: Join via 6-char code (pre-filled when opened from ?join=CODE invite link)
    const joinCard = el("form", `f-onb-choice${pendingInviteCode ? " is-invited" : ""}`);
    joinCard.appendChild(
      el("div", "f-eyebrow mono", pendingInviteCode ? "INVITE LINK DETECTED" : "HAVE AN INVITE CODE?")
    );
    joinCard.appendChild(el("h3", "f-onb-choice-title", "Join a Friend League"));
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
      busy ? "Joining…" : pendingInviteCode ? `Join League ${pendingInviteCode}` : "Join League"
    );
    joinBtn.type = "submit";
    joinBtn.disabled = busy;
    joinCard.appendChild(joinBtn);
    joinCard.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onJoinLeague) await onJoinLeague(codeInput.value);
    });
    grid.appendChild(joinCard);

    // Card B: Create new league
    const createCard = el("form", "f-onb-choice");
    createCard.appendChild(el("div", "f-eyebrow mono", "START YOUR OWN"));
    createCard.appendChild(el("h3", "f-onb-choice-title", "Create a Friend League"));
    const lgNameInput = el("input", "f-input");
    lgNameInput.type = "text";
    lgNameInput.maxLength = 60;
    lgNameInput.required = true;
    lgNameInput.placeholder = "e.g. Brno Debate Club";
    createCard.appendChild(lgNameInput);
    const createBtn = el("button", "f-btn f-btn-secondary", busy ? "Creating…" : "Create League");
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
    const backBtn = el("button", "f-link-btn", "← Edit Display Name");
    backBtn.type = "button";
    backBtn.addEventListener("click", () => {
      if (onStepChange) onStepChange(1);
    });
    foot.appendChild(backBtn);

    const skipBtn = el("button", "f-link-btn f-link-muted", "Skip for now & draft solo →");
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
    onCreateLeague,
    onJoinLeague,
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
  titleWrap.appendChild(el("div", "f-eyebrow mono", "MANAGER & FRIEND LEAGUE"));
  titleWrap.appendChild(el("h2", "f-modal-title", (profile && profile.display_name) || "Manager Settings"));
  header.appendChild(titleWrap);

  const closeBtn = el("button", "f-icon-btn");
  closeBtn.type = "button";
  closeBtn.setAttribute("aria-label", "Close");
  closeBtn.appendChild(svgIcon("close", 16));
  closeBtn.addEventListener("click", () => onClose && onClose());
  header.appendChild(closeBtn);
  dialog.appendChild(header);

  const sections = el("div", "f-modal-sections");

  // 1. Single Friend League Enrollment (1 league per profile)
  const lgSec = el("section", "f-modal-section");
  lgSec.appendChild(el("h3", "f-section-kicker mono", "YOUR FRIEND LEAGUE (1 PER PROFILE)"));

  if (league) {
    const row = el("div", "f-league-manage-row is-active");
    const left = el("div", "f-league-manage-info");
    left.appendChild(el("div", "f-league-manage-name", league.name));
    const count = Array.isArray(league.member_uids) ? league.member_uids.length : league.member_count || 1;
    left.appendChild(
      el("div", "f-league-manage-sub mono", `${count} manager${count === 1 ? "" : "s"} · Invite code ${league.invite_code}`)
    );
    row.appendChild(left);

    const right = el("div", "f-league-manage-actions");
    const copyBtn = el("button", "f-mini-btn f-mini-accent");
    copyBtn.type = "button";
    copyBtn.appendChild(svgIcon("copy", 12));
    const cLbl = el("span", "", "Copy Invite Link");
    copyBtn.appendChild(cLbl);
    copyBtn.addEventListener("click", async () => {
      if (await copyTextWithFallback(buildInviteLink(league.invite_code))) {
        sfx.pick();
        cLbl.textContent = "Link Copied!";
        window.setTimeout(() => {
          cLbl.textContent = "Copy Invite Link";
        }, 1400);
      }
    });
    right.appendChild(copyBtn);

    if (onLeaveLeague) {
      const leaveBtn = el("button", "f-mini-btn", "Leave League");
      leaveBtn.type = "button";
      leaveBtn.addEventListener("click", () => onLeaveLeague(league.invite_code));
      right.appendChild(leaveBtn);
    }
    row.appendChild(right);
    lgSec.appendChild(row);
    lgSec.appendChild(
      el("p", "f-field-hint", "Each manager can be enrolled in one friend league at a time. Leave this league to join another.")
    );
  } else {
    lgSec.appendChild(el("p", "f-empty", "Not enrolled in a friend league yet. Join with an invite code or create one below."));

    const dual = el("div", "f-modal-dual");

    const joinForm = el("form", "f-compact-form");
    joinForm.appendChild(el("span", "f-compact-lbl mono", "Join with 6-char code"));
    const joinRow = el("div", "f-compact-row");
    const jInput = el("input", "f-input mono");
    jInput.type = "text";
    jInput.maxLength = 6;
    jInput.placeholder = "ABC123";
    jInput.required = true;
    jInput.addEventListener("input", () => {
      jInput.value = jInput.value.toUpperCase().replace(/[^A-Z0-9]/g, "");
    });
    joinRow.appendChild(jInput);
    const jBtn = el("button", "f-btn f-btn-primary", "Join");
    jBtn.type = "submit";
    joinRow.appendChild(jBtn);
    joinForm.appendChild(joinRow);
    joinForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onJoinLeague) await onJoinLeague(jInput.value);
      jInput.value = "";
    });
    dual.appendChild(joinForm);

    const createForm = el("form", "f-compact-form");
    createForm.appendChild(el("span", "f-compact-lbl mono", "Create new friend league"));
    const createRow = el("div", "f-compact-row");
    const cInput = el("input", "f-input");
    cInput.type = "text";
    cInput.maxLength = 60;
    cInput.placeholder = "League name…";
    cInput.required = true;
    createRow.appendChild(cInput);
    const cBtn = el("button", "f-btn f-btn-secondary", "Create");
    cBtn.type = "submit";
    createRow.appendChild(cBtn);
    createForm.appendChild(createRow);
    createForm.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (onCreateLeague) await onCreateLeague(cInput.value);
      cInput.value = "";
    });
    dual.appendChild(createForm);

    lgSec.appendChild(dual);
  }
  sections.appendChild(lgSec);

  // 2. Public Manager Profile
  const profSec = el("section", "f-modal-section");
  profSec.appendChild(el("h3", "f-section-kicker mono", "PUBLIC MANAGER PROFILE"));
  const profForm = el("form", "f-profile-form");

  const pName = el("label", "f-field");
  pName.appendChild(el("span", "", "Display Name"));
  const pNameInput = el("input", "f-input");
  pNameInput.type = "text";
  pNameInput.maxLength = 60;
  pNameInput.required = true;
  pNameInput.value = (profile && profile.display_name) || "";
  pName.appendChild(pNameInput);
  profForm.appendChild(pName);

  const pDeb = el("div", "f-field");
  pDeb.appendChild(el("span", "", "Linked Debater Card (Optional)"));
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
    const signoutBtn = el("button", "f-btn f-btn-danger-ghost", "Sign out");
    signoutBtn.type = "button";
    signoutBtn.addEventListener("click", () => {
      if (onSignOut) onSignOut();
    });
    footLeft.appendChild(signoutBtn);
  }
  if (onRedoTutorial) {
    const redoBtn = el("button", "f-btn f-btn-secondary", "Redo Tutorial");
    redoBtn.type = "button";
    redoBtn.addEventListener("click", () => {
      sfx.pick();
      onRedoTutorial();
    });
    footLeft.appendChild(redoBtn);
  }
  profActions.appendChild(footLeft);
  const saveProfBtn = el("button", "f-btn f-btn-primary", "Save Profile");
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
