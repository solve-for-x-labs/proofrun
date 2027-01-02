/**
 * Official zero-dependency programmatic SDK for ProofRun & Open Proof Bundle Protocol (PBP v1).
 */
import { collectDefectAnnotations, renderAnnotatedDefectPng } from "./annotate.mjs";
import {
  buildAuditPrMarkdown,
  computeAuditScoreDelta,
  computeHealthScore,
  discoverSitemapRoutes,
  normalizeMaxScoreDrop,
  normalizeMinScore,
  normalizeRoutes,
  parseSitemapXml,
  runSiteAudit,
  uploadAuditPrVisualAssets
} from "./audit.mjs";
import { PROOFRUN_SARIF_RULES, buildSarifReport, generateSarifFromFile } from "./sarif.mjs";
import { discoverSafeExploreTargets, isSafeExploreCandidate, normalizeThemes } from "./explore.mjs";
import { generateBadgeFromFile, renderProofBadgeSvg, resolveBadgeMetrics } from "./badge.mjs";
import { extractCardMetrics, generateCardFromFile, renderShareableQaCardSvg } from "./card.mjs";
import { buildOgFixMetaTags, buildPrCommentMarkdown, buildSocialPreview, captureVisualBaseline, normalizeViewportSurfaces, runVisualCompare } from "./compare.mjs";
import { NETWORK_THROTTLE_PRESETS, normalizeThrottlePreset } from "./cdp.mjs";
import { DEFAULT_CONFIG_FILENAME, detectProjectDefaults, generateCiWorkflowYaml, initProofRunConfig, loadProofRunConfig, validateProofRunConfig } from "./config.mjs";
import { normalizeSetupTargets, SETUP_AI_TARGETS, setupAiIntegrations } from "./setup-ai.mjs";
import { SKILL_TARGETS, installProofRunSkills, normalizeSkillTargets } from "./install-skills.mjs";
import { formatWatchSummary, shouldIgnoreWatchPath, startWatchLoop, writeLiveFixPrompt } from "./watch.mjs";
import { explainEvidenceModel, formatExplanationsText, translateDiagnostic } from "./explain.mjs";
import { buildFixPrompt, normalizeTargetTool } from "./fix-prompt.mjs";
import { analyzePngPixels, diffPngBuffers, renderDiffHeatmapPng } from "./png-pixel.mjs";
import { buildWebhookPayload, detectWebhookFormat, sendWebhookNotification, shouldNotifyVerdict, validateWebhookUrl } from "./notify.mjs";
import { buildPortfolioReport, discoverPortfolioManifestPaths, generatePortfolioFromPaths, renderPortfolioHtml, renderPortfolioMarkdown } from "./portfolio.mjs";
import { buildSignOffReceipt, discoverSignoffReceiptPath, renderSignOffCertificateHtml, verifySignOffReceipt } from "./receipt.mjs";
import { runUrlCheck, validateCheckUrl } from "./check.mjs";
import { formatDoctorReport, runDoctor } from "./doctor.mjs";
import { computeSlaSummary, renderMonitorHtml, renderMonitorMarkdown, runMonitorCheck } from "./monitor.mjs";
import { buildIssuePayload, createIssueFromManifest } from "./issue.mjs";
import { captureStorageState } from "./auth.mjs";
import { detectSupabaseClientConfig, runActiveSecurityProbes } from "./security-probes.mjs";
import { classifyInsecureCookies, classifySecurityHeaders, isAuthCookieName, normalizeHeadersMap } from "./security-headers.mjs";
import { exportFlowToPlaywright, isSensitiveFieldHints, renderFlowReportHtml, runFlowReplay, validateProofRunFlow } from "./flow.mjs";
import { extractHtmlReferences, isPrivateHostname, isSafeCrawlTarget, renderLinkAuditHtml, runLinkAudit } from "./links.mjs";
import { inspectLaunchReadiness, parseRobotsTxt } from "./launch-readiness.mjs";
import { parseBatchTargets, parseBatchTargetsFile, runBatchAudit } from "./batch.mjs";
import { buildShipPillars, renderShipReportHtml, runShipCheck } from "./ship.mjs";
import { SLOP_KINDS, SLOP_PENALTIES, buildSlopFixInstructions, classifySlopFindings, lintStaticHtmlSimplicity } from "./slop-audit.mjs";
import { buildAuditScoreTrend } from "./ui.mjs";

export const PBP_PROTOCOL_VERSION = "pbp/1.0";

