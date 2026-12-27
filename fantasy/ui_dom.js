/**
 * Shared safe DOM primitives, classic Buzernat U-shield SVG tokens, and human-friendly
 * game formatters for Buzernat v4.0 Fantasy.
 * Strict safe DOM APIs only (createElement / createElementNS / textContent).
 */

import { tierLabelFromOvr } from "./pricing.js?v=12";

const SVG_NS = "http://www.w3.org/2000/svg";

// Classic fuller U-shaped crest silhouette matching Analytics portal (120 x 134 logical crest)
export const SHIELD_PATH_D =
  "M 18 3 L 102 3 Q 116 3 116 17 L 116 74 " +
  "C 116 105.5 90.93 131 60 131 C 29.07 131 4 105.5 4 74 " +
  "L 4 17 Q 4 3 18 3 Z";

export const SHIELD_INNER_D =
  "M 20 8.5 L 100 8.5 Q 110.5 8.5 110.5 19 L 110.5 73.5 " +
  "C 110.5 101.8 87.9 125.5 60 125.5 C 32.1 125.5 9.5 101.8 9.5 73.5 " +
  "L 9.5 19 Q 9.5 8.5 20 8.5 Z";

export const TIER_SPARK_COLORS = {
  wsdc: "#d1d626",
  gold: "#f0c854",
  silver: "#d5dfec",
  bronze: "#d6925c",
  captain: "#d1d626",
};

export const IB_STROKE_COLORS = {
  white: "#2a3241",
  bronze: "#d97742",
  silver: "#cbd5e1",
  gold: "#f0c854",
  ruby: "#e5395e",
};

export function el(tag, className = "", text = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== null && text !== undefined) node.textContent = String(text);
  return node;
}

export function clear(node) {
  if (node) node.textContent = "";
}

export function svgEl(tag, attrs = {}) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v !== null && v !== undefined) node.setAttribute(k, String(v));
  }
  return node;
}

