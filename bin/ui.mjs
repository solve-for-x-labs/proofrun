import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { runUrlCheck, validateCheckUrl } from "./check.mjs";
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
      const evPath = join(runsDir, entry.name, "evidence.json");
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
      } catch {
        // ignore incomplete run directories
      }
    }
    items.sort((a, b) => b.mtimeMs - a.mtimeMs);
    return items.slice(0, 30);
  } catch {
    return [];
  }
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
      --surface: #f7f8fa;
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
      --shadow-frame: 0 10px 30px rgba(15, 23, 42, .07);
      --shadow-pill: 0 1px 3px rgba(15, 23, 42, .08);
    }
    :root:has(> head > meta[name="color-scheme"][content="dark"]) {
      color-scheme: dark;
      --bg: #111315;
      --surface: #181b1f;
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
      --shadow-frame: 0 12px 32px rgba(0, 0, 0, .42);
      --shadow-pill: 0 1px 3px rgba(0, 0, 0, .35);
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      background: var(--bg);
      color: var(--ink);
      font: 15px/1.6 -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Pretendard", "Segoe UI", system-ui, sans-serif;
      word-break: keep-all;
      overflow-wrap: break-word;
      -webkit-font-smoothing: antialiased;
    }

    .nav-wrap { border-bottom: 1px solid var(--line); background: var(--bg); }
    .nav {
      max-width: 920px; margin: 0 auto; padding: 14px 24px;
      display: flex; justify-content: space-between; align-items: center; gap: 12px;
    }
    .brand-group { display: flex; align-items: center; gap: 12px; min-width: 0; }
    .brand { font-size: 15px; font-weight: 800; letter-spacing: -.03em; color: var(--ink); }
    .doctor-pill {
      display: inline-flex; align-items: center; gap: 6px;
      font-size: 12px; font-weight: 600; color: var(--ink-3);
      white-space: nowrap; overflow: hidden; text-overflow: ellipsis;
    }
    .dot { width: 7px; height: 7px; border-radius: 999px; display: inline-block; flex-shrink: 0; background: var(--pass); }
    .dot.warn { background: var(--warn); }
    .dot.fail { background: var(--fail); }
    .nav-actions { display: flex; align-items: center; gap: 4px; flex-shrink: 0; }

    button, .link-btn {
      font: inherit; font-size: 13px; font-weight: 600;
      border: 0; background: transparent; color: var(--ink-2);
      border-radius: 8px; padding: 7px 11px; cursor: pointer;
      text-decoration: none; display: inline-flex; align-items: center; gap: 6px;
      transition: background .12s ease, color .12s ease;
    }
    button:hover, .link-btn:hover { background: var(--track); color: var(--ink); }
    button:disabled { opacity: .55; cursor: wait; }
    button:focus-visible, .link-btn:focus-visible, input:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
    button.btn-primary, .link-btn.btn-primary {
      background: var(--accent); color: #fff; padding: 10px 18px; border-radius: 10px; font-size: 14px;
    }
    button.btn-primary:hover, .link-btn.btn-primary:hover { background: var(--accent-hover); color: #fff; }
    button.btn-secondary, .link-btn.btn-secondary {
      background: var(--bg); color: var(--ink); border: 1px solid var(--line-strong);
      padding: 10px 18px; border-radius: 10px; font-size: 14px;
    }
    button.btn-secondary:hover, .link-btn.btn-secondary:hover { background: var(--track); }
    button.btn-secondary[aria-pressed="true"] { border-color: var(--ink); background: var(--ink); color: var(--bg); }
    button.btn-primary[aria-pressed="true"] { box-shadow: inset 0 0 0 2px rgba(255,255,255,.45); }
    .icon-btn { width: 32px; height: 32px; padding: 0; justify-content: center; }

    .shell { max-width: 920px; margin: 0 auto; padding: 36px 24px 80px; }

    .hero { margin-bottom: 24px; }
    .hero h1 { margin: 0 0 8px; font-size: clamp(24px, 3.2vw, 30px); font-weight: 700; letter-spacing: -.025em; line-height: 1.3; }
    .hero p { margin: 0; font-size: 15px; color: var(--ink-2); }

    .spotlight {
      display: flex; align-items: center; gap: 8px;
      padding: 6px 6px 6px 16px;
      border-radius: 14px; border: 1px solid var(--line-strong);
      background: var(--bg); box-shadow: var(--shadow-bar);
      transition: border-color .15s ease, box-shadow .15s ease;
    }
    .spotlight:focus-within {
      border-color: var(--accent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--accent) 16%, transparent);
    }
    .url-input {
      flex: 1 1 auto; min-width: 0; border: 0; background: transparent; color: var(--ink);
      font: inherit; font-size: 15px; padding: 8px 4px; outline: none;
    }
    .url-input:focus-visible { outline: none; }
    .url-input::placeholder { color: var(--ink-3); }

    .cmd-sub {
      margin-top: 12px; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2);
    }
    .cmd-left { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; }
    .check-label { display: inline-flex; align-items: center; gap: 6px; cursor: pointer; }
    .demo-link { color: var(--accent); padding: 4px 8px; font-size: 13px; font-weight: 600; }
    .demo-link:hover { background: color-mix(in srgb, var(--accent) 10%, transparent); color: var(--accent); }
    .busy-line { font-size: 13px; color: var(--ink-3); }

    .err-strip {
      margin-top: 14px; padding: 14px 16px; border-radius: 12px;
      background: var(--fail-bg); color: var(--fail); font-size: 14px;
    }
    .err-strip strong { display: block; font-size: 14px; }
    .err-strip p { margin: 4px 0 0; color: var(--ink-2); font-size: 13px; }
    .err-strip code {
      display: block; margin-top: 8px; padding: 8px 10px; border-radius: 8px;
      background: var(--bg); color: var(--ink-2); font: 12px/1.45 ui-monospace, monospace;
      overflow-wrap: anywhere;
    }

    .runs-strip {
      margin-top: 24px; padding-top: 20px; border-top: 1px solid var(--line);
      display: flex; align-items: center; gap: 8px; overflow-x: auto; padding-bottom: 4px;
    }
    .runs-label { font-size: 12px; font-weight: 600; color: var(--ink-3); flex-shrink: 0; margin-right: 4px; }
    .run-pill {
      flex-shrink: 0; display: inline-flex; align-items: center; gap: 7px;
      padding: 6px 12px; border-radius: 999px;
      background: var(--surface); border: 1px solid var(--line);
      font-size: 13px; font-weight: 600; color: var(--ink-2);
    }
    .run-pill:hover { background: var(--track); color: var(--ink); }
    .run-pill.active {
      background: var(--ink); color: var(--bg); border-color: var(--ink);
    }
    .run-pill small { font-size: 11px; font-weight: 500; opacity: .7; }

    .canvas { margin-top: 28px; }
    .verdict-top {
      display: flex; justify-content: space-between; align-items: flex-start;
      gap: 16px; flex-wrap: wrap;
    }
    .status-line { display: inline-flex; align-items: center; gap: 8px; font-size: 13px; font-weight: 700; }
    .status-line.pass { color: var(--pass); }
    .status-line.warn { color: var(--warn); }
    .status-line.fail { color: var(--fail); }
    h2.headline { margin: 8px 0 6px; font-size: clamp(22px, 3vw, 28px); font-weight: 700; letter-spacing: -.025em; line-height: 1.3; }
    .meta-sub { margin: 0; font-size: 14px; color: var(--ink-3); }
    .canvas-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex-shrink: 0; }
    .demo-note {
      margin-top: 14px; padding: 11px 14px; border-radius: 10px;
      background: var(--surface); border: 1px solid var(--line);
      font-size: 13px; color: var(--ink-2);
    }

    .stage-wrap { margin-top: 24px; }
    .stage-top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; margin-bottom: 12px; }
    .segmented { display: inline-flex; gap: 2px; padding: 3px; background: var(--track); border-radius: 10px; }
    .seg-btn {
      padding: 6px 14px; border-radius: 8px; font-size: 13px; font-weight: 600;
      color: var(--ink-2); background: transparent;
      display: inline-flex; align-items: center; gap: 6px;
    }
    .seg-btn[aria-selected="true"] { background: var(--bg); color: var(--ink); box-shadow: var(--shadow-pill); }
    .stage-hint { font-size: 13px; color: var(--ink-3); }

    .stage {
      background: var(--surface); border: 1px solid var(--line);
      border-radius: 18px; padding: 24px;
    }
    .shot-trigger {
      display: block; width: fit-content; max-width: 100%; margin: 0 auto; padding: 0;
      border-radius: 12px; overflow: hidden;
      background: #ffffff; border: 1px solid var(--line); box-shadow: var(--shadow-frame);
      cursor: zoom-in;
    }
    .shot-trigger:hover { background: #ffffff; }
    .shot-trigger img { max-width: 100%; max-height: 540px; width: auto; height: auto; display: block; margin: 0 auto; background: #ffffff; }
    .no-shot { padding: 56px 20px; text-align: center; color: var(--ink-3); font-size: 14px; }
    .stage-foot {
      margin-top: 14px; display: flex; justify-content: space-between; align-items: center;
      gap: 12px; flex-wrap: wrap; font-size: 13px; color: var(--ink-2);
    }
    .stage-foot-url { color: var(--ink-3); overflow-wrap: anywhere; }
    .inline-memo {
      margin-top: 12px; width: 100%; font: inherit; font-size: 13px;
      padding: 9px 12px; border-radius: 10px; border: 1px solid var(--line);
      background: var(--bg); color: var(--ink);
    }
    .step-error-strip {
      margin-top: 12px; padding: 10px 14px; border-radius: 10px;
      background: var(--fail-bg); color: var(--fail); font-size: 13px; font-weight: 500;
    }

    .explain-wrap { margin-top: 28px; }
    .explain-head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 10px; }
    .explain-head h3 { margin: 0; font-size: 16px; font-weight: 700; }
    .explain-list { border-top: 1px solid var(--line); }
    .explain-row { padding: 16px 0 16px 14px; border-bottom: 1px solid var(--line); border-left: 3px solid var(--warn); }
    .explain-row.high { border-left-color: var(--fail); }
    .explain-row h4 { margin: 0 0 6px; font-size: 15px; font-weight: 700; }
    .explain-row p { margin: 3px 0; font-size: 14px; color: var(--ink-2); }
    .explain-row .act { color: var(--ink); font-weight: 600; margin-top: 6px; }
    .raw-det { margin-top: 8px; }
    .raw-det summary { cursor: pointer; font-size: 12px; color: var(--ink-3); font-weight: 600; }
    .raw-det code {
      display: block; margin-top: 6px; padding: 9px 12px; border-radius: 8px;
      background: var(--surface); border: 1px solid var(--line);
      font: 12px/1.5 ui-monospace, SFMono-Regular, monospace; color: var(--ink-2); overflow-wrap: anywhere;
    }

    .signoff {
      margin-top: 32px; background: var(--surface); border: 1px solid var(--line);
      border-radius: 18px; padding: 22px 24px;
    }
    .signoff-bar { display: flex; justify-content: space-between; align-items: center; gap: 16px; flex-wrap: wrap; }
    .signoff-bar h3 { margin: 0 0 2px; font-size: 17px; font-weight: 700; }
    .signoff-bar p { margin: 0; font-size: 13px; color: var(--ink-2); }
    .signoff-btns { display: flex; gap: 8px; flex-wrap: wrap; }
    .signoff-drawer { margin-top: 18px; padding-top: 18px; border-top: 1px solid var(--line); }
    .drawer-grid { display: grid; grid-template-columns: 200px 1fr; gap: 10px; }
    .field {
      width: 100%; font: inherit; font-size: 14px; padding: 10px 12px;
      border-radius: 10px; border: 1px solid var(--line-strong);
      background: var(--bg); color: var(--ink);
    }
    .drawer-actions { margin-top: 12px; display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .drawer-preview { margin-top: 10px; }
    .drawer-preview summary { cursor: pointer; font-size: 12px; color: var(--ink-3); }
    .drawer-preview pre {
      margin: 8px 0 0; padding: 12px; border-radius: 10px; background: var(--bg);
      border: 1px solid var(--line); font: 12px/1.5 ui-monospace, SFMono-Regular, monospace;
      color: var(--ink-2); white-space: pre-wrap; overflow-wrap: anywhere;
    }

    details.tech-foot { margin-top: 24px; font-size: 13px; color: var(--ink-3); }
    details.tech-foot > summary { cursor: pointer; font-weight: 600; padding: 8px 0; }
    .kv-list { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; margin-top: 10px; }
    .kv { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; }
    .kv code { display: block; margin-top: 3px; font: 12px ui-monospace, monospace; color: var(--ink-2); overflow-wrap: anywhere; }
    .log-ul { margin: 8px 0 0; padding-left: 18px; max-height: 200px; overflow: auto; }

    .decisions-wrap { margin-top: 36px; padding-top: 24px; border-top: 1px solid var(--line); }
    .decisions-wrap h3 { margin: 0 0 12px; font-size: 15px; font-weight: 700; color: var(--ink-2); }
    .dec-list { list-style: none; margin: 0; padding: 0; }
    .dec-item {
      padding: 12px 0; border-bottom: 1px solid var(--line);
      display: flex; justify-content: space-between; align-items: baseline; gap: 12px; flex-wrap: wrap;
      font-size: 14px;
    }
    .dec-main { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
    .dec-tag { font-size: 12px; font-weight: 700; }
    .dec-tag.pass { color: var(--pass); }
    .dec-tag.warn { color: var(--warn); }
    .dec-meta { font-size: 13px; color: var(--ink-3); }

    .empty-state {
      margin-top: 32px; padding: 48px 24px; text-align: center;
      border-radius: 18px; background: var(--surface); border: 1px solid var(--line);
    }
    .empty-state p { margin: 0 0 16px; color: var(--ink-2); font-size: 15px; }

    dialog.lightbox {
      max-width: min(94vw, 1240px); max-height: 92vh;
      border: 1px solid var(--line); border-radius: 16px; padding: 16px;
      background: var(--bg); color: var(--ink); box-shadow: 0 24px 60px rgba(0,0,0,.22);
    }
    dialog.lightbox:modal { overscroll-behavior: contain; }
    dialog.lightbox::backdrop { background: rgba(15, 23, 42, .56); backdrop-filter: blur(4px); overflow: hidden; overscroll-behavior: contain; }
    .lb-head { display: flex; justify-content: space-between; align-items: center; gap: 12px; margin-bottom: 12px; }
    .lb-head h1 { font-size: 16px; margin: 0; font-weight: 700; }
    .lb-img { max-width: 100%; max-height: 78vh; display: block; margin: 0 auto; border-radius: 10px; background: #fff; border: 1px solid var(--line); }

    .toast {
      position: fixed; left: 50%; bottom: 24px; transform: translateX(-50%);
      background: var(--ink); color: var(--bg); padding: 10px 18px;
      border-radius: 999px; font-size: 13px; font-weight: 600; box-shadow: 0 8px 24px rgba(0,0,0,.18);
    }
    @media (max-width: 680px) {
      .nav { padding: 12px 16px; }
      .shell { padding: 24px 16px 64px; }
      .spotlight { flex-direction: column; align-items: stretch; padding: 10px; }
      .stage { padding: 14px; }
      .drawer-grid { grid-template-columns: 1fr; }
    }
  </style>
</head>
<body>
<div class="nav-wrap">
  <header class="nav">
    <div class="brand-group">
      <span class="brand">ProofRun</span>
      <span class="doctor-pill" id="doctorPill">
        <span class="dot" id="doctorDot" aria-hidden="true"></span>
        <span id="doctorText">확인 중</span>
      </span>
    </div>
    <div class="nav-actions">
      <button type="button" id="langBtn">EN</button>
      <button type="button" id="themeBtn" class="icon-btn" aria-label="테마 전환" title="다크 모드 전환">
        <svg id="themeIcon" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>
      </button>
    </div>
  </header>
</div>

<main class="shell">
  <section class="hero" id="heroIntro">
    <h1 data-i18n="title">화면을 직접 보고 한 번에 승인하세요.</h1>
    <p data-i18n="sub">URL만 입력하면 데스크톱·모바일 화면을 캡처하고, 공유용 보고서를 바로 만듭니다.</p>
  </section>

  <section aria-label="URL verification">
    <form id="checkForm" class="spotlight">
      <input id="urlInput" class="url-input" type="url" placeholder="https://example.com 또는 http://localhost:3000" required>
      <button type="submit" id="checkBtn" class="btn-primary" data-i18n="checkBtn">검증하기</button>
    </form>
    <div class="cmd-sub">
      <div class="cmd-left">
        <label class="check-label"><input type="checkbox" id="mobileOpt" checked> <span data-i18n="mobileOpt">모바일 화면(390×844) 포함</span></label>
        <button type="button" id="demoBtn" class="demo-link" data-i18n="demoBtn">샘플로 미리보기</button>
      </div>
      <span id="statusLine" class="busy-line"></span>
    </div>
    <div id="errorBox" class="err-strip" hidden></div>
  </section>

  <nav id="runsStrip" class="runs-strip" aria-label="Recent runs" hidden></nav>

  <section id="emptyState" class="empty-state">
    <p data-i18n="emptyHint">검증할 주소를 입력하거나 샘플을 열어 실제 화면 보고서를 확인해 보세요.</p>
    <button type="button" id="emptyDemoBtn" class="btn-secondary" data-i18n="demoBtn">샘플로 미리보기</button>
  </section>

  <article id="reportCanvas" class="canvas" hidden>
    <div class="verdict-top">
      <div>
        <div class="status-line pass" id="verdictStatusLine">
          <span class="dot" id="verdictDot" aria-hidden="true"></span>
          <span id="verdictStatusText"></span>
        </div>
        <h2 class="headline" id="verdictHeadline"></h2>
        <p class="meta-sub" id="verdictMeta"></p>
      </div>
      <div class="canvas-actions">
        <button type="button" id="copySummaryBtn" data-i18n="copyBtn">요약 복사</button>
        <a id="openTabLink" class="link-btn" target="_blank" rel="noreferrer" data-i18n="openTab">새 탭</a>
        <a id="downloadLink" class="link-btn btn-secondary" download data-i18n="downloadHtml">HTML 저장</a>
      </div>
    </div>
    <div id="demoBanner" class="demo-note" hidden></div>

    <section class="stage-wrap" aria-label="Captured screen">
      <div class="stage-top">
        <div class="segmented" role="tablist" id="stepTabs"></div>
        <span class="stage-hint" data-i18n="zoomHint">화면을 누르면 크게 볼 수 있습니다</span>
      </div>
      <div class="stage">
        <div id="stageMedia"></div>
        <div class="stage-foot">
          <span id="stagePixelMeta"></span>
          <span class="stage-foot-url" id="stageUrl"></span>
        </div>
        <div id="stageError" class="step-error-strip" hidden></div>
        <input type="text" id="stepMemoInput" class="inline-memo" autocomplete="off">
      </div>
    </section>

    <section class="explain-wrap" id="explainSection" hidden>
      <div class="explain-head">
        <h3 data-i18n="explainTitle">쉬운 말 해설</h3>
        <button type="button" id="techToggleBtn" data-i18n="techToggleOpen">기술 원문 전체 펼치기</button>
      </div>
      <div class="explain-list" id="explainGrid"></div>
    </section>

    <section class="signoff" id="signoffCard" aria-labelledby="signoffTitle">
      <div class="signoff-bar">
        <div>
          <h3 id="signoffTitle" data-i18n="signoffTitle">이 화면을 승인하시겠어요?</h3>
          <p data-i18n="signoffSub">결정을 저장하고 메신저 회신 문구를 바로 복사할 수 있습니다.</p>
        </div>
        <div class="signoff-btns">
          <button type="button" class="btn-secondary" id="changesBtn" aria-pressed="false" data-i18n="changesBtn">수정 요청</button>
          <button type="button" class="btn-primary" id="approveBtn" aria-pressed="false" data-i18n="approveBtn">승인하기</button>
        </div>
      </div>
      <div id="signoffDrawer" class="signoff-drawer" hidden>
        <div class="drawer-grid">
          <input type="text" id="reviewerInput" class="field" autocomplete="name">
          <input type="text" id="decisionNote" class="field" autocomplete="off">
        </div>
        <div class="drawer-actions">
          <button type="button" id="saveDecisionBtn" class="btn-primary" data-i18n="saveDecisionBtn">저장 및 회신 문구 복사</button>
          <button type="button" id="downloadDecisionBtn" class="btn-secondary" data-i18n="downloadDecisionBtn">JSON 저장</button>
          <span id="saveStateText" style="font-size:13px;color:var(--pass)"></span>
        </div>
        <details class="drawer-preview">
          <summary data-i18n="previewSummary">복사될 문구 미리보기</summary>
          <pre id="decisionPreview"></pre>
        </details>
      </div>
    </section>

    <details class="tech-foot">
      <summary data-i18n="techSummary">개발자용 기술 정보 (Git 지문 · 콘솔 · 네트워크)</summary>
      <div class="kv-list" id="techKvList"></div>
      <ul class="log-ul" id="techLogs" hidden></ul>
    </details>
  </article>

  <section id="decisionsSection" class="decisions-wrap" hidden>
    <h3 data-i18n="decTitle">저장된 검토 결정</h3>
    <ul id="decisionsList" class="dec-list"></ul>
  </section>
</main>

<dialog id="lightbox" class="lightbox" closedby="any" aria-labelledby="lbTitle">
  <div class="lb-head">
    <h1 id="lbTitle">Screen</h1>
    <form method="dialog"><button type="submit" autofocus data-i18n="closeBtn">닫기</button></form>
  </div>
  <img id="lbImg" class="lb-img" alt="">
  <p id="lbMeta" class="meta-sub" style="margin-top:10px"></p>
</dialog>

<div id="toast" class="toast" hidden></div>

<script>
const BOOT = ${boot};
const COPY = {
  ko: {
    title: "화면을 직접 보고 한 번에 승인하세요.",
    sub: "URL만 입력하면 데스크톱·모바일 화면을 캡처하고, 공유용 보고서를 바로 만듭니다.",
    urlPh: "https://example.com 또는 http://localhost:3000",
    checkBtn: "검증하기",
    demoBtn: "샘플로 미리보기",
    mobileOpt: "모바일 화면(390×844) 포함",
    emptyHint: "검증할 주소를 입력하거나 샘플을 열어 실제 화면 보고서를 확인해 보세요.",
    recentLabel: "최근 기록",
    copyBtn: "요약 복사",
    openTab: "새 탭",
    downloadHtml: "HTML 저장",
    zoomHint: "화면을 누르면 크게 볼 수 있습니다",
    noShot: "이미지가 없는 명령 실행 단계입니다.",
    explainTitle: "쉬운 말 해설",
    techToggleOpen: "기술 원문 전체 펼치기",
    techToggleClose: "기술 원문 접기",
    explainAction: "권장 조치",
    explainRaw: "기술 원문 보기",
    signoffTitle: "이 화면을 승인하시겠어요?",
    signoffSub: "결정을 저장하고 메신저 회신 문구를 바로 복사할 수 있습니다.",
    approveBtn: "승인하기",
    changesBtn: "수정 요청",
    saveDecisionBtn: "저장 및 회신 문구 복사",
    downloadDecisionBtn: "JSON 저장",
    previewSummary: "복사될 문구 미리보기",
    reviewerPh: "이름 (선택)",
    notePh: "전달할 한 줄 메모 (선택)",
    stepMemoPh: "이 화면에 메모 남기기 (선택)",
    techSummary: "개발자용 기술 정보 (Git 지문 · 콘솔 · 네트워크)",
    decTitle: "저장된 검토 결정",
    closeBtn: "닫기",
    runningCheck: "실제 브라우저로 화면을 캡처하고 있습니다...",
    runningDemo: "체험용 샘플을 불러오는 중입니다...",
    doctorReady: "브라우저 캡처 준비됨",
    doctorNoPw: "코어 준비됨 (URL 캡처 시 Playwright 필요)",
    demoBanner: "체험용 샘플입니다. 실제 사이트는 위 입력창에 URL을 넣어 검증하세요.",
    copied: "요약 문구를 복사했습니다.",
    savedCopied: "결정을 저장하고 회신 문구를 복사했습니다.",
    approvedLabel: "승인",
    changesLabel: "수정 요청",
    statusLabels: { PASS: "확인 완료", WARN: "확인 필요", FAIL: "수정 필요" }
  },
  en: {
    title: "Inspect real screens and sign off in one place.",
    sub: "Enter any URL to capture desktop & mobile views and share a clean visual proof report.",
    urlPh: "https://example.com or http://localhost:3000",
    checkBtn: "Verify",
    demoBtn: "Preview sample",
    mobileOpt: "Include Mobile (390×844)",
    emptyHint: "Enter a URL above or open the sample to preview a visual proof report.",
    recentLabel: "Recent",
    copyBtn: "Copy summary",
    openTab: "New tab",
    downloadHtml: "Save HTML",
    zoomHint: "Click the screen to zoom",
    noShot: "Command verification step (no screenshot).",
    explainTitle: "Plain-language explanation",
    techToggleOpen: "Expand raw details",
    techToggleClose: "Hide raw details",
    explainAction: "Next step",
    explainRaw: "Inspect raw diagnostic",
    signoffTitle: "Ready to approve this screen?",
    signoffSub: "Save your decision locally and copy a clean reply message.",
    approveBtn: "Approve",
    changesBtn: "Request changes",
    saveDecisionBtn: "Save & copy reply",
    downloadDecisionBtn: "Save JSON",
    previewSummary: "Preview reply message",
    reviewerPh: "Your name (optional)",
    notePh: "One-line note (optional)",
    stepMemoPh: "Add a note for this screen (optional)",
    techSummary: "Technical provenance (Git fingerprint, console & network)",
    decTitle: "Saved decisions",
    closeBtn: "Close",
    runningCheck: "Capturing desktop & mobile screens...",
    runningDemo: "Building sample report...",
    doctorReady: "Browser capture ready",
    doctorNoPw: "Core ready (Playwright needed for live URLs)",
    demoBanner: "Interactive sample (DEMO_SAMPLE). Enter any URL above to capture live proof.",
    copied: "Summary copied to clipboard.",
    savedCopied: "Decision saved and reply copied.",
    approvedLabel: "Approved",
    changesLabel: "Changes requested",
    statusLabels: { PASS: "Verified", WARN: "Needs review", FAIL: "Action required" }
  }
};

let lang = BOOT.initialLang || "ko";
let activeRunId = null;
let activeReport = null;
let activeStep = 0;
let techExpanded = false;
let decisionState = null;
let cachedRuns = [];
let cachedDecisions = [];
const stepMemos = new Map();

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

function showToast(msg) {
  const toast = document.getElementById("toast");
  toast.textContent = msg;
  toast.hidden = false;
  setTimeout(() => { toast.hidden = true; }, 2200);
}

async function loadDoctor() {
  try {
    const res = await fetch("/api/doctor?lang=" + lang);
    const data = await res.json();
    const pw = (data.checks || []).find((c) => c.id === "playwright");
    const ready = Boolean(pw && pw.status === "PASS");
    document.getElementById("doctorDot").className = "dot" + (ready ? "" : " warn");
    document.getElementById("doctorText").textContent = ready ? COPY[lang].doctorReady : COPY[lang].doctorNoPw;
  } catch {}
}

function renderRunsStrip() {
  const strip = document.getElementById("runsStrip");
  strip.innerHTML = "";
  if (!cachedRuns.length) {
    strip.hidden = true;
    return;
  }
  strip.hidden = false;
  const label = document.createElement("span");
  label.className = "runs-label";
  label.textContent = COPY[lang].recentLabel;
  strip.appendChild(label);
  for (const r of cachedRuns) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "run-pill" + (r.runId === activeRunId ? " active" : "");
    btn.dataset.runId = r.runId;
    const dot = document.createElement("span");
    dot.className = "dot" + (r.status !== "PASSED" ? " fail" : (r.demoSample ? " warn" : ""));
    const name = document.createElement("span");
    name.textContent = r.name;
    const sm = document.createElement("small");
    sm.textContent = (r.capturedAt || "").slice(11, 16);
    btn.append(dot, name, sm);
    btn.addEventListener("click", () => selectRun(r.runId));
    strip.appendChild(btn);
  }
}

function renderDecisionsList() {
  const sec = document.getElementById("decisionsSection");
  const ul = document.getElementById("decisionsList");
  ul.innerHTML = "";
  if (!cachedDecisions.length) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;
  const t = COPY[lang];
  for (const d of cachedDecisions.slice(0, 12)) {
    const li = document.createElement("li");
    li.className = "dec-item";
    const main = document.createElement("div");
    main.className = "dec-main";
    const approved = d.decision === "APPROVED";
    const dot = document.createElement("span");
    dot.className = "dot" + (approved ? "" : " warn");
    const tag = document.createElement("span");
    tag.className = "dec-tag " + (approved ? "pass" : "warn");
    tag.textContent = approved ? t.approvedLabel : t.changesLabel;
    const title = document.createElement("strong");
    title.textContent = d.reportName || d.runId || "ProofRun";
    main.append(dot, tag, title);
    const meta = document.createElement("span");
    meta.className = "dec-meta";
    meta.textContent = [d.reviewer || "", d.note || "", (d.decidedAt || "").slice(0, 16).replace("T", " ")].filter(Boolean).join(" · ");
    li.append(main, meta);
    ul.appendChild(li);
  }
}

async function loadRuns({ autoSelectFirst = false } = {}) {
  const res = await fetch("/api/runs");
  const data = await res.json();
  cachedRuns = data.runs || [];
  cachedDecisions = data.decisions || [];
  renderRunsStrip();
  renderDecisionsList();
  if (autoSelectFirst && !activeRunId && cachedRuns.length > 0) {
    await selectRun(cachedRuns[0].runId);
  }
}

async function selectRun(runId) {
  activeRunId = runId;
  activeStep = 0;
  decisionState = null;
  stepMemos.clear();
  document.getElementById("signoffDrawer").hidden = true;
  document.getElementById("approveBtn").setAttribute("aria-pressed", "false");
  document.getElementById("changesBtn").setAttribute("aria-pressed", "false");
  document.getElementById("saveStateText").textContent = "";
  renderRunsStrip();
  const res = await fetch("/api/runs/" + encodeURIComponent(runId) + "?lang=" + lang);
  if (!res.ok) return;
  activeReport = await res.json();
  document.getElementById("emptyState").hidden = true;
  document.getElementById("reportCanvas").hidden = false;
  document.getElementById("openTabLink").href = "/runs/" + encodeURIComponent(runId) + "/view?lang=" + lang;
  document.getElementById("downloadLink").href = "/runs/" + encodeURIComponent(runId) + "/download";
  document.getElementById("downloadLink").download = runId + "-report.html";
  renderActiveReport();
}

function renderTabs() {
  const wrap = document.getElementById("stepTabs");
  wrap.innerHTML = "";
  if (!activeReport) return;
  activeReport.steps.forEach((step, idx) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "seg-btn";
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", String(idx === activeStep));
    const dot = document.createElement("span");
    const ok = step.status === "PASSED" && !step.pixelCheck?.isBlank && !step.mediaMissing;
    dot.className = "dot" + (ok ? "" : " fail");
    btn.append(dot, document.createTextNode(step.label));
    btn.addEventListener("click", () => { activeStep = idx; renderTabs(); renderStage(); });
    wrap.appendChild(btn);
  });
}

function renderStage() {
  if (!activeReport) return;
  const step = activeReport.steps[activeStep];
  const media = document.getElementById("stageMedia");
  media.innerHTML = "";
  if (!step) {
    const d = document.createElement("div");
    d.className = "no-shot";
    d.textContent = COPY[lang].noShot;
    media.appendChild(d);
    return;
  }
  if (step.imageSrc) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "shot-trigger";
    const img = document.createElement("img");
    img.src = step.imageSrc;
    img.alt = step.label;
    btn.appendChild(img);
    btn.addEventListener("click", () => openLightbox(step));
    media.appendChild(btn);
  } else {
    const d = document.createElement("div");
    d.className = "no-shot";
    d.textContent = COPY[lang].noShot;
    media.appendChild(d);
  }
  const pixelLabel = step.pixelCheck
    ? (step.pixelCheck.isBlank
        ? (lang === "ko" ? "빈 화면 감지" : "Blank screen detected")
        : (lang === "ko" ? "정상 화면 확인" : "Real UI verified"))
    : (step.mediaMissing ? (lang === "ko" ? "이미지 누락" : "Missing image") : "");
  document.getElementById("stagePixelMeta").textContent = [
    pixelLabel,
    step.imageWidth ? step.imageWidth + " × " + step.imageHeight : "",
    (step.durationMs ?? 0) + "ms"
  ].filter(Boolean).join(" · ");
  document.getElementById("stageUrl").textContent = step.url || "";

  const errEl = document.getElementById("stageError");
  if (step.error) {
    errEl.textContent = step.error;
    errEl.hidden = false;
  } else {
    errEl.hidden = true;
  }
  const memoInput = document.getElementById("stepMemoInput");
  memoInput.placeholder = COPY[lang].stepMemoPh + " (" + step.label + ")";
  memoInput.value = stepMemos.get(step.id) || "";
}

function renderExplanations() {
  const sec = document.getElementById("explainSection");
  const items = activeReport?.explanations || [];
  if (!items.length) {
    sec.hidden = true;
    return;
  }
  sec.hidden = false;
  const grid = document.getElementById("explainGrid");
  const t = COPY[lang];
  grid.innerHTML = "";
  for (const item of items) {
    const row = document.createElement("article");
    row.className = "explain-row" + (item.severity === "high" ? " high" : "");
    const h4 = document.createElement("h4");
    h4.textContent = lang === "ko" ? item.titleKo : item.titleEn;
    const p1 = document.createElement("p");
    p1.textContent = (lang === "ko" ? item.meaningKo : item.meaningEn) + " " + (lang === "ko" ? item.impactKo : item.impactEn);
    const p2 = document.createElement("p");
    p2.className = "act";
    p2.textContent = t.explainAction + ": " + (lang === "ko" ? item.actionKo : item.actionEn);
    const det = document.createElement("details");
    det.className = "raw-det";
    if (techExpanded) det.open = true;
    const sum = document.createElement("summary");
    sum.textContent = t.explainRaw;
    const code = document.createElement("code");
    code.textContent = item.raw + (item.url && !String(item.raw).includes(item.url) ? " · " + item.url : "");
    det.append(sum, code);
    row.append(h4, p1, p2, det);
    grid.appendChild(row);
  }
}

function renderTechFoot() {
  const kvWrap = document.getElementById("techKvList");
  kvWrap.innerHTML = "";
  if (!activeReport) return;
  const rows = [
    [lang === "ko" ? "최신성" : "Freshness", activeReport.freshness.status + " — " + (lang === "ko" ? activeReport.freshness.detailKo : activeReport.freshness.detailEn)],
    ["Git HEAD", activeReport.fingerprint?.gitHead || "UNBOUND"],
    ["Working-Tree SHA-256", activeReport.fingerprint?.uncommittedDiffSha256 || "UNBOUND"],
    ["Artifact SHA-256", activeReport.artifactSha256 || "N/A"]
  ];
  for (const [k, v] of rows) {
    const div = document.createElement("div");
    div.className = "kv";
    const sp = document.createElement("span");
    sp.textContent = k;
    const cd = document.createElement("code");
    cd.textContent = v;
    div.append(sp, cd);
    kvWrap.appendChild(div);
  }
  const ul = document.getElementById("techLogs");
  ul.innerHTML = "";
  const entries = [
    ...(activeReport.console || []).map((c) => "[" + (c.type || "log") + "] " + (c.text || "")),
    ...(activeReport.networkFailures || []).map((n) => "[" + (n.error || "NET") + "] " + (n.url || ""))
  ];
  if (!entries.length) {
    ul.hidden = true;
  } else {
    ul.hidden = false;
    for (const line of entries) {
      const li = document.createElement("li");
      li.textContent = line;
      ul.appendChild(li);
    }
  }
}

function renderActiveReport() {
  if (!activeReport) return;
  const t = COPY[lang];
  const lvl = (activeReport.verdict.level || "PASS").toLowerCase();
  const statusEl = document.getElementById("verdictStatusLine");
  statusEl.className = "status-line " + lvl;
  document.getElementById("verdictDot").className = "dot" + (lvl === "pass" ? "" : " " + lvl);
  document.getElementById("verdictStatusText").textContent = t.statusLabels[activeReport.verdict.level] || activeReport.verdict.level;
  document.getElementById("verdictHeadline").textContent = lang === "ko" ? activeReport.verdict.headlineKo : activeReport.verdict.headlineEn;
  const errCount = activeReport.verdict.counts.networkFailures + activeReport.verdict.counts.consoleErrors + activeReport.verdict.counts.blankScreens;
  const dt = String(activeReport.capturedAt || "").slice(0, 16).replace("T", " ");
  document.getElementById("verdictMeta").textContent = [
    activeReport.name,
    dt,
    lang === "ko" ? activeReport.freshness.detailKo : activeReport.freshness.detailEn,
    lang === "ko" ? "오류 " + errCount + "건" : errCount + " issue(s)"
  ].filter(Boolean).join(" · ");
  const demoBanner = document.getElementById("demoBanner");
  if (activeReport.verdict.isDemo) {
    demoBanner.textContent = t.demoBanner;
    demoBanner.hidden = false;
  } else {
    demoBanner.hidden = true;
  }
  renderTabs();
  renderStage();
  renderExplanations();
  renderTechFoot();
  updateDecisionPreview();
}

function collectDecisionRecord() {
  if (!activeReport) return null;
  const reviewer = (document.getElementById("reviewerInput").value || "").trim();
  const note = (document.getElementById("decisionNote").value || "").trim();
  const stepNotes = [];
  for (const step of activeReport.steps) {
    const memo = stepMemos.get(step.id);
    if (memo) stepNotes.push({ stepId: step.id, label: step.label, note: memo });
  }
  return {
    schemaVersion: "0.1",
    kind: "proofrun-human-decision",
    runId: activeReport.runId,
    decision: decisionState || "APPROVED",
    reportName: activeReport.name,
    reportVerdict: activeReport.verdict.level,
    reviewer: reviewer || null,
    note: note || null,
    stepNotes,
    artifactSha256: activeReport.artifactSha256,
    gitHead: activeReport.fingerprint?.gitHead ?? null,
    decidedAt: new Date().toISOString()
  };
}

function buildDecisionMessage(rec) {
  const isKo = lang === "ko";
  const label = rec.decision === "APPROVED"
    ? (isKo ? "승인 (APPROVED)" : "APPROVED")
    : (isKo ? "수정 요청 (REQUEST CHANGES)" : "REQUEST CHANGES");
  const lines = [
    "[ProofRun " + (isKo ? "검토 회신" : "Sign-Off") + "] " + rec.reportName,
    (isKo ? "결정" : "Decision") + ": " + label,
    (isKo ? "검증 판정" : "Proof Verdict") + ": " + rec.reportVerdict + (rec.gitHead ? " (Git " + rec.gitHead.slice(0, 8) + ")" : "")
  ];
  if (rec.reviewer) lines.push((isKo ? "검토자" : "Reviewer") + ": " + rec.reviewer);
  if (rec.note) lines.push((isKo ? "메모" : "Note") + ": " + rec.note);
  if (rec.stepNotes.length) {
    lines.push(isKo ? "화면별 메모:" : "Screen notes:");
    for (const s of rec.stepNotes) lines.push("- " + s.label + ": " + s.note);
  }
  return lines.join("\\n");
}

function updateDecisionPreview() {
  if (!decisionState || !activeReport) return;
  document.getElementById("decisionPreview").textContent = buildDecisionMessage(collectDecisionRecord());
}

function chooseDecision(state) {
  decisionState = state;
  document.getElementById("approveBtn").setAttribute("aria-pressed", String(state === "APPROVED"));
  document.getElementById("changesBtn").setAttribute("aria-pressed", String(state === "REQUEST_CHANGES"));
  document.getElementById("signoffDrawer").hidden = false;
  updateDecisionPreview();
}

async function persistDecision(rec) {
  const res = await fetch("/api/decision", {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
    body: JSON.stringify(rec)
  });
  if (res.ok) {
    document.getElementById("saveStateText").textContent = COPY[lang].savedCopied;
    await loadRuns();
    return true;
  }
  return false;
}

function showError(payload) {
  const box = document.getElementById("errorBox");
  box.innerHTML = "";
  const ex = payload.explanation;
  const title = document.createElement("strong");
  title.textContent = ex ? (lang === "ko" ? ex.titleKo : ex.titleEn) : (payload.error || "Error");
  box.appendChild(title);
  if (ex) {
    const act = document.createElement("p");
    act.textContent = lang === "ko" ? ex.actionKo : ex.actionEn;
    box.appendChild(act);
  }
  if (payload.error) {
    const code = document.createElement("code");
    code.textContent = payload.error;
    box.appendChild(code);
  }
  box.hidden = false;
}

function setBusy(busy, msg) {
  document.getElementById("checkBtn").disabled = busy;
  document.getElementById("demoBtn").disabled = busy;
  document.getElementById("emptyDemoBtn").disabled = busy;
  document.getElementById("statusLine").textContent = msg || "";
}

async function triggerDemo() {
  document.getElementById("errorBox").hidden = true;
  setBusy(true, COPY[lang].runningDemo);
  try {
    const res = await fetch("/api/demo", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({ lang })
    });
    const data = await res.json();
    if (!res.ok) showError(data);
    else {
      await loadRuns();
      await selectRun(data.runId);
    }
  } catch (err) {
    showError({ error: String(err) });
  } finally {
    setBusy(false, "");
  }
}

