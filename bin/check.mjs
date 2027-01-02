import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { analyzePngPixels } from "./png-pixel.mjs";
import { normalizeThrottlePreset, resolveBrowserLauncher } from "./cdp.mjs";
import { applyStorageState, classifyClientSecrets, classifyInsecureForms, isBenignNetworkNoise, loadStorageState, normalizeMaskSelectors, normalizeViewportSurfaces, runKeyboardFocusAudit } from "./compare.mjs";
import { computeFingerprint } from "./record.mjs";
import { generateShareableReport } from "./report.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

export function validateCheckUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl ?? "").trim());
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}. Pass a full http:// or https:// URL (e.g. https://example.com).`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol "${parsed.protocol}". Only http: and https: are allowed.`);
  }
  return parsed.toString();
}

async function defaultPlaywrightLauncher() {
  try {
    const pw = await import("playwright");
    return pw.chromium;
  } catch {
    throw new Error(
      "Zero-config URL check needs Playwright + Chromium.\n" +
      "Install once with: npm install -D playwright && npx playwright install chromium\n" +
      "Or try the zero-dependency preview right now: proofrun demo"
    );
  }
}

async function captureSurface(browser, { id, label, url, viewport, screensDir, videoDir, timeoutMs, waitMs, storageState = null, checkKeyboard = false, strictSecurityProbes = false, throttle = null, maskSelectors = [] }) {
  const started = Date.now();
  const contextOptions = { viewport };
  if (videoDir) contextOptions.recordVideo = { dir: videoDir, size: viewport };
  const context = await browser.newContext(contextOptions);
  await applyStorageState(context, storageState, url);
  const page = await context.newPage();
  const resolvedThrottle = normalizeThrottlePreset(throttle);
  if (resolvedThrottle !== "none" && typeof page.setNetworkThrottle === "function") {
    await page.setNetworkThrottle(resolvedThrottle);
  }

  const consoleEvents = [];
  const networkFailures = [];
  page.on("console", (msg) => {
    const type = String(msg.type?.() ?? "").toLowerCase();
    const text = String(msg.text?.() ?? "");
    if (type === "error" && /ERR_BLOCKED_BY_CLIENT/i.test(text)) return;
    consoleEvents.push({ type: msg.type(), text });
  });
  page.on("pageerror", (err) => consoleEvents.push({ type: "pageerror", text: err?.message ?? String(err) }));
  page.on("requestfailed", (req) => {
    const reqUrl = req.url();
    const errorText = req.failure()?.errorText ?? "requestfailed";
    if (isBenignNetworkNoise({ pageUrl: url, requestUrl: reqUrl, errorText })) return;
    networkFailures.push({ url: reqUrl, error: errorText });
  });
  page.on("response", (res) => {
    if (res.status() >= 400) {
      networkFailures.push({ url: res.url(), error: `HTTP ${res.status()}` });
    }
  });

  let status = "PASSED";
  let error = null;
  let httpStatus = null;
  let title = "";
  let finalUrl = url;
  let brokenImages = 0;
  let overflowPx = 0;
  let keyboardTraps = [];
  let leakedSecrets = [];
  let insecureForms = [];

  try {
    const response = await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    httpStatus = response?.status?.() ?? null;
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    if (httpStatus !== null && httpStatus >= 400) {
      status = "FAILED";
      error = `HTTP ${httpStatus} returned by ${url}`;
    }
    title = await page.title();
    finalUrl = page.url();
    if (typeof page.evaluate === "function") {
      const domStats = await page.evaluate(async () => {
        const imgs = [...document.querySelectorAll("img")];
        const broken = imgs.filter((img) => img.complete && img.naturalWidth === 0).length;
        const overflow = Math.max(0, Math.round((document.documentElement?.scrollWidth ?? 0) - window.innerWidth));
        const secretPattern = /(?:sk_live_|rk_live_|sb_secret_|AKIA|ghp_|github_pat_|sk-ant-|sk-proj-|sk-svcacct-|xox[baprs]-|eyJ|PRIVATE KEY)/;
        const clientSecretInputs = [];
        try {
          let scIdx = 0;
          const sameOriginScripts = [];
          for (const scriptEl of document.querySelectorAll("script")) {
            const srcAttr = scriptEl.getAttribute("src");
            if (srcAttr) {
              try {
                const resolved = new URL(srcAttr, window.location.href);
                if (resolved.origin === window.location.origin) {
                  sameOriginScripts.push({ href: resolved.href, path: resolved.pathname });
                }
              } catch {}
              continue;
            }
            const txt = String(scriptEl.textContent || "");
            if (!txt.trim()) continue;
            const label = scriptEl.id ? `script#${scriptEl.id}` : `inline-script[${scIdx}]`;
            scIdx += 1;
            clientSecretInputs.push({ source: label, text: txt.slice(0, 65536) });
            if (clientSecretInputs.length >= 24) break;
          }
          for (const ext of sameOriginScripts.slice(0, 8)) {
            try {
              const ctrl = typeof AbortController === "function" ? new AbortController() : null;
              const timer = ctrl ? setTimeout(() => ctrl.abort(), 400) : null;
              const res = await fetch(ext.href, {
                credentials: "same-origin",
                cache: "force-cache",
                ...(ctrl ? { signal: ctrl.signal } : {})
              });
              if (timer) clearTimeout(timer);
              if (res && res.ok) {
                const bundleText = await res.text();
                if (bundleText && secretPattern.test(bundleText)) {
                  clientSecretInputs.push({ source: `script:${ext.path}`, text: bundleText.slice(0, 524288) });
                }
              }
            } catch {}
          }
          for (const metaEl of document.querySelectorAll("meta[content]")) {
            const c = String(metaEl.getAttribute("content") || "");
            if (c.length >= 20 && secretPattern.test(c)) {
              const name = metaEl.getAttribute("name") || metaEl.getAttribute("property") || "meta";
              clientSecretInputs.push({ source: `meta[${name}]`, text: c.slice(0, 4096) });
            }
          }
          const bodySnippet = String(document.body?.innerText || "");
          if (bodySnippet && secretPattern.test(bodySnippet)) {
            clientSecretInputs.push({ source: "dom-text", text: bodySnippet.slice(0, 65536) });
          }
        } catch {}

        const insecureFormCandidates = [];
        try {
          for (const formEl of document.querySelectorAll("form[action]")) {
            const rawAction = String(formEl.getAttribute("action") || "").trim();
            if (!/^http:\/\//i.test(rawAction)) continue;
            const hasSensitiveField = Boolean(formEl.querySelector('input[type="password"], input[type="email"], input[name*="pass" i], input[name*="card" i], input[name*="token" i]'));
            const idPart = formEl.id ? `#${formEl.id}` : "";
            const clsPart = typeof formEl.className === "string" && formEl.className.trim()
              ? `.${formEl.className.trim().split(/\s+/).slice(0, 2).join(".")}`
              : "";
            insecureFormCandidates.push({
              selector: `form${idPart}${clsPart}`,
              action: rawAction,
              hasSensitiveField
            });
            if (insecureFormCandidates.length >= 10) break;
          }
        } catch {}

        return { broken, overflow, clientSecretInputs, insecureFormCandidates };
      }).catch(() => ({ broken: 0, overflow: 0, clientSecretInputs: [], insecureFormCandidates: [] }));
      if (typeof domStats === "number") {
        brokenImages = domStats;
      } else if (domStats && typeof domStats === "object") {
        brokenImages = Number(domStats.broken ?? 0);
        overflowPx = Number(domStats.overflow ?? 0);
        leakedSecrets = classifyClientSecrets(Array.isArray(domStats.clientSecretInputs) ? domStats.clientSecretInputs : []);
        insecureForms = classifyInsecureForms({
          pageUrl: finalUrl || url,
          forms: Array.isArray(domStats.insecureFormCandidates) ? domStats.insecureFormCandidates : [],
          strict: Boolean(strictSecurityProbes)
        });
        if (leakedSecrets.length > 0 && status === "PASSED") {
          status = "FAILED";
          error = `Exposed client secret detected (${leakedSecrets[0].provider} in ${leakedSecrets[0].source})`;
        } else if (insecureForms.length > 0 && status === "PASSED") {
          status = "FAILED";
          error = `Insecure HTTP form action detected (${insecureForms[0].selector} posts over ${insecureForms[0].action})`;
        }
      }
    }
    if (checkKeyboard && status === "PASSED") {
      const kbAudit = await runKeyboardFocusAudit(page);
      keyboardTraps = kbAudit.keyboardTraps ?? [];
      if (keyboardTraps.length > 0) {
        status = "FAILED";
        error = `Keyboard focus trap detected at ${keyboardTraps[0].selector} (${keyboardTraps[0].reason})`;
      }
    }
  } catch (caught) {
    status = "FAILED";
    error = caught?.message ?? String(caught);
  }

  if (maskSelectors.length > 0 && typeof page.evaluate === "function") {
    await page.evaluate(async ({ selectors }) => {
      document.querySelectorAll("[data-proofrun-mask]").forEach((el) => el.remove());
      const root = document.body || document.documentElement;
      if (!root) return;
      for (const selector of selectors) {
        let nodes = [];
        try {
          nodes = [...document.querySelectorAll(selector)];
        } catch {
          nodes = [];
        }
        for (const el of nodes) {
          const rect = el.getBoundingClientRect();
          if (!rect || rect.width <= 0 || rect.height <= 0) continue;
          const left = Math.floor(rect.left + window.scrollX);
          const top = Math.floor(rect.top + window.scrollY);
          const width = Math.ceil(rect.right + window.scrollX) - left;
          const height = Math.ceil(rect.bottom + window.scrollY) - top;
          const box = document.createElement("div");
          box.setAttribute("data-proofrun-mask", "true");
          box.style.position = "absolute";
          box.style.left = `${left}px`;
          box.style.top = `${top}px`;
          box.style.width = `${width}px`;
          box.style.height = `${height}px`;
          box.style.background = "#e5e8eb";
          box.style.pointerEvents = "none";
          box.style.zIndex = "2147483647";
          root.appendChild(box);
        }
      }
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    }, { selectors: maskSelectors }).catch(() => {});
  }

  const filename = `${id}.png`;
  const screenshotPath = join(screensDir, filename);
  await page.screenshot({ path: screenshotPath, fullPage: true });
  const pngBytes = await readFile(screenshotPath);
  const pixelCheck = analyzePngPixels(pngBytes);
  if (pixelCheck.isBlank && status === "PASSED") {
    status = "FAILED";
    error = `Blank or single-color screen detected (${(pixelCheck.dominantColorRatio * 100).toFixed(1)}% uniform)`;
  }

  const dom = typeof page.content === "function" ? await page.content().catch(() => "") : "";
  const video = typeof page.video === "function" ? page.video() : null;
  await context.close();

  let videoPath = null;
  if (video) {
    try {
      videoPath = await video.path();
    } catch {
      videoPath = null;
    }
  }

  return {
    step: {
      id,
      label,
      action: "goto",
      status,
      error,
      httpStatus,
      url: finalUrl,
      title,
      viewport,
      brokenImages,
      overflowPx,
      keyboardTrapCount: keyboardTraps.length,
      ...(keyboardTraps.length > 0 ? { keyboardTraps } : {}),
      leakedSecretCount: leakedSecrets.length,
      ...(leakedSecrets.length > 0 ? { leakedSecrets } : {}),
      insecureFormCount: insecureForms.length,
      ...(insecureForms.length > 0 ? { insecureForms } : {}),
      screenshot: `screens/${filename}`,
      screenshotSha256: sha(pngBytes),
      domSha256: sha(dom),
      capture: pixelCheck.isBlank ? "blank-capture" : "verified-real",
      pixelCheck,
      durationMs: Date.now() - started,
      consoleCount: consoleEvents.length,
      networkFailureCount: networkFailures.length
    },
    consoleEvents,
    networkFailures,
    videoPath
  };
}

export async function runUrlCheck(rawUrl, {
  outDir = null,
  repo = process.cwd(),
  mobile = true,
  viewports = null,
  lang = "en",
  timeoutMs = 20_000,
  waitMs = 300,
  storageState = null,
  checkKeyboard = false,
  strictSecurityProbes = false,
  throttle = null,
  maskSelectors = [],
  ignoreSelectors = [],
  launcher = null
} = {}) {
  const url = validateCheckUrl(rawUrl);
  const resolvedThrottle = normalizeThrottlePreset(throttle);
  const resolvedMaskSelectors = normalizeMaskSelectors([
    ...(Array.isArray(maskSelectors) ? maskSelectors : []),
    ...(Array.isArray(ignoreSelectors) ? ignoreSelectors : [])
  ]);
  const absRepo = resolve(repo);
  const loadedStorageState = storageState ? await loadStorageState(storageState, { repo: absRepo }) : null;
  const absOut = outDir ? resolve(absRepo, String(outDir)) : join(absRepo, ".proofrun", "check");
  const screensDir = join(absOut, "screens");
  const videoDir = join(absOut, "video");
  await mkdir(screensDir, { recursive: true });
  await mkdir(videoDir, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });
  if (insideRepo) fp.ignorePrefix = ignorePrefix;
  const resolvedBrowser = await resolveBrowserLauncher({ launcher });
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const surfaces = viewports !== null && viewports !== undefined && viewports !== ""
    ? normalizeViewportSurfaces(viewports, { mobile }).map((s, idx) => ({
      id: `${String(idx + 1).padStart(2, "0")}-${s.id}`,
      label: lang === "en" ? s.labelEn : s.labelKo,
      viewport: s.viewport,
      recordVideo: idx === 0
    }))
    : [
      { id: "01-desktop", label: lang === "en" ? "Desktop" : "데스크톱", viewport: { width: 1280, height: 800 }, recordVideo: true },
      ...(mobile ? [{ id: "02-mobile", label: lang === "en" ? "Mobile" : "모바일", viewport: { width: 390, height: 844 }, recordVideo: false }] : [])
    ];

  const steps = [];
  const consoleEvents = [];
  const networkFailures = [];
  let desktopVideoRel = null;

  try {
    for (const surface of surfaces) {
      const captured = await captureSurface(browser, {
        id: surface.id,
        label: surface.label,
        url,
        viewport: surface.viewport,
        screensDir,
        videoDir: surface.recordVideo ? videoDir : null,
        timeoutMs,
        waitMs,
        storageState: loadedStorageState,
        checkKeyboard: Boolean(checkKeyboard),
        strictSecurityProbes: Boolean(strictSecurityProbes),
        throttle: resolvedThrottle,
        maskSelectors: resolvedMaskSelectors
      });
      steps.push(captured.step);
      consoleEvents.push(...captured.consoleEvents);
      networkFailures.push(...captured.networkFailures);
      if (surface.recordVideo && captured.videoPath) {
        desktopVideoRel = relative(absOut, captured.videoPath).replaceAll("\\", "/");
      }
    }
  } finally {
    await browser.close();
  }

  const runStatus = steps.every((s) => s.status === "PASSED") ? "PASSED" : "FAILED";
  const hostLabel = new URL(url).host;
  const evidenceBody = {
    schemaVersion: "0.2",
    kind: "proofrun-url-check",
    name: `Visual Check · ${hostLabel}`,
    url,
    status: runStatus,
    fingerprint: fp,
    runtime: {
      adapter: resolvedBrowser.engine,
      browser: resolvedBrowser.browserName,
      viewports: surfaces.map((s) => s.viewport),
      video: desktopVideoRel
    },
    steps,
    console: consoleEvents,
    networkFailures,
    visualEvidence: {
      screenshots: steps.map((s) => s.screenshot),
      video: desktopVideoRel,
      replayMode: "recorded-runtime"
    },
    limitations: [
      "Zero-config URL check verifies visual load, HTTP status, broken images, console/network errors, and non-blank pixels.",
      "For multi-step interactive flows (login, forms, checkout), define a journey spec with `proofrun journey`."
    ]
  };

  const manifest = { ...evidenceBody, artifactSha256: sha(json(evidenceBody)) };
  const evidencePath = join(absOut, "evidence.json");
  await writeFile(evidencePath, json(manifest), "utf8");

  const report = await generateShareableReport(evidencePath, {
    outDir: absOut,
    repo,
    lang,
    embedImages: true
  });

  return {
    manifest,
    evidencePath,
    reportPath: report.htmlPath,
    summaryPath: report.summaryPath,
    verdict: report.verdict,
    counts: report.counts
  };
}
