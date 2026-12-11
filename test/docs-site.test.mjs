import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

test("docs/index.html and viewer/index.html are self-contained OSS pages without internal URLs", async () => {
  for (const rel of ["docs/index.html", "viewer/index.html"]) {
    const html = await readFile(resolve(rel), "utf8");
    assert.match(html, /<meta name="color-scheme" content="light">/);
    assert.match(html, /meta\[name="color-scheme"\]\[content="dark"\]/);
    assert.match(html, /id="themeBtn"/);
    assert.match(html, /<dialog id="lightbox" class="lightbox" closedby="any"/);
    assert.ok(!html.includes("solve-for-x.net"), `${rel} must not contain private company URLs`);
    assert.ok(!html.includes("../viewer/"), `${rel} must not rely on broken parent paths for GitHub Pages`);
  }
});