function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("urlInput").placeholder = t.urlPh;
  document.getElementById("reviewerInput").placeholder = t.reviewerPh;
  document.getElementById("decisionNote").placeholder = t.notePh;
  document.getElementById("langBtn").textContent = lang === "ko" ? "EN" : "한국어";
  document.getElementById("techToggleBtn").textContent = techExpanded ? t.techToggleClose : t.techToggleOpen;
  loadDoctor();
  renderRunsStrip();
  renderDecisionsList();
  if (activeReport) {
    document.getElementById("openTabLink").href = "/runs/" + encodeURIComponent(activeRunId) + "/view?lang=" + lang;
    renderActiveReport();
  }
}

const dialog = document.getElementById("lightbox");
function openLightbox(step) {
  document.getElementById("lbTitle").textContent = step.label;
  const img = document.getElementById("lbImg");
  img.src = step.imageSrc;
  img.alt = step.label;
  document.getElementById("lbMeta").textContent = [step.imageWidth ? step.imageWidth + " × " + step.imageHeight : "", step.url || ""].filter(Boolean).join(" · ");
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

document.getElementById("checkForm").addEventListener("submit", async (e) => {
  e.preventDefault();
  document.getElementById("errorBox").hidden = true;
  setBusy(true, COPY[lang].runningCheck);
  try {
    const res = await fetch("/api/check", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-ProofRun-Token": BOOT.token },
      body: JSON.stringify({
        url: document.getElementById("urlInput").value.trim(),
        mobile: document.getElementById("mobileOpt").checked,
        lang
      })
    });
    const data = await res.json();
    if (!res.ok) showError(data);
    else {
      await loadRuns();
      await selectRun(data.runId);
    }
  } catch (err) {
    showError({ error: String(err) });
  } finally {
    setBusy(false, "");
  }
});

