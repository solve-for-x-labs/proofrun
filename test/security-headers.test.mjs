import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { computeHealthScore } from "../bin/audit.mjs";
import { extractCardMetrics } from "../bin/card.mjs";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { collectSurfaceIssues, runVisualCompare } from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { buildFixPrompt } from "../bin/fix-prompt.mjs";
import { buildSarifReport } from "../bin/sarif.mjs";
import {
  classifyInsecureCookies,
  classifySecurityHeaders,
  isAuthCookieName
} from "../bin/security-headers.mjs";

test("classifySecurityHeaders & classifyInsecureCookies avoid static GitHub Pages false positives and catch missing HSTS/clickjacking/cookie flags with zero secret leaks", () => {
  // 1) Static GitHub Pages site with HSTS and no login form -> 0 findings, transparent summary
  const ghPages = classifySecurityHeaders({
    pageUrl: "https://solve-for-x-labs.github.io/proofrun/",
    headers: {
      "Server": "GitHub.com",
      "Strict-Transport-Security": "max-age=31556952",
      "Content-Type": "text/html; charset=utf-8"
    },
    hasSensitiveForm: false,
    hasAuthCookies: false
  });
  assert.equal(ghPages.summary.inspected, true);
  assert.equal(ghPages.summary.hasHsts, true);
  assert.deepEqual(ghPages.findings, []);

  // 1b) Static GitHub Pages site with HTTP HSTS + <meta> CSP & Referrer-Policy -> Grade B, zero false F
  const ghPagesMeta = classifySecurityHeaders({
    pageUrl: "https://solve-for-x-labs.github.io/proofrun/",
    headers: {
      "Server": "GitHub.com",
      "Strict-Transport-Security": "max-age=31556952",
      "Content-Type": "text/html; charset=utf-8"
    },
    metaCsp: "default-src 'self'; frame-ancestors 'none'",
    metaReferrerPolicy: "strict-origin-when-cross-origin",
    hasSensitiveForm: false,
    hasAuthCookies: false
  });
  assert.equal(ghPagesMeta.summary.inspected, true);
  assert.equal(ghPagesMeta.summary.grade, "B");
  assert.equal(ghPagesMeta.summary.hasHsts, true);
  assert.equal(ghPagesMeta.summary.hasCsp, true);
  assert.equal(ghPagesMeta.summary.hasReferrerPolicy, true);
  assert.equal(ghPagesMeta.summary.hasClickjackingDefense, false, "meta CSP frame-ancestors is ignored by browsers and must not satisfy clickjacking defense");
  assert.ok(ghPagesMeta.summary.present.includes("meta:content-security-policy"));
  assert.ok(ghPagesMeta.summary.present.includes("meta:referrer-policy"));
  assert.deepEqual(ghPagesMeta.findings, []);

  // 1c) Weak meta referrer policy (unsafe-url / no-referrer-when-downgrade) must not pass
  const weakMetaRp = classifySecurityHeaders({
    pageUrl: "https://solve-for-x-labs.github.io/proofrun/",
    headers: { "Strict-Transport-Security": "max-age=31556952" },
    metaReferrerPolicy: "unsafe-url"
  });
  assert.equal(weakMetaRp.summary.hasReferrerPolicy, false);

  // 2) Public HTTPS SaaS login page missing HSTS, clickjacking defense, and nosniff
  const badSaas = classifySecurityHeaders({
    pageUrl: "https://app.example.com/login",
    headers: { "Content-Type": "text/html" },
    hasSensitiveForm: true,
    hasAuthCookies: true
  });
  assert.equal(badSaas.summary.grade, "F");
  assert.deepEqual(
    badSaas.findings.map((f) => f.header),
    ["strict-transport-security", "x-frame-options", "x-content-type-options"]
  );

  // 3) Hardened app using CSP frame-ancestors instead of X-Frame-Options -> Grade A, 0 findings
  const hardened = classifySecurityHeaders({
    pageUrl: "https://app.example.com/login",
    headers: {
      "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
      "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "strict-origin-when-cross-origin"
    },
    hasSensitiveForm: true,
    hasAuthCookies: true
  });
  assert.equal(hardened.summary.grade, "A");
  assert.equal(hardened.summary.hasClickjackingDefense, true);
  assert.deepEqual(hardened.findings, []);

  // 4) Fail-closed cookie audit: flags weak auth cookies, ignores analytics cookies, NEVER leaks cookie value!
  assert.equal(isAuthCookieName("session_id"), true);
  assert.equal(isAuthCookieName("sb-proj-auth-token"), true);
  assert.equal(isAuthCookieName("_ga"), false);

  const secretVal = "SUPER_SECRET_RAW_SESSION_TOKEN_987654";
  const weakCookies = classifyInsecureCookies({
    pageUrl: "https://app.example.com/dashboard",
    cookies: [
      { name: "session_id", value: secretVal, httpOnly: false, secure: false, sameSite: "" },
      { name: "csrf_token", value: "abc", httpOnly: false, secure: true, sameSite: "Lax" },
      { name: "_ga", value: "GA1.2", httpOnly: false, secure: false, sameSite: "" }
    ]
  });
  assert.equal(weakCookies.length, 1);
  assert.equal(weakCookies[0].name, "session_id");
  assert.deepEqual(weakCookies[0].missingFlags, ["Secure", "HttpOnly", "SameSite"]);
  assert.equal(JSON.stringify(weakCookies).includes(secretVal), false, "Cookie value must NEVER be persisted");

  // 5) End-to-end integration with collectSurfaceIssues, scoring, SARIF, explain, card, fix-prompt
  const domAudit = {
    securityHeaders: badSaas.summary,
    missingSecurityHeaderCount: badSaas.findings.length,
    missingSecurityHeaders: badSaas.findings,
    insecureCookieCount: weakCookies.length,
    insecureCookies: weakCookies
  };
  const issues = collectSurfaceIssues({ title: "Login", domAudit, networkFailures: [], consoleErrors: [] }, null);
  assert.ok(issues.some((i) => i.kind === "missing-security-headers"));
  assert.ok(issues.some((i) => i.kind === "insecure-cookie"));

  const score = computeHealthScore([{ route: "/login", surfaces: [{ id: "desktop", issues }] }]);
  assert.equal(score.score, 84); // 100 - (6 + 10)

  const manifest = {
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: score.score,
    grade: score.grade,
    afterOrigin: "https://app.example.com",
    routes: [{ route: "/login", surfaces: [{ id: "desktop", labelEn: "Desktop", domAudit, issues }] }]
  };
  const sarif = buildSarifReport(manifest);
  const ruleIds = sarif.runs[0].tool.driver.rules.map((r) => r.id);
  assert.ok(ruleIds.includes("proofrun/missing-security-headers"));
  assert.ok(ruleIds.includes("proofrun/insecure-cookie"));

  for (const iss of issues) {
    assert.equal(translateDiagnostic(iss.raw).id, iss.kind);
  }
  const prompt = buildFixPrompt({ verdict: "FAIL", afterUrl: "https://app.example.com/login", surfaces: [{ id: "desktop", labelEn: "Desktop", domAudit, issues }] }, { lang: "en" });
  assert.match(prompt.prompt, /strict-transport-security/i);
  assert.match(prompt.prompt, /Set-Cookie: session_id=\.\.\.; HttpOnly; Secure; SameSite=Lax/);

  const card = extractCardMetrics(manifest, { lang: "en" });
  assert.equal(card.counts.major, 1);
  assert.equal(card.counts.minor, 1);
});

