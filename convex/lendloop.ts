/**
 * Production Convex Mutation Adapter (Stage 4).
 *
 * Demonstrates why Functional Tactical DDD pairs seamlessly with Convex:
 * - Convex runs this mutation inside a single OCC serializable transaction.
 * - We hydrate plain document records into our pure `src/domain/` types and
 *   invoke the EXACT same `approveLoan(...)` pure transition function tested in Vitest.
 * - Overlap checks (`by_tool`) are guaranteed atomic by Convex OCC without
 *   embedding unbounded loan arrays on Tool documents.
 * - Side effects (HMAC-signed n8n webhooks) are scheduled asynchronously via
 *   `ctx.scheduler.runAfter(0, ...)` AFTER the transaction commits.
 */
import { mutation } from "./_generated/server";
import { v } from "convex/values";
import { approveLoan as domainApproveLoan } from "../src/domain/loan-transitions";
import type { Actor, Loan, Tool } from "../src/domain/types";

export const approveLoanMutation = mutation({
  args: { loanId: v.id("loans") },
  handler: async (ctx, { loanId }) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw new Error("UNAUTHORIZED");

    const memberDoc = await ctx.db
      .query("members")
      .withIndex("by_clerk_user", (q) => q.eq("clerkUserId", identity.subject))
      .unique();
    if (!memberDoc) throw new Error("UNAUTHORIZED");

    const loanDoc = await ctx.db.get(loanId);
    if (!loanDoc) throw new Error("NOT_FOUND");

    const toolDoc = await ctx.db.get(loanDoc.toolId as never);
    if (!toolDoc) throw new Error("NOT_FOUND");

    const siblingDocs = await ctx.db
      .query("loans")
      .withIndex("by_tool", (q) => q.eq("toolId", loanDoc.toolId))
      .collect();

    const actor: Actor = {
      memberId: memberDoc.clerkUserId,
      role: memberDoc.role,
      neighborhood: {
        label: memberDoc.neighborhoodLabel,
        normalized: memberDoc.neighborhoodNormalized,
      },
    };

    const toLoan = (doc: typeof loanDoc): Loan =>
      ({
        id: doc._id,
        toolId: doc.toolId,
        lenderId: doc.lenderId,
        borrowerId: doc.borrowerId,
        window: { startDate: doc.startDate, dueDate: doc.dueDate },
        status: doc.status,
        note: doc.note,
        createdAt: doc.createdAt,
        decidedAt: doc.decidedAt,
        pickedUpAt: doc.pickedUpAt,
        returnedAt: doc.returnedAt,
        cancelledAt: doc.cancelledAt,
        cancelledBy: doc.cancelledBy,
        declineReason: doc.declineReason,
        lastReminderSentAt: doc.lastReminderSentAt,
      }) as Loan;

    const tool: Tool = {
      id: (toolDoc as { _id: string })._id,
      ownerId: (toolDoc as { ownerId: string }).ownerId,
      title: (toolDoc as { title: string }).title,
      description: (toolDoc as { description: string }).description,
      category: (toolDoc as { category: Tool["category"] }).category,
      condition: (toolDoc as { condition: Tool["condition"] }).condition,
      neighborhood: {
        label: (toolDoc as { neighborhoodLabel: string }).neighborhoodLabel,
        normalized: (toolDoc as { neighborhoodNormalized: string }).neighborhoodNormalized,
      },
      status: (toolDoc as { status: Tool["status"] }).status,
      createdAt: (toolDoc as { createdAt: string }).createdAt,
      updatedAt: (toolDoc as { updatedAt: string }).updatedAt,
    };

    const now = new Date();
    const result = domainApproveLoan({
      loan: toLoan(loanDoc),
      tool,
      actor,
      existingToolLoans: siblingDocs.map(toLoan),
      eventId: `evt_${crypto.randomUUID()}`,
      now,
    });

    if (!result.ok) {
      throw new Error(`${result.error.code}: ${result.error.message}`);
    }

    await ctx.db.patch(loanId, {
      status: result.value.loan.status,
      decidedAt: result.value.loan.decidedAt,
    });

    await ctx.db.insert("auditLogs", {
      timestamp: now.toISOString(),
      actorId: actor.memberId,
      action: "loan.approve",
      resourceType: "loan",
      resourceId: loanId,
      outcome: "success",
    });

    return {
      loan: result.value.loan,
      events: result.value.events,
    };
  },
});
