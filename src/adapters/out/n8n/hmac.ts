import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signs raw webhook payloads using Stripe-style HMAC-SHA256 format:
 *   X-LendLoop-Signature: t=<unixSeconds>,v1=<hexDigest>
 */
export function signWebhookPayload(
  rawBody: string,
  secret: string,
  timestampUnixSeconds = Math.floor(Date.now() / 1000),
): string {
  const signedContent = `${timestampUnixSeconds}.${rawBody}`;
  const digest = createHmac("sha256", secret).update(signedContent, "utf8").digest("hex");
  return `t=${timestampUnixSeconds},v1=${digest}`;
}

export interface VerifySignatureResult {
  readonly valid: boolean;
  readonly reason?: string;
}

export function verifyWebhookSignature(params: {
  readonly rawBody: string;
  readonly signatureHeader: string | null;
  readonly secret: string;
  readonly nowUnixSeconds?: number;
  readonly toleranceSeconds?: number;
}): VerifySignatureResult {
  const {
    rawBody,
    signatureHeader,
    secret,
    nowUnixSeconds = Math.floor(Date.now() / 1000),
    toleranceSeconds = 300,
  } = params;

  if (!signatureHeader || !secret) {
    return { valid: false, reason: "missing_signature_or_secret" };
  }

  const parts = Object.fromEntries(
    signatureHeader.split(",").map((segment) => {
      const idx = segment.indexOf("=");
      if (idx === -1) return [segment.trim(), ""];
      return [segment.slice(0, idx).trim(), segment.slice(idx + 1).trim()];
    }),
  );

  const ts = Number(parts.t);
  const providedHex = parts.v1 ?? "";
  if (!Number.isInteger(ts) || !/^[a-f0-9]{64}$/i.test(providedHex)) {
    return { valid: false, reason: "malformed_signature_header" };
  }

  if (Math.abs(nowUnixSeconds - ts) > toleranceSeconds) {
    return { valid: false, reason: "timestamp_out_of_tolerance" };
  }

  const expectedHex = createHmac("sha256", secret)
    .update(`${ts}.${rawBody}`, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(providedHex, "hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (providedBuf.length !== expectedBuf.length || !timingSafeEqual(providedBuf, expectedBuf)) {
    return { valid: false, reason: "signature_mismatch" };
  }

  return { valid: true };
}
