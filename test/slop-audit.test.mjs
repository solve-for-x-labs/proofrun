import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  SLOP_KINDS,
  buildSlopFixInstructions,
  classifySlopFindings,
  lintStaticHtmlSimplicity
} from "../bin/slop-audit.mjs";
import { buildShipPillars, runShipCheck } from "../bin/ship.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { MCP_TOOLS } from "../bin/mcp.mjs";

const execFileAsync = promisify(execFile);

test("classifySlopFindings detects all 5 high-precision AI slop patterns and avoids false positives", () => {
  assert.equal(SLOP_KINDS.size, 5);

  // Clean focused page -> 100/100 Focus Score, zero findings
  const clean = classifySlopFindings({
    uiLabels: [
      { tag: "h1", selector: "h1", text: "Less clutter. Zero broken launches." },
      { tag: "button", selector: "button#copy", text: "Copy AI Fix Request" },
      { tag: "button", selector: "button#inbox", text: "Issues (3)" },
      { tag: "a", selector: "a#cws", text: "Install Chrome Extension" }
    ],
    bodyTexts: [
      { tag: "p", selector: "main p", text: "One check verifies layout, accessibility, security, and focus." }
    ],
    aboveFoldPillCount: 3,
    maxSiblingPillCluster: { count: 2, selector: ".status-row" },
    duplicateCards: []
  });
  assert.equal(clean.findings.length, 0);
  assert.equal(clean.focusScore, 100);

  // Sloppy vibe-coded page -> catches all 5 deterministic rules
  const sloppy = classifySlopFindings({
    uiLabels: [
      { tag: "h1", selector: "h1", text: "Welcome to Acme Corp", rect: { x: 20, y: 20, width: 320, height: 40 } },
      { tag: "button", selector: "button#rls", text: "Check RLS (Read-Only)", rect: { x: 20, y: 80, width: 180, height: 40 } },
      { tag: "button", selector: "button#exp", text: "내보내기 (고급 JSON)", rect: { x: 220, y: 80, width: 160, height: 40 } }
    ],
    bodyTexts: [
      { tag: "p", selector: ".hero p", text: "Lorem ipsum dolor sit amet, consectetur adipiscing elit." },
      { tag: "p", selector: ".price", text: "Starting at {{plan.price}} with **instant setup**" },
      { tag: "p", selector: ".todo", text: "TODO: replace this marketing paragraph before launch" }
    ],
    aboveFoldPillCount: 9,
    maxSiblingPillCluster: { count: 8, selector: ".trust-strip", rect: { x: 20, y: 140, width: 600, height: 40 } },
    duplicateCards: [
      { count: 3, selector: ".feature-grid", sample: "Fast reliable cloud workflow built for modern engineering teams" }
    ]
  });

  const kinds = new Set(sloppy.findings.map((f) => f.kind));
  assert.ok(kinds.has("slop-placeholder-copy"));
  assert.ok(kinds.has("slop-raw-syntax-leak"));
  assert.ok(kinds.has("slop-parenthetical-ui"));
  assert.ok(kinds.has("slop-pill-clutter"));
  assert.ok(kinds.has("slop-duplicate-cards"));
  assert.ok(sloppy.focusScore < 80);

  // Non-parenthetical finding descriptions themselves avoid parenthetical clutter
  for (const f of sloppy.findings) {
    if (f.kind === "slop-parenthetical-ui") continue;
    assert.doesNotMatch(f.detailKo, /\([^)]{2,}\)/);
    assert.doesNotMatch(f.detailEn, /\([^)]{2,}\)/);
  }

  const koLines = buildSlopFixInstructions(sloppy.findings, { lang: "ko" });
  const enLines = buildSlopFixInstructions(sloppy.findings, { lang: "en" });
  assert.ok(koLines.length >= 4);
  assert.ok(enLines.length >= 4);
});

test("lintStaticHtmlSimplicity catches parenthetical UI labels and fake PayFlow wireframes while ignoring code/script", () => {
  const dirtyHtml = `<!doctype html><html lang="ko"><body>
    <h1>대시보드 (베타 버전)</h1>
    <button>내보내기 (JSON 형식)</button>
    <p>일반 문단 설명</p>
    <pre><code>fn(arg1, arg2)</code></pre>
    <script>function makeProductSvg() { return "PayFlow"; }</script>
  </body></html>`;
  const dirtyRes = lintStaticHtmlSimplicity(dirtyHtml, { label: "dirty.html" });
  assert.equal(dirtyRes.ok, false);
  assert.ok(dirtyRes.violations.some((v) => v.rule === "ui-parentheses"));
  assert.ok(dirtyRes.violations.some((v) => v.rule === "fake-wireframe"));

  const cleanHtml = `<!doctype html><html lang="ko"><body>
    <h1>군더더기는 덜어내고, 깨짐 없이 배포하세요.</h1>
    <button>AI 수정 요청 복사</button>
    <pre><code>npx @solve-for-x-labs/proofrun ship</code></pre>
    <script>function run(a, b) { return a + b; }</script>
  </body></html>`;
  const cleanRes = lintStaticHtmlSimplicity(cleanHtml, { label: "clean.html" });
  assert.equal(cleanRes.ok, true);
  assert.equal(cleanRes.violations.length, 0);
});

