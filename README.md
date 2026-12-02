# LendLoop — Neighborhood Tool-Lending Board

Built for the **Fluence International, Inc. Full-Stack Developer** take-home assignment.

LendLoop is a hyperlocal neighborhood tool-lending board built with **Next.js (App Router) + TypeScript + Tailwind CSS**, structured using **Functional Tactical DDD + Hexagonal (Ports & Adapters)** architecture, ready for **Clerk** + **Convex**, and wired to **n8n** for HMAC-signed domain event notifications and daily overdue loan reminders.

---

## Architecture Highlights

See [ARCHITECTURE.md](ARCHITECTURE.md) for full diagrams and invariants.

- **Functional Tactical DDD (Single Bounded Context):**
  - Value Objects (`Neighborhood`, `BorrowWindow`, `RatingScore`) enforce validation at the boundary.
  - Discriminated Union loan states (`RequestedLoan | ApprovedLoan | ActiveLoan | ReturnedLoan | DeclinedLoan | CancelledLoan`) make invalid status/timestamp states unrepresentable.
  - Pure transition functions return `Result<{ loan, events }, DomainError>` with zero framework imports — the exact same code runs in millisecond Vitest unit tests, local prototype mode, and inside Convex OCC mutations ([convex/lendloop.ts](convex/lendloop.ts)).
- **Ports & Adapters (Independently Evolvable Layers):**
  - `src/domain/` & `src/application/` depend strictly on outbound interfaces (`ToolRepository`, `LoanRepository`, `ReviewRepository`, `MemberDirectory`, `WorkflowEventPort`, `AuditLogPort`, `Clock`, `IdGenerator`).
  - **Neighborhood Scoping Policy (`NeighborhoodAccessPolicy`):** Defaults to `same_neighborhood` (Stage 1) and flips cleanly to `all_with_filter` (Stage 2) via config/policy without touching entities or repositories.
  - **Post-Return Trust & Reviews:** Enforces returned-only, counterparty-only, single-review-per-actor, integer `1..5` scoring.
- **Security & Automation:**
  - Defense-in-depth RBAC/ownership checks inside every application use case (OWASP A01).
  - Outbound n8n domain events & inbound daily overdue-sweep calls use **HMAC-SHA256** (`X-LendLoop-Signature: t=<unix>,v1=<hex>`) with constant-time verification and a 5-minute replay window.
  - Daily overdue reminders use deterministic idempotency keys (`overdue:<loanId>:<YYYY-MM-DD>`) + 24-hour cooldown so borrowers are never spammed.
  - PII/secret-scrubbed structured JSON audit logging.

---

## Running Locally (Inside `agent-sandbox`)

```bash
# 1. Start the hardened sandbox with n8n sibling
modules/agent-sandbox/bin/agent-sandbox up -C modules/fluence-lendloop-takehome --n8n

# 2. Run typecheck + TDD invariant suite
modules/agent-sandbox/bin/agent-sandbox exec -C modules/fluence-lendloop-takehome -- npm run typecheck
modules/agent-sandbox/bin/agent-sandbox exec -C modules/fluence-lendloop-takehome -- npm test

# 3. Start Next.js App Router dev server (accessible on http://127.0.0.1:3000)
modules/agent-sandbox/bin/agent-sandbox exec -C modules/fluence-lendloop-takehome -- npm run dev
```

n8n UI is available at `http://127.0.0.1:5678` (and internally from the app at `http://n8n:5678`).

## n8n Workflows

Importable workflow exports live under `workflows/n8n/`:
1. [01-loan-lifecycle-notifications.json](workflows/n8n/01-loan-lifecycle-notifications.json) — Verifies HMAC-SHA256 signature on `POST /webhook/lendloop-events` and formats neighbor notifications.
2. [02-daily-overdue-reminders.json](workflows/n8n/02-daily-overdue-reminders.json) — Daily 09:00 cron signing and invoking `POST /api/internal/overdue-sweep`.
3. [03-error-handler.json](workflows/n8n/03-error-handler.json) — Global n8n Error Trigger workflow that redacts secrets from failure payloads before alerting.

## Switching to Production Adapters (Clerk + Convex)

Copy `.env.example` to `.env.local` and set:
- `LENDLOOP_AUTH_ADAPTER=clerk` + `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY`
- `LENDLOOP_STORAGE_ADAPTER=convex` + `NEXT_PUBLIC_CONVEX_URL` (deploy `convex/schema.ts` + `convex/lendloop.ts` via `npx convex deploy`)
- `N8N_WEBHOOK_URL` + `LENDLOOP_WEBHOOK_SECRET`
