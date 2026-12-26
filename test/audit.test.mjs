import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { verifySignOffReceipt } from "../bin/sdk.mjs";
import {
  buildAuditPrMarkdown,
  computeHealthScore,
  discoverSitemapRoutes,
  downloadBaselineAuditFromRelease,
  normalizeMinScore,
  normalizeRoutes,
  parseSitemapXml,
  publishBaselineAuditToRelease,
  runSiteAudit,
  uploadAuditPrVisualAssets
} from "../bin/audit.mjs";
import { postPrComment, runVisualCompare } from "../bin/compare.mjs";
import { validateProofRunConfig } from "../bin/config.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { callMcpTool } from "../bin/mcp.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";

const exec = promisify(execFile);

function makeShot(w, h, [r1, g1, b1]) {
  const rgba = Buffer.alloc(w * h * 4, 255);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      if (y < Math.floor(h / 2) && x >= 4 && x < w - 4) {
        rgba[i] = r1; rgba[i + 1] = g1; rgba[i + 2] = b1; rgba[i + 3] = 255;
      }
    }
  }
  return encodePngRgba(w, h, rgba);
}

test("normalizeRoutes normalizes, deduplicates, and blocks external host escapes", () => {
  assert.deepEqual(normalizeRoutes(["/", "pricing", "/pricing/", "/checkout?plan=pro"]), ["/", "/pricing", "/checkout?plan=pro"]);
  assert.deepEqual(normalizeRoutes(""), ["/"]);
  assert.throws(() => normalizeRoutes(["https://evil.example/steal"]), /same-origin path/i);
  assert.throws(() => normalizeRoutes(["//evil.example/steal"]), /same-origin path/i);
});

test("computeHealthScore grades clean vs broken multi-route surfaces deterministically", () => {
  const perfect = computeHealthScore([
    { route: "/", surfaces: [{ ok: true, issues: [] }, { ok: true, issues: [] }] }
  ]);
  assert.equal(perfect.score, 100);
  assert.equal(perfect.grade, "A");

  const broken = computeHealthScore([
    {
      route: "/checkout",
      surfaces: [
        {
          ok: false,
          issues: [
            { kind: "cta-occluded" },
            { kind: "overflow" },
            { kind: "text-clipped" },
            { kind: "console" },
            { kind: "low-contrast" },
            { kind: "broken-copy" }
          ]
        }
      ]
    }
  ]);
  assert.equal(broken.score, 30);
  assert.equal(broken.grade, "F");
});

