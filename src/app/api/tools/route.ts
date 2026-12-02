import { NextRequest } from "next/server";
import { z } from "zod";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { domainErrorResponse } from "@/adapters/in/http/error-mapper";
import { getContainer } from "@/lib/container";

const listToolSchema = z.object({
  title: z.string().min(1),
  description: z.string().min(1),
  category: z.enum(["power_tools", "hand_tools", "garden", "automotive", "kitchen", "other"]),
  condition: z.enum(["excellent", "good", "fair"]),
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

  const parsed = listToolSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return Response.json(
      { error: { code: "VALIDATION_ERROR", message: parsed.error.issues[0]?.message ?? "Invalid input." } },
      { status: 400 },
    );
  }

  const result = await c.getService().listTool(actor, parsed.data);
  if (!result.ok) return domainErrorResponse(result.error);
  return Response.json({ tool: result.value }, { status: 201 });
}