const ICON_PATHS = {
  crown: [
    ["path", { d: "M3 18h18l-1.5-10-4.5 4-3-6-3 6-4.5-4L3 18Z" }],
    ["line", { x1: "4", y1: "21", x2: "20", y2: "21" }],
  ],
  swap: [
    ["polyline", { points: "17 2 21 6 17 10" }],
    ["path", { d: "M3 11V9a4 4 0 0 1 4-4h14" }],
    ["polyline", { points: "7 22 3 18 7 14" }],
    ["path", { d: "M21 13v2a4 4 0 0 1-4 4H3" }],
  ],
  trophy: [
    ["path", { d: "M6 9H4.5a2.5 2.5 0 0 1 0-5H6" }],
    ["path", { d: "M18 9h1.5a2.5 2.5 0 0 0 0-5H18" }],
    ["path", { d: "M4 22h16" }],
    ["path", { d: "M10 14.66V17c0 .55-.47.98-.97 1.21C7.85 18.75 7 20.24 7 22" }],
    ["path", { d: "M14 14.66V17c0 .55.47.98.97 1.21C16.15 18.75 17 20.24 17 22" }],
    ["path", { d: "M18 2H6v7a6 6 0 0 0 12 0V2Z" }],
  ],
  clock: [
    ["circle", { cx: "12", cy: "12", r: "9" }],
    ["polyline", { points: "12 7 12 12 15.5 14" }],
  ],
  lock: [
    ["rect", { x: "4", y: "11", width: "16", height: "10", rx: "2" }],
    ["path", { d: "M8 11V7a4 4 0 0 1 8 0v4" }],
  ],
  unlock: [
    ["rect", { x: "4", y: "11", width: "16", height: "10", rx: "2" }],
    ["path", { d: "M8 11V7a4 4 0 0 1 7.7-1.5" }],
  ],
  shield: [
    ["path", { d: "M12 2 4 5v6c0 5.25 3.4 9.9 8 11 4.6-1.1 8-5.75 8-11V5l-8-3Z" }],
  ],
  shieldCheck: [
    ["path", { d: "M12 2 4 5v6c0 5.25 3.4 9.9 8 11 4.6-1.1 8-5.75 8-11V5l-8-3Z" }],
    ["polyline", { points: "9 12 11 14 15 10" }],
  ],
  bolt: [
    ["polygon", { points: "13 2 3 14 12 14 11 22 21 10 12 10 13 2" }],
  ],
  star: [
    ["polygon", { points: "12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" }],
  ],
  users: [
    ["path", { d: "M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" }],
    ["circle", { cx: "9", cy: "7", r: "4" }],
    ["path", { d: "M22 21v-2a4 4 0 0 0-3-3.87" }],
    ["path", { d: "M16 3.13a4 4 0 0 1 0 7.75" }],
  ],
  copy: [
    ["rect", { x: "9", y: "9", width: "13", height: "13", rx: "2" }],
    ["path", { d: "M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" }],
  ],
  check: [
    ["polyline", { points: "20 6 9 17 4 12" }],
  ],
  plus: [
    ["line", { x1: "12", y1: "5", x2: "12", y2: "19" }],
    ["line", { x1: "5", y1: "12", x2: "19", y2: "12" }],
  ],
  close: [
    ["line", { x1: "18", y1: "6", x2: "6", y2: "18" }],
    ["line", { x1: "6", y1: "6", x2: "18", y2: "18" }],
  ],
  soundOn: [
    ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }],
    ["path", { d: "M15.54 8.46a5 5 0 0 1 0 7.07" }],
    ["path", { d: "M19.07 4.93a10 10 0 0 1 0 14.14" }],
  ],
  soundOff: [
    ["polygon", { points: "11 5 6 9 2 9 2 15 6 15 11 19 11 5" }],
    ["line", { x1: "23", y1: "9", x2: "17", y2: "15" }],
    ["line", { x1: "17", y1: "9", x2: "23", y2: "15" }],
  ],
  arrowUp: [
    ["line", { x1: "12", y1: "19", x2: "12", y2: "5" }],
    ["polyline", { points: "5 12 12 5 19 12" }],
  ],
  search: [
    ["circle", { cx: "11", cy: "11", r: "7" }],
    ["line", { x1: "20", y1: "20", x2: "16.65", y2: "16.65" }],
  ],
  share: [
    ["path", { d: "M4 12v8a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-8" }],
    ["polyline", { points: "16 6 12 2 8 6" }],
    ["line", { x1: "12", y1: "2", x2: "12", y2: "15" }],
  ],
  trendUp: [
    ["polyline", { points: "22 7 13.5 15.5 8.5 10.5 2 17" }],
    ["polyline", { points: "16 7 22 7 22 13" }],
  ],
  trendDown: [
    ["polyline", { points: "22 17 13.5 8.5 8.5 13.5 2 7" }],
    ["polyline", { points: "16 17 22 17 22 11" }],
  ],
  flame: [
    ["path", { d: "M8.5 14.5A2.5 2.5 0 0 0 11 12c0-1.38-.5-2-1-3-1.072-2.143-.224-4.054 2-6 .5 2.5 2 4.9 4 6.5 2 1.6 3 3.5 3 5.5a7 7 0 1 1-14 0c0-1.153.433-2.294 1-3a2.5 2.5 0 0 0 2.5 2.5z" }],
  ],
  external: [
    ["path", { d: "M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" }],
    ["polyline", { points: "15 3 21 3 21 9" }],
    ["line", { x1: "10", y1: "14", x2: "21", y2: "3" }],
  ],
};

export function svgIcon(name, size = 15, className = "") {
  const svg = svgEl("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "1.9",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
    class: className ? `f-ico ${className}` : "f-ico",
  });
  const shapes = ICON_PATHS[name] || ICON_PATHS.shield;
  for (const [tag, attrs] of shapes) {
    svg.appendChild(svgEl(tag, attrs));
  }
  return svg;
}

// ---------------------------------------------------------------------------
// Tier & Shield Helpers
// ---------------------------------------------------------------------------

export function debaterMetalTier(ovr) {
  const n = Number(ovr || 0);
  if (n >= 85) return "gold";
  if (n >= 75) return "silver";
  return "bronze";
}

export function debaterTierBucket(ovr) {
  const n = Number(ovr || 0);
  if (n >= 95) return "WSDC";
  if (n >= 85) return "GOLD";
  if (n >= 75) return "SILVER";
  return "BRONZE";
}

