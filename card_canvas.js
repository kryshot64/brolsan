/* High-DPI client-side HTML5 <canvas> & SVG FIFA crest renderer (zero server uploads) */

(function (global) {
  "use strict";

  // Logical crest box is 720 x 980 centered inside an unclipped bleed frame (856 x 1240 base)
  // so large championship stars sit cleanly ABOVE the top border (never hiding 1st/2nd/3rd speaker splits)
  // and wide-spaced Ruby concentric rings + deep crimson aura never clip.
  const CREST_WIDTH = 720;
  const CREST_HEIGHT = 980;
  const BLEED_X = 68;
  const BLEED_TOP = 192;
  const BLEED_BOTTOM = 68;
  const CANVAS_WIDTH = CREST_WIDTH + BLEED_X * 2; // 856
  const CANVAS_HEIGHT = CREST_HEIGHT + BLEED_TOP + BLEED_BOTTOM; // 1240
  const SVG_VIEWBOX = `${-BLEED_X} ${-BLEED_TOP} ${CANVAS_WIDTH} ${CANVAS_HEIGHT}`;
  // Equal, generous spacing for thick heavyweight neon Ruby rings
  const RUBY_RING_OFFSETS = [0, 56, 112];
  const RUBY_RING_STEP = 56;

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
  // null or <25: black/none (tier key "white") | [25,50): bronze | [50,100): silver | [100,250): glowing gold | >=250: glowing ruby
  const IB_BORDER_STYLES = {
    white: {
      label: "None",
      halo: "rgba(7, 11, 22, 0.92)",
      stroke: "#090c12",
      highlight: "rgba(9, 12, 18, 0)",
      innerLine: "rgba(15, 23, 42, 0.45)",
      glowOuter: "rgba(0, 0, 0, 0)",
      glowInner: "rgba(0, 0, 0, 0)",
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
      halo: "rgba(52, 4, 16, 0.92)",
      stroke: "#ff2457",
      highlight: "#ffa8be",
      innerLine: "rgba(88, 10, 26, 0.46)",
      glowOuter: "rgba(225, 29, 72, 0.94)",
      glowInner: "rgba(255, 41, 87, 0.98)",
      glowBlurOuter: 42,
      glowBlurInner: 18,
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

  function getRubyRingCount(debater) {
    const ib = debater && debater.total_ib;
    if (typeof ib !== "number" || !Number.isFinite(ib) || ib < 250) return 0;
    if (ib >= 1000) return 3;
    if (ib >= 500) return 2;
    return 1;
  }

  function getIbTierLabel(ibTier) {
    return (IB_BORDER_STYLES[ibTier] || IB_BORDER_STYLES.white).label;
  }

  function getStarDisplay(debater) {
    const wsdc = Math.max(0, Math.floor(Number(debater && debater.wsdc_count) || 0));
    const pendingWsdc = Math.max(0, Math.floor(Number(debater && debater.pending_wsdc_count) || 0));
    const euro = Math.max(0, Math.floor(Number(debater && debater.eurosdc_count) || 0));
    const pendingEuro = Math.max(0, Math.floor(Number(debater && debater.pending_eurosdc_count) || 0));
    if (wsdc >= 1 || pendingWsdc >= 1) {
      return { kind: "gold", count: wsdc + pendingWsdc, filled: wsdc, blank: pendingWsdc };
    }
    if (euro >= 1) {
      // One silver star per profile rule: already competed at EuroSDC -> no blank silver star
      return { kind: "silver", count: 1, filled: 1, blank: 0 };
    }
    if (pendingEuro >= 1) {
      return { kind: "silver", count: 1, filled: 0, blank: 1 };
    }
    return { kind: "none", count: 0, filled: 0, blank: 0 };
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
  // expand > 0 generates exact concentric outer offset rings for 500+ and 1000+ IB Ruby crests.
  function crestGeometry(expand = 0) {
    const e = Number(expand) || 0;
    const left = 20 - e;
    const right = CREST_WIDTH - 20 + e;
    const top = 16 - e;
    const bottom = CREST_HEIGHT - 16 + e;
    const cx = CREST_WIDTH / 2; // 360
    const rTop = 68 + e;
    const rx = (right - left) / 2;
    const ry = 312 + e;
    const sideEndY = bottom - ry;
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

  function buildFullCrestPathSvg(expand = 0) {
    const g = crestGeometry(expand);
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

  function buildBorderPathsSvg(role, expand = 0) {
    // Returns SVG path `d` strings in 720x980 crest coordinates (expanded outward by `expand` px):
    // role 1: 1 continuous border
    // role 2: 2 halves (right half + left half, split cleanly at top-center & bottom-center)
    // role 3: 3 thirds (top-middle crown + right side + left side)
    if (role === 1) {
      return [buildFullCrestPathSvg(expand)];
    }

    const g = crestGeometry(expand);
    // Trim 8.5% off the bottom tip of each bottom curve so there is a crisp gap at bottom center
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

  function getCanvasMetrics(ringCount) {
    const count = Math.max(1, Math.min(3, Math.floor(Number(ringCount) || 1)));
    if (count === 3) {
      const bx = 216;
      const bt = 256;
      const bb = 216;
      return { bleedX: bx, bleedTop: bt, bleedBottom: bb, width: CREST_WIDTH + bx * 2, height: CREST_HEIGHT + bt + bb };
    }
    if (count === 2) {
      const bx = 148;
      const bt = 216;
      const bb = 148;
      return { bleedX: bx, bleedTop: bt, bleedBottom: bb, width: CREST_WIDTH + bx * 2, height: CREST_HEIGHT + bt + bb };
    }
    return { bleedX: BLEED_X, bleedTop: BLEED_TOP, bleedBottom: BLEED_BOTTOM, width: CANVAS_WIDTH, height: CANVAS_HEIGHT };
  }

  function buildBorderRingSpecs(role, ringCount = 1, ibTier = "white") {
    // ringCount: 1 (standard / 250-500 Ruby), 2 (500-1000 Ruby), 3 (1000+ Ruby)
    // All Ruby rings share the same heavy neon-tube width for maximum weight and aura.
    const isRuby = ibTier === "ruby";
    const count = isRuby ? Math.max(1, Math.min(3, Math.floor(Number(ringCount) || 1))) : 1;
    const strokeW = isRuby ? 22 : 13.5;
    const haloW = isRuby ? 30 : 22;
    const highlightW = isRuby ? 6.5 : 4.0;
    const specs = [];
    for (let idx = 0; idx < count; idx += 1) {
      const expand = RUBY_RING_OFFSETS[idx];
      specs.push({
        ringIndex: idx,
        expand,
        strokeWidth: strokeW,
        haloWidth: haloW,
        highlightWidth: highlightW,
        paths: buildBorderPathsSvg(role, expand),
      });
    }
    return specs;
  }

  function buildRubyAuraSvg(idPrefix, role, ringCount) {
    const count = Math.max(1, Math.min(3, Math.floor(Number(ringCount) || 1)));
    const rings = buildBorderRingSpecs(role, count, "ruby");
    const ringPaths = [...rings]
      .reverse()
      .flatMap((spec) =>
        spec.paths.map(
          (d) =>
            `<path d="${d}" fill="none" stroke="#ff2457" stroke-width="${spec.strokeWidth}" stroke-linecap="round" stroke-linejoin="round" />`
        )
      )
      .join("");
    const filterId = `${idPrefix}-ruby-aura-blur`;
    const filterIdDeep = `${idPrefix}-ruby-aura-deep`;
    const filterTube = `${idPrefix}-ruby-tube-glow`;

    if (count === 1) {
      const p0 = buildFullCrestPathSvg(0);
      return `
        <defs>
          <filter id="${filterId}" x="-45%" y="-45%" width="190%" height="190%">
            <feGaussianBlur stdDeviation="24" />
          </filter>
          <filter id="${filterTube}" x="-45%" y="-45%" width="190%" height="190%">
            <feGaussianBlur stdDeviation="12" />
          </filter>
        </defs>
        <path d="${p0}" fill="none" stroke="rgba(225, 29, 72, 0.52)" stroke-width="46" filter="url(#${filterId})" />
        <g filter="url(#${filterTube})" opacity="0.95">${ringPaths}</g>
      `;
    }
    if (count === 2) {
      const pField = buildFullCrestPathSvg(28);
      const pOuter = buildFullCrestPathSvg(56);
      return `
        <defs>
          <filter id="${filterIdDeep}" x="-65%" y="-65%" width="230%" height="230%">
            <feGaussianBlur stdDeviation="46" />
          </filter>
          <filter id="${filterId}" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="22" />
          </filter>
          <filter id="${filterTube}" x="-60%" y="-60%" width="220%" height="220%">
            <feGaussianBlur stdDeviation="14" />
          </filter>
        </defs>
        <g class="ruby-aura-veil ruby-aura-veil-2">
          <path d="${pField}" fill="none" stroke="rgba(205, 16, 56, 0.64)" stroke-width="116" filter="url(#${filterIdDeep})" />
          <path d="${pOuter}" fill="none" stroke="rgba(255, 36, 87, 0.44)" stroke-width="38" filter="url(#${filterId})" />
        </g>
        <g filter="url(#${filterTube})" opacity="0.96">${ringPaths}</g>
      `;
    }
    // count === 3 (1,000+ IB): Massive outward glowing crimson aura behind all 3 heavy neon rings
    const pCore = buildFullCrestPathSvg(56);
    const pMid = buildFullCrestPathSvg(84);
    const pOuter = buildFullCrestPathSvg(112);
    return `
      <defs>
        <filter id="${filterIdDeep}" x="-85%" y="-85%" width="270%" height="270%">
          <feGaussianBlur stdDeviation="58" />
        </filter>
        <filter id="${filterId}" x="-75%" y="-75%" width="250%" height="250%">
          <feGaussianBlur stdDeviation="26" />
        </filter>
        <filter id="${filterTube}" x="-75%" y="-75%" width="250%" height="250%">
          <feGaussianBlur stdDeviation="16" />
        </filter>
      </defs>
      <g class="ruby-aura-veil ruby-aura-veil-3">
        <path d="${pCore}" fill="none" stroke="rgba(185, 12, 52, 0.78)" stroke-width="216" filter="url(#${filterIdDeep})" />
        <path d="${pMid}" fill="none" stroke="rgba(235, 24, 72, 0.5)" stroke-width="92" filter="url(#${filterIdDeep})" />
        <path d="${pOuter}" fill="none" stroke="rgba(255, 48, 96, 0.54)" stroke-width="40" filter="url(#${filterId})" />
      </g>
      <g filter="url(#${filterTube})" opacity="0.98">${ringPaths}</g>
    `;
  }

  function drawRubyAuraOnCanvas(ctx, role, ringCount) {
    const count = Math.max(1, Math.min(3, Math.floor(Number(ringCount) || 1)));
    const style = IB_BORDER_STYLES.ruby;
    const rings = buildBorderRingSpecs(role, count, "ruby");

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    if (count === 1) {
      const p0 = new Path2D(buildFullCrestPathSvg(0));
      ctx.strokeStyle = "rgba(225, 29, 72, 0.34)";
      ctx.lineWidth = 42;
      ctx.shadowColor = "rgba(225, 29, 72, 0.84)";
      ctx.shadowBlur = 48;
      ctx.stroke(p0);
    } else if (count === 2) {
      const pField = new Path2D(buildFullCrestPathSvg(28));
      ctx.strokeStyle = "rgba(205, 16, 56, 0.38)";
      ctx.lineWidth = 108;
      ctx.shadowColor = "rgba(225, 20, 66, 0.9)";
      ctx.shadowBlur = 72;
      ctx.stroke(pField);

      const pOuter = new Path2D(buildFullCrestPathSvg(56));
      ctx.strokeStyle = "rgba(255, 36, 87, 0.28)";
      ctx.lineWidth = 34;
      ctx.shadowColor = "rgba(255, 36, 87, 0.92)";
      ctx.shadowBlur = 38;
      ctx.stroke(pOuter);
    } else {
      // 3 rings (1,000+ IB): massive neon crimson aura radiating across all three rings
      const pCore = new Path2D(buildFullCrestPathSvg(56));
      ctx.strokeStyle = "rgba(185, 12, 52, 0.46)";
      ctx.lineWidth = 200;
      ctx.shadowColor = "rgba(210, 14, 58, 0.95)";
      ctx.shadowBlur = 98;
      ctx.stroke(pCore);

      const pMid = new Path2D(buildFullCrestPathSvg(84));
      ctx.strokeStyle = "rgba(235, 24, 72, 0.32)";
      ctx.lineWidth = 84;
      ctx.shadowColor = "rgba(244, 28, 78, 0.92)";
      ctx.shadowBlur = 64;
      ctx.stroke(pMid);

      const pOuter = new Path2D(buildFullCrestPathSvg(112));
      ctx.strokeStyle = "rgba(255, 48, 96, 0.3)";
      ctx.lineWidth = 36;
      ctx.shadowColor = "rgba(255, 48, 96, 0.96)";
      ctx.shadowBlur = 44;
      ctx.stroke(pOuter);
    }

    // Draw the big neon tube bloom BEHIND the opaque crest fill so outward glow stays huge
    // while zero red haze bleeds inward onto the gold/silver/bronze shield face.
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const spec = rings[i];
      const pathObjs = spec.paths.map((d) => new Path2D(d));
      ctx.strokeStyle = style.stroke;
      ctx.lineWidth = spec.strokeWidth;
      ctx.shadowColor = style.glowOuter;
      ctx.shadowBlur = style.glowBlurOuter + (count - 1) * 10;
      for (const p of pathObjs) ctx.stroke(p);
      ctx.shadowColor = style.glowInner;
      ctx.shadowBlur = style.glowBlurInner + (count - 1) * 6;
      for (const p of pathObjs) ctx.stroke(p);
    }

    ctx.restore();
  }

  function computeStarPositions(count, extraLift = 0) {
    if (count <= 0) return [];
    const cx = CREST_WIDTH / 2; // 360
    // Center at y = -58 - extraLift places star feet cleanly ABOVE the outermost border ring
    // so 1st/2nd/3rd speaker border splits and 2nd/3rd Ruby rings remain 100% visible.
    const baseY = -58 - (Number(extraLift) || 0);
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

  function buildStarsSvg(starDisplay, idPrefix, extraLift = 0) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) {
      return "";
    }
    const isGold = starDisplay.kind === "gold";
    const filledCount =
      typeof starDisplay.filled === "number" ? starDisplay.filled : starDisplay.count;
    const gradId = `${idPrefix}-star-grad-${starDisplay.kind}`;
    const strokeColor = isGold ? "#5a2d02" : "#1e293b";
    const innerStroke = isGold ? "rgba(255, 251, 214, 0.72)" : "rgba(255, 255, 255, 0.8)";
    const outlineColor = isGold ? "#facc15" : "#e2e8f0";
    const outlineInner = isGold ? "rgba(255, 251, 214, 0.65)" : "rgba(255, 255, 255, 0.7)";
    const stops = isGold
      ? `<stop offset="0%" stop-color="#fffbe0"/><stop offset="38%" stop-color="#facc15"/><stop offset="78%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/>`
      : `<stop offset="0%" stop-color="#ffffff"/><stop offset="42%" stop-color="#dbe4f0"/><stop offset="80%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#475569"/>`;

    const positions = computeStarPositions(starDisplay.count, extraLift);
    const polygons = positions
      .map((pos, idx) => {
        const isBlank = idx >= filledCount;
        const pts = starPolygonPoints(pos.x, pos.y, pos.r, pos.r * 0.43)
          .map(([px, py]) => `${fmt(px)},${fmt(py)}`)
          .join(" ");
        const innerPts = starPolygonPoints(pos.x, pos.y, pos.r * 0.78, pos.r * 0.34)
          .map(([px, py]) => `${fmt(px)},${fmt(py)}`)
          .join(" ");
        if (isBlank) {
          return (
            `<polygon points="${pts}" fill="rgba(12, 15, 20, 0.82)" stroke="#13171f" stroke-width="11.5" stroke-linejoin="round" />` +
            `<polygon points="${pts}" fill="rgba(12, 15, 20, 0.82)" stroke="${outlineColor}" stroke-width="6.4" stroke-linejoin="round" />` +
            `<polygon points="${innerPts}" fill="none" stroke="${outlineInner}" stroke-width="1.6" stroke-linejoin="round" />`
          );
        }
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

  function drawStarsOnCanvas(ctx, starDisplay, extraLift = 0) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) return;
    const isGold = starDisplay.kind === "gold";
    const filledCount =
      typeof starDisplay.filled === "number" ? starDisplay.filled : starDisplay.count;
    const positions = computeStarPositions(starDisplay.count, extraLift);

    ctx.save();
    for (let idx = 0; idx < positions.length; idx += 1) {
      const pos = positions[idx];
      const isBlank = idx >= filledCount;
      const pts = starPolygonPoints(pos.x, pos.y, pos.r, pos.r * 0.43);

      ctx.save();
      ctx.shadowColor = isGold ? "rgba(250, 204, 21, 0.88)" : "rgba(226, 232, 240, 0.78)";
      ctx.shadowBlur = isBlank ? (isGold ? 16 : 12) : (isGold ? 22 : 16);
      ctx.shadowOffsetX = 0;
      ctx.shadowOffsetY = 3;

      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let i = 1; i < pts.length; i += 1) {
        ctx.lineTo(pts[i][0], pts[i][1]);
      }
      ctx.closePath();

      if (isBlank) {
        // Dark hollow fill + outer contrast halo + bold metallic outline
        ctx.fillStyle = "rgba(12, 15, 20, 0.84)";
        ctx.fill();

        ctx.shadowColor = "transparent";
        ctx.shadowBlur = 0;
        ctx.lineJoin = "round";
        ctx.lineWidth = 11.5;
        ctx.strokeStyle = "#13171f";
        ctx.stroke();

        ctx.lineWidth = 6.4;
        ctx.strokeStyle = isGold ? "#facc15" : "#e2e8f0";
        ctx.stroke();

        const innerPts = starPolygonPoints(pos.x, pos.y, pos.r * 0.78, pos.r * 0.34);
        ctx.beginPath();
        ctx.moveTo(innerPts[0][0], innerPts[0][1]);
        for (let i = 1; i < innerPts.length; i += 1) {
          ctx.lineTo(innerPts[i][0], innerPts[i][1]);
        }
        ctx.closePath();
        ctx.lineWidth = 1.6;
        ctx.strokeStyle = isGold ? "rgba(255, 251, 214, 0.65)" : "rgba(255, 255, 255, 0.7)";
        ctx.stroke();
        ctx.restore();
        continue;
      }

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

  function strokeIbRoleBorderOnCanvas(ctx, role, ibTier, ringCount = 1) {
    const effectiveCount = ibTier === "ruby" ? Math.max(1, ringCount) : 1;
    const rings = buildBorderRingSpecs(role, effectiveCount, ibTier);
    const style = IB_BORDER_STYLES[ibTier] || IB_BORDER_STYLES.white;
    const isRuby = ibTier === "ruby";

    ctx.save();
    ctx.lineCap = "round";
    ctx.lineJoin = "round";

    // Draw outermost ring first -> innermost primary ring last so halos never cover inner rings
    for (let i = rings.length - 1; i >= 0; i -= 1) {
      const spec = rings[i];
      const pathObjs = spec.paths.map((d) => new Path2D(d));

      if (style.glowBlurOuter > 0) {
        ctx.save();
        ctx.strokeStyle = style.stroke;
        ctx.lineWidth = spec.strokeWidth;
        if (isRuby) {
          // Ruby's big outward aura is already painted behind the opaque crest fill;
          // keep only a crisp, tight rim sheen on the foreground tube so gold never tints bronze.
          ctx.shadowColor = "rgba(255, 41, 87, 0.65)";
          ctx.shadowBlur = 6;
          for (const p of pathObjs) ctx.stroke(p);
        } else {
          ctx.shadowColor = style.glowOuter;
          ctx.shadowBlur = style.glowBlurOuter;
          for (const p of pathObjs) ctx.stroke(p);
          if (ibTier === "gold") {
            ctx.shadowColor = style.glowInner;
            ctx.shadowBlur = style.glowBlurInner;
            for (const p of pathObjs) ctx.stroke(p);
          }
        }
        ctx.restore();
      }

      ctx.lineWidth = spec.haloWidth;
      ctx.strokeStyle = style.halo;
      for (const p of pathObjs) ctx.stroke(p);

      ctx.lineWidth = spec.strokeWidth;
      ctx.strokeStyle = style.stroke;
      for (const p of pathObjs) ctx.stroke(p);

      ctx.lineWidth = spec.highlightWidth;
      ctx.strokeStyle = style.highlight;
      for (const p of pathObjs) ctx.stroke(p);
    }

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
    const tierKey = getTierKey(debater.overall_rating || 0);
    const ibTier = getIbTier(debater);
    const rubyRings = getRubyRingCount(debater);
    const effectiveRings = ibTier === "ruby" ? Math.max(1, rubyRings) : 1;
    const metrics = getCanvasMetrics(effectiveRings);

    if (canvas.width !== metrics.width || canvas.height !== metrics.height) {
      canvas.width = metrics.width;
      canvas.height = metrics.height;
    }

    const ctx = canvas.getContext("2d");
    const w = CREST_WIDTH;
    const h = CREST_HEIGHT;
    const palette = TIER_PALETTES[tierKey];
    const role = getSpeakerRole(debater);
    const starDisplay = getStarDisplay(debater);

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    ctx.save();
    ctx.translate(metrics.bleedX, metrics.bleedTop);

    // 0. Behind-crest atmospheric crimson aura & outward neon glow for Ruby tiers
    if (ibTier === "ruby") {
      drawRubyAuraOnCanvas(ctx, role, effectiveRings);
    }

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

    // 6. IB-colored & glowing speaker-role border (1 ring standard / 250-500 Ruby, 2 rings 500-1000, 3 rings 1000+)
    strokeIbRoleBorderOnCanvas(ctx, role, ibTier, effectiveRings);

    // 7. Centered top championship stars (fixed position, layered ON TOP of outer Ruby rings)
    drawStarsOnCanvas(ctx, starDisplay, 0);

    ctx.restore();
  }

  global.FifaCardRenderer = {
    CREST_WIDTH,
    CREST_HEIGHT,
    CANVAS_WIDTH,
    CANVAS_HEIGHT,
    SVG_VIEWBOX,
    RUBY_RING_STEP,
    RUBY_RING_OFFSETS,
    IB_BORDER_STYLES,
    getTierKey,
    getIbTier,
    getRubyRingCount,
    getCanvasMetrics,
    getIbTierLabel,
    getStarDisplay,
    getSpeakerRole,
    getSpeakerRoleLabel,
    getInitials,
    formatStatValue,
    buildFullCrestPathSvg,
    buildBorderPathsSvg,
    buildBorderRingSpecs,
    buildRubyAuraSvg,
    buildStarsSvg,
    renderFifaCardCanvas,
  };
})(window);
