import { createHash } from "node:crypto";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { computeFingerprint } from "./record.mjs";
import { analyzePngPixels } from "./png-pixel.mjs";

const sha = (value) => createHash("sha256").update(value).digest("hex");
const json = (value) => JSON.stringify(value, null, 2) + "\n";

const IMAGE_EXTENSIONS = new Set([".png", ".jpg", ".jpeg", ".webp"]);
const VIDEO_EXTENSIONS = new Set([".webm", ".mp4"]);

function slugify(text, fallback) {
  const cleaned = String(text ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 72);
  return cleaned || fallback;
}

function classifyMediaKind(attachment) {
  const contentType = String(attachment?.contentType ?? "").toLowerCase();
  const ext = extname(String(attachment?.path ?? "")).toLowerCase();
  if (contentType.startsWith("image/") || IMAGE_EXTENSIONS.has(ext)) return "image";
  if (contentType.startsWith("video/") || VIDEO_EXTENSIONS.has(ext)) return "video";
  return null;
}

async function persistAttachment(attachment, outDir, stepId, kind) {
  const rawPath = attachment?.path;
  let bytes = null;
  let ext = "";

  if (Buffer.isBuffer(attachment?.body)) {
    bytes = attachment.body;
    const ct = String(attachment?.contentType ?? "").toLowerCase();
    ext = ct.includes("png") ? ".png" : ct.includes("jpeg") ? ".jpg" : ct.includes("webm") ? ".webm" : ".bin";
  } else if (typeof rawPath === "string" && rawPath.length > 0) {
    try {
      const abs = resolve(rawPath);
      if ((await stat(abs)).isFile()) {
        bytes = await readFile(abs);
        ext = extname(abs).toLowerCase() || (kind === "image" ? ".png" : ".webm");
      }
    } catch {
      return null;
    }
  }
  if (!bytes || bytes.length === 0) return null;

  const mediaDir = join(outDir, "media");
  await mkdir(mediaDir, { recursive: true });
  const baseName = rawPath ? basename(rawPath, extname(rawPath)) : (attachment?.name || kind);
  const fileName = `${stepId}-${slugify(baseName, kind)}-${sha(bytes).slice(0, 8)}${ext}`;
  const target = join(mediaDir, fileName);
  await writeFile(target, bytes);

  const relPath = `media/${fileName}`;
  const result = {
    path: relPath,
    sha256: sha(bytes),
    bytes: bytes.length,
    ext
  };
  if (ext === ".png") {
    try {
      result.pixelCheck = analyzePngPixels(bytes);
    } catch (error) {
      result.pixelCheckError = error.message;
    }
  }
  return result;
}

export class ProofRunPlaywrightReporter {
  constructor(options = {}) {
    this.repo = resolve(options.repo ?? process.cwd());
    this.out = resolve(options.out ?? join(this.repo, ".proofrun"));
    this.name = options.name ?? "playwright";
    this.includeMedia = options.includeMedia ?? true;
    this.checkBlankScreens = options.checkBlankScreens ?? true;
    this.failOnBlankScreen = options.failOnBlankScreen ?? true;
    this.startedAt = null;
    this.plannedTests = 0;
    this.rawEntries = [];
    this.lastManifest = null;
    this.lastManifestPath = null;
  }

  onBegin(_config, suite) {
    this.startedAt = new Date().toISOString();
    this.rawEntries = [];
    this.plannedTests = typeof suite?.allTests === "function" ? suite.allTests().length : 0;
  }

  onTestEnd(test, result) {
    const titlePath = typeof test?.titlePath === "function"
      ? test.titlePath().filter(Boolean)
      : [test?.title].filter(Boolean);
    const title = titlePath.join(" > ") || `test-${this.rawEntries.length + 1}`;
    const rawStatus = String(result?.status ?? "failed").toLowerCase();
    const status = (rawStatus === "passed" || rawStatus === "expected")
      ? "PASSED"
      : (rawStatus === "skipped" ? "SKIPPED" : "FAILED");

    const sourceRefs = [];
    if (test?.location?.file) {
      const rel = relative(this.repo, resolve(test.location.file)).replaceAll("\\", "/");
      sourceRefs.push(`${rel}:${test.location.line ?? 1}`);
    }

    const errorMessage =
      result?.error?.message ??
      (Array.isArray(result?.errors) && result.errors.length > 0 ? result.errors[0]?.message : null) ??
      null;

    this.rawEntries.push({
      title,
      status,
      rawStatus,
      durationMs: Number(result?.duration ?? 0),
      retry: Number(result?.retry ?? 0),
      error: errorMessage ? String(errorMessage) : null,
      sourceRefs,
      attachments: Array.isArray(result?.attachments) ? result.attachments : []
    });
  }

