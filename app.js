/* Debate Scout — Static client-side search, FIFA scouting profiles & Download Card flow */

(function () {
  "use strict";

  // TODO: Replace placeholder removalUrl / removalEmail with your real contact email or GitHub Issue URL.
  const SITE_CONFIG = {
    dataUrl: "./data/debaters.json",
    removalUrl: "mailto:PLACEHOLDER-privacy@example.com?subject=Karticky%20Profile%20Removal%20Request",
    sampleIds: ["krystof-olsa", "julie-domanska", "guy-wolf"],
    maxSearchResults: 40,
    leaderboardLimit: 12,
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
      _demoCaption: "White border (IB null / <25) · 0 stars · 1st speaker",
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
      overall_rating: 93,
      format_ratings: { KP: 94, WSDC: 92, BP: 90, RP: 91 },
      formats: ["KP", "WSDC", "BP"],
      wsdc_count: 4,
      eurosdc_count: 2,
      total_ib: 280.5,
      ib_tier: "ruby",
      positions_spoken: { A1: 30, N1: 28 },
      stats: { KP: { rating: 94, avg_score: 85.4, z_score: 2.1, tournaments: 14, speeches: 58 } },
      topic_stats: {},
      strong_suits: [],
      weak_suits: [],
      recent_tournaments: [],
      _demoCaption: "Glowing Ruby border (280.5 IB) · 4 golden stars (full crown) · 1st speaker",
    },
  ];

  const state = {
    dataset: null,
    debaters: [],
    byId: new Map(),
    demoById: new Map(SHOWCASE_MOCK_DEBATERS.map((d) => [d.id, d])),
    isShowcaseMode: new URLSearchParams(window.location.search).get("demo") === "showcase",
    activeFormat: "ALL",
    query: "",
    selectedDebater: null,
    uploadedImage: null,
    uploadedFilename: "",
  };

  // DOM References
  const dom = {
    datasetMeta: document.getElementById("dataset-meta"),
    brandHome: document.getElementById("brand-home"),
    searchInput: document.getElementById("search-input"),
    searchClear: document.getElementById("search-clear"),
    filterPills: Array.from(document.querySelectorAll(".filter-pill")),
    statusBanner: document.getElementById("status-banner"),
    discoveryView: document.getElementById("discovery-view"),
    showcaseMount: document.getElementById("showcase-mount"),
    sampleProfiles: document.getElementById("sample-profiles"),
    leaderboardTitle: document.getElementById("leaderboard-title"),
    leaderboardList: document.getElementById("leaderboard-list"),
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

  function renderSampleCardStars(starDisplay) {
    if (!starDisplay || starDisplay.kind === "none" || starDisplay.count <= 0) {
      return "";
    }
    const isGold = starDisplay.kind === "gold";
    sampleStarCounter += 1;
    const gradId = `sample-star-grad-${sampleStarCounter}`;
    const strokeColor = isGold ? "#5a2d02" : "#1e293b";
    const stops = isGold
      ? `<stop offset="0%" stop-color="#fffbe0"/><stop offset="40%" stop-color="#facc15"/><stop offset="82%" stop-color="#d97706"/><stop offset="100%" stop-color="#92400e"/>`
      : `<stop offset="0%" stop-color="#ffffff"/><stop offset="44%" stop-color="#dbe4f0"/><stop offset="82%" stop-color="#94a3b8"/><stop offset="100%" stop-color="#475569"/>`;

    const starSvg = (idx) => `
      <svg class="sample-star-icon" viewBox="0 0 36 36" aria-hidden="true">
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
    return `<span class="mini-shield-stars star-kind-${starDisplay.kind} ${countClass}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${icons}</span>`;
  }

  function renderSampleProfiles() {
    const picked = [];
    for (const id of SITE_CONFIG.sampleIds) {
      const found = state.byId.get(id);
      if (found) picked.push(found);
    }
    for (const d of state.debaters) {
      if (picked.length >= 3) break;
      if (!picked.includes(d)) picked.push(d);
    }

    dom.sampleProfiles.innerHTML = picked
      .map((d) => {
        const tier = window.FifaCardRenderer.getTierKey(d.overall_rating);
        const starDisplay = window.FifaCardRenderer.getStarDisplay(d);
        const starsHtml = renderSampleCardStars(starDisplay);
        const fr = d.format_ratings || {};
        const kp = window.FifaCardRenderer.formatStatValue(fr.KP);
        const ws = window.FifaCardRenderer.formatStatValue(fr.WSDC);
        const bp = window.FifaCardRenderer.formatStatValue(fr.BP);
        const rp = window.FifaCardRenderer.formatStatValue(fr.RP);
        const hintText =
          d.strong_suits && d.strong_suits.length > 0
            ? `Strongest: ${d.strong_suits.map(shortTopic).join(", ")}`
            : "Not enough tagged rounds yet";

        return `
          <button type="button" class="sample-card" data-open-debater="${escapeHtml(d.id)}" data-stars="${starDisplay.kind}:${starDisplay.count}">
            <div class="sample-card-top">
              <div class="mini-shield tier-${tier}">
                ${starsHtml}
                <span class="ovr-num">${d.overall_rating}</span>
                <span class="ovr-lbl">OVR</span>
              </div>
              <div class="sample-meta">
                <div class="sample-name">${escapeHtml(d.display_name)}</div>
                <div class="format-pills">${renderFormatPills(d.formats)}</div>
              </div>
            </div>
            <div class="sample-mini-stats">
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
            <div class="sample-hint">${escapeHtml(hintText)}</div>
          </button>
        `;
      })
      .join("");
  }

  function renderDebaterRow(d) {
    const tier = window.FifaCardRenderer.getTierKey(d.overall_rating);
    const totals = totalCareerStats(d);
    const speechLabel =
      totals.replies > 0
        ? `${totals.speeches} speeches · ${totals.replies} replies`
        : `${totals.speeches} speeches`;

    return `
      <button type="button" class="result-row" data-open-debater="${escapeHtml(d.id)}">
        <div class="result-left">
          <span class="row-ovr tier-${tier}">${d.overall_rating}</span>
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

  function renderLeaderboard() {
    const filtered = filterByFormat(state.debaters).slice(0, SITE_CONFIG.leaderboardLimit);
    dom.leaderboardTitle.textContent =
      state.activeFormat === "ALL" ? "Top rated" : `Top rated · ${state.activeFormat}`;
    dom.leaderboardList.innerHTML =
      filtered.length > 0
        ? filtered.map(renderDebaterRow).join("")
        : `<div class="empty-state-box">No profiles found for ${escapeHtml(state.activeFormat)}.</div>`;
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
    const role = renderer.getSpeakerRole(debater);
    const starDisplay = renderer.getStarDisplay(debater);
    const borderPaths = renderer.buildBorderPathsSvg(role);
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
    const borderSvgPaths = borderPaths
      .map(
        (d) =>
          `<path d="${d}" class="shield-border-halo" style="stroke:${ibStyle.halo}" />` +
          `<path d="${d}" class="shield-border-stroke" style="stroke:${ibStyle.stroke}" />` +
          `<path d="${d}" class="shield-border-highlight" style="stroke:${ibStyle.highlight}" />`
      )
      .join("");

    const starsSvg = renderer.buildStarsSvg(starDisplay, uid);
    const viewBox = renderer.SVG_VIEWBOX;

    const noStarsClass = starDisplay.count === 0 ? "no-stars" : "has-stars";

    return `
      <div class="fifa-shield-wrapper">
        <div class="fifa-shield tier-${tier} ib-tier-${ibTier} role-${role} ${noStarsClass}" data-speaker-role="${role}" data-ib-tier="${ibTier}" data-stars="${starDisplay.kind}:${starDisplay.count}">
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
          <svg class="shield-border-svg ib-glow-${ibTier}" viewBox="${viewBox}" aria-hidden="true">
            ${borderSvgPaths}
          </svg>
          ${starsSvg ? `<svg class="shield-stars-svg star-glow-${starDisplay.kind}" viewBox="${viewBox}" aria-hidden="true">${starsSvg}</svg>` : ""}
          <div class="shield-content">
            <div class="shield-upper">
              <div class="shield-ovr-block">
                <span class="shield-ovr-num">${debater.overall_rating}</span>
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

    document.addEventListener("click", (e) => {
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
      state.debaters = (data.debaters || []).map((d) => {
        const searchKey = normalizeSearch(d.display_name);
        return Object.assign({}, d, {
          _searchKey: searchKey,
          _tokens: searchKey.split(" ").filter(Boolean),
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
      renderSampleProfiles();
      hideBanner();
      syncFromHash();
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
