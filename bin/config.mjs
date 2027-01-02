/**
 * Zero-dependency project configuration loader and interactive/auto scaffolder
 * (`proofrun.config.json` + `proofrun init`) for ProofRun.
 *
 * Allows non-developers, vibe-coders, and teams to run `npx proofrun audit`
 * or `npx proofrun compare` with zero repeated CLI flags while keeping CLI
 * flags authoritative as overrides.
 */
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { normalizeThrottlePreset } from "./cdp.mjs";
import { normalizeViewportSurfaces } from "./compare.mjs";
import { validateWebhookUrl } from "./notify.mjs";

export const DEFAULT_CONFIG_FILENAME = "proofrun.config.json";

const FRAMEWORK_PRESETS = [
  { dep: "next", framework: "nextjs", defaultUrl: "http://localhost:3000" },
  { dep: "nuxt", framework: "nuxt", defaultUrl: "http://localhost:3000" },
  { dep: "astro", framework: "astro", defaultUrl: "http://localhost:4321" },
  { dep: "@remix-run/react", framework: "remix", defaultUrl: "http://localhost:5173" },
  { dep: "@sveltejs/kit", framework: "sveltekit", defaultUrl: "http://localhost:5173" },
  { dep: "vite", framework: "vite", defaultUrl: "http://localhost:5173" },
  { dep: "react-scripts", framework: "cra", defaultUrl: "http://localhost:3000" }
];

async function pathExists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch {
    return false;
  }
}

export async function detectProjectDefaults(repoDir = process.cwd()) {
  const absRepo = resolve(repoDir);
  let framework = "web";
  let url = "http://localhost:3000";
  let projectName = null;

  try {
    const pkg = JSON.parse(await readFile(join(absRepo, "package.json"), "utf8"));
    projectName = typeof pkg.name === "string" ? pkg.name : null;
    const allDeps = {
      ...(pkg.dependencies ?? {}),
      ...(pkg.devDependencies ?? {})
    };
    for (const preset of FRAMEWORK_PRESETS) {
      if (Object.prototype.hasOwnProperty.call(allDeps, preset.dep)) {
        framework = preset.framework;
        url = preset.defaultUrl;
        break;
      }
    }
  } catch {
    // Non-Node or missing package.json: keep clean universal defaults
  }

  return { framework, url, projectName };
}