const VALID_KINDS = new Set([
  "proofrun-visual-compare",
  "proofrun-site-audit",
  "proofrun-link-audit",
  "proofrun-ship-check",
  "proofrun-signoff-receipt"
]);
const VALID_VERDICTS = new Set(["PASS", "FAIL"]);
const VALID_STATUSES = new Set(["PASSED", "FAILED"]);
const SHA256_RE = /^[a-f0-9]{64}$/;

function validateSurface(surface, prefix, errors) {
  if (!surface || typeof surface !== "object") {
    errors.push(`${prefix}: expected object`);
    return;
  }
  if (typeof surface.id !== "string" || !surface.id.trim()) {
    errors.push(`${prefix}.id: required non-empty string`);
  }
  if (typeof surface.ok !== "boolean") {
    errors.push(`${prefix}.ok: required boolean`);
  }
  if (!Number.isInteger(surface.diffPixels) || surface.diffPixels < 0) {
    errors.push(`${prefix}.diffPixels: expected integer >= 0`);
  }
  if (!Number.isInteger(surface.totalPixels) || surface.totalPixels < 0) {
    errors.push(`${prefix}.totalPixels: expected integer >= 0`);
  }
  if (typeof surface.diffRatio !== "number" || surface.diffRatio < 0 || surface.diffRatio > 1) {
    errors.push(`${prefix}.diffRatio: expected number in [0, 1]`);
  }
  if (typeof surface.diffPercent !== "number" || surface.diffPercent < 0 || surface.diffPercent > 100) {
    errors.push(`${prefix}.diffPercent: expected number in [0, 100]`);
  }
  if (surface.diffBounds !== undefined && surface.diffBounds !== null) {
    const b = surface.diffBounds;
    if (
      typeof b !== "object" ||
      typeof b.x !== "number" ||
      typeof b.y !== "number" ||
      typeof b.width !== "number" ||
      b.width < 0 ||
      typeof b.height !== "number" ||
      b.height < 0
    ) {
      errors.push(`${prefix}.diffBounds: expected { x, y, width >= 0, height >= 0 } or null`);
    }
  }
  if (surface.regionSummary !== undefined && surface.regionSummary !== null) {
    const r = surface.regionSummary;
    for (const band of ["top", "middle", "bottom"]) {
      if (typeof r?.[band] !== "number" || r[band] < 0 || r[band] > 1) {
        errors.push(`${prefix}.regionSummary.${band}: expected number in [0, 1]`);
      }
    }
  }
  if (surface.domAudit !== undefined && surface.domAudit !== null) {
    const d = surface.domAudit;
    if (!Array.isArray(d.clippedElements) || !Array.isArray(d.occludedCtas)) {
      errors.push(`${prefix}.domAudit: clippedElements and occludedCtas must be arrays`);
    } else {
      if (d.clippedCount !== d.clippedElements.length) {
        errors.push(`${prefix}.domAudit.clippedCount: must match clippedElements.length`);
      }
      if (d.occludedCount !== d.occludedCtas.length) {
        errors.push(`${prefix}.domAudit.occludedCount: must match occludedCtas.length`);
      }
      if (d.lowContrastElements !== undefined) {
        if (!Array.isArray(d.lowContrastElements)) {
          errors.push(`${prefix}.domAudit.lowContrastElements: expected array`);
        } else if (d.lowContrastCount !== undefined && d.lowContrastCount !== d.lowContrastElements.length) {
          errors.push(`${prefix}.domAudit.lowContrastCount: must match lowContrastElements.length`);
        }
      }
      if (d.brokenCopyElements !== undefined) {
        if (!Array.isArray(d.brokenCopyElements)) {
          errors.push(`${prefix}.domAudit.brokenCopyElements: expected array`);
        } else if (d.brokenCopyCount !== undefined && d.brokenCopyCount !== d.brokenCopyElements.length) {
          errors.push(`${prefix}.domAudit.brokenCopyCount: must match brokenCopyElements.length`);
        }
      }
      if (d.smallTargets !== undefined) {
        if (!Array.isArray(d.smallTargets)) {
          errors.push(`${prefix}.domAudit.smallTargets: expected array`);
        } else if (d.smallTargetCount !== undefined && d.smallTargetCount !== d.smallTargets.length) {
          errors.push(`${prefix}.domAudit.smallTargetCount: must match smallTargets.length`);
        }
      }
      if (d.unlabeledControls !== undefined) {
        if (!Array.isArray(d.unlabeledControls)) {
          errors.push(`${prefix}.domAudit.unlabeledControls: expected array`);
        } else if (d.unlabeledControlCount !== undefined && d.unlabeledControlCount !== d.unlabeledControls.length) {
          errors.push(`${prefix}.domAudit.unlabeledControlCount: must match unlabeledControls.length`);
        }
      }
      if (d.deadLinks !== undefined) {
        if (!Array.isArray(d.deadLinks)) {
          errors.push(`${prefix}.domAudit.deadLinks: expected array`);
        } else if (d.deadLinkCount !== undefined && d.deadLinkCount !== d.deadLinks.length) {
          errors.push(`${prefix}.domAudit.deadLinkCount: must match deadLinks.length`);
        }
      }
      if (d.launchMetaIssues !== undefined) {
        if (!Array.isArray(d.launchMetaIssues)) {
          errors.push(`${prefix}.domAudit.launchMetaIssues: expected array`);
        } else if (d.launchMetaIssueCount !== undefined && d.launchMetaIssueCount !== d.launchMetaIssues.length) {
          errors.push(`${prefix}.domAudit.launchMetaIssueCount: must match launchMetaIssues.length`);
        }
      }
      if (d.seoStructureIssues !== undefined) {
        if (!Array.isArray(d.seoStructureIssues)) {
          errors.push(`${prefix}.domAudit.seoStructureIssues: expected array`);
        } else if (d.seoStructureCount !== undefined && d.seoStructureCount !== d.seoStructureIssues.length) {
          errors.push(`${prefix}.domAudit.seoStructureCount: must match seoStructureIssues.length`);
        }
      }
      if (d.missingAltImages !== undefined) {
        if (!Array.isArray(d.missingAltImages)) {
          errors.push(`${prefix}.domAudit.missingAltImages: expected array`);
        } else if (d.missingAltCount !== undefined && d.missingAltCount !== d.missingAltImages.length) {
          errors.push(`${prefix}.domAudit.missingAltCount: must match missingAltImages.length`);
        }
      }
      if (d.missingFocusOutlines !== undefined) {
        if (!Array.isArray(d.missingFocusOutlines)) {
          errors.push(`${prefix}.domAudit.missingFocusOutlines: expected array`);
        } else if (d.missingFocusOutlineCount !== undefined && d.missingFocusOutlineCount !== d.missingFocusOutlines.length) {
          errors.push(`${prefix}.domAudit.missingFocusOutlineCount: must match missingFocusOutlines.length`);
        }
      }
      if (d.keyboardTraps !== undefined) {
        if (!Array.isArray(d.keyboardTraps)) {
          errors.push(`${prefix}.domAudit.keyboardTraps: expected array`);
        } else if (d.keyboardTrapCount !== undefined && d.keyboardTrapCount !== d.keyboardTraps.length) {
          errors.push(`${prefix}.domAudit.keyboardTrapCount: must match keyboardTraps.length`);
        }
      }
      if (d.heavyAssets !== undefined) {
        if (!Array.isArray(d.heavyAssets)) {
          errors.push(`${prefix}.domAudit.heavyAssets: expected array`);
        } else if (d.heavyAssetCount !== undefined && d.heavyAssetCount !== d.heavyAssets.length) {
          errors.push(`${prefix}.domAudit.heavyAssetCount: must match heavyAssets.length`);
        }
      }
      if (d.mixedContentItems !== undefined) {
        if (!Array.isArray(d.mixedContentItems)) {
          errors.push(`${prefix}.domAudit.mixedContentItems: expected array`);
        } else if (d.mixedContentCount !== undefined && d.mixedContentCount !== d.mixedContentItems.length) {
          errors.push(`${prefix}.domAudit.mixedContentCount: must match mixedContentItems.length`);
        }
      }
      if (d.securityProbes !== undefined) {
        if (!Array.isArray(d.securityProbes)) {
          errors.push(`${prefix}.domAudit.securityProbes: expected array`);
        } else if (d.securityProbeCount !== undefined && d.securityProbeCount !== d.securityProbes.length) {
          errors.push(`${prefix}.domAudit.securityProbeCount: must match securityProbes.length`);
        }
      }
    }
  }
  if (surface.cls !== undefined && (typeof surface.cls !== "number" || surface.cls < 0)) {
    errors.push(`${prefix}.cls: expected number >= 0`);
  }
  if (!Array.isArray(surface.issues)) {
    errors.push(`${prefix}.issues: expected array`);
  }
}

