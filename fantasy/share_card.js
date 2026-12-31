/**
 * 1-Tap Shareable Squad & Matchday Scorecard PNG Generator (Buzernat Fantasy v4.0).
 * Pure Canvas 2D — renders crisp 1080x1350 (4:5) matte Swiss-broadcast cards
 * for instant WhatsApp / Instagram / Messenger sharing via Web Share API (or PNG download fallback).
 */

import {
  IB_STROKE_COLORS,
  debaterIbTier,
  debaterMetalTier,
  debaterStars,
  formatFantasyPoints,
  sanitizeFilenameSlug,
  speakerTierLabel,
} from "./ui_dom.js?v=14";

const W = 1080;
const H = 1350;

const C = {
  bg: "#0C0F14",
  panel: "#13171F",
  elevated: "#1A202B",
  hairline: "#232A36",
  hairlineStrong: "#2E3747",
  text: "#E8EAED",
  textSec: "#9AA4B2",
  textMuted: "#6B7688",
  lime: "#D1D626",
  orange: "#D88230",
  blue: "#23A3DD",
  darkInk: "#111419",
};

function roundRectPath(ctx, x, y, w, h, r) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

function truncateText(ctx, text, maxW) {
  const s = String(text || "");
  if (ctx.measureText(s).width <= maxW) return s;
  let cut = s;
  while (cut.length > 1 && ctx.measureText(`${cut}…`).width > maxW) {
    cut = cut.slice(0, -1);
  }
  return `${cut}…`;
}

function drawBrandRule(ctx) {
  ctx.fillStyle = C.lime;
  ctx.fillRect(0, 0, W / 3, 10);
  ctx.fillStyle = C.orange;
  ctx.fillRect(W / 3, 0, W / 3, 10);
  ctx.fillStyle = C.blue;
  ctx.fillRect((W * 2) / 3, 0, W / 3, 10);
}

