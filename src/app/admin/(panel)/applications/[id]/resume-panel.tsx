"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CircleAlert, Download, ExternalLink, Eye, EyeOff, FileText, Loader2, Trash2, Upload } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { uploadResumeAction } from "../actions";
import { RESUME_ACCEPT } from "@/lib/applications-validation";

const RESUME_MAX = 5 * 1024 * 1024;
const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";

const formatBytes = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

/** Upload (or replace) the resume: PDF or DOCX up to 5 MB, checked again by the server. */
function ResumeUpload({ id, label = "Upload resume", className = btn }: { id: string; label?: string; className?: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, start] = useTransition();
  const pick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    if (!/\.(pdf|docx)$/i.test(file.name)) return void toast.error("Choose a PDF or DOCX file (old .doc files can't be shown in the viewer).");
    if (file.size > RESUME_MAX) return void toast.error("The resume must be 5 MB or smaller.");
    const form = new FormData();
    form.append("resume", file);
    start(async () => {
      const r = await uploadResumeAction(id, form).catch(() => ({ ok: false, message: "Could not save the resume." }));
      toast.result(r, "Resume saved");
      if (r.ok) router.refresh();
    });
  };
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={RESUME_ACCEPT}
        className="hidden"
        onChange={pick}
      />
      <button type="button" className={className} onClick={() => input.current?.click()} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />} {busy ? "Uploading…" : label}
      </button>
    </>
  );
}

/**
 * The resume row of the application (as GrowthValley): open, download and
 * replace it; upload one when there is none, or when its file is missing.
 */
export function ResumeRow({ id, name, size, available, pdf, deleted }: { id: string; name: string; size: number; available: boolean; pdf: boolean; deleted?: { at: string; reason?: string } | null }) {
  const href = `/admin/applications/${id}/resume`;
  // Deleted by the automatic clean-up (Settings → Automatic file clean-up): say when and why (GrowthValley's text).
  if (deleted) {
    return (
      <div className="rounded-lg border border-uk-line bg-uk-surface-2 p-3 text-uk-body" data-testid="resume-deleted">
        <p className="flex items-start gap-2 font-medium">
          <Trash2 className="mt-0.5 h-4 w-4 shrink-0" /> The resume{name ? ` (${name})` : ""} was deleted automatically on{" "}
          {new Date(deleted.at).toLocaleDateString("en-IN", { dateStyle: "medium", timeZone: "Asia/Kolkata" })}.
        </p>
        {deleted.reason && <p className="mt-1 text-xs">{deleted.reason}</p>}
        <div className="mt-2">
          <ResumeUpload id={id} />
        </div>
      </div>
    );
  }
  if (!name) {
    return (
      <span className="flex flex-wrap items-center gap-3">
        <span className="text-uk-muted">No resume</span>
        <ResumeUpload id={id} />
      </span>
    );
  }
  if (!available) {
    return (
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
        <p className="flex items-start gap-2 font-medium">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> The resume file ({name}) is missing on the server.
        </p>
        <p className="mt-1 text-xs">
          If the HR notice email for this application was sent, the resume is attached to it: upload that file here (or ask the applicant to send it again).
        </p>
        <div className="mt-2">
          <ResumeUpload id={id} />
        </div>
      </div>
    );
  }
  return (
    <span className="flex flex-wrap items-center gap-3">
      <span className="inline-flex items-center gap-1.5">
        <FileText className="h-4 w-4 text-uk-blue" /> {name}
        <span className="text-uk-muted">({formatBytes(size)})</span>
      </span>
      {/* Plain links: they open/download a file, not a page. */}
      {pdf ? (
        <a href={href} target="_blank" rel="noopener" className={btn}>
          <ExternalLink className="h-3.5 w-3.5" /> Open
        </a>
      ) : (
        <button type="button" className={btn} onClick={() => toast.error("Browsers can only open PDF files. Use Download to save this file, or Show it below.")}>
          <ExternalLink className="h-3.5 w-3.5" /> Open
        </button>
      )}
      <a href={`${href}?download=1`} className={btn}>
        <Download className="h-3.5 w-3.5" /> Download
      </a>
      <ResumeUpload id={id} label="Replace" className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60" />
    </span>
  );
}

