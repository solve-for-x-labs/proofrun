import test from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { validateProofRunConfig } from "../bin/config.mjs";
import {
  buildWebhookPayload,
  detectWebhookFormat,
  sendWebhookNotification,
  shouldNotifyVerdict,
  validateWebhookUrl
} from "../bin/notify.mjs";

test("detectWebhookFormat and validateWebhookUrl classify Slack, Discord, and generic endpoints safely", () => {
  assert.equal(detectWebhookFormat("https://hooks.slack.com/services/T000/B000/XXXX"), "slack");
  assert.equal(detectWebhookFormat("https://discord.com/api/webhooks/12345/token"), "discord");
  assert.equal(detectWebhookFormat("https://discordapp.com/api/webhooks/12345/token"), "discord");
  assert.equal(detectWebhookFormat("https://alerts.soluni.dev/hooks/proofrun"), "generic");
  assert.equal(detectWebhookFormat("https://alerts.soluni.dev/hooks/proofrun", "slack"), "slack");

  assert.equal(validateWebhookUrl("https://hooks.slack.com/services/T/B/X"), "https://hooks.slack.com/services/T/B/X");
  assert.throws(() => validateWebhookUrl("file:///etc/passwd"), /http|https/i);
  assert.throws(() => validateWebhookUrl("not-a-url"), /Invalid webhook URL/i);

  assert.equal(shouldNotifyVerdict("FAIL", "fail"), true);
  assert.equal(shouldNotifyVerdict("PASS", "fail"), false);
  assert.equal(shouldNotifyVerdict("PASS", "always"), true);
  assert.equal(shouldNotifyVerdict("FAIL", "never"), false);
});

test("buildWebhookPayload formats Slack, Discord, and generic payloads with branding, scoreDelta, and receipt digest", () => {
  const manifest = {
    kind: "proofrun-site-audit",
    verdict: "FAIL",
    healthScore: 82,
    grade: "B",
    minScore: 90,
    afterOrigin: "https://client.example.com",
    branding: { brand: "Soluni", client: "Acme Corp" },
    scoreComparison: { baselineScore: 94, currentScore: 82, overallDelta: -12, maxDropObserved: 12 },
    routes: [{
      route: "/pricing",
      verdict: "FAIL",
      surfaces: [{
        id: "mobile",
        ok: false,
        issues: [{ kind: "overflow", titleEn: "Mobile horizontal overflow (24px)" }]
      }]
    }]
  };

  const slack = buildWebhookPayload(manifest, {
    format: "slack",
    lang: "en",
    receiptDigest: "sha256-" + "a".repeat(64)
  });
  assert.match(slack.text, /Soluni/);
  assert.match(slack.text, /Acme Corp/);
  assert.match(slack.text, /82\/100/);
  assert.equal(slack.attachments[0].color, "#c62828");
  const slackJson = JSON.stringify(slack);
  assert.match(slackJson, /-12 pts vs 94/);
  assert.match(slackJson, /overflow/);
  assert.match(slackJson, /sha256-aaaaaaaa/);

  const discord = buildWebhookPayload(manifest, { format: "discord", lang: "en" });
  assert.equal(discord.username, "Soluni");
  assert.equal(discord.embeds[0].color, 0xc62828);
  assert.match(discord.embeds[0].title, /Acme Corp/);

  const generic = buildWebhookPayload(manifest, { format: "generic", lang: "en" });
  assert.equal(generic.protocol, "pbp/1.0");
  assert.equal(generic.kind, "proofrun-webhook-event");
  assert.equal(generic.brand, "Soluni");
  assert.equal(generic.client, "Acme Corp");
  assert.equal(generic.scoreDelta, -12);
});

test("sendWebhookNotification respects notifyOn policy and signs generic payloads when secret is provided", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => "ok" };
  };

  const passManifest = {
    kind: "proofrun-site-audit",
    verdict: "PASS",
    healthScore: 100,
    grade: "A",
    afterOrigin: "https://clean.example.com",
    routes: [{ route: "/", verdict: "PASS", surfaces: [{ id: "desktop", ok: true, issues: [] }] }]
  };

  const skipped = await sendWebhookNotification(passManifest, {
    webhookUrl: "https://alerts.soluni.dev/hooks/proofrun",
    notifyOn: "fail",
    fetchImpl: fakeFetch
  });
  assert.equal(skipped.sent, false);
  assert.equal(calls.length, 0);

  const sent = await sendWebhookNotification(passManifest, {
    webhookUrl: "https://alerts.soluni.dev/hooks/proofrun",
    notifyOn: "always",
    secret: "top-secret-key",
    fetchImpl: fakeFetch
  });
  assert.equal(sent.sent, true);
  assert.equal(sent.status, 200);
  assert.equal(sent.format, "generic");
  assert.equal(calls.length, 1);

  const req = calls[0];
  const expectedSig = "sha256-" + createHmac("sha256", "top-secret-key").update(req.init.body).digest("hex");
  assert.equal(req.init.headers["X-ProofRun-Signature"], expectedSig);

  const cfg = validateProofRunConfig({ webhookUrl: "https://hooks.slack.com/services/T/B/X", notifyOn: "always" });
  assert.equal(cfg.webhookUrl, "https://hooks.slack.com/services/T/B/X");
  assert.equal(cfg.notifyOn, "always");
  assert.throws(() => validateProofRunConfig({ notifyOn: "hourly" }), /notifyOn/);
});

