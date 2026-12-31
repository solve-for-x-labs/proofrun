import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  PBP_PROTOCOL_VERSION,
  auditSite,
  buildAuditScoreTrend,
  buildSignOffReceipt,
  checkUrl,
  compileFixPrompt,
  diffPng,
  formatDoctorReport,
  inspectPng,
  runDoctor,
  validateCheckUrl,
  validateProofBundle,
  verifySignOffReceipt
} from "../bin/sdk.mjs";
import { encodePngRgba } from "../bin/png-pixel.mjs";

const exec = promisify(execFile);

test("validateProofBundle validates compare, audit, and browser signoff PBP v1 bundles", () => {
  assert.equal(PBP_PROTOCOL_VERSION, "pbp/1.0");

  const validCompare = {
    schemaVersion: "0.2",
    protocol: "pbp/1.0",
    kind: "proofrun-visual-compare",
    verdict: "PASS",
    status: "PASSED",
    capturedAt: "2026-12-15T12:00:00.000Z",
    fingerprint: { gitHead: "abc1234", dirty: false },
    surfaces: [
      {
        id: "desktop",
        ok: true,
        diffPixels: 0,
        totalPixels: 1000,
        diffRatio: 0,
        diffPercent: 0,
        diffBounds: null,
        regionSummary: { top: 0, middle: 0, bottom: 0 },
        domAudit: { clippedCount: 0, occludedCount: 0, clippedElements: [], occludedCtas: [] },
        issues: []
      }
    ],
    artifactSha256: "a".repeat(64)
  };
  const okCompare = validateProofBundle(validCompare);
  assert.equal(okCompare.valid, true, JSON.stringify(okCompare.errors));
  assert.equal(okCompare.protocol, "pbp/1.0");
  assert.equal(okCompare.kind, "proofrun-visual-compare");

  const validAudit = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: 68,
    grade: "C",
    capturedAt: "2026-12-15T12:00:00.000Z",
    fingerprint: { gitHead: null, dirty: false },
    routes: [
      {
        route: "/",
        verdict: "FAIL",
        surfaces: validCompare.surfaces
      }
    ],
    artifactSha256: "b".repeat(64)
  };
  const okAudit = validateProofBundle(validAudit);
  assert.equal(okAudit.valid, true, JSON.stringify(okAudit.errors));

  const invalid = validateProofBundle({
    schemaVersion: "0.2",
    kind: "proofrun-visual-compare",
    verdict: "MAYBE",
    status: "PASSED",
    capturedAt: "not-a-date",
    fingerprint: null,
    surfaces: [
      {
        id: "mobile",
        ok: true,
        diffPixels: -1,
        totalPixels: 10,
        diffRatio: 2,
        diffPercent: 200,
        regionSummary: { top: 1.5, middle: 0, bottom: 0 },
        domAudit: {
          clippedCount: 2,
          occludedCount: 0,
          lowContrastCount: 1,
          brokenCopyCount: 1,
          clippedElements: [],
          occludedCtas: [],
          lowContrastElements: [],
          brokenCopyElements: []
        },
        issues: []
      }
    ],
    artifactSha256: "short"
  });
  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.some((e) => e.includes("verdict")));
  assert.ok(invalid.errors.some((e) => e.includes("artifactSha256")));
  assert.ok(invalid.errors.some((e) => e.includes("diffRatio")));
  assert.ok(invalid.errors.some((e) => e.includes("domAudit.clippedCount")));
  assert.ok(invalid.errors.some((e) => e.includes("domAudit.lowContrastCount")));
  assert.ok(invalid.errors.some((e) => e.includes("domAudit.brokenCopyCount")));
});

