"use client";

import { Plus, Trash2 } from "lucide-react";
import { INTERVIEW_DURATIONS, MAX_INTERVIEWERS, blankInterviewer, durationLabel, filledInterviewers, type Interviewer } from "@/lib/interview-team";

const box =
  "h-10 w-full min-w-0 rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-[invalid=true]:border-destructive";

/**
 * Interviewers of one interview (as GrowthValley's InterviewersEditor): name,
 * email (the calendar invite and reminders go there) and an optional phone,
 * one row each, 1 to 10, plus the interview's length and "send the calendar
 * invite". Controlled; it also writes hidden form fields `interviewers` (JSON),
 * `interviewDuration` and `notifyTeam` for server actions.
 */
export function InterviewersEditor({
  value, onChange, errors = {}, idPrefix = "iv", duration, onDuration, notify, onNotify, formFields = true,
}: {
  value: Interviewer[];
  onChange: (next: Interviewer[]) => void;
  errors?: Record<string, string>;
  idPrefix?: string;
  duration: number;
  onDuration: (minutes: number) => void;
  notify: boolean;
  onNotify: (on: boolean) => void;
  /** write the hidden form fields (off when the form writes them itself) */
  formFields?: boolean;
}) {
  const rows = value.length ? value : [blankInterviewer()];
  const set = (i: number, key: keyof Interviewer, v: string) => onChange(rows.map((p, j) => (j === i ? { ...p, [key]: v } : p)));
  const remove = (i: number) => onChange(rows.length > 1 ? rows.filter((_, j) => j !== i) : [blankInterviewer()]);
  const err = (i: number, k: string) => errors[`interviewers.${i}.${k}`];

  return (
    <div className="space-y-3 sm:col-span-2">
      {formFields && <InterviewTeamFields interviewers={rows} duration={duration} notify={notify} />}
      <div className="max-w-xs">
        <label htmlFor={`${idPrefix}-duration`} className="mb-1 block text-sm font-medium text-uk-heading">Interview length</label>
        <select id={`${idPrefix}-duration`} className={box} value={duration} onChange={(e) => onDuration(Number(e.target.value))}>
          {INTERVIEW_DURATIONS.map((m) => <option key={m} value={m}>{durationLabel(m)}</option>)}
        </select>
        <p className="mt-1 text-xs text-uk-muted">How long the calendar event lasts.</p>
      </div>

      <fieldset>
        <legend className="mb-1 text-sm font-medium text-uk-heading">Interviewers</legend>
        <p className="mb-2 text-xs text-uk-muted">Each interviewer gets a calendar invite (Google Calendar / Gmail add it automatically) and reminder emails 1 day and 1 hour before.</p>
        <ul className="space-y-2">
          {rows.map((p, i) => (
            <li key={i} className="grid gap-2 rounded-lg border border-uk-line p-3 sm:grid-cols-[1fr_1.2fr_0.9fr_auto] sm:items-start">
              <div>
                <label htmlFor={`${idPrefix}-name-${i}`} className="sr-only">Interviewer {i + 1} name</label>
                <input id={`${idPrefix}-name-${i}`} className={box} placeholder="Name, e.g. Priya Sharma" maxLength={100} value={p.name} onChange={(e) => set(i, "name", e.target.value)} aria-invalid={err(i, "name") ? true : undefined} />
                {err(i, "name") && <p role="alert" className="mt-1 text-xs text-destructive">{err(i, "name")}</p>}
              </div>
              <div>
                <label htmlFor={`${idPrefix}-email-${i}`} className="sr-only">Interviewer {i + 1} email</label>
                <input id={`${idPrefix}-email-${i}`} type="email" className={box} placeholder="Gmail / work email" maxLength={200} value={p.email} onChange={(e) => set(i, "email", e.target.value)} aria-invalid={err(i, "email") ? true : undefined} />
                {err(i, "email") && <p role="alert" className="mt-1 text-xs text-destructive">{err(i, "email")}</p>}
              </div>
              <div>
                <label htmlFor={`${idPrefix}-phone-${i}`} className="sr-only">Interviewer {i + 1} phone (optional)</label>
                <input id={`${idPrefix}-phone-${i}`} type="tel" className={box} placeholder="Phone (optional)" maxLength={30} value={p.phone} onChange={(e) => set(i, "phone", e.target.value)} aria-invalid={err(i, "phone") ? true : undefined} />
                {err(i, "phone") && <p role="alert" className="mt-1 text-xs text-destructive">{err(i, "phone")}</p>}
              </div>
              <button type="button" onClick={() => remove(i)} aria-label={`Remove interviewer ${i + 1}`} title="Remove" className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-uk-line text-uk-muted hover:bg-uk-surface-2 hover:text-destructive">
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ul>
        {errors["interview.interviewers"] && <p role="alert" className="mt-1 text-xs text-destructive">{errors["interview.interviewers"]}</p>}
        {rows.length < MAX_INTERVIEWERS && (
          <button type="button" onClick={() => onChange([...rows, blankInterviewer()])} className="mt-2 inline-flex items-center gap-1.5 text-sm font-medium text-uk-blue hover:underline">
            <Plus className="h-3.5 w-3.5" /> Add interviewer
          </button>
        )}
      </fieldset>

      <label className="flex items-start gap-2 text-sm text-uk-body">
        <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" checked={notify} onChange={(e) => onNotify(e.target.checked)} />
        <span>Send the calendar invite / update to the interviewers when I save</span>
      </label>
    </div>
  );
}

/** The hidden form fields the server actions read (readInterviewTeam). */
export function InterviewTeamFields({ interviewers, duration, notify }: { interviewers: Interviewer[]; duration: number; notify: boolean }) {
  return (
    <>
      <input type="hidden" name="interviewers" value={JSON.stringify(filledInterviewers(interviewers))} />
      <input type="hidden" name="interviewDuration" value={String(duration)} />
      <input type="hidden" name="notifyTeam" value={notify ? "1" : "0"} />
    </>
  );
}
