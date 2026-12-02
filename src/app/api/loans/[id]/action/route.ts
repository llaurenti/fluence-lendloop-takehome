import { NextRequest } from "next/server";
import { z } from "zod";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { domainErrorResponse } from "@/adapters/in/http/error-mapper";
import { getContainer } from "@/lib/container";

const actionSchema = z.object({
  action: z.enum(["approve", "decline", "cancel", "pickup", "return"]),
  reason: z.string().max(300).optional(),
});

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> },
) {
  const blocked = guardDevRestRoute();
  if (blocked) return blocked;

  const c = getContainer();
  const actor = await c.actorResolver.resolve(req.headers);
  if (!actor) {
    return Response.json(
      { error: { code: "UNAUTHORIZED", message: "Authentication required." } },
      { status: 401 },
    );
  }

  const parsed = actionSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: "Invalid loan action." } },
      { status: 400 },
    );
  }

  const { id } = await context.params;
  const service = c.getService();
  let result;
  switch (parsed.data.action) {
    case "approve":
      result = await service.approveLoan(actor, id);
      break;
    case "decline":
      result = await service.declineLoan(actor, id, parsed.data.reason);
      break;
    case "cancel":
      result = await service.cancelLoan(actor, id);
      break;
    case "pickup":
      result = await service.confirmPickup(actor, id);
      break;
    case "return":
      result = await service.confirmReturn(actor, id);
      break;
  }

  if (!result.ok) return domainErrorResponse(result.error);
  return Response.json({ loan: result.value });
}
