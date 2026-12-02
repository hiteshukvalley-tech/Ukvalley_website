"use client";

import { useEffect, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { CalendarClock, Check, Loader2, Send, ShieldCheck, TriangleAlert, X } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { DECISION_APP_STATUS, aiDecisionLabel, type AiDecision } from "@/lib/ai-interview/decision";
import type { Integrity, IntegrityLevel } from "@/lib/ai-interview/integrity";
import { nextRoundAction, round2BookingInfoAction, setDecisionAction, type BulkRow, type DecisionOutcome } from "./actions";

// HR decision dialogs and small pieces shared by the review inbox, the interview page, the bulk
// bar and the application card (GrowthValley's AiDecisionDialogs, IntegrityBadge, DecisionOutcome,
// BulkResults). Ukvalley's own look (uk-* tokens).

export const btnPrimary = "inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright disabled:opacity-60";
export const btnSecondary = "inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-60";
export const btnDanger = "inline-flex h-10 items-center justify-center gap-1.5 rounded-lg bg-red-600 px-4 text-sm font-semibold text-white transition-colors hover:bg-red-700 disabled:opacity-60";
export const fieldCls = "mt-1 block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring";
export const checkCls = "mt-0.5 h-4 w-4 shrink-0 accent-[var(--uk-blue)]";

/** The sidebar badge counts the inbox: tell it to refresh. */
export const inboxChanged = () => window.dispatchEvent(new Event("ai-inbox-changed"));

/** A centred dialog (portal), closed with Escape or a click outside. */
export function Modal({ title, onClose, children, footer, wide = false, busy = false }: { title: string; onClose: () => void; children: React.ReactNode; footer?: React.ReactNode; wide?: boolean; busy?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose, busy]);
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onPointerDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-label={title} data-lenis-prevent className={`flex max-h-[90vh] w-full flex-col rounded-2xl border border-uk-line bg-uk-card shadow-premium-lg ${wide ? "max-w-3xl" : "max-w-md"}`}>
        <div className="flex items-center justify-between gap-3 border-b border-uk-line px-5 py-4">
          <h2 className="font-heading text-lg font-semibold text-uk-heading">{title}</h2>
          <button type="button" onClick={onClose} disabled={busy} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 text-sm text-uk-body">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-uk-line px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}

const DECISION_TONE: Record<AiDecision, string> = {
  next_round: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300",
  hold: "bg-amber-500/15 text-amber-800 dark:text-amber-300",
  reject: "bg-uk-surface-2 text-uk-body",
};

export function DecisionBadge({ decision }: { decision: AiDecision | null | undefined }) {
  if (!decision) return <span className="text-xs text-uk-muted">Not decided</span>;
  return <span className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-semibold ${DECISION_TONE[decision]}`}>{aiDecisionLabel[decision]}</span>;
}

const appLabel = (s: string | null | undefined) => (s && isApplicationStatus(s) ? applicationStatusLabel[s] : s ?? "");

/** What happened to the application and the candidate email after a decision was saved. */
export function DecisionOutcomeBox({ result, onClose }: { result: DecisionOutcome | null; onClose?: () => void }) {
  if (!result) return null;
  const { applicationUpdated, applicationReason, applicationStatus, candidateEmail, requested } = result;
  const status = appLabel(applicationStatus);
  const lines: { ok: boolean | null; text: string }[] = [];
  if (requested.updateApplication) {
    lines.push(
      applicationUpdated
        ? { ok: true, text: `Application status changed to ${status}.` }
        : { ok: false, text: `Application status not changed: ${applicationReason || "it was left as it is."}${status && !(applicationReason || "").includes(status) ? ` (now: ${status})` : ""}` }
    );
  } else if (applicationReason) lines.push({ ok: null, text: applicationReason });
  if (candidateEmail === "sent") lines.push({ ok: true, text: "The candidate has been emailed the decision." });
  else if (candidateEmail === "failed") lines.push({ ok: false, text: "The email to the candidate could not be sent (see Email logs)." });
  else if (candidateEmail === "skipped") lines.push({ ok: null, text: "No email was sent to the candidate." });
  if (!lines.length) return null;
  const warn = lines.some((l) => l.ok === false);
  return (
    <div role="status" data-testid="decision-outcome" className={`flex items-start gap-2 rounded-xl border px-4 py-3 text-sm ${warn ? "border-amber-500/30 bg-amber-500/10 text-amber-900 dark:text-amber-200" : "border-emerald-500/30 bg-emerald-500/10 text-emerald-900 dark:text-emerald-200"}`}>
      <ul className="flex-1 space-y-1">{lines.map((l, n) => <li key={n}>{l.text}</li>)}</ul>
      {onClose && <button type="button" className="shrink-0 text-xs font-semibold underline" onClick={onClose}>Dismiss</button>}
    </div>
  );
}

export const integrityLevelOf = (i: Integrity | IntegrityLevel | null | undefined): IntegrityLevel => (typeof i === "string" ? i : i?.level) ?? "clean";

/** A small badge; nothing for a clean interview unless `showClean`. */
export function IntegrityBadge({ integrity, showClean = false }: { integrity: Integrity | IntegrityLevel | null | undefined; showClean?: boolean }) {
  const level = integrityLevelOf(integrity);
  if (level === "clean" && !showClean) return null;
  const tone = level === "serious" ? "bg-red-500/12 text-red-700 dark:text-red-300" : level === "minor" ? "bg-amber-500/15 text-amber-800 dark:text-amber-300" : "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300";
  const text = { clean: "Integrity: clean", minor: "Integrity: minor concerns", serious: "Integrity: serious concerns" }[level];
  return (
    <span data-testid="integrity-badge" className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${tone}`} title={level === "serious" ? "Many or strong warnings (copy or paste attempts, leaving the interview, another person, a second screen…). Not shortlisted automatically: check the warnings and the recording." : undefined}>
      {level === "clean" ? <ShieldCheck className="h-3 w-3" /> : <TriangleAlert className="h-3 w-3" />} {text}
    </span>
  );
}

