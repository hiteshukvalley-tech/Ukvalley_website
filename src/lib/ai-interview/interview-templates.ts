// Interview templates (GrowthValley v3): named sets of interview settings HR
// applies to one or many job openings at once. A template carries the
// interview part of a job's override (what InterviewFields edits), never the
// job's on/off switch. Three built-in presets exist and can't be changed.
// Pure and import-free apart from types, so the unit tests can use it.

import {
  DEFAULT_EXPERIENCED_TEMPLATE, DEFAULT_FRESHER_TEMPLATE,
  type AiInterviewSettings, type JobOverride,
} from "./types.ts";

/** Settings a template may carry (a job override's, without the switch). */
export const TEMPLATE_FIELDS = [
  "durationMinutes", "questionCount", "maxFollowUps", "sectionWeights", "criteriaWeights", "passingScore",
  // The named "Interview sections" and "Scoring" rows (GrowthValley's editable rows) that go with the weights.
  "sectionRows", "criteriaRows",
  "fresher", "experienced", "technicalCategories", "mustAskQuestions", "mcqEnabled", "mcqCount", "mcqMinutes", "mcqWeight", "language",
  // GrowthValley's template fields too: "Extra days a candidate may add" and the reminders.
  "selfExtendDays", "reminderHoursBeforeDeadline", "continueReminder", "inactiveMinutes",
  // GrowthValley's "Starts allowed" (maxResumes follows it).
  "maxStarts", "maxResumes",
] as const satisfies readonly (keyof AiInterviewSettings)[];
export type TemplateField = (typeof TEMPLATE_FIELDS)[number];
export type TemplateConfig = Partial<Pick<AiInterviewSettings, TemplateField>>;

export const TEMPLATE_NAME_MAX = 80;
export const TEMPLATE_DESCRIPTION_MAX = 500;
export const TEMPLATES_MAX = 100;

export type InterviewTemplate = {
  id: string;
  name: string;
  description: string;
  config: TemplateConfig;
  builtIn: boolean;
  builtInKey: string | null;
  createdBy: string;
  updatedBy: string;
  createdAt: Date;
  updatedAt: Date;
};

/** The template's settings that may be written to a job (unknown, empty and excluded fields dropped). */
export function templateOverride(config: unknown): TemplateConfig {
  if (!config || typeof config !== "object") return {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(config as Record<string, unknown>)) {
    if ((TEMPLATE_FIELDS as readonly string[]).includes(k) && v !== null && v !== undefined) out[k] = v;
  }
  return out as TemplateConfig;
}

/**
 * The job's override after applying a template: the template's fields replace
 * the job's (nested weights and question plans key by key), everything else
 * (the on/off switch, fields the template leaves out) stays.
 */
export function mergeTemplateIntoOverride(current: JobOverride | null | undefined, config: TemplateConfig): JobOverride {
  const base: JobOverride = { ...(current ?? {}) };
  const t = templateOverride(config);
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(t)) {
    const was = (base as Record<string, unknown>)[k];
    // Weights replace the job's as a whole: the rows can have other keys (sections HR added or removed).
    const whole = k === "sectionWeights" || k === "criteriaWeights";
    out[k] = !whole && v && typeof v === "object" && !Array.isArray(v) && was && typeof was === "object" && !Array.isArray(was) ? { ...was, ...v } : v;
  }
  // A template with weights but no rows (the built-in presets, older templates): the job's old rows no longer apply.
  if (t.sectionWeights && !t.sectionRows) delete out.sectionRows;
  if (t.criteriaWeights && !t.criteriaRows) delete out.criteriaRows;
  return out as JobOverride;
}

const guidance = (base: string, focus: string) => `${base} ${focus}`.trim();

