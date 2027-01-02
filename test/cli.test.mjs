import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);

test("installed-style CLI generates source-linked artifacts", async () => {
  const root = await mkdtemp(join(tmpdir(), "proofrun-"));
  const source = join(root, "src"); const out = join(root, "out");
  await mkdir(join(source, "app"), { recursive: true });
  await writeFile(join(source, "app/page.tsx"), "export default function Home(){ return null }\n");
  const result = await run(process.execPath, ["bin/proofrun.mjs", "baseline", source, "--out", out]);
  assert.match(result.stdout, /ProofRun baseline written/);
  assert.match(await readFile(join(out, "graph.json"), "utf8"), /Home/);
  assert.match(await readFile(join(out, "index.html"), "utf8"), /app\/page\.tsx:1/);
});

test("CLI exposes stable version and scoped JSON output", async () => {
  const packaged = JSON.parse(await readFile("package.json", "utf8")).version;
  const version = await run(process.execPath, ["bin/proofrun.mjs", "--version"]);
  assert.equal(version.stdout.trim(), packaged);
  const root = await mkdtemp(join(tmpdir(), "proofrun-scope-"));
  const source = join(root, "src"); const out = join(root, "out");
  await mkdir(join(source, "app"), { recursive: true });
  await writeFile(join(source, "app/page.py"), "def home():\n    return None\n");
  await writeFile(join(source, "README.md"), "ignore me\n");
  await run(process.execPath, ["bin/proofrun.mjs", "baseline", source, "--out", out, "--format", "json", "--include", "app"]);
  const graph = JSON.parse(await readFile(join(out, "graph.json"), "utf8"));
  assert.equal(graph.schemaVersion, "0.3");
  assert.equal(graph.nodes.length, 1);
  assert.equal(graph.nodes[0].source.path, "app/page.py");
});

test("CLI help documents proofrun pr --attach and --asset-tag", async () => {
  const help = await run(process.execPath, ["bin/proofrun.mjs", "--help"]);
  assert.match(help.stdout, /proofrun ship \[<url>\]/);
  assert.match(help.stdout, /proofrun links <url>/);
  assert.match(help.stdout, /proofrun init \[--url <url>\]/);
  assert.match(help.stdout, /proofrun pr \[compare\.json\|audit\.json\|portfolio\.json\|monitor\.json\] \[--post\] \[--attach\] \[--asset-tag <tag>\]/);
  assert.match(help.stdout, /proofrun fix-prompt \[compare\.json\|audit\.json\|portfolio\.json\|monitor\.json\]/);
  assert.match(help.stdout, /proofrun audit <url>/);
  assert.match(help.stdout, /--sitemap/);
  assert.match(help.stdout, /--min-score <0-100>/);
  assert.match(help.stdout, /--config <file>/);
  assert.match(help.stdout, /--click <selector>/);
  assert.match(help.stdout, /--ignore-aa/);
  assert.match(help.stdout, /--freeze-animations/);
  assert.match(help.stdout, /--check-keyboard/);
  assert.match(help.stdout, /--baseline-tag <tag>/);
  assert.match(help.stdout, /--publish-baseline/);
  assert.match(help.stdout, /--mask <selector>/);
  assert.match(help.stdout, /--color-scheme light\|dark/);
});

test("CLI fix-prompt outputs copy-pasteable AI fix prompts from compare.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-fixprompt-cli-"));
  try {
    const comparePath = join(dir, "compare.json");
    await writeFile(comparePath, JSON.stringify({
      schemaVersion: "0.2",
      protocol: "pbp/1.0",
      verdict: "FAIL",
      afterLabel: "http://localhost:3000/",
      surfaces: [{
        id: "mobile",
        labelKo: "모바일",
        labelEn: "Mobile",
        viewport: { width: 390, height: 844 },
        ok: false,
        diffPercent: 9.5,
        overflowPx: 36,
        issues: [{ kind: "overflow", titleKo: "가로 레이아웃 넘침 +36px", titleEn: "Horizontal overflow +36px", raw: "scrollWidth exceeds viewport 390px by 36px" }]
      }]
    }), "utf8");

    const textOut = await run(process.execPath, ["bin/proofrun.mjs", "fix-prompt", comparePath, "--lang", "en", "--tool", "v0"]);
    assert.match(textOut.stdout, /v0/);
    assert.match(textOut.stdout, /Horizontal overflow \+36px/);

    const jsonOut = await run(process.execPath, ["bin/proofrun.mjs", "fix-prompt", comparePath, "--lang", "ko", "--tool", "cursor", "--json"]);
    const parsed = JSON.parse(jsonOut.stdout);
    assert.equal(parsed.verdict, "FAIL");
    assert.equal(parsed.targetTool, "cursor");
    assert.equal(parsed.issueCount, 1);
    assert.match(parsed.prompt, /Cursor/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function extractActionRunScript(actionYaml) {
  const lines = actionYaml.split("\n");
  const start = lines.findIndex((line) => /^\s+run:\s*\|\s*$/.test(line));
  assert.ok(start >= 0, "action.yml must contain a block-scalar run: | step");
  const scriptLines = [];
  let baseIndent = null;
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() === "") {
      scriptLines.push("");
      continue;
    }
    const indent = line.match(/^ */)[0].length;
    if (baseIndent === null) baseIndent = indent;
    if (indent < baseIndent) break;
    scriptLines.push(line.slice(baseIndent));
  }
  return scriptLines.join("\n").trim() + "\n";
}

