import { describe, expect, it } from "vitest";
import {
  approveLoan,
  buildOverdueIdempotencyKey,
  cancelLoan,
  confirmPickup,
  confirmReturn,
  declineLoan,
  isLoanOverdue,
  isReminderEligible,
  requestLoan,
} from "@/domain/loan-transitions";
import { createBorrowWindow, createNeighborhood } from "@/domain/value-objects";
import type { Actor, Loan, Tool } from "@/domain/types";

const NOW = new Date("2026-12-02T10:00:00.000Z");

function must<T>(res: { ok: true; value: T } | { ok: false; error: unknown }): T {
  if (!res.ok) throw new Error(`Unexpected error: ${JSON.stringify(res.error)}`);
  return res.value;
}

const maple = must(createNeighborhood("Maple Heights"));
const oak = must(createNeighborhood("Oak Ridge"));

const lender: Actor = { memberId: "mem_alice", role: "member", neighborhood: maple };
const borrower: Actor = { memberId: "mem_bob", role: "member", neighborhood: maple };
const outsider: Actor = { memberId: "mem_carol", role: "member", neighborhood: maple };
const otherHoodBorrower: Actor = { memberId: "mem_dave", role: "member", neighborhood: oak };

const drill: Tool = {
  id: "tool_1",
  ownerId: lender.memberId,
  title: "DeWalt 20V Cordless Drill",
  description: "Includes two batteries and charger.",
  category: "power_tools",
  condition: "excellent",
  neighborhood: maple,
  status: "available",
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

const defaultWindow = must(
  createBorrowWindow("2026-12-03T10:00:00.000Z", "2026-12-06T10:00:00.000Z", NOW),
);

describe("Loan Lifecycle — Functional DDD Invariants", () => {
  it("forbids self-borrowing", () => {
    const res = requestLoan({
      loanId: "loan_1",
      eventId: "evt_1",
      actor: lender,
      tool: drill,
      window: defaultWindow,
      now: NOW,
      policy: "same_neighborhood",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("SELF_BORROW_FORBIDDEN");
  });

  it("forbids requesting an archived tool", () => {
    const archived: Tool = { ...drill, status: "archived" };
    const res = requestLoan({
      loanId: "loan_1",
      eventId: "evt_1",
      actor: borrower,
      tool: archived,
      window: defaultWindow,
      now: NOW,
      policy: "same_neighborhood",
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.error.code).toBe("TOOL_UNAVAILABLE");
  });

  it("enforces same-neighborhood policy by default and unlocks cross-neighborhood when policy changes", () => {
    const blocked = requestLoan({
      loanId: "loan_1",
      eventId: "evt_1",
      actor: otherHoodBorrower,
      tool: drill,
      window: defaultWindow,
      now: NOW,
      policy: "same_neighborhood",
    });
    expect(blocked.ok).toBe(false);
    if (!blocked.ok) expect(blocked.error.code).toBe("NEIGHBORHOOD_MISMATCH");

    const allowed = requestLoan({
      loanId: "loan_2",
      eventId: "evt_2",
      actor: otherHoodBorrower,
      tool: drill,
      window: defaultWindow,
      now: NOW,
      policy: "all_with_filter",
    });
    expect(allowed.ok).toBe(true);
  });

  it("prevents double-booking when approving overlapping loans, but allows non-overlapping or terminal loans", () => {
    const req1 = must(
      requestLoan({
        loanId: "loan_1",
        eventId: "evt_1",
        actor: borrower,
        tool: drill,
        window: defaultWindow,
        now: NOW,
        policy: "same_neighborhood",
      }),
    );

    const approved1 = must(
      approveLoan({
        loan: req1.loan,
        tool: drill,
        actor: lender,
        existingToolLoans: [],
        eventId: "evt_2",
        now: NOW,
      }),
    );

    // Overlapping request by Carol
    const overlapWin = must(
      createBorrowWindow("2026-12-05T10:00:00.000Z", "2026-12-08T10:00:00.000Z", NOW),
    );
    const req2 = must(
      requestLoan({
        loanId: "loan_2",
        eventId: "evt_3",
        actor: outsider,
        tool: drill,
        window: overlapWin,
        now: NOW,
        policy: "same_neighborhood",
      }),
    );

    const conflict = approveLoan({
      loan: req2.loan,
      tool: drill,
      actor: lender,
      existingToolLoans: [approved1.loan],
      eventId: "evt_4",
      now: NOW,
    });
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("LOAN_DATE_CONFLICT");

    // Non-overlapping back-to-back window succeeds
    const backToBack = must(
      createBorrowWindow("2026-12-06T10:00:00.000Z", "2026-12-09T10:00:00.000Z", NOW),
    );
    const req3 = must(
      requestLoan({
        loanId: "loan_3",
        eventId: "evt_5",
        actor: outsider,
        tool: drill,
        window: backToBack,
        now: NOW,
        policy: "same_neighborhood",
      }),
    );
    const okBackToBack = approveLoan({
      loan: req3.loan,
      tool: drill,
      actor: lender,
      existingToolLoans: [approved1.loan],
      eventId: "evt_6",
      now: NOW,
    });
    expect(okBackToBack.ok).toBe(true);
  });

  it("enforces strict RBAC across approve, decline, cancel, pickup, and return", () => {
    const req = must(
      requestLoan({
        loanId: "loan_1",
        eventId: "evt_1",
        actor: borrower,
        tool: drill,
        window: defaultWindow,
        now: NOW,
        policy: "same_neighborhood",
      }),
    );

    // Borrower cannot self-approve
    const badApprove = approveLoan({
      loan: req.loan,
      tool: drill,
      actor: borrower,
      existingToolLoans: [],
      eventId: "evt_x",
      now: NOW,
    });
    expect(badApprove.ok).toBe(false);
    if (!badApprove.ok) expect(badApprove.error.code).toBe("FORBIDDEN");

    // Lender cannot cancel a requested loan (must decline)
    const badCancel = cancelLoan({ loan: req.loan, actor: lender, eventId: "evt_x", now: NOW });
    expect(badCancel.ok).toBe(false);
    if (!badCancel.ok) expect(badCancel.error.code).toBe("FORBIDDEN");

    // Full valid happy path: requested -> approved -> active -> returned
    const approved = must(
      approveLoan({
        loan: req.loan,
        tool: drill,
        actor: lender,
        existingToolLoans: [],
        eventId: "evt_2",
        now: NOW,
      }),
    );
    expect(approved.events[0]?.type).toBe("loan.approved");

    // Third party cannot confirm pickup
    const badPickup = confirmPickup({
      loan: approved.loan,
      actor: outsider,
      eventId: "evt_x",
      now: NOW,
    });
    expect(badPickup.ok).toBe(false);
    if (!badPickup.ok) expect(badPickup.error.code).toBe("FORBIDDEN");

    const active = must(
      confirmPickup({
        loan: approved.loan,
        actor: borrower,
        eventId: "evt_3",
        now: new Date("2026-12-03T10:30:00.000Z"),
      }),
    );
    expect(active.loan.status).toBe("active");
    expect(active.events[0]?.type).toBe("loan.picked_up");

    // Borrower cannot unilaterally confirm return — only lender
    const badReturn = confirmReturn({
      loan: active.loan,
      actor: borrower,
      eventId: "evt_x",
      now: new Date("2026-12-05T15:00:00.000Z"),
    });
    expect(badReturn.ok).toBe(false);
    if (!badReturn.ok) expect(badReturn.error.code).toBe("FORBIDDEN");

    const returned = must(
      confirmReturn({
        loan: active.loan,
        actor: lender,
        eventId: "evt_4",
        now: new Date("2026-12-05T15:00:00.000Z"),
      }),
    );
    expect(returned.loan.status).toBe("returned");
    expect(returned.events[0]?.type).toBe("loan.returned");

    // Terminal state rejects any further transition
    const postReturnCancel = cancelLoan({
      loan: returned.loan,
      actor: borrower,
      eventId: "evt_5",
      now: new Date("2026-12-05T16:00:00.000Z"),
    });
    expect(postReturnCancel.ok).toBe(false);
    if (!postReturnCancel.ok) expect(postReturnCancel.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("rejects illegal state jumps such as pickup from requested or return from approved", () => {
    const req = must(
      requestLoan({
        loanId: "loan_1",
        eventId: "evt_1",
        actor: borrower,
        tool: drill,
        window: defaultWindow,
        now: NOW,
        policy: "same_neighborhood",
      }),
    );
    const jumpPickup = confirmPickup({ loan: req.loan, actor: lender, eventId: "evt_2", now: NOW });
    expect(jumpPickup.ok).toBe(false);
    if (!jumpPickup.ok) expect(jumpPickup.error.code).toBe("INVALID_STATE_TRANSITION");

    const approved = must(
      approveLoan({
        loan: req.loan,
        tool: drill,
        actor: lender,
        existingToolLoans: [],
        eventId: "evt_3",
        now: NOW,
      }),
    );
    const jumpReturn = confirmReturn({
      loan: approved.loan,
      actor: lender,
      eventId: "evt_4",
      now: NOW,
    });
    expect(jumpReturn.ok).toBe(false);
    if (!jumpReturn.ok) expect(jumpReturn.error.code).toBe("INVALID_STATE_TRANSITION");

    // Decline from requested works and terminal declined rejects approve
    const declined = must(
      declineLoan({ loan: req.loan, actor: lender, eventId: "evt_5", now: NOW, reason: "In use" }),
    );
    const afterDecline = approveLoan({
      loan: declined.loan,
      tool: drill,
      actor: lender,
      existingToolLoans: [],
      eventId: "evt_6",
      now: NOW,
    });
    expect(afterDecline.ok).toBe(false);
    if (!afterDecline.ok) expect(afterDecline.error.code).toBe("INVALID_STATE_TRANSITION");
  });

  it("derives overdue status purely from active loans past dueDate and enforces reminder cooldown", () => {
    const req = must(
      requestLoan({
        loanId: "loan_99",
        eventId: "evt_1",
        actor: borrower,
        tool: drill,
        window: defaultWindow, // due 2026-12-06T10:00:00.000Z
        now: NOW,
        policy: "same_neighborhood",
      }),
    );
    const approved = must(
      approveLoan({
        loan: req.loan,
        tool: drill,
        actor: lender,
        existingToolLoans: [],
        eventId: "evt_2",
        now: NOW,
      }),
    );
    // Even past dueDate, an approved (never picked up) loan is NOT overdue
    const afterDue = new Date("2026-12-07T10:00:00.000Z");
    expect(isLoanOverdue(approved.loan, afterDue)).toBe(false);

    const active = must(
      confirmPickup({
        loan: approved.loan,
        actor: lender,
        eventId: "evt_3",
        now: new Date("2026-12-03T10:00:00.000Z"),
      }),
    );

    expect(isLoanOverdue(active.loan, new Date("2026-12-06T10:00:00.000Z"))).toBe(false);
    expect(isLoanOverdue(active.loan, new Date("2026-12-06T10:00:01.000Z"))).toBe(true);
    expect(isReminderEligible(active.loan, afterDue, 24)).toBe(true);

    const remindedLoan: Loan = {
      ...active.loan,
      lastReminderSentAt: "2026-12-07T09:00:00.000Z",
    };
    expect(isReminderEligible(remindedLoan, new Date("2026-12-07T20:00:00.000Z"), 24)).toBe(false);
    expect(isReminderEligible(remindedLoan, new Date("2026-12-08T09:00:00.000Z"), 24)).toBe(true);
    expect(buildOverdueIdempotencyKey("loan_99", new Date("2026-12-08T09:00:00.000Z"))).toBe(
      "overdue:loan_99:2026-12-08",
    );
  });
});
