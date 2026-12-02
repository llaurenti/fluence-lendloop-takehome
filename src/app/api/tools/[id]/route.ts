import { NextRequest } from "next/server";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { domainErrorResponse } from "@/adapters/in/http/error-mapper";
import { getContainer } from "@/lib/container";

export async function PATCH(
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

  const { id } = await context.params;
  const result = await c.getService().archiveTool(actor, id);
  if (!result.ok) return domainErrorResponse(result.error);
  return Response.json({ tool: result.value });
}
