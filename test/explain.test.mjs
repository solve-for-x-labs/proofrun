import test from "node:test";
import assert from "node:assert/strict";
import { explainEvidenceModel, formatExplanationsText, translateDiagnostic } from "../bin/explain.mjs";

test("translateDiagnostic converts common web, network, JS, pixel, and Git errors to plain Korean & English", () => {
  const cases = [
    ["HTTP 500 returned by https://app.local/api", "http-500"],
    ["HTTP 404 — https://app.local/logo.png", "http-404"],
    ["Access to fetch blocked by CORS policy: No 'Access-Control-Allow-Origin'", "cors"],
    ["net::ERR_CONNECTION_REFUSED", "conn-refused"],
    ["net::ERR_NAME_NOT_RESOLVED", "dns-unresolved"],
    ["Timeout 20000ms exceeded", "timeout"],
    ["TypeError: Cannot read properties of undefined (reading 'map')", "js-typeerror"],
    ["Blank or single-color screen detected (100.0% uniform)", "blank-screen"],
    ["STALE_REVERIFY_REQUIRED", "git-stale"],
    ["cta-occluded: button#pay covered by div.modal at 200,400", "cta-occluded"],
    ["text-clipped: h1.title overflow +24px (x)", "text-clipped"],
    ["low-contrast: p.muted ratio 2.1:1 < 4.5:1 (#c0c4cc on #ffffff)", "low-contrast"],
    ["broken-copy: span.price leaked \"NaN\" in \"Total: $NaN\"", "broken-copy"]
  ];

  for (const [raw, expectedId] of cases) {
    const res = translateDiagnostic(raw);
    assert.equal(res.id, expectedId, `Expected ${expectedId} for ${raw}`);
    assert.ok(res.titleKo.length > 5 && res.titleEn.length > 5);
    assert.ok(res.impactKo.length > 5 && res.actionKo.length > 5);
    assert.equal(res.raw, raw);
  }
});

test("translateDiagnostic falls back honestly for unknown errors while preserving raw text", () => {
  const raw = "ZX-999 custom proprietary widget panic";
  const res = translateDiagnostic(raw, { source: "console" });
  assert.equal(res.id, "generic-technical");
  assert.equal(res.raw, raw);
  assert.equal(res.source, "console");
});

test("explainEvidenceModel aggregates deduplicated 2-layer findings and formats readable summaries", () => {
  const findings = explainEvidenceModel({
    freshness: { status: "STALE" },
    steps: [
      {
        label: "Mobile",
        url: "https://example.local/",
        brokenImages: 2,
        domAudit: {
          clippedCount: 0,
          occludedCount: 0,
          lowContrastCount: 1,
          brokenCopyCount: 1,
          clippedElements: [],
          occludedCtas: [],
          lowContrastElements: [
            { selector: "p.muted", contrastRatio: 2.1, requiredRatio: 4.5, foreground: "#c0c4cc", background: "#ffffff" }
          ],
          brokenCopyElements: [
            { selector: "span.price", token: "NaN", text: "Total: $NaN" }
          ]
        },
        media: { pixelCheck: { isBlank: true, dominantColorRatio: 1, luminanceStdDev: 0 } }
      }
    ],
    networkFailures: [{ url: "https://api.local/v1", error: "HTTP 500" }],
    consoleEvents: [{ type: "error", text: "TypeError: Cannot read properties of null" }]
  });

  const ids = findings.map((f) => f.id);
  assert.deepEqual(ids, ["git-stale", "blank-screen", "broken-images", "low-contrast", "broken-copy", "http-500", "js-typeerror"]);
  const koText = formatExplanationsText(findings, { lang: "ko" });
  const enText = formatExplanationsText(findings, { lang: "en" });
  assert.match(koText, /ProofRun 쉬운 말 해설 \(7건\)/);
  assert.match(koText, /기술 원문/);
  assert.match(enText, /Plain-Language Explanations \(7\)/);
});
