import { describe, expect, it } from "vitest";
import { createLendLoopService } from "@/application/lendloop-service";
import type { WorkflowEventPort } from "@/application/ports";
import {
  CapturingWorkflowEventPort,
  FixedClock,
  InMemoryAuditLog,
  InMemoryLoanRepository,
  InMemoryMemberDirectory,
  InMemoryReviewRepository,
  InMemoryToolRepository,
  SequenceIdGenerator,
} from "@/adapters/out/memory";
import { createNeighborhood } from "@/domain/value-objects";
import type { Actor, Member } from "@/domain/types";

function mustHood(name: string) {
  const res = createNeighborhood(name);
  if (!res.ok) throw res.error;
  return res.value;
}

function buildFixture(opts?: {
  policy?: "same_neighborhood" | "all_with_filter";
  workflowPort?: WorkflowEventPort;
}) {
  const maple = mustHood("Maple Heights");
  const oak = mustHood("Oak Ridge");

  const alice: Member = {
    id: "mem_alice",
    displayName: "Alice Rivera",
    email: "alice@example.com",
    neighborhood: maple,
    role: "member",
  };
  const bob: Member = {
    id: "mem_bob",
    displayName: "Bob Chen",
    email: "bob@example.com",
    neighborhood: maple,
    role: "member",
  };
  const carol: Member = {
    id: "mem_carol",
    displayName: "Carol Park",
    email: "carol@example.com",
    neighborhood: maple,
    role: "member",
  };
  const dave: Member = {
    id: "mem_dave",
    displayName: "Dave Silva",
    email: "dave@example.com",
    neighborhood: oak,
    role: "member",
  };
  const admin: Member = {
    id: "mem_admin",
    displayName: "Mod Admin",
    email: "admin@example.com",
    neighborhood: maple,
    role: "admin",
  };

  const clock = new FixedClock(new Date("2026-12-02T10:00:00.000Z"));
  const idGen = new SequenceIdGenerator();
  const tools = new InMemoryToolRepository();
  const loans = new InMemoryLoanRepository();
  const reviews = new InMemoryReviewRepository();
  const members = new InMemoryMemberDirectory([alice, bob, carol, dave, admin]);
  const events = opts?.workflowPort ?? new CapturingWorkflowEventPort();
  const audit = new InMemoryAuditLog();

  const service = createLendLoopService({
    tools,
    loans,
    reviews,
    members,
    workflowEvents: events,
    auditLog: audit,
    clock,
    idGen,
    neighborhoodPolicy: opts?.policy ?? "same_neighborhood",
  });

  const asActor = (m: Member): Actor => ({
    memberId: m.id,
    role: m.role,
    neighborhood: m.neighborhood,
  });

  return {
    service,
    clock,
    events: events instanceof CapturingWorkflowEventPort ? events : null,
    audit,
    actors: {
      alice: asActor(alice),
      bob: asActor(bob),
      carol: asActor(carol),
      dave: asActor(dave),
      admin: asActor(admin),
    },
  };
}

