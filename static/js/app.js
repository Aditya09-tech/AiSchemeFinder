import {
  chatWithAI,
  getHealth,
  matchEligibility,
  searchSchemes,
} from "./api.js";
import { getChatStarters, getExamplePrompts, t } from "./i18n.js";

const STORAGE_KEYS = {
  theme: "yojanaai_theme",
  lang: "yojanaai_lang",
  docsPrefix: "yojanaai_docs_",
};

const INDIAN_STATES = [
  "All India",
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Delhi",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jammu & Kashmir",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Ladakh",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Puducherry",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
];

const CATEGORIES = [
  { id: "all", icon: "grid" },
  { id: "student", icon: "grad" },
  { id: "farmer", icon: "sprout" },
  { id: "business", icon: "briefcase" },
  { id: "women", icon: "heart" },
  { id: "senior_citizen", icon: "shield" },
  { id: "healthcare", icon: "pulse" },
  { id: "housing", icon: "home" },
  { id: "employment", icon: "tool" },
];

const state = {
  lang: localStorage.getItem(STORAGE_KEYS.lang) || "en",
  theme: localStorage.getItem(STORAGE_KEYS.theme) || "light",
  aiEnabled: false,
  selectedCategory: "all",
  selectedState: "All India",
  searchQuery: "",
  errorMessage: "",
  requestSeq: 0,
  cache: new Map(),
  viewMode: "catalog", // "catalog" | "search" | "match"
  displayedSchemes: [],
  activeSources: [],
  bannerTitle: "",
  bannerSubtitle: "",
  bannerMode: "gemini_live",
  agentInfo: "",
  activeDrawerScheme: null,
  wizard: {
    step: 1,
    category: "all",
    state: "All India",
    age: 22,
    residence: "rural",
    gender: "female",
    social_category: "General",
    annual_income_inr: 250000,
    occupation_detail: "",
  },
  chat: {
    isOpen: false,
    previousInteractionId: null,
    schemeContext: null,
    messages: [],
    isSending: false,
  },
};

/* ==========================================================================
   DOM References
   ========================================================================== */
