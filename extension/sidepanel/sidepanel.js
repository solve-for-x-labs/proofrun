/**
 * ProofRun Chrome Extension (MV3) Side Panel Controller.
 *
 * Guarantees:
 * - Zero inline scripts/handlers (strict MV3 CSP).
 * - Single-origin optional_host_permissions requested synchronously as the first call in user click handlers.
 * - Canonical SHA-256 PBP v1 Sign-Off Receipt computed locally via Web Crypto API.
 * - 1200x630 Shareable QA Card PNG rendered locally via Canvas 2D with zero network calls.
 */

const SETTINGS_KEY = "proofrun_ext_settings";

const COPY = {
  en: {
    emptyTitle: "Less clutter. Zero broken launches.",
    emptyDesc: "Check any live webpage locally for visual breaks, accessibility gaps, leaked keys, and AI clutter with numbered pins.",
    auditCurrentBtn: "Audit Current Page",
    restrictedTitle: "Cannot Audit This Page",
    sevBlocker: "Blockers",
    sevMajor: "Major",
    sevMinor: "Minor",
    reAuditBtn: "Re-Audit",
    pickElementBtn: "Pick Element",
    pickingBtn: "Click Page...",
    pickedTitle: "Picked Element",
    pickedPlaceholder: "What should AI change here?",
    copyPickedFixBtn: "Copy Element Fix Prompt",
    hidePinsBtn: "Hide Pins",
    showPinsBtn: "Show Pins",
    probeSecurityBtn: "Security",
    probingBtn: "Checking...",
    probeEthicsNote: "Read-only local check · zero data sent externally",
    techMetricsTitle: "Technical Metrics",
    sbBannerTitle: "Supabase detected on this page",
    sbBannerSub: "Run a 1-click read-only check for tables exposed without Row-Level Security.",
    sbProbeCta: "Check RLS",
    aiFixTitle: "1-Click AI Fix Prompt",
    copyPromptBtn: "Copy AI Fix Prompt",
    shareTitle: "Share & Client Sign-Off",
    downloadCardBtn: "Share Card PNG",
    downloadReceiptBtn: "Sign-Off Receipt JSON",
    downloadCertBtn: "Print PDF Certificate",
    settingsTitle: "White-Label & Preferences",
    brandLabel: "Agency / Brand Name",
    clientLabel: "Client / Project Name",
    themeLabel: "Color Theme",
    settingsPrivacyNote: "Stored strictly on your device. Never synced or sent externally.",
    resetBtn: "Reset",
    saveBtn: "Save",
    locatePin: "Locate Pin",
    copySingleFix: "Copy Fix",
    allPass: "All checks passed — 0 blocking defects found!",
    emptyCategory: "No issues in this category.",
    copiedToast: "Copied to clipboard",
    cardDownloaded: "Downloaded 1200×630 QA Card PNG",
    receiptDownloaded: "Downloaded SHA-256 Sign-Off Receipt",
    certDownloaded: "Downloaded Print/PDF Sign-Off Certificate",
    settingsSaved: "Preferences saved locally",
    permissionDenied: "Origin access was declined — security probe skipped.",
    probeClean: "Security probe passed — 0 exposed RLS/env/git/sourcemap issues",
    probeFound: (n) => `Security probe found ${n} issue(s)`,
    clickIconHint: "Click the ProofRun toolbar icon once on the target tab to audit it.",
    modeAudit: "Page Audit",
    modeFlow: "Record Flow",
    flowTitle: "No-Code Vibe Flow Recorder",
    flowSub: "Click through any user journey (Login, Pricing, Checkout). ProofRun captures resilient role & label locators that survive AI layout rewrites — passwords are auto-redacted.",
    flowNameLabel: "Flow Name",
    startRecBtn: "Start Recording",
    stopRecBtn: "Stop Recording",
    replayFlowBtn: "Replay Live",
    clearFlowBtn: "Clear",
    addAssertBtn: "+ Assert Text",
    addCheckpointBtn: "+ QA Checkpoint",
    flowExportTitle: "Run Anywhere & Graduate to Playwright",
    downloadFlowBtn: "Export Flow JSON",
    copyPlaywrightBtn: "Copy Playwright .spec.ts",
    flowEmpty: "No steps recorded yet. Click Start Recording and interact with the page.",
    flowDownloaded: "Downloaded proofrun-flow.json",
    pwCopied: "Copied Playwright .spec.ts to clipboard",
    replayPass: (n) => `Replay PASSED (${n}/${n} steps)`,
    replayFail: (p, total) => `Replay FAILED (${p}/${total} steps passed)`,
    socialPreviewTitle: "Social Share Preview · X / Slack / Kakao",
    socialReady: "Ready",
    socialNeedsFix: "Needs OG Fix",
    socialMissingImg: "Missing og:image — shared links will show no thumbnail",
    socialLocalhostImg: "og:image uses localhost — external bots cannot fetch it",
    socialRelativeImg: "og:image is a relative path — use an absolute https:// URL",
    socialBrokenImg: "Could not load og:image preview",
    socialNoDesc: "Missing meta description",
    copyOgTagsBtn: "Copy <meta> OG Tags",
    ogTagsCopied: "Copied <meta> OG tags to clipboard",
    kakaoOpenLink: "Open Link",
    tabLabels: { all: "All", security: "Security", visual: "Visual", focus: "Focus", wcag: "WCAG", seo: "SEO" }
  },
  ko: {
    emptyTitle: "군더더기는 덜어내고, 깨짐 없이 배포하세요",
    emptyDesc: "열려 있는 웹페이지를 내 브라우저에서 바로 점검하고, 깨진 화면과 보안·AI 군더더기를 번호 핀과 AI 수정 프롬프트로 잡아줍니다.",
    auditCurrentBtn: "현재 페이지 진단",
    restrictedTitle: "진단할 수 없는 페이지",
    sevBlocker: "차단",
    sevMajor: "주요",
    sevMinor: "경미",
    reAuditBtn: "다시 진단",
    pickElementBtn: "요소 집기",
    pickingBtn: "화면 클릭...",
    pickedTitle: "선택한 요소",
    pickedPlaceholder: "AI에게 어떻게 고쳐달라고 할까요?",
    copyPickedFixBtn: "선택 요소 AI 수정 요청 복사",
    hidePinsBtn: "핀 숨기기",
    showPinsBtn: "핀 보기",
    probeSecurityBtn: "보안 점검",
    probingBtn: "점검 중...",
    probeEthicsNote: "읽기 전용 로컬 점검 · 외부 전송 없음",
    techMetricsTitle: "세부 기술 지표",
    sbBannerTitle: "이 페이지에서 Supabase가 감지되었습니다",
    sbBannerSub: "접근 권한 설정이 비어 있는 공개 테이블이 있는지 원클릭으로 확인하세요.",
    sbProbeCta: "권한 점검",
    aiFixTitle: "원클릭 AI 수정 프롬프트",
    copyPromptBtn: "AI 수정 프롬프트 복사",
    shareTitle: "공유 카드 & 승인서",
    downloadCardBtn: "공유 카드 PNG",
    downloadReceiptBtn: "승인 영수증 JSON",
    downloadCertBtn: "인쇄 PDF 인증서",
    settingsTitle: "화이트라벨 & 환경 설정",
    brandLabel: "에이전시 / 브랜드명",
    clientLabel: "클라이언트 / 프로젝트명",
    themeLabel: "컬러 테마",
    settingsPrivacyNote: "모든 설정은 이 기기에만 저장되며 외부로 전송되지 않습니다.",
    resetBtn: "초기화",
    saveBtn: "저장",
    locatePin: "핀 위치로 이동",
    copySingleFix: "이 결함 복사",
    allPass: "모든 검사 통과 — 차단할 결함이 없습니다!",
    emptyCategory: "이 카테고리에 감지된 이슈가 없습니다.",
    copiedToast: "클립보드에 복사됨",
    cardDownloaded: "1200×630 QA 카드 PNG 저장됨",
    receiptDownloaded: "SHA-256 승인 영수증 JSON 저장됨",
    certDownloaded: "인쇄/PDF 승인 인증서 저장됨",
    settingsSaved: "설정이 로컬에 저장됨",
    permissionDenied: "해당 도메인 권한이 거절되어 보안 프로브를 건너뛰었습니다.",
    probeClean: "보안 프로브 통과 — RLS/env/git/소스맵 노출 없음",
    probeFound: (n) => `보안 프로브에서 ${n}건의 노출 위험을 감지했습니다`,
    clickIconHint: "진단할 탭에서 브라우저 상단 ProofRun 아이콘을 한 번 클릭하세요.",
    modeAudit: "페이지 진단",
    modeFlow: "플로우 녹화",
    flowTitle: "노코드 Vibe Flow 레코더",
    flowSub: "로그인·요금제·결제 화면을 클릭만 하세요. AI가 레이아웃을 바꿔도 깨지지 않는 역할·라벨 로케이터로 기록하며 비밀번호는 자동 마스킹됩니다.",
    flowNameLabel: "플로우 이름",
    startRecBtn: "녹화 시작",
    stopRecBtn: "녹화 중지",
    replayFlowBtn: "라이브 리플레이",
    clearFlowBtn: "초기화",
    addAssertBtn: "+ 텍스트 검증",
    addCheckpointBtn: "+ QA 체크포인트",
    flowExportTitle: "어디서나 재실행 & Playwright 변환",
    downloadFlowBtn: "Flow JSON 저장",
    copyPlaywrightBtn: "Playwright .spec.ts 복사",
    flowEmpty: "기록된 단계가 없습니다. 녹화 시작을 누르고 페이지에서 클릭/입력해 보세요.",
    flowDownloaded: "proofrun-flow.json 저장됨",
    pwCopied: "Playwright .spec.ts 코드 복사됨",
    replayPass: (n) => `리플레이 통과 (${n}/${n} 단계)`,
    replayFail: (p, total) => `리플레이 실패 (${p}/${total} 단계 통과)`,
    socialPreviewTitle: "소셜 공유 미리보기 · X / Slack / 카카오톡",
    socialReady: "공유 준비됨",
    socialNeedsFix: "OG 보완 필요",
    socialMissingImg: "og:image 누락 — X/Slack/카카오톡 공유 시 썸네일이 비어 보입니다",
    socialLocalhostImg: "og:image가 localhost URL입니다 — 외부 공유 봇이 불러올 수 없습니다",
    socialRelativeImg: "og:image가 상대 경로입니다 — 절대 https:// URL을 지정하세요",
    socialBrokenImg: "og:image 미리보기를 불러올 수 없습니다",
    socialNoDesc: "메타 설명(description) 누락",
    copyOgTagsBtn: "<meta> OG 태그 복사",
    ogTagsCopied: "<meta> OG 태그가 복사되었습니다",
    kakaoOpenLink: "웹으로 보기",
    tabLabels: { all: "전체", security: "보안", visual: "시각", focus: "집중도", wcag: "WCAG", seo: "SEO" }
  }
};

