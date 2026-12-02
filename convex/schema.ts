/**
 * Production Convex Schema (Stage 4 Outbound Persistence Adapter).
 * Pairs directly with the pure Functional Tactical DDD core in `src/domain/`
 * inside Convex's ACID/OCC mutations.
 */
import { defineSchema, defineTable } from "convex/server";
import { v } from "convex/values";

export default defineSchema({
  members: defineTable({
    clerkUserId: v.string(),
    displayName: v.string(),
    email: v.string(),
    neighborhoodLabel: v.string(),
    neighborhoodNormalized: v.string(),
    role: v.union(v.literal("member"), v.literal("admin")),
  })
    .index("by_clerk_user", ["clerkUserId"])
    .index("by_neighborhood", ["neighborhoodNormalized"]),

  tools: defineTable({
    ownerId: v.string(),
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
    neighborhoodLabel: v.string(),
    neighborhoodNormalized: v.string(),
    status: v.union(v.literal("available"), v.literal("archived")),
    createdAt: v.string(),
    updatedAt: v.string(),
  })
    .index("by_neighborhood_status", ["neighborhoodNormalized", "status"])
    .index("by_owner", ["ownerId"]),

  loans: defineTable({
    toolId: v.string(),
    lenderId: v.string(),
    borrowerId: v.string(),
    startDate: v.string(),
    dueDate: v.string(),
    status: v.union(
      v.literal("requested"),
      v.literal("approved"),
      v.literal("active"),
      v.literal("returned"),
      v.literal("declined"),
      v.literal("cancelled"),
    ),
    note: v.optional(v.string()),
    createdAt: v.string(),
    decidedAt: v.optional(v.string()),
    pickedUpAt: v.optional(v.string()),
    returnedAt: v.optional(v.string()),
    cancelledAt: v.optional(v.string()),
    cancelledBy: v.optional(v.string()),
    declineReason: v.optional(v.string()),
    lastReminderSentAt: v.optional(v.string()),
  })
    .index("by_tool", ["toolId"])
    .index("by_lender", ["lenderId"])
    .index("by_borrower", ["borrowerId"])
    .index("by_status", ["status"]),

  reviews: defineTable({
    loanId: v.string(),
    toolId: v.string(),
    reviewerId: v.string(),
    revieweeId: v.string(),
    rating: v.number(),
    comment: v.string(),
    createdAt: v.string(),
  })
    .index("by_loan", ["loanId"])
    .index("by_reviewee", ["revieweeId"])
    .index("by_tool", ["toolId"]),

  auditLogs: defineTable({
    timestamp: v.string(),
    actorId: v.string(),
    action: v.string(),
    resourceType: v.string(),
    resourceId: v.string(),
    outcome: v.union(v.literal("success"), v.literal("denied"), v.literal("error")),
    metadataJson: v.optional(v.string()),
  }).index("by_timestamp", ["timestamp"]),

  webhookDeliveries: defineTable({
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
  }).index("by_timestamp", ["timestamp"]),

  appConfig: defineTable({
    key: v.string(),
    neighborhoodPolicy: v.union(v.literal("same_neighborhood"), v.literal("all_with_filter")),
  }).index("by_key", ["key"]),
});