describe("LendLoopService — Application Use Cases & Security Boundaries", () => {
  it("enforces owner/admin authorization on tool mutations and logs denied attempts", async () => {
    const { service, actors, audit } = buildFixture();

    const listed = await service.listTool(actors.alice, {
      title: "Bosch Laser Level",
      description: "Self-leveling cross-line laser.",
      category: "hand_tools",
      condition: "excellent",
    });
    expect(listed.ok).toBe(true);
    if (!listed.ok) return;

    // Non-owner cannot archive
    const badArchive = await service.archiveTool(actors.bob, listed.value.id);
    expect(badArchive.ok).toBe(false);
    if (!badArchive.ok) expect(badArchive.error.code).toBe("FORBIDDEN");
    expect(audit.entries.some((e) => e.action === "tool.archive" && e.outcome === "denied")).toBe(
      true,
    );

    // Admin can moderate/archive
    const adminArchive = await service.archiveTool(actors.admin, listed.value.id);
    expect(adminArchive.ok).toBe(true);
    if (adminArchive.ok) expect(adminArchive.value.status).toBe("archived");
  });

  it("scopes catalog search to own neighborhood by default and opens up under all_with_filter", async () => {
    const f1 = buildFixture({ policy: "same_neighborhood" });
    await f1.service.listTool(f1.actors.alice, {
      title: "Maple Pressure Washer",
      description: "2000 PSI electric washer",
      category: "garden",
      condition: "good",
    });
    await f1.service.listTool(f1.actors.dave, {
      title: "Oak Hedge Trimmer",
      description: "Cordless trimmer",
      category: "garden",
      condition: "good",
    });

    const mapleResults = await f1.service.searchTools(f1.actors.bob, {});
    expect(mapleResults.map((t) => t.title)).toEqual(["Maple Pressure Washer"]);

    // Same core, switched policy -> Stage 2 cross-neighborhood discovery
    const f2 = buildFixture({ policy: "all_with_filter" });
    await f2.service.listTool(f2.actors.alice, {
      title: "Maple Pressure Washer",
      description: "2000 PSI electric washer",
      category: "garden",
      condition: "good",
    });
    await f2.service.listTool(f2.actors.dave, {
      title: "Oak Hedge Trimmer",
      description: "Cordless trimmer",
      category: "garden",
      condition: "good",
    });

    const allResults = await f2.service.searchTools(f2.actors.bob, {});
    expect(allResults).toHaveLength(2);
    const filtered = await f2.service.searchTools(f2.actors.bob, { neighborhood: "Oak Ridge" });
    expect(filtered.map((t) => t.title)).toEqual(["Oak Hedge Trimmer"]);
  });

  it("executes full borrow -> approve -> pickup -> return -> review lifecycle and enriches n8n events", async () => {
    const { service, actors, events } = buildFixture();

    const toolRes = await service.listTool(actors.alice, {
      title: "Makita Circular Saw",
      description: "7-1/4 inch with extra blade",
      category: "power_tools",
      condition: "excellent",
    });
    if (!toolRes.ok) throw toolRes.error;

    const reqRes = await service.requestLoan(actors.bob, {
      toolId: toolRes.value.id,
      startDate: "2026-12-03T10:00:00.000Z",
      dueDate: "2026-12-05T10:00:00.000Z",
      note: "Building backyard shelves",
    });
    if (!reqRes.ok) throw reqRes.error;

    // Competing overlapping request from Carol
    const competing = await service.requestLoan(actors.carol, {
      toolId: toolRes.value.id,
      startDate: "2026-12-04T10:00:00.000Z",
      dueDate: "2026-12-06T10:00:00.000Z",
    });
    if (!competing.ok) throw competing.error;

    const approved = await service.approveLoan(actors.alice, reqRes.value.id);
    expect(approved.ok).toBe(true);

    // Approving Carol's overlapping request must fail
    const conflict = await service.approveLoan(actors.alice, competing.value.id);
    expect(conflict.ok).toBe(false);
    if (!conflict.ok) expect(conflict.error.code).toBe("LOAN_DATE_CONFLICT");

    const pickedUp = await service.confirmPickup(actors.bob, reqRes.value.id);
    expect(pickedUp.ok).toBe(true);

    const returned = await service.confirmReturn(actors.alice, reqRes.value.id);
    expect(returned.ok).toBe(true);

    const rev1 = await service.submitReview(actors.bob, {
      loanId: reqRes.value.id,
      rating: 5,
      comment: "Sharp blade, super smooth pickup.",
    });
    expect(rev1.ok).toBe(true);

    const rev2 = await service.submitReview(actors.alice, {
      loanId: reqRes.value.id,
      rating: 4,
      comment: "Returned clean and on time.",
    });
    expect(rev2.ok).toBe(true);

    const aliceReviews = await service.listMemberReviews(actors.alice.memberId);
    expect(aliceReviews.count).toBe(1);
    expect(aliceReviews.averageRating).toBe(5);

    const types = events?.events.map((e) => e.type);
    expect(types).toEqual([
      "loan.requested",
      "loan.requested",
      "loan.approved",
      "loan.picked_up",
      "loan.returned",
      "review.submitted",
      "review.submitted",
    ]);
    // Verify notification contact enrichment for n8n
    const approvedEvt = events?.events.find((e) => e.type === "loan.approved");
    expect(approvedEvt?.payload.borrowerEmail).toBe("bob@example.com");
    expect(approvedEvt?.payload.lenderName).toBe("Alice Rivera");
  });

  it("sends idempotent daily overdue reminders via sweepOverdueLoans", async () => {
    const { service, actors, clock, events } = buildFixture();
    const toolRes = await service.listTool(actors.alice, {
      title: "Extension Ladder 20ft",
      description: "Aluminum",
      category: "other",
      condition: "good",
    });
    if (!toolRes.ok) throw toolRes.error;

    const req = await service.requestLoan(actors.bob, {
      toolId: toolRes.value.id,
      startDate: "2026-12-03T10:00:00.000Z",
      dueDate: "2026-12-04T10:00:00.000Z",
    });
    if (!req.ok) throw req.error;
    await service.approveLoan(actors.alice, req.value.id);
    await service.confirmPickup(actors.alice, req.value.id);

    // Before dueDate -> 0 reminders
    const before = await service.sweepOverdueLoans(24);
    expect(before.remindersSent).toBe(0);

    // Advance past dueDate
    clock.set(new Date("2026-12-05T09:00:00.000Z"));
    const first = await service.sweepOverdueLoans(24);
    expect(first.remindersSent).toBe(1);
    expect(first.remindedLoanIds).toEqual([req.value.id]);

    // Immediate re-run within 24h -> skipped (idempotent)
    const second = await service.sweepOverdueLoans(24);
    expect(second.remindersSent).toBe(0);
    expect(second.skippedCooldown).toBe(1);

    // Next day (+24h) -> sends reminder with new day's idempotencyKey
    clock.set(new Date("2026-12-06T09:00:00.000Z"));
    const third = await service.sweepOverdueLoans(24);
    expect(third.remindersSent).toBe(1);

    const overdueEvents = events?.events.filter((e) => e.type === "loan.overdue_reminder") ?? [];
    expect(overdueEvents.map((e) => e.idempotencyKey)).toEqual([
      `overdue:${req.value.id}:2026-12-05`,
      `overdue:${req.value.id}:2026-12-06`,
    ]);
  });

  it("isolates core state transitions from transient n8n webhook failures", async () => {
    const failingWebhook: WorkflowEventPort = {
      async publish() {
        throw new Error("ECONNREFUSED n8n:5678");
      },
    };
    const { service, actors, audit } = buildFixture({ workflowPort: failingWebhook });
    const toolRes = await service.listTool(actors.alice, {
      title: "Torque Wrench",
      description: "1/2 inch drive",
      category: "automotive",
      condition: "excellent",
    });
    if (!toolRes.ok) throw toolRes.error;

    const reqRes = await service.requestLoan(actors.bob, {
      toolId: toolRes.value.id,
      startDate: "2026-12-03T10:00:00.000Z",
      dueDate: "2026-12-04T10:00:00.000Z",
    });
    expect(reqRes.ok).toBe(true);
    expect(audit.entries.some((e) => e.action === "workflow.publish" && e.outcome === "error")).toBe(
      true,
    );
  });
});