function detectBrowserLang() {
  try {
    const raw = (typeof navigator !== "undefined" && (navigator.language || (Array.isArray(navigator.languages) ? navigator.languages[0] : ""))) || "";
    return /^ko\b/i.test(String(raw)) ? "ko" : "en";
  } catch {
    return "en";
  }
}

const state = {
  report: null,
  activeMode: "audit",
  activeCategory: "all",
  socialPlatform: "x",
  pinsVisible: true,
  picking: false,
  pickedElement: null,
  selectedPinIndex: null,
  flowState: {
    recording: false,
    name: "Checkout Flow",
    startUrl: "",
    steps: [],
    lastReplay: null
  },
  settings: {
    lang: detectBrowserLang(),
    theme: "system",
    aiTool: "lovable",
    brand: "",
    client: ""
  }
};

let toastTimer = null;

function t(key) {
  const dict = COPY[state.settings.lang] || COPY.en;
  return dict[key] ?? COPY.en[key] ?? key;
}

function showToast(message) {
  const el = document.getElementById("toast");
  if (!el) return;
  el.textContent = message;
  el.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 2600);
}

function escapeHtml(val) {
  return String(val ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const hashBuf = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(hashBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function applyTheme(theme) {
  const meta = document.querySelector('meta[name="color-scheme"]');
  if (meta) {
    meta.content = theme === "light" || theme === "dark" ? theme : "light dark";
  }
  try {
    if (theme === "light" || theme === "dark") {
      localStorage.setItem("proofrun-ext-theme", theme);
    } else {
      localStorage.removeItem("proofrun-ext-theme");
    }
  } catch {}
  const btn = document.getElementById("themeBtn");
  if (btn) {
    btn.textContent = theme === "dark" ? "Dark" : (theme === "light" ? "Light" : "Auto");
  }
}

function applyI18n() {
  document.documentElement.lang = state.settings.lang === "ko" ? "ko" : "en";
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const key = el.getAttribute("data-i18n");
    const val = t(key);
    if (typeof val === "string") el.textContent = val;
  });
  const langBtn = document.getElementById("langBtn");
  if (langBtn) langBtn.textContent = state.settings.lang === "ko" ? "EN" : "KO";
  const togglePinsBtn = document.getElementById("togglePinsBtn");
  if (togglePinsBtn) {
    togglePinsBtn.textContent = state.pinsVisible ? t("hidePinsBtn") : t("showPinsBtn");
    togglePinsBtn.setAttribute("aria-pressed", String(state.pinsVisible));
  }
  const pickBtn = document.getElementById("pickElementBtn");
  if (pickBtn) {
    pickBtn.textContent = state.picking ? t("pickingBtn") : t("pickElementBtn");
    pickBtn.setAttribute("aria-pressed", String(state.picking));
  }
  const noteInput = document.getElementById("pickedNoteInput");
  if (noteInput) noteInput.placeholder = t("pickedPlaceholder");
  const labels = t("tabLabels");
  for (const cat of ["all", "security", "visual", "focus", "wcag", "seo"]) {
    const tab = document.getElementById(`tab-${cat}`);
    if (!tab) continue;
    const cntEl = document.getElementById(`cnt-${cat}`);
    const countText = cntEl ? cntEl.textContent : "0";
    tab.textContent = "";
    tab.append(document.createTextNode(`${labels[cat]} `));
    const badge = document.createElement("span");
    badge.className = "tab-cnt";
    badge.id = `cnt-${cat}`;
    badge.textContent = countText;
    tab.append(badge);
  }
  const brandHeading = document.getElementById("brandHeading");
  const brandSub = document.getElementById("brandSub");
  const customBrand = (state.settings.brand || "").trim();
  const customClient = (state.settings.client || "").trim();
  if (brandHeading) brandHeading.textContent = customBrand || "ProofRun";
  if (brandSub) {
    if (customClient) {
      brandSub.textContent = customClient;
      brandSub.hidden = false;
    } else {
      brandSub.hidden = true;
    }
  }
}

async function loadSettings() {
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      const stored = await chrome.storage.local.get(SETTINGS_KEY);
      if (stored?.[SETTINGS_KEY] && typeof stored[SETTINGS_KEY] === "object") {
        const s = stored[SETTINGS_KEY];
        Object.assign(state.settings, s, {
          lang: s.lang === "ko" || s.lang === "en" ? s.lang : detectBrowserLang()
        });
      }
    }
  } catch {}
  const toolSel = document.getElementById("aiToolSelect");
  if (toolSel && state.settings.aiTool) toolSel.value = state.settings.aiTool;
  applyTheme(state.settings.theme);
  applyI18n();
}

async function saveSettings() {
  try {
    if (typeof chrome !== "undefined" && chrome.storage?.local) {
      await chrome.storage.local.set({ [SETTINGS_KEY]: state.settings });
    }
  } catch {}
}

function renderScoreRing(score, verdict) {
  const num = Math.max(0, Math.min(100, Math.round(Number(score ?? 0))));
  const r = 32;
  const circ = 2 * Math.PI * r;
  const offset = circ * (1 - num / 100);
  const stroke = verdict === "PASS" ? "#10b981" : (num >= 70 ? "#f59e0b" : "#ef4444");

  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 78 78");
  svg.setAttribute("width", "78");
  svg.setAttribute("height", "78");
  svg.setAttribute("role", "img");
  svg.setAttribute("aria-label", `Health score ${num} out of 100`);

  const track = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  track.setAttribute("cx", "39");
  track.setAttribute("cy", "39");
  track.setAttribute("r", String(r));
  track.setAttribute("fill", "none");
  track.setAttribute("stroke", "currentColor");
  track.setAttribute("stroke-opacity", "0.14");
  track.setAttribute("stroke-width", "7");

  const prog = document.createElementNS("http://www.w3.org/2000/svg", "circle");
  prog.setAttribute("cx", "39");
  prog.setAttribute("cy", "39");
  prog.setAttribute("r", String(r));
  prog.setAttribute("fill", "none");
  prog.setAttribute("stroke", stroke);
  prog.setAttribute("stroke-width", "7");
  prog.setAttribute("stroke-linecap", "round");
  prog.setAttribute("stroke-dasharray", circ.toFixed(2));
  prog.setAttribute("stroke-dashoffset", offset.toFixed(2));
  prog.setAttribute("transform", "rotate(-90 39 39)");

  const label = document.createElementNS("http://www.w3.org/2000/svg", "text");
  label.setAttribute("x", "39");
  label.setAttribute("y", "44");
  label.setAttribute("text-anchor", "middle");
  label.setAttribute("fill", "currentColor");
  label.setAttribute("font-size", "20");
  label.setAttribute("font-weight", "800");
  label.textContent = String(num);

  svg.append(track, prog, label);
  return svg;
}

function buildFixPromptText(report, { tool = state.settings.aiTool, lang = state.settings.lang, singleIssue = null } = {}) {
  const isKo = lang === "ko";
  const issues = singleIssue ? [singleIssue] : (Array.isArray(report?.issues) ? report.issues : []);
  if (issues.length === 0) {
    return isKo
      ? `ProofRun 검사 통과 (${report?.healthScore ?? 100}/100) — ${report?.url || ""} 에서 수정할 결함이 없습니다.`
      : `ProofRun PASSED (${report?.healthScore ?? 100}/100) — no defects to fix on ${report?.url || ""}.`;
  }
  const toolIntro = {
    lovable: isKo
      ? "Lovable 프로젝트의 다음 QA/보안 결함을 수정해 주세요. 기존 레이아웃과 스타일은 유지하고 각 결함의 근본 원인만 정확히 해결해 주세요:"
      : "Fix the following ProofRun QA & security findings in this Lovable app while preserving existing design:",
    v0: isKo
      ? "이 v0 컴포넌트/페이지에서 감지된 다음 UI·접근성·보안 결함을 수정해 주세요:"
      : "Fix the following ProofRun UI, accessibility, and security findings in this v0 page:",
    cursor: isKo
      ? "ProofRun이 라이브 페이지에서 감지한 다음 결함을 수정하고 재검증해 주세요:"
      : "Fix the following live-page ProofRun findings in this codebase and verify each fix:",
    "claude-code": isKo
      ? "ProofRun 라이브 감사 결과입니다. 아래 차단/주요 결함을 순서대로 수정하고 테스트로 확인해 주세요:"
      : "ProofRun live audit findings below. Fix each blocking/major defect cleanly and verify:",
    universal: isKo
      ? "ProofRun 라이브 페이지 QA 감사에서 다음 결함이 감지되었습니다. 아래 항목을 순서대로 수정해 주세요:"
      : "ProofRun live page QA audit detected the following issues. Please fix each item below:"
  }[tool] || "";

  const lines = [
    toolIntro,
    "",
    `${isKo ? "대상 URL" : "Target URL"}: ${report?.url || "-"}`,
    `${isKo ? "건강 점수" : "Health Score"}: ${report?.healthScore ?? 0}/100 (${report?.grade || "F"})`,
    ""
  ];
  issues.forEach((iss, idx) => {
    const pinPrefix = iss.pinIndex ? `[#${iss.pinIndex}] ` : "";
    const title = isKo ? (iss.titleKo || iss.titleEn) : (iss.titleEn || iss.titleKo);
    const fix = isKo ? (iss.fixKo || iss.fixEn) : (iss.fixEn || iss.fixKo);
    const target = iss.selector || iss.target || "";
    lines.push(`${idx + 1}. ${pinPrefix}[${String(iss.severity || "major").toUpperCase()}] ${title}${target ? ` (${target})` : ""}`);
    if (iss.kind === "supabase-rls-open" && iss.target) {
      const safeTable = String(iss.target).replace(/"/g, "\"\"");
      lines.push(`   SQL: ALTER TABLE public."${safeTable}" ENABLE ROW LEVEL SECURITY;`);
    }
    if (fix) lines.push(`   -> ${fix}`);
  });
  return lines.join("\n");
}

