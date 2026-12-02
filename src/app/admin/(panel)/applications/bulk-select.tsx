"use client";

import { createContext, useContext, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCheck, CircleCheck, CircleX, Loader2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { applicationStatusLabel, type ApplicationStatus } from "@/lib/applications-validation";
import { BULK_EMAIL_STATUSES, BULK_STATUSES } from "@/lib/hiring-rules";
import { bulkStatusAction, type BulkResult } from "./actions";
import { SendBookingLinksBulkButton } from "../bookings/send-link-button";

type Ctx = { picked: Set<string>; toggle: (id: string) => void; setAll: (ids: string[], on: boolean) => void; clear: () => void };
const BulkContext = createContext<Ctx | null>(null);

/**
 * Ticked applicants in the Applicants table (as GrowthValley's bulk status
 * change). Wraps the bar and the table; the ticks clear when the list changes.
 */
export function BulkProvider({ ids, names, canEmail, children }: { ids: string[]; names: Record<string, string>; canEmail: boolean; children: React.ReactNode }) {
  const [picked, setPicked] = useState<Set<string>>(() => new Set());
  const [result, setResult] = useState<BulkResult | null>(null);
  const key = ids.join(",");
  const [listKey, setListKey] = useState(key);
  if (listKey !== key) {
    setListKey(key);
    setPicked(new Set());
  }
  const ctx: Ctx = {
    picked,
    toggle: (id) =>
      setPicked((p) => {
        const n = new Set(p);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }),
    setAll: (list, on) =>
      setPicked((p) => {
        const n = new Set(p);
        list.forEach((id) => (on ? n.add(id) : n.delete(id)));
        return n;
      }),
    clear: () => {
      setPicked(new Set());
      setResult(null);
    },
  };
  return (
    <BulkContext.Provider value={ctx}>
      {(picked.size > 0 || result) && <BulkBar names={names} canEmail={canEmail} result={result} onResult={setResult} />}
      {children}
    </BulkContext.Provider>
  );
}

/** The tick box of one row. */
export function RowCheck({ id, name, children }: { id: string; name: string; children?: React.ReactNode }) {
  const ctx = useContext(BulkContext);
  if (!ctx) return <>{children}</>;
  return (
    <label className="inline-flex cursor-pointer items-center gap-2">
      <input type="checkbox" className="h-4 w-4 accent-[var(--uk-blue)]" aria-label={`Select ${name}`} checked={ctx.picked.has(id)} onChange={() => ctx.toggle(id)} />
      {children}
    </label>
  );
}

/** The header's tick box: every applicant on this page. */
export function AllCheck({ ids, children }: { ids: string[]; children?: React.ReactNode }) {
  const ctx = useContext(BulkContext);
  const ref = useRef<HTMLInputElement>(null);
  const all = !!ctx && ids.length > 0 && ids.every((id) => ctx.picked.has(id));
  const some = !!ctx && ids.some((id) => ctx.picked.has(id));
  useEffect(() => {
    if (ref.current) ref.current.indeterminate = some && !all;
  }, [some, all]);
  if (!ctx) return <>{children}</>;
  return (
    <label className="inline-flex cursor-pointer items-center gap-2">
      <input ref={ref} type="checkbox" className="h-4 w-4 accent-[var(--uk-blue)]" aria-label="Select every applicant on this page" checked={all} disabled={!ids.length} onChange={(e) => ctx.setAll(ids, e.target.checked)} />
      {children}
    </label>
  );
}

function BulkBar({ names, canEmail, result, onResult }: { names: Record<string, string>; canEmail: boolean; result: BulkResult | null; onResult: (r: BulkResult | null) => void }) {
  const ctx = useContext(BulkContext)!;
  const router = useRouter();
  const [status, setStatus] = useState<ApplicationStatus | "">("");
  const [email, setEmail] = useState(false);
  const [busy, start] = useTransition();
  const n = ctx.picked.size;
  const chosen = [...ctx.picked].map((id) => names[id] ?? "").filter(Boolean);
  const mailable = !!status && BULK_EMAIL_STATUSES.includes(status) && canEmail;
  const apply = async () => {
    if (!status) return void toast.error("Choose the new status first.");
    const withMail = email && mailable;
    const label = applicationStatusLabel[status];
    const ok = await confirmDialog(
      `${chosen.slice(0, 5).join(", ")}${chosen.length > 5 ? ` and ${chosen.length - 5} more` : ""}.${withMail ? ` Each one is emailed the standard “${label}” text with their own name and role.` : " No email is sent."}`,
      { title: `Move ${n} applicant${n === 1 ? "" : "s"} to “${label}”?`, confirmLabel: withMail ? "Change and email" : "Change status", danger: status === "rejected" }
    );
    if (!ok) return;
    start(async () => {
      const r = await bulkStatusAction([...ctx.picked], status, withMail);
      if (r.ok) toast.success(r.message);
      else toast.error(r.message);
      onResult(r.results.length ? r : null);
      if (r.results.length) {
        ctx.setAll([...ctx.picked], false);
        setStatus("");
        setEmail(false);
        router.refresh();
      }
    });
  };
  return (
    <div className="space-y-3 border-b border-uk-blue/30 bg-uk-blue/5 px-4 py-3" data-testid="bulk-bar">
      {n > 0 && (
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-semibold text-uk-heading">{n} selected</span>
          <label className="flex items-center gap-2">
            <span className="text-uk-body">Change status to</span>
            <select
              className="h-9 rounded-lg border border-input bg-uk-card px-2 text-sm"
              value={status}
              onChange={(e) => {
                const v = e.target.value as ApplicationStatus | "";
                setStatus(v);
                if (!v || !BULK_EMAIL_STATUSES.includes(v)) setEmail(false);
              }}
              aria-label="New status for the selected applicants"
            >
              <option value="">Choose…</option>
              {BULK_STATUSES.map((s) => <option key={s} value={s}>{applicationStatusLabel[s]}</option>)}
            </select>
          </label>
          <label
            className={`flex items-center gap-2 ${mailable ? "text-uk-body" : "text-uk-muted"}`}
            title={mailable ? "" : !canEmail ? "Email is not set up yet (your own SMTP in Settings, or the company email in Settings → Connected services)." : "Bulk emails: Shortlisted, On hold, Selected, Rejected. Others: from each application."}
          >
            <input type="checkbox" className="h-4 w-4 accent-[var(--uk-blue)]" checked={email && mailable} disabled={!mailable} onChange={(e) => setEmail(e.target.checked)} />
            Email each applicant the standard text
          </label>
          <button type="button" onClick={apply} disabled={busy || !status} className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-uk-blue px-3 text-sm font-semibold text-uk-white hover:bg-uk-blue-bright disabled:opacity-60">
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCheck className="h-3.5 w-3.5" />} {busy ? "Saving…" : "Apply"}
          </button>
          {/* Round 2: send the self-booking link to everyone ticked */}
          <SendBookingLinksBulkButton applicationIds={[...ctx.picked]} onDone={() => router.refresh()} />
          <button type="button" onClick={ctx.clear} disabled={busy} className="inline-flex h-8 items-center rounded-lg px-3 text-sm text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">Clear selection</button>
          <span className="text-xs text-uk-muted">Interview Scheduled, Rescheduled and Next round need a date and time: set them on each application.</span>
        </div>
      )}
      {!canEmail && n > 0 && <p className="text-xs text-amber-700 dark:text-amber-300">Email is not set up yet, so no emails can be sent from here (status changes still work).</p>}
      {result && (
        <div className="rounded-lg border border-uk-line bg-uk-card p-3 text-sm">
          <p className="font-semibold text-uk-heading">Status change: {result.message}</p>
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
            {result.results.map((r) => (
              <li key={r.id} className="flex items-start gap-2">
                {r.ok && !r.emailFailed ? <CircleCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleX className="mt-0.5 h-4 w-4 shrink-0 text-destructive" />}
                <span><span className="font-medium text-uk-heading">{r.name || r.id}</span>: {r.message}</span>
              </li>
            ))}
          </ul>
          {n === 0 && <button type="button" className="mt-2 text-xs text-uk-muted underline" onClick={() => onResult(null)}>Hide</button>}
        </div>
      )}
    </div>
  );
}
