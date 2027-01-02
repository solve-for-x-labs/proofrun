import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { computeFingerprint, recordCommand, verifyRecordedEvidence } from "./record.mjs";
import { verifyEvidence } from "./journey.mjs";
import { evaluateClaudeHook, resolveLatestProofPath } from "./hook.mjs";
import { gateEvidence } from "./gate.mjs";
import { analyzePngFile, diffPngFiles } from "./png-pixel.mjs";
import { captureVisualBaseline, runVisualCompare } from "./compare.mjs";
import { runSiteAudit } from "./audit.mjs";
import { runUrlCheck } from "./check.mjs";
import { loadProofRunConfig } from "./config.mjs";
import { formatDoctorReport, runDoctor } from "./doctor.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { runMonitorCheck } from "./monitor.mjs";
import { createIssueFromManifest } from "./issue.mjs";
import { discoverPortfolioManifestPaths, generatePortfolioFromPaths } from "./portfolio.mjs";
import { discoverSignoffReceiptPath, verifySignOffReceipt } from "./receipt.mjs";
import { exportFlowToPlaywright, runFlowReplay } from "./flow.mjs";
import { runLinkAudit } from "./links.mjs";
import { inspectLaunchReadiness } from "./launch-readiness.mjs";
import { runBatchAudit } from "./batch.mjs";
import { runShipCheck } from "./ship.mjs";
import { generateCardFromFile } from "./card.mjs";
import { generateSarifFromFile } from "./sarif.mjs";
import { generateBadgeFromFile } from "./badge.mjs";

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "0.0.0-unpackaged";
  }
})();

const RECORD_KINDS = new Set([
  "proofrun-command-record",
  "proofrun-playwright-record",
  "proofrun-url-check",
  "proofrun-ship-check",
  "proofrun-site-audit",
  "proofrun-visual-compare"
]);

