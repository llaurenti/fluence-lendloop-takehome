import { NextRequest } from "next/server";
import { z } from "zod";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { domainErrorResponse } from "@/adapters/in/http/error-mapper";
import { getContainer } from "@/lib/container";

const reviewSchema = z.object({
  loanId: z.string().min(1),
  rating: z.number(),
  comment: z.string().max(500).default(""),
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

  const parsed = reviewSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid review." } },
      { status: 400 },
    );
  }

  const result = await c.getService().submitReview(actor, parsed.data);
  if (!result.ok) return domainErrorResponse(result.error);
  return Response.json({ review: result.value }, { status: 201 });
}
