# LendLoop — Architecture & Functional Tactical DDD Design

> **Status:** Agreed & Locked for Implementation (2026-12-02)

## 1. Architectural Philosophy

LendLoop combines **Inside-Out Hexagonal Architecture (Ports & Adapters)** with **Functional Tactical DDD** inside a **single Bounded Context**:

- **Why Tactical DDD (not Strategic DDD):**
  - `Tool`, `Member`, `Loan`, and `Review` share one unified ubiquitous language across the entire app — splitting into artificial Bounded Contexts would add ceremony without clarity.
  - Inside this single context, **Tactical DDD** pays off immediately: real invariants (state machine, non-overlapping `BorrowWindow`s, neighborhood visibility, authorization, review eligibility, idempotent overdue reminders) and **Domain Events** that naturally drive **n8n** workflows.
- **Why Functional Tactical DDD (Convex & TypeScript native):**
  - Classic OOP DDD (mutable aggregate classes hydrated by heavy ORMs) fights Convex's document-oriented, transactional mutation model.
  - Instead, we model states as **discriminated unions** (`RequestedLoan | ApprovedLoan | ActiveLoan | ReturnedLoan | DeclinedLoan | CancelledLoan`), validate domain primitives via **Value Objects** (`BorrowWindow`, `Neighborhood`, `RatingScore`), and express transitions as **pure functions returning `Result<{ state, events }, DomainError>`**.
  - Because `src/domain/` and `src/application/` have **zero framework/runtime imports**, the exact same core executes in sub-millisecond Vitest TDD runs, in the local Next.js prototype, and inside Convex transactional mutations.

---

## 2. Locked Design Decisions

| Decision | Choice | Rationale & Evolution Path |
|---|---|---|
| **1. Loan Lifecycle** | `requested -> approved -> active -> returned` (plus `declined`, `cancelled`; `overdue` derived) | Separates reservation approval from physical handoff so overdue clocks measure actual possession. |
| **2. Neighborhood Scoping** | **Own neighborhood enforced by default** via pluggable `NeighborhoodAccessPolicy` | Enforces hyperlocal lending now (`same_neighborhood` policy), while keeping the transition to cross-neighborhood browsing (`all_with_filter`) a one-line policy switch with zero entity/repository changes. |
| **3. Ratings & Reviews** | **Included in core domain** (`Review` aggregate/entity) | Post-return accountability: only `returned` loans can be reviewed, only lender or borrower may review the counterparty, max 1 review per actor per loan, integer score `1..5`. |
| **4. Aggregate Boundaries** | `Tool`, `Loan`, and `Review` as separate aggregates coordinated via `BookingService` / repository overlap check | Avoids unbounded embedded arrays on `Tool` documents while preserving strong overlap consistency inside Convex OCC transactions (and in-memory repo checks during TDD). |

---

## 3. System Component Diagram

```mermaid
flowchart TB
  subgraph inbound["Inbound Adapters (Driving)"]
    UI["Next.js App Router UI + Server Actions / API Routes"]
    AUTH_IN["Auth Actor Adapter<br/>(DevSessionAdapter -> ClerkActorAdapter)"]
    N8N_IN["Internal Overdue Sweep Endpoint<br/>(HMAC-SHA256 + timestamp verified)"]
  end

  subgraph core["Pure Functional DDD Core (Zero Framework Imports)"]
    UC["Application Use Cases<br/>(Tools · Loans · Reviews · Overdue Sweep)"]
    DOM["Functional Tactical DDD Domain<br/>• Value Objects: BorrowWindow, Neighborhood, RatingScore<br/>• Discriminated Unions: Loan states<br/>• Pure Transitions -> Result&lt;{ state, events }, DomainError&gt;<br/>• Policies: NeighborhoodAccessPolicy, RBAC"]
    PORTS["Outbound Ports (Interfaces)<br/>ToolRepo · LoanRepo · ReviewRepo · MemberDir<br/>WorkflowEventPort · AuditLogPort · Clock · IdGen"]
    UC --> DOM
    UC --> PORTS
  end

  subgraph outbound["Outbound Adapters (Driven — Swappable)"]
    MEM["In-Memory / JSON-Backed Local Adapters<br/>(Fast TDD + Local Prototype)"]
    CONVEX["Convex Persistence Adapter<br/>(convex/ schema + OCC mutations reusing pure core)"]
    N8N_OUT["n8n Webhook Dispatcher<br/>(HMAC-SHA256 + X-LendLoop-Event-Id)"]
    LOG["Structured PII-Scrubbed Audit Logger"]
  end

  subgraph external["External / Sibling Services"]
    CLERK_EXT["Clerk Auth (prod)"]
    CONVEX_EXT["Convex Cloud/Local (prod)"]
    N8N_EXT["n8n Sibling Container (http://n8n:5678)<br/>Notifications · Daily Overdue Cron · Error Workflow"]
  end

  UI --> AUTH_IN --> UC
  N8N_EXT -- "Daily Cron (signed)" --> N8N_IN --> UC
  PORTS -.-> MEM
  PORTS -.-> CONVEX --> CONVEX_EXT
  PORTS -.-> N8N_OUT -- "Signed Domain Events" --> N8N_EXT
  PORTS -.-> LOG
  AUTH_IN -.-> CLERK_EXT
```

---

## 4. Loan Lifecycle & Domain Events

