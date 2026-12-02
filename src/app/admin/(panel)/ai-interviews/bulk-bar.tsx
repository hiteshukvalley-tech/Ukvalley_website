"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, CalendarClock, Check, Download, FileDown, Loader2, Save, Send, Sparkles, Table2, UserCog, X } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { BULK_MAX, formatInZone, safeTimeZone, zoneDay } from "@/lib/ai-interview/types";
import { AI_DECISIONS, aiDecisionLabel, type AiDecision } from "@/lib/ai-interview/decision";
import { bulkAction, type BulkOptions, type BulkRow } from "./actions";
import { BulkResults, EmailCheckbox, Modal, MoveAppCheckbox, btnDanger, btnPrimary, btnSecondary, checkCls, fieldCls, inboxChanged } from "./hr-dialogs";

// The Schedule list's selection (GrowthValley's AiBulkBar): a checkbox per row (rendered by the
// server page as <input name="bulk-id">), "select all" in the header, and this bar with Resend,
// Deadline, Score again, HR decision, Export and Cancel for the selected interviews.

const SELECTOR = 'input[name="bulk-id"]';
const boxes = () => [...document.querySelectorAll<HTMLInputElement>(SELECTOR)];
const PDF_MAX = 30;

/** Ticks or clears every row on this page. */
export function SelectAll() {
  return (
    <input
      type="checkbox"
      aria-label="Select every interview on this page"
      className="h-4 w-4 accent-uk-blue"
      onChange={(e) => {
        for (const b of boxes()) b.checked = e.currentTarget.checked;
        document.dispatchEvent(new Event("bulk-change"));
      }}
    />
  );
}

/** A row's checkbox (a client component so ticking it updates the bar). */
export function SelectRow({ id, name }: { id: string; name: string }) {
  return (
    <input
      type="checkbox"
      name="bulk-id"
      value={id}
      aria-label={`Select ${name}`}
      className="h-4 w-4 accent-uk-blue"
      onChange={(e) => {
        // The phone cards and the table both hold a box per interview: keep the two in step.
        for (const b of boxes()) if (b.value === id) b.checked = e.currentTarget.checked;
        document.dispatchEvent(new Event("bulk-change"));
      }}
    />
  );
}

type Kind = "resend" | "deadline" | "score" | "decision" | "export" | "cancel";
const TITLES: Record<Kind, string> = { resend: "Resend the invitation", deadline: "Change the deadline", cancel: "Cancel the interviews", score: "Score again", decision: "Set the HR decision", export: "Export the selected interviews" };
/** YYYY-MM-DD in the company time zone (the deadline date picker). */
const dayIn = (ms: number, tz: string) => zoneDay(new Date(ms), tz);
/** "India time", or "GMT+1 (Europe/London)" for another company time zone. */
const zoneText = (tz: string) => {
  const n = /\(([^)]+)\)$/.exec(formatInZone(new Date(), tz))?.[1] ?? tz;
  return n === "IST" ? "India time" : `${n} (${tz})`;
};
const bar = "inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line bg-uk-card px-3 text-xs font-semibold text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";

