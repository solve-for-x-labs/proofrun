import { mkdir, readFile, realpath, stat, writeFile } from "node:fs/promises";
import { dirname, extname, isAbsolute, join, relative, resolve } from "node:path";
import { analyzePngPixels } from "./png-pixel.mjs";

export const CAPTURE_STATES = Object.freeze(["LIVE_VERIFIED", "LIVE_BLANK", "RENDER_TIMEOUT", "CAPTURE_FAILED", "NO_RUNTIME_MEDIA", "REVIEW_REQUIRED"]);

export function assessStep(step) {
  if (step?.capture === "verified-real") return { state: "LIVE_VERIFIED", approval: "REVIEW" };
  if (step?.capture === "blank-capture") return { state: "LIVE_BLANK", approval: "BLOCK" };
  if (step?.capture === "render-timeout") return { state: "RENDER_TIMEOUT", approval: "BLOCK" };
  if (step?.capture === "capture-failed") return { state: "CAPTURE_FAILED", approval: "BLOCK" };
  if (!step?.screenshot && !step?.video) return { state: "NO_RUNTIME_MEDIA", approval: "BLOCK" };
  return { state: "REVIEW_REQUIRED", approval: "REVIEW" };
}

export function assessEvidence(evidence) {
  const steps = Array.isArray(evidence?.steps) ? evidence.steps : [];
  const assessed = steps.map((step) => ({ id: step.id ?? null, title: step.title ?? step.id ?? "untitled", ...assessStep(step) }));
  const counts = Object.fromEntries(CAPTURE_STATES.map((state) => [state, 0]));
  for (const step of assessed) counts[step.state] += 1;
  const approval = assessed.length > 0 && assessed.every((step) => step.state === "LIVE_VERIFIED") ? "APPROVABLE" : "REVIEW_REQUIRED";
  return { schemaVersion: "0.1", kind: "proofrun-evidence-readiness", approval, totalSteps: assessed.length, counts, steps: assessed };
}

async function readLocalPng(relPath, baseDir) {
  if (typeof relPath !== "string" || !relPath || isAbsolute(relPath) || extname(relPath).toLowerCase() !== ".png") {
    return null;
  }
  try {
    const root = await realpath(resolve(baseDir));
    const target = await realpath(resolve(root, relPath));
    const rel = relative(root, target);
    if (rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return null;
    if (!(await stat(target)).isFile()) return null;
    return await readFile(target);
  } catch {
    return null;
  }
}

export async function assessEvidenceWithPixels(evidence, baseDir, options = {}) {
  const steps = Array.isArray(evidence?.steps) ? evidence.steps : [];
  const assessed = [];
  for (const step of steps) {
    const base = { id: step.id ?? null, title: step.title ?? step.id ?? "untitled", ...assessStep(step) };
    const pngBytes = await readLocalPng(step?.screenshot, baseDir);
    if (pngBytes) {
      try {
        const pixelCheck = analyzePngPixels(pngBytes, options);
        base.pixelCheck = pixelCheck;
        if (pixelCheck.isBlank && (base.state === "LIVE_VERIFIED" || base.state === "REVIEW_REQUIRED")) {
          base.state = "LIVE_BLANK";
          base.approval = "BLOCK";
        }
      } catch (error) {
        base.pixelCheckError = error.message;
      }
    }
    assessed.push(base);
  }
  const counts = Object.fromEntries(CAPTURE_STATES.map((state) => [state, 0]));
  for (const step of assessed) counts[step.state] += 1;
  const approval = assessed.length > 0 && assessed.every((step) => step.state === "LIVE_VERIFIED") ? "APPROVABLE" : "REVIEW_REQUIRED";
  return { schemaVersion: "0.1", kind: "proofrun-evidence-readiness", approval, totalSteps: assessed.length, counts, steps: assessed };
}

export async function assessEvidenceFile(inputPath, outDir = null, options = {}) {
  const absRepo = resolve(options.repo ?? process.cwd());
  const absInput = resolve(absRepo, inputPath);
  const absOut = outDir ? resolve(absRepo, outDir) : dirname(absInput);
  const evidence = JSON.parse(await readFile(absInput, "utf8"));
  const report = await assessEvidenceWithPixels(evidence, dirname(absInput), options);
  await mkdir(absOut, { recursive: true });
  await writeFile(join(absOut, "readiness.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}
