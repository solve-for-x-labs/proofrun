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
    assert.match(html, /id="beforeFileInput"/, `${rel} must expose serverless Before image upload`);
    assert.match(html, /id="afterFileInput"/, `${rel} must expose serverless After image upload`);
    assert.match(html, /id="copyFixPromptBtn"/, `${rel} must expose 1-click Copy AI Fix Prompt button`);
    assert.match(html, /id="downloadReceiptBtn"/, `${rel} must expose Human Sign-Off Receipt download`);
    assert.match(html, /role="status"/, `${rel} must include an accessible status live region for clipboard feedback`);
    assert.match(html, /computeCanvasDiff/, `${rel} must compute pixel diff strictly client-side via Canvas`);
  }
});