/** `timeZone`: the company time zone (Settings; India time by default), for the deadline. */
export function BulkBar({ exportHref, timeZone }: { exportHref: string; timeZone?: string }) {
  const tz = safeTimeZone(timeZone);
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [dialog, setDialog] = useState<Kind | null>(null);
  const [result, setResult] = useState<{ kind: Kind; results: BulkRow[] } | null>(null);
  const [busy, start] = useTransition();

  useEffect(() => {
    const read = () => setSelected([...new Set(boxes().filter((b) => b.checked).map((b) => b.value))]);
    document.addEventListener("bulk-change", read);
    return () => document.removeEventListener("bulk-change", read);
  }, []);

  const clear = () => {
    for (const b of boxes()) b.checked = false;
    for (const b of document.querySelectorAll<HTMLInputElement>('input[aria-label="Select every interview on this page"]')) b.checked = false;
    setSelected([]);
  };

  const run = (kind: Kind, action: string, opts: BulkOptions) =>
    start(async () => {
      const r = await bulkAction(selected, action, { ...opts, tz });
      toast.result(r, "Done.");
      if (!r.results) return;
      setDialog(null);
      setResult({ kind, results: r.results });
      if (kind === "decision") inboxChanged();
      router.refresh();
    });

  const exportAs = (format: "xlsx" | "pdf") =>
    start(async () => {
      try {
        const res = await fetch("/admin/api/ai-interviews/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "export", format, ids: selected }) });
        if (!res.ok) {
          const j = (await res.json().catch(() => ({}))) as { error?: string };
          toast.error(j.error || `Download failed (${res.status}).`);
          return;
        }
        const match = /filename="?([^";]+)"?/i.exec(res.headers.get("content-disposition") ?? "");
        const url = URL.createObjectURL(await res.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = match?.[1] ?? (format === "pdf" ? "ai-interviews.pdf" : "ai-interviews.xlsx");
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setDialog(null);
      } catch {
        toast.error("Cannot reach the server. Try again.");
      }
    });

  if (!selected.length) {
    return (
      <div className="mb-3 flex justify-end">
        <a href={exportHref} className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2">
          <Download className="h-4 w-4" /> Export CSV (these filters)
        </a>
        {result && <ResultModal kind={result.kind} results={result.results} onClose={() => setResult(null)} />}
      </div>
    );
  }

  return (
    <>
      <div role="region" aria-label="Bulk actions" className="sticky top-2 z-20 mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-uk-blue/30 bg-uk-card p-3 shadow-premium-lg">
        <span className="mr-1 text-sm font-semibold text-uk-heading" aria-live="polite">{selected.length} selected</span>
        <button type="button" className={bar} onClick={() => setDialog("resend")}><Send className="h-3.5 w-3.5" /> Resend</button>
        <button type="button" className={bar} onClick={() => setDialog("deadline")}><CalendarClock className="h-3.5 w-3.5" /> Deadline</button>
        <button type="button" className={bar} onClick={() => setDialog("score")}><Sparkles className="h-3.5 w-3.5" /> Score again</button>
        <button type="button" className={bar} onClick={() => setDialog("decision")}><UserCog className="h-3.5 w-3.5" /> HR decision</button>
        <button type="button" className={bar} onClick={() => setDialog("export")}><Download className="h-3.5 w-3.5" /> Export</button>
        <button type="button" className={`${bar} text-red-700 dark:text-red-300`} onClick={() => setDialog("cancel")}><Ban className="h-3.5 w-3.5" /> Cancel</button>
        <a href={`${exportHref}${exportHref.includes("?") ? "&" : "?"}ids=${selected.join(",")}`} className={bar}><Download className="h-3.5 w-3.5" /> CSV</a>
        <button type="button" onClick={clear} className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-uk-muted underline hover:text-uk-heading"><X className="h-3.5 w-3.5" /> Clear selection</button>
        {selected.length > BULK_MAX && <span className="w-full text-xs text-red-700 dark:text-red-400">Select up to {BULK_MAX} at a time.</span>}
      </div>
      {dialog && <BulkDialog tz={tz} kind={dialog} count={selected.length} busy={busy} onClose={() => setDialog(null)} onRun={run} onExport={exportAs} />}
      {result && <ResultModal kind={result.kind} results={result.results} onClose={() => setResult(null)} />}
    </>
  );
}

function ResultModal({ kind, results, onClose }: { kind: Kind; results: BulkRow[]; onClose: () => void }) {
  return (
    <Modal title={TITLES[kind]} onClose={onClose} footer={<button type="button" className={btnPrimary} onClick={onClose}>Close</button>}>
      <BulkResults results={results} showDone={kind === "decision"} />
    </Modal>
  );
}

