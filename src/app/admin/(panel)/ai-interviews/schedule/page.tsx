import { redirect } from "next/navigation";
import Link from "@/components/site/intent-link";
import { BarChart3, Bot, Eye, FileSpreadsheet, Play, Scale, Search, Settings, ShieldCheck, StickyNote, TriangleAlert } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { Pagination } from "@/components/admin/pagination";
import { requireAdmin } from "@/lib/admin-session";
import { inviteResults, listInterviews, listPositions, statusCounts, type InterviewListItem, type InviteChannelResult, type InviteResult } from "@/lib/ai-interview/store";
import { aiDashboard } from "@/lib/ai-interview/hr-stats";
import { getAiSettings } from "@/lib/ai-interview/settings-store";
import { STATUS_TABS, attentionQueueInfo, companyZone, interviewStatusLabel, statusTabLabel } from "@/lib/ai-interview/types";
import { readScheduleFilters, scheduleParams, SCHEDULE_SORTS } from "@/lib/ai-interview/schedule-query";
import { CURRENT_DECISIONS, aiResultOf, currentDecisionLabel, currentDecisionOf, isLinkOpened, isNoShow } from "@/lib/ai-interview/hr-view";
import { integrityOf } from "@/lib/ai-interview/integrity";
import { InterviewControls } from "../interview-controls";
import { BulkBar, SelectAll, SelectRow } from "../bulk-bar";
import { InviteApplicantsButton } from "../invite-modal";
import { AutoSubmitForm } from "../compare/compare-table";
import { DbError, PipelineOverview, StatusBadge, fmt } from "../ui";
import { DecisionBadge, TypeBadge } from "../hr-badges";

export const metadata = { title: "AI interviews list" };
export const dynamic = "force-dynamic";

// GrowthValley's AI interviews list (AiInterviews.jsx): the pipeline overview,
// status tabs, filters that apply at once, and one row per interview with its
// status, AI score, HR decision, deadline and invitation.

const PATH = "/admin/ai-interviews/schedule";
/** GrowthValley's "Rows per page" (25 by default), kept in the address as ?per=. */
const SIZES = [10, 25, 50, 100] as const;
const DEFAULT_SIZE = 25;

type Props = { searchParams: Promise<Record<string, string | undefined>> };

const headBtn = "inline-flex h-10 items-center gap-2 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading";
const select = "mt-1 block h-10 w-full rounded-lg border border-input bg-transparent px-3 text-sm text-uk-body outline-none focus-visible:border-ring";
const label = "text-xs font-semibold text-uk-muted";
const th = "whitespace-nowrap border-b border-uk-line px-2.5 py-3 text-left text-xs font-semibold uppercase tracking-wider text-uk-muted";
const td = "px-2.5 py-3 align-top text-sm text-uk-body";

// GrowthValley's AI result filter, in its order and words.
const RESULT_OPTIONS: [string, string][] = [
  ["pass", "Above the passing score"],
  ["fail", "Below the passing score"],
  ["insufficient", "Too few answers"],
  ["unscored", "Not scored yet"],
  ["review", "Needs review (automation)"],
  ["no_show", "No-show (expired, never started)"],
];

/** The time of this request (server render). */
const requestTime = () => Date.now();

/** "in 2 days" / "ended 3 hours ago" (GrowthValley's Deadline). */
function relative(at: Date, now: number): { text: string; tone: string } {
  const ms = at.getTime() - now;
  const abs = Math.abs(ms);
  const [n, unit] = abs >= 86_400_000 ? [Math.round(abs / 86_400_000), "day"] : abs >= 3_600_000 ? [Math.round(abs / 3_600_000), "hour"] : [Math.max(1, Math.round(abs / 60_000)), "minute"];
  const span = `${n} ${unit}${n === 1 ? "" : "s"}`;
  return { text: ms < 0 ? `ended ${span} ago` : `in ${span}`, tone: ms < 0 ? "text-red-600 dark:text-red-400" : ms < 86_400_000 ? "text-amber-700 dark:text-amber-300" : "text-uk-muted" };
}

