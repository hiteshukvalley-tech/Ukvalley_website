"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import { CalendarClock, Check, Info, Loader2, Pencil } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { RECOMMENDATIONS, recommendationLabel, type Recommendation } from "@/lib/ai-interview/types";
import { AI_DECISIONS, aiDecisionLabel, type AiDecision } from "@/lib/ai-interview/decision";
import type { Integrity } from "@/lib/ai-interview/integrity";
import { overrideAction, setDecisionAction, type DecisionOutcome } from "../actions";
import { DecisionBadge, DecisionOutcomeBox, EmailCheckbox, IntegrityConfirm, MoveAppCheckbox, NextRoundDialog, btnPrimary, btnSecondary, fieldCls, inboxChanged } from "../hr-dialogs";
import { SendBookingLinkButton } from "../../bookings/send-link-button";

// HR's decision (GrowthValley's HrDecision: Next round / On hold / Not selected, with the
// application status and the candidate email) and the recommendation override on the interview page.

export type CurrentDecisionView = { decision: AiDecision; note: string; by: string; at: string } | null;

export function ReviewPanel({
  id, applicationId, candidateName, current, blocked, integrity, hasApplication, videoMode, aiRecommendation, override, overrideReason,
}: {
  id: string;
  applicationId: string;
  candidateName: string;
  current: CurrentDecisionView;
  /** why no decision can be recorded yet (null: it can) */
  blocked: string | null;
  integrity: Integrity;
  hasApplication: boolean;
  videoMode: boolean;
  aiRecommendation: Recommendation | null;
  override: Recommendation | null;
  overrideReason: string;
}) {
  const router = useRouter();
  const [oState, setOverride, oPending] = useActionState(overrideAction, null);
  useEffect(() => void (oState && toast.result(oState, "Saved.")), [oState]);
  const [editing, setEditing] = useState(!current);
  const [choice, setChoice] = useState<AiDecision | "">(current?.decision ?? "");
  const [note, setNote] = useState(current?.note ?? "");
  const [moveApp, setMoveApp] = useState(true);
  const [notify, setNotify] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [outcome, setOutcome] = useState<DecisionOutcome | null>(null);
  const [nextRound, setNextRound] = useState(false);
  const [busy, start] = useTransition();
  const fmt = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

  const save = (decision: AiDecision | null) =>
    start(async () => {
      setOutcome(null);
      const r = await setDecisionAction(id, { decision, note, updateApplication: !!decision && moveApp && hasApplication, notifyCandidate: !!decision && notify, confirmIntegrity: confirmed });
      toast.result(r, "Saved.");
      if (!r.ok) return;
      if (r.outcome) setOutcome(r.outcome);
      inboxChanged();
      setEditing(!decision);
      if (!decision) {
        setChoice("");
        setNote("");
      }
      router.refresh();
    });
  const needConfirm = choice === "next_round" && integrity.level === "serious" && current?.decision !== "next_round";

  return (
    <div className="space-y-6" id="hr-decision">
      <div className="space-y-3">
        {outcome && <DecisionOutcomeBox result={outcome} onClose={() => setOutcome(null)} />}
        {current && !editing ? (
          <div className="space-y-2">
            <p className="flex flex-wrap items-center gap-2 text-sm text-uk-body">
              <DecisionBadge decision={current.decision} /> by {current.by} on {fmt(current.at)}
            </p>
            {current.note && <p className="whitespace-pre-line text-sm text-uk-muted">{current.note}</p>}
            <div className="flex flex-wrap gap-2 pt-1">
              <button type="button" className={`${btnSecondary} h-9`} disabled={!!blocked} onClick={() => setEditing(true)}><Pencil className="h-4 w-4" /> Change</button>
              <button type="button" className="h-9 px-2 text-xs font-semibold text-uk-muted underline hover:text-uk-heading" disabled={busy} onClick={() => save(null)}>Clear decision</button>
            </div>
            {blocked && <p className="text-xs text-uk-muted">{blocked}</p>}
          </div>
        ) : blocked ? (
          <div className="space-y-3" data-testid="decision-blocked">
            <p className="flex items-start gap-2 rounded-xl bg-uk-surface-2 px-4 py-3 text-sm text-uk-body"><Info className="mt-0.5 h-4 w-4 shrink-0" /> {blocked}</p>
            <div className="flex flex-wrap gap-2" aria-disabled="true">
              {AI_DECISIONS.map((k) => <button key={k} type="button" disabled className="rounded-lg border border-uk-line px-3 py-2 text-sm font-semibold text-uk-muted opacity-60">{aiDecisionLabel[k]}</button>)}
            </div>
            {hasApplication && <Link href={`/admin/applications/${applicationId}`} className="inline-flex text-sm font-semibold text-uk-blue hover:underline">Open the application</Link>}
          </div>
        ) : (
          <div className="space-y-4">
            <p className="text-sm text-uk-muted">After reviewing the answers{videoMode ? " and the recording" : ""}, record what happens next. The AI score never decides by itself.</p>
            <fieldset>
              <legend className="sr-only">Decision</legend>
              <div className="flex flex-wrap gap-2">
                {AI_DECISIONS.map((k) => (
                  <label key={k} className={`cursor-pointer rounded-lg border px-3 py-2 text-sm font-semibold transition focus-within:ring-2 focus-within:ring-ring ${choice === k ? "border-uk-blue bg-uk-blue text-uk-white" : "border-uk-line text-uk-body hover:bg-uk-surface-2"}`}>
                    <input type="radio" name={`decision-${id}`} value={k} className="sr-only" checked={choice === k} onChange={() => setChoice(k)} />
                    {aiDecisionLabel[k]}
                  </label>
                ))}
              </div>
            </fieldset>
            {needConfirm && <IntegrityConfirm integrity={integrity} checked={confirmed} onChange={setConfirmed} />}
            <label className="block text-sm font-medium text-uk-heading">
              Note for the team (optional)
              <textarea rows={2} maxLength={1000} className={fieldCls} value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Strong on React; check system design in round 2." />
            </label>
            {hasApplication && choice && <MoveAppCheckbox checked={moveApp} onChange={setMoveApp} decision={choice} />}
            {choice && <EmailCheckbox checked={notify} onChange={setNotify} decision={choice} />}
            <div className="flex flex-wrap gap-2">
              <button type="button" className={btnPrimary} disabled={!choice || busy || (needConfirm && !confirmed)} onClick={() => choice && save(choice)}>
                {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Save decision
              </button>
              {current && <button type="button" className={btnSecondary} onClick={() => setEditing(false)}>Cancel</button>}
            </div>
          </div>
        )}
        {!blocked && hasApplication && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-uk-line pt-4" data-testid="next-round-bar">
            <p className="max-w-xl text-xs text-uk-muted">Moving the candidate on? This saves &quot;Next round&quot; and opens the application&apos;s interview form, filled in with the topics from the AI report.</p>
            <button type="button" className={`${btnPrimary} h-9`} onClick={() => setNextRound(true)}><CalendarClock className="h-4 w-4" /> Next round and schedule</button>
          </div>
        )}
        {current?.decision === "next_round" && hasApplication && (
          <div className="flex flex-wrap items-center gap-2 border-t border-uk-line pt-3">
            <SendBookingLinkButton applicationId={applicationId} />
            <span className="text-xs text-uk-muted">Emails the Round 2 booking link (or the open link again).</span>
          </div>
        )}
        {nextRound && <NextRoundDialog interview={{ id, name: candidateName, integrity }} onClose={() => setNextRound(false)} onDone={() => router.refresh()} />}
      </div>

      {aiRecommendation && (
        <form action={setOverride} className="space-y-3 border-t border-uk-line pt-5">
          <input type="hidden" name="id" value={id} />
          <p className="text-sm font-medium text-uk-heading">Override the AI recommendation</p>
          <p className="text-xs text-uk-muted">The AI said: {recommendationLabel[aiRecommendation]}. Your override is shown everywhere instead, marked “HR”, and kept in the audit trail.</p>
          <select name="recommendation" defaultValue={override ?? ""} className={fieldCls} aria-label="Recommendation">
            <option value="">No override (use the AI's)</option>
            {RECOMMENDATIONS.map((r) => <option key={r} value={r}>{recommendationLabel[r]}</option>)}
          </select>
          <label className="block text-sm font-medium text-uk-heading">
            Reason (required for an override)
            <textarea name="reason" rows={2} maxLength={1000} defaultValue={overrideReason} className={fieldCls} />
          </label>
          <button type="submit" disabled={oPending} className={`${btnSecondary} h-10`}>{oPending ? "Saving…" : "Save override"}</button>
        </form>
      )}
    </div>
  );
}
