#!/usr/bin/env node
/**
 * Reproducible Pre-Launch Archetype & Speed Benchmark (`node scripts/bench-templates.mjs`).
 *
 * Runs ProofRun's real local Chrome CDP `runShipCheck(..., { strictSlop: true })` across
 * 5 realistic web app archetypes (4 common AI/vibe-coding failure modes + 1 clean control)
 * to verify detection accuracy, 0% false positives on clean pages, and wall-clock speed.
 */
import { createServer } from "node:http";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runShipCheck } from "../bin/ship.mjs";

const CASES = [
  {
    id: "vibe-checkout",
    name: "1. Vibe SaaS Checkout (Broken Copy + Occluded CTA + Secret)",
    expectedVerdict: "FAIL",
    routes: {
      "/": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Checkout — Harbor</title><meta name="description" content="Upgrade to Pro"></head><body style="margin:0;font-family:system-ui;background:#fff;color:#0f172a"><main style="padding:24px;max-width:640px"><h1>Upgrade to Pro</h1><p style="color:#cbd5e1;background:#ffffff">Includes estimated VAT</p><div id="total">$NaN</div><button id="payBtn" style="position:fixed;left:24px;bottom:20px;width:200px;height:44px;background:#2563eb;color:#fff;border:0">Pay Now (Monthly Plan)</button><div style="position:fixed;left:0;right:0;bottom:0;height:84px;background:#0f172a;color:#fff;z-index:99;padding:16px">Cookie consent banner</div><script>const SUPA = "sb_secret_9a8b7c6d5e4f3g2h1i0jklmn";</script></main></body></html>`,
      "/robots.txt": "User-agent: *\nAllow: /\n",
      "/llms.txt": "# Harbor\nProduction checkout service documentation.\n"
    }
  },
  {
    id: "ai-slop-landing",
    name: "2. AI-Generated Landing (Placeholders + Syntax Leak + Pill Soup + Dup Cards)",
    expectedVerdict: "FAIL",
    routes: {
      "/": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Acme Labs</title><meta name="description" content="Landing page"></head><body style="margin:0;font-family:system-ui;background:#fff;color:#0f172a"><main style="padding:24px;max-width:960px"><div style="display:flex;gap:8px;flex-wrap:wrap"><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">AI-Powered</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">Fast</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">24/7</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">Cloud</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">Smart</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">Secure</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">Global</span><span style="padding:4px 10px;border-radius:999px;background:#eef2ff">New</span></div><h1>Welcome to Acme Corp</h1><p>Lorem ipsum dolor sit amet — launch **supercharged** workflows for {{customer_name}}.</p><section style="display:grid;grid-template-columns:repeat(3,1fr);gap:12px"><div>Automate repetitive team operations with instant zero-config cloud dashboards.</div><div>Automate repetitive team operations with instant zero-config cloud dashboards.</div><div>Automate repetitive team operations with instant zero-config cloud dashboards.</div></section></main></body></html>`,
      "/robots.txt": "User-agent: *\nAllow: /\n",
      "/llms.txt": "# Acme\nDemo landing page for ProofRun benchmark.\n"
    }
  },
  {
    id: "mobile-overflow",
    name: "3. Mobile Pricing Break (+130px Overflow + Tiny Tap Target + Broken Image)",
    expectedVerdict: "FAIL",
    routes: {
      "/": `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Pricing</title><meta name="description" content="Pricing plans"></head><body style="margin:0;font-family:system-ui;background:#fff;color:#0f172a"><main style="padding:16px"><h1>Plans</h1><div style="width:520px;background:#f1f5f9;padding:16px">Fixed 520px pricing table overflowing 390px mobile screen</div><img src="/missing-hero.png" alt="Hero" width="120" height="80"><button style="width:16px;height:16px;padding:0;font-size:10px">X</button></main></body></html>`,
      "/robots.txt": "User-agent: *\nAllow: /\n",
      "/llms.txt": "# Pricing\nDemo mobile pricing benchmark fixture.\n"
    }
  },
  {
    id: "crawl-trap",
    name: "4. Staging Crawl Trap (Disallow: / + noindex + Dead Link + Boilerplate Title)",
    expectedVerdict: "FAIL",
    routes: {
      "/": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Vite + React + TS</title></head><body style="margin:0;font-family:system-ui;background:#fff;color:#0f172a"><main style="padding:24px"><h1>Launch Portal</h1><p>Production launch page left with staging crawl blockers.</p><a href="/docs/missing-page">Read Docs</a></main></body></html>`,
      "/robots.txt": "User-agent: *\nDisallow: /\n"
    }
  },
  {
    id: "clean-control",
    name: "5. Clean Production Control (Zero False Positives Gate)",
    expectedVerdict: "PASS",
    routes: {
      "/": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Harbor Mail — Fast Team Inbox</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%231d4ed8'/%3E%3C/svg%3E"><meta name="description" content="Reliable team email without clutter."><link rel="canonical" href="https://harbormail.example.com/"><meta property="og:title" content="Harbor Mail — Fast Team Inbox"><meta property="og:description" content="Reliable team email without clutter."><meta property="og:image" content="https://harbormail.example.com/og.png"><meta name="twitter:card" content="summary_large_image"></head><body style="margin:0;font-family:system-ui,-apple-system,sans-serif;background:#f8fafc;color:#0f172a"><header style="background:#0f172a;color:#ffffff;padding:18px 24px"><nav style="max-width:960px;margin:0 auto;display:flex;justify-content:space-between;align-items:center"><strong style="font-size:18px">Harbor Mail</strong><a href="/about" style="color:#e2e8f0;text-decoration:none;font-weight:600;padding:8px 12px">About</a></nav></header><main style="max-width:960px;margin:0 auto;padding:48px 24px"><section style="background:#ffffff;border:1px solid #cbd5e1;border-radius:16px;padding:40px 32px;margin-bottom:28px"><h1 style="margin:0 0 14px;font-size:40px;line-height:1.15">Team email that stays calm</h1><p style="margin:0 0 24px;color:#334155;font-size:18px;line-height:1.6;max-width:640px">Shared inboxes, instant full-text search, and clear ownership for product teams who want signal instead of notification noise.</p><a href="/about" style="display:inline-flex;align-items:center;min-height:44px;padding:0 22px;border-radius:10px;background:#1d4ed8;color:#ffffff;text-decoration:none;font-weight:700">Start reading</a></section><section style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:20px"><article style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:14px;padding:24px"><h2 style="margin:0 0 8px;font-size:20px;color:#1e3a8a">Shared assignment</h2><p style="margin:0;color:#1e293b;line-height:1.55">Assign customer replies in one click so two teammates never answer the same thread twice.</p></article><article style="background:#ecfdf5;border:1px solid #a7f3d0;border-radius:14px;padding:24px"><h2 style="margin:0 0 8px;font-size:20px;color:#065f46">Private by default</h2><p style="margin:0;color:#1e293b;line-height:1.55">Every message stays encrypted at rest with zero ad trackers or external analytics scripts.</p></article></section></main><footer style="background:#e2e8f0;color:#334155;padding:24px;text-align:center;font-size:14px">Harbor Mail · Focused shared inbox for small teams</footer></body></html>`,
      "/about": `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>About Harbor Mail</title><link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'%3E%3Crect width='32' height='32' rx='8' fill='%231d4ed8'/%3E%3C/svg%3E"><meta name="description" content="About Harbor Mail"></head><body style="margin:0;font-family:system-ui;background:#f8fafc;color:#0f172a"><main style="max-width:720px;margin:0 auto;padding:32px 20px"><h1>About</h1><p style="color:#334155">Built for focused teams.</p><a href="/">Home</a></main></body></html>`,
      "/robots.txt": "User-agent: *\nAllow: /\nSitemap: https://harbormail.example.com/sitemap.xml\n",
      "/llms.txt": "# Harbor Mail\nFast shared inbox for small product teams.\n"
    }
  }
];

