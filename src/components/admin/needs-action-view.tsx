"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import { ChevronRight, CircleCheck, ListChecks, Loader2, RefreshCw } from "lucide-react";
import { toast } from "@/components/admin/toast";
import type { NeedsActionData } from "@/lib/needs-action";
import { needsActionHref } from "@/lib/needs-action-rules";
import { ApplicationStatusBadge } from "@/app/admin/(panel)/applications/application-ui";

const day = (v: Date | string) => {
  const d = typeof v === "string" ? new Date(`${v}T00:00:00+05:30`) : new Date(v);
  return Number.isNaN(d.getTime()) ? String(v) : d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};

/** The "Needs action" card's body: rules that have someone waiting, each opening its 5 oldest. */
export function NeedsActionView({ data }: { data: NeedsActionData }) {
  const router = useRouter();
  const [open, setOpen] = useState("");
  const [refreshing, start] = useTransition();
  const asked = useRef(false);
  // After Refresh: say what the fresh data shows.
  useEffect(() => {
    if (!asked.current || refreshing) return;
    asked.current = false;
    toast.success(data.total ? `Needs action updated: ${data.total} waiting.` : "Needs action updated: all caught up.");
  }, [data, refreshing]);

  if (data.dbError) {
    return (
      <section className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-uk-line bg-uk-card p-5 text-sm text-uk-body">
        <span>Could not load “Needs action” ({data.dbError}).</span>
        <button type="button" onClick={() => start(() => router.refresh())} className="inline-flex h-8 items-center rounded-lg border border-uk-line px-3 text-xs font-medium hover:bg-uk-surface-2">
          Try again
        </button>
      </section>
    );
  }
  // Every rule is listed (QA: rules at 0 looked missing); the ones waiting come first.
  const rules = [...data.rules.filter((r) => r.count > 0), ...data.rules.filter((r) => r.count === 0)];
  return (
    <section aria-labelledby="needs-action-heading" className="mb-8 rounded-2xl border border-uk-line bg-uk-card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ListChecks className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
          <h2 id="needs-action-heading" className="font-heading text-lg font-semibold text-uk-heading">Needs action</h2>
          <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-semibold text-uk-body">{data.total}</span>
        </div>
        <button
          type="button"
          disabled={refreshing}
          aria-label="Refresh needs action"
          onClick={() => {
            asked.current = true;
            start(() => router.refresh());
          }}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60"
        >
          {refreshing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />} {refreshing ? "Refreshing…" : "Refresh"}
        </button>
      </div>
      {data.total === 0 && (
        <p className="mt-3 flex items-center gap-2 text-sm text-uk-muted">
          <CircleCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> All caught up: nobody is waiting too long at a step.
        </p>
      )}
      {(
        <ul className="mt-4 divide-y divide-uk-line">
          {rules.map((r) => (
            <li key={r.key} className="py-3">
              {r.count === 0 ? (
                <div className="flex items-center gap-2 pl-5.5 text-sm text-uk-muted" data-testid={`needs-${r.key}-none`}>
                  <span className="min-w-0">{r.label}</span>
                  <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-semibold">0</span>
                </div>
              ) : (
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  aria-expanded={open === r.key}
                  onClick={() => setOpen((k) => (k === r.key ? "" : r.key))}
                >
                  <ChevronRight className={`h-3.5 w-3.5 shrink-0 text-uk-muted transition-transform ${open === r.key ? "rotate-90" : ""}`} />
                  <span className="min-w-0 text-sm font-medium text-uk-heading">{r.label}</span>
                  <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-700 dark:text-amber-300">{r.count}</span>
                </button>
                <Link href={needsActionHref(r.key)} className="text-sm font-semibold text-uk-blue hover:underline">Open the list</Link>
              </div>
              )}
              {open === r.key && r.count > 0 && (
                <div className="mt-2 pl-6">
                  <p className="text-xs text-uk-muted">{r.hint}</p>
                  <ul className="mt-2 space-y-1.5">
                    {r.items.map((a) => (
                      <li key={a.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                        <Link href={`/admin/applications/${a.id}`} className="min-w-0 truncate font-medium text-uk-blue hover:underline">{a.name}</Link>
                        <span className="min-w-0 truncate text-uk-muted">{a.position}</span>
                        <ApplicationStatusBadge status={a.status} />
                        {a.since && <span className="text-xs text-uk-muted">{r.key === "interview_done" ? "interview" : "since"} {day(a.since)}</span>}
                      </li>
                    ))}
                  </ul>
                  {r.count > r.items.length && (
                    <Link href={needsActionHref(r.key)} className="mt-2 inline-flex text-xs font-semibold text-uk-blue hover:underline">All {r.count}</Link>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
