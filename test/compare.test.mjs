import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodePngRgba, renderDiffHeatmapPng } from "../bin/png-pixel.mjs";
import { buildPrCommentMarkdown, captureVisualBaseline, postPrComment, runVisualCompare, uploadPrVisualAssets } from "../bin/compare.mjs";

const exec = promisify(execFile);

function makeUiPng(w, h, [r1, g1, b1], [r2, g2, b2]) {
  const rgba = Buffer.alloc(w * h * 4);
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      const i = (y * w + x) * 4;
      const inButton = x >= Math.floor(w * 0.2) && x < Math.floor(w * 0.8) && y >= Math.floor(h * 0.4) && y < Math.floor(h * 0.7);
      rgba[i] = inButton ? r1 : r2;
      rgba[i + 1] = inButton ? g1 : g2;
      rgba[i + 2] = inButton ? b1 : b2;
      rgba[i + 3] = 255;
    }
  }
  return encodePngRgba(w, h, rgba);
}

function makeFakeLauncher({ afterVariant = "changed", mobileOverflow = 0, blankAfter = false } = {}) {
  return async () => ({
    launch: async () => ({
      newContext: async ({ viewport }) => ({
        newPage: async () => {
          let currentUrl = "";
          return {
            on() {},
            async goto(url) { currentUrl = url; return { status: () => 200 }; },
            async waitForTimeout() {},
            async title() { return "Test Page"; },
            url() { return currentUrl; },
            async evaluate() {
              const isMobile = viewport.width <= 500;
              const isAfter = currentUrl.includes("after") || afterVariant === "after-only";
              return { broken: 0, overflow: isMobile && isAfter ? mobileOverflow : 0 };
            },
            async screenshot({ path }) {
              const isAfter = currentUrl.includes("after") || afterVariant === "after-only";
              const w = viewport.width <= 500 ? 40 : 64;
              const h = viewport.width <= 500 ? 60 : 40;
              let png;
              if (isAfter && blankAfter) {
                png = encodePngRgba(w, h, Buffer.alloc(w * h * 4, 255));
              } else if (isAfter && afterVariant !== "same") {
                png = makeUiPng(w, h, [49, 130, 246], [255, 255, 255]);
              } else {
                png = makeUiPng(w, h, [75, 85, 99], [255, 255, 255]);
              }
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
}

test("renderDiffHeatmapPng highlights changed pixels and handles differing heights safely", () => {
  const before = makeUiPng(32, 24, [75, 85, 99], [255, 255, 255]);
  const after = makeUiPng(32, 30, [49, 130, 246], [255, 255, 255]);
  const diff = renderDiffHeatmapPng(before, after);
  assert.equal(diff.width, 32);
  assert.equal(diff.height, 30);
  assert.equal(diff.sameDimensions, false);
  assert.ok(diff.diffPixels > 0);
  assert.ok(diff.pngBuffer.length > 50);
});

test("runVisualCompare compares URL vs URL and generates slider HTML + PR markdown + Git-bound evidence", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-cmp-"));
  try {
    await exec("git", ["-C", repoDir, "init"]);
    await exec("git", ["-C", repoDir, "config", "user.name", "Test"]);
    await exec("git", ["-C", repoDir, "config", "user.email", "test@example.com"]);
    await writeFile(join(repoDir, "app.js"), "console.log(1);\n");
    await exec("git", ["-C", repoDir, "add", "app.js"]);
    await exec("git", ["-C", repoDir, "commit", "-m", "init"]);

    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed" })
    });

    assert.equal(res.verdict, "PASS");
    assert.equal(res.manifest.surfaces.length, 2);
    assert.ok(res.manifest.surfaces[0].diffPercent > 0);

    const html = await readFile(res.reportPath, "utf8");
    assert.match(html, /<meta name="color-scheme" content="light">/);
    assert.match(html, /compare-frame/);
    assert.match(html, /data-mode="slider"/);
    assert.match(html, /data-mode="diff"/);

    const prMd = buildPrCommentMarkdown(res.manifest, { lang: "ko" });
    assert.match(prMd, /ProofRun Visual Diff — `PASS`/);
    assert.match(prMd, /데스크톱/);
    assert.match(prMd, /모바일/);

    const repoEvidence = JSON.parse(await readFile(join(repoDir, ".proofrun", "evidence.json"), "utf8"));
    assert.equal(repoEvidence.status, "PASSED");
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildPrCommentMarkdown renders Before / After / Diff image table only when imageUrls are provided", () => {
  const manifest = {
    verdict: "PASS",
    beforeLabel: "https://before.local/",
    afterLabel: "https://after.local/",
    fingerprint: { gitHead: "abcdef1234567890" },
    surfaces: [
      { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", ok: true, diffPercent: 1.25, overflowPx: 0, issues: [] }
    ]
  };

  const textOnly = buildPrCommentMarkdown(manifest, { lang: "en" });
  assert.doesNotMatch(textOnly, /Visual Comparison/);
  assert.doesNotMatch(textOnly, /!\[Before\]/);

  const withImages = buildPrCommentMarkdown(manifest, {
    lang: "en",
    imageUrls: {
      desktop: {
        beforeUrl: "https://github.com/org/repo/releases/download/proofrun-assets/before.png",
        afterUrl: "https://github.com/org/repo/releases/download/proofrun-assets/after.png",
        diffUrl: "https://github.com/org/repo/releases/download/proofrun-assets/diff.png"
      }
    }
  });
  assert.match(withImages, /#### Visual Comparison/);
  assert.match(withImages, /\| Surface \| Before \| After \| Diff \|/);
  assert.match(withImages, /!\[Before\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/before\.png\)/);
  assert.match(withImages, /!\[Diff\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/diff\.png\)/);
});

test("uploadPrVisualAssets and postPrComment attach screenshots via gh release only when attach is enabled", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-attach-"));
  try {
    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed" })
    });

    const callsWithoutAttach = [];
    const fakeGhNoAttach = async (args) => {
      callsWithoutAttach.push(args);
      return { stdout: "https://github.com/org/repo/pull/42#issuecomment-1\n" };
    };
    const postedText = await postPrComment({
      repo: repoDir,
      pr: 42,
      markdown: res.prMarkdownEn,
      attach: false,
      runGh: fakeGhNoAttach
    });
    assert.equal(postedText.attached, false);
    assert.equal(callsWithoutAttach.length, 1);
    assert.equal(callsWithoutAttach[0][0], "pr");

    const callsWithAttach = [];
    let releaseExists = false;
    const fakeGhAttach = async (args) => {
      callsWithAttach.push(args);
      if (args[0] === "repo" && args[1] === "view") return { stdout: "solve-for-x-labs/proofrun\n" };
      if (args[0] === "release" && args[1] === "view") {
        if (!releaseExists) throw new Error("release not found");
        return { stdout: "{}\n" };
      }
      if (args[0] === "release" && args[1] === "create") {
        releaseExists = true;
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/releases/tag/proofrun-assets\n" };
      }
      if (args[0] === "release" && args[1] === "upload") {
        assert.equal(args[2], "proofrun-assets");
        assert.ok(args.includes("--clobber"));
        return { stdout: "" };
      }
      if (args[0] === "pr" && args[1] === "comment") {
        const body = args[args.indexOf("--body") + 1];
        assert.match(body, /!\[Before\]\(https:\/\/github\.com\/solve-for-x-labs\/proofrun\/releases\/download\/proofrun-assets\/pr-42-/);
        assert.match(body, /!\[After\]\(/);
        assert.match(body, /!\[Diff\]\(/);
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/pull/42#issuecomment-2\n" };
      }
      throw new Error(`Unexpected gh args: ${args.join(" ")}`);
    };

    const postedWithImages = await postPrComment({
      repo: repoDir,
      pr: 42,
      attach: true,
      manifest: res.manifest,
      comparePath: res.comparePath,
      lang: "en",
      runGh: fakeGhAttach
    });
    assert.equal(postedWithImages.attached, true);
    assert.ok(postedWithImages.imageUrls.desktop.beforeUrl.includes("proofrun-assets"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "create"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "upload"));

    // Second run reuses existing release without calling `gh release create`
    const callsReuse = [];
    await uploadPrVisualAssets({
      manifest: res.manifest,
      comparePath: res.comparePath,
      repo: repoDir,
      pr: 42,
      runGh: async (args) => {
        callsReuse.push(args);
        return fakeGhAttach(args);
      }
    });
    assert.equal(callsReuse.some((a) => a[0] === "release" && a[1] === "create"), false);

    await assert.rejects(
      () => uploadPrVisualAssets({ manifest: res.manifest, comparePath: res.comparePath, repo: repoDir, assetTag: "bad tag!" }),
      /Invalid asset tag/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("baseline -> compare workflow blocks mobile horizontal overflow and blank screens as FAIL", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-base-"));
  try {
    const saved = await captureVisualBaseline("http://localhost:3000/", {
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "same" })
    });
    assert.equal(saved.manifest.kind, "proofrun-visual-baseline");
    assert.equal(saved.manifest.surfaces.length, 2);

    const overflowRes = await runVisualCompare({
      afterUrl: "http://localhost:3000/after",
      repo: repoDir,
      mobile: true,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed", mobileOverflow: 48 })
    });
    assert.equal(overflowRes.verdict, "FAIL");
    const mobileSurf = overflowRes.manifest.surfaces.find((s) => s.id === "mobile");
    assert.equal(mobileSurf.ok, false);
    assert.equal(mobileSurf.overflowPx, 48);
    assert.ok(mobileSurf.issues.some((i) => i.kind === "overflow"));

    const blankRes = await runVisualCompare({
      afterUrl: "http://localhost:3000/after",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      launcher: makeFakeLauncher({ blankAfter: true })
    });
    assert.equal(blankRes.verdict, "FAIL");
    assert.equal(blankRes.manifest.surfaces[0].afterBlank, true);
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});

test("buildPrCommentMarkdown renders Before / After / Diff image table only when imageUrls are provided", () => {
  const manifest = {
    verdict: "PASS",
    beforeLabel: "https://before.local/",
    afterLabel: "https://after.local/",
    fingerprint: { gitHead: "abcdef1234567890" },
    surfaces: [
      { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", ok: true, diffPercent: 1.25, overflowPx: 0, issues: [] }
    ]
  };

  const textOnly = buildPrCommentMarkdown(manifest, { lang: "en" });
  assert.doesNotMatch(textOnly, /Visual Comparison/);
  assert.doesNotMatch(textOnly, /!\[Before\]/);

  const withImages = buildPrCommentMarkdown(manifest, {
    lang: "en",
    imageUrls: {
      desktop: {
        beforeUrl: "https://github.com/org/repo/releases/download/proofrun-assets/before.png",
        afterUrl: "https://github.com/org/repo/releases/download/proofrun-assets/after.png",
        diffUrl: "https://github.com/org/repo/releases/download/proofrun-assets/diff.png"
      }
    }
  });
  assert.match(withImages, /#### Visual Comparison/);
  assert.match(withImages, /\| Surface \| Before \| After \| Diff \|/);
  assert.match(withImages, /!\[Before\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/before\.png\)/);
  assert.match(withImages, /!\[Diff\]\(https:\/\/github\.com\/org\/repo\/releases\/download\/proofrun-assets\/diff\.png\)/);
});

test("uploadPrVisualAssets and postPrComment attach screenshots via gh release only when attach is enabled", async () => {
  const repoDir = await mkdtemp(join(tmpdir(), "proofrun-attach-"));
  try {
    const res = await runVisualCompare({
      beforeUrl: "https://before.local/",
      afterUrl: "https://after.local/",
      repo: repoDir,
      mobile: false,
      waitMs: 0,
      launcher: makeFakeLauncher({ afterVariant: "changed" })
    });

    const callsWithoutAttach = [];
    const fakeGhNoAttach = async (args) => {
      callsWithoutAttach.push(args);
      return { stdout: "https://github.com/org/repo/pull/42#issuecomment-1\n" };
    };
    const postedText = await postPrComment({
      repo: repoDir,
      pr: 42,
      markdown: res.prMarkdownEn,
      attach: false,
      runGh: fakeGhNoAttach
    });
    assert.equal(postedText.attached, false);
    assert.equal(callsWithoutAttach.length, 1);
    assert.equal(callsWithoutAttach[0][0], "pr");

    const callsWithAttach = [];
    let releaseExists = false;
    const fakeGhAttach = async (args) => {
      callsWithAttach.push(args);
      if (args[0] === "repo" && args[1] === "view") return { stdout: "solve-for-x-labs/proofrun\n" };
      if (args[0] === "release" && args[1] === "view") {
        if (!releaseExists) throw new Error("release not found");
        return { stdout: "{}\n" };
      }
      if (args[0] === "release" && args[1] === "create") {
        releaseExists = true;
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/releases/tag/proofrun-assets\n" };
      }
      if (args[0] === "release" && args[1] === "upload") {
        assert.equal(args[2], "proofrun-assets");
        assert.ok(args.includes("--clobber"));
        return { stdout: "" };
      }
      if (args[0] === "pr" && args[1] === "comment") {
        const body = args[args.indexOf("--body") + 1];
        assert.match(body, /!\[Before\]\(https:\/\/github\.com\/solve-for-x-labs\/proofrun\/releases\/download\/proofrun-assets\/pr-42-/);
        assert.match(body, /!\[After\]\(/);
        assert.match(body, /!\[Diff\]\(/);
        return { stdout: "https://github.com/solve-for-x-labs/proofrun/pull/42#issuecomment-2\n" };
      }
      throw new Error(`Unexpected gh args: ${args.join(" ")}`);
    };

    const postedWithImages = await postPrComment({
      repo: repoDir,
      pr: 42,
      attach: true,
      manifest: res.manifest,
      comparePath: res.comparePath,
      lang: "en",
      runGh: fakeGhAttach
    });
    assert.equal(postedWithImages.attached, true);
    assert.ok(postedWithImages.imageUrls.desktop.beforeUrl.includes("proofrun-assets"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "create"));
    assert.ok(callsWithAttach.some((a) => a[0] === "release" && a[1] === "upload"));

    // Second run reuses existing release without calling `gh release create`
    const callsReuse = [];
    await uploadPrVisualAssets({
      manifest: res.manifest,
      comparePath: res.comparePath,
      repo: repoDir,
      pr: 42,
      runGh: async (args) => {
        callsReuse.push(args);
        return fakeGhAttach(args);
      }
    });
    assert.equal(callsReuse.some((a) => a[0] === "release" && a[1] === "create"), false);

    await assert.rejects(
      () => uploadPrVisualAssets({ manifest: res.manifest, comparePath: res.comparePath, repo: repoDir, assetTag: "bad tag!" }),
      /Invalid asset tag/
    );
  } finally {
    await rm(repoDir, { recursive: true, force: true });
  }
});
