import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { lintStaticHtmlSimplicity } from "../bin/slop-audit.mjs";
import { buildShipPillars, renderShipReportHtml } from "../bin/ship.mjs";
import { createUiServer } from "../bin/ui.mjs";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";

const CWS_LIVE_URL = "https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb";

test("all 4 ProofRun UI surfaces have zero fake PayFlow wireframes and zero parenthetical UI labels", async () => {
  const [docsHtml, viewerHtml, sidepanelHtml] = await Promise.all([
    readFile(resolve("docs/index.html"), "utf8"),
    readFile(resolve("viewer/index.html"), "utf8"),
    readFile(resolve("extension/sidepanel/sidepanel.html"), "utf8")
  ]);

  for (const [label, html] of [
    ["docs/index.html", docsHtml],
    ["viewer/index.html", viewerHtml],
    ["extension/sidepanel/sidepanel.html", sidepanelHtml]
  ]) {
    const lint = lintStaticHtmlSimplicity(html, { label });
    assert.equal(lint.ok, true, `${label} failed simplicity lint:\n${JSON.stringify(lint.violations, null, 2)}`);
  }

  assert.ok(docsHtml.includes(CWS_LIVE_URL), "docs/index.html must link to live Chrome Web Store listing");
  assert.match(docsHtml, /군더더기는 덜어내고|Less clutter\. Zero broken launches\./);

  // Rendered ship.html in both ko and en must pass zero-parenthesis simplicity lint
  const built = buildShipPillars({
    targetUrl: "https://example.com/",
    auditManifest: { routes: [{ route: "/", surfaces: [{ id: "desktop", domAudit: { focusScore: 100, slopFindings: [] }, issues: [] }] }] },
    linksManifest: { pagesCrawled: 2, linksChecked: 8, brokenCount: 0 }
  });
  for (const lang of ["ko", "en"]) {
    const shipHtml = renderShipReportHtml({
      targetUrl: "https://example.com/",
      shipDecision: "SHIP_READY",
      healthScore: 100,
      grade: "A",
      focusScore: 100,
      auditScore: 100,
      brokenLinksCount: 0,
      pillarsPassed: 6,
      pillars: built.pillars,
      capturedAt: "2027-01-02T00:00:00.000Z"
    }, { lang });
    const lint = lintStaticHtmlSimplicity(shipHtml, { label: `ship-${lang}.html` });
    assert.equal(lint.ok, true, `ship-${lang}.html failed simplicity lint:\n${JSON.stringify(lint.violations, null, 2)}`);
  }

  // Local Studio HTML from bin/ui.mjs must pass zero-parenthesis simplicity lint
  const tmpDir = await mkdtemp(join(tmpdir(), "proofrun-ui-lint-"));
  const studio = await createUiServer({ repo: tmpDir, port: 0, lang: "ko" });
  try {
    const res = await fetch(studio.url);
    const studioHtml = await res.text();
    const lint = lintStaticHtmlSimplicity(studioHtml, { label: "studio-ui.html" });
    assert.equal(lint.ok, true, `Local Studio HTML failed simplicity lint:\n${JSON.stringify(lint.violations, null, 2)}`);
  } finally {
    await studio.close();
    await rm(tmpDir, { recursive: true, force: true });
  }
});

test("live Chrome CDP strictSlop dogfooding: docs/index.html, ship.html, and Local Studio score 100/100 Focus", async (t) => {
  if (!(await findSystemBrowser())) {
    t.skip("No system Chromium browser available");
    return;
  }

  const docsHtml = await readFile(resolve("docs/index.html"), "utf8");
  const built = buildShipPillars({
    targetUrl: "https://example.com/",
    auditManifest: { routes: [{ route: "/", surfaces: [{ id: "desktop", domAudit: { focusScore: 100, slopFindings: [] }, issues: [] }] }] },
    linksManifest: { pagesCrawled: 2, linksChecked: 8, brokenCount: 0 }
  });
  const shipHtml = renderShipReportHtml({
    targetUrl: "https://example.com/",
    shipDecision: "SHIP_READY",
    healthScore: 100,
    grade: "A",
    focusScore: 100,
    auditScore: 100,
    brokenLinksCount: 0,
    pillarsPassed: 6,
    pillars: built.pillars,
    capturedAt: "2027-01-02T00:00:00.000Z"
  }, { lang: "ko" });

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(req.url === "/ship" ? shipHtml : docsHtml);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;

  const tmpDir = await mkdtemp(join(tmpdir(), "proofrun-strict-slop-dogfood-"));
  const studio = await createUiServer({ repo: tmpDir, port: 0, lang: "ko" });
  try {
    const pages = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/", "/ship"],
      repo: tmpDir,
      outDir: join(tmpDir, "pages"),
      mobile: false,
      strictSlop: true,
      lang: "en"
    });
    const pageSlop = pages.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => (s.domAudit?.slopFindings ?? []).map((f) => `[${r.route}] ${f.kind}: ${f.detailEn}`))
    );
    assert.deepEqual(pageSlop, [], `docs/ship strictSlop findings:\n${pageSlop.join("\n")}`);
    assert.equal(pages.manifest.focusScore, 100);

    const studioAudit = await runSiteAudit({
      afterUrl: studio.url,
      routes: ["/"],
      repo: tmpDir,
      outDir: join(tmpDir, "studio"),
      mobile: false,
      strictSlop: true,
      lang: "en"
    });
    const studioSlop = studioAudit.manifest.routes.flatMap((r) =>
      r.surfaces.flatMap((s) => (s.domAudit?.slopFindings ?? []).map((f) => `[studio] ${f.kind}: ${f.detailEn}`))
    );
    assert.deepEqual(studioSlop, [], `Local Studio strictSlop findings:\n${studioSlop.join("\n")}`);
    assert.equal(studioAudit.manifest.focusScore, 100);
  } finally {
    await studio.close();
    await new Promise((r) => server.close(r));
    await rm(tmpDir, { recursive: true, force: true });
  }
});