function drawStarPolygon(ctx, cx, cy, outerR, innerR, fill, stroke, lineW) {
  ctx.beginPath();
  for (let i = 0; i < 10; i += 1) {
    const r = i % 2 === 0 ? outerR : innerR;
    const ang = -Math.PI / 2 + (i * Math.PI) / 5;
    const x = cx + Math.cos(ang) * r;
    const y = cy + Math.sin(ang) * r;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.lineWidth = lineW;
  ctx.strokeStyle = stroke;
  ctx.lineJoin = "round";
  ctx.stroke();
}

function drawUShield(ctx, cx, cy, scale, debater) {
  const ovr = debater ? Math.round(Number(debater.overall_rating || 0)) : 0;
  const metal = debaterMetalTier(ovr);
  const ibTier = debaterIbTier(debater);
  const stars = debaterStars(debater);

  ctx.save();
  ctx.translate(cx - 60 * scale, cy - 66 * scale);
  ctx.scale(scale, scale);

  // Classic fuller U-shaped crest path (120 x 134 logical coordinates)
  const buildPath = () => {
    ctx.beginPath();
    ctx.moveTo(18, 3);
    ctx.lineTo(102, 3);
    ctx.quadraticCurveTo(116, 3, 116, 17);
    ctx.lineTo(116, 74);
    ctx.bezierCurveTo(116, 105.5, 90.93, 131, 60, 131);
    ctx.bezierCurveTo(29.07, 131, 4, 105.5, 4, 74);
    ctx.lineTo(4, 17);
    ctx.quadraticCurveTo(4, 3, 18, 3);
    ctx.closePath();
  };

  const grad = ctx.createLinearGradient(14, 5, 106, 128);
  if (metal === "gold") {
    grad.addColorStop(0, "#f5dc82");
    grad.addColorStop(0.35, "#d8a532");
    grad.addColorStop(0.78, "#b07c18");
    grad.addColorStop(1, "#7c5209");
  } else if (metal === "silver") {
    grad.addColorStop(0, "#edf2f7");
    grad.addColorStop(0.38, "#c2cedc");
    grad.addColorStop(0.78, "#8a99ad");
    grad.addColorStop(1, "#5b6a7e");
  } else {
    grad.addColorStop(0, "#efc79e");
    grad.addColorStop(0.38, "#c5814b");
    grad.addColorStop(0.78, "#925224");
    grad.addColorStop(1, "#5e2f0f");
  }

  buildPath();
  ctx.fillStyle = grad;
  ctx.fill();

  // Matte diagonal facet highlight clipped inside shield
  ctx.save();
  buildPath();
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(120, 0);
  ctx.lineTo(120, 40);
  ctx.lineTo(0, 66);
  ctx.closePath();
  ctx.fillStyle = "rgba(255,255,255,0.14)";
  ctx.fill();
  ctx.restore();

  // Outer IB-tier border
  buildPath();
  ctx.lineWidth = 5;
  ctx.strokeStyle = IB_STROKE_COLORS[ibTier] || IB_STROKE_COLORS.white;
  ctx.lineJoin = "round";
  ctx.stroke();

  // Championship stars along top rim (filled + blank outline for Tryouts selections)
  if (stars.count > 0) {
    const starColor = stars.kind === "gold" ? "#f5d44f" : "#dce5f0";
    const filledCount = typeof stars.filled === "number" ? stars.filled : stars.count;
    const spacing = stars.count >= 4 ? 22 : 25;
    const startX = 60 - ((stars.count - 1) * spacing) / 2;
    for (let i = 0; i < stars.count; i += 1) {
      const isBlank = i >= filledCount;
      if (isBlank) {
        drawStarPolygon(ctx, startX + i * spacing, -2, 10.5, 4.8, "#0c0f14", "#13171F", 4.6);
        drawStarPolygon(ctx, startX + i * spacing, -2, 10.5, 4.8, "#0c0f14", starColor, 2.6);
      } else {
        drawStarPolygon(ctx, startX + i * spacing, -2, 10.5, 4.8, starColor, "#13171F", 2.4);
      }
    }
  }

  // OVR numeral
  ctx.fillStyle = metal === "silver" ? "#0e141f" : metal === "bronze" ? "#1c0e05" : "#161105";
  ctx.font = `900 ${ovr >= 100 ? 40 : 48}px "Outfit", system-ui, sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(ovr > 0 ? String(ovr) : "-", 60, 72);

  ctx.restore();
}

function drawPill(ctx, x, y, text, { bg, border, color, font = '700 20px "IBM Plex Mono", monospace', padX = 16, h = 38 } = {}) {
  ctx.save();
  ctx.font = font;
  const tw = ctx.measureText(text).width;
  const w = tw + padX * 2;
  roundRectPath(ctx, x, y, w, h, 8);
  ctx.fillStyle = bg || C.bg;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = border || C.hairlineStrong;
  ctx.stroke();
  ctx.fillStyle = color || C.text;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + padX, y + h / 2 + 1);
  ctx.restore();
  return w;
}

function drawFooter(ctx, leftText) {
  const y = H - 72;
  ctx.strokeStyle = C.hairline;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(56, y - 22);
  ctx.lineTo(W - 56, y - 22);
  ctx.stroke();

  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.textMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(leftText, 56, y + 14);

  ctx.fillStyle = C.lime;
  ctx.textAlign = "right";
  ctx.fillText("BUZERNAT.CZ/FANTASY", W - 56, y + 14);
}

async function deliverCanvasPng(canvas, filename, { title, text }) {
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Nepodařilo se vygenerovat obrázek PNG.");

  const file = new File([blob], filename, { type: "image/png" });
  if (
    typeof navigator !== "undefined" &&
    typeof navigator.share === "function" &&
    typeof navigator.canShare === "function" &&
    navigator.canShare({ files: [file] })
  ) {
    try {
      await navigator.share({ files: [file], title, text });
      return "shared";
    } catch (err) {
      if (err && err.name === "AbortError") return "cancelled";
      // Fall through to PNG download on share errors
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 4000);
  return "downloaded";
}

function drawSquadSlotBox(ctx, x, y, w, h, debater, { role, isCaptain = false }) {
  roundRectPath(ctx, x, y, w, h, 18);
  ctx.fillStyle = isCaptain ? "#151c17" : C.panel;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = isCaptain ? "rgba(209,214,38,0.65)" : C.hairlineStrong;
  ctx.stroke();

  // Top accent bar
  ctx.fillStyle = isCaptain ? C.lime : role === "STARTER" ? C.blue : C.hairlineStrong;
  ctx.fillRect(x + 18, y, w - 36, 4);

  // Role & price row
  ctx.font = '700 20px "IBM Plex Mono", monospace';
  ctx.fillStyle = isCaptain ? C.lime : C.textMuted;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(isCaptain ? "★ KAPITÁN (2×)" : role, x + 22, y + 20);

  if (debater) {
    ctx.fillStyle = C.text;
    ctx.textAlign = "right";
    ctx.fillText(`${debater._price.toFixed(1)}M`, x + w - 22, y + 20);

    const shieldScale = isCaptain ? 1.24 : 1.04;
    drawUShield(ctx, x + w / 2, y + (isCaptain ? 142 : 126), shieldScale, debater);

    ctx.font = `800 ${isCaptain ? 32 : 27}px "Outfit", system-ui, sans-serif`;
    ctx.fillStyle = C.text;
    ctx.textAlign = "center";
    ctx.textBaseline = "bottom";
    ctx.fillText(truncateText(ctx, debater.display_name, w - 32), x + w / 2, y + h - 20);
  }
}

/**
 * Generates and shares/downloads a crisp 4:5 PNG card of the manager's 5-debater Fantasy squad.
 */
export async function shareSquadCard({
  starters = [],
  subs = [],
  captainId = null,
  debatersById,
  eventLabel = "Nadcházející turnaj",
  splitLabel = "Zimní půlsezóna",
  leagueName = "",
  managerName = "Trenér",
  totalCost = 0,
}) {
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  drawBrandRule(ctx);

  // Header block
  ctx.font = '700 22px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.blue;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`BUZERNAT FANTASY (${String(splitLabel || "").toUpperCase()})`, 56, 46);

  ctx.font = '900 54px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.text;
  ctx.fillText(truncateText(ctx, `Tým: ${managerName}`, W - 112), 56, 82);

  let px = 56;
  px += drawPill(ctx, px, 158, truncateText(ctx, eventLabel, 460), {
    bg: C.panel,
    border: C.hairlineStrong,
    color: C.text,
  }) + 12;
  if (leagueName) {
    px += drawPill(ctx, px, 158, truncateText(ctx, leagueName, 260), {
      bg: "rgba(35,163,221,0.1)",
      border: "rgba(35,163,221,0.5)",
      color: C.blue,
    }) + 12;
  }
  drawPill(ctx, px, 158, `${Number(totalCost).toFixed(1)}M / 100M`, {
    bg: "rgba(209,214,38,0.1)",
    border: "rgba(209,214,38,0.55)",
    color: C.lime,
  });

  // Resolve 1-2-2 order
  const capIdx = captainId ? starters.indexOf(captainId) : 0;
  const topIdx = capIdx >= 0 ? capIdx : 0;
  const flankIndices = [0, 1, 2].filter((i) => i !== topIdx);

  const capDeb = debatersById && starters[topIdx] ? debatersById.get(starters[topIdx]) : null;
  const f0 = debatersById && starters[flankIndices[0]] ? debatersById.get(starters[flankIndices[0]]) : null;
  const f1 = debatersById && starters[flankIndices[1]] ? debatersById.get(starters[flankIndices[1]]) : null;
  const b0 = debatersById && subs[0] ? debatersById.get(subs[0]) : null;
  const b1 = debatersById && subs[1] ? debatersById.get(subs[1]) : null;

  // Pitch container
  roundRectPath(ctx, 56, 232, W - 112, 996, 24);
  ctx.fillStyle = "#10141C";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = C.hairline;
  ctx.stroke();

  // Row 1: Captain (centered)
  drawSquadSlotBox(ctx, W / 2 - 230, 264, 460, 294, capDeb, { role: "KAPITÁN", isCaptain: true });

  // Row 2: 2 Starters
  const colW = 442;
  drawSquadSlotBox(ctx, 88, 588, colW, 268, f0, { role: "STARTER" });
  drawSquadSlotBox(ctx, W - 88 - colW, 588, colW, 268, f1, { role: "STARTER" });

  // Bench divider
  ctx.strokeStyle = C.hairlineStrong;
  ctx.setLineDash([8, 8]);
  ctx.beginPath();
  ctx.moveTo(88, 886);
  ctx.lineTo(W - 88, 886);
  ctx.stroke();
  ctx.setLineDash([]);

  ctx.font = '700 18px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.textMuted;
  ctx.textAlign = "left";
  ctx.fillText("LAVIČKA (AUTO-NÁHRADA)", 88, 904);

  // Row 3: 2 Bench Subs
  drawSquadSlotBox(ctx, 88, 938, colW, 260, b0, { role: "1. NÁHRADNÍK" });
  drawSquadSlotBox(ctx, W - 88 - colW, 938, colW, 260, b1, { role: "2. NÁHRADNÍK" });

  drawFooter(ctx, `SESTAVA 5 DEBATÉRŮ (${String(managerName || "").toUpperCase()})`);

  const slug = sanitizeFilenameSlug(managerName, "tym", 24);
  return deliverCanvasPng(canvas, `buzernat-tym-${slug}.png`, {
    title: `Tým ${managerName} v Buzernat Fantasy`,
    text: `Moje sestava 5 debatérů na ${eventLabel} (${Number(totalCost).toFixed(1)}M/100M)`,
  });
}

/**
 * Generates and shares/downloads a crisp 4:5 PNG card of a Matchday Scorecard.
 */
export async function shareScorecardCard({
  receipt,
  eventLabel = "Kolo",
  splitLabel = "Zimní půlsezóna",
  leagueName = "",
  managerName = "Trenér",
  rank = null,
  rankDelta = null,
  isMvp = false,
  debatersById = null,
}) {
  if (!receipt) return "cancelled";
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  drawBrandRule(ctx);

  // Header
  ctx.font = '700 22px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.blue;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`VÝSLEDKY KOLA (${String(splitLabel || "").toUpperCase()})`, 56, 46);

  ctx.font = '900 52px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.text;
  ctx.fillText(truncateText(ctx, managerName, 620), 56, 82);

  // Event & League Pills
  let px = 56;
  px += drawPill(ctx, px, 154, truncateText(ctx, eventLabel, 420), {
    bg: C.panel,
    border: C.hairlineStrong,
    color: C.text,
  }) + 12;
  if (leagueName) {
    px += drawPill(ctx, px, 154, truncateText(ctx, leagueName, 260), {
      bg: "rgba(35,163,221,0.1)",
      border: "rgba(35,163,221,0.5)",
      color: C.blue,
    }) + 12;
  }
  if (isMvp) {
    drawPill(ctx, px, 154, "★ MVP KOLA", {
      bg: "rgba(209,214,38,0.16)",
      border: C.lime,
      color: C.lime,
    });
  }

  // Hero Points Box
  roundRectPath(ctx, 56, 224, W - 112, 168, 22);
  ctx.fillStyle = C.panel;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = isMvp ? C.lime : C.hairlineStrong;
  ctx.stroke();

  ctx.font = '700 20px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.textMuted;
  ctx.textAlign = "left";
  ctx.fillText("CELKEM ZA KOLO", 92, 254);

  ctx.font = '900 84px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.lime;
  ctx.fillText(`${formatFantasyPoints(receipt.final_points)} B.`, 92, 286);

  if (rank !== null) {
    ctx.textAlign = "right";
    ctx.font = '800 52px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = rank === 1 ? C.lime : C.text;
    ctx.fillText(`#${rank}`, W - 92, 262);
    if (typeof rankDelta === "number" && rankDelta !== 0) {
      ctx.font = '700 24px "IBM Plex Mono", monospace';
      ctx.fillStyle = rankDelta > 0 ? C.lime : C.orange;
      ctx.fillText(rankDelta > 0 ? `▲ +${rankDelta} POŘADÍ` : `▼ ${rankDelta} POŘADÍ`, W - 92, 330);
    } else {
      ctx.font = '600 20px "IBM Plex Mono", monospace';
      ctx.fillStyle = C.textMuted;
      ctx.fillText("POŘADÍ V LIZE", W - 92, 330);
    }
  }

  // 3 Starter Breakdown Cards
  const starters = Array.isArray(receipt.starters) ? receipt.starters.slice(0, 3) : [];
  let cy = 424;
  const cardH = 224;
  starters.forEach((s) => {
    const deb = debatersById && debatersById.get(s.debater_id);
    const isCap = Boolean(s.is_captain || Number(s.multiplier) > 1);

    roundRectPath(ctx, 56, cy, W - 112, cardH, 20);
    ctx.fillStyle = isCap ? "#151c17" : C.panel;
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = isCap ? "rgba(209,214,38,0.6)" : C.hairlineStrong;
    ctx.stroke();

    if (deb) {
      drawUShield(ctx, 134, cy + cardH / 2 + 4, 0.88, deb);
    }

    ctx.textAlign = "left";
    ctx.textBaseline = "top";
    ctx.font = '800 34px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = C.text;
    ctx.fillText(truncateText(ctx, s.display_name || s.debater_id, 520), 212, cy + 32);

    // Role tag
    let tx = 212;
    const tagY = cy + 80;
    if (isCap) {
      tx += drawPill(ctx, tx, tagY, `${s.multiplier || 2}× KAPITÁN`, {
        bg: "rgba(209,214,38,0.14)",
        border: C.lime,
        color: C.lime,
        font: '700 18px "IBM Plex Mono", monospace',
        padX: 12,
        h: 32,
      }) + 10;
    }

    // Stat pills
    let sx = 212;
    const statY = cy + 132;
    const statPills = [];
    if (s.did_play === false) {
      statPills.push("DNP");
    } else {
      if (Number(s.attendance) > 0) statPills.push(`+${s.attendance} ÚČ.`);
      if (Number(s.speaker_perf) > 0) {
        statPills.push(speakerTierLabel(Number(s.speaker_perf), true).toUpperCase());
      }
      if (Number(s.round_wins) > 0) statPills.push(`+${s.round_wins} V`);
      if (Number(s.tryouts_bonus) > 0) statPills.push(`+${s.tryouts_bonus} TRYOUTS`);
      if (statPills.length === 0) statPills.push("0 B.");
    }
    statPills.forEach((lbl) => {
      sx += drawPill(ctx, sx, statY, lbl, {
        bg: C.bg,
        border: C.hairline,
        color: C.textSec,
        font: '600 18px "IBM Plex Mono", monospace',
        padX: 12,
        h: 34,
      }) + 8;
    });

    // Right points readout
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    ctx.font = '900 54px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = Number(s.final_points) > 0 ? C.lime : C.textMuted;
    ctx.fillText(`${Number(s.final_points) > 0 ? "+" : ""}${s.final_points}`, W - 92, cy + 94);
    if (isCap && Number(s.base_points) > 0) {
      ctx.font = '600 20px "IBM Plex Mono", monospace';
      ctx.fillStyle = C.textMuted;
      ctx.fillText(`${s.base_points} × ${s.multiplier}×`, W - 92, cy + 144);
    }

    cy += cardH + 22;
  });

  // Formula bar
  roundRectPath(ctx, 56, cy + 6, W - 112, 76, 16);
  ctx.fillStyle = "#0F131B";
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = C.hairlineStrong;
  ctx.stroke();

  const pen = Number(receipt.transfer_penalty || 0);
  const wNum = Number(receipt.event_weight || 1);
  const formula =
    wNum === 1 && pen === 0
      ? `TÝM CELKEM`
      : `TÝM ${formatFantasyPoints(receipt.raw_squad_points)}` +
        (wNum !== 1 ? ` × ${wNum}×` : "") +
        (pen > 0 ? ` − ${formatFantasyPoints(pen)} PEN` : "");
  ctx.font = '600 22px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.textSec;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(formula, 84, cy + 44);

  ctx.font = '700 28px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.lime;
  ctx.textAlign = "right";
  ctx.fillText(`${formatFantasyPoints(receipt.final_points)} B.`, W - 84, cy + 44);

  drawFooter(ctx, `${String(eventLabel || "").toUpperCase()} (${String(leagueName || "FANTASY").toUpperCase()})`);

  const slug = sanitizeFilenameSlug(managerName, "vysledky", 24);
  return deliverCanvasPng(canvas, `buzernat-kolo-${slug}.png`, {
    title: `${managerName} získal/a ${formatFantasyPoints(receipt.final_points)} b.`,
    text: `Výsledky kola v Buzernat Fantasy (${managerName}, ${eventLabel})`,
  });
}

