import "server-only";
import { AiError, aiConfigured, askAboutInterview } from "./ai";
import { makeLimiter } from "./rate-limit";
import { audit, getInterview, updateInterview, type AskEntry } from "./store";
import { criteriaRowsOf, recommendationLabel } from "./types";

// "Ask AI about this candidate" (GrowthValley v3). Server-only. Each question
// is one Claude request: 30 an hour per HR user; the last 50 are kept on the
// interview.

export const ASK_MAX = 500;
export const MAX_ASK_LOG = 50;
const perUser = makeLimiter(60 * 60_000, 30);
const clip = (s: string | undefined, max: number) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export async function askAboutCandidate(id: string, rawQuestion: string, by: string): Promise<AskEntry> {
  const question = String(rawQuestion ?? "").replace(/\r\n?/g, "\n").trim();
  if (!question) throw new Error("Type your question about the candidate.");
  if (question.length > ASK_MAX) throw new Error(`Keep the question under ${ASK_MAX} characters.`);
  const i = await getInterview(id);
  if (!i) throw new Error("That interview no longer exists.");
  if (!aiConfigured()) throw new Error("The AI is not set up yet. An admin can add the Claude API key in Site settings → API keys.");
  if (!i.answers.some((a) => !a.skipped && a.text.trim())) throw new Error("The candidate has not answered any question yet, so there is nothing to ask about.");
  if (perUser(by)) throw new Error("You have asked the AI 30 questions in the last hour. Please wait a while.");
  const r = i.evaluation.result;
  const mcq = i.mcq;
  const test = mcq?.submittedAt
    ? `Multiple-choice test: ${mcq.questions.filter((q) => mcq.answers?.[q.id] === q.correctIndex).length} of ${mcq.questions.length} correct (${mcq.score ?? 0}%).`
    : null;
  const evaluation = r
    ? [
        `AI evaluation (a suggestion for HR): ${r.overall}/100, ${recommendationLabel[r.recommendation]}.`,
        ...criteriaRowsOf(i.config).map(({ key: k, label }) => `- ${label}: ${r.criteria[k]?.score ?? "-"}/100. ${clip(r.criteria[k]?.evidence, 400)}`),
        r.summary && `Summary: ${clip(r.summary, 1500)}`,
        r.strengths.length && `Strengths: ${r.strengths.map((x) => clip(x, 300)).join(" ")}`,
        r.weaknesses.length && `Concerns: ${r.weaknesses.map((x) => clip(x, 300)).join(" ")}`,
      ].filter(Boolean).join("\n")
    : null;
  let out;
  try {
    out = await askAboutInterview({ position: i.position, experienceType: i.experienceType, config: i.config, questions
: i.questions, answers: i.answers, test, evaluation, question });
  } catch (e) {
    throw new Error(e instanceof AiError ? `The AI is not available: ${e.message}` : "The AI could not answer right now. Please try again.");
  }
  const entry: AskEntry = { question, answer: out.answer, citations: out.citations, by, at: new Date() };
  await updateInterview(id, { $push: { askLog: { $each: [entry], $slice: -MAX_ASK_LOG } } });
  await audit({ interviewId: id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "ask_ai", by, detail: question.slice(0, 200) });
  return entry;
}
