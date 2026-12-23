/* High-DPI client-side HTML5 <canvas> & SVG FIFA crest renderer (zero server uploads) */

(function (global) {
  "use strict";

  // Logical crest box is 720 x 980 centered inside an unclipped bleed frame (832 x 1196)
  // so large championship stars sit cleanly ABOVE the top border (never hiding 1st/2nd/3rd speaker splits)
  // and outer IB border glows never clip.
  const CREST_WIDTH = 720;
  const CREST_HEIGHT = 980;
  const BLEED_X = 56;
  const BLEED_TOP = 160;
  const BLEED_BOTTOM = 56;
  const CANVAS_WIDTH = CREST_WIDTH + BLEED_X * 2; // 832
  const CANVAS_HEIGHT = CREST_HEIGHT + BLEED_TOP + BLEED_BOTTOM; // 1196
  const SVG_VIEWBOX = `${-BLEED_X} ${-BLEED_TOP} ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`;

  const TIER_PALETTES = {
    gold: {
      label: "GOLD",
      bgStops: [
        [0.0, "#fff2bd"],
        [0.28, "#f0c854"],
        [0.64, "#c89224"],
        [1.0, "#7c5209"],
      ],
      trim: "#fff6cf",
      innerStroke: "rgba(63, 40, 4, 0.34)",
      ink: "#1d1404",
      inkMuted: "rgba(29, 20, 4, 0.66)",
      divider: "rgba(29, 20, 4, 0.28)",
      sheen: "rgba(255, 255, 255, 0.24)",
      crestFill: "rgba(29, 20, 4, 0.11)",
    },
    silver: {
      label: "SILVER",
      bgStops: [
        [0.0, "#f8fafc"],
        [0.3, "#d5dfec"],
        [0.66, "#94a3b8"],
        [1.0, "#556478"],
      ],
      trim: "#ffffff",
      innerStroke: "rgba(15, 23, 42, 0.32)",
      ink: "#0f172a",
      inkMuted: "rgba(15, 23, 42, 0.62)",
      divider: "rgba(15, 23, 42, 0.24)",
      sheen: "rgba(255, 255, 255, 0.32)",
      crestFill: "rgba(15, 23, 42, 0.10)",
    },
    bronze: {
      label: "BRONZE",
      bgStops: [
        [0.0, "#fde0c2"],
        [0.3, "#d6925c"],
        [0.66, "#9d5b2b"],
        [1.0, "#5b2d0e"],
      ],
      trim: "#ffebd6",
      innerStroke: "rgba(42, 19, 5, 0.34)",
      ink: "#1f0e04",
      inkMuted: "rgba(31, 14, 4, 0.65)",
      divider: "rgba(31, 14, 4, 0.28)",
      sheen: "rgba(255, 255, 255, 0.20)",
      crestFill: "rgba(31, 14, 4, 0.12)",
    },
  };

  // Czech IB (Individuální body) border tiers:
  // null or <25: white | [25,50): bronze | [50,100): silver | [100,250): glowing gold | >=250: glowing ruby
  const IB_BORDER_STYLES = {
    white: {
      label: "White",
      halo: "rgba(7, 11, 22, 0.92)",
      stroke: "#ffffff",
      highlight: "#f8fafc",
      innerLine: "rgba(15, 23, 42, 0.42)",
      glowOuter: "rgba(255, 255, 255, 0)",
      glowInner: "rgba(255, 255, 255, 0)",
      glowBlurOuter: 0,
      glowBlurInner: 0,
    },
    bronze: {
      label: "Bronze",
      halo: "rgba(38, 15, 4, 0.88)",
      stroke: "#d97742",
      highlight: "#f6b68c",
      innerLine: "rgba(45, 19, 6, 0.45)",
      glowOuter: "rgba(217, 119, 66, 0.34)",
      glowInner: "rgba(246, 182, 140, 0.22)",
      glowBlurOuter: 10,
      glowBlurInner: 4,
    },
    silver: {
      label: "Silver",
      halo: "rgba(15, 23, 42, 0.88)",
      stroke: "#d6e2f0",
      highlight: "#ffffff",
      innerLine: "rgba(30, 41, 59, 0.46)",
      glowOuter: "rgba(203, 213, 225, 0.54)",
      glowInner: "rgba(241, 245, 249, 0.38)",
      glowBlurOuter: 15,
      glowBlurInner: 6,
    },
    gold: {
      label: "Glowing Gold",
      halo: "rgba(66, 32, 6, 0.78)",
      stroke: "#ffd53d",
      highlight: "#fff7c2",
      innerLine: "rgba(92, 48, 5, 0.42)",
      glowOuter: "rgba(245, 158, 11, 0.85)",
      glowInner: "rgba(253, 224, 71, 0.92)",
      glowBlurOuter: 30,
      glowBlurInner: 14,
    },
    ruby: {
      label: "Glowing Ruby",
      halo: "rgba(69, 6, 20, 0.88)",
      stroke: "#ff2957",
      highlight: "#ff99af",
      innerLine: "rgba(88, 10, 26, 0.46)",
      glowOuter: "rgba(225, 29, 72, 0.88)",
      glowInner: "rgba(255, 41, 87, 0.96)",
      glowBlurOuter: 32,
      glowBlurInner: 15,
    },
  };

  // Maps all KP, WSDC, and BP speaking positions to 1st / 2nd / 3rd speaker role
  const FIRST_POSITIONS = new Set(["A1", "N1", "1st", "PM", "LO", "MG", "MO"]);
  const SECOND_POSITIONS = new Set(["A2", "N2", "2nd", "DPM", "DLO", "GW", "OW"]);
  const THIRD_POSITIONS = new Set(["A3", "N3", "3rd"]);

  function getTierKey(overallRating) {
    if (overallRating >= 85) return "gold";
    if (overallRating >= 75) return "silver";
    return "bronze";
  }

  function getIbTier(debater) {
    if (debater && typeof debater.ib_tier === "string" && debater.ib_tier in IB_BORDER_STYLES) {
      return debater.ib_tier;
    }
    const ib = debater && debater.total_ib;
    if (typeof ib !== "number" || !Number.isFinite(ib) || ib < 25) return "white";
    if (ib < 50) return "bronze";
    if (ib < 100) return "silver";
    if (ib < 250) return "gold";
    return "ruby";
  }

  function getIbTierLabel(ibTier) {
    return (IB_BORDER_STYLES[ibTier] || IB_BORDER_STYLES.white).label;
  }

  function getStarDisplay(debater) {
    const wsdc = Math.max(0, Math.floor(Number(debater && debater.wsdc_count) || 0));
    const euro = Math.max(0, Math.floor(Number(debater && debater.eurosdc_count) || 0));
    if (wsdc >= 1) return { kind: "gold", count: wsdc };
    if (euro >= 1) return { kind: "silver", count: 1 };
    return { kind: "none", count: 0 };
  }

  function getSpeakerRole(debater) {
    const pos = (debater && debater.positions_spoken) || {};
    let c1 = 0;
    let c2 = 0;
    let c3 = 0;
    for (const [label, count] of Object.entries(pos)) {
      const n = Number(count) || 0;
      if (n <= 0) continue;
      if (FIRST_POSITIONS.has(label)) c1 += n;
      else if (SECOND_POSITIONS.has(label)) c2 += n;
      else if (THIRD_POSITIONS.has(label)) c3 += n;
    }
    if (c3 > c1 && c3 > c2) return 3;
    if (c2 > c1 && c2 >= c3) return 2;
    return 1;
  }

  function getSpeakerRoleLabel(role) {
    if (role === 3) return "3rd speaker (thirds border)";
    if (role === 2) return "2nd speaker (halves border)";
    return "1st speaker (continuous border)";
  }

  function getInitials(displayName) {
    const parts = String(displayName || "")
      .trim()
      .split(/\s+/)
      .filter(Boolean);
    if (parts.length === 0) return "K";
    if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
    return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
  }

  function formatStatValue(val) {
    return typeof val === "number" && Number.isFinite(val) ? String(Math.round(val)) : "??";
  }

  // Exact De Casteljau cubic Bezier subdivision so split border segments trace
  // the curved-U bottom silhouette with mathematical precision.
  function lerpPt(a, b, t) {
    return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  }

  function splitCubic(p0, p1, p2, p3, t) {
    const q0 = lerpPt(p0, p1, t);
    const q1 = lerpPt(p1, p2, t);
    const q2 = lerpPt(p2, p3, t);
    const r0 = lerpPt(q0, q1, t);
    const r1 = lerpPt(q1, q2, t);
    const s = lerpPt(r0, r1, t);
    return {
      first: [p0, q0, r0, s],
      second: [s, r1, q2, p3],
    };
  }

  function fmt(n) {
    return Number(n.toFixed(2));
  }

  // Previous badge silhouette: rounded-top corners + straight sides + wide curved-U bottom
  // (matches original border-radius: 28px 28px 160px 160px / 28px 28px 135px 135px in 720 x 980 space)
  function crestGeometry() {
    const left = 20;
    const right = CREST_WIDTH - 20; // 700
    const top = 16;
    const bottom = CREST_HEIGHT - 16; // 964
    const cx = CREST_WIDTH / 2; // 360
    const rTop = 68;
    const rx = (right - left) / 2; // 340
    const ry = 312;
    const sideEndY = bottom - ry; // 652
    const k = 0.55228475;

    // Right quarter-ellipse cubic from (right, sideEndY) -> (cx, bottom)
    const rightCurve = [
      [right, sideEndY],
      [right, sideEndY + k * ry],
      [cx + k * rx, bottom],
      [cx, bottom],
    ];
    // Left quarter-ellipse cubic from (cx, bottom) -> (left, sideEndY)
    const leftCurve = [
      [cx, bottom],
      [cx - k * rx, bottom],
      [left, sideEndY + k * ry],
      [left, sideEndY],
    ];

    return { left, right, top, bottom, cx, rTop, rx, ry, sideEndY, rightCurve, leftCurve };
  }

  function buildFullCrestPathSvg() {
    const g = crestGeometry();
    const rc = g.rightCurve;
    const lc = g.leftCurve;
    return (
      `M ${fmt(g.cx)} ${fmt(g.top)} ` +
      `L ${fmt(g.right - g.rTop)} ${fmt(g.top)} ` +
      `Q ${fmt(g.right)} ${fmt(g.top)} ${fmt(g.right)} ${fmt(g.top + g.rTop)} ` +
      `L ${fmt(g.right)} ${fmt(g.sideEndY)} ` +
      `C ${fmt(rc[1][0])} ${fmt(rc[1][1])} ${fmt(rc[2][0])} ${fmt(rc[2][1])} ${fmt(rc[3][0])} ${fmt(rc[3][1])} ` +
      `C ${fmt(lc[1][0])} ${fmt(lc[1][1])} ${fmt(lc[2][0])} ${fmt(lc[2][1])} ${fmt(lc[3][0])} ${fmt(lc[3][1])} ` +
      `L ${fmt(g.left)} ${fmt(g.top + g.rTop)} ` +
      `Q ${fmt(g.left)} ${fmt(g.top)} ${fmt(g.left + g.rTop)} ${fmt(g.top)} Z`
    );
  }

  function buildBorderPathsSvg(role) {
    // Returns SVG path `d` strings in 720x980 crest coordinates:
    // role 1: 1 continuous border
    // role 2: 2 halves (right half + left half, split cleanly at top-center & bottom-center)
    // role 3: 3 thirds (top-middle crown + right side + left side)
    if (role === 1) {
      return [buildFullCrestPathSvg()];
    }

    const g = crestGeometry();
    // Trim 8% off the bottom tip of each bottom curve so there is a crisp gap at bottom center
    const rightTrim = splitCubic(g.rightCurve[0], g.rightCurve[1], g.rightCurve[2], g.rightCurve[3], 0.915).first;
    const leftTrim = splitCubic(g.leftCurve[0], g.leftCurve[1], g.leftCurve[2], g.leftCurve[3], 0.085).second;

    if (role === 2) {
      const topGap = 32;
      const rightHalf =
        `M ${fmt(g.cx + topGap)} ${fmt(g.top)} ` +
        `L ${fmt(g.right - g.rTop)} ${fmt(g.top)} ` +
        `Q ${fmt(g.right)} ${fmt(g.top)} ${fmt(g.right)} ${fmt(g.top + g.rTop)} ` +
        `L ${fmt(g.right)} ${fmt(g.sideEndY)} ` +
        `C ${fmt(rightTrim[1][0])} ${fmt(rightTrim[1][1])} ${fmt(rightTrim[2][0])} ${fmt(rightTrim[2][1])} ${fmt(rightTrim[3][0])} ${fmt(rightTrim[3][1])}`;

      const leftHalf =
        `M ${fmt(leftTrim[0][0])} ${fmt(leftTrim[0][1])} ` +
        `C ${fmt(leftTrim[1][0])} ${fmt(leftTrim[1][1])} ${fmt(leftTrim[2][0])} ${fmt(leftTrim[2][1])} ${fmt(leftTrim[3][0])} ${fmt(leftTrim[3][1])} ` +
        `L ${fmt(g.left)} ${fmt(g.top + g.rTop)} ` +
        `Q ${fmt(g.left)} ${fmt(g.top)} ${fmt(g.left + g.rTop)} ${fmt(g.top)} ` +
        `L ${fmt(g.cx - topGap)} ${fmt(g.top)}`;

      return [rightHalf, leftHalf];
    }

    // role === 3: Middle crown (top), Right side, Left side
    const crownHalf = 204; // middle bar spans x = 156..564
    const shoulderGap = 46; // crisp shoulder gaps at x = 110..156 and x = 564..610

    const middleCrown = `M ${fmt(g.cx - crownHalf)} ${fmt(g.top)} L ${fmt(g.cx + crownHalf)} ${fmt(g.top)}`;

    const rightThird =
      `M ${fmt(g.cx + crownHalf + shoulderGap)} ${fmt(g.top)} ` +
      `L ${fmt(g.right - g.rTop)} ${fmt(g.top)} ` +
      `Q ${fmt(g.right)} ${fmt(g.top)} ${fmt(g.right)} ${fmt(g.top + g.rTop)} ` +
      `L ${fmt(g.right)} ${fmt(g.sideEndY)} ` +
      `C ${fmt(rightTrim[1][0])} ${fmt(rightTrim[1][1])} ${fmt(rightTrim[2][0])} ${fmt(rightTrim[2][1])} ${fmt(rightTrim[3][0])} ${fmt(rightTrim[3][1])}`;

    const leftThird =
      `M ${fmt(leftTrim[0][0])} ${fmt(leftTrim[0][1])} ` +
      `C ${fmt(leftTrim[1][0])} ${fmt(leftTrim[1][1])} ${fmt(leftTrim[2][0])} ${fmt(leftTrim[2][1])} ${fmt(leftTrim[3][0])} ${fmt(leftTrim[3][1])} ` +
      `L ${fmt(g.left)} ${fmt(g.top + g.rTop)} ` +
      `Q ${fmt(g.left)} ${fmt(g.top)} ${fmt(g.left + g.rTop)} ${fmt(g.top)} ` +
      `L ${fmt(g.cx - crownHalf - shoulderGap)} ${fmt(g.top)}`;

    return [middleCrown, rightThird, leftThird];
  }

  function computeStarPositions(count) {
    if (count <= 0) return [];
    const cx = CREST_WIDTH / 2; // 360
    // Center at y = -58 places star feet at y ~ -6, cleanly ABOVE the upper border rim (y = 5..27)
    // so 1st/2nd/3rd speaker border splits remain 100% visible.
    // 1 star has outer radius 64 (~122px wide = ~1/5 of upper edge); 4 stars span the full upper edge (89..631).
    const baseY = -58;
    let radius = 64;
    let spacing = 148;
    if (count === 3) {
      spacing = 144;
    } else if (count === 4) {
      spacing = 140;
    } else if (count > 4) {
      spacing = Math.max(82, 540 / count);
      radius = Math.min(64, spacing * 0.46);
    }

    const totalW = (count - 1) * spacing;
    const startX = cx - totalW / 2;
    const out = [];
    for (let i = 0; i < count; i += 1) {
      const x = startX + i * spacing;
      // Subtle proud arch on 3+ stars while staying anchored over the upper border
      const normDist = count > 1 ? Math.abs((i / (count - 1)) * 2 - 1) : 0;
      const archLift = count >= 3 ? (1 - normDist * normDist) * 6 : 0;
      out.push({ x, y: baseY - archLift, r: radius });
    }
    return out;
  }

  function starPolygonPoints(cx, cy, outerR, innerR) {
    const pts = [];
    for (let i = 0; i < 10; i += 1) {
      const angle = -Math.PI / 2 + (i * Math.PI) / 5;
      const r = i % 2 === 0 ? outerR : innerR;
      pts.push([cx + Math.cos(angle) * r, cy + Math.sin(angle) * r]);
    }
    return pts;
  }

  function buildStarsSvg(starDisplay, idPrefix) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) {
      return "";
    }
    const isGold = starDisplay.kind === "gold";
    const gradId = `${idPrefix}-star-grad-${starDisplay.kind}`;
    const strokeColor = isGold ? "#5a2d02" : "#1e293b";
    const innerStroke = isGold ? "rgba(255, 251, 214, 0.72)" : "rgba(255, 255, 255, 0.8)";
    const stops = isGold
      ? `<stop offset="0%" stop-color="#fffbe0"/><stop offset="38%" stop-color="#facc15"/><stop offset="78%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/>`
      : `<stop offset="0%" stop-color="#ffffff"/><stop offset="42%" stop-color="#dbe4f0"/><stop offset="80%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#475569"/>`;

    const positions = computeStarPositions(starDisplay.count);
    const polygons = positions
      .map((pos) => {
        const pts = starPolygonPoints(pos.x, pos.y, pos.r, pos.r * 0.43)
          .map(([px, py]) => `${fmt(px)},${fmt(py)}`)
          .join(" ");
        const innerPts = starPolygonPoints(pos.x, pos.y, pos.r * 0.78, pos.r * 0.34)
          .map(([px, py]) => `${fmt(px)},${fmt(py)}`)
          .join(" ");
        return (
          `<polygon points="${pts}" fill="url(#${gradId})" stroke="${strokeColor}" stroke-width="5.2" stroke-linejoin="round" />` +
          `<polygon points="${innerPts}" fill="none" stroke="${innerStroke}" stroke-width="1.8" stroke-linejoin="round" />`
        );
      })
      .join("");

    return `
      <defs>
        <linearGradient id="${gradId}" x1="0%" y1="0%" x2="0%" y2="100%">
          ${stops}
        </linearGradient>
      </defs>
      <g class="shield-stars-group star-kind-${starDisplay.kind}">${polygons}</g>
    `;
  }

  function drawStarsOnCanvas(ctx, starDisplay) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) return;
    const isGold = starDisplay.kind === "gold";
    const positions = computeStarPositions(starDisplay.count);

    ctx.save();
    for (const pos of positions) {
      const pts = starPolygonPoints(pos.x, pos.y, pos.r, pos.r * 0.43);

      ctx.save();
      ctx.shadowColor = isGold ? "rgba(250, 204, 21, 0.88)" : "rgba(226, 232, 240, 0.78)";
      ctx.shadowBlur = isGold ? 22 : 16;
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 3;

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();

      const grad = ctx.createLinearGradient(pos.x, pos.y - pos.r, pos.x, pos.y + pos.r);
      if (isGold) {
        grad.addColorStop(0.0, "#fffbe0");
        grad.addColorStop(0.38, "#facc15");
        grad.addColorStop(0.78, "#d97706");
        grad.addColorStop(1.0, "#92400e");
      } else {
        grad.addColorStop(0.0, "#ffffff");
        grad.addColorStop(0.42, "#dbe4f0");
        grad.addColorStop(0.8, "#94a3b8");
        grad.addColorStop(1.0, "#475569");
      }
      ctx.fillStyle = grad;
      ctx.fill();

      ctx.shadowColor = "transparent";
      ctx.shadowBlur = 0;
      ctx.lineWidth = 5.2;
      ctx.lineJoin = "round";
      ctx.strokeStyle = isGold ? "#5a2d02" : "#1e293b";
      ctx.stroke();

      // Inner specular bevel facet
      const innerPts = starPolygonPoints(pos.x, pos.y, pos.r * 0.78, pos.r * 0.34);
      ctx.beginPath();
      ctx.moveTo(innerPts[0][0], innerPts[0][1]);
      for (let i = 1; i < innerPts.length; i += 1) {
        ctx.lineTo(innerPts[i][0], innerPts[i][1]);
      }
      ctx.closePath();
      ctx.lineWidth = 1.8;
      ctx.strokeStyle = isGold ? "rgba(255, 251, 214, 0.72)" : "rgba(255, 255, 255, 0.8)";
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  function strokeIbRoleBorderOnCanvas(ctx, role, ibTier) {
    const paths = buildBorderPathsSvg(role);
    const style = IB_BORDER_STYLES[ibTier] || IB_BORDER_STYLES.white;
    const pathObjs = paths.map((d) => new Path2D(d));

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Pass 1: Unclipped outer silhouette glow (multi-pass for gold/ruby luminance)
    if (style.glowBlurOuter > 0) {
      ctx.save();
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = 14;
      ctx.shadowColor = style.glowOuter;
      ctx.shadowBlur = style.glowBlurOuter;
      for (const p of pathObjs) ctx.stroke(p);
      if (ibTier === "gold" || ibTier === "ruby") {
        ctx.shadowColor = style.glowInner;
        ctx.shadowBlur = style.glowBlurInner;
        for (const p of pathObjs) ctx.stroke(p);
      }
      ctx.restore();
    }

    // Pass 2: Dark contrast halo so even white borders stay razor-crisp on any background
    ctx.lineWidth = 22;
    ctx.strokeStyle = style.halo;
    for (const p of pathObjs) ctx.stroke(p);

    // Pass 3: Primary IB-colored border stroke
    ctx.lineWidth = 13.5;
    ctx.strokeStyle = style.stroke;
    for (const p of pathObjs) ctx.stroke(p);

    // Pass 4: Specular metallic inner ridge
    ctx.lineWidth = 4.2;
    ctx.strokeStyle = style.highlight;
    for (const p of pathObjs) ctx.stroke(p);

    ctx.restore();
  }

  function drawGeometricFoil(ctx, w, h, sheenColor) {
    ctx.save();
    ctx.fillStyle = sheenColor;
    ctx.beginPath();
    ctx.moveTo(0, h * 0.12);
    ctx.lineTo(w * 0.72, 0);
    ctx.lineTo(w, h * 0.22);
    ctx.lineTo(w * 0.28, h * 0.56);
    ctx.closePath();
    ctx.fill();

    ctx.beginPath();
    ctx.moveTo(w * 0.55, h * 0.42);
    ctx.lineTo(w, h * 0.28);
    ctx.lineTo(w, h * 0.72);
    ctx.lineTo(w * 0.18, h * 0.95);
    ctx.closePath();
    ctx.globalAlpha = 0.55;
    ctx.fill();
    ctx.restore();
  }

  function drawPortraitImage(ctx, img, w, h, options) {
    const zoom = options && typeof options.zoom === "number" ? options.zoom : 1.05;
    const offsetY = options && typeof options.offsetY === "number" ? options.offsetY : -0.04;

    const boxX = w * 0.34;
    const boxY = h * 0.085;
    const boxW = w * 0.56;
    const boxH = h * 0.435;

    const off = document.createElement("canvas");
    off.width = Math.round(boxW);
    off.height = Math.round(boxH);
    const octx = off.getContext("2d");

    const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
    const boxRatio = off.width / off.height;
    let drawW;
    let drawH;
    if (imgRatio > boxRatio) {
      drawH = off.height * zoom;
      drawW = drawH * imgRatio;
    } else {
      drawW = off.width * zoom;
      drawH = drawW / imgRatio;
    }
    const dx = (off.width - drawW) / 2;
    const dy = (off.height - drawH) * 0.35 + offsetY * off.height;

    octx.save();
    octx.beginPath();
    octx.roundRect(0, 0, off.width, off.height, 26);
    octx.clip();
    octx.drawImage(img, dx, dy, drawW, drawH);

    octx.globalCompositeOperation = "destination-in";
    const maskGrad = octx.createLinearGradient(0, 0, 0, off.height);
    maskGrad.addColorStop(0.0, "rgba(0,0,0,1)");
    maskGrad.addColorStop(0.76, "rgba(0,0,0,1)");
    maskGrad.addColorStop(1.0, "rgba(0,0,0,0)");
    octx.fillStyle = maskGrad;
    octx.fillRect(0, 0, off.width, off.height);
    octx.restore();

    ctx.drawImage(off, boxX, boxY);
  }

  function drawMonogramCrest(ctx, displayName, w, h, palette) {
    const cx = w * 0.62;
    const cy = h * 0.305;
    const radius = w * 0.185;

    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, radius, 0, Math.PI * 2);
    ctx.fillStyle = palette.crestFill;
    ctx.fill();
    ctx.lineWidth = 4;
    ctx.strokeStyle = palette.divider;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(cx, cy, radius * 0.84, 0, Math.PI * 2);
    ctx.lineWidth = 2;
    ctx.strokeStyle = palette.innerStroke;
    ctx.stroke();

    ctx.fillStyle = palette.ink;
    ctx.font = '900 94px "Outfit", system-ui, sans-serif';
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(getInitials(displayName), cx, cy + 4);
    ctx.restore();
  }

  function drawFittedName(ctx, name, cx, y, maxWidth, palette) {
    ctx.save();
    ctx.fillStyle = palette.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const upper = String(name || "").toUpperCase();
    let fontSize = 50;
    while (fontSize > 26) {
      ctx.font = `800 ${fontSize}px "Outfit", system-ui, sans-serif`;
      if (ctx.measureText(upper).width <= maxWidth) break;
      fontSize -= 2;
    }
    ctx.fillText(upper, cx, y, maxWidth);
    ctx.restore();
  }

  function renderFifaCardCanvas(canvas, debater, options) {
    if (canvas.width !== CANVAS_WIDTH || canvas.height !== CANVAS_HEIGHT) {
      canvas.width = CANVAS_WIDTH;
      canvas.height = CANVAS_HEIGHT;
    }

    const ctx = canvas.getContext("2d");
    const w = CREST_WIDTH;
    const h = CREST_HEIGHT;
    const tierKey = getTierKey(debater.overall_rating || 0);
    const ibTier = getIbTier(debater);
    const palette = TIER_PALETTES[tierKey];
    const role = getSpeakerRole(debater);
    const starDisplay = getStarDisplay(debater);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(BLEED_X, BLEED_TOP);

    // 1. Crest fill & clip (rounded-top, wide curved-U bottom silhouette)
    const fullCrestPath = new Path2D(buildFullCrestPathSvg());
    ctx.save();
    const bgGrad = ctx.createLinearGradient(0, 0, w, h);
    for (const [stop, color] of palette.bgStops) {
      bgGrad.addColorStop(stop, color);
    }
    ctx.fillStyle = bgGrad;
    ctx.fill(fullCrestPath);

    ctx.clip(fullCrestPath);
    drawGeometricFoil(ctx, w, h, palette.sheen);

    // 2. Portrait photo OR circular monogram crest
    if (options && options.photoImage) {
      drawPortraitImage(ctx, options.photoImage, w, h, options);
    } else {
      drawMonogramCrest(ctx, debater.display_name, w, h, palette);
    }

    // 3. Top-left OVR + SCORE label + card metal tier (auto-fits 3-digit 100+ ratings)
    const leftX = w * 0.22;
    const ovrStr = String(debater.overall_rating);
    ctx.fillStyle = palette.ink;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";
    ctx.font = ovrStr.length >= 3
      ? '900 98px "Outfit", system-ui, sans-serif'
      : '900 124px "Outfit", system-ui, sans-serif';
    ctx.fillText(ovrStr, leftX, h * 0.248);

    ctx.font = '800 30px "Outfit", system-ui, sans-serif';
    ctx.fillText("SCORE", leftX, h * 0.300);

    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(leftX - 46, h * 0.320);
    ctx.lineTo(leftX + 46, h * 0.320);
    ctx.stroke();

    ctx.fillStyle = palette.inkMuted;
    ctx.font = '800 20px "Outfit", system-ui, sans-serif';
    ctx.fillText(palette.label, leftX, h * 0.354);

    // 4. Center Nameplate
    const nameY = h * 0.575;
    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w * 0.12, nameY - 46);
    ctx.lineTo(w * 0.88, nameY - 46);
    ctx.moveTo(w * 0.12, nameY + 46);
    ctx.lineTo(w * 0.88, nameY + 46);
    ctx.stroke();

    drawFittedName(ctx, debater.display_name, w / 2, nameY + 2, w * 0.74, palette);

    // 5. Lower 2x2 FIFA Stat Grid:
    //    Row 1: KP (left) | BP (right)
    //    Row 2: WS (left) | RP (right)
    const fr = debater.format_ratings || {};
    const statRows = [
      { key: "KP", val: formatStatValue(fr.KP), col: 0, row: 0 },
      { key: "BP", val: formatStatValue(fr.BP), col: 1, row: 0 },
      { key: "WS", val: formatStatValue(fr.WSDC), col: 0, row: 1 },
      { key: "RP", val: formatStatValue(fr.RP), col: 1, row: 1 },
    ];

    const gridTop = h * 0.71;
    const rowGap = 80;

    ctx.strokeStyle = palette.divider;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(w / 2, gridTop - 38);
    ctx.lineTo(w / 2, gridTop + rowGap + 30);
    ctx.stroke();

    for (const st of statRows) {
      const centerCol = st.col === 0 ? w * 0.315 : w * 0.685;
      const yPos = gridTop + st.row * rowGap;
      const isMissing = st.val === "??";

      ctx.textBaseline = "middle";
      ctx.font = st.val.length >= 3
        ? '900 46px "Outfit", system-ui, sans-serif'
        : '900 56px "Outfit", system-ui, sans-serif';
      ctx.fillStyle = isMissing ? palette.inkMuted : palette.ink;
      ctx.textAlign = "right";
      ctx.fillText(st.val, centerCol - 10, yPos);

      ctx.font = '700 34px "Outfit", system-ui, sans-serif';
      ctx.fillStyle = palette.inkMuted;
      ctx.textAlign = "left";
      ctx.fillText(st.key, centerCol + 12, yPos + 2);
    }

    ctx.restore();

    // 6. IB-colored & glowing speaker-role border (unclipped)
    strokeIbRoleBorderOnCanvas(ctx, role, ibTier);

    // 7. Centered top championship stars (WSDC gold overrides EuroSDC silver)
    drawStarsOnCanvas(ctx, starDisplay);

    ctx.restore();
  }

  global.FifaCardRenderer = {
    CREST_WIDTH,
    CREST_HEIGHT,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    SVG_VIEWBOX,
    IB_BORDER_STYLES,
    getTierKey,
    getIbTier,
    getIbTierLabel,
    getStarDisplay,
    getSpeakerRole,
    getSpeakerRoleLabel,
    getInitials,
    formatStatValue,
    buildFullCrestPathSvg,
    buildBorderPathsSvg,
    buildStarsSvg,
    renderFifaCardCanvas,
  };
})(window);
