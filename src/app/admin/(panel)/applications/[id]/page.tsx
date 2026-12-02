import Link from "@/components/site/intent-link";
import { notFound } from "next/navigation";
import { ArrowLeft, Ban, CircleCheck, Clock, ExternalLink, Hourglass, Mail, MailCheck, MailX, Phone, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { getApplication, previousApplications, resumeExists } from "@/lib/applications-store";
import { requireAdmin } from "@/lib/admin-session";
import { hasMailer } from "@/lib/mailer";
import { emailBrand } from "@/lib/application-emails";
import { getSiteSettings } from "@/lib/settings";
import { formatPostedDate } from "@/lib/careers-shared";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { emailKindLabel, listApplicationEmails, type EmailKind } from "@/lib/email-logs-store";
import { currentInterview } from "@/lib/interview-calendar";
import { durationOf, interviewersOf } from "@/lib/interview-team";
import type { JourneyStep } from "@/lib/hiring-journey";
import { applicationJourney } from "@/lib/applications-ai";
import { inr } from "@/lib/salary-fit";
import { ApplicationStatusBadge, formatApplicationDate } from "../application-ui";
import { ApplicationForm, DeleteApplication } from "../application-form";
import { canUseArea } from "@/lib/admin-access";
import { AiInterviewCard } from "../../ai-interviews/application-card";
import { NextRoundPanel } from "../../ai-interviews/next-round-panel";
import { prefillFor } from "@/lib/ai-interview/next-round";
import { Round2BookingCard } from "../../bookings/application-card";
import { ChatButton, ChatPanel } from "../../email-logs/chat-panel";
import { ManualEmailButton, ManualEmailDialog } from "../../email-logs/manual-email";
import { ApplicantNav } from "./applicant-nav";
import { ResumeRow, ResumeViewer } from "./resume-panel";
import { NotesLog } from "./notes-log";
import { ActivityTimeline, type ActivityEvent } from "./activity";
import { RepeatApplicant } from "./repeat-applicant";
import { reachedStatuses } from "@/lib/hiring-rules";

export const metadata = { title: "Job application" };
export const dynamic = "force-dynamic";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 border-b border-uk-line py-3 last:border-0 sm:grid-cols-[12rem_1fr] sm:gap-4">
      <dt className="text-sm font-medium text-uk-muted">{label}</dt>
      <dd className="min-w-0 break-words text-sm text-uk-heading">{children}</dd>
    </div>
  );
}

const Muted = ({ children }: { children: React.ReactNode }) => <span className="text-uk-muted">{children}</span>;

function EmailStatus({ label, sent }: { label: string; sent?: boolean }) {
  // undefined = still sending (or the server restarted before it finished)
  return (
    <span className="inline-flex items-center gap-1.5">
      {sent ? <MailCheck className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /> : <MailX className="h-4 w-4 text-uk-muted" />}
      {label}: {sent ? "sent" : sent === false ? "not sent" : "pending"}
    </span>
  );
}

const STEP_TONE: Record<JourneyStep["state"], string> = {
  done: "border-emerald-500/40 bg-emerald-500/10 text-emerald-800 dark:text-emerald-200",
  current: "border-uk-blue/40 bg-uk-blue/10 text-uk-blue",
  waiting: "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-200",
  problem: "border-red-500/40 bg-red-500/10 text-red-700 dark:text-red-300",
  skipped: "border-uk-line bg-uk-surface-2 text-uk-muted",
  todo: "border-dashed border-uk-line bg-uk-card text-uk-muted",
};
const STEP_ICON: Record<JourneyStep["state"], typeof CircleCheck | null> = {
  done: CircleCheck, current: Clock, waiting: Hourglass, problem: TriangleAlert, skipped: Ban, todo: null,
};
/** For screen readers, after each step. */
const STATE_WORDS: Record<JourneyStep["state"], string> = { done: "done", current: "in progress", waiting: "waiting", problem: "needs attention", skipped: "cancelled", todo: "not yet" };

