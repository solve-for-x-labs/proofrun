import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, relative, resolve } from "node:path";
import { promisify } from "node:util";
import { resolveBrowserLauncher } from "./cdp.mjs";
import { validateCheckUrl } from "./check.mjs";
import { renderCompareHtml } from "./compare-html.mjs";
import { buildFixPrompt } from "./fix-prompt.mjs";
import { analyzePngPixels, renderDiffHeatmapPng } from "./png-pixel.mjs";
import { computeFingerprint } from "./record.mjs";

const exec = promisify(execFile);
const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

export const DEFAULT_SURFACES = [
  { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", viewport: { width: 1280, height: 800 } },
  { id: "mobile", labelKo: "모바일", labelEn: "Mobile", viewport: { width: 390, height: 844 } }
];

const VALID_COLOR_SCHEMES = new Set(["light", "dark"]);

export function normalizeColorScheme(value) {
  if (value === null || value === undefined || value === "") return null;
  const normalized = String(value).trim().toLowerCase();
  if (!VALID_COLOR_SCHEMES.has(normalized)) {
    throw new Error(`Invalid colorScheme "${String(value)}". Expected "light" or "dark".`);
  }
  return normalized;
}

export function normalizeMaskSelectors(value) {
  if (!value) return [];
  const rawList = Array.isArray(value) ? value : [value];
  const out = [];
  for (const item of rawList) {
    const trimmed = String(item ?? "").trim();
    if (trimmed) out.push(trimmed);
  }
  return out;
}

export function normalizeClickSelectors(value) {
  return normalizeMaskSelectors(value);
}

export async function capturePageSurface(browser, {
  id,
  labelKo,
  labelEn,
  url,
  viewport,
  screenshotPath,
  fullPage = false,
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  colorScheme = null
}) {
  const started = Date.now();
  const contextOptions = colorScheme ? { viewport, colorScheme } : { viewport };
  const context = await browser.newContext(contextOptions);
  const page = await context.newPage();

  if (colorScheme && typeof page.emulateMedia === "function") {
    await page.emulateMedia({ colorScheme });
  }

  const consoleErrors = [];
  const networkFailures = [];
  page.on("console", (msg) => {
    const type = String(msg.type?.() ?? "").toLowerCase();
    if (type === "error") consoleErrors.push({ type, text: String(msg.text?.() ?? "") });
  });
  page.on("pageerror", (err) => {
    consoleErrors.push({ type: "pageerror", text: err?.message ?? String(err) });
  });
  page.on("requestfailed", (req) => {
    networkFailures.push({ url: req.url(), error: req.failure()?.errorText ?? "requestfailed" });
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
  let domAudit = { clippedCount: 0, occludedCount: 0, clippedElements: [], occludedCtas: [] };

  try {
    const resp = await page.goto(url, { waitUntil: "networkidle", timeout: timeoutMs });
    httpStatus = resp?.status?.() ?? null;
    if (waitMs > 0) await page.waitForTimeout(waitMs);
    if (httpStatus !== null && httpStatus >= 400) {
      status = "FAILED";
      error = `HTTP ${httpStatus} returned by ${url}`;
    }
    title = await page.title();
    finalUrl = page.url();
    if (typeof page.evaluate === "function") {
      await page.evaluate(async () => {
        if (document.fonts && document.fonts.ready) {
          await Promise.race([
            document.fonts.ready,
            new Promise((resolveTimer) => setTimeout(resolveTimer, 2000))
          ]);
        }
      }).catch(() => {});

      if (Array.isArray(clickSelectors) && clickSelectors.length > 0) {
        const clickOutcome = await page.evaluate(async ({ selectors }) => {
          for (const selector of selectors) {
            let target = null;
            try {
              target = document.querySelector(selector);
            } catch {
              return { ok: false, missing: selector, invalid: true };
            }
            if (!target) return { ok: false, missing: selector, invalid: false };
            if (typeof target.click === "function") target.click();
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          return { ok: true };
        }, { selectors: clickSelectors }).catch(() => ({ ok: true }));
        if (clickOutcome && clickOutcome.ok === false) {
          status = "FAILED";
          error = clickOutcome.invalid
            ? `Invalid click selector: ${clickOutcome.missing}`
            : `Click selector not found: ${clickOutcome.missing}`;
        } else if (waitMs > 0) {
          await page.waitForTimeout(Math.min(waitMs, 250));
        }
      }

      const domStats = await page.evaluate(() => {
        const describeEl = (el) => {
          if (!el || !el.tagName) return "unknown";
          const tag = el.tagName.toLowerCase();
          if (el.id) return `${tag}#${el.id}`.slice(0, 64);
          const classes = typeof el.className === "string"
            ? el.className.trim().split(/\s+/).filter(Boolean).slice(0, 2)
            : [];
          return (classes.length ? `${tag}.${classes.join(".")}` : tag).slice(0, 64);
        };
        const isVisible = (el, style, rect) => {
          if (!rect || rect.width < 8 || rect.height < 8) return false;
          if (style.display === "none" || style.visibility === "hidden") return false;
          if (Number.parseFloat(style.opacity || "1") === 0) return false;
          return true;
        };

        const imgs = [...document.querySelectorAll("img")];
        const broken = imgs.filter((img) => img.complete && img.naturalWidth === 0).length;
        const overflow = Math.max(0, Math.round((document.documentElement?.scrollWidth ?? 0) - window.innerWidth));

        const clippedElements = [];
        const textNodes = [...document.querySelectorAll('button, a, h1, h2, h3, h4, [role="button"], label, input[type="submit"], input[type="button"]')];
        for (const el of textNodes) {
          if (clippedElements.length >= 10) break;
          const text = String(el.innerText ?? el.value ?? "").trim().replace(/\s+/g, " ");
          if (!text) continue;
          const rect = el.getBoundingClientRect();
          const style = window.getComputedStyle(el);
          if (!isVisible(el, style, rect)) continue;
          if (el.clientWidth <= 0 || el.clientHeight <= 0) continue;
          const clipX = (style.overflowX === "hidden" || style.overflowX === "clip") && (el.scrollWidth - el.clientWidth > 2);
          const clipY = (style.overflowY === "hidden" || style.overflowY === "clip") && (el.scrollHeight - el.clientHeight > 2);
          if (clipX || clipY) {
            const dx = clipX ? Math.round(el.scrollWidth - el.clientWidth) : 0;
            const dy = clipY ? Math.round(el.scrollHeight - el.clientHeight) : 0;
            clippedElements.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: text.slice(0, 60),
              axis: clipX && clipY ? "xy" : (clipX ? "x" : "y"),
              overflowPx: Math.max(dx, dy),
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }
        }

        const occludedCtas = [];
        const ctas = [...document.querySelectorAll('button, a[href], [role="button"], input[type="submit"], input[type="button"]')];
        for (const el of ctas) {
          if (occludedCtas.length >= 10) break;
          if (el.disabled || el.getAttribute("aria-disabled") === "true") continue;
          const rect = el.getBoundingClientRect();
          if (rect.width < 16 || rect.height < 16) continue;
          const style = window.getComputedStyle(el);
          if (!isVisible(el, style, rect) || style.pointerEvents === "none") continue;
          const cx = rect.left + rect.width / 2;
          const cy = rect.top + rect.height / 2;
          if (cx < 0 || cy < 0 || cx >= window.innerWidth || cy >= window.innerHeight) continue;
          const hit = document.elementFromPoint(cx, cy);
          if (hit && hit !== el && !el.contains(hit) && !hit.contains(el) && !hit.hasAttribute("data-proofrun-mask")) {
            const text = String(el.innerText ?? el.value ?? el.getAttribute("aria-label") ?? "").trim().replace(/\s+/g, " ");
            occludedCtas.push({
              tag: el.tagName.toLowerCase(),
              selector: describeEl(el),
              text: text.slice(0, 60),
              occludedBy: describeEl(hit),
              rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) }
            });
          }
        }

        return { broken, overflow, clippedElements, occludedCtas };
      }).catch(() => ({ broken: 0, overflow: 0, clippedElements: [], occludedCtas: [] }));
      if (typeof domStats === "number") {
        brokenImages = domStats;
      } else if (domStats && typeof domStats === "object") {
        brokenImages = Number(domStats.broken ?? 0);
        overflowPx = Number(domStats.overflow ?? 0);
        const clippedElements = Array.isArray(domStats.clippedElements) ? domStats.clippedElements : [];
        const occludedCtas = Array.isArray(domStats.occludedCtas) ? domStats.occludedCtas : [];
        domAudit = {
          clippedCount: clippedElements.length,
          occludedCount: occludedCtas.length,
          clippedElements,
          occludedCtas
        };
      }

      if (freezeAnimations || maskSelectors.length > 0) {
        await page.evaluate(async ({ freeze, selectors }) => {
          if (freeze) {
            const style = document.createElement("style");
            style.setAttribute("data-proofrun-freeze", "true");
            style.textContent = [
              "*, *::before, *::after {",
              "  animation: none !important;",
              "  transition: none !important;",
              "  scroll-behavior: auto !important;",
              "  caret-color: transparent !important;",
              "}"
            ].join("\n");
            (document.head || document.documentElement).appendChild(style);
            if (typeof document.getAnimations === "function") {
              for (const anim of document.getAnimations()) {
                try {
                  anim.currentTime = 0;
                  anim.pause();
                } catch {}
              }
            }
          }
          if (Array.isArray(selectors) && selectors.length > 0) {
            const root = document.body || document.documentElement;
            for (const selector of selectors) {
              let nodes = [];
              try {
                nodes = [...document.querySelectorAll(selector)];
              } catch {
                continue;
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
          }
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        }, { freeze: Boolean(freezeAnimations), selectors: maskSelectors }).catch(() => {});
      }
    }
  } catch (caught) {
    status = "FAILED";
    error = caught?.message ?? String(caught);
  }

  await page.screenshot({ path: screenshotPath, fullPage });
  const pngBytes = await readFile(screenshotPath);
  const pixelCheck = analyzePngPixels(pngBytes);
  if (pixelCheck.isBlank && status === "PASSED") {
    status = "FAILED";
    error = `Blank screen detected (${(pixelCheck.dominantColorRatio * 100).toFixed(1)}% uniform)`;
  }

  await context.close();

  return {
    id,
    labelKo,
    labelEn,
    url: finalUrl,
    title,
    viewport,
    status,
    error,
    httpStatus,
    brokenImages,
    overflowPx,
    domAudit,
    consoleErrors,
    networkFailures,
    pixelCheck,
    pngBytes,
    screenshotSha256: sha(pngBytes),
    durationMs: Date.now() - started
  };
}

export async function captureVisualBaseline(rawUrl, {
  repo = process.cwd(),
  outDir = null,
  mobile = true,
  fullPage = false,
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  colorScheme = null,
  launcher = null,
  browserPath = null
} = {}) {
  const url = validateCheckUrl(rawUrl);
  const resolvedColorScheme = normalizeColorScheme(colorScheme);
  const resolvedMaskSelectors = normalizeMaskSelectors(maskSelectors);
  const resolvedClickSelectors = normalizeClickSelectors(clickSelectors);
  const resolvedFreeze = Boolean(freezeAnimations);
  const absRepo = resolve(repo);
  const absOut = resolve(outDir ?? join(absRepo, ".proofrun", "baseline"));
  const screensDir = join(absOut, "screens");
  await mkdir(screensDir, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });
  if (insideRepo) fp.ignorePrefix = ignorePrefix;

  const resolvedBrowser = await resolveBrowserLauncher({ launcher, browserPath });
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const targets = mobile ? DEFAULT_SURFACES : [DEFAULT_SURFACES[0]];
  const surfaces = [];
  try {
    for (const s of targets) {
      const filename = `${s.id}.png`;
      const captured = await capturePageSurface(browser, {
        ...s,
        url,
        screenshotPath: join(screensDir, filename),
        fullPage,
        timeoutMs,
        waitMs,
        freezeAnimations: resolvedFreeze,
        maskSelectors: resolvedMaskSelectors,
        clickSelectors: resolvedClickSelectors,
        colorScheme: resolvedColorScheme
      });
      surfaces.push({
        id: captured.id,
        labelKo: captured.labelKo,
        labelEn: captured.labelEn,
        url: captured.url,
        title: captured.title,
        viewport: captured.viewport,
        status: captured.status,
        error: captured.error,
        httpStatus: captured.httpStatus,
        brokenImages: captured.brokenImages,
        overflowPx: captured.overflowPx,
        domAudit: captured.domAudit,
        consoleErrors: captured.consoleErrors,
        networkFailures: captured.networkFailures,
        pixelCheck: captured.pixelCheck,
        screenshot: `screens/${filename}`,
        screenshotSha256: captured.screenshotSha256,
        durationMs: captured.durationMs
      });
    }
  } finally {
    await browser.close();
  }

  const manifest = {
    schemaVersion: "0.1",
    kind: "proofrun-visual-baseline",
    url,
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    runtime: { adapter: resolvedBrowser.engine, browser: resolvedBrowser.browserName },
    captureOptions: {
      freezeAnimations: resolvedFreeze,
      maskSelectors: resolvedMaskSelectors,
      colorScheme: resolvedColorScheme,
      ...(resolvedClickSelectors.length > 0 ? { clickSelectors: resolvedClickSelectors } : {})
    },
    surfaces
  };
  const baselinePath = join(absOut, "baseline.json");
  await writeFile(baselinePath, json(manifest), "utf8");
  return { manifest, baselinePath, outDir: absOut };
}

export function collectSurfaceIssues(after) {
  const issues = [];
  if (after.pixelCheck?.isBlank) {
    issues.push({
      kind: "blank",
      titleKo: "빈 화면 감지",
      titleEn: "Blank screen detected",
      raw: `${(after.pixelCheck.dominantColorRatio * 100).toFixed(1)}% ${after.pixelCheck.dominantColorHex}`
    });
  }
  if (after.overflowPx > 2) {
    issues.push({
      kind: "overflow",
      titleKo: `가로 레이아웃 넘침 +${after.overflowPx}px`,
      titleEn: `Horizontal overflow +${after.overflowPx}px`,
      raw: `scrollWidth exceeds viewport ${after.viewport.width}px by ${after.overflowPx}px`
    });
  }
  if (after.brokenImages > 0) {
    issues.push({
      kind: "broken-image",
      titleKo: `깨진 이미지 ${after.brokenImages}개`,
      titleEn: `${after.brokenImages} broken image`,
      raw: `${after.brokenImages} <img> elements with naturalWidth === 0`
    });
  }
  const occludedCtas = after.domAudit?.occludedCtas ?? [];
  if (occludedCtas.length > 0) {
    const first = occludedCtas[0];
    const cx = first.rect ? Math.round(first.rect.x + first.rect.width / 2) : 0;
    const cy = first.rect ? Math.round(first.rect.y + first.rect.height / 2) : 0;
    issues.push({
      kind: "cta-occluded",
      titleKo: `클릭 버튼 가려짐 ${occludedCtas.length}개`,
      titleEn: `${occludedCtas.length} occluded CTA button${occludedCtas.length === 1 ? "" : "s"}`,
      raw: `cta-occluded: ${first.selector}${first.text ? ` ("${first.text}")` : ""} covered by ${first.occludedBy} at ${cx},${cy}`
    });
  }
  const clippedElements = after.domAudit?.clippedElements ?? [];
  if (clippedElements.length > 0) {
    const first = clippedElements[0];
    issues.push({
      kind: "text-clipped",
      titleKo: `텍스트 잘림 감지 ${clippedElements.length}개`,
      titleEn: `${clippedElements.length} clipped text element${clippedElements.length === 1 ? "" : "s"}`,
      raw: `text-clipped: ${first.selector}${first.text ? ` ("${first.text}")` : ""} overflow +${first.overflowPx}px (${first.axis})`
    });
  }
  if (after.error && !after.pixelCheck?.isBlank) {
    issues.push({
      kind: "step-error",
      titleKo: "페이지 로드 실패",
      titleEn: "Page load failed",
      raw: after.error
    });
  }
  for (const nf of (after.networkFailures ?? []).slice(0, 8)) {
    issues.push({
      kind: "network",
      titleKo: "네트워크 요청 실패",
      titleEn: "Network request failed",
      raw: `${nf.error} ${nf.url}`
    });
  }
  for (const ce of (after.consoleErrors ?? []).slice(0, 8)) {
    issues.push({
      kind: "console",
      titleKo: "브라우저 콘솔 오류",
      titleEn: "Console error",
      raw: ce.text
    });
  }
  return issues;
}

function formatDiffRegionCell(surface, isKo) {
  const bounds = surface?.diffBounds;
  if (!bounds) return "-";
  const box = `\`${bounds.x},${bounds.y} ${bounds.width}×${bounds.height}\``;
  const summary = surface?.regionSummary;
  if (!summary) return box;
  const labels = isKo
    ? [["top", "상단"], ["middle", "중단"], ["bottom", "하단"]]
    : [["top", "top"], ["middle", "middle"], ["bottom", "bottom"]];
  const parts = [];
  for (const [key, label] of labels) {
    const pct = Math.round(Number(summary[key] ?? 0) * 100);
    if (pct > 0) parts.push(`${label} ${pct}%`);
  }
  return parts.length > 0 ? `${box} · ${parts.join(" · ")}` : box;
}

export function buildPrCommentMarkdown(manifest, { lang = "ko", imageUrls = null } = {}) {
  const isKo = lang !== "en";
  const statusTag = manifest.verdict === "PASS"
    ? (isKo ? "PASS" : "PASS")
    : "FAIL";
  const hasSpatial = (manifest.surfaces ?? []).some(
    (s) => s.diffBounds !== undefined || s.regionSummary !== undefined
  );

  const lines = [
    `### ProofRun Visual Diff — \`${statusTag}\``,
    "",
    `- Before: \`${manifest.beforeLabel}\``,
    `- After: \`${manifest.afterLabel}\``,
    ""
  ];

  if (hasSpatial) {
    lines.push(
      isKo
        ? "| 화면 | 판정 | 픽셀 변화 | 변경 영역 | 가로 넘침 | 오류 |"
        : "| Surface | Status | Pixel Diff | Diff Area | Overflow | Errors |",
      "| --- | --- | --- | --- | --- | --- |"
    );
  } else {
    lines.push(
      isKo
        ? "| 화면 | 판정 | 픽셀 변화 | 가로 넘침 | 오류 |"
        : "| Surface | Status | Pixel Diff | Overflow | Errors |",
      "| --- | --- | --- | --- | --- |"
    );
  }

  for (const s of manifest.surfaces) {
    const label = isKo ? s.labelKo : s.labelEn;
    const st = s.ok ? "`PASS`" : "`FAIL`";
    const diff = `${s.diffPercent}%`;
    const ov = s.overflowPx > 2 ? `+${s.overflowPx}px` : "0px";
    const errs = String((s.issues ?? []).length);
    if (hasSpatial) {
      const area = formatDiffRegionCell(s, isKo);
      lines.push(`| ${label} | ${st} | ${diff} | ${area} | ${ov} | ${errs} |`);
    } else {
      lines.push(`| ${label} | ${st} | ${diff} | ${ov} | ${errs} |`);
    }
  }

  const allIssues = manifest.surfaces.flatMap((s) => (s.issues ?? []).map((i) => ({ surface: isKo ? s.labelKo : s.labelEn, ...i })));
  if (allIssues.length > 0) {
    lines.push("", isKo ? "#### 감지된 문제" : "#### Blocking Issues", "");
    for (const item of allIssues) {
      lines.push(`- **${item.surface}**: ${isKo ? item.titleKo : item.titleEn} — \`${String(item.raw).replace(/`/g, "'")}\``);
    }
    const compiledFix = manifest.fixPrompt?.[isKo ? "ko" : "en"]
      || buildFixPrompt(manifest, { lang: isKo ? "ko" : "en" }).prompt;
    if (compiledFix) {
      lines.push(
        "",
        "<details>",
        `<summary>${isKo ? "AI 수정 프롬프트 복사 (AI Fix Prompt)" : "AI Fix Prompt"}</summary>`,
        "",
        "```text",
        compiledFix.trim(),
        "```",
        "</details>"
      );
    }
  }

  const surfacesWithImages = (manifest.surfaces ?? []).filter((s) => {
    const entry = imageUrls?.[s.id];
    return entry && (entry.beforeUrl || entry.afterUrl || entry.diffUrl);
  });
  if (surfacesWithImages.length > 0) {
    lines.push(
      "",
      isKo ? "#### 시각 비교" : "#### Visual Comparison",
      "",
      isKo ? "| 화면 | Before | After | Diff |" : "| Surface | Before | After | Diff |",
      "| --- | :---: | :---: | :---: |"
    );
    for (const s of surfacesWithImages) {
      const label = isKo ? s.labelKo : s.labelEn;
      const entry = imageUrls[s.id];
      const cell = (alt, url) => (url ? `![${alt}](${url})` : "-");
      lines.push(`| ${label} | ${cell("Before", entry.beforeUrl)} | ${cell("After", entry.afterUrl)} | ${cell("Diff", entry.diffUrl)} |`);
    }
  }

  if (manifest.fingerprint?.gitHead) {
    lines.push("", `Git \`${manifest.fingerprint.gitHead.slice(0, 12)}\``);
  }
  lines.push("");
  return lines.join("\n");
}

export async function runVisualCompare({
  beforeUrl = null,
  afterUrl,
  baselinePath = null,
  repo = process.cwd(),
  outDir = null,
  mobile = true,
  fullPage = false,
  maxDiffRatio = null,
  channelTolerance = 10,
  ignoreAntialiasing = false,
  lang = "ko",
  timeoutMs = 20_000,
  waitMs = 250,
  freezeAnimations = false,
  maskSelectors = [],
  clickSelectors = [],
  colorScheme = null,
  launcher = null,
  browserPath = null,
  writeRepoEvidence = true
} = {}) {
  const validAfterUrl = validateCheckUrl(afterUrl);
  const validBeforeUrl = beforeUrl ? validateCheckUrl(beforeUrl) : null;
  const resolvedColorScheme = normalizeColorScheme(colorScheme);
  const resolvedMaskSelectors = normalizeMaskSelectors(maskSelectors);
  const resolvedClickSelectors = normalizeClickSelectors(clickSelectors);
  const resolvedFreeze = Boolean(freezeAnimations);
  const absRepo = resolve(repo);
  const absOut = resolve(outDir ?? join(absRepo, ".proofrun", "compare"));
  const screensDir = join(absOut, "screens");
  await mkdir(screensDir, { recursive: true });

  const relOut = relative(absRepo, absOut).replaceAll("\\", "/");
  const insideRepo = relOut && !relOut.startsWith("..") && !relOut.startsWith("/");
  const ignorePrefix = insideRepo ? `${relOut.replace(/\/$/, "")}/` : ".proofrun/";
  const fp = await computeFingerprint(absRepo, { ignorePrefix });
  if (insideRepo) fp.ignorePrefix = ignorePrefix;

  let baselineManifest = null;
  let baselineDir = null;
  if (!validBeforeUrl) {
    const resolvedBaseline = resolve(baselinePath ?? join(absRepo, ".proofrun", "baseline", "baseline.json"));
    try {
      baselineManifest = JSON.parse(await readFile(resolvedBaseline, "utf8"));
      baselineDir = resolve(resolvedBaseline, "..");
    } catch {
      throw new Error("No baseline found. Pass two URLs (`proofrun compare <before> <after>`) or capture one first (`proofrun baseline <url>`).");
    }
  }

  const resolvedBrowser = await resolveBrowserLauncher({ launcher, browserPath });
  const chromium = await resolvedBrowser.launcher();
  const browser = await chromium.launch({ headless: true });

  const targets = mobile ? DEFAULT_SURFACES : [DEFAULT_SURFACES[0]];
  const surfaceResults = [];

  try {
    for (const s of targets) {
      let beforeBytes;
      let beforeMeta;
      if (validBeforeUrl) {
        const bPath = join(screensDir, `${s.id}-before.png`);
        const capB = await capturePageSurface(browser, {
          ...s,
          url: validBeforeUrl,
          screenshotPath: bPath,
          fullPage,
          timeoutMs,
          waitMs,
          freezeAnimations: resolvedFreeze,
          maskSelectors: resolvedMaskSelectors,
          clickSelectors: resolvedClickSelectors,
          colorScheme: resolvedColorScheme
        });
        beforeBytes = capB.pngBytes;
        beforeMeta = {
          url: capB.url,
          status: capB.status,
          screenshot: `screens/${s.id}-before.png`,
          screenshotSha256: capB.screenshotSha256
        };
      } else {
        const saved = (baselineManifest.surfaces ?? []).find((x) => x.id === s.id);
        if (!saved) continue;
        beforeBytes = await readFile(join(baselineDir, saved.screenshot));
        await writeFile(join(screensDir, `${s.id}-before.png`), beforeBytes);
        beforeMeta = {
          url: saved.url,
          status: saved.status,
          screenshot: `screens/${s.id}-before.png`,
          screenshotSha256: sha(beforeBytes)
        };
      }

      const aPath = join(screensDir, `${s.id}-after.png`);
      const capA = await capturePageSurface(browser, {
        ...s,
        url: validAfterUrl,
        screenshotPath: aPath,
        fullPage,
        timeoutMs,
        waitMs,
        freezeAnimations: resolvedFreeze,
        maskSelectors: resolvedMaskSelectors,
        clickSelectors: resolvedClickSelectors,
        colorScheme: resolvedColorScheme
      });

      const heatmap = renderDiffHeatmapPng(beforeBytes, capA.pngBytes, {
        channelTolerance,
        maxDiffRatio: maxDiffRatio ?? 1,
        ignoreAntialiasing: Boolean(ignoreAntialiasing)
      });
      const diffRel = `screens/${s.id}-diff.png`;
      await writeFile(join(absOut, diffRel), heatmap.pngBuffer);

      const issues = collectSurfaceIssues(capA);
      if (maxDiffRatio !== null && heatmap.diffRatio > maxDiffRatio) {
        issues.push({
          kind: "diff-threshold",
          titleKo: `픽셀 변화 한도 초과 ${heatmap.diffPercent}%`,
          titleEn: `Pixel diff exceeded ${heatmap.diffPercent}%`,
          raw: `diffRatio=${heatmap.diffRatio} > maxDiffRatio=${maxDiffRatio}`
        });
      }

      surfaceResults.push({
        id: s.id,
        labelKo: s.labelKo,
        labelEn: s.labelEn,
        viewport: s.viewport,
        ok: issues.length === 0,
        diffPixels: heatmap.diffPixels,
        aaPixels: heatmap.aaPixels,
        totalPixels: heatmap.totalPixels,
        diffRatio: heatmap.diffRatio,
        diffPercent: heatmap.diffPercent,
        diffBounds: heatmap.diffBounds,
        diffRegions: heatmap.diffRegions,
        regionSummary: heatmap.regionSummary,
        sameDimensions: heatmap.sameDimensions,
        afterBlank: capA.pixelCheck.isBlank,
        overflowPx: capA.overflowPx,
        brokenImages: capA.brokenImages,
        domAudit: capA.domAudit,
        httpStatus: capA.httpStatus,
        consoleErrors: capA.consoleErrors,
        networkFailures: capA.networkFailures,
        issues,
        before: beforeMeta,
        after: {
          url: capA.url,
          title: capA.title,
          status: capA.status,
          error: capA.error,
          screenshot: `screens/${s.id}-after.png`,
          screenshotSha256: capA.screenshotSha256,
          pixelCheck: capA.pixelCheck,
          durationMs: capA.durationMs
        },
        diffScreenshot: diffRel,
        _inline: {
          beforeSrc: `data:image/png;base64,${beforeBytes.toString("base64")}`,
          afterSrc: `data:image/png;base64,${capA.pngBytes.toString("base64")}`,
          diffSrc: `data:image/png;base64,${heatmap.pngBuffer.toString("base64")}`
        }
      });
    }
  } finally {
    await browser.close();
  }

  if (surfaceResults.length === 0) {
    throw new Error("No matching surfaces found between baseline and target URL.");
  }

  const verdict = surfaceResults.every((s) => s.ok) ? "PASS" : "FAIL";
  const beforeLabel = validBeforeUrl ?? `${baselineManifest.url} (baseline)`;
  const afterLabel = validAfterUrl;

  const cleanSurfaces = surfaceResults.map(({ _inline, ...rest }) => rest);
  const draftManifest = {
    schemaVersion: "0.2",
    protocol: "pbp/1.0",
    kind: "proofrun-visual-compare",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    beforeLabel,
    afterLabel,
    beforeUrl: validBeforeUrl ?? baselineManifest.url,
    afterUrl: validAfterUrl,
    mode: validBeforeUrl ? "url-vs-url" : "baseline-vs-url",
    capturedAt: new Date().toISOString(),
    fingerprint: fp,
    runtime: { adapter: resolvedBrowser.engine, browser: resolvedBrowser.browserName },
    captureOptions: {
      freezeAnimations: resolvedFreeze,
      maskSelectors: resolvedMaskSelectors,
      colorScheme: resolvedColorScheme,
      ...(resolvedClickSelectors.length > 0 ? { clickSelectors: resolvedClickSelectors } : {}),
      ...(ignoreAntialiasing ? { ignoreAntialiasing: true } : {})
    },
    surfaces: cleanSurfaces
  };
  const fixPromptKo = buildFixPrompt(draftManifest, { lang: "ko" }).prompt;
  const fixPromptEn = buildFixPrompt(draftManifest, { lang: "en" }).prompt;
  const manifestBody = {
    ...draftManifest,
    fixPrompt: verdict === "FAIL" ? { ko: fixPromptKo, en: fixPromptEn } : null
  };
  const manifest = { ...manifestBody, artifactSha256: sha(json(manifestBody)) };

  const prMarkdownKo = buildPrCommentMarkdown(manifest, { lang: "ko" });
  const prMarkdownEn = buildPrCommentMarkdown(manifest, { lang: "en" });

  const html = renderCompareHtml({
    verdict,
    beforeLabel,
    afterLabel,
    prMarkdownKo,
    prMarkdownEn,
    fixPromptKo: verdict === "FAIL" ? fixPromptKo : null,
    fixPromptEn: verdict === "FAIL" ? fixPromptEn : null,
    surfaces: surfaceResults.map((s) => ({
      id: s.id,
      labelKo: s.labelKo,
      labelEn: s.labelEn,
      ok: s.ok,
      diffPercent: s.diffPercent,
      afterBlank: s.afterBlank,
      overflowPx: s.overflowPx,
      domAudit: s.domAudit,
      issues: s.issues,
      beforeSrc: s._inline.beforeSrc,
      afterSrc: s._inline.afterSrc,
      diffSrc: s._inline.diffSrc
    }))
  }, { defaultLang: lang });

  const comparePath = join(absOut, "compare.json");
  const reportPath = join(absOut, "report.html");
  const prPath = join(absOut, "pr-comment.md");
  await Promise.all([
    writeFile(comparePath, json(manifest), "utf8"),
    writeFile(reportPath, html, "utf8"),
    writeFile(prPath, lang === "en" ? prMarkdownEn : prMarkdownKo, "utf8")
  ]);

  // Also write Git-bound evidence.json so `proofrun status` / `proofrun hook claude` / `proofrun gate` enforce visual truth
  const evidencePath = join(absOut, "evidence.json");
  const evidenceManifest = {
    schemaVersion: "0.2",
    kind: "proofrun-url-check",
    name: `Visual Diff · ${new URL(validAfterUrl).host}`,
    url: validAfterUrl,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    fingerprint: fp,
    runtime: manifest.runtime,
    steps: cleanSurfaces.map((s) => ({
      id: s.id,
      label: lang === "en" ? s.labelEn : s.labelKo,
      action: "compare",
      status: s.ok ? "PASSED" : "FAILED",
      error: s.issues[0]?.raw ?? null,
      httpStatus: s.httpStatus,
      url: s.after.url,
      title: s.after.title,
      viewport: s.viewport,
      brokenImages: s.brokenImages,
      overflowPx: s.overflowPx,
      domAudit: s.domAudit,
      diffPercent: s.diffPercent,
      diffBounds: s.diffBounds,
      diffRegions: s.diffRegions,
      aaPixels: s.aaPixels,
      regionSummary: s.regionSummary,
      screenshot: s.after.screenshot,
      screenshotSha256: s.after.screenshotSha256,
      capture: s.afterBlank ? "blank-capture" : "verified-real",
      pixelCheck: s.after.pixelCheck,
      durationMs: s.after.durationMs
    })),
    console: cleanSurfaces.flatMap((s) => s.consoleErrors),
    networkFailures: cleanSurfaces.flatMap((s) => s.networkFailures)
  };
  await writeFile(evidencePath, json(evidenceManifest), "utf8");

  if (writeRepoEvidence) {
    const repoEvidenceDir = join(absRepo, ".proofrun");
    await mkdir(repoEvidenceDir, { recursive: true });
    // Keep relative screenshot paths valid from .proofrun/
    const relFromProofrun = relative(repoEvidenceDir, absOut).replaceAll("\\", "/");
    const repoSteps = evidenceManifest.steps.map((st) => ({
      ...st,
      screenshot: relFromProofrun ? `${relFromProofrun}/${st.screenshot}` : st.screenshot
    }));
    await writeFile(
      join(repoEvidenceDir, "evidence.json"),
      json({ ...evidenceManifest, steps: repoSteps }),
      "utf8"
    );
  }

  return {
    verdict,
    manifest,
    comparePath,
    reportPath,
    prPath,
    evidencePath,
    prMarkdownKo,
    prMarkdownEn,
    surfaces: surfaceResults
  };
}

export async function uploadPrVisualAssets({
  manifest,
  comparePath = null,
  repo = process.cwd(),
  pr = null,
  assetTag = "proofrun-assets",
  runGh = null
} = {}) {
  if (!manifest || !Array.isArray(manifest.surfaces)) {
    throw new Error("Invalid compare manifest: surfaces array is required.");
  }
  const cleanTag = String(assetTag ?? "").trim();
  if (!cleanTag || !/^[a-zA-Z0-9._-]+$/.test(cleanTag)) {
    throw new Error(`Invalid asset tag: ${String(assetTag)}`);
  }

  const absRepo = resolve(repo);
  const compareDir = comparePath ? dirname(resolve(comparePath)) : join(absRepo, ".proofrun", "compare");
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 30_000 }));

  const repoRes = await ghExec(["repo", "view", "--json", "nameWithOwner", "--jq", ".nameWithOwner"]);
  const repoSlug = String(repoRes?.stdout ?? "").trim();
  if (!repoSlug || !repoSlug.includes("/")) {
    throw new Error("Could not resolve GitHub repository (owner/repo) via gh repo view.");
  }

  let prLabel = pr ? String(pr).replace(/^#/, "").trim() : "";
  if (!prLabel) {
    try {
      const prRes = await ghExec(["pr", "view", "--json", "number", "--jq", ".number"]);
      prLabel = String(prRes?.stdout ?? "").trim() || "local";
    } catch {
      prLabel = "local";
    }
  }

  const shortSha = String(manifest.fingerprint?.gitHead ?? "local").replace(/[^a-zA-Z0-9]/g, "").slice(0, 7) || "local";
  const stageDir = await mkdtemp(join(tmpdir(), "proofrun-pr-assets-"));
  const stagedPaths = [];
  const imageUrls = {};

  try {
    for (const surface of manifest.surfaces) {
      const slots = [
        ["beforeUrl", surface.before?.screenshot, "before"],
        ["afterUrl", surface.after?.screenshot, "after"],
        ["diffUrl", surface.diffScreenshot, "diff"]
      ];
      const entry = {};
      for (const [key, relPath, suffix] of slots) {
        if (!relPath) continue;
        const srcPath = resolve(compareDir, relPath);
        const assetName = `pr-${prLabel}-${shortSha}-${surface.id}-${suffix}.png`;
        const dstPath = join(stageDir, assetName);
        try {
          await copyFile(srcPath, dstPath);
          stagedPaths.push(dstPath);
          entry[key] = `https://github.com/${repoSlug}/releases/download/${encodeURIComponent(cleanTag)}/${encodeURIComponent(assetName)}`;
        } catch {
          // Skip missing local screenshot file without failing remaining surfaces
        }
      }
      if (Object.keys(entry).length > 0) {
        imageUrls[surface.id] = entry;
      }
    }

    if (stagedPaths.length === 0) {
      throw new Error(`No screenshot PNGs found in ${compareDir} to attach.`);
    }

    try {
      await ghExec(["release", "view", cleanTag]);
    } catch {
      await ghExec([
        "release",
        "create",
        cleanTag,
        "--title",
        "ProofRun Visual Assets",
        "--notes",
        "Visual diff screenshots uploaded by ProofRun for pull request reviews."
      ]);
    }

    await ghExec(["release", "upload", cleanTag, ...stagedPaths, "--clobber"]);
    return { repoSlug, assetTag: cleanTag, prNumber: prLabel, imageUrls, uploadedCount: stagedPaths.length };
  } finally {
    await rm(stageDir, { recursive: true, force: true });
  }
}

