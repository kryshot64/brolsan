/**
 * Engaging Tournament Pick'ems & Featured Prize Token Trophy View + League Pick'em Leaderboard.
 * Strict safe DOM APIs only (createElement / textContent).
 */

import {
  clear,
  el,
  friendlyEventLabel,
  getTokenDisplay,
  svgIcon,
} from "./ui_dom.js";
import { sfx } from "./ui_motion.js";

/**
 * Renders Tab 2: Featured Prize Token Trophy Card, Tap-to-Pick Question Cards,
 * and the League Pick'em Bragging-Rights Leaderboard.
 */
export function renderPickemsView(
  mountEl,
  {
    event = null,
    locked = false,
    pickemAnswers = {},
    pickemLeaderboard = [],
    currentUid = null,
    winnerUids = [],
    collusionVoided = false,
    tiebreakerApplied = false,
    onSelectAnswer, // (questionId, optionValue) => void
  }
) {
  clear(mountEl);

  const layout = el("div", "f-pickems-layout");

  // LEFT / TOP: Featured Prize Token + Questions
  const mainCol = el("div", "f-pickems-main");

  // 1. Featured Prize Token Trophy Card
  const tok = event && event.prize_token ? getTokenDisplay(event.prize_token) : null;
  const trophyCard = el("section", `f-trophy-card tone-${tok ? tok.tone : "neutral"}`);

  if (!event) {
    trophyCard.appendChild(el("div", "f-eyebrow mono", "WEEKLY PRIZE TOKEN"));
    trophyCard.appendChild(el("h2", "f-trophy-title", "No Scheduled Tournament Yet"));
    trophyCard.appendChild(
      el("p", "f-trophy-desc", "Once the next tournament is posted, its Featured Prize Token and Pick'em questions will appear here.")
    );
  } else if (tok) {
    const top = el("div", "f-trophy-top");
    const badgeWrap = el("div", `f-trophy-emblem tone-${tok.tone}`);
    badgeWrap.appendChild(svgIcon(tok.icon, 22));
    top.appendChild(badgeWrap);

    const copy = el("div", "f-trophy-copy");
    const kickerRow = el("div", "f-trophy-kickers");
    kickerRow.appendChild(el("span", "f-eyebrow mono", `FEATURED PRIZE · ${friendlyEventLabel(event)}`));
    kickerRow.appendChild(el("span", `f-tag-pill tone-${tok.tone} mono`, tok.badge));
    copy.appendChild(kickerRow);
    copy.appendChild(el("h2", "f-trophy-title", tok.name));
    copy.appendChild(el("p", "f-trophy-desc", tok.desc));
    top.appendChild(copy);
    trophyCard.appendChild(top);

    const foot = el("div", "f-trophy-foot");
    foot.appendChild(svgIcon("trophy", 13, "f-trophy-foot-ico"));
    foot.appendChild(
      el(
        "span",
        "",
        "Won by the #1 Pick'em score in your friend league (numeric tiebreaker breaks ties; unanimous identical 3+ ballots void the token). Pick'ems award 0 direct Fantasy points."
      )
    );
    trophyCard.appendChild(foot);
    if (collusionVoided) {
      trophyCard.appendChild(
        el(
          "div",
          "f-inline-alert is-error",
          "Prize Token voided for this tournament: all active entrants submitted identical Pick'em answers."
        )
      );
    } else if (tiebreakerApplied) {
      trophyCard.appendChild(
        el(
          "div",
          "f-inline-alert",
          "Tied #1 Pick'em score was decided by the numeric tiebreaker."
        )
      );
    }
  } else {
    trophyCard.appendChild(el("div", "f-eyebrow mono", friendlyEventLabel(event)));
    trophyCard.appendChild(el("h2", "f-trophy-title", "No Prize Token Set"));
    trophyCard.appendChild(el("p", "f-trophy-desc", "This tournament doesn't have a Featured Prize Token assigned yet."));
  }
  mainCol.appendChild(trophyCard);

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
        : "Tap your predictions below — changes save together with your squad via the save bar."
    )
  );
  qHead.appendChild(qHeadLeft);

  if (questions.length > 0) {
    const prog = el("div", "f-pickem-progress mono", `${answeredCount} / ${questions.length} picked`);
    if (answeredCount === questions.length) prog.classList.add("is-complete");
    qHead.appendChild(prog);
  }
  qPanel.appendChild(qHead);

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
      (q.options || []).forEach((optVal) => {
        const isSel = picked === optVal;
        const isRight = isGraded && correctVal === optVal;
        const isWrong = isGraded && isSel && correctVal && !isRight;
        const btn = el(
          "button",
          `f-pickem-opt-btn${isSel && !isWrong ? " is-selected" : ""}${isRight ? " is-correct" : ""}${isWrong ? " is-wrong" : ""}`
        );
        btn.type = "button";
        btn.disabled = locked;
        const radio = el("span", "f-opt-dot");
        if (isWrong) {
          radio.appendChild(svgIcon("close", 11));
        } else if (isRight || (isSel && !isGraded)) {
          radio.appendChild(svgIcon("check", 11));
        }
        btn.appendChild(radio);
        btn.appendChild(el("span", "f-opt-label", optVal));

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
      const tbVal = pickemAnswers[tb.id] !== undefined && pickemAnswers[tb.id] !== null ? String(pickemAnswers[tb.id]) : "";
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
      tbInput.placeholder = "Enter numeric tiebreaker prediction…";
      tbInput.value = tbVal;
      tbInput.disabled = locked;
      tbInput.addEventListener("input", () => {
        if (locked) return;
        if (onSelectAnswer) onSelectAnswer(tb.id, tbInput.value.trim());
      });
      tbCard.appendChild(tbInput);
      qList.appendChild(tbCard);
    }

    qPanel.appendChild(qList);
  }
  mainCol.appendChild(qPanel);
  layout.appendChild(mainCol);

  // RIGHT / BOTTOM: League Pick'em Bragging-Rights Leaderboard
  const sideCol = el("aside", "f-pickems-side");
  const lbPanel = el("section", "f-panel");
  const lbHead = el("div", "f-section-head");
  const lbLeft = el("div");
  lbLeft.appendChild(el("h3", "f-section-title", "Pick'em Leaderboard"));
  lbLeft.appendChild(el("p", "f-section-sub", "Bragging rights & Prize Tokens won this split."));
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
      if (wonNow) nameRow.appendChild(el("span", "f-tag-pill tone-lime mono", "Won Token"));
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

      const tokCount = Number(row.tokens_won || 0);
      const right = el("div", "f-pk-tokens mono");
      right.appendChild(svgIcon("trophy", 13));
      right.appendChild(el("span", "", `${tokCount}`));
      item.appendChild(right);

      rows.appendChild(item);
    });
    lbPanel.appendChild(rows);
  }

  sideCol.appendChild(lbPanel);
  layout.appendChild(sideCol);
  mountEl.appendChild(layout);
}
