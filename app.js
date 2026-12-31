/* Debate Scout — Static client-side search, FIFA scouting profiles & Download Card flow */

(function () {
  "use strict";

  const CONTACT_EMAIL = "krystofolsa@gmail.com";

  const SITE_CONFIG = {
    dataUrl: "./data/debaters.json",
    speechesUrl: "./data/speeches.json",
    motionTagsUrl: "./data/motion_tags.json",
    submissionEmail: CONTACT_EMAIL,
    removalEmail: CONTACT_EMAIL,
    maxSearchResults: 40,
    maxGateResults: 12,
    leaderboardLimit: 12,
    leaderboardStep: 25,
    lowSampleThreshold: 5,
    minTopicSpeeches: 3,
    minTopicWeight: 2.0,
  };

  function buildMailtoHref(email, subject, body) {
    const params = [];
    if (subject) params.push(`subject=${encodeURIComponent(subject)}`);
    if (body) params.push(`body=${encodeURIComponent(body)}`);
    return `mailto:${email}${params.length ? "?" + params.join("&") : ""}`;
  }

  const FULL_TOPIC_LABELS = {
    "Economics": "Ekonomie",
    "International Relations & Military": "Mezinárodní vztahy a vojenství",
    "Politics": "Politika",
    "Law & Criminal Justice": "Právo a justice",
    "Science & Technology": "Věda a technologie",
    "Health & Bioethics": "Zdravotnictví a bioetika",
    "Environment": "Životní prostředí",
    "Social Justice & Identity": "Lidská práva a identita",
    "Education & Academia": "Školství a univerzity",
    "Philosophy & Religion": "Filosofie a náboženství",
    "Culture & Relationships": "Kultura a vztahy",
    "Media & Arts": "Média a umění",
    "Sports": "Sport",
    "Other": "Ostatní",
  };

  const SHORT_TOPIC_LABELS = {
    "Economics": "Ekonomie",
    "International Relations & Military": "Mezinár. vztahy",
    "Politics": "Politika",
    "Law & Criminal Justice": "Právo a justice",
    "Science & Technology": "Věda a tech.",
    "Health & Bioethics": "Zdravotnictví",
    "Environment": "Životní prostř.",
    "Social Justice & Identity": "Lidská práva",
    "Education & Academia": "Školství",
    "Philosophy & Religion": "Filosofie",
    "Culture & Relationships": "Kultura a vztahy",
    "Media & Arts": "Média a umění",
    "Sports": "Sport",
    "Other": "Ostatní",
  };

  const IB_TIER_LABELS = {
    white: "bez rámečku",
    bronze: "bronz",
    silver: "stříbro",
    gold: "zlato",
    ruby: "rubín",
  };

  function plural(n, one, few, many) {
    const abs = Math.abs(Math.trunc(Number(n) || 0));
    if (abs === 1) return one;
    if (abs >= 2 && abs <= 4) return few;
    return many;
  }

  function fullTopic(topic) {
    return FULL_TOPIC_LABELS[topic] || topic;
  }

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
      _demoCaption: "Bez rámečku (IB pod 25), 0 hvězd, 1. řečník",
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
      _demoCaption: "Bronzový rámeček (35,4 IB), 3× EuroSDC (1 stříbrná hvězda), 2. řečník",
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
      _demoCaption: "Stříbrný rámeček (75,2 IB), 1× WSDC a 3× EuroSDC (1 zlatá hvězda), 3. řečník",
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
      _demoCaption: "Zlatý rámeček (150,8 IB), 2 zlaté hvězdy, 2. řečník",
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
      _demoCaption: "Rubínový rámeček, 1 kruh (280,5 IB), 4 zlaté hvězdy, 1. řečník",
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
      _demoCaption: "Rubínový rámeček, 2 kruhy (550,0 IB), 0 hvězd, 2. řečník",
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
      _demoCaption: "Rubínový rámeček, 3 kruhy (1 252,5 IB), 2 zlaté hvězdy, 1. řečník",
    },
  ];

  const state = {
    dataset: null,
    debaters: [],
    byId: new Map(),
    demoById: new Map(SHOWCASE_MOCK_DEBATERS.map((d) => [d.id, d])),
    speechesData: null,
    motionTagsData: null,
    motionDetailsStatus: "idle",
    motionDetailsError: null,
    motionDetailsPromise: null,
    refYear: new Date().getUTCFullYear(),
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
    compareA: null,
    compareB: null,
    compareQuery: "",
    uploadedImage: null,
    uploadedFilename: "",
  };

  const PINNED_STORAGE_KEY = "karticky_pinned_debater_id";
  // Fantasy Summer Season drop: 9. 1. 2027, 23:59 CET (Europe/Prague = UTC+1 in January)
  const FANTASY_DROP_MS = Date.parse("2027-01-09T23:59:00+01:00");

  // DOM References
  const dom = {
    portalLauncher: document.getElementById("portal-launcher"),
    portalAnalyticsBtn: document.getElementById("portal-analytics-btn"),
    portalFantasyLink: document.getElementById("portal-fantasy-link"),
    portalFantasyGiftWrap: document.getElementById("portal-fantasy-gift-wrap"),
    topbarFantasyLink: document.getElementById("topbar-fantasy-link"),
    pgcDays: document.getElementById("pgc-days"),
    pgcHours: document.getElementById("pgc-hours"),
    pgcMins: document.getElementById("pgc-mins"),
    pgcSecs: document.getElementById("pgc-secs"),
    openPortalBtn: document.getElementById("open-portal-btn"),
    pinCardBtn: document.getElementById("pin-card-btn"),
    gateCancelBtn: document.getElementById("gate-cancel-btn"),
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
    datasetUpdated: document.getElementById("dataset-updated"),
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
    compareProfileBtn: document.getElementById("compare-profile-btn"),
    downloadCardBtn: document.getElementById("download-card-btn"),
    compareView: document.getElementById("compare-view"),
    compareMount: document.getElementById("compare-mount"),
    compareBackBtn: document.getElementById("compare-back-btn"),
    compareSwapBtn: document.getElementById("compare-swap-btn"),
    removalLink: document.getElementById("removal-link"),
    openMissingTabBtn: document.getElementById("open-missing-tab-btn"),
    footerMissingTabBtn: document.getElementById("footer-missing-tab-btn"),
    missingTabModal: document.getElementById("missing-tab-modal"),
    missingTabUrl: document.getElementById("missing-tab-url"),
    missingTabFormat: document.getElementById("missing-tab-format"),
    missingTabNotes: document.getElementById("missing-tab-notes"),
    missingTabMailtoBtn: document.getElementById("missing-tab-mailto-btn"),
    missingTabCopyBtn: document.getElementById("missing-tab-copy-btn"),
    missingTabCopyStatus: document.getElementById("missing-tab-copy-status"),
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

  function ensureMotionDetailsLoaded() {
    if (state.motionDetailsStatus === "ready" && state.speechesData && state.motionTagsData) {
      return Promise.resolve({
        speeches: state.speechesData,
        motionTags: state.motionTagsData,
      });
    }
    if (state.motionDetailsPromise) {
      return state.motionDetailsPromise;
    }

    state.motionDetailsStatus = "loading";
    state.motionDetailsError = null;

    state.motionDetailsPromise = Promise.all([
      fetch(SITE_CONFIG.speechesUrl, { cache: "no-cache" }).then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status} loading speeches`);
        return resp.json();
      }),
      fetch(SITE_CONFIG.motionTagsUrl, { cache: "no-cache" }).then((resp) => {
        if (!resp.ok) throw new Error(`HTTP ${resp.status} loading motion tags`);
        return resp.json();
      }),
    ])
      .then(([speechesJson, rawTagsJson]) => {
        const tagsMap =
          rawTagsJson &&
          typeof rawTagsJson === "object" &&
          rawTagsJson.motions &&
          typeof rawTagsJson.motions === "object"
            ? rawTagsJson.motions
            : rawTagsJson || {};
        state.speechesData = speechesJson || {};
        state.motionTagsData = tagsMap;
        state.motionDetailsStatus = "ready";
        return { speeches: state.speechesData, motionTags: state.motionTagsData };
      })
      .catch((err) => {
        state.motionDetailsStatus = "error";
        state.motionDetailsError = err ? err.message : "Failed to load motion details";
        state.motionDetailsPromise = null;
        throw err;
      });

    return state.motionDetailsPromise;
  }

  function updateDatasetUpdatedLabel(isoStr) {
    if (!dom.datasetUpdated) return;
    if (!isoStr) {
      dom.datasetUpdated.classList.add("hidden");
      return;
    }
    const ms = Date.parse(isoStr);
    if (!Number.isFinite(ms)) {
      dom.datasetUpdated.classList.add("hidden");
      return;
    }
    const dt = new Date(ms);
    const shortFmt = new Intl.DateTimeFormat("cs-CZ", {
      day: "numeric",
      month: "numeric",
      year: "numeric",
      timeZone: "Europe/Prague",
    }).format(dt);
    const fullFmt = new Intl.DateTimeFormat("cs-CZ", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Prague",
    }).format(dt);
    dom.datasetUpdated.textContent = `Aktualizováno ${shortFmt}`;
    dom.datasetUpdated.title = `${fullFmt} (Praha)`;
    dom.datasetUpdated.classList.remove("hidden");
  }

  function getActiveRankDeltaKey() {
    return (state.showLegacy ? "l_" : "a_") + state.activeFormat;
  }

  function createRankDeltaPill(delta) {
    if (delta === "NEW") {
      const pill = document.createElement("span");
      pill.className = "rank-delta-pill delta-new tabular";
      pill.textContent = "NOVÝ";
      pill.title = "Nově v tomto žebříčku za poslední týden";
      pill.setAttribute("aria-label", "Nově v tomto žebříčku za poslední týden");
      return pill;
    }
    if (typeof delta === "number" && Number.isFinite(delta) && delta !== 0) {
      const pill = document.createElement("span");
      const isUp = delta > 0;
      const absVal = Math.abs(delta);
      pill.className = `rank-delta-pill ${isUp ? "delta-up" : "delta-down"} tabular`;
      pill.textContent = `${isUp ? "▲" : "▼"}${absVal}`;
      const label = `${isUp ? "Nahoru" : "Dolů"} o ${absVal} ${plural(absVal, "místo", "místa", "míst")} za poslední týden`;
      pill.title = label;
      pill.setAttribute("aria-label", label);
      return pill;
    }
    return null;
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
      dom.gateResultsList.innerHTML = `<div class="gate-empty">Žádný debatér neodpovídá hledání "${escapeHtml(raw)}".</div>`;
      return;
    }

    dom.gateResultsList.innerHTML = shown
      .map(({ d }) => {
        const isDup = (nameCounts.get(d._searchKey) || 0) > 1;
        const dupCue = isDup && d.last_active_year ? `<span class="gate-dup-cue tabular">aktivní ${d.last_active_year}</span>` : "";
        return `
          <button type="button" class="gate-result-row" role="option" data-select-gate-debater="${escapeHtml(d.id)}">
            <span class="gate-redacted-badge tabular" aria-hidden="true">??</span>
            <span class="gate-result-name">${escapeHtml(d.display_name)}</span>
            ${dupCue}
            <span class="gate-result-action">Odkrýt &rarr;</span>
          </button>
        `;
      })
      .join("");
  }

  function renderStarPill(starDisplay) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) {
      return "";
    }
    const filled = typeof starDisplay.filled === "number" ? starDisplay.filled : starDisplay.count;
    const blank = typeof starDisplay.blank === "number" ? starDisplay.blank : 0;
    if (starDisplay.kind === "gold") {
      const fCap = Math.min(filled, 5);
      const bCap = Math.min(blank, Math.max(0, 5 - fCap));
      const glyph = "★".repeat(fCap) + "☆".repeat(bCap);
      if (filled >= 1 && blank >= 1) {
        return `<span class="star-pill star-pill-gold">${glyph} ${filled}× WSDC (+${blank} v nominaci)</span>`;
      }
      if (filled >= 1) {
        return `<span class="star-pill star-pill-gold">${glyph} ${filled}× WSDC</span>`;
      }
      return `<span class="star-pill star-pill-gold-outline">${glyph} Nominace na WSDC</span>`;
    }
    if (starDisplay.kind === "silver") {
      if (filled >= 1) {
        return `<span class="star-pill star-pill-silver">★ EuroSDC</span>`;
      }
      return `<span class="star-pill star-pill-silver-outline">☆ Nominace na EuroSDC</span>`;
    }
    return "";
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
    const starPill = renderStarPill(starDisplay);

    const strongText =
      debater.strong_suits && debater.strong_suits.length > 0
        ? debater.strong_suits.map(shortTopic).join(", ")
        : "Zatím málo oštítkovaných kol";

    dom.personalHero.classList.remove("hidden");
    dom.personalHero.innerHTML = `
      <div class="personal-hero-layout">
        <div id="personal-crest-slot" class="personal-crest-slot ${stagedForReveal ? "is-hidden-slot" : ""}">
          ${renderShieldMarkup(debater)}
        </div>
        <div id="personal-info-panel" class="panel-card personal-info-panel ${stagedForReveal ? "is-pre-pop" : "is-revealed"}">
          <div class="personal-eyebrow">Tvoje karta</div>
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
              <span class="personal-summary-lbl">Kariéra</span>
              <span class="personal-summary-val tabular">${totals.tournaments} ${plural(totals.tournaments, "turnaj", "turnaje", "turnajů")}, ${totals.speeches} ${plural(totals.speeches, "řeč", "řeči", "řečí")}</span>
            </div>
            <div class="personal-summary-item">
              <span class="personal-summary-lbl">Nejsilnější okruhy</span>
              <span class="personal-summary-val">${escapeHtml(strongText)}</span>
            </div>
          </div>
          <div class="personal-actions">
            <button type="button" class="btn-primary" data-open-debater="${escapeHtml(debater.id)}">Otevřít celý profil</button>
            <button type="button" class="btn-secondary" data-download-personal="${escapeHtml(debater.id)}">Stáhnout kartu</button>
            <button type="button" class="btn-ghost" id="switch-player-btn">Změnit kartu</button>
            <button type="button" class="btn-ghost" id="unpin-player-btn">Odepnout</button>
          </div>
        </div>
      </div>
    `;
    updatePinButtonLabel();
  }

  function loadPinnedDebater() {
    try {
      const savedId = window.localStorage.getItem(PINNED_STORAGE_KEY);
      if (!savedId) return null;
      return findDebaterById(savedId);
    } catch (_err) {
      return null;
    }
  }

  function savePinnedDebater(debaterId) {
    try {
      if (debaterId) {
        window.localStorage.setItem(PINNED_STORAGE_KEY, String(debaterId));
      } else {
        window.localStorage.removeItem(PINNED_STORAGE_KEY);
      }
    } catch (_err) {
      // Ignore storage errors (private browsing)
    }
  }

  function updatePinButtonLabel() {
    if (!dom.pinCardBtn) return;
    dom.pinCardBtn.textContent = state.revealedDebater ? "Změnit připnutou kartu" : "Připnout svou kartu";
  }

  function renderEmptyPinHero() {
    if (!dom.personalHero) return;
    dom.personalHero.classList.remove("hidden");
    dom.personalHero.innerHTML = `
      <div class="panel-card pin-empty-hero">
        <div class="pin-empty-crest" aria-hidden="true">
          <svg viewBox="0 0 120 134" class="pin-empty-crest-svg">
            <path d="M 18 3 L 102 3 Q 116 3 116 17 L 116 74 C 116 105.5 90.93 131 60 131 C 29.07 131 4 105.5 4 74 L 4 17 Q 4 3 18 3 Z" fill="#090C11" stroke="rgba(232,234,237,0.22)" stroke-width="2.5" stroke-dasharray="6 5" />
          </svg>
          <span class="pin-empty-q mono">?</span>
        </div>
        <div class="pin-empty-body">
          <div class="personal-eyebrow">Tvoje karta</div>
          <h2 class="pin-empty-title">Připni se nad žebříček</h2>
          <p class="pin-empty-sub">Najdi své jméno a měj svůj profil pořád po ruce.</p>
          <div class="search-box pin-inline-search">
            <svg class="search-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
              <circle cx="11" cy="11" r="7"></circle>
              <line x1="20" y1="20" x2="16.65" y2="16.65"></line>
            </svg>
            <input
              type="search"
              id="inline-pin-input"
              class="search-input"
              placeholder="Napiš své jméno..."
              autocomplete="off"
              spellcheck="false"
              aria-label="Připnout svou debatérskou kartu"
            />
          </div>
          <div id="inline-pin-results" class="gate-results-list hidden" role="listbox" aria-label="Nalezení debatéři"></div>
        </div>
      </div>
    `;

    const input = document.getElementById("inline-pin-input");
    const list = document.getElementById("inline-pin-results");
    if (!input || !list) return;

    input.addEventListener("input", () => {
      const q = normalizeSearch(input.value);
      if (!q || q.length < 2) {
        list.classList.add("hidden");
        list.innerHTML = "";
        return;
      }
      const tokens = q.split(" ").filter(Boolean);
      const matches = state.debaters
        .filter((d) => matchesDistinctTokenPrefixes(d._tokens, tokens))
        .slice(0, 7);
      if (matches.length === 0) {
        list.classList.remove("hidden");
        list.innerHTML = `<div class="gate-empty">Žádný debatér se nenašel.</div>`;
        return;
      }
      list.classList.remove("hidden");
      list.innerHTML = matches
        .map(
          (d) => `
          <button type="button" class="gate-result-row" data-select-gate-debater="${escapeHtml(d.id)}">
            <span class="gate-redacted-badge mono">?</span>
            <span class="gate-result-name">${escapeHtml(d.display_name)}</span>
            <span class="gate-result-action">Připnout a odkrýt &rarr;</span>
          </button>`
        )
        .join("");
    });
  }

  function unpinPersonalCard() {
    savePinnedDebater(null);
    state.revealedDebater = null;
    renderEmptyPinHero();
    updatePinButtonLabel();
  }

  function initFantasyGiftDrop() {
    const tile = dom.portalFantasyLink;
    const wrap = dom.portalFantasyGiftWrap;
    const topLink = dom.topbarFantasyLink;
    if (!tile && !topLink) return;

    let unlocked = false;
    let timerId = null;

    const blockWhileLocked = (e) => {
      if (!unlocked) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    if (tile) tile.addEventListener("click", blockWhileLocked);
    if (topLink) topLink.addEventListener("click", blockWhileLocked);

    const applyUnlocked = ({ animate = false } = {}) => {
      unlocked = true;
      if (timerId) {
        window.clearInterval(timerId);
        timerId = null;
      }
      if (tile) {
        tile.setAttribute("href", "./fantasy.html");
        tile.classList.remove("is-gift-wrapped");
        tile.removeAttribute("aria-disabled");
        tile.removeAttribute("tabindex");
      }
      if (wrap) {
        if (animate) {
          wrap.classList.add("is-unwrapping");
          window.setTimeout(() => wrap.classList.add("hidden"), 460);
        } else {
          wrap.classList.add("hidden");
        }
      }
      if (topLink) {
        topLink.setAttribute("href", "./fantasy.html");
        topLink.classList.remove("is-gift-locked");
        topLink.removeAttribute("aria-disabled");
        topLink.removeAttribute("tabindex");
        topLink.removeAttribute("title");
      }
    };

    const tick = (isInitial = false) => {
      const diffMs = FANTASY_DROP_MS - Date.now();
      if (diffMs <= 0) {
        applyUnlocked({ animate: !isInitial });
        return;
      }
      const totalSec = Math.floor(diffMs / 1000);
      const days = Math.floor(totalSec / 86400);
      const hours = Math.floor((totalSec % 86400) / 3600);
      const mins = Math.floor((totalSec % 3600) / 60);
      const secs = totalSec % 60;
      if (dom.pgcDays) dom.pgcDays.textContent = String(days).padStart(2, "0");
      if (dom.pgcHours) dom.pgcHours.textContent = String(hours).padStart(2, "0");
      if (dom.pgcMins) dom.pgcMins.textContent = String(mins).padStart(2, "0");
      if (dom.pgcSecs) dom.pgcSecs.textContent = String(secs).padStart(2, "0");
    };

    tick(true);
    if (!unlocked) {
      timerId = window.setInterval(() => tick(false), 1000);
    }
  }

  function openPortalLauncher() {
    state.isUnlocked = false;
    state.isRevealing = false;
    state.selectedDebater = null;
    state.compareA = null;
    state.compareB = null;
    if (window.location.hash) {
      history.pushState("", document.title, window.location.pathname + window.location.search);
    }
    document.body.classList.remove("reveal-staging", "reveal-chrome-in");
    document.body.classList.add("gate-locked");
    if (dom.onboardingGate) dom.onboardingGate.classList.add("hidden");
    if (dom.portalLauncher) dom.portalLauncher.classList.remove("hidden");
    window.scrollTo({ top: 0 });
  }

  function unlockImmediately(debater = null) {
    state.isUnlocked = true;
    state.isRevealing = false;
    document.body.classList.remove("gate-locked", "reveal-staging", "reveal-chrome-in");
    if (dom.portalLauncher) dom.portalLauncher.classList.add("hidden");
    if (dom.onboardingGate) dom.onboardingGate.classList.add("hidden");
    if (dom.packRevealOverlay) dom.packRevealOverlay.classList.add("hidden");
    if (dom.leaderboardSection) {
      dom.leaderboardSection.classList.remove("is-pre-slide", "is-slid-down");
    }
    if (debater) {
      state.revealedDebater = debater;
      renderPersonalHero(debater, { stagedForReveal: false });
    } else {
      state.revealedDebater = null;
      renderEmptyPinHero();
      updatePinButtonLabel();
    }
  }

  function reopenGate() {
    state.isRevealing = false;
    state.gateQuery = "";
    if (dom.gateSearchInput) dom.gateSearchInput.value = "";
    if (dom.gateResultsList) {
      dom.gateResultsList.classList.add("hidden");
      dom.gateResultsList.innerHTML = "";
    }
    if (dom.portalLauncher) dom.portalLauncher.classList.add("hidden");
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
    const filledCount = typeof starDisplay.filled === "number" ? starDisplay.filled : starDisplay.count;
    const blankCount = typeof starDisplay.blank === "number" ? starDisplay.blank : 0;
    sampleStarCounter += 1;
    const gradId = `row-star-grad-${sampleStarCounter}`;
    const strokeColor = isGold ? "#5a2d02" : "#1e293b";
    const outlineColor = isGold ? "#facc15" : "#e2e8f0";
    const stops = isGold
      ? `<stop offset="0%" stop-color="#fffbe0"/><stop offset="40%" stop-color="#facc15"/><stop offset="82%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/>`
      : `<stop offset="0%" stop-color="#ffffff"/><stop offset="44%" stop-color="#dbe4f0"/><stop offset="82%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#475569"/>`;

    let gradEmitted = false;
    const starSvg = (idx) => {
      const isBlank = idx >= filledCount;
      if (isBlank) {
        return `
      <svg class="row-star-icon is-blank-star" viewBox="0 0 36 36" aria-hidden="true">
        <polygon points="18,2.5 22.4,12.2 33,13.4 25,20.6 27.3,31 18,25.6 8.7,31 11,20.6 3,13.4 13.6,12.2"
          fill="#0c0f14" stroke="#13171f" stroke-width="5.2" stroke-linejoin="round" />
        <polygon points="18,2.5 22.4,12.2 33,13.4 25,20.6 27.3,31 18,25.6 8.7,31 11,20.6 3,13.4 13.6,12.2"
          fill="#0c0f14" stroke="${outlineColor}" stroke-width="3.2" stroke-linejoin="round" />
      </svg>
    `;
      }
      const defs = !gradEmitted
        ? `<defs><linearGradient id="${gradId}" x1="0%" y1="0%" x2="0%" y2="100%">${stops}</linearGradient></defs>`
        : "";
      gradEmitted = true;
      return `
      <svg class="row-star-icon" viewBox="0 0 36 36" aria-hidden="true">
        ${defs}
        <polygon points="18,2.5 22.4,12.2 33,13.4 25,20.6 27.3,31 18,25.6 8.7,31 11,20.6 3,13.4 13.6,12.2"
          fill="url(#${gradId})" stroke="${strokeColor}" stroke-width="2.1" stroke-linejoin="round" />
      </svg>
    `;
    };

    let label;
    if (isGold) {
      if (filledCount >= 1 && blankCount >= 1) {
        label = `${filledCount}× WSDC a ${blankCount} nominace na nadcházející WSDC`;
      } else if (filledCount >= 1) {
        label = `${filledCount}× WSDC ${plural(filledCount, "hvězda", "hvězdy", "hvězd")}`;
      } else {
        label = "Nominace na nadcházející WSDC";
      }
    } else {
      label = filledCount >= 1 ? "Hvězda za EuroSDC" : "Nominace na nadcházející EuroSDC";
    }

    const icons = Array.from({ length: starDisplay.count }, (_, idx) => starSvg(idx)).join("");
    const countClass = `stars-count-${Math.min(starDisplay.count, 4)}`;
    return `<span class="row-stars star-kind-${starDisplay.kind} ${countClass}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icons}</span>`;
  }

  function createDebaterRowElement(d, { showRankDelta = false } = {}) {
    const tier = window.FifaCardRenderer.getTierKey(d.overall_rating);
    const ibTier = window.FifaCardRenderer.getIbTier(d);
    const starDisplay = window.FifaCardRenderer.getStarDisplay(d);
    const rowStarsHtml = renderRowStars(starDisplay);
    const totals = totalCareerStats(d);
    const speechLabel =
      totals.replies > 0
        ? `${totals.speeches} ${plural(totals.speeches, "řeč", "řeči", "řečí")}, ${totals.replies} Reply`
        : `${totals.speeches} ${plural(totals.speeches, "řeč", "řeči", "řečí")}`;

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "result-row";
    btn.setAttribute("data-open-debater", d.id);
    btn.setAttribute("data-stars", `${starDisplay.kind}:${starDisplay.count}`);
    btn.setAttribute("data-ib-tier", ibTier);

    const left = document.createElement("div");
    left.className = "result-left";

    const ovr = document.createElement("span");
    ovr.className = `row-ovr tier-${tier} ib-border-${ibTier}${d.overall_rating >= 100 ? " ovr-triple" : ""}`;
    if (rowStarsHtml) {
      ovr.innerHTML = rowStarsHtml;
    }
    const ovrVal = document.createElement("span");
    ovrVal.className = "row-ovr-val";
    ovrVal.textContent = String(d.overall_rating);
    ovr.appendChild(ovrVal);
    left.appendChild(ovr);

    const meta = document.createElement("div");
    meta.className = "sample-meta";

    const nameRow = document.createElement("div");
    nameRow.className = "result-name-row";

    const nameEl = document.createElement("div");
    nameEl.className = "result-name";
    nameEl.textContent = d.display_name || "";
    nameRow.appendChild(nameEl);

    if (showRankDelta && d.rank_deltas && typeof d.rank_deltas === "object") {
      const deltaKey = getActiveRankDeltaKey();
      const deltaPill = createRankDeltaPill(d.rank_deltas[deltaKey]);
      if (deltaPill) nameRow.appendChild(deltaPill);
    }

    const subEl = document.createElement("div");
    subEl.className = "result-sub";
    subEl.textContent = `${totals.tournaments} ${plural(totals.tournaments, "turnaj", "turnaje", "turnajů")}, ${speechLabel}`;

    meta.appendChild(nameRow);
    meta.appendChild(subEl);
    left.appendChild(meta);

    const right = document.createElement("div");
    right.className = "result-right";
    const pillsWrap = document.createElement("div");
    pillsWrap.className = "format-pills";
    for (const fmt of d.formats || []) {
      const badge = document.createElement("span");
      badge.className = `fmt-badge fmt-${fmt}`;
      badge.textContent = fmt;
      pillsWrap.appendChild(badge);
    }
    right.appendChild(pillsWrap);

    btn.appendChild(left);
    btn.appendChild(right);
    return btn;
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
        dom.leaderboardMoreBtn.textContent = `Zobrazit dalších ${nextBatch}`;
      }
    }
    if (dom.leaderboardStatus) {
      const scopeLabel = state.showLegacy
        ? "zlatých a stříbrných karet"
        : "aktivních zlatých a stříbrných karet";
      dom.leaderboardStatus.textContent = hasMore
        ? `Zobrazeno ${shown} z ${total} ${scopeLabel}`
        : `Zobrazeno všech ${total} ${scopeLabel}`;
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
      state.activeFormat === "ALL" ? "Nejlépe hodnocení" : `Nejlépe hodnocení (${state.activeFormat})`;

    if (eligible.length === 0) {
      dom.leaderboardList.replaceChildren();
      const empty = document.createElement("div");
      empty.className = "empty-state-box";
      empty.textContent = state.showLegacy
        ? `Pro formát ${state.activeFormat} se nenašly žádné zlaté ani stříbrné karty.`
        : `Pro formát ${state.activeFormat} se nenašly žádné aktivní zlaté ani stříbrné karty.`;
      dom.leaderboardList.appendChild(empty);
      updateLeaderboardFooter();
      return;
    }

    const slice = eligible.slice(0, state.leaderboardShown);
    const frag = document.createDocumentFragment();
    for (const d of slice) {
      frag.appendChild(createDebaterRowElement(d, { showRankDelta: true }));
    }
    dom.leaderboardList.replaceChildren(frag);
    updateLeaderboardFooter();
  }

  function expandLeaderboard() {
    const total = state.leaderboardPool.length;
    if (state.leaderboardShown >= total) return;
    const prev = state.leaderboardShown;
    state.leaderboardShown = Math.min(total, prev + SITE_CONFIG.leaderboardStep);
    const nextSlice = state.leaderboardPool.slice(prev, state.leaderboardShown);
    if (nextSlice.length > 0) {
      const frag = document.createDocumentFragment();
      for (const d of nextSlice) {
        frag.appendChild(createDebaterRowElement(d, { showRankDelta: true }));
      }
      dom.leaderboardList.appendChild(frag);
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

  function formatSideLabel(side) {
    if (!side) return "";
    const s = String(side).trim();
    const low = s.toLowerCase();
    if (low === "prop" || low === "gov" || low === "aff") return "Afirmace";
    if (low === "opp" || low === "neg") return "Negace";
    if (low === "og" || low === "oo" || low === "cg" || low === "co") return low.toUpperCase();
    return s;
  }

  function formatResultLabel(resLabel, res) {
    const raw = String(resLabel || "").trim();
    const low = raw.toLowerCase();
    if (low === "w" || low === "win") return "Výhra";
    if (low === "l" || low === "loss") return "Prohra";
    if (low === "d" || low === "draw") return "Remíza";
    if (low === "1st") return "1. místo";
    if (low === "2nd") return "2. místo";
    if (low === "3rd") return "3. místo";
    if (low === "4th") return "4. místo";
    if (raw) return raw;
    if (res != null) {
      if (res >= 0.99) return "Výhra";
      if (res <= 0.01) return "Prohra";
      return "Remíza";
    }
    return "";
  }

  function formatRoundLabel(roundLabel) {
    if (!roundLabel) return "";
    const s = String(roundLabel).trim();
    if (s.startsWith("debata:")) {
      return `Debata #${s.slice(7)}`;
    }
    return s;
  }

  function formatPValue(p) {
    if (typeof p !== "number" || !Number.isFinite(p)) return "-";
    if (p < 0.001) return "<0.001";
    return p.toFixed(3);
  }

  function deltaToneClass(val) {
    if (typeof val !== "number" || !Number.isFinite(val)) return "muted";
    if (val > 0.005) return "pos";
    if (val < -0.005) return "neg";
    return "neutral";
  }

  function buildMotionBalancePill(bal) {
    if (!bal || typeof bal !== "object" || !bal.n) return null;
    const pill = document.createElement("span");
    const isSkewed = typeof bal.p === "number" && Number.isFinite(bal.p) && bal.p < 0.05;
    pill.className = `motion-pill balance-pill tabular${isSkewed ? " is-skewed" : ""}`;

    if (bal.fmt === "BP") {
      const qStr = typeof bal.q === "number" && Number.isFinite(bal.q) ? bal.q.toFixed(2) : "-";
      pill.textContent = `Q=${qStr}, p=${formatPValue(bal.p)} (n=${bal.n})`;
      if (bal.seats && typeof bal.seats === "object") {
        const seatOrder = ["OG", "OO", "CG", "CO"];
        const parts = [];
        for (const seat of seatOrder) {
          const entry = bal.seats[seat];
          if (Array.isArray(entry) && entry[1] > 0) {
            parts.push(`${seat} ${(entry[0] / entry[1]).toFixed(2)}`);
          }
        }
        const roomWord = plural(bal.n, "místnost", "místnosti", "místností");
        pill.title = parts.length
          ? `Friedmanův Q test (${bal.n} ${roomWord}), průměrné body: ${parts.join(", ")}`
          : `Friedmanův Q test (${bal.n} ${roomWord})`;
      }
      return pill;
    }

    const pw = typeof bal.pw === "number" ? bal.pw : 0;
    const ow = typeof bal.ow === "number" ? bal.ow : 0;
    const nEff = pw + ow > 0 ? pw + ow : bal.n;
    const propPct = Math.round((pw / nEff) * 100);
    const chiStr = typeof bal.chi2 === "number" && Number.isFinite(bal.chi2) ? bal.chi2.toFixed(2) : "-";
    pill.textContent = `Afirmace ${propPct} %, χ²=${chiStr}, p=${formatPValue(bal.p)} (n=${bal.n})`;
    const expPct = typeof bal.ep === "number" && Number.isFinite(bal.ep) ? Math.round(bal.ep * 100) : 50;
    pill.title = `Afirmace ${pw}-${ow} Negace napříč ${bal.n} ${plural(bal.n, "místností", "místnostmi", "místnostmi")} (očekávaná úspěšnost afirmace ${expPct} %)`;
    return pill;
  }

  function collectDebaterTopicSpeeches(debaterId, topic) {
    const sp = state.speechesData;
    const tags = state.motionTagsData;
    if (!sp || !tags) return [];
    const rows = (sp.by_debater && sp.by_debater[debaterId]) || [];
    const tournaments = sp.tournaments || [];
    const motions = sp.motions || [];
    const untagged = sp.untagged_motions || {};
    const balanceMap = sp.motion_balance || {};

    const matched = [];
    const wsdcBuckets = new Map();

    function makeEntry(row, tag, isPrimary, mIdx, tIdx) {
      const [
        ,
        ,
        date,
        fmt,
        roundLabel,
        side,
        res,
        resLabel,
        score,
        speakDelta,
        winDelta,
        combinedDelta,
        roomId,
        isReply,
        isKlubovka,
      ] = row;
      const untaggedPair = untagged[String(mIdx)];
      const motionText =
        tag.motion_text || (Array.isArray(untaggedPair) ? untaggedPair[0] : "") || "Znění teze není k dispozici";
      const infoslide = String(
        tag.infoslide || (Array.isArray(untaggedPair) ? untaggedPair[1] : "") || ""
      ).trim();

      return {
        role: isPrimary ? "Primary" : "Secondary",
        primaryTopic: tag.primary_topic || null,
        secondaryTopic: tag.secondary_topic || null,
        motionText,
        infoslide,
        tournamentName: tournaments[tIdx] || "Neznámý turnaj",
        date: date || "",
        fmt: fmt || "",
        roundLabel: roundLabel || "",
        side: side || "",
        res: typeof res === "number" && Number.isFinite(res) ? res : null,
        resLabel: resLabel || "",
        score: typeof score === "number" && Number.isFinite(score) ? score : null,
        replyScore: null,
        hasReply: false,
        isReplyOnly: Boolean(isReply),
        isKlubovka: Boolean(isKlubovka),
        speakDelta: typeof speakDelta === "number" && Number.isFinite(speakDelta) ? speakDelta : null,
        winDelta: typeof winDelta === "number" && Number.isFinite(winDelta) ? winDelta : null,
        combinedDelta:
          typeof combinedDelta === "number" && Number.isFinite(combinedDelta) ? combinedDelta : null,
        roomId: roomId || null,
        balance: balanceMap[String(mIdx)] || null,
      };
    }

    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 14) continue;
      const mIdx = row[0];
      const tIdx = row[1];
      const fmt = row[3] || "";
      const roundLabel = row[4] || "";
      const scoreVal = row[8];
      const isReply = Boolean(row[13]);
      const isKlubovka = Boolean(row[14]);

      // Unscored klubovky never affect topics or appear in topic drawers
      if (isKlubovka && (typeof scoreVal !== "number" || !Number.isFinite(scoreVal))) continue;

      if (mIdx == null) continue;
      const hash = motions[mIdx];
      const tag = hash ? tags[hash] : null;
      if (!tag) continue;

      const isPrimary = tag.primary_topic === topic;
      const isSecondary = tag.secondary_topic === topic;
      if (!isPrimary && !isSecondary) continue;

      const entry = makeEntry(row, tag, isPrimary, mIdx, tIdx);
      if (fmt === "WSDC" && roundLabel) {
        const key = `${tIdx}|${roundLabel}|${mIdx}`;
        let bucket = wsdcBuckets.get(key);
        if (!bucket) {
          bucket = { subs: [], reps: [] };
          wsdcBuckets.set(key, bucket);
        }
        if (isReply) bucket.reps.push(entry);
        else bucket.subs.push(entry);
      } else {
        matched.push(entry);
      }
    }

    // Mirror backend _collapse_wsdc_round_observations: same-round WSDC substantive + reply = 1 round card
    for (const bucket of wsdcBuckets.values()) {
      if (bucket.subs.length > 0 && bucket.reps.length > 0) {
        const sub = bucket.subs[0];
        const rep = bucket.reps[0];
        const subScores = bucket.subs.map((e) => e.score).filter((v) => v != null);
        const repScores = bucket.reps.map((e) => e.score).filter((v) => v != null);
        const avgSub = subScores.length ? subScores.reduce((a, b) => a + b, 0) / subScores.length : null;
        const avgRep = repScores.length ? repScores.reduce((a, b) => a + b, 0) / repScores.length : null;

        matched.push(
          Object.assign({}, sub, {
            score: avgSub,
            replyScore: avgRep,
            hasReply: true,
            isReplyOnly: false,
            side: sub.side || rep.side,
            res: sub.res != null ? sub.res : rep.res,
            resLabel: sub.resLabel || rep.resLabel,
            speakDelta: sub.speakDelta != null ? sub.speakDelta : rep.speakDelta,
            winDelta: sub.winDelta != null ? sub.winDelta : rep.winDelta,
            combinedDelta: sub.combinedDelta != null ? sub.combinedDelta : rep.combinedDelta,
            roomId: sub.roomId || rep.roomId,
          })
        );
      } else {
        for (const e of bucket.subs) matched.push(e);
        for (const e of bucket.reps) matched.push(e);
      }
    }

    matched.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      if (a.tournamentName !== b.tournamentName) {
        return a.tournamentName.localeCompare(b.tournamentName, "cs");
      }
      if (a.roundLabel !== b.roundLabel) return b.roundLabel.localeCompare(a.roundLabel);
      return (a.isReplyOnly ? 1 : 0) - (b.isReplyOnly ? 1 : 0);
    });
    return matched;
  }

  function buildMotionRoundCard(entry, activeTopic) {
    const card = document.createElement("article");
    card.className = "motion-round-card";

    // Row 1: Match role + both topic tags
    const headerRow = document.createElement("div");
    headerRow.className = "motion-card-tags";

    const rolePill = document.createElement("span");
    rolePill.className = `motion-role-pill ${entry.role === "Primary" ? "role-primary" : "role-secondary"}`;
    rolePill.textContent = entry.role === "Primary" ? "Hlavní téma" : "Vedlejší (0,5×)";
    headerRow.appendChild(rolePill);

    if (entry.primaryTopic) {
      const pChip = document.createElement("span");
      pChip.className = `motion-topic-chip${entry.primaryTopic === activeTopic ? " is-current" : ""}`;
      pChip.textContent = fullTopic(entry.primaryTopic);
      pChip.title = "Hlavní téma";
      headerRow.appendChild(pChip);
    }
    if (entry.secondaryTopic) {
      const sChip = document.createElement("span");
      sChip.className = `motion-topic-chip is-secondary-tag${entry.secondaryTopic === activeTopic ? " is-current" : ""}`;
      sChip.textContent = fullTopic(entry.secondaryTopic);
      sChip.title = "Vedlejší téma";
      headerRow.appendChild(sChip);
    }
    card.appendChild(headerRow);

    // Row 2: Motion text (safe textContent)
    const motionEl = document.createElement("p");
    motionEl.className = "motion-text";
    motionEl.textContent = entry.motionText;
    card.appendChild(motionEl);

    // Optional collapsible Infoslide
    if (entry.infoslide) {
      const infoWrap = document.createElement("div");
      infoWrap.className = "infoslide-wrap";

      const infoBtn = document.createElement("button");
      infoBtn.type = "button";
      infoBtn.className = "infoslide-toggle";
      infoBtn.setAttribute("aria-expanded", "false");
      infoBtn.textContent = "Infoslide ▸";

      const infoBody = document.createElement("div");
      infoBody.className = "infoslide-body hidden";
      infoBody.textContent = entry.infoslide;

      infoBtn.addEventListener("click", () => {
        const expanded = infoBtn.getAttribute("aria-expanded") === "true";
        infoBtn.setAttribute("aria-expanded", String(!expanded));
        infoBtn.textContent = expanded ? "Infoslide ▸" : "Infoslide ▾";
        infoBody.classList.toggle("hidden", expanded);
      });

      infoWrap.appendChild(infoBtn);
      infoWrap.appendChild(infoBody);
      card.appendChild(infoWrap);
    }

    // Row 3: Tournament, date, format, round
    const metaRow = document.createElement("div");
    metaRow.className = "motion-meta-row";

    if (entry.fmt) {
      const fmtBadge = document.createElement("span");
      fmtBadge.className = `fmt-badge fmt-${entry.fmt}`;
      fmtBadge.textContent = entry.fmt;
      metaRow.appendChild(fmtBadge);
    }
    if (entry.hasReply) {
      const replyBadge = document.createElement("span");
      replyBadge.className = "motion-reply-badge";
      replyBadge.textContent = "+ Reply";
      replyBadge.title = "Substantivní řeč (1,0×) a Reply (0,5×) sloučené do jednoho kola";
      metaRow.appendChild(replyBadge);
    } else if (entry.isReplyOnly) {
      const replyBadge = document.createElement("span");
      replyBadge.className = "motion-reply-badge";
      replyBadge.textContent = "Reply";
      metaRow.appendChild(replyBadge);
    }

    if (entry.isKlubovka) {
      const kbBadge = document.createElement("span");
      kbBadge.className = "klubovka-tag";
      kbBadge.textContent = "Klubovka";
      metaRow.appendChild(kbBadge);
    } else {
      const tournEl = document.createElement("span");
      tournEl.className = "motion-meta-tourn";
      tournEl.textContent = entry.tournamentName;
      metaRow.appendChild(tournEl);
    }

    if (entry.date) {
      const dateEl = document.createElement("span");
      dateEl.className = "motion-meta-sep tabular";
      dateEl.textContent = entry.date;
      metaRow.appendChild(dateEl);
    }

    const formattedRound = formatRoundLabel(entry.roundLabel);
    if (formattedRound) {
      const roundEl = document.createElement("span");
      roundEl.className = "motion-meta-sep tabular";
      roundEl.textContent = formattedRound;
      metaRow.appendChild(roundEl);
    }

    card.appendChild(metaRow);

    // Row 4: Side, Result, Motion Balance pills
    const pillsRow = document.createElement("div");
    pillsRow.className = "motion-pills-row";

    const sideText = formatSideLabel(entry.side);
    if (sideText) {
      const sidePill = document.createElement("span");
      sidePill.className = "motion-pill side-pill tabular";
      sidePill.textContent = sideText;
      pillsRow.appendChild(sidePill);
    }

    const resultText = formatResultLabel(entry.resLabel, entry.res);
    if (resultText) {
      const resPill = document.createElement("span");
      let resClass = "res-draw";
      if (entry.res != null) {
        if (entry.res >= 0.66) resClass = "res-win";
        else if (entry.res <= 0.34) resClass = "res-loss";
      } else if (/^W\b|^1st|^2nd|^Výhra|^1\. místo|^2\. místo/i.test(resultText)) {
        resClass = "res-win";
      } else if (/^L\b|^3rd|^4th|^Prohra|^3\. místo|^4\. místo/i.test(resultText)) {
        resClass = "res-loss";
      }
      resPill.className = `motion-pill result-pill ${resClass} tabular`;
      resPill.textContent = resultText;
      pillsRow.appendChild(resPill);
    }

    const balancePill = buildMotionBalancePill(entry.balance);
    if (balancePill) {
      pillsRow.appendChild(balancePill);
    }

    if (pillsRow.childNodes.length > 0) {
      card.appendChild(pillsRow);
    }

    // Row 5: Tabular metrics strip (Score, Speaks Δ, Win Δ, Combined Δ)
    const metricsStrip = document.createElement("div");
    metricsStrip.className = "motion-metrics-strip tabular";

    let scoreText = "-";
    let scoreTitle = "";
    if (entry.hasReply) {
      const subPart = entry.score != null ? entry.score.toFixed(1) : "-";
      const repPart = entry.replyScore != null ? entry.replyScore.toFixed(1) : "-";
      scoreText = `${subPart} / RP ${repPart}`;
      scoreTitle = `Substantivní řeč ${subPart} (1,0×) a Reply ${repPart} (0,5×) sloučené do jednoho kola`;
    } else if (entry.isReplyOnly) {
      scoreText = entry.score != null ? `RP ${entry.score.toFixed(1)}` : "-";
    } else if (entry.score != null) {
      scoreText = entry.score.toFixed(1);
    }

    const metricItems = [
      {
        label: "Body",
        value: scoreText,
        title: scoreTitle,
        tone: entry.score != null || entry.replyScore != null ? "neutral" : "muted",
        strong: false,
      },
      {
        label: "Řečnická Δ",
        value: entry.speakDelta != null ? `${formatSigned(entry.speakDelta, 2)}σ` : "-",
        title: "",
        tone: deltaToneClass(entry.speakDelta),
        strong: false,
      },
      {
        label: "Výherní Δ",
        value: entry.winDelta != null ? `${formatSigned(entry.winDelta, 2)}σ` : "-",
        title: "",
        tone: deltaToneClass(entry.winDelta),
        strong: false,
      },
      {
        label: "Celková Δ",
        value: entry.combinedDelta != null ? `${formatSigned(entry.combinedDelta, 2)}σ` : "-",
        title: "",
        tone: deltaToneClass(entry.combinedDelta),
        strong: true,
      },
    ];

    for (const m of metricItems) {
      const cell = document.createElement("div");
      cell.className = `motion-metric-cell${m.strong ? " is-combined" : ""}`;
      if (m.title) cell.title = m.title;

      const lbl = document.createElement("span");
      lbl.className = "motion-metric-lbl";
      lbl.textContent = m.label;

      const val = document.createElement("span");
      val.className = `motion-metric-val tone-${m.tone}`;
      val.textContent = m.value;

      cell.appendChild(lbl);
      cell.appendChild(val);
      metricsStrip.appendChild(cell);
    }

    card.appendChild(metricsStrip);
    return card;
  }

  function populateTopicDrawer(drawer, debater, topic) {
    drawer.replaceChildren();

    if (!debater || String(debater.id || "").startsWith("demo-")) {
      const msg = document.createElement("div");
      msg.className = "topic-drawer-state";
      msg.textContent = "Rozpis tezí není pro ukázkové profily k dispozici.";
      drawer.appendChild(msg);
      return;
    }

    if (state.motionDetailsStatus === "idle" || state.motionDetailsStatus === "loading") {
      const loading = document.createElement("div");
      loading.className = "topic-drawer-state";
      loading.textContent = "Načítám detaily tezí...";
      drawer.appendChild(loading);
      ensureMotionDetailsLoaded()
        .then(() => refreshOpenTopicDrawers(debater))
        .catch(() => refreshOpenTopicDrawers(debater));
      return;
    }

    if (state.motionDetailsStatus === "error") {
      const errBox = document.createElement("div");
      errBox.className = "topic-drawer-state is-error";
      const errText = document.createElement("span");
      errText.textContent = `Detaily tezí se nepodařilo načíst (${state.motionDetailsError || "chyba sítě"}).`;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-secondary topic-retry-btn";
      retryBtn.textContent = "Zkusit znovu";
      retryBtn.addEventListener("click", () => {
        populateTopicDrawer(drawer, debater, topic);
        ensureMotionDetailsLoaded()
          .then(() => refreshOpenTopicDrawers(debater))
          .catch(() => refreshOpenTopicDrawers(debater));
      });
      errBox.appendChild(errText);
      errBox.appendChild(retryBtn);
      drawer.appendChild(errBox);
      return;
    }

    const entries = collectDebaterTopicSpeeches(debater.id, topic);
    if (entries.length === 0) {
      const empty = document.createElement("div");
      empty.className = "topic-drawer-state";
      empty.textContent = "Pro toto téma zatím nemáme žádné konkrétní debaty.";
      drawer.appendChild(empty);
      return;
    }

    const primaryCount = entries.filter((e) => e.role === "Primary").length;
    const secondaryCount = entries.length - primaryCount;
    const pairedReplyCount = entries.filter((e) => e.hasReply).length;

    const summary = document.createElement("div");
    summary.className = "topic-drawer-summary tabular";
    const parts = [`${entries.length} ${plural(entries.length, "kolo", "kola", "kol")}`];
    if (primaryCount > 0) parts.push(`${primaryCount} jako hlavní téma`);
    if (secondaryCount > 0) parts.push(`${secondaryCount} jako vedlejší`);
    if (pairedReplyCount > 0) parts.push(`${pairedReplyCount} včetně Reply`);
    summary.textContent = parts.join(", ");
    drawer.appendChild(summary);

    const list = document.createElement("div");
    list.className = "motion-round-list";
    for (const entry of entries) {
      list.appendChild(buildMotionRoundCard(entry, topic));
    }
    drawer.appendChild(list);
  }

  function refreshOpenTopicDrawers(debater) {
    if (!state.selectedDebater || !debater || state.selectedDebater.id !== debater.id) return;
    const openItems = dom.profileMount.querySelectorAll(".topic-accordion-item.is-open");
    for (const item of openItems) {
      const topic = item.getAttribute("data-topic");
      const drawer = item.querySelector(".topic-drawer");
      if (topic && drawer) {
        populateTopicDrawer(drawer, debater, topic);
      }
    }
  }

  function setTopicAccordionExpanded(item, debater, expand) {
    const btn = item.querySelector(".topic-bar-btn");
    const drawer = item.querySelector(".topic-drawer");
    const topic = item.getAttribute("data-topic");
    if (!btn || !drawer || !topic) return;

    item.classList.toggle("is-open", expand);
    btn.setAttribute("aria-expanded", String(expand));
    drawer.classList.toggle("hidden", !expand);
    if (expand) {
      populateTopicDrawer(drawer, debater, topic);
    }
  }

  function jumpToTopicBreakdown(topic, debater) {
    const items = dom.profileMount.querySelectorAll(".topic-accordion-item");
    let target = null;
    for (const item of items) {
      if (item.getAttribute("data-topic") === topic) {
        target = item;
        break;
      }
    }
    if (!target) return;

    setTopicAccordionExpanded(target, debater, true);
    target.scrollIntoView({ behavior: "smooth", block: "nearest" });
    target.classList.remove("is-highlighted");
    void target.offsetWidth;
    target.classList.add("is-highlighted");
    setTimeout(() => target.classList.remove("is-highlighted"), 1400);
  }

  function buildConsistencyFooterRow({ label, score, variance, subText, titleText }) {
    const hasScore = typeof score === "number" && Number.isFinite(score);
    const row = document.createElement("div");
    row.className = "panel-consistency-row";
    if (titleText) row.title = titleText;

    const left = document.createElement("div");
    left.className = "panel-consistency-info";

    const lblEl = document.createElement("span");
    lblEl.className = "panel-consistency-lbl";
    lblEl.textContent = label;
    left.appendChild(lblEl);

    if (subText) {
      const subEl = document.createElement("span");
      subEl.className = "panel-consistency-sub tabular";
      subEl.textContent = subText;
      left.appendChild(subEl);
    }

    const valEl = document.createElement("span");
    const tone = !hasScore
      ? " is-missing"
      : score >= 85
      ? " cons-high"
      : score < 65
      ? " cons-low"
      : "";
    valEl.className = `panel-consistency-val tabular${tone}`;
    valEl.textContent = hasScore ? String(score) : "-";

    row.appendChild(left);
    row.appendChild(valEl);
    return row;
  }

  function buildSuitsSection(debater) {
    const topicStats = debater.topic_stats || {};
    const strong = debater.strong_suits || [];
    const weak = debater.weak_suits || [];

    const card = document.createElement("div");
    card.className = "panel-card";

    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Silné a slabé okruhy";
    header.appendChild(title);
    card.appendChild(header);

    const grid = document.createElement("div");
    grid.className = "suits-grid";

    function buildSuitBadge(topic, kind) {
      const st = topicStats[topic] || {};
      const n = st.speeches_count || 0;
      const delta = typeof st.adjusted_delta === "number" ? st.adjusted_delta : 0;
      const isLowSample = n < SITE_CONFIG.lowSampleThreshold;
      const deltaClass = delta >= 0 ? "pos" : "neg";

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `suit-badge suit-badge-btn ${kind}${isLowSample ? " low-sample" : ""}`;
      btn.title = `Zobrazit teze z okruhu ${fullTopic(topic)} (efektivní váha ${st.effective_weight ?? n})`;
      btn.addEventListener("click", () => jumpToTopicBreakdown(topic, debater));

      const nameWrap = document.createElement("span");
      nameWrap.className = "suit-topic-name";
      const fullSpan = document.createElement("span");
      fullSpan.className = "topic-full";
      fullSpan.textContent = fullTopic(topic);
      const shortSpan = document.createElement("span");
      shortSpan.className = "topic-short";
      shortSpan.textContent = shortTopic(topic);
      nameWrap.appendChild(fullSpan);
      nameWrap.appendChild(shortSpan);

      const metrics = document.createElement("span");
      metrics.className = "suit-metrics";

      const nEl = document.createElement("span");
      nEl.className = "suit-n";
      nEl.textContent = `n = ${n}`;
      metrics.appendChild(nEl);

      const deltaEl = document.createElement("span");
      deltaEl.className = `suit-delta ${deltaClass}`;
      deltaEl.textContent = `${formatSigned(delta, 2)}σ`;
      metrics.appendChild(deltaEl);

      if (isLowSample) {
        const lowTag = document.createElement("span");
        lowTag.className = "low-sample-tag";
        lowTag.title = "Méně než 5 oštítkovaných debat";
        lowTag.textContent = "Malý vzorek";
        metrics.appendChild(lowTag);
      }

      btn.appendChild(nameWrap);
      btn.appendChild(metrics);
      return btn;
    }

    function buildSuitColumn(headingText, kind, list) {
      const box = document.createElement("div");
      box.className = "suit-box";
      const h3 = document.createElement("h3");
      h3.className = `suit-box-title ${kind}`;
      h3.textContent = headingText;
      box.appendChild(h3);

      const listEl = document.createElement("div");
      listEl.className = "suit-list";
      if (list.length > 0) {
        for (const t of list) {
          listEl.appendChild(buildSuitBadge(t, kind));
        }
      } else {
        const empty = document.createElement("p");
        empty.className = "suit-empty";
        empty.textContent = "Zatím málo oštítkovaných kol";
        listEl.appendChild(empty);
      }
      box.appendChild(listEl);
      return box;
    }

    grid.appendChild(buildSuitColumn("Nejsilnější okruhy", "strong", strong));
    grid.appendChild(buildSuitColumn("Nejslabší okruhy", "weak", weak));
    card.appendChild(grid);

    const hasTopicCons =
      typeof debater.topic_consistency === "number" && Number.isFinite(debater.topic_consistency);
    const topicCount = debater.topic_consistency_topics || 0;
    const topicConsSub =
      hasTopicCons && typeof debater.topic_variance === "number" && Number.isFinite(debater.topic_variance)
        ? `±${debater.topic_variance.toFixed(2)}σ napříč ${topicCount} ${plural(topicCount, "okruhem", "okruhy", "okruhy")}`
        : "Vyžaduje alespoň 3 kvalifikované okruhy";
    const topicConsTitle = hasTopicCons
      ? `Vyrovnanost napříč tématy (škála 40 až 99, vyšší číslo znamená vyrovnanější výkony). Rozptyl ±${Number(debater.topic_variance || 0).toFixed(3)}σ napříč ${topicCount} kvalifikovanými okruhy. Neovlivňuje celkový OVR na štítu.`
      : "Vyžaduje alespoň 3 kvalifikované okruhy (každý s n ≥ 3). Neovlivňuje celkový OVR na štítu.";

    card.appendChild(
      buildConsistencyFooterRow({
        label: "Vyrovnanost napříč tématy",
        score: debater.topic_consistency,
        variance: debater.topic_variance,
        subText: topicConsSub,
        titleText: topicConsTitle,
      })
    );
    return card;
  }

  function buildTopicBreakdownSection(debater) {
    const entries = Object.entries(debater.topic_stats || {});
    const card = document.createElement("div");
    card.className = "panel-card";

    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Rozpis podle témat";
    header.appendChild(title);

    if (entries.length > 0) {
      const hint = document.createElement("span");
      hint.className = "panel-hint";
      hint.textContent = "Rozklikni libovolné téma pro seznam tezí";
      header.appendChild(hint);
    }
    card.appendChild(header);

    if (entries.length === 0) {
      const empty = document.createElement("p");
      empty.className = "suit-empty";
      empty.textContent = "Zatím málo oštítkovaných kol";
      card.appendChild(empty);
      return card;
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

    const barsWrap = document.createElement("div");
    barsWrap.className = "topic-bars";

    entries.forEach(([topic, st], idx) => {
      const adj = st.adjusted_delta || 0;
      const n = st.speeches_count || 0;
      const w = st.effective_weight || 0;
      const qualifies =
        topic !== "Other" &&
        n >= SITE_CONFIG.minTopicSpeeches &&
        w >= SITE_CONFIG.minTopicWeight;
      const widthPct = Math.min(50, (Math.abs(adj) / maxAbs) * 48);
      const dir = adj >= 0 ? "pos" : "neg";
      const drawerId = `topic-drawer-${idx}`;

      const item = document.createElement("div");
      item.className = "topic-accordion-item";
      item.setAttribute("data-topic", topic);

      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = `topic-bar-row topic-bar-btn${qualifies ? "" : " muted"}`;
      btn.setAttribute("aria-expanded", "false");
      btn.setAttribute("aria-controls", drawerId);
      btn.title = `${fullTopic(topic)}: průměrná odchylka ${formatSigned(st.avg_z, 2)}σ, efektivní váha ${w}. Klikni pro zobrazení tezí.`;

      const labelWrap = document.createElement("span");
      labelWrap.className = "topic-bar-label";

      const chev = document.createElement("span");
      chev.className = "topic-chevron";
      chev.setAttribute("aria-hidden", "true");
      chev.textContent = "▸";

      const labelText = document.createElement("span");
      labelText.className = "topic-bar-label-text";
      const fullSpan = document.createElement("span");
      fullSpan.className = "topic-full";
      fullSpan.textContent = fullTopic(topic);
      const shortSpan = document.createElement("span");
      shortSpan.className = "topic-short";
      shortSpan.textContent = shortTopic(topic);
      labelText.appendChild(fullSpan);
      labelText.appendChild(shortSpan);

      labelWrap.appendChild(chev);
      labelWrap.appendChild(labelText);

      const track = document.createElement("span");
      track.className = "topic-bar-track";
      track.setAttribute("aria-hidden", "true");
      const center = document.createElement("span");
      center.className = "topic-bar-center";
      const fill = document.createElement("span");
      fill.className = `topic-bar-fill ${dir}`;
      fill.style.width = `${widthPct.toFixed(1)}%`;
      track.appendChild(center);
      track.appendChild(fill);

      const vals = document.createElement("span");
      vals.className = "topic-bar-vals";
      const nSpan = document.createElement("span");
      nSpan.textContent = `n=${n}`;
      const deltaSpan = document.createElement("span");
      deltaSpan.className = `topic-bar-delta ${dir}`;
      deltaSpan.textContent = `${formatSigned(adj, 2)}σ`;
      vals.appendChild(nSpan);
      vals.appendChild(deltaSpan);

      btn.appendChild(labelWrap);
      btn.appendChild(track);
      btn.appendChild(vals);

      const drawer = document.createElement("div");
      drawer.id = drawerId;
      drawer.className = "topic-drawer hidden";
      drawer.setAttribute("role", "region");
      drawer.setAttribute("aria-label", `Teze z okruhu ${fullTopic(topic)}`);

      btn.addEventListener("click", () => {
        const isOpen = item.classList.contains("is-open");
        setTopicAccordionExpanded(item, debater, !isOpen);
      });

      item.appendChild(btn);
      item.appendChild(drawer);
      barsWrap.appendChild(item);
    });

    card.appendChild(barsWrap);
    return card;
  }

  function buildSynergiesRivalsSection(debater) {
    const synergies = Array.isArray(debater.synergies) ? debater.synergies : [];
    const rivals = Array.isArray(debater.rivals) ? debater.rivals : [];
    if (synergies.length === 0 && rivals.length === 0) return null;

    const card = document.createElement("div");
    card.className = "panel-card sr-panel";

    const header = document.createElement("div");
    header.className = "panel-header sr-panel-header";

    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Spoluhráči a soupeři";
    header.appendChild(title);

    const tabs = document.createElement("div");
    tabs.className = "sr-tabs";
    tabs.setAttribute("role", "tablist");
    tabs.setAttribute("aria-label", "Spoluhráči a soupeři");

    let activeTab = synergies.length > 0 ? "teammates" : "rivals";

    const listContainer = document.createElement("div");
    listContainer.className = "sr-list-container";
    listContainer.setAttribute("role", "tabpanel");

    const tabButtons = {};

    function renderActiveList() {
      listContainer.replaceChildren();
      const rows = activeTab === "teammates" ? synergies : rivals;
      const isTeammates = activeTab === "teammates";

      if (rows.length === 0) {
        const empty = document.createElement("p");
        empty.className = "suit-empty";
        empty.textContent = isTeammates
          ? "Zatím bez spoluhráčů se 3 a více společnými koly"
          : "Zatím bez soupeřů se 3 a více společnými koly";
        listContainer.appendChild(empty);
        return;
      }

      const listEl = document.createElement("div");
      listEl.className = "sr-list";

      for (const entry of rows) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "sr-row";
        btn.title = `Porovnat se soupeřem ${entry.display_name || entry.id}`;
        btn.setAttribute(
          "aria-label",
          `Porovnat s debatérem ${entry.display_name || entry.id}`
        );
        btn.addEventListener("click", () => {
          openCompare(debater.id, entry.id, true);
        });

        const nameCol = document.createElement("div");
        nameCol.className = "sr-name-col";
        const nameSpan = document.createElement("span");
        nameSpan.className = "sr-name";
        nameSpan.textContent = entry.display_name || entry.id;
        const arrowSpan = document.createElement("span");
        arrowSpan.className = "sr-arrow";
        arrowSpan.setAttribute("aria-hidden", "true");
        arrowSpan.textContent = "⇄";
        nameCol.appendChild(nameSpan);
        nameCol.appendChild(arrowSpan);

        const statsCol = document.createElement("div");
        statsCol.className = "sr-stats-col tabular";

        const roundsEl = document.createElement("span");
        roundsEl.className = "sr-rounds";
        roundsEl.textContent = `${entry.rounds} ${plural(entry.rounds, "kolo", "kola", "kol")}`;

        const wlEl = document.createElement("span");
        wlEl.className = "sr-record";
        const wins = entry.wins || 0;
        const losses = entry.losses || 0;
        const draws = entry.draws || 0;
        const winPct = Math.round((entry.win_rate || 0) * 100);
        wlEl.textContent =
          draws > 0
            ? `${wins}-${losses}-${draws} (${winPct} %)`
            : `${wins}-${losses} (${winPct} %)`;
        wlEl.title = isTeammates
          ? `Společná bilance výher a proher (${winPct} %)`
          : `Vzájemná bilance výher a proher (${winPct} %)`;

        const liftEl = document.createElement("span");
        const isLowSample =
          Boolean(entry.low_sample_lift) ||
          (entry.rounds || 0) < SITE_CONFIG.lowSampleThreshold ||
          typeof entry.z_lift !== "number" ||
          !Number.isFinite(entry.z_lift);

        if (isLowSample) {
          liftEl.className = "sr-lift is-low-sample";
          liftEl.textContent = "Malý vzorek";
          liftEl.title = "Méně než 5 společných kol, řečnická odchylka se nezobrazuje";
        } else {
          const tone = deltaToneClass(entry.z_lift);
          liftEl.className = `sr-lift tone-${tone}`;
          liftEl.textContent = `${formatSigned(entry.z_lift, 2)}σ`;
          liftEl.title = isTeammates
            ? "Průměrná řečnická odchylka oproti tvému průměru ve stejném formátu při společných debatách"
            : "Průměrná řečnická odchylka oproti tvému průměru ve stejném formátu proti tomuto soupeři";
        }

        statsCol.appendChild(roundsEl);
        statsCol.appendChild(wlEl);
        statsCol.appendChild(liftEl);

        btn.appendChild(nameCol);
        btn.appendChild(statsCol);
        listEl.appendChild(btn);
      }

      listContainer.appendChild(listEl);
    }

    function createTabButton(key, label, count) {
      const tabBtn = document.createElement("button");
      tabBtn.type = "button";
      tabBtn.className = `sr-tab${activeTab === key ? " active" : ""}`;
      tabBtn.setAttribute("role", "tab");
      tabBtn.setAttribute("aria-selected", String(activeTab === key));

      const lbl = document.createElement("span");
      lbl.textContent = label;
      const cnt = document.createElement("span");
      cnt.className = "sr-tab-count tabular";
      cnt.textContent = String(count);

      tabBtn.appendChild(lbl);
      tabBtn.appendChild(cnt);
      tabBtn.addEventListener("click", () => {
        if (activeTab === key) return;
        activeTab = key;
        for (const k of Object.keys(tabButtons)) {
          const isSel = k === activeTab;
          tabButtons[k].classList.toggle("active", isSel);
          tabButtons[k].setAttribute("aria-selected", String(isSel));
        }
        renderActiveList();
      });

      tabButtons[key] = tabBtn;
      return tabBtn;
    }

    tabs.appendChild(createTabButton("teammates", "Spoluhráči", synergies.length));
    tabs.appendChild(createTabButton("rivals", "Soupeři", rivals.length));
    header.appendChild(tabs);

    card.appendChild(header);
    card.appendChild(listContainer);
    renderActiveList();
    return card;
  }

  const FORMAT_CHART_COLORS = {
    KP: "#d1d626",
    WSDC: "#23a3dd",
    BP: "#d88230",
  };

  function formatChartTickDate(dateStr, spanYears) {
    if (!dateStr) return "";
    const s = String(dateStr).trim();
    const ym = s.match(/^(\d{4})-(\d{2})/);
    if (ym && spanYears <= 2) {
      const monthNames = ["led", "úno", "bře", "dub", "kvě", "čvn", "čvc", "srp", "zář", "říj", "lis", "pro"];
      const mIdx = parseInt(ym[2], 10) - 1;
      if (mIdx >= 0 && mIdx < 12) {
        return `${monthNames[mIdx]} '${ym[1].slice(2)}`;
      }
    }
    const yOnly = s.match(/^(19\d{2}|20\d{2})/);
    return yOnly ? yOnly[1] : s.slice(0, 7);
  }

  function computeFallbackCumulativeRatings(sortedTournaments) {
    // Client-side fallback if rating_after is absent from a tournament entry
    const ratings = [];
    const fmtMaxYear = {};
    const fmtSpeeches = {};
    const prefix = [];

    for (const t of sortedTournaments) {
      prefix.push(t);
      const ym = String(t.date || "").match(/(19\d{2}|20\d{2})/);
      const yr = ym ? parseInt(ym[1], 10) : null;
      if (yr != null && (fmtMaxYear[t.format] == null || yr > fmtMaxYear[t.format])) {
        fmtMaxYear[t.format] = yr;
      }
      fmtSpeeches[t.format] = (fmtSpeeches[t.format] || 0) + (t.speeches || 0) + (t.reply_speeches || 0);

      let totalW = 0;
      let weightedZ = 0;
      for (const r of prefix) {
        const baseW =
          r.format === "WSDC"
            ? (r.speeches || 0) + 0.5 * (r.reply_speeches || 0)
            : r.speeches || 0;
        if (baseW <= 0) continue;
        const rym = String(r.date || "").match(/(19\d{2}|20\d{2})/);
        const ryr = rym ? parseInt(rym[1], 10) : null;
        const latestYr = fmtMaxYear[r.format];
        const age = ryr != null && latestYr != null ? Math.max(0, latestYr - ryr) : 0;
        const recMult = age === 0 ? 1.0 : Math.max(0.15, Math.pow(0.6, age));
        const effW = baseW * recMult;
        totalW += effW;
        weightedZ += effW * (r.z_score || 0);
      }
      const shrunkZ = totalW > 0 ? weightedZ / (totalW + 5.0) : 0;
      const counts = Object.values(fmtSpeeches).filter((c) => c > 0).sort((a, b) => b - a);
      let versBonus = 0;
      if (counts.length > 1) {
        const extra = counts.slice(1).reduce((acc, c) => acc + Math.min(1.0, c / 10.0), 0);
        versBonus = extra <= 1.0 ? 2.5 * extra : 2.5 + 3.0 * Math.min(1.0, extra - 1.0);
      }
      ratings.push(Math.max(40, Math.round(74 + 13 * shrunkZ + versBonus)));
    }
    return ratings;
  }

  function buildCareerTrajectorySection(debater) {
    const rawItems = (debater.recent_tournaments || []).filter(
      (t) =>
        t &&
        ((typeof t.rating_after === "number" && Number.isFinite(t.rating_after)) ||
          (typeof t.z_score === "number" && Number.isFinite(t.z_score)))
    );
    const hasResultCons =
      typeof debater.result_consistency === "number" && Number.isFinite(debater.result_consistency);
    const resTournCount = debater.result_consistency_tournaments || 0;
    const resultConsSub =
      hasResultCons && typeof debater.result_variance === "number" && Number.isFinite(debater.result_variance)
        ? `±${debater.result_variance.toFixed(2)}σ napříč ${resTournCount} ${plural(resTournCount, "turnajem", "turnaji", "turnaji")} (váženo podle aktuálnosti)`
        : "Vyžaduje alespoň 2 vícedebatové turnaje";
    const resultConsTitle = hasResultCons
      ? `Vyrovnanost mezi koly v rámci turnajů (škála 40 až 99, vyšší číslo znamená stabilnější výkony). Rozptyl ±${Number(debater.result_variance || 0).toFixed(3)}σ napříč ${resTournCount} turnaji s vážením podle aktuálnosti. Neovlivňuje celkový OVR na štítu.`
      : "Vyžaduje alespoň 2 vícedebatové turnaje (nebo 5 a více kol na jednom turnaji). Neovlivňuje celkový OVR na štítu.";

    if (rawItems.length < 2) {
      if (!hasResultCons) return null;
      const compactCard = document.createElement("div");
      compactCard.className = "panel-card trajectory-panel";
      const cHeader = document.createElement("div");
      cHeader.className = "panel-header";
      const cTitle = document.createElement("h2");
      cTitle.className = "panel-title";
      cTitle.textContent = "Kariérní vývoj";
      cHeader.appendChild(cTitle);
      compactCard.appendChild(cHeader);
      const cRow = buildConsistencyFooterRow({
        label: "Vyrovnanost výsledků",
        score: debater.result_consistency,
        variance: debater.result_variance,
        subText: resultConsSub,
        titleText: resultConsTitle,
      });
      cRow.classList.add("is-standalone");
      compactCard.appendChild(cRow);
      return compactCard;
    }

    const sortedTournaments = rawItems
      .map((t, idx) => ({
        t,
        ms: parseTournamentDateMs(t.date, state.refYear),
        origIdx: idx,
      }))
      .sort((a, b) => {
        if (a.ms !== b.ms) return a.ms - b.ms;
        const nameCmp = String(a.t.name || "").localeCompare(String(b.t.name || ""), "cs");
        if (nameCmp !== 0) return nameCmp;
        return b.origIdx - a.origIdx;
      })
      .map((item) => item.t);

    const fallbackRatings = computeFallbackCumulativeRatings(sortedTournaments);
    const points = sortedTournaments.map((t, i) => ({
      t,
      rating:
        typeof t.rating_after === "number" && Number.isFinite(t.rating_after)
          ? t.rating_after
          : fallbackRatings[i],
    }));

    // Peak cumulative career rating (tie-break latest chronologically)
    let peakIdx = 0;
    for (let i = 1; i < points.length; i++) {
      if (points[i].rating >= points[peakIdx].rating) {
        peakIdx = i;
      }
    }
    const peakPt = points[peakIdx];
    const peakT = peakPt.t;

    const card = document.createElement("div");
    card.className = "panel-card trajectory-panel";

    // Header with title, peak rating callout, and format legend
    const header = document.createElement("div");
    header.className = "panel-header trajectory-header";

    const titleGroup = document.createElement("div");
    titleGroup.className = "trajectory-title-group";
    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Kariérní vývoj";
    titleGroup.appendChild(title);

    const peakBadge = document.createElement("span");
    peakBadge.className = "trajectory-peak-callout tabular";
    const peakYearMatch = String(peakT.date || "").match(/^(19\d{2}|20\d{2})/);
    const peakShortName =
      String(peakT.name || "").length > 26
        ? `${String(peakT.name).slice(0, 25)}…`
        : String(peakT.name || "");
    peakBadge.textContent = `Maximum ${peakPt.rating}, ${peakShortName}${peakYearMatch ? ` (${peakYearMatch[1]})` : ""}`;
    peakBadge.title = `Nejvyšší kariérní hodnocení ${peakPt.rating} na turnaji ${peakT.name || ""} (${peakT.date || ""})`;
    titleGroup.appendChild(peakBadge);
    header.appendChild(titleGroup);

    const presentFormats = ["KP", "WSDC", "BP"].filter((f) => points.some((p) => p.t.format === f));
    if (presentFormats.length > 0) {
      const legend = document.createElement("div");
      legend.className = "trajectory-legend";
      for (const fmt of presentFormats) {
        const item = document.createElement("span");
        item.className = "trajectory-legend-item tabular";
        const dot = document.createElement("span");
        dot.className = `trajectory-legend-dot fmt-dot-${fmt}`;
        dot.setAttribute("aria-hidden", "true");
        const lbl = document.createElement("span");
        lbl.textContent = fmt;
        item.appendChild(dot);
        item.appendChild(lbl);
        legend.appendChild(item);
      }
      header.appendChild(legend);
    }

    card.appendChild(header);

    // SVG dimensions & scales (Y-axis = cumulative FIFA Rating)
    const W = 640;
    const H = 224;
    const padL = 42;
    const padR = 20;
    const padT = 20;
    const padB = 32;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const ratings = points.map((p) => p.rating);
    const rawMin = Math.min(...ratings);
    const rawMax = Math.max(...ratings);
    const rawRange = Math.max(8, rawMax - rawMin);
    const step = rawRange > 28 ? 10 : 5;
    const yMin = Math.max(40, Math.floor((rawMin - 2) / step) * step);
    const yMax = Math.ceil((rawMax + 2) / step) * step;
    const ySpan = Math.max(step, yMax - yMin);

    const xFor = (i) =>
      points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
    const yFor = (val) => padT + ((yMax - val) / ySpan) * plotH;

    const SVG_NS = "http://www.w3.org/2000/svg";
    function svgEl(tag, attrs = {}) {
      const el = document.createElementNS(SVG_NS, tag);
      for (const [k, v] of Object.entries(attrs)) {
        el.setAttribute(k, String(v));
      }
      return el;
    }

    const wrap = document.createElement("div");
    wrap.className = "trajectory-chart-wrap";

    const svg = svgEl("svg", {
      class: "trajectory-svg",
      viewBox: `0 0 ${W} ${H}`,
      role: "img",
      "aria-label": `Vývoj celkového hodnocení napříč ${points.length} ${plural(points.length, "turnajem", "turnaji", "turnaji")}`,
    });

    // Horizontal gridlines + Y-axis labels (highlighting Silver 75 & Gold 85 thresholds when in range)
    const yTicks = [];
    for (let v = yMin; v <= yMax + 1e-6; v += step) {
      yTicks.push(Math.round(v));
    }
    for (const tv of yTicks) {
      const y = yFor(tv);
      const isTierLine = tv === 75 || tv === 85;
      svg.appendChild(
        svgEl("line", {
          x1: padL,
          y1: y.toFixed(1),
          x2: W - padR,
          y2: y.toFixed(1),
          class: isTierLine ? "traj-zero-line" : "traj-grid-line",
        })
      );
      const lbl = svgEl("text", {
        x: padL - 7,
        y: (y + 3.5).toFixed(1),
        "text-anchor": "end",
        class: isTierLine ? "traj-axis-label is-zero" : "traj-axis-label",
      });
      lbl.textContent = String(tv);
      svg.appendChild(lbl);
    }

    // Thinned X-axis ticks (max 5-6 non-overlapping labels, always including first & last)
    const firstMs = parseTournamentDateMs(points[0].t.date, state.refYear);
    const lastMs = parseTournamentDateMs(points[points.length - 1].t.date, state.refYear);
    const spanYears =
      firstMs && lastMs ? Math.max(0, (lastMs - firstMs) / (365.25 * 24 * 3600 * 1000)) : 3;

    const maxTicks = Math.min(points.length, 6);
    const tickIndices = [];
    if (points.length <= maxTicks) {
      for (let i = 0; i < points.length; i++) tickIndices.push(i);
    } else {
      for (let k = 0; k < maxTicks; k++) {
        const idx = Math.round((k * (points.length - 1)) / (maxTicks - 1));
        if (tickIndices[tickIndices.length - 1] !== idx) tickIndices.push(idx);
      }
    }

    let lastTickX = -Infinity;
    let lastTickText = "";
    for (let k = 0; k < tickIndices.length; k++) {
      const idx = tickIndices[k];
      const isFirst = k === 0;
      const isLast = k === tickIndices.length - 1;
      const x = xFor(idx);
      const labelText = formatChartTickDate(points[idx].t.date, spanYears);
      if (!labelText) continue;
      if (!isLast && x - lastTickX < 68) continue;
      if (!isFirst && !isLast && labelText === lastTickText) continue;

      const anchor = isFirst ? "start" : isLast ? "end" : "middle";
      const tEl = svgEl("text", {
        x: x.toFixed(1),
        y: H - 8,
        "text-anchor": anchor,
        class: "traj-axis-label",
      });
      tEl.textContent = labelText;
      svg.appendChild(tEl);
      lastTickX = x;
      lastTickText = labelText;
    }

    // Connecting polyline (cumulative rating curve)
    const polyPts = points
      .map((p, i) => `${xFor(i).toFixed(1)},${yFor(p.rating).toFixed(1)}`)
      .join(" ");
    svg.appendChild(
      svgEl("polyline", {
        points: polyPts,
        class: "traj-polyline",
      })
    );

    // Floating matte tooltip (pointer-events: none, clamped horizontally)
    const tooltip = document.createElement("div");
    tooltip.className = "traj-tooltip hidden";
    tooltip.setAttribute("role", "status");

    const dotRadius = points.length >= 30 ? 3.5 : 4.2;

    function showTooltipFor(i) {
      const pt = points[i];
      const t = pt.t;
      const cx = xFor(i);
      const cy = yFor(pt.rating);
      const stepDiff = i > 0 ? pt.rating - points[i - 1].rating : null;

      tooltip.replaceChildren();

      const nameDiv = document.createElement("div");
      nameDiv.className = "traj-tt-name";
      nameDiv.textContent = t.name || "Turnaj";
      tooltip.appendChild(nameDiv);

      const metaDiv = document.createElement("div");
      metaDiv.className = "traj-tt-meta tabular";
      const fmtSpan = document.createElement("span");
      fmtSpan.className = `traj-tt-fmt fmt-text-${t.format || "KP"}`;
      fmtSpan.textContent = t.format || "";
      metaDiv.appendChild(fmtSpan);
      if (t.date) {
        metaDiv.appendChild(document.createTextNode(`, ${t.date}`));
      }
      if (t.rank != null) {
        metaDiv.appendChild(document.createTextNode(`, #${t.rank}`));
      }
      tooltip.appendChild(metaDiv);

      const valsDiv = document.createElement("div");
      valsDiv.className = "traj-tt-vals tabular";

      const ratingWrap = document.createElement("span");
      ratingWrap.className = "traj-tt-rating";
      ratingWrap.textContent = `OVR ${pt.rating}`;
      if (stepDiff != null && stepDiff !== 0) {
        const diffSpan = document.createElement("span");
        diffSpan.className = `traj-tt-step tone-${stepDiff > 0 ? "pos" : "neg"}`;
        diffSpan.textContent = ` (${stepDiff > 0 ? "+" : "−"}${Math.abs(stepDiff)})`;
        ratingWrap.appendChild(diffSpan);
      }
      valsDiv.appendChild(ratingWrap);

      const subParts = [];
      if (typeof t.avg_score === "number" && Number.isFinite(t.avg_score)) {
        subParts.push(`Průměr ${t.avg_score.toFixed(1)}`);
      }
      if (typeof t.z_score === "number" && Number.isFinite(t.z_score)) {
        subParts.push(`${formatSigned(t.z_score, 2)}σ`);
      }
      if (typeof t.consistency === "number" && Number.isFinite(t.consistency)) {
        subParts.push(`Konz. ${t.consistency}`);
      }
      if (subParts.length > 0) {
        const subSpan = document.createElement("span");
        subSpan.className = "traj-tt-sub";
        subSpan.textContent = subParts.join(", ");
        valsDiv.appendChild(subSpan);
      }
      tooltip.appendChild(valsDiv);

      tooltip.classList.remove("hidden");

      const wrapW = wrap.clientWidth || W;
      const svgRect = svg.getBoundingClientRect();
      const wrapRect = wrap.getBoundingClientRect();
      const pxX = svgRect.left - wrapRect.left + (cx / W) * svgRect.width;
      const pxY = svgRect.top - wrapRect.top + (cy / H) * svgRect.height;

      const ttW = tooltip.offsetWidth || 195;
      const ttH = tooltip.offsetHeight || 68;
      const clampedLeft = Math.max(8, Math.min(wrapW - ttW - 8, pxX - ttW / 2));
      const placeBelow = pxY - ttH - 12 < 4;
      const topPos = placeBelow ? pxY + 14 : pxY - ttH - 12;

      tooltip.style.left = `${clampedLeft.toFixed(1)}px`;
      tooltip.style.top = `${topPos.toFixed(1)}px`;
    }

    function hideTooltip() {
      tooltip.classList.add("hidden");
    }

    // Peak subtle matte outer ring (drawn under dot, zero glow)
    const peakCx = xFor(peakIdx);
    const peakCy = yFor(peakPt.rating);
    svg.appendChild(
      svgEl("circle", {
        cx: peakCx.toFixed(1),
        cy: peakCy.toFixed(1),
        r: (dotRadius + 4).toFixed(1),
        fill: "none",
        stroke: FORMAT_CHART_COLORS[peakT.format] || "#23a3dd",
        "stroke-opacity": "0.55",
        "stroke-width": "1.25",
        class: "traj-peak-ring",
      })
    );

    // Data points + generous hit targets
    const dotsGroup = svgEl("g", { class: "traj-dots-group" });
    points.forEach((pt, i) => {
      const t = pt.t;
      const cx = xFor(i);
      const cy = yFor(pt.rating);
      const color = FORMAT_CHART_COLORS[t.format] || "#9AA3B0";

      const dot = svgEl("circle", {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: dotRadius.toFixed(1),
        fill: color,
        class: "traj-dot",
      });
      dotsGroup.appendChild(dot);

      const hit = svgEl("circle", {
        cx: cx.toFixed(1),
        cy: cy.toFixed(1),
        r: "14",
        fill: "transparent",
        class: "traj-hit",
        tabindex: "0",
        role: "button",
        "aria-label": `${t.name || "Turnaj"} (${t.date || ""}, ${t.format || ""}): OVR ${pt.rating}, průměr ${Number(t.avg_score || 0).toFixed(2)}`,
      });

      hit.addEventListener("mouseenter", () => showTooltipFor(i));
      hit.addEventListener("focus", () => showTooltipFor(i));
      hit.addEventListener("click", (e) => {
        e.stopPropagation();
        showTooltipFor(i);
      });
      hit.addEventListener("blur", hideTooltip);

      dotsGroup.appendChild(hit);
    });
    svg.appendChild(dotsGroup);

    wrap.addEventListener("mouseleave", hideTooltip);
    wrap.appendChild(svg);
    wrap.appendChild(tooltip);
    card.appendChild(wrap);
    card.appendChild(
      buildConsistencyFooterRow({
        label: "Vyrovnanost výsledků",
        score: debater.result_consistency,
        variance: debater.result_variance,
        subText: resultConsSub,
        titleText: resultConsTitle,
      })
    );
    return card;
  }

  /* ================= Head-to-Head Compare View (Phase D2) ================= */

  function buildMiniIdentityCard(debater, { slotLabel, onClear } = {}) {
    const renderer = window.FifaCardRenderer;
    const tier = renderer.getTierKey(debater.overall_rating || 0);
    const ibTier = renderer.getIbTier(debater);
    const starDisplay = renderer.getStarDisplay(debater);

    const box = document.createElement("div");
    box.className = "compare-id-card";

    const topRow = document.createElement("div");
    topRow.className = "compare-id-top";
    const slotTag = document.createElement("span");
    slotTag.className = "compare-slot-tag tabular";
    slotTag.textContent = slotLabel || "";
    topRow.appendChild(slotTag);

    if (onClear) {
      const changeBtn = document.createElement("button");
      changeBtn.type = "button";
      changeBtn.className = "btn-link compare-change-btn";
      changeBtn.textContent = "Změnit";
      changeBtn.addEventListener("click", onClear);
      topRow.appendChild(changeBtn);
    }
    box.appendChild(topRow);

    const mainRow = document.createElement("div");
    mainRow.className = "compare-id-main";

    const ovr = document.createElement("span");
    ovr.className = `row-ovr tier-${tier} ib-border-${ibTier}${debater.overall_rating >= 100 ? " ovr-triple" : ""}`;
    const rowStarsHtml = renderRowStars(starDisplay);
    if (rowStarsHtml) ovr.innerHTML = rowStarsHtml;
    const ovrVal = document.createElement("span");
    ovrVal.className = "row-ovr-val";
    ovrVal.textContent = String(debater.overall_rating);
    ovr.appendChild(ovrVal);
    mainRow.appendChild(ovr);

    const info = document.createElement("div");
    info.className = "compare-id-info";

    const nameBtn = document.createElement("button");
    nameBtn.type = "button";
    nameBtn.className = "compare-name-link";
    nameBtn.setAttribute("data-open-debater", debater.id);
    nameBtn.textContent = debater.display_name || "";
    info.appendChild(nameBtn);

    const pills = document.createElement("div");
    pills.className = "format-pills";
    for (const fmt of debater.formats || []) {
      const b = document.createElement("span");
      b.className = `fmt-badge fmt-${fmt}`;
      b.textContent = fmt;
      pills.appendChild(b);
    }
    if (typeof debater.total_ib === "number" && Number.isFinite(debater.total_ib)) {
      const ibP = document.createElement("span");
      ibP.className = `ib-pill ib-pill-${ibTier}`;
      ibP.textContent = `IB ${debater.total_ib.toFixed(1)}`;
      pills.appendChild(ibP);
    }
    info.appendChild(pills);

    mainRow.appendChild(info);
    box.appendChild(mainRow);
    return box;
  }

  function buildComparePickerSlot(debaterA) {
    const box = document.createElement("div");
    box.className = "compare-id-card compare-picker-card";

    const topRow = document.createElement("div");
    topRow.className = "compare-id-top";
    const slotTag = document.createElement("span");
    slotTag.className = "compare-slot-tag tabular";
    slotTag.textContent = "Debatér B";
    topRow.appendChild(slotTag);
    box.appendChild(topRow);

    const searchWrap = document.createElement("div");
    searchWrap.className = "compare-search-wrap";

    const input = document.createElement("input");
    input.type = "search";
    input.id = "compare-b-search";
    input.className = "form-input compare-search-input";
    input.placeholder = "Najdi debatéra pro porovnání...";
    input.autocomplete = "off";
    input.spellcheck = false;
    input.value = state.compareQuery || "";
    input.setAttribute("aria-label", "Najdi druhého debatéra k porovnání");
    searchWrap.appendChild(input);

    const resultsEl = document.createElement("div");
    resultsEl.className = "compare-search-results hidden";
    resultsEl.setAttribute("role", "listbox");
    searchWrap.appendChild(resultsEl);

    function renderMatches() {
      const norm = normalizeSearch(input.value);
      state.compareQuery = input.value;
      resultsEl.replaceChildren();
      if (!norm) {
        resultsEl.classList.add("hidden");
        return;
      }
      const tokens = norm.split(" ").filter(Boolean);
      const scored = [];
      for (const d of state.debaters) {
        if (d.id === debaterA.id) continue;
        if (!tokens.every((tok) => d._searchKey.includes(tok))) continue;
        let rank = 0;
        if (d._searchKey === norm) rank = 3;
        else if (d._searchKey.startsWith(norm)) rank = 2;
        else if (d._tokens.some((t) => t.startsWith(tokens[0]))) rank = 1;
        scored.push({ d, rank });
      }
      scored.sort((a, b) => (b.rank !== a.rank ? b.rank - a.rank : b.d.overall_rating - a.d.overall_rating));
      const shown = scored.slice(0, 8);
      resultsEl.classList.remove("hidden");

      if (shown.length === 0) {
        const empty = document.createElement("div");
        empty.className = "compare-search-empty";
        empty.textContent = `Žádný debatér neodpovídá hledání "${input.value.trim()}".`;
        resultsEl.appendChild(empty);
        return;
      }

      for (const { d } of shown) {
        const opt = document.createElement("button");
        opt.type = "button";
        opt.className = "compare-search-option";
        opt.setAttribute("role", "option");

        const nSpan = document.createElement("span");
        nSpan.className = "compare-opt-name";
        nSpan.textContent = d.display_name || "";

        const rSpan = document.createElement("span");
        rSpan.className = "compare-opt-ovr tabular";
        rSpan.textContent = String(d.overall_rating);

        opt.appendChild(nSpan);
        opt.appendChild(rSpan);
        opt.addEventListener("click", () => {
          state.compareQuery = "";
          openCompare(debaterA.id, d.id, true);
        });
        resultsEl.appendChild(opt);
      }
    }

    input.addEventListener("input", renderMatches);
    box.appendChild(searchWrap);

    // Quick-pick chips from Debater A's Synergies & Rivals
    const quickPicks = [];
    const seenIds = new Set([debaterA.id]);
    for (const s of debaterA.synergies || []) {
      if (s && s.id && !seenIds.has(s.id) && state.byId.has(s.id)) {
        seenIds.add(s.id);
        quickPicks.push({ id: s.id, name: s.display_name || s.id, kind: "Teammate", rounds: s.rounds });
      }
    }
    for (const r of debaterA.rivals || []) {
      if (r && r.id && !seenIds.has(r.id) && state.byId.has(r.id)) {
        seenIds.add(r.id);
        quickPicks.push({ id: r.id, name: r.display_name || r.id, kind: "Rival", rounds: r.rounds });
      }
    }

    if (quickPicks.length > 0) {
      const quickWrap = document.createElement("div");
      quickWrap.className = "compare-quick-picks";
      const lbl = document.createElement("div");
      lbl.className = "compare-quick-lbl";
      lbl.textContent = "Rychlý výběr ze spoluhráčů a soupeřů";
      quickWrap.appendChild(lbl);

      const chipRow = document.createElement("div");
      chipRow.className = "compare-chip-row";
      for (const qp of quickPicks.slice(0, 8)) {
        const chip = document.createElement("button");
        chip.type = "button";
        chip.className = "compare-quick-chip";
        const nm = document.createElement("span");
        nm.textContent = qp.name;
        const meta = document.createElement("span");
        meta.className = "compare-chip-meta tabular";
        meta.textContent = `${qp.kind === "Teammate" ? "Spoluhráč" : "Soupeř"} (${qp.rounds})`;
        chip.appendChild(nm);
        chip.appendChild(meta);
        const roleWord = qp.kind === "Teammate" ? "spoluhráč" : "soupeř";
        chip.title = `Porovnat s debatérem ${qp.name} (${roleWord}, ${qp.rounds} ${plural(qp.rounds, "společné kolo", "společná kola", "společných kol")})`;
        chip.addEventListener("click", () => {
          state.compareQuery = "";
          openCompare(debaterA.id, qp.id, true);
        });
        chipRow.appendChild(chip);
      }
      quickWrap.appendChild(chipRow);
      box.appendChild(quickWrap);
    }

    if (state.compareQuery) {
      renderMatches();
    }

    return box;
  }

  function buildCompareRatingsPanel(debaterA, debaterB) {
    const renderer = window.FifaCardRenderer;
    const totA = totalCareerStats(debaterA);
    const totB = totalCareerStats(debaterB);
    const frA = debaterA.format_ratings || {};
    const frB = debaterB.format_ratings || {};

    const card = document.createElement("div");
    card.className = "panel-card";

    const header = document.createElement("div");
    header.className = "panel-header";
    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Hodnocení a kariérní statistiky";
    header.appendChild(title);
    card.appendChild(header);

    const tableWrap = document.createElement("div");
    tableWrap.className = "telemetry-table-wrap";

    const table = document.createElement("table");
    table.className = "compare-table";

    const thead = document.createElement("thead");
    const hRow = document.createElement("tr");

    const thA = document.createElement("th");
    thA.className = "compare-col-a";
    thA.textContent = debaterA.display_name || "Debatér A";

    const thMid = document.createElement("th");
    thMid.className = "compare-col-mid";
    thMid.textContent = "Ukazatel";

    const thB = document.createElement("th");
    thB.className = "compare-col-b";
    thB.textContent = debaterB.display_name || "Debatér B";

    hRow.appendChild(thA);
    hRow.appendChild(thMid);
    hRow.appendChild(thB);
    thead.appendChild(hRow);
    table.appendChild(thead);

    const tbody = document.createElement("tbody");

    function numVal(v) {
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }

    const rowsSpec = [
      {
        label: "Celkové hodnocení (OVR)",
        valA: numVal(debaterA.overall_rating),
        valB: numVal(debaterB.overall_rating),
        textA: String(debaterA.overall_rating),
        textB: String(debaterB.overall_rating),
        isMajor: true,
      },
      {
        label: "KP",
        valA: numVal(frA.KP),
        valB: numVal(frB.KP),
        textA: renderer.formatStatValue(frA.KP),
        textB: renderer.formatStatValue(frB.KP),
      },
      {
        label: "WSDC",
        valA: numVal(frA.WSDC),
        valB: numVal(frB.WSDC),
        textA: renderer.formatStatValue(frA.WSDC),
        textB: renderer.formatStatValue(frB.WSDC),
      },
      {
        label: "BP",
        valA: numVal(frA.BP),
        valB: numVal(frB.BP),
        textA: renderer.formatStatValue(frA.BP),
        textB: renderer.formatStatValue(frB.BP),
      },
      {
        label: "Reply (RP)",
        valA: numVal(frA.RP),
        valB: numVal(frB.RP),
        textA: renderer.formatStatValue(frA.RP),
        textB: renderer.formatStatValue(frB.RP),
      },
      {
        label: "Vyrovnanost napříč tématy",
        valA: numVal(debaterA.topic_consistency),
        valB: numVal(debaterB.topic_consistency),
        textA: numVal(debaterA.topic_consistency) != null ? String(debaterA.topic_consistency) : "-",
        textB: numVal(debaterB.topic_consistency) != null ? String(debaterB.topic_consistency) : "-",
        titleA:
          numVal(debaterA.topic_consistency) != null && numVal(debaterA.topic_variance) != null
            ? `Rozptyl ±${debaterA.topic_variance.toFixed(2)}σ napříč ${debaterA.topic_consistency_topics || 0} kvalifikovanými okruhy`
            : "Vyžaduje alespoň 3 kvalifikované okruhy",
        titleB:
          numVal(debaterB.topic_consistency) != null && numVal(debaterB.topic_variance) != null
            ? `Rozptyl ±${debaterB.topic_variance.toFixed(2)}σ napříč ${debaterB.topic_consistency_topics || 0} kvalifikovanými okruhy`
            : "Vyžaduje alespoň 3 kvalifikované okruhy",
      },
      {
        label: "Vyrovnanost výsledků",
        valA: numVal(debaterA.result_consistency),
        valB: numVal(debaterB.result_consistency),
        textA: numVal(debaterA.result_consistency) != null ? String(debaterA.result_consistency) : "-",
        textB: numVal(debaterB.result_consistency) != null ? String(debaterB.result_consistency) : "-",
        titleA:
          numVal(debaterA.result_consistency) != null && numVal(debaterA.result_variance) != null
            ? `Rozptyl mezi koly ±${debaterA.result_variance.toFixed(2)}σ napříč ${debaterA.result_consistency_tournaments || 0} turnaji`
            : "Vyžaduje alespoň 2 vícedebatové turnaje",
        titleB:
          numVal(debaterB.result_consistency) != null && numVal(debaterB.result_variance) != null
            ? `Rozptyl mezi koly ±${debaterB.result_variance.toFixed(2)}σ napříč ${debaterB.result_consistency_tournaments || 0} turnaji`
            : "Vyžaduje alespoň 2 vícedebatové turnaje",
      },
      {
        label: "Turnaje",
        valA: totA.tournaments,
        valB: totB.tournaments,
        textA: String(totA.tournaments),
        textB: String(totB.tournaments),
      },
      {
        label: "Řeči",
        valA: totA.speeches,
        valB: totB.speeches,
        textA: String(totA.speeches),
        textB: String(totB.speeches),
      },
      {
        label: "Kariérní IB",
        valA: numVal(debaterA.total_ib),
        valB: numVal(debaterB.total_ib),
        textA: numVal(debaterA.total_ib) != null ? debaterA.total_ib.toFixed(1) : "-",
        textB: numVal(debaterB.total_ib) != null ? debaterB.total_ib.toFixed(1) : "-",
        ibTierA: renderer.getIbTier(debaterA),
        ibTierB: renderer.getIbTier(debaterB),
      },
    ];

    for (const r of rowsSpec) {
      const tr = document.createElement("tr");
      if (r.isMajor) tr.className = "compare-row-major";

      const aWins = r.valA != null && r.valB != null && r.valA > r.valB;
      const bWins = r.valA != null && r.valB != null && r.valB > r.valA;

      const tdA = document.createElement("td");
      tdA.className = `compare-col-a tabular${aWins ? " is-leader" : ""}${r.textA === "??" || r.textA === "-" ? " is-missing" : ""}`;
      if (r.titleA) tdA.title = r.titleA;
      tdA.textContent = r.textA;
      if (r.ibTierA && r.valA != null) {
        const tierSpan = document.createElement("span");
        tierSpan.className = `ib-pill ib-pill-${r.ibTierA} compare-ib-tag`;
        tierSpan.textContent = IB_TIER_LABELS[r.ibTierA] || r.ibTierA;
        tdA.appendChild(document.createTextNode(" "));
        tdA.appendChild(tierSpan);
      }

      const tdMid = document.createElement("td");
      tdMid.className = "compare-col-mid";
      tdMid.textContent = r.label;

      const tdB = document.createElement("td");
      tdB.className = `compare-col-b tabular${bWins ? " is-leader" : ""}${r.textB === "??" || r.textB === "-" ? " is-missing" : ""}`;
      if (r.titleB) tdB.title = r.titleB;
      if (r.ibTierB && r.valB != null) {
        const tierSpan = document.createElement("span");
        tierSpan.className = `ib-pill ib-pill-${r.ibTierB} compare-ib-tag`;
        tierSpan.textContent = IB_TIER_LABELS[r.ibTierB] || r.ibTierB;
        tdB.appendChild(tierSpan);
        tdB.appendChild(document.createTextNode(" "));
      }
      tdB.appendChild(document.createTextNode(r.textB));

      tr.appendChild(tdA);
      tr.appendChild(tdMid);
      tr.appendChild(tdB);
      tbody.appendChild(tr);
    }

    table.appendChild(tbody);
    tableWrap.appendChild(table);
    card.appendChild(tableWrap);
    return card;
  }

  function buildCompareTopicsPanel(debaterA, debaterB) {
    const tsA = debaterA.topic_stats || {};
    const tsB = debaterB.topic_stats || {};

    const shared = [];
    for (const topic of Object.keys(tsA)) {
      if (topic === "Other") continue;
      if (!Object.prototype.hasOwnProperty.call(tsB, topic)) continue;
      const a = tsA[topic];
      const b = tsB[topic];
      const qualA =
        (a.speeches_count || 0) >= SITE_CONFIG.minTopicSpeeches &&
        (a.effective_weight || 0) >= SITE_CONFIG.minTopicWeight;
      const qualB =
        (b.speeches_count || 0) >= SITE_CONFIG.minTopicSpeeches &&
        (b.effective_weight || 0) >= SITE_CONFIG.minTopicWeight;
      if (!qualA && !qualB) continue;
      shared.push({
        topic,
        a,
        b,
        bothQualified: qualA && qualB,
        net: (a.adjusted_delta || 0) - (b.adjusted_delta || 0),
      });
    }

    // Sort monotonically from Debater A's biggest margin (+net) down to Debater B's biggest margin (-net)
    shared.sort((x, y) => {
      if (y.net !== x.net) return y.net - x.net;
      return x.topic.localeCompare(y.topic);
    });

    const card = document.createElement("div");
    card.className = "panel-card";

    const header = document.createElement("div");
    header.className = "panel-header compare-topics-header";
    const title = document.createElement("h2");
    title.className = "panel-title";
    title.textContent = "Srovnání podle témat";
    header.appendChild(title);

    if (shared.length > 0) {
      const legend = document.createElement("div");
      legend.className = "compare-topic-legend";
      const legA = document.createElement("span");
      legA.className = "compare-legend-item";
      const swA = document.createElement("span");
      swA.className = "compare-swatch swatch-a";
      legA.appendChild(swA);
      legA.appendChild(document.createTextNode(debaterA.display_name || "A"));

      const legB = document.createElement("span");
      legB.className = "compare-legend-item";
      const swB = document.createElement("span");
      swB.className = "compare-swatch swatch-b";
      legB.appendChild(swB);
      legB.appendChild(document.createTextNode(debaterB.display_name || "B"));

      legend.appendChild(legA);
      legend.appendChild(legB);
      header.appendChild(legend);
    }
    card.appendChild(header);

    if (shared.length === 0) {
      const empty = document.createElement("p");
      empty.className = "suit-empty";
      empty.textContent = "Zatím žádná společná témata s dostatkem kol (vyžaduje alespoň 3 oštítkovaná kola ve stejném okruhu).";
      card.appendChild(empty);
      return card;
    }

    const maxAbsDiff = Math.max(
      0.35,
      ...shared.map((s) => Math.abs((s.a.adjusted_delta || 0) - (s.b.adjusted_delta || 0)))
    );

    const partsA = String(debaterA.display_name || "A").trim().split(/\s+/);
    const partsB = String(debaterB.display_name || "B").trim().split(/\s+/);
    const lastA = partsA[partsA.length - 1] || "A";
    const lastB = partsB[partsB.length - 1] || "B";
    const labelA = lastA.toLowerCase() === lastB.toLowerCase() ? partsA[0] || "A" : lastA;
    const labelB = lastA.toLowerCase() === lastB.toLowerCase() ? partsB[0] || "B" : lastB;

    const list = document.createElement("div");
    list.className = "compare-topic-list";

    for (const item of shared) {
      const adjA = item.a.adjusted_delta || 0;
      const adjB = item.b.adjusted_delta || 0;
      const nA = item.a.speeches_count || 0;
      const nB = item.b.speeches_count || 0;
      const net = adjA - adjB;
      const absNet = Math.abs(net);
      const widthPct = Math.min(50, (absNet / maxAbsDiff) * 48);

      const row = document.createElement("div");
      row.className = `compare-topic-row compare-topic-edge-row${item.bothQualified ? "" : " is-partial"}`;
      row.title = `${fullTopic(item.topic)}: ${debaterA.display_name || "A"} ${formatSigned(adjA, 2)}σ (n=${nA}) proti ${debaterB.display_name || "B"} ${formatSigned(adjB, 2)}σ (n=${nB})`;

      const lbl = document.createElement("div");
      lbl.className = "compare-topic-label";
      const fullSpan = document.createElement("span");
      fullSpan.className = "topic-full";
      fullSpan.textContent = fullTopic(item.topic);
      const shortSpan = document.createElement("span");
      shortSpan.className = "topic-short";
      shortSpan.textContent = shortTopic(item.topic);
      lbl.appendChild(fullSpan);
      lbl.appendChild(shortSpan);

      const track = document.createElement("div");
      track.className = "topic-bar-track compare-track";
      track.setAttribute("aria-hidden", "true");
      const center = document.createElement("div");
      center.className = "topic-bar-center";
      track.appendChild(center);

      if (absNet > 0.005) {
        const fill = document.createElement("div");
        // Left of center = Debater A edge (blue); Right of center = Debater B edge (orange)
        fill.className = `topic-bar-fill ${net > 0 ? "neg bar-a" : "pos bar-b"}`;
        fill.style.width = `${widthPct.toFixed(1)}%`;
        track.appendChild(fill);
      }

      const edgeVal = document.createElement("div");
      edgeVal.className = "compare-edge-val tabular";
      if (net > 0.005) {
        edgeVal.classList.add("edge-a");
        edgeVal.textContent = `${labelA} +${absNet.toFixed(2)}σ`;
      } else if (net < -0.005) {
        edgeVal.classList.add("edge-b");
        edgeVal.textContent = `${labelB} +${absNet.toFixed(2)}σ`;
      } else {
        edgeVal.classList.add("edge-even");
        edgeVal.textContent = "Vyrovnaně";
      }

      row.appendChild(lbl);
      row.appendChild(track);
      row.appendChild(edgeVal);
      list.appendChild(row);
    }

    card.appendChild(list);
    return card;
  }

  function indexDebaterRoomsByKey(debaterId) {
    const sp = state.speechesData;
    const map = new Map();
    if (!sp || !sp.by_debater) return map;
    const rows = sp.by_debater[debaterId] || [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 14) continue;
      // Skip non-tournament klubovky from Head-to-Head teammates/rivals shared rooms
      if (Boolean(row[14])) continue;
      const [
        mIdx,
        tIdx,
        date,
        fmt,
        roundLabel,
        side,
        res,
        resLabel,
        score,
        ,
        ,
        ,
        roomId,
        isReply,
      ] = row;
      if (roomId == null || String(roomId).trim() === "") continue;
      const key = `${tIdx}|${roomId}`;
      let entry = map.get(key);
      if (!entry) {
        entry = {
          mIdx: mIdx != null ? mIdx : null,
          tIdx,
          date: date || "",
          fmt: fmt || "",
          roundLabel: roundLabel || "",
          side: side ? String(side).trim() : "",
          res: typeof res === "number" && Number.isFinite(res) ? res : null,
          resLabel: resLabel || "",
          subScores: [],
          repScores: [],
          roomId: String(roomId),
        };
        map.set(key, entry);
      } else {
        if (entry.mIdx == null && mIdx != null) entry.mIdx = mIdx;
        if (!entry.side && side) entry.side = String(side).trim();
        if (entry.res == null && typeof res === "number" && Number.isFinite(res)) entry.res = res;
        if (!entry.resLabel && resLabel) entry.resLabel = resLabel;
      }
      if (typeof score === "number" && Number.isFinite(score)) {
        if (isReply) entry.repScores.push(score);
        else entry.subScores.push(score);
      }
    }
    return map;
  }

  function formatRoomScore(roomEntry) {
    if (!roomEntry) return "-";
    const subAvg = roomEntry.subScores.length
      ? roomEntry.subScores.reduce((a, b) => a + b, 0) / roomEntry.subScores.length
      : null;
    const repAvg = roomEntry.repScores.length
      ? roomEntry.repScores.reduce((a, b) => a + b, 0) / roomEntry.repScores.length
      : null;
    if (subAvg != null && repAvg != null) {
      return `${subAvg.toFixed(1)} / RP ${repAvg.toFixed(1)}`;
    }
    if (subAvg != null) return subAvg.toFixed(1);
    if (repAvg != null) return `RP ${repAvg.toFixed(1)}`;
    return "-";
  }

  function computeSharedRooms(idA, idB) {
    const sp = state.speechesData;
    const tags = state.motionTagsData || {};
    if (!sp) return { opponents: [], teammates: [], oppRecord: { a: 0, b: 0, d: 0 }, tmRecord: { w: 0, l: 0, d: 0 } };

    const roomsA = indexDebaterRoomsByKey(idA);
    const roomsB = indexDebaterRoomsByKey(idB);
    const tournaments = sp.tournaments || [];
    const motions = sp.motions || [];
    const untagged = sp.untagged_motions || {};

    const opponents = [];
    const teammates = [];
    const oppRecord = { a: 0, b: 0, d: 0 };
    const tmRecord = { w: 0, l: 0, d: 0 };

    for (const [key, rA] of roomsA.entries()) {
      const rB = roomsB.get(key);
      if (!rB) continue;

      const mIdx = rA.mIdx != null ? rA.mIdx : rB.mIdx;
      const hash = mIdx != null ? motions[mIdx] : null;
      const tag = hash ? tags[hash] : null;
      const untaggedPair = mIdx != null ? untagged[String(mIdx)] : null;
      const motionText =
        (tag && tag.motion_text) ||
        (Array.isArray(untaggedPair) ? untaggedPair[0] : "") ||
        "";

      const sideA = rA.side ? rA.side.toLowerCase() : "";
      const sideB = rB.side ? rB.side.toLowerCase() : "";
      const fmt = rA.fmt || rB.fmt || "";

      const sharedItem = {
        date: rA.date || rB.date || "",
        tournamentName: tournaments[rA.tIdx] || "Neznámý turnaj",
        fmt,
        roundLabel: rA.roundLabel || rB.roundLabel || "",
        motionText,
        sideA: rA.side,
        sideB: rB.side,
        resA: rA.res,
        resB: rB.res,
        resLabelA: rA.resLabel,
        resLabelB: rB.resLabel,
        scoreA: formatRoomScore(rA),
        scoreB: formatRoomScore(rB),
        outcome: "unscored",
      };

      if (sideA && sideB && sideA === sideB) {
        const teamRes = rA.res != null ? rA.res : rB.res;
        if (teamRes != null) {
          if (fmt.toUpperCase() === "BP") {
            if (teamRes >= 0.5) {
              tmRecord.w += 1;
              sharedItem.outcome = "win";
            } else {
              tmRecord.l += 1;
              sharedItem.outcome = "loss";
            }
          } else if (teamRes >= 0.75) {
            tmRecord.w += 1;
            sharedItem.outcome = "win";
          } else if (teamRes <= 0.25) {
            tmRecord.l += 1;
            sharedItem.outcome = "loss";
          } else {
            tmRecord.d += 1;
            sharedItem.outcome = "draw";
          }
        }
        teammates.push(sharedItem);
      } else if (sideA && sideB && sideA !== sideB) {
        if (rA.res != null && rB.res != null) {
          if (rA.res > rB.res + 1e-6) {
            oppRecord.a += 1;
            sharedItem.outcome = "a";
          } else if (rA.res < rB.res - 1e-6) {
            oppRecord.b += 1;
            sharedItem.outcome = "b";
          } else {
            oppRecord.d += 1;
            sharedItem.outcome = "draw";
          }
        }
        opponents.push(sharedItem);
      }
    }

    const byDateDesc = (x, y) => {
      if (x.date !== y.date) return y.date.localeCompare(x.date);
      if (x.tournamentName !== y.tournamentName) {
        return x.tournamentName.localeCompare(y.tournamentName, "cs");
      }
      return y.roundLabel.localeCompare(x.roundLabel);
    };
    opponents.sort(byDateDesc);
    teammates.sort(byDateDesc);

    return { opponents, teammates, oppRecord, tmRecord };
  }

  function buildSharedRoomSubgroup({ title, summaryText, items, mode, debaterA, debaterB, defaultOpen = false }) {
    const group = document.createElement("div");
    group.className = `shared-room-group${defaultOpen && items.length > 0 ? " is-open" : ""}`;

    const toggle = document.createElement("button");
    toggle.type = "button";
    toggle.className = "shared-room-toggle";
    toggle.setAttribute("aria-expanded", String(defaultOpen && items.length > 0));
    toggle.disabled = items.length === 0;

    const left = document.createElement("div");
    left.className = "shared-room-toggle-left";
    const chev = document.createElement("span");
    chev.className = "topic-chevron";
    chev.setAttribute("aria-hidden", "true");
    chev.textContent = "▸";
    const titleSpan = document.createElement("span");
    titleSpan.className = "shared-room-group-title";
    titleSpan.textContent = title;
    left.appendChild(chev);
    left.appendChild(titleSpan);

    const summarySpan = document.createElement("span");
    summarySpan.className = "shared-room-summary tabular";
    summarySpan.textContent = summaryText;

    toggle.appendChild(left);
    toggle.appendChild(summarySpan);
    group.appendChild(toggle);

    if (items.length === 0) {
      return group;
    }

    const drawer = document.createElement("div");
    drawer.className = `shared-room-drawer${defaultOpen ? "" : " hidden"}`;

    const nameA = debaterA.display_name || "A";
    const nameB = debaterB.display_name || "B";
    const shortA = nameA.split(" ")[0];
    const shortB = nameB.split(" ")[0];

    for (const item of items) {
      const row = document.createElement("article");
      row.className = "motion-round-card shared-room-card";

      // Meta row: format, tournament, date, round
      const meta = document.createElement("div");
      meta.className = "motion-meta-row";
      if (item.fmt) {
        const fb = document.createElement("span");
        fb.className = `fmt-badge fmt-${item.fmt}`;
        fb.textContent = item.fmt;
        meta.appendChild(fb);
      }
      const tn = document.createElement("span");
      tn.className = "motion-meta-tourn";
      tn.textContent = item.tournamentName;
      meta.appendChild(tn);
      if (item.date) {
        const dt = document.createElement("span");
        dt.className = "motion-meta-sep tabular";
        dt.textContent = item.date;
        meta.appendChild(dt);
      }
      const rl = formatRoundLabel(item.roundLabel);
      if (rl) {
        const rSpan = document.createElement("span");
        rSpan.className = "motion-meta-sep tabular";
        rSpan.textContent = rl;
        meta.appendChild(rSpan);
      }
      row.appendChild(meta);

      // Motion text (safe textContent)
      if (item.motionText) {
        const mText = document.createElement("p");
        mText.className = "motion-text";
        mText.textContent = item.motionText;
        row.appendChild(mText);
      }

      // Outcome + Sides + Scores
      const detailStrip = document.createElement("div");
      detailStrip.className = "shared-room-details tabular";

      const pills = document.createElement("div");
      pills.className = "motion-pills-row";

      if (mode === "opponents") {
        const outPill = document.createElement("span");
        if (item.outcome === "a") {
          outPill.className = "motion-pill result-pill res-win";
          outPill.textContent = `Vyhrává ${shortA}`;
        } else if (item.outcome === "b") {
          outPill.className = "motion-pill result-pill res-loss";
          outPill.textContent = `Vyhrává ${shortB}`;
        } else if (item.outcome === "draw") {
          outPill.className = "motion-pill result-pill res-draw";
          outPill.textContent = "Remíza";
        } else {
          outPill.className = "motion-pill result-pill res-draw";
          outPill.textContent = "Nehodnoceno";
        }
        pills.appendChild(outPill);

        const lblA = formatResultLabel(item.resLabelA, null);
        const sA = document.createElement("span");
        sA.className = "motion-pill side-pill";
        sA.textContent = `${shortA}: ${formatSideLabel(item.sideA)}${lblA ? ` (${lblA})` : ""}`;
        pills.appendChild(sA);

        const lblB = formatResultLabel(item.resLabelB, null);
        const sB = document.createElement("span");
        sB.className = "motion-pill side-pill";
        sB.textContent = `${shortB}: ${formatSideLabel(item.sideB)}${lblB ? ` (${lblB})` : ""}`;
        pills.appendChild(sB);
      } else {
        const sidePill = document.createElement("span");
        sidePill.className = "motion-pill side-pill";
        sidePill.textContent = formatSideLabel(item.sideA);
        pills.appendChild(sidePill);

        const resText =
          formatResultLabel(item.resLabelA || item.resLabelB, null) ||
          (item.outcome === "win" ? "Výhra" : item.outcome === "loss" ? "Prohra" : item.outcome === "draw" ? "Remíza" : "");
        if (resText) {
          const resPill = document.createElement("span");
          const cls = item.outcome === "win" ? "res-win" : item.outcome === "loss" ? "res-loss" : "res-draw";
          resPill.className = `motion-pill result-pill ${cls}`;
          resPill.textContent = resText;
          pills.appendChild(resPill);
        }
      }

      const scoresEl = document.createElement("div");
      scoresEl.className = "shared-room-scores";
      const scA = document.createElement("span");
      scA.textContent = `${shortA} ${item.scoreA}`;
      const sep = document.createElement("span");
      sep.className = "shared-score-sep";
      sep.textContent = "/";
      const scB = document.createElement("span");
      scB.textContent = `${shortB} ${item.scoreB}`;
      scoresEl.appendChild(scA);
      scoresEl.appendChild(sep);
      scoresEl.appendChild(scB);

      detailStrip.appendChild(pills);
      detailStrip.appendChild(scoresEl);
      row.appendChild(detailStrip);

      drawer.appendChild(row);
    }

    toggle.addEventListener("click", () => {
      const open = group.classList.toggle("is-open");
      toggle.setAttribute("aria-expanded", String(open));
      drawer.classList.toggle("hidden", !open);
    });

    group.appendChild(drawer);
    return group;
  }

  function renderCompareScoreboard(scoreboardEl, debaterA, debaterB, sharedData) {
    if (!scoreboardEl) return;
    scoreboardEl.replaceChildren();

    const mainRow = document.createElement("div");
    mainRow.className = "scoreboard-main";

    const sideA = document.createElement("div");
    sideA.className = "scoreboard-side side-a";
    const nameA = document.createElement("span");
    nameA.className = "scoreboard-name";
    nameA.textContent = debaterA.display_name || "Debatér A";
    sideA.appendChild(nameA);

    const scoreBox = document.createElement("div");
    scoreBox.className = "scoreboard-score tabular";

    const sideB = document.createElement("div");
    sideB.className = "scoreboard-side side-b";
    const nameB = document.createElement("span");
    nameB.className = "scoreboard-name";
    nameB.textContent = debaterB.display_name || "Debatér B";
    sideB.appendChild(nameB);

    const subEl = document.createElement("div");
    subEl.className = "scoreboard-sub tabular";

    if (!sharedData) {
      const sA = document.createElement("span");
      sA.className = "scoreboard-num is-muted";
      sA.textContent = "-";
      const sep = document.createElement("span");
      sep.className = "scoreboard-sep";
      sep.textContent = ":";
      const sB = document.createElement("span");
      sB.className = "scoreboard-num is-muted";
      sB.textContent = "-";
      scoreBox.appendChild(sA);
      scoreBox.appendChild(sep);
      scoreBox.appendChild(sB);
      subEl.textContent =
        state.motionDetailsStatus === "error"
          ? "Vzájemná bilance není k dispozici"
          : "Načítám vzájemnou bilanci...";
    } else {
      const { opponents, teammates, oppRecord, tmRecord } = sharedData;
      const aLeads = oppRecord.a > oppRecord.b;
      const bLeads = oppRecord.b > oppRecord.a;

      const sA = document.createElement("span");
      sA.className = `scoreboard-num${aLeads ? " is-winner" : bLeads ? " is-trailing" : ""}`;
      sA.textContent = String(oppRecord.a);

      const sep = document.createElement("span");
      sep.className = "scoreboard-sep";
      sep.textContent = "-";

      const sB = document.createElement("span");
      sB.className = `scoreboard-num${bLeads ? " is-winner" : aLeads ? " is-trailing" : ""}`;
      sB.textContent = String(oppRecord.b);

      scoreBox.appendChild(sA);
      scoreBox.appendChild(sep);
      scoreBox.appendChild(sB);

      const subParts = [];
      if (opponents.length > 0) {
        subParts.push(`${opponents.length} ${plural(opponents.length, "vzájemná debata", "vzájemné debaty", "vzájemných debat")}`);
        if (oppRecord.d > 0) {
          subParts.push(`${oppRecord.d} ${plural(oppRecord.d, "remíza", "remízy", "remíz")}`);
        }
      } else {
        subParts.push("Zatím bez vzájemných debat proti sobě");
      }
      if (teammates.length > 0) {
        const tmRec =
          tmRecord.d > 0
            ? `${tmRecord.w}-${tmRecord.l}-${tmRecord.d}`
            : `${tmRecord.w}-${tmRecord.l}`;
        subParts.push(`${teammates.length} jako spoluhráči (${tmRec})`);
      }
      subEl.textContent = subParts.join(", ");
    }

    mainRow.appendChild(sideA);
    mainRow.appendChild(scoreBox);
    mainRow.appendChild(sideB);
    scoreboardEl.appendChild(mainRow);
    scoreboardEl.appendChild(subEl);
  }

  function populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl = null) {
    container.replaceChildren();

    if (state.motionDetailsStatus === "idle" || state.motionDetailsStatus === "loading") {
      renderCompareScoreboard(scoreboardEl, debaterA, debaterB, null);
      const loading = document.createElement("div");
      loading.className = "topic-drawer-state";
      loading.textContent = "Načítám společné debaty...";
      container.appendChild(loading);
      ensureMotionDetailsLoaded()
        .then(() => {
          if (
            state.compareA &&
            state.compareB &&
            state.compareA.id === debaterA.id &&
            state.compareB.id === debaterB.id
          ) {
            populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl);
          }
        })
        .catch(() => {
          if (
            state.compareA &&
            state.compareB &&
            state.compareA.id === debaterA.id &&
            state.compareB.id === debaterB.id
          ) {
            populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl);
          }
        });
      return;
    }

    if (state.motionDetailsStatus === "error") {
      renderCompareScoreboard(scoreboardEl, debaterA, debaterB, null);
      const errBox = document.createElement("div");
      errBox.className = "topic-drawer-state is-error";
      const errText = document.createElement("span");
      errText.textContent = `Společné debaty se nepodařilo načíst (${state.motionDetailsError || "chyba sítě"}).`;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-secondary topic-retry-btn";
      retryBtn.textContent = "Zkusit znovu";
      retryBtn.addEventListener("click", () => {
        populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl);
        ensureMotionDetailsLoaded()
          .then(() => populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl))
          .catch(() => populateCompareSharedRooms(container, debaterA, debaterB, scoreboardEl));
      });
      errBox.appendChild(errText);
      errBox.appendChild(retryBtn);
      container.appendChild(errBox);
      return;
    }

    const sharedData = computeSharedRooms(debaterA.id, debaterB.id);
    renderCompareScoreboard(scoreboardEl, debaterA, debaterB, sharedData);

    const { opponents, teammates, oppRecord, tmRecord } = sharedData;
    const shortA = (debaterA.display_name || "A").split(" ")[0];
    const shortB = (debaterB.display_name || "B").split(" ")[0];

    let oppSummary = "0 společných místností";
    if (opponents.length > 0) {
      const recStr =
        oppRecord.d > 0
          ? `${shortA} ${oppRecord.a}-${oppRecord.b}-${oppRecord.d} ${shortB}`
          : `${shortA} ${oppRecord.a}-${oppRecord.b} ${shortB}`;
      oppSummary = `${opponents.length} ${plural(opponents.length, "místnost", "místnosti", "místností")} (${recStr})`;
    }

    let tmSummary = "0 společných místností";
    if (teammates.length > 0) {
      const decided = tmRecord.w + tmRecord.l + tmRecord.d;
      const pct = decided > 0 ? Math.round(((tmRecord.w + 0.5 * tmRecord.d) / decided) * 100) : null;
      const recStr =
        tmRecord.d > 0
          ? `${tmRecord.w}-${tmRecord.l}-${tmRecord.d}`
          : `${tmRecord.w}-${tmRecord.l}`;
      tmSummary = `${teammates.length} ${plural(teammates.length, "místnost", "místnosti", "místností")} (${recStr}${pct != null ? `, ${pct} %` : ""})`;
    }

    container.appendChild(
      buildSharedRoomSubgroup({
        title: "Vzájemné zápasy (proti sobě)",
        summaryText: oppSummary,
        items: opponents,
        mode: "opponents",
        debaterA,
        debaterB,
        defaultOpen: opponents.length > 0,
      })
    );

    container.appendChild(
      buildSharedRoomSubgroup({
        title: "Jako spoluhráči",
        summaryText: tmSummary,
        items: teammates,
        mode: "teammates",
        debaterA,
        debaterB,
        defaultOpen: opponents.length === 0 && teammates.length > 0,
      })
    );
  }

  function renderCompareView() {
    if (!dom.compareMount || !state.compareA) return;
    const debaterA = state.compareA;
    const debaterB = state.compareB;

    if (dom.compareSwapBtn) {
      dom.compareSwapBtn.classList.toggle("hidden", !debaterB);
    }

    dom.compareMount.replaceChildren();

    const layout = document.createElement("div");
    layout.className = "compare-layout";

    // Top pairing bar
    const headerGrid = document.createElement("div");
    headerGrid.className = "compare-header-grid";
    headerGrid.appendChild(buildMiniIdentityCard(debaterA, { slotLabel: "Debatér A" }));

    if (debaterB) {
      headerGrid.appendChild(
        buildMiniIdentityCard(debaterB, {
          slotLabel: "Debatér B",
          onClear: () => openCompare(debaterA.id, null, true),
        })
      );
    } else {
      headerGrid.appendChild(buildComparePickerSlot(debaterA));
    }

    layout.appendChild(headerGrid);

    if (!debaterB) {
      const promptCard = document.createElement("div");
      promptCard.className = "panel-card compare-empty-prompt";
      promptCard.textContent = "Vyber nahoře druhého debatéra a porovnej jejich hodnocení, témata i společné debaty.";
      layout.appendChild(promptCard);
      dom.compareMount.appendChild(layout);
      const searchEl = document.getElementById("compare-b-search");
      if (searchEl) setTimeout(() => searchEl.focus(), 30);
      return;
    }

    // Soccer-style Head-to-Head Scoreboard at the top
    const scoreboardCard = document.createElement("div");
    scoreboardCard.className = "panel-card compare-scoreboard";
    scoreboardCard.setAttribute("aria-label", "Vzájemné skóre");
    layout.appendChild(scoreboardCard);

    // Ratings & Format Splits
    layout.appendChild(buildCompareRatingsPanel(debaterA, debaterB));

    // Shared Topics
    layout.appendChild(buildCompareTopicsPanel(debaterA, debaterB));

    // Direct Shared-Room History (lazy-loaded)
    const srCard = document.createElement("div");
    srCard.className = "panel-card";
    const srHeader = document.createElement("div");
    srHeader.className = "panel-header";
    const srTitle = document.createElement("h2");
    srTitle.className = "panel-title";
    srTitle.textContent = "Společné debaty";
    srHeader.appendChild(srTitle);
    srCard.appendChild(srHeader);

    const srBody = document.createElement("div");
    srBody.className = "shared-room-groups";
    srCard.appendChild(srBody);
    layout.appendChild(srCard);

    dom.compareMount.appendChild(layout);
    populateCompareSharedRooms(srBody, debaterA, debaterB, scoreboardCard);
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
          <h2 class="panel-title">Přehled podle formátů</h2>
        </div>
        <div class="telemetry-table-wrap">
          <table class="telemetry-table">
            <thead>
              <tr>
                <th>Formát</th>
                <th class="num">OVR</th>
                <th class="num">Průměr</th>
                <th class="num">Z</th>
                <th class="num">Turnaje</th>
                <th class="num">Řeči</th>
              </tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </div>
      </div>
    `;
  }

  function roundOrderKey(roundLabel) {
    const s = String(roundLabel || "").trim();
    const numMatch = s.match(/(\d+)/);
    if (/^r(?:ound)?\s*\d+/i.test(s) && numMatch) {
      return [0, parseInt(numMatch[1], 10), s];
    }
    if (/^debata:(\d+)/i.test(s) && numMatch) {
      return [1, parseInt(numMatch[1], 10), s];
    }
    const low = s.toLowerCase();
    if (low.includes("octo") || low === "of") return [2, 1, s];
    if (low.includes("quarter") || low === "qf") return [2, 2, s];
    if (low.includes("semi") || low === "sf") return [2, 3, s];
    if (low.includes("final") || low === "gf") return [2, 4, s];
    return [3, numMatch ? parseInt(numMatch[1], 10) : 9999, s];
  }

  function collectTournamentDebates(debaterId, tournamentObj) {
    const sp = state.speechesData;
    const tags = state.motionTagsData || {};
    if (!sp || !sp.by_debater) return [];

    const rows = sp.by_debater[debaterId] || [];
    const tournaments = sp.tournaments || [];
    const motions = sp.motions || [];
    const untagged = sp.untagged_motions || {};
    const targetName = tournamentObj.name || "";
    const targetDate = tournamentObj.date || "";
    const targetFmt = (tournamentObj.format || "").toUpperCase();

    const targetYearMatch = String(targetDate).match(/^(19\d{2}|20\d{2})/);
    const targetYear = targetYearMatch ? parseInt(targetYearMatch[1], 10) : null;

    const rawMatches = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 14) continue;
      if (Boolean(row[14])) continue;
      const tIdx = row[1];
      if ((tournaments[tIdx] || "") !== targetName) continue;
      const rFmt = String(row[3] || "").toUpperCase();
      if (targetFmt && rFmt && rFmt !== targetFmt) continue;
      // Weekend tournaments have Fri/Sat/Sun speech dates differing from the tournament start date;
      // match by year (within ±1 for year-boundary safety) instead of exact YYYY-MM-DD equality.
      const rDate = row[2] || "";
      if (targetYear != null && rDate) {
        const rYearMatch = String(rDate).match(/^(19\d{2}|20\d{2})/);
        if (rYearMatch && Math.abs(parseInt(rYearMatch[1], 10) - targetYear) > 1) {
          continue;
        }
      }
      rawMatches.push(row);
    }

    const collapsed = [];
    const wsdcBuckets = new Map();

    function makeDebateEntry(row) {
      const [
        mIdx,
        ,
        date,
        fmt,
        roundLabel,
        side,
        res,
        resLabel,
        score,
        ,
        ,
        ,
        roomId,
        isReply,
      ] = row;
      const hash = mIdx != null ? motions[mIdx] : null;
      const tag = hash ? tags[hash] : null;
      const untaggedPair = mIdx != null ? untagged[String(mIdx)] : null;
      const motionText =
        (tag && tag.motion_text) ||
        (Array.isArray(untaggedPair) ? untaggedPair[0] : "") ||
        "";
      const infoslide = String(
        (tag && tag.infoslide) || (Array.isArray(untaggedPair) ? untaggedPair[1] : "") || ""
      ).trim();

      return {
        mIdx,
        date: date || "",
        fmt: fmt || "",
        roundLabel: roundLabel || "",
        side: side || "",
        res: typeof res === "number" && Number.isFinite(res) ? res : null,
        resLabel: resLabel || "",
        score: typeof score === "number" && Number.isFinite(score) ? score : null,
        replyScore: null,
        hasReply: false,
        isReplyOnly: Boolean(isReply),
        roomId: roomId || null,
        motionText,
        infoslide,
        primaryTopic: (tag && tag.primary_topic) || null,
        secondaryTopic: (tag && tag.secondary_topic) || null,
      };
    }

    for (const row of rawMatches) {
      const entry = makeDebateEntry(row);
      const isReply = Boolean(row[13]);
      if (entry.fmt === "WSDC" && (entry.roundLabel || entry.roomId)) {
        const key = `${entry.roundLabel}|${entry.mIdx ?? ""}|${entry.roomId ?? ""}`;
        let bucket = wsdcBuckets.get(key);
        if (!bucket) {
          bucket = { subs: [], reps: [] };
          wsdcBuckets.set(key, bucket);
        }
        if (isReply) bucket.reps.push(entry);
        else bucket.subs.push(entry);
      } else {
        collapsed.push(entry);
      }
    }

    for (const bucket of wsdcBuckets.values()) {
      if (bucket.subs.length > 0 && bucket.reps.length > 0) {
        const sub = bucket.subs[0];
        const rep = bucket.reps[0];
        const subScores = bucket.subs.map((e) => e.score).filter((v) => v != null);
        const repScores = bucket.reps.map((e) => e.score).filter((v) => v != null);
        collapsed.push(
          Object.assign({}, sub, {
            score: subScores.length ? subScores.reduce((a, b) => a + b, 0) / subScores.length : null,
            replyScore: repScores.length ? repScores.reduce((a, b) => a + b, 0) / repScores.length : null,
            hasReply: true,
            isReplyOnly: false,
            side: sub.side || rep.side,
            res: sub.res != null ? sub.res : rep.res,
            resLabel: sub.resLabel || rep.resLabel,
            motionText: sub.motionText || rep.motionText,
            infoslide: sub.infoslide || rep.infoslide,
            primaryTopic: sub.primaryTopic || rep.primaryTopic,
            secondaryTopic: sub.secondaryTopic || rep.secondaryTopic,
          })
        );
      } else {
        for (const e of bucket.subs) collapsed.push(e);
        for (const e of bucket.reps) collapsed.push(e);
      }
    }

    collapsed.sort((a, b) => {
      const ka = roundOrderKey(a.roundLabel);
      const kb = roundOrderKey(b.roundLabel);
      if (ka[0] !== kb[0]) return ka[0] - kb[0];
      if (ka[1] !== kb[1]) return ka[1] - kb[1];
      return ka[2].localeCompare(kb[2]);
    });
    return collapsed;
  }

  function populateTournamentDrawer(drawer, debater, tournamentObj) {
    drawer.replaceChildren();

    if (!debater || String(debater.id || "").startsWith("demo-")) {
      const msg = document.createElement("div");
      msg.className = "topic-drawer-state";
      msg.textContent = "Rozpis jednotlivých debat není pro ukázkové profily k dispozici.";
      drawer.appendChild(msg);
      return;
    }

    if (state.motionDetailsStatus === "idle" || state.motionDetailsStatus === "loading") {
      const loading = document.createElement("div");
      loading.className = "topic-drawer-state";
      loading.textContent = "Načítám debaty z turnaje...";
      drawer.appendChild(loading);
      ensureMotionDetailsLoaded()
        .then(() => refreshOpenProfileDrawers(debater))
        .catch(() => refreshOpenProfileDrawers(debater));
      return;
    }

    if (state.motionDetailsStatus === "error") {
      const errBox = document.createElement("div");
      errBox.className = "topic-drawer-state is-error";
      const errText = document.createElement("span");
      errText.textContent = `Detaily debat se nepodařilo načíst (${state.motionDetailsError || "chyba sítě"}).`;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-secondary topic-retry-btn";
      retryBtn.textContent = "Zkusit znovu";
      retryBtn.addEventListener("click", () => {
        populateTournamentDrawer(drawer, debater, tournamentObj);
        ensureMotionDetailsLoaded()
          .then(() => refreshOpenProfileDrawers(debater))
          .catch(() => refreshOpenProfileDrawers(debater));
      });
      errBox.appendChild(errText);
      errBox.appendChild(retryBtn);
      drawer.appendChild(errBox);
      return;
    }

    const debates = collectTournamentDebates(debater.id, tournamentObj);
    if (debates.length === 0) {
      const empty = document.createElement("div");
      empty.className = "topic-drawer-state";
      empty.textContent = "Rozpis jednotlivých kol není pro tento turnaj k dispozici.";
      drawer.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "tourn-debate-list";

    for (const d of debates) {
      const card = document.createElement("article");
      card.className = "motion-round-card tourn-debate-card";

      // Top row: Round, Side, W/L result, + Reply, and Speaks score on right
      const topRow = document.createElement("div");
      topRow.className = "tourn-debate-top";

      const leftPills = document.createElement("div");
      leftPills.className = "motion-pills-row";

      const rLbl = formatRoundLabel(d.roundLabel);
      if (rLbl) {
        const roundPill = document.createElement("span");
        roundPill.className = "tourn-round-label tabular";
        roundPill.textContent = rLbl;
        leftPills.appendChild(roundPill);
      }

      const sideText = formatSideLabel(d.side);
      if (sideText) {
        const sidePill = document.createElement("span");
        sidePill.className = "motion-pill side-pill tabular";
        sidePill.textContent = sideText;
        leftPills.appendChild(sidePill);
      }

      const resText = formatResultLabel(d.resLabel, d.res);
      if (resText) {
        const resPill = document.createElement("span");
        let resClass = "res-draw";
        if (d.res != null) {
          if (d.res >= 0.66) resClass = "res-win";
          else if (d.res <= 0.34) resClass = "res-loss";
        } else if (/^W\b|^1st|^2nd|^Výhra|^1\. místo|^2\. místo/i.test(resText)) {
          resClass = "res-win";
        } else if (/^L\b|^3rd|^4th|^Prohra|^3\. místo|^4\. místo/i.test(resText)) {
          resClass = "res-loss";
        }
        resPill.className = `motion-pill result-pill ${resClass} tabular`;
        resPill.textContent = resText;
        leftPills.appendChild(resPill);
      }

      if (d.hasReply) {
        const repBadge = document.createElement("span");
        repBadge.className = "motion-reply-badge";
        repBadge.textContent = "+ Reply";
        leftPills.appendChild(repBadge);
      } else if (d.isReplyOnly) {
        const repBadge = document.createElement("span");
        repBadge.className = "motion-reply-badge";
        repBadge.textContent = "Reply";
        leftPills.appendChild(repBadge);
      }

      const scoreEl = document.createElement("span");
      scoreEl.className = "tourn-debate-score tabular";
      if (d.hasReply) {
        const sPart = d.score != null ? d.score.toFixed(1) : "-";
        const rPart = d.replyScore != null ? d.replyScore.toFixed(1) : "-";
        scoreEl.textContent = `${sPart} / RP ${rPart}`;
      } else if (d.isReplyOnly) {
        scoreEl.textContent = d.score != null ? `RP ${d.score.toFixed(1)}` : "-";
      } else {
        scoreEl.textContent = d.score != null ? `${d.score.toFixed(1)} b.` : "-";
      }

      topRow.appendChild(leftPills);
      topRow.appendChild(scoreEl);
      card.appendChild(topRow);

      // Motion text
      if (d.motionText) {
        const mEl = document.createElement("p");
        mEl.className = "motion-text";
        mEl.textContent = d.motionText;
        card.appendChild(mEl);
      } else {
        const mEl = document.createElement("p");
        mEl.className = "motion-text is-unlinked";
        mEl.textContent = "Teze pro toto kolo není propojená";
        card.appendChild(mEl);
      }

      // Optional collapsible infoslide
      if (d.infoslide) {
        const infoWrap = document.createElement("div");
        infoWrap.className = "infoslide-wrap";
        const infoBtn = document.createElement("button");
        infoBtn.type = "button";
        infoBtn.className = "infoslide-toggle";
        infoBtn.setAttribute("aria-expanded", "false");
        infoBtn.textContent = "Infoslide ▸";
        const infoBody = document.createElement("div");
        infoBody.className = "infoslide-body hidden";
        infoBody.textContent = d.infoslide;
        infoBtn.addEventListener("click", () => {
          const exp = infoBtn.getAttribute("aria-expanded") === "true";
          infoBtn.setAttribute("aria-expanded", String(!exp));
          infoBtn.textContent = exp ? "Infoslide ▸" : "Infoslide ▾";
          infoBody.classList.toggle("hidden", exp);
        });
        infoWrap.appendChild(infoBtn);
        infoWrap.appendChild(infoBody);
        card.appendChild(infoWrap);
      }

      // Topic tags row
      if (d.primaryTopic || d.secondaryTopic) {
        const tagsRow = document.createElement("div");
        tagsRow.className = "motion-card-tags";
        if (d.primaryTopic) {
          const pChip = document.createElement("span");
          pChip.className = "motion-topic-chip is-current";
          pChip.textContent = fullTopic(d.primaryTopic);
          pChip.title = "Hlavní téma";
          tagsRow.appendChild(pChip);
        }
        if (d.secondaryTopic) {
          const sChip = document.createElement("span");
          sChip.className = "motion-topic-chip is-secondary-tag";
          sChip.textContent = fullTopic(d.secondaryTopic);
          sChip.title = "Vedlejší téma";
          tagsRow.appendChild(sChip);
        }
        card.appendChild(tagsRow);
      }

      list.appendChild(card);
    }

    drawer.appendChild(list);
  }

  function collectDebaterKlubovky(debaterId) {
    const sp = state.speechesData;
    const tags = state.motionTagsData || {};
    if (!sp || !sp.by_debater) return [];

    const rows = sp.by_debater[debaterId] || [];
    const motions = sp.motions || [];
    const untagged = sp.untagged_motions || {};

    const items = [];
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 15 || !Boolean(row[14])) continue;
      const [
        mIdx,
        ,
        date,
        fmt,
        roundLabel,
        side,
        res,
        resLabel,
        score,
        ,
        ,
        ,
        roomId,
      ] = row;
      const hash = mIdx != null ? motions[mIdx] : null;
      const tag = hash ? tags[hash] : null;
      const untaggedPair = mIdx != null ? untagged[String(mIdx)] : null;
      const motionText =
        (tag && tag.motion_text) ||
        (Array.isArray(untaggedPair) ? untaggedPair[0] : "") ||
        "";
      const infoslide = String(
        (tag && tag.infoslide) || (Array.isArray(untaggedPair) ? untaggedPair[1] : "") || ""
      ).trim();
      const hasScore = typeof score === "number" && Number.isFinite(score);

      items.push({
        mIdx,
        date: date || "",
        fmt: fmt || "KP",
        roundLabel: roundLabel || "",
        side: side || "",
        res: typeof res === "number" && Number.isFinite(res) ? res : null,
        resLabel: resLabel || "",
        score: hasScore ? score : null,
        roomId: roomId || null,
        motionText,
        infoslide,
        primaryTopic: hasScore && tag && tag.primary_topic ? tag.primary_topic : null,
        secondaryTopic: hasScore && tag && tag.secondary_topic ? tag.secondary_topic : null,
      });
    }

    items.sort((a, b) => {
      if (a.date !== b.date) return b.date.localeCompare(a.date);
      return String(b.roundLabel || "").localeCompare(String(a.roundLabel || ""));
    });
    return items;
  }

  function populateKlubovkyDrawer(drawer, debater) {
    drawer.replaceChildren();

    if (!debater || String(debater.id || "").startsWith("demo-")) {
      const msg = document.createElement("div");
      msg.className = "topic-drawer-state";
      msg.textContent = "Klubové debaty nejsou pro ukázkové profily k dispozici.";
      drawer.appendChild(msg);
      return;
    }

    if (state.motionDetailsStatus === "idle" || state.motionDetailsStatus === "loading") {
      const loading = document.createElement("div");
      loading.className = "topic-drawer-state";
      loading.textContent = "Načítám klubové debaty...";
      drawer.appendChild(loading);
      ensureMotionDetailsLoaded()
        .then(() => refreshOpenProfileDrawers(debater))
        .catch(() => refreshOpenProfileDrawers(debater));
      return;
    }

    if (state.motionDetailsStatus === "error") {
      const errBox = document.createElement("div");
      errBox.className = "topic-drawer-state is-error";
      const errText = document.createElement("span");
      errText.textContent = `Detaily klubovek se nepodařilo načíst (${state.motionDetailsError || "chyba sítě"}).`;
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-secondary topic-retry-btn";
      retryBtn.textContent = "Zkusit znovu";
      retryBtn.addEventListener("click", () => {
        populateKlubovkyDrawer(drawer, debater);
        ensureMotionDetailsLoaded()
          .then(() => refreshOpenProfileDrawers(debater))
          .catch(() => refreshOpenProfileDrawers(debater));
      });
      errBox.appendChild(errText);
      errBox.appendChild(retryBtn);
      drawer.appendChild(errBox);
      return;
    }

    const debates = collectDebaterKlubovky(debater.id);
    if (debates.length === 0) {
      const empty = document.createElement("div");
      empty.className = "topic-drawer-state";
      empty.textContent = "Zatím bez zaznamenaných klubových debat.";
      drawer.appendChild(empty);
      return;
    }

    const list = document.createElement("div");
    list.className = "tourn-debate-list";

    for (const d of debates) {
      const card = document.createElement("article");
      card.className = "motion-round-card tourn-debate-card";

      const topRow = document.createElement("div");
      topRow.className = "tourn-debate-top";

      const leftPills = document.createElement("div");
      leftPills.className = "motion-pills-row";

      const kbTag = document.createElement("span");
      kbTag.className = "klubovka-tag";
      kbTag.textContent = "Klubovka";
      leftPills.appendChild(kbTag);

      if (d.date) {
        const dateEl = document.createElement("span");
        dateEl.className = "tourn-round-label tabular";
        dateEl.textContent = d.date;
        leftPills.appendChild(dateEl);
      }

      const sideText = formatSideLabel(d.side);
      if (sideText) {
        const sidePill = document.createElement("span");
        sidePill.className = "motion-pill side-pill tabular";
        sidePill.textContent = sideText;
        leftPills.appendChild(sidePill);
      }

      const resText = formatResultLabel(d.resLabel, d.res);
      if (resText) {
        const resPill = document.createElement("span");
        let resClass = "res-draw";
        if (d.res != null) {
          if (d.res >= 0.66) resClass = "res-win";
          else if (d.res <= 0.34) resClass = "res-loss";
        } else if (/^W\b|^Výhra/i.test(resText)) {
          resClass = "res-win";
        } else if (/^L\b|^Prohra/i.test(resText)) {
          resClass = "res-loss";
        }
        resPill.className = `motion-pill result-pill ${resClass} tabular`;
        resPill.textContent = resText;
        leftPills.appendChild(resPill);
      }

      const scoreEl = document.createElement("span");
      if (d.score != null) {
        scoreEl.className = "tourn-debate-score tabular";
        scoreEl.textContent = `${d.score.toFixed(1)} b.`;
      } else {
        scoreEl.className = "tourn-debate-score is-unscored tabular";
        scoreEl.textContent = "Bez bodů";
        scoreEl.title = "Nebodovaná klubovka — neovlivňuje témata ani hodnocení";
      }

      topRow.appendChild(leftPills);
      topRow.appendChild(scoreEl);
      card.appendChild(topRow);

      if (d.motionText) {
        const mEl = document.createElement("p");
        mEl.className = "motion-text";
        mEl.textContent = d.motionText;
        card.appendChild(mEl);
      } else {
        const mEl = document.createElement("p");
        mEl.className = "motion-text is-unlinked";
        mEl.textContent = "Teze pro tuto debatu není propojená";
        card.appendChild(mEl);
      }

      if (d.infoslide) {
        const infoWrap = document.createElement("div");
        infoWrap.className = "infoslide-wrap";
        const infoBtn = document.createElement("button");
        infoBtn.type = "button";
        infoBtn.className = "infoslide-toggle";
        infoBtn.setAttribute("aria-expanded", "false");
        infoBtn.textContent = "Infoslide ▸";
        const infoBody = document.createElement("div");
        infoBody.className = "infoslide-body hidden";
        infoBody.textContent = d.infoslide;
        infoBtn.addEventListener("click", () => {
          const exp = infoBtn.getAttribute("aria-expanded") === "true";
          infoBtn.setAttribute("aria-expanded", String(!exp));
          infoBtn.textContent = exp ? "Infoslide ▸" : "Infoslide ▾";
          infoBody.classList.toggle("hidden", exp);
        });
        infoWrap.appendChild(infoBtn);
        infoWrap.appendChild(infoBody);
        card.appendChild(infoWrap);
      }

      if (d.primaryTopic || d.secondaryTopic) {
        const tagsRow = document.createElement("div");
        tagsRow.className = "motion-card-tags";
        if (d.primaryTopic) {
          const pChip = document.createElement("span");
          pChip.className = "motion-topic-chip is-current";
          pChip.textContent = fullTopic(d.primaryTopic);
          pChip.title = "Hlavní téma";
          tagsRow.appendChild(pChip);
        }
        if (d.secondaryTopic) {
          const sChip = document.createElement("span");
          sChip.className = "motion-topic-chip is-secondary-tag";
          sChip.textContent = fullTopic(d.secondaryTopic);
          sChip.title = "Vedlejší téma";
          tagsRow.appendChild(sChip);
        }
        card.appendChild(tagsRow);
      }

      list.appendChild(card);
    }

    drawer.appendChild(list);
  }

  function refreshOpenProfileDrawers(debater) {
    refreshOpenTopicDrawers(debater);
    if (!state.selectedDebater || !debater || state.selectedDebater.id !== debater.id) return;
    const openTourns = dom.profileMount.querySelectorAll(".history-accordion-item.is-open");
    for (const item of openTourns) {
      const drawer = item.querySelector(".history-drawer");
      if (!drawer) continue;
      if (item.getAttribute("data-klubovky") === "true") {
        populateKlubovkyDrawer(drawer, debater);
        continue;
      }
      const idx = parseInt(item.getAttribute("data-tourn-idx") || "-1", 10);
      const tObj = (debater.recent_tournaments || [])[idx];
      if (tObj) {
        populateTournamentDrawer(drawer, debater, tObj);
      }
    }
  }

  function buildTournamentHistorySection(debater) {
    const items = debater.recent_tournaments || [];
    const kbCount = Number(debater.klubovky_count || 0);
    const kbScoredCount = Number(debater.klubovky_scored_count || 0);

    const card = document.createElement("div");
    card.className = "panel-card history-panel";

    // Section-level collapsible header (collapsed by default so profile stays compact)
    const sectionBtn = document.createElement("button");
    sectionBtn.type = "button";
    sectionBtn.className = "panel-header-toggle";
    sectionBtn.setAttribute("aria-expanded", "false");
    sectionBtn.setAttribute("aria-controls", "tournament-history-body");

    const titleLeft = document.createElement("span");
    titleLeft.className = "panel-header-toggle-left";
    const secChev = document.createElement("span");
    secChev.className = "topic-chevron";
    secChev.setAttribute("aria-hidden", "true");
    secChev.textContent = "▸";
    const titleEl = document.createElement("h2");
    titleEl.className = "panel-title";
    titleEl.textContent = kbCount > 0 ? "Historie turnajů a klubovek" : "Historie turnajů";
    titleLeft.appendChild(secChev);
    titleLeft.appendChild(titleEl);

    const rightMeta = document.createElement("span");
    rightMeta.className = "history-toggle-meta tabular";
    const countSpan = document.createElement("span");
    const tournCountText = `${items.length} ${plural(items.length, "turnaj", "turnaje", "turnajů")}`;
    countSpan.textContent =
      kbCount > 0
        ? `${tournCountText} · ${kbCount} ${plural(kbCount, "klubovka", "klubovky", "klubovek")}`
        : tournCountText;
    const actionSpan = document.createElement("span");
    actionSpan.className = "history-toggle-action";
    actionSpan.textContent = "Zobrazit";
    rightMeta.appendChild(countSpan);
    if (items.length > 0 || kbCount > 0) {
      rightMeta.appendChild(document.createTextNode(" "));
      rightMeta.appendChild(actionSpan);
    }

    sectionBtn.appendChild(titleLeft);
    sectionBtn.appendChild(rightMeta);
    card.appendChild(sectionBtn);

    const bodyWrap = document.createElement("div");
    bodyWrap.id = "tournament-history-body";
    bodyWrap.className = "history-body-wrap hidden";

    if (items.length === 0 && kbCount === 0) {
      const empty = document.createElement("p");
      empty.className = "suit-empty";
      empty.textContent = "Zatím bez zaznamenaných turnajů.";
      bodyWrap.appendChild(empty);
    } else {
      const listEl = document.createElement("div");
      listEl.className = "history-list";

      if (kbCount > 0) {
        const kbAccItem = document.createElement("div");
        kbAccItem.className = "history-accordion-item";
        kbAccItem.setAttribute("data-klubovky", "true");

        const kbRowBtn = document.createElement("button");
        kbRowBtn.type = "button";
        kbRowBtn.className = "history-row history-row-btn";
        kbRowBtn.setAttribute("aria-expanded", "false");
        kbRowBtn.setAttribute("aria-controls", "klubovky-drawer");

        const kbInfoCol = document.createElement("div");
        kbInfoCol.className = "history-info-col";

        const kbNameRow = document.createElement("div");
        kbNameRow.className = "history-name-row";
        const kbChev = document.createElement("span");
        kbChev.className = "topic-chevron";
        kbChev.setAttribute("aria-hidden", "true");
        kbChev.textContent = "▸";
        const kbBadge = document.createElement("span");
        kbBadge.className = "klubovka-tag";
        kbBadge.textContent = "Klubovka";
        const kbNameEl = document.createElement("span");
        kbNameEl.className = "history-name";
        kbNameEl.textContent = "Klubové debaty";
        kbNameRow.appendChild(kbChev);
        kbNameRow.appendChild(kbBadge);
        kbNameRow.appendChild(kbNameEl);

        const kbMetaRow = document.createElement("div");
        kbMetaRow.className = "history-meta";
        const kbFmtBadge = document.createElement("span");
        kbFmtBadge.className = "fmt-badge fmt-KP";
        kbFmtBadge.textContent = "KP";
        kbMetaRow.appendChild(kbFmtBadge);

        const kbSummarySpan = document.createElement("span");
        const unscoredCnt = Math.max(0, kbCount - kbScoredCount);
        const detailParts = [`${kbCount} ${plural(kbCount, "řeč", "řeči", "řečí")}`];
        if (kbScoredCount > 0 && unscoredCnt > 0) {
          detailParts.push(`${kbScoredCount} bodovaných, ${unscoredCnt} bez bodů`);
        } else if (kbScoredCount === 0) {
          detailParts.push("bez bodů");
        }
        kbSummarySpan.textContent = detailParts.join(" · ");
        kbMetaRow.appendChild(kbSummarySpan);

        kbInfoCol.appendChild(kbNameRow);
        kbInfoCol.appendChild(kbMetaRow);

        function makeKbStat(valText, lblText, titleText = "") {
          const st = document.createElement("div");
          st.className = "history-stat";
          if (titleText) st.title = titleText;
          const v = document.createElement("span");
          v.className = `history-stat-val${valText === "-" ? " is-muted" : ""}`;
          v.textContent = valText;
          const l = document.createElement("span");
          l.className = "history-stat-lbl";
          l.textContent = lblText;
          st.appendChild(v);
          st.appendChild(l);
          return st;
        }

        kbRowBtn.appendChild(kbInfoCol);
        kbRowBtn.appendChild(makeKbStat(String(kbCount), "Řeči", "Celkový počet klubových řečí"));
        kbRowBtn.appendChild(makeKbStat("-", "Konz.", "Klubovky se nepočítají do vyrovnanosti turnajů"));
        kbRowBtn.appendChild(makeKbStat("-", "Pořadí", "Klubovky nemají turnajové pořadí"));
        kbRowBtn.appendChild(makeKbStat("-", "OVR", "Klubovky neovlivňují OVR ani žebříček"));

        const kbDrawer = document.createElement("div");
        kbDrawer.id = "klubovky-drawer";
        kbDrawer.className = "history-drawer hidden";
        kbDrawer.setAttribute("role", "region");
        kbDrawer.setAttribute("aria-label", "Klubové debaty");

        kbRowBtn.addEventListener("click", () => {
          const isOpen = kbAccItem.classList.toggle("is-open");
          kbRowBtn.setAttribute("aria-expanded", String(isOpen));
          kbDrawer.classList.toggle("hidden", !isOpen);
          if (isOpen) {
            populateKlubovkyDrawer(kbDrawer, debater);
          }
        });

        kbAccItem.appendChild(kbRowBtn);
        kbAccItem.appendChild(kbDrawer);
        listEl.appendChild(kbAccItem);
      }

      items.forEach((t, idx) => {
        const accItem = document.createElement("div");
        accItem.className = "history-accordion-item";
        accItem.setAttribute("data-tourn-idx", String(idx));

        const rowBtn = document.createElement("button");
        rowBtn.type = "button";
        rowBtn.className = "history-row history-row-btn";
        rowBtn.setAttribute("aria-expanded", "false");
        rowBtn.setAttribute("aria-controls", `tourn-drawer-${idx}`);

        const infoCol = document.createElement("div");
        infoCol.className = "history-info-col";

        const nameRow = document.createElement("div");
        nameRow.className = "history-name-row";
        const rowChev = document.createElement("span");
        rowChev.className = "topic-chevron";
        rowChev.setAttribute("aria-hidden", "true");
        rowChev.textContent = "▸";
        const nameEl = document.createElement("span");
        nameEl.className = "history-name";
        nameEl.textContent = t.name || "";
        nameRow.appendChild(rowChev);
        nameRow.appendChild(nameEl);

        const metaRow = document.createElement("div");
        metaRow.className = "history-meta";
        const fmtBadge = document.createElement("span");
        fmtBadge.className = `fmt-badge fmt-${t.format || "KP"}`;
        fmtBadge.textContent = t.format || "";
        metaRow.appendChild(fmtBadge);

        if (t.date) {
          const dSpan = document.createElement("span");
          dSpan.textContent = t.date;
          metaRow.appendChild(dSpan);
        }

        const spSpan = document.createElement("span");
        const replyInfo =
          t.reply_speeches && t.reply_avg_score != null
            ? `, Reply ${Number(t.reply_avg_score).toFixed(2)} (${t.reply_speeches})`
            : "";
        spSpan.textContent = `${t.speeches} ${plural(t.speeches, "řeč", "řeči", "řečí")}${replyInfo}`;
        metaRow.appendChild(spSpan);

        infoCol.appendChild(nameRow);
        infoCol.appendChild(metaRow);

        function makeStat(valText, lblText, titleText = "") {
          const st = document.createElement("div");
          st.className = "history-stat";
          if (titleText) st.title = titleText;
          const v = document.createElement("span");
          v.className = `history-stat-val${valText === "-" ? " is-muted" : ""}`;
          v.textContent = valText;
          const l = document.createElement("span");
          l.className = "history-stat-lbl";
          l.textContent = lblText;
          st.appendChild(v);
          st.appendChild(l);
          return st;
        }

        const hasTournCons =
          typeof t.consistency === "number" && Number.isFinite(t.consistency);
        const tournConsTitle = hasTournCons
          ? `Vyrovnanost řečnických bodů na turnaji: ${t.consistency}${
              typeof t.within_std === "number" && Number.isFinite(t.within_std)
                ? ` (±${t.within_std.toFixed(2)}σ mezi koly)`
                : ""
            }`
          : "Vyžaduje alespoň 2 hodnocená kola na turnaji";

        rowBtn.appendChild(infoCol);
        rowBtn.appendChild(makeStat(Number(t.avg_score).toFixed(2), "Průměr"));
        rowBtn.appendChild(
          makeStat(hasTournCons ? String(t.consistency) : "-", "Konz.", tournConsTitle)
        );
        rowBtn.appendChild(makeStat(t.rank != null ? `#${t.rank}` : "-", "Pořadí"));
        rowBtn.appendChild(
          makeStat(
            typeof t.rating_after === "number" && Number.isFinite(t.rating_after)
              ? String(t.rating_after)
              : `${formatSigned(t.z_score, 2)}σ`,
            typeof t.rating_after === "number" && Number.isFinite(t.rating_after)
              ? "OVR"
              : "Z-skóre"
          )
        );

        const drawer = document.createElement("div");
        drawer.id = `tourn-drawer-${idx}`;
        drawer.className = "history-drawer hidden";
        drawer.setAttribute("role", "region");
        drawer.setAttribute("aria-label", `Debaty z turnaje ${t.name || ""}`);

        rowBtn.addEventListener("click", () => {
          const isOpen = accItem.classList.toggle("is-open");
          rowBtn.setAttribute("aria-expanded", String(isOpen));
          drawer.classList.toggle("hidden", !isOpen);
          if (isOpen) {
            populateTournamentDrawer(drawer, debater, t);
          }
        });

        accItem.appendChild(rowBtn);
        accItem.appendChild(drawer);
        listEl.appendChild(accItem);
      });

      bodyWrap.appendChild(listEl);
    }

    sectionBtn.addEventListener("click", () => {
      const open = card.classList.toggle("is-open");
      sectionBtn.setAttribute("aria-expanded", String(open));
      bodyWrap.classList.toggle("hidden", !open);
      actionSpan.textContent = open ? "Skrýt" : "Zobrazit";
    });

    card.appendChild(bodyWrap);
    return card;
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
            <div class="shield-stats-grid" aria-label="Hodnocení podle formátů">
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
    const klubovkyCount = Number(debater.klubovky_count || 0);
    const totalSpeechesAll = totals.speeches + klubovkyCount;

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
    const starPill = renderStarPill(starDisplay);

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
                <div class="kpi-lbl">Turnaje</div>
                <div class="kpi-val">${totals.tournaments}</div>
              </div>
              <div class="kpi-tile">
                <div class="kpi-lbl">Řeči</div>
                <div class="kpi-val">${totalSpeechesAll}</div>
                <div class="kpi-sub">z toho soutěžní: ${totals.speeches}</div>
              </div>
              <div class="kpi-tile">
                <div class="kpi-lbl">WSDC Reply</div>
                <div class="kpi-val">${totals.replies > 0 ? totals.replies : "-"}</div>
              </div>
            </div>
            ${positionsHtml}
          </div>

          ${renderFormatStats(debater)}
          <div id="profile-suits-mount"></div>
          <div id="profile-topics-mount"></div>
          <div id="profile-synergies-mount"></div>
          <div id="profile-trajectory-mount"></div>
          <div id="profile-history-mount"></div>
        </div>
      </div>
    `;

    if (dom.compareProfileBtn) {
      dom.compareProfileBtn.classList.toggle("hidden", String(debater.id || "").startsWith("demo-"));
    }

    const suitsMount = document.getElementById("profile-suits-mount");
    if (suitsMount) suitsMount.replaceWith(buildSuitsSection(debater));

    const topicsMount = document.getElementById("profile-topics-mount");
    if (topicsMount) topicsMount.replaceWith(buildTopicBreakdownSection(debater));

    const synergiesMount = document.getElementById("profile-synergies-mount");
    if (synergiesMount) {
      const srPanel = buildSynergiesRivalsSection(debater);
      if (srPanel) {
        synergiesMount.replaceWith(srPanel);
      } else {
        synergiesMount.remove();
      }
    }

    const trajectoryMount = document.getElementById("profile-trajectory-mount");
    if (trajectoryMount) {
      const trajPanel = buildCareerTrajectorySection(debater);
      if (trajPanel) {
        trajectoryMount.replaceWith(trajPanel);
      } else {
        trajectoryMount.remove();
      }
    }

    const historyMount = document.getElementById("profile-history-mount");
    if (historyMount) {
      historyMount.replaceWith(buildTournamentHistorySection(debater));
    }

    if (!String(debater.id || "").startsWith("demo-")) {
      ensureMotionDetailsLoaded()
        .then(() => refreshOpenProfileDrawers(debater))
        .catch(() => refreshOpenProfileDrawers(debater));
    }
  }

  function updateView() {
    const hasQuery = Boolean(normalizeSearch(state.query));
    dom.searchClear.classList.toggle("hidden", !state.query);

    if (state.compareA) {
      dom.discoveryView.classList.add("hidden");
      dom.searchResultsView.classList.add("hidden");
      dom.profileView.classList.add("hidden");
      if (dom.compareView) dom.compareView.classList.remove("hidden");
      renderCompareView();
      return;
    }

    if (dom.compareView) dom.compareView.classList.add("hidden");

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
          ? `Zobrazeno prvních ${shown.length} z ${matches.length} výsledků`
          : `${matches.length} ${plural(matches.length, "výsledek", "výsledky", "výsledků")}`;
      dom.searchResultsList.replaceChildren();
      if (shown.length > 0) {
        const frag = document.createDocumentFragment();
        for (const d of shown) {
          frag.appendChild(createDebaterRowElement(d, { showRankDelta: false }));
        }
        dom.searchResultsList.appendChild(frag);
      } else {
        const empty = document.createElement("div");
        empty.className = "empty-state-box";
        empty.appendChild(document.createTextNode('Žádný debatér neodpovídá hledání "'));
        const strong = document.createElement("strong");
        strong.textContent = state.query;
        empty.appendChild(strong);
        empty.appendChild(
          document.createTextNode('". Zkus zrušit filtr formátu nebo zkontrolovat překlepy.')
        );
        dom.searchResultsList.appendChild(empty);
      }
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
    state.compareA = null;
    state.compareB = null;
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

  function openCompare(idA, idB = null, pushHash = true) {
    const foundA = state.byId.get(idA) || null;
    if (!foundA) return;
    const foundB = idB && idB !== idA ? state.byId.get(idB) || null : null;
    state.selectedDebater = null;
    state.compareA = foundA;
    state.compareB = foundB;
    if (pushHash) {
      const targetHash = foundB
        ? `#compare=${encodeURIComponent(foundA.id)}&${encodeURIComponent(foundB.id)}`
        : `#compare=${encodeURIComponent(foundA.id)}`;
      if (window.location.hash !== targetHash) {
        window.location.hash = targetHash;
      }
    }
    updateView();
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function swapCompareDebaters() {
    if (!state.compareA || !state.compareB) return;
    openCompare(state.compareB.id, state.compareA.id, true);
  }

  function closeDebater(updateHash = true) {
    state.selectedDebater = null;
    state.compareA = null;
    state.compareB = null;
    state.compareQuery = "";
    if (updateHash && window.location.hash) {
      history.pushState("", document.title, window.location.pathname + window.location.search);
    }
    updateView();
  }

  function syncFromHash() {
    const hash = window.location.hash || "";
    const cmpMatch = hash.match(/^#compare=([^&]+)(?:&([^&]+))?/);
    if (cmpMatch) {
      const idA = decodeURIComponent(cmpMatch[1]);
      const idB = cmpMatch[2] ? decodeURIComponent(cmpMatch[2]) : null;
      const foundA = state.byId.get(idA) || null;
      if (foundA) {
        state.selectedDebater = null;
        state.compareA = foundA;
        state.compareB = idB && idB !== idA ? state.byId.get(idB) || null : null;
        updateView();
        return;
      }
    }
    const match = hash.match(/^#debater=([^&]+)/);
    if (match) {
      const id = decodeURIComponent(match[1]);
      const found = findDebaterById(id);
      if (found) {
        state.compareA = null;
        state.compareB = null;
        state.selectedDebater = found;
        updateView();
        return;
      }
    }
    state.selectedDebater = null;
    state.compareA = null;
    state.compareB = null;
    updateView();
  }

  // Modal helpers
  function isAnyModalOpen() {
    return (
      !dom.methodologyModal.classList.contains("hidden") ||
      !dom.downloadModal.classList.contains("hidden") ||
      (dom.missingTabModal && !dom.missingTabModal.classList.contains("hidden"))
    );
  }

  function openModal(el) {
    if (!el) return;
    el.classList.remove("hidden");
    document.body.style.overflow = "hidden";
  }

  function closeModal(el) {
    if (!el) return;
    el.classList.add("hidden");
    if (!isAnyModalOpen()) {
      document.body.style.overflow = "";
    }
  }

  function buildMissingTabSubmissionText() {
    const urlVal =
      (dom.missingTabUrl ? dom.missingTabUrl.value : "").trim() || "(sem vlož odkaz na Tabbycat)";
    const fmtVal = dom.missingTabFormat ? dom.missingTabFormat.value : "Auto / Neznámý";
    const notesVal = (dom.missingTabNotes ? dom.missingTabNotes.value : "").trim();
    const lines = [
      "Chybějící tab (Buzernat)",
      `Odkaz na Tabbycat: ${urlVal}`,
      `Formát: ${fmtVal}`,
    ];
    if (notesVal) lines.push(`Poznámka: ${notesVal}`);
    return lines.join("\n");
  }

  function updateMissingTabMailto() {
    if (!dom.missingTabMailtoBtn) return;
    dom.missingTabMailtoBtn.href = buildMailtoHref(
      SITE_CONFIG.submissionEmail,
      "Buzernat: Chybějící tab",
      buildMissingTabSubmissionText()
    );
  }

  let copyStatusTimer = null;

  function showCopyFeedback(text) {
    if (dom.missingTabCopyStatus) {
      dom.missingTabCopyStatus.textContent = text;
    }
    if (dom.missingTabCopyBtn) {
      dom.missingTabCopyBtn.textContent = text === "Zkopírováno" ? "Zkopírováno!" : text;
    }
    if (copyStatusTimer) clearTimeout(copyStatusTimer);
    copyStatusTimer = setTimeout(() => {
      if (dom.missingTabCopyStatus) dom.missingTabCopyStatus.textContent = "";
      if (dom.missingTabCopyBtn) dom.missingTabCopyBtn.textContent = "Zkopírovat údaje";
    }, 2400);
  }

  function copyMissingTabDetails() {
    const text = buildMissingTabSubmissionText();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(() => showCopyFeedback("Zkopírováno"))
        .catch(() => showCopyFeedback("Kopírování selhalo"));
      return;
    }
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    try {
      document.execCommand("copy");
      showCopyFeedback("Zkopírováno");
    } catch {
      showCopyFeedback("Kopírování selhalo");
    } finally {
      ta.remove();
    }
  }

  function openMissingTabModal() {
    if (!dom.missingTabModal) return;
    if (dom.missingTabCopyStatus) dom.missingTabCopyStatus.textContent = "";
    updateMissingTabMailto();
    openModal(dom.missingTabModal);
    if (dom.missingTabUrl) {
      setTimeout(() => dom.missingTabUrl.focus(), 40);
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
    dom.removalLink.href = buildMailtoHref(
      SITE_CONFIG.removalEmail,
      "Buzernat: Žádost o odstranění profilu"
    );
    updateMissingTabMailto();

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
      if (state.selectedDebater || state.compareA) {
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
        if (state.selectedDebater || state.compareA) {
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

    if (dom.portalAnalyticsBtn) {
      dom.portalAnalyticsBtn.addEventListener("click", () => {
        unlockImmediately(loadPinnedDebater());
        updateView();
      });
    }

    initFantasyGiftDrop();

    if (dom.openPortalBtn) {
      dom.openPortalBtn.addEventListener("click", openPortalLauncher);
    }

    if (dom.pinCardBtn) {
      dom.pinCardBtn.addEventListener("click", reopenGate);
    }

    if (dom.gateCancelBtn) {
      dom.gateCancelBtn.addEventListener("click", () => {
        unlockImmediately(state.revealedDebater || loadPinnedDebater());
        updateView();
      });
    }

    document.addEventListener("click", (e) => {
      const gateBtn = e.target.closest("[data-select-gate-debater]");
      if (gateBtn) {
        const chosen = findDebaterById(gateBtn.getAttribute("data-select-gate-debater"));
        if (chosen) {
          savePinnedDebater(chosen.id);
          startPackReveal(chosen);
        }
        return;
      }
      if (e.target.closest("#switch-player-btn")) {
        renderEmptyPinHero();
        const inlineInput = document.getElementById("inline-pin-input");
        if (inlineInput) inlineInput.focus();
        return;
      }
      if (e.target.closest("#unpin-player-btn")) {
        unpinPersonalCard();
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
      } else if (dom.missingTabModal && e.target === dom.missingTabModal) {
        closeModal(dom.missingTabModal);
      }
    });

    dom.backBtn.addEventListener("click", () => closeDebater(true));
    if (dom.compareProfileBtn) {
      dom.compareProfileBtn.addEventListener("click", () => {
        if (state.selectedDebater && !String(state.selectedDebater.id || "").startsWith("demo-")) {
          openCompare(state.selectedDebater.id, null, true);
        }
      });
    }
    if (dom.compareBackBtn) {
      dom.compareBackBtn.addEventListener("click", () => {
        if (state.compareA) {
          openDebater(state.compareA.id, true);
        } else {
          closeDebater(true);
        }
      });
    }
    if (dom.compareSwapBtn) {
      dom.compareSwapBtn.addEventListener("click", swapCompareDebaters);
    }
    dom.openMethodologyBtn.addEventListener("click", () => openModal(dom.methodologyModal));
    dom.footerMethodologyBtn.addEventListener("click", () => openModal(dom.methodologyModal));
    if (dom.openMissingTabBtn) {
      dom.openMissingTabBtn.addEventListener("click", openMissingTabModal);
    }
    if (dom.footerMissingTabBtn) {
      dom.footerMissingTabBtn.addEventListener("click", openMissingTabModal);
    }
    if (dom.missingTabUrl) {
      dom.missingTabUrl.addEventListener("input", updateMissingTabMailto);
    }
    if (dom.missingTabFormat) {
      dom.missingTabFormat.addEventListener("change", updateMissingTabMailto);
    }
    if (dom.missingTabNotes) {
      dom.missingTabNotes.addEventListener("input", updateMissingTabMailto);
    }
    if (dom.missingTabCopyBtn) {
      dom.missingTabCopyBtn.addEventListener("click", copyMissingTabDetails);
    }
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
        closeModal(dom.missingTabModal);
      } else if (
        e.key === "/" &&
        document.activeElement !== dom.searchInput &&
        document.activeElement !== dom.gateSearchInput &&
        !isAnyModalOpen() &&
        !(document.activeElement && /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement.tagName))
      ) {
        e.preventDefault();
        e.stopPropagation();
        window.requestAnimationFrame(() => {
          dom.searchInput.focus();
        });
      }
    });

    window.addEventListener("hashchange", syncFromHash);
  }

  async function init() {
    bindEvents();
    try {
      const resp = await fetch(SITE_CONFIG.dataUrl, { cache: "no-cache" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status} loading ${SITE_CONFIG.dataUrl}`);
      }
      const data = await resp.json();
      state.dataset = data;
      const genMs = data.generated_at ? Date.parse(data.generated_at) : Date.now();
      const refMs = Number.isFinite(genMs) ? genMs : Date.now();
      const refYear = new Date(refMs).getUTCFullYear();
      state.refYear = refYear;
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
        dom.datasetMeta.textContent = `${state.debaters.length} ${plural(state.debaters.length, "debatér", "debatéři", "debatérů")}, ${totalTournaments} ${plural(totalTournaments, "turnaj", "turnaje", "turnajů")}`;
      }

      updateDatasetUpdatedLabel(data.generated_at);
      updateFilterCounts();
      renderShowcaseSection();
      hideBanner();

      const hash = window.location.hash || "";
      const hasDeepHash = /^#(debater|compare)=([^&]+)/.test(hash);
      const isDirectAnalytics = hash === "#analytics";
      if (state.isShowcaseMode || hasDeepHash) {
        unlockImmediately(loadPinnedDebater());
        syncFromHash();
      } else if (isDirectAnalytics) {
        unlockImmediately(loadPinnedDebater());
        updateView();
      } else {
        // Root buzernat.cz: show two-tile ANALYTICS | FANTASY launcher
        document.body.classList.add("gate-locked");
        if (dom.onboardingGate) dom.onboardingGate.classList.add("hidden");
        if (dom.portalLauncher) dom.portalLauncher.classList.remove("hidden");
      }
    } catch (err) {
      if (dom.datasetMeta) {
        dom.datasetMeta.textContent = "Data nejsou k dispozici";
      }
      showBanner(
        `Nepodařilo se načíst ${SITE_CONFIG.dataUrl} (${err.message}). Pokud web otevíráš lokálně, spusť složku přes HTTP server.`,
        true
      );
    }
  }

  document.addEventListener("DOMContentLoaded", init);
})();
