import type { Metadata } from "next";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { CalendarClock, CircleAlert, CircleCheck, Download, Flag, Link2, Lock, RefreshCw, Video } from "lucide-react";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";
import { getSiteSettings } from "@/lib/settings";
import { ShareNotValid, openSharedReport } from "@/lib/ai-interview/sharing";
import { formatInZone } from "@/lib/ai-interview/types";
import type { SharedReport } from "@/lib/ai-interview/sharing-view";
import { sharedLimited } from "./access";
import { PrintButton, ReportTitle } from "./report-actions";

// The read-only interview report a hiring manager opens from HR's shared link
// (/interview/shared/<token>; GrowthValley's /shared-report/<token>, same
// sections, order and texts). No contact details, resume, HR notes or HR
// decision. Never indexed; the token is the credential, so no referrer leaves the page.

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Interview report", robots: { index: false, follow: false }, referrer: "no-referrer" };

const TZ = "Asia/Kolkata";
const card = "rounded-2xl border border-uk-line bg-uk-card p-5 shadow-sm break-inside-avoid sm:p-6";
const dateOnly = (iso: string | null) => (iso ? new Intl.DateTimeFormat("en-IN", { timeZone: TZ, day: "numeric", month: "long", year: "numeric" }).format(new Date(iso)) : "");
const withTime = (iso: string | null) => (iso ? formatInZone(new Date(iso), TZ) : "");

const RESULT: Record<"pass" | "fail" | "insufficient", [string, string]> = {
  pass: ["Above the passing score", "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300"],
  fail: ["Below the passing score", "bg-red-500/12 text-red-700 dark:text-red-300"],
  insufficient: ["Not enough answers to score", "bg-amber-500/15 text-amber-800 dark:text-amber-300"],
};

function Shell({ company, children }: { company: string; children: ReactNode }) {
  return (
    <div className="min-h-screen bg-background">
      <header className="border-b border-uk-line bg-uk-card">
        <div className="mx-auto flex max-w-4xl items-center justify-between gap-4 px-4 py-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={OFFICIAL_LOGO} alt={company} className="h-10 w-auto" />
            <span className="hidden text-sm font-semibold text-uk-heading sm:inline">AI interview report</span>
          </div>
          <span className="inline-flex items-center gap-1.5 text-xs text-uk-muted">
            <Lock className="h-3.5 w-3.5" /> Confidential · read-only
          </span>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-4xl px-4 py-6 sm:py-8">{children}</main>
    </div>
  );
}

function Problem({ company, notFound, text, retry }: { company: string; notFound?: boolean; text: string; retry?: string }) {
  const Icon = notFound ? Link2 : CircleAlert;
  return (
    <Shell company={company}>
      <div className={`${card} text-center`}>
        <Icon className="mx-auto h-9 w-9 text-uk-blue" />
        <h1 className="mt-3 font-heading text-xl font-bold text-uk-heading">{notFound ? "Link not valid" : "We could not load the report"}</h1>
        <p className="mx-auto mt-2 max-w-md text-sm text-uk-body" role="alert">{text}</p>
        {notFound ? (
          <p className="mx-auto mt-2 max-w-md text-xs text-uk-muted">Ask the HR team for a new link.</p>
        ) : (
          retry && (
            <a href={retry} className="mt-4 inline-flex h-10 items-center gap-2 rounded-xl bg-uk-blue px-4 text-sm font-semibold text-white hover:bg-uk-blue-bright">
              <RefreshCw className="h-4 w-4" /> Try again
            </a>
          )
        )}
      </div>
    </Shell>
  );
}