/** For "Next round": a serious rating must be acknowledged first. Null when not serious. */
export function IntegrityConfirm({ integrity, checked, onChange }: { integrity: Integrity | IntegrityLevel | null | undefined; checked: boolean; onChange: (v: boolean) => void }) {
  if (integrityLevelOf(integrity) !== "serious") return null;
  const reasons = typeof integrity === "object" && integrity ? integrity.reasons : [];
  return (
    <div data-testid="integrity-confirm" className="rounded-xl border border-red-500/40 bg-red-500/10 p-3 text-sm text-red-800 dark:text-red-200">
      <p className="font-semibold">Serious integrity concerns in this interview</p>
      {reasons.length > 0 && (
        <ul className="mt-1 list-disc pl-5">
          {reasons.slice(0, 5).map((r) => <li key={r.kind}>{r.label}{r.count > 1 ? ` (${r.count}×)` : ""}</li>)}
        </ul>
      )}
      <label className="mt-2 flex cursor-pointer items-start gap-2">
        <input type="checkbox" className={checkCls} checked={checked} onChange={(e) => onChange(e.target.checked)} />
        <span>I have checked the warnings and the recording, and still want to move this candidate forward.</span>
      </label>
    </div>
  );
}

export function EmailCheckbox({ checked, onChange, decision, plural = false }: { checked: boolean; onChange: (v: boolean) => void; decision: AiDecision; plural?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-uk-body">
      <input type="checkbox" className={checkCls} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        {plural ? "Email the candidates" : "Email the candidate"}
        <span className="block text-xs text-uk-muted">{plural ? "Each gets" : "Sends"} the &quot;{aiDecisionLabel[decision]}&quot; email (text in AI interview settings, Email texts). Off: no email is sent.</span>
      </span>
    </label>
  );
}

export function MoveAppCheckbox({ checked, onChange, decision, plural = false }: { checked: boolean; onChange: (v: boolean) => void; decision: AiDecision; plural?: boolean }) {
  return (
    <label className="flex items-start gap-2 text-sm text-uk-body">
      <input type="checkbox" className={checkCls} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        Also set the application status to <strong className="text-uk-heading">{applicationStatusLabel[DECISION_APP_STATUS[decision]]}</strong>
        <span className="block text-xs text-uk-muted">
          {plural
            ? "Only from an early stage; later stages are left as they are (listed in the result). Interviews not taken yet are skipped."
            : "Only from an early stage (New, Under review, Shortlisted, On Hold); a later stage such as Interview scheduled or Joined is left as it is."}
        </span>
      </span>
    </label>
  );
}