test("SDK exposes inspectPng, diffPng, compileFixPrompt, and auditSite with strict TypeScript declarations", async () => {
  const rgbaA = Buffer.alloc(16 * 16 * 4, 255);
  const rgbaB = Buffer.alloc(16 * 16 * 4, 255);
  for (let i = 0; i < 64; i += 1) {
    rgbaA[i * 4] = 20;
    rgbaB[i * 4] = 220;
  }
  const pngA = encodePngRgba(16, 16, rgbaA);
  const pngB = encodePngRgba(16, 16, rgbaB);
  assert.equal(inspectPng(pngA).isBlank, false);
  assert.ok(diffPng(pngA, pngB).diffPixels > 0);
  assert.equal(typeof compileFixPrompt, "function");
  assert.equal(typeof auditSite, "function");

  const receipt = buildSignOffReceipt({
    runId: "sdk-audit-1",
    verdict: "PASS",
    afterOrigin: "https://sdk.example",
    healthScore: 100,
    grade: "A",
    branding: { brand: "Soluni", client: "Acme" }
  });
  assert.equal(verifySignOffReceipt(receipt).ok, true);
  assert.equal(verifySignOffReceipt({ ...receipt, healthScore: 42 }).ok, false);

  const trend = buildAuditScoreTrend(
    [
      { runId: "a1", kind: "proofrun-site-audit", name: "https://sdk.example", healthScore: 72, grade: "C", mtimeMs: 1000 },
      { runId: "a2", kind: "proofrun-site-audit", name: "https://sdk.example", healthScore: 100, grade: "A", mtimeMs: 2000 }
    ],
    { runId: "a2", afterOrigin: "https://sdk.example", healthScore: 100 }
  );
  assert.equal(trend?.delta, 28);

  const pkg = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  assert.equal(pkg.types, "./types/index.d.ts");
  assert.ok(pkg.files.includes("types"));
  assert.ok(pkg.exports["./sdk"]);

  const dts = await readFile(resolve("types/index.d.ts"), "utf8");
  for (const sym of [
    "export type ProofBundleV1",
    "export interface SiteAuditResult",
    "export interface FixPromptResult",
    "export interface BundleValidationResult",
    "export function validateProofBundle",
    "export function auditSite",
    "export function compareUrls",
    "retries?: number;",
    "storageState?: string;",
    "flakyRecoveredRuns: number;",
    "flakyRecovered: boolean;"
  ]) {
    assert.ok(dts.includes(sym), `types/index.d.ts missing declaration: ${sym}`);
  }
  const sdkMod = await import("../bin/sdk.mjs");
  for (const exportName of Object.keys(sdkMod)) {
    const declared = new RegExp(`export\\s+(?:const|function|async function|type|interface)\\s+${exportName}\\b`).test(dts);
    assert.ok(declared, `types/index.d.ts missing export declaration for SDK symbol: ${exportName}`);
  }
  const playbook = await readFile(resolve("docs/AGENCY-QA-PLAYBOOK.md"), "utf8");
  for (const docToken of ["proofrun auth", "proofrun issue", "--retries"]) {
    assert.ok(playbook.includes(docToken), `docs/AGENCY-QA-PLAYBOOK.md missing ${docToken}`);
  }

  // Run real strict TypeScript compilation whenever local tsc is available
  const candidates = [resolve("node_modules/.bin/tsc"), "tsc"];
  let tscCmd = null;
  for (const cmd of candidates) {
    try {
      await exec(cmd, ["--version"]);
      tscCmd = cmd;
      break;
    } catch {}
  }
  if (tscCmd) {
    const dir = await mkdtemp(join(tmpdir(), "proofrun-ts-sdk-"));
    try {
      const typesPath = resolve("types/index.d.ts").replaceAll("\\", "/");
      const checkFile = join(dir, "consumer.ts");
      await writeFile(
        checkFile,
        `import type {
  ProofBundleV1,
  SiteAuditResult,
  FixPromptResult,
  BundleValidationResult,
  SignOffReceipt,
  SignOffReceiptVerification,
  TargetAiTool
} from ${JSON.stringify(typesPath)};

const tool: TargetAiTool = "lovable";
const check = (
  res: SiteAuditResult,
  v: BundleValidationResult,
  fp: FixPromptResult,
  receipt: SignOffReceipt,
  rv: SignOffReceiptVerification
): number => {
  if (!v.valid || !fp.hasIssues || !tool || !rv.ok || !receipt.integrity.digest) return res.healthScore;
  const bundle: ProofBundleV1 = res.manifest;
  return bundle.verdict === "PASS" ? 100 : res.healthScore;
};
export { check };
`,
        "utf8"
      );
      await exec(tscCmd, [
        "--noEmit",
        "--strict",
        "--target",
        "ES2022",
        "--module",
        "NodeNext",
        "--moduleResolution",
        "NodeNext",
        checkFile
      ]);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
});

test("SDK exports checkUrl, validateCheckUrl, runDoctor, and formatDoctorReport", async () => {
  assert.equal(typeof checkUrl, "function");
  assert.equal(validateCheckUrl("https://example.com"), "https://example.com/");
  assert.throws(() => validateCheckUrl("ftp://example.com"), /Unsupported URL protocol/);
  const dir = await mkdtemp(join(tmpdir(), "proofrun-sdk-doctor-"));
  try {
    const report = await runDoctor({ repo: dir, lang: "en" });
    assert.equal(report.kind, "proofrun-doctor");
    const text = formatDoctorReport(report);
    assert.match(text, /ProofRun Environment Doctor/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("buildSignOffReceipt fails closed on proofrun-url-check FAILED status and resolves target/score for url-check and link-audit", async () => {
  const { verifySignOffReceipt } = await import("../bin/sdk.mjs");

  const failingCheckReceipt = buildSignOffReceipt({
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/checkout",
    status: "FAILED",
    steps: [
      { id: "01-desktop", status: "FAILED", leakedSecretCount: 1 }
    ]
  });
  assert.equal(failingCheckReceipt.verdict, "FAIL", "FAILED url-check must never sign as PASS");
  assert.equal(failingCheckReceipt.status, "FAILED");
  assert.equal(failingCheckReceipt.target, "https://vibe.example.com/checkout");
  assert.equal(typeof failingCheckReceipt.healthScore, "number");
  assert.ok(failingCheckReceipt.healthScore < 100);
  assert.equal(verifySignOffReceipt(failingCheckReceipt).ok, true);

  const linkReceipt = buildSignOffReceipt({
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    verdict: "FAIL",
    healthScore: 70,
    grade: "C",
    branding: { brand: "Soluni", client: "Acme" }
  });
  assert.equal(linkReceipt.verdict, "FAIL");
  assert.equal(linkReceipt.target, "https://agency.example.com/");
  assert.equal(linkReceipt.healthScore, 70);
  assert.equal(linkReceipt.grade, "C");
  assert.equal(verifySignOffReceipt(linkReceipt).ok, true);
});

test("validateProofBundle validates proofrun-link-audit PBP v1 bundles", () => {
  const validLinks = validateProofBundle({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-link-audit",
    entryUrl: "https://example.com/",
    verdict: "PASS",
    status: "PASSED",
    healthScore: 100,
    grade: "A",
    capturedAt: "2026-12-27T08:10:00Z",
    fingerprint: { gitHead: "abc1234" },
    brokenLinks: [],
    artifactSha256: "a".repeat(64)
  });
  assert.equal(validLinks.valid, true, JSON.stringify(validLinks.errors));

  const invalidLinks = validateProofBundle({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-link-audit",
    verdict: "FAIL",
    status: "FAILED",
    healthScore: 120,
    capturedAt: "2026-12-27T08:10:00Z",
    fingerprint: {},
    brokenLinks: "not-an-array",
    artifactSha256: "b".repeat(64)
  });
  assert.equal(invalidLinks.valid, false);
  assert.ok(invalidLinks.errors.some((e) => /entryUrl/.test(e)));
  assert.ok(invalidLinks.errors.some((e) => /healthScore/.test(e)));
  assert.ok(invalidLinks.errors.some((e) => /brokenLinks/.test(e)));
});

test("buildSignOffReceipt resolves targetUrl for proofrun-ship-check manifests", () => {
  const receipt = buildSignOffReceipt({
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    verdict: "FAIL",
    healthScore: 68,
    grade: "D",
    branding: { brand: "Soluni" }
  }, { signedAt: "2026-12-27T14:00:00.000Z" });
  assert.equal(receipt.verdict, "FAIL");
  assert.equal(receipt.healthScore, 68);
  assert.equal(receipt.grade, "D");
  assert.equal(receipt.target, "https://ship.example.com/");
  assert.equal(verifySignOffReceipt(receipt).ok, true);
});

test("validateProofBundle validates proofrun-ship-check PBP v1 bundles", () => {
  const validShip = validateProofBundle({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-ship-check",
    verdict: "PASS",
    status: "PASSED",
    shipDecision: "SHIP_READY",
    targetUrl: "https://ship.example.com/",
    healthScore: 96,
    capturedAt: "2026-12-27T14:00:00Z",
    fingerprint: {},
    pillars: [{ id: "visual", ok: true, status: "PASS" }],
    artifactSha256: "c".repeat(64)
  });
  assert.equal(validShip.valid, true, JSON.stringify(validShip.errors));

  const invalidShip = validateProofBundle({
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-ship-check",
    verdict: "FAIL",
    status: "FAILED",
    shipDecision: "MAYBE",
    healthScore: 150,
    capturedAt: "2026-12-27T14:00:00Z",
    fingerprint: {},
    pillars: [],
    artifactSha256: "c".repeat(64)
  });
  assert.equal(invalidShip.valid, false);
  assert.ok(invalidShip.errors.some((e) => /targetUrl/.test(e)));
  assert.ok(invalidShip.errors.some((e) => /healthScore/.test(e)));
  assert.ok(invalidShip.errors.some((e) => /pillars/.test(e)));
  assert.ok(invalidShip.errors.some((e) => /shipDecision/.test(e)));
});

test("SDK exports discoverPortfolioManifestPaths and discovers .proofrun manifests", async () => {
  const { mkdir } = await import("node:fs/promises");
  const sdk = await import("../bin/sdk.mjs");
  assert.equal(typeof sdk.discoverPortfolioManifestPaths, "function");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-sdk-port-"));
  try {
    await mkdir(join(dir, ".proofrun", "audit"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "audit", "audit.json"), "{}", "utf8");
    const found = await sdk.discoverPortfolioManifestPaths(dir);
    assert.equal(found.length, 1);
    assert.match(found[0], /\.proofrun\/audit\/audit\.json$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("SDK exports discoverSignoffReceiptPath and discovers .proofrun signoff receipts", async () => {
  const { mkdir } = await import("node:fs/promises");
  const sdk = await import("../bin/sdk.mjs");
  assert.equal(typeof sdk.discoverSignoffReceiptPath, "function");
  const dir = await mkdtemp(join(tmpdir(), "proofrun-sdk-receipt-"));
  try {
    assert.equal(sdk.discoverSignoffReceiptPath(dir), null);
    await mkdir(join(dir, ".proofrun", "ship"), { recursive: true });
    await writeFile(join(dir, ".proofrun", "ship", "signoff.json"), "{}", "utf8");
    const found = sdk.discoverSignoffReceiptPath(dir);
    assert.match(found, /\.proofrun[\/\\]ship[\/\\]signoff\.json$/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("types/index.d.ts stays synced with ignoreSelectors, maskSelectors, and DoctorReport onboarding fields", async () => {
  const { readFile } = await import("node:fs/promises");
  const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
  assert.match(dts, /ignoreSelectors\?: string\[\];/);
  assert.match(dts, /export interface DoctorReport[\s\S]*?detected\?:/);
  assert.match(dts, /export interface DoctorReport[\s\S]*?nextSteps\?: string\[\];/);
  for (const fnName of ["initProofRunConfig", "runFlowReplay", "runMonitorCheck", "runBatchAudit", "runShipCheck"]) {
    const block = dts.slice(dts.indexOf(`export function ${fnName}`), dts.indexOf(`export function ${fnName}`) + 1400);
    assert.match(block, /maskSelectors\?: string\[\];/, `${fnName} missing maskSelectors in types/index.d.ts`);
    assert.match(block, /ignoreSelectors\?: string\[\];/, `${fnName} missing ignoreSelectors in types/index.d.ts`);
  }
});

test("SDK runners resolve relative outDir against repo rather than process.cwd()", async () => {
  const { runMonitorCheck, runBatchAudit, runShipCheck } = await import("../bin/sdk.mjs");
  const { encodePngRgba } = await import("../bin/png-pixel.mjs");
  const repo = await mkdtemp(join(tmpdir(), "proofrun-sdk-outdir-"));
  try {
    const launcher = async () => ({
      launch: async () => ({
        newContext: async () => ({
          newPage: async () => {
            let currentUrl = "";
            return {
              on() {},
              async goto(url) { currentUrl = url; return { status: () => 200 }; },
              async waitForTimeout() {},
              async title() { return "SDK OutDir"; },
              url() { return currentUrl; },
              async evaluate() { return { broken: 0, overflow: 0 }; },
              async screenshot({ path }) {
                const png = encodePngRgba(24, 16, Buffer.alloc(24 * 16 * 4, 255));
                await writeFile(path, png);
                return png;
              }
            };
          },
          async close() {}
        }),
        async close() {}
      })
    });

    const mon = await runMonitorCheck({
      repo,
      outDir: "rel-mon",
      afterUrl: "https://sdk.example.local",
      mobile: false,
      launcher
    });
    assert.equal(mon.monitorPath, join(repo, "rel-mon", "monitor.json"));

    const batch = await runBatchAudit(["https://sdk.example.local"], {
      repo,
      outDir: "rel-batch",
      mobile: false,
      launcher
    });
    assert.equal(batch.batchPath, join(repo, "rel-batch", "batch.json"));

    const ship = await runShipCheck("https://sdk.example.local", {
      repo,
      outDir: "rel-ship",
      mobile: false,
      launcher
    });
    assert.equal(ship.shipPath, join(repo, "rel-ship", "ship.json"));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("generatePortfolioFromPaths and generateShareableReport resolve relative paths against repo", async () => {
  const { mkdir } = await import("node:fs/promises");
  const { generatePortfolioFromPaths } = await import("../bin/portfolio.mjs");
  const { generateShareableReport } = await import("../bin/report.mjs");
  const repo = await mkdtemp(join(tmpdir(), "proofrun-portfolio-report-rel-"));
  try {
    await mkdir(join(repo, "bundles"), { recursive: true });
    await writeFile(join(repo, "bundles", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://rel.example.local",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      totalIssues: 0,
      routes: []
    }), "utf8");

    const portRes = await generatePortfolioFromPaths(["bundles/audit.json"], {
      repo,
      outDir: "rel-portfolio"
    });
    assert.equal(portRes.jsonPath, join(repo, "rel-portfolio", "portfolio.json"));

    const repRes = await generateShareableReport("bundles/audit.json", {
      repo,
      outDir: "rel-report",
      writeFiles: true
    });
    assert.equal(repRes.htmlPath, join(repo, "rel-report", "report.html"));
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});

test("generateSarifFromFile, generateBadgeFromFile, and generateCardFromFile resolve relative paths against repo", async () => {
  const { mkdir, readFile } = await import("node:fs/promises");
  const { generateSarifFromFile, generateBadgeFromFile, generateCardFromFile } = await import("../bin/sdk.mjs");
  const repo = await mkdtemp(join(tmpdir(), "proofrun-sbc-rel-"));
  try {
    await mkdir(join(repo, "bundles"), { recursive: true });
    await writeFile(join(repo, "bundles", "audit.json"), JSON.stringify({
      kind: "proofrun-site-audit",
      afterOrigin: "https://rel.example.local",
      verdict: "PASS",
      healthScore: 100,
      grade: "A",
      totalIssues: 0,
      routes: []
    }), "utf8");

    const sarifRes = await generateSarifFromFile("bundles/audit.json", { repo, outPath: "out/results.sarif" });
    assert.equal(sarifRes.outPath, join(repo, "out", "results.sarif"));

    const badgeRes = await generateBadgeFromFile("bundles/audit.json", { repo, outPath: "out/badge.svg" });
    assert.equal(badgeRes.outPath, join(repo, "out", "badge.svg"));

    const cardRes = await generateCardFromFile("bundles/audit.json", { repo, outPath: "out/qa-card.svg" });
    assert.equal(cardRes.outPath, join(repo, "out", "qa-card.svg"));

    const dts = await readFile(new URL("../types/index.d.ts", import.meta.url), "utf8");
    const portSig = dts.slice(dts.indexOf("export function generatePortfolioFromPaths"), dts.indexOf("export function generatePortfolioFromPaths") + 280);
    assert.match(portSig, /repo\?: string/);
    const cfgIface = dts.slice(dts.indexOf("export interface ProofRunConfig"), dts.indexOf("export function detectProjectDefaults"));
    assert.match(cfgIface, /strictSecurityProbes\?: boolean/);
    const initSig = dts.slice(dts.indexOf("export function initProofRunConfig"), dts.indexOf("export interface WatchCycle"));
    assert.match(initSig, /strictSecurityProbes\?: boolean/);
  } finally {
    await rm(repo, { recursive: true, force: true });
  }
});
