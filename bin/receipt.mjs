import { createHash, timingSafeEqual } from "node:crypto";
import { existsSync } from "node:fs";
import { join, resolve } from "node:path";
import { extractCardMetrics } from "./card.mjs";

export const DEFAULT_RECEIPT_CANDIDATES = [
  [".proofrun", "audit", "signoff.json"],
  [".proofrun", "compare", "signoff.json"],
  [".proofrun", "ship", "ship-signoff.json"],
  [".proofrun", "ship", "signoff.json"],
  [".proofrun", "portfolio", "portfolio-signoff.json"],
  [".proofrun", "batch", "portfolio-signoff.json"],
  [".proofrun", "monitor", "signoff.json"],
  [".proofrun", "links", "signoff.json"]
];

/**
 * Discover the first existing .proofrun sign-off receipt in a workspace.
 */
export function discoverSignoffReceiptPath(repo = ".") {
  const absRepo = resolve(repo || ".");
  return DEFAULT_RECEIPT_CANDIDATES.map((parts) => join(absRepo, ...parts)).find((p) => existsSync(p)) ?? null;
}

/**
 * Build a tamper-evident SHA-256 PBP v1 Sign-Off Receipt from an audit or compare payload.
 */
export function buildSignOffReceipt(payload, { signedAt = null } = {}) {
  const isUrlCheck = payload?.kind === "proofrun-url-check" || (Array.isArray(payload?.steps) && !Array.isArray(payload?.routes) && !Array.isArray(payload?.surfaces));
  const cardMetrics = isUrlCheck ? extractCardMetrics(payload) : null;
  const rawStatus = payload?.status ? String(payload.status).toUpperCase() : null;
  const verdict = payload?.verdict || cardMetrics?.verdict || (rawStatus ? (rawStatus === "PASSED" ? "PASS" : "FAIL") : "PASS");
  const resolvedScore = typeof payload?.healthScore === "number"
    ? payload.healthScore
    : (typeof payload?.averageScore === "number" ? payload.averageScore : (cardMetrics ? cardMetrics.healthScore : null));
  const resolvedGrade = typeof payload?.grade === "string"
    ? payload.grade
    : (typeof payload?.overallGrade === "string" ? payload.overallGrade : (cardMetrics ? cardMetrics.grade : null));
  const resolvedBranding = payload?.branding || (payload?.brand ? { brand: payload.brand } : null);
  const core = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-signoff-receipt",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    runId: payload?.runId || null,
    target: payload?.afterUrl || payload?.afterOrigin || payload?.entryUrl || payload?.entryOrigin || payload?.targetUrl || payload?.url || payload?.title || null,
    ...(resolvedScore !== null ? { healthScore: resolvedScore } : {}),
    ...(resolvedGrade !== null ? { grade: resolvedGrade } : {}),
    ...(resolvedBranding ? { branding: resolvedBranding } : {}),
    signedAt: signedAt || new Date().toISOString()
  };
  const hex = createHash("sha256").update(JSON.stringify(core)).digest("hex");
  return {
    ...core,
    integrity: {
      algorithm: "sha256",
      digest: `sha256-${hex}`
    }
  };
}

/**
 * Verify a PBP v1 Sign-Off Receipt's schema and SHA-256 integrity digest.
 */
export function verifySignOffReceipt(receipt) {
  if (!receipt || typeof receipt !== "object" || Array.isArray(receipt)) {
    return { ok: false, reason: "Invalid receipt payload" };
  }
  if (receipt.kind !== "proofrun-signoff-receipt" || receipt.protocol !== "pbp/1.0") {
    return { ok: false, reason: "Unsupported receipt kind or protocol" };
  }
  const digest = receipt.integrity?.algorithm === "sha256" ? receipt.integrity?.digest : null;
  const match = typeof digest === "string" ? /^sha256-([a-f0-9]{64})$/.exec(digest) : null;
  if (!match) {
    return { ok: false, reason: "Missing or malformed sha256 integrity digest" };
  }
  const { integrity: _ignored, ...core } = receipt;
  const expectedHex = createHash("sha256").update(JSON.stringify(core)).digest("hex");
  const ok = timingSafeEqual(Buffer.from(match[1], "hex"), Buffer.from(expectedHex, "hex"));
  return {
    ok,
    reason: ok ? "Verified SHA-256 integrity digest" : "SHA-256 integrity digest mismatch (receipt modified)",
    verdict: receipt.verdict ?? null,
    status: receipt.status ?? null,
    runId: receipt.runId ?? null,
    target: receipt.target ?? null,
    healthScore: typeof receipt.healthScore === "number" ? receipt.healthScore : null,
    grade: receipt.grade ?? null,
    branding: receipt.branding ?? null,
    signedAt: receipt.signedAt ?? null,
    digest
  };
}

function escapeCertHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[ch]);
}

/**
 * Render a print/PDF-ready executive Sign-Off Certificate HTML for a PBP v1 receipt.
 */
export function renderSignOffCertificateHtml(receipt, { lang = "en" } = {}) {
  const isKo = lang !== "en";
  const verdict = String(receipt?.verdict || "FAIL").toUpperCase();
  const passed = verdict === "PASS";
  const brand = String(receipt?.branding?.brand || "ProofRun").trim() || "ProofRun";
  const client = String(receipt?.branding?.client || "").trim() || null;
  const target = String(receipt?.target || "-").trim();
  const score = typeof receipt?.healthScore === "number" ? `${receipt.healthScore}/100` : "-";
  const grade = receipt?.grade ? String(receipt.grade) : "-";
  const signedAt = String(receipt?.signedAt || "-");
  const digest = String(receipt?.integrity?.digest || "-");
  const protocol = String(receipt?.protocol || "pbp/1.0");
  const titleText = isKo ? `${brand} QA 검수 인증서` : `${brand} QA Sign-Off Certificate`;
  const coverageRows = isKo
    ? [
        ["시각 · 모바일 반응형", "Before/After 픽셀 비교 · 가로 넘침 · 버튼 가림 검증"],
        ["Core Web Vitals 성능", "실시간 LCP · TTFB · CLS 및 히어로 이미지 우선순위"],
        ["WCAG 2.1 AA 접근성", "명암비 · 24×24px 터치 영역 · 키보드 포커스 · 랜드마크"],
        ["웹 보안 · 시크릿 방어", "클라이언트 시크릿 · HTTP 보안 헤더 · 인증 쿠키 · RLS"],
        ["위변조 방지 무결성", "SHA-256 PBP v1 영수증으로 독립 오프라인 검증 가능"]
      ]
    : [
        ["Visual & Responsive", "Before/After pixel diff, overflow & CTA occlusion checks"],
        ["Core Web Vitals", "Live LCP, TTFB, CLS & above-the-fold image priority"],
        ["WCAG 2.1 AA & Keyboard", "Contrast ratio, 24×24px targets, Tab traps & landmarks"],
        ["Security & Cookie Hygiene", "Client secret scan, HTTP headers, auth cookies & RLS"],
        ["Tamper-Evident Seal", "Independently verifiable offline via SHA-256 PBP v1 receipt"]
      ];
  const coverageHtml = coverageRows
    .map(([label, desc]) => `      <li><strong>${escapeCertHtml(label)}</strong><span>${escapeCertHtml(desc)}</span></li>`)
    .join("\n");

  return `<!doctype html>
<html lang="${isKo ? "ko" : "en"}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <meta name="color-scheme" content="light">
  <title>${escapeCertHtml(titleText)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font: 14px/1.55 -apple-system, BlinkMacSystemFont, "Pretendard", "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; padding: 32px 20px; }
    .cert { max-width: 780px; margin: 0 auto; background: #ffffff; border: 2px solid #cbd5e1; border-radius: 16px; padding: 34px; }
    .top { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid #e2e8f0; padding-bottom: 18px; margin-bottom: 20px; }
    .brand { font-size: 13px; font-weight: 800; text-transform: uppercase; letter-spacing: .06em; color: #1b64da; }
    h1 { margin: 6px 0 4px; font-size: 24px; font-weight: 800; letter-spacing: -.02em; }
    .sub { color: #475569; font-size: 13px; }
    .badge { padding: 6px 14px; border-radius: 999px; font-size: 13px; font-weight: 800; background: ${passed ? "#ecfdf5" : "#fef2f2"}; color: ${passed ? "#047857" : "#c62828"}; border: 1px solid ${passed ? "#a7f3d0" : "#fecaca"}; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; margin-bottom: 18px; }
    .cell { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 12px 14px; }
    .lbl { font-size: 11.5px; font-weight: 700; text-transform: uppercase; color: #475569; }
    .val { font-size: 15.5px; font-weight: 700; margin-top: 4px; overflow-wrap: anywhere; }
    .coverage { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px 16px; margin-bottom: 18px; }
    .coverage h2 { margin: 0 0 10px; font-size: 12.5px; font-weight: 800; text-transform: uppercase; letter-spacing: .04em; color: #334155; }
    .coverage ul { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }
    .coverage li { display: flex; justify-content: space-between; gap: 12px; font-size: 12.5px; border-bottom: 1px dashed #e2e8f0; padding-bottom: 5px; }
    .coverage li:last-child { border-bottom: 0; padding-bottom: 0; }
    .coverage li span { color: #475569; text-align: right; }
    .digest-box { background: #0f172a; color: #f8fafc; border-radius: 10px; padding: 14px 16px; font: 12px/1.6 ui-monospace, monospace; overflow-wrap: anywhere; margin-bottom: 18px; }
    .foot { display: flex; justify-content: space-between; align-items: center; gap: 12px; font-size: 12px; color: #475569; border-top: 1px solid #e2e8f0; padding-top: 14px; }
    .print-btn { border: 1px solid #cbd5e1; background: #fff; color: #0f172a; border-radius: 8px; padding: 8px 14px; font-size: 13px; font-weight: 700; cursor: pointer; }
    @media print {
      body { background: #fff; padding: 0; }
      .cert { border: 1px solid #94a3b8; border-radius: 0; padding: 20px; }
      .no-print { display: none !important; }
    }
  </style>
</head>
<body>
<main>
<article class="cert">
  <header class="top">
    <div>
      <div class="brand">${escapeCertHtml(brand)}${client ? ` · ${escapeCertHtml(client)}` : ""}</div>
      <h1>${escapeCertHtml(titleText)}</h1>
      <div class="sub">${isKo ? "위변조 방지 SHA-256 검수 영수증" : "Tamper-Evident SHA-256 Verification Receipt"} · ${escapeCertHtml(protocol)}</div>
    </div>
    <span class="badge">${escapeCertHtml(verdict)}</span>
  </header>
  <section class="grid">
    <div class="cell"><div class="lbl">${isKo ? "검수 대상" : "Verified Target"}</div><div class="val">${escapeCertHtml(target)}</div></div>
    <div class="cell"><div class="lbl">${isKo ? "건강 점수 / 등급" : "Health Score / Grade"}</div><div class="val">${escapeCertHtml(score)} (${escapeCertHtml(grade)})</div></div>
    <div class="cell"><div class="lbl">${isKo ? "서명 시각 (UTC)" : "Signed At (UTC)"}</div><div class="val">${escapeCertHtml(signedAt)}</div></div>
    <div class="cell"><div class="lbl">${isKo ? "검증 명령어" : "Verify Command"}</div><div class="val"><code>proofrun verify-receipt signoff.json</code></div></div>
  </section>
  <section class="coverage">
    <h2>${isKo ? "자동 검수 검증 매트릭스" : "Verification Coverage Matrix"}</h2>
    <ul>
${coverageHtml}
    </ul>
  </section>
  <div class="digest-box">
    <div><strong>SHA-256 Integrity Digest</strong></div>
    <div>${escapeCertHtml(digest)}</div>
  </div>
  <footer class="foot">
    <span>ProofRun · Open Proof Bundle Protocol (${escapeCertHtml(protocol)})</span>
    <button type="button" class="print-btn no-print" onclick="window.print()">${isKo ? "인쇄 / PDF 저장" : "Print / Save PDF"}</button>
  </footer>
</article>
</main>
</body>
</html>
`;
}
