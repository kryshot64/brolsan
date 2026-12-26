/**
 * Gamified tactile physics, heavy-token OVR shield drag-and-drop, magnetic U-shield sockets,
 * FLIP arc swaps, flat geometric tier sparks, animated rolling counters, 3D hover tilt,
 * and optional pure Web Audio synthesized SFX (muted by default).
 *
 * Strict safe DOM APIs only (createElement / textContent) — zero neon glow.
 */

import { debaterSparkColor, el, renderShieldToken, svgIcon } from "./ui_dom.js?v=10";

const SFX_STORAGE_KEY = "karticky_fantasy_sfx";

export function prefersReducedMotion() {
  return (
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

const HAPTIC_PATTERNS = {
  tap: 8,
  pickup: 10,
  thud: [14, 18, 8],
  captain: [16, 24, 28],
  swap: [10, 18, 12],
  complete: [14, 22, 14, 22, 34],
  save: [16, 26, 36],
  reject: [34, 24, 34],
};

export function haptic(kind = "tap") {
  if (prefersReducedMotion()) return;
  if (typeof navigator === "undefined" || typeof navigator.vibrate !== "function") return;
  try {
    const pat = HAPTIC_PATTERNS[kind] || HAPTIC_PATTERNS.tap;
    navigator.vibrate(pat);
  } catch (_err) {
    // Ignore restricted/unsupported vibration contexts
  }
}

// ---------------------------------------------------------------------------
// 1. Tactile Pure Web Audio Synthesized SFX (ON by default, 1-tap mute)
// ---------------------------------------------------------------------------

class TactileAudio {
  constructor() {
    this._ctx = null;
    this._enabled = true;
    try {
      const stored = window.localStorage.getItem(SFX_STORAGE_KEY);
      this._enabled = stored !== "0";
    } catch (_err) {
      this._enabled = true;
    }
  }

  isEnabled() {
    return this._enabled;
  }

  setEnabled(flag) {
    this._enabled = Boolean(flag);
    try {
      window.localStorage.setItem(SFX_STORAGE_KEY, this._enabled ? "1" : "0");
    } catch (_err) {
      // Ignore storage failures in restricted contexts
    }
    if (this._enabled) this.pick();
    return this._enabled;
  }

  toggle() {
    return this.setEnabled(!this._enabled);
  }

  _ensureCtx() {
    if (!this._enabled || typeof window === "undefined") return null;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return null;
    if (!this._ctx) {
      try {
        this._ctx = new AudioCtx();
      } catch (_err) {
        return null;
      }
    }
    if (this._ctx.state === "suspended") {
      this._ctx.resume().catch(() => {});
    }
    return this._ctx;
  }

  _tone(freqStart, freqEnd, duration, type = "sine", gainPeak = 0.08, delay = 0) {
    const ctx = this._ensureCtx();
    if (!ctx) return;
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freqStart, now);
    if (freqEnd !== freqStart) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), now + duration);
    }
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(gainPeak, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  pickup() {
    haptic("pickup");
    this._tone(210, 320, 0.055, "triangle", 0.045);
  }

  thud() {
    haptic("thud");
    // Weighted metallic seat: deep body thump + brief crisp rim click
    this._tone(112, 44, 0.13, "sine", 0.14);
    this._tone(520, 260, 0.04, "triangle", 0.045);
  }

  captain() {
    haptic("captain");
    this._tone(112, 44, 0.13, "sine", 0.14);
    this._tone(520, 260, 0.04, "triangle", 0.045);
    this._tone(523.25, 659.25, 0.11, "triangle", 0.06, 0.04);
    this._tone(783.99, 783.99, 0.14, "sine", 0.055, 0.09);
  }

  swap() {
    haptic("swap");
    this._tone(260, 390, 0.08, "triangle", 0.05);
    this._tone(120, 52, 0.1, "sine", 0.09, 0.05);
  }

  pick() {
    haptic("tap");
    this._tone(640, 780, 0.045, "triangle", 0.045);
  }

  complete() {
    haptic("complete");
    this._tone(440, 440, 0.12, "triangle", 0.05, 0);
    this._tone(554.37, 554.37, 0.12, "triangle", 0.05, 0.06);
    this._tone(659.25, 659.25, 0.18, "sine", 0.06, 0.12);
  }

  save() {
    haptic("save");
    this._tone(523.25, 523.25, 0.11, "sine", 0.06, 0);
    this._tone(783.99, 783.99, 0.19, "sine", 0.065, 0.075);
  }

  reject() {
    haptic("reject");
    this._tone(180, 130, 0.07, "sawtooth", 0.04, 0);
    this._tone(145, 105, 0.08, "sawtooth", 0.035, 0.08);
  }
}

