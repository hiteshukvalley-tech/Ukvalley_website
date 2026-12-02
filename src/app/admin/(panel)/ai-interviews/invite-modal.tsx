"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Loader2, Send, UserPlus } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { APPLICATION_STATUSES, applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { bulkInviteAction, inviteCandidatesAction, type BulkRow, type InviteListResult } from "./actions";
import { BulkResults, Modal, btnPrimary, btnSecondary, checkCls, fieldCls } from "./hr-dialogs";
import { DAYS_TO_COMPLETE } from "./interview-controls";
import { TypeBadge } from "./hr-badges";

// "Invite applicants" (GrowthValley's AiInviteModal): HR picks a job, sees its applications that
// have no open AI interview (by application status) and sends AI interviews to the ticked ones.

const DEFAULT_STATUSES = ["new", "reviewing", "shortlisted"];
const MAX = 100;
const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

/** The button that opens it (AI interviews dashboard, Schedule). `initialPosition`: the job to start with. */
export function InviteApplicantsButton({ initialPosition = "", className = btnPrimary, label = "Invite applicants" }: { initialPosition?: string; className?: string; label?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} data-testid="invite-applicants">
        <UserPlus className="h-4 w-4" /> {label}
      </button>
      {open && <InviteModal initialPosition={initialPosition} onClose={() => setOpen(false)} />}
    </>
  );
}