export function validateProofRunConfig(raw) {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("proofrun.config.json must be a JSON object.");
  }
  const out = {};

  if (raw.url !== undefined && raw.url !== null) {
    if (typeof raw.url !== "string" || !raw.url.trim()) {
      throw new Error("proofrun.config.json: `url` must be a non-empty string.");
    }
    out.url = raw.url.trim();
  }
  if (raw.beforeUrl !== undefined && raw.beforeUrl !== null) {
    if (typeof raw.beforeUrl !== "string") {
      throw new Error("proofrun.config.json: `beforeUrl` must be a string.");
    }
    out.beforeUrl = raw.beforeUrl.trim() || null;
  }
  if (raw.afterUrl !== undefined && raw.afterUrl !== null) {
    if (typeof raw.afterUrl !== "string") {
      throw new Error("proofrun.config.json: `afterUrl` must be a string.");
    }
    out.afterUrl = raw.afterUrl.trim() || null;
  }
  if (raw.routes !== undefined && raw.routes !== null) {
    if (!Array.isArray(raw.routes) && typeof raw.routes !== "string") {
      throw new Error("proofrun.config.json: `routes` must be a string array or comma-separated string.");
    }
    out.routes = Array.isArray(raw.routes)
      ? raw.routes.map((r) => String(r).trim()).filter(Boolean)
      : raw.routes.split(",").map((r) => r.trim()).filter(Boolean);
  }
  if (raw.discover !== undefined) out.discover = Boolean(raw.discover);
  if (raw.sitemap !== undefined && raw.sitemap !== null) {
    if (typeof raw.sitemap === "boolean") {
      out.sitemap = raw.sitemap;
    } else if (typeof raw.sitemap === "string" && raw.sitemap.trim()) {
      out.sitemap = raw.sitemap.trim();
    } else {
      throw new Error("proofrun.config.json: `sitemap` must be a boolean or non-empty URL/path string.");
    }
  }
  if (raw.maxRoutes !== undefined) {
    const n = Number(raw.maxRoutes);
    if (!Number.isInteger(n) || n < 1 || n > 20) {
      throw new Error("proofrun.config.json: `maxRoutes` must be an integer between 1 and 20.");
    }
    out.maxRoutes = n;
  }
  if (raw.minScore !== undefined && raw.minScore !== null) {
    const n = Number(raw.minScore);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new Error("proofrun.config.json: `minScore` must be a number between 0 and 100.");
    }
    out.minScore = Math.round(n);
  }
  if (raw.baselineAudit !== undefined && raw.baselineAudit !== null && raw.baselineAudit !== "") {
    if (typeof raw.baselineAudit !== "string") {
      throw new Error("proofrun.config.json: `baselineAudit` must be a file path string.");
    }
    out.baselineAudit = raw.baselineAudit.trim();
  }
  if (raw.maxScoreDrop !== undefined && raw.maxScoreDrop !== null) {
    const n = Number(raw.maxScoreDrop);
    if (!Number.isFinite(n) || n < 0 || n > 100) {
      throw new Error("proofrun.config.json: `maxScoreDrop` must be a number between 0 and 100.");
    }
    out.maxScoreDrop = Math.round(n);
  }
  if (raw.sarif !== undefined) out.sarif = Boolean(raw.sarif);
  if (raw.receipt !== undefined) out.receipt = Boolean(raw.receipt);
  const rawWebhook = raw.webhookUrl !== undefined && raw.webhookUrl !== null && raw.webhookUrl !== ""
    ? raw.webhookUrl
    : raw.webhook;
  if (rawWebhook !== undefined && rawWebhook !== null && rawWebhook !== "") {
    out.webhookUrl = validateWebhookUrl(rawWebhook);
  }
  if (raw.notifyOn !== undefined && raw.notifyOn !== null) {
    const mode = String(raw.notifyOn).trim().toLowerCase();
    if (mode !== "fail" && mode !== "always" && mode !== "never" && mode !== "change") {
      throw new Error('proofrun.config.json: `notifyOn` must be "fail", "always", "never", or "change".');
    }
    out.notifyOn = mode;
  }
  if (raw.explore !== undefined) out.explore = Boolean(raw.explore);
  if (raw.maxExploreStates !== undefined) {
    const n = Number(raw.maxExploreStates);
    if (!Number.isInteger(n) || n < 1 || n > 10) {
      throw new Error("proofrun.config.json: `maxExploreStates` must be an integer between 1 and 10.");
    }
    out.maxExploreStates = n;
  }
  if (raw.themes !== undefined && raw.themes !== null) {
    const list = Array.isArray(raw.themes)
      ? raw.themes.map((t) => String(t).trim().toLowerCase()).filter(Boolean)
      : (typeof raw.themes === "string"
        ? raw.themes.split(",").map((t) => t.trim().toLowerCase()).filter(Boolean)
        : null);
    if (!list || list.some((t) => t !== "light" && t !== "dark")) {
      throw new Error('proofrun.config.json: `themes` must contain only "light" and/or "dark".');
    }
    out.themes = [...new Set(list)];
  }
  if (raw.mobile !== undefined) out.mobile = Boolean(raw.mobile);
  if (raw.fullPage !== undefined) out.fullPage = Boolean(raw.fullPage);
  if (raw.viewports !== undefined && raw.viewports !== null) {
    const surfaces = normalizeViewportSurfaces(raw.viewports);
    out.viewports = surfaces.map((s) => `${s.id}:${s.viewport.width}x${s.viewport.height}`);
  }
  if (raw.freezeAnimations !== undefined) out.freezeAnimations = Boolean(raw.freezeAnimations);
  if (raw.checkKeyboard !== undefined) out.checkKeyboard = Boolean(raw.checkKeyboard);
  if (raw.probeSecurity !== undefined) out.probeSecurity = Boolean(raw.probeSecurity);
  if (raw.strictSecurityProbes !== undefined) out.strictSecurityProbes = Boolean(raw.strictSecurityProbes);
  if (raw.strictSlop !== undefined) out.strictSlop = Boolean(raw.strictSlop);
  if (raw.baselineTag !== undefined && raw.baselineTag !== null && String(raw.baselineTag).trim() !== "") {
    const tag = String(raw.baselineTag).trim();
    if (!/^[a-zA-Z0-9._-]+$/.test(tag)) {
      throw new Error("proofrun.config.json: `baselineTag` must match ^[a-zA-Z0-9._-]+$.");
    }
    out.baselineTag = tag;
  }
  if (raw.publishBaseline !== undefined) out.publishBaseline = Boolean(raw.publishBaseline);
  if (raw.ignoreAntialiasing !== undefined) out.ignoreAntialiasing = Boolean(raw.ignoreAntialiasing);
  if (raw.maxDiffRatio !== undefined && raw.maxDiffRatio !== null) {
    const n = Number(raw.maxDiffRatio);
    if (!Number.isFinite(n) || n < 0 || n > 1) {
      throw new Error("proofrun.config.json: `maxDiffRatio` must be a number between 0 and 1.");
    }
    out.maxDiffRatio = n;
  }
  if (raw.colorScheme !== undefined && raw.colorScheme !== null) {
    if (raw.colorScheme !== "light" && raw.colorScheme !== "dark") {
      throw new Error('proofrun.config.json: `colorScheme` must be "light" or "dark".');
    }
    out.colorScheme = raw.colorScheme;
  }
  if (raw.lang !== undefined) {
    if (raw.lang !== "ko" && raw.lang !== "en") {
      throw new Error('proofrun.config.json: `lang` must be "ko" or "en".');
    }
    out.lang = raw.lang;
  }
  if (raw.targetTool !== undefined) {
    const validTools = new Set(["universal", "cursor", "lovable", "v0", "claude-code"]);
    if (!validTools.has(String(raw.targetTool))) {
      throw new Error("proofrun.config.json: `targetTool` must be one of universal, cursor, lovable, v0, claude-code.");
    }
    out.targetTool = String(raw.targetTool);
  }
  if (raw.maskSelectors !== undefined) {
    if (!Array.isArray(raw.maskSelectors)) {
      throw new Error("proofrun.config.json: `maskSelectors` must be an array of CSS selectors.");
    }
    out.maskSelectors = raw.maskSelectors.map((s) => String(s).trim()).filter(Boolean);
  }
  if (raw.ignoreSelectors !== undefined) {
    if (!Array.isArray(raw.ignoreSelectors)) {
      throw new Error("proofrun.config.json: `ignoreSelectors` must be an array of CSS selectors.");
    }
    const merged = [...(out.maskSelectors ?? []), ...raw.ignoreSelectors.map((s) => String(s).trim()).filter(Boolean)];
    out.maskSelectors = [...new Set(merged)];
  }
  if (raw.clickSelectors !== undefined) {
    if (!Array.isArray(raw.clickSelectors)) {
      throw new Error("proofrun.config.json: `clickSelectors` must be an array of CSS selectors.");
    }
    out.clickSelectors = raw.clickSelectors.map((s) => String(s).trim()).filter(Boolean);
  }
  if (raw.flowSteps !== undefined) {
    if (!Array.isArray(raw.flowSteps)) {
      throw new Error("proofrun.config.json: `flowSteps` must be an array of steps.");
    }
    out.flowSteps = raw.flowSteps;
  }
  if (raw.outDir !== undefined && raw.outDir !== null) {
    if (typeof raw.outDir !== "string" || !raw.outDir.trim()) {
      throw new Error("proofrun.config.json: `outDir` must be a non-empty string.");
    }
    out.outDir = raw.outDir.trim();
  }
  if (raw.storageState !== undefined && raw.storageState !== null && raw.storageState !== "") {
    if (typeof raw.storageState !== "string" || !raw.storageState.trim()) {
      throw new Error("proofrun.config.json: `storageState` must be a non-empty file path string.");
    }
    out.storageState = raw.storageState.trim();
  }
  if (raw.brand !== undefined && raw.brand !== null) {
    if (typeof raw.brand !== "string" || !raw.brand.trim()) {
      throw new Error("proofrun.config.json: `brand` must be a non-empty string.");
    }
    out.brand = raw.brand.trim().slice(0, 40);
  }
  if (raw.client !== undefined && raw.client !== null) {
    if (typeof raw.client !== "string" || !raw.client.trim()) {
      throw new Error("proofrun.config.json: `client` must be a non-empty string.");
    }
    out.client = raw.client.trim().slice(0, 40);
  }
  if (raw.retries !== undefined && raw.retries !== null) {
    const r = Number(raw.retries);
    if (!Number.isInteger(r) || r < 0 || r > 5) {
      throw new Error("proofrun.config.json: `retries` must be an integer between 0 and 5.");
    }
    out.retries = r;
  }
  if (raw.throttle !== undefined && raw.throttle !== null && raw.throttle !== "") {
    out.throttle = normalizeThrottlePreset(raw.throttle);
  }

  return out;
}

