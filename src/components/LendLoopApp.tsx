"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  Clock,
  MapPin,
  Plus,
  RefreshCw,
  ShieldCheck,
  Star,
  Webhook,
  Wrench,
} from "lucide-react";

type ToolCategory = "power_tools" | "hand_tools" | "garden" | "automotive" | "kitchen" | "other";
type ToolCondition = "excellent" | "good" | "fair";
type NeighborhoodPolicy = "same_neighborhood" | "all_with_filter";

interface NeighborhoodVO {
  label: string;
  normalized: string;
}

interface MemberView {
  id: string;
  displayName: string;
  email: string;
  neighborhood: NeighborhoodVO;
  role: "member" | "admin";
  averageRating: number | null;
  reviewCount: number;
  reviews: Array<{
    id: string;
    loanId: string;
    reviewerName: string;
    toolTitle: string;
    rating: number;
    comment: string;
    createdAt: string;
  }>;
}

interface ToolView {
  id: string;
  ownerId: string;
  ownerName: string;
  ownerRating: number | null;
  ownerReviewCount: number;
  title: string;
  description: string;
  category: ToolCategory;
  condition: ToolCondition;
  neighborhood: NeighborhoodVO;
  status: "available" | "archived";
  createdAt: string;
}

interface LoanView {
  id: string;
  toolId: string;
  toolTitle: string;
  lenderId: string;
  lenderName: string;
  borrowerId: string;
  borrowerName: string;
  window: { startDate: string; dueDate: string };
  status: "requested" | "approved" | "active" | "returned" | "declined" | "cancelled";
  note?: string;
  overdue: boolean;
  lastReminderSentAt?: string;
  actorAlreadyReviewed: boolean;
}

interface WebhookDelivery {
  event: {
    eventId: string;
    idempotencyKey: string;
    type: string;
    occurredAt: string;
    payload: Record<string, unknown>;
  };
  targetUrl: string | null;
  delivered: boolean;
  statusCode: number | null;
  error?: string;
  signaturePreview: string;
  timestamp: string;
}

interface AuditEntry {
  timestamp: string;
  actorId: string;
  action: string;
  resourceType: string;
  resourceId: string;
  outcome: "success" | "denied" | "error";
  metadata?: Record<string, unknown>;
}

interface AppState {
  actor: { memberId: string; role: "member" | "admin"; neighborhood: NeighborhoodVO };
  neighborhoodPolicy: NeighborhoodPolicy;
  authAdapter: string;
  storageAdapter: string;
  members: MemberView[];
  tools: ToolView[];
  loans: LoanView[];
  webhookDeliveries: WebhookDelivery[];
  auditLog: AuditEntry[];
}

const CATEGORY_LABELS: Record<ToolCategory, string> = {
  power_tools: "Power Tools",
  hand_tools: "Hand Tools",
  garden: "Garden & Yard",
  automotive: "Automotive",
  kitchen: "Kitchen",
  other: "Other",
};

const STATUS_BADGE: Record<LoanView["status"], string> = {
  requested: "bg-amber-100 text-amber-800 border-amber-200",
  approved: "bg-sky-100 text-sky-800 border-sky-200",
  active: "bg-emerald-100 text-emerald-800 border-emerald-200",
  returned: "bg-slate-200 text-slate-700 border-slate-300",
  declined: "bg-rose-100 text-rose-800 border-rose-200",
  cancelled: "bg-slate-100 text-slate-500 border-slate-200",
};

function isoDatePlusDays(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return d.toISOString().slice(0, 10);
}