function renderFindingsList() {
  const panel = document.getElementById("findingsPanel");
  if (!panel || !state.report) return;
  const issues = Array.isArray(state.report.issues) ? state.report.issues : [];
  const filtered = state.activeCategory === "all"
    ? issues
    : issues.filter((i) => i.category === state.activeCategory);

  panel.innerHTML = "";
  panel.setAttribute("aria-labelledby", `tab-${state.activeCategory}`);

  if (issues.length === 0) {
    const ok = document.createElement("div");
    ok.className = "all-pass-box";
    ok.textContent = t("allPass");
    panel.appendChild(ok);
    return;
  }

  if (filtered.length === 0) {
    const empty = document.createElement("div");
    empty.className = "finding-card";
    empty.textContent = t("emptyCategory");
    panel.appendChild(empty);
    return;
  }

  const isKo = state.settings.lang === "ko";
  for (const iss of filtered) {
    const card = document.createElement("article");
    card.className = "finding-card";
    if (iss.pinIndex && iss.pinIndex === state.selectedPinIndex) {
      card.classList.add("active");
    }
    if (iss.pinIndex) card.dataset.pinIndex = String(iss.pinIndex);

    const head = document.createElement("div");
    head.className = "finding-head";
    if (iss.pinIndex) {
      const pinBadge = document.createElement("span");
      pinBadge.className = `pin-badge ${iss.severity || "major"}`;
      pinBadge.textContent = `#${iss.pinIndex}`;
      head.appendChild(pinBadge);
    }
    const sevTag = document.createElement("span");
    sevTag.className = `sev-tag ${iss.severity || "major"}`;
    sevTag.textContent = iss.severity || "major";
    head.appendChild(sevTag);

    const titleEl = document.createElement("div");
    titleEl.className = "finding-title";
    titleEl.textContent = isKo ? (iss.titleKo || iss.titleEn) : (iss.titleEn || iss.titleKo);

    const targetText = iss.selector || iss.endpoint || iss.target || "";
    const targetEl = targetText ? document.createElement("div") : null;
    if (targetEl) {
      targetEl.className = "finding-target";
      targetEl.textContent = targetText;
    }

    const fixEl = document.createElement("p");
    fixEl.className = "finding-fix";
    fixEl.textContent = isKo ? (iss.fixKo || iss.fixEn || "") : (iss.fixEn || iss.fixKo || "");

    const actions = document.createElement("div");
    actions.className = "finding-actions";

    if (iss.pinIndex) {
      const locateBtn = document.createElement("button");
      locateBtn.type = "button";
      locateBtn.className = "mini-btn";
      locateBtn.textContent = `${t("locatePin")} #${iss.pinIndex}`;
      locateBtn.addEventListener("click", () => {
        state.selectedPinIndex = iss.pinIndex;
        renderFindingsList();
        sendRuntimeMessage({ type: "HIGHLIGHT_PIN", pinIndex: iss.pinIndex, tabId: state.report?.tabId });
      });
      actions.appendChild(locateBtn);
    }

    const copyBtn = document.createElement("button");
    copyBtn.type = "button";
    copyBtn.className = "mini-btn";
    copyBtn.textContent = t("copySingleFix");
    copyBtn.addEventListener("click", async () => {
      const txt = buildFixPromptText(state.report, { singleIssue: iss });
      try {
        await navigator.clipboard.writeText(txt);
        showToast(t("copiedToast"));
      } catch {}
    });
    actions.appendChild(copyBtn);

    card.append(head, titleEl);
    if (targetEl) card.appendChild(targetEl);
    card.append(fixEl, actions);
    panel.appendChild(card);
  }
}

function buildOgMetaTagsSnippet(social, pageUrl) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
  const host = social?.host || "your-domain.com";
  const isLocal = /^(localhost|127\.0\.0\.1|\[::1\]|0\.0\.0\.0|.*\.local)(:\d+)?$/i.test(host);
  const safeOrigin = isLocal ? "https://your-domain.com" : `https://${host}`;
  const title = social?.title || "Your Product Name";
  const desc = social?.description || "Concise 1-sentence description for social previews.";
  const img = social?.imageStatus === "ready" && social?.resolvedImage ? social.resolvedImage : `${safeOrigin}/og-image.png`;
  const canonical = social?.canonical && /^https?:\/\//i.test(social.canonical) && !isLocal
    ? social.canonical
    : (pageUrl && /^https?:\/\//i.test(pageUrl) && !isLocal ? pageUrl : `${safeOrigin}/`);
  const card = social?.twitterCard || "summary_large_image";
  return [
    `<meta name="description" content="${esc(desc)}">`,
    `<meta property="og:type" content="website">`,
    `<meta property="og:url" content="${esc(canonical)}">`,
    `<meta property="og:title" content="${esc(title)}">`,
    `<meta property="og:description" content="${esc(desc)}">`,
    `<meta property="og:image" content="${esc(img)}">`,
    `<meta name="twitter:card" content="${esc(card)}">`,
    `<meta name="twitter:title" content="${esc(title)}">`,
    `<meta name="twitter:description" content="${esc(desc)}">`,
    `<meta name="twitter:image" content="${esc(img)}">`,
    `<link rel="canonical" href="${esc(canonical)}">`
  ].join("\n");
}

function renderSocialPreview(social) {
  const card = document.getElementById("socialPreviewCard");
  const body = document.getElementById("socialPreviewBody");
  const badge = document.getElementById("socialStatusBadge");
  if (!card || !body || !badge) return;
  if (!social || typeof social !== "object") {
    card.hidden = true;
    body.textContent = "";
    return;
  }
  card.hidden = false;
  if (!card.dataset.userToggled) {
    card.open = !social.ready;
  }
  badge.textContent = social.ready ? t("socialReady") : t("socialNeedsFix");
  badge.className = `vital-chip ${social.ready ? "good" : "warn"}`;

  body.textContent = "";
  const isKo = state.settings.lang === "ko";
  const platforms = [
    { id: "x", label: "X" },
    { id: "slack", label: "Slack" },
    { id: "linkedin", label: "LinkedIn" },
    { id: "kakao", label: isKo ? "카카오톡" : "KakaoTalk" }
  ];
  const tablist = document.createElement("div");
  tablist.className = "social-tabs";
  tablist.setAttribute("role", "tablist");
  tablist.setAttribute("aria-label", "Social platform preview");

  const panel = document.createElement("div");
  panel.setAttribute("role", "tabpanel");

  const renderPlatformCard = (platformId) => {
    state.socialPlatform = platformId;
    const btns = [...tablist.querySelectorAll('[role="tab"]')];
    for (const b of btns) {
      const active = b.dataset.platform === platformId;
      b.setAttribute("aria-selected", String(active));
      b.tabIndex = active ? 0 : -1;
    }
    panel.setAttribute("aria-labelledby", `social-tab-${platformId}`);
    panel.textContent = "";

    const mock = document.createElement("div");
    mock.className = "social-mock";
    mock.dataset.platform = platformId;

    const makeWarn = (msg) => {
      const w = document.createElement("div");
      w.className = "social-thumb-warn";
      w.textContent = msg;
      return w;
    };

    const buildMedia = () => {
      if (social.imageStatus === "ready" && typeof social.resolvedImage === "string" && /^https?:\/\//i.test(social.resolvedImage)) {
        const img = document.createElement("img");
        img.className = "social-thumb";
        img.alt = social.title || "Social share preview image";
        img.referrerPolicy = "no-referrer";
        img.loading = "lazy";
        img.src = social.resolvedImage;
        img.addEventListener("error", () => {
          img.replaceWith(makeWarn(`${t("socialBrokenImg")}: ${social.resolvedImage}`));
        }, { once: true });
        return img;
      }
      const msg = social.imageStatus === "localhost"
        ? t("socialLocalhostImg")
        : (social.imageStatus === "relative" ? t("socialRelativeImg") : t("socialMissingImg"));
      return makeWarn(social.image ? `${msg} (${social.image})` : msg);
    };

    const meta = document.createElement("div");
    meta.className = "social-meta";
    const hostEl = document.createElement("div");
    hostEl.className = "social-host";
    hostEl.textContent = platformId === "slack"
      ? (social.siteName || social.host || "")
      : (social.siteName ? `${social.siteName} · ${social.host || ""}` : (social.host || ""));
    const titleEl = document.createElement("div");
    titleEl.className = "social-title";
    titleEl.textContent = social.title || "(no title)";
    const descEl = document.createElement("div");
    descEl.className = "social-desc";
    descEl.textContent = social.description || t("socialNoDesc");

    if (platformId === "slack") {
      meta.append(hostEl, titleEl, descEl);
      mock.append(meta, buildMedia());
    } else if (platformId === "linkedin") {
      meta.append(titleEl, hostEl);
      mock.append(buildMedia(), meta);
    } else if (platformId === "kakao") {
      meta.append(titleEl, descEl, hostEl);
      const cta = document.createElement("div");
      cta.className = "social-kakao-cta";
      cta.textContent = t("kakaoOpenLink");
      mock.append(buildMedia(), meta, cta);
    } else {
      meta.append(hostEl, titleEl, descEl);
      mock.append(buildMedia(), meta);
    }
    panel.appendChild(mock);
  };

  platforms.forEach((p, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = `social-tab-${p.id}`;
    btn.setAttribute("role", "tab");
    btn.dataset.platform = p.id;
    btn.setAttribute("aria-selected", String(p.id === state.socialPlatform));
    btn.tabIndex = p.id === state.socialPlatform ? 0 : -1;
    btn.textContent = p.label;
    btn.addEventListener("click", () => renderPlatformCard(p.id));
    btn.addEventListener("keydown", (ev) => {
      if (!["ArrowRight", "ArrowLeft", "Home", "End"].includes(ev.key)) return;
      ev.preventDefault();
      const nextIdx = ev.key === "ArrowRight" ? (idx + 1) % platforms.length
        : (ev.key === "ArrowLeft" ? (idx - 1 + platforms.length) % platforms.length
          : (ev.key === "Home" ? 0 : platforms.length - 1));
      const next = platforms[nextIdx];
      renderPlatformCard(next.id);
      document.getElementById(`social-tab-${next.id}`)?.focus();
    });
    tablist.appendChild(btn);
  });

  renderPlatformCard(state.socialPlatform || "x");

  const footRow = document.createElement("div");
  footRow.className = "social-foot-row";
  const chips = document.createElement("div");
  chips.className = "social-chips";
  const addChip = (label, cls) => {
    const c = document.createElement("span");
    c.className = `vital-chip ${cls}`;
    c.textContent = label;
    chips.appendChild(c);
  };
  addChip(`og:image ${social.imageStatus || "missing"}`, social.imageStatus === "ready" ? "good" : "poor");
  addChip(`twitter:card ${social.twitterCard || "none"}`, social.twitterCard ? "good" : "warn");
  addChip(social.canonical ? "canonical OK" : "canonical missing", social.canonical ? "good" : "warn");

  const copyOgBtn = document.createElement("button");
  copyOgBtn.type = "button";
  copyOgBtn.id = "copyOgTagsBtn";
  copyOgBtn.className = "mini-btn";
  copyOgBtn.textContent = t("copyOgTagsBtn");
  copyOgBtn.addEventListener("click", async () => {
    const snippet = buildOgMetaTagsSnippet(social, state.report?.url || "");
    try {
      await navigator.clipboard.writeText(snippet);
      showToast(t("ogTagsCopied"));
    } catch {}
  });

  footRow.append(chips, copyOgBtn);
  body.append(tablist, panel, footRow);
}

