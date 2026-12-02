import { notFound } from "next/navigation";
import Link from "@/components/site/intent-link";
import { AlertTriangle, ArrowLeft, ArrowRight, Download, FileText, HelpCircle, Loader2, RefreshCw, ShieldCheck, Trash2, Unlock, Video } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { getApplication } from "@/lib/applications-store";
import { listSegments } from "@/lib/ai-interview/recordings";
import { getAiSettings } from "@/lib/ai-interview/settings-store";
import { voiceProvider } from "@/lib/ai-interview/speech";
import { effectiveRecommendation, getInterview, listAudit, listForApplication, listNotifications, nextAwaitingDecision } from "@/lib/ai-interview/store";
import {
  cheatFlagLabel, companyZone, criteriaRowsOf, experienceTypeLabel, formatInZone, languageNameOf, languageOf, recommendationLabel, sectionNameOf,
} from "@/lib/ai-interview/types";
import { notificationKindLabel, isNotificationKind } from "@/lib/ai-interview/templates";
import { InterviewControls, ToolButton } from "../interview-controls";
import { ExperienceBadge, Panel, RecommendationBadge, Score, StatusBadge, fmt } from "../ui";
import { ReviewPanel } from "./review-panel";
import { PlayFromHere, RecordingVideo } from "./recording-player";
import { QuickActions } from "./quick-actions";
import { ShareCard } from "./share-card";
import { AskAi } from "./ask-ai";
import { DeleteNote } from "./delete-note";
import { listShares } from "@/lib/ai-interview/sharing";
import { isShareable } from "@/lib/ai-interview/sharing-view";
import { integrityOf, integrityText } from "@/lib/ai-interview/integrity";
import { aiResultOf, currentDecisionLabel, currentDecisionOf, isNoShow, linkOpenedAtOf, stuckAtText } from "@/lib/ai-interview/hr-view";
import { decisionBlocked } from "@/lib/ai-interview/decision";
import { AccommodationAnswer, AddTeamNote, ResendButton } from "./detail-extras";
import { RETRY_NOTE } from "@/lib/email-retry";
import { AutoRefresh } from "./auto-refresh";
import { fixedSetText, partStarts, preparedText, retryNote, seekFor } from "@/lib/ai-interview/hr-detail";
import { startsText } from "@/lib/ai-interview/starts";
import { ApplicationStatusBadge } from "../../applications/application-ui";
import { IntegrityBadge } from "../hr-dialogs";

export const metadata = { title: "AI interview" };
export const dynamic = "force-dynamic";

/** "✓ Working" / "✗ Not working" (GrowthValley's device-check row). */
const works = (v: boolean, yes = "Working", no = "Not working") => (
  <span className={v ? "text-emerald-700 dark:text-emerald-300" : "text-red-700 dark:text-red-400"}>{v ? "✓" : "✗"} {v ? yes : no}</span>
);

/** "11:04:12 am" in the company time zone (transcript times). */
const clock = (d: Date, tz: string) => new Date(d).toLocaleTimeString("en-IN", { timeZone: tz, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: true });

/** "HR question" next to one of HR's must-ask questions (GrowthValley's HrQuestionBadge). */
function HrQuestionBadge() {
  return <span className="ml-1 inline-block max-w-full truncate whitespace-nowrap rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-sky-800 dark:text-sky-300">HR question</span>;
}

/** "Fixed set" next to a question from the job's approved fixed question set (GrowthValley's FixedBadge). */
function FixedBadge() {
  return <span className="ml-1 inline-block max-w-full truncate whitespace-nowrap rounded-full bg-violet-500/15 px-2 py-0.5 text-[11px] font-semibold normal-case tracking-normal text-violet-700 dark:text-violet-300" data-testid="fixed-badge">Fixed set</span>;
}

// History entries in plain words (GrowthValley's HISTORY_LABELS); anything else is shown as written.
const AUDIT_LABELS: Record<string, string> = {
  created: "Interview created",
  scheduled: "Invitation sent",
  rescheduled: "New time: invitation sent",
  invitation_resent: "Invitation sent again",
  link_replaced: "New link sent (old one stopped)",
  link_viewed: "Link viewed by HR",
  link_extended: "Link kept open longer",
  deadline_changed: "Deadline changed",
  self_extended: "Candidate extended the deadline",
  reminder_sent: "Reminder sent",
  continue_reminder: "Continue reminder sent",
  continue_reminder_skipped: "Continue reminder not sent",
  started: "Interview started",
  resumed: "Interview opened again",
  completed: "Interview completed",
  cancelled: "Interview cancelled",
  cancel: "Interview cancelled",
  missed: "Missed (never started)",
  expired: "Expired",
  consent_withdrawn: "Candidate withdrew consent",
  accommodation_withdrawn: "Request for another way taken back",
  accommodation_unanswered: "Request for another way not answered in time",
  accommodation: "HR decision on the request",
  text_mode_allowed: "Text-only interview allowed",
  video_mode_set: "Set back to a video interview",
  device_released: "Unlocked for another browser",
  questions_generated: "Questions prepared by AI",
  questions_regenerating: "New questions requested",
  plan_failed: "Questions could not be prepared",
  evaluation_requested: "AI scoring requested",
  evaluated: "Scored by AI",
  evaluation_failed: "AI scoring failed",
  recommendation_overridden: "AI recommendation overridden",
  override_removed: "Override removed",
  comment: "Team note added",
  comment_deleted: "Team note deleted",
  automation: "Automation rule",
  retake: "Retake",
  resume_granted: "One more resume allowed",
  recording_deleted: "Recording deleted",
  recording_downloaded: "Recording downloaded",
  report_pdf_downloaded: "PDF report downloaded",
  exported_csv: "Exported (CSV)",
  exported_xlsx: "Exported (Excel)",
  shared: "Shared with a hiring manager",
  share_revoked: "Shared link revoked",
  shared_view: "Shared report viewed",
  message_sent: "Email from HR to the candidate",
  notification_resent: "Message sent again",
  notification_retried: "Message retried",
  ask_ai: "Asked AI about the candidate",
  round2_link_sent: "Round 2 booking link sent",
  "decision:cleared": "HR decision cleared",
};
const auditActionLabel = (action: string): string => {
  if (AUDIT_LABELS[action]) return AUDIT_LABELS[action];
  const [head, kind] = action.split(":");
  if (head === "decision" && kind) return `HR decision: ${(currentDecisionLabel as Record<string, string>)[kind] ?? kind.replace(/_/g, " ")}`;
  return action.replace(/[_:]/g, " ");
};

