"use client";

import React, { useCallback, useEffect, useState } from "react";
import { SignInButton, UserButton } from "@clerk/nextjs";
import { useConvexAuth, useMutation, useQuery } from "convex/react";
import { makeFunctionReference } from "convex/server";
import { MapPin, ShieldCheck, Wrench } from "lucide-react";
import { parseClientErrorMessage } from "@/adapters/out/convex/mappers";
import { IS_CLOUD_MODE } from "@/app/providers";
import { LendLoopBoard } from "./LendLoopBoard";
import type {
  ActionFeedback,
  AppState,
  LendLoopClientBackend,
  LoanActionKind,
  NeighborhoodPolicy,
  ToolCategory,
  ToolCondition,
} from "./types";

// Typed Convex function references (work seamlessly before and after `npx convex dev`)
const listPublicToolsRef = makeFunctionReference<
  "query",
  Record<string, never>,
  Array<{
    id: string;
    title: string;
    description: string;
    category: ToolCategory;
    condition: ToolCondition;
    neighborhood: { label: string; normalized: string };
    ownerName: string;
  }>
>("lendloop:listPublicTools");
const getDashboardStateRef = makeFunctionReference<"query", { query?: string; category?: string }, AppState | null>(
  "lendloop:getDashboardState",
);
const ensureMemberRef = makeFunctionReference<"mutation", Record<string, never>, { ok: boolean }>(
  "lendloop:ensureMember",
);
const updateMyNeighborhoodRef = makeFunctionReference<"mutation", { neighborhood: string }, unknown>(
  "lendloop:updateMyNeighborhood",
);
const listToolRef = makeFunctionReference<
  "mutation",
  { title: string; description: string; category: string; condition: ToolCondition },
  unknown
>("lendloop:listTool");
const archiveToolRef = makeFunctionReference<"mutation", { toolId: string }, unknown>(
  "lendloop:archiveTool",
);
const requestLoanRef = makeFunctionReference<
  "mutation",
  { toolId: string; startDate: string; dueDate: string; note?: string },
  unknown
>("lendloop:requestLoan");
const performLoanActionRef = makeFunctionReference<
  "mutation",
  { loanId: string; action: LoanActionKind; reason?: string },
  unknown
>("lendloop:performLoanAction");
const submitReviewRef = makeFunctionReference<
  "mutation",
  { loanId: string; rating: number; comment: string },
  unknown
>("lendloop:submitReview");
const setNeighborhoodPolicyRef = makeFunctionReference<
  "mutation",
  { policy: NeighborhoodPolicy },
  unknown
>("lendloop:setNeighborhoodPolicy");
const triggerOverdueSweepRef = makeFunctionReference<
  "mutation",
  Record<string, never>,
  { remindersSent: number; skippedCooldown: number }
>("lendloop:triggerOverdueSweep");