export type DecisionTarget = { id: string; name: string; integrity: Integrity | IntegrityLevel | null };

/**
 * "Next round": saves the decision and moves the application to Shortlisted. With Round 2
 * self-booking on, HR chooses who sets the Round 2 time: the candidate (booking link) or HR
 * ("I'll schedule it": the application's interview form opens filled in from the AI report).
 */
export function NextRoundDialog({ interview, onClose, onDone }: { interview: DecisionTarget; onClose: () => void; onDone?: () => void }) {
  const router = useRouter();
  const [note, setNote] = useState("");
  const [notify, setNotify] = useState(false);
  const [booking, setBooking] = useState<{ enabled: boolean; autoSend: boolean } | null>(null);
  const [by, setBy] = useState<"candidate" | "hr">("candidate");
  const [integ, setInteg] = useState(interview.integrity);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, start] = useTransition();
  const blocked = integrityLevelOf(integ) === "serious" && !confirmed;
  useEffect(() => {
    let live = true;
    round2BookingInfoAction().then((b) => live && setBooking(b)).catch(() => live && setBooking({ enabled: false, autoSend: false }));
    return () => {
      live = false;
    };
  }, []);
  const selfBook = !!booking?.enabled;
  const scheduleBy = selfBook ? by : "hr";
  const go = () =>
    start(async () => {
      const r = await nextRoundAction(interview.id, { note, notifyCandidate: notify, scheduleBy, confirmIntegrity: confirmed });
      if (r.needsIntegrity) setInteg("serious");
      if (!r.message || (!r.ok && !r.outcome)) {
        toast.error(r.message || "Something went wrong.");
        return;
      }
      inboxChanged();
      toast.result(r, "Saved.");
      if (r.href) {
        router.push(r.href);
        return;
      }
      onDone?.();
      onClose();
      router.refresh();
    });
  const choice = (value: "candidate" | "hr", title: string, help: string) => (
    <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 text-sm ${by === value ? "border-uk-blue bg-uk-blue/10" : "border-uk-line"}`}>
      <input type="radio" name={`nr-by-${interview.id}`} className={checkCls} checked={by === value} onChange={() => setBy(value)} />
      <span>
        <span className="font-medium text-uk-heading">{title}</span>
        <span className="block text-xs text-uk-muted">{help}</span>
      </span>
    </label>
  );
  return (
    <Modal
      title={`Next round: ${interview.name}`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
          <button type="button" className={btnPrimary} disabled={busy || booking === null || blocked} onClick={go} data-testid="next-round-go">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : scheduleBy === "candidate" ? <Send className="h-4 w-4" /> : <CalendarClock className="h-4 w-4" />}
            {scheduleBy === "candidate" ? "Next round: send booking link" : "Next round and schedule"}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <p className="text-uk-muted">Saves the HR decision <strong className="text-uk-heading">Next round</strong> and moves the application to <strong className="text-uk-heading">Shortlisted</strong>.</p>
        <IntegrityConfirm integrity={integ} checked={confirmed} onChange={setConfirmed} />
        {booking === null && <p className="text-uk-muted">Checking Round 2 booking…</p>}
        {selfBook && (
          <fieldset className="space-y-2" data-testid="next-round-who">
            <legend className="mb-1 text-sm font-medium text-uk-heading">Who sets the Round 2 time?</legend>
            {choice("candidate", "The candidate picks a free time", booking!.autoSend ? "The Round 2 booking link is emailed automatically. You see the booked time in Round 2 bookings." : "The Round 2 booking link is emailed now. You see the booked time in Round 2 bookings.")}
            {choice("hr", "I'll schedule it myself", "Opens the interview form with the agenda and notes from the AI report. No booking link is sent, so the times can never clash.")}
          </fieldset>
        )}
        {booking && !booking.enabled && <p className="text-uk-muted">Then the application&apos;s interview form opens with the round, the agenda (topics from the AI report) and notes filled in. You choose the date, time and interviewers there.</p>}
        <label className="block text-sm font-medium text-uk-heading">
          Note for the team (optional)
          <textarea rows={2} maxLength={1000} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Strong on React; check system design in round 2." />
        </label>
        <EmailCheckbox checked={notify} onChange={setNotify} decision="next_round" />
      </div>
    </Modal>
  );
}

/** "On hold" or "Not selected" (or Next round without the scheduling step) with a note, application status and candidate email. */
export function QuickDecisionDialog({ interview, decision, onClose, onDone }: { interview: DecisionTarget; decision: AiDecision; onClose: () => void; onDone?: () => void }) {
  const router = useRouter();
  const [integ, setInteg] = useState(interview.integrity);
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState("");
  const [moveApp, setMoveApp] = useState(true);
  const [notify, setNotify] = useState(false);
  const [busy, start] = useTransition();
  const blocked = decision === "next_round" && integrityLevelOf(integ) === "serious" && !confirmed;
  const save = () =>
    start(async () => {
      const r = await setDecisionAction(interview.id, { decision, note, updateApplication: moveApp, notifyCandidate: notify, confirmIntegrity: confirmed });
      if (r.needsIntegrity) setInteg("serious");
      if (!r.ok) {
        toast.error(r.message);
        return;
      }
      inboxChanged();
      const parts = [r.message];
      const o = r.outcome;
      if (o?.requested.updateApplication && !o.applicationUpdated && o.applicationReason) parts.push(`Application status not changed: ${o.applicationReason}`);
      if (o?.candidateEmail === "sent") parts.push("The candidate has been emailed.");
      if (o?.candidateEmail === "failed") parts.push("The email to the candidate could not be sent (see Email logs).");
      if (o?.candidateEmail === "failed") toast.error(parts.join(" "));
      else toast.success(parts.join(" "));
      onDone?.();
      onClose();
      router.refresh();
    });
  return (
    <Modal
      title={`${aiDecisionLabel[decision]}: ${interview.name}`}
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <button type="button" className={btnSecondary} onClick={onClose}>Cancel</button>
          <button type="button" className={decision === "reject" ? btnDanger : btnPrimary} disabled={busy || blocked} onClick={save} data-testid="quick-decision-save">
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save: {aiDecisionLabel[decision]}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {decision === "next_round" && <IntegrityConfirm integrity={integ} checked={confirmed} onChange={setConfirmed} />}
        <label className="block text-sm font-medium text-uk-heading">
          Note for the team (optional)
          <textarea rows={2} maxLength={1000} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <MoveAppCheckbox checked={moveApp} onChange={setMoveApp} decision={decision} />
        <EmailCheckbox checked={notify} onChange={setNotify} decision={decision} />
      </div>
    </Modal>
  );
}

/** "8 done, 2 skipped" and the reasons (GrowthValley's BulkResults). */
export function BulkResults({ results, title = "Result", showDone = false }: { results: BulkRow[]; title?: string; showDone?: boolean }) {
  const skipped = results.filter((r) => !r.ok);
  const done = results.filter((r) => r.ok);
  return (
    <div role="status" className="rounded-xl border border-uk-line bg-uk-surface-2/50 p-4 text-sm">
      <p className="font-semibold text-uk-heading">{title}: {done.length} done{skipped.length ? `, ${skipped.length} skipped` : ""}</p>
      {skipped.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-uk-body">
          {skipped.map((r) => (
            <li key={r.id} className="flex gap-2"><span aria-hidden className="text-amber-600">•</span><span><strong className="text-uk-heading">{r.name || "Unknown"}</strong>: {r.message}</span></li>
          ))}
        </ul>
      )}
      {showDone && done.length > 0 && (
        <ul className="mt-2 max-h-48 space-y-1 overflow-y-auto text-uk-body" aria-label="Done">
          {done.map((r) => (
            <li key={r.id} className="flex gap-2"><span aria-hidden className="text-emerald-600">✓</span><span><strong className="text-uk-heading">{r.name || "Unknown"}</strong>: {r.message}</span></li>
          ))}
        </ul>
      )}
    </div>
  );
}
