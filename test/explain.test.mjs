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
    ["broken-copy: span.price leaked \"NaN\" in \"Total: $NaN\"", "broken-copy"],
    ["small-target: button#close size 14x14px < 24x24px", "small-target"],
    ["unlabeled-control: button#icon-only missing accessible name", "unlabeled-control"]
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
          smallTargetCount: 1,
          unlabeledControlCount: 1,
          clippedElements: [],
          occludedCtas: [],
          lowContrastElements: [
            { selector: "p.muted", contrastRatio: 2.1, requiredRatio: 4.5, foreground: "#c0c4cc", background: "#ffffff" }
          ],
          brokenCopyElements: [
            { selector: "span.price", token: "NaN", text: "Total: $NaN" }
          ],
          smallTargets: [
            { selector: "button#close", width: 14, height: 14, minPx: 24 }
          ],
          unlabeledControls: [
            { selector: "button#close", tag: "button", role: "button" }
          ]
        },
        media: { pixelCheck: { isBlank: true, dominantColorRatio: 1, luminanceStdDev: 0 } }
      }
    ],
    networkFailures: [{ url: "https://api.local/v1", error: "HTTP 500" }],
    consoleEvents: [{ type: "error", text: "TypeError: Cannot read properties of null" }]
  });

  const ids = findings.map((f) => f.id);
  assert.deepEqual(ids, ["git-stale", "blank-screen", "broken-images", "low-contrast", "broken-copy", "small-target", "unlabeled-control", "http-500", "js-typeerror"]);
  const koText = formatExplanationsText(findings, { lang: "ko" });
  const enText = formatExplanationsText(findings, { lang: "en" });
  assert.match(koText, /ProofRun 쉬운 말 해설 \(9건\)/);
  assert.match(koText, /기술 원문/);
  assert.match(enText, /Plain-Language Explanations \(9\)/);
});

test("explainEvidenceModel translates step-level keyboardTrapCount from proofrun check", () => {
  const findings = explainEvidenceModel({
    steps: [
      {
        id: "01-desktop",
        label: "Desktop",
        status: "FAILED",
        url: "https://app.example.com/",
        keyboardTrapCount: 1,
        keyboardTraps: [{ selector: "button#trap", reason: "focus-stuck" }]
      }
    ],
    networkFailures: [],
    consoleEvents: []
  });
  assert.ok(findings.some((f) => f.id === "keyboard-trap"), JSON.stringify(findings));
});

test("explainEvidenceModel translates step-level leakedSecretCount and insecureFormCount from proofrun check", () => {
  const findings = explainEvidenceModel({
    steps: [
      {
        id: "01-desktop",
        label: "Desktop",
        status: "FAILED",
        url: "https://app.example.com/",
        leakedSecretCount: 1,
        leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]", masked: "sk_live_...5678" }],
        insecureFormCount: 1,
        insecureForms: [{ selector: "form#checkout", action: "http://pay.example.com/submit", hasSensitiveField: true }]
      }
    ],
    networkFailures: [],
    consoleEvents: []
  });
  assert.ok(findings.some((f) => f.id === "leaked-secret"), JSON.stringify(findings));
  assert.ok(findings.some((f) => f.id === "insecure-form"), JSON.stringify(findings));
});

test("explainEvidenceModel translates failing and warning pillars from proofrun-ship-check manifests", () => {
  const findings = explainEvidenceModel({
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    shipDecision: "DO_NOT_SHIP",
    pillars: [
      { id: "visual", labelKo: "시각 · 모바일 레이아웃", labelEn: "Visual & Mobile Layout", status: "PASS", issueCount: 0, detailKo: "이상 없음", detailEn: "OK" },
      { id: "security", labelKo: "바이브 보안 · 시크릿 · 헤더", labelEn: "Security, Secrets & Headers", status: "FAIL", issueCount: 2, detailKo: "보안·헤더 위험 2건 감지", detailEn: "2 security/header risk(s) detected" },
      { id: "social", labelKo: "소셜 OG · 런치 메타", labelEn: "Social OG & Launch Meta", status: "WARN", issueCount: 1, detailKo: "og:image 누락", detailEn: "Missing og:image" }
    ]
  });
  assert.equal(findings.length, 2);
  assert.equal(findings[0].id, "ship-pillar-security");
  assert.equal(findings[0].severity, "blocker");
  assert.equal(findings[0].url, "https://ship.example.com/");
  assert.match(findings[0].meaningEn, /2 security\/header risk/);
  assert.equal(findings[1].id, "ship-pillar-social");
  assert.equal(findings[1].severity, "minor");
});