export const sfx = new TactileAudio();

// ---------------------------------------------------------------------------
// 2. Flat Geometric Tier Sparks & Socket Impact Juice (Zero Neon Glow)
// ---------------------------------------------------------------------------

function getFxLayer() {
  let layer = document.getElementById("f-fx-layer");
  if (!layer) {
    layer = el("div", "f-fx-layer");
    layer.id = "f-fx-layer";
    layer.setAttribute("aria-hidden", "true");
    document.body.appendChild(layer);
  }
  return layer;
}

export function spawnTierSparks(rect, color = "#f0c854", count = 10) {
  if (!rect || prefersReducedMotion()) return;
  const layer = getFxLayer();
  const cx = rect.left + rect.width / 2;
  const cy = rect.top + rect.height / 2;
  const baseRadiusX = Math.max(24, rect.width * 0.42);
  const baseRadiusY = Math.max(30, rect.height * 0.42);

  for (let i = 0; i < count; i += 1) {
    const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.42;
    const dist = 26 + Math.random() * 34;
    const startX = cx + Math.cos(angle) * baseRadiusX * 0.72;
    const startY = cy + Math.sin(angle) * baseRadiusY * 0.72;
    const dx = Math.cos(angle) * dist;
    const dy = Math.sin(angle) * dist - 6;
    const size = 4 + Math.random() * 4;
    const rotStart = Math.round(Math.random() * 90);
    const rotEnd = rotStart + (Math.random() > 0.5 ? 110 : -110);

    const shard = el("span", i % 2 === 0 ? "f-spark-diamond" : "f-spark-bar");
    shard.style.left = `${startX.toFixed(1)}px`;
    shard.style.top = `${startY.toFixed(1)}px`;
    shard.style.width = `${size.toFixed(1)}px`;
    shard.style.height = `${(i % 2 === 0 ? size : size * 0.45).toFixed(1)}px`;
    shard.style.backgroundColor = color;
    shard.style.setProperty("--sx", `${dx.toFixed(1)}px`);
    shard.style.setProperty("--sy", `${dy.toFixed(1)}px`);
    shard.style.setProperty("--r0", `${rotStart}deg`);
    shard.style.setProperty("--r1", `${rotEnd}deg`);
    layer.appendChild(shard);

    window.setTimeout(() => {
      if (shard.parentNode) shard.parentNode.removeChild(shard);
    }, 540);
  }
}

export function triggerSocketImpact(socketEl, { color = "#f0c854", isCaptain = false, sparkCount = 10 } = {}) {
  if (!socketEl) return;
  const token = socketEl.querySelector(".f-shield-token");
  if (token && !prefersReducedMotion()) {
    token.classList.remove("is-thudding", "is-glinting");
    // Force reflow so rapid consecutive drops replay cleanly
    void token.offsetWidth;
    token.classList.add("is-thudding", "is-glinting");
    window.setTimeout(() => {
      token.classList.remove("is-thudding", "is-glinting");
    }, 620);
  }

  if (!prefersReducedMotion()) {
    const ring = socketEl.querySelector(".f-socket-ripple");
    if (ring) {
      ring.style.borderColor = color;
      ring.classList.remove("is-pulsing");
      void ring.offsetWidth;
      ring.classList.add("is-pulsing");
      window.setTimeout(() => ring.classList.remove("is-pulsing"), 500);
    }

    const crown = socketEl.querySelector(".f-captain-crown-badge");
    if (isCaptain && crown) {
      crown.classList.remove("is-stamping");
      void crown.offsetWidth;
      crown.classList.add("is-stamping");
      window.setTimeout(() => crown.classList.remove("is-stamping"), 480);
    }

    const targetRect = (token || socketEl).getBoundingClientRect();
    spawnTierSparks(targetRect, color, isCaptain ? Math.max(12, sparkCount) : sparkCount);
  }
}