export function debaterSparkColor(debater, isCaptain = false) {
  if (isCaptain) return TIER_SPARK_COLORS.captain;
  if (!debater) return TIER_SPARK_COLORS.silver;
  const ovr = Number(debater.overall_rating || 0);
  if (ovr >= 95) return TIER_SPARK_COLORS.wsdc;
  if (ovr >= 85) return TIER_SPARK_COLORS.gold;
  if (ovr >= 75) return TIER_SPARK_COLORS.silver;
  return TIER_SPARK_COLORS.bronze;
}

export function debaterStars(debater) {
  const wsdc = Math.max(0, Math.floor(Number((debater && debater.wsdc_count) || 0)));
  const pendingWsdc = Math.max(0, Math.floor(Number((debater && debater.pending_wsdc_count) || 0)));
  const euro = Math.max(0, Math.floor(Number((debater && debater.eurosdc_count) || 0)));
  const pendingEuro = Math.max(0, Math.floor(Number((debater && debater.pending_eurosdc_count) || 0)));
  if (wsdc >= 1 || pendingWsdc >= 1) {
    const filled = Math.min(wsdc, 5);
    const blank = Math.min(pendingWsdc, Math.max(0, 5 - filled));
    return { kind: "gold", count: filled + blank, filled, blank };
  }
  if (euro >= 1) return { kind: "silver", count: 1, filled: 1, blank: 0 };
  if (pendingEuro >= 1) return { kind: "silver", count: 1, filled: 0, blank: 1 };
  return { kind: "none", count: 0, filled: 0, blank: 0 };
}

export function debaterIbTier(debater) {
  if (debater && typeof debater.ib_tier === "string" && debater.ib_tier in IB_STROKE_COLORS) {
    return debater.ib_tier;
  }
  const ib = debater && debater.total_ib;
  if (typeof ib !== "number" || !Number.isFinite(ib) || ib < 25) return "white";
  if (ib < 50) return "bronze";
  if (ib < 100) return "silver";
  if (ib < 250) return "gold";
  return "ruby";
}

let shieldGradSeq = 0;

/**
 * Renders the recessed machined classic U-shield cavity (empty hole waiting for a shield).
 */
export function renderShieldSocketCavity({ role = "starter", isCaptain = false } = {}) {
  const wrap = el("div", `f-socket-cavity role-${isCaptain ? "captain" : role}`);
  const svg = svgEl("svg", {
    viewBox: "0 -14 120 150",
    class: "f-socket-cavity-svg",
    "aria-hidden": "true",
  });
  svg.appendChild(svgEl("path", { d: SHIELD_PATH_D, class: "f-cavity-fill" }));
  svg.appendChild(svgEl("path", { d: SHIELD_INNER_D, class: "f-cavity-inner" }));
  svg.appendChild(svgEl("path", { d: SHIELD_PATH_D, class: "f-cavity-rim" }));
  wrap.appendChild(svg);

  const center = el("div", "f-cavity-center");
  center.appendChild(svgIcon(isCaptain ? "crown" : "plus", isCaptain ? 20 : 18, "f-cavity-ico"));
  wrap.appendChild(center);

  return wrap;
}

/**
 * Renders a tactile matte metallic Buzernat OVR U-shield token (matching Analytics' classic U-shape).
 * Strictly flat matte colors + metallic stop gradients (zero neon bloom).
 */