function renderReport(report) {
  state.report = report;
  const emptyState = document.getElementById("emptyState");
  const restrictedState = document.getElementById("restrictedState");
  const auditShell = document.getElementById("auditShell");

  if (!report) {
    emptyState.hidden = false;
    restrictedState.hidden = true;
    auditShell.hidden = true;
    return;
  }

  if (report.restricted) {
    emptyState.hidden = true;
    restrictedState.hidden = false;
    auditShell.hidden = true;
    document.getElementById("restrictedMsg").textContent = report.error || t("clickIconHint");
    return;
  }

  emptyState.hidden = true;
  restrictedState.hidden = true;
  auditShell.hidden = false;

  const ringMount = document.getElementById("scoreRingMount");
  ringMount.innerHTML = "";
  ringMount.appendChild(renderScoreRing(report.healthScore, report.verdict));

  const verdictBadge = document.getElementById("verdictBadge");
  verdictBadge.textContent = report.verdict || "PASS";
  verdictBadge.className = `verdict-pill ${report.verdict === "PASS" ? "pass" : "fail"}`;
  document.getElementById("gradeBadge").textContent = `Grade ${report.grade || "A"}`;
  const focusBadge = document.getElementById("focusBadge");
  if (focusBadge) {
    const fScore = typeof report.focusScore === "number" ? report.focusScore : 100;
    focusBadge.textContent = state.settings.lang === "ko" ? `집중도 ${fScore}` : `Focus ${fScore}`;
  }

  try {
    const parsed = new URL(report.url);
    document.getElementById("pageHost").textContent = parsed.host;
    document.getElementById("pagePath").textContent = parsed.pathname + parsed.search;
  } catch {
    document.getElementById("pageHost").textContent = report.url || "-";
    document.getElementById("pagePath").textContent = "";
  }

  const issues = Array.isArray(report.issues) ? report.issues : [];
  const counts = { blocker: 0, major: 0, minor: 0, all: issues.length, security: 0, visual: 0, focus: 0, wcag: 0, seo: 0 };
  for (const iss of issues) {
    if (counts[iss.severity] !== undefined) counts[iss.severity] += 1;
    if (counts[iss.category] !== undefined) counts[iss.category] += 1;
  }
  document.getElementById("blockerCount").textContent = String(counts.blocker);
  document.getElementById("majorCount").textContent = String(counts.major);
  document.getElementById("minorCount").textContent = String(counts.minor);
  const vitalsRow = document.getElementById("vitalsRow");
  const wv = report.webVitals && typeof report.webVitals === "object" ? report.webVitals : null;
  const secHdr = report.securityHeaders && typeof report.securityHeaders === "object" && report.securityHeaders.inspected
    ? report.securityHeaders
    : null;
  const lr = report.launchReadiness && typeof report.launchReadiness === "object" && report.launchReadiness.inspected
    ? report.launchReadiness
    : null;
  const linkProbe = report.linkProbeSummary && typeof report.linkProbeSummary === "object" && Number(report.linkProbeSummary.checkedCount || 0) > 0
    ? report.linkProbeSummary
    : null;
  if (vitalsRow) {
    const hasVitals = Boolean(wv && (typeof wv.lcpMs === "number" || typeof wv.ttfbMs === "number" || typeof wv.cls === "number"));
    const hasHeaders = Boolean(secHdr && secHdr.grade);
    const hasLr = Boolean(lr);
    const hasLinks = Boolean(linkProbe);
    if (hasVitals || hasHeaders || hasLr || hasLinks) {
      vitalsRow.hidden = false;
      const lcpEl = document.getElementById("lcpChip");
      const ttfbEl = document.getElementById("ttfbChip");
      const clsEl = document.getElementById("clsChip");
      const hdrEl = document.getElementById("headersChip");
      const robotsEl = document.getElementById("robotsChip");
      const llmsEl = document.getElementById("llmsChip");
      const linksEl = document.getElementById("linksChip");
      if (lcpEl) {
        if (wv && typeof wv.lcpMs === "number") {
          lcpEl.textContent = `LCP ${wv.lcpMs}ms`;
          lcpEl.className = `vital-chip ${wv.lcpMs <= 2500 ? "good" : (wv.lcpMs <= 4000 ? "warn" : "poor")}`;
        } else {
          lcpEl.textContent = "LCP —";
          lcpEl.className = "vital-chip";
        }
      }
      if (ttfbEl) {
        if (wv && typeof wv.ttfbMs === "number") {
          ttfbEl.textContent = `TTFB ${wv.ttfbMs}ms`;
          ttfbEl.className = `vital-chip ${wv.ttfbMs <= 800 ? "good" : (wv.ttfbMs <= 1800 ? "warn" : "poor")}`;
        } else {
          ttfbEl.textContent = "TTFB —";
          ttfbEl.className = "vital-chip";
        }
      }
      if (clsEl) {
        const clsVal = Number(wv?.cls ?? 0);
        clsEl.textContent = `CLS ${clsVal.toFixed(2)}`;
        clsEl.className = `vital-chip ${clsVal <= 0.1 ? "good" : (clsVal <= 0.25 ? "warn" : "poor")}`;
      }
      if (hdrEl) {
        if (hasHeaders) {
          hdrEl.hidden = false;
          hdrEl.textContent = `Headers ${secHdr.grade}`;
          hdrEl.className = `vital-chip ${secHdr.grade === "A" || secHdr.grade === "B" ? "good" : (secHdr.grade === "C" ? "warn" : "poor")}`;
        } else {
          hdrEl.hidden = true;
        }
      }
      if (robotsEl) {
        if (hasLr) {
          robotsEl.hidden = false;
          robotsEl.textContent = lr.blocksAllCrawlers ? "robots.txt BLOCKED" : (lr.hasRobotsTxt ? "robots.txt OK" : "robots.txt —");
          robotsEl.className = `vital-chip ${lr.blocksAllCrawlers ? "poor" : (lr.hasRobotsTxt ? "good" : "warn")}`;
        } else {
          robotsEl.hidden = true;
        }
      }
      if (llmsEl) {
        if (hasLr && lr.hasLlmsTxt) {
          llmsEl.hidden = false;
          llmsEl.textContent = "llms.txt OK";
          llmsEl.className = "vital-chip good";
        } else {
          llmsEl.hidden = true;
        }
      }
      if (linksEl) {
        if (hasLinks) {
          linksEl.hidden = false;
          const broken = Number(linkProbe.brokenCount || 0);
          linksEl.textContent = broken === 0 ? `Links ${linkProbe.checkedCount} OK` : `Links ${broken} broken`;
          linksEl.className = `vital-chip ${broken === 0 ? "good" : "poor"}`;
        } else {
          linksEl.hidden = true;
        }
      }
    } else {
      vitalsRow.hidden = true;
    }
  }
  for (const cat of ["all", "security", "visual", "focus", "wcag", "seo"]) {
    const el = document.getElementById(`cnt-${cat}`);
    if (el) el.textContent = String(counts[cat]);
  }

  const sbBanner = document.getElementById("supabaseBanner");
  if (report.supabaseDetected && !report.securityProbeRan) {
    sbBanner.hidden = false;
    document.getElementById("sbBannerUrl").textContent = report.supabaseProjectUrl || "";
  } else {
    sbBanner.hidden = true;
  }

  const togglePinsBtn = document.getElementById("togglePinsBtn");
  togglePinsBtn.hidden = !(Number(report.pinCount || 0) > 0);

  renderSocialPreview(report.socialPreview || null);
  renderFindingsList();
  document.getElementById("promptPreview").textContent = buildFixPromptText(report);
}

