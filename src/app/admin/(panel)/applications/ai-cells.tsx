"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "@/components/site/intent-link";
import { CircleAlert, CircleCheck, Clock, Play, X } from "lucide-react";
import { RecordingVideo } from "../ai-interviews/[id]/recording-player";
import {
  AI_DECISION_LABELS, AI_RESULT_FILTER_LABELS, aiBadgeText, aiMinValue, aiStatusLabel, aiTitle, mmss, type AiSummary,
} from "@/lib/applications-ai-shared";
import type { Stage } from "@/lib/applications-ai";

// The AI interview, recording and stage cells / badges of the applicant lists (as GrowthValley's
// lib/applicationAi.jsx and the StageBadge of components/HiringJourney.jsx).

const scored = (ai: AiSummary) => ai.scoring !== null;

/** Table cell: the score (or the interview's status) linking to the AI interview. */
export function AiInterviewCell({ ai }: { ai: AiSummary | null }) {
  if (!ai) return <span className="text-xs text-uk-muted">No AI interview</span>;
  const below = typeof ai.score === "number" && typeof ai.passing === "number" && ai.score < ai.passing;
  return (
    <Link href={`/admin/ai-interviews/${ai.id}`} className="inline-flex items-start gap-2 hover:underline" title={aiTitle(ai) || "Open the AI interview"}>
      <span>
        {scored(ai) && typeof ai.score === "number" ? (
          <span className="inline-flex items-center gap-2">
            <span className="font-heading text-sm font-bold tabular-nums text-uk-heading">{ai.score}</span>
            <span className="h-1.5 w-12 overflow-hidden rounded-full bg-uk-surface-2" aria-hidden>
              <span className={`block h-full rounded-full ${below ? "bg-uk-muted" : "bg-uk-blue"}`} style={{ width: `${Math.max(2, Math.min(100, ai.score))}%` }} />
            </span>
          </span>
        ) : ai.scoring === "pending" || ai.scoring === "running" ? (
          <span className="text-xs text-uk-muted">Scoring…</span>
        ) : ai.scoring === "failed" ? (
          <span className="text-xs text-red-700 dark:text-red-300">Scoring failed</span>
        ) : (
          <span className="inline-flex rounded-full bg-uk-surface-2 px-2 py-0.5 text-xs font-semibold text-uk-body">{aiStatusLabel(ai.status)}</span>
        )}
        {ai.decision && <span className="block text-xs text-uk-muted">HR: {AI_DECISION_LABELS[ai.decision] ?? ai.decision}</span>}
      </span>
      {ai.needsReview && <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Needs review</span>}
    </Link>
  );
}

const BADGE_CLS: Record<string, string> = {
  pass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
  fail: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
  insufficient: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
};

/** Small badge for the grid cards (the card itself is a link, so this is not one). */
export function AiScoreBadge({ ai }: { ai: AiSummary | null }) {
  if (!ai) return null;
  return (
    <span
      className={`inline-block max-w-full truncate whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold tabular-nums ${(ai.result && BADGE_CLS[ai.result]) || "bg-uk-surface-3 text-uk-body"}`}
      title={[ai.result && AI_RESULT_FILTER_LABELS[ai.result], aiTitle(ai)].filter(Boolean).join(" · ") || undefined}
    >
      {aiBadgeText(ai)}
    </span>
  );
}

/** Small badge for the grid cards ("▶ 12:34"; the card opens the application). */
export function RecordingBadge({ ai }: { ai: AiSummary | null }) {
  if (!ai?.recording?.parts) return null;
  return (
    <span className="inline-flex max-w-full items-center gap-1 whitespace-nowrap rounded-full bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-700 dark:text-sky-300" title="AI interview recording: watch it on the application page" data-testid="recording-badge">
      <Play className="h-2.5 w-2.5" /> {ai.recording.durationMs ? mmss(ai.recording.durationMs) : "Video"}
    </span>
  );
}

/**
 * Table cell: "▶ Watch (m:ss)" opening the recording in a window (all parts, played right there),
 * "No recording" for an AI interview without one, nothing when there was no AI interview.
 */
