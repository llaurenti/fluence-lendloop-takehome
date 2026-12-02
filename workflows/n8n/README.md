# n8n Workflows (`workflows/n8n/`)

Exportable n8n workflow definitions running in the sandbox sibling container (`http://n8n:5678` internally, `http://127.0.0.1:5678` on host).

## Planned Workflows
1. **`01-loan-lifecycle-notifications.json`**
   - **Trigger:** Webhook (`POST /webhook/lendloop-events`)
   - **Security:** Verifies `X-LendLoop-Signature` (HMAC-SHA256 over `${timestamp}.${rawBody}`) and timestamp skew.
   - **Routing:** Switches on `type` (`loan.requested`, `loan.approved`, `loan.declined`, `loan.returned`) -> formats human-readable notification -> sends via configured channel (email / webhook sink).
2. **`02-daily-overdue-reminders.json`**
   - **Trigger:** Schedule Trigger (daily at 09:00 local)
   - **Action:** Calls LendLoop `POST http://agent:3000/api/internal/overdue-sweep` with signed HMAC headers -> LendLoop identifies eligible overdue loans and emits `loan.overdue_reminder` events (or returns reminder payloads) deduplicated by `idempotencyKey`.
3. **`03-error-handler.json`**
   - **Trigger:** n8n Error Trigger (linked to workflows 01 & 02)
   - **Action:** Captures workflow/node failure metadata (with secrets redacted) and logs/dispatches an alert so failed notifications or cron sweeps never fail silently.
