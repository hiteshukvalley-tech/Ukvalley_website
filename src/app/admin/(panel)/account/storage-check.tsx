"use client";

import { useEffect, useState } from "react";
import Link from "@/components/site/intent-link";
import { CircleCheck, Download, Loader2, Search, ShieldCheck, TriangleAlert } from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/admin/toast";
import type { FileCheckResult } from "@/lib/file-check";
import { BACKUP_LABEL, formatBytes, fullBackupSummary, type BackupKind, type BackupPlan } from "@/lib/storage-shared";
import { backupLinkAction, backupPlanAction, checkFilesAction } from "./storage-actions";

// Settings → File storage → "Check all files" and "Download a backup" (GrowthValley's FileCheck):
// looks for every résumé and interview recording where it is saved and lists anything missing, and
// downloads a .zip of the résumés, the recordings, the database records, or everything at once.

const day = (d: string | null) => (d ? new Date(d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" }) : "—");

function Missing<T>({ title, rows, render }: { title: string; rows: T[]; render: (row: T) => React.ReactNode }) {
  if (!rows.length) return null;
  return (
    <div>
      <p className="text-sm font-medium text-red-700 dark:text-red-300">{title}</p>
      <ul className="mt-1 max-h-72 divide-y divide-uk-line overflow-auto rounded-lg border border-uk-line text-sm" data-lenis-prevent>
        {rows.map(render)}
      </ul>
    </div>
  );
}

function Icon({ bad }: { bad: boolean }) {
  return bad ? <TriangleAlert className="mr-1 inline h-4 w-4" /> : <CircleCheck className="mr-1 inline h-4 w-4" />;
}

function CheckResult({ r }: { r: FileCheckResult }) {
  const rec = r.recordings;
  const recBad = rec.missing.length > 0 || rec.interviewsWithout.length > 0;
  const tone = (bad: boolean) => `rounded-lg px-4 py-3 text-sm ${bad ? "bg-red-500/10 text-red-700 dark:text-red-300" : "bg-emerald-500/10 text-emerald-800 dark:text-emerald-200"}`;
  return (
    <div className="space-y-4" data-testid="file-check-result">
      <div className="grid gap-3 sm:grid-cols-2">
        <p className={tone(r.resumes.missingCount > 0)}>
          <Icon bad={r.resumes.missingCount > 0} />
          Resumes: <strong>{r.resumes.stored}</strong> of {r.resumes.total} stored{r.resumes.missingCount ? `, ${r.resumes.missingCount} missing` : ""}
        </p>
        <p className={tone(recBad)}>
          <Icon bad={recBad} />
          Recordings: <strong>{rec.stored}</strong> of {rec.parts} parts complete{rec.missing.length ? `, ${rec.missing.length} with missing pieces` : ""}
        </p>
      </div>
      <Missing
        title="Resumes not stored anywhere (ask the candidate for it, then use Replace on the application page)"
        rows={r.resumes.missing}
        render={(a) => (
          <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <span>
              <Link href={`/admin/applications/${a.id}`} className="font-medium text-uk-heading underline hover:text-uk-blue">{a.name}</Link> · {a.position} · applied {day(a.appliedAt)}
            </span>
            <span className="text-xs text-uk-muted">{a.ref} · {a.file}{a.storage ? ` · ${a.storage}` : ""}</span>
          </li>
        )}
      />
      <Missing
        title="Recording parts with missing pieces (they play only partly)"
        rows={rec.missing}
        render={(x) => (
          <li key={x.key} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <Link href={`/admin/ai-interviews/${x.interviewId}`} className="font-medium text-uk-heading underline hover:text-uk-blue">{x.candidate || "Interview"}</Link>
            <span className="text-xs text-uk-muted">{x.position} · part {x.part} · {x.missingPieces} of {x.pieces} pieces missing</span>
          </li>
        )}
      />
      <Missing
        title="Completed video interviews without any recording"
        rows={rec.interviewsWithout}
        render={(x) => (
          <li key={x.interviewId} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
            <Link href={`/admin/ai-interviews/${x.interviewId}`} className="font-medium text-uk-heading underline hover:text-uk-blue">{x.candidate || "Interview"}</Link>
            <span className="text-xs text-uk-muted">{x.position} · completed {day(x.completedAt)}</span>
          </li>
        )}
      />
      {!r.resumes.missingCount && !recBad && <p className="text-sm text-emerald-700 dark:text-emerald-300">Every resume and recording is stored and can be opened.</p>}
      <p className="text-xs text-uk-muted">Checked {new Date(r.at).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}.</p>
    </div>
  );
}

export function StorageCheck({ backup = false }: { backup?: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<FileCheckResult | null>(null);
  const check = async () => {
    setBusy(true);
    try {
      const r = await checkFilesAction();
      if (r.ok) setResult(r.result);
      else toast.error(r.message);
    } catch {
      toast.error("Could not check the files. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4 rounded-2xl border border-uk-line bg-uk-card p-5" id="file-check">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="flex items-center gap-2 text-sm font-semibold text-uk-heading"><ShieldCheck className="h-4 w-4 text-uk-blue" /> Check all files</p>
          <p className="mt-1 text-sm text-uk-muted">Looks for every resume and interview recording where it is saved and lists anything missing.</p>
        </div>
        <button
          type="button"
          onClick={check}
          disabled={busy}
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60"
        >
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} {busy ? "Checking…" : "Check all files"}
        </button>
      </div>
      {result && <CheckResult r={result} />}
      {backup && <Backup />}
    </div>
  );
}

/** Plan of a backup kind (counts and size). */
function usePlan(kind: BackupKind, from: string, to: string) {
  const [state, setState] = useState<{ key: string; plan: BackupPlan | null; error: string }>({ key: "", plan: null, error: "" });
  const key = `${kind}|${from}|${to}`;
  useEffect(() => {
    let live = true;
    backupPlanAction(kind, from, to)
      .then((r) => live && setState({ key, plan: r.ok ? r.plan : null, error: r.ok ? "" : r.message }))
      .catch(() => live && setState({ key, plan: null, error: "Couldn’t count the files." }));
    return () => {
      live = false;
    };
  }, [kind, from, to, key]);
  return state.key === key ? { plan: state.plan, error: state.error } : { plan: null, error: "" };
}

const sec =
  "inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const pri =
  "btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60";

/** "Download a backup": the full backup in one click, or one part at a time (résumés and recordings also for a date range). */
function Backup() {
  const [busy, setBusy] = useState("");
  const [kind, setKind] = useState<BackupKind>("resumes");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const dated = kind === "resumes" || kind === "recordings";
  const { plan, error: planError } = usePlan(kind, dated ? from : "", dated ? to : "");
  const { plan: full, error: fullError } = usePlan("all", "", "");

  const download = async (k: BackupKind) => {
    setBusy(`backup-${k}`);
    try {
      const d = k === "resumes" || k === "recordings";
      const r = await backupLinkAction(k, d ? from : "", d ? to : "");
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      // The browser saves the zip itself (a link valid for 15 minutes); the page stays open.
      window.location.assign(r.url);
      toast.success(
        k === "all"
          ? `Full backup (${formatBytes(r.plan.bytes)}) is downloading. Keep this page open until the browser has saved it.`
          : k === "data"
            ? `Backup of ${Number(r.plan.records).toLocaleString("en-IN")} database records is downloading.`
            : `Backup of ${r.plan.files} ${BACKUP_LABEL[k]} (${formatBytes(r.plan.bytes)}) is downloading.`
      );
    } catch {
      toast.error("The backup could not start. Please try again.");
    } finally {
      setBusy("");
    }
  };

  const planText = () => {
    if (planError) return `Couldn’t count the files: ${planError}`;
    if (!plan) return "Counting…";
    if (plan.filesOnLive) return plan.filesOnLiveMessage;
    if (kind === "data") return plan.canDownload ? `${Number(plan.records).toLocaleString("en-IN")} records in ${plan.tables} tables (applications, interviews, jobs, emails, settings…).` : "Only admins with full access can download the database records.";
    if (!plan.files) return `No ${BACKUP_LABEL[kind]} in these dates.`;
    if (plan.tooLarge) return `${plan.files} files, ${formatBytes(plan.bytes)}: too much for one download, choose a shorter date range.`;
    return `${plan.files} files, about ${formatBytes(plan.bytes)}.`;
  };

  return (
    <div className="border-t border-uk-line pt-4">
      <p className="flex items-center gap-2 text-sm font-semibold text-uk-heading"><Download className="h-4 w-4 text-uk-blue" /> Download a backup</p>
      <p className="mt-1 text-sm text-uk-muted">
        A .zip saved straight to this computer. Keep it on another computer or drive: if the server or the database ever loses anything, it can be put back from here. Always download one before a redeploy.
      </p>

      {/* One click: everything in one zip. */}
      <div className="mt-3 rounded-lg border border-uk-blue/40 bg-uk-blue/5 p-4" data-testid="full-backup">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-semibold text-uk-heading">Full backup</p>
            <p className="mt-0.5 text-sm text-uk-body">The database records, every resume and every interview recording in one .zip.</p>
            <p className="mt-1 text-xs text-uk-muted" role="status">
              {fullError
                ? `Couldn’t count the files: ${fullError}`
                : !full
                  ? "Counting…"
                  : full.filesOnLive
                    ? full.filesOnLiveMessage
                    : !full.canDownload
                      ? "Only admins with full access can download a full backup. You can still download the resumes and recordings below."
                      : full.tooLarge
                        ? `${formatBytes(full.bytes)}: too much for one zip (about 4 GB). Download the database records, the resumes and the recordings one by one below.`
                        : fullBackupSummary(full)}
            </p>
          </div>
          <button type="button" className={pri} onClick={() => download("all")} disabled={!!busy || !full?.canDownload || full?.tooLarge || full?.filesOnLive}>
            {busy === "backup-all" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download full backup
          </button>
        </div>
      </div>

      {/* One kind at a time (resumes and recordings also for a date range). */}
      <p className="mt-4 text-sm font-medium text-uk-heading">Or one part at a time</p>
      <div className="mt-2 flex flex-wrap items-end gap-3">
        <div>
          <label htmlFor="bk-kind" className="block text-xs font-medium text-uk-muted">What</label>
          <select
            id="bk-kind"
            className="mt-1 h-10 rounded-lg border border-uk-line bg-uk-card px-3 text-sm text-uk-heading"
            value={kind}
            onChange={(e) => setKind(e.target.value as BackupKind)}
          >
            <option value="resumes">Resumes</option>
            <option value="recordings">Interview recordings</option>
            <option value="data">Database records (all data)</option>
          </select>
        </div>
        {dated && (
          <>
            <div>
              <label htmlFor="bk-from" className="block text-xs font-medium text-uk-muted">From (optional)</label>
              <Input id="bk-from" type="date" className="mt-1 h-10" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} />
            </div>
            <div>
              <label htmlFor="bk-to" className="block text-xs font-medium text-uk-muted">To (optional)</label>
              <Input id="bk-to" type="date" className="mt-1 h-10" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} />
            </div>
          </>
        )}
        <button type="button" className={sec} onClick={() => download(kind)} disabled={!!busy || !plan?.files || plan?.tooLarge || plan?.canDownload === false || plan?.filesOnLive}>
          {busy === `backup-${kind}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Download backup
        </button>
      </div>
      <p className="mt-2 text-xs text-uk-muted" role="status">{planText()}</p>
      <p className="mt-1 text-xs text-uk-muted">
        Resumes come in folders by position, recordings as .webm per part, each with an index.csv. The database records are one JSON file per table (password hashes left out) with a README on how to restore them.
      </p>
    </div>
  );
}

