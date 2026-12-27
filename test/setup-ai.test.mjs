import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { normalizeSetupTargets, setupAiIntegrations } from "../bin/setup-ai.mjs";

const exec = promisify(execFile);
const CLI = resolve("bin/proofrun.mjs");

test("normalizeSetupTargets resolves aliases, comma lists, and rejects unknown targets", () => {
  assert.deepEqual(normalizeSetupTargets("all"), ["cursor", "claude", "windsurf", "vscode"]);
  assert.deepEqual(normalizeSetupTargets("cursor,claude-code"), ["cursor", "claude"]);
  assert.deepEqual(normalizeSetupTargets(["vscode", "vscode"]), ["vscode"]);
  assert.throws(() => normalizeSetupTargets("notepad"), /Unknown setup-ai target/);
});

test("setupAiIntegrations merges MCP configs non-destructively, updates marked markdown idempotently, and supports --dry-run", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-setup-ai-"));
  try {
    // Pre-existing Cursor MCP config and CLAUDE.md user content must be preserved
    await mkdir(join(dir, ".cursor"), { recursive: true });
    await writeFile(
      join(dir, ".cursor", "mcp.json"),
      JSON.stringify({ mcpServers: { existingServer: { command: "node", args: ["srv.js"] } } }, null, 2) + "\n",
      "utf8"
    );
    await writeFile(join(dir, "CLAUDE.md"), "# Team Guidelines\nKeep PRs focused.\n", "utf8");

    // 1. Dry-run leaves disk untouched
    const dry = await setupAiIntegrations({ repo: dir, target: "all", dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.files.length, 6);
    assert.equal(dry.files.find((f) => f.relPath === ".cursor/mcp.json")?.action, "update");
    assert.equal(dry.files.find((f) => f.relPath === ".vscode/mcp.json")?.action, "create");
    await assert.rejects(() => readFile(join(dir, ".vscode", "mcp.json"), "utf8"));

    // 2. Real run merges existing MCP servers and appends marked section
    const applied = await setupAiIntegrations({ repo: dir, target: "all" });
    assert.equal(applied.files.length, 6);

    const cursorMcp = JSON.parse(await readFile(join(dir, ".cursor", "mcp.json"), "utf8"));
    assert.deepEqual(cursorMcp.mcpServers.existingServer, { command: "node", args: ["srv.js"] });
    assert.deepEqual(cursorMcp.mcpServers.proofrun, { command: "npx", args: ["-y", "@solve-for-x-labs/proofrun", "mcp"] });

    const vscodeMcp = JSON.parse(await readFile(join(dir, ".vscode", "mcp.json"), "utf8"));
    assert.equal(vscodeMcp.servers.proofrun.type, "stdio");
    assert.deepEqual(vscodeMcp.servers.proofrun.args, ["-y", "@solve-for-x-labs/proofrun", "mcp"]);

    const claudeMd = await readFile(join(dir, "CLAUDE.md"), "utf8");
    assert.match(claudeMd, /# Team Guidelines/);
    assert.match(claudeMd, /<!-- proofrun:start -->/);
    assert.match(claudeMd, /proofrun_audit/);
    assert.match(claudeMd, /proofrun_card/);
    assert.match(claudeMd, /proofrun_badge/);
    assert.match(claudeMd, /proofrun_sarif/);
    assert.match(claudeMd, /proofrun_batch/);

    const cursorRule = await readFile(join(dir, ".cursor", "rules", "proofrun.mdc"), "utf8");
    assert.match(cursorRule, /alwaysApply: true/);
    assert.match(cursorRule, /proofrun_card/);
    assert.match(cursorRule, /proofrun_badge/);
    assert.match(cursorRule, /proofrun_sarif/);
    assert.match(cursorRule, /proofrun_batch/);

    // 3. Re-running is 100% idempotent
    const second = await setupAiIntegrations({ repo: dir, target: "all" });
    assert.ok(second.files.every((f) => f.action === "unchanged"));
    const claudeMdAfter = await readFile(join(dir, "CLAUDE.md"), "utf8");
    assert.equal(claudeMdAfter.split("<!-- proofrun:start -->").length, 2);

    // 4. Corrupt existing JSON refuses overwrite cleanly
    await writeFile(join(dir, ".mcp.json"), "{ invalid json", "utf8");
    await assert.rejects(() => setupAiIntegrations({ repo: dir, target: "claude" }), /not valid JSON/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("CLI `proofrun setup-ai` runs cleanly with --tool and --json", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-setup-cli-"));
  try {
    const res = await exec("node", [CLI, "setup-ai", "--repo", dir, "--tool", "cursor,windsurf", "--json"]);
    const parsed = JSON.parse(res.stdout);
    assert.deepEqual(parsed.targets, ["cursor", "windsurf"]);
    assert.deepEqual(
      parsed.files.map((f) => f.relPath),
      [".cursor/mcp.json", ".cursor/rules/proofrun.mdc", ".windsurfrules"]
    );
    assert.ok(parsed.files.every((f) => f.action === "create"));
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("setupAiIntegrations rules document --viewports, proofrun_portfolio, and proofrun_verify_receipt", async () => {
  const dir = await mkdtemp(join(tmpdir(), "proofrun-setup-rules-"));
  try {
    await setupAiIntegrations({ repo: dir, target: "cursor,claude" });
    const mdc = await readFile(join(dir, ".cursor/rules/proofrun.mdc"), "utf8");
    const claudeMd = await readFile(join(dir, "CLAUDE.md"), "utf8");
    assert.match(mdc, /--viewports/);
    assert.match(mdc, /proofrun_portfolio/);
    assert.match(mdc, /proofrun_doctor/);
    assert.match(mdc, /proofrun_check/);
    assert.match(mdc, /proofrun_fix_prompt/);
    assert.match(mdc, /proofrun_monitor/);
    assert.match(mdc, /proofrun_issue/);
    assert.match(mdc, /proofrun auth/);
    assert.match(mdc, /--check-keyboard/);
    assert.match(mdc, /noindex/);
    assert.match(claudeMd, /proofrun_verify_receipt/);
    assert.match(claudeMd, /proofrun_doctor/);
    assert.match(claudeMd, /proofrun_check/);
    assert.match(claudeMd, /proofrun_fix_prompt/);
    assert.match(claudeMd, /proofrun_monitor/);
    assert.match(claudeMd, /proofrun_issue/);
    assert.match(claudeMd, /proofrun auth/);
    assert.match(claudeMd, /--check-keyboard/);
    assert.match(claudeMd, /--baseline-tag/);
    assert.match(mdc, /proofrun_links/);
    assert.match(mdc, /proofrun_launch_readiness/);
    assert.match(mdc, /proofrun_flow/);
    assert.match(mdc, /missing-security-headers/);
    assert.match(mdc, /insecure-cookie/);
    assert.match(mdc, /lcp-slow/);
    assert.match(claudeMd, /proofrun_links/);
    assert.match(claudeMd, /proofrun_launch_readiness/);
    assert.match(claudeMd, /proofrun_flow/);
    assert.match(claudeMd, /missing-security-headers/);
    assert.match(claudeMd, /insecure-cookie/);
    assert.match(claudeMd, /lcp-slow/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
