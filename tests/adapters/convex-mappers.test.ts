import { describe, expect, it } from "vitest";
import {
  docToLoan,
  docToMember,
  docToReview,
  docToTool,
  formatDomainErrorData,
  loanToDocFields,
  parseClientErrorMessage,
} from "@/adapters/out/convex/mappers";
import { domainError } from "@/domain/errors";
import type { Loan } from "@/domain/types";

describe("Convex Document Mappers — Lossless Discriminated-Union Round Trips", () => {
  const base = {
    id: "loan_1",
    toolId: "tool_1",
    lenderId: "user_alice",
    borrowerId: "user_bob",
    window: {
      startDate: "2026-12-03T10:00:00.000Z",
      dueDate: "2026-12-05T10:00:00.000Z",
    },
    note: "Weekend project",
    createdAt: "2026-12-02T10:00:00.000Z",
  };

  const allLoanStates: readonly Loan[] = [
    { ...base, status: "requested" },
    { ...base, status: "approved", decidedAt: "2026-12-02T11:00:00.000Z" },
    {
      ...base,
      status: "active",
      decidedAt: "2026-12-02T11:00:00.000Z",
      pickedUpAt: "2026-12-03T10:05:00.000Z",
      lastReminderSentAt: "2026-12-06T09:00:00.000Z",
    },
    {
      ...base,
      status: "returned",
      decidedAt: "2026-12-02T11:00:00.000Z",
      pickedUpAt: "2026-12-03T10:05:00.000Z",
      returnedAt: "2026-12-05T09:30:00.000Z",
    },
    {
      ...base,
      status: "declined",
      decidedAt: "2026-12-02T11:00:00.000Z",
      declineReason: "Out for repair",
    },
    {
      ...base,
      status: "cancelled",
      decidedAt: "2026-12-02T11:00:00.000Z",
      cancelledAt: "2026-12-02T12:00:00.000Z",
      cancelledBy: "user_bob",
    },
  ];

  it("round-trips every Loan discriminated-union state without losing state-specific fields", () => {
    for (const loan of allLoanStates) {
      const fields = loanToDocFields(loan);
      const restored = docToLoan({ _id: loan.id, ...fields });
      expect(restored).toEqual(loan);
    }
  });

  it("maps Member, Tool, and Review Convex documents cleanly into domain entities", () => {
    const member = docToMember({
      _id: "doc_m1",
      clerkUserId: "user_alice",
      displayName: "Alice Rivera",
      email: "alice@example.com",
      neighborhoodLabel: "Maple Heights",
      neighborhoodNormalized: "maple heights",
      role: "member",
    });
    expect(member.id).toBe("user_alice");
    expect(member.neighborhood).toEqual({ label: "Maple Heights", normalized: "maple heights" });

    const tool = docToTool({
      _id: "doc_t1",
      ownerId: "user_alice",
      title: "DeWalt Drill",
      description: "20V cordless",
      category: "power_tools",
      condition: "excellent",
      neighborhoodLabel: "Maple Heights",
      neighborhoodNormalized: "maple heights",
      status: "available",
      createdAt: "2026-12-01T00:00:00.000Z",
      updatedAt: "2026-12-01T00:00:00.000Z",
    });
    expect(tool.id).toBe("doc_t1");
    expect(tool.neighborhood.normalized).toBe("maple heights");

    const review = docToReview({
      _id: "doc_r1",
      loanId: "loan_1",
      toolId: "doc_t1",
      reviewerId: "user_bob",
      revieweeId: "user_alice",
      rating: 5,
      comment: "Great!",
      createdAt: "2026-12-05T10:00:00.000Z",
    });
    expect(review.rating).toBe(5);
  });

  it("serializes and parses DomainError payloads cleanly across Convex boundaries", () => {
    const err = domainError("LOAN_DATE_CONFLICT", "Already reserved.");
    const data = formatDomainErrorData(err);
    expect(data).toEqual({ code: "LOAN_DATE_CONFLICT", message: "Already reserved." });
    expect(parseClientErrorMessage({ data })).toBe("[LOAN_DATE_CONFLICT] Already reserved.");
    expect(parseClientErrorMessage(new Error("Network down"))).toBe("Network down");
  });
});