function sendRuntimeMessage(payload) {
  return new Promise((resolve) => {
    try {
      if (typeof chrome === "undefined" || !chrome.runtime?.sendMessage) {
        resolve({ ok: false, error: "Chrome runtime unavailable" });
        return;
      }
      chrome.runtime.sendMessage(payload, (resp) => {
        if (chrome.runtime.lastError) {
          resolve({ ok: false, error: chrome.runtime.lastError.message });
        } else {
          resolve(resp || { ok: false });
        }
      });
    } catch (err) {
      resolve({ ok: false, error: err?.message || String(err) });
    }
  });
}

function triggerDownload(filename, blobOrText, mimeType) {
  const blob = blobOrText instanceof Blob ? blobOrText : new Blob([blobOrText], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function renderQaCardDataUrl(report) {
  const canvas = document.createElement("canvas");
  canvas.width = 1200;
  canvas.height = 630;
  const ctx = canvas.getContext("2d");

  const brand = (state.settings.brand || "").trim() || "ProofRun";
  const client = (state.settings.client || "").trim();
  const isKo = state.settings.lang === "ko";
  const score = Math.max(0, Math.min(100, Math.round(Number(report?.healthScore ?? 100))));
  const verdict = report?.verdict === "PASS" ? "PASS" : "FAIL";
  const issues = Array.isArray(report?.issues) ? report.issues : [];

  // Editorial deep slate card background
  const grad = ctx.createLinearGradient(0, 0, 1200, 630);
  grad.addColorStop(0, "#0f172a");
  grad.addColorStop(1, "#1e293b");
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 1200, 630);

  // Subtle top accent bar
  ctx.fillStyle = verdict === "PASS" ? "#10b981" : "#ef4444";
  ctx.fillRect(0, 0, 1200, 8);

  // Header
  ctx.fillStyle = "#f8fafc";
  ctx.font = "800 34px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText(client ? `${brand} · ${client}` : brand, 56, 78);

  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 22px ui-monospace, SFMono-Regular, Menlo, monospace";
  const displayUrl = String(report?.url || "-").slice(0, 56);
  ctx.fillText(displayUrl, 56, 118);

  // Verdict badge
  ctx.fillStyle = verdict === "PASS" ? "rgba(16, 185, 129, 0.2)" : "rgba(239, 68, 68, 0.2)";
  ctx.beginPath();
  ctx.roundRect(980, 44, 164, 52, 26);
  ctx.fill();
  ctx.fillStyle = verdict === "PASS" ? "#34d399" : "#f87171";
  ctx.font = "800 26px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(`${verdict} · ${report?.grade || "A"}`, 1062, 79);
  ctx.textAlign = "left";

  // Score ring
  const cx = 190;
  const cy = 335;
  const radius = 112;
  ctx.lineWidth = 20;
  ctx.strokeStyle = "rgba(148, 163, 184, 0.2)";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = verdict === "PASS" ? "#10b981" : (score >= 70 ? "#f59e0b" : "#ef4444");
  ctx.lineCap = "round";
  ctx.beginPath();
  ctx.arc(cx, cy, radius, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * score) / 100);
  ctx.stroke();

  ctx.fillStyle = "#ffffff";
  ctx.font = "800 68px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.textAlign = "center";
  ctx.fillText(String(score), cx, cy + 16);
  ctx.fillStyle = "#94a3b8";
  ctx.font = "600 20px -apple-system, BlinkMacSystemFont, sans-serif";
  ctx.fillText("/ 100", cx, cy + 52);
  ctx.textAlign = "left";

  // Findings summary box
  const blockers = issues.filter((i) => i.severity === "blocker").length;
  const majors = issues.filter((i) => i.severity === "major").length;
  const minors = issues.filter((i) => i.severity === "minor").length;

  ctx.fillStyle = "rgba(255, 255, 255, 0.05)";
  ctx.beginPath();
  ctx.roundRect(370, 178, 774, 345, 20);
  ctx.fill();

  ctx.fillStyle = "#e2e8f0";
  ctx.font = "700 24px -apple-system, BlinkMacSystemFont, sans-serif";
  const summaryLine = isKo
    ? `차단 ${blockers}건  ·  주요 ${majors}건  ·  경미 ${minors}건`
    : `${blockers} Blockers  ·  ${majors} Major  ·  ${minors} Minor`;
  ctx.fillText(summaryLine, 404, 232);

  const top = issues.slice(0, 4);
  if (top.length === 0) {
    ctx.fillStyle = "#34d399";
    ctx.font = "700 26px -apple-system, BlinkMacSystemFont, sans-serif";
    ctx.fillText(isKo ? "모든 시각·WCAG·SEO·보안 검사 통과" : "All visual, WCAG, SEO & security checks passed", 404, 320);
  } else {
    top.forEach((iss, i) => {
      const y = 290 + i * 56;
      ctx.fillStyle = iss.severity === "blocker" ? "#f87171" : (iss.severity === "major" ? "#fbbf24" : "#60a5fa");
      ctx.font = "800 18px ui-monospace, SFMono-Regular, Menlo, monospace";
      ctx.fillText(String(iss.severity || "MAJOR").toUpperCase(), 404, y);

      ctx.fillStyle = "#f8fafc";
      ctx.font = "600 21px -apple-system, BlinkMacSystemFont, sans-serif";
      const txt = (isKo ? (iss.titleKo || iss.titleEn) : (iss.titleEn || iss.titleKo)).slice(0, 48);
      ctx.fillText(txt, 512, y);
    });
  }

  // Subtle ProofRun attribution footer
  ctx.fillStyle = "#64748b";
  ctx.font = "600 18px -apple-system, BlinkMacSystemFont, sans-serif";
  const dateStr = String(report?.auditedAt || new Date().toISOString()).slice(0, 10);
  ctx.fillText(`Verified with ProofRun · ${dateStr}`, 56, 588);
  ctx.textAlign = "right";
  ctx.fillText("solve-for-x-labs.github.io/proofrun", 1144, 588);

  return canvas.toDataURL("image/png");
}

async function buildCanonicalReceipt(report) {
  const brand = (state.settings.brand || "").trim();
  const client = (state.settings.client || "").trim();
  const core = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-signoff-receipt",
    verdict: report?.verdict === "PASS" ? "PASS" : "FAIL",
    status: report?.verdict === "PASS" ? "PASSED" : "FAILED",
    runId: `ext-${Date.now()}`,
    target: report?.url || null,
    healthScore: Number(report?.healthScore ?? 0),
    grade: report?.grade || "F",
    ...(brand || client ? { branding: { ...(brand ? { brand } : {}), ...(client ? { client } : {}) } } : {}),
    signedAt: new Date().toISOString()
  };
  const hex = await sha256Hex(JSON.stringify(core));
  return {
    ...core,
    integrity: {
      algorithm: "sha256",
      digest: `sha256-${hex}`
    }
  };
}