async function runCase(spec) {
  const server = createServer((req, res) => {
    const path = (req.url || "/").split("?")[0];
    if (Object.prototype.hasOwnProperty.call(spec.routes, path)) {
      const ct = path.endsWith(".txt") ? "text/plain; charset=utf-8" : "text/html; charset=utf-8";
      res.writeHead(200, { "Content-Type": ct });
      res.end(spec.routes[path]);
      return;
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
    res.end("Not Found");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const workDir = await mkdtemp(join(tmpdir(), `proofrun-bench-${spec.id}-`));
  const t0 = Date.now();
  try {
    const res = await runShipCheck(`http://127.0.0.1:${port}/`, {
      repo: workDir,
      outDir: join(workDir, "out"),
      strictSlop: true,
      receipt: false,
      lang: "en"
    });
    const elapsedMs = Date.now() - t0;
    const failedPillars = (res.manifest.pillars || [])
      .filter((p) => p.status === "FAIL")
      .map((p) => p.id);
    return {
      id: spec.id,
      name: spec.name,
      expectedVerdict: spec.expectedVerdict,
      verdict: res.verdict,
      shipDecision: res.shipDecision,
      healthScore: res.healthScore,
      focusScore: res.manifest.focusScore,
      slopCount: res.manifest.slopCount,
      totalIssues: res.manifest.totalIssues,
      failedPillars,
      elapsedMs,
      matched: res.verdict === spec.expectedVerdict
    };
  } finally {
    await new Promise((r) => server.close(r));
    await rm(workDir, { recursive: true, force: true });
  }
}

async function main() {
  const results = [];
  for (const spec of CASES) {
    results.push(await runCase(spec));
  }
  const allMatched = results.every((r) => r.matched);
  if (process.argv.includes("--json")) {
    process.stdout.write(JSON.stringify({ node: process.version, platform: `${process.platform}/${process.arch}`, allMatched, results }, null, 2) + "\n");
  } else {
    console.log(`ProofRun 5-Archetype Live Chrome Benchmark (${process.version} · ${process.platform}/${process.arch})`);
    console.log("");
    console.log("| Archetype | Verdict | Score | Focus | Issues | Failed Pillars | Time |");
    console.log("| --- | --- | --- | --- | --- | --- | --- |");
    for (const r of results) {
      console.log(`| ${r.name} | **${r.shipDecision}** | ${r.healthScore}/100 | ${r.focusScore}/100 | ${r.totalIssues} | ${r.failedPillars.length ? r.failedPillars.join(", ") : "none"} | ${(r.elapsedMs / 1000).toFixed(2)}s |`);
    }
    console.log("");
    console.log(`Accuracy: ${results.filter((r) => r.matched).length}/${results.length} (${allMatched ? "100% — 0 false positives" : "MISMATCH"})`);
  }
  if (!allMatched) process.exitCode = 1;
}

main().catch((err) => { console.error(err); process.exit(1); });
