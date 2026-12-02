"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import { CopyX, Loader2, Repeat, TriangleAlert } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { ApplicationStatusBadge } from "../application-ui";
import { closeDuplicatesAction } from "../actions";
import type { ApplicationStatus } from "@/lib/applications-validation";

export type OtherApplication = {
  id: string;
  position: string;
  status: ApplicationStatus;
  /** "1 Dec 2026, 10:30 am" */
  when: string;
  later: boolean;
  sameEmail: boolean;
  otherPhone?: string;
  duplicateOf?: string;
};

const SHOWN = 8;

/**
 * Repeat applicant (the application page): the person's other applications, each marked Earlier or
 * Later, a warning when the same email gave another phone number, and "Close as duplicates" for the
 * other ones still "New Application" (status Rejected, marked Duplicate, no email to the applicant).
 */
export function RepeatApplicant({ id, others, phone }: { id: string; others: OtherApplication[]; phone: string }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [all, setAll] = useState(false);
  // Closable: still "New Application". Ticked at first: the earlier ones (this application is kept).
  const closable = others.filter((o) => o.status === "new");
  const [picked, setPicked] = useState<Set<string>>(() => new Set(closable.filter((o) => !o.later).map((o) => o.id)));
  const n = others.length;
  const rejected = others.filter((o) => o.status === "rejected" && !o.duplicateOf).length;
  const phones = [...new Set(others.map((o) => o.otherPhone).filter((p): p is string => !!p))];
  const shown = all ? others : others.slice(0, SHOWN);

  const toggle = (oid: string) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(oid)) next.delete(oid);
      else next.add(oid);
      return next;
    });

  const close = async () => {
    const ids = [...picked].filter((x) => closable.some((o) => o.id === x));
    if (!ids.length) return;
    const ok = await confirmDialog(
      `Close ${ids.length} other application${ids.length === 1 ? "" : "s"} as duplicate${ids.length === 1 ? "" : "s"} of this one? They move to “Rejected”, marked Duplicate, with a note. No email is sent to the applicant.`,
      { title: "Close duplicates", confirmLabel: "Close duplicates" }
    );
    if (!ok) return;
    start(async () => {
      const r = await closeDuplicatesAction(id, ids);
      if (r.ok) {
        toast.success(r.message ?? "Closed.");
        setPicked(new Set());
        router.refresh();
      } else toast.error(r.message ?? "Could not close them.");
    });
  };

  return (
    <section data-testid="repeat-applicant" className="rounded-2xl border border-amber-500/40 bg-amber-500/10 p-5" aria-labelledby="repeat-h">
      <h2 id="repeat-h" className="flex flex-wrap items-center gap-2 font-heading text-base font-semibold text-uk-heading">
        <Repeat className="h-4 w-4 text-amber-600" aria-hidden />
        {/* Earlier and later ones alike (QA: "Applied 8 times before" listed a later one too) */}
        Applied {n} other time{n === 1 ? "" : "s"}
        {rejected > 0 && <span className="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-semibold text-red-700 dark:text-red-300">{rejected} rejected</span>}
      </h2>
      {phones.length > 0 && (
        <p data-testid="phone-differs" className="mt-2 flex flex-wrap items-center gap-1.5 text-sm font-medium text-amber-900 dark:text-amber-200">
          <TriangleAlert className="h-4 w-4 shrink-0" aria-hidden />
          Phone differs from earlier application(s): {phones.join(", ")} (this one: {phone || "none"}). Check which number is current.
        </p>
      )}
      <ul className="mt-3 space-y-1.5 text-sm">
        {shown.map((o) => {
          const canClose = o.status === "new";
          return (
            <li key={o.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              {closable.length > 0 && (
                <input
                  type="checkbox"
                  aria-label={`Close the ${o.position || "application"} of ${o.when} as a duplicate`}
                  className="h-4 w-4 accent-uk-blue disabled:opacity-30"
                  disabled={!canClose || pending}
                  checked={canClose && picked.has(o.id)}
                  onChange={() => toggle(o.id)}
                  title={canClose ? "Tick to close as a duplicate" : "Only “New Application” ones can be closed here"}
                />
              )}
              <span className={`rounded px-1.5 py-0.5 text-[0.7rem] font-semibold uppercase tracking-wide ${o.later ? "bg-uk-blue/10 text-uk-blue" : "bg-uk-surface-3 text-uk-body"}`}>
                {o.later ? "Later" : "Earlier"}
              </span>
              <Link href={`/admin/applications/${o.id}`} className="min-w-0 truncate font-medium text-uk-blue hover:underline">{o.position || "Application"}</Link>
              <span className="text-uk-muted">{o.when}</span>
              <ApplicationStatusBadge status={o.status} />
              {o.duplicateOf && <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-semibold text-uk-muted">Duplicate</span>}
              {!o.sameEmail && <span className="text-xs text-uk-muted">(same phone, other email)</span>}
              {o.otherPhone && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300">phone: {o.otherPhone}</span>}
            </li>
          );
        })}
      </ul>
      {n > SHOWN && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-xs font-medium text-uk-blue hover:underline">
          {all ? "Show fewer" : `Show all ${n}`}
        </button>
      )}
      {closable.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-3 border-t border-amber-500/30 pt-3">
          <button
            type="button"
            onClick={close}
            disabled={pending || picked.size === 0}
            className="inline-flex h-9 items-center gap-2 rounded-lg border border-uk-line bg-uk-card px-3 text-sm font-semibold text-uk-heading transition-colors hover:bg-uk-surface-2 disabled:opacity-50"
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <CopyX className="h-4 w-4" />}
            Close {picked.size || ""} as duplicate{picked.size === 1 ? "" : "s"}
          </button>
          <span className="text-xs text-uk-muted">Keeps this application. The ticked “New Application” ones move to Rejected, marked Duplicate. No email is sent.</span>
        </div>
      )}
    </section>
  );
}