/**
 * Applied → AI interview → Shortlisted → Round 2 → Result (as GrowthValley's JourneyStrip):
 * the AI step opens the AI interview, the Round 2 step jumps to the booking card.
 */
function JourneyStrip({ steps, canAi }: { steps: JourneyStep[]; canAi: boolean }) {
  return (
    <section aria-label="Hiring journey" data-testid="journey" className="rounded-2xl border border-uk-line bg-uk-card p-4">
      <ol className="grid gap-2 sm:grid-cols-5">
        {steps.map((s, i) => {
          const Icon = STEP_ICON[s.state];
          const to = s.key === "ai" && s.interviewId && canAi ? `/admin/ai-interviews/${s.interviewId}` : s.key === "round2" && s.bookingId ? "#round2-booking" : null;
          const body = (
            <>
              <p className="flex items-center gap-1.5 text-[0.7rem] font-semibold uppercase tracking-wide opacity-80">
                {Icon ? <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden /> : <span aria-hidden className="inline-block h-3 w-3 shrink-0 rounded-full border border-current" />}
                <span>{i + 1}. {s.label}</span>
              </p>
              <p className="mt-0.5 break-words text-sm font-medium">{s.text || "—"}</p>
              <span className="sr-only">({STATE_WORDS[s.state]})</span>
            </>
          );
          return (
            <li key={s.key} className={`min-w-0 rounded-xl border px-3 py-2 ${STEP_TONE[s.state]}`}>
              {to ? (
                to.startsWith("#") ? <a href={to} className="block hover:underline">{body}</a> : <Link href={to} className="block hover:underline">{body}</Link>
              ) : (
                body
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

const VIA: Record<string, string> = { bulk: "bulk change", booking: "Round 2 booking", ai: "AI interview", system: "automatic" };
/** Email names in the Activity timeline (as GrowthValley's ApplicationActivity EMAIL_LABEL). */
const ACTIVITY_EMAIL: Record<EmailKind, string> = {
  "application-hr": "HR told about the application", "application-thanks": "Thank-you email", status: "Status email", manual: "Email", chat: "Chat message",
  "interviewer-invite": "Calendar invite to interviewer", reminder: "Interview reminder", ai_invite: "AI interview invitation", ai_reminder: "AI interview reminder",
  ai_update: "AI interview update", ai_hr_notice: "AI interview notice to HR", ai_completed: "AI interview received", ai_decision: "AI interview decision",
  ai_digest: "AI daily digest", "booking-invite": "Round 2 booking link", "booking-reminder": "Round 2 booking reminder", "booking-update": "Round 2 booking update",
};
const statusName = (s: string) => (isApplicationStatus(s) ? applicationStatusLabel[s] : s || "—");

export default async function ApplicationPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ aiPrefill?: string }> }) {
  const { id } = await params;
  const { aiPrefill } = await searchParams;
  const me = await requireAdmin("applications");
  // Email works through the signed-in user's own SMTP, or else the HR SMTP.
  const [app, settings, canEmail] = await Promise.all([getApplication(id), getSiteSettings(), hasMailer(me.id)]);
  if (!app) notFound();

  const canAi = canUseArea(me.role, me.access, "ai-interviews");
  // The journey is worked out exactly as the lists' "Stage" column (applications-ai.ts).
  const [available, previous, emails, steps] = await Promise.all([
    resumeExists(app),
    previousApplications(app),
    listApplicationEmails(app.id),
    applicationJourney(app, canAi),
  ]);
  const iv = currentInterview(app);
  // "Next round and schedule" from an AI interview (?aiPrefill=<interview id>): the form below is filled in from its report.
  const prefill = canAi && aiPrefill ? await prefillFor(app.id, aiPrefill).catch(() => null) : null;

  const pdf = (app.resume?.contentType ?? "application/pdf") === "application/pdf";
  const failedStatusEmails = emails.filter((e) => e.kind === "status" && e.result === "failed");
  // Same email, another phone number in another application (QA: no warning before).
  const otherPhones = [...new Set(previous.map((p) => p.otherPhone).filter((x): x is string => !!x))];

  // One timeline of everything that happened (newest first).
  const events: ActivityEvent[] = [
    { at: app.createdAt.toISOString(), icon: "applied" as const, title: `Applied for ${app.position}`, detail: app.source ? `Heard from: ${app.source}` : "" },
    ...(app.statusHistory ?? []).map((s): ActivityEvent => ({
      at: new Date(s.at).toISOString(), icon: "status", title: `${statusName(s.from)} → ${statusName(s.to)}`, detail: [s.by, VIA[s.via]].filter(Boolean).join(" · "),
    })),
    ...(app.statusEmails ?? [])
      .filter((e) => e.details?.interviewDate)
      .map((e, i): ActivityEvent => ({
        at: new Date(e.sentAt).toISOString(), icon: "interview", title: i === 0 ? "Interview scheduled" : "Interview changed",
        detail: [`for ${formatPostedDate(e.details!.interviewDate)}${e.details!.interviewTime ? ` ${e.details!.interviewTime}` : ""}`, e.details!.interviewMode, e.details!.rescheduleReason, e.sentBy].filter(Boolean).join(" · "),
      })),
    ...(app.interviewCancellations?.length ? app.interviewCancellations : app.interviewCancelled ? [app.interviewCancelled] : []).map((c): ActivityEvent => ({
      at: new Date(c.at).toISOString(), icon: "cancel", title: "Interview cancelled", detail: [c.reason, c.by].filter(Boolean).join(" · "),
    })),
    ...emails.map((e): ActivityEvent => ({
      at: new Date(e.at).toISOString(), icon: e.result === "failed" ? "mail-failed" : "mail",
      title: `${ACTIVITY_EMAIL[e.kind] ?? emailKindLabel[e.kind] ?? "Email"}${e.result === "failed" ? " (failed)" : ""}`, detail: [e.subject, e.to].filter(Boolean).join(" · "),
    })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <PageHeader
        title={app.name}
        crumbs={[
          { label: "Job applications", href: "/admin/applications" },
          { label: app.position, href: `/admin/applications/applicants?${new URLSearchParams({ role: app.position })}` },
          // The name is the heading (QA: it showed three times at the top).
          { label: "Application" },
        ]}
        description={`Applied for ${app.position} · ${formatApplicationDate(app.createdAt)}`}
        action={
          <div className="flex flex-wrap items-center gap-2">
            <ApplicationStatusBadge status={app.status} />
            {/* The conversation with the applicant (every email both ways), and any other email */}
            <ChatButton email={app.email} name={app.name} label="Conversation" />
            {canEmail && <ManualEmailButton label="Write email" prefill={{ to: app.email, name: app.name, position: app.position, status: app.status, applicationId: app.id }} />}
          </div>
        }
      />
      <ManualEmailDialog />
      <ChatPanel />
      <ApplicantNav id={app.id} />

      <div className="space-y-6">
        <JourneyStrip steps={steps} canAi={canAi} />

        {prefill && <NextRoundPanel canEmail={canEmail} prefill={{ ...prefill, statusLabel: applicationStatusLabel[prefill.status] }} />}

        {previous.length > 0 && (
          <RepeatApplicant
            id={app.id}
            phone={app.phone}
            others={previous.map((p) => ({
              id: p.id, position: p.position, status: p.status, when: formatApplicationDate(p.createdAt), later: p.later, sameEmail: p.sameEmail,
              ...(p.otherPhone ? { otherPhone: p.otherPhone } : {}), ...(p.duplicateOf ? { duplicateOf: p.duplicateOf } : {}),
            }))}
          />
        )}

        <section className="rounded-2xl border border-uk-line bg-uk-card p-6">
          <h2 className="font-heading text-lg font-semibold text-uk-heading">Application</h2>
          <dl className="mt-3">
            {app.duplicateOf && (
              <Row label="Duplicate">
                Closed as a duplicate of{" "}
                <Link href={`/admin/applications/${app.duplicateOf}`} className="font-medium text-uk-blue hover:underline">the same person&apos;s other application</Link>.
              </Row>
            )}
            <Row label="Email address">
              <a href={`mailto:${app.email}`} className="inline-flex items-center gap-1.5 text-uk-blue hover:underline">
                <Mail className="h-3.5 w-3.5" /> {app.email}
              </a>
            </Row>
            <Row label="Phone number">
              {app.phone ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <a href={`tel:${app.phone.replace(/\s+/g, "")}`} className="inline-flex items-center gap-1.5 text-uk-blue hover:underline">
                    <Phone className="h-3.5 w-3.5" /> {app.phone}
                  </a>
                  {otherPhones.length > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300" title={`Other number(s): ${otherPhones.join(", ")}`}>
                      <TriangleAlert className="h-3 w-3" aria-hidden /> Phone differs from earlier application(s)
                    </span>
                  )}
                </span>
              ) : (
                <Muted>—</Muted>
              )}
            </Row>
            <Row label="Current location">{app.location || <Muted>—</Muted>}</Row>
            <Row label="Position applied for">
              {app.position}
              {!app.careerSlug && <span className="ml-2 text-xs text-uk-muted">(typed by the applicant — not an open role)</span>}
            </Row>
            <Row label="Years of experience">{app.experience || <Muted>—</Muted>}</Row>
            <Row label="Expected joining date">
              {app.joiningDate ? formatPostedDate(app.joiningDate) : <Muted>Not given</Muted>}
            </Row>
            <Row label="How they heard about us">
              {app.source || <Muted>Not asked (applied before this question was added)</Muted>}
            </Row>
            <Row label="Portfolio / LinkedIn">
              {app.portfolio ? (
                <a href={app.portfolio} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1.5 break-all text-uk-blue hover:underline">
                  {app.portfolio} <ExternalLink className="h-3.5 w-3.5 shrink-0" />
                </a>
              ) : (
                <Muted>—</Muted>
              )}
            </Row>
            {app.currentCompany && <Row label="Current company">{app.currentCompany}</Row>}
            {app.noticePeriod && <Row label="Notice period">{app.noticePeriod}</Row>}
            {app.currentSalary && <Row label="Current salary">{app.currentSalary}</Row>}
            {app.expectedSalary && (
              <Row label="Expected salary">
                {app.expectedSalary}
                {app.salaryFit && (
                  <span
                    data-testid="salary-fit"
                    className={`ml-2 inline-block rounded-full px-2 py-0.5 text-xs font-semibold ${app.salaryFit === "within" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-amber-500/15 text-amber-800 dark:text-amber-300"}`}
                  >
                    {app.salaryFit === "within" ? "Within budget" : `Above budget: accepted up to ${inr(app.salaryCapAccepted ?? 0)} per ${app.expectedSalaryPeriod === "month" ? "month" : "year"}`}
                  </span>
                )}
              </Row>
            )}
            {app.experienceSummary && <Row label="Their experience"><p className="whitespace-pre-wrap">{app.experienceSummary}</p></Row>}
            {app.expectations && <Row label="Their expectations"><p className="whitespace-pre-wrap">{app.expectations}</p></Row>}
            {app.skills && <Row label="Key skills">{app.skills}</Row>}
            {app.education && <Row label="Education">{app.education}</Row>}
            <Row label="Resume">
              <ResumeRow id={app.id} name={app.resume?.name ?? ""} size={app.resume?.size ?? 0} available={available} pdf={pdf} deleted={!app.resume?.fileId && app.resume?.deletedAt ? { at: new Date(app.resume.deletedAt).toISOString(), reason: app.resume.deleteReason } : null} />
            </Row>
            <Row label="Cover letter">
              {/* whitespace-pre-wrap keeps the applicant's line breaks; React escapes the text */}
              {app.coverLetter ? <p className="whitespace-pre-wrap">{app.coverLetter}</p> : <Muted>—</Muted>}
            </Row>
            <Row label="Emails">
              <span className="flex flex-wrap gap-x-5 gap-y-1 text-uk-body">
                <EmailStatus label="To HR" sent={app.emails?.hr} />
                <EmailStatus label="Thank-you to applicant" sent={app.emails?.applicant} />
              </span>
            </Row>
            <Row label="Status emails sent">
              {app.statusEmails?.length || failedStatusEmails.length ? (
                <ul className="space-y-2">
                  {[
                    ...(app.statusEmails ?? []).map((m) => ({ at: new Date(m.sentAt), ok: true as const, m })),
                    ...failedStatusEmails.map((f) => ({ at: new Date(f.at), ok: false as const, f })),
                  ]
                    .sort((a, b) => b.at.getTime() - a.at.getTime())
                    .map((x, i) =>
                      x.ok ? (
                        <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          {x.m.emailed === false ? <MailX className="h-4 w-4 shrink-0 text-uk-muted" /> : <MailCheck className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />}
                          <ApplicationStatusBadge status={x.m.status} />
                          <span className="font-medium">{x.m.subject}</span>
                          <span className="text-xs text-uk-muted">
                            {formatApplicationDate(x.at)} ·{" "}
                            {x.m.emailed === false ? `saved without emailing the applicant, by ${x.m.sentBy}` : `${x.m.edited ? "edited by" : "default, sent by"} ${x.m.sentBy}`}
                          </span>
                        </li>
                      ) : (
                        <li key={i} className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <MailX className="h-4 w-4 shrink-0 text-destructive" />
                          <ApplicationStatusBadge status={x.f.status} />
                          <span className="font-medium">{x.f.subject}</span>
                          <span className="text-xs text-uk-muted">
                            {formatApplicationDate(x.at)} · not sent ({x.f.error || "failed"}), by {x.f.sentBy || "Automatic"}
                          </span>
                        </li>
                      )
                    )}
                </ul>
              ) : (
                <Muted>None yet — change the status below to email the applicant.</Muted>
              )}
            </Row>
          </dl>
        </section>

        {/* The AI interview for this applicant (only for users with the AI interviews section). */}
        {canAi && <AiInterviewCard applicationId={app.id} applicationStatus={app.status} />}

        {app.resume?.name && available && <ResumeViewer id={app.id} name={app.resume.name} pdf={pdf} />}

        <ApplicationForm
          id={app.id}
          name={app.name}
          email={app.email}
          position={app.position}
          appliedOn={app.createdAt.toISOString()}
          brand={emailBrand(settings)}
          canEmail={canEmail}
          initial={{ status: app.status, note: app.note }}
          reached={reachedStatuses(app)}
          prefill={prefill ? { status: prefill.status, round: prefill.round, agenda: prefill.agenda, notes: prefill.notes } : undefined}
          interview={iv ? { details: iv.details, interviewers: interviewersOf(iv.details), duration: durationOf(iv.details), live: !iv.cancelled } : null}
          notes={
            <NotesLog
              id={app.id}
              initial={(app.noteLog ?? []).map((n) => ({ ...n, at: new Date(n.at).toISOString() }))}
              me={me.id}
              fullAdmin={me.role === "admin" && !me.access}
              oldNote={app.note}
            />
          }
        />

        {/* Round 2: the candidate's self-booking of the next interview (link, booked time, meeting link). */}
        <Round2BookingCard applicationId={app.id} />

        <ActivityTimeline events={events} since={!app.statusHistory?.length && app.status !== "new"} />

        <DeleteApplication id={app.id} name={app.name} />

        <Link
          href="/admin/applications/applicants"
          className="inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
        >
          <ArrowLeft className="h-4 w-4" /> Back to applicants
        </Link>
      </div>
    </>
  );
}
