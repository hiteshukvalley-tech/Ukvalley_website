"use client";

import { useEffect, useState } from "react";
import { ArrowDown, ArrowUp, CircleAlert, Loader2, Plus, ShieldCheck, Sparkles, Trash2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { SECTION_KEYS, languageNameOf, languageOf, sectionLabel, type SectionKey } from "@/lib/ai-interview/types";
import { draftQuestionSetAction, loadQuestionSetAction, saveQuestionSetAction, type QuestionSetView } from "./extras-actions";

// A job's fixed core question set (GrowthValley's AiQuestionSet): "Personal" = the AI
// writes questions for each candidate; "Fixed" = every candidate gets the same approved
// questions, word for word (follow-ups stay personal). Saved on its own ("Approve and save").

const MAX = 30;
type Q = { section: SectionKey; text: string; purpose: string; custom?: boolean };
const tidy = (qs: Q[] | undefined): Q[] => (qs ?? []).map((q) => ({ section: q.section, text: q.text ?? "", purpose: q.purpose ?? "", ...(q.custom ? { custom: true } : {}) }));
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const input = "block w-full rounded-lg border border-input bg-transparent px-3 py-2 text-sm text-uk-body outline-none focus-visible:border-ring";
const ghost = "inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs text-uk-body hover:bg-uk-surface-2 disabled:opacity-40";
const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" });

export function QuestionSet({ careerSlug }: { careerSlug: string }) {
  const [view, setView] = useState<QuestionSetView | null>(null);
  const [error, setError] = useState("");
  const [mode, setMode] = useState<"personal" | "fixed">("personal");
  const [questions, setQuestions] = useState<Q[]>([]);
  const [type, setType] = useState<"any" | "fresher" | "experienced">("any");
  const [busy, setBusy] = useState<"" | "generate" | "save">("");
  const [errors, setErrors] = useState<Record<string, string>>({});

  const take = (v: QuestionSetView) => {
    setView(v);
    setMode(v.mode);
    setQuestions(tidy(v.questions));
    setErrors({});
  };
  useEffect(() => {
    loadQuestionSetAction(careerSlug)
      .then((r) => (r.ok ? take(r.data) : setError(r.message)))
      .catch(() => setError("Could not load the question set."));
  }, [careerSlug]);

  if (error) return <p role="alert" className="text-sm text-destructive">Question set: {error}</p>;
  if (!view) return <p className="flex items-center gap-2 text-sm text-uk-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading the question set…</p>;

  const saved = { mode: view.mode, questions: tidy(view.questions) };
  const dirty = !same(saved, { mode, questions });
  const update = (i: number, patch: Partial<Q>) => setQuestions((l) => l.map((q, j) => (j === i ? { ...q, ...patch } : q)));
  const move = (i: number, d: number) =>
    setQuestions((l) => {
      const next = [...l];
      [next[i], next[i + d]] = [next[i + d], next[i]];
      return next;
    });

  const generate = async () => {
    if (questions.length && !(await confirmDialog("Replace the questions? The questions in the list are replaced with a new draft from AI."))) return;
    setBusy("generate");
    setErrors({});
    try {
      const r = await draftQuestionSetAction(careerSlug, type);
      if (r.ok) {
        setQuestions(tidy(r.questions));
        toast.success("Draft ready: check and edit it, then approve and save.");
      } else toast.error(r.message);
    } catch {
      toast.error("Could not write the draft. Please try again.");
    } finally {
      setBusy("");
    }
  };
  const save = async () => {
    setBusy("save");
    setErrors({});
    try {
      const r = await saveQuestionSetAction(careerSlug, { mode, questions: questions.map((q) => ({ ...q, text: q.text.trim(), purpose: q.purpose.trim() })) });
      if (r.ok) {
        take(r.data);
        toast.success(r.message);
      } else {
        setErrors(r.errors ?? {});
        toast.error(r.message);
      }
    } catch {
      toast.error("Could not save. Please try again.");
    } finally {
      setBusy("");
    }
  };

  return (
    <div className="space-y-4" data-testid="question-set">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-uk-heading">Questions for this job</h3>
          <p className="mt-0.5 max-w-xl text-xs text-uk-muted">Personal: the AI writes questions for each candidate from the job and their resume. Fixed: every candidate gets the same approved questions word for word, so answers are easy to compare (follow-up questions stay personal).</p>
        </div>
        <div className="inline-flex rounded-lg border border-uk-line p-0.5" role="radiogroup" aria-label="Question mode">
          {(["personal", "fixed"] as const).map((v) => (
            <button key={v} type="button" role="radio" aria-checked={mode === v} onClick={() => setMode(v)} className={`rounded-md px-3 py-1.5 text-sm font-semibold ${mode === v ? "bg-uk-blue text-uk-white" : "text-uk-body hover:bg-uk-surface-2"}`}>
              {v === "personal" ? "Personal" : "Fixed"}
            </button>
          ))}
        </div>
      </div>

      {mode === "fixed" && dirty && (
        <p className="flex items-start gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" /> Not approved yet: interviews keep using {view.mode === "fixed" ? "the previously approved set" : "personal questions"} until you approve and save.
        </p>
      )}
      {view.approvedAt && (
        <p className="flex flex-wrap items-center gap-x-2 text-xs text-uk-body" data-testid="question-set-approved">
          <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
          {view.mode === "fixed" ? "Fixed set" : "Saved set (personal mode)"} approved by <strong>{view.approvedBy || "HR"}</strong> on {when(view.approvedAt)}
          {view.language && <span>· for {languageNameOf[languageOf(view.language)]} interviews</span>}
          <span>· now: {view.mode === "fixed" && view.questions.length ? "fixed questions in use" : "personal questions in use"}</span>
        </p>
      )}

      {(mode === "fixed" || questions.length > 0) && (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-medium text-uk-muted">
              Draft for
              <select className={`${input} mt-1 h-9 py-1`} value={type} onChange={(e) => setType(e.target.value as typeof type)}>
                <option value="any">Any candidate</option>
                <option value="fresher">Freshers</option>
                <option value="experienced">Experienced</option>
              </select>
            </label>
            <button type="button" disabled={!!busy} onClick={generate} data-testid="qs-generate" className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body hover:bg-uk-surface-2 disabled:opacity-50">
              {busy === "generate" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />} {busy === "generate" ? "Writing the draft…" : "Generate draft"}
            </button>
            <span className="text-xs text-uk-muted">{busy === "generate" ? "This can take about 20 seconds." : `${view.questionCount} questions in ${languageNameOf[languageOf(view.language)]}; the job and HR questions are used, no resume.`}</span>
          </div>
          {errors.questions && <p role="alert" className="text-sm text-destructive">{errors.questions}</p>}
          <ol className="space-y-3" data-testid="qs-list">
            {questions.map((q, i) => (
              <li key={i} className="rounded-lg border border-uk-line p-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-uk-muted">Q{i + 1}</span>
                  {q.custom && <span className="inline-flex rounded-full bg-uk-blue/10 px-2 py-0.5 text-[11px] font-semibold text-uk-blue">HR&apos;s question</span>}
                  <label className="sr-only" htmlFor={`qs-sec-${i}`}>Section of question {i + 1}</label>
                  <select id={`qs-sec-${i}`} className={`${input} h-8 w-auto py-0 text-xs`} value={q.section} onChange={(e) => update(i, { section: e.target.value as SectionKey })}>
                    {SECTION_KEYS.map((k) => <option key={k} value={k}>{sectionLabel[k]}</option>)}
                  </select>
                  <span className="ml-auto flex gap-1">
                    <button type="button" className={ghost} aria-label={`Move question ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}><ArrowUp className="h-3.5 w-3.5" /></button>
                    <button type="button" className={ghost} aria-label={`Move question ${i + 1} down`} disabled={i === questions.length - 1} onClick={() => move(i, 1)}><ArrowDown className="h-3.5 w-3.5" /></button>
                    <button type="button" className={ghost} aria-label={`Remove question ${i + 1}`} onClick={() => setQuestions((l) => l.filter((_, j) => j !== i))}><Trash2 className="h-3.5 w-3.5" /></button>
                  </span>
                </div>
                <label className="sr-only" htmlFor={`qs-text-${i}`}>Question {i + 1}</label>
                <textarea id={`qs-text-${i}`} rows={2} maxLength={400} className={`${input} mt-2`} value={q.text} placeholder="The question, as the AI will ask it" onChange={(e) => update(i, { text: e.target.value })} />
                <label className="sr-only" htmlFor={`qs-purpose-${i}`}>What question {i + 1} looks for</label>
                <input id={`qs-purpose-${i}`} maxLength={300} className={`${input} mt-2 text-xs`} value={q.purpose} placeholder="What it looks for (optional, for HR)" onChange={(e) => update(i, { purpose: e.target.value })} />
                {errors[`questions.${i}`] && <p role="alert" className="mt-1 text-xs text-destructive">{errors[`questions.${i}`]}</p>}
              </li>
            ))}
          </ol>
          {questions.length < MAX && (
            <button type="button" className={ghost} onClick={() => setQuestions((l) => [...l, { section: "job_specific", text: "", purpose: "" }])}><Plus className="h-3.5 w-3.5" /> Add a question</button>
          )}
        </>
      )}

      <div className="flex flex-wrap items-center gap-3 border-t border-uk-line pt-3">
        <button type="button" onClick={save} data-testid="qs-approve" disabled={!!busy || (!dirty && !!view.approvedAt) || (mode === "fixed" && !questions.some((q) => q.text.trim()))} className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white disabled:opacity-50">
          {busy === "save" ? <Loader2 className="h-4 w-4 animate-spin" /> : <ShieldCheck className="h-4 w-4" />} Approve and save
        </button>
        <span className="text-xs text-uk-muted">{dirty ? "Unsaved changes to the questions." : "Saved separately from the other settings below."} Applies to interviews sent from now on.</span>
      </div>
    </div>
  );
}