function Bar({ label, percent, right, sub }: { label: string; percent: number | null; right: string; sub?: string }) {
  const p = Math.max(0, Math.min(100, percent ?? 0));
  const tone = percent === null ? "bg-uk-line" : p >= 70 ? "bg-emerald-500" : p >= 50 ? "bg-uk-blue" : "bg-red-400";
  return (
    <li className="break-inside-avoid">
      <div className="flex items-baseline justify-between gap-3 text-sm">
        <span className="min-w-0 font-medium text-uk-heading">{label}</span>
        <span className="shrink-0 tabular-nums text-uk-body">{right}</span>
      </div>
      <div className="mt-1 h-2.5 overflow-hidden rounded-full bg-uk-surface-2" aria-hidden>
        <div className={`h-full rounded-full ${tone} print:[print-color-adjust:exact]`} style={{ width: `${p}%` }} />
      </div>
      {sub && <p className="mt-1 text-xs text-uk-muted">{sub}</p>}
    </li>
  );
}

function Bullets({ title, items, icon }: { title: string; items: string[]; icon: ReactNode }) {
  return (
    <div className={card}>
      <h2 className="flex items-center gap-2 font-heading text-base font-semibold text-uk-heading">{icon} {title}</h2>
      {items.length ? (
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm text-uk-body">{items.map((x, n) => <li key={n}>{x}</li>)}</ul>
      ) : (
        <p className="mt-3 text-sm text-uk-muted">None noted.</p>
      )}
    </div>
  );
}

function Chips({ title, items }: { title: string; items: string[] }) {
  return (
    <div>
      <h3 className="text-sm font-semibold text-uk-heading">{title}</h3>
      {items.length ? (
        <ul className="mt-2 flex flex-wrap gap-2">{items.map((x, n) => <li key={n} className="rounded-full bg-uk-surface-2 px-3 py-1 text-xs text-uk-body">{x}</li>)}</ul>
      ) : (
        <p className="mt-2 text-sm text-uk-muted">None noted.</p>
      )}
    </div>
  );
}

