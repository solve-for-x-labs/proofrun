import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findSystemBrowser } from "../bin/cdp.mjs";
import { isBoilerplateTitle, runVisualCompare } from "../bin/compare.mjs";
import { translateDiagnostic } from "../bin/explain.mjs";
import { formatWatchSummary, shouldIgnoreWatchPath, startWatchLoop } from "../bin/watch.mjs";

test("shouldIgnoreWatchPath filters build/vcs/proofrun directories and temp files while allowing source edits", () => {
  assert.equal(shouldIgnoreWatchPath(".git/HEAD"), true);
  assert.equal(shouldIgnoreWatchPath("node_modules/pkg/index.js"), true);
  assert.equal(shouldIgnoreWatchPath(".proofrun/fix-prompt.txt"), true);
  assert.equal(shouldIgnoreWatchPath(".next/static/chunk.js"), true);
  assert.equal(shouldIgnoreWatchPath("dist/bundle.js"), true);
  assert.equal(shouldIgnoreWatchPath("src/App.tsx.swp"), true);
  assert.equal(shouldIgnoreWatchPath(""), true);

  assert.equal(shouldIgnoreWatchPath("src/App.tsx"), false);
  assert.equal(shouldIgnoreWatchPath("index.html"), false);
  assert.equal(shouldIgnoreWatchPath("app/pricing/page.tsx"), false);
});

test("startWatchLoop debounces real file edits, tracks score delta, and updates .proofrun/fix-prompt.txt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-watch-"));
  const srcDir = join(dir, "src");
  await mkdir(srcDir, { recursive: true });
  await writeFile(join(srcDir, "app.js"), "export const v = 1;\n", "utf8");

  const summaries = [];
  let calls = 0;

  try {
    const handle = await startWatchLoop({
      dir,
      repo: dir,
      debounceMs: 80,
      lang: "en",
      maxCycles: 2,
      runOnce: async () => {
        calls += 1;
        if (calls === 1) {
          return {
            verdict: "FAIL",
            healthScore: 68,
            grade: "C",
            manifest: { fixPrompt: { en: "Fix contrast on .muted-btn", ko: ".muted-btn 대비 수정" } }
          };
        }
        return {
          verdict: "PASS",
          healthScore: 100,
          grade: "A",
          manifest: { fixPrompt: null }
        };
      },
      onCycle: (cycle) => {
        summaries.push(formatWatchSummary(cycle, { lang: "en" }));
      }
    });

    assert.equal(calls, 1);
    const firstPrompt = await readFile(join(dir, ".proofrun", "fix-prompt.txt"), "utf8");
    assert.match(firstPrompt, /Fix contrast on \.muted-btn/);

    // Burst two edits quickly; debounce must coalesce them into cycle #2
    await writeFile(join(srcDir, "app.js"), "export const v = 2;\n", "utf8");
    await writeFile(join(srcDir, "app.js"), "export const v = 3;\n", "utf8");

    const cycles = await Promise.race([
      handle.done,
      new Promise((_, reject) => setTimeout(() => reject(new Error("watch loop timed out")), 5000))
    ]);

    assert.equal(cycles.length, 2);
    assert.equal(cycles[0].verdict, "FAIL");
    assert.equal(cycles[1].verdict, "PASS");
    assert.equal(cycles[1].previousScore, 68);
    assert.equal(cycles[1].healthScore, 100);
    assert.match(summaries[1], /68\/100 → 100\/100 \(A\)/);

    const finalPrompt = await readFile(join(dir, ".proofrun", "fix-prompt.txt"), "utf8");
    assert.match(finalPrompt, /PASS — no UI issues detected/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("isBoilerplateTitle flags starter template titles and live Chrome CDP emits template-title issue and AI fix prompt", async (t) => {
  assert.equal(isBoilerplateTitle("Vite + React"), true);
  assert.equal(isBoilerplateTitle("  Vite + React + TS  "), true);
  assert.equal(isBoilerplateTitle("Create Next App"), true);
  assert.equal(isBoilerplateTitle("Lovable App"), true);
  assert.equal(isBoilerplateTitle("Document"), true);
  assert.equal(isBoilerplateTitle("Untitled"), true);
  assert.equal(isBoilerplateTitle("Acme Billing — Pricing"), false);
  assert.equal(isBoilerplateTitle(""), false);

  const translated = translateDiagnostic('template-title: <title> is still starter boilerplate "Vite + React"');
  assert.equal(translated.id, "template-title");

  const sysBrowser = await findSystemBrowser();
  if (!sysBrowser) {
    t.skip("No system Chromium browser available in this environment");
    return;
  }

  const makeHtml = (title) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${title}</title>
    <link rel="icon" href="data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 16 16'%3E%3Crect width='16' height='16' fill='%232563eb'/%3E%3C/svg%3E">
    <style>body{margin:0;background:#f4f7fb;color:#111827;font:16px/1.5 sans-serif}header{background:#111827;color:#fff;padding:24px}main{padding:24px}</style></head>
    <body><header><h1>App</h1></header><main><p>Launch readiness check page.</p></main></body></html>`;

  const server = createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(makeHtml(req.url === "/starter" ? "Vite + React" : "Acme Cloud — Home"));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const port = server.address().port;
  const dir = await mkdtemp(join(tmpdir(), "proofrun-title-e2e-"));

  try {
    const res = await runVisualCompare({
      beforeUrl: `http://127.0.0.1:${port}/clean`,
      afterUrl: `http://127.0.0.1:${port}/starter`,
      repo: dir,
      outDir: join(dir, "out"),
      mobile: false,
      lang: "en"
    });
    assert.equal(res.verdict, "FAIL");
    const issue = res.manifest.surfaces[0].issues.find((i) => i.kind === "template-title");
    assert.ok(issue, "Expected template-title issue for Vite + React title");
    assert.match(issue.raw, /Vite \+ React/);
    assert.match(res.manifest.fixPrompt?.en ?? "", /Replace starter `<title>`/);
  } finally {
    server.close();
    await rm(dir, { recursive: true, force: true });
  }
});