export function triggerSocketRejectFlash(socketEl, reason = "") {
  if (!socketEl) return;
  if (!prefersReducedMotion()) {
    socketEl.classList.remove("is-reject-flash");
    void socketEl.offsetWidth;
    socketEl.classList.add("is-reject-flash");
    window.setTimeout(() => {
      socketEl.classList.remove("is-reject-flash");
    }, 620);
  }
  if (reason) {
    let badge = socketEl.querySelector(".f-socket-reject-badge");
    if (!badge) {
      badge = el("div", "f-socket-reject-badge mono");
      socketEl.appendChild(badge);
    }
    badge.textContent = reason;
    badge.classList.remove("is-hover-only");
    badge.classList.add("is-visible");
    if (socketEl._rejectBadgeTimer) window.clearTimeout(socketEl._rejectBadgeTimer);
    socketEl._rejectBadgeTimer = window.setTimeout(() => {
      badge.classList.remove("is-visible");
      window.setTimeout(() => {
        if (badge.parentNode && !badge.classList.contains("is-visible")) {
          badge.parentNode.removeChild(badge);
        }
      }, 200);
    }, 2200);
  }
}

export function triggerSquadCompleteWave(rootEl) {
  if (!rootEl || prefersReducedMotion()) return;
  const sockets = [...rootEl.querySelectorAll("[data-shield-socket]")];
  sockets.forEach((sock, i) => {
    window.setTimeout(() => {
      const ring = sock.querySelector(".f-socket-ripple");
      if (ring) {
        ring.style.borderColor = "#d1d626";
        ring.classList.remove("is-pulsing");
        void ring.offsetWidth;
        ring.classList.add("is-pulsing");
        window.setTimeout(() => ring.classList.remove("is-pulsing"), 500);
      }
    }, i * 65);
  });
}

// ---------------------------------------------------------------------------
// 3. FLIP Arc Transitions for Swapped Shields
// ---------------------------------------------------------------------------

export function captureSocketRects(rootEl) {
  const map = new Map();
  if (!rootEl) return map;
  rootEl.querySelectorAll("[data-shield-socket]").forEach((sock) => {
    const token = sock.querySelector(".f-shield-token");
    if (token && token.dataset.debaterId) {
      map.set(token.dataset.debaterId, token.getBoundingClientRect());
    }
  });
  return map;
}

export function playFlipSwaps(rootEl, prevRects, excludeDebaterId = null) {
  if (!rootEl || !prevRects || prevRects.size === 0 || prefersReducedMotion()) return;
  rootEl.querySelectorAll("[data-shield-socket]").forEach((sock) => {
    const token = sock.querySelector(".f-shield-token");
    if (!token || !token.dataset.debaterId) return;
    const id = token.dataset.debaterId;
    if (id === excludeDebaterId) return;
    const prev = prevRects.get(id);
    if (!prev) return;
    const next = token.getBoundingClientRect();
    const dx = prev.left - next.left;
    const dy = prev.top - next.top;
    if (Math.hypot(dx, dy) < 4) return;

    // Arc lift via intermediate midpoint transform using Web Animations API
    const midX = dx * 0.5;
    const midY = dy * 0.5 - Math.min(24, Math.hypot(dx, dy) * 0.14);
    const tilt = Math.max(-9, Math.min(9, -dx * 0.04));

    if (typeof token.animate === "function") {
      token.animate(
        [
          { transform: `translate(${dx.toFixed(1)}px, ${dy.toFixed(1)}px) scale(1.04) rotate(${tilt.toFixed(1)}deg)` },
          { transform: `translate(${midX.toFixed(1)}px, ${midY.toFixed(1)}px) scale(1.07) rotate(${(tilt * 0.5).toFixed(1)}deg)`, offset: 0.45 },
          { transform: "translate(0px, 0px) scale(0.95) rotate(0deg)", offset: 0.84 },
          { transform: "translate(0px, 0px) scale(1) rotate(0deg)" },
        ],
        {
          duration: 360,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }
      );
    }
  });
}

// ---------------------------------------------------------------------------
// 4. Heavy Metallic Token Spring Drag Controller (Pointer Events + rAF)
// ---------------------------------------------------------------------------

/**
 * Attaches heavy-token drag physics to a draggable OVR shield element.
 * Supports dragging between the 5 sockets AND directly from the Market dock into any socket.
 */