test("runSiteAudit audits multiple routes with auto-discovery, Health Score, Scorecard HTML, and Master AI Fix Prompt", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-audit-"));
  const fakeLauncher = async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) { currentUrl = url; return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return `Page ${currentUrl}`; },
            url() { return currentUrl; },
            async evaluate(fn) {
              const src = String(fn);
              if (src.includes('querySelectorAll("a[href]")')) {
                return ["/", "/pricing", "/checkout", "https://external.example/docs"];
              }
              if (src.includes('querySelectorAll("img")')) {
                const isPricingMobile = currentUrl.includes("/pricing") && viewport.width <= 500;
                const isCheckout = currentUrl.includes("/checkout");
                return {
                  broken: 0,
                  overflow: isPricingMobile ? 44 : 0,
                  clippedElements: [],
                  occludedCtas: isCheckout
                    ? [{ tag: "button", selector: "button#buy-now", text: "Buy Now", occludedBy: "div.sticky-bar", rect: { x: 20, y: 500, width: 200, height: 48 } }]
                    : []
                };
              }
              return undefined;
            },
            async screenshot({ path }) {
              const isAfter = currentUrl.includes("after");
              const png = makeShot(48, 36, isAfter ? [49, 130, 246] : [30, 41, 59]);
              await writeFile(path, png);
              return png;
            }
          };
        },
        async close() {}
      }),
      async close() {}
    })
  });

  try {
    const res = await runSiteAudit({
      beforeUrl: "https://before.local",
      afterUrl: "https://after.local",
      discover: true,
      maxRoutes: 4,
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      lang: "ko",
      launcher: fakeLauncher
    });

    assert.equal(res.verdict, "FAIL");
    assert.equal(res.manifest.kind, "proofrun-site-audit");
    assert.equal(res.manifest.protocol, "pbp/1.0");
    assert.deepEqual(res.manifest.routes.map((r) => r.route), ["/", "/pricing", "/checkout"]);
    assert.ok(res.healthScore < 100);
    assert.equal(validateProofBundle(res.manifest).valid, true);
    assert.match(res.manifest.fixPrompt.ko, /\/pricing/);
    assert.match(res.manifest.fixPrompt.ko, /\/checkout/);
    assert.match(res.manifest.fixPrompt.ko, /button#buy-now/);
    assert.match(res.manifest.fixPrompt.en, /Horizontal overflow \+44px/);

    const scorecard = await readFile(res.scorecardPath, "utf8");
    assert.match(scorecard, /<meta name="color-scheme" content="light">/);
    assert.match(scorecard, /copyFixPromptBtn/);
    assert.match(scorecard, /role="status"/);
    assert.match(scorecard, /\/pricing/);
    assert.match(scorecard, /\/checkout/);

    const prMd = await readFile(res.prPath, "utf8");
    assert.match(prMd, /Health Score/);
    assert.match(prMd, /\/checkout/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP supports --click interactive state capture before DOM audit and screenshot", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const server = createServer((req, res) => {
    const isAfter = req.url.includes("after");
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html><head><style>
        body { margin: 0; padding: 24px; background: #fff; font: 16px sans-serif; }
        #open-modal { padding: 10px 18px; background: #191f28; color: #fff; border: 0; border-radius: 8px; }
        #modal { display: none; margin-top: 20px; padding: 20px; width: 320px; background: ${isAfter ? "#ef4444" : "#3182f6"}; color: #fff; border-radius: 10px; }
        #modal.open { display: block; }
      </style></head>
      <body>
        <button id="open-modal" type="button" onclick="document.getElementById('modal').classList.add('open')">Open Dialog</button>
        <div id="modal">Interactive State Content</div>
      </body></html>`);
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-click-cdp-"));
  try {
    const withoutClick = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      outDir: join(repoDir, "no-click"),
      mobile: false,
      waitMs: 50
    });
    assert.equal(withoutClick.manifest.surfaces[0].diffPixels, 0, "modal is closed before click so images must match");

    const withClick = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/before`,
      afterUrl: `http://127.0.0.1:${port}/after`,
      repo: repoDir,
      outDir: join(repoDir, "with-click"),
      mobile: false,
      waitMs: 50,
      clickSelectors: ["#open-modal"]
    });
    assert.ok(withClick.manifest.surfaces[0].diffPixels > 0, "clicking #open-modal should reveal color diff between before and after");
    assert.deepEqual(withClick.manifest.captureOptions.clickSelectors, ["#open-modal"]);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("parseSitemapXml and discoverSitemapRoutes filter same-origin routes, handle CDATA/entities, and block SSRF", async () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
    <urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
      <url><loc>https://app.example.com/</loc></url>
      <url><loc><![CDATA[https://app.example.com/pricing/]]></loc></url>
      <url><loc>https://app.example.com/docs?tab=api&amp;v=2</loc></url>
      <url><loc>https://app.example.com/assets/logo.png</loc></url>
      <url><loc>https://evil.example.net/steal</loc></url>
      <url><loc>https://app.example.com/pricing</loc></url>
      <url><loc>https://app.example.com/about</loc></url>
    </urlset>`;

  assert.deepEqual(
    parseSitemapXml(xml, "https://app.example.com", { maxRoutes: 3 }),
    ["/", "/pricing", "/docs?tab=api&v=2"]
  );

  const okFound = await discoverSitemapRoutes("https://app.example.com", {
    maxRoutes: 4,
    fetchImpl: async (url) => {
      assert.equal(url, "https://app.example.com/sitemap.xml");
      return { ok: true, status: 200, text: async () => xml };
    }
  });
  assert.equal(okFound.ok, true);
  assert.deepEqual(okFound.routes, ["/", "/pricing", "/docs?tab=api&v=2", "/about"]);

  const notFound = await discoverSitemapRoutes("https://app.example.com", {
    fetchImpl: async () => ({ ok: false, status: 404, text: async () => "Not Found" })
  });
  assert.equal(notFound.attempted, true);
  assert.equal(notFound.ok, false);
  assert.deepEqual(notFound.routes, []);

  await assert.rejects(
    () => discoverSitemapRoutes("https://app.example.com", { sitemapUrl: "https://evil.example/sitemap.xml" }),
    /same origin/i
  );

  assert.equal(normalizeMinScore(85), 85);
  assert.equal(normalizeMinScore(null), null);
  assert.throws(() => normalizeMinScore(105), /between 0 and 100/i);
});

test("runSiteAudit supports --sitemap discovery, --min-score gate, and proofrun pr audit.json --attach", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-sitemap-gate-"));
  const sitemapXml = `<urlset>
    <url><loc>https://site.local/</loc></url>
    <url><loc>https://site.local/pricing</loc></url>
  </urlset>`;
  const fakeFetch = async () => ({ ok: true, status: 200, text: async () => sitemapXml });

  const fakeLauncher = async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) { currentUrl = url; return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return `Title ${currentUrl}`; },
            url() { return currentUrl; },
            async evaluate(fn) {
              if (String(fn).includes('querySelectorAll("img")')) {
                const isPricingDesktop = currentUrl.includes("/pricing") && viewport.width >= 1000;
                return {
                  broken: 0,
                  overflow: 0,
                  clippedElements: [],
                  occludedCtas: isPricingDesktop
                    ? [{ tag: "button", selector: "button#cta", text: "Start", occludedBy: "div.banner", rect: { x: 10, y: 10, width: 30, height: 14 } }]
                    : []
                };
              }
              return undefined;
            },
            async screenshot({ path }) {
              const png = makeShot(48, 36, [49, 130, 246]);
              await writeFile(path, png);
              return png;
            }
          };
        },
        async close() {}
      }),
      async close() {}
    })
  });

  try {
    // 1 occluded CTA (-18) => healthScore = 82. With minScore: 80 -> PASS; with minScore: 90 -> FAIL.
    const passGate = await runSiteAudit({
      afterUrl: "https://site.local",
      sitemap: true,
      maxRoutes: 4,
      minScore: 80,
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      lang: "en",
      launcher: fakeLauncher,
      fetchImpl: fakeFetch
    });
    assert.equal(passGate.healthScore, 82);
    assert.equal(passGate.verdict, "PASS");
    assert.equal(passGate.manifest.minScore, 80);
    assert.equal(passGate.manifest.gatePassed, true);
    assert.deepEqual(passGate.manifest.routes.map((r) => r.route), ["/", "/pricing"]);
    assert.equal(passGate.manifest.sitemapDiscovery?.foundCount, 2);
    assert.ok(passGate.manifest.fixPrompt?.en, "fixPrompt stays available when minor/non-blocking issues remain");
    assert.match(passGate.prMarkdownEn, /Gate `>= 80`/);

    const failGate = await runSiteAudit({
      afterUrl: "https://site.local",
      sitemap: true,
      maxRoutes: 4,
      minScore: 90,
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      lang: "en",
      launcher: fakeLauncher,
      fetchImpl: fakeFetch
    });
    assert.equal(failGate.healthScore, 82);
    assert.equal(failGate.verdict, "FAIL");
    assert.equal(failGate.manifest.gatePassed, false);

    // Upload audit visual assets & post PR comment with annotated PNGs preferred
    const ghCalls = [];
    const mockGh = async (args) => {
      ghCalls.push(args);
      if (args[0] === "repo") return { stdout: "solve-for-x-labs/proofrun\n" };
      if (args[0] === "pr" && args[1] === "view") return { stdout: "40\n" };
      return { stdout: "https://github.com/solve-for-x-labs/proofrun/pull/40#issuecomment-1\n" };
    };
    const uploaded = await uploadAuditPrVisualAssets({
      manifest: failGate.manifest,
      auditPath: failGate.auditPath,
      repo: repoDir,
      pr: 40,
      runGh: mockGh
    });
    assert.equal(uploaded.uploadedCount, 4);
    assert.equal(uploaded.imageUrls["/pricing"].desktop.annotated, true);
    assert.match(uploaded.imageUrls["/pricing"].desktop.url, /annotated\.png$/);

    const mdWithImages = buildAuditPrMarkdown(failGate.manifest, { lang: "en", imageUrls: uploaded.imageUrls });
    assert.match(mdWithImages, /Visual Proof Snapshots/);
    assert.match(mdWithImages, /!\[\/pricing desktop\]\(/);

    const posted = await postPrComment({
      repo: repoDir,
      pr: 40,
      attach: true,
      manifest: failGate.manifest,
      comparePath: failGate.auditPath,
      lang: "en",
      runGh: mockGh
    });
    assert.equal(posted.posted, true);
    assert.equal(posted.attached, true);
    assert.ok(ghCalls.some((c) => c[0] === "pr" && c[1] === "comment" && c.includes("--body")));

    // CLI `proofrun pr` auto-falls back to .proofrun/audit/audit.json when compare.json is absent
    const cliOut = await exec(process.execPath, [
      join(process.cwd(), "bin/proofrun.mjs"),
      "pr",
      "--repo",
      repoDir,
      "--lang",
      "en"
    ]);
    assert.match(cliOut.stdout, /ProofRun Site Audit/);
    assert.match(cliOut.stdout, /Health Score `82\/100/);

    // Config validation preserves new audit options (sitemap, minScore, explore, maxExploreStates, themes)
    const cfg = validateProofRunConfig({
      url: "https://site.local",
      sitemap: "/custom-sitemap.xml",
      minScore: 85,
      explore: true,
      maxExploreStates: 6,
      themes: ["light", "dark"]
    });
    assert.equal(cfg.sitemap, "/custom-sitemap.xml");
    assert.equal(cfg.minScore, 85);
    assert.equal(cfg.explore, true);
    assert.equal(cfg.maxExploreStates, 6);
    assert.deepEqual(cfg.themes, ["light", "dark"]);

    // MCP proofrun_audit accepts minScore
    const mcpRes = await callMcpTool(
      "proofrun_audit",
      { afterUrl: "https://site.local", routes: ["/pricing"], minScore: 80 },
      { repo: repoDir, launcher: fakeLauncher }
    );
    assert.equal(mcpRes.verdict, "PASS");
    assert.equal(mcpRes.minScore, 80);
    assert.equal(mcpRes.gatePassed, true);

    // action.yml contract exposes mode=audit, sitemap, min-score, and health-score outputs
    const actionYml = await readFile(join(process.cwd(), "action.yml"), "utf8");
    assert.match(actionYml, /^\s+mode:/m);
    assert.match(actionYml, /^\s+sitemap:/m);
    assert.match(actionYml, /^\s+min-score:/m);
    assert.match(actionYml, /^\s+health-score:/m);

    // White-label branding (--brand / --client) flows to audit.json, scorecard.html, qa-card.svg, and PR markdown
    const brandedRes = await runSiteAudit({
      afterUrl: "https://site.local",
      routes: ["/pricing"],
      repo: repoDir,
      outDir: join(repoDir, "branded-audit"),
      mobile: false,
      waitMs: 0,
      brand: "Soluni",
      client: "Acme Corp",
      receipt: true,
      launcher: fakeLauncher
    });
    assert.deepEqual(brandedRes.manifest.branding, { brand: "Soluni", client: "Acme Corp" });
    assert.match(brandedRes.receiptPath ?? "", /signoff\.json$/);
    const signoffJson = JSON.parse(await readFile(brandedRes.receiptPath, "utf8"));
    const verifiedReceipt = verifySignOffReceipt(signoffJson);
    assert.equal(verifiedReceipt.ok, true);
    assert.deepEqual(verifiedReceipt.branding, { brand: "Soluni", client: "Acme Corp" });
    const scorecardHtml = await readFile(brandedRes.scorecardPath, "utf8");
    assert.match(scorecardHtml, /Soluni Audit/);
    assert.match(scorecardHtml, /Acme Corp/);
    const cardSvg = await readFile(brandedRes.cardPath, "utf8");
    assert.match(cardSvg, /Soluni · Acme Corp/);
    assert.match(brandedRes.prMarkdownEn, /### Soluni Site Audit/);
    assert.match(brandedRes.prMarkdownEn, /- Client: `Acme Corp`/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildAuditPrMarkdown and uploadAuditPrVisualAssets include custom --viewports columns (e.g. tablet)", async () => {
  const tmpDir = await mkdtemp(join(tmpdir(), "proofrun-audit-viewports-pr-"));
  try {
    const tabletShot = join(tmpDir, "tablet.png");
    const desktopShot = join(tmpDir, "desktop.png");
    await writeFile(tabletShot, makeShot(48, 36, [49, 130, 246]));
    await writeFile(desktopShot, makeShot(48, 36, [49, 130, 246]));

    const manifest = {
      kind: "proofrun-site-audit",
      verdict: "FAIL",
      healthScore: 82,
      grade: "B",
      afterOrigin: "https://site.local",
      totalIssues: 1,
      routes: [
        {
          route: "/pricing",
          verdict: "FAIL",
          healthScore: 82,
          surfaces: [
            {
              id: "mobile",
              labelEn: "mobile (375×812)",
              labelKo: "mobile (375×812)",
              ok: true,
              issues: []
            },
            {
              id: "tablet",
              labelEn: "tablet (768×1024)",
              labelKo: "tablet (768×1024)",
              ok: false,
              after: { screenshot: "tablet.png" },
              issues: [{ severity: "major", code: "occluded-cta" }]
            },
            {
              id: "desktop",
              labelEn: "desktop (1440×900)",
              labelKo: "desktop (1440×900)",
              ok: true,
              after: { screenshot: "desktop.png" },
              issues: []
            }
          ]
        }
      ]
    };

    const md = buildAuditPrMarkdown(manifest, { lang: "en" });
    assert.match(md, /\| Route \| Status \| mobile \| tablet \| desktop \| Issues \|/);
    assert.match(md, /\| `\/pricing` \| `FAIL` \| `PASS` \| `FAIL` \| `PASS` \| 1 \|/);

    const uploaded = await uploadAuditPrVisualAssets({
      manifest,
      auditPath: join(tmpDir, "audit.json"),
      repo: tmpDir,
      pr: 70,
      runGh: async (args) => {
        if (args[0] === "repo") return { stdout: "solve-for-x-labs/proofrun\n" };
        if (args[0] === "release" && args[1] === "view") return { stdout: "{}" };
        return { stdout: "" };
      }
    });
    assert.equal(uploaded.uploadedCount, 2);
    assert.ok(uploaded.imageUrls["/pricing"]?.tablet?.url, "custom tablet viewport screenshot must be uploaded");
    assert.ok(uploaded.imageUrls["/pricing"]?.desktop?.url, "desktop viewport screenshot must be uploaded");

    const mdWithImgs = buildAuditPrMarkdown(manifest, { lang: "en", imageUrls: uploaded.imageUrls });
    assert.match(mdWithImgs, /\| Route \| mobile \| tablet \| desktop \|/);
    assert.match(mdWithImgs, /!\[\/pricing tablet\]\(/);
  } finally {
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("renderSignOffCertificateHtml and runSiteAudit produce print-ready signoff.html and @media print scorecard", async () => {
  const { renderSignOffCertificateHtml, buildSignOffReceipt } = await import("../bin/receipt.mjs");
  const receipt = buildSignOffReceipt({
    verdict: "PASS",
    healthScore: 98,
    grade: "A",
    afterOrigin: "https://app.example.com",
    branding: { brand: "Soluni<script>", client: "Acme" }
  });
  const certHtml = renderSignOffCertificateHtml(receipt, { lang: "en" });
  assert.match(certHtml, /@media print/);
  assert.match(certHtml, /Soluni&lt;script&gt;/);
  assert.doesNotMatch(certHtml, /Soluni<script>/);
  assert.match(certHtml, /sha256-[a-f0-9]{64}/);

  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-audit-cert-"));
  const png = makeShot(48, 36, [49, 130, 246]);
  const fakeLauncher = async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          on() {},
          async goto() { return { status: () => 200 }; },
          async waitForTimeout() {},
          async title() { return "Cert Audit"; },
          url() { return "https://cert.local/"; },
          async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
          async screenshot({ path }) { await writeFile(path, png); return png; }
        }),
        async close() {}
      }),
      async close() {}
    })
  });
  try {
    const res = await runSiteAudit({
      afterUrl: "https://cert.local",
      routes: ["/"],
      repo: repoDir,
      mobile: false,
      receipt: true,
      brand: "Soluni",
      client: "Acme",
      lang: "en",
      launcher: fakeLauncher
    });
    assert.match(res.signoffHtmlPath ?? "", /signoff\.html$/);
    const signoffHtml = await readFile(res.signoffHtmlPath, "utf8");
    assert.match(signoffHtml, /Soluni/);
    assert.match(signoffHtml, /sha256-[a-f0-9]{64}/);
    const scorecardHtml = await readFile(res.scorecardPath, "utf8");
    assert.match(scorecardHtml, /@media print/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("runSiteAudit retries transient failures, sets flakyRecovered, and suppresses intermediate fail webhooks", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-audit-retry-"));
  const png = makeShot(64, 64, [245, 247, 250]);
  let launchCount = 0;
  let webhookCalls = 0;
  const fakeLauncher = async () => ({
    launch: async () => {
      launchCount += 1;
      const attempt = launchCount;
      return {
        newContext: async () => ({
          newPage: async () => ({
            on() {},
            async goto() { return { status: () => (attempt === 1 ? 500 : 200) }; },
            async waitForTimeout() {},
            async title() { return "Retry Audit"; },
            url() { return "https://retry.local/"; },
            async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
            async screenshot({ path }) { await writeFile(path, png); return png; }
          }),
          async close() {}
        }),
        async close() {}
      };
    }
  });
  const fakeFetch = async () => {
    webhookCalls += 1;
    return { ok: true, status: 200, text: async () => "ok" };
  };
  try {
    const res = await runSiteAudit({
      afterUrl: "https://retry.local",
      routes: ["/"],
      repo: repoDir,
      mobile: false,
      retries: 2,
      retryDelayMs: 0,
      webhookUrl: "https://hooks.slack.com/services/T/B/X",
      notifyOn: "fail",
      lang: "en",
      launcher: fakeLauncher,
      fetchImpl: fakeFetch
    });
    assert.equal(res.verdict, "PASS");
    assert.equal(res.attempts, 2);
    assert.equal(res.flakyRecovered, true);
    assert.equal(webhookCalls, 0);
    const saved = JSON.parse(await readFile(res.auditPath, "utf8"));
    assert.equal(saved.attempts, 2);
    assert.equal(saved.flakyRecovered, true);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("zero-saas auto-baseline downloads main baseline from GitHub Release tag and publishes passing baseline", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-auto-base-"));
  const png = makeShot(64, 64, [245, 247, 250]);
  const ghCalls = [];
  const baselineBundle = {
    kind: "proofrun-site-audit",
    healthScore: 95,
    grade: "A",
    routes: [{ route: "/", healthScore: 95, grade: "A" }]
  };
  let releaseCreated = false;
  const fakeGh = async (args) => {
    ghCalls.push(args);
    if (args[0] === "release" && args[1] === "download") {
      const dirIdx = args.indexOf("--dir");
      const outDir = args[dirIdx + 1];
      await writeFile(join(outDir, "audit-baseline.json"), JSON.stringify(baselineBundle), "utf8");
      return { stdout: "" };
    }
    if (args[0] === "release" && args[1] === "view") {
      if (!releaseCreated) throw new Error("release not found");
      return { stdout: "proofrun-baseline\n" };
    }
    if (args[0] === "release" && args[1] === "create") {
      releaseCreated = true;
      return { stdout: "" };
    }
    if (args[0] === "release" && args[1] === "upload") {
      return { stdout: "" };
    }
    throw new Error(`Unexpected gh args: ${args.join(" ")}`);
  };

  const makeHealthyLauncher = () => async () => ({
    launch: async () => ({
      newContext: async () => ({
        newPage: async () => ({
          async goto() { return { status: () => 200 }; },
          async waitForTimeout() {},
          on() {},
          async title() { return "Auto Baseline Test"; },
          url() { return "https://autobaselocal.test/"; },
          async evaluate() { return { broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }; },
          async screenshot({ path }) { await writeFile(path, png); return png; }
        }),
        async close() {}
      }),
      async close() {}
    })
  });

  try {
    const res = await runSiteAudit({
      afterUrl: "https://autobaselocal.test",
      routes: ["/"],
      repo: repoDir,
      mobile: false,
      baselineTag: "proofrun-baseline",
      publishBaseline: true,
      maxScoreDrop: 10,
      lang: "en",
      launcher: makeHealthyLauncher(),
      runGh: fakeGh
    });
    assert.equal(res.verdict, "PASS");
    assert.equal(res.manifest.scoreComparison?.baselineScore, 95);
    assert.equal(res.baselinePublished?.tag, "proofrun-baseline");
    assert.equal(res.baselinePublished?.uploaded, true);
    assert.ok(ghCalls.some((c) => c[0] === "release" && c[1] === "download"));
    assert.ok(ghCalls.some((c) => c[0] === "release" && c[1] === "create"));
    assert.ok(ghCalls.some((c) => c[0] === "release" && c[1] === "upload"));

    await assert.rejects(
      () => downloadBaselineAuditFromRelease({ repo: repoDir, tag: "bad tag!" }),
      /Invalid baseline tag/
    );
    await assert.rejects(
      () => publishBaselineAuditToRelease({ manifest: baselineBundle, repo: repoDir, tag: "bad tag!" }),
      /Invalid baseline tag/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
