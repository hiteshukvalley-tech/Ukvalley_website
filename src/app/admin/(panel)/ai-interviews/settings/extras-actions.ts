"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/db/client";
import { aiConfigured } from "@/lib/ai-interview/ai";
import { getQuestionSet, readQuestionSet, saveQuestionSet, type SetQuestion } from "@/lib/ai-interview/question-set-store";
import { settingsForJob } from "@/lib/ai-interview/settings-store";
import { audit } from "@/lib/ai-interview/store";
import { sectionNameOf, type ExperienceType } from "@/lib/ai-interview/types";

// Settings → Preview questions and a job's fixed question set (GrowthValley parity).

const AREA = "ai-interviews";
const SLUG = /^[a-z0-9-]{1,80}$/;
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export type PreviewData = {
  jobTitle: string;
  enabled: boolean;
  durationMinutes: number;
  difficulty: string;
  greeting: string;
  questions: { text: string; section: string; purpose: string; fromHr: boolean }[];
  mcq: { question: string; options: string[]; answer: number }[];
};

/** A sample plan from the saved settings (nothing is saved; one AI request). */
export async function previewQuestionsAction(careerSlug: string | null, type: ExperienceType): Promise<{ ok: true; data: PreviewData } | { ok: false; message: string }> {
  const me = await requireAdmin(AREA);
  if (!aiConfigured()) return { ok: false, message: "The AI is not set up: add the Anthropic API key in Site settings → API keys." };
  const slug = careerSlug && SLUG.test(careerSlug) ? careerSlug : null;
  try {
    const { previewPlan } = await import("@/lib/ai-interview/preview");
    const { plan, settings, jobTitle } = await previewPlan({ careerSlug: slug, experienceType: type === "experienced" ? "experienced" : "fresher", by: me.email, useFixed: true });
    const t = type === "experienced" ? settings.experienced : settings.fresher;
    return {
      ok: true,
      data: {
        jobTitle,
        enabled: settings.enabled,
        durationMinutes: settings.durationMinutes,
        difficulty: t.difficulty,
        greeting: plan.greeting,
        questions: plan.questions.map((q) => ({ text: q.text, section: sectionNameOf(q.section, settings), purpose: q.fromHr ? "" : q.intent, fromHr: !!q.fromHr })),
        mcq: plan.mcq.map((m) => ({ question: m.question, options: m.options, answer: m.correctIndex })),
      },
    };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export type QuestionSetView = {
  mode: "personal" | "fixed";
  questions: SetQuestion[];
  approvedBy: string;
  approvedAt: string | null;
  language: string;
  questionCount: number;
};

export async function loadQuestionSetAction(careerSlug: string): Promise<{ ok: true; data: QuestionSetView } | { ok: false; message: string }> {
  await requireAdmin(AREA);
  if (!SLUG.test(careerSlug)) return { ok: false, message: "Choose a job opening." };
  const [set, s] = await Promise.all([getQuestionSet(careerSlug), settingsForJob(careerSlug)]);
  return {
    ok: true,
    data: { mode: set?.mode ?? "personal", questions: set?.questions ?? [], approvedBy: set?.approvedBy ?? "", approvedAt: set?.approvedAt ? new Date(set.approvedAt).toISOString() : null, language: set?.language ?? s.language, questionCount: s.questionCount },
  };
}

/** "Generate draft": AI questions for the job (no resume); HR edits them before approving. */
export async function draftQuestionSetAction(careerSlug: string, type: "any" | ExperienceType): Promise<{ ok: true; questions: SetQuestion[] } | { ok: false; message: string }> {
  const me = await requireAdmin(AREA);
  if (!SLUG.test(careerSlug)) return { ok: false, message: "Choose a job opening." };
  if (!aiConfigured()) return { ok: false, message: "The AI is not set up: add the Anthropic API key in Site settings → API keys." };
  try {
    const { previewPlan } = await import("@/lib/ai-interview/preview");
    const { plan } = await previewPlan({ careerSlug, experienceType: type === "experienced" ? "experienced" : "fresher", by: me.email });
    return { ok: true, questions: plan.questions.map((q) => ({ section: q.section, text: q.text.slice(0, 400), purpose: q.fromHr ? "" : q.intent.slice(0, 300), ...(q.fromHr ? { custom: true } : {}) })) };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

/** "Approve and save": the set (and its mode) with the approver and date. */
export async function saveQuestionSetAction(
  careerSlug: string,
  input: { mode: string; questions: SetQuestion[] }
): Promise<{ ok: true; message: string; data: QuestionSetView } | { ok: false; message: string; errors?: Record<string, string> }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return { ok: false, message: "The database is not configured (MONGODB_URI)." };
  if (!SLUG.test(careerSlug)) return { ok: false, message: "Choose a job opening." };
  const { value, errors } = readQuestionSet(input);
  if (Object.keys(errors).length) return { ok: false, message: "Please fix the highlighted questions.", errors };
  try {
    const s = await settingsForJob(careerSlug);
    const saved = await saveQuestionSet(careerSlug, value, s.language, me.email);
    await audit({ interviewId: "settings", applicationId: "", candidateName: careerSlug, action: "question_set_approved", by: me.email, detail: `${value.mode}, ${value.questions.length} questions` });
    revalidatePath("/admin/ai-interviews/settings");
    return {
      ok: true,
      message: value.mode === "fixed" ? "Question set approved and saved: new interviews for this job use it." : "Saved: this job uses personal questions.",
      data: { ...saved, approvedAt: saved.approvedAt.toISOString(), questionCount: s.questionCount },
    };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}
