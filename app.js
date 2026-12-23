/* Debate Scout — Static client-side search, FIFA scouting profiles & Download Card flow */

(function () {
  "use strict";

  // TODO: Replace placeholder removalUrl / removalEmail with your real contact email or GitHub Issue URL.
  const SITE_CONFIG = {
    dataUrl: "./data/debaters.json",
    removalUrl: "mailto:PLACEHOLDER-privacy@example.com?subject=Karticky%20Profile%20Removal%20Request",
    maxSearchResults: 40,
    maxGateResults: 12,
    leaderboardLimit: 12,
    leaderboardStep: 25,
    lowSampleThreshold: 5,
    minTopicSpeeches: 3,
    minTopicWeight: 2.0,
  };

  const SHORT_TOPIC_LABELS = {
    "Economics": "Economics",
    "International Relations & Military": "IR & Military",
    "Politics": "Politics",
    "Law & Criminal Justice": "Law & Justice",
    "Science & Technology": "Science & Tech",
    "Health & Bioethics": "Health",
    "Environment": "Environment",
    "Social Justice & Identity": "Social Justice",
    "Education & Academia": "Education",
    "Philosophy & Religion": "Philosophy",
    "Culture & Relationships": "Culture & Rel.",
    "Media & Arts": "Media & Arts",
    "Sports": "Sports",
    "Other": "Other",
  };

  const NON_DECOMPOSING_MAP = {
    "đ": "d",
    "Đ": "d",
    "ł": "l",
    "Ł": "l",
    "ø": "o",
    "Ø": "o",
    "ß": "ss",
    "þ": "th",
    "Þ": "th",
    "æ": "ae",
    "Æ": "ae",
    "œ": "oe",
    "Œ": "oe",
  };

  function normalizeSearch(str) {
    if (!str) return "";
    let mapped = "";
    for (const ch of String(str)) {
      mapped += NON_DECOMPOSING_MAP[ch] || ch;
    }
    return mapped
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]+/g, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  function escapeHtml(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function shortTopic(topic) {
    return SHORT_TOPIC_LABELS[topic] || topic;
  }

  function formatSigned(num, decimals = 2) {
    if (typeof num !== "number" || !Number.isFinite(num)) return "0.00";
    if (num > 0) return `+${num.toFixed(decimals)}`;
    if (num < 0) return `−${Math.abs(num).toFixed(decimals)}`;
    return num.toFixed(decimals);
  }

  function totalCareerStats(debater) {
    const stats = debater.stats || {};
    let tournaments = 0;
    let speeches = 0;
    let replies = 0;
    for (const fmt of Object.keys(stats)) {
      tournaments += stats[fmt].tournaments || 0;
      speeches += stats[fmt].speeches || 0;
      replies += stats[fmt].reply_speeches || 0;
    }
    return { tournaments, speeches, replies };
  }

  const SHOWCASE_MOCK_DEBATERS = [
    {
      id: "demo-white-0",
      display_name: "Novice Speaker",
      overall_rating: 72,
      format_ratings: { KP: 72, WSDC: null, BP: null, RP: null },
      formats: ["KP"],
      wsdc_count: 0,
      eurosdc_count: 0,
      total_ib: null,
      ib_tier: "white",
      positions_spoken: { A1: 8, N1: 6 },
      stats: { KP: { rating: 72, avg_score: 74.5, z_score: 0.0, tournaments: 2, speeches: 8 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Black / no border (IB null / <25) · 0 stars · 1st speaker",
    },
    {
      id: "demo-bronze-euro",
      display_name: "Euro Alumni",
      overall_rating: 76,
      format_ratings: { KP: 75, WSDC: 77, BP: null, RP: 74 },
      formats: ["KP", "WSDC"],
      wsdc_count: 0,
      eurosdc_count: 3,
      total_ib: 35.4,
      ib_tier: "bronze",
      positions_spoken: { A2: 12, N2: 10 },
      stats: { KP: { rating: 75, avg_score: 77.2, z_score: 0.3, tournaments: 4, speeches: 18 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Bronze border (35.4 IB) · 3× EuroSDC → 1 silver star · 2nd speaker",
    },
    {
      id: "demo-silver-override",
      display_name: "WSDC Override",
      overall_rating: 82,
      format_ratings: { KP: 81, WSDC: 83, BP: 79, RP: null },
      formats: ["KP", "WSDC", "BP"],
      wsdc_count: 1,
      eurosdc_count: 3,
      total_ib: 75.2,
      ib_tier: "silver",
      positions_spoken: { A3: 14, N3: 11 },
      stats: { KP: { rating: 81, avg_score: 80.1, z_score: 0.9, tournaments: 6, speeches: 25 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Silver border (75.2 IB) · 1× WSDC + 3× EuroSDC → 1 gold star · 3rd speaker",
    },
    {
      id: "demo-gold-2wsdc",
      display_name: "Two-Time Worlds",
      overall_rating: 88,
      format_ratings: { KP: 87, WSDC: 89, BP: 85, RP: 86 },
      formats: ["KP", "WSDC", "BP"],
      wsdc_count: 2,
      eurosdc_count: 1,
      total_ib: 150.8,
      ib_tier: "gold",
      positions_spoken: { A2: 20, N2: 18 },
      stats: { KP: { rating: 87, avg_score: 82.6, z_score: 1.5, tournaments: 9, speeches: 38 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Glowing Gold border (150.8 IB) · 2 golden stars · 2nd speaker",
    },
    {
      id: "demo-ruby-4wsdc",
      display_name: "Hall of Fame",
      overall_rating: 102,
      format_ratings: { KP: 96, WSDC: 101, BP: 93, RP: 97 },
      formats: ["KP", "WSDC", "BP"],
      wsdc_count: 4,
      eurosdc_count: 2,
      total_ib: 280.5,
      ib_tier: "ruby",
      positions_spoken: { A1: 30, N1: 28 },
      stats: { KP: { rating: 96, avg_score: 85.4, z_score: 2.1, tournaments: 14, speeches: 58 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Glowing Ruby 1-ring (280.5 IB) · 4 golden stars · 1st speaker",
    },
    {
      id: "demo-ruby-2ring",
      display_name: "Double Ruby",
      overall_rating: 90,
      format_ratings: { KP: 89, WSDC: null, BP: 76, RP: null },
      formats: ["KP", "BP"],
      wsdc_count: 0,
      eurosdc_count: 0,
      total_ib: 550.0,
      ib_tier: "ruby",
      positions_spoken: { A2: 24, N2: 22 },
      stats: { KP: { rating: 89, avg_score: 83.2, z_score: 1.4, tournaments: 22, speeches: 96 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Glowing Ruby 2-ring (550.0 IB) · 0 stars · 2nd speaker",
    },
    {
      id: "demo-ruby-3ring",
      display_name: "Triple Ruby",
      overall_rating: 96,
      format_ratings: { KP: 94, WSDC: 91, BP: 88, RP: 90 },
      formats: ["KP", "WSDC", "BP"],
      wsdc_count: 2,
      eurosdc_count: 0,
      total_ib: 1252.5,
      ib_tier: "ruby",
      positions_spoken: { A1: 40, N1: 38 },
      stats: { KP: { rating: 94, avg_score: 84.5, z_score: 1.8, tournaments: 48, speeches: 190 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Glowing Ruby 3-ring (1,252.5 IB) · 2 golden stars · 1st speaker",
    },
  ];

  const state = {
    dataset: null,
    debaters: [],
    byId: new Map(),
    demoById: new Map(SHOWCASE_MOCK_DEBATERS.map((d) => [d.id, d])),
    isShowcaseMode: new URLSearchParams(window.location.search).get("demo") === "showcase",
    isUnlocked: false,
    isRevealing: false,
    revealedDebater: null,
    activeFormat: "ALL",
    showLegacy: false,
    legacyCutoffMs: 0,
    query: "",
    gateQuery: "",
    leaderboardPool: [],
    leaderboardShown: SITE_CONFIG.leaderboardLimit,
    selectedDebater: null,
    uploadedImage: null,
    uploadedFilename: "",
  };

  // DOM References
  const dom = {
    onboardingGate: document.getElementById("onboarding-gate"),
    gatePrompt: document.getElementById("gate-prompt"),
    gateSearchInput: document.getElementById("gate-search-input"),
    gateSearchClear: document.getElementById("gate-search-clear"),
    gateHint: document.getElementById("gate-hint"),
    gateResultsList: document.getElementById("gate-results-list"),
    packRevealOverlay: document.getElementById("pack-reveal-overlay"),
    packRevealMover: document.getElementById("pack-reveal-mover"),
    packRevealCard: document.getElementById("pack-reveal-card"),
    packRevealCrestMount: document.getElementById("pack-reveal-crest-mount"),
    datasetMeta: document.getElementById("dataset-meta"),
    brandHome: document.getElementById("brand-home"),
    searchInput: document.getElementById("search-input"),
    searchClear: document.getElementById("search-clear"),
    filterPills: Array.from(document.querySelectorAll(".filter-pill")),
    statusBanner: document.getElementById("status-banner"),
    discoveryView: document.getElementById("discovery-view"),
    showcaseMount: document.getElementById("showcase-mount"),
    personalHero: document.getElementById("personal-hero"),
    leaderboardSection: document.getElementById("leaderboard-section"),
    leaderboardTitle: document.getElementById("leaderboard-title"),
    showLegacyBtn: document.getElementById("show-legacy-btn"),
    leaderboardList: document.getElementById("leaderboard-list"),
    leaderboardFooter: document.getElementById("leaderboard-footer"),
    leaderboardMoreBtn: document.getElementById("leaderboard-more-btn"),
    leaderboardStatus: document.getElementById("leaderboard-status"),
    leaderboardSentinel: document.getElementById("leaderboard-sentinel"),
    searchResultsView: document.getElementById("search-results-view"),
    searchResultsHeading: document.getElementById("search-results-heading"),
    searchResultsList: document.getElementById("search-results-list"),
    profileView: document.getElementById("profile-view"),
    profileMount: document.getElementById("profile-mount"),
    backBtn: document.getElementById("back-btn"),
    downloadCardBtn: document.getElementById("download-card-btn"),
    removalLink: document.getElementById("removal-link"),
    openMethodologyBtn: document.getElementById("open-methodology-btn"),
    footerMethodologyBtn: document.getElementById("footer-methodology-btn"),
    methodologyModal: document.getElementById("methodology-modal"),
    downloadModal: document.getElementById("download-modal"),
    cardModalDebaterName: document.getElementById("card-modal-debater-name"),
    cardStepPhoto: document.getElementById("card-step-photo"),
    cardStepReveal: document.getElementById("card-step-reveal"),
    photoDropzone: document.getElementById("photo-dropzone"),
    photoInput: document.getElementById("card-photo-input"),
    photoDropzoneEmpty: document.getElementById("photo-dropzone-empty"),
    photoPreviewWrap: document.getElementById("photo-preview-wrap"),
    photoPreviewImg: document.getElementById("photo-preview-img"),
    photoFilename: document.getElementById("photo-filename"),
    photoAdjustControls: document.getElementById("photo-adjust-controls"),
    photoZoom: document.getElementById("photo-zoom"),
    photoOffsetY: document.getElementById("photo-offset-y"),
    useNoPhotoBtn: document.getElementById("use-no-photo-btn"),
    revealWithPhotoBtn: document.getElementById("reveal-with-photo-btn"),
    revealStage: document.getElementById("reveal-stage"),
    cardCanvas: document.getElementById("fifa-card-canvas"),
    changePhotoBtn: document.getElementById("change-photo-btn"),
    replayRevealBtn: document.getElementById("replay-reveal-btn"),
    savePngBtn: document.getElementById("save-png-btn"),
  };

  function showBanner(message, isError = false) {
    dom.statusBanner.textContent = message;
    dom.statusBanner.classList.toggle("error", isError);
    dom.statusBanner.classList.remove("hidden");
  }

  function hideBanner() {
    dom.statusBanner.classList.add("hidden");
  }

  function renderFormatPills(formats) {
    return (formats || [])
      .map((fmt) => `<span class="fmt-badge fmt-${escapeHtml(fmt)}">${escapeHtml(fmt)}</span>`)
      .join("");
  }

  function updateFilterCounts() {
    const counts = { ALL: state.debaters.length, KP: 0, WSDC: 0, BP: 0 };
    for (const d of state.debaters) {
      for (const f of d.formats || []) {
        if (f in counts) counts[f] += 1;
      }
    }
    for (const span of document.querySelectorAll(".pill-count")) {
      const key = span.getAttribute("data-count");
      if (key && key in counts) {
        span.textContent = `(${counts[key]})`;
      }
    }
  }

  function filterByFormat(list) {
    if (state.activeFormat === "ALL") return list;
    return list.filter((d) => (d.formats || []).includes(state.activeFormat));
  }

  let sampleStarCounter = 0;

  function parseTournamentDateMs(dateStr, referenceYear) {
    if (!dateStr) return 0;
    const s = String(dateStr).trim();
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
      const ms = Date.parse(s.slice(0, 10) + "T00:00:00Z");
      return Number.isFinite(ms) ? ms : 0;
    }
    const ym = s.match(/^(19\d{2}|20\d{2})/);
    if (ym) {
      const yr = parseInt(ym[1], 10);
      // Year-only Tabbycat dates (e.g. "2026"): treat current reference year as active
      const iso = yr >= referenceYear ? `${yr}-12-31T00:00:00Z` : `${yr}-07-01T00:00:00Z`;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : 0;
    }
    return 0;
  }

  function computeLastKpWsMs(debater, referenceYear) {
    let best = 0;
    for (const t of debater.recent_tournaments || []) {
      if (t.format !== "KP" && t.format !== "WSDC") continue;
      const ms = parseTournamentDateMs(t.date, referenceYear);
      if (ms > best) best = ms;
    }
    return best;
  }

  function matchesDistinctTokenPrefixes(nameTokens, queryTokens) {
    if (queryTokens.length > nameTokens.length) return false;
    // Backtracking match so each query token consumes a distinct name token by prefix
    // (e.g. "krystof o" requires "krystof..." + a DIFFERENT token starting with "o", not the 'o' inside "krystof")
    const used = new Array(nameTokens.length).fill(false);
    function dfs(qIdx) {
      if (qIdx >= queryTokens.length) return true;
      const qTok = queryTokens[qIdx];
      for (let i = 0; i < nameTokens.length; i++) {
        if (!used[i] && nameTokens[i].startsWith(qTok)) {
          used[i] = true;
          if (dfs(qIdx + 1)) return true;
          used[i] = false;
        }
      }
      return false;
    }
    return dfs(0);
  }

  function renderGateResults() {
    if (!dom.gateResultsList) return;
    const raw = state.gateQuery || "";
    const norm = normalizeSearch(raw);
    if (dom.gateSearchClear) {
      dom.gateSearchClear.classList.toggle("hidden", !raw);
    }
    if (!norm) {
      if (dom.gateHint) dom.gateHint.classList.add("hidden");
      dom.gateResultsList.classList.add("hidden");
      dom.gateResultsList.innerHTML = "";
      return;
    }

    const queryTokens = norm.split(" ").filter(Boolean);
    // Require typing into the surname (>= 2 tokens, e.g. "Kryštof O") before revealing whisper matches
    if (queryTokens.length < 2) {
      if (dom.gateHint) dom.gateHint.classList.remove("hidden");
      dom.gateResultsList.classList.add("hidden");
      dom.gateResultsList.innerHTML = "";
      return;
    }

    if (dom.gateHint) dom.gateHint.classList.add("hidden");

    const matches = [];
    for (const d of state.debaters) {
      if (!matchesDistinctTokenPrefixes(d._tokens, queryTokens)) continue;
      let rankScore = 0;
      if (d._searchKey === norm) rankScore = 3;
      else if (d._searchKey.startsWith(norm)) rankScore = 2;
      else rankScore = 1;
      matches.push({ d, rankScore });
    }
    // Sort strictly by name match quality + alphabetical so scores/rankings cannot be inferred before reveal
    matches.sort((a, b) => {
      if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
      return a.d.display_name.localeCompare(b.d.display_name, "cs");
    });

    const shown = matches.slice(0, SITE_CONFIG.maxGateResults);
    // Count duplicate display names in shown list so identical names (e.g. Matěj Marek) can be distinguished neutrally by last active year
    const nameCounts = new Map();
    for (const item of shown) {
      const k = item.d._searchKey;
      nameCounts.set(k, (nameCounts.get(k) || 0) + 1);
    }

    dom.gateResultsList.classList.remove("hidden");
    if (shown.length === 0) {
      dom.gateResultsList.innerHTML = `<div class="gate-empty">No debater matched "${escapeHtml(raw)}".</div>`;
      return;
    }

    dom.gateResultsList.innerHTML = shown
      .map(({ d }) => {
        const isDup = (nameCounts.get(d._searchKey) || 0) > 1;
        const dupCue = isDup && d.last_active_year ? `<span class="gate-dup-cue tabular">active ${d.last_active_year}</span>` : "";
        return `
          <button type="button" class="gate-result-row" role="option" data-select-gate-debater="${escapeHtml(d.id)}">
            <span class="gate-redacted-badge tabular" aria-hidden="true">??</span>
            <span class="gate-result-name">${escapeHtml(d.display_name)}</span>
            ${dupCue}
            <span class="gate-result-action">Reveal &rarr;</span>
          </button>
        `;
      })
      .join("");
  }

  function renderPersonalHero(debater, { stagedForReveal = false } = {}) {
    if (!dom.personalHero || !debater) return;
    const renderer = window.FifaCardRenderer;
    const ibTier = renderer.getIbTier(debater);
    const starDisplay = renderer.getStarDisplay(debater);
    const totals = totalCareerStats(debater);
    const fr = debater.format_ratings || {};
    const kp = renderer.formatStatValue(fr.KP);
    const bp = renderer.formatStatValue(fr.BP);
    const ws = renderer.formatStatValue(fr.WSDC);
    const rp = renderer.formatStatValue(fr.RP);

    const careerIbBadge =
      typeof debater.total_ib === "number" && Number.isFinite(debater.total_ib)
        ? `<span class="ib-pill ib-pill-${ibTier}">IB ${debater.total_ib.toFixed(1)}</span>`
        : "";
    const starPill =
      starDisplay.kind === "gold"
        ? `<span class="star-pill star-pill-gold">${"★".repeat(Math.min(starDisplay.count, 5))} ${starDisplay.count}× WSDC</span>`
        : starDisplay.kind === "silver"
        ? `<span class="star-pill star-pill-silver">★ EuroSDC</span>`
        : "";

    const strongText =
      debater.strong_suits && debater.strong_suits.length > 0
        ? debater.strong_suits.map(shortTopic).join(" · ")
        : "Not enough tagged rounds yet";

    dom.personalHero.classList.remove("hidden");
    dom.personalHero.innerHTML = `
      <div class="personal-hero-layout">
        <div id="personal-crest-slot" class="personal-crest-slot ${stagedForReveal ? "is-hidden-slot" : ""}">
          ${renderShieldMarkup(debater)}
        </div>
        <div id="personal-info-panel" class="panel-card personal-info-panel ${stagedForReveal ? "is-pre-pop" : "is-revealed"}">
          <div class="personal-eyebrow">Your card</div>
          <div class="profile-name-row">
            <h1 class="personal-display-name">${escapeHtml(debater.display_name)}</h1>
            <div class="format-pills">${renderFormatPills(debater.formats)}${starPill}${careerIbBadge}</div>
          </div>
          <div class="personal-stats-strip">
            <div class="mini-stat-cell">
              <span class="mini-stat-val ${kp === "??" ? "missing" : ""}">${kp}</span>
              <span class="mini-stat-key">KP</span>
            </div>
            <div class="mini-stat-cell">
              <span class="mini-stat-val ${bp === "??" ? "missing" : ""}">${bp}</span>
              <span class="mini-stat-key">BP</span>
            </div>
            <div class="mini-stat-cell">
              <span class="mini-stat-val ${ws === "??" ? "missing" : ""}">${ws}</span>
              <span class="mini-stat-key">WS</span>
            </div>
            <div class="mini-stat-cell">
              <span class="mini-stat-val ${rp === "??" ? "missing" : ""}">${rp}</span>
              <span class="mini-stat-key">RP</span>
            </div>
          </div>
          <div class="personal-summary-row">
            <div class="personal-summary-item">
              <span class="personal-summary-lbl">Career</span>
              <span class="personal-summary-val tabular">${totals.tournaments} tournament${totals.tournaments === 1 ? "" : "s"} &middot; ${totals.speeches} speeches</span>
            </div>
            <div class="personal-summary-item">
              <span class="personal-summary-lbl">Strongest topics</span>
              <span class="personal-summary-val">${escapeHtml(strongText)}</span>
            </div>
          </div>
          <div class="personal-actions">
            <button type="button" class="btn-primary" data-open-debater="${escapeHtml(debater.id)}">Open full profile</button>
            <button type="button" class="btn-secondary" data-download-personal="${escapeHtml(debater.id)}">Download card</button>
            <button type="button" class="btn-ghost" id="switch-player-btn">Switch player</button>
          </div>
        </div>
      </div>
    `;
  }

  function unlockImmediately(debater = null) {
    state.isUnlocked = true;
    state.isRevealing = false;
    document.body.classList.remove("gate-locked", "reveal-staging", "reveal-chrome-in");
    if (dom.onboardingGate) dom.onboardingGate.classList.add("hidden");
    if (dom.packRevealOverlay) dom.packRevealOverlay.classList.add("hidden");
    if (dom.leaderboardSection) {
      dom.leaderboardSection.classList.remove("is-pre-slide", "is-slid-down");
    }
    if (debater) {
      state.revealedDebater = debater;
      renderPersonalHero(debater, { stagedForReveal: false });
    }
  }

  function reopenGate() {
    state.isUnlocked = false;
    state.isRevealing = false;
    state.selectedDebater = null;
    state.query = "";
    state.gateQuery = "";
    if (dom.searchInput) dom.searchInput.value = "";
    if (dom.gateSearchInput) dom.gateSearchInput.value = "";
    if (dom.gateResultsList) {
      dom.gateResultsList.classList.add("hidden");
      dom.gateResultsList.innerHTML = "";
    }
    if (window.location.hash) {
      history.pushState("", document.title, window.location.pathname + window.location.search);
    }
    document.body.classList.remove("reveal-staging", "reveal-chrome-in");
    document.body.classList.add("gate-locked");
    if (dom.onboardingGate) {
      dom.onboardingGate.classList.remove("hidden", "fading-out");
    }
    if (dom.gatePrompt) {
      dom.gatePrompt.classList.remove("fading-out");
    }
    window.scrollTo({ top: 0 });
    if (dom.gateSearchInput) {
      setTimeout(() => dom.gateSearchInput.focus(), 60);
    }
  }

  function startPackReveal(debater) {
    if (!debater || state.isRevealing) return;
    const reducedMotion =
      window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion || !dom.packRevealOverlay || !dom.packRevealMover || !dom.packRevealCard) {
      unlockImmediately(debater);
      updateView();
      return;
    }

    state.isRevealing = true;
    state.revealedDebater = debater;

    // 1. Fade out the name prompt cleanly
    if (dom.gatePrompt) dom.gatePrompt.classList.add("fading-out");

    setTimeout(() => {
      if (dom.onboardingGate) dom.onboardingGate.classList.add("hidden");

      // Mount full crest dead-center on dark stage & trigger 3D turn + shine + twinkle
      dom.packRevealCrestMount.innerHTML = renderShieldMarkup(debater);
      dom.packRevealMover.style.transition = "none";
      dom.packRevealMover.style.transform = "translate3d(0px, 0px, 0px) scale(1)";
      dom.packRevealCard.classList.remove("is-turning");
      dom.packRevealOverlay.classList.remove("hidden", "is-gliding");
      void dom.packRevealCard.offsetWidth;
      dom.packRevealCard.classList.add("is-turning");

      // 2. After turn + shine + twinkle (~1150ms), stage real page underneath & FLIP-glide crest to left slot
      setTimeout(() => {
        state.isUnlocked = true;
        document.body.classList.remove("gate-locked");
        document.body.classList.add("reveal-staging");

        // Render personal hero (slot hidden, info pre-pop) + leaderboard (pre-slide)
        dom.profileView.classList.add("hidden");
        dom.searchResultsView.classList.add("hidden");
        dom.discoveryView.classList.remove("hidden");
        renderPersonalHero(debater, { stagedForReveal: true });
        renderLeaderboard(true);
        if (dom.leaderboardSection) {
          dom.leaderboardSection.classList.remove("is-slid-down");
          dom.leaderboardSection.classList.add("is-pre-slide");
        }
        window.scrollTo({ top: 0 });

        requestAnimationFrame(() => {
          const targetSlot = document.getElementById("personal-crest-slot");
          const targetShield = targetSlot ? targetSlot.querySelector(".fifa-shield-wrapper") : null;
          const movingShield = dom.packRevealCrestMount.querySelector(".fifa-shield-wrapper");

          if (targetShield && movingShield) {
            const fromRect = movingShield.getBoundingClientRect();
            const toRect = targetShield.getBoundingClientRect();
            const fromCx = fromRect.left + fromRect.width / 2;
            const fromCy = fromRect.top + fromRect.height / 2;
            const toCx = toRect.left + toRect.width / 2;
            const toCy = toRect.top + toRect.height / 2;
            const dx = toCx - fromCx;
            const dy = toCy - fromCy;
            const scale = fromRect.width > 0 ? toRect.width / fromRect.width : 1;

            dom.packRevealOverlay.classList.add("is-gliding");
            dom.packRevealMover.style.transition =
              "transform 0.56s cubic-bezier(0.22, 1, 0.36, 1)";
            dom.packRevealMover.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0px) scale(${scale.toFixed(4)})`;
          }

          // 3. As crest settles on the left (~460ms into glide), pop out basic info panel from its right side
          setTimeout(() => {
            const infoPanel = document.getElementById("personal-info-panel");
            if (infoPanel) {
              infoPanel.classList.remove("is-pre-pop");
              infoPanel.classList.add("is-revealed");
            }
          }, 440);

          // Swap floating overlay seamlessly into permanent left slot at end of glide (580ms)
          setTimeout(() => {
            if (targetSlot) targetSlot.classList.remove("is-hidden-slot");
            dom.packRevealOverlay.classList.add("hidden");
            dom.packRevealOverlay.classList.remove("is-gliding");
            dom.packRevealCard.classList.remove("is-turning");
            dom.packRevealCrestMount.innerHTML = "";
          }, 580);

          // 4. After info pops out (~860ms after glide start), slide down Top rated + fade in browse chrome
          setTimeout(() => {
            document.body.classList.add("reveal-chrome-in");
            if (dom.leaderboardSection) {
              dom.leaderboardSection.classList.remove("is-pre-slide");
              dom.leaderboardSection.classList.add("is-slid-down");
            }
          }, 860);

          // Cleanup staging classes once all transitions complete
          setTimeout(() => {
            document.body.classList.remove("reveal-staging", "reveal-chrome-in");
            if (dom.leaderboardSection) {
              dom.leaderboardSection.classList.remove("is-slid-down");
            }
            state.isRevealing = false;
          }, 1450);
        });
      }, 1150);
    }, 220);
  }

  function renderRowStars(starDisplay) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) {
      return "";
    }
    const isGold = starDisplay.kind === "gold";
    sampleStarCounter += 1;
    const gradId = `row-star-grad-${sampleStarCounter}`;
    const strokeColor = isGold ? "#5a2d02" : "#1e293b";
    const stops = isGold
      ? `<stop offset="0%" stop-color="#fffbe0"/><stop offset="40%" stop-color="#facc15"/><stop offset="82%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/>`
      : `<stop offset="0%" stop-color="#ffffff"/><stop offset="44%" stop-color="#dbe4f0"/><stop offset="82%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#475569"/>`;

    const starSvg = (idx) => `
      <svg class="row-star-icon" viewBox="0 0 36 36" aria-hidden="true">
        ${idx === 0 ? `<defs><linearGradient id="${gradId}" x1="0%" y1="0%" x2="0%" y2="100%">${stops}</linearGradient></defs>` : ""}
        <polygon points="18,2.5 22.4,12.2 33,13.4 25,20.6 27.3,31 18,25.6 8.7,31 11,20.6 3,13.4 13.6,12.2"
          fill="url(#${gradId})" stroke="${strokeColor}" stroke-width="2.1" stroke-linejoin="round" />
      </svg>
    `;

    const label = isGold
      ? `${starDisplay.count}× WSDC championship star${starDisplay.count === 1 ? "" : "s"}`
      : "EuroSDC championship star";

    const icons = Array.from({ length: starDisplay.count }, (_, idx) => starSvg(idx)).join("");
    const countClass = `stars-count-${Math.min(starDisplay.count, 4)}`;
    return `<span class="row-stars star-kind-${starDisplay.kind} ${countClass}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icons}</span>`;
  }

  function renderDebaterRow(d) {
    const tier = window.FifaCardRenderer.getTierKey(d.overall_rating);
    const ibTier = window.FifaCardRenderer.getIbTier(d);
    const starDisplay = window.FifaCardRenderer.getStarDisplay(d);
    const rowStarsHtml = renderRowStars(starDisplay);
    const totals = totalCareerStats(d);
    const speechLabel =
      totals.replies > 0
        ? `${totals.speeches} speeches · ${totals.replies} replies`
        : `${totals.speeches} speeches`;

    return `
      <button type="button" class="result-row" data-open-debater="${escapeHtml(d.id)}" data-stars="${starDisplay.kind}:${starDisplay.count}" data-ib-tier="${ibTier}">
        <div class="result-left">
          <span class="row-ovr tier-${tier} ib-border-${ibTier} ${d.overall_rating >= 100 ? "ovr-triple" : ""}">
            ${rowStarsHtml}
            <span class="row-ovr-val">${d.overall_rating}</span>
          </span>
          <div class="sample-meta">
            <div class="result-name">${escapeHtml(d.display_name)}</div>
            <div class="result-sub">${totals.tournaments} tournament${totals.tournaments === 1 ? "" : "s"} &middot; ${speechLabel}</div>
          </div>
        </div>
        <div class="result-right">
          <div class="format-pills">${renderFormatPills(d.formats)}</div>
        </div>
      </button>
    `;
  }

  function updateLeaderboardFooter() {
    if (!dom.leaderboardFooter) return;
    const total = state.leaderboardPool.length;
    if (total === 0) {
      dom.leaderboardFooter.classList.add("hidden");
      return;
    }
    dom.leaderboardFooter.classList.remove("hidden");
    const shown = Math.min(state.leaderboardShown, total);
    const hasMore = shown < total;
    if (dom.leaderboardMoreBtn) {
      dom.leaderboardMoreBtn.classList.toggle("hidden", !hasMore);
      if (hasMore) {
        const remaining = total - shown;
        const nextBatch = Math.min(SITE_CONFIG.leaderboardStep, remaining);
        dom.leaderboardMoreBtn.textContent = `Show ${nextBatch} more`;
      }
    }
    if (dom.leaderboardStatus) {
      const scopeLabel = state.showLegacy
        ? "Gold & Silver crests"
        : "active Gold & Silver crests";
      dom.leaderboardStatus.textContent = hasMore
        ? `Showing ${shown} of ${total} ${scopeLabel}`
        : `Showing all ${total} ${scopeLabel}`;
    }
  }

  function renderLeaderboard(reset = true) {
    // Exclude bronze-tier crests (< 75) from Top rated;
    // by default hide legacy debaters without a KP or WSDC debate within the past year until showLegacy is toggled on
    const eligible = filterByFormat(state.debaters).filter((d) => {
      if (window.FifaCardRenderer.getTierKey(d.overall_rating) === "bronze") return false;
      if (!state.showLegacy && d._lastKpWsMs < state.legacyCutoffMs) return false;
      return true;
    });
    state.leaderboardPool = eligible;
    if (reset) {
      state.leaderboardShown = SITE_CONFIG.leaderboardLimit;
    }

    dom.leaderboardTitle.textContent =
      state.activeFormat === "ALL" ? "Top rated" : `Top rated · ${state.activeFormat}`;

    if (eligible.length === 0) {
      dom.leaderboardList.innerHTML = `<div class="empty-state-box">No ${state.showLegacy ? "" : "active "}Gold or Silver crests found for ${escapeHtml(state.activeFormat)}.</div>`;
      updateLeaderboardFooter();
      return;
    }

    const slice = eligible.slice(0, state.leaderboardShown);
    dom.leaderboardList.innerHTML = slice.map(renderDebaterRow).join("");
    updateLeaderboardFooter();
  }

  function expandLeaderboard() {
    const total = state.leaderboardPool.length;
    if (state.leaderboardShown >= total) return;
    const prev = state.leaderboardShown;
    state.leaderboardShown = Math.min(total, prev + SITE_CONFIG.leaderboardStep);
    const nextSlice = state.leaderboardPool.slice(prev, state.leaderboardShown);
    if (nextSlice.length > 0) {
      dom.leaderboardList.insertAdjacentHTML("beforeend", nextSlice.map(renderDebaterRow).join(""));
    }
    updateLeaderboardFooter();
  }

  function setupLeaderboardInfiniteScroll() {
    if (!dom.leaderboardSentinel || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (dom.discoveryView.classList.contains("hidden")) return;
        for (const entry of entries) {
          if (entry.isIntersecting && state.leaderboardShown < state.leaderboardPool.length) {
            expandLeaderboard();
          }
        }
      },
      { rootMargin: "220px 0px" }
    );
    observer.observe(dom.leaderboardSentinel);
  }

  function searchDebaters(rawQuery) {
    const normQuery = normalizeSearch(rawQuery);
    const pool = filterByFormat(state.debaters);
    if (!normQuery) return pool;

    const queryTokens = normQuery.split(" ").filter(Boolean);
    const scored = [];
    for (const d of pool) {
      const key = d._searchKey;
      const allMatch = queryTokens.every((tok) => key.includes(tok));
      if (!allMatch) continue;

      let rankScore = 0;
      if (key === normQuery) rankScore = 3;
      else if (key.startsWith(normQuery)) rankScore = 2;
      else if (d._tokens.some((t) => t.startsWith(queryTokens[0]))) rankScore = 1;

      scored.push({ d, rankScore });
    }

    scored.sort((a, b) => {
      if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
      return b.d.overall_rating - a.d.overall_rating;
    });
    return scored.map((item) => item.d);
  }

  function renderSuitsSection(debater) {
    const topicStats = debater.topic_stats || {};
    const strong = debater.strong_suits || [];
    const weak = debater.weak_suits || [];

    function renderSuitBadge(topic, kind) {
      const st = topicStats[topic] || {};
      const n = st.speeches_count || 0;
      const delta = typeof st.adjusted_delta === "number" ? st.adjusted_delta : 0;
      const isLowSample = n < SITE_CONFIG.lowSampleThreshold;
      const deltaClass = delta >= 0 ? "pos" : "neg";

      return `
        <div class="suit-badge ${kind} ${isLowSample ? "low-sample" : ""}" title="${escapeHtml(topic)} (effective weight: ${st.effective_weight ?? n})">
          <span class="suit-topic-name">
            <span class="topic-full">${escapeHtml(topic)}</span>
            <span class="topic-short">${escapeHtml(shortTopic(topic))}</span>
          </span>
          <span class="suit-metrics">
            <span class="suit-n">n = ${n}</span>
            <span class="suit-delta ${deltaClass}">${formatSigned(delta, 2)}&sigma;</span>
            ${isLowSample ? `<span class="low-sample-tag" title="Fewer than 5 tagged debates">Low sample</span>` : ""}
          </span>
        </div>
      `;
    }

    const strongHtml =
      strong.length > 0
        ? strong.map((t) => renderSuitBadge(t, "strong")).join("")
        : `<p class="suit-empty">Not enough tagged rounds yet</p>`;

    const weakHtml =
      weak.length > 0
        ? weak.map((t) => renderSuitBadge(t, "weak")).join("")
        : `<p class="suit-empty">Not enough tagged rounds yet</p>`;

    return `
      <div class="panel-card">
        <div class="panel-header">
          <h2 class="panel-title">Topic suits</h2>
        </div>
        <div class="suits-grid">
          <div class="suit-box">
            <h3 class="suit-box-title strong">Strongest Topics</h3>
            <div class="suit-list">${strongHtml}</div>
          </div>
          <div class="suit-box">
            <h3 class="suit-box-title weak">Lowest Delta</h3>
            <div class="suit-list">${weakHtml}</div>
          </div>
        </div>
      </div>
    `;
  }

  function renderTopicBreakdown(debater) {
    const entries = Object.entries(debater.topic_stats || {});
    if (entries.length === 0) {
      return `
        <div class="panel-card">
          <div class="panel-header">
            <h2 class="panel-title">Topic Breakdown</h2>
          </div>
          <p class="suit-empty">Not enough tagged rounds yet</p>
        </div>
      `;
    }

    entries.sort((a, b) => {
      if (a[0] === "Other" && b[0] !== "Other") return 1;
      if (b[0] === "Other" && a[0] !== "Other") return -1;
      return (b[1].adjusted_delta || 0) - (a[1].adjusted_delta || 0);
    });

    const maxAbs = Math.max(
      0.35,
      ...entries.map(([, st]) => Math.abs(st.adjusted_delta || 0))
    );

    const rowsHtml = entries
      .map(([topic, st]) => {
        const adj = st.adjusted_delta || 0;
        const n = st.speeches_count || 0;
        const w = st.effective_weight || 0;
        const qualifies =
          topic !== "Other" &&
          n >= SITE_CONFIG.minTopicSpeeches &&
          w >= SITE_CONFIG.minTopicWeight;
        const widthPct = Math.min(50, (Math.abs(adj) / maxAbs) * 48);
        const dir = adj >= 0 ? "pos" : "neg";

        return `
          <div class="topic-bar-row ${qualifies ? "" : "muted"}" title="${escapeHtml(topic)}: avg z ${formatSigned(st.avg_z, 2)}σ, effective weight ${w}">
            <div class="topic-bar-label">
              <span class="topic-bar-label-text">
                <span class="topic-full">${escapeHtml(topic)}</span>
                <span class="topic-short">${escapeHtml(shortTopic(topic))}</span>
              </span>
            </div>
            <div class="topic-bar-track" aria-hidden="true">
              <div class="topic-bar-center"></div>
              <div class="topic-bar-fill ${dir}" style="width: ${widthPct.toFixed(1)}%"></div>
            </div>
            <div class="topic-bar-vals">
              <span>n=${n}</span>
              <span class="topic-bar-delta ${dir}">${formatSigned(adj, 2)}&sigma;</span>
            </div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="panel-card">
        <div class="panel-header">
          <h2 class="panel-title">Topic breakdown</h2>
        </div>
        <div class="topic-bars">${rowsHtml}</div>
      </div>
    `;
  }

  function renderFormatStats(debater) {
    const stats = debater.stats || {};
    const formats = debater.formats || [];
    const rows = formats
      .map((fmt) => {
        const st = stats[fmt];
        if (!st) return "";
        const replyNote =
          fmt === "WSDC" && st.reply_speeches > 0 && st.reply_avg_score != null
            ? `<span class="table-sub-note">RP ${st.reply_avg_score.toFixed(2)} (${st.reply_speeches})</span>`
            : "";
        return `
          <tr>
            <td><span class="fmt-badge fmt-${escapeHtml(fmt)}">${escapeHtml(fmt)}</span></td>
            <td class="num table-rating">${st.rating}</td>
            <td class="num">${Number(st.avg_score).toFixed(2)}${replyNote}</td>
            <td class="num">${formatSigned(st.z_score, 2)}&sigma;</td>
            <td class="num">${st.tournaments}</td>
            <td class="num">${st.speeches}</td>
          </tr>
        `;
      })
      .join("");

    return `
      <div class="panel-card">
        <div class="panel-header">
          <h2 class="panel-title">Format splits</h2>
        </div>
        <div class="telemetry-table-wrap">
          <table class="telemetry-table">
            <thead>
              <tr>
                <th>Format</th>
                <th class="num">Rating</th>
                <th class="num">Avg</th>
                <th class="num">Z</th>
                <th class="num">Tourn.</th>
                <th class="num">Speeches</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function renderTournamentHistory(debater) {
    const items = debater.recent_tournaments || [];
    const rows = items
      .map((t) => {
        const replyInfo =
          t.reply_speeches && t.reply_avg_score != null
            ? ` · Reply ${Number(t.reply_avg_score).toFixed(2)} (${t.reply_speeches})`
            : "";
        const rankText = t.rank != null ? `#${t.rank}` : "—";
        return `
          <div class="history-row">
            <div>
              <div class="history-name">${escapeHtml(t.name)}</div>
              <div class="history-meta">
                <span class="fmt-badge fmt-${escapeHtml(t.format)}">${escapeHtml(t.format)}</span>
                <span>${escapeHtml(t.date || "")}</span>
                <span>${t.speeches} speech${t.speeches === 1 ? "" : "es"}${escapeHtml(replyInfo)}</span>
              </div>
            </div>
            <div class="history-stat">
              <span class="history-stat-val">${Number(t.avg_score).toFixed(2)}</span>
              <span class="history-stat-lbl">Avg</span>
            </div>
            <div class="history-stat">
              <span class="history-stat-val">${rankText}</span>
              <span class="history-stat-lbl">Rank</span>
            </div>
            <div class="history-stat">
              <span class="history-stat-val">${formatSigned(t.z_score, 2)}&sigma;</span>
              <span class="history-stat-lbl">Z-Score</span>
            </div>
          </div>
        `;
      })
      .join("");

    return `
      <div class="panel-card">
        <div class="panel-header">
          <h2 class="panel-title">Tournament history</h2>
          <span class="panel-count">${items.length}</span>
        </div>
        <div class="history-list">${rows}</div>
      </div>
    `;
  }

  let shieldSvgCounter = 0;

  function renderShieldMarkup(debater) {
    const renderer = window.FifaCardRenderer;
    const tier = renderer.getTierKey(debater.overall_rating || 0);
    const ibTier = renderer.getIbTier(debater);
    const rubyRings = ibTier === "ruby" ? Math.max(1, renderer.getRubyRingCount(debater)) : 1;
    const role = renderer.getSpeakerRole(debater);
    const starDisplay = renderer.getStarDisplay(debater);
    const borderRingSpecs = renderer.buildBorderRingSpecs(role, rubyRings, ibTier);
    const shieldFillPath = renderer.buildFullCrestPathSvg();
    const initials = renderer.getInitials(debater.display_name);
    const fr = debater.format_ratings || {};
    const kp = renderer.formatStatValue(fr.KP);
    const ws = renderer.formatStatValue(fr.WSDC);
    const bp = renderer.formatStatValue(fr.BP);
    const rp = renderer.formatStatValue(fr.RP);

    shieldSvgCounter += 1;
    const uid = `crest-${shieldSvgCounter}`;
    const gradId = `${uid}-grad-${tier}`;
    const clipId = `${uid}-clip`;
    const gradStops =
      tier === "gold"
        ? `<stop offset="0%" stop-color="#fff2bd"/><stop offset="30%" stop-color="#f0c854"/><stop offset="68%" stop-color="#c89224"/><stop offset="100%" stop-color="#7c5209"/>`
        : tier === "silver"
        ? `<stop offset="0%" stop-color="#f8fafc"/><stop offset="32%" stop-color="#d5dfec"/><stop offset="68%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#556478"/>`
        : `<stop offset="0%" stop-color="#fde0c2"/><stop offset="32%" stop-color="#d6925c"/><stop offset="68%" stop-color="#9d5b2b"/><stop offset="100%" stop-color="#5b2d0e"/>`;

    const ibStyle = renderer.IB_BORDER_STYLES[ibTier] || renderer.IB_BORDER_STYLES.white;
    const isRuby = ibTier === "ruby";
    const auraSvg = isRuby ? renderer.buildRubyAuraSvg(uid, role, rubyRings) : "";

    // Render outermost ring first -> innermost primary ring last so outer halos never cover inner rings
    const borderSvgPaths = [...borderRingSpecs]
      .reverse()
      .flatMap((spec) =>
        spec.paths.map(
          (d) =>
            `<path d="${d}" class="shield-border-halo" style="stroke:${ibStyle.halo};stroke-width:${spec.haloWidth}" />` +
            `<path d="${d}" class="shield-border-stroke" style="stroke:${ibStyle.stroke};stroke-width:${spec.strokeWidth}" />` +
            `<path d="${d}" class="shield-border-highlight" style="stroke:${ibStyle.highlight};stroke-width:${spec.highlightWidth}" />`
        )
      )
      .join("");

    // Stars stay fixed at standard height and sit ON TOP of outer Ruby rings
    const starsSvg = renderer.buildStarsSvg(starDisplay, uid, 0);
    const viewBox = renderer.SVG_VIEWBOX;

    const noStarsClass = starDisplay.count === 0 ? "no-stars" : "has-stars";
    const wrapperRubyClass = isRuby ? `has-ruby-rings-${rubyRings}` : "";
    const auraClass = isRuby ? `ruby-aura-${rubyRings}` : "";

    return `
      <div class="fifa-shield-wrapper ${wrapperRubyClass}">
        <div class="fifa-shield tier-${tier} ib-tier-${ibTier} ruby-rings-${rubyRings} role-${role} ${noStarsClass}" data-speaker-role="${role}" data-ib-tier="${ibTier}" data-ruby-rings="${rubyRings}" data-stars="${starDisplay.kind}:${starDisplay.count}">
          ${auraSvg ? `<svg class="shield-aura-svg ${auraClass}" viewBox="${viewBox}" aria-hidden="true">${auraSvg}</svg>` : ""}
          <svg class="shield-base-svg" viewBox="${viewBox}" aria-hidden="true">
            <defs>
              <linearGradient id="${gradId}" x1="0%" y1="0%" x2="100%" y2="100%">
                ${gradStops}
              </linearGradient>
              <clipPath id="${clipId}">
                <path d="${shieldFillPath}" />
              </clipPath>
            </defs>
            <path d="${shieldFillPath}" fill="url(#${gradId})" />
            <g clip-path="url(#${clipId})">
              <polygon points="0,118 518,0 720,216 202,548" fill="rgba(255,255,255,0.22)" />
              <polygon points="396,412 720,274 720,706 130,931" fill="rgba(255,255,255,0.12)" />
            </g>
          </svg>
          <svg class="shield-border-svg ib-glow-${ibTier} ${auraClass}" viewBox="${viewBox}" aria-hidden="true">
            ${borderSvgPaths}
          </svg>
          ${starsSvg ? `<svg class="shield-stars-svg star-glow-${starDisplay.kind}" viewBox="${viewBox}" aria-hidden="true">${starsSvg}</svg>` : ""}
          <div class="shield-content">
            <div class="shield-upper">
              <div class="shield-ovr-block">
                <span class="shield-ovr-num ${debater.overall_rating >= 100 ? "ovr-triple" : ""}">${debater.overall_rating}</span>
                <span class="shield-primary-fmt">SCORE</span>
                <span class="shield-tier-tag">${tier.toUpperCase()}</span>
              </div>
              <div class="shield-monogram-wrap">
                <div class="shield-monogram">${escapeHtml(initials)}</div>
              </div>
            </div>
            <div class="shield-nameplate">${escapeHtml(debater.display_name)}</div>
            <div class="shield-stats-grid" aria-label="Format ratings">
              <div class="shield-stat-row">
                <span class="shield-stat-val ${kp === "??" ? "missing" : ""}">${kp}</span>
                <span class="shield-stat-lbl">KP</span>
              </div>
              <div class="shield-stat-row">
                <span class="shield-stat-val ${bp === "??" ? "missing" : ""}">${bp}</span>
                <span class="shield-stat-lbl">BP</span>
              </div>
              <div class="shield-stat-row">
                <span class="shield-stat-val ${ws === "??" ? "missing" : ""}">${ws}</span>
                <span class="shield-stat-lbl">WS</span>
              </div>
              <div class="shield-stat-row">
                <span class="shield-stat-val ${rp === "??" ? "missing" : ""}">${rp}</span>
                <span class="shield-stat-lbl">RP</span>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  function renderShowcaseSection() {
    if (!state.isShowcaseMode || !dom.showcaseMount) return;
    dom.showcaseMount.classList.remove("hidden");
    dom.showcaseMount.innerHTML = `
      <div class="section-header">
        <h2 class="section-title">Showcase</h2>
      </div>
      <div class="showcase-grid">
        ${SHOWCASE_MOCK_DEBATERS.map(
          (mock) => `
            <div class="showcase-item">
              ${renderShieldMarkup(mock)}
              <div class="showcase-caption">${escapeHtml(mock._demoCaption)}</div>
              <button type="button" class="btn-secondary showcase-open-btn" data-open-debater="${escapeHtml(mock.id)}">
                Preview PNG
              </button>
            </div>
          `
        ).join("")}
      </div>
    `;
  }

  function renderProfile(debater) {
    const renderer = window.FifaCardRenderer;
    const ibTier = renderer.getIbTier(debater);
    const starDisplay = renderer.getStarDisplay(debater);
    const totals = totalCareerStats(debater);

    const positionsEntries = Object.entries(debater.positions_spoken || {}).sort(
      (a, b) => b[1] - a[1]
    );
    const positionsHtml =
      positionsEntries.length > 0
        ? `<div class="positions-strip">${positionsEntries
            .slice(0, 8)
            .map(([pos, cnt]) => `<span class="pos-chip">${escapeHtml(pos)} <strong>${cnt}</strong></span>`)
            .join("")}</div>`
        : "";

    const careerIbBadge =
      typeof debater.total_ib === "number" && Number.isFinite(debater.total_ib)
        ? `<span class="ib-pill ib-pill-${ibTier}">IB ${debater.total_ib.toFixed(1)}</span>`
        : "";
    const starPill =
      starDisplay.kind === "gold"
        ? `<span class="star-pill star-pill-gold">${"★".repeat(Math.min(starDisplay.count, 5))} ${starDisplay.count}× WSDC</span>`
        : starDisplay.kind === "silver"
        ? `<span class="star-pill star-pill-silver">★ EuroSDC</span>`
        : "";

    dom.profileMount.innerHTML = `
      <div class="profile-layout">
        <div class="shield-column">
          ${renderShieldMarkup(debater)}
        </div>

        <div class="profile-details">
          <div class="panel-card profile-identity">
            <div class="profile-name-row">
              <h1 class="profile-display-name">${escapeHtml(debater.display_name)}</h1>
              <div class="format-pills">${renderFormatPills(debater.formats)}${starPill}${careerIbBadge}</div>
            </div>
            <div class="career-kpis">
              <div class="kpi-tile">
                <div class="kpi-lbl">Tournaments</div>
                <div class="kpi-val">${totals.tournaments}</div>
              </div>
              <div class="kpi-tile">
                <div class="kpi-lbl">Speeches</div>
                <div class="kpi-val">${totals.speeches}</div>
              </div>
              <div class="kpi-tile">
                <div class="kpi-lbl">WSDC replies</div>
                <div class="kpi-val">${totals.replies > 0 ? totals.replies : "—"}</div>
              </div>
            </div>
            ${positionsHtml}
          </div>

          ${renderFormatStats(debater)}
          ${renderSuitsSection(debater)}
          ${renderTopicBreakdown(debater)}
          ${renderTournamentHistory(debater)}
        </div>
      </div>
    `;
  }

  function updateView() {
    const hasQuery = Boolean(normalizeSearch(state.query));
    dom.searchClear.classList.toggle("hidden", !state.query);

    if (state.selectedDebater) {
      dom.discoveryView.classList.add("hidden");
      dom.searchResultsView.classList.add("hidden");
      dom.profileView.classList.remove("hidden");
      renderProfile(state.selectedDebater);
      return;
    }

    dom.profileView.classList.add("hidden");
    if (hasQuery) {
      dom.discoveryView.classList.add("hidden");
      dom.searchResultsView.classList.remove("hidden");
      const matches = searchDebaters(state.query);
      const shown = matches.slice(0, SITE_CONFIG.maxSearchResults);
      dom.searchResultsHeading.textContent =
        matches.length > shown.length
          ? `Showing top ${shown.length} of ${matches.length} matches`
          : `${matches.length} match${matches.length === 1 ? "" : "es"}`;
      dom.searchResultsList.innerHTML =
        shown.length > 0
          ? shown.map(renderDebaterRow).join("")
          : `<div class="empty-state-box">No debaters matched "<strong>${escapeHtml(state.query)}</strong>". Try clearing the format filter or checking spelling.</div>`;
    } else {
      dom.searchResultsView.classList.add("hidden");
      dom.discoveryView.classList.remove("hidden");
      renderLeaderboard();
    }
  }

  function findDebaterById(id) {
    return state.byId.get(id) || (state.isShowcaseMode ? state.demoById.get(id) : null) || null;
  }

  function openDebater(id, pushHash = true) {
    const found = findDebaterById(id);
    if (!found) return;
    state.selectedDebater = found;
    if (pushHash) {
      const targetHash = `#debater=${encodeURIComponent(id)}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
    updateView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function closeDebater(updateHash = true) {
    state.selectedDebater = null;
    if (updateHash && window.location.hash) {
      history.pushState("", document.title, window.location.pathname + window.location.search);
    }
    updateView();
  }

  function syncFromHash() {
    const hash = window.location.hash || "";
    const match = hash.match(/^#debater=([^&]+)/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const found = findDebaterById(id);
      if (found) {
        state.selectedDebater = found;
        updateView();
        return;
      }
    }
    state.selectedDebater = null;
    updateView();
  }

  // Modal helpers
  function openModal(el) {
    el.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeModal(el) {
    el.classList.add("hidden");
    const anyOpen =
      !dom.methodologyModal.classList.contains("hidden") ||
      !dom.downloadModal.classList.contains("hidden");
    if (!anyOpen) {
      document.body.style.overflow = "";
    }
  }

  // Download Card Flow
  function resetPhotoStep() {
    state.uploadedImage = null;
    state.uploadedFilename = "";
    dom.photoInput.value = "";
    dom.photoZoom.value = "1.05";
    dom.photoOffsetY.value = "-0.04";
    dom.photoDropzoneEmpty.classList.remove("hidden");
    dom.photoPreviewWrap.classList.add("hidden");
    dom.photoAdjustControls.classList.add("hidden");
    dom.revealWithPhotoBtn.disabled = true;
  }

  function openDownloadModal() {
    if (!state.selectedDebater) return;
    dom.cardModalDebaterName.textContent = state.selectedDebater.display_name;
    resetPhotoStep();
    dom.cardStepPhoto.classList.remove("hidden");
    dom.cardStepReveal.classList.add("hidden");
    openModal(dom.downloadModal);
  }

  function handlePhotoFile(file) {
    if (!file || !file.type.startsWith("image/")) return;
    const reader = new FileReader();
    reader.onload = () => {
      const img = new Image();
      img.onload = () => {
        state.uploadedImage = img;
        state.uploadedFilename = file.name;
        dom.photoPreviewImg.src = reader.result;
        dom.photoFilename.textContent = file.name;
        dom.photoDropzoneEmpty.classList.add("hidden");
        dom.photoPreviewWrap.classList.remove("hidden");
        dom.photoAdjustControls.classList.remove("hidden");
        dom.revealWithPhotoBtn.disabled = false;
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  }

  function drawCurrentCard(usePhoto) {
    if (!state.selectedDebater) return;
    window.FifaCardRenderer.renderFifaCardCanvas(dom.cardCanvas, state.selectedDebater, {
      photoImage: usePhoto ? state.uploadedImage : null,
      zoom: parseFloat(dom.photoZoom.value) || 1.05,
      offsetY: parseFloat(dom.photoOffsetY.value) || -0.04,
    });
    const wrap = document.getElementById("reveal-card-wrap");
    if (wrap && dom.cardCanvas.width && dom.cardCanvas.height) {
      wrap.style.aspectRatio = `${dom.cardCanvas.width} / ${dom.cardCanvas.height}`;
    }
  }

  function triggerRevealAnimation() {
    dom.revealStage.classList.remove("animating");
    // Force reflow so replaying the animation works reliably
    void dom.revealStage.offsetWidth;
    dom.revealStage.classList.add("animating");
  }

  function showCardRevealStep(usePhoto) {
    if (!usePhoto) {
      state.uploadedImage = null;
    }
    drawCurrentCard(usePhoto);
    dom.cardStepPhoto.classList.add("hidden");
    dom.cardStepReveal.classList.remove("hidden");
    triggerRevealAnimation();
  }

  function downloadCardPng() {
    if (!state.selectedDebater) return;
    const filename = `${state.selectedDebater.id}-card.png`;
    if (dom.cardCanvas.toBlob) {
      dom.cardCanvas.toBlob((blob) => {
        if (!blob) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = filename;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }, "image/png");
    } else {
      const a = document.createElement("a");
      a.href = dom.cardCanvas.toDataURL("image/png");
      a.download = filename;
      a.click();
    }
  }

  function bindEvents() {
    dom.removalLink.href = SITE_CONFIG.removalUrl;

    if (dom.brandHome) {
      dom.brandHome.addEventListener("click", (e) => {
        e.preventDefault();
        state.query = "";
        dom.searchInput.value = "";
        closeDebater(true);
      });
    }

    dom.searchInput.addEventListener("input", () => {
      state.query = dom.searchInput.value;
      if (state.selectedDebater) {
        closeDebater(true);
      } else {
        updateView();
      }
    });

    dom.searchClear.addEventListener("click", () => {
      state.query = "";
      dom.searchInput.value = "";
      dom.searchInput.focus();
      updateView();
    });

    for (const pill of dom.filterPills) {
      pill.addEventListener("click", () => {
        state.activeFormat = pill.getAttribute("data-format") || "ALL";
        state.leaderboardShown = SITE_CONFIG.leaderboardLimit;
        for (const p of dom.filterPills) {
          p.classList.toggle("active", p === pill);
        }
        if (state.selectedDebater) {
          closeDebater(true);
        } else {
          updateView();
        }
      });
    }

    if (dom.showLegacyBtn) {
      dom.showLegacyBtn.addEventListener("click", () => {
        state.showLegacy = !state.showLegacy;
        dom.showLegacyBtn.classList.toggle("active", state.showLegacy);
        dom.showLegacyBtn.setAttribute("aria-pressed", String(state.showLegacy));
        renderLeaderboard(true);
      });
    }

    if (dom.leaderboardMoreBtn) {
      dom.leaderboardMoreBtn.addEventListener("click", expandLeaderboard);
    }
    setupLeaderboardInfiniteScroll();

    if (dom.gateSearchInput) {
      dom.gateSearchInput.addEventListener("input", () => {
        state.gateQuery = dom.gateSearchInput.value;
        renderGateResults();
      });
    }

    if (dom.gateSearchClear) {
      dom.gateSearchClear.addEventListener("click", () => {
        state.gateQuery = "";
        dom.gateSearchInput.value = "";
        dom.gateSearchInput.focus();
        renderGateResults();
      });
    }

    document.addEventListener("click", (e) => {
      const gateBtn = e.target.closest("[data-select-gate-debater]");
      if (gateBtn) {
        const chosen = findDebaterById(gateBtn.getAttribute("data-select-gate-debater"));
        if (chosen) startPackReveal(chosen);
        return;
      }
      if (e.target.closest("#switch-player-btn")) {
        reopenGate();
        return;
      }
      const dlPersonal = e.target.closest("[data-download-personal]");
      if (dlPersonal) {
        const chosen = findDebaterById(dlPersonal.getAttribute("data-download-personal"));
        if (chosen) {
          state.selectedDebater = chosen;
          openDownloadModal();
        }
        return;
      }
      const openBtn = e.target.closest("[data-open-debater]");
      if (openBtn) {
        openDebater(openBtn.getAttribute("data-open-debater"), true);
        return;
      }
      const closeBtn = e.target.closest("[data-close-modal]");
      if (closeBtn) {
        const target = document.getElementById(closeBtn.getAttribute("data-close-modal"));
        if (target) closeModal(target);
        return;
      }
      if (e.target === dom.methodologyModal) {
        closeModal(dom.methodologyModal);
      } else if (e.target === dom.downloadModal) {
        closeModal(dom.downloadModal);
      }
    });

    dom.backBtn.addEventListener("click", () => closeDebater(true));
    dom.openMethodologyBtn.addEventListener("click", () => openModal(dom.methodologyModal));
    dom.footerMethodologyBtn.addEventListener("click", () => openModal(dom.methodologyModal));
    dom.downloadCardBtn.addEventListener("click", openDownloadModal);

    dom.photoInput.addEventListener("change", () => {
      if (dom.photoInput.files && dom.photoInput.files[0]) {
        handlePhotoFile(dom.photoInput.files[0]);
      }
    });

    dom.photoDropzone.addEventListener("dragover", (e) => {
      e.preventDefault();
      dom.photoDropzone.classList.add("dragover");
    });
    dom.photoDropzone.addEventListener("dragleave", () => {
      dom.photoDropzone.classList.remove("dragover");
    });
    dom.photoDropzone.addEventListener("drop", (e) => {
      e.preventDefault();
      dom.photoDropzone.classList.remove("dragover");
      if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]) {
        handlePhotoFile(e.dataTransfer.files[0]);
      }
    });

    dom.useNoPhotoBtn.addEventListener("click", () => showCardRevealStep(false));
    dom.revealWithPhotoBtn.addEventListener("click", () => showCardRevealStep(true));
    dom.changePhotoBtn.addEventListener("click", () => {
      dom.cardStepReveal.classList.add("hidden");
      dom.cardStepPhoto.classList.remove("hidden");
    });
    dom.replayRevealBtn.addEventListener("click", triggerRevealAnimation);
    dom.savePngBtn.addEventListener("click", downloadCardPng);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        closeModal(dom.methodologyModal);
        closeModal(dom.downloadModal);
      } else if (
        e.key === "/" &&
        document.activeElement !== dom.searchInput &&
        dom.methodologyModal.classList.contains("hidden") &&
        dom.downloadModal.classList.contains("hidden")
      ) {
        e.preventDefault();
        dom.searchInput.focus();
      }
    });

    window.addEventListener("hashchange", syncFromHash);
  }

  async function init() {
    bindEvents();
    try {
      const resp = await fetch(SITE_CONFIG.dataUrl);
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} loading ${SITE_CONFIG.dataUrl}`);
      }
      const data = await resp.json();
      state.dataset = data;
      const genMs = data.generated_at ? Date.parse(data.generated_at) : Date.now();
      const refMs = Number.isFinite(genMs) ? genMs : Date.now();
      const refYear = new Date(refMs).getUTCFullYear();
      state.legacyCutoffMs = refMs - 365 * 24 * 60 * 60 * 1000;

      state.debaters = (data.debaters || []).map((d) => {
        const searchKey = normalizeSearch(d.display_name);
        return Object.assign({}, d, {
          _searchKey: searchKey,
          _tokens: searchKey.split(" ").filter(Boolean),
          _lastKpWsMs: computeLastKpWsMs(d, refYear),
        });
      });
      state.byId = new Map(state.debaters.map((d) => [d.id, d]));

      if (dom.datasetMeta) {
        const totalTournaments = (data.sources_scraped || []).reduce(
          (acc, s) => acc + (s.tournaments || 0),
          0
        );
        dom.datasetMeta.textContent = `${state.debaters.length} debaters · ${totalTournaments} tournaments`;
      }

      updateFilterCounts();
      renderShowcaseSection();
      hideBanner();

      const hasDeepHash = /^#debater=([^&]+)/.test(window.location.hash || "");
      if (state.isShowcaseMode || hasDeepHash) {
        unlockImmediately(null);
        syncFromHash();
      } else {
        // Initial gate: prompt user to find & reveal their own card before browsing
        document.body.classList.add("gate-locked");
        if (dom.onboardingGate) dom.onboardingGate.classList.remove("hidden");
        if (dom.gateSearchInput) {
          setTimeout(() => dom.gateSearchInput.focus(), 40);
        }
      }
    } catch (err) {
      if (dom.datasetMeta) {
        dom.datasetMeta.textContent = "Dataset unavailable";
      }
      showBanner(
        `Could not load ${SITE_CONFIG.dataUrl} (${err.message}). If opening locally, serve the folder over HTTP (e.g. python -m http.server 8000).`,
        true
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