function AiScoreCell({ i }: { i: InterviewListItem }) {
  const ev = i.evaluation;
  const res = aiResultOf(i);
  const integ = integrityOf(i.flags);
  const flags = i.flags.length;
  return (
    <>
      {ev.state === "pending" || ev.state === "running" ? (
        <span className="text-xs text-uk-muted">Scoring…</span>
      ) : ev.state === "failed" && !ev.result ? (
        <span className="text-xs text-amber-700 dark:text-amber-300">Not scored</span>
      ) : ev.result && (ev.state === "done" || ev.state === "failed") ? (
        <span className="whitespace-nowrap">
          <span className={`font-heading text-base font-bold tabular-nums ${res === "pass" ? "text-emerald-700 dark:text-emerald-300" : res === "fail" ? "text-red-700 dark:text-red-300" : "text-amber-700 dark:text-amber-300"}`}>{ev.result.overall}</span>
          <span className="text-xs text-uk-muted">/100</span>
          <span className="block text-xs text-uk-muted">{res === "pass" ? "Above passing" : res === "fail" ? "Below passing" : "Too few answers"}</span>
          {ev.state === "failed" && <span className="block text-xs font-semibold text-amber-700 dark:text-amber-300" title={`Re-scoring failed: ${ev.error || "unknown error"}`}>Re-score failed</span>}
        </span>
      ) : (
        <span className="text-xs text-uk-muted">—</span>
      )}
      {i.needsReview && <span className="mt-1 inline-block whitespace-nowrap rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300" title="Marked by an automation rule: the AI score is below the review score. Never a rejection.">Needs review</span>}
      {flags > 0 && <span className="mt-1 block text-xs text-amber-700 dark:text-amber-300">{flags} warning{flags > 1 ? "s" : ""}</span>}
      {integ.level !== "clean" && (
        <span className={`mt-1 inline-flex max-w-full items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold ${integ.level === "serious" ? "bg-red-500/15 text-red-700 dark:text-red-300" : "bg-amber-500/15 text-amber-800 dark:text-amber-300"}`} data-testid="integrity-badge">
          {integ.level === "serious" ? <TriangleAlert className="h-3 w-3" /> : <ShieldCheck className="h-3 w-3" />} {integ.level === "serious" ? "Integrity: serious concerns" : "Integrity: minor concerns"}
        </span>
      )}
    </>
  );
}

const INVITE_TONE: Record<InviteChannelResult, string> = { sent: "text-emerald-700 dark:text-emerald-300", failed: "text-red-600 dark:text-red-400", queued: "text-uk-muted", off: "text-uk-muted" };
const INVITE_WORD: Record<InviteChannelResult, string> = { sent: "sent", failed: "failed", queued: "queued", off: "off" };

/** "Email sent · WhatsApp off" for the invitation results (GrowthValley's InviteResult). */
function InviteResultText({ invite }: { invite: InviteResult | undefined }) {
  if (!invite) return <span className="text-xs text-uk-muted">Not sent</span>;
  const part = (label: string, r: InviteChannelResult) => <span className={INVITE_TONE[r]}>{label} {INVITE_WORD[r]}</span>;
  return <span className="mt-1 block text-xs">{part("Email", invite.email)} · {part("WhatsApp", invite.whatsapp)}</span>;
}

// The parts of one interview row, shared by the table (tablets and up) and the cards (phones), as on GrowthValley.
type RowCtx = { i: InterviewListItem; tz: string; now: number; invite: InviteResult | undefined };