export function InviteModal({ initialPosition = "", onClose }: { initialPosition?: string; onClose: () => void }) {
  const router = useRouter();
  const [position, setPosition] = useState(initialPosition);
  const [statuses, setStatuses] = useState<string[]>(DEFAULT_STATUSES);
  const [data, setData] = useState<InviteListResult | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [days, setDays] = useState("");
  const [result, setResult] = useState<BulkRow[] | null>(null);
  const [busy, start] = useTransition();
  // A new job, status filter or reload (nonce) loads the list again; loading until that answer is in.
  const [nonce, setNonce] = useState(0);
  const key = `${position}|${statuses.join(",")}|${nonce}`;
  const [loadedKey, setLoadedKey] = useState("");
  const loading = loadedKey !== key;
  const load = useCallback(() => setNonce((n) => n + 1), []);
  useEffect(() => {
    let live = true;
    inviteCandidatesAction(position, statuses)
      .catch((): InviteListResult => ({ ok: false, message: "Could not load the applicants.", positions: [], items: [], total: 0, truncated: false, ai: null }))
      .then((r) => {
        if (!live) return;
        setData(r);
        setPicked([]);
        setLoadedKey(key);
      });
    return () => {
      live = false;
    };
  }, [position, statuses, key]);

  const items = data?.items ?? [];
  const allOn = items.length > 0 && items.slice(0, MAX).every((a) => picked.includes(a.id));
  const toggle = (id: string) => setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : p.length >= MAX ? p : [...p, id]));
  const toggleStatus = (s: string) => setStatuses((l) => (l.includes(s) ? l.filter((x) => x !== s) : [...l, s]));
  const ai = data?.ai;
  const blocked = !!ai && (!ai.enabled || !ai.aiReady);

  const send = () =>
    start(async () => {
      const r = await bulkInviteAction(picked, days ? Number(days) : null);
      toast.result(r, "Done.");
      if (r.results) setResult(r.results);
      router.refresh();
      load();
    });

  return (
    <Modal
      title="Invite applicants to an AI interview"
      wide
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>Close</button>
          <button type="button" className={btnPrimary} disabled={busy || !picked.length || blocked} onClick={send}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send to {picked.length || "selected"}
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-[1fr_12rem]">
        <label className="text-sm font-medium text-uk-heading">
          Job
          <select className={fieldCls} value={position} onChange={(e) => setPosition(e.target.value)}>
            <option value="">Choose a job…</option>
            {(data?.positions ?? []).map((p) => <option key={p.position} value={p.position}>{p.position} ({p.total})</option>)}
          </select>
        </label>
        <label className="text-sm font-medium text-uk-heading">
          Days to complete
          <select className={fieldCls} value={days} onChange={(e) => setDays(e.target.value)}>
            <option value="">Default{ai?.linkOpenDays ? ` (${ai.linkOpenDays})` : ""}</option>
            {DAYS_TO_COMPLETE.map((d) => <option key={d} value={d}>{d} day{d > 1 ? "s" : ""}</option>)}
          </select>
        </label>
      </div>

      <fieldset className="mt-3">
        <legend className="text-sm font-medium text-uk-heading">Application status</legend>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1">
          {APPLICATION_STATUSES.map((s) => (
            <label key={s} className="flex items-center gap-1.5 text-xs text-uk-body">
              <input type="checkbox" className={checkCls} checked={statuses.includes(s)} onChange={() => toggleStatus(s)} />
              {applicationStatusLabel[s]}
            </label>
          ))}
        </div>
        <p className="mt-1 text-xs text-uk-muted">None ticked: every status.</p>
      </fieldset>

      {result && <div className="mt-4"><BulkResults results={result} title="Invitations" /></div>}

      {ai && blocked && (
        <p role="alert" className="mt-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" />
          {!ai.aiReady
            ? "The Claude API key is not set (Admin, API keys), so no AI interview can be sent yet."
            : ai.disabledForJob
              ? "AI interviews are switched off for this job (AI interview settings, Settings per job)."
              : "AI interviews are switched off. Turn them on in AI interview settings."}
        </p>
      )}

      <div className="mt-4">
        {data && !data.ok && <p role="alert" className="text-sm text-red-700 dark:text-red-400">Could not load the applicants ({data.message}). <button type="button" className="underline" onClick={load}>Try again</button></p>}
        {!position && data?.ok !== false && <p className="text-uk-muted">Choose a job to see its applicants.</p>}
        {position && loading && !items.length && <p className="text-uk-muted" role="status">Loading…</p>}
        {position && data?.ok && ai && (
          <>
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-uk-line pb-2">
              <label className="flex items-center gap-2 text-sm font-medium text-uk-heading">
                <input type="checkbox" className={checkCls} checked={allOn} disabled={!items.length} onChange={() => setPicked(allOn ? [] : items.slice(0, MAX).map((a) => a.id))} />
                Select all{items.length > MAX ? ` (first ${MAX})` : ""}
              </label>
              <span className="text-xs text-uk-muted" aria-live="polite">{data.total} without an open AI interview{data.truncated ? ` (showing the newest ${items.length})` : ""} · {picked.length} selected</span>
            </div>
            {items.length === 0 ? (
              <p className="py-6 text-center text-uk-muted">No applicants to invite: everyone with these statuses already has an open AI interview, or there are none.</p>
            ) : (
              <ul className="max-h-[45vh] divide-y divide-uk-line overflow-y-auto">
                {items.map((a) => (
                  <li key={a.id}>
                    <label className="flex cursor-pointer items-start gap-3 py-2.5">
                      <input type="checkbox" className={checkCls} checked={picked.includes(a.id)} onChange={() => toggle(a.id)} aria-label={`Invite ${a.name}`} />
                      <span className="min-w-0 flex-1">
                        <span className="font-semibold text-uk-heading">{a.name}</span> <span className="text-uk-muted">{a.email}</span>
                        <span className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-uk-muted">
                          <TypeBadge type={a.experienceType} />
                          <span>{isApplicationStatus(a.status) ? applicationStatusLabel[a.status] : a.status}</span>
                          <span>applied {fmt(a.createdAt)}</span>
                          {a.previous && <span className="text-amber-700 dark:text-amber-300">Earlier AI interview: {a.previous.label}{a.previous.overall !== null ? ` · ${a.previous.overall}/100` : ""}</span>}
                        </span>
                      </span>
                    </label>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      <p className="mt-3 text-xs text-uk-muted">Each AI interview uses Claude credit. Applicants who can&apos;t be invited (AI off for the job, an open interview already) are skipped and listed.</p>
    </Modal>
  );
}