export function renderShieldToken(debater, { size = "md", isCaptain = false, interactive = true } = {}) {
  const ovr = debater ? Math.round(Number(debater.overall_rating || 0)) : 0;
  const metal = debaterMetalTier(ovr);
  const ibTier = debaterIbTier(debater);
  const stars = debaterStars(debater);
  const shortTier = ovr >= 95 ? "ICON" : tierLabelFromOvr(ovr).slice(0, 4);

  const token = el(
    "div",
    `f-shield-token size-${size} metal-${metal} ib-${ibTier}${isCaptain ? " is-captain" : ""}${interactive ? " is-draggable" : ""}`
  );
  token.dataset.metal = metal;
  if (debater) token.dataset.debaterId = debater.id;

  shieldGradSeq += 1;
  const gradId = `fsg_${metal}_${shieldGradSeq}`;
  const clipId = `fsc_${shieldGradSeq}`;

  const svg = svgEl("svg", {
    viewBox: "0 -14 120 150",
    class: "f-shield-svg",
    "aria-hidden": "true",
  });

  const defs = svgEl("defs");
  const grad = svgEl("linearGradient", {
    id: gradId,
    x1: "12%",
    y1: "4%",
    x2: "88%",
    y2: "96%",
  });
  const stops =
    metal === "gold"
      ? [
          ["0%", "#f5dc82"],
          ["35%", "#d8a532"],
          ["78%", "#b07c18"],
          ["100%", "#7c5209"],
        ]
      : metal === "silver"
        ? [
            ["0%", "#edf2f7"],
            ["38%", "#c2cedc"],
            ["78%", "#8a99ad"],
            ["100%", "#5b6a7e"],
          ]
        : [
            ["0%", "#efc79e"],
            ["38%", "#c5814b"],
            ["78%", "#925224"],
            ["100%", "#5e2f0f"],
          ];
  for (const [offset, color] of stops) {
    grad.appendChild(svgEl("stop", { offset, "stop-color": color }));
  }
  defs.appendChild(grad);

  const clip = svgEl("clipPath", { id: clipId });
  clip.appendChild(svgEl("path", { d: SHIELD_PATH_D }));
  defs.appendChild(clip);
  svg.appendChild(defs);

  // Metallic U-shield body
  svg.appendChild(
    svgEl("path", {
      d: SHIELD_PATH_D,
      fill: `url(#${gradId})`,
      stroke: IB_STROKE_COLORS[ibTier] || IB_STROKE_COLORS.white,
      "stroke-width": size === "sm" ? "5.5" : "4.5",
      "stroke-linejoin": "round",
    })
  );

  // Subtle top bevel inner hairline
  svg.appendChild(
    svgEl("path", {
      d: SHIELD_INNER_D,
      fill: "none",
      stroke: "rgba(18, 16, 12, 0.24)",
      "stroke-width": "1.6",
    })
  );

  // Subtle top matte sheen facet
  svg.appendChild(
    svgEl("polygon", {
      points: "0,0 120,0 120,40 0,66",
      fill: "rgba(255, 255, 255, 0.14)",
      "clip-path": `url(#${clipId})`,
    })
  );

  // Championship stars seated neatly along the top edge (WSDC gold / EuroSDC silver, filled + blank outline)
  if (stars.count > 0) {
    const starColor = stars.kind === "gold" ? "#f5d44f" : "#dce5f0";
    const starStroke = "#13171F";
    const filledCount = typeof stars.filled === "number" ? stars.filled : stars.count;
    const isSm = size === "sm";
    const starScale = isSm
      ? stars.count >= 4
        ? 1.04
        : 1.24
      : stars.count >= 4
        ? 0.8
        : 0.9;
    const spacing = isSm
      ? stars.count >= 4
        ? 25
        : 30
      : stars.count >= 4
        ? 21
        : 24;
    const startX = 60 - ((stars.count - 1) * spacing) / 2;
    const topY = isSm ? -12 - starScale * 7 : -10 - starScale * 5;
    const starPts = "12 1 15.2 7.8 22.6 8.8 17.2 14 18.6 21.4 12 17.8 5.4 21.4 6.8 14 1.4 8.8 8.8 7.8 12 1";
    for (let i = 0; i < stars.count; i += 1) {
      const isBlank = i >= filledCount;
      const cx = startX + i * spacing;
      const g = svgEl("g", {
        transform: `translate(${(cx - 12 * starScale).toFixed(2)}, ${topY.toFixed(2)}) scale(${starScale})`,
      });
      if (isBlank) {
        // Outer dark halo + matte hollow interior + bright metallic outline
        g.appendChild(
          svgEl("polygon", {
            points: starPts,
            fill: "#0c0f14",
            stroke: starStroke,
            "stroke-width": isSm ? "4.4" : "4.2",
            "stroke-linejoin": "round",
          })
        );
        g.appendChild(
          svgEl("polygon", {
            points: starPts,
            fill: "#0c0f14",
            stroke: starColor,
            "stroke-width": isSm ? "2.6" : "2.5",
            "stroke-linejoin": "round",
          })
        );
      } else {
        g.appendChild(
          svgEl("polygon", {
            points: starPts,
            fill: starColor,
            stroke: starStroke,
            "stroke-width": isSm ? "2.0" : "2.1",
            "stroke-linejoin": "round",
          })
        );
      }
      svg.appendChild(g);
    }
  }

  token.appendChild(svg);

  // Crisp Outfit OVR numeral centered in the classic U-shield (no redundant tier text)
  const face = el("div", "f-shield-face");
  const ovrEl = el("span", `f-shield-ovr${ovr >= 100 ? " is-triple" : ""}`, ovr > 0 ? String(ovr) : "—");
  face.appendChild(ovrEl);
  token.appendChild(face);

  const glintWrap = el("div", "f-shield-glint-clip");
  glintWrap.appendChild(el("span", "f-shield-glint-bar"));
  token.appendChild(glintWrap);

  return token;
}