export function validateProofBundle(bundle) {
  const errors = [];
  if (!bundle || typeof bundle !== "object") {
    return { valid: false, protocol: null, kind: null, errors: ["bundle: expected JSON object"] };
  }

  if (typeof bundle.schemaVersion !== "string" || !bundle.schemaVersion.trim()) {
    errors.push("schemaVersion: required non-empty string");
  }
  if (bundle.protocol !== undefined && bundle.protocol !== PBP_PROTOCOL_VERSION) {
    errors.push(`protocol: expected "${PBP_PROTOCOL_VERSION}"`);
  }
  if (!VALID_KINDS.has(bundle.kind)) {
    errors.push(`kind: expected one of ${[...VALID_KINDS].join(", ")}`);
  }
  if (!VALID_VERDICTS.has(bundle.verdict)) {
    errors.push("verdict: expected PASS or FAIL");
  }
  if (!VALID_STATUSES.has(bundle.status)) {
    errors.push("status: expected PASSED or FAILED");
  }
  if (typeof bundle.capturedAt !== "string" || Number.isNaN(Date.parse(bundle.capturedAt))) {
    errors.push("capturedAt: expected valid ISO-8601 date-time string");
  }
  if (!bundle.fingerprint || typeof bundle.fingerprint !== "object") {
    errors.push("fingerprint: required object");
  }
  if (typeof bundle.artifactSha256 !== "string" || !SHA256_RE.test(bundle.artifactSha256)) {
    errors.push("artifactSha256: expected 64-character lowercase hex SHA-256 digest");
  }

  if (bundle.kind === "proofrun-site-audit") {
    if (typeof bundle.healthScore !== "number" || bundle.healthScore < 0 || bundle.healthScore > 100) {
      errors.push("healthScore: expected number in [0, 100]");
    }
    if (!Array.isArray(bundle.routes) || bundle.routes.length === 0) {
      errors.push("routes: required non-empty array");
    } else {
      bundle.routes.forEach((route, rIdx) => {
        if (typeof route?.route !== "string" || !route.route.startsWith("/")) {
          errors.push(`routes[${rIdx}].route: expected path starting with '/'`);
        }
        if (!VALID_VERDICTS.has(route?.verdict)) {
          errors.push(`routes[${rIdx}].verdict: expected PASS or FAIL`);
        }
        if (!Array.isArray(route?.surfaces) || route.surfaces.length === 0) {
          errors.push(`routes[${rIdx}].surfaces: required non-empty array`);
        } else {
          route.surfaces.forEach((s, sIdx) => validateSurface(s, `routes[${rIdx}].surfaces[${sIdx}]`, errors));
        }
      });
    }
  } else if (bundle.kind === "proofrun-link-audit") {
    if (typeof bundle.entryUrl !== "string" || !bundle.entryUrl.trim()) {
      errors.push("entryUrl: required non-empty string");
    }
    if (typeof bundle.healthScore !== "number" || bundle.healthScore < 0 || bundle.healthScore > 100) {
      errors.push("healthScore: expected number in [0, 100]");
    }
    if (!Array.isArray(bundle.brokenLinks)) {
      errors.push("brokenLinks: expected array");
    }
  } else if (bundle.kind === "proofrun-ship-check") {
    if (typeof bundle.targetUrl !== "string" || !bundle.targetUrl.trim()) {
      errors.push("targetUrl: required non-empty string");
    }
    if (typeof bundle.healthScore !== "number" || bundle.healthScore < 0 || bundle.healthScore > 100) {
      errors.push("healthScore: expected number in [0, 100]");
    }
    if (bundle.shipDecision !== "SHIP_READY" && bundle.shipDecision !== "DO_NOT_SHIP") {
      errors.push("shipDecision: expected SHIP_READY or DO_NOT_SHIP");
    }
    if (!Array.isArray(bundle.pillars) || bundle.pillars.length === 0) {
      errors.push("pillars: required non-empty array");
    }
  } else {
    if (!Array.isArray(bundle.surfaces) || bundle.surfaces.length === 0) {
      errors.push("surfaces: required non-empty array");
    } else {
      bundle.surfaces.forEach((s, idx) => validateSurface(s, `surfaces[${idx}]`, errors));
    }
  }

  if (bundle.signOff !== undefined && bundle.signOff !== null) {
    if (bundle.signOff.decision !== "APPROVED" && bundle.signOff.decision !== "CHANGES_REQUESTED") {
      errors.push("signOff.decision: expected APPROVED or CHANGES_REQUESTED");
    }
    if (typeof bundle.signOff.signedAt !== "string" || Number.isNaN(Date.parse(bundle.signOff.signedAt))) {
      errors.push("signOff.signedAt: expected valid ISO-8601 date-time string");
    }
  }

  return {
    valid: errors.length === 0,
    protocol: bundle.protocol ?? PBP_PROTOCOL_VERSION,
    kind: typeof bundle.kind === "string" ? bundle.kind : null,
    errors
  };
}

