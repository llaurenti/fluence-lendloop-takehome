import { httpActionGeneric, httpRouter, makeFunctionReference } from "convex/server";

const verifyInboundSignatureRef = makeFunctionReference<"action">(
  "webhooks:verifyInboundSignature",
);
const sweepOverdueLoansRef = makeFunctionReference<"mutation">(
  "lendloop:sweepOverdueLoansInternal",
);

const http = httpRouter();

/**
 * Inbound n8n Daily Cron Endpoint directly on Convex (`https://<deployment>.convex.site/api/internal/overdue-sweep`).
 * Protected by HMAC-SHA256 signature (`X-LendLoop-Signature`) with 5-minute replay window.
 */
http.route({
  path: "/api/internal/overdue-sweep",
  method: "POST",
  handler: httpActionGeneric(async (ctx, request) => {
    const rawBody = await request.text();
    const signatureHeader = request.headers.get("x-lendloop-signature");
    const check = await ctx.runAction(verifyInboundSignatureRef, { rawBody, signatureHeader });

    if (!check.valid) {
      return new Response(
        JSON.stringify({
          error: { code: "UNAUTHORIZED", message: `Invalid webhook signature (${check.reason}).` },
        }),
        { status: 401, headers: { "content-type": "application/json" } },
      );
    }

    const sweep = await ctx.runMutation(sweepOverdueLoansRef, { cooldownHours: 24 });
    return new Response(JSON.stringify({ sweep }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  }),
});

export default http;