function buildSignOffCertificateHtml(receipt, report) {
  const isKo = state.settings.lang === "ko";
  const brand = receipt.branding?.brand || "ProofRun";
  const client = receipt.branding?.client || "";
  const heading = client ? `${brand} · ${client}` : brand;
  const issues = Array.isArray(report?.issues) ? report.issues : [];
  const rows = issues.length === 0
    ? `<tr><td colspan="3">${isKo ? "감지된 결함 없음 (PASS)" : "No defects detected (PASS)"}</td></tr>`
    : issues.slice(0, 20).map((iss) => `<tr>
        <td><strong>${escapeHtml(String(iss.severity || "").toUpperCase())}</strong></td>
        <td>${escapeHtml(isKo ? (iss.titleKo || iss.titleEn) : (iss.titleEn || iss.titleKo))}</td>
        <td><code>${escapeHtml(iss.selector || iss.target || "-")}</code></td>
      </tr>`).join("");

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escapeHtml(heading)} — QA Sign-Off Certificate</title>
  <style>
    body { margin: 0; padding: 32px 20px; background: #f8fafc; color: #0f172a; font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; }
    main { max-width: 820px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 28px; }
    header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid #e2e8f0; padding-bottom: 16px; margin-bottom: 20px; }
    h1 { margin: 0; font-size: 22px; }
    .meta { color: #475569; font-size: 13px; margin-top: 4px; }
    .pill { padding: 4px 12px; border-radius: 999px; font-weight: 800; font-size: 12px; }
    .pass { background: #ecfdf5; color: #047857; }
    .fail { background: #fef2f2; color: #b91c1c; }
    .digest { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 10px; padding: 12px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; word-break: break-all; margin: 16px 0; }
    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }
    th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid #e2e8f0; }
    th { font-size: 11.5px; text-transform: uppercase; color: #475569; }
    footer { margin-top: 24px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 12px; color: #64748b; display: flex; justify-content: space-between; }
    @media print { @page { size: A4; margin: 14mm; } body { background: #fff; padding: 0; } main { border: none; padding: 0; } }
  </style>
</head>
<body>
<main>
  <header>
    <div>
      <h1>${escapeHtml(heading)} · ${isKo ? "QA 승인 인증서" : "QA Sign-Off Certificate"}</h1>
      <div class="meta">${escapeHtml(receipt.target || "-")} · ${escapeHtml(receipt.signedAt)}</div>
    </div>
    <span class="pill ${receipt.verdict === "PASS" ? "pass" : "fail"}">${escapeHtml(receipt.verdict)} · ${receipt.healthScore}/100 (${escapeHtml(receipt.grade)})</span>
  </header>
  <div class="digest"><strong>PBP v1 SHA-256 Digest:</strong><br>${escapeHtml(receipt.integrity.digest)}</div>
  <table>
    <thead><tr><th>Severity</th><th>Finding</th><th>Target</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <footer>
    <span>Verified with ProofRun · Open Proof Bundle Protocol (PBP v1)</span>
    <span>https://solve-for-x-labs.github.io/proofrun/</span>
  </footer>
</main>
</body>
</html>
`;
}

function requestOriginsAndRunProbe() {
  if (!state.report?.origin) {
    showToast(t("clickIconHint"));
    return;
  }
  const origins = [`${state.report.origin}/*`];
  if (state.report.supabaseProjectUrl) {
    try {
      const sbOrigin = new URL(state.report.supabaseProjectUrl).origin;
      if (!origins.includes(`${sbOrigin}/*`)) origins.push(`${sbOrigin}/*`);
    } catch {}
  }

  // IMPORTANT (MV3 Rule #20): Call chrome.permissions.request() synchronously before any await!
  const permPromise = (typeof chrome !== "undefined" && chrome.permissions?.request)
    ? chrome.permissions.request({ origins })
    : Promise.resolve(true);

  const probeBtn = document.getElementById("probeBtn");
  const sbBtn = document.getElementById("sbProbeBtn");
  if (probeBtn) probeBtn.disabled = true;
  if (sbBtn) sbBtn.disabled = true;

  (async () => {
    try {
      const granted = await permPromise;
      if (!granted) {
        showToast(t("permissionDenied"));
        return;
      }
      if (probeBtn) probeBtn.textContent = t("probingBtn");
      const resp = await sendRuntimeMessage({ type: "RUN_SECURITY_PROBE" });
      if (!resp?.ok || !resp.report) {
        showToast(resp?.error || "Security probe failed");
        return;
      }
      renderReport(resp.report);
      const count = Array.isArray(resp.probeFindings) ? resp.probeFindings.length : 0;
      showToast(count === 0 ? t("probeClean") : t("probeFound")(count));
    } finally {
      if (probeBtn) {
        probeBtn.disabled = false;
        probeBtn.textContent = t("probeSecurityBtn");
      }
      if (sbBtn) sbBtn.disabled = false;
    }
  })();
}

function requestOriginAndReAudit() {
  if (!state.report?.origin) {
    showToast(t("clickIconHint"));
    return;
  }
  // IMPORTANT (MV3 Rule #20): Call chrome.permissions.request() synchronously before any await!
  const permPromise = (typeof chrome !== "undefined" && chrome.permissions?.request)
    ? chrome.permissions.request({ origins: [`${state.report.origin}/*`] })
    : Promise.resolve(true);

  (async () => {
    const granted = await permPromise;
    if (!granted) {
      showToast(t("clickIconHint"));
      return;
    }
    const resp = await sendRuntimeMessage({ type: "RE_AUDIT_TAB", tabId: state.report.tabId, showPins: state.pinsVisible });
    if (resp?.ok && resp.report) {
      renderReport(resp.report);
    } else {
      showToast(resp?.error || t("clickIconHint"));
    }
  })();
}

function buildPickedElementPrompt(picked, note = "", { tool = state.settings.aiTool, lang = state.settings.lang } = {}) {
  if (!picked) return "";
  const isKo = lang === "ko";
  const cleanNote = String(note || "").trim();
  const header = isKo
    ? `[ProofRun 선택 요소 수정 요청 · ${tool}]`
    : `[ProofRun Picked Element Fix · ${tool}]`;
  const lines = [header];
  if (cleanNote) {
    lines.push(isKo ? `요청 사항: ${cleanNote}` : `Requested change: ${cleanNote}`);
  } else {
    lines.push(isKo ? "요청 사항: 아래 선택된 UI 요소의 레이아웃·가독성·동작 문제를 점검하고 수정해 주세요." : "Requested change: Inspect and fix layout, readability, or behavior issues on this selected element.");
  }
  lines.push("");
  lines.push(`Page: ${picked.pageUrl || state.report?.url || "-"}`);
  lines.push(`Selector: ${picked.selector || picked.tag || "element"}`);
  if (picked.reactComponent) lines.push(`Component: <${picked.reactComponent}>`);
  if (picked.role) lines.push(`Role: ${picked.role}`);
  if (picked.text) lines.push(`Text: "${picked.text}"`);
  if (picked.rect) {
    lines.push(`Box: ${picked.rect.width}x${picked.rect.height} at (${picked.rect.x}, ${picked.rect.y}) in ${picked.viewport?.width || 0}x${picked.viewport?.height || 0}`);
  }
  if (picked.styles) {
    lines.push(`Styles: font=${picked.styles.fontSize}/${picked.styles.fontWeight}, color=${picked.styles.color}, bg=${picked.styles.backgroundColor}, pad=${picked.styles.padding}, display=${picked.styles.display}`);
  }
  if (picked.htmlSnippet) {
    lines.push(`HTML: ${picked.htmlSnippet}`);
  }
  const errs = Array.isArray(picked.runtimeErrors) ? picked.runtimeErrors : [];
  if (errs.length > 0) {
    lines.push("");
    lines.push(isKo ? "감지된 런타임·네트워크 오류:" : "Captured console & network errors:");
    for (const err of errs.slice(0, 5)) {
      lines.push(`- [${err.kind}] ${err.message}${err.source ? ` @ ${err.source}` : ""}`);
    }
  }
  lines.push("");
  lines.push(isKo
    ? "이 요소와 관련 파일만 최소 범위로 수정하고, 주변 레이아웃과 다른 기능은 건드리지 마세요."
    : "Make a minimal, targeted edit for this element and its component without breaking surrounding layout or flows.");
  return lines.join("\n");
}

function renderPickedElement(picked) {
  state.pickedElement = picked || null;
  const card = document.getElementById("pickedElementCard");
  if (!card) return;
  if (!picked) {
    card.hidden = true;
    return;
  }
  card.hidden = false;
  const selEl = document.getElementById("pickedSelector");
  if (selEl) selEl.textContent = picked.selector || picked.tag || "element";
  const compEl = document.getElementById("pickedCompBadge");
  if (compEl) {
    if (picked.reactComponent) {
      compEl.textContent = `<${picked.reactComponent}>`;
      compEl.hidden = false;
    } else {
      compEl.hidden = true;
    }
  }
  const dimsEl = document.getElementById("pickedDims");
  if (dimsEl && picked.rect) {
    dimsEl.textContent = `${picked.rect.width}×${picked.rect.height}`;
  }
  const errEl = document.getElementById("pickedErrChip");
  const errCount = Array.isArray(picked.runtimeErrors) ? picked.runtimeErrors.length : 0;
  if (errEl) {
    if (errCount > 0) {
      errEl.textContent = state.settings.lang === "ko" ? `오류 ${errCount}건` : `${errCount} errors`;
      errEl.hidden = false;
    } else {
      errEl.hidden = true;
    }
  }
}

function requestOriginAndTogglePicker() {
  const origin = state.report?.origin;
  const permPromise = (origin && typeof chrome !== "undefined" && chrome.permissions?.request)
    ? chrome.permissions.request({ origins: [`${origin}/*`] })
    : Promise.resolve(true);

  (async () => {
    const granted = await permPromise;
    if (!granted) {
      showToast(t("clickIconHint"));
      return;
    }
    const nextPicking = !state.picking;
    const resp = await sendRuntimeMessage({
      type: nextPicking ? "START_ELEMENT_PICKER" : "STOP_ELEMENT_PICKER",
      tabId: state.report?.tabId
    });
    if (resp?.ok) {
      state.picking = Boolean(resp.picking);
      applyI18n();
    } else {
      showToast(resp?.error || t("clickIconHint"));
    }
  })();
}

function selectCategoryTab(cat, { focusTab = false } = {}) {
  state.activeCategory = cat;
  const tabs = [...document.querySelectorAll('#categoryTabs [role="tab"]')];
  for (const tab of tabs) {
    const selected = tab.dataset.cat === cat;
    tab.setAttribute("aria-selected", String(selected));
    tab.tabIndex = selected ? 0 : -1;
    if (selected) {
      try { tab.scrollIntoView({ block: "nearest", inline: "nearest", container: "nearest" }); } catch {}
      if (focusTab) tab.focus();
    }
  }
  renderFindingsList();
}

function bindEvents() {
  document.getElementById("langBtn").addEventListener("click", async () => {
    state.settings.lang = state.settings.lang === "ko" ? "en" : "ko";
    applyI18n();
    if (state.report) renderReport(state.report);
    await saveSettings();
  });

  document.getElementById("themeBtn").addEventListener("click", async () => {
    const order = ["system", "dark", "light"];
    const next = order[(order.indexOf(state.settings.theme) + 1) % order.length];
    state.settings.theme = next;
    applyTheme(next);
    await saveSettings();
  });

  const dialog = document.getElementById("settingsDialog");
  document.getElementById("settingsBtn").addEventListener("click", () => {
    document.getElementById("brandInput").value = state.settings.brand || "";
    document.getElementById("clientInput").value = state.settings.client || "";
    document.getElementById("themeSelect").value = state.settings.theme || "system";
    dialog.showModal();
  });
  document.getElementById("closeSettingsBtn").addEventListener("click", () => dialog.close());
  document.getElementById("resetSettingsBtn").addEventListener("click", async () => {
    state.settings.brand = "";
    state.settings.client = "";
    state.settings.theme = "system";
    document.getElementById("brandInput").value = "";
    document.getElementById("clientInput").value = "";
    document.getElementById("themeSelect").value = "system";
    applyTheme("system");
    applyI18n();
    await saveSettings();
    showToast(t("settingsSaved"));
  });
  document.getElementById("settingsForm").addEventListener("submit", async () => {
    state.settings.brand = document.getElementById("brandInput").value.trim().slice(0, 40);
    state.settings.client = document.getElementById("clientInput").value.trim().slice(0, 40);
    state.settings.theme = document.getElementById("themeSelect").value || "system";
    applyTheme(state.settings.theme);
    applyI18n();
    await saveSettings();
    showToast(t("settingsSaved"));
  });

  document.getElementById("emptyAuditBtn").addEventListener("click", async () => {
    const resp = await sendRuntimeMessage({ type: "RE_AUDIT_TAB", showPins: true });
    if (resp?.ok && resp.report) renderReport(resp.report);
    else showToast(t("clickIconHint"));
  });

  document.getElementById("reAuditBtn").addEventListener("click", requestOriginAndReAudit);
  document.getElementById("pickElementBtn")?.addEventListener("click", requestOriginAndTogglePicker);
  document.getElementById("clearPickedBtn")?.addEventListener("click", () => renderPickedElement(null));
  const copyPickedPromptAction = async () => {
    if (!state.pickedElement) return;
    const note = document.getElementById("pickedNoteInput")?.value || "";
    const text = buildPickedElementPrompt(state.pickedElement, note);
    try {
      await navigator.clipboard.writeText(text);
      showToast(t("copiedToast"));
    } catch {}
  };
  document.getElementById("copyPickedFixBtn")?.addEventListener("click", copyPickedPromptAction);
  document.getElementById("pickedNoteInput")?.addEventListener("keydown", (ev) => {
    if (ev.key === "Enter" && !ev.shiftKey) {
      ev.preventDefault();
      if (ev.isComposing || ev.keyCode === 229) return;
      copyPickedPromptAction();
    }
  });
  document.getElementById("probeBtn").addEventListener("click", requestOriginsAndRunProbe);
  document.getElementById("sbProbeBtn").addEventListener("click", requestOriginsAndRunProbe);

  document.getElementById("togglePinsBtn").addEventListener("click", async () => {
    state.pinsVisible = !state.pinsVisible;
    applyI18n();
    await sendRuntimeMessage({ type: "TOGGLE_PINS", visible: state.pinsVisible, tabId: state.report?.tabId });
  });

  const tabs = [...document.querySelectorAll('#categoryTabs [role="tab"]')];
  tabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => selectCategoryTab(tab.dataset.cat));
    tab.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight") {
        ev.preventDefault();
        selectCategoryTab(tabs[(idx + 1) % tabs.length].dataset.cat, { focusTab: true });
      } else if (ev.key === "ArrowLeft") {
        ev.preventDefault();
        selectCategoryTab(tabs[(idx - 1 + tabs.length) % tabs.length].dataset.cat, { focusTab: true });
      } else if (ev.key === "Home") {
        ev.preventDefault();
        selectCategoryTab(tabs[0].dataset.cat, { focusTab: true });
      } else if (ev.key === "End") {
        ev.preventDefault();
        selectCategoryTab(tabs[tabs.length - 1].dataset.cat, { focusTab: true });
      }
    });
  });

  document.getElementById("aiToolSelect").addEventListener("change", async (ev) => {
    state.settings.aiTool = ev.target.value;
    if (state.report) {
      document.getElementById("promptPreview").textContent = buildFixPromptText(state.report);
    }
    await saveSettings();
  });

  document.getElementById("copyPromptBtn").addEventListener("click", async () => {
    if (!state.report) return;
    try {
      await navigator.clipboard.writeText(buildFixPromptText(state.report));
      showToast(t("copiedToast"));
    } catch {}
  });

  document.getElementById("downloadCardBtn").addEventListener("click", async () => {
    if (!state.report) return;
    const dataUrl = renderQaCardDataUrl(state.report);
    const res = await fetch(dataUrl);
    const blob = await res.blob();
    triggerDownload("proofrun-qa-card.png", blob, "image/png");
    showToast(t("cardDownloaded"));
  });

  document.getElementById("downloadReceiptBtn").addEventListener("click", async () => {
    if (!state.report) return;
    const receipt = await buildCanonicalReceipt(state.report);
    triggerDownload("proofrun-signoff.json", JSON.stringify(receipt, null, 2) + "\n", "application/json");
    showToast(t("receiptDownloaded"));
  });

  document.getElementById("downloadCertBtn").addEventListener("click", async () => {
    if (!state.report) return;
    const receipt = await buildCanonicalReceipt(state.report);
    const html = buildSignOffCertificateHtml(receipt, state.report);
    triggerDownload("proofrun-signoff-certificate.html", html, "text/html");
    showToast(t("certDownloaded"));
  });

  if (typeof chrome !== "undefined" && chrome.runtime?.onMessage) {
    chrome.runtime.onMessage.addListener((message) => {
      if (message?.type === "AUDIT_UPDATED" && message.report) {
        state.selectedPinIndex = null;
        renderReport(message.report);
      } else if (message?.type === "PIN_SELECTED" && message.pinIndex) {
        state.selectedPinIndex = Number(message.pinIndex);
        selectCategoryTab("all");
        const activeCard = document.querySelector(`.finding-card[data-pin-index="${state.selectedPinIndex}"]`);
        activeCard?.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else if (message?.type === "ELEMENT_PICKED" && message.picked) {
        state.picking = false;
        applyI18n();
        renderPickedElement(message.picked);
        document.getElementById("pickedNoteInput")?.focus();
      } else if (message?.type === "PICKER_CANCELLED") {
        state.picking = false;
        applyI18n();
      } else if (message?.type === "FLOW_UPDATED" && message.flowState) {
        state.flowState = { ...state.flowState, ...message.flowState };
        renderFlowState();
      }
    });
  }

  // Mode tabs (Page Audit | Record Flow)
  const modeTabs = [...document.querySelectorAll('#modeTabs [role="tab"]')];
  modeTabs.forEach((tab, idx) => {
    tab.addEventListener("click", () => selectWorkspaceMode(tab.dataset.mode));
    tab.addEventListener("keydown", (ev) => {
      if (ev.key === "ArrowRight" || ev.key === "ArrowLeft") {
        ev.preventDefault();
        const nextIdx = (idx + 1) % modeTabs.length;
        selectWorkspaceMode(modeTabs[nextIdx].dataset.mode, { focusTab: true });
      }
    });
  });

  document.getElementById("flowNameInput").addEventListener("input", (ev) => {
    state.flowState.name = ev.target.value.trim() || "Checkout Flow";
    sendRuntimeMessage({ type: "SAVE_FLOW_STATE", flowState: state.flowState });
  });

  document.getElementById("recToggleBtn").addEventListener("click", requestOriginAndToggleRecording);
  document.getElementById("replayFlowBtn").addEventListener("click", requestOriginAndReplayFlow);

  document.getElementById("clearFlowBtn").addEventListener("click", async () => {
    state.flowState = {
      recording: false,
      name: document.getElementById("flowNameInput").value.trim() || "Checkout Flow",
      startUrl: state.report?.url || "",
      steps: [],
      lastReplay: null
    };
    await sendRuntimeMessage({ type: "SAVE_FLOW_STATE", flowState: state.flowState });
    renderFlowState();
  });

  document.getElementById("addAssertBtn").addEventListener("click", async () => {
    const input = document.getElementById("assertTextInput");
    const txt = (input?.value || "").trim();
    if (!txt) return;
    const step = {
      id: `step-${state.flowState.steps.length + 1}`,
      action: "assert-text",
      label: `Assert "${txt}"`,
      text: txt
    };
    state.flowState.steps = [...state.flowState.steps, step];
    state.flowState.startUrl = state.flowState.startUrl || state.report?.url || "";
    input.value = "";
    await sendRuntimeMessage({ type: "SAVE_FLOW_STATE", flowState: state.flowState });
    renderFlowState();
  });

  document.getElementById("addCheckpointBtn").addEventListener("click", async () => {
    const step = {
      id: `step-${state.flowState.steps.length + 1}`,
      action: "audit-checkpoint",
      label: `QA Checkpoint #${state.flowState.steps.length + 1}`
    };
    state.flowState.steps = [...state.flowState.steps, step];
    state.flowState.startUrl = state.flowState.startUrl || state.report?.url || "";
    await sendRuntimeMessage({ type: "SAVE_FLOW_STATE", flowState: state.flowState });
    renderFlowState();
  });

  document.getElementById("downloadFlowBtn").addEventListener("click", () => {
    const payload = buildExportFlowJson();
    triggerDownload("proofrun-flow.json", JSON.stringify(payload, null, 2) + "\n", "application/json");
    showToast(t("flowDownloaded"));
  });

  document.getElementById("copyPlaywrightBtn").addEventListener("click", async () => {
    const code = buildPlaywrightSpecFromFlow(buildExportFlowJson());
    try {
      await navigator.clipboard.writeText(code);
      showToast(t("pwCopied"));
    } catch {}
  });
}

function selectWorkspaceMode(mode, { focusTab = false } = {}) {
  state.activeMode = mode === "flow" ? "flow" : "audit";
  const auditPanel = document.getElementById("auditModePanel");
  const flowPanel = document.getElementById("flowModePanel");
  if (auditPanel) auditPanel.hidden = state.activeMode !== "audit";
  if (flowPanel) flowPanel.hidden = state.activeMode !== "flow";
  for (const tab of document.querySelectorAll('#modeTabs [role="tab"]')) {
    const sel = tab.dataset.mode === state.activeMode;
    tab.setAttribute("aria-selected", String(sel));
    tab.tabIndex = sel ? 0 : -1;
    if (sel && focusTab) tab.focus();
  }
  if (state.activeMode === "flow") renderFlowState();
}

function formatLocatorLabel(loc) {
  if (!loc) return "";
  if (loc.testId) return `testid="${loc.testId}"`;
  if (loc.role && loc.name) return `role="${loc.role}" · "${loc.name}"`;
  if (loc.label) return `label="${loc.label}"`;
  if (loc.placeholder) return `placeholder="${loc.placeholder}"`;
  if (loc.text) return `text="${loc.text}"`;
  return loc.cssFallback || "";
}

function buildExportFlowJson() {
  return {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-flow",
    name: (document.getElementById("flowNameInput")?.value || state.flowState.name || "Checkout Flow").trim(),
    startUrl: state.flowState.startUrl || state.report?.url || "https://example.com/",
    createdAt: new Date().toISOString(),
    steps: state.flowState.steps.map((s, idx) => ({
      ...s,
      id: `step-${idx + 1}`
    }))
  };
}

function formatPwLocator(loc) {
  if (!loc) return 'page.locator("body")';
  if (loc.testId) return `page.getByTestId(${JSON.stringify(loc.testId)})`;
  if (loc.role && loc.name) return `page.getByRole(${JSON.stringify(loc.role)}, { name: ${JSON.stringify(loc.name)} })`;
  if (loc.label) return `page.getByLabel(${JSON.stringify(loc.label)})`;
  if (loc.placeholder) return `page.getByPlaceholder(${JSON.stringify(loc.placeholder)})`;
  if (loc.text) return `page.getByText(${JSON.stringify(loc.text)})`;
  if (loc.cssFallback) return `page.locator(${JSON.stringify(loc.cssFallback)})`;
  return 'page.locator("body")';
}

function buildPlaywrightSpecFromFlow(flow) {
  const lines = [
    'import { test, expect } from "@playwright/test";',
    "",
    `test(${JSON.stringify(flow.name || "Vibe Flow")}, async ({ page }) => {`
  ];
  if (flow.startUrl) lines.push(`  await page.goto(${JSON.stringify(flow.startUrl)});`);
  let secretIdx = 1;
  for (const step of flow.steps || []) {
    if (step.action === "navigate") {
      lines.push(`  await page.goto(${JSON.stringify(step.url || "")});`);
    } else if (step.action === "click") {
      lines.push(`  await ${formatPwLocator(step.locator)}.click();`);
    } else if (step.action === "fill") {
      let expr = JSON.stringify(step.value || "");
      if (step.redacted) {
        const envName = step.envVar || `PROOFRUN_SECRET_${secretIdx++}`;
        expr = `process.env.${envName} ?? ""`;
      }
      lines.push(`  await ${formatPwLocator(step.locator)}.fill(${expr});`);
    } else if (step.action === "select") {
      lines.push(`  await ${formatPwLocator(step.locator)}.selectOption(${JSON.stringify(step.value || "")});`);
    } else if (step.action === "press") {
      lines.push(`  await page.keyboard.press(${JSON.stringify(step.key || "Enter")});`);
    } else if (step.action === "assert-text" || step.action === "wait-text") {
      lines.push(`  await expect(page.getByText(${JSON.stringify(step.text || "")})).toBeVisible();`);
    } else if (step.action === "assert-url") {
      lines.push(`  await expect(page).toHaveURL(new RegExp(${JSON.stringify(String(step.url || "").replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))}));`);
    } else if (step.action === "audit-checkpoint") {
      lines.push(`  // ProofRun checkpoint: ${step.label || "QA Checkpoint"}`);
      lines.push('  await expect(page.locator("body")).toBeVisible();');
    }
  }
  lines.push("});", "");
  return lines.join("\n");
}

function renderFlowState() {
  const recBtn = document.getElementById("recToggleBtn");
  const recBadge = document.getElementById("recBadge");
  const list = document.getElementById("flowStepsList");
  if (!list) return;

  if (recBtn) recBtn.textContent = state.flowState.recording ? t("stopRecBtn") : t("startRecBtn");
  if (recBadge) recBadge.hidden = !state.flowState.recording;

  list.innerHTML = "";
  const steps = Array.isArray(state.flowState.steps) ? state.flowState.steps : [];
  if (steps.length === 0) {
    const empty = document.createElement("div");
    empty.className = "finding-card";
    empty.textContent = t("flowEmpty");
    list.appendChild(empty);
    return;
  }

  const replayMap = new Map();
  for (const r of state.flowState.lastReplay?.stepResults || []) {
    replayMap.set(r.index, r);
  }

  steps.forEach((step, idx) => {
    const rep = replayMap.get(idx + 1);
    const card = document.createElement("article");
    card.className = "finding-card";

    const top = document.createElement("div");
    top.className = "step-card-row";
    const head = document.createElement("div");
    head.className = "finding-head";
    const num = document.createElement("span");
    num.className = `pin-badge ${rep ? (rep.status === "PASSED" ? "minor" : "blocker") : "minor"}`;
    num.textContent = `#${idx + 1}`;
    const act = document.createElement("span");
    act.className = `sev-tag ${step.redacted ? "major" : "minor"}`;
    act.textContent = step.action;
    head.append(num, act);

    if (rep) {
      const stPill = document.createElement("span");
      stPill.className = `verdict-pill ${rep.status === "PASSED" ? "pass" : "fail"}`;
      stPill.textContent = rep.matchedBy ? `${rep.status} · ${rep.matchedBy}` : rep.status;
      head.appendChild(stPill);
    }

    const delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.className = "mini-btn";
    delBtn.setAttribute("aria-label", `Remove step ${idx + 1}`);
    delBtn.textContent = "✕";
    delBtn.addEventListener("click", async () => {
      state.flowState.steps = state.flowState.steps.filter((_, i) => i !== idx);
      await sendRuntimeMessage({ type: "SAVE_FLOW_STATE", flowState: state.flowState });
      renderFlowState();
    });
    top.append(head, delBtn);

    const title = document.createElement("div");
    title.className = "finding-title";
    title.textContent = step.label || step.action;

    const locText = step.redacted
      ? `Redacted (${step.envVar || "$PROOFRUN_SECRET"}) · ${formatLocatorLabel(step.locator)}`
      : (formatLocatorLabel(step.locator) || step.text || step.url || "");
    const locEl = locText ? document.createElement("div") : null;
    if (locEl) {
      locEl.className = "step-loc-pill";
      locEl.textContent = locText;
    }

    card.append(top, title);
    if (locEl) card.appendChild(locEl);
    if (rep?.error) {
      const errEl = document.createElement("p");
      errEl.className = "finding-fix";
      errEl.textContent = rep.error;
      card.appendChild(errEl);
    }
    list.appendChild(card);
  });
}

function requestOriginAndToggleRecording() {
  const origin = state.report?.origin;
  const permPromise = (origin && typeof chrome !== "undefined" && chrome.permissions?.request)
    ? chrome.permissions.request({ origins: [`${origin}/*`] })
    : Promise.resolve(true);

  (async () => {
    const granted = await permPromise;
    if (!granted) {
      showToast(t("clickIconHint"));
      return;
    }
    const msgType = state.flowState.recording ? "STOP_RECORDING" : "START_RECORDING";
    const resp = await sendRuntimeMessage({
      type: msgType,
      tabId: state.report?.tabId,
      name: document.getElementById("flowNameInput")?.value?.trim() || "Checkout Flow"
    });
    if (resp?.ok && resp.flowState) {
      state.flowState = { ...state.flowState, ...resp.flowState, lastReplay: null };
      renderFlowState();
    } else {
      showToast(resp?.error || t("clickIconHint"));
    }
  })();
}

function requestOriginAndReplayFlow() {
  if (!state.flowState.steps.length) {
    showToast(t("flowEmpty"));
    return;
  }
  const origin = state.report?.origin;
  const permPromise = (origin && typeof chrome !== "undefined" && chrome.permissions?.request)
    ? chrome.permissions.request({ origins: [`${origin}/*`] })
    : Promise.resolve(true);

  (async () => {
    const granted = await permPromise;
    if (!granted) {
      showToast(t("clickIconHint"));
      return;
    }
    const payload = buildExportFlowJson();
    const resp = await sendRuntimeMessage({ type: "REPLAY_FLOW", tabId: state.report?.tabId, flow: payload });
    if (resp?.ok && resp.replay) {
      state.flowState.lastReplay = resp.replay;
      renderFlowState();
      showToast(resp.replay.ok
        ? t("replayPass")(resp.replay.stepsTotal)
        : t("replayFail")(resp.replay.stepsPassed, resp.replay.stepsTotal));
    } else {
      showToast(resp?.error || t("clickIconHint"));
    }
  })();
}

async function init() {
  bindEvents();
  await loadSettings();
  const [auditResp, flowResp] = await Promise.all([
    sendRuntimeMessage({ type: "GET_LATEST_AUDIT" }),
    sendRuntimeMessage({ type: "GET_RECORDED_FLOW" })
  ]);
  if (auditResp?.ok && auditResp.report) {
    renderReport(auditResp.report);
  }
  if (flowResp?.ok && flowResp.flowState) {
    state.flowState = { ...state.flowState, ...flowResp.flowState };
    const nameEl = document.getElementById("flowNameInput");
    if (nameEl && state.flowState.name) nameEl.value = state.flowState.name;
    renderFlowState();
  }
}

globalThis.__PROOFRUN_SIDEPANEL__ = {
  setReport: renderReport,
  setPickedElement: renderPickedElement,
  buildPickedElementPrompt,
  setFlowState: (fs) => { state.flowState = { ...state.flowState, ...fs }; renderFlowState(); },
  selectWorkspaceMode,
  buildExportFlowJson,
  buildPlaywrightSpecFromFlow,
  buildFixPromptText,
  buildCanonicalReceipt,
  renderQaCardDataUrl
};

init();