function DevRestLendLoopShell() {
  const [actorId, setActorId] = useState("mem_bob");
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [state, setState] = useState<AppState | null>(null);
  const [busy, setBusy] = useState(false);

  const loadState = useCallback(async () => {
    const params = new URLSearchParams();
    if (search.trim()) params.set("q", search.trim());
    if (categoryFilter) params.set("category", categoryFilter);
    const res = await fetch(`/api/state?${params.toString()}`, {
      headers: { "x-lendloop-member-id": actorId },
      cache: "no-store",
    });
    if (res.ok) setState(await res.json());
  }, [actorId, search, categoryFilter]);

  useEffect(() => {
    void loadState();
  }, [loadState]);

  async function apiCall(
    url: string,
    init: RequestInit,
    successMsg: string,
    formatSuccess?: (json: any) => string,
  ): Promise<ActionFeedback> {
    setBusy(true);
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
        return { ok: false, message: msg };
      }
      await loadState();
      return { ok: true, message: formatSuccess ? formatSuccess(json) : successMsg };
    } finally {
      setBusy(false);
    }
  }

  const backend: LendLoopClientBackend = {
    state,
    busy,
    listTool: (input) =>
      apiCall(
        "/api/tools",
        { method: "POST", body: JSON.stringify(input) },
        `Listed "${input.title}" in your neighborhood board.`,
      ),
    archiveTool: (toolId, title) =>
      apiCall(`/api/tools/${toolId}`, { method: "PATCH" }, `Archived "${title}".`),
    requestLoan: (input) =>
      apiCall(
        "/api/loans",
        {
          method: "POST",
          body: JSON.stringify({
            toolId: input.toolId,
            startDate: input.startDate,
            dueDate: input.dueDate,
            note: input.note,
          }),
        },
        `Borrow request sent for "${input.toolTitle}" (n8n webhook dispatched).`,
      ),
    loanAction: (loanId, action) =>
      apiCall(
        `/api/loans/${loanId}/action`,
        { method: "POST", body: JSON.stringify({ action }) },
        `Loan ${action} completed and domain event emitted.`,
      ),
    submitReview: (input) =>
      apiCall(
        "/api/reviews",
        { method: "POST", body: JSON.stringify(input) },
        "Post-return review submitted!",
      ),
    togglePolicy: (policy) =>
      apiCall(
        "/api/dev/controls",
        { method: "POST", body: JSON.stringify({ policy }) },
        `Neighborhood policy switched to "${policy}".`,
      ),
    triggerOverdueSweep: () =>
      apiCall(
        "/api/dev/controls",
        { method: "POST", body: JSON.stringify({ action: "trigger_overdue_sweep" }) },
        "Signed overdue sweep executed.",
        (json) =>
          json?.sweep
            ? `Overdue sweep finished: ${json.sweep.remindersSent} reminder(s) sent, ${json.sweep.skippedCooldown} skipped by 24h cooldown.`
            : "Signed overdue sweep executed.",
      ),
    refresh: loadState,
  };

  const authHeaderSlot = (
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
  );

  return (
    <LendLoopBoard
      backend={backend}
      authHeaderSlot={authHeaderSlot}
      search={search}
      setSearch={setSearch}
      categoryFilter={categoryFilter}
      setCategoryFilter={setCategoryFilter}
    />
  );
}