export function attachShieldDrag(handleEl, {
  debater,
  source, // { kind: "slot", group, idx } or { kind: "market", debaterId }
  scopeRoot,
  canDropOnSocket, // (target: { group, idx }) => { ok: boolean, reason?: string }
  onDropOnSocket,  // (source, target) => void
  onEdgeSell,      // (source) => void  (drop onto red Market sell zone)
  onReject,        // (reason: string) => void
  ignoreSelector = "a, input, select, textarea, [data-no-drag], .f-slot-action-rail, .f-slot-breakdown-pop",
  disabled = false,
}) {
  if (!handleEl || !debater || disabled) return;

  handleEl.setAttribute("draggable", "false");
  handleEl.addEventListener("dragstart", (ev) => ev.preventDefault());

  handleEl.addEventListener("pointerdown", (downEvent) => {
    const isTouch = downEvent.pointerType === "touch";
    // Keep vertical scrolling smooth inside mobile market sheet (tapping a row drafts immediately)
    if (isTouch && source.kind === "market") return;
    if (downEvent.button !== 0 && downEvent.pointerType === "mouse") return;
    if (ignoreSelector && downEvent.target && downEvent.target.closest(ignoreSelector)) return;

    const startX = downEvent.clientX;
    const startY = downEvent.clientY;
    const pointerId = downEvent.pointerId;
    let dragging = false;
    let cancelledBeforeDrag = false;
    let holdTimer = 0;
    let rafId = 0;

    let cursorX = startX;
    let cursorY = startY;
    let posX = startX;
    let posY = startY;
    let velX = 0;
    let rotZ = 0;

    let ghost = null;
    let sellZoneEl = null;
    let sellZoneHitTarget = null;
    let sellMarketPanel = null;
    let hoveredSell = false;
    let hoveredSocket = null;
    let hoveredMeta = null;
    let hoveredCheck = { ok: false };

    const showSellZone = source.kind === "slot" && Boolean(onEdgeSell);

    const getSockets = () => {
      const root = (typeof scopeRoot === "function" ? scopeRoot() : scopeRoot) || document;
      return [...root.querySelectorAll("[data-shield-socket]")];
    };

    const hideHoverRejectBadge = (sock) => {
      if (!sock) return;
      const b = sock.querySelector(".f-socket-reject-badge.is-hover-only");
      if (b && b.parentNode) b.parentNode.removeChild(b);
    };

    const showHoverRejectBadge = (sock, reason) => {
      if (!sock || !reason) return;
      let b = sock.querySelector(".f-socket-reject-badge");
      if (!b) {
        b = el("div", "f-socket-reject-badge is-hover-only mono");
        sock.appendChild(b);
      }
      b.textContent = reason;
      b.classList.add("is-visible");
    };

    const clearHoverStates = () => {
      getSockets().forEach((sock) => {
        sock.classList.remove("is-drop-ready", "is-drop-over", "is-drop-invalid");
        delete sock.dataset.dodge;
        hideHoverRejectBadge(sock);
      });
    };

    const isInsideSellZone = (x, y) => {
      if (!sellZoneHitTarget) return false;
      const rect = sellZoneHitTarget.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return false;
      return x >= rect.left - 12 && x <= rect.right + 12 && y >= rect.top - 12 && y <= rect.bottom + 12;
    };

    const findMagneticSocket = (x, y) => {
      const sockets = getSockets();
      let best = null;
      let bestDist = Infinity;
      for (const sock of sockets) {
        const rect = sock.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const inside = x >= rect.left - 18 && x <= rect.right + 18 && y >= rect.top - 18 && y <= rect.bottom + 18;
        const dist = Math.hypot(x - cx, y - cy);
        const radius = Math.max(82, Math.max(rect.width, rect.height) * 0.72);
        if ((inside || dist <= radius) && dist < bestDist) {
          best = { sock, rect, cx, cy, dist };
          bestDist = dist;
        }
      }
      return best;
    };

    const mountSellZone = (layer) => {
      const mktPanel = document.querySelector("#market-mount:not(.is-sheet-mode) .f-market-panel");
      const mktRect = mktPanel ? mktPanel.getBoundingClientRect() : null;
      const refundTxt = debater && typeof debater._price === "number" ? `+${debater._price.toFixed(1)}M REFUND` : "";

      if (mktPanel && mktRect && mktRect.width > 120 && mktRect.height > 120) {
        // Desktop: turn the entire Market panel red as the Drop-to-Sell zone!
        sellMarketPanel = mktPanel;
        mktPanel.classList.add("is-sell-target");
        sellZoneEl = el("div", "f-market-sell-overlay");
        const inner = el("div", "f-market-sell-inner");
        const ico = el("div", "f-market-sell-ico");
        ico.appendChild(svgIcon("close", 28));
        inner.appendChild(ico);
        inner.appendChild(el("div", "f-market-sell-title mono", "DROP HERE TO SELL"));
        if (refundTxt) {
          inner.appendChild(el("div", "f-market-sell-sub mono", refundTxt));
        }
        sellZoneEl.appendChild(inner);
        mktPanel.appendChild(sellZoneEl);
        sellZoneHitTarget = mktPanel;
        window.requestAnimationFrame(() => sellZoneEl && sellZoneEl.classList.add("is-visible"));
      } else {
        // Mobile / Compact viewport: slide up a matching full-width red Market Sell Zone
        sellZoneEl = el("div", "f-mobile-sell-zone");
        const ico = el("span", "f-market-sell-ico is-sm");
        ico.appendChild(svgIcon("close", 20));
        sellZoneEl.appendChild(ico);
        const copy = el("div", "f-mobile-sell-copy");
        copy.appendChild(el("span", "f-market-sell-title mono", "DROP HERE TO SELL"));
        if (refundTxt) {
          copy.appendChild(el("span", "f-market-sell-sub mono", refundTxt));
        }
        sellZoneEl.appendChild(copy);
        layer.appendChild(sellZoneEl);
        sellZoneHitTarget = sellZoneEl;
        window.requestAnimationFrame(() => sellZoneEl && sellZoneEl.classList.add("is-visible"));
      }
    };

    const startDrag = () => {
      if (dragging || cancelledBeforeDrag) return;
      dragging = true;
      try {
        handleEl.setPointerCapture(pointerId);
      } catch (_err) {
        // Ignore
      }
      try {
        const sel = window.getSelection && window.getSelection();
        if (sel && sel.rangeCount > 0) sel.removeAllRanges();
      } catch (_err) {
        // Ignore
      }
      sfx.pickup();
      document.body.classList.add("f-is-dragging-shield");
      handleEl.classList.add("is-drag-source");

      const layer = getFxLayer();

      if (showSellZone) {
        mountSellZone(layer);
      }

      ghost = el("div", "f-drag-ghost");
      const tokenClone = renderShieldToken(debater, { size: "md", interactive: false });
      ghost.appendChild(tokenClone);
      const pill = el("div", "f-drag-ghost-tag mono", `${debater.display_name.split(" ")[0]} · ${debater._price.toFixed(1)}M`);
      ghost.appendChild(pill);
      layer.appendChild(ghost);

      const startRect = handleEl.getBoundingClientRect();
      posX = startRect.left + startRect.width / 2;
      posY = startRect.top + startRect.height / 2;

      getSockets().forEach((sock) => {
        const target = { group: sock.dataset.slotGroup, idx: Number(sock.dataset.slotIdx) };
        const check = canDropOnSocket ? canDropOnSocket(target) : { ok: true };
        if (check.ok) sock.classList.add("is-drop-ready");
      });

      const step = () => {
        if (!dragging || !ghost) return;

        let targetX = cursorX;
        let targetY = cursorY;

        hoveredSell = isInsideSellZone(cursorX, cursorY);
        if (sellZoneEl) sellZoneEl.classList.toggle("is-hot", hoveredSell);
        if (sellMarketPanel) sellMarketPanel.classList.toggle("is-sell-hot", hoveredSell);

        if (hoveredSell) {
          if (hoveredSocket) {
            hoveredSocket.classList.remove("is-drop-over", "is-drop-invalid");
            delete hoveredSocket.dataset.dodge;
            hideHoverRejectBadge(hoveredSocket);
            hoveredSocket = null;
            hoveredMeta = null;
            hoveredCheck = { ok: false };
          }
        } else {
          // Magnetic pull toward nearest shield-shaped hole
          const hit = findMagneticSocket(cursorX, cursorY);
          if (hit) {
            const target = { group: hit.sock.dataset.slotGroup, idx: Number(hit.sock.dataset.slotIdx) };
            const isSameOrigin =
              source.kind === "slot" && source.group === target.group && source.idx === target.idx;
            const check = isSameOrigin
              ? { ok: true, same: true }
              : canDropOnSocket
                ? canDropOnSocket(target)
                : { ok: true };

            if (hoveredSocket !== hit.sock) {
              getSockets().forEach((s) => {
                s.classList.remove("is-drop-over", "is-drop-invalid");
                delete s.dataset.dodge;
                hideHoverRejectBadge(s);
              });
              hoveredSocket = hit.sock;
              hoveredMeta = target;
              hoveredCheck = check;
            }

            if (check.ok) {
              hit.sock.classList.add("is-drop-over");
              hit.sock.classList.remove("is-drop-invalid");
              hideHoverRejectBadge(hit.sock);
              targetX = cursorX + (hit.cx - cursorX) * 0.28;
              targetY = cursorY + (hit.cy - cursorY) * 0.28;
              if (!isSameOrigin && hit.sock.dataset.occupied === "true") {
                hit.sock.dataset.dodge = "true";
              }
            } else {
              hit.sock.classList.add("is-drop-invalid");
              hit.sock.classList.remove("is-drop-over");
              showHoverRejectBadge(hit.sock, check.reason || "Not allowed here");
            }
          } else if (hoveredSocket) {
            hoveredSocket.classList.remove("is-drop-over", "is-drop-invalid");
            delete hoveredSocket.dataset.dodge;
            hideHoverRejectBadge(hoveredSocket);
            hoveredSocket = null;
            hoveredMeta = null;
            hoveredCheck = { ok: false };
          }
        }

        const follow = prefersReducedMotion() ? 1 : 0.24;
        const prevX = posX;
        posX += (targetX - posX) * follow;
        posY += (targetY - posY) * follow;
        velX = posX - prevX;

        const targetRot = prefersReducedMotion() ? 0 : Math.max(-12, Math.min(12, velX * 0.92));
        rotZ += (targetRot - rotZ) * 0.22;

        const scale = hoveredSell ? 0.92 : hoveredSocket && hoveredCheck.ok ? 1.04 : 1.09;
        ghost.style.transform =
          `translate3d(${posX.toFixed(1)}px, ${posY.toFixed(1)}px, 0) ` +
          `translate(-50%, -50%) rotate(${rotZ.toFixed(2)}deg) scale(${scale})`;

        rafId = window.requestAnimationFrame(step);
      };

      rafId = window.requestAnimationFrame(step);
    };

    const cleanupDragVisuals = (snapTargetRect = null) => {
      if (rafId) window.cancelAnimationFrame(rafId);
      dragging = false;
      const nowStamp = String(Date.now());
      handleEl.dataset.dragEndedAt = nowStamp;
      const parentSock = handleEl.closest("[data-shield-socket]");
      if (parentSock) parentSock.dataset.dragEndedAt = nowStamp;

      document.body.classList.remove("f-is-dragging-shield");
      handleEl.classList.remove("is-drag-source");
      clearHoverStates();

      if (sellMarketPanel) {
        sellMarketPanel.classList.remove("is-sell-target", "is-sell-hot");
        sellMarketPanel = null;
      }
      if (sellZoneEl) {
        const d = sellZoneEl;
        d.classList.remove("is-visible", "is-hot");
        window.setTimeout(() => {
          if (d.parentNode) d.parentNode.removeChild(d);
        }, 180);
        sellZoneEl = null;
      }
      sellZoneHitTarget = null;

      if (!ghost) return;
      const g = ghost;
      ghost = null;

      if (snapTargetRect && !prefersReducedMotion() && typeof g.animate === "function") {
        const endX = snapTargetRect.left + snapTargetRect.width / 2;
        const endY = snapTargetRect.top + snapTargetRect.height / 2;
        const anim = g.animate(
          [
            {
              transform: `translate3d(${posX.toFixed(1)}px, ${posY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(${rotZ.toFixed(1)}deg) scale(1.05)`,
              opacity: 1,
            },
            {
              transform: `translate3d(${endX.toFixed(1)}px, ${endY.toFixed(1)}px, 0) translate(-50%, -50%) rotate(0deg) scale(0.95)`,
              opacity: 0.15,
            },
          ],
          { duration: 180, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }
        );
        anim.onfinish = () => {
          if (g.parentNode) g.parentNode.removeChild(g);
        };
      } else if (g.parentNode) {
        g.parentNode.removeChild(g);
      }
    };

    const onTouchMoveGuard = (ev) => {
      if (dragging && ev.cancelable) ev.preventDefault();
    };

    if (isTouch) {
      // Brief press-and-hold (160ms) starts smooth touch drag without hijacking vertical page scroll
      holdTimer = window.setTimeout(() => {
        holdTimer = 0;
        if (!cancelledBeforeDrag && !dragging) {
          startDrag();
        }
      }, 160);
      window.addEventListener("touchmove", onTouchMoveGuard, { passive: false });
    }

    const onMove = (ev) => {
      if (ev.pointerId !== pointerId) return;
      cursorX = ev.clientX;
      cursorY = ev.clientY;
      const dist = Math.hypot(cursorX - startX, cursorY - startY);
      if (isTouch) {
        if (!dragging && dist >= 10) {
          // User started scrolling before hold elapsed -> cancel drag so page scrolls freely
          cancelledBeforeDrag = true;
          if (holdTimer) {
            window.clearTimeout(holdTimer);
            holdTimer = 0;
          }
          return;
        }
      } else if (!dragging && dist >= 6) {
        startDrag();
      }
      if (dragging) ev.preventDefault();
    };

    const onUp = (ev) => {
      if (ev.pointerId !== pointerId) return;
      if (holdTimer) {
        window.clearTimeout(holdTimer);
        holdTimer = 0;
      }
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      if (isTouch) {
        window.removeEventListener("touchmove", onTouchMoveGuard);
      }

      if (!dragging) return;

      if (hoveredSell && onEdgeSell) {
        cleanupDragVisuals(null);
        onEdgeSell(source);
      } else if (hoveredSocket && hoveredMeta && hoveredCheck.ok && !hoveredCheck.same) {
        const dropSock = hoveredSocket;
        const dropTarget = hoveredMeta;
        cleanupDragVisuals(null);
        if (onDropOnSocket) onDropOnSocket(source, dropTarget, dropSock);
      } else {
        const originRect = handleEl.getBoundingClientRect();
        const rejectedSock = hoveredSocket;
        const rejectedCheck = hoveredCheck;
        const originSock = handleEl.closest("[data-shield-socket]");
        cleanupDragVisuals(originRect);
        if (rejectedSock && rejectedCheck && !rejectedCheck.ok) {
          const reason = rejectedCheck.reason || "Swap not allowed.";
          sfx.reject();
          triggerSocketRejectFlash(rejectedSock, reason);
          if (originSock && originSock !== rejectedSock) {
            triggerSocketRejectFlash(originSock, "");
          }
          if (onReject) onReject(reason);
        }
      }
    };

    window.addEventListener("pointermove", onMove, { passive: false });
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  });
}

