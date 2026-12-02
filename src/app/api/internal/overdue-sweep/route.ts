import { NextRequest } from "next/server";
import { verifyWebhookSignature } from "@/adapters/out/n8n/hmac";
import { getContainer } from "@/lib/container";

/**
 * Inbound n8n Scheduled Cron Endpoint.
 * Protected by HMAC-SHA256 signature (`X-LendLoop-Signature`) with a 5-minute replay window.
 */
export async function POST(req: NextRequest) {
  const c = getContainer();
  const rawBody = await req.text();
  const sigHeader = req.headers.get("x-lendloop-signature");

  const verification = verifyWebhookSignature({
    rawBody,
    signatureHeader: sigHeader,
    secret: c.webhookSecret,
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
