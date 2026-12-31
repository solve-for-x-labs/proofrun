/**
 * One-command, non-destructive AI IDE & MCP configurator (`proofrun setup-ai`).
 *
 * Safely merges ProofRun's zero-dependency MCP server and UI verification rules
 * into Cursor, Claude Code, Windsurf, and VS Code without overwriting existing
 * user servers or custom instructions.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { detectProjectDefaults, loadProofRunConfig } from "./config.mjs";

export const SETUP_AI_TARGETS = Object.freeze(["cursor", "claude", "windsurf", "vscode"]);

const MARKER_START = "<!-- proofrun:start -->";
const MARKER_END = "<!-- proofrun:end -->";

const MCP_SERVER_STDIO = Object.freeze({
  command: "npx",
  args: ["-y", "@solve-for-x-labs/proofrun", "mcp"]
});

const VSCODE_MCP_SERVER_STDIO = Object.freeze({
  type: "stdio",
  command: "npx",
  args: ["-y", "@solve-for-x-labs/proofrun", "mcp"]
});

const CURSOR_RULE_MDC = `---
description: Verify UI changes with ProofRun before finishing tasks
globs:
alwaysApply: true
---

# ProofRun Visual QA Rule

Before declaring any frontend or UI change complete:
1. Run \`proofrun_doctor\` if browser/config readiness is uncertain, then run \`proofrun_ship\` (1-command 5-pillar Pre-Launch Ship Gate), \`proofrun_check\` (fast single-URL check), \`proofrun_audit\` (with optional \`viewports\` / \`--viewports 375x812,768x1024,1440x900\`, \`checkKeyboard: true\` / \`--check-keyboard\`, and \`baselineTag\` / \`--baseline-tag\`), \`proofrun_flow\` (multi-step E2E journeys), \`proofrun_links\` (broken links & assets), \`proofrun_launch_readiness\` (\`robots.txt\` & \`llms.txt\`), or \`proofrun_compare\` via the \`proofrun\` MCP server, or run \`npx @solve-for-x-labs/proofrun ship\`.
2. Inspect every reported failure (or compile a targeted fix prompt with \`proofrun_fix_prompt\`): blank screens, mobile horizontal overflow, leaked client secrets or \`service_role\` JWTs (\`leaked-secret\`), insecure HTTP forms (\`insecure-form\`), missing security headers (\`missing-security-headers\`), insecure auth cookies (\`insecure-cookie\`), WCAG 2.1 low-contrast text, keyboard Tab focus traps (\`keyboard-trap\`), leaked copy (\`undefined\` / \`NaN\`), dead placeholder links (\`href="#"\`), Web Vitals (\`CLS > 0.1\`, \`lcp-slow\`, \`ttfb-slow\`), SSR hydration mismatches, \`noindex\` blocks, missing \`canonical\`/\`<html lang>\`, broken heading hierarchy, undersized touch targets, occluded CTAs, clipped text, or starter template \`<title>\`.
3. Fix all blocking issues and re-run ProofRun until verdict is \`PASS\` (Health Score \`100/100\`, Grade \`A\`). For multi-project handoffs, batch URL audits, SLA checks, shareable SVG cards/badges, SARIF security exports, GitHub issue drafts, and authenticated flows, use \`proofrun_portfolio\`, \`proofrun_batch\`, \`proofrun_monitor\`, \`proofrun_card\`, \`proofrun_badge\`, \`proofrun_sarif\`, \`proofrun_issue\`, \`proofrun_verify_receipt\`, and \`npx @solve-for-x-labs/proofrun auth\`.
`;

const MARKDOWN_RULE_BLOCK = `${MARKER_START}
## ProofRun Visual QA (Auto-Verification)

Before completing any UI or frontend task:
- Use \`proofrun_doctor\` to verify Chrome CDP & \`proofrun.config.json\` readiness, then call \`proofrun_ship\` (1-command 5-pillar Pre-Launch Ship Gate), \`proofrun_check\`, \`proofrun_audit\` (supporting custom \`viewports\` / \`--viewports\`, \`checkKeyboard\` / \`--check-keyboard\`, and \`baselineTag\` / \`--baseline-tag\`), \`proofrun_flow\`, \`proofrun_links\`, \`proofrun_launch_readiness\`, or \`proofrun_compare\` via the configured \`proofrun\` MCP server (or \`npx @solve-for-x-labs/proofrun ship\`).
- Resolve every reported layout, security (\`leaked-secret\`, \`insecure-form\`, \`missing-security-headers\`, \`insecure-cookie\`), WCAG contrast/touch-target/keyboard-trap, SEO structure (\`noindex-block\`, \`missing-canonical\`, \`heading-hierarchy\`, \`missing-html-lang\`), broken-copy, dead-link, Web Vitals (\`CLS > 0.1\`, \`lcp-slow\`, \`ttfb-slow\`), hydration, or starter-title failure (use \`proofrun_fix_prompt\` for selector-grounded remediation) until ProofRun reports \`PASS\`.
- Run \`npx @solve-for-x-labs/proofrun audit --watch\` during active UI iteration to auto-update \`.proofrun/fix-prompt.txt\` on save, and use \`proofrun_portfolio\`, \`proofrun_batch\`, \`proofrun_monitor\`, \`proofrun_card\`, \`proofrun_badge\`, \`proofrun_sarif\`, \`proofrun_issue\`, \`proofrun_verify_receipt\`, and \`npx @solve-for-x-labs/proofrun auth\` for continuous SLA, batch multi-site audits, shareable SVG/SARIF exports, authenticated capture, and multi-project delivery verification.
${MARKER_END}`;

async function readIfExists(filePath) {
  try {
    await stat(filePath);
    return await readFile(filePath, "utf8");
  } catch {
    return null;
  }
}

export function normalizeSetupTargets(target = "all") {
  const raw = Array.isArray(target) ? target.join(",") : String(target ?? "all");
  const tokens = raw.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  if (tokens.length === 0 || tokens.includes("all")) {
    return [...SETUP_AI_TARGETS];
  }
  const unique = [];
  for (const t of tokens) {
    const mapped = t === "claude-code" ? "claude" : t;
    if (!SETUP_AI_TARGETS.includes(mapped)) {
      throw new Error(`Unknown setup-ai target "${t}". Expected one of: ${SETUP_AI_TARGETS.join(", ")}, all.`);
    }
    if (!unique.includes(mapped)) unique.push(mapped);
  }
  return unique;
}

function mergeJsonMcpConfig(existingText, rootKey, serverEntry, filePath) {
  let obj = {};
  if (existingText !== null && existingText.trim().length > 0) {
    try {
      obj = JSON.parse(existingText);
    } catch (err) {
      throw new Error(`Cannot safely update ${filePath}: existing file is not valid JSON (${err.message})`);
    }
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) {
      throw new Error(`Cannot safely update ${filePath}: root JSON value must be an object.`);
    }
  }
  const servers = obj[rootKey] && typeof obj[rootKey] === "object" && !Array.isArray(obj[rootKey])
    ? { ...obj[rootKey] }
    : {};
  servers.proofrun = { ...serverEntry };
  const next = { ...obj, [rootKey]: servers };
  return JSON.stringify(next, null, 2) + "\n";
}

function mergeMarkedMarkdownBlock(existingText, block) {
  if (existingText === null || existingText.trim().length === 0) {
    return `${block}\n`;
  }
  const startIdx = existingText.indexOf(MARKER_START);
  const endIdx = existingText.indexOf(MARKER_END);
  if (startIdx >= 0 && endIdx > startIdx) {
    const before = existingText.slice(0, startIdx);
    const after = existingText.slice(endIdx + MARKER_END.length);
    return `${before}${block}${after}`;
  }
  const sep = existingText.endsWith("\n\n") ? "" : existingText.endsWith("\n") ? "\n" : "\n\n";
  return `${existingText}${sep}${block}\n`;
}

export async function setupAiIntegrations({
  repo = process.cwd(),
  target = "all",
  dryRun = false
} = {}) {
  const absRepo = resolve(repo);
  const targets = normalizeSetupTargets(target);
  const plan = [];

  for (const t of targets) {
    if (t === "cursor") {
      plan.push({
        target: "cursor",
        relPath: ".cursor/mcp.json",
        kind: "json-mcp",
        rootKey: "mcpServers",
        entry: MCP_SERVER_STDIO
      });
      plan.push({
        target: "cursor",
        relPath: ".cursor/rules/proofrun.mdc",
        kind: "exact",
        content: CURSOR_RULE_MDC
      });
    } else if (t === "claude") {
      plan.push({
        target: "claude",
        relPath: ".mcp.json",
        kind: "json-mcp",
        rootKey: "mcpServers",
        entry: MCP_SERVER_STDIO
      });
      plan.push({
        target: "claude",
        relPath: "CLAUDE.md",
        kind: "marked-md",
        block: MARKDOWN_RULE_BLOCK
      });
    } else if (t === "windsurf") {
      plan.push({
        target: "windsurf",
        relPath: ".windsurfrules",
        kind: "marked-md",
        block: MARKDOWN_RULE_BLOCK
      });
    } else if (t === "vscode") {
      plan.push({
        target: "vscode",
        relPath: ".vscode/mcp.json",
        kind: "json-mcp",
        rootKey: "servers",
        entry: VSCODE_MCP_SERVER_STDIO
      });
    }
  }

  const files = [];
  for (const step of plan) {
    const absPath = join(absRepo, step.relPath);
    const existing = await readIfExists(absPath);
    let nextContent;
    if (step.kind === "json-mcp") {
      nextContent = mergeJsonMcpConfig(existing, step.rootKey, step.entry, absPath);
    } else if (step.kind === "marked-md") {
      nextContent = mergeMarkedMarkdownBlock(existing, step.block);
    } else {
      nextContent = step.content;
    }

    const action = existing === null
      ? "create"
      : (existing === nextContent ? "unchanged" : "update");

    if (!dryRun && action !== "unchanged") {
      await mkdir(dirname(absPath), { recursive: true });
      await writeFile(absPath, nextContent, "utf8");
    }

    files.push({
      target: step.target,
      path: absPath,
      relPath: step.relPath,
      action
    });
  }

  const detected = await detectProjectDefaults(absRepo);
  const loaded = await loadProofRunConfig({ repo: absRepo }).catch(() => ({ exists: false, config: {} }));
  const suggestedUrl = loaded.config?.afterUrl || loaded.config?.url || detected.url;
  const nextSteps = [
    `npx @solve-for-x-labs/proofrun ship ${suggestedUrl}`,
    "npx @solve-for-x-labs/proofrun ui",
    ...(!loaded.exists ? [`npx @solve-for-x-labs/proofrun init --url ${detected.url}`] : [])
  ];

  return {
    repo: absRepo,
    targets,
    dryRun: Boolean(dryRun),
    detected: {
      framework: detected.framework,
      url: detected.url
    },
    nextSteps,
    files
  };
}