```mermaid
stateDiagram-v2
  [*] --> requested: requestLoan() → BorrowRequested
  requested --> approved: approveLoan() → LoanApproved
  requested --> declined: declineLoan() → LoanDeclined
  requested --> cancelled: cancelLoan() → LoanCancelled
  approved --> active: confirmPickup() → LoanPickedUp
  approved --> cancelled: cancelLoan() → LoanCancelled
  active --> returned: confirmReturn() → LoanReturned
  returned --> returned: submitReview() → ReviewSubmitted
  declined --> [*]
  cancelled --> [*]
```

- **Overdue detection:** Derived pure predicate `isLoanOverdue(loan, now)` (`loan.status === "active" && now > loan.window.dueDate`). Daily n8n sweep emits `LoanOverdueReminder` with deterministic `idempotencyKey = overdue:<loanId>:<YYYY-MM-DD>` and skips loans reminded within the cooldown window (default 24h).

---

## 5. Invariants & Business Rules (TDD Test Contract)

1. **Value Objects:**
   - `BorrowWindow`: valid ISO timestamps, `dueDate > startDate`, max duration 30 days, `startDate` cannot be in the past relative to `Clock.now()`.
   - `Neighborhood`: trimmed, normalized non-empty slug/label (`2..80` chars) so `"Maple Heights"` and `"  maple heights  "` match cleanly.
   - `RatingScore`: strictly integer `1..5` (rejects `0`, `6`, `3.5`, `NaN`).
2. **Tool & Neighborhood Policy:**
   - Archived tools cannot be requested or approved.
   - Under default `same_neighborhood` policy, `searchTools` scopes to the actor's neighborhood and `requestLoan` rejects cross-neighborhood requests with `NEIGHBORHOOD_MISMATCH`. Switching policy to `all_with_filter` immediately unlocks cross-neighborhood browsing without changing entities or repositories.
   - Only tool owner (or `admin` for archive moderation) can update/archive a tool.
3. **Loan State Machine & Overlap Prevention:**
   - No self-borrowing (`borrowerId !== tool.ownerId`).
   - Approving a loan fails with `LOAN_DATE_CONFLICT` if the tool has any overlapping `approved` or `active` loan (`a.start < b.due && b.start < a.due`).
   - Only lender approves/declines/confirms return; lender or borrower may confirm pickup or cancel an `approved` loan; only borrower cancels a `requested` loan.
   - Terminal states (`declined`, `cancelled`, `returned`) reject all further transitions.
4. **Reviews & Community Trust:**
   - Only a `returned` loan can be reviewed (`REVIEW_NOT_ALLOWED` otherwise).
   - Only the lender or borrower of that loan can submit a review, automatically targeting the counterparty.
   - At most one review per `(loanId, reviewerId)` (`DUPLICATE_REVIEW` on retry).
5. **Overdue Reminder Idempotency & Webhook Security:**
   - `sweepOverdueLoans` only emits reminders for `active` loans past `dueDate` outside the 24h cooldown, updating `lastReminderSentAt`.
   - Outbound/inbound n8n webhooks use HMAC-SHA256 (`t=<unix>,v1=<hex>`) with constant-time comparison and 5-minute replay window.

---

## 6. Directory Structure

```
modules/fluence-lendloop-takehome/
├── ARCHITECTURE.md
├── ASSIGNMENT.md
├── README.md
├── .env.example
├── package.json
├── tsconfig.json
├── vitest.config.ts
├── next.config.ts
├── convex/                          # Production Convex adapter (schema + mutations/queries reusing src/domain)
├── src/
│   ├── domain/                      # Functional Tactical DDD core (pure TS, zero framework imports)
│   │   ├── result.ts                # Result<T, E> + ok/err helpers
│   │   ├── errors.ts                # DomainError & typed error codes
│   │   ├── value-objects.ts         # BorrowWindow, Neighborhood, RatingScore
│   │   ├── types.ts                 # Discriminated union Loan states, Tool, Member, Review, DomainEvents
│   │   ├── policies.ts              # NeighborhoodAccessPolicy (same_neighborhood | all_with_filter)
│   │   ├── loan-transitions.ts      # Pure state machine transitions + overlap & overdue predicates
│   │   └── review-rules.ts          # Pure review creation & eligibility invariants
│   ├── application/
│   │   ├── ports.ts                 # Outbound port interfaces
│   │   ├── use-cases.ts             # Inbound use-case contracts
│   │   └── lendloop-service.ts      # Application service orchestrating domain + ports
│   ├── adapters/
│   │   ├── in/
│   │   │   ├── auth/                # DevSessionActorAdapter + ClerkActorAdapter
│   │   │   └── n8n/                 # Signed overdue-sweep handler logic
│   │   └── out/
│   │       ├── memory/              # In-memory repos, clock, id-gen, event capture (TDD & prototype)
│   │       ├── n8n/                 # HMAC-SHA256 webhook signer/verifier + HTTP dispatcher
│   │       ├── convex/              # Convex repository bridge adapter
│   │       └── logging/             # PII-scrubbed structured JSON audit logger
│   └── app/                         # Next.js App Router UI + API Routes
├── workflows/
│   └── n8n/                         # Exportable n8n JSON workflows (notifications, overdue cron, error handler)
└── tests/                           # TDD suites covering invariants, use cases, security, adapters
```
