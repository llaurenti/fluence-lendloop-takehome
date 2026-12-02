import type { AuditEntry, AuditLogPort } from "@/application/ports";

const SENSITIVE_KEY_PATTERN =
  /(secret|token|password|authorization|cookie|api_?key|signing_?key|private_?key)/i;

function scrubMetadata(
  metadata?: Record<string, unknown>,
): Record<string, unknown> | undefined {
  if (!metadata) return undefined;
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(metadata)) {
    clean[k] = SENSITIVE_KEY_PATTERN.test(k) ? "[REDACTED]" : v;
  }
  return clean;
}

export class StructuredAuditLogger implements AuditLogPort {
  public readonly entries: AuditEntry[] = [];

  constructor(private readonly emitStdout = true) {}

  async record(entry: AuditEntry): Promise<void> {
    const safe: AuditEntry = {
      ...entry,
      metadata: scrubMetadata(entry.metadata),
    };
    this.entries.unshift(safe);
    if (this.entries.length > 100) this.entries.length = 100;

    if (this.emitStdout) {
      console.info(JSON.stringify({ level: "audit", ...safe }));
    }
  }
}