// ---------------------------------------------------------------------------
// 5. Ambient Smoothness: Hover 3D Tilt, Rolling Counters, Staggered Reveals
// ---------------------------------------------------------------------------

export function attachShieldHoverTilt(tokenEl) {
  if (!tokenEl || prefersReducedMotion()) return;
  if (typeof window !== "undefined" && window.matchMedia && !window.matchMedia("(hover: hover)").matches) {
    return;
  }

  tokenEl.addEventListener("pointermove", (ev) => {
    if (document.body.classList.contains("f-is-dragging-shield")) return;
    const rect = tokenEl.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const nx = (ev.clientX - rect.left) / rect.width - 0.5;
    const ny = (ev.clientY - rect.top) / rect.height - 0.5;
    const rx = (-ny * 10).toFixed(2);
    const ry = (nx * 10).toFixed(2);
    tokenEl.style.transform = `perspective(420px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-1px)`;
  });

  tokenEl.addEventListener("pointerleave", () => {
    tokenEl.style.transform = "";
  });
}

const activeCounterRafs = new WeakMap();

export function animateNumber(node, fromVal, toVal, formatter, duration = 320) {
  if (!node) return;
  const prevRaf = activeCounterRafs.get(node);
  if (prevRaf) window.cancelAnimationFrame(prevRaf);

  const a = Number(fromVal);
  const b = Number(toVal);
  if (!Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 0.005 || prefersReducedMotion()) {
    node.textContent = formatter(b);
    return;
  }

  const start = performance.now();
  const tick = (now) => {
    const t = Math.min(1, (now - start) / duration);
    const eased = 1 - Math.pow(1 - t, 3);
    const cur = a + (b - a) * eased;
    node.textContent = formatter(cur);
    if (t < 1) {
      activeCounterRafs.set(node, window.requestAnimationFrame(tick));
    } else {
      node.textContent = formatter(b);
      activeCounterRafs.delete(node);
    }
  };
  activeCounterRafs.set(node, window.requestAnimationFrame(tick));
}

