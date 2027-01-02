import test from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { installProofRunGuard, mergeClaudeGuardSettings } from "../bin/guard.mjs";
import { evaluateClaudeHook, isGatedBashCommand } from "../bin/hook.mjs";
import { computeFingerprint } from "../bin/record.mjs";
import { inspectEvidenceStatus } from "../bin/mcp.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

async function initTempGitRepo() {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-guard-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  await writeFile(join(dir, "app.js"), "export const ok = true;\n", "utf8");
  execFileSync("git", ["add", "app.js"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}

test("isGatedBashCommand also gates cloud deploy commands (vercel, wrangler, netlify, fly)", () => {
  assert.equal(isGatedBashCommand("npx vercel --prod"), true);
  assert.equal(isGatedBashCommand("wrangler deploy"), true);
  assert.equal(isGatedBashCommand("netlify deploy --prod"), true);
  assert.equal(isGatedBashCommand("flyctl deploy"), true);
  assert.equal(isGatedBashCommand("git diff"), false);
});

test("evaluateClaudeHook and inspectEvidenceStatus accept fresh passing ship.json and block on FAIL or post-ship edits", async () => {
  const repo = await initTempGitRepo();
  try {
    const shipDir = join(repo, ".proofrun", "ship");
    await mkdir(shipDir, { recursive: true });
    const fp = await computeFingerprint(repo);

    // 1) Failing DO_NOT_SHIP blocks Stop
    await writeFile(join(shipDir, "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      verdict: "FAIL",
      status: "FAILED",
      shipDecision: "DO_NOT_SHIP",
      healthScore: 62,
      fingerprint: fp
    }, null, 2), "utf8");
    const blockedFail = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(blockedFail.allow, false);
    assert.equal(blockedFail.status, "FAILED_EVIDENCE");
    assert.match(blockedFail.reason, /Proof, not vibes/);
    assert.match(blockedFail.reason, /DO_NOT_SHIP/);

    // 2) Fresh passing SHIP_READY allows Stop & git push & vercel --prod
    await writeFile(join(shipDir, "ship.json"), JSON.stringify({
      kind: "proofrun-ship-check",
      verdict: "PASS",
      status: "PASSED",
      shipDecision: "SHIP_READY",
      healthScore: 100,
      fingerprint: fp
    }, null, 2), "utf8");
    const allowedStop = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(allowedStop.allow, true);
    assert.equal(allowedStop.status, "ALLOW");
    assert.equal(allowedStop.proofKind, "proofrun-ship-check");

    const allowedDeploy = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "npx vercel --prod" }
    });
    assert.equal(allowedDeploy.allow, true);

    const statusFresh = await inspectEvidenceStatus({ repo });
    assert.equal(statusFresh.status, "FRESH");
    assert.equal(statusFresh.kind, "proofrun-ship-check");

    // 3) Edit source code after passing ship.json -> immediately STALE and blocks push!
    await writeFile(join(repo, "app.js"), "export const ok = false;\n", "utf8");
    const blockedStale = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin main" }
    });
    assert.equal(blockedStale.allow, false);
    assert.equal(blockedStale.status, "STALE_EVIDENCE");

    const statusStale = await inspectEvidenceStatus({ repo });
    assert.equal(statusStale.status, "STALE");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("installProofRunGuard merges Claude settings non-destructively, installs SKILL.md, and installs idempotent Git pre-push hook", async () => {
  const repo = await initTempGitRepo();
  try {
    // Seed existing custom Claude settings to ensure zero clobbering
    await mkdir(join(repo, ".claude"), { recursive: true });
    await writeFile(join(repo, ".claude", "settings.json"), JSON.stringify({
      customFlag: true,
      hooks: {
        Stop: [{ hooks: [{ type: "command", command: "echo keep-me" }] }]
      }
    }, null, 2), "utf8");

    // Dry run writes nothing
    const dry = await installProofRunGuard({ repo, git: true, dryRun: true });
    assert.equal(dry.dryRun, true);
    await assert.rejects(() => stat(join(repo, ".git", "hooks", "pre-push")));

    // Real install via CLI `proofrun guard --git --json`
    const { stdout } = await exec("node", [CLI, "guard", "--git", "--repo", repo, "--json"]);
    const res = JSON.parse(stdout);
    assert.equal(res.slogan, "Proof, not vibes.");
    assert.equal(res.layers.claude, true);
    assert.equal(res.layers.skills, true);
    assert.equal(res.layers.git, true);

    const claudeCfg = JSON.parse(await readFile(join(repo, ".claude", "settings.json"), "utf8"));
    assert.equal(claudeCfg.customFlag, true, "must preserve existing settings");
    assert.equal(claudeCfg.hooks.Stop.length, 2, "must append ProofRun Stop hook without removing existing hooks");
    assert.equal(claudeCfg.hooks.PreToolUse.length, 1);

    const skillAgents = await readFile(join(repo, ".agents", "skills", "proofrun", "SKILL.md"), "utf8");
    assert.match(skillAgents, /proofrun ship/);

    const prePush = await readFile(join(repo, ".git", "hooks", "pre-push"), "utf8");
    assert.match(prePush, /proofrun-guard/);
    assert.match(prePush, /Proof, not vibes/);

    // Second run is strictly idempotent
    const second = await installProofRunGuard({ repo, git: true });
    assert.ok(second.files.every((f) => f.action === "unchanged"), "second guard install must be idempotent");
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("mergeClaudeGuardSettings does not duplicate existing ProofRun hook entries", () => {
  const first = mergeClaudeGuardSettings({});
  assert.equal(first.changed, true);
  const second = mergeClaudeGuardSettings(first.settings);
  assert.equal(second.changed, false);
  assert.equal(second.settings.hooks.Stop.length, 1);
  assert.equal(second.settings.hooks.PreToolUse.length, 1);
});
