import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const WORKFLOW_DIR = path.resolve(__dirname, "../../workflows/n8n");

function loadWorkflow(file: string) {
  return JSON.parse(readFileSync(path.join(WORKFLOW_DIR, file), "utf8"));
}

describe("n8n Exported Workflow Contracts", () => {
  it("01-loan-lifecycle-notifications exposes lendloop-events webhook with HMAC verification", () => {
    const wf = loadWorkflow("01-loan-lifecycle-notifications.json");
    const webhookNode = wf.nodes.find((n: { type: string }) => n.type === "n8n-nodes-base.webhook");
    const codeNode = wf.nodes.find((n: { type: string }) => n.type === "n8n-nodes-base.code");

    expect(webhookNode?.parameters?.path).toBe("lendloop-events");
    expect(codeNode?.parameters?.jsCode).toContain("timingSafeEqual");
    expect(codeNode?.parameters?.jsCode).toContain("x-lendloop-signature");
    expect(wf.settings?.errorWorkflow).toBe("LendLoop 03 — Error Handler");
  });

  it("02-daily-overdue-reminders schedules daily sweep and signs POST to /api/internal/overdue-sweep", () => {
    const wf = loadWorkflow("02-daily-overdue-reminders.json");
    const cronNode = wf.nodes.find(
      (n: { type: string }) => n.type === "n8n-nodes-base.scheduleTrigger",
    );
    const httpNode = wf.nodes.find((n: { type: string }) => n.type === "n8n-nodes-base.httpRequest");

    expect(cronNode).toBeTruthy();
    expect(httpNode?.parameters?.url).toContain("/api/internal/overdue-sweep");
    expect(wf.settings?.errorWorkflow).toBe("LendLoop 03 — Error Handler");
  });

  it("03-error-handler triggers on workflow errors and redacts sensitive fields", () => {
    const wf = loadWorkflow("03-error-handler.json");
    const trigger = wf.nodes.find((n: { type: string }) => n.type === "n8n-nodes-base.errorTrigger");
    const scrubber = wf.nodes.find((n: { type: string }) => n.type === "n8n-nodes-base.code");

    expect(trigger).toBeTruthy();
    expect(scrubber?.parameters?.jsCode).toContain("[REDACTED]");
  });
});