// ---------------------------------------------------------------------------
// Human Game Copy & Date/Countdown Formatters (Zero Dev Jargon)
// ---------------------------------------------------------------------------

export function plural(n, one, few, many) {
  const abs = Math.abs(Math.trunc(Number(n) || 0));
  if (abs === 1) return one;
  if (abs >= 2 && abs <= 4) return few;
  return many;
}

export function friendlySplitLabel(splitId) {
  const s = String(splitId || "").toLowerCase();
  if (s === "winter") return "Zimní půlsezóna";
  if (s === "summer") return "Letní půlsezóna";
  return s ? `${s[0].toUpperCase()}${s.slice(1)} půlsezóna` : "Aktuální půlsezóna";
}

export function humanizeSlug(slug) {
  return String(slug || "")
    .replace(/[_-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toUpperCase())
    .trim();
}

export function friendlyEventLabel(evOrId, events = []) {
  if (!evOrId) return "Další turnaj brzy";
  if (typeof evOrId === "object") {
    return evOrId.label || evOrId.tournament_name || humanizeSlug(evOrId.event_id);
  }
  const found = events.find((e) => e.event_id === evOrId);
  if (found) return found.label || found.tournament_name || humanizeSlug(evOrId);
  return humanizeSlug(evOrId);
}

export function friendlyEventWeight(ev) {
  if (!ev) return "1×";
  const w = Number(ev.weight || 1);
  return Number.isInteger(w) ? `${w}×` : `${w.toFixed(1)}×`;
}

export function formatFantasyPoints(val) {
  const n = Number(val || 0);
  if (!Number.isFinite(n)) return "0";
  const rounded = Math.round(n * 100) / 100;
  if (Math.abs(rounded - Math.round(rounded)) < 1e-9) return String(Math.round(rounded));
  if (Math.abs(rounded * 10 - Math.round(rounded * 10)) < 1e-9) return rounded.toFixed(1);
  return rounded.toFixed(2);
}

export function avgBudgetPerSlot(remainingBudget, emptyCount) {
  if (!emptyCount || emptyCount <= 0 || remainingBudget <= 0) return 0;
  return Math.floor((remainingBudget / emptyCount) * 10) / 10;
}

export function formatFormBadge(formZ) {
  if (formZ === null || formZ === undefined || !Number.isFinite(Number(formZ))) return null;
  const z = Number(formZ);
  const detail = `Forma za poslední 3 turnaje: ${z >= 0 ? "+" : ""}${z.toFixed(2)}σ oproti průměru turnaje`;
  if (z >= 0.75) return { label: "Ve formě", glyph: "🔥", tone: "is-hot", z, detail };
  if (z >= 0.15) return { label: "Solidní", glyph: "▲", tone: "is-solid", z, detail };
  if (z <= -0.35) return { label: "Špatná forma", glyph: "▼", tone: "is-cold", z, detail };
  return { label: "Stabilní", glyph: "●", tone: "is-steady", z, detail };
}

export function speakerTierLabel(pts, compact = false) {
  const p = Number(pts || 0);
  if (compact) {
    if (p >= 9) return `+${p} Historický`;
    if (p >= 7) return `+${p} Elitní`;
    if (p >= 5) return `+${p} Skvělý`;
    if (p >= 3) return `+${p} Silný`;
    if (p >= 2) return `+${p} Solidní`;
    return `+${p} Nadprůměr`;
  }
  if (p >= 9) return `+${p} Historický řečník`;
  if (p >= 7) return `+${p} Elitní řečník`;
  if (p >= 5) return `+${p} Skvělý řečník`;
  if (p >= 3) return `+${p} Silný řečník`;
  if (p >= 2) return `+${p} Solidní řečník`;
  return `+${p} Nadprůměrný řečník`;
}

export function sanitizeFilenameSlug(name, fallback = "card", maxLen = 24) {
  const clean = String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, maxLen)
    .replace(/-+$/g, "");
  return clean || fallback;
}