export default async function SharedReportPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const company = (await getSiteSettings()).name;
  const self = `/interview/shared/${encodeURIComponent(token)}`;
  if (sharedLimited(await headers(), "page")) return <Problem company={company} text="Too many requests. Please wait a minute and try again." retry={self} />;
  let r: SharedReport;
  try {
    r = await openSharedReport(token);
  } catch (e) {
    if (e instanceof ShareNotValid) return <Problem company={company} notFound text={e.message} />;
    return <Problem company={company} text="Something went wrong. Please try again." retry={self} />;
  }
  const ev = r.evaluation;
  const [resultText, resultTone] = ev ? RESULT[ev.result] : ["", ""];
  const scored = r.transcript.filter((t) => !t.followUp && (typeof t.score === "number" || t.comment));

  return (
    <Shell company={company}>
      <ReportTitle name={r.candidateName} />
      <article className="space-y-5" aria-labelledby="cand-h">
        {/* Who and what */}
        <div className={card}>
          <p className="text-sm font-medium text-uk-blue">AI interview report</p>
          <h1 id="cand-h" className="mt-1 font-heading text-2xl font-bold text-uk-heading sm:text-3xl">{r.candidateName}</h1>
          <dl className="mt-3 grid gap-x-6 gap-y-1 text-sm text-uk-body sm:grid-cols-2">
            {r.position && <div className="flex gap-2"><dt className="font-medium text-uk-heading">Job:</dt><dd>{r.position}</dd></div>}
            {r.completedAt && <div className="flex gap-2"><dt className="font-medium text-uk-heading">Completed:</dt><dd>{dateOnly(r.completedAt)}</dd></div>}
          </dl>
          <p className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-amber-500/10 px-3 py-1 text-xs text-amber-900 dark:text-amber-200" data-testid="expires">
            <CalendarClock className="h-3.5 w-3.5" /> This link expires on {withTime(r.expiresAt)}.
          </p>
          <div className="mt-4 flex flex-wrap gap-3 print:hidden">
            <a href={`${self}/report.pdf`} className="inline-flex h-10 items-center gap-2 rounded-xl bg-uk-blue px-4 text-sm font-semibold text-white hover:bg-uk-blue-bright" data-testid="pdf">
              <Download className="h-4 w-4" /> Download PDF
            </a>
            <PrintButton />
          </div>
        </div>

        {/* Result */}
        <section className={card} aria-labelledby="result-h">
          <h2 id="result-h" className="font-heading text-lg font-semibold text-uk-heading">Overall result</h2>
          {ev ? (
            <div className="mt-3 flex flex-wrap items-center gap-4">
              <p className="font-heading text-4xl font-bold tabular-nums text-uk-heading" data-testid="overall">
                {ev.overall}<span className="text-lg font-semibold text-uk-muted">/100</span>
              </p>
              <div className="space-y-1.5">
                <span className={`inline-block rounded-full px-3 py-1 text-xs font-semibold ${resultTone}`}>{resultText} (passing score {ev.passingScore})</span>
                {ev.recommendation && <p className="text-sm font-medium text-uk-heading">{ev.recommendation}</p>}
              </div>
            </div>
          ) : (
            <p className="mt-3 text-sm text-uk-muted">The AI score is not available for this interview.</p>
          )}
          {ev?.summary && <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-uk-body">{ev.summary}</p>}
          <p className="mt-4 text-xs text-uk-muted">The AI score is a recommendation based only on the answers in this interview; people make every hiring decision.</p>
        </section>

        {ev && (
          <div className="grid gap-5 md:grid-cols-2">
            <Bullets title="Strengths" items={ev.strengths} icon={<CircleCheck className="h-5 w-5 text-emerald-600" />} />
            <Bullets title="Concerns" items={ev.concerns} icon={<CircleAlert className="h-5 w-5 text-amber-600" />} />
          </div>
        )}

        {ev && (ev.skillGaps.length > 0 || ev.training.length > 0) && (
          <section className={card} aria-labelledby="gaps-h">
            <h2 id="gaps-h" className="font-heading text-lg font-semibold text-uk-heading">Skill gaps and training</h2>
            <div className="mt-3 grid gap-4 sm:grid-cols-2">
              <Chips title="Skill gaps" items={ev.skillGaps} />
              <Chips title="Training areas" items={ev.training} />
            </div>
          </section>
        )}

        {ev && (ev.sections.length > 0 || ev.criteria.length > 0) && (
          <section className={card} aria-labelledby="scores-h">
            <h2 id="scores-h" className="font-heading text-lg font-semibold text-uk-heading">Scores by area</h2>
            {ev.sections.length > 0 && (
              <>
                <h3 className="mt-4 text-sm font-semibold text-uk-heading">Sections</h3>
                <ul className="mt-2 space-y-3" data-testid="section-bars">
                  {ev.sections.map((s) => (
                    <Bar key={s.label} label={s.label} percent={s.percent} right={`${s.score}/10`} sub={s.questions ? `${s.questions} question${s.questions === 1 ? "" : "s"}` : ""} />
                  ))}
                </ul>
              </>
            )}
            {ev.criteria.length > 0 && (
              <>
                <h3 className="mt-5 text-sm font-semibold text-uk-heading">Scoring criteria</h3>
                <ul className="mt-2 space-y-3">
                  {ev.criteria.map((c) => (
                    <Bar key={c.label} label={`${c.label} (${c.weight}%)`} percent={c.score === null ? null : c.score * 10} right={c.score === null ? "not assessed" : `${c.score}/10`} sub={c.evidence} />
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {scored.length > 0 && (
          <section className={card} aria-labelledby="qs-h">
            <h2 id="qs-h" className="font-heading text-lg font-semibold text-uk-heading">Score per question</h2>
            <ol className="mt-3 divide-y divide-uk-line" data-testid="question-scores">
              {scored.map((t, n) => (
                <li key={n} className="break-inside-avoid py-3">
                  <div className="flex items-start justify-between gap-3">
                    <p className="min-w-0 text-sm font-medium text-uk-heading">Q{t.number}{t.section ? ` · ${t.section}` : ""}{t.question ? `: ${t.question}` : ""}</p>
                    <span className="shrink-0 rounded-full bg-uk-surface-2 px-2.5 py-0.5 text-xs font-semibold tabular-nums text-uk-body">{typeof t.score === "number" ? `${t.score}/10` : "–"}</span>
                  </div>
                  {t.comment && <p className="mt-1 text-sm text-uk-body">{t.comment}</p>}
                </li>
              ))}
            </ol>
          </section>
        )}

        <div className="grid gap-5 md:grid-cols-2">
          <section className={card} aria-labelledby="mcq-h">
            <h2 id="mcq-h" className="font-heading text-base font-semibold text-uk-heading">Multiple-choice test</h2>
            {r.test && r.test.total ? (
              <p className="mt-2 text-sm text-uk-body" data-testid="mcq">
                <strong className="text-2xl tabular-nums text-uk-heading">{r.test.correct}</strong> of {r.test.total} correct ({Math.round((r.test.correct / r.test.total) * 100)}%)
              </p>
            ) : (
              <p className="mt-2 text-sm text-uk-muted">No multiple-choice test in this interview.</p>
            )}
          </section>
          <section className={card} aria-labelledby="flags-h">
            <h2 id="flags-h" className="flex items-center gap-2 font-heading text-base font-semibold text-uk-heading">
              <Flag className="h-5 w-5 text-uk-muted" /> Warnings
            </h2>
            <p className="mt-2 text-sm text-uk-body" data-testid="flags">
              {r.flags.count ? `${r.flags.count} warning${r.flags.count === 1 ? "" : "s"} recorded during the interview.` : "No warnings recorded during the interview."}
            </p>
            {r.flags.kinds.length > 0 && (
              <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-uk-body">{r.flags.kinds.map((k) => <li key={k.label}>{k.label}{k.count ? ` × ${k.count}` : ""}</li>)}</ul>
            )}
            <p className="mt-2 text-xs text-uk-muted">Warnings are signals to check, not proof of anything.</p>
          </section>
        </div>

        {r.recordings.length > 0 && (
          <section className={`${card} print:hidden`} aria-labelledby="rec-h">
            <h2 id="rec-h" className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
              <Video className="h-5 w-5 text-uk-muted" /> Recording
            </h2>
            <div className="mt-3 space-y-4">
              {r.recordings.map((s) => {
                const label = `Recording part ${s.segment + 1}`;
                return (
                  <figure key={s.segment}>
                    <figcaption className="mb-1 text-xs font-medium text-uk-body">{label}</figcaption>
                    <video controls preload="metadata" playsInline aria-label={label} className="w-full rounded-xl bg-black" src={`${self}/recording/${s.segment}`} />
                  </figure>
                );
              })}
            </div>
          </section>
        )}

        <section className={card} aria-labelledby="tr-h">
          <h2 id="tr-h" className="font-heading text-lg font-semibold text-uk-heading">Transcript</h2>
          {r.transcript.length ? (
            <ol className="mt-3 space-y-4" data-testid="transcript">
              {r.transcript.map((t, n) => (
                <li key={n} className={`break-inside-avoid ${t.followUp ? "ml-4 border-l-2 border-uk-line pl-3 sm:ml-6" : ""}`}>
                  <p className="text-xs font-semibold uppercase tracking-wide text-uk-muted">
                    {t.followUp ? `Q${t.number} follow-up` : `Q${t.number}`}
                    {t.section && !t.followUp ? ` · ${t.section}` : ""}
                    {typeof t.score === "number" && <span className="ml-2 normal-case tracking-normal text-uk-body">{t.score}/10</span>}
                  </p>
                  <p className="mt-1 text-sm font-medium text-uk-heading">{t.question}</p>
                  <p className={`mt-1 whitespace-pre-line rounded-lg px-3 py-2 text-sm ${t.answer ? "bg-uk-surface-2 text-uk-body" : "italic text-uk-muted"}`}>{t.answer || "No answer (skipped)."}</p>
                  {t.comment && <p className="mt-1 text-xs text-uk-muted">AI comment: {t.comment}</p>}
                </li>
              ))}
            </ol>
          ) : (
            <p className="mt-3 text-sm text-uk-muted">No transcript is available.</p>
          )}
        </section>

        <p className="text-center text-xs text-uk-muted">Shared by the Ukvalley HR team for this hiring decision only. Please do not forward this link.</p>
      </article>
    </Shell>
  );
}
