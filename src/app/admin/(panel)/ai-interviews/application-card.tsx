import Link from "@/components/site/intent-link";
import { Bot, Clock, Eye, FileText, Play } from "lucide-react";
import { effectiveRecommendation, listForApplication, listNotifications, type InterviewRecord } from "@/lib/ai-interview/store";
import { listJobs } from "@/lib/ai-interview/jobs";
import { listSegments } from "@/lib/ai-interview/recordings";
import { settingsForJob } from "@/lib/ai-interview/settings-store";
import { integrityOf } from "@/lib/ai-interview/integrity";
import { evaluationOutcomeLabel, outcomeOf } from "@/lib/ai-interview/scoring";
import { companyZone, experienceTypeLabel, formatInZone } from "@/lib/ai-interview/types";
import { isLinkOpened, linkOpenedAtOf } from "@/lib/ai-interview/hr-view";
import { CreateInterviewForm } from "./create-interview-form";
import { InterviewControls } from "./interview-controls";
import { DecisionBadge, IntegrityBadge } from "./hr-dialogs";
import { RecommendationBadge, Score, StatusBadge, fmt } from "./ui";

// On an application's page (GrowthValley's AiInterviewCard): the latest AI interview with its
// score, HR's decision, the invitation result, whether the link was opened, an accommodation
// request, links to the transcript and the recording, the HR actions, and "Send AI interview"
// (Days to complete) when none is open. Earlier interviews are folded away underneath.

const OPEN = ["unscheduled", "scheduled", "accommodation", "in_progress", "interrupted"];
const mmss = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

async function details(i: InterviewRecord) {
  const [notes, jobs, segments] = await Promise.all([
    listNotifications({ interviewId: i.id, pageSize: 50 }).catch(() => ({ items: [] as Awaited<ReturnType<typeof listNotifications>>["items"] })),
    listJobs(i.id).catch(() => []),
    i.recording.deletedAt || i.recording.chunks <= 0 ? Promise.resolve([]) : listSegments(i.id).catch(() => []),
  ]);
  const invite = notes.items.find((n) => n.kind === "invite" && n.channel === "email") ?? notes.items.find((n) => n.kind === "invite");
  const whatsapp = notes.items.find((n) => n.kind === "invite" && n.channel === "whatsapp");
  // An invitation still waiting (sent "a couple of minutes after applying").
  const due = jobs.find((j) => j.kind === "notify" && j.state === "pending" && j.payload.kind === "invite" && new Date(j.runAt).getTime() > Date.now());
  const durationMs = segments.reduce((t, s) => t + Math.max(0, new Date(s.to).getTime() - new Date(s.from).getTime()), 0);
  return { invite, whatsapp, dueAt: due?.runAt ?? null, durationMs, parts: segments.length };
}

