"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Send } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { createInterviewAction, sendAiInterviewAction } from "./actions";
import { DAYS_TO_COMPLETE } from "./interview-controls";

const box = "mt-1 block h-10 rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring";

/**
 * "Send AI interview" on an application (GrowthValley's "Days to complete"): sent at once and
 * open until 11:59 pm India time after that many days. Or, Ukvalley's own way, a set interview time.
 */
export function CreateInterviewForm({ applicationId, again = false, defaultDays = 3, enabled = true }: { applicationId: string; again?: boolean; defaultDays?: number; enabled?: boolean }) {
  const router = useRouter();
  const days0 = (DAYS_TO_COMPLETE as readonly number[]).includes(defaultDays) ? defaultDays : 3;
  const [days, setDays] = useState(String(days0));
  const [textMode, setTextMode] = useState(false);
  const [sending, start] = useTransition();
  const [state, schedule, pending] = useActionState(createInterviewAction, null);
  const [timed, setTimed] = useState(false);
  useEffect(() => {
    if (!state) return;
    toast.result(state, "Done.");
    if (state.ok) router.refresh();
  }, [state, router]);

  const send = () =>
    start(async () => {
      const r = await sendAiInterviewAction(applicationId, Number(days), textMode);
      toast.result(r, "Sent.");
      if (r.ok) router.refresh();
    });

  return (
    <div className="space-y-3">
      {!enabled && <p className="text-sm text-amber-800 dark:text-amber-300">AI interviews are switched off for this job (or in AI interview settings).</p>}
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-sm font-medium text-uk-heading">
          Days to complete
          <select className={`${box} w-44`} value={days} onChange={(e) => setDays(e.target.value)}>
            {DAYS_TO_COMPLETE.map((d) => <option key={d} value={d}>{d} day{d > 1 ? "s" : ""}{d === days0 ? " (default)" : ""}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 pb-2.5 text-sm text-uk-body">
          <input type="checkbox" checked={textMode} onChange={(e) => setTextMode(e.target.checked)} className="h-4 w-4 accent-[var(--uk-blue)]" /> Written (no camera)
        </label>
        <button type="button" disabled={sending || !enabled} onClick={send} className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white disabled:opacity-60" data-testid="send-ai-interview">
          {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} {again ? "Send a new AI interview" : "Send AI interview"}
        </button>
      </div>
      <p className="text-xs text-uk-muted">The invitation goes out now; the link works until 11:59 PM India time on the last day.</p>
      {!timed ? (
        <button type="button" className="text-xs font-semibold text-uk-muted underline hover:text-uk-heading" onClick={() => setTimed(true)}>Or set an interview time instead</button>
      ) : (
        <form action={schedule} className="flex flex-wrap items-end gap-3 rounded-xl border border-uk-line p-3">
          <input type="hidden" name="applicationId" value={applicationId} />
          {textMode && <input type="hidden" name="textMode" value="on" />}
          <label className="text-xs font-medium text-uk-muted">
            Interview time (India time, optional)
            <input type="datetime-local" name="startsAt" className={box} />
          </label>
          <button type="submit" disabled={pending || !enabled} className="h-10 rounded-lg border border-uk-line px-4 text-sm font-semibold text-uk-body hover:bg-uk-surface-2 disabled:opacity-60">
            {pending ? "Starting…" : "Create (and schedule)"}
          </button>
          {state && !state.ok && <p role="alert" className="w-full text-sm text-destructive">{state.message}</p>}
        </form>
      )}
    </div>
  );
}