const els = {
  healthStatusPill: document.getElementById("healthStatusPill"),
  languageSelect: document.getElementById("languageSelect"),
  themeToggleBtn: document.getElementById("themeToggleBtn"),

  searchForm: document.getElementById("searchForm"),
  searchInput: document.getElementById("searchInput"),
  clearSearchBtn: document.getElementById("clearSearchBtn"),
  searchSubmitBtn: document.getElementById("searchSubmitBtn"),
  exampleChipsContainer: document.getElementById("exampleChipsContainer"),

  categoryBentoGrid: null,
  resultsContextBanner: document.getElementById("resultsContextBanner"),
  resultsModeBadge: document.getElementById("resultsModeBadge"),
  resultsBannerTitle: document.getElementById("resultsBannerTitle"),
  resultsBannerSubtitle: document.getElementById("resultsBannerSubtitle"),
  resultsSourcesBar: document.getElementById("resultsSourcesBar"),
  resultsSourcesList: document.getElementById("resultsSourcesList"),
  resetResultsBtn: document.getElementById("resetResultsBtn"),

  catalogHeading: document.getElementById("catalogHeading"),
  catalogCountText: document.getElementById("catalogCountText"),
  schemesLoadingGrid: document.getElementById("schemesLoadingGrid"),
  schemesGrid: document.getElementById("schemesGrid"),
  emptyState: document.getElementById("emptyState"),
  emptyResetBtn: document.getElementById("emptyResetBtn"),
  emptyAskAiBtn: document.getElementById("emptyAskAiBtn"),

  openWizardNavBtn: document.getElementById("openWizardNavBtn"),
  openWizardHeroBtn: document.getElementById("openWizardHeroBtn"),
  openWizardBannerBtn: document.getElementById("openWizardBannerBtn"),
  wizardModalBackdrop: document.getElementById("wizardModalBackdrop"),
  closeWizardBtn: document.getElementById("closeWizardBtn"),
  wizardRoleGrid: document.getElementById("wizardRoleGrid"),
  wizState: document.getElementById("wizState"),
  wizAge: document.getElementById("wizAge"),
  wizResidenceGroup: document.getElementById("wizResidenceGroup"),
  wizGenderGroup: document.getElementById("wizGenderGroup"),
  wizSocialGroup: document.getElementById("wizSocialGroup"),
  wizIncome: document.getElementById("wizIncome"),
  wizIncomePresets: document.getElementById("wizIncomePresets"),
  wizOccupation: document.getElementById("wizOccupation"),
  wizOccupationSuggestions: document.getElementById("wizOccupationSuggestions"),
  wizardReviewCard: document.getElementById("wizardReviewCard"),
  wizardBackBtn: document.getElementById("wizardBackBtn"),
  wizardNextBtn: document.getElementById("wizardNextBtn"),
  wizardSubmitBtn: document.getElementById("wizardSubmitBtn"),

  detailDrawerBackdrop: document.getElementById("detailDrawerBackdrop"),
  closeDetailDrawerBtn: document.getElementById("closeDetailDrawerBtn"),
  drawerBadges: document.getElementById("drawerBadges"),
  drawerSchemeTitle: document.getElementById("drawerSchemeTitle"),
  drawerMinistry: document.getElementById("drawerMinistry"),
  drawerBody: document.getElementById("drawerBody"),
  drawerAskAiBtn: document.getElementById("drawerAskAiBtn"),
  drawerApplyLink: document.getElementById("drawerApplyLink"),

  chatFabBtn: document.getElementById("chatFabBtn"),
  chatDrawer: document.getElementById("chatDrawer"),
  closeChatBtn: document.getElementById("closeChatBtn"),
  newChatBtn: document.getElementById("newChatBtn"),
  chatContextBar: document.getElementById("chatContextBar"),
  chatContextName: document.getElementById("chatContextName"),
  clearChatContextBtn: document.getElementById("clearChatContextBtn"),
  chatMessages: document.getElementById("chatMessages"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  chatSendBtn: document.getElementById("chatSendBtn"),
};

/* ==========================================================================
   Utilities & Safe HTML Helpers
   ========================================================================== */
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function sanitizeUrl(url) {
  if (!url || typeof url !== "string") return "#";
  const trimmed = url.trim();
  if (trimmed.startsWith("https://") || trimmed.startsWith("http://")) {
    return trimmed;
  }
  return "#";
}

function formatInr(amount) {
  const num = Number(amount);
  if (!Number.isFinite(num)) return "0";
  return num.toLocaleString("en-IN");
}

function getCategoryIcon(iconName, size = 16) {
  const props = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (iconName) {
    case "grad":
      return `<svg ${props}><path d="M22 10v6M2 10l10-5 10 5-10 5z"/><path d="M6 12v5c3 3 9 3 12 0v-5"/></svg>`;
    case "sprout":
      return `<svg ${props}><path d="M7 20h10"/><path d="M10 20c5.5-2.5.8-6.4 3-10"/><path d="M9.5 9.4c1.1.8 1.8 2.2 2.3 3.7-2 .4-3.5.4-4.8-.3-1.2-.6-2.3-1.9-3-4.2 2.8-.5 4.4 0 5.5.8z"/><path d="M14.1 6a7 7 0 0 0-1.1 4c1.9-.1 3.3-.6 4.3-1.4 1-1 1.6-2.3 1.7-4.6-2.7.1-4 1-4.9 2z"/></svg>`;
    case "briefcase":
      return `<svg ${props}><rect x="2" y="7" width="20" height="14" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/></svg>`;
    case "heart":
      return `<svg ${props}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>`;
    case "shield":
      return `<svg ${props}><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg>`;
    case "pulse":
      return `<svg ${props}><path d="M22 12h-4l-3 9L9 3l-3 9H2"/></svg>`;
    case "home":
      return `<svg ${props}><path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>`;
    case "tool":
      return `<svg ${props}><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>`;
    default:
      return `<svg ${props}><rect x="3" y="3" width="7" height="7"/><rect x="14" y="3" width="7" height="7"/><rect x="14" y="14" width="7" height="7"/><rect x="3" y="14" width="7" height="7"/></svg>`;
  }
}

function getLevelBadgeClass(level) {
  if (level === "State") return "badge-level-state";
  if (level === "Joint") return "badge-level-joint";
  return "badge-level-central";
}

function getLevelLabel(level) {
  if (level === "State") return t(state.lang, "card.levelState");
  if (level === "Joint") return t(state.lang, "card.levelJoint");
  return t(state.lang, "card.levelCentral");
}

function getConfidenceMeta(conf) {
  if (conf === "High") {
    return { cls: "badge-confidence--high", label: t(state.lang, "card.confidenceHigh") };
  }
  if (conf === "Medium") {
    return { cls: "badge-confidence--medium", label: t(state.lang, "card.confidenceMedium") };
  }
  return { cls: "badge-confidence--check", label: t(state.lang, "card.confidenceCheck") };
}

function renderSourcePills(sources = []) {
  if (!Array.isArray(sources) || sources.length === 0) return "";
  return sources
    .map((src) => {
      const safeUrl = sanitizeUrl(src.url);
      const title = escapeHtml(src.title || src.url || "Official Source");
      return `<a class="source-pill" href="${escapeHtml(safeUrl)}" target="_blank" rel="noopener noreferrer">
        <span>${title}</span>
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
          <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/><polyline points="15 3 21 3 21 9"/><line x1="10" y1="14" x2="21" y2="3"/>
        </svg>
      </a>`;
    })
    .join("");
}

/* ==========================================================================
   Document Checklist LocalStorage Persistence
   ========================================================================== */
function getDocStorageKey(schemeId) {
  return `${STORAGE_KEYS.docsPrefix}${schemeId}`;
}

function loadCheckedDocs(schemeId) {
  try {
    const raw = localStorage.getItem(getDocStorageKey(schemeId));
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed) : new Set();
  } catch {
    return new Set();
  }
}

function saveCheckedDocs(schemeId, checkedSet) {
  try {
    localStorage.setItem(getDocStorageKey(schemeId), JSON.stringify([...checkedSet]));
  } catch {
    // Ignore storage quota errors
  }
}

/* ==========================================================================
   Theme & Internationalization
   ========================================================================== */
function applyTheme(theme) {
  state.theme = theme === "dark" ? "dark" : "light";
  document.documentElement.setAttribute("data-theme", state.theme);
  localStorage.setItem(STORAGE_KEYS.theme, state.theme);
}

function applyLanguage(lang) {
  state.lang = lang;
  localStorage.setItem(STORAGE_KEYS.lang, lang);
  document.documentElement.lang = lang;
  els.languageSelect.value = lang;

  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    el.textContent = t(lang, key);
  });

  document.querySelectorAll("[data-i18n-placeholder]").forEach((el) => {
    const key = el.getAttribute("data-i18n-placeholder");
    el.setAttribute("placeholder", t(lang, key));
  });

  renderHealthPill();
  renderExampleChips();
  renderCategoryBento();
  renderResultsBanner();
  renderSchemeCards();
  renderWizardRoles();
  if (state.wizard.step === 4) renderWizardReview();
  if (state.activeDrawerScheme) renderDetailDrawer(state.activeDrawerScheme);
  renderChatMessages();
}

