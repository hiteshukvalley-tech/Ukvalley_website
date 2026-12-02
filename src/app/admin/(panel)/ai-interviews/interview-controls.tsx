"use client";

import { useActionState, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ban, BellRing, CalendarClock, Loader2, Repeat, Save, Send } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { formatInZone, safeTimeZone, toZoneWall, zoneDay, type InterviewStatus } from "@/lib/ai-interview/types";
import {
  cancelWithReasonAction, deadlineAction, interviewToolAction, reminderAction, rescheduleAction, resendAction, retakeAction, type ActionResult,
} from "./actions";
import { Modal, btnDanger, btnPrimary, btnSecondary, checkCls, fieldCls } from "./hr-dialogs";

// HR actions on one interview (GrowthValley's AiInterviewActions): resend (optionally with a new
// link), reschedule (Ukvalley's time slots), change the deadline / reopen, remind, retake, cancel.

const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";
const input = "h-9 rounded-lg border border-input bg-transparent px-2.5 text-sm text-uk-body outline-none focus-visible:border-ring";

/** "2026-11-24T11:00" in the company time zone, for a datetime-local field. */
const toLocalZone = (iso: string | null, tz: string) => {
  const d = iso ? new Date(iso) : new Date(Date.now() + 24 * 3600_000);
  return toZoneWall(d, tz).toISOString().slice(0, 16);
};
/** The zone's short name ("IST", "GMT+1"…) for the labels. */
const zoneName = (tz: string) => /\(([^)]+)\)$/.exec(formatInZone(new Date(), tz))?.[1] ?? tz;

export const DAYS_TO_COMPLETE = [1, 2, 3, 5, 7, 10, 14] as const;

type Dialog = "" | "reschedule" | "resend" | "deadline" | "cancel" | "retake";

