import type { DomainError } from "../../../domain/errors";
import type {
  Actor,
  Loan,
  LoanStatus,
  Member,
  MemberRole,
  Review,
  Tool,
  ToolCategory,
  ToolCondition,
  ToolStatus,
} from "../../../domain/types";
import type { RatingScore } from "../../../domain/value-objects";

export interface ConvexMemberDoc {
  readonly _id: string;
  readonly clerkUserId: string;
  readonly displayName: string;
  readonly email: string;
  readonly neighborhoodLabel: string;
  readonly neighborhoodNormalized: string;
  readonly role: MemberRole;
}

export interface ConvexToolDoc {
  readonly _id: string;
  readonly ownerId: string;
  readonly title: string;
  readonly description: string;
  readonly category: string;
  readonly condition: ToolCondition;
  readonly neighborhoodLabel: string;
  readonly neighborhoodNormalized: string;
  readonly status: ToolStatus;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface ConvexLoanFields {
  readonly toolId: string;
  readonly lenderId: string;
  readonly borrowerId: string;
  readonly startDate: string;
  readonly dueDate: string;
  readonly status: LoanStatus;
  readonly note?: string;
  readonly createdAt: string;
  readonly decidedAt?: string;
  readonly pickedUpAt?: string;
  readonly returnedAt?: string;
  readonly cancelledAt?: string;
  readonly cancelledBy?: string;
  readonly declineReason?: string;
  readonly lastReminderSentAt?: string;
}

export interface ConvexLoanDoc extends ConvexLoanFields {
  readonly _id: string;
}

export interface ConvexReviewDoc {
  readonly _id: string;
  readonly loanId: string;
  readonly toolId: string;
  readonly reviewerId: string;
  readonly revieweeId: string;
  readonly rating: number;
  readonly comment: string;
  readonly createdAt: string;
}

export function docToMember(doc: ConvexMemberDoc): Member {
  return {
    id: doc.clerkUserId,
    displayName: doc.displayName,
    email: doc.email,
    neighborhood: {
      label: doc.neighborhoodLabel,
      normalized: doc.neighborhoodNormalized,
    },
    role: doc.role,
  };
}

export function docToActor(doc: ConvexMemberDoc): Actor {
  return {
    memberId: doc.clerkUserId,
    role: doc.role,
    neighborhood: {
      label: doc.neighborhoodLabel,
      normalized: doc.neighborhoodNormalized,
    },
  };
}

export function docToTool(doc: ConvexToolDoc): Tool {
  return {
    id: doc._id,
    ownerId: doc.ownerId,
    title: doc.title,
    description: doc.description,
    category: doc.category as ToolCategory,
    condition: doc.condition,
    neighborhood: {
      label: doc.neighborhoodLabel,
      normalized: doc.neighborhoodNormalized,
    },
    status: doc.status,
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}

export function loanToDocFields(loan: Loan): ConvexLoanFields {
  const base: ConvexLoanFields = {
    toolId: loan.toolId,
    lenderId: loan.lenderId,
    borrowerId: loan.borrowerId,
    startDate: loan.window.startDate,
    dueDate: loan.window.dueDate,
    status: loan.status,
    ...(loan.note !== undefined ? { note: loan.note } : {}),
    createdAt: loan.createdAt,
  };

  switch (loan.status) {
    case "requested":
      return base;
    case "approved":
      return { ...base, decidedAt: loan.decidedAt };
    case "active":
      return {
        ...base,
        decidedAt: loan.decidedAt,
        pickedUpAt: loan.pickedUpAt,
        ...(loan.lastReminderSentAt !== undefined
          ? { lastReminderSentAt: loan.lastReminderSentAt }
          : {}),
      };
    case "returned":
      return {
        ...base,
        decidedAt: loan.decidedAt,
        pickedUpAt: loan.pickedUpAt,
        returnedAt: loan.returnedAt,
        ...(loan.lastReminderSentAt !== undefined
          ? { lastReminderSentAt: loan.lastReminderSentAt }
          : {}),
      };
    case "declined":
      return {
        ...base,
        decidedAt: loan.decidedAt,
        ...(loan.declineReason !== undefined ? { declineReason: loan.declineReason } : {}),
      };
    case "cancelled":
      return {
        ...base,
        ...(loan.decidedAt !== undefined ? { decidedAt: loan.decidedAt } : {}),
        cancelledAt: loan.cancelledAt,
        cancelledBy: loan.cancelledBy,
      };
  }
}

export function docToLoan(doc: ConvexLoanDoc): Loan {
  const base = {
    id: doc._id,
    toolId: doc.toolId,
    lenderId: doc.lenderId,
    borrowerId: doc.borrowerId,
    window: { startDate: doc.startDate, dueDate: doc.dueDate },
    ...(doc.note !== undefined ? { note: doc.note } : {}),
    createdAt: doc.createdAt,
  };

  switch (doc.status) {
    case "requested":
      return { ...base, status: "requested" };
    case "approved":
      return { ...base, status: "approved", decidedAt: doc.decidedAt ?? doc.createdAt };
    case "active":
      return {
        ...base,
        status: "active",
        decidedAt: doc.decidedAt ?? doc.createdAt,
        pickedUpAt: doc.pickedUpAt ?? doc.createdAt,
        ...(doc.lastReminderSentAt !== undefined
          ? { lastReminderSentAt: doc.lastReminderSentAt }
          : {}),
      };
    case "returned":
      return {
        ...base,
        status: "returned",
        decidedAt: doc.decidedAt ?? doc.createdAt,
        pickedUpAt: doc.pickedUpAt ?? doc.createdAt,
        returnedAt: doc.returnedAt ?? doc.createdAt,
        ...(doc.lastReminderSentAt !== undefined
          ? { lastReminderSentAt: doc.lastReminderSentAt }
          : {}),
      };
    case "declined":
      return {
        ...base,
        status: "declined",
        decidedAt: doc.decidedAt ?? doc.createdAt,
        ...(doc.declineReason !== undefined ? { declineReason: doc.declineReason } : {}),
      };
    case "cancelled":
      return {
        ...base,
        status: "cancelled",
        ...(doc.decidedAt !== undefined ? { decidedAt: doc.decidedAt } : {}),
        cancelledAt: doc.cancelledAt ?? doc.createdAt,
        cancelledBy: doc.cancelledBy ?? doc.borrowerId,
      };
  }
}

export function docToReview(doc: ConvexReviewDoc): Review {
  return {
    id: doc._id,
    loanId: doc.loanId,
    toolId: doc.toolId,
    reviewerId: doc.reviewerId,
    revieweeId: doc.revieweeId,
    rating: doc.rating as RatingScore,
    comment: doc.comment,
    createdAt: doc.createdAt,
  };
}

export function formatDomainErrorData(error: DomainError): { code: string; message: string } {
  return { code: error.code, message: error.message };
}

export function parseClientErrorMessage(err: unknown): string {
  if (err && typeof err === "object" && "data" in err) {
    const data = (err as { data?: unknown }).data;
    if (
      data &&
      typeof data === "object" &&
      "code" in data &&
      "message" in data &&
      typeof (data as { code: unknown }).code === "string" &&
      typeof (data as { message: unknown }).message === "string"
    ) {
      return `[${(data as { code: string }).code}] ${(data as { message: string }).message}`;
    }
  }
  if (err instanceof Error) return err.message;
  return "Request failed.";
}
