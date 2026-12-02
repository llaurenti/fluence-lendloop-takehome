"use node";

import { internalActionGeneric, makeFunctionReference } from "convex/server";
import { v } from "convex/values";
import { signWebhookPayload, verifyWebhookSignature } from "../src/adapters/out/n8n/hmac";
import { resolveWebhookSecret } from "../src/domain/security";

const recordWebhookDeliveryRef = makeFunctionReference<"mutation">(
  "lendloop:recordWebhookDelivery",
);

/**
 * Signs every domain event with HMAC-SHA256 and optionally delivers it to N8N_WEBHOOK_URL.
 * Fails closed when LENDLOOP_WEBHOOK_SECRET is unset (never falls back to a public string).
 */
export const dispatchDomainEvent = internalActionGeneric({
  args: {
    eventId: v.string(),
    idempotencyKey: v.string(),
    type: v.string(),
    occurredAt: v.string(),
    payloadJson: v.string(),
  },
  handler: async (ctx, args) => {
    const secret = resolveWebhookSecret(process.env.LENDLOOP_WEBHOOK_SECRET, {
      requireConfigured: true,
    });
    const webhookUrl = process.env.N8N_WEBHOOK_URL?.trim() || undefined;
    const nowIso = new Date().toISOString();

    if (!secret) {
      await ctx.runMutation(recordWebhookDeliveryRef, {
        eventId: args.eventId,
        idempotencyKey: args.idempotencyKey,
        type: args.type,
        occurredAt: args.occurredAt,
        payloadJson: args.payloadJson,
        delivered: false,
        error: "LENDLOOP_WEBHOOK_SECRET not configured in Convex env",
        signaturePreview: "[unsigned]",
        timestamp: nowIso,
      });
      return { delivered: false, error: "webhook_secret_not_configured" };
    }

    const eventBody = {
      eventId: args.eventId,
      idempotencyKey: args.idempotencyKey,
      type: args.type,
      occurredAt: args.occurredAt,
      payload: JSON.parse(args.payloadJson),
    };
    const rawBody = JSON.stringify(eventBody);
    const ts = Math.floor(Date.now() / 1000);
    const signature = signWebhookPayload(rawBody, secret, ts);
    const signaturePreview = `${signature.slice(0, 26)}...`;

    if (!webhookUrl) {
      await ctx.runMutation(recordWebhookDeliveryRef, {
        eventId: args.eventId,
        idempotencyKey: args.idempotencyKey,
        type: args.type,
        occurredAt: args.occurredAt,
        payloadJson: args.payloadJson,
        delivered: false,
        error: "Signed & captured (set N8N_WEBHOOK_URL for live push)",
        signaturePreview,
        timestamp: nowIso,
      });
      return { delivered: false, captured: true };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 4000);
    try {
      const res = await fetch(webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lendloop-signature": signature,
          "x-lendloop-event-id": args.eventId,
          "x-lendloop-idempotency-key": args.idempotencyKey,
        },
        body: rawBody,
        signal: controller.signal,
      });

      await ctx.runMutation(recordWebhookDeliveryRef, {
        eventId: args.eventId,
        idempotencyKey: args.idempotencyKey,
        type: args.type,
        occurredAt: args.occurredAt,
        payloadJson: args.payloadJson,
        targetUrl: webhookUrl,
        delivered: res.ok,
        statusCode: res.status,
        error: res.ok ? undefined : `HTTP ${res.status}`,
        signaturePreview,
        timestamp: nowIso,
      });
      return { delivered: res.ok, statusCode: res.status };
    } catch (err) {
      const message = err instanceof Error ? err.message : "webhook_network_error";
      await ctx.runMutation(recordWebhookDeliveryRef, {
        eventId: args.eventId,
        idempotencyKey: args.idempotencyKey,
        type: args.type,
        occurredAt: args.occurredAt,
        payloadJson: args.payloadJson,
        targetUrl: webhookUrl,
        delivered: false,
        error: message,
        signaturePreview,
        timestamp: nowIso,
      });
      return { delivered: false, error: message };
    } finally {
      clearTimeout(timer);
    }
  },
});

export const verifyInboundSignature = internalActionGeneric({
  args: {
    rawBody: v.string(),
    signatureHeader: v.union(v.string(), v.null()),
  },
  handler: async (_ctx, args) => {
    const secret = resolveWebhookSecret(process.env.LENDLOOP_WEBHOOK_SECRET, {
      requireConfigured: true,
    });
    if (!secret) {
      return { valid: false, reason: "webhook_secret_not_configured" };
    }
    return verifyWebhookSignature({
      rawBody: args.rawBody,
      signatureHeader: args.signatureHeader,
      secret,
    });
  },
});
