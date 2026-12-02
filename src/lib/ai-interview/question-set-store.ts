import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { SECTION_KEYS, type SectionKey } from "./types";
import type { InterviewQuestion } from "./store";

// A job's fixed core question set (GrowthValley's AiQuestionSet): "Personal" =
// the AI writes questions for each candidate; "Fixed" = every candidate for the
// job gets the same approved questions word for word (follow-ups stay personal).
// Stored next to the job's settings in "aiInterviewSettings" as _id "qset:<careerSlug>".

export const QUESTION_SET_MAX = 30;
export const QS_TEXT_MAX = 400;
export const QS_PURPOSE_MAX = 300;

export type QuestionSetMode = "personal" | "fixed";
export type SetQuestion = { section: SectionKey; text: string; purpose: string; custom?: boolean };
export type QuestionSet = { mode: QuestionSetMode; questions: SetQuestion[]; language: string; approvedBy: string; approvedAt: Date };

type Doc = QuestionSet & { _id: string; careerSlug: string };
const col = () => getDb().collection<Doc>("aiInterviewSettings");
const key = (slug: string) => `qset:${slug}`;

export async function getQuestionSet(careerSlug: string | null | undefined): Promise<QuestionSet | null> {
  if (!careerSlug || !hasDatabaseUrl()) return null;
  try {
    const d = await col().findOne({ _id: key(careerSlug) });
    if (!d) return null;
    return { mode: d.mode === "fixed" ? "fixed" : "personal", questions: d.questions ?? [], language: d.language ?? "", approvedBy: d.approvedBy ?? "", approvedAt: d.approvedAt };
  } catch {
    return null;
  }
}

/** Checks and tidies what HR sends; errors by field ("questions.3"). */
export function readQuestionSet(input: unknown): { value: { mode: QuestionSetMode; questions: SetQuestion[] }; errors: Record<string, string> } {
  const e: Record<string, string> = {};
  const o = (input ?? {}) as { mode?: unknown; questions?: unknown };
  const mode: QuestionSetMode = o.mode === "fixed" ? "fixed" : "personal";
  const list = Array.isArray(o.questions) ? o.questions.slice(0, QUESTION_SET_MAX + 1) : [];
  if (list.length > QUESTION_SET_MAX) e.questions = `Up to ${QUESTION_SET_MAX} questions.`;
  const questions: SetQuestion[] = [];
  list.slice(0, QUESTION_SET_MAX).forEach((raw, n) => {
    const q = (raw ?? {}) as Record<string, unknown>;
    const text = String(q.text ?? "").replace(/\s+/g, " ").trim();
    const purpose = String(q.purpose ?? "").replace(/\s+/g, " ").trim().slice(0, QS_PURPOSE_MAX);
    const section = (SECTION_KEYS as readonly string[]).includes(String(q.section)) ? (q.section as SectionKey) : null;
    if (!text && !purpose) return;
    if (text.length < 5) e[`questions.${n}`] = `Question ${n + 1}: write at least 5 characters.`;
    else if (text.length > QS_TEXT_MAX) e[`questions.${n}`] = `Question ${n + 1}: keep it under ${QS_TEXT_MAX} characters.`;
    else if (!section) e[`questions.${n}`] = `Question ${n + 1}: choose one of the interview sections.`;
    else questions.push({ section, text, purpose, ...(q.custom === true ? { custom: true } : {}) });
  });
  if (mode === "fixed" && !questions.length && !Object.keys(e).length) e.questions = "Add at least one question for a fixed set.";
  return { value: { mode, questions }, errors: e };
}

export async function saveQuestionSet(careerSlug: string, value: { mode: QuestionSetMode; questions: SetQuestion[] }, language: string, by: string): Promise<QuestionSet> {
  const doc: QuestionSet = { ...value, language, approvedBy: by, approvedAt: new Date() };
  await col().updateOne({ _id: key(careerSlug) }, { $set: { ...doc, careerSlug } }, { upsert: true });
  return doc;
}

/** Slugs of jobs with a fixed set in use (for "· Fixed question set" in the job list). */
export async function fixedSetSlugs(): Promise<Set<string>> {
  if (!hasDatabaseUrl()) return new Set();
  try {
    const docs = await col().find({ _id: { $regex: "^qset:" }, mode: "fixed", "questions.0": { $exists: true } }, { projection: { careerSlug: 1 } }).toArray();
    return new Set(docs.map((d) => d.careerSlug));
  } catch {
    return new Set();
  }
}

/**
 * The read hook for the question planner: the job's approved fixed questions
 * (in order, as InterviewQuestion without ids), or null when the job uses
 * personal questions. HR's own questions inside the set keep `fromHr`.
 */
export async function fixedQuestionsFor(careerSlug: string | null | undefined): Promise<Omit<InterviewQuestion, "id">[] | null> {
  return (await fixedSetFor(careerSlug))?.questions ?? null;
}

/**
 * The job's approved fixed set with its version (GrowthValley's fixedSetOf: the approval time), or
 * null. The version keys the shared test: candidates with the same set (and language and test size)
 * answer the same multiple-choice test.
 */
export async function fixedSetFor(careerSlug: string | null | undefined): Promise<{ version: string; questions: Omit<InterviewQuestion, "id">[] } | null> {
  const set = await getQuestionSet(careerSlug);
  return fixedSetOf(set);
}

/** fixedSetFor() for a set already read (pure). */
export function fixedSetOf(set: QuestionSet | null | undefined): { version: string; questions: Omit<InterviewQuestion, "id">[] } | null {
  if (!set || set.mode !== "fixed" || !set.questions.length) return null;
  const at = set.approvedAt ? new Date(set.approvedAt) : null;
  return {
    version: at && Number.isFinite(at.getTime()) ? at.toISOString() : "fixed",
    questions: set.questions.map((q) => ({
      section: q.section,
      text: q.text,
      intent: q.purpose || "A fixed question approved by HR for this job. A strong answer is specific, relevant to this job and backed by an example.",
      fixed: true,
      ...(q.custom ? { fromHr: true } : {}),
    })),
  };
}