test("live Chrome CDP inspects main-document HTTP response headers and session cookies with fail-closed zero-value persistence", async (t) => {
  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const secretCookieVal = "LIVE_SESSION_SECRET_DO_NOT_LEAK_42";
  const server = createServer((req, res) => {
    if (req.url === "/hardened") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "public, max-age=600",
        "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
        "Content-Security-Policy": "default-src 'self'; style-src 'unsafe-inline'; frame-ancestors 'none'",
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "strict-origin-when-cross-origin"
      });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Hardened</title></head><body style="margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif"><main><h1>Hardened App</h1><p>All security headers set.</p></main></body></html>`);
      return;
    }
    if (req.url === "/meta-static") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Strict-Transport-Security": "max-age=31556952"
      });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="referrer" content="strict-origin-when-cross-origin"><meta http-equiv="Content-Security-Policy" content="default-src 'self'; style-src 'self' 'unsafe-inline'; object-src 'none'"><title>Static Host</title></head><body style="margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif"><main><h1>Static Host</h1><p>Meta CSP and referrer policy enforced.</p></main></body></html>`);
      return;
    }
    if (req.url === "/weak") {
      res.writeHead(200, {
        "Content-Type": "text/html; charset=utf-8",
        "Set-Cookie": `session_token=${secretCookieVal}; Path=/`
      });
      res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Weak Headers</title></head><body style="margin:0;padding:24px;background:#fff;color:#0f172a;font:16px/1.5 sans-serif"><main><h1>Login</h1><form action="/auth" method="post"><label for="em">Email</label><input id="em" name="email" type="email" autocomplete="email"></form></main></body></html>`);
      return;
    }
    res.writeHead(204);
    res.end();
  });

  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-sec-headers-"));

  try {
    const clean = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/hardened`,
      afterUrl: `http://127.0.0.1:${port}/hardened`,
      repo: repoDir,
      outDir: join(repoDir, "clean"),
      mobile: true,
      waitMs: 50,
      strictSecurityProbes: true
    });
    assert.equal(clean.verdict, "PASS", JSON.stringify(clean.manifest.surfaces.map((s) => s.issues)));
    assert.equal(clean.manifest.surfaces.length, 2);
    for (const s of clean.manifest.surfaces) {
      assert.equal(s.domAudit.securityHeaders.grade, "A", `Expected Grade A on ${s.id} even with Cache-Control`);
      assert.equal(s.domAudit.securityHeaders.hasHsts, true, `Expected HSTS preserved on cached ${s.id}`);
      assert.equal(s.domAudit.missingSecurityHeaderCount, 0);
    }

    const metaStatic = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/meta-static`,
      afterUrl: `http://127.0.0.1:${port}/meta-static`,
      repo: repoDir,
      outDir: join(repoDir, "meta-static"),
      mobile: false,
      waitMs: 50,
      strictSecurityProbes: false
    });
    assert.equal(metaStatic.verdict, "PASS", JSON.stringify(metaStatic.manifest.surfaces.map((s) => s.issues)));
    assert.equal(metaStatic.manifest.surfaces[0].domAudit.securityHeaders.grade, "B");
    assert.equal(metaStatic.manifest.surfaces[0].domAudit.securityHeaders.hasCsp, true);
    assert.equal(metaStatic.manifest.surfaces[0].domAudit.securityHeaders.hasReferrerPolicy, true);
    assert.ok(metaStatic.manifest.surfaces[0].domAudit.securityHeaders.present.includes("meta:content-security-policy"));
    assert.ok(metaStatic.manifest.surfaces[0].domAudit.securityHeaders.present.includes("meta:referrer-policy"));

    const weak = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/hardened`,
      afterUrl: `http://127.0.0.1:${port}/weak`,
      repo: repoDir,
      outDir: join(repoDir, "weak"),
      mobile: false,
      waitMs: 50,
      strictSecurityProbes: true
    });
    assert.equal(weak.verdict, "FAIL");
    const surf = weak.manifest.surfaces[0];
    assert.ok(surf.issues.some((i) => i.kind === "missing-security-headers"), JSON.stringify(surf.issues));
    assert.ok(surf.issues.some((i) => i.kind === "insecure-cookie"), JSON.stringify(surf.issues));
    assert.equal(surf.domAudit.insecureCookies[0].name, "session_token");

    const persistedManifest = await readFile(join(repoDir, "weak", "compare.json"), "utf8");
    assert.equal(persistedManifest.includes(secretCookieVal), false, "Raw session cookie value must NEVER appear in compare.json");
  } finally {
    server.close();
    await rm(repoDir, { recursive: true, force: true });
  }
});