function CandidateCell({ i }: { i: InterviewListItem }) {
  const notes = i.hr.comments.length;
  return (
    <>
      <Link href={`/admin/ai-interviews/${i.id}`} className="font-semibold text-uk-heading hover:text-uk-blue hover:underline">{i.candidate.name}</Link>
      <span className="block text-xs text-uk-muted">{i.candidate.email}</span>
      {i.candidate.phone && <span className="block text-xs text-uk-muted">{i.candidate.phone}</span>}
      {i.recording.chunks > 0 && !i.recording.deletedAt && (
        <Link href={`/admin/ai-interviews/${i.id}#recording`} className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-uk-blue hover:underline" data-testid="recording-link" title="Watch the video and audio of this AI interview">
          <Play className="h-3 w-3" /> Watch recording
        </Link>
      )}
      {notes > 0 && <span className="mt-1 flex items-center gap-1 text-xs text-uk-muted"><StickyNote className="h-3 w-3" /> {notes} note{notes > 1 ? "s" : ""}</span>}
      {i.attempt > 1 && <span className="mt-1 block text-xs text-uk-muted">Retake</span>}
    </>
  );
}

function RoleCell({ i }: { i: InterviewListItem }) {
  return (
    <>
      <span className="block">{i.position}</span>
      <span className="mt-1 flex flex-wrap items-center gap-1.5">
        <TypeBadge type={i.experienceType} />
        {i.candidate.experience && <span className="text-xs text-uk-muted">{i.candidate.experience}</span>}
      </span>
    </>
  );
}

function StatusCell({ i }: { i: InterviewListItem }) {
  return (
    <>
      <span className="flex flex-wrap items-center gap-1">
        <StatusBadge status={i.status} withdrawn={!!i.withdrawnAt} retaken={!!i.retakenBy} />
        {isNoShow(i) && <span className="inline-block whitespace-nowrap rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300" title="Expired without the candidate ever starting it">No-show</span>}
      </span>
      {i.status === "accommodation" && !i.accommodation?.resolvedAt && <span className="mt-1 block text-xs font-semibold text-amber-700 dark:text-amber-300">Needs another way: decide</span>}
      {i.mode === "text" && <span className="mt-1 block text-xs text-uk-muted">Text-only</span>}
    </>
  );
}

function DeadlineCell({ i, tz, now }: Omit<RowCtx, "invite">) {
  const deadline = i.schedule?.closesAt ?? null;
  const live = ["scheduled", "accommodation", "in_progress", "interrupted"].includes(i.status);
  const rel = deadline && live ? relative(deadline, now) : null;
  return deadline ? (
    <span className="whitespace-nowrap">
      {fmt(deadline, tz)}
      {rel && <span className={`block text-xs ${rel.tone}`}>{rel.text}</span>}
    </span>
  ) : (
    <span className="text-xs text-uk-muted">Not scheduled</span>
  );
}

function InviteCell({ i, invite }: { i: InterviewListItem; invite: InviteResult | undefined }) {
  return (
    <>
      {i.status === "unscheduled" ? <span className="mt-1 block text-xs text-uk-muted">Not sent</span> : invite ? <InviteResultText invite={invite} /> : <span className="mt-1 block text-xs text-uk-muted">Invitation sent</span>}
      {isLinkOpened(i) && <span className="block text-xs text-uk-muted">Link opened</span>}
    </>
  );
}

