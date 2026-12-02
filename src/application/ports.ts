import type {
  DomainEvent,
  Loan,
  LoanId,
  Member,
  MemberId,
  Review,
  Tool,
  ToolCategory,
  ToolId,
} from "../domain/types";

export interface ToolSearchFilter {
  readonly query?: string;
  readonly category?: ToolCategory;
  readonly neighborhoodNormalized?: string;
  readonly includeArchived?: boolean;
}

export interface ToolRepository {
  save(tool: Tool): Promise<void>;
  findById(id: ToolId): Promise<Tool | null>;
  search(filter: ToolSearchFilter): Promise<readonly Tool[]>;
}

export interface LoanRepository {
  save(loan: Loan): Promise<void>;
  findById(id: LoanId): Promise<Loan | null>;
  findByTool(toolId: ToolId): Promise<readonly Loan[]>;
  findActiveLoans(): Promise<readonly Loan[]>;
  findByMember(memberId: MemberId): Promise<readonly Loan[]>;
}

export interface ReviewRepository {
  save(review: Review): Promise<void>;
  findByLoan(loanId: LoanId): Promise<readonly Review[]>;
  findByReviewee(memberId: MemberId): Promise<readonly Review[]>;
  findByTool(toolId: ToolId): Promise<readonly Review[]>;
}

export interface MemberDirectory {
  findById(id: MemberId): Promise<Member | null>;
  listAll(): Promise<readonly Member[]>;
}

export interface WorkflowEventPort {
  publish(event: DomainEvent): Promise<void>;
}

export interface AuditEntry {
  readonly timestamp: string;
  readonly actorId: MemberId | "system:n8n";
  readonly action: string;
  readonly resourceType: "tool" | "loan" | "review" | "workflow";
  readonly resourceId: string;
  readonly outcome: "success" | "denied" | "error";
  readonly metadata?: Record<string, unknown>;
}

export interface AuditLogPort {
  record(entry: AuditEntry): Promise<void>;
}

export interface Clock {
  now(): Date;
}

export interface IdGenerator {
  next(prefix: "tool" | "loan" | "rev" | "evt"): string;
}
