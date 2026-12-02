import { NextRequest } from "next/server";
import { verifyWebhookSignature } from "@/adapters/out/n8n/hmac";
import { resolveWebhookSecret } from "@/domain/security";
import { getContainer } from "@/lib/container";

/**
 * Inbound n8n Scheduled Cron Endpoint.
 * Protected by HMAC-SHA256 signature (`X-LendLoop-Signature`) with a 5-minute replay window.
 * Fails closed in production if LENDLOOP_WEBHOOK_SECRET is not configured.
 */
export async function POST(req: NextRequest) {
  const c = getContainer();
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-lendloop-signature");

  const secret = resolveWebhookSecret(process.env.LENDLOOP_WEBHOOK_SECRET, {
    requireConfigured: process.env.NODE_ENV === "production",
  });
  if (!secret) {
    return Response.json(
      { error: { code: "UNAUTHORIZED", message: "Webhook secret is not configured." } },
      { status: 401 },
    );
  }

  const verification = verifyWebhookSignature({
    rawBody,
    signatureHeader: sigHeader,
    secret,
  });

  if (!verification.valid) {
    await c.audit.record({
      timestamp: c.clock.now().toISOString(),
      actorId: "system:n8n",
      action: "loan.overdue_sweep",
      resourceType: "workflow",
      resourceId: "internal_endpoint",
      outcome: "denied",
      metadata: { reason: verification.reason },
    });
    return Response.json(
      { error: { code: "UNAUTHORIZED", message: `Invalid webhook signature (${verification.reason}).` } },
      { status: 401 },
    );
  }

  const result = await c.getService().sweepOverdueLoans(24);
  return Response.json({ sweep: result });
}
