import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordCommand } from "../bin/record.mjs";
import { evaluateClaudeHook, formatClaudeHookResponse, isGatedBashCommand } from "../bin/hook.mjs";

function initTempRepo() {
  const dir = mkdtempSync(join(tmpdir(), "proofrun-hook-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  execFileSync("git", ["config", "user.name", "Test"], { cwd: dir });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: dir });
  writeFileSync(join(dir, "index.js"), "export const v = 1;\n");
  execFileSync("git", ["add", "index.js"], { cwd: dir });
  execFileSync("git", ["commit", "-q", "-m", "init"], { cwd: dir });
  return dir;
}

test("isGatedBashCommand matches push/PR/publish commands and ignores read-only commands", () => {
  assert.equal(isGatedBashCommand("git push origin main"), true);
  assert.equal(isGatedBashCommand("gh pr create --title test"), true);
  assert.equal(isGatedBashCommand("npm publish"), true);
  assert.equal(isGatedBashCommand("git status"), false);
  assert.equal(isGatedBashCommand("npm test"), false);
});

test("Stop hook blocks missing, failing, and stale evidence, and allows fresh passing evidence", async () => {
  const repo = initTempRepo();
  try {
    // 1. Missing evidence -> block
    const missing = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(missing.allow, false);
    assert.equal(missing.status, "MISSING_EVIDENCE");
    assert.equal(formatClaudeHookResponse("Stop", missing).decision, "block");

    // 2. Failing evidence -> block
    await recordCommand([process.execPath, "-e", "process.exit(1)"], { repo });
    const failed = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(failed.allow, false);
    assert.equal(failed.status, "FAILED_EVIDENCE");

    // 3. Fresh passing evidence -> allow
    await recordCommand([process.execPath, "-e", "process.exit(0)"], { repo });
    const fresh = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(fresh.allow, true);
    assert.equal(fresh.status, "ALLOW");
    assert.equal(formatClaudeHookResponse("Stop", fresh), null);

    // 4. Edit after verification -> stale -> block
    writeFileSync(join(repo, "index.js"), "export const v = 2;\n");
    const stale = await evaluateClaudeHook({ hook_event_name: "Stop", cwd: repo });
    assert.equal(stale.allow, false);
    assert.equal(stale.status, "STALE_EVIDENCE");

    // 5. stop_hook_active=true prevents infinite Stop loop
    const loopGuard = await evaluateClaudeHook({
      hook_event_name: "Stop",
      cwd: repo,
      stop_hook_active: true
    });
    assert.equal(loopGuard.allow, true);
    assert.equal(loopGuard.status, "LOOP_GUARD");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("PreToolUse hook denies git push when stale and skips non-gated Bash commands", async () => {
  const repo = initTempRepo();
  try {
    const skipped = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git status" }
    });
    assert.equal(skipped.allow, true);
    assert.equal(skipped.status, "SKIPPED");

    const denied = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin HEAD" }
    });
    assert.equal(denied.allow, false);
    assert.equal(denied.status, "MISSING_EVIDENCE");
    const formatted = formatClaudeHookResponse("PreToolUse", denied);
    assert.equal(formatted.hookSpecificOutput.permissionDecision, "deny");

    await recordCommand([process.execPath, "-e", "process.exit(0)"], { repo });
    const allowed = await evaluateClaudeHook({
      hook_event_name: "PreToolUse",
      cwd: repo,
      tool_name: "Bash",
      tool_input: { command: "git push origin HEAD" }
    });
    assert.equal(allowed.allow, true);
    assert.equal(allowed.status, "ALLOW");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});

test("evaluateClaudeHook resolves relative options.evidence against repo", async () => {
  const repo = initTempRepo();
  try {
    await recordCommand([process.execPath, "-e", "process.exit(0)"], {
      repo,
      out: ".proofrun/custom-hook"
    });
    const allowed = await evaluateClaudeHook(
      { hook_event_name: "Stop" },
      { repo, evidence: ".proofrun/custom-hook/evidence.json" }
    );
    assert.equal(allowed.allow, true);
    assert.equal(allowed.status, "ALLOW");
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
