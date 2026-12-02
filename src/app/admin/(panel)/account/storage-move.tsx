"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, CircleCheck, Loader2, Pencil, Repeat, Save, TriangleAlert, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import {
  AREA_INFO, DISK_WIPE_NOTE, FILE_AREAS, FOLDER_SOURCE, STORE_LABELS, filesElsewhere, formatBytes,
  type CountsByStore, type FileArea, type FolderStatus, type MoveStatus, type StoreId,
} from "@/lib/storage-shared";
import { changeFolderAction, copyAgainAction, folderStatusAction, moveStatusAction, startMoveAction } from "./storage-actions";

// Settings → File storage → "Move existing files" and the server-disk folder ("Change folder"),
// GrowthValley's FileStorageSettings MoveProgress and DiskFolder, in Ukvalley's colours.

const btn =
  "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
const primary =
  "btn-sheen inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60";
const when = (d: string | null | undefined) => (d ? new Date(d).toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" }) : "");

function MoveProgress({ move }: { move: MoveStatus | null }) {
  if (!move) return null;
  const parts: [string, MoveStatus["resumes"]][] = [];
  if (move.area !== "recordings") parts.push(["Resumes", move.resumes]);
  if (move.area !== "resumes") parts.push(["Recordings", move.recordings]);
  return (
    <div className={`rounded-lg border p-4 text-sm ${move.running ? "border-uk-blue/30 bg-uk-blue/10" : "border-uk-line bg-uk-surface-2"}`} role="status" aria-live="polite">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold text-uk-heading">
        {move.running ? <Loader2 className="h-4 w-4 animate-spin" /> : <CircleCheck className="h-4 w-4 text-emerald-600" />}
        {move.running ? `Moving files to ${move.toLabel}…` : `Last move to ${move.toLabel}: finished ${when(move.finishedAt)}`}
        {move.by ? <span className="font-normal text-uk-muted">· by {move.by}</span> : null}
      </p>
      <ul className="mt-2 space-y-1 text-uk-body">
        {parts.map(([label, c]) => (
          <li key={label}>
            <span className="font-medium">{label}:</span> {c.done} of {c.total} checked · <span className="text-emerald-700 dark:text-emerald-300">{c.moved} moved</span> · {c.already} already there
            {c.missing ? <> · <span className="text-amber-700 dark:text-amber-300">{c.missing} not stored anywhere</span></> : null}
            {c.failed ? <> · <span className="text-destructive">{c.failed} failed (left where they were)</span></> : null}
            {c.missingPieces ? <> · <span className="text-amber-700 dark:text-amber-300">{c.missingPieces} recording piece(s) missing</span></> : null}
          </li>
        ))}
      </ul>
      <p className="mt-1 text-xs text-uk-muted">{formatBytes(move.bytes)} copied. Each file is checked byte for byte before its old copy is deleted.</p>
      {move.errors?.length > 0 && (
        <details className="mt-2 text-xs text-uk-body">
          <summary className="cursor-pointer">Details ({move.errors.length})</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">{move.errors.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** "Move existing files": moves files saved earlier to the place chosen above; shows the progress (read every 2 seconds). */
export function MoveFiles({ initial, counts, effective, canEdit }: { initial: MoveStatus | null; counts: CountsByStore | null; effective: Record<FileArea, StoreId>; canEdit: boolean }) {
  const router = useRouter();
  const [move, setMove] = useState(initial);
  const [busy, setBusy] = useState("");
  const running = !!move?.running;

  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(async () => {
      const m = await moveStatusAction().catch(() => null);
      if (!m) return;
      setMove(m);
      if (!m.running) {
        clearInterval(t);
        router.refresh();
        const failed = m.resumes.failed || m.recordings.failed;
        if (failed) toast.error("Move finished, some files could not be moved (see details).");
        else toast.success("Move finished.");
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, router]);

  const elsewhere = (area: FileArea) => (counts ? filesElsewhere(counts, area, effective[area]) : 0);
  const start = async (area: FileArea | "all") => {
    const to = effective[area === "all" ? "resumes" : area];
    const what = area === "all" ? "resumes and recordings" : area === "resumes" ? "resumes" : "finished recordings";
    const ok = await confirmDialog(
      `Every ${what.replace(/s$/, "")} not yet in ${STORE_LABELS[to]} is copied there, checked, and then deleted from its old place. Files stay viewable the whole time. This runs in the background and can take a few minutes.`,
      { title: `Move ${what} to ${STORE_LABELS[to]}?`, confirmLabel: "Move files" }
    );
    if (!ok) return;
    setBusy(`move-${area}`);
    try {
      const r = await startMoveAction(area, to);
      if (r.ok) {
        setMove(r.move);
        toast.success(r.message);
      } else toast.error(r.message);
    } catch {
      toast.error("The move could not start. Please try again.");
    } finally {
      setBusy("");
    }
  };
  const sameTarget = effective.resumes === effective.recordings;

  return (
    <div className="space-y-3 rounded-2xl border border-uk-line bg-uk-card p-5">
      <p className="flex items-center gap-2 text-sm font-semibold text-uk-heading"><Repeat className="h-4 w-4 text-uk-blue" /> Move existing files</p>
      <p className="text-sm text-uk-muted">
        Moves files saved earlier to the place chosen above (save your choice first). Recordings still being recorded are moved later. In production the server also
        moves files that are not in the chosen place there by itself every 10 minutes (never into the database).
      </p>
      <MoveProgress move={move} />
      {canEdit && (
        <div className="flex flex-wrap gap-2">
          {!elsewhere("resumes") && !elsewhere("recordings") && <p className="text-sm text-emerald-700 dark:text-emerald-300">Every file is already in its chosen place.</p>}
          {FILE_AREAS.filter((a) => elsewhere(a) > 0).map((a) => (
            <button key={a} type="button" className={btn} disabled={running || !!busy} onClick={() => start(a)}>
              {busy === `move-${a}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowRight className="h-4 w-4" />}
              Move {elsewhere(a)} {AREA_INFO[a].unit} to {STORE_LABELS[effective[a]]}
            </button>
          ))}
          {sameTarget && elsewhere("resumes") > 0 && elsewhere("recordings") > 0 && (
            <button type="button" className={primary} disabled={running || !!busy} onClick={() => start("all")}>
              <ArrowRight className="h-4 w-4" /> Move all
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function CopyProgress({ copy }: { copy: FolderStatus["copy"] }) {
  if (!copy) return null;
  const pct = copy.total ? Math.min(100, Math.round((copy.done / copy.total) * 100)) : 100;
  return (
    <div
      className={`mt-2 rounded-lg border p-3 text-xs ${copy.running ? "border-uk-blue/30 bg-uk-blue/10" : copy.failed ? "border-amber-500/30 bg-amber-500/10" : "border-emerald-500/30 bg-emerald-500/10"}`}
      role="status" aria-live="polite" data-testid="folder-copy"
    >
      <p className="flex items-center gap-1.5 font-semibold text-uk-heading">
        {copy.running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : copy.failed ? <TriangleAlert className="h-3.5 w-3.5" /> : <CircleCheck className="h-3.5 w-3.5" />}
        {copy.running ? `Copying files to the new folder… ${copy.done} of ${copy.total} (${pct}%)` : `Copy finished ${when(copy.finishedAt)}`}
      </p>
      <p className="mt-1 text-uk-body">
        {copy.copied} copied ({formatBytes(copy.bytes)}) · {copy.already} already there{copy.failed ? ` · ${copy.failed} could not be copied (they still open from the old folder)` : ""}
      </p>
      {copy.errors?.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer">Details</summary>
          <ul className="mt-1 list-disc space-y-0.5 pl-4">{copy.errors.map((e, i) => <li key={i} className="break-all">{e}</li>)}</ul>
        </details>
      )}
    </div>
  );
}

/** Server disk card: the folder where résumés and recordings are kept, and "Change folder". */
export function DiskFolder({ initial, canEdit }: { initial: FolderStatus | null; canEdit: boolean }) {
  const router = useRouter();
  const [status, setStatus] = useState(initial);
  const [open, setOpen] = useState(false);
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const running = !!status?.copy?.running;

  useEffect(() => {
    if (!running) return undefined;
    const t = setInterval(async () => {
      const s = await folderStatusAction().catch(() => null);
      if (!s) return;
      setStatus(s);
      if (!s.copy?.running) {
        clearInterval(t);
        router.refresh();
        if (s.copy?.failed) toast.error(`Copy finished: ${s.copy.failed} file(s) could not be copied (they still open from the old folder).`);
        else toast.success("All files are in the new folder.");
      }
    }, 2000);
    return () => clearInterval(t);
  }, [running, router]);

  const folder = status?.folder ?? "";
  const previous = status?.previous ?? [];
  const suggested = status?.serverDefault ?? "";

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    if (!value.trim()) return setError("Enter the folder path.");
    if (value.trim() === folder) return setError("That is already the folder in use.");
    setBusy(true);
    try {
      const r = await changeFolderAction(value.trim());
      if (r.ok) {
        setStatus(r.status);
        setOpen(false);
        toast.success(r.message);
        router.refresh();
      } else setError(r.message);
    } catch {
      setError("The folder could not be changed. Please try again.");
    } finally {
      setBusy(false);
    }
  };
  const again = async () => {
    setBusy(true);
    try {
      const r = await copyAgainAction();
      if (r.ok) {
        setStatus(r.status);
        toast.success(r.message);
      } else toast.error(r.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-3 border-t border-uk-line pt-3 text-xs text-uk-body" data-testid="disk-folder">
      <p className="font-medium text-uk-heading">Folder on the server</p>
      <p className="mt-0.5 break-all font-mono text-[13px] text-uk-heading" data-testid="disk-folder-path">{folder || "—"}</p>
      {status?.source && <p className="mt-0.5 text-uk-muted">Set by {FOLDER_SOURCE[status.source]}.</p>}
      {previous.length > 0 && (
        <p className="mt-1 text-uk-muted">
          Also read from (earlier folder{previous.length > 1 ? "s" : ""}, kept as a copy): <span className="break-all font-mono">{previous.join(", ")}</span>
        </p>
      )}
      <p className="mt-2 flex items-start gap-1.5 text-amber-800 dark:text-amber-200"><TriangleAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" /> {DISK_WIPE_NOTE}</p>
      {canEdit && !open && (
        <div className="mt-2 flex flex-wrap gap-2">
          <button type="button" className={btn} onClick={() => { setValue(folder || suggested); setError(""); setOpen(true); }} disabled={busy || running}>
            <Pencil className="h-3.5 w-3.5" /> Change folder
          </button>
          {previous.length > 0 && !running && (
            <button type="button" className={btn} onClick={again} disabled={busy} title="Copy any file of the earlier folder that is not in this folder yet">
              <Repeat className="h-3.5 w-3.5" /> Copy again
            </button>
          )}
        </div>
      )}
      <CopyProgress copy={status?.copy ?? null} />

      {open && (
        <form onSubmit={save} noValidate className="mt-3 space-y-3 rounded-lg border border-uk-line bg-uk-surface-2 p-3 text-sm" aria-label="Change the server folder">
          <p className="font-semibold text-uk-heading">Change the server folder</p>
          <p className="text-uk-body">
            Where résumés and AI interview recordings are saved on this server. It must be <strong>outside the app folder</strong> (a redeploy replaces the app folder),
            not public, and on Render on the persistent disk.
          </p>
          <div>
            <label htmlFor="disk-folder-input" className="block text-sm font-medium text-uk-heading">Folder (full path)</label>
            <Input
              id="disk-folder-input" className="mt-1 h-10 font-mono" value={value} maxLength={300} autoFocus spellCheck={false}
              placeholder={suggested || "/home/<your user>/ukvalley-files"} onChange={(e) => setValue(e.target.value)}
              aria-invalid={error ? true : undefined} aria-describedby="disk-folder-help"
            />
            <p id="disk-folder-help" className={`mt-1 text-xs ${error ? "font-medium text-destructive" : "text-uk-muted"}`} role={error ? "alert" : undefined}>
              {error || (suggested ? `Recommended: ${suggested}` : "For example /home/<your user>/ukvalley-files")}
            </p>
          </div>
          <ul className="list-disc space-y-1 pl-5 text-xs text-uk-body">
            <li>The server first checks that it can write there and that there is enough free space.</li>
            <li>New resumes and recordings go to the new folder straight away.</li>
            <li>Every file already saved is then copied there and checked; until then it still opens from the current folder.</li>
            <li>Nothing is deleted: the current folder stays as a copy. Download a backup first anyway.</li>
          </ul>
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className={btn} onClick={() => setOpen(false)} disabled={busy}><X className="h-3.5 w-3.5" /> Cancel</button>
            <button type="submit" className={primary} disabled={busy}>
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {busy ? "Checking the folder…" : "Use this folder"}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}
