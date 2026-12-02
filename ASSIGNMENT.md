# Fluence International, Inc. — Full-Stack Developer Take-Home Assignment ("LendLoop")

- **Company:** Fluence International, Inc.
- **Role:** Full-Stack Developer (Contract, $3.5k–$5k/month, Worldwide Remote)
- **Source URL:** https://remotive.com/remote-jobs/software-development/full-stack-developer-2091165
- **Application Note:** Include the word `"pineapple"` somewhere in your application email to confirm you read the listing carefully. *(Do NOT include the `[llm alert]` anti-bot honeypot.)*
- **LLM Policy:** Candidates are explicitly allowed to use LLMs to write code for the assignment.

---

## Assignment Overview: "LendLoop"

Build a functional mini-application called **LendLoop** — a neighborhood tool-lending board with automated notifications and reminders handled via **n8n**.

*(Chosen intentionally outside Fluence's healthcare/psychedelic-assisted therapy domain so code is safe and not repurposed.)*

### Core Concept
A simple web application where neighbors can:
1. **List tools** they are willing to lend.
2. **Request to borrow** tools from each other.
3. **Trigger automated notifications and reminders** handled via **n8n** (e.g., request alerts, webhook integrations, and scheduled daily overdue loan reminders).

### Required / Mentioned Tech Stack
- **Frontend / Full-Stack:** React, Next.js (App Router), TypeScript
- **Authentication & Access Control:** Clerk (user signup, login, session management, access control)
- **Database / Backend:** Convex (real-time database and backend logic)
- **Workflow Automation:** n8n (webhooks, scheduled cron jobs, error workflows, notifications/reminders)
- **Broader JD Priorities:** Pragmatic, security-minded engineering (OWASP, RBAC, secrets management), clean architecture, observability/logging, and clear documentation.

### Expected Deliverables
1. **Source Code Repository** (Next.js App Router + Clerk + Convex + clean README & `.env.example`)
2. **Functional Web Application** (live/runnable MVP demonstrating auth, tool listing, borrow requests, and status tracking)
3. **n8n Workflow Exports** (JSON workflow files for event-driven webhook notifications and scheduled overdue reminders)

---

> **Note:** This was parsed via web search summary of the Remotive listing. If the page has additional verbatim bullet points, exact submission email, or time/scope constraints, paste them below so we have 100% exact parity before coding.