test("GitHub Composite Action (action.yml) satisfies contract, security, docs, and packaging checks", async () => {
  const [actionYaml, exampleYml, siteAuditPrYml, scheduledMonitorYml, pkgJson, readmeEn, readmeKo] = await Promise.all([
    readFile("action.yml", "utf8"),
    readFile("examples/ci/visual-diff-pr.yml", "utf8"),
    readFile("examples/ci/site-audit-pr.yml", "utf8"),
    readFile("examples/ci/scheduled-monitor.yml", "utf8"),
    readFile("package.json", "utf8"),
    readFile("README.md", "utf8"),
    readFile("README.ko.md", "utf8")
  ]);

  const pkg = JSON.parse(pkgJson);
  assert.ok(pkg.files.includes("action.yml"), "package.json files must include action.yml");

  assert.match(actionYaml, /using:\s*["']?composite["']?/);
  assert.match(actionYaml, /uses:\s*actions\/setup-node@v4/);
  for (const input of [
    "before-url:",
    "after-url:",
    "baseline:",
    "attach:",
    "asset-tag:",
    "post-comment:",
    "freeze-animations:",
    "ignore-aa:",
    "mask:",
    "click:",
    "steps:",
    "headers:",
    "cookies:",
    "color-scheme:",
    "max-diff:",
    "fail-on-diff:",
    "step-summary:",
    "lang:",
    "sarif:",
    "receipt:",
    "brand:",
    "client:",
    "baseline-audit:",
    "max-score-drop:",
    "sticky:",
    "storage-state:"
  ]) {
    assert.ok(actionYaml.includes(input), `action.yml missing input ${input}`);
  }
  for (const envKey of ["INPUT_SARIF:", "INPUT_RECEIPT:", "INPUT_BRAND:", "INPUT_CLIENT:", "INPUT_BASELINE_AUDIT:", "INPUT_MAX_SCORE_DROP:", "INPUT_STICKY:", "INPUT_STORAGE_STATE:"]) {
    assert.ok(actionYaml.includes(envKey), `action.yml missing env mapping ${envKey}`);
  }
  for (const output of ["verdict:", "compare-path:", "report-path:", "pr-comment-path:", "sarif-path:", "qa-card-path:", "receipt-path:", "signoff-cert-path:", "monitor-path:", "sla-percent:"]) {
    assert.ok(actionYaml.includes(output), `action.yml missing output ${output}`);
  }
  assert.match(scheduledMonitorYml, /--retries\s+2/);
  assert.match(siteAuditPrYml, /retries:\s*"2"/);
  assert.match(siteAuditPrYml, /receipt:\s*"true"/);
  assert.match(siteAuditPrYml, /signoff-cert-path/);

  const runScript = extractActionRunScript(actionYaml);
  assert.doesNotMatch(
    runScript,
    /\$\{\{\s*inputs\./,
    "action.yml run script must pass inputs via env rather than interpolating ${{ inputs.* }} directly"
  );
  assert.match(runScript, /GITHUB_ACTION_PATH.*bin\/proofrun\.mjs/);

  assert.match(exampleYml, /uses:\s*solve-for-x-labs\/proofrun@/);
  assert.doesNotMatch(exampleYml, /playwright install/, "visual-diff-pr.yml must stay zero-install without playwright install");
  assert.match(readmeEn, /uses:\s*solve-for-x-labs\/proofrun@/);
  assert.match(readmeKo, /uses:\s*solve-for-x-labs\/proofrun@/);
});

test("GitHub Composite Action shell step builds safe argv, writes outputs, posts PR comment on FAIL, and propagates exit 3", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  const runScript = extractActionRunScript(actionYaml);
  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-test-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    const outDir = join(repoDir, ".proofrun", "compare");
    const callsLog = join(workDir, "calls.json");
    const ghOutput = join(workDir, "github_output.txt");
    const ghSummary = join(workDir, "github_step_summary.md");
    const pwnMarker = join(workDir, "pwned");

    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");

    // Stub CLI recording exact argv without executing a real browser or gh
    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(${JSON.stringify(callsLog)}, JSON.stringify(argv) + "\\n");
if (argv[0] === "compare") {
  const outIdx = argv.indexOf("--out");
  const out = outIdx >= 0 ? argv[outIdx + 1] : join(process.cwd(), ".proofrun", "compare");
  mkdirSync(out, { recursive: true });
  const verdict = process.env.STUB_VERDICT || "PASS";
  writeFileSync(join(out, "compare.json"), JSON.stringify({ verdict }) + "\\n");
  writeFileSync(join(out, "report.html"), "<html></html>\\n");
  writeFileSync(join(out, "pr-comment.md"), "### ProofRun\\n");
  if (verdict === "FAIL") process.exit(3);
}
`,
      "utf8"
    );

    const scriptPath = join(workDir, "step.sh");
    await writeFile(scriptPath, runScript, "utf8");

    let exitCode = 0;
    try {
      await run("bash", ["-e", scriptPath], {
        cwd: repoDir,
        env: {
          ...process.env,
          GITHUB_ACTION_PATH: fakeActionDir,
          GITHUB_OUTPUT: ghOutput,
          GITHUB_STEP_SUMMARY: ghSummary,
          STUB_VERDICT: "FAIL",
          INPUT_BEFORE_URL: "https://prod.example.com",
          INPUT_AFTER_URL: "https://preview.example.com",
          INPUT_BASELINE: "",
          INPUT_REPO: repoDir,
          INPUT_OUT: outDir,
          INPUT_MOBILE: "true",
          INPUT_FULL_PAGE: "false",
          INPUT_MAX_DIFF: "0.02",
          INPUT_FREEZE_ANIMATIONS: "true",
          INPUT_IGNORE_AA: "true",
          INPUT_MASK: `.clock\n[data-ts="$(touch ${pwnMarker})"]\n`,
          INPUT_CLICK: `#open-menu\n`,
          INPUT_STEPS: `fill:#email=demo@example.com\nassert-text:h1=Checkout\n`,
          INPUT_HEADERS: `Authorization: Bearer demo-token\n`,
          INPUT_COOKIES: `session=abc123\n`,
          INPUT_COLOR_SCHEME: "dark",
          INPUT_LANG: "en",
          INPUT_POST_COMMENT: "true",
          INPUT_ATTACH: "true",
          INPUT_ASSET_TAG: "proofrun-ci-assets",
          INPUT_PR: "42",
          INPUT_FAIL_ON_DIFF: "true",
          INPUT_STEP_SUMMARY: "true"
        }
      });
    } catch (err) {
      exitCode = err.code;
    }

    assert.equal(exitCode, 3, "FAIL verdict with fail-on-diff=true must propagate exit code 3");

    const calls = (await readFile(callsLog, "utf8"))
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert.equal(calls.length, 2, "must invoke compare and then pr --post even when compare fails with exit 3");

    const [compareCall, prCall] = calls;
    assert.equal(compareCall[0], "compare");
    assert.equal(compareCall[1], "https://prod.example.com");
    assert.equal(compareCall[2], "https://preview.example.com");
    assert.ok(compareCall.includes("--freeze-animations"));
    assert.ok(compareCall.includes("--ignore-aa"));
    assert.equal(compareCall[compareCall.indexOf("--color-scheme") + 1], "dark");
    assert.equal(compareCall[compareCall.indexOf("--max-diff") + 1], "0.02");
    const masks = [];
    const clicks = [];
    const steps = [];
    const headers = [];
    const cookies = [];
    for (let i = 0; i < compareCall.length; i += 1) {
      if (compareCall[i] === "--mask") masks.push(compareCall[i + 1]);
      if (compareCall[i] === "--click") clicks.push(compareCall[i + 1]);
      if (compareCall[i] === "--step") steps.push(compareCall[i + 1]);
      if (compareCall[i] === "--header") headers.push(compareCall[i + 1]);
      if (compareCall[i] === "--cookie") cookies.push(compareCall[i + 1]);
    }
    assert.deepEqual(masks, [".clock", `[data-ts="$(touch ${pwnMarker})"]`]);
    assert.deepEqual(clicks, ["#open-menu"]);
    assert.deepEqual(steps, ["fill:#email=demo@example.com", "assert-text:h1=Checkout"]);
    assert.deepEqual(headers, ["Authorization: Bearer demo-token"]);
    assert.deepEqual(cookies, ["session=abc123"]);

    assert.equal(prCall[0], "pr");
    assert.equal(prCall[1], resolve(outDir, "compare.json"));
    assert.ok(prCall.includes("--post"));
    assert.ok(prCall.includes("--attach"));
    assert.equal(prCall[prCall.indexOf("--asset-tag") + 1], "proofrun-ci-assets");
    assert.equal(prCall[prCall.indexOf("--pr") + 1], "42");

    const outputs = await readFile(ghOutput, "utf8");
    assert.match(outputs, /^verdict=FAIL$/m);
    assert.match(outputs, /^compare-path=.*compare\.json$/m);
    assert.match(outputs, /^report-path=.*report\.html$/m);
    assert.match(outputs, /^pr-comment-path=.*pr-comment\.md$/m);

    const summaryMd = await readFile(ghSummary, "utf8");
    assert.match(summaryMd, /### ProofRun/, "action.yml must append pr-comment.md to GITHUB_STEP_SUMMARY");

    await assert.rejects(() => readFile(pwnMarker), "shell metacharacters in mask input must never execute");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("GitHub Composite Action shell step supports mode=audit with sitemap, explore, themes, min-score, and audit PR comment", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  const runScript = extractActionRunScript(actionYaml);
  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-audit-test-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    const outDir = join(repoDir, ".proofrun", "audit");
    const callsLog = join(workDir, "calls.json");
    const ghOutput = join(workDir, "github_output.txt");
    const ghSummary = join(workDir, "github_step_summary.md");

    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");

    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(process.env.CALLS_LOG, JSON.stringify(argv) + "\\n");
if (argv[0] === "audit") {
  const out = argv[argv.indexOf("--out") + 1];
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "audit.json"), JSON.stringify({ kind: "proofrun-site-audit", verdict: "PASS", healthScore: 92, grade: "A" }));
  writeFileSync(join(out, "scorecard.html"), "<html></html>");
  writeFileSync(join(out, "pr-comment.md"), "### ProofRun Site Audit — PASS · 92/100 (A)\\n");
  process.exit(0);
}
`,
      "utf8"
    );

    const scriptPath = join(workDir, "step.sh");
    await writeFile(scriptPath, runScript, "utf8");

    await run("bash", [scriptPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        CALLS_LOG: callsLog,
        GITHUB_ACTION_PATH: fakeActionDir,
        GITHUB_OUTPUT: ghOutput,
        GITHUB_STEP_SUMMARY: ghSummary,
        INPUT_MODE: "audit",
        INPUT_BEFORE_URL: "",
        INPUT_AFTER_URL: "https://preview.example.com",
        INPUT_ROUTES: "/,/pricing",
        INPUT_DISCOVER: "false",
        INPUT_SITEMAP: "true",
        INPUT_MAX_ROUTES: "6",
        INPUT_MIN_SCORE: "85",
        INPUT_SARIF: "true",
        INPUT_RECEIPT: "true",
        INPUT_BRAND: "Soluni",
        INPUT_CLIENT: "Acme Corp",
        INPUT_BASELINE_AUDIT: "/tmp/base-audit.json",
        INPUT_MAX_SCORE_DROP: "5",
        INPUT_STICKY: "false",
        INPUT_EXPLORE: "true",
        INPUT_MAX_EXPLORE: "3",
        INPUT_THEMES: "light,dark",
        INPUT_REPO: repoDir,
        INPUT_OUT: "",
        INPUT_MOBILE: "true",
        INPUT_FULL_PAGE: "false",
        INPUT_FREEZE_ANIMATIONS: "true",
        INPUT_IGNORE_AA: "true",
        INPUT_LANG: "en",
        INPUT_POST_COMMENT: "true",
        INPUT_ATTACH: "true",
        INPUT_ASSET_TAG: "proofrun-audit-assets",
        INPUT_PR: "99",
        INPUT_FAIL_ON_DIFF: "true",
        INPUT_STEP_SUMMARY: "true"
      }
    });

    const calls = (await readFile(callsLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(calls.length, 2);
    const [auditCall, prCall] = calls;
    assert.equal(auditCall[0], "audit");
    assert.equal(auditCall[1], "https://preview.example.com");
    assert.equal(auditCall[auditCall.indexOf("--routes") + 1], "/,/pricing");
    assert.ok(auditCall.includes("--sitemap"));
    assert.equal(auditCall[auditCall.indexOf("--max-routes") + 1], "6");
    assert.equal(auditCall[auditCall.indexOf("--min-score") + 1], "85");
    assert.ok(auditCall.includes("--sarif"));
    assert.ok(auditCall.includes("--receipt"));
    assert.equal(auditCall[auditCall.indexOf("--brand") + 1], "Soluni");
    assert.equal(auditCall[auditCall.indexOf("--client") + 1], "Acme Corp");
    assert.equal(auditCall[auditCall.indexOf("--baseline-audit") + 1], "/tmp/base-audit.json");
    assert.equal(auditCall[auditCall.indexOf("--max-score-drop") + 1], "5");
    assert.ok(auditCall.includes("--explore"));
    assert.equal(auditCall[auditCall.indexOf("--max-explore") + 1], "3");
    assert.equal(auditCall[auditCall.indexOf("--themes") + 1], "light,dark");

    assert.equal(prCall[0], "pr");
    assert.equal(prCall[1], resolve(outDir, "audit.json"));
    assert.ok(prCall.includes("--post"));
    assert.ok(prCall.includes("--attach"));
    assert.ok(prCall.includes("--no-sticky"));

    const outputs = await readFile(ghOutput, "utf8");
    assert.match(outputs, /^verdict=PASS$/m);
    assert.match(outputs, /^health-score=92$/m);
    assert.match(outputs, /^grade=A$/m);
    assert.match(outputs, /^audit-path=.*audit\.json$/m);
    assert.match(outputs, /^scorecard-path=.*scorecard\.html$/m);
    assert.match(outputs, /^sarif-path=.*results\.sarif$/m);
    assert.match(outputs, /^qa-card-path=.*qa-card\.svg$/m);
    assert.match(outputs, /^receipt-path=.*signoff\.json$/m);
    assert.match(outputs, /^signoff-cert-path=.*signoff\.html$/m);

    const summaryMd = await readFile(ghSummary, "utf8");
    assert.match(summaryMd, /ProofRun Site Audit/);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("GitHub Composite Action shell step supports auto-baseline and publish-baseline on push to main", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  assert.match(actionYaml, /^\s+auto-baseline:/m);
  assert.match(actionYaml, /^\s+baseline-tag:/m);
  const runScript = extractActionRunScript(actionYaml);
  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-autobasel-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    const outDir = join(repoDir, ".proofrun", "audit");
    const callsLog = join(workDir, "calls.jsonl");
    const ghOutput = join(workDir, "github-output.txt");
    const ghSummary = join(workDir, "github-summary.md");
    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });
    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const args = process.argv.slice(2);
appendFileSync(process.env.CALLS_LOG, JSON.stringify(args) + "\\n");
if (args[0] === "audit") {
  const outIdx = args.indexOf("--out");
  const out = args[outIdx + 1];
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "audit.json"), JSON.stringify({ kind: "proofrun-site-audit", verdict: "PASS", healthScore: 98, grade: "A", routes: [{ route: "/" }] }));
  writeFileSync(join(out, "scorecard.html"), "<html></html>");
  writeFileSync(join(out, "pr-comment.md"), "## ProofRun Site Audit PASS");
}
process.exit(0);
`,
      "utf8"
    );
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");
    const stepPath = join(workDir, "step.sh");
    await writeFile(stepPath, runScript, "utf8");
    await run("bash", [stepPath], {
      cwd: repoDir,
      env: {
        ...process.env,
        CALLS_LOG: callsLog,
        GITHUB_ACTION_PATH: fakeActionDir,
        INPUT_MODE: "audit",
        INPUT_AFTER_URL: "https://example.com/",
        INPUT_OUT: outDir,
        INPUT_REPO: repoDir,
        INPUT_AUTO_BASELINE: "true",
        INPUT_BASELINE_TAG: "proofrun-baseline",
        INPUT_CHECK_KEYBOARD: "true",
        GITHUB_EVENT_NAME: "push",
        GITHUB_REF_NAME: "main",
        GITHUB_OUTPUT: ghOutput,
        GITHUB_STEP_SUMMARY: ghSummary
      }
    });
    const calls = (await readFile(callsLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    const auditCall = calls.find((c) => c[0] === "audit");
    assert.ok(auditCall, "expected audit invocation");
    assert.equal(auditCall[auditCall.indexOf("--baseline-tag") + 1], "proofrun-baseline");
    assert.ok(auditCall.includes("--publish-baseline"), "expected --publish-baseline on push to main");
    assert.ok(auditCall.includes("--check-keyboard"), "expected --check-keyboard when check-keyboard is true");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("GitHub Composite Action shell step supports mode=monitor with SLA ledger outputs", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  const runScript = extractActionRunScript(actionYaml);
  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-monitor-test-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });

    const callsLog = join(workDir, "calls.jsonl");
    const ghOutput = join(workDir, "github-output.txt");
    const ghSummary = join(workDir, "github-summary.md");
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");

    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(process.env.CALLS_LOG, JSON.stringify(argv) + "\\n");
const outDir = argv[argv.indexOf("--out") + 1];
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "monitor.json"), JSON.stringify({
  kind: "proofrun-monitor-ledger",
  target: "https://prod.example.com",
  sla: { totalRuns: 2, passRuns: 2, failRuns: 0, slaPercent: 100, latestVerdict: "PASS", transition: "STEADY_PASS" },
  latest: {
    healthScore: 96,
    grade: "A",
    verdict: "PASS",
    auditPath: join(outDir, "runs", "run-1", "audit.json"),
    scorecardPath: join(outDir, "runs", "run-1", "scorecard.html"),
    sarifPath: join(outDir, "runs", "run-1", "results.sarif"),
    receiptPath: join(outDir, "runs", "run-1", "signoff.json"),
    signoffHtmlPath: join(outDir, "runs", "run-1", "signoff.html")
  }
}));
writeFileSync(join(outDir, "monitor.html"), "<html>monitor</html>");
process.exit(0);
`,
      "utf8"
    );

    const outDir = join(repoDir, ".proofrun", "monitor");
    await run("bash", ["-c", runScript], {
      env: {
        ...process.env,
        CALLS_LOG: callsLog,
        GITHUB_ACTION_PATH: fakeActionDir,
        GITHUB_OUTPUT: ghOutput,
        GITHUB_STEP_SUMMARY: ghSummary,
        INPUT_MODE: "monitor",
        INPUT_AFTER_URL: "https://prod.example.com",
        INPUT_SITEMAP: "true",
        INPUT_MIN_SCORE: "90",
        INPUT_WEBHOOK_URL: "https://hooks.slack.com/services/T/B/X",
        INPUT_NOTIFY_ON: "change",
        INPUT_BRAND: "Soluni",
        INPUT_REPO: repoDir,
        INPUT_OUT: "",
        INPUT_LANG: "en",
        INPUT_STEP_SUMMARY: "true"
      }
    });

    const calls = (await readFile(callsLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    assert.equal(calls.length, 1);
    assert.equal(calls[0][0], "monitor");
    assert.equal(calls[0][1], "https://prod.example.com");
    assert.ok(calls[0].includes("--sitemap"));
    assert.equal(calls[0][calls[0].indexOf("--notify-on") + 1], "change");

    const outputs = await readFile(ghOutput, "utf8");
    assert.match(outputs, /^verdict=PASS$/m);
    assert.match(outputs, /^health-score=96$/m);
    assert.match(outputs, /^grade=A$/m);
    assert.match(outputs, /^sla-percent=100$/m);
    assert.match(outputs, new RegExp(`^monitor-path=.*monitor\\.json$`, "m"));
    assert.match(outputs, new RegExp(`^audit-path=.*runs/run-1/audit\\.json$`, "m"));
    assert.match(outputs, new RegExp(`^scorecard-path=.*runs/run-1/scorecard\\.html$`, "m"));
    assert.match(outputs, new RegExp(`^sarif-path=.*runs/run-1/results\\.sarif$`, "m"));
    assert.match(outputs, new RegExp(`^receipt-path=.*runs/run-1/signoff\\.json$`, "m"));
    assert.match(outputs, new RegExp(`^signoff-cert-path=.*runs/run-1/signoff\\.html$`, "m"));
    assert.match(outputs, new RegExp(`^report-path=${resolve(outDir, "monitor.html").replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"));

    const summaryMd = await readFile(ghSummary, "utf8");
    assert.match(summaryMd, /ProofRun Monitor/);
    assert.match(summaryMd, /100%/);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("CLI `proofrun pr` and `proofrun fix-prompt` support proofrun-link-audit (links.json) and proofrun-url-check (evidence.json) with default fallback", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-pr-links-"));
  try {
    const linksDir = join(dir, ".proofrun", "links");
    await mkdir(linksDir, { recursive: true });
    await writeFile(join(linksDir, "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://agency.example.com/",
      branding: { brand: "Soluni", client: "Acme" },
      verdict: "FAIL",
      healthScore: 70,
      grade: "C",
      pagesCrawled: 3,
      linksChecked: 12,
      brokenCount: 1,
      brokenLinks: [
        { url: "https://agency.example.com/404", kind: "link", status: 404, isExternal: false, foundOn: ["https://agency.example.com/"] }
      ]
    }, null, 2), "utf8");

    const prLinks = await run(process.execPath, ["bin/proofrun.mjs", "pr", "--repo", dir, "--lang", "en"]);
    assert.match(prLinks.stdout, /<!-- proofrun-pr-comment -->/);
    assert.match(prLinks.stdout, /Soluni Link Audit/);
    assert.match(prLinks.stdout, /70\/100 \(Grade C\)/);
    assert.match(prLinks.stdout, /https:\/\/agency\.example\.com\/404/);

    const fpLinks = await run(process.execPath, ["bin/proofrun.mjs", "fix-prompt", "--repo", dir, "--lang", "en"]);
    assert.match(fpLinks.stdout, /https:\/\/agency\.example\.com\/404/);

    const evPath = join(dir, "evidence.json");
    await writeFile(evPath, JSON.stringify({
      kind: "proofrun-url-check",
      url: "https://vibe.example.com/pay",
      status: "FAILED",
      steps: [
        { id: "01-desktop", status: "FAILED", leakedSecretCount: 1, leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]" }] }
      ]
    }, null, 2), "utf8");
    const prCheck = await run(process.execPath, ["bin/proofrun.mjs", "pr", evPath, "--lang", "en"]);
    assert.match(prCheck.stdout, /<!-- proofrun-pr-comment -->/);
    assert.match(prCheck.stdout, /ProofRun URL Check — https:\/\/vibe\.example\.com\/pay/);
    assert.match(prCheck.stdout, /leaked-secret/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI badge, card, sarif, and issue fall back to .proofrun/links/links.json and .proofrun/evidence.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-fallbacks-"));
  try {
    const linksDir = join(dir, ".proofrun", "links");
    await mkdir(linksDir, { recursive: true });
    await writeFile(join(linksDir, "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://agency.example.com/",
      branding: { brand: "Soluni", client: "Acme" },
      verdict: "FAIL",
      healthScore: 70,
      grade: "C",
      pagesCrawled: 2,
      linksChecked: 8,
      brokenCount: 1,
      brokenLinks: [
        { url: "https://agency.example.com/404", kind: "link", status: 404, isExternal: false, foundOn: ["https://agency.example.com/"] }
      ]
    }, null, 2), "utf8");

    const [badgeRes, cardRes, sarifRes, issueRes] = await Promise.all([
      run(process.execPath, ["bin/proofrun.mjs", "badge", "--repo", dir]),
      run(process.execPath, ["bin/proofrun.mjs", "card", "--repo", dir, "--lang", "en"]),
      run(process.execPath, ["bin/proofrun.mjs", "sarif", "--repo", dir, "--json"]),
      run(process.execPath, ["bin/proofrun.mjs", "issue", "--repo", dir, "--dry-run", "--json"])
    ]);
    assert.match(badgeRes.stdout, /70\/100 C/);
    assert.match(cardRes.stdout, /Soluni/);
    assert.equal(JSON.parse(sarifRes.stdout).runs[0].results[0].ruleId, "proofrun/broken-link");
    assert.equal(JSON.parse(issueRes.stdout).verdict, "FAIL");

    await rm(linksDir, { recursive: true, force: true });
    await writeFile(join(dir, ".proofrun", "evidence.json"), JSON.stringify({
      kind: "proofrun-url-check",
      url: "https://vibe.example.com/",
      status: "PASSED",
      steps: [{ id: "01-desktop", status: "PASSED", overflowPx: 0, brokenImages: 0 }]
    }, null, 2), "utf8");
    const badgeEv = await run(process.execPath, ["bin/proofrun.mjs", "badge", "--repo", dir]);
    assert.match(badgeEv.stdout, /100\/100 A/);

    await rm(join(dir, ".proofrun", "evidence.json"), { force: true });
    const batchDir = join(dir, ".proofrun", "batch");
    await mkdir(batchDir, { recursive: true });
    await writeFile(join(batchDir, "portfolio.json"), JSON.stringify({
      kind: "proofrun-portfolio-rollup",
      branding: { brand: "Soluni" },
      verdict: "FAIL",
      averageScore: 76,
      overallGrade: "C",
      projects: [{ client: "BatchClient", verdict: "FAIL", healthScore: 76, grade: "C", auditPath: "a.json", issues: ["Header overflow"] }]
    }, null, 2), "utf8");
    const [batchBadge, batchCard, batchSarif] = await Promise.all([
      run(process.execPath, ["bin/proofrun.mjs", "badge", "--repo", dir]),
      run(process.execPath, ["bin/proofrun.mjs", "card", "--repo", dir, "--lang", "en"]),
      run(process.execPath, ["bin/proofrun.mjs", "sarif", "--repo", dir, "--json"])
    ]);
    assert.match(batchBadge.stdout, /76\/100 C/);
    assert.match(batchCard.stdout, /Soluni/);
    assert.equal(JSON.parse(batchSarif.stdout).version, "2.1.0");

    await rm(batchDir, { recursive: true, force: true });
    const shipAuditDir = join(dir, ".proofrun", "ship", "audit");
    await mkdir(shipAuditDir, { recursive: true });
    await writeFile(join(shipAuditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://ship.example.com",
      branding: { brand: "Soluni" },
      verdict: "FAIL",
      healthScore: 81,
      grade: "B",
      routes: [{
        route: "/",
        verdict: "FAIL",
        afterUrl: "https://ship.example.com/",
        surfaces: [{ id: "mobile", ok: false, issues: ["Mobile overflow +16px"] }]
      }]
    }, null, 2), "utf8");
    const [shipBadge, shipCard, shipSarif] = await Promise.all([
      run(process.execPath, ["bin/proofrun.mjs", "badge", "--repo", dir]),
      run(process.execPath, ["bin/proofrun.mjs", "card", "--repo", dir, "--lang", "en"]),
      run(process.execPath, ["bin/proofrun.mjs", "sarif", "--repo", dir, "--json"])
    ]);
    assert.match(shipBadge.stdout, /81\/100 B/);
    assert.match(shipCard.stdout, /Soluni/);
    assert.equal(JSON.parse(shipSarif.stdout).version, "2.1.0");

    const shipJsonPath = join(dir, ".proofrun", "ship", "ship.json");
    await writeFile(shipJsonPath, JSON.stringify({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.example.com/",
      branding: { brand: "Soluni", client: "Acme" },
      verdict: "FAIL",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 68,
      grade: "D",
      pillars: [
        { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt Disallow: /" },
        { id: "links", labelEn: "Broken Links", ok: true, summaryEn: "0 broken" }
      ]
    }, null, 2), "utf8");
    const shipPr = await run(process.execPath, ["bin/proofrun.mjs", "pr", shipJsonPath, "--repo", dir]);
    assert.match(shipPr.stdout, /<!-- proofrun-pr-comment -->/);
    assert.match(shipPr.stdout, /Ship Gate/);
    assert.match(shipPr.stdout, /68\/100/);
    assert.match(shipPr.stdout, /Launch Readiness/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI explain and report resolve --repo .proofrun/evidence.json and config lang when positional file is omitted", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-explain-report-"));
  const outDir = join(dir, "out");
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({ lang: "en" }), "utf8");
    await mkdir(join(dir, ".proofrun"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "evidence.json"), JSON.stringify({
      schemaVersion: "0.2",
      kind: "proofrun-url-check",
      name: "Check · app.local",
      url: "https://app.local/",
      status: "FAILED",
      steps: [{ id: "01-desktop", status: "FAILED", overflowPx: 24, brokenImages: 0, error: "Horizontal overflow (24px)" }]
    }, null, 2), "utf8");

    await assert.rejects(
      () => run(process.execPath, ["bin/proofrun.mjs", "explain", "--repo", dir, "--json"]),
      (err) => {
        assert.equal(err.code, 3);
        const parsed = JSON.parse(err.stdout);
        assert.equal(parsed.verdict, "FAIL");
        assert.ok(Array.isArray(parsed.explanations) && parsed.explanations.length >= 1);
        return true;
      }
    );

    await assert.rejects(
      () => run(process.execPath, ["bin/proofrun.mjs", "report", "--repo", dir, "--out", outDir]),
      (err) => {
        assert.equal(err.code, 3);
        assert.match(err.stdout, /ProofRun report FAIL:/);
        return true;
      }
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI verify-receipt resolves default --repo signoff receipt when file argument is omitted", async () => {
  const { buildSignOffReceipt } = await import("../bin/receipt.mjs");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-verify-receipt-"));
  try {
    const shipDir = join(dir, ".proofrun", "ship");
    await mkdir(shipDir, { recursive: true });
    const receipt = buildSignOffReceipt({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.example.com/",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      branding: { brand: "Soluni" }
    });
    await writeFile(join(shipDir, "signoff.json"), JSON.stringify(receipt, null, 2), "utf8");

    const res = await run(process.execPath, ["bin/proofrun.mjs", "verify-receipt", "--repo", dir, "--json"]);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.ok, true);
    assert.match(parsed.receiptPath, /\.proofrun\/ship\/signoff\.json$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI portfolio auto-discovers .proofrun manifests when no paths are passed", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-portfolio-auto-"));
  try {
    await mkdir(join(dir, ".proofrun", "audit"), { recursive: true });
    await mkdir(join(dir, ".proofrun", "links"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://site-a.local",
      verdict: "PASS",
      healthScore: 95,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }), "utf8");
    await writeFile(join(dir, ".proofrun", "links", "links.json"), JSON.stringify({
      kind: "proofrun-link-audit",
      entryUrl: "https://site-b.local/",
      verdict: "FAIL",
      healthScore: 70,
      grade: "C",
      brokenCount: 1,
      brokenLinks: [{ url: "https://site-b.local/404", status: 404, kind: "link", isExternal: false }]
    }), "utf8");

    await assert.rejects(
      () => run(process.execPath, ["bin/proofrun.mjs", "portfolio", "--repo", dir, "--brand", "Soluni", "--json"]),
      (err) => {
        assert.equal(err.code, 3);
        const parsed = JSON.parse(err.stdout);
        assert.equal(parsed.brand, "Soluni");
        assert.equal(parsed.projectCount, 2);
        return true;
      }
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI launch-readiness checks robots.txt and llms.txt with exit 3 on Disallow: / and config url fallback", async () => {
  const { createServer } = await import("node:http");
  let disallowAll = true;
  const srv = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(disallowAll
        ? "User-agent: *\nDisallow: /\n"
        : "User-agent: *\nAllow: /\nSitemap: https://app.local/sitemap.xml\n");
      return;
    }
    if (req.url === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("# Launch App\n> Production summary for AI agents and search crawlers.\n");
      return;
    }
    res.writeHead(404);
    res.end("Not found");
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-lr-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: `http://127.0.0.1:${port}/`
    }), "utf8");

    await assert.rejects(
      () => run(process.execPath, ["bin/proofrun.mjs", "launch-readiness", "--repo", dir, "--strict", "--json"]),
      (err) => {
        assert.equal(err.code, 3);
        const parsed = JSON.parse(err.stdout);
        assert.equal(parsed.inspected, true);
        assert.equal(parsed.blocksAllCrawlers, true);
        assert.equal(parsed.hasLlmsTxt, true);
        return true;
      }
    );

    disallowAll = false;
    const passRes = await run(process.execPath, ["bin/proofrun.mjs", "launch-readiness", `http://127.0.0.1:${port}/`, "--strict", "--lang", "en"]);
    assert.match(passRes.stdout, /PASS/);
    assert.match(passRes.stdout, /robots\.txt/i);
    assert.match(passRes.stdout, /llms\.txt/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
    await new Promise((resolve) => srv.close(resolve));
  }
});

