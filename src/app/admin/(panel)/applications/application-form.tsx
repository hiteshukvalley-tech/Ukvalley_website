"use client";

import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { Loader2, Mail, Save, Send, Trash2 } from "lucide-react";
import { FormSection, FormSelect, FormTextarea } from "@/components/admin/form";
import { toast, useResultToast } from "@/components/admin/toast";
import {
  APPLICATION_STATUSES, EMAIL_STATUSES, applicationStatusLabel, isApplicationStatus, isEmailStatus, isInterviewStatus,
  type ApplicationStatus, type EmailStatus,
} from "@/lib/applications-validation";
import { OFFICE_ADDRESS, STATUS_FIELDS, statusEmailTemplate, type EditableEmail, type EmailBrand, type Extras } from "@/lib/application-status-emails";
import { isDateStatus, statusOrderError } from "@/lib/hiring-rules";
import { DEFAULT_DURATION, INTERVIEW_MODES, blankInterviewer, type Interviewer } from "@/lib/interview-team";
import { InterviewTeamFields } from "@/components/admin/interviewers-editor";
import { deleteApplicationAction, updateApplicationAction, type ApplicationFormState } from "./actions";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { useUnsavedChanges } from "@/components/admin/leave-guard";
import { useFormDirty } from "@/components/admin/use-form-dirty";
import { StatusEmailComposer } from "./status-email-composer";
import { INTERVIEWS_CHANGED } from "../interviews/interview-actions";

const statusOptions = APPLICATION_STATUSES.map((s) => ({ value: s, label: applicationStatusLabel[s] }));

const BLANK_EMAIL: EditableEmail = { subject: "", message: "", closing: "" };

const sameEmail = (a: EditableEmail, b: EditableEmail) =>
  a.subject.trim() === b.subject.trim() && a.message.trim() === b.message.trim() && a.closing.trim() === b.closing.trim();

const box =
  "h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 aria-[invalid=true]:border-destructive";
const isUrl = (s: string) => /^https?:\/\/\S+$/i.test(s.trim());

/** The applicant's current interview, to prefill the interview fields. */
export type CurrentInterview = {
  /** the latest interview entry's details (date, time, mode, venue, team…) */
  details: Record<string, string>;
  interviewers: Interviewer[];
  duration: number;
  /** set and not cancelled */
  live: boolean;
};

/**
 * Interview date, time, mode and place right under the status (as GrowthValley:
 * "Interview Scheduled" could otherwise be saved with no time, so the
 * applicant never showed under Daily interviews). Shown when the email
 * composer (which has the same fields) is not open.
 */
function InterviewQuickFields({ extras, onExtra, errors, required }: { extras: Extras; onExtra: (k: string, v: string) => void; errors: Record<string, string>; required: boolean }) {
  const err = (k: string) => errors[`extra.${k}`];
  const field = (k: string, label: string, input: React.ReactNode) => (
    <label className="block text-sm font-medium text-uk-heading">
      {label}
      <span className="mt-1 block">{input}</span>
      {err(k) && <span role="alert" className="mt-1 block text-xs font-normal text-destructive">{err(k)}</span>}
    </label>
  );
  return (
    <fieldset data-testid="interview-quick" className="rounded-lg border border-uk-line p-4 sm:col-span-2">
      <legend className="px-1 text-sm font-semibold text-uk-heading">
        Interview details{required && <span className="text-destructive" aria-hidden> *</span>}
      </legend>
      <p className="text-xs text-uk-muted">
        {required ? "Needed for this status: the interview then shows under Daily interviews and gets its reminders." : "Change them here if the interview moves (optional)."}
      </p>
      <div className="mt-3 grid gap-3 sm:grid-cols-2">
        {field("interviewDate", "Interview date", <input type="date" name="extra.interviewDate" className={box} value={extras.interviewDate ?? ""} onChange={(e) => onExtra("interviewDate", e.target.value)} aria-invalid={!!err("interviewDate")} />)}
        {field("interviewTime", "Interview time", <input type="time" name="extra.interviewTime" className={box} value={extras.interviewTime ?? ""} onChange={(e) => onExtra("interviewTime", e.target.value)} aria-invalid={!!err("interviewTime")} />)}
        {field(
          "interviewMode",
          "Interview mode",
          <select
            name="extra.interviewMode"
            className={box}
            value={extras.interviewMode || "Online"}
            onChange={(e) => {
              const m = e.target.value;
              onExtra("interviewMode", m);
              const venue = (extras.interviewVenue ?? "").trim();
              if (m === "Offline" && (!venue || isUrl(venue))) onExtra("interviewVenue", OFFICE_ADDRESS);
              else if (m === "Online" && venue === OFFICE_ADDRESS) onExtra("interviewVenue", "");
            }}
          >
            {INTERVIEW_MODES.map((m) => <option key={m}>{m}</option>)}
          </select>
        )}
        {field("interviewVenue", "Venue / meeting link", <input type="text" name="extra.interviewVenue" maxLength={300} className={box} value={extras.interviewVenue ?? ""} placeholder="Meeting link or office address" onChange={(e) => onExtra("interviewVenue", e.target.value)} />)}
      </div>
      {/* the other details of the interview stay as they are */}
      {["interviewAgenda", "interviewRound"].map((k) => (extras[k] ? <input key={k} type="hidden" name={`extra.${k}`} value={extras[k]} /> : null))}
    </fieldset>
  );
}