export async function loadProofRunConfig({ repo = process.cwd(), configPath = null } = {}) {
  const absRepo = resolve(repo);
  const explicit = Boolean(configPath);
  const resolvedPath = configPath ? resolve(absRepo, configPath) : join(absRepo, DEFAULT_CONFIG_FILENAME);

  if (!(await pathExists(resolvedPath))) {
    if (explicit) {
      throw new Error(`Config file not found: ${resolvedPath}`);
    }
    return { exists: false, path: resolvedPath, config: {} };
  }

  let parsed;
  try {
    parsed = JSON.parse(await readFile(resolvedPath, "utf8"));
  } catch (err) {
    throw new Error(`Invalid JSON in ${resolvedPath}: ${err.message}`);
  }
  return {
    exists: true,
    path: resolvedPath,
    config: validateProofRunConfig(parsed)
  };
}

export function generateCiWorkflowYaml(config = {}, { framework = "generic", mode = "audit", flowFile = null } = {}) {
  const resolvedMode = ["audit", "ship", "compare", "flow"].includes(mode) ? mode : "audit";
  const yamlScalar = (v) => `'${String(v).replace(/'/g, "''")}'`;
  const url = String(config.url || "http://localhost:3000").trim();
  const routes = Array.isArray(config.routes) && config.routes.length > 0 ? config.routes.join(",") : "/";
  const minScore = typeof config.minScore === "number" ? config.minScore : 85;
  const throttle = config.throttle && config.throttle !== "none" ? config.throttle : null;
  const viewportsVal = typeof config.viewports === "string" && config.viewports.trim() ? config.viewports.trim() : null;
  const maskList = Array.isArray(config.maskSelectors) && config.maskSelectors.length > 0 ? config.maskSelectors.join(",") : null;
  const hasRoutes = resolvedMode === "audit" || resolvedMode === "ship";
  const devCmdHint = framework === "nextjs"
    ? "npm run build && npm run start"
    : (framework === "vite" || framework === "astro" || framework === "sveltekit"
      ? "npm run build && npm run preview -- --host 127.0.0.1"
      : "npm run dev");

  const withLines = [
    `          mode: ${resolvedMode}`,
    resolvedMode === "flow"
      ? `          flow-file: ${flowFile || "./checkout.flow.json"}`
      : null,
    `          after-url: \${{ vars.PROOFRUN_PREVIEW_URL || ${yamlScalar(url)} }}`,
    hasRoutes ? `          routes: ${yamlScalar(routes)}` : null,
    hasRoutes ? `          min-score: '${minScore}'` : null,
    config.brand ? `          brand: ${yamlScalar(config.brand)}` : null,
    config.client ? `          client: ${yamlScalar(config.client)}` : null,
    viewportsVal ? `          viewports: ${yamlScalar(viewportsVal)}` : null,
    typeof config.retries === "number" && config.retries > 0 ? `          retries: '${config.retries}'` : null,
    config.storageState ? `          storage-state: ${yamlScalar(config.storageState)}` : null,
    maskList ? `          mask: ${yamlScalar(maskList)}` : null,
    config.checkKeyboard ? "          check-keyboard: 'true'" : null,
    config.probeSecurity ? "          probe-security: 'true'" : null,
    config.strictSecurityProbes ? "          strict-security-probes: 'true'" : null,
    config.strictSlop ? "          strict-slop: 'true'" : null,
    config.sarif !== false && hasRoutes ? "          sarif: 'true'" : null,
    config.receipt ? "          receipt: 'true'" : null,
    throttle ? `          throttle: ${yamlScalar(throttle)}` : null,
    "          comment-pr: 'true'"
  ].filter(Boolean);

  return [
    "# Scaffolded by `proofrun init --ci` — Zero-install Visual, CWV, WCAG & Security QA Gate",
    "name: ProofRun QA Gate",
    "",
    "on:",
    "  pull_request:",
    "  workflow_dispatch:",
    "",
    "permissions:",
    "  contents: read",
    "  pull-requests: write",
    "  security-events: write",
    "",
    "jobs:",
    "  proofrun-qa:",
    "    runs-on: ubuntu-latest",
    "    steps:",
    "      - uses: actions/checkout@v4",
    "      # Optional: start your local preview server when PROOFRUN_PREVIEW_URL is not set:",
    `      # - run: ${devCmdHint} &`,
    "      - name: Run ProofRun QA Gate",
    "        uses: solve-for-x-labs/proofrun@v3",
    "        with:",
    ...withLines,
    ""
  ].join("\n");
}