document.getElementById("demoBtn").addEventListener("click", triggerDemo);
document.getElementById("emptyDemoBtn").addEventListener("click", triggerDemo);
document.getElementById("langBtn").addEventListener("click", () => { lang = lang === "ko" ? "en" : "ko"; applyLang(); });
document.getElementById("copySummaryBtn").addEventListener("click", async () => {
  if (!activeReport) return;
  const md = lang === "ko" ? activeReport.summaryKo : activeReport.summaryEn;
  try { await navigator.clipboard.writeText(md); } catch {}
  showToast(COPY[lang].copied);
});
document.getElementById("stepMemoInput").addEventListener("input", (e) => {
  if (!activeReport) return;
  const step = activeReport.steps[activeStep];
  if (!step) return;
  const val = e.target.value.trim();
  if (val) stepMemos.set(step.id, val);
  else stepMemos.delete(step.id);
  updateDecisionPreview();
});
document.getElementById("techToggleBtn").addEventListener("click", () => {
  techExpanded = !techExpanded;
  document.querySelectorAll("details.raw-det").forEach((d) => { d.open = techExpanded; });
  document.getElementById("techToggleBtn").textContent = techExpanded ? COPY[lang].techToggleClose : COPY[lang].techToggleOpen;
});
document.getElementById("approveBtn").addEventListener("click", () => chooseDecision("APPROVED"));
document.getElementById("changesBtn").addEventListener("click", () => chooseDecision("REQUEST_CHANGES"));
document.getElementById("reviewerInput").addEventListener("input", updateDecisionPreview);
document.getElementById("decisionNote").addEventListener("input", updateDecisionPreview);
document.getElementById("saveDecisionBtn").addEventListener("click", async () => {
  const rec = collectDecisionRecord();
  if (!rec) return;
  try { await navigator.clipboard.writeText(buildDecisionMessage(rec)); } catch {}
  await persistDecision(rec);
  showToast(COPY[lang].savedCopied);
});
document.getElementById("downloadDecisionBtn").addEventListener("click", async () => {
  const rec = collectDecisionRecord();
  if (!rec) return;
  await persistDecision(rec);
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(rec, null, 2) + "\\n"], { type: "application/json" }));
  a.download = "proofrun-decision.json";
  a.click();
});

syncThemeIcon();
applyLang();
loadRuns({ autoSelectFirst: true });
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
  playwrightProbe = null
} = {}) {
  const absRepo = resolve(repo);
  const runsDir = join(absRepo, ".proofrun", "ui-runs");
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
        const report = await runDoctor({ repo: absRepo, lang: reqLang, playwrightProbe });
        return sendJson(res, 200, report);
      }

      if (req.method === "GET" && pathname === "/api/runs") {
        const [runs, decisions] = await Promise.all([listRuns(runsDir), loadDecisions(decisionsPath)]);
        return sendJson(res, 200, { runs, decisions });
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
          // Live studio view injects the local CSRF hook without writing any token to disk!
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
