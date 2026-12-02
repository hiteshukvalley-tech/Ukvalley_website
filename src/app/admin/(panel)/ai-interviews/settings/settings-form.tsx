"use client";

import { startTransition, useActionState, useEffect, useState, type FormEvent } from "react";
import { toast } from "@/components/admin/toast";
import {
  DIFFICULTIES, REMINDER_OFFSETS, criteriaRowsOf, deadlineReminderHours, inactiveMinutesOf, languageOf, reminderLabel, sectionRowsOf,
  type AiInterviewSettings,
} from "@/lib/ai-interview/types";
import { STARTS_HINT, STARTS_MAX, STARTS_MIN, migrateStarts } from "@/lib/ai-interview/starts";
import { DEFAULT_TEMPLATES, EMAIL_BODY_MAX, EMAIL_BODY_MIN, EMAIL_SUBJECT_MAX, NOTIFICATION_KINDS, PLACEHOLDERS, isEmailOnlyKind, notificationKindLabel, type NotificationTemplates } from "@/lib/ai-interview/templates";
import { saveJobOverrideAction, saveSettingsAction, type ActionResult } from "../actions";
import { HrQuestionsEditor, OriginalText, ReminderHoursEditor, TimeZoneField, VoiceFields, WeightRowsEditor, keyedRows, type EditRow } from "./settings-extras";
import { PreviewButtons } from "./preview-modal";

// Interview languages as on GrowthValley (saved as a BCP-47 tag, or "hinglish": languageOf() in types.ts).
const LANGUAGES: [string, string][] = [["en-IN", "English"], ["hi-IN", "Hindi"], ["hinglish", "Hinglish (Hindi and English mixed)"]];
const langValue = (tag: string) => ({ en: "en-IN", hi: "hi-IN", hinglish: "hinglish" })[languageOf(tag)];
const DIFFICULTY_LABEL: Record<string, string> = { easy: "Easy", medium: "Medium", hard: "Hard" };
const hourText = (h: number) => `${String(h).padStart(2, "0")}:00`;

// The AI interview settings form and the per-job override form. The general form follows
// GrowthValley's settings page section by section (On / off, Interview, Questions and automation,
// Interview sections and Scoring, Time zone and daily digest, Reminders and emails, Email texts).

const input = "mt-1 block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring aria-invalid:border-destructive";
const section = "rounded-2xl border border-uk-line bg-uk-card p-5 space-y-4";
const box = "rounded-xl border border-uk-line p-4";
const h2 = "font-heading text-lg font-semibold text-uk-heading";

type Errors = Record<string, string>;
const errorsOf = (s: ActionResult | null): Errors => (s && !s.ok && s.errors ? s.errors : {});

/**
 * Submits through onSubmit instead of <form action>: React resets a form after
 * its action runs, so on "Please fix the highlighted fields" HR would see the
 * old values next to the errors. noValidate on the forms lets the server check
 * every field and name each problem; the browser's own min/max check blocked
 * the save with only a tooltip on one field.
 */
export function submitWith(action: (f: FormData) => void) {
  return (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    const submitter = (ev.nativeEvent as SubmitEvent).submitter;
    const data = new FormData(ev.currentTarget, submitter instanceof HTMLButtonElement ? submitter : null);
    startTransition(() => action(data));
  };
}

export function Err({ e, k }: { e: Errors; k: string }) {
  return e[k] ? <span role="alert" className="mt-1 block text-xs text-destructive">{e[k]}</span> : null;
}

export function Num({ name, label, value, e, min, max, hint }: { name: string; label: string; value: number; e: Errors; min: number; max: number; hint?: string }) {
  return (
    <label className="block text-sm font-medium text-uk-heading">
      {label}
      <input type="number" name={name} defaultValue={value} min={min} max={max} className={input} aria-invalid={!!e[name] || undefined} />
      {hint && <span className="mt-1 block text-xs font-normal text-uk-muted">{hint}</span>}
      <Err e={e} k={name} />
    </label>
  );
}