test("buildShipPillars includes 6th focus pillar: WARN by default, FAIL under strictSlop", () => {
  const auditManifest = {
    routes: [{
      route: "/",
      surfaces: [{
        id: "desktop",
        domAudit: {
          focusScore: 86,
          slopFindings: [
            { kind: "slop-placeholder-copy", selector: "p", detailKo: "더미 문구 노출", detailEn: "Placeholder copy leaked" },
            { kind: "slop-parenthetical-ui", selector: "button", detailKo: "버튼 소괄호 군더더기", detailEn: "Parenthetical button clutter" }
          ]
        },
        issues: []
      }]
    }]
  };

  const advisory = buildShipPillars({ targetUrl: "https://example.com/", auditManifest, linksManifest: { pagesCrawled: 1, linksChecked: 1, brokenCount: 0 } });
  assert.equal(advisory.pillars.length, 6);
  const focusAdv = advisory.pillars.find((p) => p.id === "focus");
  assert.equal(focusAdv.status, "WARN");
  assert.equal(focusAdv.focusScore, 86);

  const strict = buildShipPillars({ targetUrl: "https://example.com/", auditManifest, linksManifest: { pagesCrawled: 1, linksChecked: 1, brokenCount: 0 }, strictSlop: true });
  const focusStrict = strict.pillars.find((p) => p.id === "focus");
  assert.equal(focusStrict.status, "FAIL");

  const shipTool = MCP_TOOLS.find((t) => t.name === "proofrun_ship");
  assert.ok(shipTool?.inputSchema?.properties?.strictSlop);
});

test("live Chrome CDP runShipCheck detects AI slop as WARN by default and blocks under --strict-slop", async (t) => {
  if (!(await findSystemBrowser())) {
    t.skip("No system Chromium browser available");
    return;
  }

  let sloppyMode = false;
  const secureHeaders = {
    "Content-Type": "text/html; charset=utf-8",
    "Strict-Transport-Security": "max-age=63072000; includeSubDomains",
    "X-Frame-Options": "DENY",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Content-Security-Policy": "default-src 'self' 'unsafe-inline'"
  };
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    res.writeHead(200, secureHeaders);
    if (!sloppyMode) {
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Clean Focus App</title><meta name="description" content="Focused web app."><meta property="og:title" content="Clean Focus App"><meta property="og:description" content="Focused web app."><meta property="og:image" content="https://example.com/og.png"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="https://example.com/"></head><body style="margin:0;background:#fff;color:#111827;font-family:sans-serif"><main style="padding:48px;min-height:420px"><h1>Clean Focus App</h1><p>Only what matters is on screen.</p><button type="button" style="padding:10px 18px;background:#1b64da;color:#fff;border:0;border-radius:8px">Start Check</button></main></body></html>`);
      return;
    }
    res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sloppy App</title><meta name="description" content="Sloppy web app."><meta property="og:title" content="Sloppy App"><meta property="og:description" content="Sloppy web app."><meta property="og:image" content="https://example.com/og.png"><meta name="twitter:card" content="summary_large_image"><link rel="canonical" href="https://example.com/"></head><body style="margin:0;background:#fff;color:#111827;font-family:sans-serif"><main style="padding:48px;min-height:420px"><h1>Acme Corp Dashboard</h1><div class="badge-row" style="display:flex;flex-wrap:wrap;gap:6px">${Array.from({ length: 8 }, (_, i) => `<span class="badge" style="display:inline-block;padding:4px 10px;border-radius:999px;background:#eef2ff;color:#1e3a8a;font-size:12px">Feature ${i + 1}</span>`).join("")}</div><p>Lorem ipsum dolor sit amet {{user.name}} with **bold markdown**.</p><button type="button" style="padding:10px 18px;background:#1b64da;color:#fff;border:0;border-radius:8px">Export Data (JSON Format)</button></main></body></html>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const targetUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-slop-e2e-"));

  try {
    const cleanRes = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: false,
      receipt: false,
      lang: "en",
      waitMs: 50
    });
    assert.equal(cleanRes.shipDecision, "SHIP_READY");
    assert.equal(cleanRes.manifest.pillars.length, 6);
    assert.equal(cleanRes.manifest.pillars.find((p) => p.id === "focus").status, "PASS");
    assert.equal(cleanRes.manifest.focusScore, 100);

    sloppyMode = true;
    const warnRes = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "sloppy-warn"),
      mobile: false,
      receipt: false,
      lang: "en",
      waitMs: 50
    });
    assert.equal(warnRes.shipDecision, "SHIP_READY");
    const warnFocus = warnRes.manifest.pillars.find((p) => p.id === "focus");
    assert.equal(warnFocus.status, "WARN");
    assert.ok(warnFocus.issueCount >= 3);
    assert.ok(warnRes.manifest.focusScore < 100);
    assert.match(warnRes.manifest.fixPrompt?.en || "", /placeholder|syntax|parenthetical|badge/i);

    const strictRes = await runShipCheck(targetUrl, {
      repo: repoDir,
      outDir: join(repoDir, "sloppy-strict"),
      mobile: false,
      strictSlop: true,
      receipt: false,
      lang: "en",
      waitMs: 50
    });
    assert.equal(strictRes.shipDecision, "DO_NOT_SHIP");
    assert.equal(strictRes.manifest.pillars.find((p) => p.id === "focus").status, "FAIL");

    let exitCode = 0;
    try {
      await execFileAsync(process.execPath, [
        resolve("bin/proofrun.mjs"),
        "ship",
        targetUrl,
        "--no-mobile",
        "--strict-slop",
        "--no-receipt",
        "--out",
        join(repoDir, "cli-strict"),
        "--json"
      ], { encoding: "utf8" });
    } catch (err) {
      exitCode = err.code;
    }
    assert.equal(exitCode, 3);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});
