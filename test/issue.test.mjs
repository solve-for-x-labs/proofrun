import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { buildIssuePayload, createIssueFromManifest } from "../bin/issue.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("buildIssuePayload compiles branded GitHub/Linear ticket with AI fix prompt", () => {
  const auditManifest = {
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 72,
    grade: "C",
    afterOrigin: "https://app.example.com",
    branding: { brand: "Soluni", client: "Acme" },
    routes: [
      {
        route: "/pricing",
        verdict: "FAIL",
        surfaces: [
          {
            id: "mobile",
            labelEn: "Mobile",
            ok: false,
            viewport: { width: 390, height: 844 },
            overflowPx: 24,
            issues: [{ kind: "overflow", titleEn: "Horizontal overflow (24px)" }]
          }
        ]
      }
    ]
  };

  const payload = buildIssuePayload(auditManifest, { target: "linear", lang: "en", tool: "cursor" });
  assert.equal(payload.target, "linear");
  assert.equal(payload.verdict, "FAIL");
  assert.equal(payload.healthScore, 72);
  assert.match(payload.title, /Soluni · Acme/);
  assert.match(payload.title, /72\/100 C/);
  assert.match(payload.body, /In Cursor/);
  assert.match(payload.body, /Horizontal overflow/);
});

test("createIssueFromManifest creates GitHub and Linear issues and supports dryRun", async () => {
  const manifest = {
    kind: "proofrun-monitor-ledger",
    target: "https://prod.example.com",
    branding: { brand: "Soluni" },
    sla: { totalRuns: 4, passRuns: 3, failRuns: 1, slaPercent: 75, latestVerdict: "FAIL", consecutiveFailures: 1 },
    latest: { checkedAt: "2026-12-25T09:00:00.000Z", verdict: "FAIL", healthScore: 65, grade: "D" },
    recentEntries: [{ checkedAt: "2026-12-25T09:00:00.000Z", verdict: "FAIL", healthScore: 65, grade: "D" }]
  };

  const dry = await createIssueFromManifest(manifest, { target: "github", dryRun: true, lang: "en" });
  assert.equal(dry.created, false);
  assert.equal(dry.dryRun, true);
  assert.match(dry.title, /65\/100 D/);

  const ghCalls = [];
  const ghRes = await createIssueFromManifest(manifest, {
    target: "github",
    lang: "en",
    labels: ["bug", "qa"],
    runGh: async (args) => {
      ghCalls.push(args);
      return { stdout: "https://github.com/solve-for-x-labs/proofrun/issues/999\n", stderr: "" };
    }
  });
  assert.equal(ghRes.created, true);
  assert.equal(ghRes.url, "https://github.com/solve-for-x-labs/proofrun/issues/999");
  assert.equal(ghCalls[0][0], "issue");
  assert.equal(ghCalls[0][1], "create");
  assert.ok(ghCalls[0].includes("--label"));

  const linearRequests = [];
  const linearRes = await createIssueFromManifest(manifest, {
    target: "linear",
    teamId: "TEAM-123",
    apiKey: "lin_api_test_secret",
    lang: "en",
    fetchImpl: async (url, init) => {
      linearRequests.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          data: {
            issueCreate: {
              success: true,
              issue: { id: "iss-1", identifier: "SOL-42", url: "https://linear.app/soluni/issue/SOL-42" }
            }
          }
        })
      };
    }
  });
  assert.equal(linearRes.created, true);
  assert.equal(linearRes.identifier, "SOL-42");
  assert.equal(linearRes.url, "https://linear.app/soluni/issue/SOL-42");
  assert.equal(linearRequests[0].url, "https://api.linear.app/graphql");
  assert.equal(linearRequests[0].headers.Authorization, "lin_api_test_secret");
  assert.equal(linearRequests[0].body.variables.input.teamId, "TEAM-123");

  await assert.rejects(
    () => createIssueFromManifest(manifest, { target: "linear", apiKey: "", teamId: "" }),
    /LINEAR_API_KEY/
  );
});

test("CLI `proofrun issue --dry-run --json` resolves default manifest and outputs ticket payload", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-issue-cli-"));
  try {
    const auditDir = join(dir, ".proofrun", "audit");
    await mkdir(auditDir, { recursive: true });
    await writeFile(join(auditDir, "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      verdict: "FAIL",
      healthScore: 80,
      grade: "B",
      afterOrigin: "https://cli.example.com",
      routes: [{ route: "/", surfaces: [{ id: "desktop", ok: false, issues: [{ kind: "low-contrast", titleEn: "Low contrast" }] }] }]
    }), "utf8");
    const cliRes = await exec("node", [CLI, "issue", "--repo", dir, "--target", "linear", "--lang", "en", "--dry-run", "--json"]);
    const parsed = JSON.parse(cliRes.stdout);
    assert.equal(parsed.created, false);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.target, "linear");
    assert.match(parsed.title, /80\/100 B/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildIssuePayload renders [MAJOR] for keyboard-trap and noindex-block defects", () => {
  const payload = buildIssuePayload({
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 80,
    grade: "B",
    afterOrigin: "https://agency.example.com",
    routes: [{
      route: "/",
      surfaces: [{
        id: "desktop",
        ok: false,
        issues: [
          { kind: "keyboard-trap", titleEn: "Keyboard trap on #modal-close" },
          { kind: "noindex-block", titleEn: "Robots noindex detected" }
        ]
      }]
    }]
  }, { target: "github", lang: "en" });
  assert.match(payload.body, /\*\*\[MAJOR\]\*\* `keyboard-trap`/);
  assert.match(payload.body, /\*\*\[MAJOR\]\*\* `noindex-block`/);
});

test("buildIssuePayload compiles actionable GitHub/Linear issue for proofrun-ship-check manifests", () => {
  const payload = buildIssuePayload({
    kind: "proofrun-ship-check",
    targetUrl: "https://launch.example.com/",
    branding: { brand: "Soluni", client: "Acme" },
    verdict: "FAIL",
    healthScore: 68,
    grade: "D",
    totalIssues: 2,
    pillars: [
      { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt blocks crawlers" }
    ],
    fixPrompt: {
      en: "Allow crawlers in robots.txt before launch."
    }
  }, { target: "github", lang: "en", tool: "cursor" });
  assert.equal(payload.verdict, "FAIL");
  assert.equal(payload.healthScore, 68);
  assert.match(payload.title, /Soluni · Acme.*68\/100 D/);
  assert.match(payload.body, /Allow crawlers in robots\.txt/);
});
