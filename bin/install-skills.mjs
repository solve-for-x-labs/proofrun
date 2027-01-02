/**
 * Token-efficient Agent Skill installer (`proofrun install --skills`).
 *
 * Installs ProofRun's concise SKILL.md into standard local or global agent skill directories
 * (.agents/skills, .claude/skills, .cursor/skills, .windsurf/skills) without overwriting unrelated files.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";

export const SKILL_TARGETS = Object.freeze(["agents", "claude", "cursor", "windsurf"]);

const TARGET_DIR_MAP = Object.freeze({
  agents: ".agents/skills/proofrun/SKILL.md",
  claude: ".claude/skills/proofrun/SKILL.md",
  cursor: ".cursor/skills/proofrun/SKILL.md",
  windsurf: ".windsurf/skills/proofrun/SKILL.md"
});

const SOURCE_SKILL_URL = new URL("../skills/proofrun/SKILL.md", import.meta.url);

async function readIfExists(filePath) {
  try {
    await stat(filePath);
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

const TARGET_ALIASES = Object.freeze({
  "claude-code": "claude",
  opencode: "agents",
  cline: "agents",
  copilot: "agents",
  "github-copilot": "agents",
  universal: "agents"
});

export function normalizeSkillTargets(target = "agents") {
  if (target === undefined || target === null || target === "" || target === true) {
    return ["agents"];
  }
  const raw = Array.isArray(target) ? target.join(",") : String(target);
  const tokens = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0) return ["agents"];
  if (tokens.includes("all")) return [...SKILL_TARGETS];

  const unique = [];
  for (const token of tokens) {
    const mapped = TARGET_ALIASES[token] || token;
    if (!SKILL_TARGETS.includes(mapped)) {
      throw new Error(`Unknown skill target "${token}". Expected one of: ${SKILL_TARGETS.join(", ")}, opencode, cline, copilot, all.`);
    }
    if (!unique.includes(mapped)) unique.push(mapped);
  }
  return unique;
}

export async function installProofRunSkills({
  repo = process.cwd(),
  target = "agents",
  global = false,
  homeDir = null,
  dryRun = false
} = {}) {
  const targets = normalizeSkillTargets(target);
  const scope = global ? "global" : "local";
  const baseDir = global ? resolve(homeDir || process.env.HOME || homedir()) : resolve(repo);
  const skillContent = await readFile(SOURCE_SKILL_URL, "utf8");

  const files = [];
  for (const t of targets) {
    const relPath = TARGET_DIR_MAP[t];
    const absPath = join(baseDir, relPath);
    const existing = await readIfExists(absPath);
    const action = existing === null
      ? "create"
      : (existing === skillContent ? "unchanged" : "update");

    if (!dryRun && action !== "unchanged") {
      await mkdir(dirname(absPath), { recursive: true });
      await writeFile(absPath, skillContent, "utf8");
    }

    files.push({
      target: t,
      path: absPath,
      relPath,
      action
    });
  }

  return {
    skill: "proofrun",
    scope,
    baseDir,
    targets,
    dryRun: Boolean(dryRun),
    files
  };
}