  async onEnd(result) {
    await mkdir(this.out, { recursive: true });
    const seenIds = new Map();
    const steps = [];
    let blankScreenCount = 0;

    for (let i = 0; i < this.rawEntries.length; i += 1) {
      const entry = this.rawEntries[i];
      const baseId = slugify(entry.title, `test-${i + 1}`);
      const count = (seenIds.get(baseId) ?? 0) + 1;
      seenIds.set(baseId, count);
      const id = count === 1 ? baseId : `${baseId}-${count}`;

      let screenshot = null;
      let screenshotSha256 = null;
      let video = null;
      let videoSha256 = null;
      let pixelCheck = null;
      let capture = null;

      if (this.includeMedia && entry.attachments.length > 0) {
        for (const attachment of entry.attachments) {
          const mediaKind = classifyMediaKind(attachment);
          if (mediaKind === "image" && !screenshot) {
            const saved = await persistAttachment(attachment, this.out, id, "image");
            if (saved) {
              screenshot = saved.path;
              screenshotSha256 = saved.sha256;
              if (this.checkBlankScreens && saved.pixelCheck) {
                pixelCheck = saved.pixelCheck;
                if (saved.pixelCheck.isBlank) {
                  capture = "blank-capture";
                  blankScreenCount += 1;
                } else {
                  capture = "verified-real";
                }
              }
            }
          } else if (mediaKind === "video" && !video) {
            const saved = await persistAttachment(attachment, this.out, id, "video");
            if (saved) {
              video = saved.path;
              videoSha256 = saved.sha256;
            }
          }
        }
      }

      const blankFailed = this.failOnBlankScreen && capture === "blank-capture";
      const stepStatus = blankFailed ? "FAILED" : entry.status;
      const stepError = blankFailed
        ? (entry.error ?? "Screenshot failed blank-screen pixel verification (uniform/blank capture)")
        : entry.error;

      steps.push({
        id,
        title: entry.title,
        action: "playwright-test",
        status: stepStatus,
        rawStatus: entry.rawStatus,
        error: stepError,
        durationMs: entry.durationMs,
        retry: entry.retry,
        sourceRefs: entry.sourceRefs,
        screenshot,
        screenshotSha256,
        video,
        videoSha256,
        capture,
        pixelCheck
      });
    }

    const passedCount = steps.filter((s) => s.status === "PASSED").length;
    const failedCount = steps.filter((s) => s.status === "FAILED").length;
    const skippedCount = steps.filter((s) => s.status === "SKIPPED").length;
    const runStatus = String(result?.status ?? "").toLowerCase();
    const overallPassed =
      failedCount === 0 &&
      passedCount > 0 &&
      !["failed", "timedout", "interrupted"].includes(runStatus);

    const fingerprint = await computeFingerprint(this.repo);
    const evidence = {
      schemaVersion: "0.3",
      kind: "proofrun-playwright-record",
      name: this.name,
      status: overallPassed ? "PASSED" : "FAILED",
      startedAt: this.startedAt ?? new Date().toISOString(),
      completedAt: new Date().toISOString(),
      durationMs: Number(result?.duration ?? steps.reduce((acc, s) => acc + (s.durationMs || 0), 0)),
      fingerprint,
      summary: {
        planned: this.plannedTests || steps.length,
        total: steps.length,
        passed: passedCount,
        failed: failedCount,
        skipped: skippedCount,
        blankScreens: blankScreenCount
      },
      steps,
      console: [],
      networkFailures: [],
      limitations: [
        "A PASSED status means recorded Playwright tests passed and any attached PNG screenshots passed blank-screen pixel checks; it is not an exhaustive proof of product correctness.",
        "Freshness covers HEAD, tracked diffs, and untracked file contents outside .proofrun/ at capture time."
      ]
    };

    const manifest = { ...evidence, artifactSha256: sha(json(evidence)) };
    const manifestPath = join(this.out, "evidence.json");
    await writeFile(manifestPath, json(manifest));
    this.lastManifest = manifest;
    this.lastManifestPath = manifestPath;
    return { manifest, manifestPath };
  }
}

export default ProofRunPlaywrightReporter;