function ClerkConvexLendLoopShell() {
  const { isAuthenticated, isLoading } = useConvexAuth();
  const [search, setSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [busy, setBusy] = useState(false);

  const ensureMember = useMutation(ensureMemberRef);
  const updateNeighborhood = useMutation(updateMyNeighborhoodRef);
  const listToolMut = useMutation(listToolRef);
  const archiveToolMut = useMutation(archiveToolRef);
  const requestLoanMut = useMutation(requestLoanRef);
  const performLoanActionMut = useMutation(performLoanActionRef);
  const submitReviewMut = useMutation(submitReviewRef);
  const setPolicyMut = useMutation(setNeighborhoodPolicyRef);
  const triggerSweepMut = useMutation(triggerOverdueSweepRef);

  useEffect(() => {
    if (isAuthenticated) {
      void ensureMember({});
    }
  }, [isAuthenticated, ensureMember]);

  const publicTools = useQuery(listPublicToolsRef, !isAuthenticated ? {} : "skip");

  const dashboard = useQuery(
    getDashboardStateRef,
    isAuthenticated
      ? {
          query: search.trim() || undefined,
          category: (categoryFilter as ToolCategory) || undefined,
        }
      : "skip",
  );

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 text-sm text-slate-500">
        Connecting to Clerk & Convex...
      </div>
    );
  }

  if (!isAuthenticated) {
    return (
      <div className="min-h-screen bg-slate-50">
        <header className="border-b border-slate-200 bg-white sticky top-0 z-20">
          <div className="max-w-6xl mx-auto px-4 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="h-9 w-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-sm">
                <Wrench className="h-5 w-5" />
              </div>
              <div>
                <div className="flex items-center gap-2">
                  <h1 className="text-lg font-bold tracking-tight text-slate-900">LendLoop</h1>
                  <span className="text-[11px] font-semibold px-2 py-0.5 rounded-full bg-indigo-50 text-indigo-700 border border-indigo-200">
                    Convex Live
                  </span>
                </div>
                <p className="text-xs text-slate-500">
                  Public Read-Only Board · Sign in with Clerk to lend or borrow
                </p>
              </div>
            </div>
            <SignInButton mode="modal">
              <button
                type="button"
                className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white hover:bg-emerald-700 transition shadow-sm"
              >
                Sign in with Clerk
              </button>
            </SignInButton>
          </div>
        </header>

        <main className="max-w-6xl mx-auto px-4 py-6 space-y-5">
          <div className="rounded-2xl border border-emerald-200 bg-emerald-50/70 p-4 flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-emerald-950">
              Browsing public neighborhood tool listings. Sign in to list tools, request borrows,
              and track real-time loans.
            </p>
            <SignInButton mode="modal">
              <button
                type="button"
                className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Sign in to Borrow or List
              </button>
            </SignInButton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {(publicTools ?? []).map((tool) => (
              <article
                key={tool.id}
                className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="font-semibold text-slate-900">{tool.title}</h3>
                    <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-slate-100 text-slate-700 capitalize">
                      {tool.condition}
                    </span>
                  </div>
                  <p className="text-sm text-slate-600">{tool.description}</p>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="h-3 w-3 text-emerald-600" />
                      {tool.neighborhood.label}
                    </span>
                    <span>· Owner: {tool.ownerName}</span>
                  </div>
                </div>
                <div className="pt-2 border-t border-slate-100">
                  <SignInButton mode="modal">
                    <button
                      type="button"
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800"
                    >
                      Sign in to Request Borrow
                    </button>
                  </SignInButton>
                </div>
              </article>
            ))}
          </div>
        </main>
      </div>
    );
  }

  async function runMutation<T>(
    fn: () => Promise<T>,
    successMsg: string | ((res: T) => string),
  ): Promise<ActionFeedback> {
    setBusy(true);
    try {
      const res = await fn();
      return {
        ok: true,
        message: typeof successMsg === "function" ? successMsg(res) : successMsg,
      };
    } catch (err) {
      return { ok: false, message: parseClientErrorMessage(err) };
    } finally {
      setBusy(false);
    }
  }

  const backend: LendLoopClientBackend = {
    state: dashboard ?? null,
    busy,
    listTool: (input) =>
      runMutation(
        () => listToolMut(input),
        `Listed "${input.title}" in your neighborhood board.`,
      ),
    archiveTool: (toolId, title) =>
      runMutation(() => archiveToolMut({ toolId }), `Archived "${title}".`),
    requestLoan: (input) =>
      runMutation(
        () =>
          requestLoanMut({
            toolId: input.toolId,
            startDate: input.startDate,
            dueDate: input.dueDate,
            note: input.note,
          }),
        `Borrow request sent for "${input.toolTitle}" (HMAC event scheduled).`,
      ),
    loanAction: (loanId, action) =>
      runMutation(
        () => performLoanActionMut({ loanId, action }),
        `Loan ${action} completed and domain event emitted.`,
      ),
    submitReview: (input) =>
      runMutation(() => submitReviewMut(input), "Post-return review submitted!"),
    togglePolicy: (policy) =>
      runMutation(
        () => setPolicyMut({ policy }),
        `Neighborhood policy switched to "${policy}".`,
      ),
    triggerOverdueSweep: () =>
      runMutation(
        () => triggerSweepMut({}),
        (s) =>
          `Overdue sweep finished: ${s.remindersSent} reminder(s) sent, ${s.skippedCooldown} skipped by 24h cooldown.`,
      ),
    refresh: async () => {
      // Convex queries are reactive; no manual refetch required.
    },
  };

  const authHeaderSlot = (
    <div className="flex items-center gap-2.5">
      <div className="flex items-center gap-1.5 text-xs bg-slate-100 rounded-lg px-2.5 py-1.5 border border-slate-200">
        <MapPin className="h-3.5 w-3.5 text-emerald-600" />
        <select
          aria-label="My Neighborhood"
          value={dashboard?.actor.neighborhood.label ?? "Maple Heights"}
          onChange={(e) => void updateNeighborhood({ neighborhood: e.target.value })}
          className="bg-transparent font-semibold text-slate-900 focus:outline-none cursor-pointer"
        >
          <option value="Maple Heights">Maple Heights</option>
          <option value="Oak Ridge">Oak Ridge</option>
        </select>
      </div>
      <UserButton />
    </div>
  );

  return (
    <LendLoopBoard
      backend={backend}
      authHeaderSlot={authHeaderSlot}
      search={search}
      setSearch={setSearch}
      categoryFilter={categoryFilter}
      setCategoryFilter={setCategoryFilter}
      subtitle="Neighborhood Tool-Lending Board · Clerk + Convex Real-Time + n8n"
    />
  );
}

export default function LendLoopApp() {
  return IS_CLOUD_MODE ? <ClerkConvexLendLoopShell /> : <DevRestLendLoopShell />;
}
