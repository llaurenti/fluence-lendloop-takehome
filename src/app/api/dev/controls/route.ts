import { NextRequest } from "next/server";
import { z } from "zod";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { signWebhookPayload } from "@/adapters/out/n8n/hmac";
import { getContainer } from "@/lib/container";

const policySchema = z.object({
  policy: z.enum(["same_neighborhood", "all_with_filter"]),
});

/**
 * Dev/Demo helper endpoints (disabled in Clerk + Convex Cloud Mode).
 */
export async function POST(req: NextRequest) {
  const blocked = guardDevRestRoute();
  if (blocked) return blocked;
  if (process.env.LENDLOOP_AUTH_ADAPTER === "clerk") {
    return Response.json({ error: { code: "FORBIDDEN", message: "Dev controls disabled in production." } }, { status: 403 });
  }

  const c = getContainer();
  const body = await req.json().catch(() => ({}));

  if (body && typeof body === "object" && "policy" in body) {
    const parsed = policySchema.safeParse(body);
    if (!parsed.success) {
      return Response.json({ error: { code: "VALIDATION_ERROR", message: "Invalid policy." } }, { status: 400 });
    }
    c.neighborhoodPolicy = parsed.data.policy;
    return Response.json({ neighborhoodPolicy: c.neighborhoodPolicy });
  }

  if (body && typeof body === "object" && body.action === "trigger_overdue_sweep") {
    // Sign a real HMAC payload just as n8n's daily cron does, then invoke sweep
    const payload = JSON.stringify({ trigger: "dev_demo_cron", at: c.clock.now().toISOString() });
    const signature = signWebhookPayload(payload, c.webhookSecret);
    const sweep = await c.getService().sweepOverdueLoans(24);
    return Response.json({ sweep, signaturePreview: `${signature.slice(0, 26)}...` });
  }

  return Response.json({ error: { code: "VALIDATION_ERROR", message: "Unknown dev action." } }, { status: 400 });
}