test("buildWebhookPayload formats proofrun-portfolio-rollup for Slack, Discord, and generic webhooks", () => {
  const portfolioReport = {
    kind: "proofrun-portfolio-rollup",
    brand: "Soluni",
    title: "Soluni Client QA Portfolio",
    verdict: "FAIL",
    projectCount: 2,
    passCount: 1,
    failCount: 1,
    passRate: 50,
    averageScore: 84,
    overallGrade: "B",
    verifiedReceiptsCount: 1,
    invalidReceiptsCount: 0,
    projects: [
      { client: "Client A", target: "https://a.example.com", verdict: "PASS", healthScore: 98, grade: "A", totalIssues: 0, receiptStatus: "VERIFIED" },
      { client: "Client B", target: "https://b.example.com", verdict: "FAIL", healthScore: 70, grade: "C", totalIssues: 3, receiptStatus: "NONE" }
    ]
  };

  const slack = buildWebhookPayload(portfolioReport, { format: "slack" });
  const slackStr = JSON.stringify(slack);
  assert.match(slackStr, /Soluni Client QA Portfolio/);
  assert.match(slackStr, /84\/100 \(B\)/);
  assert.match(slackStr, /50% \(1\/2\)/);
  assert.match(slackStr, /Client B/);

  const discord = buildWebhookPayload(portfolioReport, { format: "discord" });
  assert.equal(discord.username, "Soluni");
  assert.equal(discord.embeds[0].color, 0xc62828);
  assert.match(discord.embeds[0].title, /Soluni Client QA Portfolio/);

  const generic = buildWebhookPayload(portfolioReport, { format: "generic" });
  assert.equal(generic.kind, "proofrun-portfolio-webhook-event");
  assert.equal(generic.averageScore, 84);
  assert.equal(generic.projectCount, 2);
});

test("buildWebhookPayload and sendWebhookNotification support proofrun-link-audit and proofrun-url-check without false-positive fail alerts", async () => {
  const calls = [];
  const fakeFetch = async (url, init) => {
    calls.push({ url, init });
    return { ok: true, status: 200, text: async () => "ok" };
  };

  const passingCheck = {
    kind: "proofrun-url-check",
    url: "https://clean-vibe.example.com/",
    status: "PASSED",
    steps: [{ id: "01-desktop", status: "PASSED", overflowPx: 0, brokenImages: 0 }]
  };
  const skippedPass = await sendWebhookNotification(passingCheck, {
    webhookUrl: "https://hooks.slack.com/services/T/B/X",
    notifyOn: "fail",
    fetchImpl: fakeFetch
  });
  assert.equal(skippedPass.skipped, true, "PASSED url-check must not trigger notifyOn=fail webhook");
  assert.equal(calls.length, 0);

  const failingLinkAudit = {
    kind: "proofrun-link-audit",
    entryUrl: "https://agency.example.com/",
    branding: { brand: "Soluni", client: "LinksCo" },
    verdict: "FAIL",
    healthScore: 70,
    grade: "C",
    pagesCrawled: 3,
    linksChecked: 15,
    brokenCount: 2,
    brokenLinks: [
      { url: "https://agency.example.com/404", kind: "link", status: 404, isExternal: false }
    ]
  };
  const sentSlack = await sendWebhookNotification(failingLinkAudit, {
    webhookUrl: "https://hooks.slack.com/services/T/B/X",
    notifyOn: "fail",
    fetchImpl: fakeFetch
  });
  assert.equal(sentSlack.sent, true);
  assert.equal(sentSlack.format, "slack");
  assert.equal(calls.length, 1);
  assert.match(calls[0].init.body, /LinksCo/);
  assert.match(calls[0].init.body, /70\/100/);

  const genericCheck = buildWebhookPayload({
    kind: "proofrun-url-check",
    url: "https://vibe.example.com/pay",
    status: "FAILED",
    steps: [{ id: "01-desktop", status: "FAILED", leakedSecretCount: 1 }]
  }, { format: "generic" });
  assert.equal(genericCheck.sourceKind, "proofrun-url-check");
  assert.equal(genericCheck.verdict, "FAIL");
  assert.equal(genericCheck.counts.blocker, 1);
});

test("buildWebhookPayload and sendWebhookNotification support proofrun-ship-check (ship.json) with shipDecision and pillar findings", async () => {
  const shipManifest = {
    kind: "proofrun-ship-check",
    targetUrl: "https://ship.example.com/",
    branding: { brand: "Soluni", client: "ShipCo" },
    verdict: "FAIL",
    shipDecision: "DO_NOT_SHIP",
    healthScore: 74,
    grade: "C",
    totalIssues: 1,
    pillars: [
      { id: "visual", labelEn: "Visual & Mobile Layout", status: "PASS", issueCount: 0, detailEn: "OK" },
      { id: "security", labelEn: "Security, Secrets & Headers", status: "FAIL", issueCount: 1, detailEn: "1 leaked client secret" }
    ]
  };

  const generic = buildWebhookPayload(shipManifest, { format: "generic" });
  assert.equal(generic.sourceKind, "proofrun-ship-check");
  assert.equal(generic.shipDecision, "DO_NOT_SHIP");
  assert.equal(generic.topIssues.length, 1);
  assert.match(generic.topIssues[0].text, /1 leaked client secret/);

  const slack = buildWebhookPayload(shipManifest, { format: "slack" });
  assert.match(JSON.stringify(slack), /DO_NOT_SHIP/);
  assert.match(JSON.stringify(slack), /1 leaked client secret/);

  const discord = buildWebhookPayload(shipManifest, { format: "discord" });
  assert.match(JSON.stringify(discord), /DO_NOT_SHIP/);
});