export default function LendLoopApp() {
  const [actorId, setActorId] = useState("mem_bob");
  const [tab, setTab] = useState<"board" | "loans" | "trust" | "automation">("board");
  const [state, setState] = useState<AppState | null>(null);
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<string>("");
  const [banner, setBanner] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // List tool form
  const [showListForm, setShowListForm] = useState(false);
  const [newTitle, setNewTitle] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [newCategory, setNewCategory] = useState<ToolCategory>("power_tools");
  const [newCondition, setNewCondition] = useState<ToolCondition>("excellent");

  // Borrow request modal
  const [borrowTarget, setBorrowTarget] = useState<ToolView | null>(null);
  const [startDate, setStartDate] = useState(isoDatePlusDays(1));
  const [dueDate, setDueDate] = useState(isoDatePlusDays(4));
  const [borrowNote, setBorrowNote] = useState("");

  // Review inline state
  const [reviewTargetLoanId, setReviewTargetLoanId] = useState<string | null>(null);
  const [reviewRating, setReviewRating] = useState<number>(5);
  const [reviewComment, setReviewComment] = useState<string>("");

  const loadState = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (categoryFilter) params.set("category", categoryFilter);
    const res = await fetch(`/api/state?${params.toString()}`, {
      headers: { "x-lendloop-member-id": actorId },
      cache: "no-store",
    });
    if (res.ok) {
      setState(await res.json());
    }
  }, [actorId, search, categoryFilter]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  async function apiCall(url: string, init: RequestInit, successMsg: string) {
    setBusy(true);
    setBanner(null);
    try {
      const res = await fetch(url, {
        ...init,
        headers: {
          "content-type": "application/json",
          "x-lendloop-member-id": actorId,
          ...(init.headers ?? {}),
        },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        const msg = json?.error
          ? `[${json.error.code}] ${json.error.message}`
          : `Request failed (HTTP ${res.status})`;
        setBanner({ kind: "err", text: msg });
        return null;
      }
      setBanner({ kind: "ok", text: successMsg });
      await loadState();
      return json;
    } finally {
      setBusy(false);
    }
  }

  async function handleListTool(e: React.FormEvent) {
    e.preventDefault();
    const out = await apiCall(
      "/api/tools",
      {
        method: "POST",
        body: JSON.stringify({
          title: newTitle,
          description: newDesc,
          category: newCategory,
          condition: newCondition,
        }),
      },
      `Listed "${newTitle}" in your neighborhood board.`,
    );
    if (out) {
      setNewTitle("");
      setNewDesc("");
      setShowListForm(false);
    }
  }

  async function handleBorrowSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!borrowTarget) return;
    const out = await apiCall(
      "/api/loans",
      {
        method: "POST",
        body: JSON.stringify({
          toolId: borrowTarget.id,
          startDate: `${startDate}T12:00:00.000Z`,
          dueDate: `${dueDate}T12:00:00.000Z`,
          note: borrowNote || undefined,
        }),
      },
      `Borrow request sent for "${borrowTarget.title}" (n8n webhook dispatched).`,
    );
    if (out) {
      setBorrowTarget(null);
      setBorrowNote("");
    }
  }

  async function handleLoanAction(
    loanId: string,
    action: "approve" | "decline" | "cancel" | "pickup" | "return",
  ) {
    await apiCall(
      `/api/loans/${loanId}/action`,
      { method: "POST", body: JSON.stringify({ action }) },
      `Loan ${action} completed and domain event emitted.`,
    );
  }

  async function handleReviewSubmit(e: React.FormEvent, loanId: string) {
    e.preventDefault();
    const out = await apiCall(
      "/api/reviews",
      {
        method: "POST",
        body: JSON.stringify({ loanId, rating: reviewRating, comment: reviewComment }),
      },
      "Post-return review submitted!",
    );
    if (out) {
      setReviewTargetLoanId(null);
      setReviewComment("");
      setReviewRating(5);
    }
  }

  async function togglePolicy() {
    if (!state) return;
    const next: NeighborhoodPolicy =
      state.neighborhoodPolicy === "same_neighborhood" ? "all_with_filter" : "same_neighborhood";
    await apiCall(
      "/api/dev/controls",
      { method: "POST", body: JSON.stringify({ policy: next }) },
      `Neighborhood policy switched to "${next}".`,
    );
  }

  async function triggerOverdueSweep() {
    const out = await apiCall(
      "/api/dev/controls",
      { method: "POST", body: JSON.stringify({ action: "trigger_overdue_sweep" }) },
      "Signed overdue sweep executed.",
    );
    if (out?.sweep) {
      setBanner({
        kind: "ok",
        text: `Overdue sweep finished: ${out.sweep.remindersSent} reminder(s) sent, ${out.sweep.skippedCooldown} skipped by 24h cooldown.`,
      });
    }
  }

  const activeMember = state?.members.find((m) => m.id === actorId);
  const lenderLoans = state?.loans.filter((l) => l.lenderId === actorId) ?? [];
  const borrowerLoans = state?.loans.filter((l) => l.borrowerId === actorId) ?? [];

  return (
    <div className="min-h-screen bg-slate-50">
      {/* Top Navigation */}
      <header className="border-b border-slate-200 bg-white sticky top-0 z-20">
        <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
              <Wrench className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-bold tracking-tight text-slate-900">LendLoop</h1>
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  {activeMember?.neighborhood.label ?? "Loading..."}
                </span>
              </div>
              <p className="text-xs text-slate-500">
                Neighborhood Tool-Lending Board · Functional DDD + n8n
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {state && (
              <button
                type="button"
                onClick={togglePolicy}
                disabled={busy}
                className="text-xs font-medium px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-700 flex items-center gap-1.5 transition"
                title="Toggle Stage 1 (same_neighborhood) vs Stage 2 (all_with_filter) policy"
              >
                <MapPin className="h-3.5 w-3.5 text-emerald-600" />
                Policy:{" "}
                <span className="font-semibold text-slate-900">
                  {state.neighborhoodPolicy === "same_neighborhood"
                    ? "Own Neighborhood"
                    : "All Neighborhoods"}
                </span>
              </button>
            )}

            <div className="flex items-center gap-1.5 text-xs bg-slate-100 rounded-lg px-2.5 py-1.5 border border-slate-200">
              <ShieldCheck className="h-3.5 w-3.5 text-slate-500" />
              <label htmlFor="actor-select" className="text-slate-600 font-medium">
                Acting as:
              </label>
              <select
                id="actor-select"
                value={actorId}
                onChange={(e) => setActorId(e.target.value)}
                className="bg-transparent font-semibold text-slate-900 focus:outline-none cursor-pointer"
              >
                {state?.members.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.displayName} ({m.neighborhood.label}
                    {m.role === "admin" ? " · Admin" : ""})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>

        {/* Tabs */}
        <div className="max-w-6xl mx-auto px-4 flex gap-1 border-t border-slate-100 overflow-x-auto">
          {(
            [
              ["board", `Tool Board (${state?.tools.length ?? 0})`],
              ["loans", `Loans & Requests (${state?.loans.length ?? 0})`],
              ["trust", "Trust & Reviews"],
              ["automation", `n8n & Audit (${state?.webhookDeliveries.length ?? 0})`],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`px-4 py-2.5 text-sm font-medium border-b-2 transition whitespace-nowrap ${
                tab === id
                  ? "border-emerald-600 text-emerald-700"
                  : "border-transparent text-slate-600 hover:text-slate-900"
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-4 py-6 space-y-6">
        {banner && (
          <div
            role="status"
            className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
              banner.kind === "ok"
                ? "bg-emerald-50 border-emerald-200 text-emerald-900"
                : "bg-rose-50 border-rose-200 text-rose-900"
            }`}
          >
            <div className="flex items-center gap-2">
              {banner.kind === "ok" ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
              ) : (
                <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" />
              )}
              <span>{banner.text}</span>
            </div>
            <button
              type="button"
              onClick={() => setBanner(null)}
              className="text-xs underline opacity-75 hover:opacity-100"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* TAB 1: TOOL BOARD */}
        {tab === "board" && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
                <input
                  type="text"
                  placeholder="Search neighborhood tools (drill, ladder, washer)..."
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  className="flex-1 min-w-[220px] rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                />
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm focus:border-emerald-500 focus:outline-none"
                >
                  <option value="">All Categories</option>
                  {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>
              <button
                type="button"
                onClick={() => setShowListForm((v) => !v)}
                className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition shadow-sm"
              >
                <Plus className="h-4 w-4" />
                List a Tool
              </button>
            </div>

            {showListForm && (
              <form
                onSubmit={handleListTool}
                className="rounded-2xl border border-emerald-200 bg-white p-5 shadow-sm space-y-4"
              >
                <h2 className="text-base font-semibold text-slate-900">
                  List a tool in {activeMember?.neighborhood.label}
                </h2>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <input
                    required
                    placeholder="Tool title (e.g. Bosch Orbital Sander)"
                    value={newTitle}
                    onChange={(e) => setNewTitle(e.target.value)}
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={newCategory}
                      onChange={(e) => setNewCategory(e.target.value as ToolCategory)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                        <option key={k} value={k}>
                          {v}
                        </option>
                      ))}
                    </select>
                    <select
                      value={newCondition}
                      onChange={(e) => setNewCondition(e.target.value as ToolCondition)}
                      className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    >
                      <option value="excellent">Condition: Excellent</option>
                      <option value="good">Condition: Good</option>
                      <option value="fair">Condition: Fair</option>
                    </select>
                  </div>
                </div>
                <textarea
                  required
                  rows={2}
                  placeholder="Describe accessories, battery info, or pickup notes..."
                  value={newDesc}
                  onChange={(e) => setNewDesc(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setShowListForm(false)}
                    className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700 hover:bg-slate-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700"
                  >
                    Publish Tool
                  </button>
                </div>
              </form>
            )}

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {state?.tools.map((tool) => {
                const isMine = tool.ownerId === actorId;
                return (
                  <article
                    key={tool.id}
                    className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4 hover:border-emerald-300 transition"
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="font-semibold text-slate-900 leading-snug">{tool.title}</h3>
                        <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 capitalize shrink-0">
                          {tool.condition}
                        </span>
                      </div>
                      <p className="text-sm text-slate-600">{tool.description}</p>
                      <div className="flex flex-wrap items-center gap-2 pt-1 text-xs text-slate-500">
                        <span className="px-2 py-0.5 rounded bg-slate-100 text-slate-700 font-medium">
                          {CATEGORY_LABELS[tool.category]}
                        </span>
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="h-3 w-3 text-emerald-600" />
                          {tool.neighborhood.label}
                        </span>
                        <span>· Owner: {tool.ownerName}</span>
                        {tool.ownerRating !== null && (
                          <span className="inline-flex items-center gap-0.5 text-amber-600 font-semibold">
                            <Star className="h-3 w-3 fill-amber-400 text-amber-500" />
                            {tool.ownerRating} ({tool.ownerReviewCount})
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between pt-2 border-t border-slate-100">
                      {isMine ? (
                        <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-md">
                          Your listing
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setBorrowTarget(tool)}
                          className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 transition"
                        >
                          Request to Borrow
                        </button>
                      )}
                      {(isMine || state.actor.role === "admin") && (
                        <button
                          type="button"
                          onClick={() =>
                            apiCall(
                              `/api/tools/${tool.id}`,
                              { method: "PATCH" },
                              `Archived "${tool.title}".`,
                            )
                          }
                          className="text-xs text-rose-600 hover:underline"
                        >
                          Archive
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          </section>
        )}

        {/* TAB 2: LOANS & REQUESTS */}
        {tab === "loans" && (
          <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">
                Lender Inbox ({lenderLoans.length})
              </h2>
              {lenderLoans.length === 0 && (
                <p className="text-sm text-slate-500 rounded-xl border border-dashed border-slate-300 p-6 text-center">
                  No borrow requests on your tools yet.
                </p>
              )}
              {lenderLoans.map((loan) => (
                <div
                  key={loan.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-900">{loan.toolTitle}</h3>
                      <p className="text-xs text-slate-500">
                        Borrower: <span className="font-medium text-slate-700">{loan.borrowerName}</span>{" "}
                        · {loan.window.startDate.slice(0, 10)} → {loan.window.dueDate.slice(0, 10)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {loan.overdue && (
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                          OVERDUE
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full border capitalize ${STATUS_BADGE[loan.status]}`}
                      >
                        {loan.status}
                      </span>
                    </div>
                  </div>
                  {loan.note && <p className="text-xs text-slate-600 italic">&ldquo;{loan.note}&rdquo;</p>}

                  <div className="flex flex-wrap gap-2 pt-1">
                    {loan.status === "requested" && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleLoanAction(loan.id, "approve")}
                          className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoanAction(loan.id, "decline")}
                          className="rounded-lg border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                        >
                          Decline
                        </button>
                      </>
                    )}
                    {loan.status === "approved" && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleLoanAction(loan.id, "pickup")}
                          className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                        >
                          Confirm Handoff (Active)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleLoanAction(loan.id, "cancel")}
                          className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700"
                        >
                          Cancel
                        </button>
                      </>
                    )}
                    {loan.status === "active" && (
                      <button
                        type="button"
                        onClick={() => handleLoanAction(loan.id, "return")}
                        className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                      >
                        Confirm Physical Return
                      </button>
                    )}
                    {loan.status === "returned" && !loan.actorAlreadyReviewed && (
                      <button
                        type="button"
                        onClick={() => setReviewTargetLoanId(loan.id)}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100"
                      >
                        Rate Borrower
                      </button>
                    )}
                  </div>

                  {reviewTargetLoanId === loan.id && (
                    <form
                      onSubmit={(e) => handleReviewSubmit(e, loan.id)}
                      className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-medium">Rating (1–5):</span>
                        <select
                          value={reviewRating}
                          onChange={(e) => setReviewRating(Number(e.target.value))}
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        >
                          {[5, 4, 3, 2, 1].map((n) => (
                            <option key={n} value={n}>
                              {n} ★
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        required
                        placeholder="Share feedback on timeliness & care..."
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Submit Review
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>

            <div className="space-y-3">
              <h2 className="text-base font-semibold text-slate-900">
                My Borrows ({borrowerLoans.length})
              </h2>
              {borrowerLoans.length === 0 && (
                <p className="text-sm text-slate-500 rounded-xl border border-dashed border-slate-300 p-6 text-center">
                  You haven&apos;t requested any tools yet.
                </p>
              )}
              {borrowerLoans.map((loan) => (
                <div
                  key={loan.id}
                  className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold text-slate-900">{loan.toolTitle}</h3>
                      <p className="text-xs text-slate-500">
                        Lender: <span className="font-medium text-slate-700">{loan.lenderName}</span>{" "}
                        · {loan.window.startDate.slice(0, 10)} → {loan.window.dueDate.slice(0, 10)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {loan.overdue && (
                        <span className="text-xs font-semibold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 border border-rose-200">
                          OVERDUE
                        </span>
                      )}
                      <span
                        className={`text-xs font-semibold px-2 py-0.5 rounded-full border capitalize ${STATUS_BADGE[loan.status]}`}
                      >
                        {loan.status}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-2 pt-1">
                    {(loan.status === "requested" || loan.status === "approved") && (
                      <button
                        type="button"
                        onClick={() => handleLoanAction(loan.id, "cancel")}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                      >
                        Cancel Request
                      </button>
                    )}
                    {loan.status === "approved" && (
                      <button
                        type="button"
                        onClick={() => handleLoanAction(loan.id, "pickup")}
                        className="rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-700"
                      >
                        Confirm Pickup
                      </button>
                    )}
                    {loan.status === "returned" && !loan.actorAlreadyReviewed && (
                      <button
                        type="button"
                        onClick={() => setReviewTargetLoanId(loan.id)}
                        className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800"
                      >
                        Rate Lender
                      </button>
                    )}
                  </div>

                  {reviewTargetLoanId === loan.id && (
                    <form
                      onSubmit={(e) => handleReviewSubmit(e, loan.id)}
                      className="rounded-xl bg-slate-50 border border-slate-200 p-3 space-y-2"
                    >
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-medium">Rating (1–5):</span>
                        <select
                          value={reviewRating}
                          onChange={(e) => setReviewRating(Number(e.target.value))}
                          className="rounded border border-slate-300 bg-white px-2 py-1"
                        >
                          {[5, 4, 3, 2, 1].map((n) => (
                            <option key={n} value={n}>
                              {n} ★
                            </option>
                          ))}
                        </select>
                      </div>
                      <input
                        required
                        placeholder="How was the tool condition and handoff?"
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs"
                      />
                      <button
                        type="submit"
                        className="rounded bg-emerald-600 px-3 py-1 text-xs font-semibold text-white"
                      >
                        Submit Review
                      </button>
                    </form>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* TAB 3: TRUST & REVIEWS */}
        {tab === "trust" && (
          <section className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {state?.members.map((m) => (
              <div
                key={m.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-3"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="font-semibold text-slate-900">{m.displayName}</h3>
                    <p className="text-xs text-slate-500">
                      {m.neighborhood.label} · {m.role}
                    </p>
                  </div>
                  <div className="text-right">
                    {m.averageRating !== null ? (
                      <div className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-1 text-xs font-bold text-amber-700">
                        <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-500" />
                        {m.averageRating} ({m.reviewCount})
                      </div>
                    ) : (
                      <span className="text-xs text-slate-400">No reviews yet</span>
                    )}
                  </div>
                </div>
                {m.reviews.length > 0 && (
                  <ul className="space-y-2 border-t border-slate-100 pt-3">
                    {m.reviews.map((r) => (
                      <li key={r.id} className="text-xs text-slate-600 bg-slate-50 rounded-lg p-2.5">
                        <div className="flex justify-between font-medium text-slate-800 mb-1">
                          <span>
                            {r.reviewerName} · {r.toolTitle}
                          </span>
                          <span className="text-amber-600">{"★".repeat(r.rating)}</span>
                        </div>
                        <p>{r.comment}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </section>
        )}

        {/* TAB 4: n8n AUTOMATION & AUDIT */}
        {tab === "automation" && (
          <section className="space-y-6">
            <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 flex items-center gap-2">
                  <Webhook className="h-4 w-4 text-emerald-600" />
                  n8n Workflow Automation & Overdue Sweep
                </h2>
                <p className="text-xs text-slate-500 mt-1">
                  All domain events are HMAC-SHA256 signed (<code>X-LendLoop-Signature</code>) with
                  deterministic <code>idempotencyKey</code> headers.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={triggerOverdueSweep}
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700"
                >
                  <Bell className="h-3.5 w-3.5" />
                  Run Signed Overdue Sweep
                </button>
                <button
                  type="button"
                  onClick={() => void loadState()}
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-300 px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-800">
                  Outbound Domain Events → n8n ({state?.webhookDeliveries.length ?? 0})
                </h3>
                {state?.webhookDeliveries.length === 0 && (
                  <p className="text-xs text-slate-500 rounded-xl border border-dashed border-slate-300 p-5">
                    Perform a borrow action or click &ldquo;Run Signed Overdue Sweep&rdquo; to see
                    live signed events dispatched to n8n.
                  </p>
                )}
                {state?.webhookDeliveries.map((d) => (
                  <div
                    key={d.event.eventId}
                    className="rounded-xl border border-slate-200 bg-white p-3.5 text-xs space-y-1.5 shadow-sm"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono font-semibold text-emerald-700">
                        {d.event.type}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full font-medium ${
                          d.delivered
                            ? "bg-emerald-100 text-emerald-800"
                            : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {d.delivered ? `Delivered (${d.statusCode})` : d.error ?? "Queued"}
                      </span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-500 truncate">
                      key: {d.event.idempotencyKey} · sig: {d.signaturePreview}
                    </div>
                  </div>
                ))}
              </div>

              <div className="space-y-2.5">
                <h3 className="text-sm font-semibold text-slate-800">
                  Structured Audit Log ({state?.auditLog.length ?? 0})
                </h3>
                <div className="space-y-2 max-h-[420px] overflow-y-auto">
                  {state?.auditLog.map((a, idx) => (
                    <div
                      key={`${a.timestamp}-${idx}`}
                      className="rounded-xl border border-slate-200 bg-white p-3 text-xs flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="font-mono font-medium text-slate-800">
                          {a.action}{" "}
                          <span className="text-slate-400">({a.resourceId})</span>
                        </div>
                        <div className="text-[11px] text-slate-500 flex items-center gap-1">
                          <Clock className="h-3 w-3" />
                          {a.actorId} · {a.timestamp.slice(11, 19)}Z
                        </div>
                      </div>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[11px] font-semibold capitalize ${
                          a.outcome === "success"
                            ? "bg-emerald-100 text-emerald-700"
                            : a.outcome === "denied"
                              ? "bg-rose-100 text-rose-700"
                              : "bg-amber-100 text-amber-700"
                        }`}
                      >
                        {a.outcome}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}
      </main>

      {/* Borrow Request Modal */}
      {borrowTarget && (
        <div className="fixed inset-0 z-30 bg-slate-900/40 flex items-center justify-center p-4">
          <form
            onSubmit={handleBorrowSubmit}
            className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl space-y-4 border border-slate-200"
          >
            <div>
              <h2 className="text-base font-bold text-slate-900">Request to Borrow</h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {borrowTarget.title} · owned by {borrowTarget.ownerName}
              </p>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs font-medium text-slate-700 space-y-1">
                <span>Start Date</span>
                <input
                  type="date"
                  required
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </label>
              <label className="text-xs font-medium text-slate-700 space-y-1">
                <span>Due Date</span>
                <input
                  type="date"
                  required
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
                />
              </label>
            </div>
            <label className="block text-xs font-medium text-slate-700 space-y-1">
              <span>Note to Neighbor (optional)</span>
              <textarea
                rows={2}
                placeholder="What project are you working on? Preferred pickup time?"
                value={borrowNote}
                onChange={(e) => setBorrowNote(e.target.value)}
                className="w-full rounded-lg border border-slate-300 px-2.5 py-1.5 text-sm"
              />
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setBorrowTarget(null)}
                className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={busy}
                className="rounded-lg bg-emerald-600 px-4 py-1.5 text-sm font-semibold text-white hover:bg-emerald-700"
              >
                Send Borrow Request
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
