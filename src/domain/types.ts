import type { BorrowWindow, Neighborhood, RatingScore } from "./value-objects";

export type MemberId = string;
export type ToolId = string;
export type LoanId = string;
export type ReviewId = string;

export type MemberRole = "member" | "admin";

export interface Actor {
  readonly memberId: MemberId;
  readonly role: MemberRole;
  readonly neighborhood: Neighborhood;
}

export interface Member {
  readonly id: MemberId;
  readonly displayName: string;
  readonly email: string;
  readonly neighborhood: Neighborhood;
  readonly role: MemberRole;
}

export type ToolCategory =
  | "power_tools"
  | "hand_tools"
  | "garden"
  | "automotive"
  | "kitchen"
  | "other";

export type ToolCondition = "excellent" | "good" | "fair";
export type ToolStatus = "available" | "archived";

export interface Tool {
  readonly id: ToolId;
  readonly ownerId: MemberId;
  readonly title: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly condition: ToolCondition;
  readonly neighborhood: Neighborhood;
  readonly status: ToolStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/**
 * Discriminated Union for Loan states — invalid timestamp/status combinations
 * are unrepresentable at compile time.
 */
interface LoanBase {
  readonly id: LoanId;
  readonly toolId: ToolId;
  readonly lenderId: MemberId;
  readonly borrowerId: MemberId;
  readonly window: BorrowWindow;
  readonly note?: string;
  readonly createdAt: string;
}

export interface RequestedLoan extends LoanBase {
  readonly status: "requested";
}

export interface ApprovedLoan extends LoanBase {
  readonly status: "approved";
  readonly decidedAt: string;
}

export interface ActiveLoan extends LoanBase {
  readonly status: "active";
  readonly decidedAt: string;
  readonly pickedUpAt: string;
  readonly lastReminderSentAt?: string;
}

export interface ReturnedLoan extends LoanBase {
  readonly status: "returned";
  readonly decidedAt: string;
  readonly pickedUpAt: string;
  readonly returnedAt: string;
  readonly lastReminderSentAt?: string;
}

export interface DeclinedLoan extends LoanBase {
  readonly status: "declined";
  readonly decidedAt: string;
  readonly declineReason?: string;
}

export interface CancelledLoan extends LoanBase {
  readonly status: "cancelled";
  readonly cancelledAt: string;
  readonly cancelledBy: MemberId;
  readonly decidedAt?: string;
}

export type Loan =
  | RequestedLoan
  | ApprovedLoan
  | ActiveLoan
  | ReturnedLoan
  | DeclinedLoan
  | CancelledLoan;

export type LoanStatus = Loan["status"];

export interface Review {
  readonly id: ReviewId;
  readonly loanId: LoanId;
  readonly toolId: ToolId;
  readonly reviewerId: MemberId;
  readonly revieweeId: MemberId;
  readonly rating: RatingScore;
  readonly comment: string;
  readonly createdAt: string;
}

export type DomainEventType =
  | "loan.requested"
  | "loan.approved"
  | "loan.declined"
  | "loan.cancelled"
  | "loan.picked_up"
  | "loan.returned"
  | "loan.overdue_reminder"
  | "review.submitted";

export interface DomainEvent {
  readonly eventId: string;
  readonly idempotencyKey: string;
  readonly type: DomainEventType;
  readonly occurredAt: string;
  readonly payload: Record<string, unknown>;
}
