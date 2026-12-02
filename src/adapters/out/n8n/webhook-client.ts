import type { WorkflowEventPort } from "@/application/ports";
import type { DomainEvent } from "@/domain/types";
import { signWebhookPayload } from "./hmac";

export interface WebhookDeliveryRecord {
  readonly event: DomainEvent;
  readonly targetUrl: string | null;
  readonly delivered: boolean;
  readonly statusCode: number | null;
  readonly error?: string;
  readonly signaturePreview: string;
  readonly timestamp: string;
}

export class N8nWebhookEventPort implements WorkflowEventPort {
  public readonly deliveries: WebhookDeliveryRecord[] = [];

  constructor(
    private readonly webhookUrl: string | undefined,
    private readonly signingSecret: string,
    private readonly timeoutMs = 4000,
  ) {}

  async publish(event: DomainEvent): Promise<void> {
    const rawBody = JSON.stringify(event);
    const ts = Math.floor(Date.now() / 1000);
    const signature = signWebhookPayload(rawBody, this.signingSecret, ts);
    const signaturePreview = `${signature.slice(0, 26)}...`;

    if (!this.webhookUrl) {
      this.deliveries.unshift({
        event,
        targetUrl: null,
        delivered: false,
        statusCode: null,
        error: "N8N_WEBHOOK_URL not configured (captured locally)",
        signaturePreview,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);

    try {
      const res = await fetch(this.webhookUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-lendloop-signature": signature,
          "x-lendloop-event-id": event.eventId,
          "x-lendloop-idempotency-key": event.idempotencyKey,
        },
        body: rawBody,
        signal: controller.signal,
      });

      this.deliveries.unshift({
        event,
        targetUrl: this.webhookUrl,
        delivered: res.ok,
        statusCode: res.status,
        error: res.ok ? undefined : `HTTP ${res.status}`,
        signaturePreview,
        timestamp: new Date().toISOString(),
      });

      if (!res.ok) {
        throw new Error(`n8n webhook returned HTTP ${res.status}`);
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "webhook_network_error";
      const alreadyLogged = this.deliveries[0]?.event.eventId === event.eventId;
      if (!alreadyLogged) {
        this.deliveries.unshift({
          event,
          targetUrl: this.webhookUrl,
          delivered: false,
          statusCode: null,
          error: message,
          signaturePreview,
          timestamp: new Date().toISOString(),
        });
      }
      throw err;
    } finally {
      clearTimeout(timer);
      if (this.deliveries.length > 50) {
        this.deliveries.length = 50;
      }
    }
  }
}