/* ==========================================================================
   Health Check & Initialization
   ========================================================================== */
function renderHealthPill() {
  const pill = els.healthStatusPill;
  const labelEl = pill.querySelector(".status-label");
  pill.classList.remove("status-pill--loading", "status-pill--live", "status-pill--offline");

  if (state.aiEnabled) {
    pill.classList.add("status-pill--live");
    labelEl.textContent = t(state.lang, "status.liveAi");
  } else {
    pill.classList.add("status-pill--offline");
    labelEl.textContent = t(state.lang, "status.offline");
  }
}

async function fetchHealthStatus() {
  try {
    const data = await getHealth();
    state.aiEnabled = Boolean(data.ai_enabled);
    if (data.model) {
      els.healthStatusPill.title = `Model: ${data.model} · ${data.parallel_agents ?? 1} parallel search agents`;
    }
  } catch {
    state.aiEnabled = false;
  }
  renderHealthPill();
}

function populateStateSelects() {
  const optionsHtml = INDIAN_STATES.map(
    (st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`
  ).join("");
  els.wizState.innerHTML = optionsHtml;
  els.wizState.value = state.wizard.state;
}

/* ==========================================================================
   Hero Chips & Category Bento Pills
   ========================================================================== */
function renderExampleChips() {
  const prompts = getExamplePrompts(state.lang);
  els.exampleChipsContainer.innerHTML = prompts
    .map(
      (prompt) =>
        `<button type="button" class="prompt-chip" data-prompt="${escapeHtml(prompt)}">${escapeHtml(prompt)}</button>`
    )
    .join("");
}

function renderCategoryBento() {
  if (!els.categoryBentoGrid) return;
  els.categoryBentoGrid.innerHTML = CATEGORIES.map((cat) => {
    const isActive = state.selectedCategory === cat.id;
    const label = t(state.lang, `categories.${cat.id}`);
    return `
      <button
        type="button"
        role="tab"
        aria-selected="${isActive}"
        class="bento-pill ${isActive ? "active" : ""}"
        data-category="${cat.id}"
      >
        <span class="bento-pill-icon">${getCategoryIcon(cat.icon, 16)}</span>
        <span>${escapeHtml(label)}</span>
      </button>
    `;
  }).join("");
}

/* ==========================================================================
   Catalog Loading, Search, and Results Rendering
   ========================================================================== */
function setLoading(isLoading) {
  if (isLoading) {
    els.schemesLoadingGrid.classList.remove("hidden");
    els.schemesGrid.classList.add("hidden");
    els.emptyState.classList.add("hidden");
  } else {
    els.schemesLoadingGrid.classList.add("hidden");
    els.schemesGrid.classList.remove("hidden");
  }
}

function showError(message) {
  state.errorMessage = message;
  state.displayedSchemes = [];
  state.activeSources = [];
  state.agentInfo = "";
  renderResultsBanner();
  renderSchemeCards();
}

/** Every result set comes from live Gemini + Google Search agents on the server. */
async function runLiveSearch(query) {
  const trimmed = (query || "").trim();
  state.searchQuery = trimmed;
  els.clearSearchBtn.classList.toggle("hidden", !trimmed);

  const params = {
    query: trimmed,
    category: state.selectedCategory,
    state: state.selectedState,
    language: state.lang,
  };
  const cacheKey = JSON.stringify(params);
  const seq = ++state.requestSeq;

  state.errorMessage = "";
  setLoading(true);
  els.catalogCountText.textContent = t(state.lang, "search.liveSearching");
  els.searchSubmitBtn.disabled = true;
  els.searchSubmitBtn.querySelector("span").textContent = t(state.lang, "search.searching");

  try {
    let res = state.cache.get(cacheKey);
    if (!res) {
      res = await searchSchemes(params);
      if (res.schemes && res.schemes.length) state.cache.set(cacheKey, res);
    }
    if (seq !== state.requestSeq) return; // a newer search superseded this one

    state.viewMode = trimmed ? "search" : "catalog";
    state.displayedSchemes = res.schemes || [];
    state.bannerTitle = t(state.lang, "results.searchTitle");
    state.bannerSubtitle = res.query_interpretation || "";
    state.bannerMode = "gemini_live";
    state.activeSources = res.sources || [];
    state.agentInfo = res.agents_total
      ? t(state.lang, "results.agents", { ok: res.agents_succeeded, total: res.agents_total })
      : "";
    renderResultsBanner();
    renderSchemeCards();
  } catch (err) {
    if (seq !== state.requestSeq) return;
    console.error("Live search failed:", err);
    state.viewMode = trimmed ? "search" : "catalog";
    showError(err.message || t(state.lang, "empty.errorGeneric"));
  } finally {
    if (seq === state.requestSeq) {
      setLoading(false);
      els.searchSubmitBtn.disabled = false;
      els.searchSubmitBtn.querySelector("span").textContent = t(state.lang, "search.button");
    }
  }
}

function loadCatalogSchemes() {
  return runLiveSearch(state.searchQuery || "");
}

function runSearch(query) {
  return runLiveSearch(query);
}

function renderResultsBanner() {
  if (state.errorMessage) {
    els.resultsContextBanner.classList.add("hidden");
    return;
  }

  els.resultsContextBanner.classList.remove("hidden");
  els.resultsModeBadge.className = "mode-badge";
  els.resultsModeBadge.textContent = t(state.lang, "results.liveMode");

  els.resultsBannerTitle.textContent =
    state.viewMode === "match"
      ? t(state.lang, "results.matchTitle")
      : t(state.lang, "results.searchTitle");
  els.resultsBannerSubtitle.textContent = state.bannerSubtitle;

  if (state.activeSources.length > 0) {
    els.resultsSourcesBar.classList.remove("hidden");
    els.resultsSourcesList.innerHTML = renderSourcePills(state.activeSources);
  } else {
    els.resultsSourcesBar.classList.add("hidden");
    els.resultsSourcesList.innerHTML = "";
  }
}

function renderSchemeCards() {
  const count = state.displayedSchemes.length;
  els.catalogCountText.textContent = state.errorMessage
    ? ""
    : t(state.lang, "catalog.showingCount", { count });

  if (count === 0) {
    els.schemesGrid.innerHTML = "";
    const titleEl = els.emptyState.querySelector(".empty-title");
    const descEl = els.emptyState.querySelector(".empty-desc");
    if (state.errorMessage) {
      titleEl.textContent = t(state.lang, "empty.errorTitle");
      descEl.textContent = state.errorMessage;
      els.emptyResetBtn.textContent = t(state.lang, "empty.retryBtn");
    } else {
      titleEl.textContent = t(state.lang, "empty.title");
      descEl.textContent = t(state.lang, "empty.description");
      els.emptyResetBtn.textContent = t(state.lang, "empty.resetBtn");
    }
    els.emptyState.classList.remove("hidden");
    return;
  }

  els.emptyState.classList.add("hidden");

  els.schemesGrid.innerHTML = state.displayedSchemes
    .map((scheme, idx) => {
      const levelClass = getLevelBadgeClass(scheme.level);
      const levelLabel = getLevelLabel(scheme.level);
      const catKey = `categories.${scheme.category}`;
  const catTr = t(state.lang, catKey);
  const catLabel = catTr === catKey ? scheme.category : catTr;
      const urgentClass = scheme.is_urgent_deadline ? "badge-deadline--urgent" : "";
      const urgentDot = scheme.is_urgent_deadline ? '<span class="urgent-dot" aria-hidden="true"></span>' : "";

      let confidenceBadge = "";
      if (state.viewMode === "match" || scheme.why_you_qualify) {
        const conf = getConfidenceMeta(scheme.match_confidence);
        confidenceBadge = `<span class="badge badge-confidence ${conf.cls}">${escapeHtml(conf.label)}</span>`;
      }

      const qualifyHtml = scheme.why_you_qualify
        ? `<div class="qualify-box">
            <span class="qualify-box-label">${escapeHtml(t(state.lang, "card.whyQualify"))}</span>
            <span>${escapeHtml(scheme.why_you_qualify)}</span>
          </div>`
        : "";

      const benefits = Array.isArray(scheme.benefits) ? scheme.benefits.slice(0, 2) : [];
      const benefitsHtml = benefits
        .map(
          (b) => `<li>
            <svg class="benefit-check" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true">
              <polyline points="20 6 9 17 4 12"/>
            </svg>
            <span>${escapeHtml(b)}</span>
          </li>`
        )
        .join("");

      return `
        <article class="scheme-card" data-scheme-index="${idx}">
          <div class="card-badges">
            <span class="badge ${levelClass}">${escapeHtml(levelLabel)}</span>
            <span class="badge badge-category">${escapeHtml(catLabel)}</span>
            <span class="badge badge-deadline ${urgentClass}">${urgentDot}${escapeHtml(scheme.deadline_status || "Open Year-Round")}</span>
            ${confidenceBadge}
          </div>

          <h3 class="scheme-title">${escapeHtml(scheme.name)}</h3>
          <p class="scheme-ministry">${escapeHtml(scheme.ministry_or_state)}</p>

          ${qualifyHtml}

          <p class="scheme-summary">${escapeHtml(scheme.summary)}</p>

          <ul class="scheme-benefits">${benefitsHtml}</ul>

          <div class="card-footer">
            <button type="button" class="btn btn-outline btn-sm js-view-details" data-scheme-index="${idx}">
              ${escapeHtml(t(state.lang, "card.viewDetails"))}
            </button>
            <button type="button" class="btn btn-primary btn-sm js-ask-ai" data-scheme-index="${idx}">
              ${escapeHtml(t(state.lang, "card.askAi"))}
            </button>
          </div>
        </article>
      `;
    })
    .join("");
}

/* ==========================================================================
   Slide-Over Detail Drawer & Interactive Document Checklist
   ========================================================================== */
function openDetailDrawer(scheme) {
  state.activeDrawerScheme = scheme;
  renderDetailDrawer(scheme);
  els.detailDrawerBackdrop.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeDetailDrawer() {
  state.activeDrawerScheme = null;
  els.detailDrawerBackdrop.classList.add("hidden");
  if (els.wizardModalBackdrop.classList.contains("hidden")) {
    document.body.style.overflow = "";
  }
}

function renderDetailDrawer(scheme) {
  const levelClass = getLevelBadgeClass(scheme.level);
  const levelLabel = getLevelLabel(scheme.level);
  const catKey = `categories.${scheme.category}`;
  const catTr = t(state.lang, catKey);
  const catLabel = catTr === catKey ? scheme.category : catTr;
  const urgentClass = scheme.is_urgent_deadline ? "badge-deadline--urgent" : "";
  const urgentDot = scheme.is_urgent_deadline ? '<span class="urgent-dot" aria-hidden="true"></span>' : "";

  let confidenceHtml = "";
  if (state.viewMode === "match" || scheme.why_you_qualify) {
    const conf = getConfidenceMeta(scheme.match_confidence);
    confidenceHtml = `<span class="badge ${conf.cls}">${escapeHtml(conf.label)}</span>`;
  }

  els.drawerBadges.innerHTML = `
    <span class="badge ${levelClass}">${escapeHtml(levelLabel)}</span>
    <span class="badge badge-category">${escapeHtml(catLabel)}</span>
    <span class="badge badge-deadline ${urgentClass}">${urgentDot}${escapeHtml(scheme.deadline_status || "Open Year-Round")}</span>
    ${confidenceHtml}
  `;

  els.drawerSchemeTitle.textContent = scheme.name || "";
  els.drawerMinistry.textContent = scheme.ministry_or_state || "";
  els.drawerApplyLink.href = sanitizeUrl(scheme.official_url);

  const docs = Array.isArray(scheme.required_documents) ? scheme.required_documents : [];
  const checkedSet = loadCheckedDocs(scheme.id);
  const totalDocs = docs.length;
  const doneDocs = docs.filter((doc, i) => checkedSet.has(doc) || checkedSet.has(String(i))).length;
  const pct = totalDocs > 0 ? Math.round((doneDocs / totalDocs) * 100) : 0;

  const qualifySection = scheme.why_you_qualify
    ? `<div class="qualify-box">
        <span class="qualify-box-label">${escapeHtml(t(state.lang, "card.whyQualify"))}</span>
        <span>${escapeHtml(scheme.why_you_qualify)}</span>
      </div>`
    : "";

  const benefitsHtml = (scheme.benefits || []).map((b) => `<li>${escapeHtml(b)}</li>`).join("");
  const eligibilityHtml = (scheme.eligibility_criteria || []).map((c) => `<li>${escapeHtml(c)}</li>`).join("");

  const checklistHtml = docs
    .map((doc, idx) => {
      const isChecked = checkedSet.has(doc) || checkedSet.has(String(idx));
      return `
        <label class="checklist-item ${isChecked ? "checked" : ""}">
          <input type="checkbox" class="js-doc-checkbox" data-doc-label="${escapeHtml(doc)}" ${isChecked ? "checked" : ""} />
          <span>${escapeHtml(doc)}</span>
        </label>
      `;
    })
    .join("");

  const stepsHtml = (scheme.application_steps || [])
    .map(
      (stepText, idx) => `
      <li class="step-row">
        <span class="step-num-badge">${idx + 1}</span>
        <span>${escapeHtml(stepText)}</span>
      </li>
    `
    )
    .join("");

  const drawerSources = Array.isArray(scheme.sources) && scheme.sources.length > 0
    ? scheme.sources
    : state.activeSources;

  const sourcesSection =
    drawerSources && drawerSources.length > 0
      ? `<div>
          <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.sources"))}</h3>
          <div class="sources-list">${renderSourcePills(drawerSources)}</div>
        </div>`
      : "";

  els.drawerBody.innerHTML = `
    ${qualifySection}
    <div>
      <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.summary"))}</h3>
      <p class="drawer-summary">${escapeHtml(scheme.summary)}</p>
    </div>

    <div>
      <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.benefits"))}</h3>
      <ul class="drawer-list">${benefitsHtml}</ul>
    </div>

    <div>
      <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.eligibility"))}</h3>
      <ul class="drawer-list">${eligibilityHtml}</ul>
    </div>

    <div class="checklist-card">
      <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.documents"))}</h3>
      <div class="checklist-progress-meta">
        <span id="checklistProgressText">${escapeHtml(t(state.lang, "drawer.docsProgress", { done: doneDocs, total: totalDocs, pct }))}</span>
      </div>
      <div class="checklist-progress-bar">
        <div id="checklistProgressFill" class="checklist-progress-fill" style="width: ${pct}%"></div>
      </div>
      <div class="checklist-items" id="checklistItemsList">
        ${checklistHtml}
      </div>
    </div>

    <div>
      <h3 class="drawer-section-title">${escapeHtml(t(state.lang, "drawer.steps"))}</h3>
      <ol class="steps-timeline">${stepsHtml}</ol>
    </div>

    ${sourcesSection}
  `;
}

function handleChecklistToggle(checkboxEl) {
  const scheme = state.activeDrawerScheme;
  if (!scheme) return;

  const docs = Array.isArray(scheme.required_documents) ? scheme.required_documents : [];
  const checkedSet = new Set();

  els.drawerBody.querySelectorAll(".js-doc-checkbox").forEach((input) => {
    const labelEl = input.closest(".checklist-item");
    if (input.checked) {
      checkedSet.add(input.dataset.docLabel);
      labelEl?.classList.add("checked");
    } else {
      labelEl?.classList.remove("checked");
    }
  });

  saveCheckedDocs(scheme.id, checkedSet);

  const total = docs.length;
  const done = checkedSet.size;
  const pct = total > 0 ? Math.round((done / total) * 100) : 0;
  const progressText = document.getElementById("checklistProgressText");
  const progressFill = document.getElementById("checklistProgressFill");
  if (progressText) {
    progressText.textContent = t(state.lang, "drawer.docsProgress", { done, total, pct });
  }
  if (progressFill) {
    progressFill.style.width = `${pct}%`;
  }
}

/* ==========================================================================
   4-Step Eligibility Matcher Wizard
   ========================================================================== */
function openWizard() {
  state.wizard.step = 1;
  state.wizard.state = state.selectedState;
  els.wizState.value = state.wizard.state;
  renderWizardRoles();
  updateWizardStepUI();
  els.wizardModalBackdrop.classList.remove("hidden");
  document.body.style.overflow = "hidden";
}

function closeWizard() {
  els.wizardModalBackdrop.classList.add("hidden");
  if (els.detailDrawerBackdrop.classList.contains("hidden")) {
    document.body.style.overflow = "";
  }
}

function renderWizardRoles() {
  els.wizardRoleGrid.innerHTML = CATEGORIES.map((cat) => {
    const active = state.wizard.category === cat.id;
    const label = t(state.lang, `categories.${cat.id}`);
    return `
      <button type="button" class="role-card ${active ? "active" : ""}" data-wiz-category="${cat.id}">
        <span class="role-card-icon">${getCategoryIcon(cat.icon, 18)}</span>
        <span class="role-card-label">${escapeHtml(label)}</span>
      </button>
    `;
  }).join("");
}

function updateWizardStepUI() {
  const step = state.wizard.step;

  for (let i = 1; i <= 4; i++) {
    const stepPane = document.getElementById(`wizardStep${i}`);
    stepPane.classList.toggle("hidden", i !== step);

    const stepperItem = document.querySelector(`.stepper-item[data-step="${i}"]`);
    if (stepperItem) {
      stepperItem.classList.toggle("active", i === step);
      stepperItem.classList.toggle("done", i < step);
    }
  }

  els.wizardBackBtn.classList.toggle("hidden", step === 1);
  els.wizardNextBtn.classList.toggle("hidden", step === 4);
  els.wizardSubmitBtn.classList.toggle("hidden", step !== 4);

  if (step === 4) {
    renderWizardReview();
  }
}

function syncWizardInputsToState() {
  state.wizard.state = els.wizState.value || "All India";
  const parsedAge = parseInt(els.wizAge.value, 10);
  state.wizard.age = Number.isFinite(parsedAge) ? Math.max(0, Math.min(120, parsedAge)) : 22;
  const parsedIncome = parseInt(els.wizIncome.value, 10);
  state.wizard.annual_income_inr = Number.isFinite(parsedIncome) ? Math.max(0, parsedIncome) : 0;
  state.wizard.occupation_detail = (els.wizOccupation.value || "").trim();
}

function renderWizardReview() {
  syncWizardInputsToState();
  const w = state.wizard;
  const categoryLabel = t(state.lang, `categories.${w.category}`);
  const occDisplay = w.occupation_detail || "—";

  els.wizardReviewCard.innerHTML = `
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.step1Short"))}</span>
      <span class="review-val">${escapeHtml(categoryLabel)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.stateLabel"))}</span>
      <span class="review-val">${escapeHtml(w.state)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.ageLabel"))}</span>
      <span class="review-val">${escapeHtml(w.age)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.genderLabel"))}</span>
      <span class="review-val">${escapeHtml(w.gender)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.residenceLabel"))}</span>
      <span class="review-val">${escapeHtml(w.residence)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.socialLabel"))}</span>
      <span class="review-val">${escapeHtml(w.social_category)}</span>
    </div>
    <div class="review-item">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.incomeLabel"))}</span>
      <span class="review-val">₹${escapeHtml(formatInr(w.annual_income_inr))}</span>
    </div>
    <div class="review-item review-item--full">
      <span class="review-key">${escapeHtml(t(state.lang, "wizard.occupationLabel"))}</span>
      <span class="review-val">${escapeHtml(occDisplay)}</span>
    </div>
  `;
}

async function submitEligibilityWizard() {
  syncWizardInputsToState();
  const w = state.wizard;

  const profilePayload = {
    category: w.category,
    state: w.state,
    age: w.age,
    gender: w.gender,
    residence: w.residence,
    social_category: w.social_category,
    annual_income_inr: w.annual_income_inr,
    occupation_detail: w.occupation_detail || null,
    language: state.lang,
  };

  els.wizardSubmitBtn.disabled = true;
  els.wizardSubmitBtn.querySelector("span").textContent = t(state.lang, "wizard.matching");

  state.errorMessage = "";
  state.requestSeq += 1;
  try {
    const res = await matchEligibility(profilePayload);
    state.viewMode = "match";

    state.displayedSchemes = res.schemes || [];
    state.bannerMode = "gemini_live";
    state.activeSources = res.sources || [];
    state.agentInfo = res.agents_total
      ? t(state.lang, "results.agents", { ok: res.agents_succeeded, total: res.agents_total })
      : "";
    state.bannerSubtitle =
      res.query_interpretation ||
      t(state.lang, "results.matchSub", {
        category: t(state.lang, `categories.${w.category}`),
        state: w.state,
        age: w.age,
        income: formatInr(w.annual_income_inr),
      });

    closeWizard();
    renderCategoryBento();
    renderResultsBanner();
    renderSchemeCards();
    els.resultsContextBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } catch (err) {
    console.error("Eligibility match error:", err);
    closeWizard();
    state.viewMode = "match";
    showError(err.message || t(state.lang, "empty.errorGeneric"));
    els.resultsContextBanner.scrollIntoView({ behavior: "smooth", block: "nearest" });
  } finally {
    els.wizardSubmitBtn.disabled = false;
    els.wizardSubmitBtn.querySelector("span").textContent = t(state.lang, "wizard.submit");
  }
}

/* ==========================================================================
   Floating / Docked Gemini AI Chat Drawer
   ========================================================================== */
function openChatDrawer(schemeContext = null) {
  state.chat.isOpen = true;
  if (schemeContext) {
    state.chat.schemeContext = {
      id: schemeContext.id,
      name: schemeContext.name,
      ministry_or_state: schemeContext.ministry_or_state,
      level: schemeContext.level,
      category: schemeContext.category,
      summary: schemeContext.summary,
      benefits: schemeContext.benefits,
      eligibility_criteria: schemeContext.eligibility_criteria,
      required_documents: schemeContext.required_documents,
      application_steps: schemeContext.application_steps,
      official_url: schemeContext.official_url,
      deadline_status: schemeContext.deadline_status,
    };
  }
  updateChatContextBar();
  renderChatMessages();
  els.chatDrawer.classList.remove("hidden");
  els.chatFabBtn.classList.add("hidden");
  els.chatInput.focus();
}

function closeChatDrawer() {
  state.chat.isOpen = false;
  els.chatDrawer.classList.add("hidden");
  els.chatFabBtn.classList.remove("hidden");
}

function resetChatSession() {
  state.chat.previousInteractionId = null;
  state.chat.schemeContext = null;
  state.chat.messages = [];
  updateChatContextBar();
  renderChatMessages();
}

function updateChatContextBar() {
  if (state.chat.schemeContext && state.chat.schemeContext.name) {
    els.chatContextBar.classList.remove("hidden");
    els.chatContextName.textContent = state.chat.schemeContext.name;
  } else {
    els.chatContextBar.classList.add("hidden");
    els.chatContextName.textContent = "";
  }
}

function formatMessageText(text) {
  const escaped = escapeHtml(text || "");
  // Simple safe formatting for bold (**text**) and line breaks
  return escaped
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\n/g, "<br>");
}

function renderChatMessages() {
  const parts = [];

  // Always show localized welcome bubble at the top
  parts.push(`
    <div class="chat-msg chat-msg--assistant">
      <div>${escapeHtml(t(state.lang, "chat.welcome"))}</div>
    </div>
  `);

  if (state.chat.messages.length === 0) {
    const starters = state.chat.schemeContext
      ? [
          `Am I eligible for ${state.chat.schemeContext.name}?`,
          `What documents do I need for ${state.chat.schemeContext.name}?`,
          `How do I apply step-by-step?`,
        ]
      : getChatStarters(state.lang);

    parts.push(`
      <div class="chat-starters">
        ${starters
          .map(
            (q) =>
              `<button type="button" class="chat-starter-btn" data-starter="${escapeHtml(q)}">${escapeHtml(q)}</button>`
          )
          .join("")}
      </div>
    `);
  } else {
    for (const msg of state.chat.messages) {
      if (msg.role === "user") {
        parts.push(`<div class="chat-msg chat-msg--user">${formatMessageText(msg.text)}</div>`);
      } else {
        const sourcesHtml =
          msg.sources && msg.sources.length > 0
            ? `<div class="chat-msg-sources">${renderSourcePills(msg.sources)}</div>`
            : "";
        parts.push(`
          <div class="chat-msg chat-msg--assistant">
            <div>${formatMessageText(msg.text)}</div>
            ${sourcesHtml}
          </div>
        `);
      }
    }
  }

  if (state.chat.isSending) {
    parts.push(`
      <div class="chat-msg chat-msg--assistant chat-typing" aria-label="Thinking">
        <span></span><span></span><span></span>
      </div>
    `);
  }

  els.chatMessages.innerHTML = parts.join("");
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

async function sendChatMessage(messageText) {
  const trimmed = (messageText || "").trim();
  if (!trimmed || state.chat.isSending) return;

  state.chat.messages.push({ role: "user", text: trimmed });
  state.chat.isSending = true;
  els.chatInput.value = "";
  els.chatSendBtn.disabled = true;
  renderChatMessages();

  try {
    const res = await chatWithAI({
      message: trimmed,
      previous_interaction_id: state.chat.previousInteractionId,
      scheme_context: state.chat.schemeContext,
      language: state.lang,
    });

    if (res.interaction_id) {
      state.chat.previousInteractionId = res.interaction_id;
    }

    state.chat.messages.push({
      role: "assistant",
      text: res.reply || "",
      sources: res.sources || [],
    });
  } catch (err) {
    console.error("Chat error:", err);
    state.chat.messages.push({
      role: "assistant",
      text: `${t(state.lang, "chat.error")}\n\n${err.message || ""}`.trim(),
      sources: [],
    });
  } finally {
    state.chat.isSending = false;
    els.chatSendBtn.disabled = false;
    renderChatMessages();
    els.chatInput.focus();
  }
}

/* ==========================================================================
   Event Wiring
   ========================================================================== */
function bindPillGroup(container, onSelect) {
  container.addEventListener("click", (e) => {
    const btn = e.target.closest(".pill-radio");
    if (!btn) return;
    container.querySelectorAll(".pill-radio").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    onSelect(btn.dataset.value);
  });
}

function wireEvents() {
  els.themeToggleBtn.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  els.languageSelect.addEventListener("change", (e) => {
    applyLanguage(e.target.value);
  });

  // Search form & controls
  els.searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    runSearch(els.searchInput.value);
  });

  els.searchInput.addEventListener("input", () => {
    els.clearSearchBtn.classList.toggle("hidden", !els.searchInput.value.trim());
  });

  els.clearSearchBtn.addEventListener("click", () => {
    els.searchInput.value = "";
    els.clearSearchBtn.classList.add("hidden");
    state.searchQuery = "";
    loadCatalogSchemes();
  });

  els.exampleChipsContainer.addEventListener("click", (e) => {
    const chip = e.target.closest(".prompt-chip");
    if (!chip) return;
    const prompt = chip.dataset.prompt;
    els.searchInput.value = prompt;
    runSearch(prompt);
  });

  // Reset buttons
  const handleReset = () => {
    state.selectedCategory = "all";
    state.selectedState = "All India";
    state.searchQuery = "";
    els.searchInput.value = "";
    els.clearSearchBtn.classList.add("hidden");
    loadCatalogSchemes();
  };
  els.resetResultsBtn.addEventListener("click", handleReset);
  els.emptyResetBtn.addEventListener("click", () => {
    if (state.errorMessage) {
      loadCatalogSchemes(); // retry the same live search
    } else {
      handleReset();
    }
  });
  els.emptyAskAiBtn.addEventListener("click", () => openChatDrawer());

  // Scheme Card delegation
  els.schemesGrid.addEventListener("click", (e) => {
    const viewBtn = e.target.closest(".js-view-details");
    if (viewBtn) {
      const idx = Number(viewBtn.dataset.schemeIndex);
      const scheme = state.displayedSchemes[idx];
      if (scheme) openDetailDrawer(scheme);
      return;
    }

    const askBtn = e.target.closest(".js-ask-ai");
    if (askBtn) {
      const idx = Number(askBtn.dataset.schemeIndex);
      const scheme = state.displayedSchemes[idx];
      if (scheme) openChatDrawer(scheme);
    }
  });

  // Detail Drawer
  els.closeDetailDrawerBtn.addEventListener("click", closeDetailDrawer);
  els.detailDrawerBackdrop.addEventListener("click", (e) => {
    if (e.target === els.detailDrawerBackdrop) closeDetailDrawer();
  });
  els.drawerBody.addEventListener("change", (e) => {
    if (e.target.classList.contains("js-doc-checkbox")) {
      handleChecklistToggle(e.target);
    }
  });
  els.drawerAskAiBtn.addEventListener("click", () => {
    if (state.activeDrawerScheme) {
      const scheme = state.activeDrawerScheme;
      closeDetailDrawer();
      openChatDrawer(scheme);
    }
  });

  // 4-Step Eligibility Wizard
  els.openWizardNavBtn.addEventListener("click", openWizard);
  els.openWizardHeroBtn.addEventListener("click", openWizard);
  els.openWizardBannerBtn.addEventListener("click", openWizard);
  els.closeWizardBtn.addEventListener("click", closeWizard);
  els.wizardModalBackdrop.addEventListener("click", (e) => {
    if (e.target === els.wizardModalBackdrop) closeWizard();
  });

  els.wizardRoleGrid.addEventListener("click", (e) => {
    const card = e.target.closest(".role-card");
    if (!card) return;
    state.wizard.category = card.dataset.wizCategory;
    renderWizardRoles();
  });

  bindPillGroup(els.wizResidenceGroup, (val) => {
    state.wizard.residence = val;
  });
  bindPillGroup(els.wizGenderGroup, (val) => {
    state.wizard.gender = val;
  });
  bindPillGroup(els.wizSocialGroup, (val) => {
    state.wizard.social_category = val;
  });

  els.wizIncomePresets.addEventListener("click", (e) => {
    const chip = e.target.closest(".preset-chip");
    if (!chip) return;
    els.wizIncomePresets.querySelectorAll(".preset-chip").forEach((c) => c.classList.remove("active"));
    chip.classList.add("active");
    els.wizIncome.value = chip.dataset.income;
  });

  els.wizOccupationSuggestions.addEventListener("click", (e) => {
    const chip = e.target.closest(".preset-chip");
    if (!chip) return;
    els.wizOccupation.value = chip.dataset.occ;
  });

  els.wizardBackBtn.addEventListener("click", () => {
    if (state.wizard.step > 1) {
      state.wizard.step -= 1;
      updateWizardStepUI();
    }
  });

  els.wizardNextBtn.addEventListener("click", () => {
    syncWizardInputsToState();
    if (state.wizard.step < 4) {
      state.wizard.step += 1;
      updateWizardStepUI();
    }
  });

  els.wizardSubmitBtn.addEventListener("click", submitEligibilityWizard);

  // Chat Drawer
  els.chatFabBtn.addEventListener("click", () => openChatDrawer());
  els.closeChatBtn.addEventListener("click", closeChatDrawer);
  els.newChatBtn.addEventListener("click", resetChatSession);
  els.clearChatContextBtn.addEventListener("click", () => {
    state.chat.schemeContext = null;
    updateChatContextBar();
    renderChatMessages();
  });

  els.chatMessages.addEventListener("click", (e) => {
    const starterBtn = e.target.closest(".chat-starter-btn");
    if (starterBtn) {
      sendChatMessage(starterBtn.dataset.starter);
    }
  });

  els.chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    sendChatMessage(els.chatInput.value);
  });

  // Escape key handling
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (!els.detailDrawerBackdrop.classList.contains("hidden")) closeDetailDrawer();
      if (!els.wizardModalBackdrop.classList.contains("hidden")) closeWizard();
      if (!els.chatDrawer.classList.contains("hidden")) closeChatDrawer();
    }
  });
}

/* ==========================================================================
   Bootstrap
   ========================================================================== */
async function requireLogin() {
  try {
    const res = await fetch("/api/auth/me");
    if (!res.ok) throw new Error("not logged in");
    const me = await res.json();
    document.getElementById("navUserName").textContent = me.name;
  } catch {
    location.replace("/login");
    return false;
  }
  document.getElementById("logoutBtn").addEventListener("click", async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    location.replace("/login");
  });
  return true;
}

async function init() {
  if (!(await requireLogin())) return;
  applyTheme(state.theme);
  populateStateSelects();
  wireEvents();
  applyLanguage(state.lang);

  await fetchHealthStatus();
  await loadCatalogSchemes();
}

init();