export const BUILT_IN_TEMPLATES: { builtInKey: string; name: string; description: string; config: TemplateConfig }[] = [
  {
    builtInKey: "fresher_technical",
    name: "Fresher – technical",
    description: "Entry-level technical roles: fundamentals, academic and personal projects, learning ability. Easy questions and a short test.",
    config: {
      questionCount: 10,
      durationMinutes: 25,
      sectionWeights: { intro: 15, technical: 30, problem_solving: 25, job_specific: 10, experience: 10, behavioral: 10 },
      criteriaWeights: { technical: 30, problem_solving: 25, communication: 15, job_knowledge: 10, practical_experience: 5, behavioral: 15 },
      passingScore: 55,
      mcqEnabled: true,
      mcqCount: 5,
      mcqMinutes: 5,
      fresher: {
        ...DEFAULT_FRESHER_TEMPLATE,
        difficulty: "easy",
        guidance: guidance(DEFAULT_FRESHER_TEMPLATE.guidance, "Fundamentals of the role, what they built in college or personal projects, how they learn new things."),
      },
      experienced: { ...DEFAULT_EXPERIENCED_TEMPLATE, difficulty: "easy" },
    },
  },
  {
    builtInKey: "experienced_technical",
    name: "Experienced – technical",
    description: "Technical roles for people with work experience: depth, real projects, design decisions and ownership. Harder questions.",
    config: {
      questionCount: 12,
      durationMinutes: 35,
      sectionWeights: { intro: 5, technical: 35, problem_solving: 20, job_specific: 15, experience: 15, behavioral: 10 },
      criteriaWeights: { technical: 35, problem_solving: 20, communication: 10, job_knowledge: 15, practical_experience: 15, behavioral: 5 },
      passingScore: 65,
      mcqEnabled: true,
      mcqCount: 5,
      mcqMinutes: 5,
      fresher: { ...DEFAULT_FRESHER_TEMPLATE, difficulty: "hard" },
      experienced: {
        ...DEFAULT_EXPERIENCED_TEMPLATE,
        difficulty: "hard",
        guidance: guidance(DEFAULT_EXPERIENCED_TEMPLATE.guidance, "Real projects they delivered, technical depth, trade-offs and design decisions, ownership."),
      },
    },
  },
  {
    builtInKey: "sales_non_technical",
    name: "Sales / non-technical",
    description: "Sales, marketing, support and other non-technical roles: communication, handling situations and objections, experience. No written test.",
    config: {
      questionCount: 10,
      durationMinutes: 25,
      // "technical" stays with weight 0, so HR questions filed under it are not orphaned.
      sectionWeights: { intro: 20, technical: 0, problem_solving: 20, job_specific: 25, experience: 20, behavioral: 15 },
      criteriaWeights: { technical: 0, problem_solving: 20, communication: 30, job_knowledge: 20, practical_experience: 15, behavioral: 15 },
      passingScore: 60,
      mcqEnabled: false,
      fresher: {
        ...DEFAULT_FRESHER_TEMPLATE,
        difficulty: "medium",
        guidance: guidance("The candidate has little or no professional experience.", "Communication, attitude, handling a customer or a difficult situation, willingness to learn."),
      },
      experienced: {
        ...DEFAULT_EXPERIENCED_TEMPLATE,
        difficulty: "medium",
        guidance: guidance("The candidate has professional experience.", "Targets and results they achieved, handling objections, customer relationships, examples from their work."),
      },
    },
  },
];

/** Weights in a template add up to 100 (each kind it carries). Returns the problems, empty when fine. */
export function templateProblems(config: TemplateConfig): string[] {
  const out: string[] = [];
  const sum = (o: Record<string, number> | undefined) => Object.values(o ?? {}).reduce((s, n) => s + (Number(n) || 0), 0);
  if (config.sectionWeights && sum(config.sectionWeights) !== 100) out.push("Section weights must add up to 100.");
  if (config.criteriaWeights && sum(config.criteriaWeights) !== 100) out.push("Evaluation weights must add up to 100.");
  return out;
}

/** What a template sets, in a few words for the list (pure). */
export function templateSummary(config: TemplateConfig): string[] {
  const parts: string[] = [];
  if (config.questionCount) parts.push(`${config.questionCount} questions`);
  if (config.durationMinutes) parts.push(`${config.durationMinutes} min`);
  if (typeof config.passingScore === "number") parts.push(`passing ${config.passingScore}`);
  if (config.mcqEnabled === false) parts.push("no test");
  else if (config.mcqEnabled) parts.push(`test ${config.mcqCount ?? "?"} × ${config.mcqMinutes ?? "?"} min`);
  if (typeof config.maxStarts === "number") parts.push(`${config.maxStarts} start${config.maxStarts === 1 ? "" : "s"} allowed`);
  return parts;
}
