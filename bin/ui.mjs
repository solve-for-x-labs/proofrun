import { randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readdir, readFile, rename, stat, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { runUrlCheck, validateCheckUrl } from "./check.mjs";
import { runDemo } from "./demo.mjs";
import { runDoctor } from "./doctor.mjs";
import { translateDiagnostic } from "./explain.mjs";
import { generateShareableReport, renderShareableHtml } from "./report.mjs";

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

function renderStudioHtml({ token, repoPath, initialLang = "ko" }) {
  const boot = safeJsonForScript({ token, repoPath, initialLang: initialLang === "en" ? "en" : "ko" });
  return `<!doctype html>
<html lang="${initialLang === "en" ? "en" : "ko"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light dark">
  <title>ProofRun Studio · 1-Click Visual Proof</title>
  <style>
    :root {
      color-scheme: light dark;
      --bg-l: #f6f8fb; --bg-d: #08111f;
      --panel-l: #ffffff; --panel-d: #101e34;
      --sub-l: #edf2f9; --sub-d: #0c1729;
      --line-l: #d6e0ec; --line-d: #253d5c;
      --text-l: #0f1f36; --text-d: #ecf4ff;
      --muted-l: #4f647f; --muted-d: #93aac7;
      --accent-l: #0f62fe; --accent-d: #6cb6ff;
      --pass-bg-l: #e6f7ef; --pass-bg-d: #0f362b;
      --pass-fg-l: #0d6847; --pass-fg-d: #7de5b6;
      --warn-bg-l: #fff6e0; --warn-bg-d: #382a10;
      --warn-fg-l: #8f5b00; --warn-fg-d: #ffd479;
      --fail-bg-l: #fdecec; --fail-bg-d: #3e191b;
      --fail-fg-l: #b42318; --fail-fg-d: #ff9c94;
      --bg: var(--bg-l); --panel: var(--panel-l); --sub: var(--sub-l);
      --line: var(--line-l); --text: var(--text-l); --muted: var(--muted-l);
      --accent: var(--accent-l);
      --pass-bg: var(--pass-bg-l); --pass-fg: var(--pass-fg-l);
      --warn-bg: var(--warn-bg-l); --warn-fg: var(--warn-fg-l);
      --fail-bg: var(--fail-bg-l); --fail-fg: var(--fail-fg-l);
    }
    @media (prefers-color-scheme: dark) {
      :root {
        --bg: var(--bg-d); --panel: var(--panel-d); --sub: var(--sub-d);
        --line: var(--line-d); --text: var(--text-d); --muted: var(--muted-d);
        --accent: var(--accent-d);
        --pass-bg: var(--pass-bg-d); --pass-fg: var(--pass-fg-d);
        --warn-bg: var(--warn-bg-d); --warn-fg: var(--warn-fg-d);
        --fail-bg: var(--fail-bg-d); --fail-fg: var(--fail-fg-d);
      }
    }
    @supports (color: light-dark(white, black)) {
      :root {
        --bg: light-dark(var(--bg-l), var(--bg-d));
        --panel: light-dark(var(--panel-l), var(--panel-d));
        --sub: light-dark(var(--sub-l), var(--sub-d));
        --line: light-dark(var(--line-l), var(--line-d));
        --text: light-dark(var(--text-l), var(--text-d));
        --muted: light-dark(var(--muted-l), var(--muted-d));
        --accent: light-dark(var(--accent-l), var(--accent-d));
        --pass-bg: light-dark(var(--pass-bg-l), var(--pass-bg-d));
        --pass-fg: light-dark(var(--pass-fg-l), var(--pass-fg-d));
        --warn-bg: light-dark(var(--warn-bg-l), var(--warn-bg-d));
        --warn-fg: light-dark(var(--warn-fg-l), var(--warn-fg-d));
        --fail-bg: light-dark(var(--fail-bg-l), var(--fail-bg-d));
        --fail-fg: light-dark(var(--fail-fg-l), var(--fail-fg-d));
      }
    }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.55 -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif; }
    .shell { max-width: 1280px; margin: 0 auto; padding: 22px 20px 60px; }
    .top { display: flex; justify-content: space-between; align-items: center; gap: 12px; flex-wrap: wrap; }
    .brand { font-size: 13px; font-weight: 800; letter-spacing: .14em; text-transform: uppercase; color: var(--accent); }
    .badge { display: inline-flex; align-items: center; gap: 6px; padding: 5px 12px; border-radius: 999px; font-size: 12px; font-weight: 700; background: var(--pass-bg); color: var(--pass-fg); }
    .panel { margin-top: 16px; background: var(--panel); border: 1px solid var(--line); border-radius: 18px; padding: 20px; box-shadow: 0 10px 28px rgba(0,0,0,.05); }
    h1 { margin: 8px 0 4px; font-size: clamp(22px, 3vw, 30px); }
    h2 { margin: 0 0 10px; font-size: 18px; }
    .muted { color: var(--muted); margin: 0; }
    .run-form { display: flex; gap: 10px; flex-wrap: wrap; margin-top: 14px; align-items: center; }
    .url-input { flex: 1 1 320px; font: inherit; padding: 11px 14px; border-radius: 12px; border: 1px solid var(--line); background: var(--sub); color: var(--text); }
    button, .btn { font: inherit; font-weight: 600; border: 1px solid var(--line); background: var(--panel); color: var(--text); border-radius: 11px; padding: 10px 16px; cursor: pointer; text-decoration: none; display: inline-flex; align-items: center; gap: 6px; }
    button.primary { background: var(--accent); color: #fff; border-color: transparent; }
    button:disabled { opacity: .6; cursor: wait; }
    button:focus-visible, .url-input:focus-visible { outline: 3px solid var(--accent); outline-offset: 2px; }
    .opt-row { display: flex; gap: 14px; align-items: center; flex-wrap: wrap; margin-top: 12px; font-size: 13px; color: var(--muted); }
    .layout { display: grid; grid-template-columns: 310px minmax(0, 1fr); gap: 16px; margin-top: 16px; align-items: start; }
    .list { display: flex; flex-direction: column; gap: 8px; max-height: 640px; overflow: auto; }
    .run-item { text-align: left; width: 100%; background: var(--sub); border: 1px solid var(--line); border-radius: 12px; padding: 11px 12px; display: flex; flex-direction: column; gap: 4px; }
    .run-item.active { border-color: var(--accent); box-shadow: 0 0 0 2px color-mix(in srgb, var(--accent) 25%, transparent); }
    .run-item small { color: var(--muted); font-size: 12px; }
    .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 11px; font-weight: 800; width: fit-content; }
    .pill.pass { background: var(--pass-bg); color: var(--pass-fg); }
    .pill.warn { background: var(--warn-bg); color: var(--warn-fg); }
    .pill.fail { background: var(--fail-bg); color: var(--fail-fg); }
    .frame-bar { display: flex; justify-content: space-between; align-items: center; gap: 10px; flex-wrap: wrap; margin-bottom: 12px; }
    .report-frame { width: 100%; height: 760px; border: 1px solid var(--line); border-radius: 14px; background: var(--bg); }
    .err-card { margin-top: 14px; padding: 14px 16px; border-radius: 14px; background: var(--fail-bg); color: var(--fail-fg); }
    .err-card code { display: block; margin-top: 6px; font: 12px ui-monospace, monospace; opacity: .9; }
    .dec-list { margin: 8px 0 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; font-size: 13px; }
    .dec-list li { background: var(--sub); border: 1px solid var(--line); border-radius: 10px; padding: 9px 11px; }
    @media (max-width: 960px) { .layout { grid-template-columns: 1fr; } .report-frame { height: 640px; } }
  </style>
</head>
<body>
<main class="shell">
  <header class="top">
    <div>
      <div class="brand">ProofRun Studio · Local 127.0.0.1</div>
      <h1 data-i18n="title">버튼 한 번으로 실제 화면 증거를 만들고 승인받으세요.</h1>
      <p class="muted" data-i18n="sub">터미널 명령이나 설정 파일 없이 웹사이트를 캡처하고, 쉬운 말 해설 + 원클릭 승인 보고서를 바로 공유합니다.</p>
    </div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">
      <span id="doctorBadge" class="badge">Checking...</span>
      <button type="button" id="langBtn">Switch to English</button>
    </div>
  </header>

  <section class="panel">
    <form id="checkForm" class="run-form">
      <input id="urlInput" class="url-input" type="url" placeholder="https://example.com 또는 http://localhost:3000" required>
      <button type="submit" id="checkBtn" class="primary" data-i18n="checkBtn">지금 화면 검증하기</button>
      <button type="button" id="demoBtn" data-i18n="demoBtn">1초 체험 샘플 실행</button>
    </form>
    <div class="opt-row">
      <label><input type="checkbox" id="mobileOpt" checked> <span data-i18n="mobileOpt">모바일 화면(390×844)도 함께 캡처</span></label>
      <span id="statusLine"></span>
    </div>
    <div id="errorBox" class="err-card" hidden></div>
  </section>

  <div class="layout">
    <aside class="panel" style="margin-top:0">
      <h2 data-i18n="runsTitle">최근 검증 기록</h2>
      <div id="runsList" class="list"></div>
      <h2 style="margin-top:20px" data-i18n="decTitle">저장된 검토 결정</h2>
      <ul id="decisionsList" class="dec-list"></ul>
    </aside>

    <section class="panel" style="margin-top:0">
      <div class="frame-bar">
        <h2 id="viewerHeading" style="margin:0" data-i18n="viewerHead">시각 증거 보고서 미리보기</h2>
        <div id="viewerActions" style="display:flex;gap:8px;flex-wrap:wrap" hidden>
          <a id="openTabLink" class="btn" target="_blank" rel="noreferrer" data-i18n="openTab">새 탭에서 크게 보기 ↗</a>
          <a id="downloadLink" class="btn primary" download data-i18n="downloadHtml">공유용 report.html 다운로드</a>
        </div>
      </div>
      <p id="emptyPreview" class="muted" data-i18n="emptyPreview">위에서 URL을 입력하거나 「1초 체험 샘플 실행」을 누르면 실제 보고서와 1클릭 승인 카드가 여기에 바로 열립니다.</p>
      <iframe id="reportFrame" class="report-frame" title="ProofRun Report Preview" hidden></iframe>
    </section>
  </div>
</main>
<script>
const BOOT = ${boot};
const COPY = {
  ko: {
    title: "버튼 한 번으로 실제 화면 증거를 만들고 승인받으세요.",
    sub: "터미널 명령이나 설정 파일 없이 웹사이트를 캡처하고, 쉬운 말 해설 + 원클릭 승인 보고서를 바로 공유합니다.",
    checkBtn: "지금 화면 검증하기",
    demoBtn: "1초 체험 샘플 실행",
    mobileOpt: "모바일 화면(390×844)도 함께 캡처",
    runsTitle: "최근 검증 기록",
    decTitle: "저장된 검토 결정",
    viewerHead: "시각 증거 보고서 미리보기",
    openTab: "새 탭에서 크게 보기 ↗",
    downloadHtml: "공유용 report.html 다운로드",
    emptyPreview: "위에서 URL을 입력하거나 「1초 체험 샘플 실행」을 누르면 실제 보고서와 1클릭 승인 카드가 여기에 바로 열립니다.",
    runningCheck: "실제 브라우저로 데스크톱·모바일 화면을 캡처하고 픽셀을 검증하는 중...",
    runningDemo: "1초 체험 샘플 보고서를 만드는 중...",
    noRuns: "아직 실행 기록이 없습니다.",
    noDecs: "아직 저장된 승인/수정 요청 기록이 없습니다.",
    doctorReady: "환경 정상 · 브라우저 캡처 가능",
    doctorNoPw: "코어 정상 · URL 캡처 시 Playwright 1회 설치 필요"
  },
  en: {
    title: "Capture real visual proof and collect human sign-off in one click.",
    sub: "No CLI flags or JSON specs — capture desktop & mobile screens, translate technical errors into plain language, and share a single HTML report.",
    checkBtn: "Verify URL Now",
    demoBtn: "Run 1-Second Demo",
    mobileOpt: "Also capture Mobile (390×844)",
    runsTitle: "Recent Proof Runs",
    decTitle: "Saved Sign-Off Decisions",
    viewerHead: "Visual Proof Report Preview",
    openTab: "Open in New Tab ↗",
    downloadHtml: "Download Shareable report.html",
    emptyPreview: "Enter a URL above or click 'Run 1-Second Demo' to preview a live visual proof report and sign-off card here.",
    runningCheck: "Capturing desktop & mobile screens and verifying pixels...",
    runningDemo: "Building 1-second zero-dependency demo report...",
    noRuns: "No runs recorded yet.",
    noDecs: "No saved sign-off decisions yet.",
    doctorReady: "Ready · Browser capture enabled",
    doctorNoPw: "Core Ready · Install Playwright once for live URL capture"
  }
};

let lang = BOOT.initialLang || "ko";
let activeRunId = null;

function applyLang() {
  document.documentElement.lang = lang;
  const t = COPY[lang];
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    const k = el.getAttribute("data-i18n");
    if (t[k]) el.textContent = t[k];
  });
  document.getElementById("langBtn").textContent = lang === "ko" ? "Switch to English" : "한국어로 보기";
  loadDoctor();
  loadRuns();
}

async function loadDoctor() {
  try {
    const res = await fetch("/api/doctor?lang=" + lang);
    const data = await res.json();
    const pw = (data.checks || []).find((c) => c.id === "playwright");
    const badge = document.getElementById("doctorBadge");
    badge.textContent = pw && pw.status === "PASS" ? COPY[lang].doctorReady : COPY[lang].doctorNoPw;
  } catch {}
}

function selectRun(runId) {
  activeRunId = runId;
  const viewUrl = "/runs/" + encodeURIComponent(runId) + "/view?lang=" + lang;
  const dlUrl = "/runs/" + encodeURIComponent(runId) + "/download";
  const frame = document.getElementById("reportFrame");
  frame.src = viewUrl;
  frame.hidden = false;
  document.getElementById("emptyPreview").hidden = true;
  document.getElementById("viewerActions").hidden = false;
  document.getElementById("openTabLink").href = viewUrl;
  document.getElementById("downloadLink").href = dlUrl;
  document.getElementById("downloadLink").download = runId + "-report.html";
  document.querySelectorAll(".run-item").forEach((el) => el.classList.toggle("active", el.dataset.runId === runId));
}

async function loadRuns() {
  const res = await fetch("/api/runs");
  const data = await res.json();
  const list = document.getElementById("runsList");
  list.innerHTML = "";
  const runs = data.runs || [];
  if (!runs.length) {
    const p = document.createElement("p");
    p.className = "muted";
    p.textContent = COPY[lang].noRuns;
    list.appendChild(p);
  } else {
    for (const r of runs) {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "run-item" + (r.runId === activeRunId ? " active" : "");
      btn.dataset.runId = r.runId;
      const pill = document.createElement("span");
      const cls = r.status !== "PASSED" ? "fail" : (r.demoSample ? "warn" : "pass");
      pill.className = "pill " + cls;
      pill.textContent = r.demoSample ? "DEMO" : r.status;
      const b = document.createElement("strong");
      b.textContent = r.name;
      const sm = document.createElement("small");
      sm.textContent = (r.capturedAt || "").slice(0, 19).replace("T", " ") + " · " + r.stepsCount + " steps";
      btn.append(pill, b, sm);
      btn.addEventListener("click", () => selectRun(r.runId));
      list.appendChild(btn);
    }
  }

  const decUl = document.getElementById("decisionsList");
  decUl.innerHTML = "";
  const decs = data.decisions || [];
  if (!decs.length) {
    const li = document.createElement("li");
    li.className = "muted";
    li.textContent = COPY[lang].noDecs;
    decUl.appendChild(li);
  } else {
    for (const d of decs.slice(0, 10)) {
      const li = document.createElement("li");
      const strong = document.createElement("strong");
      strong.textContent = (d.decision === "APPROVED" ? "✅ " : "🔁 ") + (d.reportName || d.runId || "Proof");
      const br = document.createElement("br");
      const meta = document.createElement("span");
      meta.className = "muted";
      meta.textContent = [d.reviewer || "Reviewer", d.note || "", (d.decidedAt || "").slice(0, 16).replace("T", " ")].filter(Boolean).join(" · ");
      li.append(strong, br, meta);
      decUl.appendChild(li);
    }
  }
}

function showError(payload) {
  const box = document.getElementById("errorBox");
  box.innerHTML = "";
  const ex = payload.explanation;
  const title = document.createElement("strong");
  title.textContent = ex ? (lang === "ko" ? ex.titleKo : ex.titleEn) : (payload.error || "Error");
  box.appendChild(title);
  if (ex) {
    const act = document.createElement("div");
    act.style.marginTop = "4px";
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
  document.getElementById("statusLine").textContent = msg || "";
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
    if (!res.ok) {
      showError(data);
    } else {
      await loadRuns();
      selectRun(data.runId);
    }
  } catch (err) {
    showError({ error: String(err) });
  } finally {
    setBusy(false, "");
  }
});

document.getElementById("demoBtn").addEventListener("click", async () => {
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
      selectRun(data.runId);
    }
  } finally {
    setBusy(false, "");
  }
});

document.getElementById("langBtn").addEventListener("click", () => {
  lang = lang === "ko" ? "en" : "ko";
  applyLang();
  if (activeRunId) selectRun(activeRunId);
});

// Refresh saved decisions when iframe posts one
window.addEventListener("focus", () => { loadRuns(); });

applyLang();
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