test("CLI badge, card, and fix-prompt prefer .proofrun/ship/ship.json over .proofrun/ship/audit/audit.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-ship-fallback-"));
  try {
    await mkdir(join(dir, ".proofrun", "ship", "audit"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "ship", "audit", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://ship.example.com",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }, null, 2), "utf8");
    await writeFile(join(dir, ".proofrun", "ship", "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.example.com/",
      verdict: "FAIL",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 72,
      grade: "C",
      totalIssues: 1,
      pillars: [
        { id: "links", labelEn: "Broken Links", status: "FAIL", issueCount: 1, detailEn: "1 broken link" }
      ]
    }, null, 2), "utf8");

    const [badgeRes, fixRes] = await Promise.all([
      run(process.execPath, ["bin/proofrun.mjs", "badge", "--repo", dir]),
      run(process.execPath, ["bin/proofrun.mjs", "fix-prompt", "--repo", dir, "--lang", "en", "--json"])
    ]);
    assert.match(badgeRes.stdout, /DO NOT SHIP · 72\/100 C/);
    const fixParsed = JSON.parse(fixRes.stdout);
    assert.equal(fixParsed.verdict, "FAIL");
    assert.match(fixParsed.prompt, /1 broken link/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI explain and report fall back to .proofrun/check/evidence.json and .proofrun/ship/ship.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-exp-rep-"));
  try {
    await mkdir(join(dir, ".proofrun", "ship"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "ship", "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      targetUrl: "https://ship.example.com/",
      verdict: "FAIL",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 70,
      grade: "C",
      pillars: [
        { id: "security", labelEn: "Security", status: "FAIL", issueCount: 1, detailEn: "1 leaked secret" }
      ]
    }, null, 2), "utf8");

    await assert.rejects(
      () => run(process.execPath, ["bin/proofrun.mjs", "explain", "--repo", dir, "--lang", "en", "--json"]),
      (err) => {
        assert.equal(err.code, 3);
        const parsed = JSON.parse(err.stdout);
        assert.equal(parsed.verdict, "FAIL");
        assert.equal(parsed.explanations[0].id, "ship-pillar-security");
        return true;
      }
    );

    await mkdir(join(dir, ".proofrun", "check"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "check", "evidence.json"), JSON.stringify({
      kind: "proofrun-url-check",
      url: "https://check.example.com/",
      status: "PASSED",
      steps: [{ id: "01-desktop", status: "PASSED", overflowPx: 0, brokenImages: 0 }]
    }, null, 2), "utf8");

    const repRes = await run(process.execPath, ["bin/proofrun.mjs", "report", "--repo", dir, "--lang", "en"]);
    assert.match(repRes.stdout, /ProofRun report PASS/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI badge, card, sarif, and issue resolve relative positional manifest paths against --repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-repo-rel-"));
  try {
    await mkdir(join(dir, "custom"), { recursive: true });
    await writeFile(join(dir, "custom", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://rel.example.com",
      verdict: "PASS",
      healthScore: 98,
      grade: "A",
      routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
    }, null, 2), "utf8");

    const badgeOut = await run(process.execPath, ["bin/proofrun.mjs", "badge", "custom/audit.json", "--repo", dir]);
    assert.match(badgeOut.stdout, /98\/100/);

    const cardRes = await run(process.execPath, ["bin/proofrun.mjs", "card", "custom/audit.json", "--repo", dir, "--out", join(dir, "custom", "card.svg")]);
    assert.match(cardRes.stdout, /98\/100 A/);

    const sarifRes = await run(process.execPath, ["bin/proofrun.mjs", "sarif", "custom/audit.json", "--repo", dir, "--json"]);
    const sarifJson = JSON.parse(sarifRes.stdout);
    assert.equal(sarifJson.version, "2.1.0");

    const issueRes = await run(process.execPath, ["bin/proofrun.mjs", "issue", "custom/audit.json", "--repo", dir, "--dry-run", "--json"]);
    const issueJson = JSON.parse(issueRes.stdout);
    assert.equal(issueJson.dryRun, true);

    const prRes = await run(process.execPath, ["bin/proofrun.mjs", "pr", "custom/audit.json", "--repo", dir, "--lang", "en"]);
    assert.match(prRes.stdout, /98\/100/);

    const fpRes = await run(process.execPath, ["bin/proofrun.mjs", "fix-prompt", "custom/audit.json", "--repo", dir, "--lang", "en", "--json"]);
    const fpJson = JSON.parse(fpRes.stdout);
    assert.equal(fpJson.verdict, "PASS");

    const { buildSignOffReceipt } = await import("../bin/ui.mjs");
    const receipt = buildSignOffReceipt({
      kind: "proofrun-site-audit",
      afterOrigin: "https://rel.example.com",
      verdict: "PASS",
      healthScore: 98,
      grade: "A",
      routes: []
    });
    await writeFile(join(dir, "custom", "signoff.json"), JSON.stringify(receipt, null, 2), "utf8");
    const vrRes = await run(process.execPath, ["bin/proofrun.mjs", "verify-receipt", "custom/signoff.json", "--repo", dir, "--json"]);
    const vrJson = JSON.parse(vrRes.stdout);
    assert.equal(vrJson.ok, true);

    await run(process.execPath, ["bin/proofrun.mjs", "badge", "custom/audit.json", "--repo", dir, "--out", "custom/badge.svg"]);
    const badgeSvg = await readFile(join(dir, "custom", "badge.svg"), "utf8");
    assert.match(badgeSvg, /98\/100/);

    await writeFile(join(dir, "custom", "proofrun.config.json"), JSON.stringify({
      url: "http://127.0.0.1:4321/"
    }), "utf8");
    const lrRes = await run(process.execPath, ["bin/proofrun.mjs", "launch-readiness", "--repo", dir, "--config", "custom/proofrun.config.json", "--json"]);
    const lrJson = JSON.parse(lrRes.stdout);
    assert.equal(lrJson.origin, "http://127.0.0.1:4321");

    await writeFile(join(dir, "custom", "flow.json"), JSON.stringify({
      name: "Rel Flow",
      startUrl: "https://rel.example.com",
      steps: [{ action: "audit-checkpoint", label: "Check" }]
    }), "utf8");
    await run(process.execPath, ["bin/proofrun.mjs", "flow", "custom/flow.json", "--repo", dir, "--export-only", "--export-playwright", "custom/flow.spec.ts"]);
    const specCode = await readFile(join(dir, "custom", "flow.spec.ts"), "utf8");
    assert.match(specCode, /Rel Flow/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("GitHub Composite Action shell step forwards mask selectors for mode=ship and mode=batch", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  const runScript = extractActionRunScript(actionYaml);
  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-mask-test-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });

    const callsLog = join(workDir, "calls.jsonl");
    const ghOutput = join(workDir, "github-output.txt");
    const ghSummary = join(workDir, "github-summary.md");
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");

    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(process.env.CALLS_LOG, JSON.stringify(argv) + "\\n");
const outDir = argv[argv.indexOf("--out") + 1];
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "ship.json"), JSON.stringify({
  kind: "proofrun-ship-check",
  verdict: "PASS",
  shipDecision: "SHIP",
  healthScore: 100,
  grade: "A",
  pillarsPassed: 5,
  pillarsFailed: 0
}));
writeFileSync(join(outDir, "ship.html"), "<html></html>");
`,
      "utf8"
    );

    await run("bash", ["-c", runScript], {
      cwd: repoDir,
      env: {
        ...process.env,
        CALLS_LOG: callsLog,
        GITHUB_ACTION_PATH: fakeActionDir,
        INPUT_MODE: "ship",
        INPUT_AFTER_URL: "https://example.com",
        INPUT_MASK: ".live-clock\n#cookie-banner",
        GITHUB_OUTPUT: ghOutput,
        GITHUB_STEP_SUMMARY: ghSummary
      }
    });

    const calls = (await readFile(callsLog, "utf8")).trim().split("\n").map((line) => JSON.parse(line));
    const shipCall = calls.find((c) => c[0] === "ship");
    assert.ok(shipCall, "expected ship invocation");
    const masks = [];
    for (let i = 0; i < shipCall.length; i += 1) {
      if (shipCall[i] === "--mask" && shipCall[i + 1]) masks.push(shipCall[i + 1]);
    }
    assert.deepEqual(masks, [".live-clock", "#cookie-banner"]);
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("CLI `proofrun baseline` honors baselineCfg.storageState without ReferenceError", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-baseline-cfg-"));
  try {
    await writeFile(join(dir, "proofrun.config.json"), JSON.stringify({
      url: "http://127.0.0.1:9",
      storageState: "missing-auth.json"
    }), "utf8");
    let stderr = "";
    try {
      await run(process.execPath, ["bin/proofrun.mjs", "baseline", "--repo", dir, "--no-mobile"]);
    } catch (err) {
      stderr = String(err.stderr || err.message || "");
    }
    assert.doesNotMatch(stderr, /cfg is not defined/);
    assert.match(stderr, /missing-auth\.json|storageState/i);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI init --ci-path, record --out, and status --evidence resolve relative paths against --repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-rel-cli-"));
  try {
    await run(process.execPath, ["bin/proofrun.mjs", "init", "--repo", dir, "--url", "https://rel.local", "--ci", "--ci-path", "custom/proofrun.yml"]);
    const yml = await readFile(join(dir, "custom", "proofrun.yml"), "utf8");
    assert.match(yml, /solve-for-x-labs\/proofrun/);

    await run("git", ["-C", dir, "init"]);
    await run("git", ["-C", dir, "config", "user.name", "Test"]);
    await run("git", ["-C", dir, "config", "user.email", "test@example.com"]);
    await writeFile(join(dir, ".gitignore"), "rel-out/\n");
    await run("git", ["-C", dir, "add", ".gitignore", "proofrun.config.json", "custom/proofrun.yml"]);
    await run("git", ["-C", dir, "commit", "-m", "init"]);

    await run(process.execPath, [
      "bin/proofrun.mjs",
      "record",
      "--repo",
      dir,
      "--out",
      "rel-out",
      "--",
      process.execPath,
      "-e",
      "console.log('recorded')"
    ]);
    const stRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "status",
      "--repo",
      dir,
      "--evidence",
      "rel-out/evidence.json",
      "--json"
    ]);
    const st = JSON.parse(stRes.stdout);
    assert.equal(st.evidencePath, join(dir, "rel-out", "evidence.json"));
    assert.equal(st.status, "FRESH");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI verify and gate resolve relative evidence paths against --repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-rel-verify-gate-"));
  try {
    await run("git", ["-C", dir, "init"]);
    await run("git", ["-C", dir, "config", "user.name", "Test"]);
    await run("git", ["-C", dir, "config", "user.email", "test@example.com"]);
    await writeFile(join(dir, ".gitignore"), "rel-out/\n");
    await run("git", ["-C", dir, "add", ".gitignore"]);
    await run("git", ["-C", dir, "commit", "-m", "init"]);

    await run(process.execPath, [
      "bin/proofrun.mjs",
      "record",
      "--repo",
      dir,
      "--out",
      "rel-out",
      "--",
      process.execPath,
      "-e",
      "console.log('ok')"
    ]);

    const verifyRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "verify",
      "rel-out/evidence.json",
      "--repo",
      dir
    ]);
    assert.match(verifyRes.stdout, /ProofRun evidence FRESH/);

    const gateRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "gate",
      "rel-out/evidence.json",
      "--repo",
      dir,
      "--allow-missing-media",
      "--no-fresh"
    ]);
    assert.match(gateRes.stdout, /ProofRun gate ALLOW/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI pixel-check, pixel-diff, assess, and merge resolve relative paths against --repo", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-repo-extra-"));
  try {
    const { encodePngRgba } = await import("../bin/png-pixel.mjs");
    const rgba = new Uint8Array(8 * 8 * 4);
    for (let y = 0; y < 8; y += 1) {
      for (let x = 0; x < 8; x += 1) {
        const i = (y * 8 + x) * 4;
        rgba[i] = (x + y) % 2 === 0 ? 255 : 20;
        rgba[i + 1] = 80;
        rgba[i + 2] = 160;
        rgba[i + 3] = 255;
      }
    }
    const png = encodePngRgba(8, 8, rgba);
    await mkdir(join(dir, "shots"), { recursive: true });
    await writeFile(join(dir, "shots", "a.png"), png);
    await writeFile(join(dir, "shots", "b.png"), png);
    await writeFile(join(dir, "shots", "evidence.json"), JSON.stringify({
      name: "demo",
      status: "PASSED",
      steps: [{ id: "home", capture: "verified-real", screenshot: "a.png", status: "PASSED" }]
    }));

    const checkRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "pixel-check",
      "--repo",
      dir,
      "shots/a.png",
      "--json"
    ]);
    assert.equal(JSON.parse(checkRes.stdout).width, 8);

    const diffRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "pixel-diff",
      "--repo",
      dir,
      "shots/a.png",
      "shots/b.png",
      "--json"
    ]);
    assert.equal(JSON.parse(diffRes.stdout).diffPixels, 0);

    const assessRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "assess",
      "--repo",
      dir,
      "shots/evidence.json",
      "--out",
      "out-assess"
    ]);
    assert.match(assessRes.stdout, /ProofRun readiness APPROVABLE/);
    const readiness = JSON.parse(await readFile(join(dir, "out-assess", "readiness.json"), "utf8"));
    assert.equal(readiness.approval, "APPROVABLE");

    const mergeRes = await run(process.execPath, [
      "bin/proofrun.mjs",
      "merge",
      "--repo",
      dir,
      "shots/evidence.json",
      "--out",
      "out-merge"
    ]);
    assert.match(mergeRes.stdout, /ProofRun merge READY/);
    const merged = JSON.parse(await readFile(join(dir, "out-merge", "evidence-bundle.json"), "utf8"));
    assert.equal(merged.surfaces.length, 1);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI init --strict persists strictSecurityProbes in proofrun.config.json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-cli-strict-"));
  try {
    await run(process.execPath, [
      "bin/proofrun.mjs",
      "init",
      "--repo",
      dir,
      "--url",
      "http://127.0.0.1:3000",
      "--strict"
    ]);
    const cfg = JSON.parse(await readFile(join(dir, "proofrun.config.json"), "utf8"));
    assert.equal(cfg.strictSecurityProbes, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("GitHub Composite Action and generateCiWorkflowYaml support strict-security-probes", async () => {
  const actionYaml = await readFile("action.yml", "utf8");
  assert.match(actionYaml, /^\s+strict-security-probes:/m);
  const runScript = extractActionRunScript(actionYaml);

  const { generateCiWorkflowYaml } = await import("../bin/config.mjs");
  const workflowYaml = generateCiWorkflowYaml({ url: "https://example.com", strictSecurityProbes: true });
  assert.match(workflowYaml, /strict-security-probes:\s*'true'/);

  const workDir = await mkdtemp(join(tmpdir(), "proofrun-action-strict-"));
  try {
    const fakeActionDir = join(workDir, "action");
    const fakeBinDir = join(fakeActionDir, "bin");
    const repoDir = join(workDir, "repo");
    await mkdir(fakeBinDir, { recursive: true });
    await mkdir(repoDir, { recursive: true });

    const callsLog = join(workDir, "calls.jsonl");
    const ghOutput = join(workDir, "github-output.txt");
    const ghSummary = join(workDir, "github-summary.md");
    await writeFile(ghOutput, "", "utf8");
    await writeFile(ghSummary, "", "utf8");
    await writeFile(
      join(fakeBinDir, "proofrun.mjs"),
      `import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const argv = process.argv.slice(2);
appendFileSync(process.env.CALLS_LOG, JSON.stringify(argv) + "\\n");
const outDir = argv[argv.indexOf("--out") + 1];
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "ship.json"), JSON.stringify({ kind: "proofrun-ship-check", verdict: "PASS", shipDecision: "SHIP", healthScore: 100, grade: "A", pillarsPassed: 5, pillarsFailed: 0 }));
writeFileSync(join(outDir, "ship.html"), "<html></html>");
`,
      "utf8"
    );

    await run("bash", ["-c", runScript], {
      cwd: repoDir,
      env: {
        ...process.env,
        CALLS_LOG: callsLog,
        GITHUB_ACTION_PATH: fakeActionDir,
        INPUT_MODE: "ship",
        INPUT_AFTER_URL: "https://example.com",
        INPUT_STRICT_SECURITY_PROBES: "true",
        INPUT_POST_COMMENT: "false",
        GITHUB_OUTPUT: ghOutput,
        GITHUB_STEP_SUMMARY: ghSummary
      }
    });

    const recorded = (await readFile(callsLog, "utf8")).trim().split("\n").map((l) => JSON.parse(l));
    assert.ok(recorded[0].includes("--strict"), "expected --strict flag when strict-security-probes is true");
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
});

test("CLI monitor, audit, and baseline do not misparse --throttle or --storage-state values as positional URLs", async (t) => {
  const { findSystemBrowser } = await import("../bin/cdp.mjs");
  if (!(await findSystemBrowser())) {
    t.skip("No system Chrome/Edge found for live CLI valueFlags test");
    return;
  }

  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    const urlPath = (req.url || "/").split("?")[0];
    if (urlPath === "/robots.txt" || urlPath === "/llms.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nAllow: /\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html lang='en'><head><title>Flags Parity</title></head><body style='margin:0;background:#fff;color:#111'><main style='padding:40px;background:#ecfdf5;min-height:360px'><h1>Flags Parity</h1></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const targetUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-value-flags-"));

  try {
    const authPath = join(repoDir, "auth.json");
    await writeFile(authPath, JSON.stringify({ cookies: [], origins: [] }), "utf8");

    await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "audit",
      "--throttle",
      "fast-3g",
      "--storage-state",
      "auth.json",
      "--no-mobile",
      "--repo",
      repoDir,
      "--out",
      join(repoDir, "audit-out"),
      targetUrl
    ]);
    const auditManifest = JSON.parse(await readFile(join(repoDir, "audit-out", "audit.json"), "utf8"));
    assert.equal(auditManifest.verdict, "PASS");

    const monitorOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "monitor",
      "--throttle",
      "fast-3g",
      "--no-mobile",
      "--repo",
      repoDir,
      "--out",
      join(repoDir, "monitor-out"),
      "--json",
      targetUrl
    ]);
    const monitorReport = JSON.parse(monitorOut.stdout);
    assert.equal(monitorReport.verdict, "PASS");

    await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "compare",
      "--throttle",
      "fast-3g",
      "--storage-state",
      "auth.json",
      "--no-mobile",
      "--repo",
      repoDir,
      "--out",
      join(repoDir, "compare-out"),
      targetUrl,
      targetUrl
    ]);
    const compareRaw = await readFile(join(repoDir, "compare-out", "compare.json"), "utf8");
    assert.match(compareRaw, /127\.0\.0\.1/);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI launch-readiness inherits strictSecurityProbes from proofrun.config.json", async () => {
  const { createServer } = await import("node:http");
  const server = createServer((req, res) => {
    if (req.url === "/robots.txt") {
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end("User-agent: *\nDisallow: /\n");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/plain" });
    res.end("# App\n");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-lr-strict-"));
  try {
    await writeFile(join(repoDir, "proofrun.config.json"), JSON.stringify({
      url: `http://127.0.0.1:${port}/`,
      strictSecurityProbes: true
    }), "utf8");
    let exitCode = 0;
    let stdout = "";
    try {
      const res = await run(process.execPath, [
        resolve("bin/proofrun.mjs"),
        "launch-readiness",
        "--repo",
        repoDir,
        "--json"
      ]);
      stdout = res.stdout;
    } catch (err) {
      exitCode = err.code;
      stdout = err.stdout || "";
    }
    assert.equal(exitCode, 3);
    const parsed = JSON.parse(stdout);
    assert.equal(parsed.inspected, true);
    assert.equal(parsed.blocksAllCrawlers, true);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI baseline does not misparse --viewports or --storage-state values as positional URLs", async (t) => {
  const { findSystemBrowser } = await import("../bin/cdp.mjs");
  if (!(await findSystemBrowser())) {
    t.skip("No system Chrome/Edge found for live CLI baseline valueFlags test");
    return;
  }

  const { createServer } = await import("node:http");
  const server = createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html lang='en'><head><title>Baseline Flags</title></head><body style='margin:0;background:#fff;color:#111'><main style='padding:40px;background:#ecfdf5;min-height:360px'><h1>Baseline Flags</h1></main></body></html>");
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address();
  const targetUrl = `http://127.0.0.1:${port}/`;
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-baseline-flags-"));

  try {
    await writeFile(join(repoDir, "auth.json"), JSON.stringify({ cookies: [], origins: [] }), "utf8");
    await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "baseline",
      "--viewports",
      "desktop:1280x800,tablet:768x1024",
      "--storage-state",
      "auth.json",
      "--repo",
      repoDir,
      "--out",
      join(repoDir, "baseline-out"),
      targetUrl
    ]);
    const saved = JSON.parse(await readFile(join(repoDir, "baseline-out", "baseline.json"), "utf8"));
    assert.equal(saved.url, targetUrl);
    assert.deepEqual(saved.surfaces.map((s) => s.id), ["desktop", "tablet"]);
  } finally {
    await new Promise((r) => server.close(r));
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI fix-prompt, explain, pr, and report resolve positional manifest after boolean flags", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-bool-positional-"));
  const customDir = join(repoDir, "custom");
  await mkdir(customDir, { recursive: true });
  const comparePath = join(customDir, "compare.json");
  await writeFile(comparePath, JSON.stringify({
    kind: "proofrun-visual-compare",
    verdict: "PASS",
    beforeUrl: "https://example.com",
    afterUrl: "https://example.com",
    surfaces: [{
      id: "desktop",
      labelKo: "데스크톱",
      labelEn: "Desktop",
      ok: true,
      diffPercent: 0,
      overflowPx: 0,
      issues: []
    }]
  }), "utf8");

  try {
    const fixOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "fix-prompt",
      "--repo",
      repoDir,
      "--json",
      "custom/compare.json"
    ]);
    assert.equal(JSON.parse(fixOut.stdout).verdict, "PASS");

    const explainOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "explain",
      "--repo",
      repoDir,
      "--json",
      "custom/compare.json"
    ]);
    assert.equal(JSON.parse(explainOut.stdout).verdict, "PASS");

    const prOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "pr",
      "--repo",
      repoDir,
      "--no-sticky",
      "custom/compare.json"
    ]);
    assert.match(prOut.stdout, /ProofRun/);

    const reportOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "report",
      "--repo",
      repoDir,
      "--out",
      "report-out",
      "--no-embed",
      "custom/compare.json"
    ]);
    assert.match(reportOut.stdout, /ProofRun report PASS/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI verify-receipt, pixel-check, and pixel-diff resolve positional args after boolean flags", async () => {
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const { buildSignOffReceipt } = await import("../bin/ui.mjs");
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-remaining-bool-"));
  const customDir = join(repoDir, "custom");
  await mkdir(customDir, { recursive: true });

  const signoffPath = join(customDir, "signoff.json");
  const receipt = buildSignOffReceipt({
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 98,
    grade: "A",
    afterOrigin: "https://example.com",
    routes: []
  });
  await writeFile(signoffPath, JSON.stringify(receipt, null, 2), "utf8");

  const imgA = join(customDir, "a.png");
  const imgB = join(customDir, "b.png");
  const raw = Buffer.alloc(16 * 16 * 4, 240);
  for (let i = 0; i < 16 * 4 * 4; i += 4) {
    raw[i] = 30; raw[i + 1] = 60; raw[i + 2] = 120; raw[i + 3] = 255;
  }
  const png = encodePngRgba(16, 16, raw);
  await writeFile(imgA, png);
  await writeFile(imgB, png);

  try {
    const receiptOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "verify-receipt",
      "--repo",
      repoDir,
      "--json",
      "custom/signoff.json"
    ]);
    assert.equal(JSON.parse(receiptOut.stdout).ok, true);

    const checkOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "pixel-check",
      "--repo",
      repoDir,
      "--json",
      "custom/a.png"
    ]);
    assert.equal(JSON.parse(checkOut.stdout).width, 16);

    const diffOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "pixel-diff",
      "--repo",
      repoDir,
      "--ignore-aa",
      "custom/a.png",
      "custom/b.png"
    ]);
    assert.match(diffOut.stdout, /ProofRun pixel-diff IDENTICAL/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("CLI verify and gate resolve positional evidence path after flags", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cli-verify-gate-"));
  const customDir = join(repoDir, "custom");
  await mkdir(customDir, { recursive: true });
  const evidencePath = join(customDir, "evidence.json");
  await writeFile(evidencePath, JSON.stringify({
    schemaVersion: "0.2",
    kind: "proofrun-url-check",
    verdict: "PASS",
    url: "https://example.com",
    steps: []
  }), "utf8");

  try {
    const verifyOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "verify",
      "--repo",
      repoDir,
      "custom/evidence.json"
    ]).catch((err) => err);
    assert.match(verifyOut.stdout, /ProofRun evidence/);

    const gateOut = await run(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "gate",
      "--repo",
      repoDir,
      "--no-fresh",
      "--allow-missing-media",
      "--max-network-failures",
      "0",
      "custom/evidence.json"
    ]).catch((err) => err);
    assert.match(gateOut.stdout, /ProofRun gate/);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
