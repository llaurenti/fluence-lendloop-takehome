# Adapters Layer (`src/adapters/`)

All framework, database, auth, and network code lives here — never inside `src/domain/` or `src/application/`.

## Inbound (`src/adapters/in/`)
- **`http/`**: Next.js App Router Server Actions and Route Handlers. Thin boundary: validate input shape, resolve `Actor`, call `LendLoopUseCases`, map `DomainError` codes to HTTP status codes.
- **`auth/`**: Maps authentication provider session to domain `Actor`:
  - Phase 1 (prototype): `DevSessionActorAdapter` (local switcher for testing lender vs borrower flows).
  - Phase 2 (production): `ClerkActorAdapter` (verifies Clerk session & role claims).
- **`n8n/`**: `POST /api/internal/overdue-sweep` route handler verifying HMAC-SHA256 signature + timestamp replay window before calling `useCases.sweepOverdueLoans()`.

## Outbound (`src/adapters/out/`)
- **`memory/`** *(Phase 1 — TDD & Local Prototype)*: In-memory `ToolRepository`, `LoanRepository`, `MemberDirectory`, `CapturingWorkflowEventPort`, `InMemoryAuditLog`, `FixedClock`, `SequenceIdGenerator`.
- **`convex/`** *(Phase 2 — Production Persistence)*: Convex schema + mutations/queries implementing the repository ports directly inside Convex's transactional OCC runtime.
- **`n8n/`** *(Phase 1.5 / 2 — Workflow Automation)*: Signed HTTP webhook client (`X-LendLoop-Signature`, `X-LendLoop-Timestamp`, `X-LendLoop-Event-Id`) with timeouts and safe failure isolation.
- **`logging/`**: Structured JSON audit & application logger with PII/secret redaction.