export function ApplicationForm({
  id,
  name,
  email,
  position,
  appliedOn,
  brand,
  canEmail,
  initial,
  reached,
  interview,
  prefill,
  notes,
}: {
  id: string;
  name: string;
  /** the applicant's email address */
  email: string;
  position: string;
  /** when they applied (ISO string) */
  appliedOn: string;
  brand: EmailBrand;
  /** false when SMTP isn't configured on the server */
  canEmail: boolean;
  initial: { status: string; note: string };
  /** every status the application has been in (status order: offers and joining only after Selected) */
  reached?: string[];
  interview?: CurrentInterview | null;
  /** "Next round from the AI interview" (?aiPrefill): status, round, agenda, and notes for an empty note */
  prefill?: { status: ApplicationStatus; round: string; agenda: string; notes: string };
  /** the Notes log, shown between the hiring status and the email (as GrowthValley); outside the form */
  notes?: React.ReactNode;
}) {
  const [state, action, saving] = useActionState<ApplicationFormState, FormData>(updateApplicationAction.bind(null, id), {});
  const values = state.values ?? initial;
  // The interview date / time checked here before saving (as GrowthValley): shown on the fields
  // until HR changes them or the next result arrives.
  const [checked, setChecked] = useState<{ nonce: number | undefined; errors: Record<string, string> }>({ nonce: undefined, errors: {} });
  const local = checked.nonce === state.nonce ? checked.errors : {};
  const errors = { ...(state.status === "error" ? (state.errors ?? {}) : {}), ...local };
  useResultToast(state);

  const applicant = useMemo(() => ({ id, name, position, appliedOn: new Date(appliedOn) }), [id, name, position, appliedOn]);
  const template = (s: EmailStatus) => statusEmailTemplate(s, applicant);

  // The status picked in the form (the saved one is `initial.status`).
  const [selected, setSelected] = useState<ApplicationStatus>(prefill && !state.values ? prefill.status : isApplicationStatus(values.status) ? values.status : "new");
  // Only some statuses have an applicant email (EMAIL_STATUSES).
  const emailable = isEmailStatus(selected);
  const [send, setSend] = useState(!!prefill && canEmail && isEmailStatus(prefill.status));
  const [draft, setDraft] = useState<EditableEmail>(() => (isEmailStatus(selected) ? template(selected) : BLANK_EMAIL));
  // The interview fields start from the current interview (when there is one).
  const [extras, setExtras] = useState<Extras>(() => {
    const x = interview?.details ?? {};
    const keys = ["interviewDate", "interviewTime", "interviewMode", "interviewVenue", "interviewAgenda", "interviewRound"];
    const out: Extras = Object.fromEntries(keys.filter((k) => x[k]).map((k) => [k, x[k]]));
    if (prefill) return { ...out, interviewRound: prefill.round, ...(prefill.agenda ? { interviewAgenda: prefill.agenda } : {}) };
    return out;
  });
  // Interviewers, length and whether they get the calendar invite.
  const [interviewers, setInterviewers] = useState<Interviewer[]>(interview?.interviewers.length ? interview.interviewers : [blankInterviewer()]);
  const [duration, setDuration] = useState(interview?.duration ?? DEFAULT_DURATION);
  const [notifyTeam, setNotifyTeam] = useState(true);
  const edited = emailable && !sameEmail(draft, template(selected));
  const label = applicationStatusLabel[selected];
  const sending = send && emailable;
  const live = !!interview?.live;
  const interviewEmail = sending && STATUS_FIELDS[selected].some((f) => f.key === "interviewDate");

  // After a successful save, close the email box (a failed send keeps the draft) and
  // tell the interview reminder that an interview may have changed.
  const [handled, setHandled] = useState(state.nonce);
  if (state.nonce !== handled) {
    setHandled(state.nonce);
    if (state.status === "saved") setSend(false);
  }
  useEffect(() => {
    if (state.status === "saved") window.dispatchEvent(new Event(INTERVIEWS_CHANGED));
    // Show the interview fields that need fixing.
    if (state.status === "error" && (state.errors?.["extra.interviewDate"] || state.errors?.["extra.interviewTime"])) {
      document.querySelector('[data-testid="interview-quick"], #f-extra-interviewDate')?.scrollIntoView({ behavior: "smooth", block: "center" });
    }
  }, [state]);

  const onStatus = (v: string) => {
    // The dropdown can report the value it already has again (e.g. while the form re-renders). That
    // is not a change: reloading the template then would replace what HR is typing in the email.
    if (!isApplicationStatus(v) || v === selected) return;
    // An offer or joining status for someone never Selected is refused (the server checks it too);
    // the dropdown keeps the status it had.
    const orderError = statusOrderError(v, reached ?? [initial.status], (s) => applicationStatusLabel[s]);
    if (orderError) {
      toast.error(orderError);
      return;
    }
    applyStatus(v);
  };
  const applyStatus = (v: ApplicationStatus) => {
    // Load the new status's email unless HR has written their own.
    if (isEmailStatus(v) && !edited) setDraft(template(v));
    setSelected(v);
    setChecked({ nonce: undefined, errors: {} });
    // Offer the email whenever the status changes to one that has an email.
    setSend(canEmail && isEmailStatus(v) && v !== initial.status);
  };

  // Sending the default (unedited) email asks HR to confirm first.
  const formRef = useRef<HTMLFormElement>(null);
  const confirmed = useRef(false);
  // Unsaved changes (as GrowthValley): a changed status or note, or an email about to be sent,
  // asks before leaving the page (links in the panel, closing the tab).
  const formDirty = useFormDirty(formRef, state.nonce ?? "initial", state.status === "saved");
  useUnsavedChanges((formDirty || sending) && !saving);
  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    // An interview status needs the date and time (email or not), as GrowthValley checks before saving.
    const needsInterview = (isDateStatus(selected) && selected !== initial.status && !live) || interviewEmail;
    if (needsInterview && (!extras.interviewDate?.trim() || !extras.interviewTime?.trim())) {
      e.preventDefault();
      setChecked({
        nonce: state.nonce,
        errors: {
          ...(!extras.interviewDate?.trim() ? { "extra.interviewDate": "Choose the interview date." } : {}),
          ...(!extras.interviewTime?.trim() ? { "extra.interviewTime": "Choose the interview time." } : {}),
        },
      });
      toast.error(`Choose the interview date and time for “${label}” first.`);
      document.querySelector('[data-testid="interview-quick"], #f-extra-interviewDate')?.scrollIntoView({ behavior: "smooth", block: "center" });
      return;
    }
    // Nothing to confirm without an email, or with one HR wrote / already confirmed.
    if (!sending || edited || confirmed.current) {
      confirmed.current = false;
      return;
    }
    e.preventDefault();
    const ok = await confirmDialog(
      `Send the default “${label}” email to ${email}? You haven't edited it — press Cancel to review or change it first.`,
      { title: "Please confirm", confirmLabel: "Send" }
    );
    if (ok) {
      confirmed.current = true;
      formRef.current?.requestSubmit();
    }
  };

  const team = { interviewers, setInterviewers, duration, setDuration, notify: notifyTeam, setNotify: setNotifyTeam };

  return (
    // The form's boxes and the Notes log share one column (the form is display: contents), so the
    // notes sit between the status and the email while staying outside the form (a save, which
    // re-keys the form, never clears a note being typed).
    <div className="flex flex-col gap-6">
      {notes && <div className="order-2 min-w-0">{notes}</div>}
      {/* key remounts the inputs so defaultValues refresh after each result */}
      <form ref={formRef} action={action} onSubmit={onSubmit} key={state.nonce ?? "initial"} className="contents" noValidate>
        {/* the interview team goes with every save of an interview status */}
        {isInterviewStatus(selected) && <InterviewTeamFields interviewers={interviewers} duration={duration} notify={notifyTeam} />}

        <div className="order-1 min-w-0">
        <FormSection title="Hiring status" description="The status and note are only visible here. Use the email below to tell the applicant; one Save button at the end saves everything.">
          {/* Controlled: the picked status lives in `selected` (it also drives the email below). */}
          {/* One Save button (QA: "Save status only" beside "Save status and note" confused HR). */}
          <div className="min-w-0 sm:col-span-2 sm:max-w-md">
            <FormSelect label="Status" name="status" required value={selected} error={errors.status} options={statusOptions} onChange={onStatus} />
          </div>
          {isDateStatus(selected) && !(canEmail && sending) && (
            <InterviewQuickFields
              extras={extras}
              errors={errors}
              required={selected !== initial.status && !live}
              onExtra={(k, v) => {
                setExtras((x) => ({ ...x, [k]: v }));
                setChecked((c) => (c.errors[`extra.${k}`] ? { ...c, errors: { ...c.errors, [`extra.${k}`]: "" } } : c));
              }}
            />
          )}
          <FormTextarea label="Internal note (optional)" name="note" full rows={4} defaultValue={!state.values && prefill && !values.note?.trim() ? prefill.notes : values.note} error={errors.note} maxLength={2000} hint="Interview feedback, next steps … up to 2000 characters." />
        </FormSection>
        </div>

        {/* Email to the applicant about the status */}
        <section className="order-3 rounded-2xl border border-uk-line bg-uk-card p-6">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              {/* The icon sits outside the heading: inside .font-heading, .text-uk-blue becomes gradient text (transparent icons). */}
              <div className="flex items-center gap-2">
                <Mail className="h-5 w-5 shrink-0 text-uk-blue" aria-hidden />
                <h2 className="font-heading text-lg font-semibold text-uk-heading">Email the applicant</h2>
              </div>
              <p className="mt-1 text-sm text-uk-muted">
                {!canEmail
                  ? "Email is not set up yet, so status emails can't be sent. Add your own mail server in Settings, or HR or an admin can add the company email in Settings → Connected services."
                  : emailable
                    ? <>Tell {name} about the “{label}” status. The email goes to <span className="font-medium text-uk-body">{email}</span> from Ukvalley HR Team; replies go to the HR email in Settings.</>
                    : <>No email is sent for the “{label}” status. Applicant emails are sent only for: {EMAIL_STATUSES.map((s) => applicationStatusLabel[s]).join(", ")}.</>}
              </p>
            </div>
            {canEmail && emailable && (
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-uk-line px-3 py-2 text-sm font-medium text-uk-heading">
                <input type="checkbox" checked={send} onChange={(e) => setSend(e.target.checked)} className="h-4 w-4 accent-uk-blue" />
                Send email when I save
              </label>
            )}
          </div>

          {canEmail && sending && (
            <StatusEmailComposer
              status={selected}
              applicant={applicant}
              brand={brand}
              value={draft}
              extras={extras}
              edited={edited}
              errors={errors}
              onChange={setDraft}
              onExtra={(k, v) => setExtras((x) => ({ ...x, [k]: v }))}
              onReset={() => emailable && setDraft(template(selected))}
              team={team}
            />
          )}
        </section>

        <div className="order-4 flex flex-wrap items-center justify-end gap-3">
          {selected !== initial.status && !saving && (
            <span className="text-sm text-uk-muted">
              Status will change to <span className="font-semibold text-uk-heading">{label}</span>{sending ? " and the email is sent" : ""}.
            </span>
          )}
          <button
            type="submit"
            disabled={saving}
            className="btn-sheen inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-5 text-sm font-semibold text-uk-white shadow-glow-blue-sm transition-colors hover:bg-uk-blue-bright disabled:opacity-60"
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : sending ? <Send className="h-4 w-4" /> : <Save className="h-4 w-4" />}
            {saving ? (sending ? "Saving and sending…" : "Saving…") : sending ? "Save and send email" : "Save"}
          </button>
        </div>
      </form>
    </div>
  );
}