export function Check({ name, label, checked, hint }: { name: string; label: string; checked: boolean; hint?: string }) {
  return (
    <label className="flex items-start gap-2.5 text-sm text-uk-body">
      <input type="checkbox" name={name} defaultChecked={checked} className="mt-0.5 h-4 w-4 accent-[var(--uk-blue)]" />
      <span>
        <span className="font-medium text-uk-heading">{label}</span>
        {hint && <span className="block text-xs text-uk-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** The editable rows of a settings object, as the editors start them. */
const editRows = (rows: { key: string; label: string; weight: number }[]): EditRow[] => rows.map((r) => ({ key: r.key, label: r.label, weight: r.weight }));

/**
 * GrowthValley's reminder settings (RemindersEditor): hours before the deadline (one box each, up to
 * 5), and the one "Continue your interview" email after `inactiveMinutes` without activity.
 */
export function DeadlineReminderFields({ s, e, onEdit }: { s: AiInterviewSettings; e: Errors; onEdit?: () => void }) {
  return (
    <div className="space-y-4">
      <ReminderHoursEditor initial={deadlineReminderHours(s.reminderHoursBeforeDeadline)} error={e.reminderHoursBeforeDeadline} onEdit={onEdit} />
      <div className="grid gap-4 sm:grid-cols-2">
        <Check name="continueReminder" label={"“Continue your interview” email"} checked={s.continueReminder !== false} hint="One email to candidates who started and then stopped." />
        <Num name="inactiveMinutes" label="After this many minutes without activity" value={inactiveMinutesOf(s)} e={e} min={15} max={1440} hint="15 to 1440 minutes." />
      </div>
    </div>
  );
}

/** "Fresher interview: what to focus on" / "Experienced interview: …": topics, guidance and difficulty per type. */
function FocusFields({ s, e }: { s: AiInterviewSettings; e: Errors }) {
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      {(["fresher", "experienced"] as const).map((kind) => (
        <fieldset key={kind} className={`space-y-3 ${box}`}>
          <legend className="px-1 text-sm font-medium text-uk-heading">{kind === "fresher" ? "Fresher interview: what to focus on" : "Experienced interview: what to focus on"}</legend>
          <p className="text-xs text-uk-muted">
            {kind === "fresher"
              ? "Default: introduction, education, academic projects, fundamentals of the role, problem solving, communication, learning ability."
              : "Default: past roles and responsibilities, real projects, deep technical / role questions, problem-solving scenarios, ownership and teamwork."}
          </p>
          <label className="block text-xs text-uk-muted">
            Topics to cover (one per line)
            <textarea name={`${kind}.focus`} rows={5} defaultValue={s[kind].focus.join("\n")} className={input} aria-invalid={!!e[`${kind}.focus`] || undefined} />
            <Err e={e} k={`${kind}.focus`} />
          </label>
          <label className="block text-xs text-uk-muted">
            Guidance for the AI interviewer
            <textarea name={`${kind}.guidance`} rows={3} defaultValue={s[kind].guidance} placeholder="Optional extra guidance for the AI question writer" className={input} />
          </label>
          <label className="block text-xs text-uk-muted">
            Difficulty
            <select name={`${kind}.difficulty`} defaultValue={s[kind].difficulty} className={input}>
              {DIFFICULTIES.map((d) => <option key={d} value={d}>{DIFFICULTY_LABEL[d]}</option>)}
            </select>
          </label>
        </fieldset>
      ))}
    </div>
  );
}

/** Interview length, questions, passing score, language (GrowthValley's "Interview" numbers). */
function InterviewNumbers({ s, e }: { s: AiInterviewSettings; e: Errors }) {
  return (
    <>
      <Num name="durationMinutes" label="Interview length (minutes)" value={s.durationMinutes} e={e} min={10} max={60} hint="About how long the interview takes." />
      <Num name="questionCount" label="Number of spoken questions" value={s.questionCount} e={e} min={4} max={30} hint="Follow-up questions are added on top when an answer needs it." />
      <Num name="maxFollowUps" label="Follow-up questions (max)" value={s.maxFollowUps} e={e} min={0} max={10} />
      <Num name="passingScore" label="Passing score (%)" value={s.passingScore} e={e} min={0} max={100} hint="Only a guide for HR: the AI never rejects anyone by itself." />
      <label className="block text-sm font-medium text-uk-heading">
        Interview language
        <select name="language" defaultValue={langValue(s.language)} className={input}>
          {LANGUAGES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
        </select>
        <span className="mt-1 block text-xs font-normal text-uk-muted">Questions are written, spoken and transcribed in this language. The test is in English (Hindi for Hindi); the AI report for HR is always in English.</span>
      </label>
    </>
  );
}

function McqFields({ s, e }: { s: AiInterviewSettings; e: Errors }) {
  return (
    <div className={`grid gap-4 sm:grid-cols-4 ${box}`}>
      <Check name="mcqEnabled" label="Short multiple-choice test" checked={s.mcqEnabled} hint="Job-specific, separate sets for freshers and experienced." />
      <Num name="mcqCount" label="Questions" value={s.mcqCount} e={e} min={1} max={20} />
      <Num name="mcqMinutes" label="Time limit (minutes)" value={s.mcqMinutes} e={e} min={1} max={30} />
      <Num name="mcqWeight" label="Weight in overall score" value={s.mcqWeight} e={e} min={0} max={100} hint="0 = shown to HR, not counted" />
    </div>
  );
}

/** "Interview sections" and "Scoring" side by side (GrowthValley's card). */
function SectionsAndScoring({ sections, setSections, criteria, setCriteria, e, sectionsTitle = "Interview sections" }: { sections: EditRow[]; setSections: (r: EditRow[]) => void; criteria: EditRow[]; setCriteria: (r: EditRow[]) => void; e: Errors; sectionsTitle?: string }) {
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <WeightRowsEditor name="sectionRows" idPrefix="sections" title={sectionsTitle} hint="What the interview covers and how many of the questions go to each part." rows={sections} onChange={setSections} error={e.section} />
      <WeightRowsEditor name="criteriaRows" idPrefix="criteria" title="Scoring" hint="How the AI weighs each area in the overall score (same rubric for everyone applying to a job)." rows={criteria} onChange={setCriteria} error={e.criteria} />
    </div>
  );
}

/**
 * The interview part of a job's own settings and of a template (GrowthValley's JobDialog fields):
 * numbers, sections and scoring rows, topics, HR's questions, the test, starts and reminders.
 */
export function InterviewFields({ s, e }: { s: AiInterviewSettings; e: Errors; perJob?: boolean }) {
  const [sections, setSections] = useState(() => editRows(sectionRowsOf(s)));
  const [criteria, setCriteria] = useState(() => editRows(criteriaRowsOf(s)));
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-3">
        <InterviewNumbers s={s} e={e} />
      </div>
      <div className={box}>
        <SectionsAndScoring sections={sections} setSections={setSections} criteria={criteria} setCriteria={setCriteria} e={e} sectionsTitle="Interview sections for this job" />
      </div>
      <FocusFields s={s} e={e} />
      <label className="block text-sm font-medium text-uk-heading">
        Technical question categories to emphasise (optional, one per line)
        <textarea name="technicalCategories" rows={3} defaultValue={s.technicalCategories.join("\n")} placeholder={"e.g. REST APIs\nDatabase design"} className={input} />
      </label>
      <div className={box}>
        <HrQuestionsEditor initial={s.mustAskQuestions ?? []} sections={keyedRows(sections)} error={e.mustAskQuestions} />
      </div>
      <McqFields s={s} e={e} />
      <fieldset className={`space-y-3 ${box}`}>
        <legend className="px-1 text-sm font-medium text-uk-heading">Deadline and reminders</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Num name="maxStarts" label="Starts allowed" value={migrateStarts(s)} e={e} min={STARTS_MIN} max={STARTS_MAX} hint={STARTS_HINT} />
          <Num name="selfExtendDays" label="Extra days a candidate may add" value={s.selfExtendDays ?? 2} e={e} min={0} max={14} hint="The candidate can extend their own deadline once by this many days (“Need more time?”). 0 = off." />
        </div>
        <DeadlineReminderFields s={s} e={e} />
      </fieldset>
    </>
  );
}

// The "Email texts" headings and when each is sent (GrowthValley's TEMPLATE_NAMES).
const TEMPLATE_TITLE: Partial<Record<(typeof NOTIFICATION_KINDS)[number], string>> = {
  invite: "Invitation",
  reminder: "Reminder before the deadline",
  deadline_changed: "New deadline",
  cancelled: "Cancelled",
  continue: "Continue your interview",
  completed: "Interview received (to the candidate)",
  decision_next_round: "Decision: Next round",
  decision_hold: "Decision: On hold",
  decision_reject: "Decision: Not selected",
};
const TEMPLATE_HELP: Partial<Record<(typeof NOTIFICATION_KINDS)[number], string>> = {
  reminder: "Sent at the reminder times set above.",
  continue: "Sent once to a candidate who started and then stopped (see Reminders).",
  completed: "Sent when the interview is completed, when that email is switched on.",
  missed: "Sent when the link closes unused and the candidate may still pick a new time.",
  deadline_changed: "Sent when HR changes the deadline and chooses to tell the candidate.",
  decision_next_round: "Sent only when HR ticks “Email the candidate” with this decision.",
  decision_hold: "Sent only when HR ticks “Email the candidate” with this decision.",
  decision_reject: "Sent only when HR ticks “Email the candidate” with this decision.",
};
// GrowthValley's order: the candidate's emails first, then the extra ones of this site.
const TEMPLATE_ORDER = (["invite", "reminder", "deadline_changed", "cancelled", "continue", "completed", "decision_next_round", "decision_hold", "decision_reject"] as const).filter((k) => NOTIFICATION_KINDS.includes(k));
const TEMPLATE_KINDS = [...TEMPLATE_ORDER, ...NOTIFICATION_KINDS.filter((k) => !(TEMPLATE_ORDER as readonly string[]).includes(k))];

export function SettingsForm({ settings: s, templates: t }: { settings: AiInterviewSettings; templates: NotificationTemplates }) {
  const [state, action, pending] = useActionState(saveSettingsAction, null);
  // GrowthValley's save bar: "You have unsaved changes." / "All changes saved.", Undo changes, and a
  // warning before leaving the page with unsaved changes. Undo remounts the form with the saved values.
  // The save result current when HR last edited a field (`false`: nothing edited). A later
  // successful save makes the form clean again.
  const [editedAt, setEditedAt] = useState<ActionResult | null | false>(false);
  const dirty = editedAt !== false && !(state?.ok && state !== editedAt);
  const setDirty = (on: boolean) => setEditedAt(on ? state : false);
  const edited = () => !dirty && setDirty(true);
  const [version, setVersion] = useState(0);
  useEffect(() => void (state && toast.result(state, "Saved.")), [state]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (ev: BeforeUnloadEvent) => ev.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const e = errorsOf(state);

  return <SettingsFormBody key={version} s={s} t={t} e={e} action={action} pending={pending} dirty={dirty} edited={edited} state={state} undo={() => { setDirty(false); setVersion((v) => v + 1); }} />;
}

function SettingsFormBody({ s, t, e, action, pending, dirty, edited, state, undo }: { s: AiInterviewSettings; t: NotificationTemplates; e: Errors; action: (f: FormData) => void; pending: boolean; dirty: boolean; edited: () => void; state: ActionResult | null; undo: () => void }) {
  const [sections, setSections0] = useState(() => editRows(sectionRowsOf(s)));
  const [criteria, setCriteria0] = useState(() => editRows(criteriaRowsOf(s)));
  const setSections = (r: EditRow[]) => { setSections0(r); edited(); };
  const setCriteria = (r: EditRow[]) => { setCriteria0(r); edited(); };

  return (
    <form onSubmit={submitWith(action)} onChange={edited} noValidate className="space-y-6 pb-4">
      <section id="settings-onoff" className={`${section} scroll-mt-24`}>
        <h2 className={h2}>On / off</h2>
        <Check name="enabled" label="Use AI interviews" checked={s.enabled} hint="Off: no AI interviews can be sent, also not by hand." />
        <Check name="autoSchedule" label="Invite every new applicant automatically" checked={s.autoSchedule} hint="Each AI interview uses Claude credit. Off: HR sends it from the application (Send AI interview)." />
        <div className={`space-y-4 ${box}`}>
          <Check name="startRightAway" label="Start right away: send a working interview link shortly after the candidate applies" checked={s.startRightAway} hint="The link opens as soon as it arrives, any time of day, until the deadline. Off: the interview is set at the next working slot below." />
          <div className="grid gap-4 sm:grid-cols-3">
            <Num name="inviteDelayMinutes" label="Send it after (minutes)" value={s.inviteDelayMinutes} e={e} min={0} max={60} hint="Minutes after the application arrives (after the thank-you email). 0 = straight away." />
            <Num name="scheduleDelayHours" label="Interview after applying (hours)" value={s.scheduleDelayHours} e={e} min={0} max={336} hint="When Start right away is off. Rounded up to the next working slot." />
            <Num name="workdayStartHour" label="Working day starts (hour)" value={s.workdayStartHour} e={e} min={0} max={22} />
            <Num name="workdayEndHour" label="Working day ends (hour)" value={s.workdayEndHour} e={e} min={1} max={24} />
            <Num name="joinWindowHours" label="Link stays open (hours after start)" value={s.joinWindowHours} e={e} min={1} max={168} />
            <Num name="earlyJoinMinutes" label="Link opens early (minutes)" value={s.earlyJoinMinutes} e={e} min={0} max={120} />
            <Num name="candidateReschedules" label="Candidate may pick a new time (times)" value={s.candidateReschedules ?? 0} e={e} min={0} max={5} hint="From the interview page, before starting or after missing it. 0 = only HR reschedules." />
          </div>
          <Check name="skipSundays" label="Skip Sundays" checked={s.skipSundays} />
        </div>
        <div className="grid gap-3 sm:grid-cols-3">
          <Check name="channel.email" label="Email" checked={s.channels.email} hint="Invitation and reminders." />
          <Check name="channel.calendar" label="Calendar event" checked={s.channels.calendar} hint="Sent with the email: last day, with alerts. Without Google Calendar connected it goes as a calendar file the candidate can add; with it, as a Google event." />
          <Check name="channel.whatsapp" label="WhatsApp" checked={s.channels.whatsapp} hint="To the phone number on the application (only candidates who agree). Needs the WhatsApp keys first." />
        </div>
      </section>

      <section id="settings-interview" className={`${section} scroll-mt-24`}>
        <h2 className={h2}>Interview</h2>
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <Num name="linkOpenDays" label="Days to complete" value={s.linkOpenDays} e={e} min={1} max={30} hint="Candidates can take it any time until 11:59 PM (company time zone) on the last day." />
          <InterviewNumbers s={s} e={e} />
          <Num name="fresherBelowYears" label="Fresher below (years)" value={s.fresherBelowYears} e={e} min={0} max={10} hint="Applicants with less experience than this get the fresher interview." />
          <Num name="maxStarts" label="Starts allowed" value={migrateStarts(s)} e={e} min={STARTS_MIN} max={STARTS_MAX} hint={STARTS_HINT} />
          <Num name="retentionDays" label="Keep recordings (days)" value={s.retentionDays} e={e} min={0} max={3650} hint="Recordings and transcripts are deleted after this. 0 = keep until deleted by hand." />
          <Num name="selfExtendDays" label="Extra days a candidate may add" value={s.selfExtendDays ?? 2} e={e} min={0} max={14} hint="The candidate can extend their own deadline once by this many days (“Need more time?”). 0 = off." />
        </div>
        <Check
          name="salaryDifficulty"
          label="Match question difficulty to the expected salary"
          checked={s.salaryDifficulty !== false}
          hint="For jobs with a salary range: an expectation in the top third of the range (or above it) gets questions one level harder, the bottom third one level easier, the middle the difficulty set under “what to focus on”. The reason is shown on each interview."
        />
        <div className={`grid gap-4 sm:grid-cols-3 ${box}`}>
          <Check name="practiceEnabled" label="Practice question first" checked={s.practiceEnabled} hint="A short sample question before the interview (not saved or scored)." />
          <Check name="hardTimeLimit" label="Hard time limit" checked={s.hardTimeLimit} hint="Ends the interview at the interview length plus the grace minutes, counted from the first start. What was answered is evaluated." />
          <Num name="graceMinutes" label="Grace minutes" value={s.graceMinutes} e={e} min={0} max={30} hint="Used when the hard limit is on." />
        </div>
        <div className={`space-y-4 ${box}`}>
          <div className="grid gap-4 sm:grid-cols-2">
            <Check name="faceCheck" label="Face check (warnings only)" checked={s.faceCheck} hint="Runs in the candidate's browser: warns when no face or more than one face is seen, when they look away for long, or when their eyes move as if reading. Added to the consent. Never rejects anyone; check the recording." />
            <Check name="aiVoice" label="AI voice in the recording" checked={s.aiVoice !== false} hint="The questions are spoken by Deepgram and recorded with the candidate (needs a Deepgram key). Off, or without the key, the browser speaks the questions and only the candidate is recorded." />
            <Check name="recordVideo" label="Record video and audio" checked={s.recordVideo} hint="Off: written interviews only, nothing recorded." />
          </div>
          <VoiceFields voiceModel={s.voiceModel ?? ""} voiceModelHi={s.voiceModelHi ?? ""} error={e} />
        </div>
        <McqFields s={s} e={e} />
        <FocusFields s={s} e={e} />
        <label className="block text-sm font-medium text-uk-heading">
          Technical question categories to emphasise (optional, one per line)
          <textarea name="technicalCategories" rows={3} defaultValue={s.technicalCategories.join("\n")} placeholder={"e.g. REST APIs\nDatabase design"} className={input} />
        </label>
      </section>

      <section id="settings-questions" className={`${section} space-y-6 scroll-mt-24`} aria-labelledby="hr-questions">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 id="hr-questions" className={h2}>Questions and automation</h2>
            <p className="mt-1 max-w-2xl text-sm text-uk-muted">Add questions every candidate must be asked, check what the AI writes, and let simple rules act on the score.</p>
          </div>
          <PreviewButtons />
        </div>
        {dirty && <p className="text-xs text-amber-700 dark:text-amber-300">The preview uses the saved settings: save your changes first to see them.</p>}
        <HrQuestionsEditor initial={s.mustAskQuestions ?? []} sections={keyedRows(sections)} error={e.mustAskQuestions} onEdit={edited} />
        <div className="space-y-3">
          <h3 className="text-sm font-semibold text-uk-heading">Automation (off by default)</h3>
          <p className="-mt-2 text-xs text-uk-muted">Applied once, when an interview&apos;s AI score is ready, using the settings at that time. Everything it does is written to the interview&apos;s History. Nobody is ever rejected automatically.</p>
          <div className="grid items-end gap-4 sm:grid-cols-[1fr_12rem]">
            <Check name="automation.shortlistOn" label="Auto-shortlist when the AI score is at least" checked={s.automation.shortlistOn} hint="Sets the HR decision to Next round (by “Automation”) and the application to Shortlisted Candidate, only when HR has not decided yet. Never with serious integrity concerns (marked Needs review instead). You can change it any time." />
            <Num name="automation.shortlistScore" label="Score for: Auto-shortlist (/100)" value={s.automation.shortlistScore} e={e} min={0} max={100} />
            <Check name="automation.reviewOn" label="Mark for review when the AI score is below" checked={s.automation.reviewOn} hint="Adds a “Needs review” badge and list filter (also when there are too few answers to judge). It never rejects anyone." />
            <Num name="automation.reviewScore" label="Score for: Mark for review (/100)" value={s.automation.reviewScore} e={e} min={0} max={100} />
            <Check name="automation.priorityOn" label="Notify HR immediately when the AI score is at least" checked={!!s.automation.priorityOn} hint="The “interview completed” email to HR starts with PRIORITY." />
            <Num name="automation.priorityScore" label="Score for: Notify HR (/100)" value={s.automation.priorityScore ?? 85} e={e} min={0} max={100} />
          </div>
        </div>
      </section>

      <section id="settings-sections" className={`${section} scroll-mt-24`}>
        <SectionsAndScoring sections={sections} setSections={setSections} criteria={criteria} setCriteria={setCriteria} e={e} />
        {e.mustAskQuestions && !e.section && <p className="text-xs text-uk-muted">Move those HR questions to another section (Questions and automation above) or delete them, or keep the section.</p>}
      </section>

      <section id="settings-timezone" className={`${section} scroll-mt-24`} aria-labelledby="tz-h">
        <div>
          <h2 id="tz-h" className={h2}>Time zone and daily digest</h2>
          <p className="mt-1 text-sm text-uk-muted">The company time zone is used for deadlines (end of day), working hours, the dates in AI interview emails, WhatsApp and calendar events, the reports and the digest hour. Interviews already sent keep their time zone.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <TimeZoneField value={s.timeZone || "Asia/Kolkata"} error={e.timeZone} />
          <div className="space-y-3">
            <Check name="digestEnabled" label="Daily digest email to HR" checked={s.digestEnabled} hint="New completions, interviews awaiting a decision, no-shows and deadlines in the next 24 hours. Nothing to report: no email." />
            <label className="block text-sm font-medium text-uk-heading">
              Send at
              <select name="digestHour" defaultValue={String(s.digestHour)} className={input} aria-invalid={!!e.digestHour || undefined}>
                {Array.from({ length: 24 }, (_, h) => <option key={h} value={h}>{hourText(h)}</option>)}
              </select>
              <span className="mt-1 block text-xs font-normal text-uk-muted">In the company time zone. Sent to the HR email once a day.</span>
              <Err e={e} k="digestHour" />
            </label>
          </div>
        </div>
      </section>

      <section id="settings-reminders" className={`${section} scroll-mt-24`} aria-labelledby="reminders-h">
        <div>
          <h2 id="reminders-h" className={h2}>Reminders and emails to the candidate</h2>
          <p className="mt-1 text-sm text-uk-muted">Each job can have its own reminder times under &quot;Settings per job&quot;.</p>
        </div>
        <DeadlineReminderFields s={s} e={e} onEdit={edited} />
        <fieldset className="border-t border-uk-line pt-4">
          <legend className="text-sm font-medium text-uk-heading">Reminders before a set interview time</legend>
          <p className="mt-0.5 text-xs text-uk-muted">For interviews with a fixed time (Start right away off, or a time HR picked).</p>
          <div className="mt-2 flex flex-wrap gap-x-8 gap-y-2">
            {REMINDER_OFFSETS.map((o) => <Check key={o} name={`reminder.${o}`} label={reminderLabel[o]} checked={s.reminders.includes(o)} />)}
          </div>
        </fieldset>
        <div className="grid gap-3 border-t border-uk-line pt-4 sm:grid-cols-2">
          <Check name="candidateCompletionEmail" label={"“We received your interview” email when a candidate completes it"} checked={s.candidateCompletionEmail !== false} hint="Text: Email texts → Interview received." />
          <Check name="notifyHrOnEvaluation" label="Email HR when an evaluation is ready" checked={s.notifyHrOnEvaluation} hint="Text: Email texts → Evaluation ready (to HR)." />
        </div>
      </section>

      <section id="settings-emails" className={`${section} scroll-mt-24`}>
        <h2 className={h2}>Email texts</h2>
        <p className="text-sm text-uk-muted">
          Placeholders, filled in when the email is sent: {Object.entries(PLACEHOLDERS).map(([k, v]) => <code key={k} title={v} className="mr-1.5 inline-block rounded bg-uk-surface-2 px-1 font-mono text-xs">{`{{${k}}}`}</code>)}
        </p>
        <p className="text-xs text-uk-muted">Only these placeholders can be used. The details box, the button, the contact line and the signature are added automatically. WhatsApp uses the approved templates named below. Subject up to {EMAIL_SUBJECT_MAX} characters; message {EMAIL_BODY_MIN} to {EMAIL_BODY_MAX}.</p>
        <div className="space-y-5">
          {TEMPLATE_KINDS.map((kind) => (
            <div key={kind} className={box} data-testid={`tpl-${kind}`}>
              <h3 className="text-sm font-semibold text-uk-heading">{TEMPLATE_TITLE[kind] ?? notificationKindLabel[kind]}</h3>
              {TEMPLATE_HELP[kind] && <p className="mt-0.5 text-xs text-uk-muted">{TEMPLATE_HELP[kind]}</p>}
              <label className="mt-2 block text-xs font-medium text-uk-body">
                Subject
                <input name={`email.${kind}.subject`} defaultValue={t.email[kind].subject} maxLength={200} className={input} aria-invalid={!!e[`email.${kind}.subject`] || undefined} />
                <Err e={e} k={`email.${kind}.subject`} />
              </label>
              <label className="mt-2 block text-xs font-medium text-uk-body">
                Message
                <textarea name={`email.${kind}.body`} rows={5} defaultValue={t.email[kind].body} maxLength={EMAIL_BODY_MAX} className={input} aria-invalid={!!e[`email.${kind}.body`] || undefined} />
                <Err e={e} k={`email.${kind}.body`} />
              </label>
              {DEFAULT_TEMPLATES.email[kind] && <div className="mt-1"><OriginalText subjectName={`email.${kind}.subject`} bodyName={`email.${kind}.body`} subject={DEFAULT_TEMPLATES.email[kind].subject} body={DEFAULT_TEMPLATES.email[kind].body} /></div>}
              {!isEmailOnlyKind(kind) && (
                <details className="mt-2" open={Object.keys(e).some((k) => k.startsWith(`wa.${kind}.`))}>
                  <summary className="cursor-pointer text-xs font-medium text-uk-muted">WhatsApp template</summary>
                  <div className="mt-2 grid gap-3 sm:grid-cols-3">
                    <label className="block text-xs text-uk-muted">
                      Template name (approved in Meta)
                      <input name={`wa.${kind}.name`} defaultValue={t.whatsapp[kind].name} className={input} aria-invalid={!!e[`wa.${kind}.name`] || undefined} />
                      <Err e={e} k={`wa.${kind}.name`} />
                    </label>
                    <label className="block text-xs text-uk-muted">
                      Language code
                      <input name={`wa.${kind}.language`} defaultValue={t.whatsapp[kind].language} className={input} aria-invalid={!!e[`wa.${kind}.language`] || undefined} />
                      <Err e={e} k={`wa.${kind}.language`} />
                    </label>
                    <label className="block text-xs text-uk-muted">
                      Fills {"{{1}}, {{2}}…"} with (comma-separated)
                      <input name={`wa.${kind}.params`} defaultValue={t.whatsapp[kind].params.join(", ")} className={input} aria-invalid={!!e[`wa.${kind}.params`] || undefined} />
                      <Err e={e} k={`wa.${kind}.params`} />
                    </label>
                  </div>
                </details>
              )}
            </div>
          ))}
        </div>
      </section>

      <div className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-uk-line bg-uk-card/95 px-4 py-3 shadow-lg backdrop-blur">
        <p className="min-w-0 text-sm" aria-live="polite">
          {state && !state.ok ? (
            <span role="alert" className="text-destructive">{state.message}</span>
          ) : (
            <span className="text-uk-muted">{dirty ? "You have unsaved changes." : "All changes saved."}</span>
          )}
        </p>
        <span className="flex gap-2">
          <button type="button" disabled={!dirty || pending} onClick={undo} className="h-11 rounded-xl border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-60">
            Undo changes
          </button>
          <button type="submit" disabled={pending} className="h-11 rounded-xl bg-uk-blue px-6 text-sm font-semibold text-uk-white disabled:opacity-60">
            {pending ? "Saving…" : "Save settings"}
          </button>
        </span>
      </div>
    </form>
  );
}

export function JobOverrideForm({ careerSlug, role, base, enabled }: { careerSlug: string; role: string; base: AiInterviewSettings; enabled: boolean }) {
  const [state, action, pending] = useActionState(saveJobOverrideAction, null);
  useEffect(() => void (state && toast.result(state, "Saved.")), [state]);
  const e = errorsOf(state);
  return (
    <form onSubmit={submitWith(action)} noValidate className="space-y-4">
      <input type="hidden" name="careerSlug" value={careerSlug} />
      <p className="text-sm text-uk-muted">These settings replace the general ones for <strong className="text-uk-heading">{role}</strong>. Interviews already created keep the settings they started with.</p>
      <Check name="enabled" label="AI interviews on for this job" checked={enabled} />
      <InterviewFields s={base} e={e} />
      {state && !state.ok && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className="h-10 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white disabled:opacity-60">{pending ? "Saving…" : "Save for this job"}</button>
        <button type="submit" name="remove" value="1" disabled={pending} className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2">Use the general settings</button>
      </div>
    </form>
  );
}

/** "Use defaults" on a job in Settings per job (removes the job's own settings). */
export function UseDefaultsButton({ careerSlug }: { careerSlug: string }) {
  const [state, action, pending] = useActionState(saveJobOverrideAction, null);
  useEffect(() => void (state && toast.result(state, "Saved.")), [state]);
  return (
    <form onSubmit={submitWith(action)}>
      <input type="hidden" name="careerSlug" value={careerSlug} />
      <button type="submit" name="remove" value="1" disabled={pending} className="h-8 rounded-lg px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-60">{pending ? "…" : "Use defaults"}</button>
    </form>
  );
}