function BulkDialog({ tz, kind, count, busy, onClose, onRun, onExport }: { tz: string; kind: Kind; count: number; busy: boolean; onClose: () => void; onRun: (kind: Kind, action: string, opts: BulkOptions) => void; onExport: (f: "xlsx" | "pdf") => void }) {
  const [deadline, setDeadline] = useState(() => dayIn(Date.now() + 3 * 86400_000, tz));
  const [today] = useState(() => dayIn(Date.now(), tz));
  const [notify, setNotify] = useState(true);
  const [newLink, setNewLink] = useState(false);
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<AiDecision | "">("");
  const [note, setNote] = useState("");
  const [moveApp, setMoveApp] = useState(false);
  const [notifyCandidate, setNotifyCandidate] = useState(false);
  const plural = `${count} interview${count === 1 ? "" : "s"}`;
  const tooMany = count > BULK_MAX;

  const actions: Record<Exclude<Kind, "export">, { label: string; icon: React.ReactNode; danger?: boolean; disabled?: boolean; go: () => void }> = {
    resend: { label: "Send", icon: <Send className="h-4 w-4" />, go: () => onRun("resend", "resend", { newLink }) },
    deadline: { label: "Save deadline", icon: <Save className="h-4 w-4" />, disabled: !deadline, go: () => onRun("deadline", "deadline", { deadline, notify }) },
    cancel: { label: "Cancel interviews", icon: <Ban className="h-4 w-4" />, danger: true, go: () => onRun("cancel", "cancel", { reason, notify }) },
    score: { label: "Score again", icon: <Sparkles className="h-4 w-4" />, go: () => onRun("score", "score", {}) },
    decision: { label: "Save decision", icon: <Check className="h-4 w-4" />, disabled: !decision, go: () => onRun("decision", "decision", { decision: decision || undefined, note, updateApplication: moveApp, notifyCandidate }) },
  };
  const a = kind === "export" ? null : actions[kind];
  const footer = a ? (
    <>
      <button type="button" className={btnSecondary} onClick={onClose}>{kind === "cancel" ? "Keep them" : "Close"}</button>
      <button type="button" className={a.danger ? btnDanger : btnPrimary} disabled={busy || a.disabled || tooMany} onClick={a.go}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : a.icon} {a.label}</button>
    </>
  ) : (
    <button type="button" className={btnSecondary} onClick={onClose}>Close</button>
  );

  return (
    <Modal title={TITLES[kind]} onClose={onClose} busy={busy} footer={footer}>
      {kind === "resend" && (
        <>
          <p className="text-uk-muted">The {plural} get the invitation again (email, and WhatsApp when it is on). Interviews that are no longer open are skipped.</p>
          <label className="mt-4 flex items-start gap-2">
            <input type="checkbox" className={checkCls} checked={newLink} onChange={(e) => setNewLink(e.target.checked)} />
            <span>Send <strong className="text-uk-heading">new links</strong> and stop the old ones</span>
          </label>
        </>
      )}
      {kind === "deadline" && (
        <>
          <label className="block text-sm font-medium text-uk-heading">
            New last day for the {plural}
            <input type="date" className={fieldCls} min={today} value={deadline} onChange={(e) => setDeadline(e.target.value)} />
          </label>
          <p className="mt-1 text-xs text-uk-muted">Links work until 11:59 PM {zoneText(tz)} on this day. Expired ones open again; completed or cancelled ones are skipped.</p>
          <label className="mt-4 flex items-center gap-2">
            <input type="checkbox" className={checkCls} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Tell the candidates (email and calendar update)
          </label>
        </>
      )}
      {kind === "cancel" && (
        <>
          <p className="text-uk-muted">Links stop working straight away. Applications are not changed. Interviews already closed are skipped.</p>
          <label className="mt-4 block text-sm font-medium text-uk-heading">
            Reason (internal, optional)
            <textarea rows={3} maxLength={500} className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} />
          </label>
          <label className="mt-3 flex items-center gap-2">
            <input type="checkbox" className={checkCls} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
            Email the candidates that it is cancelled
          </label>
        </>
      )}
      {kind === "score" && <p className="text-uk-muted">The AI scores the {plural} again (completed ones only; each uses Claude credit). They are queued and scored one after another within a few minutes.</p>}
      {kind === "decision" && (
        <div className="space-y-4">
          <fieldset>
            <legend className="text-sm font-medium text-uk-heading">Decision for the {plural}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              {AI_DECISIONS.map((k) => (
                <label key={k} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold transition focus-within:ring-2 focus-within:ring-ring ${decision === k ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:bg-uk-surface-2"}`}>
                  <input type="radio" name="bulk-decision" value={k} className="sr-only" checked={decision === k} onChange={() => setDecision(k)} />
                  {aiDecisionLabel[k]}
                </label>
              ))}
            </div>
          </fieldset>
          <label className="block text-sm font-medium text-uk-heading">
            Note for the team (optional)
            <textarea rows={2} maxLength={1000} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {decision && <MoveAppCheckbox checked={moveApp} onChange={setMoveApp} decision={decision} plural />}
          {decision && <EmailCheckbox checked={notifyCandidate} onChange={setNotifyCandidate} decision={decision} plural />}
        </div>
      )}
      {kind === "export" && (
        <div className="space-y-3">
          <p className="text-uk-muted">Download the {plural}:</p>
          <button type="button" className={`${btnSecondary} w-full justify-start`} disabled={busy} onClick={() => onExport("xlsx")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Table2 className="h-4 w-4" />} Excel (one row each, every score)
          </button>
          <button type="button" className={`${btnSecondary} w-full justify-start`} disabled={busy || count > PDF_MAX} onClick={() => onExport("pdf")}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />} PDF report for hiring managers
          </button>
          {count > PDF_MAX && <p className="text-xs text-amber-700 dark:text-amber-300">A PDF can hold up to {PDF_MAX} interviews. Choose fewer.</p>}
        </div>
      )}
      {tooMany && kind !== "export" && <p className="mt-3 text-xs text-red-700 dark:text-red-400">Select up to {BULK_MAX} at a time.</p>}
    </Modal>
  );
}
