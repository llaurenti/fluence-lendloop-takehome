import type { DomainError } from "../domain/errors";
import type { Result } from "../domain/result";
import type {
  Actor,
  Loan,
  LoanId,
  MemberId,
  Review,
  Tool,
  ToolCategory,
  ToolCondition,
  ToolId,
} from "../domain/types";

export interface ListToolInput {
  readonly title: string;
  readonly description: string;
  readonly category: ToolCategory;
  readonly condition: ToolCondition;
  readonly neighborhood?: string;
}

export interface UpdateToolInput {
  readonly toolId: ToolId;
  readonly title?: string;
  readonly description?: string;
  readonly category?: ToolCategory;
  readonly condition?: ToolCondition;
}

export interface SearchToolsQuery {
  readonly query?: string;
  readonly category?: ToolCategory;
  readonly neighborhood?: string;
  readonly includeArchived?: boolean;
}

export interface RequestLoanInput {
  readonly toolId: ToolId;
  readonly startDate: string;
  readonly dueDate: string;
  readonly note?: string;
}

export interface SubmitReviewInput {
  readonly loanId: LoanId;
  readonly rating: number;
  readonly comment: string;
}

export interface MemberReviewSummary {
  readonly memberId: MemberId;
  readonly count: number;
  readonly averageRating: number | null;
  readonly reviews: readonly Review[];
}

export interface OverdueSweepResult {
  readonly evaluatedCount: number;
  readonly remindersSent: number;
  readonly skippedCooldown: number;
  readonly remindedLoanIds: readonly LoanId[];
}

export interface LendLoopUseCases {
  listTool(actor: Actor, input: ListToolInput): Promise<Result<Tool, DomainError>>;
  updateTool(actor: Actor, input: UpdateToolInput): Promise<Result<Tool, DomainError>>;
  archiveTool(actor: Actor, toolId: ToolId): Promise<Result<Tool, DomainError>>;
  searchTools(actor: Actor | null, query: SearchToolsQuery): Promise<readonly Tool[]>;

  requestLoan(actor: Actor, input: RequestLoanInput): Promise<Result<Loan, DomainError>>;
  approveLoan(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>>;
  declineLoan(actor: Actor, loanId: LoanId, reason?: string): Promise<Result<Loan, DomainError>>;
  cancelLoan(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>>;
  confirmPickup(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>>;
  confirmReturn(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>>;
  listMyLoans(actor: Actor): Promise<readonly Loan[]>;

  submitReview(actor: Actor, input: SubmitReviewInput): Promise<Result<Review, DomainError>>;
  listMemberReviews(memberId: MemberId): Promise<MemberReviewSummary>;
  listToolReviews(toolId: ToolId): Promise<readonly Review[]>;

  sweepOverdueLoans(cooldownHours?: number): Promise<OverdueSweepResult>;
}
