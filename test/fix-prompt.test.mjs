import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { buildFixPrompt, normalizeTargetTool } from "../bin/fix-prompt.mjs";

test("normalizeTargetTool accepts supported AI builders and rejects invalid tool names", () => {
  assert.equal(normalizeTargetTool(undefined), "universal");
  assert.equal(normalizeTargetTool("CURSOR"), "cursor");
  assert.equal(normalizeTargetTool(" lovable "), "lovable");
  assert.equal(normalizeTargetTool("v0"), "v0");
  assert.equal(normalizeTargetTool("claude-code"), "claude-code");
  assert.throws(() => normalizeTargetTool("unknown-ide"), /Invalid target tool/);
});

test("buildFixPrompt compiles structured Korean & English fix prompts with DOM audit and spatial bounds", () => {
  const failingManifest = {
    schemaVersion: "0.2",
    protocol: "pbp/1.0",
    kind: "proofrun-visual-compare",
    verdict: "FAIL",
    beforeLabel: "https://prod.example.com/",
    afterLabel: "http://localhost:3000/",
    afterUrl: "http://localhost:3000/",
    surfaces: [
      {
        id: "mobile",
        labelKo: "모바일",
        labelEn: "Mobile",
        viewport: { width: 390, height: 844 },
        ok: false,
        diffPercent: 18.4,
        diffBounds: { x: 16, y: 520, width: 358, height: 140 },
        diffRegions: [
          { x: 16, y: 24, width: 220, height: 32, diffPixels: 600, share: 0.6, band: "top" },
          { x: 24, y: 740, width: 342, height: 48, diffPixels: 400, share: 0.4, band: "bottom" }
        ],
        regionSummary: { top: 0, middle: 0.25, bottom: 0.75 },
        overflowPx: 42,
        brokenImages: 1,
        domAudit: {
          clippedCount: 1,
          occludedCount: 1,
          clippedElements: [
            { tag: "h1", selector: "h1.hero-title", text: "팀 요금제 업그레이드", axis: "x", overflowPx: 28, rect: { x: 16, y: 80, width: 140, height: 32 } }
          ],
          occludedCtas: [
            { tag: "button", selector: "button#pay-cta", text: "결제하기", occludedBy: "div.cookie-banner", rect: { x: 24, y: 740, width: 342, height: 48 } }
          ],
          lowContrastCount: 1,
          lowContrastElements: [
            {
              tag: "p",
              selector: "p.muted-hint",
              text: "부가세 별도",
              contrastRatio: 2.12,
              requiredRatio: 4.5,
              isLargeText: false,
              fontSizePx: 14,
              foreground: "#c0c4cc",
              background: "#ffffff",
              rect: { x: 24, y: 700, width: 120, height: 20 }
            }
          ],
          brokenCopyCount: 1,
          brokenCopyElements: [
            {
              tag: "span",
              selector: "span.total-price",
              token: "NaN",
              text: "총액: NaN원",
              rect: { x: 24, y: 660, width: 140, height: 24 }
            }
          ],
          smallTargetCount: 1,
          smallTargets: [
            { tag: "button", selector: "button#tiny-x", text: "", width: 16, height: 16, minPx: 24, rect: { x: 350, y: 12, width: 16, height: 16 } }
          ],
          unlabeledControlCount: 1,
          unlabeledControls: [
            { tag: "button", selector: "button#tiny-x", role: "button", rect: { x: 350, y: 12, width: 16, height: 16 } }
          ]
        },
        issues: [
          { kind: "overflow", titleKo: "가로 레이아웃 넘침 +42px", titleEn: "Horizontal overflow +42px", raw: "scrollWidth exceeds viewport 390px by 42px" },
          { kind: "cta-occluded", titleKo: "클릭 버튼 가려짐 1개", titleEn: "1 occluded CTA button", raw: "cta-occluded: button#pay-cta (\"결제하기\") covered by div.cookie-banner at 195,764" },
          { kind: "text-clipped", titleKo: "텍스트 잘림 감지 1개", titleEn: "1 clipped text element", raw: "text-clipped: h1.hero-title (\"팀 요금제 업그레이드\") overflow +28px (x)" },
          { kind: "low-contrast", titleKo: "텍스트 대비 부족 1개", titleEn: "1 low-contrast text element", raw: "low-contrast: p.muted-hint (\"부가세 별도\") ratio 2.12:1 < 4.5:1 (#c0c4cc on #ffffff)" },
          { kind: "broken-copy", titleKo: "깨진 텍스트 토큰 노출 1개", titleEn: "1 broken text token leak", raw: "broken-copy: span.total-price leaked \"NaN\" in \"총액: NaN원\"" },
          { kind: "small-target", titleKo: "터치 타깃 크기 부족 1개", titleEn: "1 undersized touch target", raw: "small-target: button#tiny-x size 16×16px < 24×24px" },
          { kind: "unlabeled-control", titleKo: "접근성 라벨 누락 1개", titleEn: "1 unlabeled interactive control", raw: "unlabeled-control: button#tiny-x missing accessible name" }
        ]
      }
    ]
  };

  const koLovable = buildFixPrompt(failingManifest, { lang: "ko", targetTool: "lovable" });
  assert.equal(koLovable.verdict, "FAIL");
  assert.equal(koLovable.hasIssues, true);
  assert.equal(koLovable.issueCount, 7);
  assert.equal(koLovable.targetTool, "lovable");
  assert.match(koLovable.prompt, /Lovable/);
  assert.match(koLovable.prompt, /390×844/);
  assert.match(koLovable.prompt, /button#pay-cta/);
  assert.match(koLovable.prompt, /div\.cookie-banner/);
  assert.match(koLovable.prompt, /h1\.hero-title/);
  assert.match(koLovable.prompt, /저대비 텍스트 수정: `p\.muted-hint`/);
  assert.match(koLovable.prompt, /2\.12:1/);
  assert.match(koLovable.prompt, /깨진 문구 누출 수정: `span\.total-price`/);
  assert.match(koLovable.prompt, /터치 타깃 확대: `button#tiny-x`/);
  assert.match(koLovable.prompt, /접근성 라벨 추가: `button#tiny-x`/);
  assert.match(koLovable.prompt, /16,520 358×140/);
  assert.match(koLovable.prompt, /하단 75%/);
  assert.match(koLovable.prompt, /16,24 220×32/);
  assert.match(koLovable.prompt, /24,740 342×48/);

  const enCursor = buildFixPrompt(failingManifest, { lang: "en", targetTool: "cursor" });
  assert.equal(enCursor.targetTool, "cursor");
  assert.match(enCursor.prompt, /Cursor/);
  assert.match(enCursor.prompt, /Mobile \(390×844\)/);
  assert.match(enCursor.prompt, /Horizontal overflow \+42px/);
  assert.match(enCursor.prompt, /button#pay-cta/);
  assert.match(enCursor.prompt, /Fix low-contrast text: `p\.muted-hint`/);
  assert.match(enCursor.prompt, /#c0c4cc/);
  assert.match(enCursor.prompt, /Fix leaked placeholder text: `span\.total-price`/);
  assert.match(enCursor.prompt, /Enlarge touch target: `button#tiny-x`/);
  assert.match(enCursor.prompt, /Add accessible label: `button#tiny-x`/);
  assert.match(enCursor.prompt, /bottom 75%/);
  assert.match(enCursor.prompt, /top 16,24 220×32/);
  assert.match(enCursor.prompt, /proofrun compare/);
});

test("buildFixPrompt returns clean pass result when manifest has no blocking issues", () => {
  const passManifest = {
    verdict: "PASS",
    afterLabel: "http://localhost:3000/",
    surfaces: [
      { id: "desktop", labelKo: "데스크톱", labelEn: "Desktop", viewport: { width: 1280, height: 800 }, ok: true, diffPercent: 0, issues: [] }
    ]
  };
  const res = buildFixPrompt(passManifest, { lang: "en" });
  assert.equal(res.verdict, "PASS");
  assert.equal(res.hasIssues, false);
  assert.equal(res.issueCount, 0);
  assert.match(res.prompt, /No blocking UI issues/i);
});

test("schemas/pbp-v1.schema.json is a valid Draft 2020-12 JSON Schema covering PBP v1 fields", async () => {
  const raw = await readFile(resolve("schemas/pbp-v1.schema.json"), "utf8");
  const schema = JSON.parse(raw);
  assert.equal(schema.$schema, "https://json-schema.org/draft/2020-12/schema");
  assert.match(schema.$id, /pbp-v1\.schema\.json/);
  assert.equal(schema.type, "object");
  for (const prop of ["schemaVersion", "protocol", "kind", "verdict", "fingerprint", "surfaces", "fixPrompt", "signOff", "artifactSha256"]) {
    assert.ok(schema.properties[prop], `PBP v1 schema missing property: ${prop}`);
  }
  const surfaceProps = schema.$defs.surface.properties;
  for (const prop of ["diffBounds", "diffRegions", "regionSummary", "domAudit", "issues"]) {
    assert.ok(surfaceProps[prop], `PBP v1 surface schema missing property: ${prop}`);
  }
  assert.equal(surfaceProps.diffRegion, undefined, "stray duplicate diffRegion key should not exist on surface");
  const issueKinds = schema.$defs.issue.properties.kind.enum;
  assert.ok(issueKinds.includes("low-contrast"), "PBP v1 issue enum missing low-contrast");
  assert.ok(issueKinds.includes("broken-copy"), "PBP v1 issue enum missing broken-copy");
  assert.ok(issueKinds.includes("small-target"), "PBP v1 issue enum missing small-target");
  assert.ok(issueKinds.includes("unlabeled-control"), "PBP v1 issue enum missing unlabeled-control");
  const domProps = schema.$defs.domAudit.properties;
  for (const prop of ["lowContrastCount", "brokenCopyCount", "lowContrastElements", "brokenCopyElements", "smallTargetCount", "unlabeledControlCount", "smallTargets", "unlabeledControls"]) {
    assert.ok(domProps[prop], `PBP v1 domAudit schema missing property: ${prop}`);
  }
  const pkg = JSON.parse(await readFile(resolve("package.json"), "utf8"));
  assert.equal(pkg.exports["./fix-prompt"], "./bin/fix-prompt.mjs");
  assert.equal(pkg.exports["./schemas/pbp-v1.schema.json"], "./schemas/pbp-v1.schema.json");
});

test("schemas/pbp-v1.schema.json covers proofrun-link-audit and proofrun-ship-check bundles", async () => {
  const schema = JSON.parse(await readFile(resolve("schemas/pbp-v1.schema.json"), "utf8"));
  const kinds = schema.properties.kind.enum;
  for (const kind of ["proofrun-visual-compare", "proofrun-site-audit", "proofrun-link-audit", "proofrun-ship-check", "proofrun-signoff-receipt"]) {
    assert.ok(kinds.includes(kind), `PBP v1 schema missing kind: ${kind}`);
  }
  for (const prop of ["entryUrl", "brokenLinks", "warnings", "targetUrl", "shipDecision", "pillars", "socialPreview", "launchReadiness", "securityHeaders", "artifacts"]) {
    assert.ok(schema.properties[prop], `PBP v1 schema missing property: ${prop}`);
  }
  assert.deepEqual(schema.properties.shipDecision.enum, ["SHIP_READY", "DO_NOT_SHIP"]);
  assert.ok(schema.$defs.brokenLink, "PBP v1 schema missing $defs.brokenLink");
  assert.ok(schema.$defs.shipPillar, "PBP v1 schema missing $defs.shipPillar");
});

test("buildFixPrompt compiles a Master Portfolio Fix Prompt for failing proofrun-portfolio-rollup manifests", () => {
  const portfolioManifest = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    title: "Soluni Client QA Portfolio",
    verdict: "FAIL",
    averageScore: 84,
    overallGrade: "B",
    projectCount: 2,
    passCount: 1,
    projects: [
      { client: "Client A", target: "https://a.example.com", verdict: "PASS", healthScore: 98, grade: "A", totalIssues: 0, receiptStatus: "VERIFIED" },
      { client: "Client B", target: "https://b.example.com", verdict: "FAIL", healthScore: 70, grade: "C", totalIssues: 3, receiptStatus: "INVALID", sourcePath: "/tmp/client-b/audit.json" }
    ]
  };
  const compiled = buildFixPrompt(portfolioManifest, { lang: "en", targetTool: "cursor" });
  assert.equal(compiled.verdict, "FAIL");
  assert.equal(compiled.hasIssues, true);
  assert.equal(compiled.issueCount, 3);
  assert.match(compiled.prompt, /Cursor/);
  assert.match(compiled.prompt, /Soluni Client QA Portfolio/);
  assert.match(compiled.prompt, /Client B/);
  assert.match(compiled.prompt, /proofrun fix-prompt/);
  assert.match(compiled.prompt, /receipt:INVALID/);
});

test("buildFixPrompt compiles targeted fix prompt for proofrun-monitor-ledger manifests", () => {
  const failingMonitor = {
    kind: "proofrun-monitor-ledger",
    target: "https://app.example.com",
    branding: { brand: "Soluni", client: "Acme" },
    sla: {
      totalRuns: 5,
      passRuns: 3,
      failRuns: 2,
      slaPercent: 60,
      meanHealthScore: 82,
      consecutiveFailures: 2,
      latestVerdict: "FAIL",
      transition: "STEADY_FAIL"
    },
    latest: {
      checkedAt: "2026-12-24T13:00:00.000Z",
      verdict: "FAIL",
      healthScore: 64,
      grade: "D",
      auditPath: "/tmp/monitor/runs/run-5/audit.json"
    },
    recentEntries: [
      { checkedAt: "2026-12-24T12:00:00.000Z", verdict: "FAIL", healthScore: 70, grade: "C" },
      { checkedAt: "2026-12-24T13:00:00.000Z", verdict: "FAIL", healthScore: 64, grade: "D" }
    ]
  };
  const compiled = buildFixPrompt(failingMonitor, { lang: "en", targetTool: "cursor" });
  assert.equal(compiled.verdict, "FAIL");
  assert.equal(compiled.hasIssues, true);
  assert.equal(compiled.issueCount, 2);
  assert.match(compiled.prompt, /Cursor/);
  assert.match(compiled.prompt, /60%/);
  assert.match(compiled.prompt, /64\/100 \(D\)/);
  assert.match(compiled.prompt, /\/tmp\/monitor\/runs\/run-5\/audit\.json/);

  const passingMonitor = {
    kind: "proofrun-monitor-ledger",
    target: "https://app.example.com",
    sla: { totalRuns: 4, passRuns: 4, failRuns: 0, slaPercent: 100, consecutiveFailures: 0, latestVerdict: "PASS" },
    latest: { verdict: "PASS", healthScore: 98, grade: "A" }
  };
  const passCompiled = buildFixPrompt(passingMonitor, { lang: "ko", targetTool: "claude-code" });
  assert.equal(passCompiled.verdict, "PASS");
  assert.equal(passCompiled.hasIssues, false);
  assert.equal(passCompiled.issueCount, 0);
});

test("buildFixPrompt compiles targeted AI Fix Prompt for failing proofrun-url-check (evidence.json) manifests", () => {
  const failingCheck = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/checkout",
    status: "FAILED",
    steps: [
      {
        id: "01-desktop",
        label: "Desktop",
        status: "FAILED",
        url: "https://vibe.example.com/checkout",
        viewport: { width: 1440, height: 900 },
        overflowPx: 0,
        brokenImages: 0,
        leakedSecretCount: 1,
        leakedSecrets: [{ provider: "Stripe Live Secret Key", source: "inline-script[0]", masked: "sk_live_...5678" }],
        insecureFormCount: 1,
        insecureForms: [{ selector: "form#pay", action: "http://pay.example.com/submit", hasSensitiveField: true }]
      },
      {
        id: "02-mobile",
        label: "Mobile",
        status: "FAILED",
        url: "https://vibe.example.com/checkout",
        viewport: { width: 390, height: 844 },
        overflowPx: 28,
        brokenImages: 1,
        keyboardTrapCount: 1,
        keyboardTraps: [{ selector: "button#trap", reason: "focus-stuck" }]
      }
    ]
  };
  const compiled = buildFixPrompt(failingCheck, { lang: "en", targetTool: "lovable" });
  assert.equal(compiled.verdict, "FAIL");
  assert.equal(compiled.hasIssues, true);
  assert.ok(compiled.issueCount >= 4, `expected issueCount >= 4, got ${compiled.issueCount}`);
  assert.match(compiled.prompt, /Lovable/);
  assert.match(compiled.prompt, /Stripe Live Secret Key/);
  assert.match(compiled.prompt, /form#pay/);
  assert.match(compiled.prompt, /button#trap/);
  assert.match(compiled.prompt, /28px/);

  const passingCheck = {
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/",
    status: "PASSED",
    steps: [
      { id: "01-desktop", label: "Desktop", status: "PASSED", url: "https://vibe.example.com/", overflowPx: 0, brokenImages: 0 }
    ]
  };
  const passCompiled = buildFixPrompt(passingCheck, { lang: "ko", targetTool: "cursor" });
  assert.equal(passCompiled.verdict, "PASS");
  assert.equal(passCompiled.hasIssues, false);
  assert.equal(passCompiled.issueCount, 0);
  assert.match(passCompiled.prompt, /vibe\.example\.com/);
});

test("buildFixPrompt compiles targeted AI Fix Prompt for proofrun-link-audit (links.json) manifests", () => {
  const failingLinks = {
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    verdict: "FAIL",
    healthScore: 70,
    grade: "C",
    pagesCrawled: 3,
    linksChecked: 15,
    brokenCount: 2,
    brokenLinks: [
      { url: "https://agency.example.com/missing", kind: "link", status: 404, isExternal: false, foundOn: ["https://agency.example.com/"] },
      { url: "https://agency.example.com/logo.png", kind: "asset", status: 404, isExternal: false, foundOn: ["https://agency.example.com/about"] }
    ]
  };
  const compiled = buildFixPrompt(failingLinks, { lang: "en", targetTool: "claude-code" });
  assert.equal(compiled.verdict, "FAIL");
  assert.equal(compiled.hasIssues, true);
  assert.equal(compiled.issueCount, 2);
  assert.match(compiled.prompt, /Claude Code/);
  assert.match(compiled.prompt, /https:\/\/agency\.example\.com\/missing/);
  assert.match(compiled.prompt, /https:\/\/agency\.example\.com\/logo\.png/);
  assert.match(compiled.prompt, /404/);

  const passingLinks = {
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    verdict: "PASS",
    healthScore: 100,
    grade: "A",
    brokenCount: 0,
    brokenLinks: []
  };
  const passCompiled = buildFixPrompt(passingLinks, { lang: "ko", targetTool: "cursor" });
  assert.equal(passCompiled.verdict, "PASS");
  assert.equal(passCompiled.hasIssues, false);
  assert.equal(passCompiled.issueCount, 0);
  assert.match(passCompiled.prompt, /agency\.example\.com/);
});

test("buildFixPrompt supports proofrun-ship-check manifests without false PASS", () => {
  const failingShip = {
    kind: "proofrun-ship-check",
    targetUrl: "https://launch.example.com/",
    verdict: "FAIL",
    healthScore: 68,
    grade: "D",
    totalIssues: 2,
    pillars: [
      { id: "site-audit", labelEn: "Site Audit", ok: false, summaryEn: "1 route failed" },
      { id: "launch-readiness", labelEn: "Launch Readiness", ok: false, summaryEn: "robots.txt blocks crawlers" }
    ],
    fixPrompt: {
      en: "Fix mobile overflow on / and allow crawlers in robots.txt.",
      ko: "/ 모바일 오버플로우를 수정하고 robots.txt 차단을 해제하세요."
    }
  };
  const compiled = buildFixPrompt(failingShip, { lang: "en", targetTool: "cursor" });
  assert.equal(compiled.verdict, "FAIL");
  assert.equal(compiled.hasIssues, true);
  assert.equal(compiled.issueCount, 2);
  assert.match(compiled.prompt, /In Cursor/);
  assert.match(compiled.prompt, /robots\.txt/);

  const passingShip = {
    kind: "proofrun-ship-check",
    targetUrl: "https://launch.example.com/",
    verdict: "PASS",
    healthScore: 100,
    grade: "A",
    totalIssues: 0,
    pillars: [{ id: "site-audit", labelEn: "Site Audit", ok: true, summaryEn: "100/100" }],
    fixPrompt: null
  };
  const passCompiled = buildFixPrompt(passingShip, { lang: "en", targetTool: "universal" });
  assert.equal(passCompiled.verdict, "PASS");
  assert.equal(passCompiled.hasIssues, false);
});
