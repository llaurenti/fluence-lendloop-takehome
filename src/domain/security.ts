import { domainError, type DomainError } from "./errors";
import { err, ok, type Result } from "./result";
import type { Actor, Member } from "./types";

const DEV_FALLBACK_WEBHOOK_SECRET = "dev-local-hmac-secret-change-in-production";

/**
 * #2 OWASP A01 — Restricts global config mutations and manual overdue sweeps to
 * admins unless explicit demo controls are opted in via environment variable.
 */
export function assertAdminOrDemoAuthorized(
  actor: Actor,
  allowDemoControls: boolean,
): Result<void, DomainError> {
  if (actor.role === "admin" || allowDemoControls) {
    return ok(undefined);
  }
  return err(
    domainError(
      "FORBIDDEN",
      "Admin privileges are required to modify global policy or trigger overdue sweeps.",
    ),
  );
}

/**
 * #3 Fail-closed HMAC secret resolution.
 * In Convex and production Next.js, never fall back to the public dev string.
 */
export function resolveWebhookSecret(
  envSecret: string | undefined,
  opts: { readonly requireConfigured: boolean },
): string | null {
  const trimmed = envSecret?.trim();
  if (trimmed) return trimmed;
  if (opts.requireConfigured) return null;
  return DEV_FALLBACK_WEBHOOK_SECRET;
}

/**
 * #4 PII Hygiene — Strips private email addresses from client-facing member cards.
 */
export function sanitizeMemberForClient<T extends Pick<Member, "id" | "displayName" | "neighborhood" | "role"> & { email?: string }>(
  member: T,
): Omit<T, "email"> {
  const { email: _redacted, ...rest } = member;
  return rest;
}

const PII_PAYLOAD_KEYS = new Set(["lenderEmail", "borrowerEmail", "email", "recipientEmail"]);

function redactPayloadPii(payload: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(payload)) {
    if (PII_PAYLOAD_KEYS.has(k)) continue;
    clean[k] = v;
  }
  return clean;
}

export interface ScopableWebhookDelivery {
  readonly event: {
    readonly eventId: string;
    readonly idempotencyKey: string;
    readonly type: string;
    readonly occurredAt: string;
    readonly payload: Record<string, unknown>;
  };
  readonly targetUrl: string | null;
  readonly delivered: boolean;
  readonly statusCode: number | null;
  readonly error?: string;
  readonly signaturePreview: string;
  readonly timestamp: string;
}

/**
 * #4 Privacy Scoping — Members only see webhook events involving themselves,
 * and email addresses are stripped from UI-visible payloads for all roles.
 */
export function scopeWebhookDeliveriesForActor<T extends ScopableWebhookDelivery>(
  deliveries: readonly T[],
  actor: Actor,
): T[] {
  return deliveries
    .filter((d) => {
      if (actor.role === "admin") return true;
      const p = d.event.payload;
      return (
        p.lenderId === actor.memberId ||
        p.borrowerId === actor.memberId ||
        p.reviewerId === actor.memberId ||
        p.revieweeId === actor.memberId
      );
    })
    .map((d) => ({
      ...d,
      event: {
        ...d.event,
        payload: redactPayloadPii(d.event.payload),
      },
    }));
}

export interface ScopableAuditEntry {
  readonly timestamp: string;
  readonly actorId: string;
  readonly action: string;
  readonly resourceType: string;
  readonly resourceId: string;
  readonly outcome: "success" | "denied" | "error";
  readonly metadata?: Record<string, unknown>;
}

/**
 * #4 Privacy Scoping — Regular members only see their own audit entries;
 * admins see the full audit trail.
 */
export function scopeAuditLogForActor<T extends ScopableAuditEntry>(
  entries: readonly T[],
  actor: Actor,
): T[] {
  if (actor.role === "admin") return [...entries];
  return entries.filter((e) => e.actorId === actor.memberId);
}
