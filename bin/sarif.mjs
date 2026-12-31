import { mkdir, readFile, writeFile } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const VERSION = (() => {
  try {
    return JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
  } catch {
    return "0.0.0";
  }
})();

export const PROOFRUN_SARIF_RULES = Object.freeze({
  blank: {
    id: "proofrun/blank",
    name: "BlankScreenDetected",
    level: "error",
    shortDescription: "Rendered page appears blank or uniform single-color.",
    help: "Check for uncaught runtime exceptions, missing root mounts, or blocked stylesheets."
  },
  "step-error": {
    id: "proofrun/step-error",
    name: "PageLoadOrStepError",
    level: "error",
    shortDescription: "Page failed to load or an interactive step failed.",
    help: "Verify the target URL is reachable and interactive selectors exist before capture."
  },
  "cta-occluded": {
    id: "proofrun/cta-occluded",
    name: "CtaOccluded",
    level: "error",
    shortDescription: "Primary CTA or interactive control is occluded by another element.",
    help: "Inspect z-index stacking contexts, sticky headers, and modal backdrops overlapping the control."
  },
  "broken-copy": {
    id: "proofrun/broken-copy",
    name: "BrokenPlaceholderCopy",
    level: "error",
    shortDescription: "Unrendered runtime placeholder text (undefined, NaN, [object Object]) is visible.",
    help: "Guard template interpolation and API responses with fallback values."
  },
  "hydration-mismatch": {
    id: "proofrun/hydration-mismatch",
    name: "SsrHydrationMismatch",
    level: "error",
    shortDescription: "Server-rendered HTML did not match client hydration output.",
    help: "Avoid non-deterministic values during SSR initial render or defer client-only branches to useEffect."
  },
  network: {
    id: "proofrun/network",
    name: "NetworkRequestFailure",
    level: "error",
    shortDescription: "HTTP 4xx/5xx or failed network request occurred during render.",
    help: "Fix broken asset/API URLs or handle failed requests gracefully."
  },
  overflow: {
    id: "proofrun/overflow",
    name: "HorizontalOverflow",
    level: "error",
    shortDescription: "Document scrollWidth exceeds viewport width.",
    help: "Add responsive constraints (max-w-full, overflow-x-hidden, flex-wrap) to wide containers."
  },
  "cls-shift": {
    id: "proofrun/cls-shift",
    name: "CumulativeLayoutShift",
    level: "warning",
    shortDescription: "Measured Cumulative Layout Shift (CLS) exceeded 0.1.",
    help: "Reserve explicit width/height for images and async containers to prevent layout jumps."
  },
  "mixed-content": {
    id: "proofrun/mixed-content",
    name: "HttpsMixedContent",
    level: "error",
    shortDescription: "Insecure http:// resource requested from an https:// page.",
    help: "Upgrade subresource URLs to https:// or relative paths."
  },
  "csp-violation": {
    id: "proofrun/csp-violation",
    name: "ContentSecurityPolicyViolation",
    level: "error",
    shortDescription: "Browser blocked a resource or script due to Content Security Policy.",
    help: "Allow the trusted origin/nonce in Content-Security-Policy or remove inline script usage."
  },
  console: {
    id: "proofrun/console",
    name: "BrowserConsoleError",
    level: "error",
    shortDescription: "JavaScript console error or uncaught pageerror occurred.",
    help: "Inspect the browser console message and resolve the runtime exception."
  },
  "diff-threshold": {
    id: "proofrun/diff-threshold",
    name: "VisualDiffThresholdExceeded",
    level: "warning",
    shortDescription: "Visual pixel difference exceeded allowed maxDiffRatio.",
    help: "Review the Before/After diff heatmap to verify whether the visual change is intentional."
  },
  "low-contrast": {
    id: "proofrun/low-contrast",
    name: "WcgLowContrast",
    level: "warning",
    shortDescription: "Text contrast ratio is below WCAG 2.1 AA minimum (4.5:1 normal, 3.0:1 large).",
    help: "Increase foreground/background color contrast to meet WCAG 2.1 AA."
  },
  "unlabeled-control": {
    id: "proofrun/unlabeled-control",
    name: "UnlabeledInteractiveControl",
    level: "warning",
    shortDescription: "Interactive button, link, or input lacks an accessible name.",
    help: "Add visible text, aria-label, or an associated <label> element."
  },
  "dead-link": {
    id: "proofrun/dead-link",
    name: "DeadPlaceholderLink",
    level: "warning",
    shortDescription: "Visible anchor uses placeholder href ('#', empty, or javascript:void(0)).",
    help: "Wire the anchor to a real route or use a <button> for JS-only actions."
  },
  "text-clipped": {
    id: "proofrun/text-clipped",
    name: "ClippedTextOverflow",
    level: "warning",
    shortDescription: "Text content overflows its clipped container.",
    help: "Allow wrapping, increase container bounds, or use intentional truncation."
  },
  "broken-image": {
    id: "proofrun/broken-image",
    name: "BrokenImageElement",
    level: "warning",
    shortDescription: "One or more <img> elements failed to decode (naturalWidth === 0).",
    help: "Verify the image asset path and server response."
  },
  "small-target": {
    id: "proofrun/small-target",
    name: "UndersizedTouchTarget",
    level: "warning",
    shortDescription: "Interactive control is smaller than 24x24px (WCAG 2.5.8).",
    help: "Increase padding or hit area to at least 24x24 CSS pixels."
  },
  "missing-alt": {
    id: "proofrun/missing-alt",
    name: "MissingImageAltText",
    level: "warning",
    shortDescription: "Visible non-decorative <img> is missing an alt attribute.",
    help: "Add descriptive alt text or alt=\"\" for decorative images."
  },
  "focus-outline": {
    id: "proofrun/focus-outline",
    name: "MissingFocusOutline",
    level: "warning",
    shortDescription: "Focusable control suppresses outline without a replacement focus indicator.",
    help: "Restore focus-visible outline or ring styling for keyboard users."
  },
  "keyboard-trap": {
    id: "proofrun/keyboard-trap",
    name: "KeyboardFocusTrap",
    level: "error",
    shortDescription: "Keyboard Tab navigation is trapped on a control or cannot reach interactive controls.",
    help: "Remove keydown Tab prevention or negative tabindex blocking so keyboard users can Tab through controls."
  },
  "heavy-asset": {
    id: "proofrun/heavy-asset",
    name: "HeavyAssetBloat",
    level: "warning",
    shortDescription: "Image or JS bundle transferSize exceeded 500 KB.",
    help: "Compress images (WebP/AVIF) or code-split oversized JavaScript bundles."
  },
  "launch-meta": {
    id: "proofrun/launch-meta",
    name: "IncompleteLaunchMetadata",
    level: "warning",
    shortDescription: "Missing or localhost og:image, meta description, or default scaffold favicon.",
    help: "Set an absolute HTTPS og:image, meta description, and custom favicon before launch."
  },
  "noindex-block": {
    id: "proofrun/noindex-block",
    name: "RobotsNoindexBlock",
    level: "error",
    shortDescription: "Page contains a robots noindex directive that prevents search engine indexing.",
    help: "Remove noindex from <meta name=\"robots\"> before production launch."
  },
  "missing-canonical": {
    id: "proofrun/missing-canonical",
    name: "MissingCanonicalLink",
    level: "warning",
    shortDescription: "Public page is missing a <link rel=\"canonical\"> tag.",
    help: "Add <link rel=\"canonical\" href=\"https://...\"> in <head>."
  },
  "heading-hierarchy": {
    id: "proofrun/heading-hierarchy",
    name: "BrokenHeadingHierarchy",
    level: "warning",
    shortDescription: "Visible headings skip hierarchy levels or contain multiple <h1> elements.",
    help: "Use a single visible <h1> and increment heading levels sequentially (h1 -> h2 -> h3)."
  },
  "robots-disallow-all": {
    id: "proofrun/robots-disallow-all",
    name: "RobotsTxtDisallowAll",
    level: "error",
    shortDescription: "Site /robots.txt contains `User-agent: *` with `Disallow: /`, de-indexing the entire site from search engines.",
    help: "Replace `Disallow: /` in public/robots.txt (or app/robots.ts) with `Allow: /` and link your production sitemap before launch."
  },
  "missing-html-lang": {
    id: "proofrun/missing-html-lang",
    name: "MissingHtmlLang",
    level: "warning",
    shortDescription: "Root <html> element is missing a non-empty lang attribute.",
    help: "Set <html lang=\"en\"> (or the page's primary language code) for accessibility and SEO."
  },
  "template-title": {
    id: "proofrun/template-title",
    name: "BoilerplateDocumentTitle",
    level: "warning",
    shortDescription: "Page <title> still uses default framework boilerplate.",
    help: "Replace the scaffold title with your product or page title."
  },
  "portfolio-project-fail": {
    id: "proofrun/portfolio-project-fail",
    name: "PortfolioProjectFailed",
    level: "error",
    shortDescription: "A client project in the ProofRun portfolio rollup failed its visual or QA audit.",
    help: "Inspect the project's audit scorecard and fix all blocking issues."
  },
  "invalid-receipt": {
    id: "proofrun/invalid-receipt",
    name: "InvalidSignOffReceipt",
    level: "error",
    shortDescription: "Attached PBP v1 SHA-256 sign-off receipt failed cryptographic integrity verification.",
    help: "Re-run the audit with --receipt to regenerate a valid tamper-evident signoff.json."
  },
  "monitor-sla-fail": {
    id: "proofrun/monitor-sla-fail",
    name: "MonitorSlaFailure",
    level: "error",
    shortDescription: "Production SLA monitor check failed.",
    help: "Inspect the linked audit.json or run `proofrun fix-prompt` on monitor.json."
  },
  "leaked-secret": {
    id: "proofrun/leaked-secret",
    name: "ClientSideSecretExposure",
    level: "error",
    securitySeverity: "9.8",
    cwe: "external/cwe/cwe-798",
    shortDescription: "Live API key, private key, or Supabase service_role JWT exposed in client-rendered HTML or inline scripts.",
    help: "Remove the secret from client code immediately, move it to server-side environment variables, and rotate the exposed credential."
  },
  "insecure-form": {
    id: "proofrun/insecure-form",
    name: "InsecureHttpFormAction",
    level: "error",
    securitySeverity: "7.5",
    cwe: "external/cwe/cwe-319",
    shortDescription: "HTTPS page submits a form over plaintext HTTP.",
    help: "Update the form action URL to use HTTPS so submitted credentials and user inputs are encrypted in transit."
  },
  "supabase-rls-open": {
    id: "proofrun/supabase-rls-open",
    name: "SupabaseRlsDisabled",
    level: "error",
    securitySeverity: "9.8",
    cwe: "external/cwe/cwe-284",
    shortDescription: "Supabase PostgREST table returns rows to unauthenticated anon key requests without Row-Level Security.",
    help: "Enable Row-Level Security with `ALTER TABLE public.\"<table>\" ENABLE ROW LEVEL SECURITY;` and add strict authenticated/owner policies."
  },
  "exposed-env": {
    id: "proofrun/exposed-env",
    name: "PubliclyExposedEnvFile",
    level: "error",
    securitySeverity: "9.8",
    cwe: "external/cwe/cwe-538",
    shortDescription: "Server returned an environment variable file at /.env over HTTP.",
    help: "Block access to dotfiles (/.env*) at your web server or CDN, remove .env from the public build directory, and rotate all exposed secrets."
  },
  "exposed-git": {
    id: "proofrun/exposed-git",
    name: "PubliclyExposedGitMetadata",
    level: "error",
    securitySeverity: "9.1",
    cwe: "external/cwe/cwe-538",
    shortDescription: "Server exposed Git repository metadata at /.git/HEAD over HTTP.",
    help: "Deny HTTP access to /.git/* at your reverse proxy/web server and never deploy the .git folder to static hosting."
  },
  "exposed-sourcemap": {
    id: "proofrun/exposed-sourcemap",
    name: "PublicProductionSourceMap",
    level: "warning",
    securitySeverity: "5.3",
    cwe: "external/cwe/cwe-540",
    shortDescription: "Publicly accessible production JavaScript source map (*.js.map) exposes original source files.",
    help: "Disable public source map generation or upload source maps privately to your error tracker instead of serving *.js.map publicly."
  },
  "missing-security-headers": {
    id: "proofrun/missing-security-headers",
    name: "MissingHttpSecurityHeaders",
    level: "warning",
    securitySeverity: "5.0",
    cwe: "external/cwe/cwe-693",
    shortDescription: "HTTPS response is missing baseline security headers (Strict-Transport-Security, clickjacking defense, or X-Content-Type-Options: nosniff).",
    help: "Configure Strict-Transport-Security, X-Frame-Options: DENY (or CSP frame-ancestors), and X-Content-Type-Options: nosniff in vercel.json, next.config.mjs, or your reverse proxy."
  },
  "insecure-cookie": {
    id: "proofrun/insecure-cookie",
    name: "InsecureAuthCookieFlags",
    level: "error",
    securitySeverity: "6.5",
    cwe: "external/cwe/cwe-614",
    shortDescription: "Session or authentication cookie is missing HttpOnly, Secure, or SameSite flags.",
    help: "Set `HttpOnly; Secure; SameSite=Lax` on all session and authentication cookies to prevent XSS token theft and CSRF."
  },
  "broken-link": {
    id: "proofrun/broken-link",
    name: "BrokenLink",
    level: "error",
    shortDescription: "Crawled anchor or route returned an HTTP 4xx/5xx error or failed to resolve.",
    help: "Fix or redirect the broken target URL or remove the stale link from the referring page."
  },
  "broken-asset": {
    id: "proofrun/broken-asset",
    name: "BrokenAsset",
    level: "error",
    shortDescription: "Referenced image, script, or stylesheet asset failed to load (HTTP 4xx/5xx or network error).",
    help: "Restore the missing asset file or update its URL so all static resources return HTTP 200."
  },
  "lcp-slow": {
    id: "proofrun/lcp-slow",
    name: "SlowLargestContentfulPaint",
    level: "warning",
    shortDescription: "Measured Largest Contentful Paint (LCP) exceeded Google Core Web Vitals Good threshold (2500ms).",
    help: "Prioritize the LCP resource with fetchpriority=\"high\", preload hero assets, serve AVIF/WebP images, and remove render-blocking scripts."
  },
  "ttfb-slow": {
    id: "proofrun/ttfb-slow",
    name: "SlowTimeToFirstByte",
    level: "warning",
    shortDescription: "Server Time to First Byte (TTFB) exceeded Google Core Web Vitals Good threshold (800ms).",
    help: "Add CDN/edge caching, optimize slow SSR database queries, and enable HTTP compression or streaming responses."
  },
  "lcp-lazy-loaded": {
    id: "proofrun/lcp-lazy-loaded",
    name: "LazyLoadedLcpImage",
    level: "warning",
    shortDescription: "Above-the-fold Largest Contentful Paint (LCP) image erroneously sets loading=\"lazy\".",
    help: "Remove loading=\"lazy\" from above-the-fold hero images and apply fetchpriority=\"high\" with explicit width and height attributes."
  },
  "missing-main-landmark": {
    id: "proofrun/missing-main-landmark",
    name: "MissingOrDuplicateMainLandmark",
    level: "warning",
    shortDescription: "Page lacks a single <main> landmark region required for WCAG 1.3.1 screen-reader navigation.",
    help: "Wrap primary page content inside exactly one <main> element (and avoid duplicate visible <main> landmarks)."
  },
  "form-missing-autocomplete": {
    id: "proofrun/form-missing-autocomplete",
    name: "FormInputMissingAutocomplete",
    level: "warning",
    shortDescription: "Personal-data form input omits a valid HTML autocomplete attribute (WCAG 1.3.5).",
    help: "Add the appropriate autocomplete token (e.g. email, current-password, new-password, tel, name, postal-code) so password managers and autofill work reliably."
  }
});