/** On an application's page: its AI interviews, or a form to start one. */
export async function AiInterviewCard({ applicationId, applicationStatus }: { applicationId: string; applicationStatus?: string }) {
  const list = await listForApplication(applicationId).catch(() => [] as InterviewRecord[]);
  // The interview that counts: the newest that wasn't replaced by a retake.
  const latest = list.find((i) => !i.retakenBy) ?? list[0] ?? null;
  const past = list.filter((i) => i !== latest);
  const anyOpen = list.some((i) => OPEN.includes(i.status));
  const config = await settingsForJob(latest?.careerSlug ?? null).catch(() => null);
  const d = latest ? await details(latest) : null;

  return (
    <section id="ai-interview" className="scroll-mt-20 rounded-2xl border border-uk-line bg-uk-card p-6" data-testid="ai-interview-section">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
            <Bot className="h-5 w-5 text-uk-blue" /> AI interview
            {latest?.evaluation.result && <span className="text-base font-bold tabular-nums" data-testid="ai-headline-score">· {latest.evaluation.result.overall}/100</span>}
          </h2>
          <p className="mt-1 text-sm text-uk-muted">A first-round interview with the AI interviewer, taken by the candidate any time before the deadline.</p>
        </div>
        <Link href="/admin/ai-interviews/settings" className="text-xs font-semibold text-uk-blue hover:underline">Settings</Link>
      </div>

      {!latest && <p className="mt-3 text-sm text-uk-muted" data-testid="ai-none">No AI interview yet.</p>}

      {latest && d && <LatestInterview i={latest} d={d} applicationStatus={applicationStatus} />}

      {!anyOpen && (
        <div className="mt-4 border-t border-uk-line pt-4">
          <CreateInterviewForm applicationId={applicationId} again={list.length > 0} defaultDays={config?.linkOpenDays ?? 3} enabled={config?.enabled !== false} />
        </div>
      )}

      {past.length > 0 && (
        <details className="mt-5" data-testid="ai-earlier">
          <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-wider text-uk-muted hover:text-uk-heading">Earlier AI interviews ({past.length})</summary>
          <ul className="mt-2 divide-y divide-uk-line text-sm">
            {past.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <span className="flex flex-wrap items-center gap-2">
                  <StatusBadge status={i.status} withdrawn={!!i.withdrawnAt} retaken={!!i.retakenBy} />
                  <span className="text-uk-muted">{fmt(i.createdAt)}</span>
                  {i.evaluation.result && <Score value={i.evaluation.result.overall} passing={i.evaluation.result.passingScore} />}
                  {i.needsReview && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Needs review</span>}
                  <IntegrityBadge integrity={integrityOf(i.flags)} />
                  {i.hr.current && <DecisionBadge decision={i.hr.current.decision} />}
                </span>
                <Link href={`/admin/ai-interviews/${i.id}`} className="text-xs font-semibold text-uk-blue hover:underline">View</Link>
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}

function LatestInterview({ i, d, applicationStatus }: { i: InterviewRecord; d: Awaited<ReturnType<typeof details>>; applicationStatus?: string }) {
  const r = i.evaluation.result;
  const outcome = outcomeOf(r);
  const open = OPEN.includes(i.status);
  const taken = !!i.startedAt || i.answers.length > 0;
  const opened = isLinkOpened(i);
  const openedAt = linkOpenedAtOf(i);
  const page = `/admin/ai-interviews/${i.id}`;
  const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-semibold text-uk-blue hover:bg-uk-surface-2";
  const inviteText = d.invite
    ? `Email ${d.invite.status === "sent" || d.invite.status === "delivered" || d.invite.status === "read" ? "sent" : d.invite.status}${d.whatsapp ? ` · WhatsApp ${d.whatsapp.status}` : ""}`
    : "Not sent";
  return (
    <div className="mt-4 rounded-xl border border-uk-line p-4" data-testid="ai-latest">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <StatusBadge status={i.status} withdrawn={!!i.withdrawnAt} retaken={!!i.retakenBy} />
        <span className="rounded-full border border-uk-line px-2 py-0.5 text-xs text-uk-body">{experienceTypeLabel[i.experienceType]}</span>
        {i.status === "missed" && <span className="rounded-full bg-red-500/12 px-2 py-0.5 text-[11px] font-semibold text-red-700 dark:text-red-300">No-show</span>}
        {i.needsReview && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Needs review</span>}
        <IntegrityBadge integrity={integrityOf(i.flags)} />
        <span className="text-uk-muted">
          {open && i.schedule
            ? `Deadline: ${formatInZone(i.schedule.closesAt, companyZone(i.config))}`
            : i.completedAt
              ? `Completed ${fmt(i.completedAt)}`
              : i.schedule
                ? // The candidate could take it any time until the deadline: show that, not the time it was sent.
                  `Deadline was ${formatInZone(i.schedule.closesAt, companyZone(i.config))}`
                : "Not scheduled"}
        </span>
      </div>
      {i.schedule && (
        <p className="mt-2 text-sm text-uk-muted" data-testid="ai-invite">
          Invited {fmt(d.invite?.sentAt ?? d.invite?.createdAt ?? i.createdAt)} · <span className={d.invite?.status === "failed" ? "text-red-700 dark:text-red-400" : "text-uk-body"}>{inviteText}</span>
          {d.invite?.error ? ` (${d.invite.error})` : ""}
          {opened ? ` · link opened${openedAt ? ` ${fmt(openedAt)}` : ""}` : open ? " · link not opened yet" : ""}
        </p>
      )}
      {d.dueAt && (
        <p className="mt-2 flex items-center gap-1.5 text-sm text-uk-muted"><Clock className="h-3.5 w-3.5" /> Automatic invitation due {fmt(d.dueAt)}.</p>
      )}
      {i.status === "accommodation" && i.accommodation && !i.accommodation.resolvedAt && (
        <p className="mt-2 text-sm font-semibold text-amber-800 dark:text-amber-300">The candidate asked for another way to take the interview. Open it to decide.</p>
      )}
      {i.accommodation?.resolvedAt && <p className="mt-2 text-xs text-uk-muted">Accommodation: {i.accommodation.resolution}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <Link href={page} className={btn} data-testid="ai-full-page"><Eye className="h-3.5 w-3.5" /> Full AI interview page</Link>
        {taken && i.questions.length > 0 && <Link href={`${page}#ai-q-1`} className={btn} data-testid="ai-transcript-link"><FileText className="h-3.5 w-3.5" /> Transcript</Link>}
        {d.parts > 0 && <Link href={`${page}#recording`} className={btn} data-testid="recording-link"><Play className="h-3.5 w-3.5" /> Watch recording{d.durationMs ? ` (${mmss(d.durationMs)})` : ""}</Link>}
        <InterviewControls
          id={i.id}
          status={i.status}
          startsAt={i.schedule?.startsAt.toISOString() ?? null}
          closesAt={i.schedule?.closesAt.toISOString() ?? null}
          name={i.candidate.name}
          whatsapp={i.config.channels.whatsapp && i.candidate.whatsappOptIn}
          timeZone={companyZone(i.config)}
          retakeable={["completed", "expired"].includes(i.status) && !i.withdrawnAt && !i.retakenBy}
          compact
        />
      </div>

      <div className="mt-3 text-sm" data-testid="ai-score">
        {r && i.evaluation.state === "failed" && (
          <p className="mb-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-900 dark:text-amber-200">
            <strong>The last re-score failed</strong> ({i.evaluation.error || "unknown error"}): showing the score from {fmt(i.evaluation.at ?? i.completedAt)}. <Link href={`${page}#evaluation`} className="font-semibold underline">Score again on the AI interview page</Link>
          </p>
        )}
        {r ? (
          <div className="flex flex-wrap items-center gap-3">
            <Score value={r.overall} passing={r.passingScore} />
            {outcome && <span className="text-xs text-uk-muted">{evaluationOutcomeLabel[outcome]} (passing {r.passingScore})</span>}
            <RecommendationBadge rec={effectiveRecommendation(i)} overridden={!!i.hr.recommendationOverride} />
            {r.summary && <p className="w-full text-uk-body">{r.summary}</p>}
          </div>
        ) : i.evaluation.state === "pending" || i.evaluation.state === "running" ? (
          <p className="text-uk-muted">The answers are being scored by AI. Reload in a minute.</p>
        ) : i.evaluation.state === "failed" ? (
          <p className="text-amber-800 dark:text-amber-300">The answers could not be scored: {i.evaluation.error}. <Link href={`${page}#evaluation`} className="font-semibold underline">Evaluate again on the AI interview page</Link>.</p>
        ) : (
          <p className="text-uk-muted">
            {i.withdrawnAt
              ? "The candidate withdrew their consent; their answers and recording were deleted."
              : i.status === "cancelled"
                ? `Cancelled${i.cancel?.reason ? `: ${i.cancel.reason}` : ""}.`
                : i.status === "missed"
                  ? <>
                      The candidate never started the interview before the deadline (no-show).
                      {/* QA: a no-show 12 days ago was still "New Application". Tell HR the next step. */}
                      {(applicationStatus === "new" || applicationStatus === "reviewing") && (
                        <span className="mt-1 block font-medium text-amber-800 dark:text-amber-300" data-testid="ai-noshow-hint">
                          The application is still at its first step: set the status to Not Appeared for Interview, or send the AI interview again.
                        </span>
                      )}
                    </>
                  : i.status === "expired"
                    ? <>Expired before the candidate finished, with {i.answers.length} answer{i.answers.length === 1 ? "" : "s"} kept. Not scored yet: <Link href={`${page}#evaluation`} className="font-semibold underline">score them on the AI interview page</Link>.</>
                    : i.status === "in_progress" || (i.status === "interrupted" && i.startedAt)
                      ? `The candidate is taking the interview${i.answers.length ? ` (${i.answers.length} answer${i.answers.length > 1 ? "s" : ""} so far)` : ""}. It is scored when they finish.`
                      : open
                        ? opened ? "The candidate opened the link but has not started yet." : "Waiting for the candidate to take the interview."
                        : "Not scored yet."}
          </p>
        )}
      </div>

      {(!open || i.hr.current) && (
        <div className="mt-4 border-t border-uk-line pt-3" data-testid="ai-hr-decision">
          <h3 className="text-sm font-semibold text-uk-heading">HR decision</h3>
          {i.hr.current ? (
            <div className="mt-1.5 text-sm text-uk-body">
              <DecisionBadge decision={i.hr.current.decision} /> <span className="text-xs text-uk-muted">{i.hr.current.by} · {fmt(i.hr.current.at)}</span>
              {i.hr.current.note && <p className="mt-1 whitespace-pre-line text-uk-muted">{i.hr.current.note}</p>}
            </div>
          ) : (
            <p className="mt-1 text-sm text-uk-muted">Not decided yet. <Link href={`${page}#decision`} className="font-semibold text-uk-blue hover:underline">Decide on the AI interview page</Link></p>
          )}
        </div>
      )}
    </div>
  );
}