export const MCP_TOOLS = Object.freeze([
  {
    name: "proofrun_record",
    description:
      "Execute a verification command (argv array, no shell interpolation) and bind its exit code, output digest, and live Git working-tree fingerprint into .proofrun/evidence.json.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["command"],
      properties: {
        command: {
          type: "array",
          items: { type: "string" },
          minItems: 1,
          description: "Command and arguments to execute, e.g. [\"npm\", \"test\"]"
        },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        out: { type: "string", description: "Output directory (defaults to <repo>/.proofrun)" },
        name: { type: "string", description: "Optional human-readable label for the recorded verification" },
        timeoutMs: { type: "number", minimum: 100, description: "Optional command timeout in milliseconds" }
      }
    }
  },
  {
    name: "proofrun_status",
    description:
      "Inspect .proofrun/evidence.json against the live Git HEAD, tracked diffs, and untracked file contents to report FRESH, STALE, FAILED, or MISSING status.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        evidence: { type: "string", description: "Path to evidence.json (defaults to <repo>/.proofrun/evidence.json)" }
      }
    }
  },
  {
    name: "proofrun_gate",
    description:
      "Evaluate the deterministic ProofRun verification gate before finishing a task, pushing, or opening a PR.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        evidence: { type: "string", description: "Path to evidence.json (defaults to <repo>/.proofrun/evidence.json)" },
        requireCleanTree: { type: "boolean", description: "Block if uncommitted changes exist in the working tree" },
        requireMedia: { type: "boolean", description: "For journey evidence bundles, require verified media on every step (default true)" }
      }
    }
  },
  {
    name: "proofrun_pixel_check",
    description:
      "Decode a local PNG screenshot with pure Node.js (no external dependencies) and verify it is not a blank or uniform single-color crash screen.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["path"],
      properties: {
        path: { type: "string", description: "Path to a local PNG file" },
        blankDominantThreshold: { type: "number", minimum: 0.5, maximum: 1, description: "Dominant color ratio threshold (default 0.985)" },
        blankStdDevThreshold: { type: "number", minimum: 0, description: "Luminance standard deviation threshold (default 1.5)" }
      }
    }
  },
  {
    name: "proofrun_pixel_diff",
    description:
      "Compare two local PNG screenshots at the pixel level (dimensions, differing pixel ratio, diffBounds bounding box, top/middle/bottom regionSummary, max RGBA delta, and blank-screen checks).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["beforePath", "afterPath"],
      properties: {
        beforePath: { type: "string", description: "Path to baseline PNG file" },
        afterPath: { type: "string", description: "Path to candidate PNG file" },
        channelTolerance: { type: "number", minimum: 0, maximum: 255, description: "Per-channel tolerance 0-255 (default 8)" },
        maxDiffRatio: { type: "number", minimum: 0, maximum: 1, description: "Allowed differing pixel ratio (default 0.01)" },
        ignoreAntialiasing: { type: "boolean", description: "Ignore 1px subpixel anti-aliased edge smoothing (default false)" }
      }
    }
  },
  {
    name: "proofrun_baseline",
    description:
      "Capture a Before visual baseline of a live URL using your installed Chrome (zero Playwright setup) before editing UI code.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Target http:// or https:// URL (defaults to url in proofrun.config.json if present)" },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        outDir: { type: "string", description: "Optional output directory (defaults to .proofrun/baseline)" },
        configPath: { type: "string", description: "Optional path to proofrun.config.json" },
        mobile: { type: "boolean", description: "Also capture mobile viewport (default true)" },
        viewports: { description: "Optional responsive viewport matrix (comma-separated string like 'mobile:375x812,tablet:768x1024,1440x900' or array)" },
        freezeAnimations: { type: "boolean", description: "Pause CSS/Web animations and transitions before screenshot (default false)" },
        checkKeyboard: { type: "boolean", description: "Run keyboard Tab-trap check (default false)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask with neutral blocks before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        clickSelectors: { type: "array", items: { type: "string" }, description: "Optional CSS selectors to click before capturing interactive UI state" },
        flowSteps: { type: "array", description: "Optional declarative E2E steps (shorthand strings like 'fill:#email=a@b.com', 'click:#go', 'wait:100', 'assert-text:#msg=OK' or step objects)" },
        headers: { description: "Optional extra HTTP headers as key/value object or 'Name: Value' string array (values redacted from output artifacts)" },
        cookies: { type: "array", description: "Optional session cookies as 'name=value' strings or cookie objects (values redacted from output artifacts)" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme media feature (light or dark)" }
      }
    }
  },
  {
    name: "proofrun_compare",
    description:
      "Capture Before/After screenshots via zero-install local Chrome CDP, generate pixel-diff heatmaps with spatial diffBounds and regionSummary telemetry, audit DOM geometry (occluded CTAs & clipped text), compile a 1-click AI Fix Prompt on failures, and bind visual proof into .proofrun/evidence.json.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        beforeUrl: { type: "string", description: "Optional Before URL; omit to compare against the saved proofrun_baseline (or beforeUrl in proofrun.config.json)" },
        afterUrl: { type: "string", description: "Target After URL to verify (defaults to afterUrl/url in proofrun.config.json if present)" },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        configPath: { type: "string", description: "Optional path to proofrun.config.json" },
        mobile: { type: "boolean", description: "Also compare mobile viewport (default true)" },
        viewports: { description: "Optional responsive viewport matrix (comma-separated string like 'mobile:375x812,tablet:768x1024,1440x900' or array)" },
        maxDiffRatio: { type: "number", minimum: 0, maximum: 1, description: "Optional max allowed differing pixel ratio" },
        freezeAnimations: { type: "boolean", description: "Pause CSS/Web animations and transitions before screenshot (default false)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask with neutral blocks before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        clickSelectors: { type: "array", items: { type: "string" }, description: "Optional CSS selectors to click before DOM audit and screenshot" },
        flowSteps: { type: "array", description: "Optional declarative E2E steps (fill, click, wait, assert-text) executed before DOM audit and capture" },
        headers: { description: "Optional extra HTTP headers as key/value object or 'Name: Value' string array (values redacted from output artifacts)" },
        cookies: { type: "array", description: "Optional session cookies as 'name=value' strings or cookie objects (values redacted from output artifacts)" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        ignoreAntialiasing: { type: "boolean", description: "Ignore 1px subpixel anti-aliased edge smoothing (default false)" },
        checkKeyboard: { type: "boolean", description: "Run live Tab keyboard focus-order and focus-trap audit via Chrome CDP (default false)" },
        probeSecurity: { type: "boolean", description: "Run opt-in read-only Vibe-Coding security probes: Supabase RLS open tables, /.env, /.git/HEAD, and production *.js.map (default false)" },
        strictSecurityProbes: { type: "boolean", description: "Enforce strict security-header, cookie, and localhost launch-readiness probes (default false)" },
        strictSlop: { type: "boolean", description: "Fail audit when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"], description: "Emulate network throttling via Chrome CDP (e.g. fast-3g, slow-3g, 4g)" },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme media feature (light or dark)" },
        fullPage: { type: "boolean", description: "Capture full scrollable page height instead of viewport only (default false)" },
        lang: { type: "string", enum: ["ko", "en"], description: "PR markdown and fixPrompt language (defaults to proofrun.config.json lang or en)" },
        outDir: { type: "string", description: "Optional output directory relative to repo" }
      }
    }
  },
  {
    name: "proofrun_audit",
    description:
      "Run a multi-route full-site visual and DOM geometry QA audit across desktop and mobile viewports, computing a 0-100 Health Score, PBP v1 bundle, Scorecard HTML, and Master 1-Click AI Fix Prompt.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        afterUrl: { type: "string", description: "Target site URL or origin to audit (defaults to afterUrl/url in proofrun.config.json if present)" },
        beforeUrl: { type: "string", description: "Optional baseline site origin for full-site Before/After visual diff" },
        routes: { type: "array", items: { type: "string" }, description: "Same-origin route paths to audit (e.g. ['/', '/pricing', '/checkout'])" },
        discover: { type: "boolean", description: "Auto-discover same-origin links from entry page (default false)" },
        sitemap: { description: "Auto-discover same-origin routes from /sitemap.xml (true) or a custom same-origin sitemap path/URL string" },
        maxRoutes: { type: "number", minimum: 1, maximum: 20, description: "Max routes to audit when discover or sitemap is enabled (default 5)" },
        minScore: { type: "number", minimum: 0, maximum: 100, description: "Optional CI Health Score threshold (0-100); when set, verdict passes if healthScore >= minScore" },
        baselineAudit: { type: "string", description: "Optional path to a baseline audit.json for run-over-run score-delta regression gating" },
        maxScoreDrop: { type: "number", minimum: 0, maximum: 100, description: "Optional max allowed Health Score drop vs baselineAudit (0-100)" },
        retries: { type: "integer", minimum: 0, maximum: 5, description: "Auto-retry attempts on transient failure (0-5, default 0)" },
        sarif: { type: "boolean", description: "Write OASIS SARIF 2.1.0 results.sarif alongside audit.json (default false)" },
        receipt: { type: "boolean", description: "Write tamper-evident SHA-256 PBP v1 signoff.json alongside audit.json (default false)" },
        webhookUrl: { type: "string", description: "Optional Slack, Discord, or generic webhook URL for audit verdict notifications" },
        notifyOn: { type: "string", enum: ["fail", "always", "never"], description: "When to send webhook alerts (default fail)" },
        brand: { type: "string", description: "Optional agency/company brand name for white-label scorecard and QA card handoffs" },
        client: { type: "string", description: "Optional client/project name for white-label scorecard and QA card handoffs" },
        explore: { type: "boolean", description: "Safely auto-explore non-destructive interactive UI states (tabs, accordions, modals, disclosures) while blocking destructive actions" },
        maxExploreStates: { type: "number", minimum: 1, maximum: 10, description: "Max interactive states to auto-explore per route (default 4)" },
        themes: { type: "array", items: { type: "string", enum: ["light", "dark"] }, description: "Theme matrix to audit (e.g. ['light', 'dark'])" },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        configPath: { type: "string", description: "Optional path to proofrun.config.json" },
        mobile: { type: "boolean", description: "Also audit mobile viewport (default true)" },
        viewports: { description: "Optional responsive viewport matrix (comma-separated string like 'mobile:375x812,tablet:768x1024,1440x900' or array)" },
        freezeAnimations: { type: "boolean", description: "Pause CSS/Web animations before capture" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        clickSelectors: { type: "array", items: { type: "string" }, description: "Optional CSS selectors to click before capture" },
        flowSteps: { type: "array", description: "Optional declarative E2E steps (fill, click, wait, assert-text) executed before capture" },
        headers: { description: "Optional extra HTTP headers as key/value object or 'Name: Value' string array (values redacted from output artifacts)" },
        cookies: { type: "array", description: "Optional session cookies as 'name=value' strings or cookie objects (values redacted from output artifacts)" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        ignoreAntialiasing: { type: "boolean", description: "Ignore 1px subpixel anti-aliased edge smoothing (default false)" },
        checkKeyboard: { type: "boolean", description: "Run live Tab keyboard focus-order and focus-trap audit via Chrome CDP (default false)" },
        probeSecurity: { type: "boolean", description: "Run opt-in read-only Vibe-Coding security probes: Supabase RLS open tables, /.env, /.git/HEAD, and production *.js.map (default false)" },
        strictSecurityProbes: { type: "boolean", description: "Enforce strict security-header, cookie, and localhost launch-readiness probes (default false)" },
        strictSlop: { type: "boolean", description: "Fail audit when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"], description: "Emulate network throttling via Chrome CDP (e.g. fast-3g, slow-3g, 4g)" },
        baselineTag: { type: "string", description: "Optional GitHub Release tag (e.g. 'proofrun-baseline') for zero-SaaS baseline audit lookup" },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme media feature" },
        lang: { type: "string", enum: ["ko", "en"], description: "Report and fixPrompt language (defaults to proofrun.config.json lang or en)" }
      }
    }
  },
  {
    name: "proofrun_verify_receipt",
    description: "Verify the schema and tamper-evident SHA-256 integrity digest of a PBP v1 Sign-Off Receipt (signoff.json).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        receiptPath: { type: "string", description: "Path to a PBP v1 signoff.json file" },
        receipt: { type: "object", description: "Inline PBP v1 signoff receipt JSON object" },
        repo: { type: "string", description: "Optional repository base directory for resolving relative receiptPath" }
      }
    }
  },
  {
    name: "proofrun_portfolio",
    description:
      "Aggregate multiple client or project ProofRun audit.json bundles (and verify attached SHA-256 signoff.json receipts) into a single-file executive portfolio.html and portfolio.json.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["paths"],
      properties: {
        paths: { type: "array", items: { type: "string" }, description: "Paths to audit.json files or directories containing ProofRun audit outputs" },
        outDir: { type: "string", description: "Optional output directory (defaults to .proofrun/portfolio)" },
        brand: { type: "string", description: "Optional agency/company brand name for white-label portfolio header" },
        title: { type: "string", description: "Optional portfolio report title" },
        lang: { type: "string", enum: ["ko", "en"], description: "Report language (default en)" },
        minScore: { type: "number", minimum: 0, maximum: 100, description: "Optional portfolio averageScore gate threshold (0-100)" },
        receipt: { type: "boolean", description: "Write tamper-evident SHA-256 PBP v1 portfolio-signoff.json receipt" },
        sarif: { type: "boolean", description: "Write OASIS SARIF 2.1.0 portfolio.sarif alongside portfolio.json" },
        webhookUrl: { type: "string", description: "Optional Slack, Discord, or generic webhook URL for portfolio alerts" },
        notifyOn: { type: "string", enum: ["fail", "always", "never"], description: "When to send portfolio webhook alerts (default fail)" },
        repo: { type: "string", description: "Optional repository base directory for resolving relative paths" }
      }
    }
  },
  {
    name: "proofrun_doctor",
    description:
      "Check Node.js, Git freshness, local Chrome/Playwright availability, proofrun.config.json validity (branding, CI gates, viewports, webhook format), and optional target URL reachability.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        configPath: { type: "string", description: "Optional path to proofrun.config.json" },
        checkUrl: { type: "boolean", description: "Probe targetUrl or configured url/afterUrl reachability (default false)" },
        targetUrl: { type: "string", description: "Optional URL to probe for HTTP reachability" },
        lang: { type: "string", enum: ["ko", "en"], description: "Diagnostic output language (default en)" }
      }
    }
  },
  {
    name: "proofrun_check",
    description:
      "Run a zero-config single-URL visual load, HTTP status, broken image, horizontal overflow, console/network, and non-blank pixel check using local Chrome CDP.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Target http/https URL (defaults to url/afterUrl in proofrun.config.json)" },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" },
        outDir: { type: "string", description: "Optional output directory (defaults to .proofrun/check)" },
        mobile: { type: "boolean", description: "Include mobile viewport (390x844) when viewports is omitted (default true)" },
        viewports: {
          oneOf: [
            { type: "string" },
            { type: "array", items: { type: "string" } }
          ],
          description: "Optional custom viewport matrix (e.g. 'mobile:375x812,tablet:768x1024,1440x900')"
        },
        lang: { type: "string", enum: ["ko", "en"], description: "Report language (default en)" },
        waitMs: { type: "number", minimum: 0, description: "Optional post-load settle wait in milliseconds" },
        timeoutMs: { type: "number", minimum: 1000, description: "Optional navigation timeout in milliseconds" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        checkKeyboard: { type: "boolean", description: "Run live Tab keyboard focus-order and focus-trap audit via Chrome CDP (default false)" },
        strictSecurityProbes: { type: "boolean", description: "Enforce strict insecure HTTP form checks on HTTP targets (default false)" },
        strictSlop: { type: "boolean", description: "Fail check when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"], description: "Emulate network throttling via Chrome CDP (e.g. fast-3g, slow-3g, 4g)" },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme via Chrome CDP" },
        retries: { type: "integer", minimum: 0, maximum: 5, description: "Auto-retry attempts on transient failure (0-5, default 0)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" }
      }
    }
  },
  {
    name: "proofrun_fix_prompt",
    description:
      "Compile a deterministic, pixel-coordinate and selector-grounded AI Fix Prompt from a ProofRun compare.json, audit.json, portfolio.json, monitor.json, links.json, or evidence.json manifest.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        manifestPath: { type: "string", description: "Optional path to compare.json, audit.json, portfolio.json, monitor.json, links.json, or evidence.json (falls back to .proofrun/*)" },
        manifest: { type: "object", description: "Optional inline ProofRun compare/audit/portfolio manifest object" },
        tool: { type: "string", enum: ["universal", "cursor", "lovable", "v0", "claude-code"], description: "Target AI coding assistant format" },
        lang: { type: "string", enum: ["ko", "en"], description: "Prompt language (default from config or en)" },
        repo: { type: "string", description: "Target Git repository path (defaults to server repo/cwd)" }
      }
    }
  },
  {
    name: "proofrun_monitor",
    description:
      "Run a continuous production SLA monitor check, append to .proofrun/monitor/history.json, auto-chain the prior run as baselineAudit, and fire Slack/Discord/Webhook alerts on regressions or PASS<->FAIL transitions.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        afterUrl: { type: "string", description: "Target URL (defaults to url/afterUrl in proofrun.config.json)" },
        routes: { type: "array", items: { type: "string" }, description: "Optional routes to monitor" },
        discover: { type: "boolean", description: "Auto-discover same-origin links" },
        sitemap: { oneOf: [{ type: "boolean" }, { type: "string" }], description: "Auto-discover routes from sitemap.xml" },
        maxRoutes: { type: "integer", minimum: 1, maximum: 20 },
        minScore: { type: "number", minimum: 0, maximum: 100 },
        maxScoreDrop: { type: "number", minimum: 0, maximum: 100 },
        brand: { type: "string" },
        client: { type: "string" },
        mobile: { type: "boolean" },
        checkKeyboard: { type: "boolean" },
        probeSecurity: { type: "boolean" },
        strictSecurityProbes: { type: "boolean" },
        strictSlop: { type: "boolean", description: "Fail check when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"] },
        viewports: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        storageState: { type: "string" },
        receipt: { type: "boolean" },
        sarif: { type: "boolean" },
        webhookUrl: { type: "string" },
        notifyOn: { type: "string", enum: ["fail", "change", "always", "never"] },
        retries: { type: "integer", minimum: 0, maximum: 5 },
        lang: { type: "string", enum: ["ko", "en"] },
        outDir: { type: "string" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_issue",
    description:
      "Create a GitHub Issue or Linear ticket from a ProofRun audit.json, compare.json, portfolio.json, monitor.json, links.json, or evidence.json manifest with the compiled AI Fix Prompt attached.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        manifestPath: { type: "string", description: "Optional path to audit.json, compare.json, portfolio.json, monitor.json, links.json, or evidence.json" },
        target: { type: "string", enum: ["github", "linear"] },
        teamId: { type: "string", description: "Linear team ID (or LINEAR_TEAM_ID env)" },
        title: { type: "string" },
        labels: { type: "array", items: { type: "string" } },
        tool: { type: "string", enum: ["universal", "lovable", "v0", "cursor", "claude-code"] },
        lang: { type: "string", enum: ["ko", "en"] },
        dryRun: { type: "boolean" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_flow",
    description:
      "Replay a ProofRun resilient semantic flow JSON (recorded via Chrome Extension or authored in PBP v1) in local Chrome CDP, verify checkpoints, and export idiomatic Playwright TypeScript (.spec.ts).",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        flowPath: { type: "string", description: "Path to a proofrun-flow JSON file" },
        flow: { type: "object", description: "Inline proofrun-flow JSON object" },
        baseUrl: { type: "string", description: "Optional override startUrl" },
        mobile: { type: "boolean", description: "Also replay on mobile viewport (default true)" },
        viewports: { oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }] },
        checkKeyboard: { type: "boolean" },
        probeSecurity: { type: "boolean" },
        strictSecurityProbes: { type: "boolean" },
        baselineFlow: { type: "string", description: "Baseline flow output directory for pixel visual regression diff on checkpoints" },
        maxDiffRatio: { type: "number", minimum: 0, maximum: 1, description: "Max allowed visual diff ratio per checkpoint (default 0.01)" },
        ignoreAntialiasing: { type: "boolean", description: "Ignore sub-pixel anti-aliasing differences when diffing against baselineFlow" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"], description: "Emulate network throttling via Chrome CDP" },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme via Chrome CDP" },
        retries: { type: "integer", minimum: 0, maximum: 5, description: "Auto-retry attempts on transient failure (0-5, default 0)" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        receipt: { type: "boolean" },
        brand: { type: "string" },
        client: { type: "string" },
        lang: { type: "string", enum: ["ko", "en"] },
        outDir: { type: "string" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_links",
    description:
      "Crawl same-origin pages and verify every internal link, image, stylesheet, script (and optional external link) for HTTP 4xx/5xx or broken assets with SSRF protection, HTML report, SARIF, and AI fix prompt.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Entry http(s) URL to crawl (defaults to proofrun.config.json url)" },
        maxPages: { type: "integer", minimum: 1, maximum: 50, description: "Max same-origin HTML pages to crawl (default 15)" },
        maxLinks: { type: "integer", minimum: 1, maximum: 200, description: "Max total links/assets to check (default 120)" },
        checkExternal: { type: "boolean", description: "Also check external links (default false)" },
        sarif: { type: "boolean" },
        receipt: { type: "boolean" },
        brand: { type: "string" },
        client: { type: "string" },
        lang: { type: "string", enum: ["ko", "en"] },
        outDir: { type: "string" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_launch_readiness",
    description:
      "Inspect /robots.txt (staging Disallow: / blocks, Sitemap directives) and /llms.txt AI-agent discoverability once per origin for production launch readiness.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Target http(s) URL or origin (defaults to proofrun.config.json url)" },
        strict: { type: "boolean", description: "Inspect localhost/127.0.0.1 URLs instead of skipping (default false)" },
        strictSecurityProbes: { type: "boolean", description: "Alias for strict (inherits proofrun.config.json strictSecurityProbes)" },
        timeoutMs: { type: "integer", minimum: 100, maximum: 10000, description: "Per-request timeout in ms (default 3000)" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_card",
    description:
      "Generate a 1200x630 shareable white-label QA summary card (qa-card.svg) from a ProofRun audit.json, compare.json, portfolio.json, monitor.json, links.json, or evidence.json manifest.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        manifestPath: { type: "string", description: "Optional manifest path (falls back to .proofrun/*)" },
        outPath: { type: "string", description: "Optional output SVG path (defaults to qa-card.svg next to manifest)" },
        theme: { type: "string", enum: ["light", "dark"] },
        brand: { type: "string" },
        client: { type: "string" },
        lang: { type: "string", enum: ["ko", "en"] },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_sarif",
    description:
      "Generate an OASIS SARIF 2.1.0 report (results.sarif) from a ProofRun audit.json, compare.json, portfolio.json, monitor.json, links.json, or evidence.json manifest for GitHub Code Scanning.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        manifestPath: { type: "string", description: "Optional manifest path (falls back to .proofrun/*)" },
        outPath: { type: "string", description: "Optional output SARIF path (defaults to results.sarif next to manifest)" },
        baseUri: { type: "string", description: "Optional base URI for SARIF artifact locations" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_batch",
    description:
      "Audit multiple URLs (up to 20 sites, optional 'Client | https://...' labels) in one run and compile a white-label executive agency portfolio (HTML, QA Card SVG, optional SHA-256 receipt & SARIF) plus a unified cross-site AI Fix Prompt.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      required: ["urls"],
      properties: {
        urls: {
          type: "array",
          minItems: 1,
          maxItems: 20,
          items: { type: "string" },
          description: "Target http(s) URLs or 'Client Name | https://...' entries"
        },
        brand: { type: "string" },
        title: { type: "string" },
        minScore: { type: "number", minimum: 0, maximum: 100 },
        mobile: { type: "boolean" },
        viewports: { type: "string", description: "Comma-separated breakpoint matrix e.g. desktop:1280x800,tablet:768x1024,mobile:390x844" },
        checkKeyboard: { type: "boolean" },
        probeSecurity: { type: "boolean" },
        strictSecurityProbes: { type: "boolean" },
        strictSlop: { type: "boolean", description: "Fail batch audit targets when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"] },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme via Chrome CDP" },
        retries: { type: "integer", minimum: 0, maximum: 5, description: "Auto-retry attempts on transient failure (0-5, default 0)" },
        storageState: { type: "string", description: "Optional path to Playwright-compatible storageState JSON (cookies + localStorage; values redacted)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        receipt: { type: "boolean" },
        sarif: { type: "boolean" },
        webhookUrl: { type: "string" },
        notifyOn: { type: "string", enum: ["fail", "always", "never"] },
        targetTool: { type: "string", enum: ["universal", "lovable", "v0", "cursor", "claude-code"] },
        lang: { type: "string", enum: ["ko", "en"] },
        outDir: { type: "string" },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_badge",
    description:
      "Generate an accessible shields-style ProofRun status SVG badge (badge.svg) from a ProofRun audit.json, compare.json, portfolio.json, monitor.json, links.json, or evidence.json manifest.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        manifestPath: { type: "string", description: "Optional manifest path (falls back to .proofrun/*)" },
        outPath: { type: "string", description: "Optional output SVG path (defaults to badge.svg next to manifest)" },
        label: { type: "string", description: "Optional custom badge label (default ProofRun)" },
        style: { type: "string", enum: ["flat", "flat-square"] },
        repo: { type: "string" }
      }
    }
  },
  {
    name: "proofrun_ship",
    description:
      "Run the unified 1-command Pre-Launch Ship Gate (Site Audit + Broken Link Crawler + robots.txt/llms.txt Launch Readiness + Social Share Preview) and return a 5-pillar SHIP_READY / DO_NOT_SHIP verdict, SHA-256 receipt, and combined AI Fix Prompt.",
    inputSchema: {
      type: "object",
      additionalProperties: false,
      properties: {
        url: { type: "string", description: "Target http(s) URL (defaults to proofrun.config.json url)" },
        routes: { type: "array", items: { type: "string" } },
        discover: { type: "boolean" },
        sitemap: { type: "boolean" },
        maxRoutes: { type: "integer", minimum: 1, maximum: 50 },
        maxPages: { type: "integer", minimum: 1, maximum: 50 },
        checkExternalLinks: { type: "boolean" },
        minScore: { type: "number", minimum: 0, maximum: 100 },
        mobile: { type: "boolean" },
        viewports: { type: "string", description: "Comma-separated breakpoint matrix e.g. desktop:1280x800,tablet:768x1024,mobile:390x844" },
        checkKeyboard: { type: "boolean" },
        probeSecurity: { type: "boolean" },
        strictSecurityProbes: { type: "boolean" },
        strictSlop: { type: "boolean", description: "Block ship gate (DO_NOT_SHIP) when AI slop or UI clutter findings are detected (default false)" },
        throttle: { type: "string", enum: ["none", "4g", "fast-3g", "slow-3g", "offline"] },
        colorScheme: { type: "string", enum: ["light", "dark"], description: "Emulate prefers-color-scheme via Chrome CDP" },
        retries: { type: "integer", minimum: 0, maximum: 5, description: "Auto-retry attempts on transient failure (0-5, default 0)" },
        maskSelectors: { type: "array", items: { type: "string" }, description: "CSS selectors to mask before screenshot" },
        ignoreSelectors: { type: "array", items: { type: "string" }, description: "Alias for maskSelectors: CSS selectors to ignore/mask before screenshot" },
        storageState: { type: "string" },
        webhookUrl: { type: "string" },
        notifyOn: { type: "string", enum: ["fail", "always", "never"] },
        brand: { type: "string" },
        client: { type: "string" },
        targetTool: { type: "string", enum: ["universal", "lovable", "v0", "cursor", "claude-code"] },
        receipt: { type: "boolean" },
        sarif: { type: "boolean" },
        lang: { type: "string", enum: ["ko", "en"] },
        outDir: { type: "string" },
        repo: { type: "string" }
      }
    }
  }
]);

const DEFAULT_TAIL_MANIFEST_CANDIDATES = [
  [".proofrun", "portfolio", "portfolio.json"],
  [".proofrun", "batch", "portfolio.json"],
  [".proofrun", "ship", "ship.json"],
  [".proofrun", "ship", "audit", "audit.json"],
  [".proofrun", "monitor", "monitor.json"],
  [".proofrun", "links", "links.json"],
  [".proofrun", "evidence.json"]
];

function resolveDefaultManifestPath(repo, preferredFirst = "audit") {
  const head = preferredFirst === "compare"
    ? [[".proofrun", "compare", "compare.json"], [".proofrun", "audit", "audit.json"]]
    : [[".proofrun", "audit", "audit.json"], [".proofrun", "compare", "compare.json"]];
  const candidates = [...head, ...DEFAULT_TAIL_MANIFEST_CANDIDATES].map((parts) => join(repo, ...parts));
  return candidates.find((p) => existsSync(p)) ?? null;
}

export async function inspectEvidenceStatus(options = {}) {
  const repo = resolve(options.repo ?? process.cwd());
  const evidencePath = options.evidence
    ? resolve(repo, String(options.evidence))
    : await resolveLatestProofPath(repo);
  const current = await computeFingerprint(repo);

  let evidence;
  try {
    evidence = JSON.parse(await readFile(evidencePath, "utf8"));
  } catch {
    return {
      status: "MISSING",
      evidencePath,
      repo,
      reason: `No verification evidence found at ${evidencePath}`,
      current
    };
  }

  const verify = RECORD_KINDS.has(evidence.kind)
    ? await verifyRecordedEvidence(evidencePath, repo)
    : await verifyEvidence(evidencePath, repo);

  const changedFiles = (current.workingTreeStatus || "")
    .split("\n")
    .filter(Boolean)
    .map((line) => line.slice(3).trim());

  let status = "FRESH";
  if (evidence.status !== "PASSED") status = "FAILED";
  else if (verify.status !== "FRESH") status = "STALE";

  return {
    status,
    evidenceStatus: evidence.status ?? "UNKNOWN",
    freshness: verify.status,
    kind: evidence.kind ?? "unknown",
    name: evidence.name ?? null,
    evidencePath,
    repo,
    expected: verify.expected,
    current: verify.current ?? current,
    changedFiles,
    summary: evidence.summary ?? null
  };
}

function resolveSelectorList(args = {}, config = {}) {
  const hasExplicit = Array.isArray(args.maskSelectors) || Array.isArray(args.ignoreSelectors);
  const raw = hasExplicit
    ? [...(Array.isArray(args.maskSelectors) ? args.maskSelectors : []), ...(Array.isArray(args.ignoreSelectors) ? args.ignoreSelectors : [])]
    : [...(Array.isArray(config.maskSelectors) ? config.maskSelectors : []), ...(Array.isArray(config.ignoreSelectors) ? config.ignoreSelectors : [])];
  return [...new Set(raw.map((s) => String(s).trim()).filter(Boolean))];
}

export async function callMcpTool(name, args = {}, defaults = {}) {
  const defaultRepo = resolve(defaults.repo ?? process.cwd());

  if (name === "proofrun_record") {
    if (!Array.isArray(args.command) || args.command.length === 0 || !args.command.every((x) => typeof x === "string" && x.length > 0)) {
      throw new Error("proofrun_record requires `command` as a non-empty array of strings");
    }
    const repo = resolve(args.repo ?? defaultRepo);
    const out = args.out ? resolve(repo, String(args.out)) : join(repo, ".proofrun");
    const { manifest, manifestPath } = await recordCommand(args.command, {
      repo,
      out,
      name: args.name,
      timeoutMs: args.timeoutMs
    });
    const step = manifest.steps?.[0] ?? {};
    return {
      status: manifest.status,
      exitCode: step.exitCode ?? 0,
      durationMs: step.durationMs ?? 0,
      mutatedDuringRun: manifest.mutatedDuringRun,
      evidencePath: manifestPath,
      fingerprint: manifest.fingerprint,
      stdoutTail: step.stdoutTail ?? "",
      stderrTail: step.stderrTail ?? ""
    };
  }

  if (name === "proofrun_status") {
    return inspectEvidenceStatus({
      repo: args.repo ?? defaultRepo,
      evidence: args.evidence
    });
  }

  if (name === "proofrun_gate") {
    const repo = resolve(args.repo ?? defaultRepo);
    const evidencePath = args.evidence ? resolve(repo, String(args.evidence)) : join(repo, ".proofrun", "evidence.json");
    let parsed = null;
    try {
      parsed = JSON.parse(await readFile(evidencePath, "utf8"));
    } catch {
      parsed = null;
    }

    if (!parsed || RECORD_KINDS.has(parsed.kind)) {
      const verdict = await evaluateClaudeHook(
        { hook_event_name: "Stop", cwd: repo },
        { event: "Stop", repo, evidence: evidencePath, strictStop: true, requireCleanTree: Boolean(args.requireCleanTree) }
      );
      return {
        allow: verdict.allow,
        decision: verdict.allow ? "ALLOW" : "BLOCK",
        status: verdict.status,
        reason: verdict.reason,
        evidencePath
      };
    }

    const report = await gateEvidence(evidencePath, repo, {
      requireFresh: true,
      requireMedia: args.requireMedia ?? true
    });
    return {
      allow: report.decision === "ALLOW",
      decision: report.decision,
      status: report.decision,
      reason: report.blocking.length ? `Blocked by: ${report.blocking.join(", ")}` : "All gate policies passed",
      blocking: report.blocking,
      warnings: report.warnings,
      checks: report.checks,
      evidencePath
    };
  }

  if (name === "proofrun_pixel_check") {
    if (typeof args.path !== "string" || !args.path.trim()) {
      throw new Error("proofrun_pixel_check requires `path`");
    }
    const repo = resolve(args.repo ?? defaultRepo);
    return analyzePngFile(resolve(repo, args.path), {
      blankDominantThreshold: args.blankDominantThreshold,
      blankStdDevThreshold: args.blankStdDevThreshold
    });
  }

  if (name === "proofrun_pixel_diff") {
    if (typeof args.beforePath !== "string" || typeof args.afterPath !== "string") {
      throw new Error("proofrun_pixel_diff requires `beforePath` and `afterPath`");
    }
    const repo = resolve(args.repo ?? defaultRepo);
    return diffPngFiles(resolve(repo, args.beforePath), resolve(repo, args.afterPath), {
      channelTolerance: args.channelTolerance,
      maxDiffRatio: args.maxDiffRatio,
      ignoreAntialiasing: Boolean(args.ignoreAntialiasing)
    });
  }

  if (name === "proofrun_baseline") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config } = await loadProofRunConfig({ repo, configPath: args.configPath ?? null });
    const url = typeof args.url === "string" && args.url.trim()
      ? args.url.trim()
      : (config.beforeUrl || config.url || config.afterUrl || "");
    if (!url) {
      throw new Error("proofrun_baseline requires `url` (or `url` in proofrun.config.json)");
    }
    const saved = await captureVisualBaseline(url, {
      repo,
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : null,
      mobile: args.mobile !== undefined ? Boolean(args.mobile) : (config.mobile !== undefined ? config.mobile : true),
      viewports: args.viewports ?? config.viewports ?? null,
      freezeAnimations: args.freezeAnimations !== undefined ? Boolean(args.freezeAnimations) : Boolean(config.freezeAnimations),
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(config.checkKeyboard),
      maskSelectors: resolveSelectorList(args, config),
      clickSelectors: Array.isArray(args.clickSelectors) ? args.clickSelectors : (config.clickSelectors ?? []),
      flowSteps: Array.isArray(args.flowSteps) ? args.flowSteps : (config.flowSteps ?? []),
      extraHeaders: args.headers ?? args.extraHeaders ?? null,
      cookies: Array.isArray(args.cookies) ? args.cookies : [],
      storageState: args.storageState ?? config.storageState ?? null,
      colorScheme: args.colorScheme ?? config.colorScheme ?? null,
      launcher: defaults.launcher ?? null
    });
    return {
      ok: true,
      url: saved.manifest.url,
      baselinePath: saved.baselinePath,
      browser: saved.manifest.runtime.browser,
      surfaces: saved.manifest.surfaces.map((s) => ({ id: s.id, status: s.status, overflowPx: s.overflowPx }))
    };
  }

  if (name === "proofrun_compare") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config } = await loadProofRunConfig({ repo, configPath: args.configPath ?? null });
    const afterUrl = typeof args.afterUrl === "string" && args.afterUrl.trim()
      ? args.afterUrl.trim()
      : (config.afterUrl || config.url || "");
    if (!afterUrl) {
      throw new Error("proofrun_compare requires `afterUrl` (or `afterUrl`/`url` in proofrun.config.json)");
    }
    const effectiveLang = (args.lang ?? config.lang) === "ko" ? "ko" : "en";
    const outDir = args.outDir ? resolve(repo, String(args.outDir)) : (config.outDir ? resolve(repo, String(config.outDir)) : undefined);
    const result = await runVisualCompare({
      beforeUrl: args.beforeUrl || config.beforeUrl || null,
      afterUrl,
      repo,
      ...(outDir ? { outDir } : {}),
      mobile: args.mobile !== undefined ? Boolean(args.mobile) : (config.mobile !== undefined ? config.mobile : true),
      viewports: args.viewports ?? config.viewports ?? null,
      fullPage: args.fullPage !== undefined ? Boolean(args.fullPage) : Boolean(config.fullPage),
      maxDiffRatio: typeof args.maxDiffRatio === "number" ? args.maxDiffRatio : (config.maxDiffRatio ?? null),
      freezeAnimations: args.freezeAnimations !== undefined ? Boolean(args.freezeAnimations) : Boolean(config.freezeAnimations),
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(config.checkKeyboard),
      probeSecurity: args.probeSecurity !== undefined ? Boolean(args.probeSecurity) : Boolean(config.probeSecurity),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(config.strictSecurityProbes),
      strictSlop: args.strictSlop !== undefined ? Boolean(args.strictSlop) : Boolean(config.strictSlop),
      throttle: args.throttle ?? config.throttle ?? null,
      maskSelectors: resolveSelectorList(args, config),
      clickSelectors: Array.isArray(args.clickSelectors) ? args.clickSelectors : (config.clickSelectors ?? []),
      flowSteps: Array.isArray(args.flowSteps) ? args.flowSteps : (config.flowSteps ?? []),
      extraHeaders: args.headers ?? args.extraHeaders ?? null,
      cookies: Array.isArray(args.cookies) ? args.cookies : [],
      storageState: args.storageState ?? config.storageState ?? null,
      ignoreAntialiasing: args.ignoreAntialiasing !== undefined ? Boolean(args.ignoreAntialiasing) : Boolean(config.ignoreAntialiasing),
      colorScheme: args.colorScheme ?? config.colorScheme ?? null,
      lang: effectiveLang,
      launcher: defaults.launcher ?? null
    });
    return {
      verdict: result.verdict,
      reportPath: result.reportPath,
      prPath: result.prPath,
      prMarkdown: effectiveLang === "ko" ? result.prMarkdownKo : result.prMarkdownEn,
      fixPrompt: result.manifest.fixPrompt?.[effectiveLang] ?? result.manifest.fixPrompt?.en ?? null,
      surfaces: result.manifest.surfaces.map((s) => ({
        id: s.id,
        ok: s.ok,
        diffPercent: s.diffPercent,
        aaPixels: s.aaPixels ?? 0,
        diffBounds: s.diffBounds,
        diffRegions: s.diffRegions ?? [],
        regionSummary: s.regionSummary,
        overflowPx: s.overflowPx,
        domAudit: s.domAudit,
        issues: s.issues
      }))
    };
  }

  if (name === "proofrun_audit") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config } = await loadProofRunConfig({ repo, configPath: args.configPath ?? null });
    const afterUrl = typeof args.afterUrl === "string" && args.afterUrl.trim()
      ? args.afterUrl.trim()
      : (config.afterUrl || config.url || "");
    if (!afterUrl) {
      throw new Error("proofrun_audit requires `afterUrl` (or `afterUrl`/`url` in proofrun.config.json)");
    }
    const effectiveLang = (args.lang ?? config.lang) === "ko" ? "ko" : "en";
    const rawBaselineAudit = args.baselineAudit ?? config.baselineAudit ?? null;
    const baselineAudit = typeof rawBaselineAudit === "string" && rawBaselineAudit.trim()
      ? resolve(repo, rawBaselineAudit.trim())
      : rawBaselineAudit;
    const result = await runSiteAudit({
      beforeUrl: args.beforeUrl || config.beforeUrl || null,
      afterUrl,
      routes: Array.isArray(args.routes) ? args.routes : (config.routes ?? null),
      discover: args.discover !== undefined ? Boolean(args.discover) : Boolean(config.discover),
      sitemap: args.sitemap !== undefined ? args.sitemap : (config.sitemap ?? false),
      maxRoutes: typeof args.maxRoutes === "number" ? args.maxRoutes : (config.maxRoutes ?? 5),
      minScore: typeof args.minScore === "number" ? args.minScore : (config.minScore ?? null),
      baselineAudit,
      baselineTag: args.baselineTag ?? config.baselineTag ?? null,
      maxScoreDrop: typeof args.maxScoreDrop === "number" ? args.maxScoreDrop : (config.maxScoreDrop ?? null),
      retries: typeof args.retries === "number" ? args.retries : (config.retries ?? 0),
      sarif: args.sarif !== undefined ? Boolean(args.sarif) : Boolean(config.sarif),
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : Boolean(config.receipt),
      webhookUrl: args.webhookUrl ?? config.webhookUrl ?? config.webhook ?? null,
      notifyOn: args.notifyOn ?? config.notifyOn ?? "fail",
      explore: args.explore !== undefined ? Boolean(args.explore) : Boolean(config.explore),
      maxExploreStates: typeof args.maxExploreStates === "number" ? args.maxExploreStates : (config.maxExploreStates ?? 4),
      themes: args.themes ?? config.themes ?? null,
      repo,
      mobile: args.mobile !== undefined ? Boolean(args.mobile) : (config.mobile !== undefined ? config.mobile : true),
      viewports: args.viewports ?? config.viewports ?? null,
      freezeAnimations: args.freezeAnimations !== undefined ? Boolean(args.freezeAnimations) : Boolean(config.freezeAnimations),
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(config.checkKeyboard),
      probeSecurity: args.probeSecurity !== undefined ? Boolean(args.probeSecurity) : Boolean(config.probeSecurity),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(config.strictSecurityProbes),
      strictSlop: args.strictSlop !== undefined ? Boolean(args.strictSlop) : Boolean(config.strictSlop),
      throttle: args.throttle ?? config.throttle ?? null,
      maskSelectors: resolveSelectorList(args, config),
      clickSelectors: Array.isArray(args.clickSelectors) ? args.clickSelectors : (config.clickSelectors ?? []),
      flowSteps: Array.isArray(args.flowSteps) ? args.flowSteps : (config.flowSteps ?? []),
      extraHeaders: args.headers ?? args.extraHeaders ?? null,
      cookies: Array.isArray(args.cookies) ? args.cookies : [],
      storageState: args.storageState ?? config.storageState ?? null,
      ignoreAntialiasing: args.ignoreAntialiasing !== undefined ? Boolean(args.ignoreAntialiasing) : Boolean(config.ignoreAntialiasing),
      colorScheme: args.colorScheme ?? config.colorScheme ?? null,
      brand: args.brand ?? config.brand ?? null,
      client: args.client ?? config.client ?? null,
      lang: effectiveLang,
      launcher: defaults.launcher ?? null
    });
    return {
      verdict: result.verdict,
      healthScore: result.healthScore,
      grade: result.grade,
      ...(result.attempts > 1 ? { attempts: result.attempts, flakyRecovered: result.flakyRecovered } : {}),
      ...(result.manifest.branding ? { branding: result.manifest.branding } : {}),
      ...(typeof result.manifest.minScore === "number" ? { minScore: result.manifest.minScore, gatePassed: result.manifest.gatePassed } : {}),
      ...(result.manifest.scoreComparison ? { scoreComparison: result.manifest.scoreComparison } : {}),
      ...(result.manifest.sitemapDiscovery ? { sitemapDiscovery: result.manifest.sitemapDiscovery } : {}),
      auditPath: result.auditPath,
      scorecardPath: result.scorecardPath,
      badgePath: result.badgePath ?? null,
      cardPath: result.cardPath ?? null,
      ...(result.notification ? { notification: result.notification } : {}),
      ...(result.sarifPath ? { sarifPath: result.sarifPath } : {}),
      ...(result.receiptPath ? { receiptPath: result.receiptPath } : {}),
      ...(result.signoffHtmlPath ? { signoffHtmlPath: result.signoffHtmlPath } : {}),
      prPath: result.prPath,
      fixPrompt: result.manifest.fixPrompt?.[effectiveLang] ?? result.manifest.fixPrompt?.en ?? null,
      routes: result.manifest.routes.map((r) => ({
        route: r.route,
        verdict: r.verdict,
        ...(r.exploreSummary ? { exploreSummary: r.exploreSummary } : {}),
        surfaces: r.surfaces.map((s) => ({
          id: s.id,
          ok: s.ok,
          diffPercent: s.diffPercent,
          aaPixels: s.aaPixels ?? 0,
          diffRegions: s.diffRegions ?? [],
          overflowPx: s.overflowPx,
          domAudit: s.domAudit,
          issues: s.issues,
          annotations: s.annotations ?? [],
          annotatedScreenshot: s.annotatedScreenshot ?? null
        }))
      }))
    };
  }

  if (name === "proofrun_verify_receipt") {
    const repo = resolve(args.repo ?? defaultRepo);
    let payload = args.receipt;
    let receiptPath = null;
    if (payload === undefined) {
      if (typeof args.receiptPath === "string" && args.receiptPath.trim()) {
        receiptPath = resolve(repo, args.receiptPath.trim());
      } else {
        receiptPath = discoverSignoffReceiptPath(repo);
      }
      if (!receiptPath) {
        throw new Error("proofrun_verify_receipt could not find a signoff receipt; pass `receiptPath` or `receipt`");
      }
      payload = JSON.parse(await readFile(receiptPath, "utf8"));
    }
    const result = verifySignOffReceipt(payload);
    return {
      ...result,
      ...(receiptPath ? { receiptPath } : {})
    };
  }

  if (name === "proofrun_portfolio") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const explicitPaths = Array.isArray(args.paths) ? args.paths.map((p) => resolve(repo, String(p))) : [];
    const inputPaths = explicitPaths.length > 0 ? explicitPaths : await discoverPortfolioManifestPaths(repo);
    if (inputPaths.length === 0) {
      throw new Error("proofrun_portfolio requires a non-empty `paths` array or existing .proofrun/* manifests");
    }
    const outDir = args.outDir ? resolve(repo, String(args.outDir)) : join(repo, ".proofrun", "portfolio");
    const effectiveLang = args.lang ?? cfg.lang ?? "en";
    const res = await generatePortfolioFromPaths(inputPaths, {
      outDir,
      brand: args.brand ?? cfg.brand ?? null,
      title: args.title ?? null,
      lang: effectiveLang === "ko" ? "ko" : "en",
      minScore: typeof args.minScore === "number" ? args.minScore : (typeof cfg.minScore === "number" ? cfg.minScore : null),
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : Boolean(cfg.receipt),
      sarif: args.sarif !== undefined ? Boolean(args.sarif) : Boolean(cfg.sarif),
      webhookUrl: args.webhookUrl ?? cfg.webhookUrl ?? cfg.webhook ?? null,
      notifyOn: args.notifyOn ?? cfg.notifyOn ?? "fail"
    });
    return {
      verdict: res.report.verdict,
      ...(typeof res.report.minScore === "number" ? { minScore: res.report.minScore, gatePassed: res.report.gatePassed } : {}),
      averageScore: res.report.averageScore,
      overallGrade: res.report.overallGrade,
      projectCount: res.report.projectCount,
      passCount: res.report.passCount,
      failCount: res.report.failCount,
      passRate: res.report.passRate,
      verifiedReceiptsCount: res.report.verifiedReceiptsCount,
      invalidReceiptsCount: res.report.invalidReceiptsCount,
      jsonPath: res.jsonPath,
      htmlPath: res.htmlPath,
      markdownPath: res.markdownPath,
      cardPath: res.cardPath,
      badgePath: res.badgePath,
      ...(res.sarifPath ? { sarifPath: res.sarifPath } : {}),
      ...(res.receiptPath ? { receiptPath: res.receiptPath } : {}),
      ...(res.receiptHtmlPath ? { receiptHtmlPath: res.receiptHtmlPath } : {}),
      ...(res.notification ? { notification: res.notification } : {}),
      projects: res.report.projects
    };
  }

  if (name === "proofrun_doctor") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({
      repo,
      ...(args.configPath ? { configPath: args.configPath } : {})
    }).catch(() => ({ config: {} }));
    const report = await runDoctor({
      repo,
      configPath: args.configPath ?? null,
      checkUrl: Boolean(args.checkUrl),
      targetUrl: args.targetUrl ?? null,
      lang: (args.lang ?? cfg.lang) === "ko" ? "ko" : "en"
    });
    return {
      ...report,
      summary: formatDoctorReport(report)
    };
  }

  if (name === "proofrun_check") {
    const repo = resolve(args.repo ?? defaultRepo);
    let cfg = {};
    try {
      cfg = (await loadProofRunConfig({ repo })).config || {};
    } catch {}
    const targetUrl = args.url ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) {
      throw new Error("proofrun_check requires `url` (or `url`/`afterUrl` in proofrun.config.json)");
    }
    const outDir = args.outDir ? resolve(repo, String(args.outDir)) : join(repo, ".proofrun", "check");
    const res = await runUrlCheck(targetUrl, {
      repo,
      outDir,
      mobile: args.mobile !== undefined ? Boolean(args.mobile) : (cfg.mobile !== false),
      viewports: args.viewports ?? cfg.viewports ?? null,
      lang: args.lang ?? cfg.lang ?? "en",
      waitMs: typeof args.waitMs === "number" ? args.waitMs : 0,
      timeoutMs: typeof args.timeoutMs === "number" ? args.timeoutMs : 30000,
      storageState: args.storageState ?? cfg.storageState ?? null,
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(cfg.checkKeyboard),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(cfg.strictSecurityProbes),
      strictSlop: args.strictSlop !== undefined ? Boolean(args.strictSlop) : Boolean(cfg.strictSlop),
      throttle: args.throttle ?? cfg.throttle ?? null,
      colorScheme: args.colorScheme ?? cfg.colorScheme ?? null,
      retries: typeof args.retries === "number" ? args.retries : (cfg.retries ?? 0),
      maskSelectors: resolveSelectorList(args, cfg),
      launcher: defaults.launcher
    });
    return {
      verdict: res.verdict,
      status: res.manifest.status,
      url: res.manifest.url,
      evidencePath: res.evidencePath,
      reportPath: res.reportPath,
      summaryPath: res.summaryPath,
      counts: res.counts,
      steps: res.manifest.steps
    };
  }

  if (name === "proofrun_fix_prompt") {
    const repo = resolve(args.repo ?? defaultRepo);
    let cfg = {};
    try {
      cfg = (await loadProofRunConfig({ repo })).config || {};
    } catch {}
    let manifest = args.manifest;
    let manifestPath = null;
    if (manifest === undefined) {
      if (typeof args.manifestPath === "string" && args.manifestPath.trim()) {
        manifestPath = resolve(repo, args.manifestPath.trim());
      } else {
        manifestPath = resolveDefaultManifestPath(repo, "compare");
      }
      if (!manifestPath) {
        throw new Error("proofrun_fix_prompt could not find a manifest; pass `manifestPath` or `manifest`");
      }
      manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    }
    const compiled = buildFixPrompt(manifest, {
      lang: args.lang ?? cfg.lang ?? "en",
      targetTool: args.tool ?? cfg.targetTool ?? cfg.tool ?? "universal"
    });
    return {
      ...compiled,
      ...(manifestPath ? { manifestPath } : {})
    };
  }

  if (name === "proofrun_monitor") {
    const repo = resolve(args.repo ?? defaultRepo);
    return runMonitorCheck({
      afterUrl: args.afterUrl ?? null,
      routes: args.routes,
      discover: args.discover,
      sitemap: args.sitemap,
      maxRoutes: args.maxRoutes,
      minScore: args.minScore,
      maxScoreDrop: args.maxScoreDrop,
      brand: args.brand,
      client: args.client,
      mobile: args.mobile,
      checkKeyboard: args.checkKeyboard,
      probeSecurity: args.probeSecurity,
      strictSecurityProbes: args.strictSecurityProbes,
      strictSlop: args.strictSlop,
      throttle: args.throttle,
      viewports: args.viewports,
      ...(Array.isArray(args.maskSelectors) ? { maskSelectors: args.maskSelectors } : {}),
      ...(Array.isArray(args.ignoreSelectors) ? { ignoreSelectors: args.ignoreSelectors } : {}),
      storageState: args.storageState,
      receipt: args.receipt,
      sarif: args.sarif,
      webhookUrl: args.webhookUrl,
      notifyOn: args.notifyOn,
      retries: args.retries,
      lang: args.lang,
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : null,
      repo,
      launcher: defaults.launcher
    });
  }

  if (name === "proofrun_issue") {
    const repo = resolve(args.repo ?? defaultRepo);
    let cfg = {};
    try {
      cfg = (await loadProofRunConfig({ repo })).config || {};
    } catch {}
    let manifestPath = null;
    if (typeof args.manifestPath === "string" && args.manifestPath.trim()) {
      manifestPath = resolve(repo, args.manifestPath.trim());
    } else {
      manifestPath = resolveDefaultManifestPath(repo, "audit");
    }
    if (!manifestPath) {
      throw new Error("proofrun_issue could not find a manifest; pass `manifestPath`");
    }
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    return createIssueFromManifest(manifest, {
      target: args.target ?? "github",
      repo,
      teamId: args.teamId ?? null,
      title: args.title ?? null,
      labels: args.labels ?? [],
      lang: args.lang ?? cfg.lang ?? "en",
      tool: args.tool ?? cfg.targetTool ?? "universal",
      dryRun: Boolean(args.dryRun)
    });
  }

  if (name === "proofrun_flow") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const input = args.flow ?? (typeof args.flowPath === "string" && args.flowPath.trim() ? resolve(repo, args.flowPath.trim()) : null);
    if (!input) {
      throw new Error("proofrun_flow requires `flowPath` or inline `flow` object");
    }
    const res = await runFlowReplay(input, {
      baseUrl: args.baseUrl ?? cfg.url ?? cfg.afterUrl ?? null,
      repo,
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : null,
      mobile: args.mobile !== undefined ? Boolean(args.mobile) : (cfg.mobile ?? true),
      viewports: args.viewports ?? cfg.viewports ?? null,
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(cfg.checkKeyboard),
      probeSecurity: args.probeSecurity !== undefined ? Boolean(args.probeSecurity) : Boolean(cfg.probeSecurity),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(cfg.strictSecurityProbes),
      baselineFlow: typeof args.baselineFlow === "string" && args.baselineFlow.trim() ? resolve(repo, args.baselineFlow.trim()) : null,
      maxDiffRatio: args.maxDiffRatio !== undefined ? Number(args.maxDiffRatio) : 0.01,
      ignoreAntialiasing: Boolean(args.ignoreAntialiasing),
      throttle: args.throttle ?? cfg.throttle ?? null,
      colorScheme: args.colorScheme ?? cfg.colorScheme ?? null,
      retries: typeof args.retries === "number" ? args.retries : (cfg.retries ?? 0),
      storageState: args.storageState ?? cfg.storageState ?? null,
      maskSelectors: resolveSelectorList(args, cfg),
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : Boolean(cfg.receipt),
      brand: args.brand ?? cfg.brand ?? null,
      client: args.client ?? cfg.client ?? null,
      lang: args.lang ?? cfg.lang ?? "en",
      launcher: defaults.launcher
    });
    return {
      verdict: res.verdict,
      healthScore: res.healthScore,
      grade: res.grade,
      resultPath: res.resultPath,
      reportPath: res.reportPath,
      playwrightPath: res.playwrightPath,
      playwrightCode: res.playwrightCode,
      ...(res.receiptPath ? { receiptPath: res.receiptPath, signoffHtmlPath: res.signoffHtmlPath } : {}),
      surfaces: res.manifest.surfaces
    };
  }

  if (name === "proofrun_links") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const targetUrl = args.url ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) {
      throw new Error("proofrun_links requires `url` or `url` in proofrun.config.json");
    }
    const res = await runLinkAudit(targetUrl, {
      maxPages: args.maxPages ?? 15,
      maxLinks: args.maxLinks ?? 120,
      checkExternal: Boolean(args.checkExternal),
      sarif: args.sarif !== undefined ? Boolean(args.sarif) : Boolean(cfg.sarif),
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : Boolean(cfg.receipt),
      brand: args.brand ?? cfg.brand ?? null,
      client: args.client ?? cfg.client ?? null,
      lang: args.lang ?? cfg.lang ?? "en",
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : null,
      repo
    });
    return {
      verdict: res.verdict,
      healthScore: res.healthScore,
      grade: res.grade,
      pagesCrawled: res.pagesCrawled,
      linksChecked: res.linksChecked,
      brokenCount: res.brokenCount,
      resultPath: res.resultPath,
      reportPath: res.reportPath,
      ...(res.sarifPath ? { sarifPath: res.sarifPath } : {}),
      ...(res.receiptPath ? { receiptPath: res.receiptPath, signoffHtmlPath: res.signoffHtmlPath } : {}),
      brokenLinks: res.manifest.brokenLinks,
      fixPrompt: res.manifest.fixPrompt
    };
  }

  if (name === "proofrun_launch_readiness") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const targetUrl = args.url ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) {
      throw new Error("proofrun_launch_readiness requires `url` or `url` in proofrun.config.json");
    }
    return inspectLaunchReadiness({
      pageUrl: targetUrl,
      strict: args.strict !== undefined ? Boolean(args.strict) : (args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(cfg.strictSecurityProbes)),
      timeoutMs: args.timeoutMs ?? 3000
    });
  }

  if (name === "proofrun_card") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const manifestPath = typeof args.manifestPath === "string" && args.manifestPath.trim()
      ? resolve(repo, args.manifestPath.trim())
      : resolveDefaultManifestPath(repo, "audit");
    if (!manifestPath) {
      throw new Error("proofrun_card could not find a manifest; pass `manifestPath`");
    }
    const outPath = typeof args.outPath === "string" && args.outPath.trim()
      ? resolve(repo, args.outPath.trim())
      : join(dirname(manifestPath), "qa-card.svg");
    const res = await generateCardFromFile(manifestPath, {
      outPath,
      lang: args.lang ?? cfg.lang ?? "en",
      theme: args.theme ?? "light",
      brand: args.brand ?? cfg.brand ?? null,
      client: args.client ?? cfg.client ?? null
    });
    return {
      manifestPath,
      outPath: res.outPath,
      metrics: res.metrics,
      svgBytes: Buffer.byteLength(res.svg, "utf8")
    };
  }

  if (name === "proofrun_sarif") {
    const repo = resolve(args.repo ?? defaultRepo);
    const manifestPath = typeof args.manifestPath === "string" && args.manifestPath.trim()
      ? resolve(repo, args.manifestPath.trim())
      : resolveDefaultManifestPath(repo, "audit");
    if (!manifestPath) {
      throw new Error("proofrun_sarif could not find a manifest; pass `manifestPath`");
    }
    const outPath = typeof args.outPath === "string" && args.outPath.trim()
      ? resolve(repo, args.outPath.trim())
      : null;
    const res = await generateSarifFromFile(manifestPath, {
      outPath,
      baseUri: args.baseUri ?? null
    });
    return {
      manifestPath,
      outPath: res.outPath,
      resultCount: res.resultCount,
      ruleCount: res.sarif.runs?.[0]?.tool?.driver?.rules?.length ?? 0
    };
  }

  if (name === "proofrun_batch") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    if (!Array.isArray(args.urls) || args.urls.length === 0) {
      throw new Error("proofrun_batch requires a non-empty `urls` array");
    }
    const res = await runBatchAudit(args.urls, {
      repo,
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : join(repo, ".proofrun", "batch"),
      brand: args.brand ?? cfg.brand ?? null,
      title: args.title ?? null,
      minScore: args.minScore ?? cfg.minScore ?? null,
      mobile: args.mobile ?? cfg.mobile ?? true,
      viewports: args.viewports ?? cfg.viewports ?? null,
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : Boolean(cfg.checkKeyboard),
      probeSecurity: args.probeSecurity !== undefined ? Boolean(args.probeSecurity) : Boolean(cfg.probeSecurity),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(cfg.strictSecurityProbes),
      strictSlop: args.strictSlop !== undefined ? Boolean(args.strictSlop) : Boolean(cfg.strictSlop),
      throttle: args.throttle ?? cfg.throttle ?? null,
      colorScheme: args.colorScheme ?? cfg.colorScheme ?? null,
      retries: typeof args.retries === "number" ? args.retries : (cfg.retries ?? 0),
      storageState: args.storageState ?? cfg.storageState ?? null,
      maskSelectors: resolveSelectorList(args, cfg),
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : Boolean(cfg.receipt),
      sarif: args.sarif !== undefined ? Boolean(args.sarif) : Boolean(cfg.sarif),
      webhookUrl: args.webhookUrl ?? cfg.webhookUrl ?? cfg.webhook ?? null,
      notifyOn: args.notifyOn ?? cfg.notifyOn ?? "fail",
      targetTool: args.targetTool ?? cfg.targetTool ?? "universal",
      lang: args.lang ?? cfg.lang ?? "en",
      ...(defaults.launcher ? { launcher: defaults.launcher } : {})
    });
    return {
      verdict: res.verdict,
      averageScore: res.averageScore,
      overallGrade: res.overallGrade,
      passRate: res.passRate,
      siteCount: res.siteCount,
      passCount: res.passCount,
      failCount: res.failCount,
      batchPath: res.batchPath,
      portfolioPath: res.portfolioPath,
      htmlPath: res.htmlPath,
      cardPath: res.cardPath,
      ...(res.receiptPath ? { receiptPath: res.receiptPath, signoffHtmlPath: res.signoffHtmlPath } : {}),
      ...(res.sarifPath ? { sarifPath: res.sarifPath } : {}),
      ...(res.notification ? { notification: res.notification } : {}),
      fixPromptPath: res.fixPromptPath,
      fixPrompt: res.fixPrompt,
      sites: res.sites
    };
  }

  if (name === "proofrun_badge") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const manifestPath = typeof args.manifestPath === "string" && args.manifestPath.trim()
      ? resolve(repo, args.manifestPath.trim())
      : resolveDefaultManifestPath(repo, "audit");
    if (!manifestPath) {
      throw new Error("proofrun_badge could not find a manifest; pass `manifestPath`");
    }
    const outPath = typeof args.outPath === "string" && args.outPath.trim()
      ? resolve(repo, args.outPath.trim())
      : join(dirname(manifestPath), "badge.svg");
    const res = await generateBadgeFromFile(manifestPath, {
      outPath,
      label: args.label ?? cfg.brand ?? null,
      style: args.style ?? "flat"
    });
    return {
      manifestPath,
      outPath: res.outPath,
      metrics: res.metrics,
      svgBytes: Buffer.byteLength(res.svg, "utf8")
    };
  }

  if (name === "proofrun_ship") {
    const repo = resolve(args.repo ?? defaultRepo);
    const { config: cfg } = await loadProofRunConfig({ repo }).catch(() => ({ config: {} }));
    const targetUrl = args.url ?? cfg.url ?? cfg.afterUrl ?? null;
    if (!targetUrl) {
      throw new Error("proofrun_ship requires `url` or `url` in proofrun.config.json");
    }
    const res = await runShipCheck(targetUrl, {
      repo,
      outDir: args.outDir ? resolve(repo, String(args.outDir)) : join(repo, ".proofrun", "ship"),
      routes: args.routes ?? cfg.routes ?? null,
      discover: args.discover !== undefined ? Boolean(args.discover) : Boolean(cfg.discover),
      sitemap: args.sitemap !== undefined ? Boolean(args.sitemap) : Boolean(cfg.sitemap),
      maxRoutes: args.maxRoutes ?? cfg.maxRoutes ?? 5,
      maxPages: args.maxPages ?? 10,
      checkExternalLinks: Boolean(args.checkExternalLinks),
      minScore: args.minScore ?? cfg.minScore ?? null,
      mobile: args.mobile ?? cfg.mobile ?? true,
      viewports: args.viewports ?? cfg.viewports ?? null,
      checkKeyboard: args.checkKeyboard !== undefined ? Boolean(args.checkKeyboard) : true,
      probeSecurity: args.probeSecurity !== undefined ? Boolean(args.probeSecurity) : Boolean(cfg.probeSecurity),
      strictSecurityProbes: args.strictSecurityProbes !== undefined ? Boolean(args.strictSecurityProbes) : Boolean(cfg.strictSecurityProbes),
      strictSlop: args.strictSlop !== undefined ? Boolean(args.strictSlop) : Boolean(cfg.strictSlop),
      throttle: args.throttle ?? cfg.throttle ?? null,
      colorScheme: args.colorScheme ?? cfg.colorScheme ?? null,
      retries: typeof args.retries === "number" ? args.retries : (cfg.retries ?? 0),
      maskSelectors: resolveSelectorList(args, cfg),
      brand: args.brand ?? cfg.brand ?? null,
      client: args.client ?? cfg.client ?? null,
      targetTool: args.targetTool ?? cfg.targetTool ?? "universal",
      storageState: args.storageState ?? cfg.storageState ?? null,
      webhookUrl: args.webhookUrl ?? cfg.webhookUrl ?? cfg.webhook ?? null,
      notifyOn: args.notifyOn ?? cfg.notifyOn ?? "fail",
      receipt: args.receipt !== undefined ? Boolean(args.receipt) : true,
      sarif: args.sarif !== undefined ? Boolean(args.sarif) : Boolean(cfg.sarif),
      lang: args.lang ?? cfg.lang ?? "en",
      ...(defaults.launcher ? { launcher: defaults.launcher } : {})
    });
    return {
      verdict: res.verdict,
      shipDecision: res.shipDecision,
      healthScore: res.healthScore,
      grade: res.grade,
      pillarsPassed: res.manifest.pillarsPassed,
      pillarsFailed: res.manifest.pillarsFailed,
      pillars: res.manifest.pillars,
      brokenLinksCount: res.manifest.brokenLinksCount,
      shipPath: res.shipPath,
      htmlPath: res.htmlPath,
      cardPath: res.cardPath,
      badgePath: res.badgePath,
      ...(res.receiptPath ? { receiptPath: res.receiptPath, signoffHtmlPath: res.signoffHtmlPath } : {}),
      ...(res.sarifPath ? { sarifPath: res.sarifPath } : {}),
      ...(res.notification ? { notification: res.notification } : {}),
      fixPromptPath: res.fixPromptPath,
      fixPrompt: res.manifest.fixPrompt
    };
  }

  const err = new Error(`Unknown tool: ${name}`);
  err.code = -32602;
  throw err;
}

export async function handleJsonRpcMessage(message, defaults = {}) {
  if (!message || typeof message !== "object" || message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    return {
      jsonrpc: "2.0",
      id: message?.id ?? null,
      error: { code: -32600, message: "Invalid JSON-RPC 2.0 request" }
    };
  }

  const isNotification = !Object.prototype.hasOwnProperty.call(message, "id");
  const { id, method, params = {} } = message;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: typeof params?.protocolVersion === "string" ? params.protocolVersion : "2025-03-26",
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: "proofrun", version: VERSION }
      }
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: MCP_TOOLS } };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments ?? {};
    if (typeof toolName !== "string" || !MCP_TOOLS.some((t) => t.name === toolName)) {
      return {
        jsonrpc: "2.0",
        id,
        error: { code: -32602, message: `Unknown tool: ${String(toolName)}` }
      };
    }
    try {
      const result = await callMcpTool(toolName, toolArgs, defaults);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(result, null, 2) }],
          structuredContent: result,
          isError: false
        }
      };
    } catch (error) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify({ error: error.message }) }],
          isError: true
        }
      };
    }
  }

  if (isNotification) return null;
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` }
  };
}

export function startMcpServer({
  input = process.stdin,
  output = process.stdout,
  repo = process.cwd()
} = {}) {
  let buffer = Buffer.alloc(0);
  let framing = "newline";
  let pending = Promise.resolve();

  function writeMessage(response) {
    if (!response) return;
    const body = JSON.stringify(response);
    if (framing === "content-length") {
      const byteLen = Buffer.byteLength(body, "utf8");
      output.write(`Content-Length: ${byteLen}\r\n\r\n${body}`);
    } else {
      output.write(`${body}\n`);
    }
  }

  function enqueuePayload(rawJson) {
    pending = pending.then(async () => {
      let parsed;
      try {
        parsed = JSON.parse(rawJson);
      } catch {
        writeMessage({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" }
        });
        return;
      }
      const response = await handleJsonRpcMessage(parsed, { repo });
      writeMessage(response);
    });
  }

  function drain() {
    while (buffer.length > 0) {
      const textStart = buffer.subarray(0, Math.min(32, buffer.length)).toString("utf8");
      if (/^Content-Length:\s*\d+/i.test(textStart)) {
        framing = "content-length";
        const sepIdx = buffer.indexOf("\r\n\r\n");
        if (sepIdx === -1) return;
        const header = buffer.subarray(0, sepIdx).toString("utf8");
        const match = /Content-Length:\s*(\d+)/i.exec(header);
        if (!match) {
          buffer = Buffer.alloc(0);
          return;
        }
        const contentLength = Number(match[1]);
        const bodyStart = sepIdx + 4;
        if (buffer.length < bodyStart + contentLength) return;
        const payload = buffer.subarray(bodyStart, bodyStart + contentLength).toString("utf8");
        buffer = buffer.subarray(bodyStart + contentLength);
        enqueuePayload(payload);
        continue;
      }

      const nlIdx = buffer.indexOf(0x0a);
      if (nlIdx === -1) return;
      const line = buffer.subarray(0, nlIdx).toString("utf8").trim();
      buffer = buffer.subarray(nlIdx + 1);
      if (!line) continue;
      enqueuePayload(line);
    }
  }

  return new Promise((resolvePromise) => {
    input.on("data", (chunk) => {
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      drain();
    });
    input.on("end", () => {
      const remaining = buffer.toString("utf8").trim();
      if (remaining && !/^Content-Length:/i.test(remaining)) {
        enqueuePayload(remaining);
      }
      pending.finally(() => resolvePromise());
    });
  });
}
