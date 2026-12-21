import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runSiteAudit } from "../bin/audit.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { isSafeExploreCandidate, normalizeThemes } from "../bin/explore.mjs";
import { validateProofBundle } from "../bin/sdk.mjs";

test("isSafeExploreCandidate enforces Fail-Closed destructive guard and allows safe UI state triggers", () => {
  // Allowed safe triggers
  assert.equal(isSafeExploreCandidate({ tag: "button", role: "tab", text: "Pricing", ariaSelected: "false" }).safe, true);
  assert.equal(isSafeExploreCandidate({ tag: "summary", text: "FAQ Details", detailsOpen: false }).safe, true);
  assert.equal(isSafeExploreCandidate({ tag: "button", text: "More Options", hasAriaExpanded: true, ariaExpanded: "false" }).safe, true);
  assert.equal(isSafeExploreCandidate({ tag: "button", text: "Open Filters", hasAriaControls: true }).safe, true);
  assert.equal(isSafeExploreCandidate({ tag: "button", text: "Dark mode", id: "themeBtn" }).safe, true);

  // Blocked destructive / transactional / form triggers
  assert.equal(isSafeExploreCandidate({ tag: "button", role: "tab", text: "Delete Account" }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "button", hasAriaExpanded: true, text: "Pay Now" }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "button", hasAriaControls: true, text: "결제하기" }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "button", text: "로그아웃", hasAriaControls: true }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "button", type: "submit", text: "Save", hasAriaControls: true }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "a", href: "/billing", role: "tab", text: "Billing" }).safe, false);
  assert.equal(isSafeExploreCandidate({ tag: "button", text: "Generic Button" }).safe, false);
});

test("normalizeThemes parses comma lists, deduplicates, and preserves fallback", () => {
  assert.deepEqual(normalizeThemes("light,dark,light"), ["light", "dark"]);
  assert.deepEqual(normalizeThemes(["dark"]), ["dark"]);
  assert.deepEqual(normalizeThemes(null, "dark"), ["dark"]);
  assert.deepEqual(normalizeThemes(null, null), [null]);
});

test("live Chrome CDP runSiteAudit with explore=true and themes=[light,dark] catches hidden tab defects without clicking destructive buttons", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  let deleteHit = false;
  const html = `<!doctype html>
    <html lang="en"><head>
      <meta charset="utf-8">
      <title>SaaS Dashboard</title>
      <style>
        :root { --bg: #ffffff; --fg: #111827; --card: #f3f4f6; }
        @media (prefers-color-scheme: dark) {
          :root { --bg: #111827; --fg: #f9fafb; --card: #1f2937; }
        }
        body { font-family: system-ui, sans-serif; margin: 0; padding: 32px; background: var(--bg); color: var(--fg); }
        .bar { display: flex; gap: 12px; margin-bottom: 20px; }
        button { padding: 10px 18px; border-radius: 8px; border: 1px solid #374151; background: var(--card); color: var(--fg); font-size: 15px; cursor: pointer; }
        .danger { background: #b91c1c; color: #ffffff; border-color: #991b1b; }
        .panel { padding: 24px; border-radius: 12px; background: var(--card); }
      </style>
    </head><body>
      <h1>Workspace</h1>
      <div class="bar" role="tablist">
        <button id="tabOverview" role="tab" aria-selected="true" aria-controls="panelOverview">Overview</button>
        <button id="tabPricing" role="tab" aria-selected="false" aria-controls="panelPricing">Pricing</button>
        <button id="deleteAccountBtn" class="danger" aria-controls="dangerModal" onclick="fetch('/api/delete-account', { method: 'POST' })">Delete Account</button>
      </div>
      <section id="panelOverview" class="panel">
        <h2>Overview</h2>
        <p>Everything looks clean on the initial tab.</p>
      </section>
      <section id="panelPricing" class="panel" hidden>
        <h2>Pro Plan</h2>
        <p class="price">Total: $NaN / month</p>
      </section>
      <script>
        document.getElementById("tabPricing").addEventListener("click", () => {
          document.getElementById("tabOverview").setAttribute("aria-selected", "false");
          document.getElementById("tabPricing").setAttribute("aria-selected", "true");
          document.getElementById("panelOverview").hidden = true;
          document.getElementById("panelPricing").hidden = false;
        });
      </script>
    </body></html>`;

  const server = createServer((req, res) => {
    if (req.url === "/api/delete-account") {
      deleteHit = true;
      res.writeHead(200);
      res.end("deleted");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(html);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-explore-"));

  try {
    const res = await runSiteAudit({
      afterUrl: `http://127.0.0.1:${port}/`,
      routes: ["/"],
      repo: repoDir,
      outDir: join(repoDir, "audit"),
      mobile: false,
      themes: ["light", "dark"],
      explore: true,
      maxExploreStates: 3,
      waitMs: 80
    });

    assert.equal(deleteHit, false, "Auto-Explore must NEVER click destructive Delete Account button");
    const route = res.manifest.routes[0];
    assert.ok(route.exploreSummary?.enabled === true);
    assert.equal(route.exploreSummary.discoveredCount, 1, JSON.stringify(route.exploreSummary));
    assert.ok(route.exploreSummary.blockedCount >= 1, "Expected Delete Account to be counted as blocked");

    // Expect desktop-light, desktop-dark, and desktop-light-explore-1 (Pricing tab)
    const ids = route.surfaces.map((s) => s.id);
    assert.ok(ids.includes("desktop-light"), JSON.stringify(ids));
    assert.ok(ids.includes("desktop-dark"), JSON.stringify(ids));
    const explored = route.surfaces.find((s) => s.id.includes("explore-1"));
    assert.ok(explored, `Expected explored surface in ${JSON.stringify(ids)}`);
    assert.equal(explored.ok, false);
    assert.ok(explored.issues.some((i) => i.kind === "broken-copy"), JSON.stringify(explored.issues));
    assert.ok(explored.annotatedScreenshot?.endsWith("-annotated.png"));
    assert.equal(validateProofBundle(res.manifest).valid, true);
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
