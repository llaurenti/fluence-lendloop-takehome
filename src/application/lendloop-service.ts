import { domainError, type DomainError } from "../domain/errors";
import {
  approveLoan as domainApproveLoan,
  cancelLoan as domainCancelLoan,
  confirmPickup as domainConfirmPickup,
  confirmReturn as domainConfirmReturn,
  declineLoan as domainDeclineLoan,
  isReminderEligible,
  markReminderSent,
  requestLoan as domainRequestLoan,
} from "../domain/loan-transitions";
import {
  resolveEffectiveSearchNeighborhood,
  type NeighborhoodAccessPolicy,
} from "../domain/policies";
import { err, ok, type Result } from "../domain/result";
import { createReview as domainCreateReview } from "../domain/review-rules";
import type { Actor, DomainEvent, Loan, LoanId, MemberId, Review, Tool, ToolId } from "../domain/types";
import { createBorrowWindow, createNeighborhood } from "../domain/value-objects";
import type {
  AuditLogPort,
  Clock,
  IdGenerator,
  LoanRepository,
  MemberDirectory,
  ReviewRepository,
  ToolRepository,
  WorkflowEventPort,
} from "./ports";
import type {
  LendLoopUseCases,
  ListToolInput,
  MemberReviewSummary,
  OverdueSweepResult,
  RequestLoanInput,
  SearchToolsQuery,
  SubmitReviewInput,
  UpdateToolInput,
} from "./use-cases";

export interface LendLoopServiceDeps {
  readonly tools: ToolRepository;
  readonly loans: LoanRepository;
  readonly reviews: ReviewRepository;
  readonly members: MemberDirectory;
  readonly workflowEvents: WorkflowEventPort;
  readonly auditLog: AuditLogPort;
  readonly clock: Clock;
  readonly idGen: IdGenerator;
  readonly neighborhoodPolicy?: NeighborhoodAccessPolicy;
}