function RowActions({ i, tz }: { i: InterviewListItem; tz: string }) {
  return (
    <>
      <Link href={`/admin/ai-interviews/${i.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-semibold text-uk-blue hover:bg-uk-surface-2">
        <Eye className="h-3.5 w-3.5" /> View
      </Link>
      <InterviewControls id={i.id} status={i.status} startsAt={i.schedule?.startsAt.toISOString() ?? null} closesAt={i.schedule?.closesAt.toISOString() ?? null} name={i.candidate.name} timeZone={tz} whatsapp={i.candidate.whatsappOptIn} retakeable={["completed", "expired"].includes(i.status) && !i.withdrawnAt && !i.retakenBy} compact />
    </>
  );
}

const cardHead = "font-semibold uppercase tracking-wider text-uk-muted";

/** Every AI interview with its status, invitation results and deadline; newest first. */
export default async function SchedulePage({ searchParams }: Props) {
  await requireAdmin("ai-interviews");
  const sp = await searchParams;
  const page = Math.max(1, Number(sp.page) || 1);
  const per = (SIZES as readonly number[]).includes(Number(sp.per)) ? Number(sp.per) : DEFAULT_SIZE;
  const f = readScheduleFilters((k) => sp[k]);
  const { tab: statusTab, status, experienceType, sort, q, position, queue, result, decision, minScore } = f;
  const [{ items, total, dbError }, positions, counts, overview, { settings }] = await Promise.all([
    listInterviews({ ...f, page, pageSize: per }),
    listPositions(),
    statusCounts(f),
    aiDashboard(position),
    getAiSettings(),
  ]);
  const tz = companyZone(settings);
  const invites = await inviteResults(items.map((i) => i.id));
  const now = requestTime();
  const pages = Math.max(1, Math.ceil(total / per));
  // The exports take the same filters (not the page number).
  const filters = scheduleParams(f);
  const exportHref = `/admin/ai-interviews/export${filters.size ? `?${filters}` : ""}`;
  const excelHref = `/admin/ai-interviews/schedule/excel${filters.size ? `?${filters}` : ""}`;
  const tab = (s: string) => {
    const p = scheduleParams({ ...f, tab: "", status: "" });
    if (s) p.set("status", s);
    // The rows-per-page choice stays when the filter changes (GrowthValley keeps ?limit=).
    if (per !== DEFAULT_SIZE) p.set("per", String(per));
    return `${PATH}${p.size ? `?${p}` : ""}`;
  };
  // GrowthValley's tabs, each with its count (the other filters apply); "Replaced by retake" only when there is one.
  // An older link with one of our own statuses (?status=scheduled) gets its own tab while it is open.
  const tabs: [string, string, number | null][] = [
    ["", "All", counts.all ?? 0],
    ...STATUS_TABS.filter((t) => t !== "retaken" || (counts.retaken ?? 0) > 0 || t === statusTab).map((t): [string, string, number] => [t, statusTabLabel[t], counts[t] ?? 0]),
    ...(status ? [[status, interviewStatusLabel[status], null] as [string, string, null]] : []),
  ];
  const activeTab = statusTab || status;
  // Past the last page (the last rows were decided or deleted): the new last page instead of an empty one.
  if (total > 0 && page > pages) redirect(`${PATH}?${new URLSearchParams(Object.entries({ ...sp, page: String(pages) }).filter(([, v]) => v) as [string, string][])}`);
  const list = (extra: Record<string, string> = {}) => `${PATH}?${new URLSearchParams({ ...(position ? { position } : {}), ...(per !== DEFAULT_SIZE ? { per: String(per) } : {}), ...extra })}`;
  const roleQ = position ? `?${new URLSearchParams({ position })}` : "";

  return (
    <>
      <PageHeader
        title="AI interviews"
        crumbs={[{ label: "AI interviews" }]}
        description="First-round interviews taken with the AI interviewer. Candidates get a private link and can take it any time before their deadline. Send one from an application, or switch on automatic invitations in the settings."
        action={
          <span className="flex flex-wrap gap-2">
            <InviteApplicantsButton initialPosition={position ?? ""} />
            <Link href={`/admin/ai-interviews${position ? `?${new URLSearchParams({ role: position })}` : ""}`} className={headBtn}><BarChart3 className="h-4 w-4" /> Dashboard</Link>
            <Link href={`/admin/ai-interviews/compare${roleQ}`} className={headBtn}><Scale className="h-4 w-4" /> Compare AI scores</Link>
            {/* A file download (route handler), not a page. */}
            {total > 0 ? <a href={excelHref} className={headBtn}><FileSpreadsheet className="h-4 w-4" /> Export Excel</a> : <span className={`${headBtn} pointer-events-none opacity-50`} aria-disabled="true"><FileSpreadsheet className="h-4 w-4" /> Export Excel</span>}
            <Link href="/admin/ai-interviews/settings" className={headBtn}><Settings className="h-4 w-4" /> Settings</Link>
          </span>
        }
      />

      <PipelineOverview d={overview} role={position} list={list} />

      <nav aria-label="Interview status" role="tablist" className="mb-4 flex flex-wrap gap-2">
        {tabs.map(([s, text, n]) => {
          const on = s === activeTab;
          return (
            <Link key={s || "all"} href={tab(s)} role="tab" aria-selected={on} aria-current={on ? "page" : undefined} className={`rounded-full border px-3 py-1.5 text-xs font-semibold transition ${on ? "border-uk-blue bg-uk-blue text-white" : "border-uk-line bg-uk-card text-uk-body hover:bg-uk-surface-2"}`}>
              {text}{n !== null && <> <span className="ml-1 opacity-70">{n}</span></>}
            </Link>
          );
        })}
      </nav>

      <AutoSubmitForm className="mb-4 space-y-3">
        {activeTab && <input type="hidden" name="status" value={activeTab} />}
        {queue && <input type="hidden" name="queue" value={queue} />}
        {per !== DEFAULT_SIZE && <input type="hidden" name="per" value={per} />}
        <div className="grid gap-3 sm:grid-cols-[1fr_14rem_11rem]">
          <label className="relative block">
            <span className="sr-only">Search candidates</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
            <input type="search" name="q" defaultValue={q} placeholder="Search name, email, phone or role" className="h-10 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-sm outline-none focus-visible:border-ring" />
          </label>
          <label>
            <span className="sr-only">Job role</span>
            <select name="position" defaultValue={position} className={select.replace("mt-1 ", "")}>
              <option value="">All roles</option>
              {positions.map((p) => <option key={p.position} value={p.position}>{p.position} ({p.total})</option>)}
            </select>
          </label>
          <label>
            <span className="sr-only">Candidate type</span>
            <select name="type" defaultValue={experienceType} className={select.replace("mt-1 ", "")}>
              <option value="">Freshers and experienced</option>
              <option value="fresher">Freshers</option>
              <option value="experienced">Experienced</option>
            </select>
          </label>
        </div>
        <div className="grid gap-3 sm:grid-cols-4">
          <label className={label}>
            AI result
            <select name="result" defaultValue={result} className={select}>
              <option value="">Any</option>
              {RESULT_OPTIONS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
          <label className={label}>
            Minimum AI score
            <select name="minScore" defaultValue={minScore ? String(minScore) : ""} className={select}>
              <option value="">Any</option>
              {[50, 60, 70, 80, 90].map((n) => <option key={n} value={n}>{n} or more</option>)}
            </select>
          </label>
          <label className={label}>
            HR decision
            <select name="decision" defaultValue={decision} className={select}>
              <option value="">Any</option>
              <option value="none">Not decided yet</option>
              {CURRENT_DECISIONS.map((d) => <option key={d} value={d}>{currentDecisionLabel[d]}</option>)}
            </select>
          </label>
          <label className={label}>
            Sort
            <select name="sort" defaultValue={sort === "schedule" ? "created" : sort} className={select}>
              {Object.entries(SCHEDULE_SORTS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
            </select>
          </label>
        </div>
      </AutoSubmitForm>

      {queue && (
        <p className="mb-4 rounded-xl border border-uk-blue/30 bg-uk-blue/5 px-4 py-3 text-sm text-uk-body">
          <strong className="text-uk-heading">{attentionQueueInfo[queue].label}.</strong> {attentionQueueInfo[queue].hint}{" "}
          <Link href={PATH} className="text-uk-blue hover:underline">Show every interview</Link>
        </p>
      )}

      <DbError message={dbError && `Could not load AI interviews (${dbError}).`} />

      {!dbError && items.length > 0 && <BulkBar exportHref={exportHref} timeZone={tz} />}

      {!dbError && (
        <section className="overflow-hidden rounded-2xl border border-uk-line bg-uk-card">
          {items.length === 0 ? (
            <div className="p-10 text-center">
              <Bot className="mx-auto h-8 w-8 text-uk-muted" />
              <h2 className="mt-2 font-heading text-lg font-semibold text-uk-heading">{counts.all ? "No interviews match these filters" : "No AI interviews yet"}</h2>
              <p className="mx-auto mt-1 max-w-md text-sm text-uk-muted">
                {counts.all ? "Try another status, role or search." : "Open an application and choose \"Send AI interview\", or turn on automatic invitations in AI interview settings."}
              </p>
            </div>
          ) : (
            <>
              {/* Phones: one card per interview (GrowthValley). */}
              <div className="md:hidden">
                <label className="flex items-center gap-2 border-b border-uk-line px-4 py-3 text-xs font-semibold text-uk-muted">
                  <SelectAll /> Select all on this page
                </label>
                <ul className="divide-y divide-uk-line" aria-label="AI interviews" data-testid="interview-cards">
                  {items.map((i) => (
                    <li key={i.id} className="space-y-3 px-4 py-4 text-sm text-uk-body">
                      <div className="flex items-start gap-3">
                        <span className="mt-1 shrink-0"><SelectRow id={i.id} name={i.candidate.name} /></span>
                        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]"><CandidateCell i={i} /></div>
                        <div className="shrink-0 text-right"><AiScoreCell i={i} /></div>
                      </div>
                      <div className="pl-7"><RoleCell i={i} /></div>
                      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 pl-7 text-xs">
                        <div><dt className={cardHead}>Status</dt><dd className="mt-0.5"><StatusCell i={i} /></dd></div>
                        <div><dt className={cardHead}>HR decision</dt><dd className="mt-0.5"><DecisionBadge d={currentDecisionOf(i)?.decision ?? null} /></dd></div>
                        <div><dt className={cardHead}>Deadline</dt><dd className="mt-0.5 text-sm"><DeadlineCell i={i} tz={tz} now={now} /></dd></div>
                        <div><dt className={cardHead}>Invitation</dt><dd className="mt-0.5"><InviteCell i={i} invite={invites[i.id]} /></dd></div>
                      </dl>
                      <div className="flex flex-wrap items-center gap-2 pl-7"><RowActions i={i} tz={tz} /></div>
                    </li>
                  ))}
                </ul>
              </div>

              {/* Tablets and up: the table. */}
              <div className="hidden overflow-x-auto md:block">
                <table className="w-full min-w-[52rem] text-sm">
                  <thead>
                    <tr>
                      <th scope="col" className={`${th} w-10 pr-0`}><SelectAll /></th>
                      <th scope="col" className={th}>Candidate</th>
                      <th scope="col" className={th}>Role</th>
                      <th scope="col" className={th}>Status</th>
                      <th scope="col" className={th}>AI score</th>
                      <th scope="col" className={th}>HR decision</th>
                      <th scope="col" className={th}>Deadline and invitation</th>
                      <th scope="col" className={th}><span className="sr-only">Actions</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-uk-line">
                    {items.map((i) => (
                      <tr key={i.id}>
                        <td className={`${td} pr-0`}><SelectRow id={i.id} name={i.candidate.name} /></td>
                        <td className={`${td} min-w-36`}><CandidateCell i={i} /></td>
                        <td className={`${td} min-w-28`}><RoleCell i={i} /></td>
                        <td className={td}><StatusCell i={i} /></td>
                        <td className={td}><AiScoreCell i={i} /></td>
                        <td className={td}><DecisionBadge d={currentDecisionOf(i)?.decision ?? null} /></td>
                        <td className={td}>
                          <DeadlineCell i={i} tz={tz} now={now} />
                          <InviteCell i={i} invite={invites[i.id]} />
                        </td>
                        <td className={`${td} whitespace-nowrap text-right`}>
                          <div className="flex flex-col items-end gap-2"><RowActions i={i} tz={tz} /></div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {items.length > 0 && <p className="border-t border-uk-line px-4 pt-3 text-xs text-uk-muted">Tick interviews (or all on this page) for bulk actions: resend, deadline, cancel, score again, HR decision, export.</p>}
          <Pagination total={total} page={page} pageSize={per} sizes={SIZES} defaultSize={DEFAULT_SIZE} noun="interviews" className={items.length > 0 ? "border-t-0" : ""} />
        </section>
      )}
    </>
  );
}