/** Delete application (its own card, at the end of the page as in GrowthValley). */
export function DeleteApplication({ id, name }: { id: string; name: string }) {
  const [deleting, startDelete] = useTransition();
  const [deleteError, setDeleteError] = useState<string>();
  return (
    <section className="rounded-2xl border border-uk-line bg-uk-card p-6">
      <h2 className="font-heading text-lg font-semibold text-uk-heading">Delete application</h2>
      <p className="mt-1 text-sm text-uk-muted">Permanently removes this application and its resume. This can&apos;t be undone.</p>
      <button
        type="button"
        disabled={deleting}
        onClick={async () => {
          if (await confirmDialog(`Delete the application from “${name}”? This can't be undone.`)) {
            startDelete(async () => {
              const r = await deleteApplicationAction(id);
              // On success the action redirects; a result only comes back on failure.
              if (r && !r.ok) {
                setDeleteError(r.message);
                toast.error(r.message ?? "Could not delete.");
              }
            });
          }
        }}
        className="mt-4 inline-flex h-10 items-center gap-2 rounded-lg border border-destructive/40 px-4 text-sm font-medium text-destructive transition-colors hover:bg-destructive/10 disabled:opacity-60"
      >
        {deleting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
        Delete application
      </button>
      {deleteError && <p role="alert" className="mt-2 text-xs text-destructive">{deleteError}</p>}
    </section>
  );
}