export async function postPrComment({
  repo = process.cwd(),
  pr = null,
  markdown = null,
  attach = false,
  manifest = null,
  comparePath = null,
  lang = "ko",
  assetTag = "proofrun-assets",
  runGh = null
} = {}) {
  const absRepo = resolve(repo);
  const ghExec = runGh ?? ((args) => exec("gh", args, { cwd: absRepo, timeout: 20_000 }));

  let uploaded = null;
  let finalMarkdown = markdown;
  if (attach) {
    if (!manifest) {
      throw new Error("compare manifest is required when attach is enabled.");
    }
    uploaded = await uploadPrVisualAssets({ manifest, comparePath, repo: absRepo, pr, assetTag, runGh: ghExec });
    finalMarkdown = buildPrCommentMarkdown(manifest, { lang, imageUrls: uploaded.imageUrls });
  } else if (!finalMarkdown && manifest) {
    finalMarkdown = buildPrCommentMarkdown(manifest, { lang });
  }

  const args = ["pr", "comment"];
  if (pr) args.push(String(pr));
  args.push("--body", finalMarkdown);
  const { stdout } = await ghExec(args);
  return {
    posted: true,
    output: String(stdout ?? "").trim(),
    attached: Boolean(attach),
    imageUrls: uploaded?.imageUrls ?? null
  };
}
