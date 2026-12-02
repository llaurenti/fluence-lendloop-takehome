import { NextRequest } from "next/server";
import { guardDevRestRoute } from "@/adapters/in/http/dev-mode-guard";
import { isLoanOverdue } from "@/domain/loan-transitions";
import {
  sanitizeMemberForClient,
  scopeAuditLogForActor,
  scopeWebhookDeliveriesForActor,
} from "@/domain/security";
import type { ToolCategory } from "@/domain/types";
import { getContainer } from "@/lib/container";

export async function GET(req: NextRequest) {
  const blocked = guardDevRestRoute();
  if (blocked) return blocked;

  const c = getContainer();
  const actor = await c.actorResolver.resolve(req.headers);
  if (!actor) {
    return Response.json(
      { error: { code: "UNAUTHORIZED", message: "Unknown or missing actor session." } },
      { status: 401 },
    );
  }

  const service = c.getService();
  const url = new URL(req.url);
  const query = url.searchParams.get("q") ?? undefined;
  const category = (url.searchParams.get("category") as ToolCategory | null) || undefined;
  const neighborhood = url.searchParams.get("neighborhood") ?? undefined;

  const [members, tools, myLoans] = await Promise.all([
    c.members.listAll(),
    service.searchTools(actor, { query, category, neighborhood }),
    service.listMyLoans(actor),
  ]);

  const memberMap = new Map(members.map((m) => [m.id, m]));
  const allTools = await c.tools.search({ includeArchived: true });
  const toolMap = new Map(allTools.map((t) => [t.id, t]));

  const now = c.clock.now();
  const enrichedLoans = await Promise.all(
    myLoans.map(async (loan) => {
      const loanReviews = await c.reviews.findByLoan(loan.id);
      return {
        ...loan,
        overdue: isLoanOverdue(loan, now),
        toolTitle: toolMap.get(loan.toolId)?.title ?? loan.toolId,
        lenderName: memberMap.get(loan.lenderId)?.displayName ?? loan.lenderId,
        borrowerName: memberMap.get(loan.borrowerId)?.displayName ?? loan.borrowerId,
        reviews: loanReviews,
        actorAlreadyReviewed: loanReviews.some((r) => r.reviewerId === actor.memberId),
      };
    }),
  );

  const memberReputation = await Promise.all(
    members.map(async (m) => {
      const summary = await service.listMemberReviews(m.id);
      return {
        ...m,
        averageRating: summary.averageRating,
        reviewCount: summary.count,
        reviews: summary.reviews.map((r) => ({
          ...r,
          reviewerName: memberMap.get(r.reviewerId)?.displayName ?? r.reviewerId,
          toolTitle: toolMap.get(r.toolId)?.title ?? r.toolId,
        })),
      };
    }),
  );

  const repMap = new Map(memberReputation.map((r) => [r.id, r]));
  const enrichedTools = tools.map((t) => ({
    ...t,
    ownerName: memberMap.get(t.ownerId)?.displayName ?? t.ownerId,
    ownerRating: repMap.get(t.ownerId)?.averageRating ?? null,
    ownerReviewCount: repMap.get(t.ownerId)?.reviewCount ?? 0,
  }));

  return Response.json({
    actor,
    neighborhoodPolicy: c.neighborhoodPolicy,
    authAdapter: process.env.LENDLOOP_AUTH_ADAPTER === "clerk" ? "clerk" : "dev",
    storageAdapter: process.env.LENDLOOP_STORAGE_ADAPTER === "convex" ? "convex" : "memory",
    members: memberReputation.map(sanitizeMemberForClient),
    tools: enrichedTools,
    loans: enrichedLoans,
    webhookDeliveries: scopeWebhookDeliveriesForActor(c.webhooks.deliveries, actor),
    auditLog: scopeAuditLogForActor(c.audit.entries.slice(0, 30), actor),
  });
}
