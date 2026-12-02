import { createLendLoopService } from "@/application/lendloop-service";
import type { LendLoopUseCases } from "@/application/use-cases";
import { DevSessionActorAdapter, type ActorResolver } from "@/adapters/in/auth/actor-resolver";
import { StructuredAuditLogger } from "@/adapters/out/logging/structured-audit-logger";
import {
  InMemoryLoanRepository,
  InMemoryMemberDirectory,
  InMemoryReviewRepository,
  InMemoryToolRepository,
  SequenceIdGenerator,
  SystemClock,
} from "@/adapters/out/memory";
import { N8nWebhookEventPort } from "@/adapters/out/n8n/webhook-client";
import type { NeighborhoodAccessPolicy } from "@/domain/policies";
import type { ActiveLoan, Member, ReturnedLoan, Review, Tool } from "@/domain/types";
import { createNeighborhood } from "@/domain/value-objects";

function mustHood(raw: string) {
  const res = createNeighborhood(raw);
  if (!res.ok) throw res.error;
  return res.value;
}

export interface AppContainer {
  readonly tools: InMemoryToolRepository;
  readonly loans: InMemoryLoanRepository;
  readonly reviews: InMemoryReviewRepository;
  readonly members: InMemoryMemberDirectory;
  readonly webhooks: N8nWebhookEventPort;
  readonly audit: StructuredAuditLogger;
  readonly clock: SystemClock;
  readonly idGen: SequenceIdGenerator;
  readonly actorResolver: ActorResolver;
  readonly webhookSecret: string;
  neighborhoodPolicy: NeighborhoodAccessPolicy;
  getService(): LendLoopUseCases;
}