// A Word resume (turned into HTML by the server) inside a sandboxed frame: no scripts run, links
// open in a new tab (as GrowthValley's CandidateMedia).
const wordPage = (html: string) => `<!doctype html><html><head><meta charset="utf-8"><base target="_blank"><style>
body{font:14px/1.55 system-ui,-apple-system,"Segoe UI",Roboto,Arial,sans-serif;color:#0f172a;background:#fff;margin:0;padding:28px 32px;max-width:860px}
h1,h2,h3{line-height:1.25;margin:1.1em 0 .4em}h1{font-size:22px}h2{font-size:18px}h3{font-size:15px}
p{margin:.35em 0}ul,ol{margin:.35em 0;padding-left:1.4em}table{border-collapse:collapse;margin:.6em 0;max-width:100%}
td,th{border:1px solid #cbd5e1;padding:4px 8px;vertical-align:top}img{max-width:100%;height:auto}a{color:#1d4ed8}
</style></head><body>${html}</body></html>`;

/** A Word (.docx) resume shown as a page (fetched when the viewer opens). */
function WordResume({ id, name }: { id: string; name: string }) {
  const [html, setHtml] = useState<string | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let alive = true;
    fetch(`/admin/applications/${id}/resume/preview`)
      .then(async (r) => {
        const body = (await r.json().catch(() => ({}))) as { html?: string; message?: string };
        if (!alive) return;
        if (!r.ok) setError(body.message || "The resume could not be shown.");
        else setHtml(body.html ?? "");
      })
      .catch(() => alive && setError("The resume could not be shown."));
    return () => {
      alive = false;
    };
  }, [id]);
  if (error) {
    return (
      <p role="alert" className="border-t border-uk-line px-6 py-6 text-sm text-uk-muted">
        {error} <a href={`/admin/applications/${id}/resume?download=1`} className="font-medium text-uk-blue hover:underline">Download</a>
      </p>
    );
  }
  if (html === null) {
    return (
      <p className="flex items-center gap-2 border-t border-uk-line px-6 py-6 text-sm text-uk-muted">
        <Loader2 className="h-4 w-4 animate-spin" /> Loading the resume…
      </p>
    );
  }
  return (
    <div className="border-t border-uk-line px-6 py-4">
      <p className="mb-2 text-xs text-uk-muted">Word file shown as text; use Download for the original layout.</p>
      <iframe
        title={`Resume: ${name}`}
        srcDoc={wordPage(html)}
        sandbox="allow-popups allow-popups-to-escape-sandbox"
        className="block h-[75vh] max-h-[900px] min-h-[420px] w-full rounded-lg border border-uk-line bg-white"
      />
    </div>
  );
}

/**
 * The PDF viewer takes the keyboard focus when it loads; give it back to the page once (unless HR
 * already pointed at or clicked into the resume), so Alt + ← / → (Previous / Next applicant) work,
 * as GrowthValley's ResumeViewer. Watches for 6 s: slow PCs grab the focus a while after "load".
 */
function releaseFocus(frame: HTMLIFrameElement) {
  clearInterval(Number(frame.dataset.watch || 0));
  const started = Date.now();
  const watch = window.setInterval(() => {
    if (!frame.isConnected || frame.dataset.used || Date.now() - started > 6000) return clearInterval(watch);
    if (document.activeElement === frame) {
      frame.blur();
      clearInterval(watch);
    }
  }, 250);
  frame.dataset.watch = String(watch);
}

/**
 * The resume on the page itself (as GrowthValley's ResumeViewer), shown from the start: a PDF by
 * the browser, a Word file as a page; Download and Hide / Show in its header.
 */
export function ResumeViewer({ id, name, pdf }: { id: string; name: string; pdf: boolean }) {
  const [open, setOpen] = useState(true);
  const used = (e: React.SyntheticEvent<HTMLIFrameElement>) => {
    e.currentTarget.dataset.used = "1";
  };
  return (
    <section id="resume-viewer" className="rounded-2xl border border-uk-line bg-uk-card" aria-labelledby="resume-view-title">
      <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
        <h2 id="resume-view-title" className="flex min-w-0 items-center gap-2">
          <FileText className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
          <span className="font-heading text-lg font-semibold text-uk-heading">Resume</span>
          <span className="truncate text-sm font-normal text-uk-muted">{name}</span>
        </h2>
        <span className="flex flex-wrap gap-2">
          <a href={`/admin/applications/${id}/resume?download=1`} className={btn}>
            <Download className="h-3.5 w-3.5" /> Download
          </a>
          <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-sm font-medium text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">
            {open ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />} {open ? "Hide" : "Show"}
          </button>
        </span>
      </div>
      {open &&
        (pdf ? (
          <iframe
            title={`Resume: ${name}`}
            src={`/admin/applications/${id}/resume`}
            onLoad={(e) => releaseFocus(e.currentTarget)}
            onMouseDown={used}
            onPointerEnter={used}
            className="block h-[75vh] max-h-[900px] min-h-[420px] w-full rounded-b-2xl border-t border-uk-line bg-white"
          />
        ) : (
          <WordResume id={id} name={name} />
        ))}
    </section>
  );
}
