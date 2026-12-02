import { afterEach, describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { GET as getStateRoute } from "@/app/api/state/route";
import { POST as postToolRoute } from "@/app/api/tools/route";
import { POST as postLoanRoute } from "@/app/api/loans/route";
import { POST as postDevControlsRoute } from "@/app/api/dev/controls/route";
import { POST as postOverdueSweepRoute } from "@/app/api/internal/overdue-sweep/route";
import { signWebhookPayload } from "@/adapters/out/n8n/hmac";
import {
  assertAdminOrDemoAuthorized,
  resolveWebhookSecret,
  sanitizeMemberForClient,
  scopeAuditLogForActor,
  scopeWebhookDeliveriesForActor,
} from "@/domain/security";
import type { Actor, Member } from "@/domain/types";

const SAVED_ENV = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in SAVED_ENV)) delete process.env[key];
  }
  Object.assign(process.env, SAVED_ENV);
});

describe("Security Regression Suite — Issues #1, #2, #3, #4", () => {
  describe("#1 Dev REST APIs must be disabled in Cloud (Clerk + Convex) mode", () => {
    it("returns 404 on dev REST routes when Clerk + Convex env vars are set", async () => {
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY = "pk_test_fake";
      process.env.NEXT_PUBLIC_CONVEX_URL = "https://example.convex.cloud";

      const stateRes = await getStateRoute(
        new NextRequest("http://localhost:3000/api/state", {
          headers: { "x-lendloop-member-id": "mem_admin" },
        }),
      );
      expect(stateRes.status).toBe(404);

      const toolRes = await postToolRoute(
        new NextRequest("http://localhost:3000/api/tools", {
          method: "POST",
          headers: { "content-type": "application/json", "x-lendloop-member-id": "mem_admin" },
          body: JSON.stringify({
            title: "Rogue Drill",
            description: "Bypassed auth",
            category: "power_tools",
            condition: "good",
          }),
        }),
      );
      expect(toolRes.status).toBe(404);

      const loanRes = await postLoanRoute(
        new NextRequest("http://localhost:3000/api/loans", {
          method: "POST",
          headers: { "content-type": "application/json", "x-lendloop-member-id": "mem_bob" },
          body: JSON.stringify({
            toolId: "tool_seed_1",
            startDate: new Date(Date.now() + 86400000).toISOString(),
            dueDate: new Date(Date.now() + 172800000).toISOString(),
          }),
        }),
      );
      expect(loanRes.status).toBe(404);

      const devRes = await postDevControlsRoute(
        new NextRequest("http://localhost:3000/api/dev/controls", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ policy: "all_with_filter" }),
        }),
      );
      expect(devRes.status).toBe(404);
    });
  });

  describe("#2 Admin-only RBAC on global policy & overdue sweep (OWASP A01)", () => {
    const memberActor: Actor = {
      memberId: "mem_bob",
      role: "member",
      neighborhood: { label: "Maple Heights", normalized: "maple heights" },
    };
    const adminActor: Actor = {
      memberId: "mem_admin",
      role: "admin",
      neighborhood: { label: "Maple Heights", normalized: "maple heights" },
    };

    it("forbids regular members from mutating global policy or triggering global sweeps unless demo controls are explicitly enabled", () => {
      const denied = assertAdminOrDemoAuthorized(memberActor, false);
      expect(denied.ok).toBe(false);
      if (!denied.ok) expect(denied.error.code).toBe("FORBIDDEN");

      expect(assertAdminOrDemoAuthorized(adminActor, false).ok).toBe(true);
      expect(assertAdminOrDemoAuthorized(memberActor, true).ok).toBe(true);
    });
  });

  describe("#3 Fail-closed HMAC webhook secret in production / Convex", () => {
    it("returns null instead of a hardcoded fallback when requireConfigured is true", () => {
      expect(resolveWebhookSecret(undefined, { requireConfigured: true })).toBeNull();
      expect(resolveWebhookSecret("   ", { requireConfigured: true })).toBeNull();
      expect(resolveWebhookSecret("real-secret-123", { requireConfigured: true })).toBe(
        "real-secret-123",
      );
    });

    it("rejects signatures forged with the dev default secret when NODE_ENV=production and LENDLOOP_WEBHOOK_SECRET is unset", async () => {
      process.env.NODE_ENV = "production";
      delete process.env.LENDLOOP_WEBHOOK_SECRET;

      const body = JSON.stringify({ trigger: "forged" });
      const forgedSig = signWebhookPayload(body, "dev-local-hmac-secret-change-in-production");
      const res = await postOverdueSweepRoute(
        new NextRequest("http://localhost:3000/api/internal/overdue-sweep", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-lendloop-signature": forgedSig,
          },
          body,
        }),
      );
      expect(res.status).toBe(401);
    });
  });

  describe("#4 PII & privacy scoping on members, webhook deliveries, and audit logs", () => {
    const bob: Actor = {
      memberId: "mem_bob",
      role: "member",
      neighborhood: { label: "Maple Heights", normalized: "maple heights" },
    };
    const admin: Actor = {
      memberId: "mem_admin",
      role: "admin",
      neighborhood: { label: "Maple Heights", normalized: "maple heights" },
    };

    it("strips email from client-facing member projections", () => {
      const member: Member = {
        id: "mem_alice",
        displayName: "Alice Rivera",
        email: "alice@private.local",
        neighborhood: { label: "Maple Heights", normalized: "maple heights" },
        role: "member",
      };
      const pub = sanitizeMemberForClient(member);
      expect("email" in pub).toBe(false);
      expect(pub.displayName).toBe("Alice Rivera");
    });

    it("scopes webhook deliveries to the actor's own events and redacts emails in payloads", () => {
      const deliveries = [
        {
          event: {
            eventId: "evt_1",
            idempotencyKey: "k1",
            type: "loan.requested",
            occurredAt: "2026-12-02T10:00:00.000Z",
            payload: {
              lenderId: "mem_alice",
              borrowerId: "mem_carol",
              lenderEmail: "alice@private.local",
              borrowerEmail: "carol@private.local",
            },
          },
          targetUrl: null,
          delivered: true,
          statusCode: 200,
          signaturePreview: "t=1,v1=abc...",
          timestamp: "2026-12-02T10:00:00.000Z",
        },
        {
          event: {
            eventId: "evt_2",
            idempotencyKey: "k2",
            type: "loan.approved",
            occurredAt: "2026-12-02T11:00:00.000Z",
            payload: {
              lenderId: "mem_alice",
              borrowerId: "mem_bob",
              lenderEmail: "alice@private.local",
              borrowerEmail: "bob@private.local",
            },
          },
          targetUrl: null,
          delivered: true,
          statusCode: 200,
          signaturePreview: "t=2,v1=def...",
          timestamp: "2026-12-02T11:00:00.000Z",
        },
      ];

      const bobVisible = scopeWebhookDeliveriesForActor(deliveries, bob);
      expect(bobVisible).toHaveLength(1);
      expect(bobVisible[0]?.event.eventId).toBe("evt_2");
      expect(bobVisible[0]?.event.payload.lenderEmail).toBeUndefined();
      expect(bobVisible[0]?.event.payload.borrowerEmail).toBeUndefined();

      const adminVisible = scopeWebhookDeliveriesForActor(deliveries, admin);
      expect(adminVisible).toHaveLength(2);
      expect(adminVisible[0]?.event.payload.lenderEmail).toBeUndefined();
    });

    it("scopes audit logs to actor's own entries for members while allowing full visibility for admins", () => {
      const entries = [
        { timestamp: "t1", actorId: "mem_alice", action: "tool.list", resourceType: "tool", resourceId: "t1", outcome: "success" as const },
        { timestamp: "t2", actorId: "mem_bob", action: "loan.request", resourceType: "loan", resourceId: "l1", outcome: "success" as const },
        { timestamp: "t3", actorId: "system:n8n", action: "loan.overdue_sweep", resourceType: "workflow", resourceId: "s1", outcome: "success" as const },
      ];

      const bobAudit = scopeAuditLogForActor(entries, bob);
      expect(bobAudit.map((e) => e.actorId)).toEqual(["mem_bob"]);

      const adminAudit = scopeAuditLogForActor(entries, admin);
      expect(adminAudit).toHaveLength(3);
    });
  });
});
