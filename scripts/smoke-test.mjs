import assert from "node:assert/strict";
import { createHmac } from "node:crypto";

const BASE = process.env.LENDLOOP_BASE_URL || "http://127.0.0.1:3000";
const N8N_BASE = process.env.N8N_BASE_URL || "http://n8n:5678";
const SECRET =
  process.env.LENDLOOP_WEBHOOK_SECRET || "dev-local-hmac-secret-change-in-production";

function sign(rawBody) {
  const ts = Math.floor(Date.now() / 1000);
  const digest = createHmac("sha256", SECRET).update(`${ts}.${rawBody}`, "utf8").digest("hex");
  return `t=${ts},v1=${digest}`;
}

async function req(path, { method = "GET", actor = "mem_bob", body, headers = {} } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      ...(actor ? { "x-lendloop-member-id": actor } : {}),
      ...headers,
    },
    body: body !== undefined ? (typeof body === "string" ? body : JSON.stringify(body)) : undefined,
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}

function futureIso(days) {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

async function main() {
  console.log("Running LendLoop live end-to-end smoke tests against", BASE);

  // 1. Live n8n sibling health check
  const n8nHealth = await fetch(`${N8N_BASE}/healthz`);
  assert.equal(n8nHealth.status, 200, "n8n sibling should be healthy");
  console.log("PASS  n8n sibling container healthy at", N8N_BASE);

  // 2. Neighborhood policy scoping (Maple Heights sees 4 tools, Oak Ridge tool hidden)
  const bobState = await req("/api/state", { actor: "mem_bob" });
  assert.equal(bobState.status, 200);
  assert.equal(bobState.json.neighborhoodPolicy, "same_neighborhood");
  assert.equal(
    bobState.json.tools.every((t) => t.neighborhood.normalized === "maple heights"),
    true,
  );
  console.log(`PASS  same_neighborhood scoping (${bobState.json.tools.length} Maple Heights tools visible to Bob)`);

  // 3. Cross-neighborhood borrow blocked (403 NEIGHBORHOOD_MISMATCH)
  const crossHood = await req("/api/loans", {
    method: "POST",
    actor: "mem_dave",
    body: { toolId: "tool_seed_1", startDate: futureIso(1), dueDate: futureIso(3) },
  });
  assert.equal(crossHood.status, 403);
  assert.equal(crossHood.json.error.code, "NEIGHBORHOOD_MISMATCH");
  console.log("PASS  cross-neighborhood borrow rejected (403 NEIGHBORHOOD_MISMATCH)");

  // 4. Self-borrow blocked (403 SELF_BORROW_FORBIDDEN)
  const selfBorrow = await req("/api/loans", {
    method: "POST",
    actor: "mem_alice",
    body: { toolId: "tool_seed_1", startDate: futureIso(1), dueDate: futureIso(3) },
  });
  assert.equal(selfBorrow.status, 403);
  assert.equal(selfBorrow.json.error.code, "SELF_BORROW_FORBIDDEN");
  console.log("PASS  self-borrow rejected (403 SELF_BORROW_FORBIDDEN)");

  // 5. Full lifecycle + overlap conflict + RBAC return check + post-return review
  const bobReq = await req("/api/loans", {
    method: "POST",
    actor: "mem_bob",
    body: {
      toolId: "tool_seed_1",
      startDate: futureIso(2),
      dueDate: futureIso(5),
      note: "Smoke test deck repair",
    },
  });
  assert.equal(bobReq.status, 201);
  const bobLoanId = bobReq.json.loan.id;

  const carolReq = await req("/api/loans", {
    method: "POST",
    actor: "mem_carol",
    body: {
      toolId: "tool_seed_1",
      startDate: futureIso(3),
      dueDate: futureIso(6),
      note: "Overlapping request",
    },
  });
  assert.equal(carolReq.status, 201);
  const carolLoanId = carolReq.json.loan.id;

  const approved = await req(`/api/loans/${bobLoanId}/action`, {
    method: "POST",
    actor: "mem_alice",
    body: { action: "approve" },
  });
  assert.equal(approved.status, 200);
  assert.equal(approved.json.loan.status, "approved");

  const overlapErr = await req(`/api/loans/${carolLoanId}/action`, {
    method: "POST",
    actor: "mem_alice",
    body: { action: "approve" },
  });
  assert.equal(overlapErr.status, 409);
  assert.equal(overlapErr.json.error.code, "LOAN_DATE_CONFLICT");
  console.log("PASS  overlapping loan approval blocked (409 LOAN_DATE_CONFLICT)");

  const pickup = await req(`/api/loans/${bobLoanId}/action`, {
    method: "POST",
    actor: "mem_bob",
    body: { action: "pickup" },
  });
  assert.equal(pickup.status, 200);
  assert.equal(pickup.json.loan.status, "active");

  const borrowerReturnErr = await req(`/api/loans/${bobLoanId}/action`, {
    method: "POST",
    actor: "mem_bob",
    body: { action: "return" },
  });
  assert.equal(borrowerReturnErr.status, 403);
  console.log("PASS  borrower cannot unilaterally confirm return (403 FORBIDDEN)");

  const returned = await req(`/api/loans/${bobLoanId}/action`, {
    method: "POST",
    actor: "mem_alice",
    body: { action: "return" },
  });
  assert.equal(returned.status, 200);
  assert.equal(returned.json.loan.status, "returned");

  const rev = await req("/api/reviews", {
    method: "POST",
    actor: "mem_alice",
    body: { loanId: bobLoanId, rating: 5, comment: "Returned spotless and right on schedule." },
  });
  assert.equal(rev.status, 201);

  const dupRev = await req("/api/reviews", {
    method: "POST",
    actor: "mem_alice",
    body: { loanId: bobLoanId, rating: 4, comment: "Duplicate attempt" },
  });
  assert.equal(dupRev.status, 409);
  assert.equal(dupRev.json.error.code, "DUPLICATE_REVIEW");
  console.log("PASS  full lifecycle + post-return review + duplicate-review guard verified");

  // 6. HMAC-protected inbound n8n overdue sweep endpoint + idempotency
  const unsigned = await req("/api/internal/overdue-sweep", {
    method: "POST",
    actor: null,
    body: JSON.stringify({ trigger: "unauthenticated" }),
  });
  assert.equal(unsigned.status, 401);
  console.log("PASS  unsigned /api/internal/overdue-sweep rejected (401 UNAUTHORIZED)");

  const rawSweep = JSON.stringify({ trigger: "n8n_smoke_cron" });
  const firstSweep = await req("/api/internal/overdue-sweep", {
    method: "POST",
    actor: null,
    body: rawSweep,
    headers: { "x-lendloop-signature": sign(rawSweep) },
  });
  assert.equal(firstSweep.status, 200);
  assert.equal(firstSweep.json.sweep.remindersSent, 1);
  assert.deepEqual(firstSweep.json.sweep.remindedLoanIds, ["loan_seed_overdue"]);

  const secondSweep = await req("/api/internal/overdue-sweep", {
    method: "POST",
    actor: null,
    body: rawSweep,
    headers: { "x-lendloop-signature": sign(rawSweep) },
  });
  assert.equal(secondSweep.status, 200);
  assert.equal(secondSweep.json.sweep.remindersSent, 0);
  assert.equal(secondSweep.json.sweep.skippedCooldown, 1);
  console.log("PASS  signed /api/internal/overdue-sweep sent 1 reminder, then skipped duplicate via 24h cooldown");

  console.log("\nALL LIVE SMOKE TESTS PASSED!");
}

main().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
