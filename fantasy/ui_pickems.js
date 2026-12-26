/**
 * Tournament Pick'ems (+1 Free Transfer Reward) & League Pick'em Leaderboard.
 * Strict safe DOM APIs only (createElement / textContent).
 */

import {
  clear,
  el,
  friendlyEventLabel,
  svgIcon,
} from "./ui_dom.js?v=10";
import { sfx } from "./ui_motion.js?v=12";

/**
 * Renders Tab 2: Free Transfer Reward Card, Tap-to-Pick Question Cards with crowd splits,
 * and the League Pick'em Leaderboard.
 */
export function renderPickemsView(
  mountEl,
  {
    event = null,
    locked = false,
    pickemAnswers = {},
    pickemLeaderboard = [],
    pickemEventSummary = null, // compiled league pickems[event_id] for crowd splits once locked/graded
    currentUid = null,
    winnerUids = [],
    collusionVoided = false,
    tiebreakerApplied = false,
    pickemSaveState = "idle", // "idle" | "saving" | "saved" | "error"
    hasSquadSaved = true,
    onGoToSquad,
    onSelectAnswer,    // (questionId, optionValue) => void (auto-saves immediately)
    onTiebreakerInput, // (questionId, rawValue) => void (debounced auto-save, keeps input focus!)
    onTiebreakerBlur,  // () => void (flush pending tiebreaker save)
  }
) {
  clear(mountEl);

  const layout = el("div", "f-pickems-layout");

  // LEFT / TOP: Free Transfer Reward Banner + Questions
  const mainCol = el("div", "f-pickems-main");

  // 1. Clear Free Transfer Reward Card (zero "token" jargon)
  const rewardCard = el("section", `f-trophy-card tone-${event ? "lime" : "neutral"}`);

  if (!event) {
    rewardCard.appendChild(el("div", "f-eyebrow mono", "PICK'EMS REWARD"));
    rewardCard.appendChild(el("h2", "f-trophy-title", "No Scheduled Tournament Yet"));
    rewardCard.appendChild(
      el(
        "p",
        "f-trophy-desc",
        "Once the next tournament is posted, its Pick'em questions will appear here. Top your friend league to win +1 Free Transfer."
      )
    );
  } else {
    const top = el("div", "f-trophy-top");
    const badgeWrap = el("div", "f-trophy-emblem tone-lime");
    badgeWrap.appendChild(svgIcon("swap", 22));
    top.appendChild(badgeWrap);

    const copy = el("div", "f-trophy-copy");
    copy.appendChild(el("span", "f-eyebrow mono", "PICK'EMS PRIZE"));
    copy.appendChild(el("h2", "f-trophy-title", "Top your league → +1 Free Transfer"));
    copy.appendChild(
      el(
        "p",
        "f-trophy-desc",
        "Finish #1 in your league's predictions to bank an extra free swap for the split."
      )
    );
    top.appendChild(copy);
    rewardCard.appendChild(top);

    const rulesDetails = el("details", "f-inline-rules");
    rulesDetails.appendChild(el("summary", "f-inline-rules-sum mono", "? How Pick'ems work"));
    rulesDetails.appendChild(
      el(
        "p",
        "f-inline-rules-body",
        "Pick'ems give 0 direct Fantasy points — they exist for bragging rights and winning extra Free Transfers (saving −8 pts on extra swaps). Numeric tiebreakers break ties; unanimous identical ballots in 3+ player leagues void the bonus transfer."
      )
    );
    rewardCard.appendChild(rulesDetails);

    if (collusionVoided) {
      rewardCard.appendChild(
        el(
          "div",
          "f-inline-alert is-error",
          "Bonus Free Transfer voided for this tournament: all active entrants submitted identical Pick'em answers."
        )
      );
    } else if (tiebreakerApplied) {
      rewardCard.appendChild(
        el(
          "div",
          "f-inline-alert",
          "Tied #1 Pick'em score was decided by the numeric tiebreaker."
        )
      );
    }
  }
  mainCol.appendChild(rewardCard);

  // 2. Tap-to-Pick Questions
  const qPanel = el("section", "f-panel");
  const questions = event && Array.isArray(event.pickems) ? event.pickems : [];
  const answeredCount = questions.filter((q) => Boolean(pickemAnswers[q.id])).length;

  const qHead = el("div", "f-section-head");
  const qHeadLeft = el("div");
  qHeadLeft.appendChild(el("h3", "f-section-title", "Tournament Pick'ems"));
  qHeadLeft.appendChild(
    el(
      "p",
      "f-section-sub",
      locked
        ? "Picks are locked for this tournament."
        : "Tap your predictions below — every pick auto-saves immediately."
    )
  );
  qHead.appendChild(qHeadLeft);

  if (questions.length > 0) {
    const qHeadRight = el("div", "f-pickem-head-pills");
    if (!locked && pickemSaveState && pickemSaveState !== "idle") {
      const saveLabel =
        pickemSaveState === "saving"
          ? "Saving…"
          : pickemSaveState === "saved"
            ? "Saved ✓"
            : "Save failed";
      const savePill = el(
        "span",
        `f-pickem-save-pill mono is-${pickemSaveState}`,
        saveLabel
      );
      savePill.dataset.pickemSavePill = "1";
      qHeadRight.appendChild(savePill);
    }
    const prog = el("div", "f-pickem-progress mono", `${answeredCount} / ${questions.length} picked`);
    if (answeredCount === questions.length) prog.classList.add("is-complete");
    qHeadRight.appendChild(prog);
    qHead.appendChild(qHeadRight);
  }
  qPanel.appendChild(qHead);

  if (!locked && !hasSquadSaved && answeredCount > 0) {
    const nudge = el("div", "f-pickem-squad-nudge");
    nudge.appendChild(
      el(
        "span",
        "",
        "Your Pick'ems are saved and count for the +1 Free Transfer prize. Don't forget to draft your 5-debater squad before lock!"
      )
    );
    if (onGoToSquad) {
      const goBtn = el("button", "f-mini-btn f-mini-accent", "Draft Squad →");
      goBtn.type = "button";
      goBtn.addEventListener("click", () => {
        sfx.pick();
        onGoToSquad();
      });
      nudge.appendChild(goBtn);
    }
    qPanel.appendChild(nudge);
  }

  if (questions.length === 0) {
    qPanel.appendChild(
      el("div", "f-empty", "No Pick'em questions have been posted for this tournament yet. Check back before lock!")
    );
  } else {
    const qList = el("div", "f-pickem-list");
    questions.forEach((q, idx) => {
      const picked = pickemAnswers[q.id] || null;
      const isGraded = Boolean(q.graded || q.correct_option || q.correct);
      const correctVal = q.correct_option || q.correct || null;
      const isHit = isGraded && picked && correctVal && picked === correctVal;

      const card = el("article", `f-pickem-qcard${picked ? " has-pick" : ""}`);
      const top = el("div", "f-pickem-qtop");
      top.appendChild(el("span", "f-pickem-num mono", String(idx + 1).padStart(2, "0")));
      top.appendChild(el("div", "f-pickem-prompt", q.prompt));
      if (isGraded && correctVal) {
        top.appendChild(
          el(
            "span",
            `f-tag-pill mono ${isHit ? "tone-lime" : "tone-neutral"}`,
            isHit ? "Correct" : picked ? "Missed" : "No pick"
          )
        );
      }
      card.appendChild(top);

      const opts = el("div", "f-pickem-opts");
      // Crowd split counts across league once locked/graded
      const splitCounts = {};
      let splitTotal = 0;
      if ((locked || isGraded) && pickemEventSummary && pickemEventSummary.by_uid) {
        for (const uRes of Object.values(pickemEventSummary.by_uid)) {
          const item = ((uRes && uRes.items) || []).find((it) => it.id === q.id);
          if (item && item.picked) {
            splitCounts[item.picked] = (splitCounts[item.picked] || 0) + 1;
            splitTotal += 1;
          }
        }
      }

      (q.options || []).forEach((optVal) => {
        const isSel = picked === optVal;
        const isRight = isGraded && correctVal === optVal;
        const isWrong = isGraded && isSel && correctVal && !isRight;
        const optVotes = splitCounts[optVal] || 0;
        const optPct = splitTotal > 0 ? Math.round((optVotes / splitTotal) * 100) : 0;

        const btn = el(
          "button",
          `f-pickem-opt-btn${isSel && !isWrong ? " is-selected" : ""}${isRight ? " is-correct" : ""}${isWrong ? " is-wrong" : ""}`
        );
        btn.type = "button";
        btn.disabled = locked;
        if (splitTotal >= 2) {
          const bgFill = el("span", "f-pickem-split-bar");
          bgFill.style.width = `${optPct}%`;
          btn.appendChild(bgFill);
        }
        const radio = el("span", "f-opt-dot");
        if (isWrong) {
          radio.appendChild(svgIcon("close", 11));
        } else if (isRight || (isSel && !isGraded)) {
          radio.appendChild(svgIcon("check", 11));
        }
        btn.appendChild(radio);
        btn.appendChild(el("span", "f-opt-label", optVal));
        if (splitTotal >= 2) {
          btn.appendChild(el("span", "f-opt-split mono", `${optVotes}/${splitTotal}`));
        }

        btn.addEventListener("click", () => {
          if (locked) return;
          sfx.pick();
          if (onSelectAnswer) onSelectAnswer(q.id, optVal);
        });
        opts.appendChild(btn);
      });
      card.appendChild(opts);
      qList.appendChild(card);
    });

    const tb = event && event.pickem_tiebreaker;
    if (tb && tb.id && tb.prompt) {
      const tbVal =
        pickemAnswers[tb.id] !== undefined && pickemAnswers[tb.id] !== null
          ? String(pickemAnswers[tb.id])
          : "";
      const tbCard = el("article", `f-pickem-qcard${tbVal ? " has-pick" : ""}`);
      const tbTop = el("div", "f-pickem-qtop");
      tbTop.appendChild(el("span", "f-pickem-num mono", "TB"));
      tbTop.appendChild(el("div", "f-pickem-prompt", tb.prompt));
      if (tb.graded && tb.actual_value !== undefined && tb.actual_value !== null) {
        tbTop.appendChild(el("span", "f-tag-pill tone-lime mono", `Actual: ${tb.actual_value}`));
      }
      tbCard.appendChild(tbTop);

      const tbInput = el("input", "f-input mono");
      tbInput.type = "number";
      tbInput.step = "any";
      tbInput.placeholder = "Your number…";
      tbInput.value = tbVal;
      tbInput.disabled = locked;
      tbInput.addEventListener("input", () => {
        if (locked) return;
        const cleanVal = tbInput.value.trim();
        tbCard.classList.toggle("has-pick", Boolean(cleanVal));
        if (onTiebreakerInput) {
          onTiebreakerInput(tb.id, cleanVal);
        } else if (onSelectAnswer) {
          onSelectAnswer(tb.id, cleanVal);
        }
      });
      tbInput.addEventListener("blur", () => {
        if (locked) return;
        if (onTiebreakerBlur) onTiebreakerBlur();
      });
      tbCard.appendChild(tbInput);
      qList.appendChild(tbCard);
    }

    qPanel.appendChild(qList);
  }
  mainCol.appendChild(qPanel);
  layout.appendChild(mainCol);

  // RIGHT / BOTTOM: League Pick'em Leaderboard
  const sideCol = el("aside", "f-pickems-side");
  const lbPanel = el("section", "f-panel");
  const lbHead = el("div", "f-section-head");
  const lbLeft = el("div");
  lbLeft.appendChild(el("h3", "f-section-title", "Pick'em Leaderboard"));
  lbLeft.appendChild(el("p", "f-section-sub", "Accuracy & Free Transfers won this split."));
  lbHead.appendChild(lbLeft);
  lbPanel.appendChild(lbHead);

  if (!pickemLeaderboard || pickemLeaderboard.length === 0) {
    lbPanel.appendChild(
      el("div", "f-empty", "League Pick'em rankings appear once the first tournament is graded.")
    );
  } else {
    const rows = el("div", "f-pk-board-list");
    pickemLeaderboard.forEach((row) => {
      const isMe = currentUid && row.uid === currentUid;
      const wonNow = Array.isArray(winnerUids) && winnerUids.includes(row.uid);
      const item = el("div", `f-pk-row${isMe ? " is-me" : ""}`);

      const left = el("div", "f-pk-left");
      const rk = el("span", `f-rank-badge rank-${row.rank <= 3 ? row.rank : "other"} mono`, `#${row.rank}`);
      left.appendChild(rk);

      const info = el("div", "f-pk-info");
      const nameRow = el("div", "f-pk-name-row");
      nameRow.appendChild(el("span", "f-pk-name", row.display_name));
      if (isMe) nameRow.appendChild(el("span", "f-tag-pill tone-blue mono", "You"));
      if (wonNow) nameRow.appendChild(el("span", "f-tag-pill tone-lime mono", "Won +1 FT"));
      info.appendChild(nameRow);

      const accTrack = el("div", "f-pk-acc-row");
      const bar = el("div", "f-pk-acc-track");
      const fill = el("div", "f-pk-acc-fill");
      fill.style.width = `${Math.min(100, Math.max(0, Number(row.accuracy_pct || 0)))}%`;
      bar.appendChild(fill);
      accTrack.appendChild(bar);
      accTrack.appendChild(el("span", "mono f-pk-acc-lbl", `${row.correct}/${row.total} (${row.accuracy_pct}%)`));
      info.appendChild(accTrack);
      left.appendChild(info);
      item.appendChild(left);

      const ftWon = Number(row.transfers_won ?? row.tokens_won ?? 0);
      const right = el("div", "f-pk-tokens mono");
      right.title = `${ftWon} Free Transfer${ftWon === 1 ? "" : "s"} won via Pick'ems`;
      right.appendChild(svgIcon("swap", 13));
      right.appendChild(el("span", "", `+${ftWon} FT`));
      item.appendChild(right);

      rows.appendChild(item);
    });
    lbPanel.appendChild(rows);
  }

  sideCol.appendChild(lbPanel);
  layout.appendChild(sideCol);
  mountEl.appendChild(layout);
}
