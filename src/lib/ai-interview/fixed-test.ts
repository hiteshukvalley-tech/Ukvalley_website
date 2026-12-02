// GrowthValley's shared test for a fixed question set (aiInterviewEngine.js reusableMcq): a job
// with an approved fixed set writes its multiple-choice test once, and every later candidate with
// the same set, language and test size answers that same test. Pure (unit-tested).

type TestQuestion = { id: string; question: string; options: string[]; correctIndex: number; topic: string };

/** The test to reuse when it is complete and well formed (exactly `count` questions, 4 options, one answer each), else null. */
export function reusableTest(list: readonly TestQuestion[] | null | undefined, count: number): TestQuestion[] | null {
  if (!Array.isArray(list) || count <= 0 || list.length !== count) return null;
  const ok = list.every(
    (m) => m && typeof m.id === "string" && typeof m.question === "string" && Array.isArray(m.options) && m.options.length === 4 && Number.isInteger(m.correctIndex) && m.correctIndex >= 0 && m.correctIndex <= 3
  );
  return ok ? list.map((m) => ({ id: m.id, question: m.question, options: [...m.options], correctIndex: m.correctIndex, topic: m.topic ?? "" })) : null;
}