/**
 * Generates and shares/downloads a crisp 4:5 Head-to-Head "YOU VS. RIVAL" PNG card.
 */
export async function shareH2HCard({
  myReceipt,
  rivalReceipt,
  myName = "Ty",
  rivalName = "Soupeř",
  eventLabel = "Kolo",
  splitLabel = "Zimní půlsezóna",
  leagueName = "",
  debatersById = null,
}) {
  if (!myReceipt || !rivalReceipt) return "cancelled";
  if (document.fonts && document.fonts.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const canvas = document.createElement("canvas");
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = C.bg;
  ctx.fillRect(0, 0, W, H);
  drawBrandRule(ctx);

  const myPts = Number(myReceipt.final_points || 0);
  const rvPts = Number(rivalReceipt.final_points || 0);
  const diff = Math.round((myPts - rvPts) * 100) / 100;
  const myWin = diff > 0.005;
  const tied = Math.abs(diff) <= 0.005;

  // Header
  ctx.font = '700 22px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.blue;
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  ctx.fillText(`SROVNÁNÍ H2H (${String(splitLabel || "").toUpperCase()})`, 56, 46);

  ctx.font = '900 48px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.text;
  ctx.fillText(truncateText(ctx, `${myName} vs. ${rivalName}`, W - 112), 56, 82);

  let px = 56;
  px += drawPill(ctx, px, 150, truncateText(ctx, eventLabel, 480), {
    bg: C.panel,
    border: C.hairlineStrong,
    color: C.text,
  }) + 12;
  if (leagueName) {
    drawPill(ctx, px, 150, truncateText(ctx, leagueName, 340), {
      bg: "rgba(35,163,221,0.1)",
      border: "rgba(35,163,221,0.5)",
      color: C.blue,
    });
  }

  // Scoreboard Banner
  roundRectPath(ctx, 56, 218, W - 112, 206, 22);
  ctx.fillStyle = C.panel;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.strokeStyle = myWin ? C.lime : tied ? C.blue : C.orange;
  ctx.stroke();

  // Left: You
  ctx.textAlign = "left";
  ctx.font = '700 24px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.textSec;
  ctx.fillText(truncateText(ctx, myName, 360), 92, 248);
  ctx.font = '900 76px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = myWin || tied ? C.lime : C.text;
  ctx.fillText(formatFantasyPoints(myPts), 92, 286);

  // Center VS + Verdict pill
  ctx.textAlign = "center";
  ctx.font = '800 24px "IBM Plex Mono", monospace';
  ctx.fillStyle = C.textMuted;
  ctx.fillText("VS", W / 2, 294);

  const verdictTxt = tied
    ? "REMÍZA"
    : myWin
      ? `${truncateText(ctx, myName.toUpperCase(), 180)} +${formatFantasyPoints(diff)}`
      : `${truncateText(ctx, rivalName.toUpperCase(), 180)} +${formatFantasyPoints(Math.abs(diff))}`;
  ctx.font = '700 20px "IBM Plex Mono", monospace';
  const vw = ctx.measureText(verdictTxt).width + 32;
  drawPill(ctx, W / 2 - vw / 2, 364, verdictTxt, {
    bg: myWin ? "rgba(209,214,38,0.14)" : tied ? "rgba(35,163,221,0.14)" : "rgba(216,130,48,0.14)",
    border: myWin ? C.lime : tied ? C.blue : C.orange,
    color: myWin ? C.lime : tied ? C.blue : C.orange,
    padX: 16,
    h: 38,
  });

  // Right: Rival
  ctx.textAlign = "right";
  ctx.font = '700 24px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = C.textSec;
  ctx.fillText(truncateText(ctx, rivalName, 360), W - 92, 248);
  ctx.font = '900 76px "Outfit", system-ui, sans-serif';
  ctx.fillStyle = !myWin && !tied ? C.orange : C.text;
  ctx.fillText(formatFantasyPoints(rvPts), W - 92, 286);

  // Side-by-side 3-starter columns
  const myStarters = Array.isArray(myReceipt.starters) ? myReceipt.starters.slice(0, 3) : [];
  const rvStarters = Array.isArray(rivalReceipt.starters) ? rivalReceipt.starters.slice(0, 3) : [];
  const myIds = new Set(myStarters.map((s) => s.debater_id));
  const rvIds = new Set(rvStarters.map((s) => s.debater_id));

  const colW = 468;
  const colLeftX = 56;
  const colRightX = W - 56 - colW;
  const cardH = 228;

  const drawH2HColumn = (startersList, x, otherSet) => {
    let y = 462;
    startersList.forEach((s) => {
      const deb = debatersById && debatersById.get(s.debater_id);
      const isCap = Boolean(s.is_captain || Number(s.multiplier) > 1);
      const isShared = otherSet.has(s.debater_id);

      roundRectPath(ctx, x, y, colW, cardH, 18);
      ctx.fillStyle = isCap ? "#151c17" : C.panel;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isCap ? "rgba(209,214,38,0.58)" : isShared ? C.hairline : C.hairlineStrong;
      ctx.stroke();

      if (deb) {
        drawUShield(ctx, x + 64, y + cardH / 2, 0.72, deb);
      }

      ctx.textAlign = "left";
      ctx.textBaseline = "top";
      ctx.font = '800 28px "Outfit", system-ui, sans-serif';
      ctx.fillStyle = isShared ? C.textSec : C.text;
      ctx.fillText(truncateText(ctx, s.display_name || s.debater_id, colW - 140), x + 124, y + 32);

      let tx = x + 124;
      if (isCap) {
        tx += drawPill(ctx, tx, y + 74, `${s.multiplier || 2}× C`, {
          bg: "rgba(209,214,38,0.14)",
          border: C.lime,
          color: C.lime,
          font: '700 16px "IBM Plex Mono", monospace',
          padX: 10,
          h: 28,
        }) + 8;
      }
      if (isShared) {
        drawPill(ctx, tx, y + 74, "SPOLEČNÝ", {
          bg: C.bg,
          border: C.hairline,
          color: C.textMuted,
          font: '600 15px "IBM Plex Mono", monospace',
          padX: 9,
          h: 28,
        });
      }

      ctx.font = '900 44px "Outfit", system-ui, sans-serif';
      ctx.fillStyle = Number(s.final_points) > 0 ? C.lime : C.textMuted;
      ctx.fillText(`${Number(s.final_points) > 0 ? "+" : ""}${s.final_points} b.`, x + 124, y + 128);

      if (isCap && Number(s.base_points) > 0) {
        ctx.font = '600 18px "IBM Plex Mono", monospace';
        ctx.fillStyle = C.textMuted;
        ctx.fillText(`(${s.base_points} × ${s.multiplier}×)`, x + 286, y + 148);
      }

      y += cardH + 20;
    });
  };

  drawH2HColumn(myStarters, colLeftX, rvIds);
  drawH2HColumn(rvStarters, colRightX, myIds);

  drawFooter(ctx, `SROVNÁNÍ H2H (${String(eventLabel || "").toUpperCase()})`);

  const slug = sanitizeFilenameSlug(`${myName}-vs-${rivalName}`, "h2h", 32);
  return deliverCanvasPng(canvas, `buzernat-h2h-${slug}.png`, {
    title: `${myName} (${formatFantasyPoints(myPts)}) vs. ${rivalName} (${formatFantasyPoints(rvPts)})`,
    text: `Srovnání H2H na turnaji ${eventLabel} v Buzernat Fantasy`,
  });
}
