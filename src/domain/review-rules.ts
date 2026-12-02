import { domainError, type DomainError } from "./errors";
import { err, ok, type Result } from "./result";
import type { Actor, DomainEvent, Loan, Review, ReviewId } from "./types";
import { createRatingScore } from "./value-objects";

export interface CreateReviewOutcome {
  readonly review: Review;
  readonly events: readonly DomainEvent[];
}

export function createReview(params: {
  readonly reviewId: ReviewId;
  readonly eventId: string;
  readonly loan: Loan;
  readonly actor: Actor;
  readonly existingLoanReviews: readonly Review[];
  readonly rating: number;
  readonly comment: string;
  readonly now: Date;
}): Result<CreateReviewOutcome, DomainError> {
  const { reviewId, eventId, loan, actor, existingLoanReviews, rating, comment, now } = params;

  if (loan.status !== "returned") {
    return err(
      domainError("REVIEW_NOT_ALLOWED", "Reviews can only be submitted after a loan is returned."),
    );
  }

  const isLender = actor.memberId === loan.lenderId;
  const isBorrower = actor.memberId === loan.borrowerId;
  if (!isLender && !isBorrower) {
    return err(
      domainError("FORBIDDEN", "Only the lender or borrower of a loan may submit a review."),
    );
  }

  const alreadyReviewed = existingLoanReviews.some((r) => r.reviewerId === actor.memberId);
  if (alreadyReviewed) {
    return err(
      domainError("DUPLICATE_REVIEW", "You have already submitted a review for this loan."),
    );
  }

  const scoreResult = createRatingScore(rating);
  if (!scoreResult.ok) return scoreResult;

  const trimmedComment = comment.trim();
  if (trimmedComment.length > 500) {
    return err(domainError("VALIDATION_ERROR", "Review comment cannot exceed 500 characters."));
  }

  const revieweeId = isLender ? loan.borrowerId : loan.lenderId;
  const occurredAt = now.toISOString();

  const review: Review = {
    id: reviewId,
    loanId: loan.id,
    toolId: loan.toolId,
    reviewerId: actor.memberId,
    revieweeId,
    rating: scoreResult.value,
    comment: trimmedComment,
    createdAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `review.submitted:${loan.id}:${actor.memberId}`,
    type: "review.submitted",
    occurredAt,
    payload: {
      reviewId: review.id,
      loanId: review.loanId,
      toolId: review.toolId,
      reviewerId: review.reviewerId,
      revieweeId: review.revieweeId,
      rating: review.rating,
    },
  };

  return ok({ review, events: [event] });
}