export function RecordingCell({ ai, name }: { ai: AiSummary | null; name: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);
  if (!ai) return null;
  const rec = ai.recording;
  if (!rec?.parts) return <span className="text-xs text-uk-muted">No recording</span>;
  return (
    <>
      <button
        type="button"
        className="inline-flex items-center gap-1 whitespace-nowrap rounded-md text-xs font-semibold text-uk-blue hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
        onClick={() => setOpen(true)}
        data-testid="watch-recording"
        title={rec.parts > 1 ? `${rec.parts} parts` : "Watch the AI interview recording"}
      >
        <Play className="h-3 w-3" /> Watch{rec.durationMs ? ` (${mmss(rec.durationMs)})` : ""}
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onPointerDown={(e) => e.target === e.currentTarget && setOpen(false)}>
            <div role="dialog" aria-modal="true" aria-label={`AI interview recording · ${name}`} data-lenis-prevent className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-uk-line bg-uk-card p-5 shadow-xl">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 className="font-heading text-lg font-semibold text-uk-heading">AI interview recording{name ? ` · ${name}` : ""}</h2>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-4">
                {rec.segments.map((s, i) => (
                  <div key={s}>
                    {rec.parts > 1 && <p className="mb-1 text-xs font-semibold text-uk-muted">Part {i + 1}</p>}
                    <RecordingVideo segment={s} src={`/admin/ai-interviews/${ai.id}/recording/${s}`} />
                  </div>
                ))}
              </div>
              <p className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-sm">
                <Link href={`/admin/ai-interviews/${ai.id}#transcript`} className="font-semibold text-uk-blue hover:underline">Transcript</Link>
                <Link href={`/admin/ai-interviews/${ai.id}`} className="font-semibold text-uk-blue hover:underline">Full AI interview page</Link>
              </p>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}

const LOOK: Record<Stage["state"], { cls: string; icon?: React.ReactNode }> = {
  done: { cls: "border-emerald-500/40 text-emerald-800 dark:text-emerald-200", icon: <CircleCheck className="h-3 w-3 shrink-0" /> },
  current: { cls: "border-uk-blue/40 text-uk-blue", icon: <Clock className="h-3 w-3 shrink-0" /> },
  waiting: { cls: "border-amber-500/40 text-amber-800 dark:text-amber-200", icon: <Clock className="h-3 w-3 shrink-0" /> },
  problem: { cls: "border-red-500/40 text-red-700 dark:text-red-300", icon: <CircleAlert className="h-3 w-3 shrink-0" /> },
  skipped: { cls: "border-uk-line text-uk-muted" },
  todo: { cls: "border-uk-line text-uk-muted" },
};

/** Where the applicant is in the hiring journey, in a few words. */
export function StageBadge({ stage }: { stage: Stage | null }) {
  if (!stage?.label) return <span className="text-uk-muted">—</span>;
  const look = LOOK[stage.state] ?? LOOK.todo;
  return (
    <span className={`inline-flex min-w-0 max-w-[min(16rem,100%)] items-center gap-1 rounded-md border px-2 py-0.5 text-xs ${look.cls}`} title={stage.label}>
      {look.icon}
      <span className="truncate">{stage.label}</span>
    </span>
  );
}

/** A dropdown of the search form that applies as soon as a value is picked. */
export function AutoSubmitSelect({
  id, name, value, label, options, highlight = true,
}: {
  /** the select's id, for its (screen-reader) label */
  id: string;
  name: string;
  value: string;
  label: string;
  options: readonly { value: string; label: string }[];
  highlight?: boolean;
}) {
  // A real <label> (visually hidden), as GrowthValley's filter bar.
  return (
    <>
    <label className="sr-only" htmlFor={id}>{label}</label>
    <select
      id={id}
      name={name}
      defaultValue={value}
      onChange={(e) => e.currentTarget.form?.requestSubmit()}
      className={`h-10 rounded-lg border bg-uk-card px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ${
        highlight && value ? "border-uk-blue/60 text-uk-heading" : "border-input text-uk-body"
      }`}
    >
      {options.map((o) => (
        <option key={o.value} value={o.value}>{o.label}</option>
      ))}
    </select>
    </>
  );
}

/**
 * "AI score from" (the list's filter form): applies with Search / Enter, and when the box is left
 * with a changed value (as GrowthValley). The value is a whole number 0–100.
 */
export function AiMinInput({ value }: { value: string }) {
  return (
    <input
      type="number"
      name="aiMin"
      min={0}
      max={100}
      step={1}
      inputMode="numeric"
      placeholder="0"
      defaultValue={value}
      aria-label="Minimum AI interview score (0 to 100)"
      onBlur={(e) => {
        const el = e.currentTarget;
        const next = aiMinValue(el.value);
        el.value = next;
        // 0 means "any", as the address reads it.
        if ((next === "0" ? "" : next) !== value) el.form?.requestSubmit();
      }}
      className={`h-10 w-20 rounded-lg border bg-transparent px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 ${value ? "border-uk-blue/60" : "border-input"}`}
    />
  );
}
