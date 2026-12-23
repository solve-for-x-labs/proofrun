import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Build a tamper-evident SHA-256 PBP v1 Sign-Off Receipt from an audit or compare payload.
 */
export function buildSignOffReceipt(payload, { signedAt = null } = {}) {
  const verdict = payload?.verdict || "PASS";
  const resolvedScore = typeof payload?.healthScore === "number"
    ? payload.healthScore
    : (typeof payload?.averageScore === "number" ? payload.averageScore : null);
  const resolvedGrade = typeof payload?.grade === "string"
    ? payload.grade
    : (typeof payload?.overallGrade === "string" ? payload.overallGrade : null);
  const resolvedBranding = payload?.branding || (payload?.brand ? { brand: payload.brand } : null);
  const core = {
    schemaVersion: "1.0",
    protocol: "pbp/1.0",
    kind: "proofrun-signoff-receipt",
    verdict,
    status: verdict === "PASS" ? "PASSED" : "FAILED",
    runId: payload?.runId || null,
    target: payload?.afterUrl || payload?.afterOrigin || payload?.title || null,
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