export {
  DEFAULT_CONFIG_FILENAME,
  detectProjectDefaults,
  generateCiWorkflowYaml,
  NETWORK_THROTTLE_PRESETS,
  normalizeThrottlePreset,
  initProofRunConfig,
  loadProofRunConfig,
  validateProofRunConfig,
  SETUP_AI_TARGETS,
  normalizeSetupTargets,
  setupAiIntegrations,
  SKILL_TARGETS,
  normalizeSkillTargets,
  installProofRunSkills,
  renderProofBadgeSvg,
  resolveBadgeMetrics,
  generateBadgeFromFile,
  extractCardMetrics,
  renderShareableQaCardSvg,
  generateCardFromFile,
  startWatchLoop,
  shouldIgnoreWatchPath,
  formatWatchSummary,
  writeLiveFixPrompt,
  runVisualCompare as compareUrls,
  captureVisualBaseline as captureBaseline,
  normalizeViewportSurfaces,
  runSiteAudit as auditSite,
  buildFixPrompt as compileFixPrompt,
  normalizeTargetTool,
  normalizeRoutes,
  normalizeMaxScoreDrop,
  normalizeMinScore,
  parseSitemapXml,
  discoverSitemapRoutes,
  computeAuditScoreDelta,
  computeHealthScore,
  PROOFRUN_SARIF_RULES,
  buildSarifReport,
  generateSarifFromFile,
  buildAuditPrMarkdown,
  uploadAuditPrVisualAssets,
  buildPrCommentMarkdown,
  buildSocialPreview,
  buildOgFixMetaTags,
  analyzePngPixels as inspectPng,
  diffPngBuffers as diffPng,
  renderDiffHeatmapPng as renderDiffHeatmap,
  collectDefectAnnotations,
  renderAnnotatedDefectPng,
  isSafeExploreCandidate,
  normalizeThemes,
  discoverSafeExploreTargets,
  explainEvidenceModel as explainDiagnostics,
  formatExplanationsText,
  translateDiagnostic,
  buildAuditScoreTrend,
  buildSignOffReceipt,
  discoverSignoffReceiptPath,
  renderSignOffCertificateHtml,
  verifySignOffReceipt,
  validateWebhookUrl,
  detectWebhookFormat,
  shouldNotifyVerdict,
  buildWebhookPayload,
  sendWebhookNotification,
  buildPortfolioReport,
  discoverPortfolioManifestPaths,
  renderPortfolioHtml,
  renderPortfolioMarkdown,
  generatePortfolioFromPaths,
  runUrlCheck as checkUrl,
  validateCheckUrl,
  runDoctor,
  formatDoctorReport,
  runMonitorCheck,
  computeSlaSummary,
  renderMonitorHtml,
  renderMonitorMarkdown,
  buildIssuePayload,
  createIssueFromManifest,
  captureStorageState,
  detectSupabaseClientConfig,
  runActiveSecurityProbes,
  classifySecurityHeaders,
  classifyInsecureCookies,
  isAuthCookieName,
  normalizeHeadersMap,
  validateProofRunFlow,
  exportFlowToPlaywright,
  runFlowReplay,
  renderFlowReportHtml,
  isSensitiveFieldHints,
  extractHtmlReferences,
  isPrivateHostname,
  isSafeCrawlTarget,
  renderLinkAuditHtml,
  runLinkAudit,
  parseRobotsTxt,
  inspectLaunchReadiness,
  parseBatchTargets,
  parseBatchTargetsFile,
  runBatchAudit,
  buildShipPillars,
  renderShipReportHtml,
  runShipCheck,
  SLOP_KINDS,
  SLOP_PENALTIES,
  classifySlopFindings,
  buildSlopFixInstructions,
  lintStaticHtmlSimplicity
};