function buildSeededContainer(): AppContainer {
  const maple = mustHood("Maple Heights");
  const oak = mustHood("Oak Ridge");

  const seedMembers: Member[] = [
    {
      id: "mem_alice",
      displayName: "Alice Rivera",
      email: "alice@maple-neighbors.local",
      neighborhood: maple,
      role: "member",
    },
    {
      id: "mem_bob",
      displayName: "Bob Chen",
      email: "bob@maple-neighbors.local",
      neighborhood: maple,
      role: "member",
    },
    {
      id: "mem_carol",
      displayName: "Carol Park",
      email: "carol@maple-neighbors.local",
      neighborhood: maple,
      role: "member",
    },
    {
      id: "mem_dave",
      displayName: "Dave Silva",
      email: "dave@oak-neighbors.local",
      neighborhood: oak,
      role: "member",
    },
    {
      id: "mem_admin",
      displayName: "Maya (Neighborhood Mod)",
      email: "mod@lendloop.local",
      neighborhood: maple,
      role: "admin",
    },
  ];

  const now = new Date();
  const daysAgo = (d: number) => new Date(now.getTime() - d * 86_400_000).toISOString();

  const seedTools: Tool[] = [
    {
      id: "tool_seed_1",
      ownerId: "mem_alice",
      title: "DeWalt 20V Cordless Hammer Drill",
      description: "Includes 2 charged batteries, charger, and masonry + wood bit set.",
      category: "power_tools",
      condition: "excellent",
      neighborhood: maple,
      status: "available",
      createdAt: daysAgo(12),
      updatedAt: daysAgo(12),
    },
    {
      id: "tool_seed_2",
      ownerId: "mem_bob",
      title: "Sun Joe 2030 PSI Pressure Washer",
      description: "Great for patios, driveways, and siding. Comes with 5 quick-connect nozzles.",
      category: "garden",
      condition: "good",
      neighborhood: maple,
      status: "available",
      createdAt: daysAgo(9),
      updatedAt: daysAgo(9),
    },
    {
      id: "tool_seed_3",
      ownerId: "mem_alice",
      title: "Werner 20ft Aluminum Extension Ladder",
      description: "Lightweight D-rung extension ladder, 225 lb duty rating.",
      category: "other",
      condition: "good",
      neighborhood: maple,
      status: "available",
      createdAt: daysAgo(8),
      updatedAt: daysAgo(8),
    },
    {
      id: "tool_seed_4",
      ownerId: "mem_carol",
      title: "Tekton 1/2-Inch Torque Wrench",
      description: "Dual-range 10–150 ft-lb click torque wrench in hard case.",
      category: "automotive",
      condition: "excellent",
      neighborhood: maple,
      status: "available",
      createdAt: daysAgo(5),
      updatedAt: daysAgo(5),
    },
    {
      id: "tool_seed_5",
      ownerId: "mem_dave",
      title: "EGO 56V Cordless Hedge Trimmer",
      description: "24-inch dual-action steel blades, battery included (Oak Ridge).",
      category: "garden",
      condition: "excellent",
      neighborhood: oak,
      status: "available",
      createdAt: daysAgo(4),
      updatedAt: daysAgo(4),
    },
  ];

  // Pre-seed 1 active overdue loan (demonstrates daily n8n overdue sweep)
  // and 1 returned loan (demonstrates post-return review eligibility)
  const overdueLoan: ActiveLoan = {
    id: "loan_seed_overdue",
    toolId: "tool_seed_3",
    lenderId: "mem_alice",
    borrowerId: "mem_carol",
    window: {
      startDate: daysAgo(6),
      dueDate: daysAgo(2),
    },
    note: "Cleaning second-story gutters over the weekend.",
    status: "active",
    createdAt: daysAgo(7),
    decidedAt: daysAgo(7),
    pickedUpAt: daysAgo(6),
  };

  const returnedLoan: ReturnedLoan = {
    id: "loan_seed_returned",
    toolId: "tool_seed_1",
    lenderId: "mem_alice",
    borrowerId: "mem_bob",
    window: {
      startDate: daysAgo(10),
      dueDate: daysAgo(8),
    },
    note: "Mounting floating bookshelves in the living room.",
    status: "returned",
    createdAt: daysAgo(11),
    decidedAt: daysAgo(11),
    pickedUpAt: daysAgo(10),
    returnedAt: daysAgo(8),
  };

  const seedReview: Review = {
    id: "rev_seed_1",
    loanId: "loan_seed_returned",
    toolId: "tool_seed_1",
    reviewerId: "mem_bob",
    revieweeId: "mem_alice",
    rating: 5,
    comment: "Batteries were fully charged and Alice even lent extra wall anchors!",
    createdAt: daysAgo(8),
  };

  const tools = new InMemoryToolRepository(seedTools);
  const loans = new InMemoryLoanRepository([overdueLoan, returnedLoan]);
  const reviews = new InMemoryReviewRepository([seedReview]);
  const members = new InMemoryMemberDirectory(seedMembers);
  const webhookSecret =
    process.env.LENDLOOP_WEBHOOK_SECRET || "dev-local-hmac-secret-change-in-production";
  const webhooks = new N8nWebhookEventPort(
    process.env.N8N_WEBHOOK_URL || "http://n8n:5678/webhook/lendloop-events",
    webhookSecret,
  );
  const audit = new StructuredAuditLogger(false);
  const clock = new SystemClock();
  const idGen = new SequenceIdGenerator();
  const actorResolver = new DevSessionActorAdapter(members);

  const initialPolicy: NeighborhoodAccessPolicy =
    process.env.LENDLOOP_NEIGHBORHOOD_POLICY === "all_with_filter"
      ? "all_with_filter"
      : "same_neighborhood";

  const container: AppContainer = {
    tools,
    loans,
    reviews,
    members,
    webhooks,
    audit,
    clock,
    idGen,
    actorResolver,
    webhookSecret,
    neighborhoodPolicy: initialPolicy,
    getService() {
      return createLendLoopService({
        tools: this.tools,
        loans: this.loans,
        reviews: this.reviews,
        members: this.members,
        workflowEvents: this.webhooks,
        auditLog: this.audit,
        clock: this.clock,
        idGen: this.idGen,
        neighborhoodPolicy: this.neighborhoodPolicy,
      });
    },
  };

  return container;
}

const globalRef = globalThis as unknown as { __lendloopContainer?: AppContainer };

export function getContainer(): AppContainer {
  if (!globalRef.__lendloopContainer) {
    globalRef.__lendloopContainer = buildSeededContainer();
  }
  return globalRef.__lendloopContainer;
}
