/**
 * ProofRun Guard Installer (`proofrun guard`).
 *
 * "Proof, not vibes. Don't let AI ship blind."
 *
 * One command to wire up ProofRun's deterministic browser & test truth gate:
 * 1. Non-destructively merges Claude Code `Stop` and `PreToolUse(Bash)` guard hooks
 *    into `.claude/settings.json` so coding agents cannot claim completion or push/deploy
 *    without fresh, Git-fingerprinted passing proof (`.proofrun/ship/ship.json` or `.proofrun/evidence.json`).
 * 2. Installs the token-efficient `SKILL.md` for Claude Code, Cursor, OpenCode, Cline, and Copilot.
 * 3. Optionally (`--git` / `--all`) installs a non-destructive `.git/hooks/pre-push` gate.
 */
import { chmod, mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { installProofRunSkills } from "./install-skills.mjs";

const GUARD_HOOK_CMD = "npx --yes @solve-for-x-labs/proofrun hook claude";
const GIT_HOOK_START = "# >>> proofrun-guard >>>";
const GIT_HOOK_END = "# <<< proofrun-guard <<<";

async function readTextIfExists(filePath) {
  try {
    await stat(filePath);
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

function hasProofRunHookEntry(entries = []) {
  if (!Array.isArray(entries)) return false;
  return entries.some((entry) =>
    Array.isArray(entry?.hooks) &&
    entry.hooks.some((h) => typeof h?.command === "string" && /\bproofrun\b.*\bhook\s+claude\b/.test(h.command))
  );
}

export function mergeClaudeGuardSettings(existing = {}, { command = GUARD_HOOK_CMD } = {}) {
  const base = existing && typeof existing === "object" && !Array.isArray(existing) ? structuredClone(existing) : {};
  if (!base.hooks || typeof base.hooks !== "object" || Array.isArray(base.hooks)) {
    base.hooks = {};
  }

  let changed = false;

  if (!Array.isArray(base.hooks.Stop)) base.hooks.Stop = [];
  if (!hasProofRunHookEntry(base.hooks.Stop)) {
    base.hooks.Stop.push({
      hooks: [
        {
          type: "command",
          command
        }
      ]
    });
    changed = true;
  }

  if (!Array.isArray(base.hooks.PreToolUse)) base.hooks.PreToolUse = [];
  if (!hasProofRunHookEntry(base.hooks.PreToolUse)) {
    base.hooks.PreToolUse.push({
      matcher: "Bash",
      hooks: [
        {
          type: "command",
          command
        }
      ]
    });
    changed = true;
  }

  return { settings: base, changed };
}

function buildGitPrePushBlock() {
  return [
    GIT_HOOK_START,
    'if command -v proofrun >/dev/null 2>&1; then',
    '  proofrun status || { echo "Proof, not vibes: run `proofrun ship --strict-slop` or `proofrun record -- npm test` before pushing." >&2; exit 1; }',
    'elif [ -f "./bin/proofrun.mjs" ]; then',
    '  node ./bin/proofrun.mjs status || { echo "Proof, not vibes: run `proofrun ship --strict-slop` or `proofrun record -- npm test` before pushing." >&2; exit 1; }',
    'else',
    '  npx --yes @solve-for-x-labs/proofrun status || { echo "Proof, not vibes: run `proofrun ship --strict-slop` or `proofrun record -- npm test` before pushing." >&2; exit 1; }',
    'fi',
    GIT_HOOK_END
  ].join("\n");
}

export async function installProofRunGuard({
  repo = process.cwd(),
  claude = true,
  skills = true,
  skillTargets = "agents,claude",
  git = false,
  dryRun = false,
  command = GUARD_HOOK_CMD
} = {}) {
  const absRepo = resolve(repo);
  const actions = [];

  // 1) Claude Code Stop + PreToolUse(Bash) guard hooks
  if (claude) {
    const settingsPath = join(absRepo, ".claude", "settings.json");
    const raw = await readTextIfExists(settingsPath);
    let parsed = {};
    if (raw && raw.trim()) {
      parsed = JSON.parse(raw);
    }
    const { settings, changed } = mergeClaudeGuardSettings(parsed, { command });
    const action = raw === null ? "create" : (changed ? "update" : "unchanged");
    if (!dryRun && action !== "unchanged") {
      await mkdir(dirname(settingsPath), { recursive: true });
      await writeFile(settingsPath, JSON.stringify(settings, null, 2) + "\n", "utf8");
    }
    actions.push({
      layer: "claude-hooks",
      path: settingsPath,
      relPath: ".claude/settings.json",
      action
    });
  }

  // 2) Token-efficient SKILL.md for coding agents
  let skillResult = null;
  if (skills) {
    skillResult = await installProofRunSkills({
      repo: absRepo,
      target: skillTargets,
      dryRun
    });
    for (const f of skillResult.files) {
      actions.push({
        layer: `skill:${f.target}`,
        path: f.path,
        relPath: f.relPath,
        action: f.action
      });
    }
  }

  // 3) Optional non-destructive Git pre-push hook
  if (git) {
    const gitDir = join(absRepo, ".git");
    let hasGitDir = false;
    try {
      hasGitDir = (await stat(gitDir)).isDirectory();
    } catch {}
    const hookPath = join(gitDir, "hooks", "pre-push");
    if (!hasGitDir) {
      actions.push({
        layer: "git-pre-push",
        path: hookPath,
        relPath: ".git/hooks/pre-push",
        action: "skipped-no-git-dir"
      });
    } else {
      const existing = await readTextIfExists(hookPath);
      const block = buildGitPrePushBlock();
      let nextContent = "";
      let action = "create";
      if (existing === null) {
        nextContent = `#!/bin/sh\nset -e\n\n${block}\n`;
        action = "create";
      } else if (existing.includes(GIT_HOOK_START)) {
        nextContent = existing;
        action = "unchanged";
      } else {
        nextContent = `${existing.trimEnd()}\n\n${block}\n`;
        action = "update";
      }
      if (!dryRun && action !== "unchanged") {
        await mkdir(dirname(hookPath), { recursive: true });
        await writeFile(hookPath, nextContent, "utf8");
        await chmod(hookPath, 0o755);
      }
      actions.push({
        layer: "git-pre-push",
        path: hookPath,
        relPath: ".git/hooks/pre-push",
        action
      });
    }
  }

  return {
    slogan: "Proof, not vibes.",
    repo: absRepo,
    dryRun: Boolean(dryRun),
    layers: { claude: Boolean(claude), skills: Boolean(skills), git: Boolean(git) },
    files: actions
  };
}
