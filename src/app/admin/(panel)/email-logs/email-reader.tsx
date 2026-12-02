"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/site/intent-link";
import { ArrowRight, Loader2, X } from "lucide-react";
import { isApplicationStatus } from "@/lib/applications-validation";
import { ApplicationStatusBadge } from "../applications/application-ui";
import { readEmailLogAction, type EmailLogView } from "./actions";

const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" });

/** The subject of a log row: opens the email in a reader (as GrowthValley's EmailReader). */
export function EmailSubjectButton({ id, subject }: { id: string; subject: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} title={`Read: ${subject || "(no subject)"}`} className="block max-w-80 truncate text-left font-medium text-uk-heading hover:text-uk-blue hover:underline">
        {subject || <span className="text-uk-muted">(no subject)</span>}
      </button>
      {open && <EmailReader id={id} onClose={() => setOpen(false)} />}
    </>
  );
}

function EmailReader({ id, onClose }: { id: string; onClose: () => void }) {
  const [log, setLog] = useState<EmailLogView | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    readEmailLogAction(id).then(
      (r) => alive && ("error" in r ? setError(r.error) : setLog(r)),
      () => alive && setError("Could not load the email.")
    );
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => {
      alive = false;
      document.removeEventListener("keydown", onKey);
    };
  }, [id, onClose]);
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onPointerDown={(e) => e.target === e.currentTarget && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={log?.subject || "Email"} data-lenis-prevent className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-uk-line bg-uk-card p-5 text-left shadow-xl">
        <div className="mb-4 flex items-start justify-between gap-3">
          <h2 className="font-heading text-lg font-semibold text-uk-heading">{log?.subject || "Email"}</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading"><X className="h-5 w-5" /></button>
        </div>
        {error ? (
          <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>
        ) : !log ? (
          <p className="flex items-center gap-2 text-sm text-uk-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
        ) : (
          <div className="space-y-4 text-sm">
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
              <dt className="text-uk-muted">To</dt><dd className="break-all text-uk-heading">{log.to || "—"}</dd>
              <dt className="text-uk-muted">Applicant</dt><dd className="text-uk-heading">{log.applicantName || "—"}{log.position ? ` · ${log.position}` : ""}</dd>
              <dt className="text-uk-muted">Type</dt>
              <dd className="flex flex-wrap items-center gap-2 text-uk-heading">{log.kindLabel}{isApplicationStatus(log.status) && <ApplicationStatusBadge status={log.status} />}</dd>
              <dt className="text-uk-muted">Sent</dt><dd className="text-uk-heading">{when(log.at)} · {log.sentBy || "Automatic"}</dd>
              <dt className="text-uk-muted">Result</dt>
              <dd className={log.result === "sent" ? "text-emerald-700 dark:text-emerald-300" : "text-destructive"}>{log.result === "sent" ? "Sent" : `Failed${log.error ? `: ${log.error}` : ""}`}</dd>
            </dl>
            {log.body ? (
              <div className="whitespace-pre-wrap rounded-xl border border-uk-line bg-uk-surface-2 p-4 leading-relaxed text-uk-body">{log.body}</div>
            ) : (
              <p className="text-uk-muted">The text of this email was not stored.</p>
            )}
            {log.details.length > 0 && (
              <dl data-testid="email-details" className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-xl border border-uk-line p-4">
                {log.details.map(([k, v]) => (
                  <div key={k} className="contents">
                    <dt className="text-uk-muted">{k}</dt>
                    <dd className="whitespace-pre-wrap break-words text-uk-heading">{v}</dd>
                  </div>
                ))}
              </dl>
            )}
            {log.applicationId && (
              <Link href={`/admin/applications/${log.applicationId}`} onClick={onClose} className="inline-flex items-center gap-1 font-medium text-uk-blue hover:underline">
                Open the application <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            )}
          </div>
        )}
      </div>
    </div>,
    document.body
  );
}
