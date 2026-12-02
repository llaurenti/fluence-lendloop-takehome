import { describe, expect, it } from "vitest";
import { signWebhookPayload, verifyWebhookSignature } from "@/adapters/out/n8n/hmac";

describe("n8n Webhook HMAC-SHA256 Signing & Replay Protection", () => {
  const secret = "super-secret-signing-key";
  const body = JSON.stringify({ eventId: "evt_1", type: "loan.requested" });
  const nowSec = 1_764_640_000;

  it("verifies a valid signature within the freshness window", () => {
    const sig = signWebhookPayload(body, secret, nowSec);
    const check = verifyWebhookSignature({
      rawBody: body,
      signatureHeader: sig,
      secret,
      nowUnixSeconds: nowSec + 45,
      toleranceSeconds: 300,
    });
    expect(check.valid).toBe(true);
  });

  it("rejects tampered payloads, wrong secrets, expired timestamps, and malformed headers", () => {
    const sig = signWebhookPayload(body, secret, nowSec);

    expect(
      verifyWebhookSignature({
        rawBody: body + " ",
        signatureHeader: sig,
        secret,
        nowUnixSeconds: nowSec,
      }).valid,
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody: body,
        signatureHeader: sig,
        secret: "wrong-secret",
        nowUnixSeconds: nowSec,
      }).valid,
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody: body,
        signatureHeader: sig,
        secret,
        nowUnixSeconds: nowSec + 301,
        toleranceSeconds: 300,
      }).valid,
    ).toBe(false);

    expect(
      verifyWebhookSignature({
        rawBody: body,
        signatureHeader: "not-a-valid-header",
        secret,
        nowUnixSeconds: nowSec,
      }).valid,
    ).toBe(false);
  });
});
