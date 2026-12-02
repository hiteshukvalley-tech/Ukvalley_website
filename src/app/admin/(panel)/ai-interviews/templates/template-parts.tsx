"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Check, CheckCircle2, CircleAlert, Eye, Loader2, Trash2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import type { AiInterviewSettings } from "@/lib/ai-interview/types";
import type { ApplyResult } from "@/lib/ai-interview/interview-templates-store";
import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX } from "@/lib/ai-interview/interview-templates";
import { Err, InterviewFields, submitWith } from "../settings/settings-form";
import { applyTemplateAction, deleteTemplateAction, saveTemplateAction, templateFromJobAction, type TemplateActionResult } from "./actions";

// Client parts of the Interview templates page: the editor, "Apply to jobs",
// delete, and "save a job's settings as a template".

const input = "mt-1 block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring aria-invalid:border-destructive";
const btn = "inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading disabled:opacity-50";

type Job = { slug: string; role: string; published: boolean; closed?: boolean; own: boolean };
const errorsOf = (s: TemplateActionResult | null) => (s && !s.ok && s.errors ? s.errors : {});

export function TemplateEditor({ id, name, description, base }: { id?: string; name: string; description: string; base: AiInterviewSettings }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(saveTemplateAction, null);
  useEffect(() => {
    if (!state) return;
    toast.result(state, "Saved.");
    if (state.ok) router.push("/admin/ai-interviews/templates");
  }, [state, router]);
  const e = errorsOf(state);
  return (
    <form onSubmit={submitWith(action)} noValidate className="space-y-4">
      {id && <input type="hidden" name="id" value={id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block text-sm font-medium text-uk-heading">
          Name
          <input name="name" defaultValue={name} maxLength={TEMPLATE_NAME_MAX} className={input} aria-invalid={!!e.name || undefined} required />
          <Err e={e} k="name" />
        </label>
        <label className="block text-sm font-medium text-uk-heading">
          Description (optional)
          <input name="description" defaultValue={description} maxLength={TEMPLATE_DESCRIPTION_MAX} className={input} aria-invalid={!!e.description || undefined} />
          <Err e={e} k="description" />
        </label>
      </div>
      <InterviewFields s={base} e={e} />
      {state && !state.ok && <p role="alert" className="text-sm text-destructive">{state.message}</p>}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={pending} className="h-10 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white disabled:opacity-60">
          {pending ? "Saving…" : id ? "Save template" : "Create template"}
        </button>
        <button type="button" onClick={() => router.push("/admin/ai-interviews/templates")} className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2">Cancel</button>
      </div>
    </form>
  );
}

export function DeleteTemplate({ id, name }: { id: string; name: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      className={`${btn} text-red-700 dark:text-red-300`}
      aria-label={`Delete ${name}`}
      disabled={pending}
      onClick={() =>
        start(async () => {
          if (!(await confirmDialog(`Delete this template? “${name}” is deleted. Jobs it was applied to keep their settings.`))) return;
          toast.result(await deleteTemplateAction(id), "Deleted.");
        })
      }
    >
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
      <span className="sr-only">Delete {name}</span>
    </button>
  );
}

/** The template's settings, shown with "Settings" on its card and before applying it. */
export function TemplateSettings({ summary }: { summary: string[] }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={btn} onClick={() => setOpen(!open)} aria-expanded={open}>
        <Eye className="h-3.5 w-3.5" /> {open ? "Hide settings" : "Settings"}
      </button>
      {open && <SummaryList summary={summary} className="w-full basis-full border-t border-uk-line pt-3" />}
    </>
  );
}

function SummaryList({ summary, className = "" }: { summary: string[]; className?: string }) {
  if (!summary.length) return <p className={`text-xs text-uk-muted ${className}`}>No settings: applying it changes nothing.</p>;
  return <ul className={`list-disc space-y-0.5 pl-5 text-xs text-uk-body ${className}`}>{summary.map((x) => <li key={x}>{x}</li>)}</ul>;
}

/** "Apply to jobs" (GrowthValley's ApplyDialog): pick the jobs, confirm what changes, see the results. */
export function ApplyTemplate({ id, name, jobs, summary }: { id: string; name: string; jobs: Job[]; summary: string[] }) {
  const [step, setStep] = useState<"closed" | "pick" | "confirm" | "done">("closed");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [result, setResult] = useState<ApplyResult | null>(null);
  const [pending, start] = useTransition();
  const toggle = (slug: string) =>
    setChosen((c) => {
      const n = new Set(c);
      if (n.has(slug)) n.delete(slug);
      else n.add(slug);
      return n;
    });
  const close = () => {
    setStep("closed");
    setResult(null);
    setChosen(new Set());
  };

  if (step === "closed") {
    return (
      <button type="button" className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-uk-blue px-2.5 text-xs font-semibold text-uk-white" onClick={() => setStep("pick")}>
        <Check className="h-3.5 w-3.5" /> Apply to jobs
      </button>
    );
  }
  const names = jobs.filter((j) => chosen.has(j.slug)).map((j) => j.role);
  const primary = "inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-3 text-sm font-semibold text-uk-white disabled:opacity-60";
  const secondary = "h-9 rounded-lg border border-uk-line px-3 text-sm text-uk-body hover:bg-uk-card";
  return (
    <div className="w-full basis-full rounded-xl border border-uk-line bg-uk-surface-2 p-4" role="group" aria-label={`Apply template: ${name}`}>
      <p className="text-sm font-semibold text-uk-heading">Apply template: {name}</p>
      {step === "pick" && (
        <>
          <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm text-uk-body">Choose the jobs to apply it to.</p>
            {jobs.length > 1 && (
              <button type="button" className="text-xs font-medium text-uk-blue hover:underline" onClick={() => setChosen(chosen.size === jobs.length ? new Set() : new Set(jobs.map((j) => j.slug)))}>
                {chosen.size === jobs.length ? "Select none" : "Select all"}
              </button>
            )}
          </div>
          {jobs.length === 0 && <p className="mt-2 text-sm text-uk-muted">No job openings yet.</p>}
          <ul className="mt-2 max-h-64 divide-y divide-uk-line overflow-y-auto rounded-lg border border-uk-line bg-uk-card" data-testid="apply-jobs">
            {jobs.map((j) => (
              <li key={j.slug}>
                <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-uk-surface-2">
                  <input type="checkbox" className="h-4 w-4 accent-[var(--uk-blue)]" checked={chosen.has(j.slug)} onChange={() => toggle(j.slug)} />
                  <span className="min-w-0 flex-1 text-uk-heading">{j.role}</span>
                  <span className="text-xs text-uk-muted">{j.published ? "Published" : j.closed ? "Closed" : "Draft"}{j.own ? " · own settings" : ""}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={close}>Cancel</button>
            <button type="button" className={primary} disabled={!chosen.size} onClick={() => setStep("confirm")} data-testid="apply-next">Continue ({chosen.size})</button>
          </div>
        </>
      )}
      {step === "confirm" && (
        <div className="mt-2 space-y-3" data-testid="apply-summary">
          <p className="text-sm text-uk-body">
            For <strong className="text-uk-heading">{names.join(", ")}</strong>, these settings are replaced by the template&apos;s:
          </p>
          <SummaryList summary={summary} className="rounded-lg border border-uk-line bg-uk-card p-3" />
          <p className="text-xs text-uk-muted">
            The template&apos;s interview settings replace these jobs&apos; own ones. Whether AI interviews are on is not changed. Only interviews sent from now on use the new settings.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={secondary} onClick={() => setStep("pick")}>Back</button>
            <button
              type="button"
              disabled={pending}
              className={primary}
              data-testid="apply-confirm"
              onClick={() =>
                start(async () => {
                  const r = await applyTemplateAction(id, [...chosen]);
                  toast.result(r, "Applied.");
                  if (r.result) {
                    setResult(r.result);
                    setStep("done");
                  }
                })
              }
            >
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Apply to {chosen.size} job{chosen.size === 1 ? "" : "s"}
            </button>
          </div>
        </div>
      )}
      {step === "done" && result && (
        <div className="mt-2 space-y-3" role="status" data-testid="apply-results">
          <p className="text-sm font-semibold text-uk-heading">
            {result.done} job{result.done === 1 ? "" : "s"} updated{result.skipped ? `, ${result.skipped} skipped` : ""}.
          </p>
          <ul className="space-y-1 text-sm">
            {result.results.map((r) => (
              <li key={r.slug} className="flex items-start gap-2">
                {r.ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
                <span><strong className="text-uk-heading">{r.title || "Unknown job"}</strong>: {r.message}</span>
              </li>
            ))}
          </ul>
          <button type="button" className={primary} onClick={close}>Done</button>
        </div>
      )}
    </div>
  );
}

export function FromJobForm({ jobs }: { jobs: Job[] }) {
  const router = useRouter();
  const [state, action, pending] = useActionState(templateFromJobAction, null);
  useEffect(() => {
    if (!state) return;
    toast.result(state, "Saved.");
    if (state.ok) router.refresh();
  }, [state, router]);
  const e = errorsOf(state);
  return (
    <form onSubmit={submitWith(action)} noValidate className="space-y-3">
      <label className="block text-sm font-medium text-uk-heading">
        Job opening
        <select name="careerSlug" defaultValue="" className={input} aria-invalid={!!e.careerSlug || undefined}>
          <option value="">Choose a job opening…</option>
          {jobs.map((j) => <option key={j.slug} value={j.slug}>{j.role}{j.own ? " (own settings)" : ""}</option>)}
        </select>
        <Err e={e} k="careerSlug" />
      </label>
      <label className="block text-sm font-medium text-uk-heading">
        Template name
        <input name="name" maxLength={TEMPLATE_NAME_MAX} className={input} aria-invalid={!!e.name || undefined} />
        <Err e={e} k="name" />
      </label>
      <button type="submit" disabled={pending} className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-60">
        {pending ? "Saving…" : "Save as template"}
      </button>
    </form>
  );
}
