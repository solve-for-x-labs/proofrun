import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createServer } from "node:http";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { classifyClientSecrets } from "../bin/compare.mjs";
import { normalizeSkillTargets } from "../bin/install-skills.mjs";
import { inspectLaunchReadiness } from "../bin/launch-readiness.mjs";
import { detectLocalDevServer } from "../bin/ship.mjs";

const exec = promisify(execFile);
const CWS_LIVE_URL = "https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb";

test("OSS repository includes agent-native files, live-pages crawl files, governance templates, 4-language READMEs, and animated demo", async () => {
  const [agentsMd, rootLlms, docsLlms, docsRobots, docsSitemap, dependabot, releaseYml, pkgRaw, marketplaceRaw] = await Promise.all([
    readFile(resolve("AGENTS.md"), "utf8"),
    readFile(resolve("llms.txt"), "utf8"),
    readFile(resolve("docs/llms.txt"), "utf8"),
    readFile(resolve("docs/robots.txt"), "utf8"),
    readFile(resolve("docs/sitemap.xml"), "utf8"),
    readFile(resolve(".github/dependabot.yml"), "utf8"),
    readFile(resolve(".github/release.yml"), "utf8"),
    readFile(resolve("package.json"), "utf8"),
    readFile(resolve(".claude-plugin/marketplace.json"), "utf8")
  ]);

  // 0) True zero runtime & optional dependencies + synced Claude plugin marketplace
  const pkg = JSON.parse(pkgRaw);
  const marketplace = JSON.parse(marketplaceRaw);
  assert.equal(pkg.dependencies, undefined, "package.json must have zero runtime dependencies");
  assert.equal(pkg.optionalDependencies, undefined, "package.json must have zero optionalDependencies");
  assert.ok(!pkg.files.includes("docs"), "package.json files must not bundle docs/assets marketing images");
  assert.equal(marketplace.metadata?.version, pkg.version, "marketplace.json metadata.version must match package.json");
  assert.equal(marketplace.plugins?.[0]?.version, pkg.version, "marketplace.json plugin version must match package.json");

  // 1) Root AGENTS.md & llms.txt & Pages crawl files
  assert.match(agentsMd, /Zero Runtime Dependencies/i);
  assert.match(agentsMd, /test\/ui-simplicity\.test\.mjs/);
  assert.match(rootLlms, /^# ProofRun/m);
  assert.match(rootLlms, /proofrun ship/);
  assert.match(docsLlms, /^# ProofRun/m);
  assert.match(docsLlms, /hlcchbamhicjceialigcnmacgehdgjnb/);
  assert.match(docsRobots, /User-agent:\s*\*/);
  assert.match(docsRobots, /Allow:\s*\//);
  assert.match(docsRobots, /Sitemap:\s*https:\/\/solve-for-x-labs\.github\.io\/proofrun\/sitemap\.xml/);
  assert.match(docsSitemap, /https:\/\/solve-for-x-labs\.github\.io\/proofrun\//);
  assert.match(docsSitemap, /privacy\.html/);
  assert.match(dependabot, /package-ecosystem:\s*"?github-actions"?/);
  assert.match(releaseYml, /changelog:/);

  // 2) Stale prototype WAVE docs & unused diff-regions.png removed
  await assert.rejects(() => stat(resolve("docs/WAVE-0.md")));
  await assert.rejects(() => stat(resolve("docs/WAVE-1.md")));
  await assert.rejects(() => stat(resolve("docs/assets/diff-regions.png")));

  // 3) Animated GIF demo + fresh v4 PR preview exist and are compact
  const [gifBuf, prBuf, extBuf] = await Promise.all([
    readFile(resolve("docs/assets/demo-loop.gif")),
    readFile(resolve("docs/assets/pr-comment-preview.png")),
    readFile(resolve("docs/assets/extension-sidepanel-pins.png"))
  ]);
  assert.equal(gifBuf.subarray(0, 6).toString("ascii"), "GIF89a");
  assert.ok(gifBuf.length > 20_000 && gifBuf.length < 1_000_000);
  assert.equal(prBuf.subarray(1, 4).toString("ascii"), "PNG");
  assert.equal(extBuf.subarray(1, 4).toString("ascii"), "PNG");

  // 4) docs/index.html defaults to English globally & includes browser-local Focus Check
  const docsHtml = await readFile(resolve("docs/index.html"), "utf8");
  assert.match(docsHtml, /<html lang="en">/);
  assert.match(docsHtml, /id="focusCheckPanel"/);
  assert.match(docsHtml, /analyzeFocusHtmlClient/);
  assert.match(docsHtml, /<meta property="og:title" content="ProofRun — Proof, not vibes\. Don't let AI ship blind\.">/);
  assert.match(docsHtml, /<meta property="og:image" content="https:\/\/solve-for-x-labs\.github\.io\/proofrun\/assets\/social-og-1280x640\.png">/);

  // 4b) Reproducible benchmark docs + guard module exist
  const [benchDoc, benchScript, guardSrc] = await Promise.all([
    readFile(resolve("docs/BENCHMARKS.md"), "utf8"),
    readFile(resolve("scripts/bench-templates.mjs"), "utf8"),
    readFile(resolve("bin/guard.mjs"), "utf8")
  ]);
  assert.match(benchDoc, /Proof, not vibes\./);
  assert.match(benchDoc, /scripts\/bench-templates\.mjs/);
  assert.match(benchScript, /runShipCheck/);
  assert.match(guardSrc, /installProofRunGuard/);

  // 5) action.yml declares and forwards strict-slop input
  const actionYml = await readFile(resolve("action.yml"), "utf8");
  assert.match(actionYml, /^\s*strict-slop:/m);
  assert.match(actionYml, /INPUT_STRICT_SLOP:\s*\$\{\{\s*inputs\.strict-slop\s*\}\}/);
  assert.match(actionYml, /--strict-slop/);

  // 6) Global 4-language READMEs + NON-DEV-GUIDE + CONTRIBUTING + CLI synced
  const [readmeEn, readmeKo, readmeJa, readmeZh, nonDevGuide, contributing, cliSource] = await Promise.all([
    readFile(resolve("README.md"), "utf8"),
    readFile(resolve("README.ko.md"), "utf8"),
    readFile(resolve("README.ja.md"), "utf8"),
    readFile(resolve("README.zh-CN.md"), "utf8"),
    readFile(resolve("docs/NON-DEV-GUIDE.md"), "utf8"),
    readFile(resolve("CONTRIBUTING.md"), "utf8"),
    readFile(resolve("bin/proofrun.mjs"), "utf8")
  ]);

  for (const [name, md] of [
    ["README.md", readmeEn],
    ["README.ko.md", readmeKo],
    ["README.ja.md", readmeJa],
    ["README.zh-CN.md", readmeZh]
  ]) {
    assert.match(md, /actions\/workflows\/test\.yml\/badge\.svg/, `${name} must display CI badge`);
    assert.match(md, /demo-loop\.gif/, `${name} must embed animated demo-loop.gif`);
    assert.match(md, /pr-comment-preview\.png/, `${name} must embed PR comment visual preview`);
    assert.match(md, /vscode\.dev\/redirect\/mcp\/install/, `${name} must include VS Code 1-click MCP install`);
    assert.match(md, /cursor\.com\/en\/install-mcp/, `${name} must include Cursor 1-click MCP install`);
    assert.match(md, /npx skills add solve-for-x-labs\/proofrun/, `${name} must include npx skills add command`);
    assert.match(md, /strict-slop:/, `${name} must document strict-slop in GitHub Action snippet`);
  }
  assert.ok(nonDevGuide.includes(CWS_LIVE_URL), "docs/NON-DEV-GUIDE.md must link to live Chrome Web Store");
  assert.match(nonDevGuide, /Proof, not vibes\.|감이 아니라 증거로 배포하세요\./);
  assert.match(contributing, /AGENTS\.md/);
  assert.match(contributing, /ui-simplicity\.test\.mjs/);
  assert.match(cliSource, /Proof, not vibes\./);
});

test("v4.1 global upgrades: sb_secret_ detection, subpath llms.txt fallback, localhost auto-detect, opencode/cline skills, and calm zero-arg CLI", async () => {
  // 1) Supabase sb_secret_ key detection
  const secretFindings = classifyClientSecrets([
    { source: "script:/app.js", text: 'const key = "sb_secret_9a8b7c6d5e4f3g2h1i0jklmn";' }
  ]);
  assert.equal(secretFindings.length, 1);
  assert.equal(secretFindings[0].provider, "supabase-secret-key");
  assert.match(secretFindings[0].masked, /^sb_secret_\*\*\*\*klmn$/);

  // 2) Subpath llms.txt & robots.txt fallback (e.g., GitHub Project Pages)
  const subLr = await inspectLaunchReadiness({
    pageUrl: "https://org.github.io/proofrun/",
    fetchImpl: async (url) => {
      if (url === "https://org.github.io/proofrun/llms.txt") {
        return { status: 200, headers: new Headers({ "content-type": "text/plain" }), text: async () => "# ProofRun\nZero-dep visual QA CLI and Chrome extension." };
      }
      if (url === "https://org.github.io/proofrun/robots.txt") {
        return { status: 200, headers: new Headers({ "content-type": "text/plain" }), text: async () => "User-agent: *\nAllow: /\n" };
      }
      return { status: 404, headers: new Headers({ "content-type": "text/html" }), text: async () => "<html>404</html>" };
    }
  });
  assert.equal(subLr.hasLlmsTxt, true);
  assert.equal(subLr.hasRobotsTxt, true);
  assert.equal(subLr.blocksAllCrawlers, false);

  // 3) Local dev server auto-detection for zero-arg `proofrun ship`
  const srv = createServer((_req, res) => { res.writeHead(200); res.end("ok"); });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const port = srv.address().port;
  try {
    const detected = await detectLocalDevServer({ ports: [port], timeoutMs: 500 });
    assert.equal(detected, `http://127.0.0.1:${port}/`);
  } finally {
    await new Promise((r) => srv.close(r));
  }
  const noneDetected = await detectLocalDevServer({ ports: [port], timeoutMs: 250 });
  assert.equal(noneDetected, null);

  // 4) Global agent aliases for install --skills
  assert.deepEqual(normalizeSkillTargets("opencode,cline,copilot"), ["agents"]);

  // 5) Zero-arg `proofrun` prints calm concise quickstart (<= 16 lines)
  const { stdout } = await exec("node", [resolve("bin/proofrun.mjs")]);
  assert.match(stdout, /Proof, not vibes\./);
  assert.match(stdout, /proofrun guard/);
  assert.match(stdout, /proofrun ship/);
  assert.ok(stdout.trim().split("\n").length <= 16, "zero-arg CLI help should stay concise");
});
