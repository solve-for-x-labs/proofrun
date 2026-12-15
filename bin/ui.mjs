import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { runSiteAudit } from "./audit.mjs";
import { runUrlCheck, validateCheckUrl } from "./check.mjs";
import { captureVisualBaseline, runVisualCompare } from "./compare.mjs";
import { runDemo } from "./demo.mjs";
import { runDoctor } from "./doctor.mjs";
import { translateDiagnostic } from "./explain.mjs";
import { buildMarkdownSummary, generateShareableReport, renderShareableHtml } from "./report.mjs";

const MAX_BODY_BYTES = 256 * 1024;
const RUN_ID_RE = /^[A-Za-z0-9_-]{4,64}$/;

function safeJsonForScript(value) {
  return JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, (ch) => ({
    "<": "\\u003c",
    ">": "\\u003e",
    "&": "\\u0026",
    "\u2028": "\\u2028",
    "\u2029": "\\u2029"
  })[ch]);
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff"
  });
  res.end(body);
}

function readJsonBody(req) {
  return new Promise((resolvePromise, rejectPromise) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        rejectPromise(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        resolvePromise(raw ? JSON.parse(raw) : {});
      } catch {
        rejectPromise(Object.assign(new Error("Invalid JSON request body"), { statusCode: 400 }));
      }
    });
    req.on("error", rejectPromise);
  });
}

function tokensEqual(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return timingSafeEqual(bufA, bufB);
}

function isAllowedHost(hostHeader, port) {
  if (!hostHeader) return false;
  const h = String(hostHeader).trim().toLowerCase();
  return h === `127.0.0.1:${port}` || h === `localhost:${port}`;
}

function isAllowedOrigin(originHeader, port) {
  if (!originHeader) return true;
  const o = String(originHeader).trim().toLowerCase();
  return o === `http://127.0.0.1:${port}` || o === `http://localhost:${port}`;
}

function makeRunId(prefix) {
  const ts = new Date().toISOString().replace(/[-:T.Z]/g, "").slice(0, 14);
  return `${prefix}-${ts}-${randomBytes(3).toString("hex")}`;
}

async function atomicWriteJson(filePath, data) {
  await mkdir(resolve(filePath, ".."), { recursive: true });
  const tmp = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;
  await writeFile(tmp, JSON.stringify(data, null, 2) + "\n", "utf8");
  await rename(tmp, filePath);
}

async function loadDecisions(decisionsPath) {
  try {
    const raw = JSON.parse(await readFile(decisionsPath, "utf8"));
    return Array.isArray(raw?.decisions) ? raw.decisions : [];
  } catch {
    return [];
  }
}

