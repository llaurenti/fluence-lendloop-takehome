import { describe, expect, it } from "vitest";
import { createReview } from "@/domain/review-rules";
import { createBorrowWindow, createNeighborhood } from "@/domain/value-objects";
import type { Actor, Loan, Review } from "@/domain/types";

const NOW = new Date("2026-12-02T10:00:00.000Z");

function must<T>(res: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!res.ok) throw new Error(`Unexpected error: ${JSON.stringify(res.error)}`);
  return res.value;
}

const maple = must(createNeighborhood("Maple Heights"));
const lender: Actor = { memberId: "mem_alice", role: "member", neighborhood: maple };
const borrower: Actor = { memberId: "mem_bob", role: "member", neighborhood: maple };
const stranger: Actor = { memberId: "mem_carol", role: "member", neighborhood: maple };
const window = must(
  createBorrowWindow("2026-12-03T10:00:00.000Z", "2026-12-05T10:00:00.000Z", NOW),
);

const activeLoan: Loan = {
  id: "loan_1",
  toolId: "tool_1",
  lenderId: lender.memberId,
  borrowerId: borrower.memberId,
  window,
  status: "active",
  createdAt: "2026-12-02T10:00:00.000Z",
  decidedAt: "2026-12-02T11:00:00.000Z",
  pickedUpAt: "2026-12-03T10:00:00.000Z",
};

const returnedLoan: Loan = {
  ...activeLoan,
  status: "returned",
  returnedAt: "2026-12-05T09:00:00.000Z",
};

describe("Reviews — Community Trust Invariants", () => {
  it("blocks reviews on loans that have not been returned", () => {
    const res = createReview({
      reviewId: "rev_1",
      eventId: "evt_1",
      loan: activeLoan,
      actor: borrower,
      existingLoanReviews: [],
      rating: 5,
      comment: "Great drill!",
      now: NOW,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("REVIEW_NOT_ALLOWED");
  });

  it("blocks unrelated third parties from reviewing a loan", () => {
    const res = createReview({
      reviewId: "rev_1",
      eventId: "evt_1",
      loan: returnedLoan,
      actor: stranger,
      existingLoanReviews: [],
      rating: 5,
      comment: "Wasn't involved",
      now: NOW,
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("FORBIDDEN");
  });

  it("allows both lender and borrower to review the counterparty once, and blocks duplicate reviews", () => {
    const borrowerRev = must(
      createReview({
        reviewId: "rev_1",
        eventId: "evt_1",
        loan: returnedLoan,
        actor: borrower,
        existingLoanReviews: [],
        rating: 5,
        comment: "Tool was charged and clean.",
        now: NOW,
      }),
    );
    expect(borrowerRev.review.reviewerId).toBe(borrower.memberId);
    expect(borrowerRev.review.revieweeId).toBe(lender.memberId);
    expect(borrowerRev.events[0]?.type).toBe("review.submitted");

    // Duplicate by borrower fails
    const dup = createReview({
      reviewId: "rev_2",
      eventId: "evt_2",
      loan: returnedLoan,
      actor: borrower,
      existingLoanReviews: [borrowerRev.review],
      rating: 4,
      comment: "Second attempt",
      now: NOW,
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.error.code).toBe("DUPLICATE_REVIEW");

    // Lender can still review borrower
    const lenderRev = must(
      createReview({
        reviewId: "rev_3",
        eventId: "evt_3",
        loan: returnedLoan,
        actor: lender,
        existingLoanReviews: [borrowerRev.review] as readonly Review[],
        rating: 5,
        comment: "Returned on time in great shape.",
        now: NOW,
      }),
    );
    expect(lenderRev.review.reviewerId).toBe(lender.memberId);
    expect(lenderRev.review.revieweeId).toBe(borrower.memberId);
  });
});
