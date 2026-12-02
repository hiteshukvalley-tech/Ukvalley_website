"use client";

import { useState, useTransition } from "react";
import { Ban, Copy, Link2, Loader2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { SHARE_HOURS, type ShareRow } from "@/lib/ai-interview/sharing-view";
import { createShareAction, revokeShareAction } from "../actions";

// "Share with a hiring manager" (GrowthValley v3): a read-only report link
// that expires, optionally with the recording. The link is shown once.

const btn = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";
const STATUS: Record<ShareRow["status"], [string, string]> = {
  ok: ["Active", "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"],
  expired: ["Expired", "bg-uk-surface-2 text-uk-muted"],
  revoked: ["Revoked", "bg-red-500/12 text-red-700 dark:text-red-300"],
  missing: ["Expired", "bg-uk-surface-2 text-uk-muted"],
};
const fmt = (d: Date | string | undefined) =>
  d ? new Date(d).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }) : "";

export function ShareCard({ id, shares, shareable, hasRecording }: { id: string; shares: ShareRow[]; shareable: boolean; hasRecording: boolean }) {
  const [open, setOpen] = useState(false);
  const [hours, setHours] = useState(72);
  const [withRec, setWithRec] = useState(false);
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [pending, start] = useTransition();

  const create = () =>
    start(async () => {
      const r = await createShareAction(id, hours, withRec);
      toast.result(r, "Link created.");
      if (r.ok && r.url && r.expiresAt) setLink({ url: r.url, expiresAt: r.expiresAt });
    });
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.success("Link copied.");
    } catch {
      toast.error("Copying did not work: select the link and copy it.");
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="text-sm text-uk-muted">A read-only report link that expires. It shows no contact details.</p>
        {!open && (
          <button type="button" className={btn} disabled={!shareable} onClick={() => { setOpen(true); setLink(null); }}>
            <Link2 className="h-4 w-4" /> Create a link
          </button>
        )}
      </div>
      {!shareable && <p className="text-xs text-uk-muted">Only an interview the candidate has taken (completed, or ended with answers) can be shared.</p>}

      {open && (
        <div className="rounded-xl border border-uk-line bg-uk-surface-2 p-4">
          {link ? (
            <div className="space-y-3">
              <p className="text-sm font-medium text-uk-heading">Copy this link now: it is shown only once.</p>
              <div className="flex gap-2">
                <label htmlFor="share-url" className="sr-only">Report link</label>
                <input id="share-url" readOnly value={link.url} onFocus={(e) => e.target.select()} className="h-9 min-w-0 flex-1 rounded-lg border border-input bg-uk-card px-2.5 font-mono text-xs text-uk-body" />
                <button type="button" className={btn} onClick={() => copy(link.url)}><Copy className="h-4 w-4" /> Copy</button>
              </div>
              <p className="text-xs text-uk-muted">The link works for {SHARE_HOURS.find(([h]) => h === hours)?.[1] ?? `${hours} hours`} (until {fmt(link.expiresAt)}).</p>
              <button type="button" className={btn} onClick={() => setOpen(false)}>Done</button>
            </div>
          ) : (
            <div className="space-y-3">
              <fieldset>
                <legend className="text-sm font-medium text-uk-heading">The link works for</legend>
                <div className="mt-2 flex flex-wrap gap-2">
                  {SHARE_HOURS.map(([h, label]) => (
                    <label key={h} className={`cursor-pointer rounded-lg border px-3 py-1.5 text-sm font-medium ${hours === h ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:bg-uk-card"}`}>
                      <input type="radio" name="share-hours" className="sr-only" checked={hours === h} onChange={() => setHours(h)} />
                      {label}
                    </label>
                  ))}
                </div>
              </fieldset>
              {hasRecording && (
                <label className="flex items-start gap-2 text-sm text-uk-body">
                  <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={withRec} onChange={(e) => setWithRec(e.target.checked)} />
                  <span>Include the recording<span className="block text-xs text-uk-muted">The video and audio can be played from the shared page.</span></span>
                </label>
              )}
              <p className="text-xs text-uk-muted">The shared page shows the candidate&apos;s name, the AI report, the transcript and the test score. It shows no contact details (email, phone), no resume, team notes or HR decision. Anyone with the link can open it until it expires.</p>
              <div className="flex gap-2">
                <button type="button" disabled={pending} onClick={create} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-3 text-sm font-semibold text-uk-white disabled:opacity-60">
                  {pending && <Loader2 className="h-4 w-4 animate-spin" />} Create the link
                </button>
                <button type="button" className={btn} onClick={() => setOpen(false)}>Cancel</button>
              </div>
            </div>
          )}
        </div>
      )}

      {shares.length > 0 && (
        <ul className="divide-y divide-uk-line text-sm">
          {shares.map((s) => {
            const [label, cls] = STATUS[s.status];
            return (
              <li key={s.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${cls}`}>{label}</span>
                    <span className="text-uk-body">Created {fmt(s.createdAt)}{s.createdBy ? ` by ${s.createdBy}` : ""}</span>
                  </p>
                  <p className="mt-0.5 text-xs text-uk-muted">
                    {s.status === "revoked" ? `Revoked ${fmt(s.revokedAt)}${s.revokedBy ? ` by ${s.revokedBy}` : ""}` : `${s.status === "ok" ? "Expires" : "Expired"} ${fmt(s.expiresAt)}`}
                    {" · "}
                    {s.views} view{s.views === 1 ? "" : "s"}
                    {s.lastViewedAt ? ` (last ${fmt(s.lastViewedAt)})` : ""}
                    {s.includeRecording ? " · with recording" : ""}
                  </p>
                </div>
                {s.active && (
                  <button
                    type="button"
                    disabled={pending}
                    className="inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-medium text-red-700 hover:bg-red-500/10 dark:text-red-300"
                    onClick={() =>
                      start(async () => {
                        if (!(await confirmDialog("Revoke this link? The hiring manager can no longer open the report."))) return;
                        toast.result(await revokeShareAction(id, s.id), "Revoked.");
                      })
                    }
                  >
                    <Ban className="h-3.5 w-3.5" /> Revoke
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
