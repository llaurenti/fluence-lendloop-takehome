/**
 * Production Convex Queries & Mutations (Stage 4 Outbound Persistence Adapter).
 *
 * Every mutation executes inside Convex's serializable OCC transaction and delegates
 * all domain invariants, RBAC, overlap checks, and review guards to the exact same
 * pure Functional Tactical DDD functions in `src/domain/*` tested by Vitest.
 */
import {
  internalMutationGeneric,
  makeFunctionReference,
  mutationGeneric,
  queryGeneric,
  type GenericDatabaseReader,
  type GenericDatabaseWriter,
  type GenericMutationCtx,
} from "convex/server";
import { ConvexError, v } from "convex/values";
import {
  docToActor,
  docToLoan,
  docToMember,
  docToReview,
  docToTool,
  formatDomainErrorData,
  loanToDocFields,
  type ConvexLoanDoc,
  type ConvexMemberDoc,
  type ConvexReviewDoc,
  type ConvexToolDoc,
} from "../src/adapters/out/convex/mappers";
import type { DomainError } from "../src/domain/errors";
import {
  approveLoan as domainApproveLoan,
  cancelLoan as domainCancelLoan,
  confirmPickup as domainConfirmPickup,
  confirmReturn as domainConfirmReturn,
  declineLoan as domainDeclineLoan,
  isLoanOverdue,
  isReminderEligible,
  markReminderSent,
  requestLoan as domainRequestLoan,
} from "../src/domain/loan-transitions";
import {
  resolveEffectiveSearchNeighborhood,
  type NeighborhoodAccessPolicy,
} from "../src/domain/policies";
import { createReview as domainCreateReview } from "../src/domain/review-rules";
import {
  assertAdminOrDemoAuthorized,
  sanitizeMemberForClient,
  scopeAuditLogForActor,
  scopeWebhookDeliveriesForActor,
} from "../src/domain/security";
import type { DomainEvent, ToolCategory, ToolCondition } from "../src/domain/types";
import { createBorrowWindow, createNeighborhood } from "../src/domain/value-objects";

const dispatchDomainEventRef = makeFunctionReference<"action">("webhooks:dispatchDomainEvent");

function throwDomainError(error: DomainError): never {
  throw new ConvexError(formatDomainErrorData(error));
}

