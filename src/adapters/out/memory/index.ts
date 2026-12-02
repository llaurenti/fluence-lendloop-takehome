import type {
  AuditEntry,
  AuditLogPort,
  Clock,
  IdGenerator,
  LoanRepository,
  MemberDirectory,
  ReviewRepository,
  ToolRepository,
  ToolSearchFilter,
  WorkflowEventPort,
} from "@/application/ports";
import type {
  DomainEvent,
  Loan,
  LoanId,
  Member,
  MemberId,
  Review,
  Tool,
  ToolId,
} from "@/domain/types";

export class InMemoryToolRepository implements ToolRepository {
  private readonly store = new Map<ToolId, Tool>();

  constructor(initial: readonly Tool[] = []) {
    for (const tool of initial) this.store.set(tool.id, tool);
  }

  async save(tool: Tool): Promise<void> {
    this.store.set(tool.id, tool);
  }

  async findById(id: ToolId): Promise<Tool | null> {
    return this.store.get(id) ?? null;
  }

  async search(filter: ToolSearchFilter): Promise<readonly Tool[]> {
    const q = filter.query?.trim().toLowerCase();
    return Array.from(this.store.values())
      .filter((t) => (filter.includeArchived ? true : t.status === "available"))
      .filter((t) =>
        filter.neighborhoodNormalized
          ? t.neighborhood.normalized === filter.neighborhoodNormalized
          : true,
      )
      .filter((t) => (filter.category ? t.category === filter.category : true))
      .filter((t) =>
        q ? t.title.toLowerCase().includes(q) || t.description.toLowerCase().includes(q) : true,
      )
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export class InMemoryLoanRepository implements LoanRepository {
  private readonly store = new Map<LoanId, Loan>();

  constructor(initial: readonly Loan[] = []) {
    for (const loan of initial) this.store.set(loan.id, loan);
  }

  async save(loan: Loan): Promise<void> {
    this.store.set(loan.id, loan);
  }

  async findById(id: LoanId): Promise<Loan | null> {
    return this.store.get(id) ?? null;
  }

  async findByTool(toolId: ToolId): Promise<readonly Loan[]> {
    return Array.from(this.store.values()).filter((l) => l.toolId === toolId);
  }

  async findActiveLoans(): Promise<readonly Loan[]> {
    return Array.from(this.store.values()).filter((l) => l.status === "active");
  }

  async findByMember(memberId: MemberId): Promise<readonly Loan[]> {
    return Array.from(this.store.values())
      .filter((l) => l.lenderId === memberId || l.borrowerId === memberId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export class InMemoryReviewRepository implements ReviewRepository {
  private readonly store = new Map<string, Review>();

  constructor(initial: readonly Review[] = []) {
    for (const r of initial) this.store.set(r.id, r);
  }

  async save(review: Review): Promise<void> {
    this.store.set(review.id, review);
  }

  async findByLoan(loanId: LoanId): Promise<readonly Review[]> {
    return Array.from(this.store.values()).filter((r) => r.loanId === loanId);
  }

  async findByReviewee(memberId: MemberId): Promise<readonly Review[]> {
    return Array.from(this.store.values())
      .filter((r) => r.revieweeId === memberId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  async findByTool(toolId: ToolId): Promise<readonly Review[]> {
    return Array.from(this.store.values())
      .filter((r) => r.toolId === toolId)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }
}

export class InMemoryMemberDirectory implements MemberDirectory {
  private readonly store = new Map<MemberId, Member>();

  constructor(initial: readonly Member[] = []) {
    for (const m of initial) this.store.set(m.id, m);
  }

  async findById(id: MemberId): Promise<Member | null> {
    return this.store.get(id) ?? null;
  }

  async listAll(): Promise<readonly Member[]> {
    return Array.from(this.store.values());
  }
}

export class CapturingWorkflowEventPort implements WorkflowEventPort {
  public readonly events: DomainEvent[] = [];

  async publish(event: DomainEvent): Promise<void> {
    this.events.push(event);
  }
}

export class InMemoryAuditLog implements AuditLogPort {
  public readonly entries: AuditEntry[] = [];

  async record(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

export class FixedClock implements Clock {
  private current: Date;

  constructor(initial: Date) {
    this.current = new Date(initial.getTime());
  }

  now(): Date {
    return new Date(this.current.getTime());
  }

  set(next: Date): void {
    this.current = new Date(next.getTime());
  }
}

export class SystemClock implements Clock {
  now(): Date {
    return new Date();
  }
}

export class SequenceIdGenerator implements IdGenerator {
  private counter = 0;

  next(prefix: "tool" | "loan" | "rev" | "evt"): string {
    this.counter += 1;
    return `${prefix}_${this.counter}`;
  }
}