export function InterviewControls({
  id, status, startsAt, closesAt = null, name = "the candidate", retakeable = false, whatsapp = false, compact = false, timeZone,
}: {
  id: string;
  status: InterviewStatus;
  startsAt: string | null;
  /** when the link closes now (ISO) */
  closesAt?: string | null;
  name?: string;
  /** completed or expired, not withdrawn, not retaken yet */
  retakeable?: boolean;
  whatsapp?: boolean;
  compact?: boolean;
  /** the interview's company time zone (Settings; India time by default): times are shown and entered in it */
  timeZone?: string;
}) {
  const tz = safeTimeZone(timeZone);
  const router = useRouter();
  const [open, setOpen] = useState<Dialog>("");
  const [busy, start] = useTransition();
  const withResult = (fn: typeof rescheduleAction) => async (prev: ActionResult | null, f: FormData) => {
    const r = await fn(prev, f);
    toast.result(r, "Done.");
    if (r.ok) setOpen("");
    return r;
  };
  const [, reschedule, rPending] = useActionState(withResult(rescheduleAction), null);
  const run = (fn: () => Promise<ActionResult & { href?: string }>) =>
    start(async () => {
      const r = await fn();
      toast.result(r, "Done.");
      if (!r.ok) return;
      setOpen("");
      if (r.href) router.push(r.href);
      else router.refresh();
    });

  const hasLink = !!startsAt && ["scheduled", "interrupted", "accommodation"].includes(status);
  const canSchedule = !["completed", "cancelled", "in_progress"].includes(status);
  const canDeadline = !!startsAt && ["scheduled", "accommodation", "interrupted", "in_progress", "missed", "expired"].includes(status);
  const canCancel = ["unscheduled", "scheduled", "accommodation", "in_progress", "interrupted", "missed", "expired"].includes(status);
  const canRemind = hasLink;
  const reopen = status === "expired" || status === "missed";

  return (
    <div className={compact ? "flex flex-wrap justify-end gap-1.5" : "space-y-3"}>
      <div className="flex flex-wrap gap-1.5">
        {hasLink && <button type="button" className={btn} disabled={busy} onClick={() => setOpen("resend")}><Send className="h-3.5 w-3.5" /> Resend</button>}
        {canSchedule && (
          <button type="button" className={btn} onClick={() => setOpen(open === "reschedule" ? "" : "reschedule")} aria-expanded={open === "reschedule"}>
            <CalendarClock className="h-3.5 w-3.5" /> {startsAt ? "New time" : "Schedule"}
          </button>
        )}
        {canDeadline && <button type="button" className={btn} disabled={busy} onClick={() => setOpen("deadline")}><CalendarClock className="h-3.5 w-3.5" /> {reopen ? "Reopen" : "Deadline"}</button>}
        {canRemind && (
          <button type="button" className={btn} disabled={busy} onClick={() => start(async () => toast.result(await reminderAction(id), "Reminder queued."))}>
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <BellRing className="h-3.5 w-3.5" />} Remind
          </button>
        )}
        {retakeable && <button type="button" className={btn} disabled={busy} onClick={() => setOpen("retake")}><Repeat className="h-3.5 w-3.5" /> Retake</button>}
        {canCancel && <button type="button" className={`${btn} text-red-700 dark:text-red-300`} disabled={busy} onClick={() => setOpen("cancel")}><Ban className="h-3.5 w-3.5" /> Cancel</button>}
      </div>
      {open === "reschedule" && (
        <form action={reschedule} className="flex flex-wrap items-end gap-2 rounded-xl border border-uk-line bg-uk-surface-2/50 p-3 text-left">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="tz" value={tz} />
          <label className="text-xs font-medium text-uk-muted">
            New time ({zoneName(tz)})
            <input type="datetime-local" name="startsAt" required defaultValue={toLocalZone(startsAt, tz)} className={`mt-1 block ${input}`} />
          </label>
          <button type="submit" disabled={rPending} className="h-9 rounded-lg bg-uk-blue px-3 text-sm font-semibold text-uk-white disabled:opacity-60">
            {rPending ? "Saving…" : "Save and notify"}
          </button>
          <p className="w-full text-xs text-uk-muted">The candidate gets a new link, the old one stops working, and reminders and the calendar event move to the new time.</p>
        </form>
      )}
      {open === "resend" && <ResendDialog name={name} busy={busy} onClose={() => setOpen("")} onSend={(newLink) => run(() => resendAction(id, newLink))} />}
      {open === "deadline" && <DeadlineDialog name={name} tz={tz} reopen={reopen} whatsapp={whatsapp} closesAt={closesAt} busy={busy} onClose={() => setOpen("")} onSave={(day, notify) => run(() => deadlineAction(id, day, notify))} />}
      {open === "cancel" && <CancelDialog name={name} busy={busy} onClose={() => setOpen("")} onCancel={(reason, notify) => run(() => cancelWithReasonAction(id, reason, notify))} />}
      {open === "retake" && <RetakeDialog name={name} busy={busy} onClose={() => setOpen("")} onRetake={(days) => run(() => retakeAction(id, days))} />}
    </div>
  );
}