function nextId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID().slice(0, 12)}`;
}

async function getPolicy(db: GenericDatabaseReader<any>): Promise<NeighborhoodAccessPolicy> {
  const cfg = await db
    .query("appConfig")
    .withIndex("by_key", (q: any) => q.eq("key", "global"))
    .unique();
  return cfg?.neighborhoodPolicy ?? "same_neighborhood";
}

async function requireMemberDoc(ctx: { auth: any; db: GenericDatabaseReader<any> }): Promise<ConvexMemberDoc> {
  const identity = await ctx.auth.getUserIdentity();
  if (!identity) {
    throw new ConvexError({ code: "UNAUTHORIZED", message: "Sign in with Clerk to continue." });
  }
  const doc = await ctx.db
    .query("members")
    .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", identity.subject))
    .unique();
  if (!doc) {
    throw new ConvexError({
      code: "UNAUTHORIZED",
      message: "Member profile not initialized yet. Please retry.",
    });
  }
  return doc as ConvexMemberDoc;
}

async function recordAudit(
  db: GenericDatabaseWriter<any>,
  entry: {
    actorId: string;
    action: string;
    resourceType: string;
    resourceId: string;
    outcome: "success" | "denied" | "error";
    metadata?: Record<string, unknown>;
  },
) {
  await db.insert("auditLogs", {
    timestamp: new Date().toISOString(),
    actorId: entry.actorId,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId,
    outcome: entry.outcome,
    metadataJson: entry.metadata ? JSON.stringify(entry.metadata) : undefined,
  });
}

async function scheduleEvents(
  ctx: GenericMutationCtx<any>,
  events: readonly DomainEvent[],
) {
  for (const evt of events) {
    const enrichedPayload: Record<string, unknown> = { ...evt.payload };
    if (typeof enrichedPayload.lenderId === "string") {
      const lender = await ctx.db
        .query("members")
        .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", enrichedPayload.lenderId))
        .unique();
      if (lender) {
        enrichedPayload.lenderName = lender.displayName;
        enrichedPayload.lenderEmail = lender.email;
      }
    }
    if (typeof enrichedPayload.borrowerId === "string") {
      const borrower = await ctx.db
        .query("members")
        .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", enrichedPayload.borrowerId))
        .unique();
      if (borrower) {
        enrichedPayload.borrowerName = borrower.displayName;
        enrichedPayload.borrowerEmail = borrower.email;
      }
    }
    if (typeof enrichedPayload.toolId === "string" && !enrichedPayload.toolTitle) {
      const toolDoc = (await ctx.db.get(enrichedPayload.toolId as any)) as ConvexToolDoc | null;
      if (toolDoc?.title) {
        enrichedPayload.toolTitle = toolDoc.title;
      }
    }
    await ctx.scheduler.runAfter(0, dispatchDomainEventRef, {
      eventId: evt.eventId,
      idempotencyKey: evt.idempotencyKey,
      type: evt.type,
      occurredAt: evt.occurredAt,
      payloadJson: JSON.stringify(enrichedPayload),
    });
  }
}

export const ensureMember = mutationGeneric({
  args: {},
  handler: async (ctx) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) {
      throw new ConvexError({ code: "UNAUTHORIZED", message: "Sign in with Clerk first." });
    }

    const existing = await ctx.db
      .query("members")
      .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", identity.subject))
      .unique();

    if (!existing) {
      await ctx.db.insert("members", {
        clerkUserId: identity.subject,
        displayName:
          identity.name || identity.nickname || identity.email?.split("@")[0] || "Neighbor",
        email: identity.email || `${identity.subject}@neighbors.local`,
        neighborhoodLabel: "Maple Heights",
        neighborhoodNormalized: "maple heights",
        role: "member",
      });
    }

    // Auto-seed sample neighborhood catalog once on an empty Convex database so
    // reviewers immediately experience a realistic neighborhood board.
    const anyTool = await ctx.db.query("tools").first();
    if (!anyTool) {
      const daysAgo = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
      const seedMembers = [
        {
          clerkUserId: "seed_alice",
          displayName: "Alice Rivera",
          email: "alice@maple-neighbors.local",
          neighborhoodLabel: "Maple Heights",
          neighborhoodNormalized: "maple heights",
          role: "member" as const,
        },
        {
          clerkUserId: "seed_bob",
          displayName: "Bob Chen",
          email: "bob@maple-neighbors.local",
          neighborhoodLabel: "Maple Heights",
          neighborhoodNormalized: "maple heights",
          role: "member" as const,
        },
        {
          clerkUserId: "seed_dave",
          displayName: "Dave Silva",
          email: "dave@oak-neighbors.local",
          neighborhoodLabel: "Oak Ridge",
          neighborhoodNormalized: "oak ridge",
          role: "member" as const,
        },
      ];
      for (const m of seedMembers) {
        const found = await ctx.db
          .query("members")
          .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", m.clerkUserId))
          .unique();
        if (!found) await ctx.db.insert("members", m);
      }

      const drillId = await ctx.db.insert("tools", {
        ownerId: "seed_alice",
        title: "DeWalt 20V Cordless Hammer Drill",
        description: "Includes 2 charged batteries, charger, and masonry + wood bit set.",
        category: "power_tools",
        condition: "excellent",
        neighborhoodLabel: "Maple Heights",
        neighborhoodNormalized: "maple heights",
        status: "available",
        createdAt: daysAgo(10),
        updatedAt: daysAgo(10),
      });
      await ctx.db.insert("tools", {
        ownerId: "seed_bob",
        title: "Sun Joe 2030 PSI Pressure Washer",
        description: "Great for patios, driveways, and siding. Comes with 5 quick-connect nozzles.",
        category: "garden",
        condition: "good",
        neighborhoodLabel: "Maple Heights",
        neighborhoodNormalized: "maple heights",
        status: "available",
        createdAt: daysAgo(8),
        updatedAt: daysAgo(8),
      });
      const ladderId = await ctx.db.insert("tools", {
        ownerId: "seed_alice",
        title: "Werner 20ft Aluminum Extension Ladder",
        description: "Lightweight D-rung extension ladder, 225 lb duty rating.",
        category: "other",
        condition: "good",
        neighborhoodLabel: "Maple Heights",
        neighborhoodNormalized: "maple heights",
        status: "available",
        createdAt: daysAgo(7),
        updatedAt: daysAgo(7),
      });
      await ctx.db.insert("tools", {
        ownerId: "seed_dave",
        title: "EGO 56V Cordless Hedge Trimmer",
        description: "24-inch dual-action steel blades, battery included (Oak Ridge).",
        category: "garden",
        condition: "excellent",
        neighborhoodLabel: "Oak Ridge",
        neighborhoodNormalized: "oak ridge",
        status: "available",
        createdAt: daysAgo(4),
        updatedAt: daysAgo(4),
      });

      const returnedLoanId = await ctx.db.insert("loans", {
        toolId: drillId,
        lenderId: "seed_alice",
        borrowerId: "seed_bob",
        startDate: daysAgo(9),
        dueDate: daysAgo(7),
        status: "returned",
        note: "Mounting floating bookshelves.",
        createdAt: daysAgo(10),
        decidedAt: daysAgo(10),
        pickedUpAt: daysAgo(9),
        returnedAt: daysAgo(7),
      });
      await ctx.db.insert("reviews", {
        loanId: returnedLoanId,
        toolId: drillId,
        reviewerId: "seed_bob",
        revieweeId: "seed_alice",
        rating: 5,
        comment: "Batteries were fully charged and Alice even lent extra wall anchors!",
        createdAt: daysAgo(7),
      });
      await ctx.db.insert("loans", {
        toolId: ladderId,
        lenderId: "seed_alice",
        borrowerId: "seed_bob",
        startDate: daysAgo(6),
        dueDate: daysAgo(2),
        status: "active",
        note: "Cleaning second-story gutters.",
        createdAt: daysAgo(7),
        decidedAt: daysAgo(7),
        pickedUpAt: daysAgo(6),
      });
    }

    return { ok: true };
  },
});

export const updateMyNeighborhood = mutationGeneric({
  args: { neighborhood: v.string() },
  handler: async (ctx, { neighborhood }) => {
    const memberDoc = await requireMemberDoc(ctx);
    const parsed = createNeighborhood(neighborhood);
    if (!parsed.ok) throwDomainError(parsed.error);

    await ctx.db.patch(memberDoc._id as any, {
      neighborhoodLabel: parsed.value.label,
      neighborhoodNormalized: parsed.value.normalized,
    });
    await recordAudit(ctx.db, {
      actorId: memberDoc.clerkUserId,
      action: "member.update_neighborhood",
      resourceType: "member",
      resourceId: memberDoc.clerkUserId,
      outcome: "success",
      metadata: { neighborhood: parsed.value.label },
    });
    return { neighborhood: parsed.value };
  },
});

export const setNeighborhoodPolicy = mutationGeneric({
  args: {
    policy: v.union(v.literal("same_neighborhood"), v.literal("all_with_filter")),
  },
  handler: async (ctx, { policy }) => {
    const memberDoc = await requireMemberDoc(ctx);
    const actor = docToActor(memberDoc);
    const authz = assertAdminOrDemoAuthorized(actor, process.env.ALLOW_DEMO_CONTROLS === "true");
    if (!authz.ok) {
      await recordAudit(ctx.db, {
        actorId: actor.memberId,
        action: "config.neighborhood_policy",
        resourceType: "workflow",
        resourceId: "global",
        outcome: "denied",
      });
      throwDomainError(authz.error);
    }
    const existing = await ctx.db
      .query("appConfig")
      .withIndex("by_key", (q: any) => q.eq("key", "global"))
      .unique();
    if (existing) {
      await ctx.db.patch(existing._id, { neighborhoodPolicy: policy });
    } else {
      await ctx.db.insert("appConfig", { key: "global", neighborhoodPolicy: policy });
    }
    await recordAudit(ctx.db, {
      actorId: actor.memberId,
      action: "config.neighborhood_policy",
      resourceType: "workflow",
      resourceId: "global",
      outcome: "success",
      metadata: { policy },
    });
    return { neighborhoodPolicy: policy };
  },
});

export const listPublicTools = queryGeneric({
  args: {},
  handler: async (ctx) => {
    const [toolDocs, memberDocs] = await Promise.all([
      ctx.db.query("tools").collect(),
      ctx.db.query("members").collect(),
    ]);
    const nameMap = new Map(
      (memberDocs as ConvexMemberDoc[]).map((m) => [m.clerkUserId, m.displayName]),
    );
    return (toolDocs as ConvexToolDoc[])
      .map(docToTool)
      .filter((t) => t.status === "available")
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({
        id: t.id,
        title: t.title,
        description: t.description,
        category: t.category,
        condition: t.condition,
        neighborhood: t.neighborhood,
        ownerName: nameMap.get(t.ownerId) ?? "Neighbor",
      }));
  },
});

export const getDashboardState = queryGeneric({
  args: {
    query: v.optional(v.string()),
    category: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) return null;

    const memberDoc = (await ctx.db
      .query("members")
      .withIndex("by_clerk_user", (q: any) => q.eq("clerkUserId", identity.subject))
      .unique()) as ConvexMemberDoc | null;
    if (!memberDoc) return null;

    const actor = docToActor(memberDoc);
    const policy = await getPolicy(ctx.db);
    const effectiveHood = resolveEffectiveSearchNeighborhood(actor, undefined, policy);

    const [allMemberDocs, allToolDocs, allReviewDocs, lenderLoans, borrowerLoans, deliveries, audits] =
      await Promise.all([
        ctx.db.query("members").collect(),
        ctx.db.query("tools").collect(),
        ctx.db.query("reviews").collect(),
        ctx.db
          .query("loans")
          .withIndex("by_lender", (q: any) => q.eq("lenderId", actor.memberId))
          .collect(),
        ctx.db
          .query("loans")
          .withIndex("by_borrower", (q: any) => q.eq("borrowerId", actor.memberId))
          .collect(),
        ctx.db.query("webhookDeliveries").withIndex("by_timestamp").order("desc").take(30),
        ctx.db.query("auditLogs").withIndex("by_timestamp").order("desc").take(30),
      ]);

    const members = (allMemberDocs as ConvexMemberDoc[]).map(docToMember);
    const memberMap = new Map(members.map((m) => [m.id, m]));
    const toolsAll = (allToolDocs as ConvexToolDoc[]).map(docToTool);
    const toolMap = new Map(toolsAll.map((t) => [t.id, t]));
    const reviewsAll = (allReviewDocs as ConvexReviewDoc[]).map(docToReview);

    const memberReputation = members.map((m) => {
      const mReviews = reviewsAll
        .filter((r) => r.revieweeId === m.id)
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      const avg =
        mReviews.length === 0
          ? null
          : Math.round((mReviews.reduce((s, r) => s + r.rating, 0) / mReviews.length) * 10) / 10;
      return {
        ...m,
        averageRating: avg,
        reviewCount: mReviews.length,
        reviews: mReviews.map((r) => ({
          ...r,
          reviewerName: memberMap.get(r.reviewerId)?.displayName ?? r.reviewerId,
          toolTitle: toolMap.get(r.toolId)?.title ?? r.toolId,
        })),
      };
    });
    const repMap = new Map(memberReputation.map((r) => [r.id, r]));

    const qText = args.query?.trim().toLowerCase();
    const visibleTools = toolsAll
      .filter((t) => t.status === "available")
      .filter((t) => (effectiveHood ? t.neighborhood.normalized === effectiveHood.normalized : true))
      .filter((t) => (args.category ? t.category === args.category : true))
      .filter((t) =>
        qText ? t.title.toLowerCase().includes(qText) || t.description.toLowerCase().includes(qText) : true,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((t) => ({
        ...t,
        ownerName: memberMap.get(t.ownerId)?.displayName ?? t.ownerId,
        ownerRating: repMap.get(t.ownerId)?.averageRating ?? null,
        ownerReviewCount: repMap.get(t.ownerId)?.reviewCount ?? 0,
      }));

    const uniqueLoanMap = new Map<string, ConvexLoanDoc>();
    for (const d of [...(lenderLoans as ConvexLoanDoc[]), ...(borrowerLoans as ConvexLoanDoc[])]) {
      uniqueLoanMap.set(d._id, d);
    }
    const now = new Date();
    const myLoans = Array.from(uniqueLoanMap.values())
      .map(docToLoan)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((loan) => {
        const loanRevs = reviewsAll.filter((r) => r.loanId === loan.id);
        return {
          ...loan,
          overdue: isLoanOverdue(loan, now),
          toolTitle: toolMap.get(loan.toolId)?.title ?? loan.toolId,
          lenderName: memberMap.get(loan.lenderId)?.displayName ?? loan.lenderId,
          borrowerName: memberMap.get(loan.borrowerId)?.displayName ?? loan.borrowerId,
          reviews: loanRevs,
          actorAlreadyReviewed: loanRevs.some((r) => r.reviewerId === actor.memberId),
        };
      });

    return {
      actor,
      neighborhoodPolicy: policy,
      authAdapter: "clerk",
      storageAdapter: "convex",
      members: memberReputation.map(sanitizeMemberForClient),
      tools: visibleTools,
      loans: myLoans,
      webhookDeliveries: scopeWebhookDeliveriesForActor(
        deliveries.map((d: any) => ({
          event: {
            eventId: d.eventId,
            idempotencyKey: d.idempotencyKey,
            type: d.type,
            occurredAt: d.occurredAt,
            payload: JSON.parse(d.payloadJson),
          },
          targetUrl: d.targetUrl ?? null,
          delivered: d.delivered,
          statusCode: d.statusCode ?? null,
          error: d.error,
          signaturePreview: d.signaturePreview,
          timestamp: d.timestamp,
        })),
        actor,
      ),
      auditLog: scopeAuditLogForActor(
        audits.map((a: any) => ({
          timestamp: a.timestamp,
          actorId: a.actorId,
          action: a.action,
          resourceType: a.resourceType,
          resourceId: a.resourceId,
          outcome: a.outcome,
          metadata: a.metadataJson ? JSON.parse(a.metadataJson) : undefined,
        })),
        actor,
      ),
    };
  },
});

export const listTool = mutationGeneric({
  args: {
    title: v.string(),
    description: v.string(),
    category: v.union(
      v.literal("power_tools"),
      v.literal("hand_tools"),
      v.literal("garden"),
      v.literal("automotive"),
      v.literal("kitchen"),
      v.literal("other"),
    ),
    condition: v.union(v.literal("excellent"), v.literal("good"), v.literal("fair")),
  },
  handler: async (ctx, args) => {
    const memberDoc = await requireMemberDoc(ctx);
    const title = args.title.trim();
    const description = args.description.trim();
    if (title.length < 3 || title.length > 100) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Tool title must be between 3 and 100 characters.",
      });
    }
    if (description.length < 5 || description.length > 1000) {
      throw new ConvexError({
        code: "VALIDATION_ERROR",
        message: "Tool description must be between 5 and 1000 characters.",
      });
    }
    const nowIso = new Date().toISOString();
    const id = await ctx.db.insert("tools", {
      ownerId: memberDoc.clerkUserId,
      title,
      description,
      category: args.category as ToolCategory,
      condition: args.condition as ToolCondition,
      neighborhoodLabel: memberDoc.neighborhoodLabel,
      neighborhoodNormalized: memberDoc.neighborhoodNormalized,
      status: "available",
      createdAt: nowIso,
      updatedAt: nowIso,
    });
    await recordAudit(ctx.db, {
      actorId: memberDoc.clerkUserId,
      action: "tool.list",
      resourceType: "tool",
      resourceId: id,
      outcome: "success",
      metadata: { neighborhood: memberDoc.neighborhoodLabel },
    });
    return { toolId: id };
  },
});

export const archiveTool = mutationGeneric({
  args: { toolId: v.id("tools") },
  handler: async (ctx, { toolId }) => {
    const memberDoc = await requireMemberDoc(ctx);
    const toolDoc = (await ctx.db.get(toolId)) as ConvexToolDoc | null;
    if (!toolDoc) {
      throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
    }
    if (toolDoc.ownerId !== memberDoc.clerkUserId && memberDoc.role !== "admin") {
      await recordAudit(ctx.db, {
        actorId: memberDoc.clerkUserId,
        action: "tool.archive",
        resourceType: "tool",
        resourceId: toolId,
        outcome: "denied",
      });
      throw new ConvexError({
        code: "FORBIDDEN",
        message: "Only the owner or an admin can archive this tool.",
      });
    }
    await ctx.db.patch(toolId, { status: "archived", updatedAt: new Date().toISOString() });
    await recordAudit(ctx.db, {
      actorId: memberDoc.clerkUserId,
      action: "tool.archive",
      resourceType: "tool",
      resourceId: toolId,
      outcome: "success",
    });
    return { toolId };
  },
});

export const requestLoan = mutationGeneric({
  args: {
    toolId: v.id("tools"),
    startDate: v.string(),
    dueDate: v.string(),
    note: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const memberDoc = await requireMemberDoc(ctx);
    const actor = docToActor(memberDoc);
    const toolDoc = (await ctx.db.get(args.toolId)) as ConvexToolDoc | null;
    if (!toolDoc) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });

    const now = new Date();
    const win = createBorrowWindow(args.startDate, args.dueDate, now);
    if (!win.ok) throwDomainError(win.error);

    const policy = await getPolicy(ctx.db);
    const transition = domainRequestLoan({
      loanId: "pending",
      eventId: nextId("evt"),
      actor,
      tool: docToTool(toolDoc),
      window: win.value,
      note: args.note,
      now,
      policy,
    });
    if (!transition.ok) {
      if (transition.error.code === "NEIGHBORHOOD_MISMATCH") {
        await recordAudit(ctx.db, {
          actorId: actor.memberId,
          action: "loan.request",
          resourceType: "tool",
          resourceId: args.toolId,
          outcome: "denied",
          metadata: { reason: transition.error.code },
        });
      }
      throwDomainError(transition.error);
    }

    const loanId = await ctx.db.insert("loans", loanToDocFields(transition.value.loan));
    const eventsWithId: DomainEvent[] = transition.value.events.map((e) => ({
      ...e,
      idempotencyKey: `loan.requested:${loanId}`,
      payload: { ...e.payload, loanId },
    }));

    await recordAudit(ctx.db, {
      actorId: actor.memberId,
      action: "loan.request",
      resourceType: "loan",
      resourceId: loanId,
      outcome: "success",
    });
    await scheduleEvents(ctx, eventsWithId);
    return { loanId };
  },
});

export const performLoanAction = mutationGeneric({
  args: {
    loanId: v.id("loans"),
    action: v.union(
      v.literal("approve"),
      v.literal("decline"),
      v.literal("cancel"),
      v.literal("pickup"),
      v.literal("return"),
    ),
    reason: v.optional(v.string()),
  },
  handler: async (ctx, args) => {
    const memberDoc = await requireMemberDoc(ctx);
    const actor = docToActor(memberDoc);
    const loanDoc = (await ctx.db.get(args.loanId)) as ConvexLoanDoc | null;
    if (!loanDoc) throw new ConvexError({ code: "NOT_FOUND", message: "Loan not found." });

    const now = new Date();
    const loan = docToLoan(loanDoc);
    const eventId = nextId("evt");

    let outcome;
    if (args.action === "approve") {
      const toolDoc = (await ctx.db.get(loan.toolId as any)) as ConvexToolDoc | null;
      if (!toolDoc) throw new ConvexError({ code: "NOT_FOUND", message: "Tool not found." });
      const siblings = (await ctx.db
        .query("loans")
        .withIndex("by_tool", (q: any) => q.eq("toolId", loan.toolId))
        .collect()) as ConvexLoanDoc[];
      outcome = domainApproveLoan({
        loan,
        tool: docToTool(toolDoc),
        actor,
        existingToolLoans: siblings.map(docToLoan),
        eventId,
        now,
      });
    } else if (args.action === "decline") {
      outcome = domainDeclineLoan({ loan, actor, eventId, now, reason: args.reason });
    } else if (args.action === "cancel") {
      outcome = domainCancelLoan({ loan, actor, eventId, now });
    } else if (args.action === "pickup") {
      outcome = domainConfirmPickup({ loan, actor, eventId, now });
    } else {
      outcome = domainConfirmReturn({ loan, actor, eventId, now });
    }

    if (!outcome.ok) {
      if (outcome.error.code === "FORBIDDEN") {
        await recordAudit(ctx.db, {
          actorId: actor.memberId,
          action: `loan.${args.action}`,
          resourceType: "loan",
          resourceId: args.loanId,
          outcome: "denied",
        });
      }
      throwDomainError(outcome.error);
    }

    await ctx.db.patch(args.loanId, loanToDocFields(outcome.value.loan));
    await recordAudit(ctx.db, {
      actorId: actor.memberId,
      action: `loan.${args.action}`,
      resourceType: "loan",
      resourceId: args.loanId,
      outcome: "success",
    });
    await scheduleEvents(ctx, outcome.value.events);
    return { status: outcome.value.loan.status };
  },
});

export const submitReview = mutationGeneric({
  args: {
    loanId: v.id("loans"),
    rating: v.number(),
    comment: v.string(),
  },
  handler: async (ctx, args) => {
    const memberDoc = await requireMemberDoc(ctx);
    const actor = docToActor(memberDoc);
    const loanDoc = (await ctx.db.get(args.loanId)) as ConvexLoanDoc | null;
    if (!loanDoc) throw new ConvexError({ code: "NOT_FOUND", message: "Loan not found." });

    const existingReviews = (await ctx.db
      .query("reviews")
      .withIndex("by_loan", (q: any) => q.eq("loanId", args.loanId))
      .collect()) as ConvexReviewDoc[];

    const now = new Date();
    const created = domainCreateReview({
      reviewId: "pending",
      eventId: nextId("evt"),
      loan: docToLoan(loanDoc),
      actor,
      existingLoanReviews: existingReviews.map(docToReview),
      rating: args.rating,
      comment: args.comment,
      now,
    });
    if (!created.ok) throwDomainError(created.error);

    const reviewId = await ctx.db.insert("reviews", {
      loanId: created.value.review.loanId,
      toolId: created.value.review.toolId,
      reviewerId: created.value.review.reviewerId,
      revieweeId: created.value.review.revieweeId,
      rating: created.value.review.rating,
      comment: created.value.review.comment,
      createdAt: created.value.review.createdAt,
    });

    await recordAudit(ctx.db, {
      actorId: actor.memberId,
      action: "review.submit",
      resourceType: "review",
      resourceId: reviewId,
      outcome: "success",
    });
    await scheduleEvents(
      ctx,
      created.value.events.map((e) => ({ ...e, payload: { ...e.payload, reviewId } })),
    );
    return { reviewId };
  },
});

async function runOverdueSweep(
  ctx: GenericMutationCtx<any>,
  cooldownHours = 24,
  auditActorId = "system:n8n",
) {
  const now = new Date();
  const activeDocs = (await ctx.db
    .query("loans")
    .withIndex("by_status", (q: any) => q.eq("status", "active"))
    .collect()) as ConvexLoanDoc[];

  const remindedLoanIds: string[] = [];
  let skippedCooldown = 0;

  for (const doc of activeDocs) {
    const loan = docToLoan(doc);
    if (loan.status !== "active") continue;
    if (now.getTime() <= Date.parse(loan.window.dueDate)) continue;

    if (!isReminderEligible(loan, now, cooldownHours)) {
      skippedCooldown += 1;
      continue;
    }

    const toolDoc = (await ctx.db.get(loan.toolId as any)) as ConvexToolDoc | null;
    const outcome = markReminderSent({
      loan,
      eventId: nextId("evt"),
      toolTitle: toolDoc?.title ?? loan.toolId,
      now,
    });

    await ctx.db.patch(doc._id as any, { lastReminderSentAt: outcome.loan.lastReminderSentAt });
    await scheduleEvents(ctx, outcome.events);
    remindedLoanIds.push(loan.id);
  }

  await recordAudit(ctx.db, {
    actorId: auditActorId,
    action: "loan.overdue_sweep",
    resourceType: "workflow",
    resourceId: `sweep_${now.toISOString()}`,
    outcome: "success",
    metadata: {
      evaluatedCount: activeDocs.length,
      remindersSent: remindedLoanIds.length,
      skippedCooldown,
    },
  });

  return {
    evaluatedCount: activeDocs.length,
    remindersSent: remindedLoanIds.length,
    skippedCooldown,
    remindedLoanIds,
  };
}

export const sweepOverdueLoansInternal = internalMutationGeneric({
  args: { cooldownHours: v.optional(v.number()) },
  handler: async (ctx, args) => runOverdueSweep(ctx, args.cooldownHours ?? 24, "system:n8n"),
});

export const triggerOverdueSweep = mutationGeneric({
  args: {},
  handler: async (ctx) => {
    const memberDoc = await requireMemberDoc(ctx);
    const actor = docToActor(memberDoc);
    const authz = assertAdminOrDemoAuthorized(actor, process.env.ALLOW_DEMO_CONTROLS === "true");
    if (!authz.ok) {
      await recordAudit(ctx.db, {
        actorId: actor.memberId,
        action: "loan.overdue_sweep",
        resourceType: "workflow",
        resourceId: "manual_trigger",
        outcome: "denied",
      });
      throwDomainError(authz.error);
    }
    return runOverdueSweep(ctx, 24, actor.memberId);
  },
});

export const recordWebhookDelivery = internalMutationGeneric({
  args: {
    eventId: v.string(),
    idempotencyKey: v.string(),
    type: v.string(),
    occurredAt: v.string(),
    payloadJson: v.string(),
    targetUrl: v.optional(v.string()),
    delivered: v.boolean(),
    statusCode: v.optional(v.number()),
    error: v.optional(v.string()),
    signaturePreview: v.string(),
    timestamp: v.string(),
  },
  handler: async (ctx, args) => {
    await ctx.db.insert("webhookDeliveries", args);
  },
});
