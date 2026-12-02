import type { MemberDirectory } from "@/application/ports";
import type { Actor } from "@/domain/types";
import { createNeighborhood } from "@/domain/value-objects";

export interface ActorResolver {
  resolve(headers: Headers): Promise<Actor | null>;
}

/**
 * Phase 1 Local/Prototype Auth Adapter:
 * Resolves the active demo neighbor via `x-lendloop-member-id` header
 * (or defaults to Alice for initial browser visits).
 */
export class DevSessionActorAdapter implements ActorResolver {
  constructor(
    private readonly members: MemberDirectory,
    private readonly defaultMemberId = "mem_alice",
  ) {}

  async resolve(headers: Headers): Promise<Actor | null> {
    const requestedId = headers.get("x-lendloop-member-id")?.trim() || this.defaultMemberId;
    const member = await this.members.findById(requestedId);
    if (!member) return null;
    return {
      memberId: member.id,
      role: member.role,
      neighborhood: member.neighborhood,
    };
  }
}

/**
 * Phase 2 Production Auth Adapter (Clerk):
 * Isolated behind ActorResolver so swapping from DevSession -> Clerk
 * requires zero changes in domain or application use cases.
 */
export interface ClerkAuthClaims {
  readonly userId: string | null;
  readonly role?: "member" | "admin";
  readonly neighborhood?: string;
}

export class ClerkActorAdapter implements ActorResolver {
  constructor(private readonly readClerkClaims: () => Promise<ClerkAuthClaims>) {}

  async resolve(): Promise<Actor | null> {
    const claims = await this.readClerkClaims();
    if (!claims.userId) return null;

    const hood = createNeighborhood(claims.neighborhood ?? "Maple Heights");
    if (!hood.ok) return null;

    return {
      memberId: claims.userId,
      role: claims.role === "admin" ? "admin" : "member",
      neighborhood: hood.value,
    };
  }
}