export function createLendLoopService(deps: LendLoopServiceDeps): LendLoopUseCases {
  const policy: NeighborhoodAccessPolicy = deps.neighborhoodPolicy ?? "same_neighborhood";

  async function dispatchEvents(
    actorId: MemberId | "system:n8n",
    events: readonly DomainEvent[],
  ): Promise<void> {
    for (const evt of events) {
      // Enrich event payload with contact details for n8n notification templates
      const enrichedPayload: Record<string, unknown> = { ...evt.payload };
      if (typeof enrichedPayload.lenderId === "string") {
        const lender = await deps.members.findById(enrichedPayload.lenderId);
        if (lender) {
          enrichedPayload.lenderName = lender.displayName;
          enrichedPayload.lenderEmail = lender.email;
        }
      }
      if (typeof enrichedPayload.borrowerId === "string") {
        const borrower = await deps.members.findById(enrichedPayload.borrowerId);
        if (borrower) {
          enrichedPayload.borrowerName = borrower.displayName;
          enrichedPayload.borrowerEmail = borrower.email;
        }
      }
      if (typeof enrichedPayload.toolId === "string" && !enrichedPayload.toolTitle) {
        const tool = await deps.tools.findById(enrichedPayload.toolId);
        if (tool) enrichedPayload.toolTitle = tool.title;
      }

      const enrichedEvent: DomainEvent = { ...evt, payload: enrichedPayload };
      try {
        await deps.workflowEvents.publish(enrichedEvent);
      } catch (cause) {
        // Best-effort isolation: webhook failure must never roll back or break core lending state
        await deps.auditLog.record({
          timestamp: deps.clock.now().toISOString(),
          actorId,
          action: "workflow.publish",
          resourceType: "workflow",
          resourceId: enrichedEvent.eventId,
          outcome: "error",
          metadata: {
            eventType: enrichedEvent.type,
            idempotencyKey: enrichedEvent.idempotencyKey,
            error: cause instanceof Error ? cause.message : "unknown_error",
          },
        });
      }
    }
  }

  return {
    async listTool(actor: Actor, input: ListToolInput): Promise<Result<Tool, DomainError>> {
      const title = input.title.trim();
      const description = input.description.trim();
      if (title.length < 3 || title.length > 100) {
        return err(domainError("VALIDATION_ERROR", "Tool title must be between 3 and 100 characters."));
      }
      if (description.length < 5 || description.length > 1000) {
        return err(
          domainError("VALIDATION_ERROR", "Tool description must be between 5 and 1000 characters."),
        );
      }

      const hoodResult = input.neighborhood
        ? createNeighborhood(input.neighborhood)
        : ok(actor.neighborhood);
      if (!hoodResult.ok) return hoodResult;

      const nowIso = deps.clock.now().toISOString();
      const tool: Tool = {
        id: deps.idGen.next("tool"),
        ownerId: actor.memberId,
        title,
        description,
        category: input.category,
        condition: input.condition,
        neighborhood: hoodResult.value,
        status: "available",
        createdAt: nowIso,
        updatedAt: nowIso,
      };

      await deps.tools.save(tool);
      await deps.auditLog.record({
        timestamp: nowIso,
        actorId: actor.memberId,
        action: "tool.list",
        resourceType: "tool",
        resourceId: tool.id,
        outcome: "success",
        metadata: { neighborhood: tool.neighborhood.label, category: tool.category },
      });
      return ok(tool);
    },

    async updateTool(actor: Actor, input: UpdateToolInput): Promise<Result<Tool, DomainError>> {
      const existing = await deps.tools.findById(input.toolId);
      if (!existing) return err(domainError("NOT_FOUND", "Tool not found."));

      if (existing.ownerId !== actor.memberId) {
        await deps.auditLog.record({
          timestamp: deps.clock.now().toISOString(),
          actorId: actor.memberId,
          action: "tool.update",
          resourceType: "tool",
          resourceId: existing.id,
          outcome: "denied",
        });
        return err(domainError("FORBIDDEN", "Only the tool owner can edit this listing."));
      }

      const title = input.title !== undefined ? input.title.trim() : existing.title;
      const description =
        input.description !== undefined ? input.description.trim() : existing.description;
      if (title.length < 3 || title.length > 100) {
        return err(domainError("VALIDATION_ERROR", "Tool title must be between 3 and 100 characters."));
      }
      if (description.length < 5 || description.length > 1000) {
        return err(
          domainError("VALIDATION_ERROR", "Tool description must be between 5 and 1000 characters."),
        );
      }

      const nowIso = deps.clock.now().toISOString();
      const updated: Tool = {
        ...existing,
        title,
        description,
        category: input.category ?? existing.category,
        condition: input.condition ?? existing.condition,
        updatedAt: nowIso,
      };

      await deps.tools.save(updated);
      await deps.auditLog.record({
        timestamp: nowIso,
        actorId: actor.memberId,
        action: "tool.update",
        resourceType: "tool",
        resourceId: updated.id,
        outcome: "success",
      });
      return ok(updated);
    },

    async archiveTool(actor: Actor, toolId: ToolId): Promise<Result<Tool, DomainError>> {
      const existing = await deps.tools.findById(toolId);
      if (!existing) return err(domainError("NOT_FOUND", "Tool not found."));

      const canArchive = existing.ownerId === actor.memberId || actor.role === "admin";
      if (!canArchive) {
        await deps.auditLog.record({
          timestamp: deps.clock.now().toISOString(),
          actorId: actor.memberId,
          action: "tool.archive",
          resourceType: "tool",
          resourceId: existing.id,
          outcome: "denied",
        });
        return err(domainError("FORBIDDEN", "Only the owner or an admin can archive this tool."));
      }

      const nowIso = deps.clock.now().toISOString();
      const archived: Tool = { ...existing, status: "archived", updatedAt: nowIso };
      await deps.tools.save(archived);
      await deps.auditLog.record({
        timestamp: nowIso,
        actorId: actor.memberId,
        action: "tool.archive",
        resourceType: "tool",
        resourceId: archived.id,
        outcome: "success",
        metadata: { actorRole: actor.role },
      });
      return ok(archived);
    },

    async searchTools(actor: Actor | null, query: SearchToolsQuery): Promise<readonly Tool[]> {
      let requestedNeighborhood = undefined;
      if (query.neighborhood && query.neighborhood.trim().length > 0) {
        const parsed = createNeighborhood(query.neighborhood);
        if (parsed.ok) requestedNeighborhood = parsed.value;
      }
      const effectiveNeighborhood = resolveEffectiveSearchNeighborhood(
        actor,
        requestedNeighborhood,
        policy,
      );

      return deps.tools.search({
        query: query.query,
        category: query.category,
        neighborhoodNormalized: effectiveNeighborhood?.normalized,
        includeArchived: query.includeArchived,
      });
    },

    async requestLoan(actor: Actor, input: RequestLoanInput): Promise<Result<Loan, DomainError>> {
      const tool = await deps.tools.findById(input.toolId);
      if (!tool) return err(domainError("NOT_FOUND", "Tool not found."));

      const now = deps.clock.now();
      const windowResult = createBorrowWindow(input.startDate, input.dueDate, now);
      if (!windowResult.ok) return windowResult;

      const transition = domainRequestLoan({
        loanId: deps.idGen.next("loan"),
        eventId: deps.idGen.next("evt"),
        actor,
        tool,
        window: windowResult.value,
        note: input.note,
        now,
        policy,
      });

      if (!transition.ok) {
        if (
          transition.error.code === "FORBIDDEN" ||
          transition.error.code === "NEIGHBORHOOD_MISMATCH"
        ) {
          await deps.auditLog.record({
            timestamp: now.toISOString(),
            actorId: actor.memberId,
            action: "loan.request",
            resourceType: "tool",
            resourceId: tool.id,
            outcome: "denied",
            metadata: { reason: transition.error.code },
          });
        }
        return transition;
      }

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.request",
        resourceType: "loan",
        resourceId: transition.value.loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async approveLoan(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>> {
      const loan = await deps.loans.findById(loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const tool = await deps.tools.findById(loan.toolId);
      if (!tool) return err(domainError("NOT_FOUND", "Tool not found."));

      const existingToolLoans = await deps.loans.findByTool(loan.toolId);
      const now = deps.clock.now();

      const transition = domainApproveLoan({
        loan,
        tool,
        actor,
        existingToolLoans,
        eventId: deps.idGen.next("evt"),
        now,
      });

      if (!transition.ok) {
        if (transition.error.code === "FORBIDDEN") {
          await deps.auditLog.record({
            timestamp: now.toISOString(),
            actorId: actor.memberId,
            action: "loan.approve",
            resourceType: "loan",
            resourceId: loan.id,
            outcome: "denied",
          });
        }
        return transition;
      }

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.approve",
        resourceType: "loan",
        resourceId: loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async declineLoan(
      actor: Actor,
      loanId: LoanId,
      reason?: string,
    ): Promise<Result<Loan, DomainError>> {
      const loan = await deps.loans.findById(loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const now = deps.clock.now();
      const transition = domainDeclineLoan({
        loan,
        actor,
        eventId: deps.idGen.next("evt"),
        now,
        reason,
      });
      if (!transition.ok) return transition;

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.decline",
        resourceType: "loan",
        resourceId: loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async cancelLoan(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>> {
      const loan = await deps.loans.findById(loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const now = deps.clock.now();
      const transition = domainCancelLoan({
        loan,
        actor,
        eventId: deps.idGen.next("evt"),
        now,
      });
      if (!transition.ok) return transition;

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.cancel",
        resourceType: "loan",
        resourceId: loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async confirmPickup(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>> {
      const loan = await deps.loans.findById(loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const now = deps.clock.now();
      const transition = domainConfirmPickup({
        loan,
        actor,
        eventId: deps.idGen.next("evt"),
        now,
      });
      if (!transition.ok) return transition;

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.pickup",
        resourceType: "loan",
        resourceId: loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async confirmReturn(actor: Actor, loanId: LoanId): Promise<Result<Loan, DomainError>> {
      const loan = await deps.loans.findById(loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const now = deps.clock.now();
      const transition = domainConfirmReturn({
        loan,
        actor,
        eventId: deps.idGen.next("evt"),
        now,
      });
      if (!transition.ok) return transition;

      await deps.loans.save(transition.value.loan);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "loan.return",
        resourceType: "loan",
        resourceId: loan.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, transition.value.events);
      return ok(transition.value.loan);
    },

    async listMyLoans(actor: Actor): Promise<readonly Loan[]> {
      return deps.loans.findByMember(actor.memberId);
    },

    async submitReview(
      actor: Actor,
      input: SubmitReviewInput,
    ): Promise<Result<Review, DomainError>> {
      const loan = await deps.loans.findById(input.loanId);
      if (!loan) return err(domainError("NOT_FOUND", "Loan not found."));

      const existingReviews = await deps.reviews.findByLoan(loan.id);
      const now = deps.clock.now();

      const created = domainCreateReview({
        reviewId: deps.idGen.next("rev"),
        eventId: deps.idGen.next("evt"),
        loan,
        actor,
        existingLoanReviews: existingReviews,
        rating: input.rating,
        comment: input.comment,
        now,
      });
      if (!created.ok) return created;

      await deps.reviews.save(created.value.review);
      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: actor.memberId,
        action: "review.submit",
        resourceType: "review",
        resourceId: created.value.review.id,
        outcome: "success",
      });
      await dispatchEvents(actor.memberId, created.value.events);
      return ok(created.value.review);
    },

    async listMemberReviews(memberId: MemberId): Promise<MemberReviewSummary> {
      const reviews = await deps.reviews.findByReviewee(memberId);
      if (reviews.length === 0) {
        return { memberId, count: 0, averageRating: null, reviews: [] };
      }
      const sum = reviews.reduce((acc, r) => acc + r.rating, 0);
      return {
        memberId,
        count: reviews.length,
        averageRating: Math.round((sum / reviews.length) * 10) / 10,
        reviews,
      };
    },

    async listToolReviews(toolId: ToolId): Promise<readonly Review[]> {
      return deps.reviews.findByTool(toolId);
    },

    async sweepOverdueLoans(cooldownHours = 24): Promise<OverdueSweepResult> {
      const now = deps.clock.now();
      const activeLoans = await deps.loans.findActiveLoans();
      const remindedLoanIds: LoanId[] = [];
      let skippedCooldown = 0;

      for (const loan of activeLoans) {
        if (loan.status !== "active") continue;
        if (now.getTime() <= Date.parse(loan.window.dueDate)) continue;

        if (!isReminderEligible(loan, now, cooldownHours)) {
          skippedCooldown += 1;
          continue;
        }

        const tool = await deps.tools.findById(loan.toolId);
        const outcome = markReminderSent({
          loan,
          eventId: deps.idGen.next("evt"),
          toolTitle: tool?.title ?? loan.toolId,
          now,
        });

        await deps.loans.save(outcome.loan);
        await dispatchEvents("system:n8n", outcome.events);
        remindedLoanIds.push(loan.id);
      }

      await deps.auditLog.record({
        timestamp: now.toISOString(),
        actorId: "system:n8n",
        action: "loan.overdue_sweep",
        resourceType: "workflow",
        resourceId: `sweep_${now.toISOString()}`,
        outcome: "success",
        metadata: {
          evaluatedCount: activeLoans.length,
          remindersSent: remindedLoanIds.length,
          skippedCooldown,
        },
      });

      return {
        evaluatedCount: activeLoans.length,
        remindersSent: remindedLoanIds.length,
        skippedCooldown,
        remindedLoanIds,
      };
    },
  };
}
