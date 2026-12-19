import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { computeHealthScore, normalizeRoutes, runSiteAudit } from "../bin/audit.mjs";
import { runVisualCompare } from "../bin/compare.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";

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
