import { domainError, type DomainError } from "./errors";
import {
  assertNeighborhoodBorrowAllowed,
  type NeighborhoodAccessPolicy,
} from "./policies";
import { err, ok, type Result } from "./result";
import type {
  ActiveLoan,
  Actor,
  ApprovedLoan,
  CancelledLoan,
  DeclinedLoan,
  DomainEvent,
  Loan,
  LoanId,
  RequestedLoan,
  ReturnedLoan,
  Tool,
} from "./types";
import { windowsOverlap, type BorrowWindow } from "./value-objects";

export interface TransitionOutcome<L extends Loan> {
  readonly loan: L;
  readonly events: readonly DomainEvent[];
}

export function requestLoan(params: {
  readonly loanId: LoanId;
  readonly eventId: string;
  readonly actor: Actor;
  readonly tool: Tool;
  readonly window: BorrowWindow;
  readonly note?: string;
  readonly now: Date;
  readonly policy: NeighborhoodAccessPolicy;
}): Result<TransitionOutcome<RequestedLoan>, DomainError> {
  const { loanId, eventId, actor, tool, window, note, now, policy } = params;

  if (tool.status !== "available") {
    return err(domainError("TOOL_UNAVAILABLE", "Archived tools cannot be borrowed."));
  }
  if (tool.ownerId === actor.memberId) {
    return err(domainError("SELF_BORROW_FORBIDDEN", "You cannot borrow your own tool."));
  }

  const hoodCheck = assertNeighborhoodBorrowAllowed(actor, tool, policy);
  if (!hoodCheck.ok) return hoodCheck;

  const trimmedNote = note?.trim();
  if (trimmedNote && trimmedNote.length > 500) {
    return err(domainError("VALIDATION_ERROR", "Borrow request note cannot exceed 500 characters."));
  }

  const occurredAt = now.toISOString();
  const loan: RequestedLoan = {
    id: loanId,
    toolId: tool.id,
    lenderId: tool.ownerId,
    borrowerId: actor.memberId,
    window,
    note: trimmedNote || undefined,
    status: "requested",
    createdAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.requested:${loan.id}`,
    type: "loan.requested",
    occurredAt,
    payload: {
      loanId: loan.id,
      toolId: tool.id,
      toolTitle: tool.title,
      lenderId: loan.lenderId,
      borrowerId: loan.borrowerId,
      startDate: loan.window.startDate,
      dueDate: loan.window.dueDate,
      neighborhood: tool.neighborhood.label,
      note: loan.note ?? null,
    },
  };

  return ok({ loan, events: [event] });
}

export function approveLoan(params: {
  readonly loan: Loan;
  readonly tool: Tool;
  readonly actor: Actor;
  readonly existingToolLoans: readonly Loan[];
  readonly eventId: string;
  readonly now: Date;
}): Result<TransitionOutcome<ApprovedLoan>, DomainError> {
  const { loan, tool, actor, existingToolLoans, eventId, now } = params;

  if (loan.status !== "requested") {
    return err(
      domainError(
        "INVALID_STATE_TRANSITION",
        `Cannot approve a loan in '${loan.status}' state.`,
      ),
    );
  }
  if (actor.memberId !== loan.lenderId) {
    return err(domainError("FORBIDDEN", "Only the tool owner can approve a borrow request."));
  }
  if (tool.status !== "available") {
    return err(domainError("TOOL_UNAVAILABLE", "Cannot approve a request for an archived tool."));
  }

  const conflict = existingToolLoans.find(
    (other) =>
      other.id !== loan.id &&
      (other.status === "approved" || other.status === "active") &&
      windowsOverlap(other.window, loan.window),
  );
  if (conflict) {
    return err(
      domainError(
        "LOAN_DATE_CONFLICT",
        "Tool already has an approved or active loan during the requested window.",
        { conflictingLoanId: conflict.id },
      ),
    );
  }

  const occurredAt = now.toISOString();
  const approved: ApprovedLoan = {
    ...loan,
    status: "approved",
    decidedAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.approved:${approved.id}`,
    type: "loan.approved",
    occurredAt,
    payload: {
      loanId: approved.id,
      toolId: approved.toolId,
      toolTitle: tool.title,
      lenderId: approved.lenderId,
      borrowerId: approved.borrowerId,
      startDate: approved.window.startDate,
      dueDate: approved.window.dueDate,
    },
  };

  return ok({ loan: approved, events: [event] });
}