export async function initProofRunConfig({
  repo = process.cwd(),
  configPath = null,
  url = null,
  beforeUrl = null,
  routes = null,
  lang = "en",
  targetTool = "universal",
  brand = null,
  client = null,
  minScore = null,
  viewports = null,
  receipt = false,
  sarif = false,
  webhookUrl = null,
  notifyOn = null,
  retries = null,
  storageState = null,
  checkKeyboard = false,
  probeSecurity = false,
  strictSecurityProbes = false,
  strictSlop = false,
  baselineTag = null,
  throttle = null,
  maskSelectors = [],
  ignoreSelectors = [],
  ci = false,
  ciPath = null,
  ciMode = "audit",
  flowFile = null,
  force = false
} = {}) {
  const absRepo = resolve(repo);
  const targetPath = configPath ? resolve(absRepo, configPath) : join(absRepo, DEFAULT_CONFIG_FILENAME);
  if (!force && (await pathExists(targetPath))) {
    throw new Error(`Config already exists at ${targetPath}. Pass --force to overwrite.`);
  }

  const detected = await detectProjectDefaults(absRepo);
  const resolvedUrl = url || detected.url;
  const resolvedRoutes = Array.isArray(routes) && routes.length > 0
    ? routes
    : (typeof routes === "string" && routes.trim()
      ? routes.split(",").map((r) => r.trim()).filter(Boolean)
      : ["/"]);

  const resolvedMaskSelectors = [...new Set([
    ...(Array.isArray(maskSelectors) ? maskSelectors : []),
    ...(Array.isArray(ignoreSelectors) ? ignoreSelectors : [])
  ].map((s) => String(s).trim()).filter(Boolean))];

  const payload = {
    url: resolvedUrl,
    ...(beforeUrl ? { beforeUrl } : {}),
    routes: resolvedRoutes,
    discover: false,
    mobile: true,
    freezeAnimations: true,
    ignoreAntialiasing: true,
    maskSelectors: resolvedMaskSelectors,
    flowSteps: [],
    lang: lang === "ko" ? "ko" : "en",
    targetTool,
    ...(brand ? { brand } : {}),
    ...(client ? { client } : {}),
    ...(minScore !== null && minScore !== undefined && minScore !== "" ? { minScore: Number(minScore) } : {}),
    ...(viewports !== null && viewports !== undefined && viewports !== "" ? { viewports } : {}),
    ...(receipt ? { receipt: true } : {}),
    ...(sarif ? { sarif: true } : {}),
    ...(webhookUrl ? { webhookUrl } : {}),
    ...(notifyOn ? { notifyOn } : {}),
    ...(retries !== null && retries !== undefined && retries !== "" ? { retries: Number(retries) } : {}),
    ...(storageState ? { storageState } : {}),
    ...(checkKeyboard ? { checkKeyboard: true } : {}),
    ...(probeSecurity ? { probeSecurity: true } : {}),
    ...(strictSecurityProbes ? { strictSecurityProbes: true } : {}),
    ...(strictSlop ? { strictSlop: true } : {}),
    ...(baselineTag ? { baselineTag } : {}),
    ...(throttle ? { throttle: normalizeThrottlePreset(throttle) } : {})
  };

  const normalized = validateProofRunConfig(payload);
  await mkdir(dirname(targetPath), { recursive: true });
  await writeFile(targetPath, JSON.stringify(normalized, null, 2) + "\n", "utf8");

  let workflowPath = null;
  if (ci) {
    workflowPath = ciPath ? resolve(absRepo, ciPath) : join(absRepo, ".github", "workflows", "proofrun.yml");
    if (!force && (await pathExists(workflowPath))) {
      throw new Error(`Workflow already exists at ${workflowPath}. Pass --force to overwrite.`);
    }
    await mkdir(dirname(workflowPath), { recursive: true });
    const yaml = generateCiWorkflowYaml(normalized, {
      framework: detected.framework,
      mode: ciMode,
      flowFile
    });
    await writeFile(workflowPath, yaml, "utf8");
  }

  return {
    configPath: targetPath,
    ...(workflowPath ? { workflowPath } : {}),
    framework: detected.framework,
    config: normalized
  };
}