function toSarifUri(routeOrUrl, fallback = "index.html") {
  const raw = String(routeOrUrl ?? "").trim();
  if (!raw) return fallback;
  if (raw.startsWith("/")) {
    return raw === "/" ? "index.html" : raw.slice(1);
  }
  try {
    const parsed = new URL(raw);
    const p = parsed.pathname || "/";
    return p === "/" ? "index.html" : p.replace(/^\/+/, "");
  } catch {
    return raw.replace(/^\/+/, "") || fallback;
  }
}

function resolveRule(kind) {
  const key = String(kind ?? "unknown").trim();
  return PROOFRUN_SARIF_RULES[key] ?? {
    id: `proofrun/${key || "issue"}`,
    name: "ProofRunIssue",
    level: "warning",
    shortDescription: `ProofRun detected a ${key || "visual/DOM"} issue.`,
    help: "Inspect the ProofRun report for full diagnostic details."
  };
}

export function buildSarifReport(manifest, { toolVersion = VERSION, baseUri = null } = {}) {
  if (!manifest || typeof manifest !== "object") {
    throw new Error("Invalid ProofRun manifest for SARIF export.");
  }

  const ruleMap = new Map();
  const results = [];

  const registerRule = (rule) => {
    if (!ruleMap.has(rule.id)) {
      ruleMap.set(rule.id, {
        id: rule.id,
        name: rule.name,
        shortDescription: { text: rule.shortDescription },
        help: { text: rule.help },
        defaultConfiguration: { level: rule.level },
        ...(rule.securitySeverity
          ? {
              properties: {
                "security-severity": rule.securitySeverity,
                tags: ["security", ...(rule.cwe ? [rule.cwe] : [])]
              }
            }
          : {})
      });
    }
  };

  const recordSurfaceIssues = (surface, routePath, targetUrl) => {
    const uri = toSarifUri(baseUri ?? routePath ?? targetUrl);
    for (const issue of surface?.issues ?? []) {
      const rule = resolveRule(issue.kind);
      registerRule(rule);
      const title = issue.titleEn || issue.titleKo || issue.kind;
      const msg = issue.raw ? `[${surface.id}] ${title}: ${issue.raw}` : `[${surface.id}] ${title}`;
      results.push({
        ruleId: rule.id,
        level: rule.level,
        message: { text: msg },
        locations: [
          {
            physicalLocation: {
              artifactLocation: {
                uri,
                uriBaseId: "%SRCROOT%"
              }
            }
          }
        ],
        properties: {
          surfaceId: surface.id,
          ...(routePath ? { route: routePath } : {}),
          ...(targetUrl ? { url: targetUrl } : {}),
          kind: issue.kind
        }
      });
    }
  };

  if (manifest.kind === "proofrun-portfolio-rollup" && Array.isArray(manifest.projects)) {
    const pushPortfolioFinding = (ruleKey, p, text) => {
      const rule = resolveRule(ruleKey);
      registerRule(rule);
      results.push({
        ruleId: rule.id,
        level: rule.level,
        message: { text },
        locations: [{ physicalLocation: { artifactLocation: { uri: toSarifUri(baseUri ?? p.sourcePath ?? p.target), uriBaseId: "%SRCROOT%" } } }],
        properties: {
          client: p.client,
          url: p.target,
          healthScore: p.healthScore,
          grade: p.grade,
          totalIssues: p.totalIssues,
          receiptStatus: p.receiptStatus
        }
      });
    };
    for (const p of manifest.projects) {
      if (p.verdict !== "PASS") {
        pushPortfolioFinding("portfolio-project-fail", p, `[${p.client}] ${p.verdict} (${p.healthScore}/100 ${p.grade}, ${p.totalIssues} issues)`);
      }
      if (p.receiptStatus === "INVALID") {
        pushPortfolioFinding("invalid-receipt", p, `[${p.client}] Invalid PBP v1 SHA-256 sign-off receipt`);
      }
    }
  } else if (manifest.kind === "proofrun-monitor-ledger") {
    const sla = manifest.sla || {};
    const latest = manifest.latest || {};
    const entries = Array.isArray(manifest.recentEntries) ? manifest.recentEntries : [];
    const failingEntries = entries.filter((e) => String(e?.verdict || "").toUpperCase() !== "PASS");
    const items = failingEntries.length > 0
      ? failingEntries
      : (String(sla.latestVerdict || latest.verdict || "PASS").toUpperCase() !== "PASS" ? [latest] : []);
    const rule = resolveRule("monitor-sla-fail");
    for (const entry of items) {
      registerRule(rule);
      const scoreText = typeof entry?.healthScore === "number" ? `${entry.healthScore}/100 ${entry.grade || ""}`.trim() : "FAIL";
      const target = manifest.target || entry?.target || "https://example.com";
      results.push({
        ruleId: rule.id,
        level: rule.level,
        message: { text: `[SLA ${sla.slaPercent ?? 0}%] ${target} failed monitor check (${scoreText})` },
        locations: [{ physicalLocation: { artifactLocation: { uri: toSarifUri(baseUri ?? entry?.auditPath ?? target), uriBaseId: "%SRCROOT%" } } }],
        properties: {
          url: target,
          checkedAt: entry?.checkedAt ?? null,
          healthScore: entry?.healthScore ?? null,
          grade: entry?.grade ?? null,
          slaPercent: sla.slaPercent ?? null
        }
      });
    }
  } else if (Array.isArray(manifest.routes)) {
    for (const route of manifest.routes) {
      for (const surface of route.surfaces ?? []) {
        recordSurfaceIssues(surface, route.route, route.afterUrl ?? manifest.afterOrigin);
      }
    }
  } else if (Array.isArray(manifest.surfaces)) {
    for (const surface of manifest.surfaces) {
      recordSurfaceIssues(surface, null, manifest.afterUrl ?? manifest.startUrl ?? surface.after?.url);
    }
  } else if (Array.isArray(manifest.steps)) {
    for (const step of manifest.steps) {
      const stepIssues = [];
      if (step?.pixelCheck?.isBlank) {
        stepIssues.push({ kind: "blank", titleEn: "Blank or single-color screen", raw: step.error || "blank" });
      }
      if (Number(step?.overflowPx ?? 0) > 0) {
        stepIssues.push({ kind: "overflow", titleEn: `Horizontal overflow +${step.overflowPx}px`, raw: `overflowPx=${step.overflowPx}` });
      }
      if (Number(step?.brokenImages ?? 0) > 0) {
        stepIssues.push({ kind: "broken-image", titleEn: `${step.brokenImages} broken image(s)`, raw: `brokenImages=${step.brokenImages}` });
      }
      const kbTrapCount = Number(step?.domAudit?.keyboardTrapCount ?? step?.keyboardTrapCount ?? 0);
      if (kbTrapCount > 0) {
        const kbTraps = step?.domAudit?.keyboardTraps ?? step?.keyboardTraps;
        const firstTrap = kbTraps?.[0];
        stepIssues.push({
          kind: "keyboard-trap",
          titleEn: `${kbTrapCount} keyboard focus trap(s)`,
          raw: firstTrap ? `${firstTrap.selector} (${firstTrap.reason})` : `keyboardTrapCount=${kbTrapCount}`
        });
      }
      const leakedSecretCount = Number(step?.domAudit?.leakedSecretCount ?? step?.leakedSecretCount ?? 0);
      if (leakedSecretCount > 0) {
        const leakedSecrets = step?.domAudit?.leakedSecrets ?? step?.leakedSecrets;
        const firstSecret = leakedSecrets?.[0];
        stepIssues.push({
          kind: "leaked-secret",
          titleEn: firstSecret
            ? `${leakedSecretCount} leaked client secret(s) (${firstSecret.provider})`
            : `${leakedSecretCount} leaked client secret(s)`,
          raw: firstSecret
            ? `${firstSecret.provider} in ${firstSecret.source} (${firstSecret.masked})`
            : `leakedSecretCount=${leakedSecretCount}`
        });
      }
      const insecureFormCount = Number(step?.domAudit?.insecureFormCount ?? step?.insecureFormCount ?? 0);
      if (insecureFormCount > 0) {
        const insecureForms = step?.domAudit?.insecureForms ?? step?.insecureForms;
        const firstForm = insecureForms?.[0];
        stepIssues.push({
          kind: "insecure-form",
          titleEn: `${insecureFormCount} insecure HTTP form action(s)`,
          raw: firstForm
            ? `${firstForm.selector} posts over plaintext ${firstForm.action}`
            : `insecureFormCount=${insecureFormCount}`
        });
      }
      if (Number(step?.httpStatus ?? 0) >= 400 || Number(step?.networkFailureCount ?? 0) > 0) {
        stepIssues.push({ kind: "network", titleEn: "Network / HTTP failure", raw: step.error || `httpStatus=${step.httpStatus ?? 0}` });
      }
      if (Number(step?.consoleCount ?? 0) > 0) {
        stepIssues.push({ kind: "console", titleEn: `${step.consoleCount} console event(s)`, raw: `consoleCount=${step.consoleCount}` });
      }
      if (stepIssues.length === 0 && step?.status && step.status !== "PASSED") {
        stepIssues.push({ kind: "step-error", titleEn: step.error || `Step ${step.id || ""} failed`, raw: step.error || step.status });
      }
      if (stepIssues.length > 0) {
        recordSurfaceIssues({ id: step.id || "step", issues: stepIssues }, null, step.url ?? manifest.url);
      }
    }
  } else if (manifest.kind === "proofrun-link-audit") {
    const broken = Array.isArray(manifest.brokenLinks) ? manifest.brokenLinks : [];
    for (const item of broken) {
      const ruleKind = item?.kind === "asset" ? "broken-asset" : "broken-link";
      const rule = resolveRule(ruleKind);
      registerRule(rule);
      const foundOn = Array.isArray(item?.foundOn) && item.foundOn[0] ? item.foundOn[0] : manifest.entryUrl;
      const uri = toSarifUri(foundOn, "index.html");
      const scope = item?.isExternal ? "external" : "internal";
      const statusStr = item?.status ? `HTTP ${item.status}` : "network error";
      results.push({
        ruleId: rule.id,
        level: item?.isExternal ? "warning" : "error",
        message: {
          text: `[${scope} ${item?.kind || "link"}] ${item?.url || ""} returned ${statusStr} (found on ${foundOn || manifest.entryUrl || "/"}).`
        },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri }
            }
          }
        ]
      });
    }
  } else if (manifest.kind === "proofrun-ship-check") {
    const pillars = Array.isArray(manifest.pillars) ? manifest.pillars : [];
    const targetUri = toSarifUri(manifest.targetUrl || manifest.afterOrigin, "index.html");
    for (const pillar of pillars) {
      const isFailing = pillar && (pillar.ok === false || String(pillar.status ?? "").toUpperCase() === "FAIL");
      if (!isFailing) continue;
      const id = String(pillar.id || "ship-pillar");
      const ruleKind = id === "launch-readiness"
        ? "noindex-block"
        : (id === "security-headers" ? "missing-security-headers" : (id === "links" ? "broken-link" : id));
      const rule = resolveRule(ruleKind);
      registerRule(rule);
      const label = pillar.labelEn || pillar.labelKo || id;
      const detail = pillar.detailEn || pillar.summaryEn || pillar.detailKo || pillar.summaryKo || "Ship gate check failed";
      results.push({
        ruleId: rule.id,
        level: rule.level,
        message: { text: `[${label}] ${detail}` },
        locations: [
          {
            physicalLocation: {
              artifactLocation: { uri: targetUri }
            }
          }
        ]
      });
    }
  } else {
    throw new Error("Manifest must contain `routes` (audit.json), `surfaces` (compare.json), `steps` (evidence.json), `proofrun-link-audit`, or `proofrun-ship-check`.");
  }

  return {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "ProofRun",
            version: toolVersion,
            informationUri: "https://github.com/solve-for-x-labs/proofrun",
            rules: [...ruleMap.values()]
          }
        },
        results
      }
    ]
  };
}

export async function generateSarifFromFile(inputPath, { repo = null, outPath = null, baseUri = null } = {}) {
  const absRepo = repo ? resolve(repo) : null;
  const absInput = absRepo ? resolve(absRepo, String(inputPath)) : resolve(inputPath);
  const manifest = JSON.parse(await readFile(absInput, "utf8"));
  const sarif = buildSarifReport(manifest, { baseUri });
  const resolvedOut = outPath ? (absRepo ? resolve(absRepo, String(outPath)) : resolve(outPath)) : join(dirname(absInput), "results.sarif");
  await mkdir(dirname(resolvedOut), { recursive: true });
  await writeFile(resolvedOut, JSON.stringify(sarif, null, 2) + "\n", "utf8");
  return {
    sarif,
    outPath: resolvedOut,
    resultCount: sarif.runs[0].results.length
  };
}