export function declineLoan(params: {
  readonly loan: Loan;
  readonly actor: Actor;
  readonly eventId: string;
  readonly now: Date;
  readonly reason?: string;
}): Result<TransitionOutcome<DeclinedLoan>, DomainError> {
  const { loan, actor, eventId, now, reason } = params;

  if (loan.status !== "requested") {
    return err(
      domainError(
        "INVALID_STATE_TRANSITION",
        `Cannot decline a loan in '${loan.status}' state.`,
      ),
    );
  }
  if (actor.memberId !== loan.lenderId) {
    return err(domainError("FORBIDDEN", "Only the tool owner can decline a borrow request."));
  }

  const occurredAt = now.toISOString();
  const declined: DeclinedLoan = {
    ...loan,
    status: "declined",
    decidedAt: occurredAt,
    declineReason: reason?.trim() || undefined,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.declined:${declined.id}`,
    type: "loan.declined",
    occurredAt,
    payload: {
      loanId: declined.id,
      toolId: declined.toolId,
      lenderId: declined.lenderId,
      borrowerId: declined.borrowerId,
      reason: declined.declineReason ?? null,
    },
  };

  return ok({ loan: declined, events: [event] });
}

export function cancelLoan(params: {
  readonly loan: Loan;
  readonly actor: Actor;
  readonly eventId: string;
  readonly now: Date;
}): Result<TransitionOutcome<CancelledLoan>, DomainError> {
  const { loan, actor, eventId, now } = params;

  if (loan.status !== "requested" && loan.status !== "approved") {
    return err(
      domainError(
        "INVALID_STATE_TRANSITION",
        `Cannot cancel a loan in '${loan.status}' state.`,
      ),
    );
  }

  if (loan.status === "requested" && actor.memberId !== loan.borrowerId) {
    return err(
      domainError("FORBIDDEN", "Only the borrower can cancel a pending request (lenders should decline)."),
    );
  }
  if (
    loan.status === "approved" &&
    actor.memberId !== loan.borrowerId &&
    actor.memberId !== loan.lenderId
  ) {
    return err(domainError("FORBIDDEN", "Only the lender or borrower can cancel an approved reservation."));
  }

  const occurredAt = now.toISOString();
  const cancelled: CancelledLoan = {
    id: loan.id,
    toolId: loan.toolId,
    lenderId: loan.lenderId,
    borrowerId: loan.borrowerId,
    window: loan.window,
    note: loan.note,
    createdAt: loan.createdAt,
    decidedAt: loan.status === "approved" ? loan.decidedAt : undefined,
    status: "cancelled",
    cancelledAt: occurredAt,
    cancelledBy: actor.memberId,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.cancelled:${cancelled.id}`,
    type: "loan.cancelled",
    occurredAt,
    payload: {
      loanId: cancelled.id,
      toolId: cancelled.toolId,
      lenderId: cancelled.lenderId,
      borrowerId: cancelled.borrowerId,
      cancelledBy: actor.memberId,
    },
  };

  return ok({ loan: cancelled, events: [event] });
}

export function confirmPickup(params: {
  readonly loan: Loan;
  readonly actor: Actor;
  readonly eventId: string;
  readonly now: Date;
}): Result<TransitionOutcome<ActiveLoan>, DomainError> {
  const { loan, actor, eventId, now } = params;

  if (loan.status !== "approved") {
    return err(
      domainError(
        "INVALID_STATE_TRANSITION",
        `Cannot confirm pickup for a loan in '${loan.status}' state.`,
      ),
    );
  }
  if (actor.memberId !== loan.lenderId && actor.memberId !== loan.borrowerId) {
    return err(domainError("FORBIDDEN", "Only the lender or borrower can confirm tool handoff."));
  }

  const occurredAt = now.toISOString();
  const active: ActiveLoan = {
    ...loan,
    status: "active",
    pickedUpAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.picked_up:${active.id}`,
    type: "loan.picked_up",
    occurredAt,
    payload: {
      loanId: active.id,
      toolId: active.toolId,
      lenderId: active.lenderId,
      borrowerId: active.borrowerId,
      dueDate: active.window.dueDate,
      confirmedBy: actor.memberId,
    },
  };

  return ok({ loan: active, events: [event] });
}

export function confirmReturn(params: {
  readonly loan: Loan;
  readonly actor: Actor;
  readonly eventId: string;
  readonly now: Date;
}): Result<TransitionOutcome<ReturnedLoan>, DomainError> {
  const { loan, actor, eventId, now } = params;

  if (loan.status !== "active") {
    return err(
      domainError(
        "INVALID_STATE_TRANSITION",
        `Cannot confirm return for a loan in '${loan.status}' state.`,
      ),
    );
  }
  if (actor.memberId !== loan.lenderId) {
    return err(domainError("FORBIDDEN", "Only the tool owner can confirm physical return."));
  }

  const occurredAt = now.toISOString();
  const returned: ReturnedLoan = {
    ...loan,
    status: "returned",
    returnedAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: `loan.returned:${returned.id}`,
    type: "loan.returned",
    occurredAt,
    payload: {
      loanId: returned.id,
      toolId: returned.toolId,
      lenderId: returned.lenderId,
      borrowerId: returned.borrowerId,
      returnedAt: occurredAt,
    },
  };

  return ok({ loan: returned, events: [event] });
}

export function isLoanOverdue(loan: Loan, now: Date): boolean {
  if (loan.status !== "active") return false;
  return now.getTime() > Date.parse(loan.window.dueDate);
}

export function isReminderEligible(
  loan: Loan,
  now: Date,
  cooldownHours = 24,
): loan is ActiveLoan {
  if (!isLoanOverdue(loan, now) || loan.status !== "active") return false;
  if (!loan.lastReminderSentAt) return true;
  const elapsedMs = now.getTime() - Date.parse(loan.lastReminderSentAt);
  return elapsedMs >= cooldownHours * 60 * 60 * 1000;
}

export function buildOverdueIdempotencyKey(loanId: LoanId, now: Date): string {
  const day = now.toISOString().slice(0, 10);
  return `overdue:${loanId}:${day}`;
}

export function markReminderSent(params: {
  readonly loan: ActiveLoan;
  readonly eventId: string;
  readonly toolTitle: string;
  readonly now: Date;
}): TransitionOutcome<ActiveLoan> {
  const { loan, eventId, toolTitle, now } = params;
  const occurredAt = now.toISOString();
  const updated: ActiveLoan = {
    ...loan,
    lastReminderSentAt: occurredAt,
  };

  const event: DomainEvent = {
    eventId,
    idempotencyKey: buildOverdueIdempotencyKey(loan.id, now),
    type: "loan.overdue_reminder",
    occurredAt,
    payload: {
      loanId: loan.id,
      toolId: loan.toolId,
      toolTitle,
      lenderId: loan.lenderId,
      borrowerId: loan.borrowerId,
      dueDate: loan.window.dueDate,
    },
  };

  return { loan: updated, events: [event] };
}
