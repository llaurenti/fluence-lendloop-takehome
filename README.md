# LendLoop — Neighborhood Tool-Lending Board

Built for the **Fluence International, Inc. Full-Stack Developer** take-home assignment.

LendLoop is a hyperlocal neighborhood tool-lending board built with **Next.js 15 (App Router) + TypeScript + Tailwind CSS**, structured using **Functional Tactical DDD + Hexagonal (Ports & Adapters)** architecture, wired with **Clerk + Convex** for real-time production deployment, and integrated with **n8n** for HMAC-signed domain event notifications and daily overdue loan reminders.

---

## Architecture Highlights

See [ARCHITECTURE.md](ARCHITECTURE.md) for full diagrams, invariants, and state transitions.

- **Functional Tactical DDD (Single Bounded Context):**
  - Value Objects (`Neighborhood`, `BorrowWindow`, `RatingScore`) enforce validation at the boundary.
  - Discriminated Union loan states (`RequestedLoan | ApprovedLoan | ActiveLoan | ReturnedLoan | DeclinedLoan | CancelledLoan`) make invalid status/timestamp states unrepresentable.
  - Pure transition functions return `Result<{ loan, events }, DomainError>` with zero framework imports — the exact same code runs in millisecond Vitest unit tests, local Dev/Memory mode, and inside **Convex ACID/OCC mutations** ([convex/lendloop.ts](convex/lendloop.ts)).
- **Ports & Adapters (Dual-Mode Runtime):**
  - **Mode A (Zero-Config Local / CI):** Runs immediately with in-memory repositories + local neighbor switcher (`LENDLOOP_AUTH_ADAPTER=dev`), ideal for TDD and local n8n testing.
  - **Mode B (Production Cloud — Clerk + Convex):** Automatically activates when `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` and `NEXT_PUBLIC_CONVEX_URL` are set — using `<ClerkProvider>` + `<ConvexProviderWithClerk>`, strict Clerk JWT RBAC, reactive real-time queries, and transactional OCC overlap prevention.
- **Neighborhood Scoping Policy (`NeighborhoodAccessPolicy`):** Defaults to `same_neighborhood` and transitions cleanly to `all_with_filter` via a single policy switch without touching domain entities or repositories.
- **Post-Return Trust & Reviews:** Enforces returned-only, counterparty-only, single-review-per-actor, integer `1..5` scoring.
- **Security & Automation:**
  - Defense-in-depth RBAC/ownership checks inside every use case & Convex mutation (OWASP A01).
  - Outbound n8n domain events & inbound daily overdue-sweep calls use **HMAC-SHA256** (`X-LendLoop-Signature: t=<unix>,v1=<hex>`) with constant-time verification and a 5-minute replay window.
  - Daily overdue reminders use deterministic idempotency keys (`overdue:<loanId>:<YYYY-MM-DD>`) + 24-hour cooldown so borrowers are never spammed.

---

## Live Proof & Screenshots

| Tool Board (`same_neighborhood`) | Loans Lifecycle & Overdue Detection |
|---|---|
| ![Tool Board](docs/screenshots/01-tool-board.png) | ![Loans Lifecycle](docs/screenshots/02-loans-lifecycle.png) |

| Post-Return Trust & Reviews | Live n8n HMAC `200 OK` Deliveries & Audit Log |
|---|---|
| ![Trust & Reviews](docs/screenshots/03-trust-reviews.png) | ![n8n & Audit](docs/screenshots/04-n8n-automation-audit.png) |

---

## Quick Start (Local Zero-Config + Self-Hosted n8n)

```bash
# 1. Install dependencies & run TDD suite (31 invariant & contract tests)
npm install
npm test
npm run typecheck

# 2. (Optional) Start self-hosted n8n locally
docker compose -f docker-compose.n8n.yml up -d
# Open http://localhost:5678, import workflows/n8n/*.json, and click Publish on 01 & 02

# 3. Start LendLoop pointing at local n8n
N8N_WEBHOOK_URL=http://localhost:5678/webhook/lendloop-events npm run dev
# Open http://localhost:3000
```

Run the live end-to-end smoke test (verifies neighborhood scoping, overlap conflicts, RBAC, post-return reviews, HMAC 401 rejection, and 24h reminder cooldown):

```bash
N8N_BASE_URL=http://localhost:5678 node scripts/smoke-test.mjs
```

---

## Deploying Free-Tier Production (Clerk + Convex + Vercel)

1. **Clerk (Auth):**
   - Create a free Clerk application.
   - Go to **Configure → JWT Templates → New Template → Convex** (keep the name exactly **`convex`**).
   - Copy the **Issuer URL** (e.g., `https://your-app.clerk.accounts.dev`), Publishable Key, and Secret Key.
2. **Convex (Real-Time Backend):**
   ```bash
   npx convex dev --once
   npx convex env set CLERK_JWT_ISSUER_DOMAIN https://your-app.clerk.accounts.dev
   npx convex env set LENDLOOP_WEBHOOK_SECRET <strong-random-secret>
   # Optional: set N8N_WEBHOOK_URL if pointing at a reachable n8n instance;
   # when unset, LendLoop still signs & captures every event in the n8n & Audit tab.
   npx convex deploy
   ```
3. **Vercel (Frontend):**
   - Import this repository into Vercel and set:
     - `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
     - `CLERK_SECRET_KEY`
     - `NEXT_PUBLIC_CONVEX_URL`
     - `LENDLOOP_WEBHOOK_SECRET`
   - Deploy! On first Clerk sign-in, `ensureMember` initializes the user in `Maple Heights` and seeds sample neighborhood tools automatically. Use the header neighborhood selector (`Maple Heights` ↔ `Oak Ridge`) or two browser sessions to explore neighborhood scoping and two-party lending under strict RBAC.

---

## Exported n8n Workflows (`workflows/n8n/`)

1. [01-loan-lifecycle-notifications.json](workflows/n8n/01-loan-lifecycle-notifications.json) — Verifies `X-LendLoop-Signature` HMAC-SHA256 (`timingSafeEqual`) on `POST /webhook/lendloop-events` and formats neighbor notifications.
2. [02-daily-overdue-reminders.json](workflows/n8n/02-daily-overdue-reminders.json) — Daily 09:00 cron signing and invoking `POST /api/internal/overdue-sweep` (compatible with both Next.js API and Convex `http.ts`).
3. [03-error-handler.json](workflows/n8n/03-error-handler.json) — Global n8n Error Trigger workflow that redacts secrets from failure payloads before alerting.
