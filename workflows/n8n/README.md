# n8n Workflows (`workflows/n8n/`)

Exportable n8n workflow definitions running in self-hosted n8n (`docker-compose.n8n.yml` or `agent-sandbox --n8n`).

## Exported Workflows
1. **`01-loan-lifecycle-notifications.json`**
   - **Trigger:** Webhook (`POST /webhook/lendloop-events`)
   - **Security:** Verifies `X-LendLoop-Signature` (hex-validated HMAC-SHA256 over `${timestamp}.${rawBody}` with `timingSafeEqual` and 5-minute replay window).
   - **Action:** Formats neighbor notification by event type; if `NOTIFICATION_SINK_URL` is set, dispatches via `Dispatch Notification` HTTP Request node (e.g., Resend/Slack/webhook sink), then responds `200 OK`.
2. **`02-daily-overdue-reminders.json`**
   - **Trigger:** Schedule Trigger (daily at 09:00 local)
   - **Action:** Signs and calls `POST /api/internal/overdue-sweep` (compatible with both Next.js and Convex `http.ts`).
3. **`03-error-handler.json`**
   - **Trigger:** n8n Error Trigger
   - **Action:** Redacts secrets/tokens from failure payloads and formats a structured alert. *(After importing all 3 workflows, bind Workflow 03 in the **Settings → Error Workflow** dropdown of Workflows 01 and 02.)*
