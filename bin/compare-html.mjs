function safeJsonForScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => ({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029"
  })[ch]);
}

function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

export function renderCompareHtml(payload, { defaultLang = "ko" } = {}) {
  const initialLang = defaultLang === "en" ? "en" : "ko";
  const clientData = safeJsonForScript({
    initialLang,
    verdict: payload.verdict,
    beforeLabel: payload.beforeLabel,
    afterLabel: payload.afterLabel,
    prMarkdownKo: payload.prMarkdownKo,
    prMarkdownEn: payload.prMarkdownEn,
    fixPromptKo: payload.fixPromptKo || null,
    fixPromptEn: payload.fixPromptEn || null,
    surfaces: payload.surfaces
  });

  return `<!doctype html>
<html lang="${initialLang}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <script>
    try {
      var s = localStorage.getItem("proofrun-theme");
      if (s === "dark") document.querySelector('meta[name="color-scheme"]').content = "dark";
    } catch (e) {}
  </script>
  <title>ProofRun · ${escapeHtml(payload.afterLabel || "Visual Diff")}</title>
  <style>
    :root {
      color-scheme: light;
      --bg: #ffffff;
      --stage: #f7f8fa;
      --track: #f2f4f6;
      --line: #e5e8eb;
      --line-strong: #d1d6db;
      --ink: #191f28;
      --ink-2: #4e5968;
      --ink-3: #8b95a1;
      --accent: #3182f6;
      --accent-hover: #1b64da;
      --pass: #00a86b;
      --fail: #e53935;
      --fail-bg: #fff5f5;
      --shadow-frame: 0 12px 32px rgba(15, 23, 42, .08);
      --shadow-pill: 0 1px 2px rgba(15, 23, 42, .08);
    }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) {
      color-scheme: dark;
      --bg: #111315;
      --stage: #181b1f;
      --track: #22262c;
      --line: #2a2f37;
      --line-strong: #3a414b;
      --ink: #f2f4f7;
      --ink-2: #b4bcc8;
      --ink-3: #7d8694;
      --accent: #4c94ff;
      --accent-hover: #3182f6;
      --pass: #22c58b;
      --fail: #f87171;
      --fail-bg: #2a181a;
      --shadow-frame: 0 14px 36px rgba(0, 0, 0, .45);
      --shadow-pill: 0 1px 2px rgba(0, 0, 0, .4);
    }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    html, body { height: 100%; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 14px/1.5 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif;
      word-break: keep-all;
      -webkit-font-smoothing: antialiased;
      display: flex;
      flex-direction: column;
    }

    .topbar {
      height: 52px; flex-shrink: 0;
      border-bottom: 1px solid var(--line);
      background: var(--bg);
      padding: 0 20px;
      display: flex; align-items: center; justify-content: space-between; gap: 12px;
    }
    .tb-left, .tb-center, .tb-right { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .brand { font-size: 15px; font-weight: 800; letter-spacing: -.03em; white-space: nowrap; }
    .stat-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12.5px; font-weight: 700; padding: 4px 10px; border-radius: 999px;
      background: var(--track); color: var(--ink-2); white-space: nowrap;
    }
    .stat-pill.fail { background: var(--fail-bg); color: var(--fail); }
    .dot { width: 6px; height: 6px; border-radius: 999px; background: var(--pass); display: inline-block; }
    .dot.fail { background: var(--fail); }

    .segmented { display: inline-flex; gap: 2px; padding: 3px; background: var(--track); border-radius: 9px; }
    .seg-btn {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 7px; padding: 5px 11px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
    }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }

    button {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 8px; padding: 6px 10px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
    }
    button:hover { background: var(--track); color: var(--ink); }
    button:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.btn-primary { background: var(--ink); color: var(--bg); padding: 6px 12px; }
    button.btn-primary:hover { opacity: .88; background: var(--ink); color: var(--bg); }
    .icon-btn { width: 30px; height: 30px; padding: 0; justify-content: center; }

    .workspace {
      flex: 1 1 auto;
      background: var(--stage);
      padding: 20px;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 16px;
      min-height: 0;
    }

    .compare-frame {
      position: relative;
      display: inline-block;
      max-width: min(100%, 1280px);
      max-height: calc(100vh - 116px);
      border-radius: 12px;
      overflow: hidden;
      background: #ffffff;
      border: 1px solid var(--line);
      box-shadow: var(--shadow-frame);
      user-select: none;
      touch-action: none;
      --split: 50%;
    }
    .compare-frame img {
      display: block;
      max-width: 100%;
      max-height: calc(100vh - 116px);
      width: auto;
      height: auto;
      pointer-events: none;
    }
    .layer-before {
      position: absolute; inset: 0;
      clip-path: inset(0 calc(100% - var(--split)) 0 0);
    }
    .layer-before img { width: 100%; height: 100%; object-fit: cover; object-position: top left; }
    .divider {
      position: absolute; top: 0; bottom: 0; left: var(--split);
      width: 2px; background: var(--accent); transform: translateX(-1px);
      pointer-events: none;
    }
    .handle {
      position: absolute; top: 50%; left: var(--split);
      transform: translate(-50%, -50%);
      width: 36px; height: 36px; border-radius: 999px;
      background: #ffffff; color: #191f28;
      border: 1px solid rgba(15, 23, 42, .14);
      box-shadow: 0 4px 14px rgba(15, 23, 42, .18);
      display: flex; align-items: center; justify-content: center;
      cursor: ew-resize;
    }
    .corner-tag {
      position: absolute; bottom: 12px;
      padding: 3px 9px; border-radius: 6px;
      background: rgba(25, 31, 40, .74); color: #ffffff;
      font-size: 11.5px; font-weight: 600; letter-spacing: .01em;
      pointer-events: none; transition: opacity .15s ease;
    }
    .corner-tag.left { left: 12px; }
    .corner-tag.right { right: 12px; }
    .compare-frame.dragging .corner-tag { opacity: 0; }
    .range-a11y {
      position: absolute; inset: 0; width: 100%; height: 100%;
      margin: 0; opacity: 0; cursor: ew-resize;
    }
    .compare-frame:has(.range-a11y:focus-visible) {
      outline: 2px solid var(--accent);
      outline-offset: 3px;
    }

    .side-grid {
      width: 100%; max-width: 1360px;
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px;
      align-items: start;
    }
    .side-col { display: flex; flex-direction: column; gap: 8px; align-items: center; }
    .side-label { font-size: 12px; font-weight: 600; color: var(--ink-3); }
    .shot-btn {
      padding: 0; border-radius: 12px; overflow: hidden;
      border: 1px solid var(--line); background: #ffffff;
      box-shadow: var(--shadow-frame); cursor: zoom-in;
      max-width: 100%;
    }
    .shot-btn:hover { background: #ffffff; }
    .shot-btn img { display: block; max-width: 100%; max-height: calc(100vh - 150px); width: auto; height: auto; }

    .issues-bar {
      width: 100%; max-width: 1040px;
      background: var(--bg); border: 1px solid var(--line);
      border-radius: 12px; padding: 12px 16px;
      display: flex; flex-direction: column; gap: 8px;
    }
    .issue-item {
      display: flex; align-items: baseline; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      font-size: 13px; border-left: 3px solid var(--fail); padding-left: 10px;
    }
    .issue-item strong { color: var(--fail); font-weight: 700; }
    .issue-item code { font: 12px ui-monospace, monospace; color: var(--ink-3); overflow-wrap: anywhere; }
    .fix-prompt-wrap {
      margin-top: 6px; padding-top: 10px; border-top: 1px solid var(--line);
      display: flex; flex-direction: column; gap: 8px;
    }
    .fix-prompt-head {
      display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap;
    }
    .copy-wrap { position: relative; display: inline-flex; align-items: center; gap: 8px; }
    .copy-btn-accent {
      background: var(--accent); color: #ffffff; padding: 6px 12px;
      min-inline-size: 24px; min-block-size: 30px;
    }
    .copy-btn-accent:hover { background: var(--accent-hover); color: #ffffff; }
    .copy-tip {
      font-size: 12px; font-weight: 600; color: var(--pass);
      opacity: 0; transition: opacity .15s ease;
    }
    .copy-tip.visible { opacity: 1; }
    .copy-tip.failed { color: var(--fail); }
    .fix-prompt-details summary {
      cursor: pointer; font-size: 12.5px; font-weight: 600; color: var(--ink-2);
    }
    .fix-prompt-pre {
      margin: 8px 0 0; padding: 10px 12px; border-radius: 8px;
      background: var(--stage); border: 1px solid var(--line);
      font: 12px/1.55 ui-monospace, SFMono-Regular, Menlo, monospace;
      color: var(--ink); white-space: pre-wrap; overflow-x: auto; max-height: 220px;
    }
    .toast {
      position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
      background: var(--ink); color: var(--bg); padding: 8px 16px;
      border-radius: 999px; font-size: 12.5px; font-weight: 600;
      opacity: 0; pointer-events: none; transition: opacity .15s ease;
    }
    .toast.visible { opacity: 1; }
    @media (prefers-reduced-motion: reduce) {
      .copy-tip, .toast, .corner-tag { transition: none; }
    }

    dialog.lightbox {
      max-width: min(95vw, 1360px); max-height: 92vh;
      border: 1px solid var(--line); border-radius: 14px; padding: 14px;
      background: var(--bg); color: var(--ink); box-shadow: 0 24px 60px rgba(0,0,0,.22);
    }
    dialog.lightbox:modal { overscroll-behavior: contain; }
    dialog.lightbox::backdrop { background: rgba(15, 23, 42, .56); backdrop-filter: blur(4px); overflow: hidden; overscroll-behavior: contain; }
    .lb-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .lb-head h1 { margin: 0; font-size: 14px; font-weight: 700; }
    .lb-img { max-width: 100%; max-height: 80vh; display: block; margin: 0 auto; border-radius: 8px; background: #fff; border: 1px solid var(--line); }

    @media (max-width: 820px) {
      .topbar { height: auto; padding: 10px 12px; flex-wrap: wrap; }
      .side-grid { grid-template-columns: 1fr; }
      .workspace { padding: 12px; }
    }
  </style>
</head>
<body>
<header class="topbar">
  <div class="tb-left">
    <span class="brand">ProofRun</span>
    <span class="stat-pill" id="statPill"><span class="dot" id="statDot"></span><span id="statText"></span></span>
  </div>
  <div class="tb-center">
    <div class="segmented" role="tablist" id="modeTabs">
      <button type="button" class="seg-btn" role="tab" aria-selected="true" data-mode="slider" data-i18n="mSlider">슬라이더</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="side" data-i18n="mSide">나란히</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="diff" data-i18n="mDiff">차이 강조</button>
    </div>
    <div class="segmented" role="tablist" id="surfaceTabs"></div>
  </div>
  <div class="tb-right">
    <button type="button" id="copyPrBtn" class="btn-primary" data-i18n="copyPr">PR 복사</button>
    <button type="button" id="langBtn">EN</button>
    <button type="button" id="themeBtn" class="icon-btn" aria-label="테마 전환">
      <svg id="themeIcon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
    </button>
  </div>
</header>

<main class="workspace">
  <div id="stageMount" style="width:100%;display:flex;justify-content:center"></div>
  <section id="issuesBar" class="issues-bar" hidden></section>
</main>

<dialog id="lightbox" class="lightbox" closedby="any" aria-labelledby="lbTitle">
  <div class="lb-head">
    <h1 id="lbTitle">Screen</h1>
    <form method="dialog"><button type="submit" autofocus data-i18n="closeBtn">닫기</button></form>
  </div>
  <img id="lbImg" class="lb-img" alt="">
</dialog>

<div id="toast" class="toast" role="status" aria-live="polite"></div>

<script>
const DATA = ${clientData};
const COPY = {
  ko: {
    mSlider: "슬라이더",
    mSide: "나란히",
    mDiff: "차이 강조",
    copyPr: "PR 복사",
    copyFix: "AI 수정 프롬프트 복사",
    previewFix: "프롬프트 미리보기",
    fixCopied: "AI 수정 프롬프트 복사됨",
    copyFailed: "복사 실패",
    closeBtn: "닫기",
    copied: "PR 마크다운 복사됨",
    unchanged: "변경 없음",
    changed: "변경",
    blank: "빈 화면",
    overflow: "가로 넘침",
    errors: "오류",
    before: "Before",
    after: "After"
  },
  en: {
    mSlider: "Slider",
    mSide: "Side by side",
    mDiff: "Diff",
    copyPr: "Copy PR",
    copyFix: "Copy AI Fix Prompt",
    previewFix: "Preview prompt",
    fixCopied: "AI Fix Prompt copied",
    copyFailed: "Copy failed",
    closeBtn: "Close",
    copied: "PR markdown copied",
    unchanged: "No visual change",
    changed: "changed",
    blank: "Blank screen",
    overflow: "Overflow",
    errors: "errors",
    before: "Before",
    after: "After"
  }
};

let lang = DATA.initialLang || "ko";
let mode = "slider";
let activeIdx = 0;
let splitPct = 50;

const themeMeta = document.querySelector('meta[name="color-scheme"]');
function syncThemeIcon() {
  const isDark = themeMeta.content === "dark";
  document.getElementById("themeIcon").innerHTML = isDark
    ? '<circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/>'
    : '<path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/>';
}
document.getElementById("themeBtn").addEventListener("click", () => {
  const next = themeMeta.content === "dark" ? "light" : "dark";
  themeMeta.content = next;
  try { localStorage.setItem("proofrun-theme", next); } catch {}
  syncThemeIcon();
});

let toastTimer = null;
let lastStatusMsg = "";
function showToast(msg) {
  const el = document.getElementById("toast");
  clearTimeout(toastTimer);
  let out = msg;
  if (out === lastStatusMsg) out += "\\u00A0";
  lastStatusMsg = out;
  el.textContent = "";
  requestAnimationFrame(() => {
    el.textContent = out;
    el.classList.add("visible");
  });
  toastTimer = setTimeout(() => {
    el.classList.remove("visible");
    el.textContent = "";
  }, 1800);
}

function legacyCopy(text) {
  const prev = document.activeElement;
  const field = Object.assign(document.createElement("textarea"), { value: text });
  field.setAttribute("readonly", "");
  field.style.cssText = "position:fixed;inset-block-start:0;opacity:0";
  document.body.append(field);
  field.select();
  try { return document.execCommand("copy"); } finally {
    field.remove();
    prev?.focus?.({ preventScroll: true });
  }
}

async function copyTextSafe(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return legacyCopy(text);
  }
}

function renderSurfaceTabs() {
  const wrap = document.getElementById("surfaceTabs");
  wrap.innerHTML = "";
  if (DATA.surfaces.length <= 1) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  DATA.surfaces.forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === activeIdx));
    const dot = document.createElement("span");
    dot.className = "dot" + (s.ok ? "" : " fail");
    btn.append(dot, document.createTextNode(lang === "ko" ? s.labelKo : s.labelEn));
    btn.addEventListener("click", () => { activeIdx = idx; renderAll(); });
    wrap.appendChild(btn);
  });
}

function renderStatusPill(surface) {
  const pill = document.getElementById("statPill");
  const dot = document.getElementById("statDot");
  const text = document.getElementById("statText");
  const t = COPY[lang];
  pill.className = "stat-pill" + (surface.ok ? "" : " fail");
  dot.className = "dot" + (surface.ok ? "" : " fail");
  if (!surface.ok) {
    if (surface.afterBlank) text.textContent = t.blank;
    else if (surface.overflowPx > 2) text.textContent = t.overflow + " +" + surface.overflowPx + "px";
    else text.textContent = t.errors + " " + Math.max(1, (surface.issues || []).length);
  } else if (surface.diffPercent === 0) {
    text.textContent = t.unchanged;
  } else {
    text.textContent = surface.diffPercent + "% " + t.changed;
  }
}

function renderStage(surface) {
  const mount = document.getElementById("stageMount");
  mount.innerHTML = "";
  const t = COPY[lang];

  if (mode === "slider" && surface.beforeSrc && surface.afterSrc) {
    const frame = document.createElement("div");
    frame.className = "compare-frame";
    frame.style.setProperty("--split", splitPct + "%");

    const afterImg = document.createElement("img");
    afterImg.src = surface.afterSrc;
    afterImg.alt = t.after;

    const beforeWrap = document.createElement("div");
    beforeWrap.className = "layer-before";
    const beforeImg = document.createElement("img");
    beforeImg.src = surface.beforeSrc;
    beforeImg.alt = t.before;
    beforeWrap.appendChild(beforeImg);

    const divider = document.createElement("div");
    divider.className = "divider";
    const handle = document.createElement("div");
    handle.className = "handle";
    handle.innerHTML = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 18 3 12 9 6"/><polyline points="15 6 21 12 15 18"/></svg>';

    const tagL = document.createElement("span");
    tagL.className = "corner-tag left";
    tagL.textContent = t.before;
    const tagR = document.createElement("span");
    tagR.className = "corner-tag right";
    tagR.textContent = t.after;

    const slider = document.createElement("input");
    slider.type = "range";
    slider.min = "0";
    slider.max = "100";
    slider.step = "0.5";
    slider.value = String(splitPct);
    slider.className = "range-a11y";
    slider.setAttribute("aria-label", "Before After comparison slider");
    slider.setAttribute("aria-valuetext", Math.round(splitPct) + "% Before");
    slider.addEventListener("input", () => {
      splitPct = Number(slider.value);
      frame.style.setProperty("--split", splitPct + "%");
      slider.setAttribute("aria-valuetext", Math.round(splitPct) + "% Before");
    });
    slider.addEventListener("pointerdown", () => frame.classList.add("dragging"));
    slider.addEventListener("pointerup", () => frame.classList.remove("dragging"));
    slider.addEventListener("pointercancel", () => frame.classList.remove("dragging"));

    frame.append(afterImg, beforeWrap, divider, handle, tagL, tagR, slider);
    mount.appendChild(frame);
  } else if (mode === "side") {
    const grid = document.createElement("div");
    grid.className = "side-grid";
    for (const [label, src] of [[t.before, surface.beforeSrc], [t.after, surface.afterSrc]]) {
      const col = document.createElement("div");
      col.className = "side-col";
      const sp = document.createElement("span");
      sp.className = "side-label";
      sp.textContent = label;
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "shot-btn";
      const img = document.createElement("img");
      img.src = src;
      img.alt = label;
      btn.appendChild(img);
      btn.addEventListener("click", () => openLightbox(label, src));
      col.append(sp, btn);
      grid.appendChild(col);
    }
    mount.appendChild(grid);
  } else {
    const src = surface.diffSrc || surface.afterSrc;
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "shot-btn";
    const img = document.createElement("img");
    img.src = src;
    img.alt = t.mDiff;
    btn.appendChild(img);
    btn.addEventListener("click", () => openLightbox(t.mDiff, src));
    mount.appendChild(btn);
  }
}

function renderIssues(surface) {
  const bar = document.getElementById("issuesBar");
  const issues = surface.issues || [];
  const promptText = lang === "ko" ? DATA.fixPromptKo : DATA.fixPromptEn;
  if (!issues.length && !promptText) {
    bar.hidden = true;
    bar.innerHTML = "";
    return;
  }
  bar.hidden = false;
  bar.innerHTML = "";
  for (const item of issues) {
    const row = document.createElement("div");
    row.className = "issue-item";
    const strong = document.createElement("strong");
    strong.textContent = lang === "ko" ? item.titleKo : item.titleEn;
    const code = document.createElement("code");
    code.textContent = item.raw || "";
    row.append(strong, code);
    bar.appendChild(row);
  }
  if (promptText) {
    const t = COPY[lang];
    const wrap = document.createElement("div");
    wrap.className = "fix-prompt-wrap";

    const head = document.createElement("div");
    head.className = "fix-prompt-head";

    const copyWrap = document.createElement("span");
    copyWrap.className = "copy-wrap";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "copyFixPromptBtn";
    btn.className = "copy-btn-accent";
    btn.setAttribute("command", "--copy");
    btn.setAttribute("commandfor", "fixPromptCode");
    btn.textContent = t.copyFix;
    const tip = document.createElement("span");
    tip.className = "copy-tip";
    tip.setAttribute("role", "status");
    copyWrap.append(btn, tip);
    head.appendChild(copyWrap);

    const details = document.createElement("details");
    details.className = "fix-prompt-details";
    const summary = document.createElement("summary");
    summary.textContent = t.previewFix;
    const pre = document.createElement("pre");
    pre.className = "fix-prompt-pre";
    const codeEl = document.createElement("code");
    codeEl.id = "fixPromptCode";
    codeEl.textContent = promptText;
    pre.appendChild(codeEl);
    details.append(summary, pre);

    wrap.append(head, details);
    bar.appendChild(wrap);
  }
}

function renderAll() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  document.querySelectorAll("[data-mode]").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  });
  renderSurfaceTabs();
  const surface = DATA.surfaces[activeIdx] || DATA.surfaces[0];
  if (surface) {
    renderStatusPill(surface);
    renderStage(surface);
    renderIssues(surface);
  }
}

const dialog = document.getElementById("lightbox");
function openLightbox(title, src) {
  document.getElementById("lbTitle").textContent = title;
  const img = document.getElementById("lbImg");
  img.src = src;
  img.alt = title;
  dialog.showModal();
}
if (!("closedBy" in HTMLDialogElement.prototype)) {
  let pressedOutside = false;
  const outside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  dialog.addEventListener("pointerdown", (e) => { pressedOutside = outside(e); });
  dialog.addEventListener("pointerup", (e) => { if (pressedOutside && outside(e)) dialog.close(); });
}

const copyTimers = new WeakMap();
async function handleCopyCommand(button, target) {
  if (!button || !target) return;
  const text = target.textContent.trim();
  if (!text) return;
  const ok = await copyTextSafe(text);
  const tip = button.nextElementSibling;
  const t = COPY[lang];
  if (tip && tip.getAttribute("role") === "status") {
    clearTimeout(copyTimers.get(button));
    let msg = ok ? t.fixCopied : t.copyFailed;
    if (msg === lastStatusMsg) msg += "\\u00A0";
    lastStatusMsg = msg;
    tip.classList.toggle("failed", !ok);
    tip.textContent = "";
    requestAnimationFrame(() => {
      tip.textContent = msg;
      tip.classList.add("visible");
    });
    copyTimers.set(button, setTimeout(() => {
      tip.classList.remove("visible");
      tip.textContent = "";
    }, 2000));
  } else {
    showToast(ok ? t.fixCopied : t.copyFailed);
  }
}
document.addEventListener("command", (event) => {
  if (event.command === "--copy") handleCopyCommand(event.source, event.target);
}, true);
if (!("CommandEvent" in window)) {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented) return;
    const button = event.target.closest('button[command="--copy"]');
    if (!button) return;
    const target = document.getElementById(button.getAttribute("commandfor"));
    if (target) handleCopyCommand(button, target);
  });
}

document.querySelectorAll("[data-mode]").forEach((b) => {
  b.addEventListener("click", () => { mode = b.dataset.mode; renderAll(); });
});
document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; renderAll(); });
document.getElementById("copyPrBtn").addEventListener("click", async () => {
  const md = lang === "ko" ? DATA.prMarkdownKo : DATA.prMarkdownEn;
  const ok = await copyTextSafe(md);
  showToast(ok ? COPY[lang].copied : COPY[lang].copyFailed);
});

syncThemeIcon();
renderAll();
</script>
</body>
</html>
`;
}