async function listRuns(runsDir) {
  try {
    const entries = await readdir(runsDir, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || !RUN_ID_RE.test(entry.name)) continue;
      const runDir = join(runsDir, entry.name);
      const cmpPath = join(runDir, "compare.json");
      const evPath = join(runDir, "evidence.json");
      try {
        const cmp = JSON.parse(await readFile(cmpPath, "utf8"));
        const info = await stat(cmpPath);
        items.push({
          runId: entry.name,
          name: cmp.afterUrl ?? entry.name,
          kind: "proofrun-visual-compare",
          status: cmp.status ?? "PASSED",
          verdict: cmp.verdict ?? "PASS",
          beforeUrl: cmp.beforeUrl ?? null,
          afterUrl: cmp.afterUrl ?? null,
          demoSample: false,
          stepsCount: Array.isArray(cmp.surfaces) ? cmp.surfaces.length : 0,
          capturedAt: cmp.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
        continue;
      } catch {}
      try {
        const ev = JSON.parse(await readFile(evPath, "utf8"));
        const info = await stat(evPath);
        items.push({
          runId: entry.name,
          name: ev.name ?? entry.name,
          kind: ev.kind ?? "unknown",
          status: ev.status ?? "UNKNOWN",
          demoSample: Boolean(ev.demoSample),
          url: ev.url ?? null,
          stepsCount: Array.isArray(ev.steps) ? ev.steps.length : 0,
          capturedAt: ev.fingerprint?.capturedAt ?? info.mtime.toISOString(),
          mtimeMs: info.mtimeMs
        });
      } catch {}
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return items.slice(0, 30);
  } catch {
    return [];
  }
}

async function loadComparePayload(runDir, runId) {
  const cmpPath = join(runDir, "compare.json");
  const manifest = JSON.parse(await readFile(cmpPath, "utf8"));
  const prKo = await readFile(join(runDir, "pr-comment.md"), "utf8").catch(() => "");
  const surfaces = [];
  for (const s of manifest.surfaces ?? []) {
    const [bBuf, aBuf, dBuf] = await Promise.all([
      readFile(join(runDir, s.before.screenshot)).catch(() => null),
      readFile(join(runDir, s.after.screenshot)).catch(() => null),
      readFile(join(runDir, s.diffScreenshot)).catch(() => null)
    ]);
    surfaces.push({
      id: s.id,
      labelKo: s.labelKo,
      labelEn: s.labelEn,
      ok: s.ok,
      diffPercent: s.diffPercent,
      diffBounds: s.diffBounds ?? null,
      regionSummary: s.regionSummary ?? null,
      afterBlank: s.afterBlank,
      overflowPx: s.overflowPx,
      domAudit: s.domAudit ?? { clippedCount: 0, occludedCount: 0, clippedElements: [], occludedCtas: [] },
      issues: s.issues ?? [],
      beforeSrc: bBuf ? `data:image/png;base64,${bBuf.toString("base64")}` : null,
      afterSrc: aBuf ? `data:image/png;base64,${aBuf.toString("base64")}` : null,
      diffSrc: dBuf ? `data:image/png;base64,${dBuf.toString("base64")}` : null
    });
  }
  return {
    runId,
    verdict: manifest.verdict,
    beforeUrl: manifest.beforeUrl,
    afterUrl: manifest.afterUrl,
    prMarkdownKo: prKo,
    prMarkdownEn: prKo,
    fixPromptKo: manifest.fixPrompt?.ko ?? null,
    fixPromptEn: manifest.fixPrompt?.en ?? null,
    surfaces
  };
}

function serializeRunDetail(runId, model) {
  return {
    runId,
    name: model.name,
    capturedAt: model.capturedAt,
    verdict: model.verdict,
    freshness: model.freshness,
    fingerprint: model.fingerprint
      ? {
          gitHead: model.fingerprint.gitHead ?? null,
          uncommittedDiffSha256: model.fingerprint.uncommittedDiffSha256 ?? null
        }
      : null,
    artifactSha256: model.artifactSha256 ?? null,
    explanations: model.explanations ?? [],
    console: (model.console ?? []).slice(0, 30),
    networkFailures: (model.networkFailures ?? []).slice(0, 30),
    summaryKo: buildMarkdownSummary(model, { lang: "ko" }),
    summaryEn: buildMarkdownSummary(model, { lang: "en" }),
    videoPath: model.videoPath ?? null,
    steps: model.steps.map((s, idx) => ({
      index: idx + 1,
      id: s.id,
      label: s.label,
      status: s.status,
      url: s.url,
      title: s.title,
      error: s.error,
      durationMs: s.durationMs,
      brokenImages: s.brokenImages,
      imageSrc: s.media.imageDataUrl ?? null,
      imageWidth: s.media.imageWidth,
      imageHeight: s.media.imageHeight,
      pixelCheck: s.media.pixelCheck
        ? {
            isBlank: s.media.pixelCheck.isBlank,
            verdict: s.media.pixelCheck.verdict,
            dominantColorRatio: s.media.pixelCheck.dominantColorRatio,
            luminanceStdDev: s.media.pixelCheck.luminanceStdDev
          }
        : null,
      mediaMissing: s.media.mediaMissing
    }))
  };
}

function renderStudioHtml({ token, repoPath, initialLang = "ko" }) {
  const boot = safeJsonForScript({ token, repoPath, initialLang: initialLang === "en" ? "en" : "ko" });
  return `<!doctype html>
<html lang="${initialLang === "en" ? "en" : "ko"}">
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
  <title>ProofRun Studio</title>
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
      --warn: #d97706;
      --fail: #e53935;
      --fail-bg: #fff5f5;
      --shadow-bar: 0 2px 12px rgba(15, 23, 42, .05);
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
      --warn: #f5b041;
      --fail: #f87171;
      --fail-bg: #2a181a;
      --shadow-bar: 0 4px 16px rgba(0, 0, 0, .3);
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
    .dot { width: 6px; height: 6px; border-radius: 999px; background: var(--pass); display: inline-block; flex-shrink: 0; }
    .dot.warn { background: var(--warn); }
    .dot.fail { background: var(--fail); }

    .segmented { display: inline-flex; gap: 2px; padding: 3px; background: var(--track); border-radius: 9px; }
    .seg-btn {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 7px; padding: 5px 11px; cursor: pointer;
      display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
    }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }

    button, .link-btn {
      font: inherit; font-size: 12.5px; font-weight: 600; border: 0; background: transparent;
      color: var(--ink-2); border-radius: 8px; padding: 6px 10px; cursor: pointer;
      text-decoration: none; display: inline-flex; align-items: center; gap: 6px; white-space: nowrap;
      transition: background .12s ease, color .12s ease;
    }
    button:hover, .link-btn:hover { background: var(--track); color: var(--ink); }
    button:disabled { opacity: .55; cursor: wait; }
    button:focus-visible, .link-btn:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.btn-accent { background: var(--accent); color: #fff; padding: 8px 16px; border-radius: 9px; font-size: 13.5px; }
    button.btn-accent:hover { background: var(--accent-hover); color: #fff; }
    button.btn-ink { background: var(--ink); color: var(--bg); padding: 6px 12px; }
    button.btn-ink:hover { opacity: .88; background: var(--ink); color: var(--bg); }
    button.btn-outline, .link-btn.btn-outline { border: 1px solid var(--line-strong); color: var(--ink); background: var(--bg); }
    .icon-btn { width: 30px; height: 30px; padding: 0; justify-content: center; }

    /* Empty full-height pure-white launch state */
    .empty-view {
      flex: 1 1 auto;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      padding: 24px;
    }
    .empty-box { width: 100%; max-width: 740px; }
    .empty-box h1 {
      margin: 0 0 20px; text-align: center;
      font-size: clamp(24px, 3vw, 30px); font-weight: 700; letter-spacing: -.03em;
    }

    .compare-form {
      display: flex; align-items: center; gap: 6px;
      padding: 6px 6px 6px 14px;
      border-radius: 14px; border: 1px solid var(--line-strong);
      background: var(--bg); box-shadow: var(--shadow-bar);
    }
    .compare-form:focus-within {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
    }
    .url-field {
      flex: 1 1 0; min-width: 0; border: 0; background: transparent; color: var(--ink);
      font: inherit; font-size: 14px; padding: 8px 4px; outline: none;
    }
    .url-field:focus-visible { outline: none; }
    .url-field::placeholder { color: var(--ink-3); }
    .swap-sep { color: var(--line-strong); font-weight: 600; flex-shrink: 0; user-select: none; }

    .form-meta {
      margin-top: 12px; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2);
    }
    .form-left { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
    .chk { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
    .base-pill { color: var(--accent); font-weight: 600; padding: 4px 8px; }
    .busy-msg { font-size: 12.5px; color: var(--ink-3); }

    .err-bar {
      margin-top: 12px; padding: 10px 14px; border-radius: 10px;
      background: var(--fail-bg); color: var(--fail); font-size: 13px;
    }

    /* Compact docked command strip once comparing */
    .dock-bar {
      flex-shrink: 0;
      border-bottom: 1px solid var(--line);
      background: var(--bg);
      padding: 8px 20px;
      display: flex; align-items: center; justify-content: center; gap: 10px;
    }
    .dock-bar .compare-form {
      width: 100%; max-width: 820px; padding: 4px 4px 4px 12px; border-radius: 10px; box-shadow: none;
    }
    .dock-bar .url-field { font-size: 13px; padding: 5px 4px; }
    .dock-bar button.btn-accent { padding: 6px 14px; font-size: 12.5px; border-radius: 7px; }

    /* 90% Viewport Pure Visual Workspace */
    .workspace {
      flex: 1 1 auto;
      background: var(--stage);
      padding: 18px 20px;
      display: flex; flex-direction: column; align-items: center; justify-content: center;
      gap: 14px;
      min-height: 0;
      overflow: auto;
    }
    .compare-frame {
      position: relative;
      display: inline-block;
      max-width: min(100%, 1280px);
      max-height: calc(100vh - 160px);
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
      display: block; max-width: 100%; max-height: calc(100vh - 160px);
      width: auto; height: auto; pointer-events: none;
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
      font-size: 11.5px; font-weight: 600;
      pointer-events: none; transition: opacity .15s ease;
    }
    .corner-tag.left { left: 12px; }
    .corner-tag.right { right: 12px; }
    .compare-frame.dragging .corner-tag { opacity: 0; }
    .range-a11y {
      position: absolute; inset: 0; width: 100%; height: 100%;
      margin: 0; opacity: 0; cursor: ew-resize;
    }

    .side-grid {
      width: 100%; max-width: 1360px;
      display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px;
      align-items: start;
    }
    .side-col { display: flex; flex-direction: column; gap: 6px; align-items: center; }
    .side-label { font-size: 12px; font-weight: 600; color: var(--ink-3); }
    .shot-btn {
      padding: 0; border-radius: 12px; overflow: hidden;
      border: 1px solid var(--line); background: #ffffff;
      box-shadow: var(--shadow-frame); cursor: zoom-in;
      max-width: 100%;
    }
    .shot-btn:hover { background: #ffffff; }
    .shot-btn img { display: block; max-width: 100%; max-height: calc(100vh - 190px); width: auto; height: auto; }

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

    .toast {
      position: fixed; left: 50%; bottom: 20px; transform: translateX(-50%);
      background: var(--ink); color: var(--bg); padding: 8px 16px;
      border-radius: 999px; font-size: 12.5px; font-weight: 600;
    }
    @media (max-width: 820px) {
      .topbar { height: auto; padding: 10px 12px; flex-wrap: wrap; }
      .compare-form { flex-direction: column; align-items: stretch; padding: 10px; }
      .swap-sep { display: none; }
      .side-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
<header class="topbar">
  <div class="tb-left">
    <span class="brand">ProofRun</span>
    <span class="stat-pill" id="statPill" hidden><span class="dot" id="statDot"></span><span id="statText"></span></span>
    <span class="stat-pill" id="noBrowserPill" hidden><span class="dot warn"></span><span data-i18n="noBrowser">브라우저 없음</span></span>
  </div>
  <div class="tb-center" id="compareControls" hidden>
    <div class="segmented" role="tablist" id="modeTabs">
      <button type="button" class="seg-btn" role="tab" aria-selected="true" data-mode="slider" data-i18n="mSlider">슬라이더</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="side" data-i18n="mSide">나란히</button>
      <button type="button" class="seg-btn" role="tab" aria-selected="false" data-mode="diff" data-i18n="mDiff">차이 강조</button>
    </div>
    <div class="segmented" role="tablist" id="surfaceTabs"></div>
  </div>
  <div class="tb-right">
    <button type="button" id="copyPrBtn" class="btn-ink" hidden data-i18n="copyPr">PR 복사</button>
    <a id="downloadLink" class="link-btn btn-outline" download hidden data-i18n="downloadHtml">HTML 저장</a>
    <button type="button" id="langBtn">EN</button>
    <button type="button" id="themeBtn" class="icon-btn" aria-label="테마 전환">
      <svg id="themeIcon" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
    </button>
  </div>
</header>

<section id="emptyView" class="empty-view">
  <div class="empty-box">
    <h1 data-i18n="title">Before / After 화면 비교</h1>
    <form id="emptyForm" class="compare-form">
      <input id="beforeInput" class="url-field" type="url" placeholder="Before URL">
      <span class="swap-sep" aria-hidden="true">→</span>
      <input id="afterInput" class="url-field" type="url" placeholder="After URL" required>
      <button type="submit" id="compareBtn" class="btn-accent" data-i18n="compareBtn">비교</button>
    </form>
    <div class="form-meta">
      <div class="form-left">
        <label class="chk"><input type="checkbox" id="mobileOpt" checked> <span data-i18n="mobileOpt">모바일 포함</span></label>
        <button type="button" id="baselineBtn" class="base-pill" data-i18n="saveBaseline">현재 화면 기준 저장</button>
      </div>
      <span id="statusMsg" class="busy-msg"></span>
    </div>
    <div id="errorBox" class="err-bar" hidden></div>
  </div>
</section>

<section id="dockBar" class="dock-bar" hidden>
  <form id="dockForm" class="compare-form">
    <input id="dockBefore" class="url-field" type="url" placeholder="Before URL">
    <span class="swap-sep" aria-hidden="true">→</span>
    <input id="dockAfter" class="url-field" type="url" placeholder="After URL" required>
    <button type="submit" id="dockCompareBtn" class="btn-accent" data-i18n="compareBtn">비교</button>
  </form>
  <button type="button" id="dockBaselineBtn" data-i18n="saveBaselineShort">기준 저장</button>
</section>

<main id="workspace" class="workspace" hidden>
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

<div id="toast" class="toast" role="status" aria-live="polite" hidden></div>

<script>
const BOOT = ${boot};
const COPY = {
  ko: {
    title: "Before / After 화면 비교",
    compareBtn: "비교",
    mobileOpt: "모바일 포함",
    saveBaseline: "현재 화면 기준 저장",
    saveBaselineShort: "기준 저장",
    noBrowser: "Chrome 미감지",
    mSlider: "슬라이더",
    mSide: "나란히",
    mDiff: "차이 강조",
    copyPr: "PR 복사",
    copyFix: "AI 수정 프롬프트 복사",
    fixCopied: "AI 수정 프롬프트 복사됨",
    copyFailed: "복사 실패",
    downloadHtml: "HTML 저장",
    closeBtn: "닫기",
    capturing: "캡처 중...",
    savingBase: "기준 저장 중...",
    baseSaved: "기준 화면 저장됨",
    baseReadyPh: "저장된 기준 사용",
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
    title: "Before / After Visual Diff",
    compareBtn: "Compare",
    mobileOpt: "Include mobile",
    saveBaseline: "Save baseline",
    saveBaselineShort: "Baseline",
    noBrowser: "Chrome not found",
    mSlider: "Slider",
    mSide: "Side by side",
    mDiff: "Diff",
    copyPr: "Copy PR",
    copyFix: "Copy AI Fix Prompt",
    fixCopied: "AI Fix Prompt copied",
    copyFailed: "Copy failed",
    downloadHtml: "Save HTML",
    closeBtn: "Close",
    capturing: "Capturing...",
    savingBase: "Saving baseline...",
    baseSaved: "Baseline saved",
    baseReadyPh: "Using saved baseline",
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

let lang = BOOT.initialLang || "ko";
let mode = "slider";
let activeIdx = 0;
let splitPct = 50;
let activeCompare = null;
let baselineInfo = null;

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
let lastStatus = "";
function showToast(msg) {
  const el = document.getElementById("toast");
  clearTimeout(toastTimer);
  let out = msg;
  if (out === lastStatus) out += "\\u00A0";
  lastStatus = out;
  el.setAttribute("role", "status");
  el.textContent = out;
  el.hidden = false;
  toastTimer = setTimeout(() => { el.hidden = true; el.textContent = ""; }, 1800);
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
  try { await navigator.clipboard.writeText(text); return true; } catch { return legacyCopy(text); }
}

function showError(msg) {
  const box = document.getElementById("errorBox");
  if (!msg) {
    box.hidden = true;
    box.textContent = "";
    return;
  }
  box.textContent = msg;
  box.hidden = false;
  if (activeCompare) showToast(msg);
}

function setBusy(busy, msg) {
  document.getElementById("compareBtn").disabled = busy;
  document.getElementById("dockCompareBtn").disabled = busy;
  document.getElementById("baselineBtn").disabled = busy;
  document.getElementById("dockBaselineBtn").disabled = busy;
  document.getElementById("statusMsg").textContent = msg || "";
}

async function checkBrowserReady() {
  try {
    const res = await fetch("/api/doctor?lang=" + lang);
    const data = await res.json();
    const br = (data.checks || []).find((c) => c.id === "browser");
    document.getElementById("noBrowserPill").hidden = Boolean(br && br.status === "PASS");
  } catch {}
}

async function refreshBaseline() {
  try {
    const res = await fetch("/api/baseline");
    baselineInfo = await res.json();
    const ph = baselineInfo && baselineInfo.exists ? COPY[lang].baseReadyPh : "Before URL";
    document.getElementById("beforeInput").placeholder = ph;
    document.getElementById("dockBefore").placeholder = ph;
  } catch {}
}

function renderSurfaceTabs() {
  const wrap = document.getElementById("surfaceTabs");
  wrap.innerHTML = "";
  if (!activeCompare || activeCompare.surfaces.length <= 1) {
    wrap.hidden = true;
    return;
  }
  wrap.hidden = false;
  activeCompare.surfaces.forEach((s, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === activeIdx));
    const dot = document.createElement("span");
    dot.className = "dot" + (s.ok ? "" : " fail");
    btn.append(dot, document.createTextNode(lang === "ko" ? s.labelKo : s.labelEn));
    btn.addEventListener("click", () => { activeIdx = idx; renderCompareView(); });
    wrap.appendChild(btn);
  });
}

function renderStatusPill(surface) {
  const pill = document.getElementById("statPill");
  const dot = document.getElementById("statDot");
  const text = document.getElementById("statText");
  const t = COPY[lang];
  pill.hidden = false;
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
    slider.setAttribute("aria-label", "Before After slider");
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
  const promptText = activeCompare ? (lang === "ko" ? activeCompare.fixPromptKo : activeCompare.fixPromptEn) : null;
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
    const row = document.createElement("div");
    row.style.cssText = "display:flex;align-items:center;gap:10px;margin-top:6px;padding-top:8px;border-top:1px solid var(--line)";
    const btn = document.createElement("button");
    btn.type = "button";
    btn.id = "copyFixPromptBtn";
    btn.className = "btn-accent";
    btn.textContent = t.copyFix;
    const status = document.createElement("span");
    status.setAttribute("role", "status");
    status.style.cssText = "font-size:12px;font-weight:600;color:var(--pass)";
    btn.addEventListener("click", async () => {
      const ok = await copyTextSafe(promptText);
      status.textContent = ok ? t.fixCopied : t.copyFailed;
      showToast(ok ? t.fixCopied : t.copyFailed);
      setTimeout(() => { status.textContent = ""; }, 2000);
    });
    row.append(btn, status);
    bar.appendChild(row);
  }
}

function renderCompareView() {
  if (!activeCompare) return;
  document.getElementById("emptyView").hidden = true;
  document.getElementById("dockBar").hidden = false;
  document.getElementById("workspace").hidden = false;
  document.getElementById("compareControls").hidden = false;
  document.getElementById("copyPrBtn").hidden = false;
  const dl = document.getElementById("downloadLink");
  dl.hidden = false;
  dl.href = "/runs/" + encodeURIComponent(activeCompare.runId) + "/download";
  dl.download = activeCompare.runId + "-diff.html";

  document.querySelectorAll("[data-mode]").forEach((b) => {
    b.setAttribute("aria-selected", String(b.dataset.mode === mode));
  });
  renderSurfaceTabs();
  const surface = activeCompare.surfaces[activeIdx] || activeCompare.surfaces[0];
  if (surface) {
    renderStatusPill(surface);
    renderStage(surface);
    renderIssues(surface);
  }
}

function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  refreshBaseline();
  if (activeCompare) renderCompareView();
}

async function runCompareAction(beforeUrl, afterUrl) {
  showError("");
  setBusy(true, COPY[lang].capturing);
  try {
    const res = await fetch("/api/compare", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        beforeUrl: beforeUrl || null,
        afterUrl,
        mobile: document.getElementById("mobileOpt").checked,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Compare failed");
      return;
    }
    activeCompare = data.report;
    activeIdx = 0;
    document.getElementById("dockBefore").value = beforeUrl || "";
    document.getElementById("dockAfter").value = afterUrl || "";
    renderCompareView();
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
  }
}

async function saveBaselineAction(url) {
  if (!url) {
    showError("URL을 입력하세요");
    return;
  }
  showError("");
  setBusy(true, COPY[lang].savingBase);
  try {
    const res = await fetch("/api/baseline", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({ url, mobile: document.getElementById("mobileOpt").checked })
    });
    const data = await res.json();
    if (!res.ok) {
      showError(data.error || "Baseline failed");
      return;
    }
    await refreshBaseline();
    showToast(COPY[lang].baseSaved);
  } catch (err) {
    showError(String(err));
  } finally {
    setBusy(false, "");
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

document.getElementById("emptyForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runCompareAction(document.getElementById("beforeInput").value.trim(), document.getElementById("afterInput").value.trim());
});
document.getElementById("dockForm").addEventListener("submit", (e) => {
  e.preventDefault();
  runCompareAction(document.getElementById("dockBefore").value.trim(), document.getElementById("dockAfter").value.trim());
});
document.getElementById("baselineBtn").addEventListener("click", () => {
  const url = document.getElementById("beforeInput").value.trim() || document.getElementById("afterInput").value.trim();
  saveBaselineAction(url);
});
document.getElementById("dockBaselineBtn").addEventListener("click", () => {
  const url = document.getElementById("dockAfter").value.trim() || document.getElementById("dockBefore").value.trim();
  saveBaselineAction(url);
});
document.querySelectorAll("[data-mode]").forEach((b) => {
  b.addEventListener("click", () => { mode = b.dataset.mode; renderCompareView(); });
});
document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; applyLang(); });
document.getElementById("copyPrBtn").addEventListener("click", async () => {
  if (!activeCompare) return;
  const md = lang === "ko" ? activeCompare.prMarkdownKo : activeCompare.prMarkdownEn;
  try { await navigator.clipboard.writeText(md); } catch {}
  showToast(COPY[lang].copied);
});

async function loadLatestCompareIfAny() {
  try {
    const res = await fetch("/api/runs");
    const data = await res.json();
    const latestCmp = (data.runs || []).find((r) => r.kind === "proofrun-visual-compare");
    if (!latestCmp) return;
    const det = await fetch("/api/compares/" + encodeURIComponent(latestCmp.runId));
    if (!det.ok) return;
    activeCompare = await det.json();
    document.getElementById("dockBefore").value = activeCompare.beforeUrl || "";
    document.getElementById("dockAfter").value = activeCompare.afterUrl || "";
    renderCompareView();
  } catch {}
}

syncThemeIcon();
applyLang();
checkBrowserReady();
loadLatestCompareIfAny();
</script>
</body>
</html>
`;
}

export async function createUiServer({
  repo = process.cwd(),
  port = 4318,
  lang = "ko",
  launcher = null,
  playwrightProbe = null,
  browserProbe = null
} = {}) {
  const absRepo = resolve(repo);
  const runsDir = join(absRepo, ".proofrun", "ui-runs");
  const baselineDir = join(absRepo, ".proofrun", "baseline");
  const decisionsPath = join(absRepo, ".proofrun", "decisions.json");
  await mkdir(runsDir, { recursive: true });

  const token = randomBytes(32).toString("hex");
  let boundPort = port;

  const server = createServer(async (req, res) => {
    try {
      if (!isAllowedHost(req.headers.host, boundPort)) {
        return sendJson(res, 403, { error: "Forbidden host header (127.0.0.1 / localhost only)" });
      }
      const reqUrl = new URL(req.url ?? "/", `http://127.0.0.1:${boundPort}`);
      const pathname = reqUrl.pathname;

      if (req.method === "POST") {
        if (!isAllowedOrigin(req.headers.origin, boundPort)) {
          return sendJson(res, 403, { error: "Forbidden origin" });
        }
        if (!tokensEqual(req.headers["x-proofrun-token"], token)) {
          return sendJson(res, 403, { error: "Missing or invalid X-ProofRun-Token" });
        }
      }

      if (req.method === "GET" && pathname === "/") {
        const html = renderStudioHtml({ token, repoPath: absRepo, initialLang: lang });
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff"
        });
        res.end(html);
        return;
      }

      if (req.method === "GET" && pathname === "/api/doctor") {
        const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
        const report = await runDoctor({ repo: absRepo, lang: reqLang, playwrightProbe, browserProbe });
        return sendJson(res, 200, report);
      }

      if (req.method === "GET" && pathname === "/api/baseline") {
        try {
          const base = JSON.parse(await readFile(join(baselineDir, "baseline.json"), "utf8"));
          return sendJson(res, 200, { exists: true, url: base.url, capturedAt: base.capturedAt });
        } catch {
          return sendJson(res, 200, { exists: false, url: null, capturedAt: null });
        }
      }

      if (req.method === "POST" && pathname === "/api/baseline") {
        const body = await readJsonBody(req);
        try {
          const saved = await captureVisualBaseline(body.url, {
            repo: absRepo,
            outDir: baselineDir,
            mobile: body.mobile !== false,
            launcher
          });
          return sendJson(res, 200, { ok: true, url: saved.manifest.url, capturedAt: saved.manifest.capturedAt });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/compare") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        const runId = makeRunId("diff");
        const outDir = join(runsDir, runId);
        try {
          const result = await runVisualCompare({
            beforeUrl: body.beforeUrl || null,
            afterUrl: body.afterUrl,
            baselinePath: join(baselineDir, "baseline.json"),
            repo: absRepo,
            outDir,
            mobile: body.mobile !== false,
            lang: runLang,
            launcher,
            writeRepoEvidence: false
          });
          const report = {
            runId,
            verdict: result.verdict,
            beforeUrl: result.manifest.beforeUrl,
            afterUrl: result.manifest.afterUrl,
            prMarkdownKo: result.prMarkdownKo,
            prMarkdownEn: result.prMarkdownEn,
            fixPromptKo: result.manifest.fixPrompt?.ko ?? null,
            fixPromptEn: result.manifest.fixPrompt?.en ?? null,
            surfaces: result.surfaces.map((s) => ({
              id: s.id,
              labelKo: s.labelKo,
              labelEn: s.labelEn,
              ok: s.ok,
              diffPercent: s.diffPercent,
              diffBounds: s.diffBounds ?? null,
              regionSummary: s.regionSummary ?? null,
              afterBlank: s.afterBlank,
              overflowPx: s.overflowPx,
              domAudit: s.domAudit,
              issues: s.issues,
              beforeSrc: s._inline.beforeSrc,
              afterSrc: s._inline.afterSrc,
              diffSrc: s._inline.diffSrc
            }))
          };
          return sendJson(res, 200, { runId, verdict: result.verdict, report });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "POST" && pathname === "/api/audit") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        const runId = makeRunId("audit");
        const outDir = join(runsDir, runId);
        try {
          const result = await runSiteAudit({
            beforeUrl: body.beforeUrl || null,
            afterUrl: body.afterUrl,
            routes: body.routes ?? null,
            discover: Boolean(body.discover),
            maxRoutes: typeof body.maxRoutes === "number" ? body.maxRoutes : 5,
            repo: absRepo,
            outDir,
            mobile: body.mobile !== false,
            lang: runLang,
            clickSelectors: Array.isArray(body.clickSelectors) ? body.clickSelectors : [],
            launcher
          });
          return sendJson(res, 200, {
            runId,
            verdict: result.verdict,
            healthScore: result.healthScore,
            grade: result.grade,
            auditPath: result.auditPath,
            scorecardPath: result.scorecardPath,
            fixPrompt: result.manifest.fixPrompt ?? null,
            routes: result.manifest.routes
          });
        } catch (err) {
          return sendJson(res, 400, { error: err.message });
        }
      }

      if (req.method === "GET" && pathname === "/api/runs") {
        const [runs, decisions] = await Promise.all([listRuns(runsDir), loadDecisions(decisionsPath)]);
        return sendJson(res, 200, { runs, decisions });
      }

      const apiCmpMatch = /^\/api\/compares\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiCmpMatch) {
        const [, runId] = apiCmpMatch;
        try {
          const payload = await loadComparePayload(join(runsDir, runId), runId);
          return sendJson(res, 200, payload);
        } catch {
          return sendJson(res, 404, { error: "Comparison not found" });
        }
      }

      const apiRunMatch = /^\/api\/runs\/([A-Za-z0-9_-]{4,64})$/.exec(pathname);
      if (req.method === "GET" && apiRunMatch) {
        const [, runId] = apiRunMatch;
        const runDir = join(runsDir, runId);
        const evPath = join(runDir, "evidence.json");
        try {
          const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
          const built = await generateShareableReport(evPath, {
            outDir: runDir,
            repo: absRepo,
            lang: reqLang,
            embedImages: true,
            writeFiles: false
          });
          return sendJson(res, 200, serializeRunDetail(runId, built.model));
        } catch {
          return sendJson(res, 404, { error: "Run not found" });
        }
      }

      if (req.method === "POST" && pathname === "/api/demo") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        const runId = makeRunId("demo");
        const outDir = join(runsDir, runId);
        const result = await runDemo({ outDir, lang: runLang });
        return sendJson(res, 200, { runId, verdict: result.verdict, reportPath: result.reportPath });
      }

      if (req.method === "POST" && pathname === "/api/check") {
        const body = await readJsonBody(req);
        const runLang = body.lang === "en" ? "en" : "ko";
        let validUrl;
        try {
          validUrl = validateCheckUrl(body.url);
        } catch (err) {
          return sendJson(res, 400, {
            error: err.message,
            explanation: translateDiagnostic(err.message, { source: "input" })
          });
        }
        const runId = makeRunId("check");
        const outDir = join(runsDir, runId);
        try {
          const result = await runUrlCheck(validUrl, {
            outDir,
            repo: absRepo,
            mobile: body.mobile !== false,
            lang: runLang,
            launcher
          });
          return sendJson(res, 200, { runId, verdict: result.verdict, counts: result.counts });
        } catch (err) {
          return sendJson(res, 500, {
            error: err.message,
            explanation: translateDiagnostic(err.message, { source: "check", url: validUrl })
          });
        }
      }

      if (req.method === "POST" && pathname === "/api/decision") {
        const body = await readJsonBody(req);
        if (body.decision !== "APPROVED" && body.decision !== "REQUEST_CHANGES") {
          return sendJson(res, 400, { error: "decision must be APPROVED or REQUEST_CHANGES" });
        }
        const entry = {
          schemaVersion: "0.1",
          kind: "proofrun-human-decision",
          runId: typeof body.runId === "string" && RUN_ID_RE.test(body.runId) ? body.runId : null,
          decision: body.decision,
          reportName: String(body.reportName ?? "").slice(0, 200),
          reportVerdict: String(body.reportVerdict ?? "").slice(0, 32),
          reviewer: body.reviewer ? String(body.reviewer).slice(0, 120) : null,
          note: body.note ? String(body.note).slice(0, 2000) : null,
          stepNotes: Array.isArray(body.stepNotes) ? body.stepNotes.slice(0, 50) : [],
          artifactSha256: body.artifactSha256 ? String(body.artifactSha256).slice(0, 128) : null,
          gitHead: body.gitHead ? String(body.gitHead).slice(0, 64) : null,
          decidedAt: new Date().toISOString()
        };
        const existing = await loadDecisions(decisionsPath);
        existing.unshift(entry);
        await atomicWriteJson(decisionsPath, { schemaVersion: "0.1", decisions: existing.slice(0, 200) });
        return sendJson(res, 200, { ok: true, saved: entry, decisionsPath });
      }

      const runMatch = /^\/runs\/([A-Za-z0-9_-]{4,64})\/(view|download)$/.exec(pathname);
      if (req.method === "GET" && runMatch) {
        const [, runId, mode] = runMatch;
        const runDir = join(runsDir, runId);
        const evPath = join(runDir, "evidence.json");
        const reportPath = join(runDir, "report.html");
        try {
          if (mode === "download") {
            const cleanHtml = await readFile(reportPath, "utf8");
            res.writeHead(200, {
              "Content-Type": "text/html; charset=utf-8",
              "Content-Disposition": `attachment; filename="${basename(runId)}-report.html"`,
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.end(cleanHtml);
            return;
          }
          const reqLang = reqUrl.searchParams.get("lang") === "en" ? "en" : "ko";
          const built = await generateShareableReport(evPath, {
            outDir: runDir,
            repo: absRepo,
            lang: reqLang,
            embedImages: true,
            writeFiles: false
          });
          const liveHtml = renderShareableHtml(built.model, {
            defaultLang: reqLang,
            uiHook: { endpoint: "/api/decision", token, runId }
          });
          res.writeHead(200, {
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "X-Content-Type-Options": "nosniff"
          });
          res.end(liveHtml);
          return;
        } catch {
          return sendJson(res, 404, { error: "Run not found" });
        }
      }

      return sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      return sendJson(res, err?.statusCode ?? 500, { error: err?.message ?? "Internal error" });
    }
  });

  await new Promise((resolvePromise, rejectPromise) => {
    server.once("error", rejectPromise);
    server.listen(port, "127.0.0.1", () => {
      boundPort = server.address().port;
      resolvePromise();
    });
  });

  const url = `http://127.0.0.1:${boundPort}/`;
  return {
    server,
    url,
    port: boundPort,
    token,
    runsDir,
    decisionsPath,
    close: () => new Promise((resolvePromise) => server.close(() => resolvePromise()))
  };
}

export function openInBrowser(url) {
  try {
    if (process.platform === "darwin") {
      spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    } else if (process.platform === "win32") {
      spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    } else {
      spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
    }
  } catch {
    // Non-fatal in headless environments
  }
}
