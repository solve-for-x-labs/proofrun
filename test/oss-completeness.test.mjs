import test from "node:test";
import assert from "node:assert/strict";
import { readFile, stat } from "node:fs/promises";
import { resolve } from "node:path";

const CWS_LIVE_URL = "https://chromewebstore.google.com/detail/proofrun-%E2%80%94-1-click-qa-vib/hlcchbamhicjceialigcnmacgehdgjnb";

test("OSS repository includes agent-native files, live-pages crawl files, governance templates, and animated demo", async () => {
  // 1) Root AGENTS.md & llms.txt
  const [agentsMd, rootLlms, docsLlms, docsRobots, docsSitemap, dependabot, releaseYml] = await Promise.all([
    readFile(resolve("AGENTS.md"), "utf8"),
    readFile(resolve("llms.txt"), "utf8"),
    readFile(resolve("docs/llms.txt"), "utf8"),
    readFile(resolve("docs/robots.txt"), "utf8"),
    readFile(resolve("docs/sitemap.xml"), "utf8"),
    readFile(resolve(".github/dependabot.yml"), "utf8"),
    readFile(resolve(".github/release.yml"), "utf8")
  ]);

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

  // 2) Stale prototype WAVE docs removed
  await assert.rejects(() => stat(resolve("docs/WAVE-0.md")));
  await assert.rejects(() => stat(resolve("docs/WAVE-1.md")));

  // 3) Animated GIF demo exists and is compact (< 1MB) with valid GIF89a header
  const gifBuf = await readFile(resolve("docs/assets/demo-loop.gif"));
  assert.equal(gifBuf.subarray(0, 6).toString("ascii"), "GIF89a");
  assert.ok(gifBuf.length > 20_000 && gifBuf.length < 1_000_000);

  // 4) docs/index.html OG metadata matches v4 slogan & social-og-1280x640.png
  const docsHtml = await readFile(resolve("docs/index.html"), "utf8");
  assert.match(docsHtml, /<meta property="og:title" content="ProofRun v4 — Less clutter\. Zero broken launches\.">/);
  assert.match(docsHtml, /<meta property="og:image" content="https:\/\/solve-for-x-labs\.github\.io\/proofrun\/assets\/social-og-1280x640\.png">/);

  // 5) action.yml declares and forwards strict-slop input
  const actionYml = await readFile(resolve("action.yml"), "utf8");
  assert.match(actionYml, /^\s*strict-slop:/m);
  assert.match(actionYml, /INPUT_STRICT_SLOP:\s*\$\{\{\s*inputs\.strict-slop\s*\}\}/);
  assert.match(actionYml, /--strict-slop/);

  // 6) README.md, README.ko.md, NON-DEV-GUIDE.md, CONTRIBUTING.md, and CLI --help synced to v4
  const [readmeEn, readmeKo, nonDevGuide, contributing, cliSource] = await Promise.all([
    readFile(resolve("README.md"), "utf8"),
    readFile(resolve("README.ko.md"), "utf8"),
    readFile(resolve("docs/NON-DEV-GUIDE.md"), "utf8"),
    readFile(resolve("CONTRIBUTING.md"), "utf8"),
    readFile(resolve("bin/proofrun.mjs"), "utf8")
  ]);

  for (const [name, md] of [["README.md", readmeEn], ["README.ko.md", readmeKo]]) {
    assert.match(md, /actions\/workflows\/test\.yml\/badge\.svg/, `${name} must display CI badge`);
    assert.match(md, /demo-loop\.gif/, `${name} must embed animated demo-loop.gif`);
    assert.match(md, /npx skills add solve-for-x-labs\/proofrun/, `${name} must include npx skills add command`);
    assert.match(md, /strict-slop:/, `${name} must document strict-slop in GitHub Action snippet`);
  }
  assert.ok(nonDevGuide.includes(CWS_LIVE_URL), "docs/NON-DEV-GUIDE.md must link to live Chrome Web Store");
  assert.match(nonDevGuide, /Less clutter\. Zero broken launches\.|군더더기는 덜어내고/);
  assert.match(contributing, /AGENTS\.md/);
  assert.match(contributing, /ui-simplicity\.test\.mjs/);
  assert.match(cliSource, /Less clutter\. Zero broken launches\./);
});
