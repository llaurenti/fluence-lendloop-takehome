import { describe, expect, it } from "vitest";
import { ClerkActorAdapter } from "@/adapters/in/auth/actor-resolver";

describe("ClerkActorAdapter — Auth Boundary Invariants", () => {
  it("returns null when Clerk session has no authenticated userId", async () => {
    const adapter = new ClerkActorAdapter(async () => ({ userId: null }));
    expect(await adapter.resolve()).toBeNull();
  });

  it("maps authenticated Clerk claims to a normalized Actor and safely defaults unknown roles to member", async () => {
    const adapter = new ClerkActorAdapter(async () => ({
      userId: "user_2abc",
      role: "superadmin" as unknown as "member",
      neighborhood: "  Oak   Ridge  ",
    }));

    const actor = await adapter.resolve();
    expect(actor).not.toBeNull();
    expect(actor?.memberId).toBe("user_2abc");
    expect(actor?.role).toBe("member");
    expect(actor?.neighborhood).toEqual({ label: "Oak Ridge", normalized: "oak ridge" });
  });

  it("maps explicit admin role and rejects invalid neighborhood values", async () => {
    const adminAdapter = new ClerkActorAdapter(async () => ({
      userId: "user_mod",
      role: "admin",
      neighborhood: "Maple Heights",
    }));
    const admin = await adminAdapter.resolve();
    expect(admin?.role).toBe("admin");

    const invalidHoodAdapter = new ClerkActorAdapter(async () => ({
      userId: "user_bad",
      neighborhood: "x",
    }));
    expect(await invalidHoodAdapter.resolve()).toBeNull();
  });
});