const glanceItem ="flex min-w-0 flex-col gap-0.5 rounded-xl border border-uk-line px-3 py-2 hover:border-uk-blue/50 hover:bg-uk-surface-2";
const glanceHead = "text-xs font-medium uppercase tracking-wide text-uk-muted";

/** One candidate's AI interview: profile, schedule, recording, transcript, evaluation, HR review, audit trail. */
export default async function InterviewDetail({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireAdmin("ai-interviews");
  const { id } = await params;
  const i = await getInterview(id);
  if (!i) notFound();
  const [segments, auditLog, notifications, attempts, application, aiSettings, nextUp] = await Promise.all([
    i.recording.deletedAt ? Promise.resolve([]) : listSegments(id),
    listAudit({ interviewId: id, limit: 200 }),
    listNotifications({ interviewId: id, pageSize: 50 }),
    listForApplication(i.applicationId),
    getApplication(i.applicationId).catch(() => null),
    getAiSettings().catch(() => null),
    // "Next candidate": the next interview in the Awaiting decision queue (inbox order).
    nextAwaitingDecision(id),
  ]);
  // The server's AI voice (Deepgram) is mixed into the recording; the browser's own voice is not.
  const serverVoice = i.mode === "video" && i.config.aiVoice !== false && voiceProvider(i.config.language, aiSettings?.settings) === "server";
  const r = i.evaluation.result;
  const answerOf = new Map(i.answers.map((a) => [a.questionId, a]));
  const scoreOf = new Map(r?.questions.map((q) => [q.questionId, q]) ?? []);
  const rec = effectiveRecommendation(i);
  // Main-question numbers (Q1, Q2…), for Ask AI's citations.
  const mainNumber = new Map<string, number>();
  for (const q of i.questions) if (!q.followUpOf) mainNumber.set(q.id, mainNumber.size + 1);
  // When each playable part started, for "Play from here" (GrowthValley's seekTo by the asked time).
  const parts = partStarts(segments, i.answers);
  // The difficulty the questions were written for (after the salary rule), else the settings'.
  const difficulty = i.plan?.difficulty ?? (i.experienceType === "fresher" ? i.config.fresher : i.config.experienced).difficulty;
  const fixedSet = fixedSetText(i.plan);
  // Which quick actions apply now (hr-tools.ts checks again).
  const open = ["scheduled", "accommodation", "interrupted", "in_progress"].includes(i.status);
  const can = {
    copyLink: open && !!i.tokenEnc,
    resend: !!i.schedule && ["scheduled", "interrupted", "accommodation"].includes(i.status),
    extend: !!i.schedule && (open || i.status === "missed" || i.status === "expired"),
    grantResume: i.resumes > 0 && ["interrupted", "in_progress", "scheduled"].includes(i.status),
    regenerate: i.answers.length === 0 && !["in_progress", "completed", "cancelled"].includes(i.status),
    autoSchedule: ["unscheduled", "missed", "expired"].includes(i.status),
  };

  // GrowthValley's extra rows and cards.
  const current = currentDecisionOf(i);
  const noShow = isNoShow(i);
  const integrity = integrityOf(i.flags);
  const aiResult = aiResultOf(i);
  const scoring = i.evaluation.state === "pending" || i.evaluation.state === "running";
  const answeredCount = i.answers.filter((a) => !a.skipped).length;
  // GrowthValley's "taken": completed, or ended with answers to score.
  const canScore = i.status === "completed" || (answeredCount > 0 && ["in_progress", "interrupted", "expired", "missed"].includes(i.status));
  const glanceShown = ["completed", "expired", "in_progress", "interrupted"].includes(i.status);
  const recordingBytes = segments.reduce((n, s) => n + s.bytes, 0);
  const tz = companyZone(i.config);
  const mcqCorrect = i.mcq ? i.mcq.questions.filter((m) => i.mcq?.answers?.[m.id] === m.correctIndex).length : 0;
  const invite = notifications.items.find((n) => n.kind === "invite" && n.channel === "email") ?? notifications.items.find((n) => n.kind === "invite");
  // linkOpenedAt when the interview page recorded it, else the earliest sign (consent, device check…).
  const opened = linkOpenedAtOf(i);
  const accommodationOpen = i.status === "accommodation" && !!i.accommodation && !i.accommodation.resolvedAt;

  return (
    <>
      <PageHeader
        title={i.candidate.name}
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews" }, { label: "Schedule", href: "/admin/ai-interviews/schedule" }, { label: i.candidate.name }]}
        description={`${i.position} · ${experienceTypeLabel[i.experienceType]} · attempt ${i.attempt} · created ${fmt(i.createdAt)} by ${i.createdBy || "system"}`}
        action={
          <span className="flex flex-wrap items-center gap-2">
            <StatusBadge status={i.status} withdrawn={!!i.withdrawnAt} retaken={!!i.retakenBy} />
            <RecommendationBadge rec={rec} overridden={!!i.hr.recommendationOverride} />
            {noShow && <span className="inline-flex rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300" title="Expired without the candidate ever starting it">No-show</span>}
            <ExperienceBadge type={i.experienceType} />
            {i.needsReview && <span className="inline-flex rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300" title="Marked by an automation rule: the AI score is below the review score. Never a rejection.">Needs review</span>}
            {i.endedBy === "time_limit" && <span className="inline-flex rounded-full bg-amber-500/15 px-2.5 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300">Ended by the time limit</span>}
            {/* A file download (route handler), not a page. */}
            <a href={`/admin/ai-interviews/${i.id}/report.pdf`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2"><Download className="h-3.5 w-3.5" /> Download report (PDF)</a>
          </span>
        }
      />

      {/* Work through the Awaiting decision queue without going back to the list. */}
      {nextUp && (
        <nav aria-label="Awaiting decision queue" data-testid="next-awaiting" className="mb-6 flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-uk-blue/30 bg-uk-surface-blue px-4 py-3 text-sm">
          <span className="text-uk-body">
            {nextUp.others} other candidate{nextUp.others === 1 ? "" : "s"} awaiting a decision.
          </span>
          <Link href="/admin/ai-interviews/inbox" className="font-medium text-uk-blue hover:underline">Awaiting decision list</Link>
          <Link href={`/admin/ai-interviews/${nextUp.id}`} className="ml-auto inline-flex items-center gap-1.5 rounded-lg bg-uk-blue px-3 py-1.5 font-semibold text-uk-white hover:bg-uk-blue-bright">
            Next: {nextUp.name}{nextUp.position && nextUp.position !== i.position ? ` (${nextUp.position})` : ""} <ArrowRight className="h-4 w-4" />
          </Link>
        </nav>
      )}

      {/* min-w-0: a wide table (scores, evidence) scrolls inside its panel instead of pushing the column past a phone's edge.
          Below xl the two columns dissolve (display: contents) into one list in GrowthValley's order (the order-N classes):
          the AI score, then Quick actions, then HR review, then "Things to check"; from xl it is the two-column layout. */}
      <div className="flex flex-col gap-6 xl:grid xl:grid-cols-[1fr_22rem]">
        <div className="contents xl:block xl:min-w-0 xl:space-y-6">
          {/* GrowthValley's AccommodationCard: first, so HR answers it before anything else. */}
          {i.accommodation?.requestedAt && (
            <section className="order-1 xl:order-none rounded-2xl border border-amber-500/40 bg-uk-card p-5 sm:p-6" data-testid="accommodation-card">
              <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
                <HelpCircle className="h-5 w-5 text-amber-600" /> Request for another way to take the interview
              </h2>
              <p className="mt-1 text-sm text-uk-muted">Sent {fmt(i.accommodation.requestedAt)}. Candidates who can&apos;t use a camera or microphone must not be rejected for it.</p>
              <blockquote className="mt-3 whitespace-pre-line rounded-lg border-l-4 border-amber-500/60 bg-uk-surface-2 px-4 py-3 text-sm text-uk-body">{i.accommodation.note || "(no note)"}</blockquote>
              {i.accommodation.resolvedAt ? (
                <p className="mt-3 text-sm text-uk-body">
                  <strong>{i.accommodation.decision === "text_allowed" || (!i.accommodation.decision && i.mode === "text") ? "Text-only interview allowed" : "Declined"}</strong>
                  {i.accommodation.decidedBy ? ` by ${i.accommodation.decidedBy}` : ""} on {fmt(i.accommodation.resolvedAt)}
                  {(i.accommodation.hrNote || (!i.accommodation.decision && i.accommodation.resolution)) && <span className="block text-uk-muted">{i.accommodation.hrNote || i.accommodation.resolution}</span>}
                </p>
              ) : accommodationOpen ? (
                <AccommodationAnswer id={i.id} />
              ) : null}
            </section>
          )}

          {/* At a glance (GrowthValley): what HR needs for a decision; each item jumps to its section. */}
          {glanceShown && (
            <nav aria-label="At a glance" data-testid="at-a-glance" className="order-2 xl:order-none grid gap-2 rounded-2xl border border-uk-line bg-uk-card p-3 sm:grid-cols-2 lg:grid-cols-4">
              <a href="#evaluation" className={glanceItem}>
                <span className={glanceHead}>AI score</span>
                {r && i.evaluation.state === "done" ? (
                  <span className="text-sm text-uk-body">
                    <strong className="font-heading text-lg text-uk-heading">{r.overall}</strong>/100 · {aiResult === "pass" ? "Above passing" : aiResult === "fail" ? "Below passing" : aiResult === "insufficient" ? "Too few answers" : "—"}
                    <span className="block text-xs text-uk-muted">AI suggests: {recommendationLabel[r.recommendation]}</span>
                  </span>
                ) : (
                  <span className="text-sm text-uk-muted">{scoring ? "Being scored…" : i.evaluation.state === "failed" ? "Scoring failed: see below" : i.status === "completed" ? "Not scored yet" : "After the interview"}</span>
                )}
              </a>
              <a href={i.flags.length ? "#things-to-check" : "#evaluation"} className={glanceItem}>
                <span className={glanceHead}>Things to check</span>
                <span className={`text-sm ${i.flags.length ? "font-semibold text-amber-700 dark:text-amber-300" : "text-uk-muted"}`}>{i.flags.length ? `${i.flags.length} warning${i.flags.length > 1 ? "s" : ""}: look before deciding` : i.status === "completed" ? "None recorded" : "—"}</span>
                {i.flags.length > 0 && <span className="mt-1 self-start"><IntegrityBadge integrity={integrity} showClean /></span>}
              </a>
              <a href="#recording" className={glanceItem}>
                <span className={glanceHead}>Recording</span>
                <span className="text-sm text-uk-muted">{segments.length ? `${segments.length} part${segments.length > 1 ? "s" : ""} to watch` : i.mode === "text" ? "Text-only interview: none" : i.recording.deletedAt ? "Deleted" : "None yet"}</span>
              </a>
              <a href="#decision" className={glanceItem}>
                <span className={glanceHead}>Your decision</span>
                <span className={`text-sm ${current ? "text-uk-body" : "font-semibold text-uk-blue"}`}>{current ? currentDecisionLabel[current.decision] : i.status === "completed" ? "Not decided: decide below" : "After the interview"}</span>
              </a>
            </nav>
          )}

          {/* 1. profile and 2-4. resume, position, experience */}
          <Panel title="Candidate" className="order-4 xl:order-none" action={application ? <Link href={`/admin/applications/${i.applicationId}`} className="text-sm text-uk-blue hover:underline">Open application, resume and emails</Link> : undefined}>
            {!application && <p className="mb-3 text-sm text-uk-muted">The application has been deleted.</p>}
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
              {[
                ["Email", i.candidate.email],
                ["Phone", `${i.candidate.phone}${i.candidate.whatsappOptIn ? " (WhatsApp OK)" : ""}`],
                ["Location", i.candidate.location],
                ["Time zone", i.candidate.timeZone],
                ["Applied for", i.position],
                ["Experience", `${i.candidate.experience} → ${experienceTypeLabel[i.experienceType]}`],
                ["Current company", i.candidate.currentCompany || "—"],
                ["Education", i.candidate.education || "—"],
                ["Skills", i.candidate.skills || "—"],
              ].map(([k, v]) => (
                <div key={k}><dt className="text-xs text-uk-muted">{k}</dt><dd className="break-words text-uk-body">{v}</dd></div>
              ))}
              {application && <div><dt className="text-xs text-uk-muted">Application status</dt><dd className="mt-0.5"><ApplicationStatusBadge status={application.status} /></dd></div>}
            </dl>
            <a href={`/admin/applications/${i.applicationId}/resume`} target="_blank" rel="noreferrer" className="mt-4 inline-flex items-center gap-2 text-sm text-uk-blue hover:underline">
              <FileText className="h-4 w-4" /> Resume (PDF)
            </a>
          </Panel>

          {/* 5-6. schedule and status */}
          <Panel title="Schedule" className="order-3 xl:order-none">
            <dl className="mb-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt className="text-xs text-uk-muted">Interview time</dt><dd className="text-uk-body">{i.schedule ? formatInZone(i.schedule.startsAt, companyZone(i.config)) : "Not scheduled"}</dd></div>
              <div><dt className="text-xs text-uk-muted">Candidate's time</dt><dd className="text-uk-body">{i.schedule ? formatInZone(i.schedule.startsAt, i.candidate.timeZone) : "—"}</dd></div>
              <div><dt className="text-xs text-uk-muted">Link open until</dt><dd className="text-uk-body">{fmt(i.schedule?.closesAt)}{i.selfExtendedAt && <span className="mt-1 block text-xs text-uk-muted">The candidate extended it themselves on {fmt(i.selfExtendedAt)}</span>}</dd></div>
              <div><dt className="text-xs text-uk-muted">Started</dt><dd className="text-uk-body" data-testid="iv-started">{i.startedAt ? `${fmt(i.startedAt)} · ${startsText(i)}` : "Not yet"}</dd></div>
              <div><dt className="text-xs text-uk-muted">Completed</dt><dd className="text-uk-body">{fmt(i.completedAt)}</dd></div>
              <div>
                <dt className="text-xs text-uk-muted">Calendar</dt>
                <dd className="text-uk-body">
                  {i.calendar.htmlLink ? <a href={i.calendar.htmlLink} target="_blank" rel="noreferrer" className="text-uk-blue hover:underline">Google Calendar event</a> : { none: "—", not_connected: "Calendar file in the email", created: "Created", cancelled: "Cancelled", failed: `Failed: ${i.calendar.error ?? ""}` }[i.calendar.status]}
                </dd>
              </div>
              <div><dt className="text-xs text-uk-muted">Mode</dt><dd className="text-uk-body">{i.mode === "video" ? "Video (recorded)" : "Written (accommodation)"}</dd></div>
              <div>
                <dt className="text-xs text-uk-muted">Consent</dt>
                <dd className="text-uk-body">
                  {i.consent ? `Accepted ${fmt(i.consent.at)} (notice version ${i.consent.version})` : i.withdrawnAt ? "—" : "Not yet"}
                  {i.withdrawnAt && <span className="block text-red-700 dark:text-red-400">Withdrawn {fmt(i.withdrawnAt)}{i.withdrawReason ? `: ${i.withdrawReason}` : ""}</span>}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-uk-muted">Device check</dt>
                <dd className="text-uk-body">
                  {i.deviceCheck ? (
                    <span className="flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Camera: {works(i.deviceCheck.camera)}</span>
                      <span>Microphone: {works(i.deviceCheck.microphone)}</span>
                      <span>Speech-to-text: {works(i.deviceCheck.speech, "Available", "Typing instead")}</span>
                      <span className="basis-full text-xs text-uk-muted">{fmt(i.deviceCheck.at)}{i.deviceCheck.browser ? ` · ${i.deviceCheck.browser}` : ""}{i.deviceCheck.error ? ` · ${i.deviceCheck.error}` : ""}</span>
                    </span>
                  ) : "Not yet"}
                </dd>
              </div>
              {stuckAtText(i) && (
                <div className="sm:col-span-3">
                  <dt className="text-xs text-uk-muted">Where the candidate stopped</dt>
                  <dd className="font-medium text-amber-800 dark:text-amber-300">
                    {stuckAtText(i)}
                    {i.portalStep?.at && <span className="block text-xs font-normal text-uk-muted">Last seen {fmt(i.portalStep.at)}</span>}
                  </dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-uk-muted">Interview type</dt>
                <dd className="text-uk-body">{experienceTypeLabel[i.experienceType]} questions{i.candidate.experience ? ` (applicant said: ${i.candidate.experience})` : ""}</dd>
              </div>
              <div>
                <dt className="text-xs text-uk-muted">Language</dt>
                <dd className="text-uk-body">{languageNameOf[languageOf(i.plan?.language || i.config.language)]}<span className="block text-xs text-uk-muted">Practice question {i.config.practiceEnabled ? "offered" : "off"}</span></dd>
              </div>
              {fixedSet && (
                <div>
                  <dt className="text-xs text-uk-muted">Questions</dt>
                  <dd className="text-uk-body">
                    <span data-testid="iv-fixed-set" className="inline-flex items-center gap-1.5"><ShieldCheck className="h-3.5 w-3.5 text-emerald-600" /> {fixedSet.main}</span>
                    {fixedSet.test && <span className="block text-xs text-uk-muted">{fixedSet.test}</span>}
                  </dd>
                </div>
              )}
              {i.endedBy === "time_limit" && (
                <div>
                  <dt className="text-xs text-uk-muted">Ended by</dt>
                  <dd className="font-medium text-amber-700 dark:text-amber-300">Time limit ended the interview<span className="block text-xs font-normal text-uk-muted">Answers given before the limit were saved and scored.</span></dd>
                </div>
              )}
              <div>
                <dt className="text-xs text-uk-muted">Invitation result</dt>
                <dd className={invite?.status === "failed" ? "text-red-700 dark:text-red-400" : "text-uk-body"}>
                  {invite ? `${invite.channel === "email" ? "Email" : "WhatsApp"} ${invite.status}${invite.error ? `: ${invite.error}` : ""} · ${fmt(invite.sentAt ?? invite.updatedAt)}` : i.status === "unscheduled" ? "Not sent (not scheduled)" : "—"}
                </dd>
              </div>
              <div><dt className="text-xs text-uk-muted">Link opened</dt><dd className="text-uk-body">{opened ? fmt(opened) : "Not yet"}</dd></div>
              <div>
                <dt className="text-xs text-uk-muted">Settings used</dt>
                <dd className="text-uk-body">
                  About {i.config.durationMinutes} minutes · {i.config.questionCount} questions · <span data-testid="iv-difficulty">{difficulty} difficulty</span>{i.config.mcqEnabled ? ` · ${i.config.mcqCount} multiple-choice questions` : ""} · passing score {i.config.passingScore}%
                  {i.plan?.difficultyReason && <span className="block text-xs text-uk-muted" data-testid="difficulty-reason">{i.plan.difficultyReason}</span>}
                  {i.config.hardTimeLimit && <span className="block text-xs text-uk-muted">Hard time limit: ends {i.config.durationMinutes + (i.config.graceMinutes || 0)} minutes after the first start</span>}
                  {i.configId && <span className="block font-mono text-[11px] text-uk-muted">{i.configId}</span>}
                </dd>
              </div>
              {(i.retakeOf || i.retakenBy) && (
                <div data-testid="retake-links">
                  <dt className="text-xs text-uk-muted">Retake</dt>
                  <dd className="text-uk-body">
                    {i.retakeOf && <Link href={`/admin/ai-interviews/${i.retakeOf}`} className="block text-uk-blue hover:underline">This is a retake: open the earlier interview</Link>}
                    {i.retakenBy && <Link href={`/admin/ai-interviews/${i.retakenBy}`} className="block text-uk-blue hover:underline">Retaken: open the new interview</Link>}
                  </dd>
                </div>
              )}
              {(i.automation || i.automationAt) && (
                <div data-testid="automation-row">
                  <dt className="text-xs text-uk-muted">Automation</dt>
                  <dd className="text-uk-body">
                    {i.automation
                      ? [i.automation.shortlisted && "Auto-shortlisted (HR decision Next round)", i.automation.review && "Marked for review", i.automation.priority && "HR notified as priority"].filter(Boolean).join(" · ") || "No rule applied"
                      : i.needsReview ? "Marked for review" : "Rules checked"}
                    <span className="block text-xs text-uk-muted">{fmt(i.automation?.at ?? i.automationAt)} · details in the History</span>
                  </dd>
                </div>
              )}
              {i.cancel && i.status === "cancelled" && !i.withdrawnAt && (
                <div>
                  <dt className="text-xs text-uk-muted">Cancelled</dt>
                  <dd className="text-uk-body">{fmt(i.cancel.at)} by {i.cancel.by}{i.cancel.reason ? `: ${i.cancel.reason}` : ""}<span className="block text-xs text-uk-muted">{i.cancel.notified ? "Candidate emailed" : "Candidate not emailed"}</span></dd>
                </div>
              )}
            </dl>
            <div className="flex flex-wrap gap-2">
              <InterviewControls
                id={i.id}
                status={i.status}
                startsAt={i.schedule?.startsAt.toISOString() ?? null}
                closesAt={i.schedule?.closesAt.toISOString() ?? null}
                name={i.candidate.name}
                whatsapp={i.config.channels.whatsapp && i.candidate.whatsappOptIn}
                timeZone={companyZone(i.config)}
                retakeable={["completed", "expired"].includes(i.status) && !i.withdrawnAt && !i.retakenBy}
              />
            </div>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {i.mode === "video" && i.status !== "completed" && <ToolButton id={i.id} tool="text_mode" label="Allow written interview" confirm="Let this candidate answer in writing, without camera, microphone or recording?" />}
              {i.mode === "text" && i.status !== "completed" && <ToolButton id={i.id} tool="video_mode" label="Back to video interview" />}
              {i.device && i.status !== "completed" && <ToolButton id={i.id} tool="release" label="Unlock for another browser" icon={<Unlock className="h-3.5 w-3.5" />} />}
            </div>
          </Panel>

          {/* 7-9. recording */}
          <section id="recording" className="order-5 xl:order-none min-w-0">
            <Panel
              title="Recording"
              action={segments.length > 0 ? <span className="text-sm text-uk-muted">{(recordingBytes / 1048576).toFixed(1)} MB{i.config.retentionDays ? ` · kept ${i.config.retentionDays} days` : ""}</span> : undefined}
            >
              {i.recording.deletedAt ? (
                <p className="text-sm text-uk-muted">{i.withdrawnAt ? "Deleted: the candidate withdrew their consent." : `Deleted ${fmt(i.recording.deletedAt)}${i.recording.deleteReason ? `: ${i.recording.deleteReason}` : ""}. The transcript and evaluation are kept.`}</p>
              ) : segments.length === 0 ? (
                i.mode === "text" ? (
                  <p className="text-sm text-uk-muted">Text-only interview: nothing was recorded.</p>
                ) : i.startedAt && !i.withdrawnAt ? (
                  <p className="text-sm font-medium text-amber-700 dark:text-amber-300">No recording was received, although this interview was taken with camera and microphone. Check the answers carefully and ask the candidate if needed.</p>
                ) : (
                  <p className="text-sm text-uk-muted">{i.withdrawnAt ? "Deleted: the candidate withdrew their consent." : "Recorded when the candidate takes the interview."}</p>
                )
              ) : (
                <div className="space-y-4">
                  {segments.map((s) => (
                    <div key={s.segment}>
                      <p className="mb-1.5 text-xs text-uk-muted">
                        Part {s.segment + 1} · Started {fmt(s.from)} · {(s.bytes / 1048576).toFixed(1)} MB
                        {s.missing.length > 0 && <span className="text-amber-700 dark:text-amber-400"> · {s.missing.length} piece{s.missing.length === 1 ? "" : "s"} missing (connection loss)</span>}
                      </p>
                      {/* Audio and video play from the same file; the player has its own volume and full-screen controls. */}
                      <RecordingVideo segment={s.segment} src={`/admin/ai-interviews/${i.id}/recording/${s.segment}`} />
                      <a href={`/admin/ai-interviews/${i.id}/recording/${s.segment}?download`} className="mt-1.5 inline-flex items-center gap-1 text-xs text-uk-blue hover:underline"><Download className="h-3.5 w-3.5" /> Download</a>
                    </div>
                  ))}
                  <p className="text-xs text-uk-muted">
                    {serverVoice
                      ? "The AI interviewer's voice is in the recording (except questions marked “AI voice played by the browser” under Warnings); every question is also in the transcript with its time."
                      : "The AI interviewer's voice isn't in the recording (browsers can't capture it); its questions are in the transcript below, with times."}
                  </p>
                  {i.recording.deleteAfter && <p className="text-xs text-uk-muted">Deleted automatically on {fmt(i.recording.deleteAfter)}.</p>}
                  <ToolButton id={i.id} tool="delete_recording" label="Delete recording" icon={<Trash2 className="h-3.5 w-3.5" />} confirm="Delete the recording? The video and audio of this interview are deleted for good. The transcript stays." />
                </div>
              )}
            </Panel>
          </section>

          {/* 10-12. transcript, questions and answers, question scores (GrowthValley's Transcript) */}
          <section id="transcript" className="order-13 xl:order-none min-w-0 scroll-mt-24">
            {i.answers.length === 0 ? (
              <Panel title="Questions">
                {i.questions.length > 0 ? (
                  <>
                    <p className="-mt-2 text-sm text-uk-muted" data-testid="prepared-text">{preparedText(i.plan)}</p>
                    <ol className="mt-4 list-decimal space-y-3 pl-5 text-sm">
                      {i.questions.filter((q) => !q.followUpOf).map((q) => (
                        <li key={q.id}>
                          <span className="text-uk-heading">{q.text}</span>
                          {q.fromHr && <HrQuestionBadge />}
                          <span className="block text-xs text-uk-muted">{sectionNameOf(q.section, i.config)}{q.intent ? ` · ${q.intent}` : ""}</span>
                        </li>
                      ))}
                    </ol>
                  </>
                ) : (
                  <p className="text-sm text-uk-muted">
                    {i.plan?.failedAt
                      ? `The questions could not be prepared yet (${i.plan.error ?? "unknown error"}). They are prepared again when the candidate opens the interview.`
                      : i.plan?.startedAt
                        ? "The AI is preparing the questions…"
                        : "The questions are prepared by AI when the candidate starts the interview."}
                  </p>
                )}
              </Panel>
            ) : (
              <Panel
                title="Transcript"
                action={<span className="text-sm text-uk-muted">{answeredCount} of {i.questions.length} answered · {i.questions.filter((q) => q.followUpOf).length} follow-up questions</span>}
              >
                {i.greeting && <p className="mb-4 rounded-lg bg-uk-surface-2 px-4 py-3 text-sm italic text-uk-body">AI: {i.greeting}</p>}
                <ol className="space-y-5">
                  {i.questions.map((q) => {
                    const a = answerOf.get(q.id);
                    const s = scoreOf.get(q.id);
                    const jump = seekFor(q.askedAt, parts);
                    return (
                      <li key={q.id} id={mainNumber.has(q.id) ? `ai-q-${mainNumber.get(q.id)}` : undefined} className={`scroll-mt-24 transition-shadow ${q.followUpOf ? "ml-6 border-l-2 border-uk-line pl-4" : ""}`}>
                        <p className="text-xs font-semibold uppercase tracking-wide text-uk-muted">
                          {q.followUpOf ? "Follow-up" : `Question ${mainNumber.get(q.id)}`} · {sectionNameOf(q.section, i.config)}{q.askedAt ? ` · asked ${clock(q.askedAt, tz)}` : ""}
                          {!q.followUpOf && q.fromHr && <HrQuestionBadge />}
                          {!q.followUpOf && q.fixed && <FixedBadge />}
                          {jump && <PlayFromHere segment={jump.segment} seconds={jump.seconds} label={jump.label} />}
                        </p>
                        <p className="mt-1 font-medium text-uk-heading">{q.text}</p>
                        {!q.followUpOf && q.intent && <p className="text-xs text-uk-muted">Looks for: {q.intent}</p>}
                        {s && (
                          <p className="mt-1 text-xs text-uk-body">
                            <span className="font-semibold">AI score: {s.score}/10</span>
                            {s.comment && <span> · {s.comment}</span>}
                            {s.evidence && <span className="text-uk-muted"> Evidence: {s.evidence}</span>}
                          </p>
                        )}
                        {!a ? (
                          <p className="mt-2 text-sm italic text-uk-muted">Not answered yet</p>
                        ) : a.skipped ? (
                          <p className="mt-2 text-sm italic text-amber-700 dark:text-amber-300">Skipped by the candidate ({clock(a.endedAt, tz)})</p>
                        ) : (
                          <>
                            <p className="mt-2 whitespace-pre-wrap rounded-lg bg-uk-surface-2 px-4 py-3 text-sm text-uk-body">{a.text}</p>
                            <p className="mt-1 text-xs text-uk-muted">
                              <span>
                                Answered {clock(a.endedAt, tz)} · {Math.max(0, Math.round((new Date(a.endedAt).getTime() - new Date(a.startedAt).getTime()) / 1000))} s · {a.input === "typed" ? "typed" : a.input === "speech_edited" ? "spoken and typed" : "spoken"}
                                {typeof a.typedShare === "number" && a.spoken && (
                                  <span className={a.typedShare >= 50 ? "font-semibold text-amber-700 dark:text-amber-300" : ""}> · {a.typedShare === 0 ? "matches what was spoken" : `${a.typedShare}% not in what was spoken`}</span>
                                )}
                              </span>
                            </p>
                            {a.spoken && (a.typedShare ?? 0) >= 20 && (
                              <details className="mt-1 text-xs text-uk-body">
                                <summary className="cursor-pointer font-medium text-uk-heading">What the speech-to-text heard</summary>
                                <p className="mt-1 whitespace-pre-line rounded-lg border border-dashed border-uk-line px-3 py-2">{a.spoken}</p>
                              </details>
                            )}
                          </>
                        )}
                      </li>
                    );
                  })}
                </ol>
                <p className="mt-5 text-xs text-uk-muted">Spoken answers are turned into text by the candidate&apos;s browser and may contain small transcription mistakes; the candidate could correct them before submitting.</p>
              </Panel>
            )}
          </section>

          {/* GrowthValley's McqResult: every option, the right one and the candidate's choice. */}
          {i.mcq?.startedAt && (
            <Panel
              className="order-14 xl:order-none"
              title="Multiple-choice test"
              action={<span className="text-sm font-semibold text-uk-heading">{i.mcq.submittedAt ? `${mcqCorrect} of ${i.mcq.questions.length} correct${i.mcq.autoSubmitted ? " (time ran out)" : ""}` : "In progress"}</span>}
            >
              <ol className="space-y-4 text-sm">
                {i.mcq.questions.map((m, n) => {
                  const chosen = i.mcq?.answers?.[m.id];
                  return (
                    <li key={m.id}>
                      <p className="font-medium text-uk-heading">{n + 1}. {m.question}</p>
                      <ul className="mt-1 space-y-0.5">
                        {m.options.map((o, j) => (
                          <li key={j} className={j === m.correctIndex ? "text-emerald-700 dark:text-emerald-300" : chosen === j ? "text-red-700 dark:text-red-400" : "text-uk-muted"}>
                            {j === m.correctIndex ? "✓" : chosen === j ? "✗" : "·"} {o}{chosen === j && " (chosen)"}
                          </li>
                        ))}
                      </ul>
                      {i.mcq?.submittedAt && (chosen === null || chosen === undefined) && <p className="text-xs italic text-amber-700 dark:text-amber-300">Not answered</p>}
                    </li>
                  );
                })}
              </ol>
            </Panel>
          )}

          {/* 13-15. score, report, recommendation */}
          <section id="evaluation" className="order-6 xl:order-none min-w-0">
            <Panel
              title="AI score"
              action={canScore && !scoring ? <ToolButton id={i.id} tool="evaluate" label={r || i.evaluation.state === "failed" ? "Score again" : i.status === "completed" ? "Score with AI" : "Score the answers given"} icon={<RefreshCw className="h-3.5 w-3.5" />} confirm={i.status === "completed" || i.status === "expired" || i.status === "missed" ? undefined : "Close this unfinished interview and score the answers so far?"} /> : undefined}
            >
              {scoring && <AutoRefresh />}
              {i.evaluation.state === "failed" && (
                <p role="alert" className="mb-3 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-900 dark:text-amber-200">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    {r ? <><strong>Last re-score failed — showing the score from {fmt(i.evaluation.at)}.</strong> Re-scoring failed: {i.evaluation.error || "unknown error"}.</> : <>The answers could not be scored: {i.evaluation.error || "unknown error"}.</>}
                    {retryNote(i.evaluation)}
                  </span>
                </p>
              )}
              {scoring && <p role="status" className="flex items-center gap-2 text-sm text-uk-body"><Loader2 className="h-4 w-4 animate-spin" /> The AI is reading the answers and scoring them. This takes up to a minute.</p>}
              {!r ? (
                i.evaluation.state === "none" && (
                  <p className="text-sm text-uk-muted">
                    {canScore ? (i.status === "completed" ? "This interview has not been scored yet." : "The candidate did not finish, but answered some questions. You can score the answers given.") : "The AI scores the answers automatically when the candidate completes the interview."}
                  </p>
                )
              ) : (
                <div className="space-y-5 text-sm">
                  <div className="flex flex-wrap items-end gap-6">
                    <div>
                      <p className="text-xs text-uk-muted">Overall score</p>
                      <p className="font-heading text-5xl font-bold text-uk-heading">{r.overall}<span className="text-xl text-uk-muted">/100</span></p>
                      <p className="text-xs text-uk-muted">Passing score {r.passingScore}{typeof r.testScore === "number" ? ` · test ${r.testScore}%` : ""}</p>
                    </div>
                    <div>
                      <p className="text-xs text-uk-muted">AI recommendation</p>
                      <RecommendationBadge rec={r.recommendation} />
                      {r.aiRecommendation !== r.recommendation && <p className="mt-1 text-xs text-uk-muted">The AI said “{recommendationLabel[r.aiRecommendation]}”; adjusted to match the score.</p>}
                    </div>
                  </div>
                  <p className="text-uk-body">{r.summary}</p>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[520px]">
                      <thead className="text-left text-xs text-uk-muted"><tr><th className="py-2 font-medium">Criterion (weight)</th><th className="py-2 font-medium">Score</th><th className="py-2 font-medium">Evidence</th></tr></thead>
                      <tbody className="divide-y divide-uk-line">
                        {criteriaRowsOf(i.config).map(({ key: k, label, weight }) => (
                          <tr key={k} className="align-top">
                            <td className="py-2 pr-3 text-uk-body">{label} ({weight}%)</td>
                            <td className="py-2 pr-3"><Score value={r.criteria[k]?.score} /></td>
                            <td className="py-2 text-xs text-uk-muted">{r.criteria[k]?.evidence}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {Object.keys(r.sections).length > 0 && (
                    <div>
                      <p className="mb-2 text-xs font-medium uppercase tracking-wide text-uk-muted">By section (average question score)</p>
                      <ul className="grid gap-2 sm:grid-cols-2">
                        {Object.entries(r.sections).map(([k, v]) => (
                          <li key={k} className="flex items-center justify-between gap-2 rounded-lg bg-uk-surface-2 px-3 py-2"><span className="text-uk-body">{sectionNameOf(k, i.config)}</span><Score value={v} /></li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {[
                    ["Technical assessment", r.technicalAssessment],
                    ["Communication assessment", r.communicationAssessment],
                    ["Problem-solving assessment", r.problemSolvingAssessment],
                    ["Why this recommendation", r.recommendationReason],
                  ].map(([h, t]) => (
                    <div key={h}><p className="font-medium text-uk-heading">{h}</p><p className="mt-1 text-uk-body">{t}</p></div>
                  ))}
                  <div className="grid gap-4 sm:grid-cols-2">
                    {[
                      ["Strengths", r.strengths],
                      ["Weaknesses", r.weaknesses],
                      ["Skill gaps", r.skillGaps],
                      ["Recommended training", r.training],
                    ].map(([h, list]) => (
                      <div key={h as string}>
                        <p className="font-medium text-uk-heading">{h as string}</p>
                        <ul className="mt-1 list-disc space-y-1 pl-5 text-uk-body">{(list as string[]).map((x) => <li key={x}>{x}</li>)}</ul>
                      </div>
                    ))}
                  </div>
                  {r.caveats.length > 0 && (
                    <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-amber-900 dark:text-amber-200">
                      <p className="font-medium">Things to keep in mind</p>
                      <ul className="mt-1 list-disc pl-5">{r.caveats.map((c) => <li key={c}>{c}</li>)}</ul>
                    </div>
                  )}
                  <p className="text-xs text-uk-muted">Evaluated {fmt(i.evaluation.at)} by {i.evaluation.model}. The score is a recommendation only: it judges job-related answers, never appearance, voice or background.</p>
                  {(i.evaluation.history?.length ?? 0) > 0 && (
                    <details className="rounded-xl border border-uk-line p-3 text-sm" data-testid="evaluation-history">
                      <summary className="cursor-pointer font-medium text-uk-heading">Earlier evaluations ({i.evaluation.history!.length})</summary>
                      <ul className="mt-2 space-y-1 text-uk-body">
                        {[...i.evaluation.history!].reverse().map((h) => (
                          <li key={`${new Date(h.at).getTime()}-${h.overall}`} className="flex flex-wrap justify-between gap-2">
                            <span>{fmt(h.at)}{h.model ? ` · ${h.model}` : ""}</span>
                            <span className="tabular-nums">{h.overall}/100 · {recommendationLabel[h.recommendation] ?? h.recommendation}{" "}
                              <span className={h.overall === r.overall ? "text-uk-muted" : h.overall < r.overall ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>
                                ({r.overall - h.overall >= 0 ? "+" : ""}{r.overall - h.overall} now)
                              </span>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                </div>
              )}
            </Panel>
          </section>

          <Panel title="Share with a hiring manager" className="order-11 xl:order-none">
            <ShareCard id={i.id} shares={listShares(i)} shareable={isShareable(i)} hasRecording={segments.length > 0} />
          </Panel>

          <Panel title="Ask AI about this candidate" className="order-10 xl:order-none">
            <AskAi id={i.id} canAsk={i.answers.some((a) => !a.skipped && a.text.trim())} initial={[...(i.askLog ?? [])].reverse().map((a) => ({ ...a, at: new Date(a.at).toISOString() }))} />
          </Panel>

          <section id="things-to-check" className="order-9 xl:order-none min-w-0 scroll-mt-24">
            <Panel title={`Things to check (${i.flags.length})`} action={<IntegrityBadge integrity={integrity} showClean />}>
              <p className="-mt-2 text-sm text-uk-muted">
                Recorded during the interview for your review. They are not proof of anything and never reject a candidate by themselves.
                {integrity.level === "serious" && " With serious concerns the candidate is never shortlisted automatically, and Next round asks you to confirm you checked the warnings and the recording."}
              </p>
              {i.flags.length === 0 ? (
                <p className="mt-3 text-sm text-uk-muted">None noted.</p>
              ) : (
                <ul className="mt-3 divide-y divide-uk-line text-sm" title={integrityText(integrity)}>
                  {i.flags.map((f, n) => (
                    <li key={n} className="flex flex-wrap justify-between gap-2 py-2">
                      <span className="text-uk-body">{cheatFlagLabel[f.kind]}{f.durationSec ? ` for ${f.durationSec} s` : ""}{f.detail ? ` (${f.detail})` : ""}</span>
                      <span className="text-xs text-uk-muted">{clock(f.at, tz)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Panel>
          </section>

          <Panel title={`Emails and messages (${notifications.items.length})`} className="order-15 xl:order-none">
            <p className="-mt-2 mb-2 text-sm text-uk-muted">Everything sent about this interview. {RETRY_NOTE}</p>
            {notifications.items.length === 0 ? (
              <p className="text-sm text-uk-muted">None yet.</p>
            ) : (
              <ul className="divide-y divide-uk-line text-sm">
                {notifications.items.map((nt) => (
                  <li key={nt.id} className="flex flex-wrap justify-between gap-2 py-2">
                    <span className="text-uk-body">{nt.channel} · {isNotificationKind(nt.kind) ? notificationKindLabel[nt.kind] : nt.kind.replace("_", " ")}{nt.detail ? ` (${nt.detail})` : ""} → {nt.recipient}</span>
                    <span className="flex flex-wrap items-center gap-2">
                      <span className={nt.status === "failed" ? "text-red-700 dark:text-red-400" : "text-uk-muted"}>{nt.status}{nt.error ? `: ${nt.error}` : ""} · {fmt(nt.updatedAt)}</span>
                      {nt.channel !== "calendar" && isNotificationKind(nt.kind) && <ResendButton logId={nt.id} failed={nt.status === "failed"} />}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </div>

        <aside className="contents xl:block xl:min-w-0 xl:space-y-6">
          <Panel title="Quick actions" className="order-7 xl:order-none">
            <QuickActions id={i.id} candidateEmail={i.candidate.email} can={can} startsUsed={startsText(i)} />
            {(i.selfReschedules ?? 0) > 0 && <p className="mt-3 text-xs text-uk-muted">The candidate moved this interview themselves {i.selfReschedules} time{i.selfReschedules === 1 ? "" : "s"}.</p>}
          </Panel>

          {/* 16. HR review */}
          <section id="decision" className="order-8 xl:order-none min-w-0 scroll-mt-24">
          <Panel title="HR review">
            <ReviewPanel
              id={i.id}
              applicationId={i.applicationId}
              candidateName={i.candidate.name}
              current={i.hr.current ? { decision: i.hr.current.decision, note: i.hr.current.note ?? "", by: i.hr.current.by, at: new Date(i.hr.current.at).toISOString() } : null}
              blocked={decisionBlocked(i)}
              integrity={integrityOf(i.flags)}
              hasApplication={!!application}
              videoMode={i.mode === "video"}
              aiRecommendation={r?.recommendation ?? null}
              override={i.hr.recommendationOverride ?? null}
              overrideReason={i.hr.overrideReason ?? ""}
            />
            {i.hr.decisions.length > 0 && (
              <ul className="mt-6 space-y-3 border-t border-uk-line pt-4 text-sm">
                {[...i.hr.decisions]
                  .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                  .map((d, n) => (
                    <li key={n}><p className="text-uk-body">{(currentDecisionLabel as Record<string, string>)[d.kind] ?? d.kind.replace("_", " ")}{d.stage ? ` → ${d.stage}` : ""}{d.note ? `: ${d.note}` : ""}</p><p className="text-xs text-uk-muted">{d.by} · {fmt(d.at)}</p></li>
                  ))}
              </ul>
            )}
          </Panel>
          </section>

          {/* Team notes (GrowthValley): separate from the decision; only HR sees them. */}
          <Panel title={`Team notes (${i.hr.comments.length})`} className="order-12 xl:order-none">
            <p className="-mt-2 mb-3 text-sm text-uk-muted">For the hiring team only; the candidate never sees them. Not included in the PDF report.</p>
            {i.hr.comments.length > 0 && (
              <ul className="mb-4 space-y-3 text-sm">
                {[...i.hr.comments]
                  .sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime())
                  .map((c) => (
                    <li key={`${c.by}-${new Date(c.at).getTime()}`}><p className="whitespace-pre-wrap text-uk-body">{c.text}</p><p className="text-xs text-uk-muted">{c.by} · {fmt(c.at)}{c.by === me.email && <DeleteNote id={i.id} at={new Date(c.at).toISOString()} />}</p></li>
                  ))}
              </ul>
            )}
            <AddTeamNote id={i.id} />
          </Panel>

          {attempts.length > 1 && (
            <Panel title="All AI interviews for this applicant" className="order-16 xl:order-none">
              <ul className="space-y-2 text-sm">
                {attempts.map((a) => (
                  <li key={a.id} className="flex items-center justify-between gap-2">
                    <Link href={`/admin/ai-interviews/${a.id}`} className={a.id === i.id ? "font-semibold text-uk-heading" : "text-uk-blue hover:underline"}>Attempt {a.attempt}{a.retakeOf ? " (retake)" : ""}</Link>
                    <StatusBadge status={a.status} withdrawn={!!a.withdrawnAt} retaken={!!a.retakenBy} />
                  </li>
                ))}
              </ul>
            </Panel>
          )}

          <Panel title="History" className="order-17 xl:order-none">
            <ol className="max-h-[32rem] space-y-2 overflow-y-auto text-xs">
              {auditLog.map((a) => (
                <li key={a.id}>
                  <span className="font-medium text-uk-heading">{auditActionLabel(a.action)}</span>
                  <span className="text-uk-muted"> · {a.by} · {fmt(a.at)}</span>
                  {a.detail && <p className="text-uk-body">{a.detail}</p>}
                </li>
              ))}
            </ol>
          </Panel>

          <Link href="/admin/ai-interviews/schedule" className="order-18 xl:order-none inline-flex h-10 self-start items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading"><ArrowLeft className="h-4 w-4" /> All AI interviews</Link>

          <p className="order-19 xl:order-none flex items-center gap-1.5 text-xs text-uk-muted"><Video className="h-3.5 w-3.5" /> <ExperienceBadge type={i.experienceType} /> {i.questions.length} questions · model {i.planModel ?? "—"}</p>
        </aside>
      </div>
    </>
  );
}