function ResendDialog({ name, busy, onClose, onSend }: { name: string; busy: boolean; onClose: () => void; onSend: (newLink: boolean) => void }) {
  const [newLink, setNewLink] = useState(false);
  return (
    <Modal title="Send the invitation again" onClose={onClose} busy={busy} footer={<><button type="button" className={btnSecondary} onClick={onClose}>Close</button><button type="button" className={btnPrimary} disabled={busy} onClick={() => onSend(newLink)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send</button></>}>
      <p className="text-uk-muted">{name} gets the invitation again by email (and WhatsApp when it is switched on).</p>
      <label className="mt-4 flex items-start gap-2">
        <input type="checkbox" className={checkCls} checked={newLink} onChange={(e) => setNewLink(e.target.checked)} />
        <span>Send a <strong className="text-uk-heading">new link</strong> and stop the old one<span className="block text-xs text-uk-muted">Use this if the link may have been shared with someone else.</span></span>
      </label>
    </Modal>
  );
}

function DeadlineDialog({ name, tz, reopen, whatsapp, closesAt, busy, onClose, onSave }: { name: string; tz: string; reopen: boolean; whatsapp: boolean; closesAt: string | null; busy: boolean; onClose: () => void; onSave: (day: string, notify: boolean) => void }) {
  const [today] = useState(() => zoneDay(new Date(), tz));
  const [day, setDay] = useState(() => zoneDay(new Date(Math.max(closesAt ? new Date(closesAt).getTime() : 0, Date.now() + 86400_000)), tz));
  const [notify, setNotify] = useState(true);
  return (
    <Modal title={reopen ? "Reopen the interview" : "Change the deadline"} onClose={onClose} busy={busy} footer={<><button type="button" className={btnSecondary} onClick={onClose}>Close</button><button type="button" className={btnPrimary} disabled={busy || !day} onClick={() => onSave(day, notify)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save</button></>}>
      <label className="block text-sm font-medium text-uk-heading">
        Last day to take the interview
        <input type="date" className={fieldCls} min={today} value={day} onChange={(e) => setDay(e.target.value)} />
      </label>
      <p className="mt-1 text-xs text-uk-muted">The link works until 11:59 PM {zoneName(tz) === "IST" ? "India time" : `${zoneName(tz)} (${tz})`} on this day.</p>
      <label className="mt-4 flex items-center gap-2">
        <input type="checkbox" className={checkCls} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        Tell {name} (email{whatsapp ? ", WhatsApp" : ""}, calendar update)
      </label>
    </Modal>
  );
}

function CancelDialog({ name, busy, onClose, onCancel }: { name: string; busy: boolean; onClose: () => void; onCancel: (reason: string, notify: boolean) => void }) {
  const [reason, setReason] = useState("");
  const [notify, setNotify] = useState(true);
  return (
    <Modal title="Cancel the AI interview" onClose={onClose} busy={busy} footer={<><button type="button" className={btnSecondary} onClick={onClose}>Keep it</button><button type="button" className={btnDanger} disabled={busy} onClick={() => onCancel(reason, notify)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Cancel interview</button></>}>
      <p className="text-uk-muted">The link stops working straight away. The application itself is not changed.</p>
      <label className="mt-4 block text-sm font-medium text-uk-heading">
        Reason (internal, optional)
        <textarea rows={3} maxLength={500} className={fieldCls} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <label className="mt-3 flex items-center gap-2">
        <input type="checkbox" className={checkCls} checked={notify} onChange={(e) => setNotify(e.target.checked)} />
        Email {name} that it is cancelled (also removes the calendar event)
      </label>
    </Modal>
  );
}

function RetakeDialog({ name, busy, onClose, onRetake }: { name: string; busy: boolean; onClose: () => void; onRetake: (days: number | null) => void }) {
  const [days, setDays] = useState("");
  return (
    <Modal title="Let the candidate retake the interview?" onClose={onClose} busy={busy} footer={<><button type="button" className={btnSecondary} onClick={onClose}>Close</button><button type="button" className={btnPrimary} disabled={busy} onClick={() => onRetake(days ? Number(days) : null)}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Repeat className="h-4 w-4" />} Create retake and send</button></>}>
      <p className="text-uk-muted">
        For example after a technical problem. This interview is cancelled with the reason &quot;Retake&quot; and kept for history (answers, score and recording stay). {name} gets a new interview with a new link and invitation; the two are linked.
      </p>
      <label className="mt-4 block text-sm font-medium text-uk-heading">
        Days to complete
        <select className={fieldCls} value={days} onChange={(e) => setDays(e.target.value)}>
          <option value="">Default setting</option>
          {DAYS_TO_COMPLETE.map((d) => <option key={d} value={d}>{d} day{d > 1 ? "s" : ""}</option>)}
        </select>
      </label>
    </Modal>
  );
}

type Tool = Parameters<typeof interviewToolAction>[1];

export function ToolButton({ id, tool, label, confirm, icon }: { id: string; tool: Tool; label: string; confirm?: string; icon?: React.ReactNode }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={btn}
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (confirm && !(await confirmDialog(confirm))) return;
          toast.result(await interviewToolAction(id, tool), "Done.");
        })
      }
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : icon}
      {label}
    </button>
  );
}