export function staggerReveal(nodes, stepMs = 45) {
  if (!nodes || prefersReducedMotion()) return;
  nodes.forEach((node, idx) => {
    node.style.opacity = "0";
    node.style.transform = "translateY(10px) scale(0.985)";
    window.setTimeout(() => {
      node.style.transition =
        "opacity 240ms ease, transform 280ms cubic-bezier(0.22, 1, 0.36, 1)";
      node.style.opacity = "1";
      node.style.transform = "translateY(0) scale(1)";
    }, idx * stepMs);
  });
}

export function triggerHeroCelebration(elNode, color = "#d1d626") {
  if (!elNode || prefersReducedMotion()) return;
  window.requestAnimationFrame(() => {
    const rect = elNode.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      spawnTierSparks(rect, color, 10);
    }
  });
}

/**
 * Attaches silky 60fps GPU swipe-down-to-dismiss touch tracking to any mobile bottom sheet.
 * Respects inner scroll containers (only drags when scrollTop <= 0 or pulling the header/handle).
 */
export function attachSheetSwipeDismiss(sheetEl, { onDismiss, scrollSelector = null } = {}) {
  if (!sheetEl || sheetEl._swipeDismissAttached) return;
  sheetEl._swipeDismissAttached = true;

  let startY = 0;
  let lastY = 0;
  let startTime = 0;
  let dragging = false;
  let eligible = false;

  const isScrollAtTop = (target) => {
    if (!scrollSelector) return sheetEl.scrollTop <= 1;
    const scroller = sheetEl.querySelector(scrollSelector);
    if (!scroller) return sheetEl.scrollTop <= 1;
    if (!scroller.contains(target)) return true; // Dragging handle/header always dismisses
    return scroller.scrollTop <= 1;
  };

  sheetEl.addEventListener(
    "touchstart",
    (e) => {
      if (!e.touches || e.touches.length !== 1) return;
      eligible = isScrollAtTop(e.target);
      if (!eligible) return;
      startY = e.touches[0].clientY;
      lastY = startY;
      startTime = performance.now();
      dragging = false;
    },
    { passive: true }
  );

  sheetEl.addEventListener(
    "touchmove",
    (e) => {
      if (!eligible || !e.touches || e.touches.length !== 1) return;
      const y = e.touches[0].clientY;
      const dy = y - startY;
      if (!dragging) {
        if (dy > 8) {
          dragging = true;
          sheetEl.style.transition = "none";
          sheetEl.style.animation = "none";
        } else if (dy < -8) {
          eligible = false;
          return;
        }
      }
      if (dragging) {
        lastY = y;
        const clamped = Math.max(0, dy);
        sheetEl.style.transform = `translate3d(0, ${clamped.toFixed(1)}px, 0)`;
        if (e.cancelable) e.preventDefault();
      }
    },
    { passive: false }
  );

  const finishDrag = () => {
    if (!dragging) return;
    dragging = false;
    const dy = Math.max(0, lastY - startY);
    const elapsed = Math.max(16, performance.now() - startTime);
    const velocity = dy / elapsed; // px/ms

    if (dy >= 92 || (dy >= 42 && velocity >= 0.55)) {
      haptic("tap");
      sheetEl.style.transition = "transform 170ms cubic-bezier(0.32, 0, 0.67, 0), opacity 150ms ease";
      sheetEl.style.transform = "translate3d(0, 100%, 0)";
      sheetEl.style.opacity = "0";
      window.setTimeout(() => {
        sheetEl.style.transform = "";
        sheetEl.style.opacity = "";
        sheetEl.style.transition = "";
        sheetEl.style.animation = "";
        if (onDismiss) onDismiss();
      }, 170);
    } else {
      sheetEl.style.transition = "transform 220ms cubic-bezier(0.22, 1, 0.36, 1)";
      sheetEl.style.transform = "translate3d(0, 0, 0)";
      window.setTimeout(() => {
        sheetEl.style.transform = "";
        sheetEl.style.transition = "";
        sheetEl.style.animation = "";
      }, 230);
    }
  };

  sheetEl.addEventListener("touchend", finishDrag, { passive: true });
  sheetEl.addEventListener("touchcancel", finishDrag, { passive: true });
}

export { debaterSparkColor };
