import { NextRequest } from "next/server";
import { z } from "zod";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { domainErrorResponse } from "@/adapters/in/http/error-mapper";
import { getContainer } from "@/lib/container";

const requestLoanSchema = z.object({
  toolId: z.string().min(1),
  startDate: z.string().min(1),
  dueDate: z.string().min(1),
  note: z.string().max(500).optional(),
});

export async function POST(req: NextRequest) {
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

  const parsed = requestLoanSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
      { status: 400 },
    );
  }

  const result = await c.getService().requestLoan(actor, parsed.data);
  if (!result.ok) return domainErrorResponse(result.error);
  return Response.json({ loan: result.value }, { status: 201 });
}
