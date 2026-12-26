import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { analyzePngPixels } from "./png-pixel.mjs";
import { resolveBrowserLauncher } from "./cdp.mjs";
import { applyStorageState, loadStorageState, normalizeViewportSurfaces, runKeyboardFocusAudit } from "./compare.mjs";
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

async function captureSurface(browser, { id, label, url, viewport, screensDir, videoDir, timeoutMs, waitMs, storageState = null, checkKeyboard = false }) {
  const started = Date.now();
  const contextOptions = { viewport };
  if (videoDir) contextOptions.recordVideo = { dir: videoDir, size: viewport };
  const context = await browser.newContext(contextOptions);
  await applyStorageState(context, storageState, url);
  const page = await context.newPage();

  const consoleEvents = [];
  const networkFailures = [];
  page.on("console", (msg) => consoleEvents.push({ type: msg.type(), text: msg.text() }));
  page.on("pageerror", (err) => consoleEvents.push({ type: "pageerror", text: err?.message ?? String(err) }));
  page.on("requestfailed", (req) => networkFailures.push({ url: req.url(), error: req.failure()?.errorText ?? "requestfailed" }));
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
      const domStats = await page.evaluate(() => {
        const imgs = [...document.querySelectorAll("img")];
        const broken = imgs.filter((img) => img.complete && img.naturalWidth === 0).length;
        const overflow = Math.max(0, Math.round((document.documentElement?.scrollWidth ?? 0) - window.innerWidth));
        return { broken, overflow };
      }).catch(() => ({ broken: 0, overflow: 0 }));
      if (typeof domStats === "number") {
        brokenImages = domStats;
      } else if (domStats && typeof domStats === "object") {
        brokenImages = Number(domStats.broken ?? 0);
        overflowPx = Number(domStats.overflow ?? 0);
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
  lang = "ko",
  timeoutMs = 20_000,
  waitMs = 300,
  storageState = null,
  checkKeyboard = false,
  launcher = null
} = {}) {
  const url = validateCheckUrl(rawUrl);
  const absRepo = resolve(repo);
  const loadedStorageState = storageState ? await loadStorageState(storageState, { repo: absRepo }) : null;
  const absOut = resolve(outDir ?? join(absRepo, ".proofrun", "check"));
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
        checkKeyboard: Boolean(checkKeyboard)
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
