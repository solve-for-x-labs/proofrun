import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import {
  SKILL_TARGETS,
  installProofRunSkills,
  normalizeSkillTargets
} from "../bin/install-skills.mjs";
import {
  installProofRunSkills as sdkInstallProofRunSkills,
  normalizeSkillTargets as sdkNormalizeSkillTargets
} from "../bin/sdk.mjs";

const execFileAsync = promisify(execFile);

test("normalizeSkillTargets validates targets and aliases", () => {
  assert.equal(sdkInstallProofRunSkills, installProofRunSkills);
  assert.equal(sdkNormalizeSkillTargets, normalizeSkillTargets);
  assert.deepEqual(SKILL_TARGETS, ["agents", "claude", "cursor", "windsurf"]);

  assert.deepEqual(normalizeSkillTargets(), ["agents"]);
  assert.deepEqual(normalizeSkillTargets("claude-code"), ["claude"]);
  assert.deepEqual(normalizeSkillTargets("claude,cursor"), ["claude", "cursor"]);
  assert.deepEqual(normalizeSkillTargets("all"), ["agents", "claude", "cursor", "windsurf"]);
  assert.throws(() => normalizeSkillTargets("unknown-agent"), /Unknown skill target/);
});

test("installProofRunSkills installs SKILL.md non-destructively across local and global scopes", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-skills-repo-"));
  const homeDir = await mkdtemp(join(tmpdir(), "proofrun-skills-home-"));
  try {
    // Dry run writes nothing
    const dry = await installProofRunSkills({ repo: repoDir, target: "agents", dryRun: true });
    assert.equal(dry.dryRun, true);
    assert.equal(dry.files.length, 1);
    assert.equal(dry.files[0].action, "create");
    await assert.rejects(() => stat(join(repoDir, ".agents/skills/proofrun/SKILL.md")));

    // Default local install -> .agents/skills/proofrun/SKILL.md
    const first = await installProofRunSkills({ repo: repoDir, target: "agents" });
    assert.equal(first.files[0].action, "create");
    assert.equal(first.files[0].relPath, ".agents/skills/proofrun/SKILL.md");
    const installedText = await readFile(first.files[0].path, "utf8");
    assert.match(installedText, /^---\nname: proofrun\n/m);
    assert.match(installedText, /proofrun ship/);
    assert.match(installedText, /--strict-slop/);

    // Re-running is idempotent
    const second = await installProofRunSkills({ repo: repoDir, target: "agents" });
    assert.equal(second.files[0].action, "unchanged");

    // Global install across claude + cursor into custom homeDir
    const glob = await installProofRunSkills({
      repo: repoDir,
      homeDir,
      global: true,
      target: "claude,cursor"
    });
    assert.equal(glob.scope, "global");
    assert.equal(glob.files.length, 2);
    assert.equal(glob.files[0].path, join(homeDir, ".claude/skills/proofrun/SKILL.md"));
    assert.equal(glob.files[1].path, join(homeDir, ".cursor/skills/proofrun/SKILL.md"));
    await stat(glob.files[0].path);
    await stat(glob.files[1].path);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  }
});

test("CLI proofrun install --skills supports --skills=<target>, --global, and --json", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-skills-cli-"));
  const homeDir = await mkdtemp(join(tmpdir(), "proofrun-skills-cli-home-"));
  try {
    const res1 = await execFileAsync(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "install",
      "--skills=claude",
      "--repo",
      repoDir,
      "--json"
    ], { encoding: "utf8" });
    const parsed1 = JSON.parse(res1.stdout);
    assert.deepEqual(parsed1.targets, ["claude"]);
    assert.equal(parsed1.files[0].relPath, ".claude/skills/proofrun/SKILL.md");
    assert.equal(parsed1.files[0].action, "create");

    const res2 = await execFileAsync(process.execPath, [
      resolve("bin/proofrun.mjs"),
      "install",
      "--skills",
      "--global",
      "--json"
    ], {
      encoding: "utf8",
      env: { ...process.env, HOME: homeDir }
    });
    const parsed2 = JSON.parse(res2.stdout);
    assert.equal(parsed2.scope, "global");
    assert.equal(parsed2.files[0].path, join(homeDir, ".agents/skills/proofrun/SKILL.md"));
    await stat(parsed2.files[0].path);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
    await rm(homeDir, { recursive: true, force: true });
  }
});