export function parseEventLockDate(ev) {
  if (!ev || !ev.lock_at) return null;
  if (typeof ev.lock_at.toDate === "function") return ev.lock_at.toDate();
  const ms = Date.parse(String(ev.lock_at));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function parseEventUnlockDate(ev) {
  if (!ev || !ev.unlock_at) return null;
  if (typeof ev.unlock_at.toDate === "function") return ev.unlock_at.toDate();
  const ms = Date.parse(String(ev.unlock_at));
  return Number.isFinite(ms) ? new Date(ms) : null;
}

export function buildInviteLink(inviteCode) {
  const code = String(inviteCode || "").trim().toUpperCase();
  if (!code) return "";
  try {
    const url = new URL(window.location.href);
    url.search = "";
    url.hash = "";
    url.searchParams.set("join", code);
    return url.toString();
  } catch (_err) {
    return `https://buzernat.cz/fantasy.html?join=${encodeURIComponent(code)}`;
  }
}

export function formatCountdown(lockDate, nowMs = Date.now()) {
  if (!lockDate) return "Termín brzy";
  const diffMs = lockDate.getTime() - nowMs;
  if (diffMs <= 0) return "Uzavřeno";
  const totalSec = Math.floor(diffMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days >= 1) return `${days}d ${hours}h ${mins}m`;
  if (hours >= 1) return `${hours}h ${mins}m ${secs}s`;
  return `${mins}m ${String(secs).padStart(2, "0")}s`;
}

export function formatShortDate(dt) {
  if (!dt) return "Brzy";
  try {
    const formatted = dt.toLocaleString("cs-CZ", {
      timeZone: "Europe/Prague",
      weekday: "short",
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    return `${formatted} Praha`;
  } catch (_err) {
    return dt.toISOString();
  }
}

export function detectInAppBrowser(uaRaw) {
  const ua = String(
    uaRaw !== undefined
      ? uaRaw
      : typeof navigator !== "undefined"
        ? navigator.userAgent || ""
        : ""
  );
  const platform = /Android/i.test(ua)
    ? "android"
    : /iPhone|iPad|iPod/i.test(ua)
      ? "ios"
      : "other";

  const rules = [
    ["Discord", /Discord/i],
    ["Messenger", /Messenger|FB_IAB/i],
    ["Facebook", /FBAN|FBAV/i],
    ["Instagram", /Instagram/i],
    ["TikTok", /musical_ly|BytedanceWebview|TikTok/i],
    ["Snapchat", /Snapchat/i],
    ["LinkedIn", /LinkedInApp/i],
    ["LINE", /\bLine\//],
  ];
  for (const [name, re] of rules) {
    if (re.test(ua)) return { inApp: true, name, platform };
  }
  if (/; wv\)/i.test(ua)) return { inApp: true, name: "aplikaci", platform };
  if (/(iPhone|iPad|iPod).*AppleWebKit(?!.*Safari)/i.test(ua)) {
    return { inApp: true, name: "aplikaci", platform };
  }
  return { inApp: false, name: null, platform };
}

export async function copyTextWithFallback(text) {
  const clean = String(text || "");
  if (!clean) return false;
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(clean);
      return true;
    }
  } catch (_err) {
    // Fall through
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = clean;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (_err) {
    return false;
  }
}
