// AI interviews: shared types, constants and defaults. Client-safe and free of
// imports, so the browser portal, the admin forms, the server and the unit
// tests (node --test) can all use it.

// --- candidate type -----------------------------------------------------------------

export type ExperienceType = "fresher" | "experienced";

export const experienceTypeLabel: Record<ExperienceType, string> = {
  fresher: "Fresher",
  experienced: "Experienced",
};

/**
 * The lowest number of years each answer on the application form stands for
 * (applications-validation.ts EXPERIENCE_OPTIONS). Matched on the leading text
 * so a changed dash or spacing still works.
 */
export function experienceYears(experience: string): number {
  const e = experience.trim().toLowerCase();
  if (!e || e.startsWith("fresher")) return 0;
  const n = Number(/^(\d+)/.exec(e)?.[1]);
  return Number.isFinite(n) ? n : 0;
}

/** Fresher when the years on the form are below the threshold (HR sets it; default 1). */
export function classifyExperience(experience: string, fresherBelowYears: number): ExperienceType {
  return experienceYears(experience) < fresherBelowYears ? "fresher" : "experienced";
}

// --- interview lifecycle -------------------------------------------------------------

export const INTERVIEW_STATUSES = [
  "unscheduled",
  "scheduled",
  "accommodation",
  "in_progress",
  "interrupted",
  "completed",
  "missed",
  "expired",
  "cancelled",
] as const;
export type InterviewStatus = (typeof INTERVIEW_STATUSES)[number];

export const interviewStatusLabel: Record<InterviewStatus, string> = {
  unscheduled: "Not scheduled",
  scheduled: "Scheduled",
  accommodation: "Accommodation requested",
  in_progress: "In progress",
  interrupted: "Interrupted",
  completed: "Completed",
  missed: "Missed (no-show)",
  expired: "Link expired",
  cancelled: "Cancelled",
};

/**
 * The status as HR reads it: "Withdrawn" for a cancelled interview whose candidate withdrew
 * consent, "Replaced by retake" for one HR replaced with a retake.
 */
export function statusLabelOf(i: { status: InterviewStatus; withdrawnAt?: Date | string | null; retakenBy?: string | null }): string {
  if (i.status === "cancelled" && i.withdrawnAt) return "Withdrawn";
  if (i.status === "cancelled" && i.retakenBy) return "Replaced by retake";
  return interviewStatusLabel[i.status];
}

export const isInterviewStatus = (v: unknown): v is InterviewStatus =>
  typeof v === "string" && (INTERVIEW_STATUSES as readonly string[]).includes(v);

/**
 * GrowthValley's status tabs on the AI interviews list (AI_STATUS_LABELS), in its order and words.
 * Each covers some of our own statuses (statusTabOf). "Replaced by retake" is shown only when
 * there is one (as on GrowthValley).
 */
export const STATUS_TABS = ["invited", "in_progress", "completed", "expired", "cancelled", "withdrawn", "retaken"] as const;
export type StatusTab = (typeof STATUS_TABS)[number];
export const statusTabLabel: Record<StatusTab, string> = {
  invited: "Invited",
  in_progress: "In progress",
  completed: "Completed",
  expired: "Expired",
  cancelled: "Cancelled",
  withdrawn: "Consent withdrawn",
  retaken: "Replaced by retake",
};
/** Our statuses under each of the plain tabs (cancelled, withdrawn and retaken: statusTabOf). */
export const STATUS_TAB_STATUSES: Record<Exclude<StatusTab, "cancelled" | "withdrawn" | "retaken">, readonly InterviewStatus[]> = {
  // Not started yet: GrowthValley's "Invited" (an interview not sent yet waits here too).
  invited: ["unscheduled", "scheduled", "accommodation"],
  in_progress: ["in_progress", "interrupted"],
  completed: ["completed"],
  // GrowthValley's Expired includes the no-shows.
  expired: ["expired", "missed"],
};
export const isStatusTab = (v: unknown): v is StatusTab => typeof v === "string" && (STATUS_TABS as readonly string[]).includes(v);

/** The tab an interview is listed under. */
export function statusTabOf(i: { status: InterviewStatus; withdrawnAt?: Date | string | null; retakenBy?: string | null }): StatusTab {
  if (i.retakenBy) return "retaken";
  if (i.status === "cancelled") return i.withdrawnAt ? "withdrawn" : "cancelled";
  const hit = (Object.entries(STATUS_TAB_STATUSES) as [StatusTab, readonly InterviewStatus[]][]).find(([, list]) => list.includes(i.status));
  return hit ? hit[0] : "invited";
}

/** Statuses where the candidate can still take the interview. */
export const OPEN_STATUSES: readonly InterviewStatus[] = ["scheduled", "accommodation", "in_progress", "interrupted"];

export type EvaluationState = "none" | "pending" | "running" | "done" | "failed";

export const RECOMMENDATIONS = ["strongly_recommended", "recommended", "hold", "not_recommended"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export const recommendationLabel: Record<Recommendation, string> = {
  // GrowthValley's labels (strong_yes, yes, maybe, no).
  strongly_recommended: "Strongly recommended for the next round",
  recommended: "Recommended for the next round",
  hold: "Borderline: review the answers",
  not_recommended: "Not recommended",
};
export const isRecommendation = (v: unknown): v is Recommendation =>
  typeof v === "string" && (RECOMMENDATIONS as readonly string[]).includes(v);

/** What HR decides after reviewing an interview. */
// next_round / hold / reject are the decision (hr.current, decision.ts); shortlist is the older name of next_round.
export const HR_DECISIONS = ["shortlist", "reject", "next_round", "hold", "move_stage", "reassess", "comment"] as const;
export type HrDecision = (typeof HR_DECISIONS)[number];
export const hrDecisionLabel: Record<HrDecision, string> = {
  shortlist: "Shortlist",
  reject: "Not selected",
  next_round: "Next round",
  hold: "On hold",
  move_stage: "Move to another stage",
  reassess: "Request another assessment",
  comment: "Comment only",
};
export const isHrDecision = (v: unknown): v is HrDecision =>
  typeof v === "string" && (HR_DECISIONS as readonly string[]).includes(v);

/** How the candidate takes the interview: recorded video, or typed answers (accommodation). */
export type InterviewMode = "video" | "text";

// --- interview structure (sections) ------------------------------------------------

/** The built-in sections (the defaults). HR can rename them, remove them and add their own (GrowthValley's editable rows). */
export const SECTION_KEYS = ["intro", "technical", "problem_solving", "job_specific", "experience", "behavioral"] as const;
export type BuiltInSectionKey = (typeof SECTION_KEYS)[number];
/** A built-in section key, or the key of a section HR added (assignRowKeys()). */
export type SectionKey = string;

export const sectionLabel: Record<BuiltInSectionKey, string> = {
  intro: "Introduction & communication",
  technical: "Technical knowledge",
  problem_solving: "Practical problem solving",
  job_specific: "Job-specific questions",
  experience: "Experience & projects",
  behavioral: "Behavioural assessment",
};

/** Weight (%) per section key, in the order of the rows. */
export type SectionWeights = Record<SectionKey, number>;

export const DEFAULT_SECTION_WEIGHTS: SectionWeights = {
  intro: 10,
  technical: 30,
  problem_solving: 20,
  job_specific: 20,
  experience: 10,
  behavioral: 10,
};

// --- evaluation rubric ---------------------------------------------------------------

/** The built-in scoring areas (the defaults); HR can rename, remove and add rows as for the sections. */
export const CRITERIA_KEYS = ["technical", "problem_solving", "communication", "job_knowledge", "practical_experience", "behavioral"] as const;
export type BuiltInCriterionKey = (typeof CRITERIA_KEYS)[number];
/** A built-in scoring area, or one HR added. */
export type CriterionKey = string;

export const criterionLabel: Record<BuiltInCriterionKey, string> = {
  technical: "Technical knowledge",
  problem_solving: "Problem-solving skills",
  communication: "Communication",
  job_knowledge: "Job-specific knowledge",
  practical_experience: "Practical experience",
  behavioral: "Behavioural responses",
};

export type CriteriaWeights = Record<CriterionKey, number>;

export const DEFAULT_CRITERIA_WEIGHTS: CriteriaWeights = {
  technical: 30,
  problem_solving: 20,
  communication: 15,
  job_knowledge: 15,
  practical_experience: 10,
  behavioral: 10,
};

// --- editable rows (GrowthValley's "Interview sections" and "Scoring") ------------------------

/** One row of "Interview sections" or "Scoring": a name and a weight (%); all rows add up to 100. */
export type WeightRow = { key: string; label: string; weight: number };
export const WEIGHT_ROWS_MAX = 10;
export const WEIGHT_ROW_LABEL_MAX = 80;
const ROW_KEY = /^[a-z][a-z0-9_]{0,39}$/;

/** A key made from a row's name ("Sales pitch" → sales_pitch). */
export const rowKeyOf = (label: string) =>
  String(label ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^[^a-z]+|_+$/g, "")
    .slice(0, 36)
    .replace(/_+$/, "") || "row";

/**
 * The keys for a list of rows: a row keeps its key when it is a valid one not used by an earlier
 * row (built-in rows keep theirs when renamed); a new row (empty key) gets one from its name,
 * made unique with _2, _3… Pure: the form and the server use it alike.
 */
export function assignRowKeys(rows: readonly { key?: string | null; label: string }[]): string[] {
  const taken = new Set<string>();
  const kept = rows.map((r) => {
    const k = String(r.key ?? "");
    if (ROW_KEY.test(k) && !taken.has(k)) {
      taken.add(k);
      return k;
    }
    return "";
  });
  return kept.map((k, i) => {
    if (k) return k;
    const base = rowKeyOf(rows[i].label);
    let key = base;
    for (let n = 2; taken.has(key); n++) key = `${base}_${n}`;
    taken.add(key);
    return key;
  });
}

/** Weights by key, in row order (what sectionWeights / criteriaWeights hold). */
export const weightsOfRows = (rows: readonly WeightRow[]): Record<string, number> => Object.fromEntries(rows.map((r) => [r.key, r.weight]));

/** "sales_pitch" → "Sales pitch" (a row saved without its name). */
const nameFromKey = (key: string) => {
  const t = key.replace(/_/g, " ").trim();
  return t ? t[0].toUpperCase() + t.slice(1) : key;
};

function rowsOf(rows: unknown, weights: Record<string, number> | undefined, defaults: Record<string, number>, labels: Record<string, string>): WeightRow[] {
  const w = weights && typeof weights === "object" && Object.keys(weights).length ? weights : defaults;
  const list = Array.isArray(rows) ? (rows as WeightRow[]).filter((r) => r && typeof r.key === "string" && r.key) : [];
  // The rows carry the names; the weights decide. Rows that no longer match the weights (an older job
  // override or template that only has weights, set over newer rows) are rebuilt from the weights.
  const keys = Object.keys(w);
  const same = list.length === keys.length && list.every((r) => Object.hasOwn(w, r.key) && Number(w[r.key]) === Number(r.weight));
  if (same) return list.map((r) => ({ key: r.key, label: String(r.label || labels[r.key] || nameFromKey(r.key)), weight: Number(r.weight) || 0 }));
  return keys.map((key) => ({ key, label: labels[key] ?? nameFromKey(key), weight: Number(w[key]) || 0 }));
}

/**
 * "Interview sections" as rows. Settings saved before the rows existed (fixed weights per built-in
 * section) become one row per section with its built-in name.
 */
export const sectionRowsOf = (cfg: { sectionRows?: WeightRow[]; sectionWeights?: SectionWeights } | null | undefined): WeightRow[] =>
  rowsOf(cfg?.sectionRows, cfg?.sectionWeights, DEFAULT_SECTION_WEIGHTS, sectionLabel);

/** "Scoring" as rows (older settings: the built-in areas with their weights). */
export const criteriaRowsOf = (cfg: { criteriaRows?: WeightRow[]; criteriaWeights?: CriteriaWeights } | null | undefined): WeightRow[] =>
  rowsOf(cfg?.criteriaRows, cfg?.criteriaWeights, DEFAULT_CRITERIA_WEIGHTS, criterionLabel);

/**
 * The scoring areas of several interviews together, for a table or an export: every area once,
 * in the order first seen, named as in the first interview that has it.
 */
export function criteriaColumnsOf(configs: readonly ({ criteriaRows?: WeightRow[]; criteriaWeights?: CriteriaWeights } | null | undefined)[]): { key: string; label: string }[] {
  const out = new Map<string, string>();
  for (const c of configs.length ? configs : [null]) for (const r of criteriaRowsOf(c)) if (!out.has(r.key)) out.set(r.key, r.label);
  return [...out].map(([key, label]) => ({ key, label }));
}

/** A section's name: from the interview's rows, else the built-in name, else made from the key. */
export function sectionNameOf(key: string | null | undefined, cfg?: { sectionRows?: WeightRow[]; sectionWeights?: SectionWeights } | null): string {
  const k = String(key ?? "");
  const row = cfg ? sectionRowsOf(cfg).find((r) => r.key === k) : undefined;
  return row?.label || (sectionLabel as Record<string, string>)[k] || nameFromKey(k);
}

/** A scoring area's name (as sectionNameOf). */
export function criterionNameOf(key: string | null | undefined, cfg?: { criteriaRows?: WeightRow[]; criteriaWeights?: CriteriaWeights } | null): string {
  const k = String(key ?? "");
  const row = cfg ? criteriaRowsOf(cfg).find((r) => r.key === k) : undefined;
  return row?.label || (criterionLabel as Record<string, string>)[k] || nameFromKey(k);
}

/**
 * Checks rows from the form (GrowthValley's rules): 1 to 10 rows, each with a name, whole weights
 * 0–100 adding up to 100, no name twice. Returns the rows with their keys, and the problem if any.
 */
export function cleanWeightRows(raw: unknown, what: string): { rows: WeightRow[]; error?: string } {
  const list = (Array.isArray(raw) ? raw : []).filter((r) => r && typeof r === "object") as { key?: unknown; label?: unknown; weight?: unknown }[];
  const rows0 = list.map((r) => ({ key: typeof r.key === "string" ? r.key : "", label: String(r.label ?? "").trim().replace(/\s+/g, " ").slice(0, WEIGHT_ROW_LABEL_MAX), weight: Number(r.weight) }));
  const keys = assignRowKeys(rows0);
  const rows = rows0.map((r, i) => ({ key: keys[i], label: r.label, weight: Number.isFinite(r.weight) ? r.weight : 0 }));
  if (!rows.length) return { rows, error: `${what}: add at least one row.` };
  if (rows.length > WEIGHT_ROWS_MAX) return { rows: rows.slice(0, WEIGHT_ROWS_MAX), error: `${what}: up to ${WEIGHT_ROWS_MAX} rows.` };
  if (rows.some((r) => !r.label)) return { rows, error: `${what}: every row needs a name.` };
  const names = rows.map((r) => r.label.toLowerCase());
  if (new Set(names).size !== names.length) return { rows, error: `${what}: each name only once.` };
  if (rows.some((r) => !Number.isInteger(r.weight) || r.weight < 0 || r.weight > 100)) return { rows, error: `${what}: each weight must be a whole number from 0 to 100.` };
  const sum = rows.reduce((t, r) => t + r.weight, 0);
  if (sum !== 100) return { rows, error: `${what} must add up to 100% (now ${sum}%).` };
  return { rows };
}

export type Difficulty = "easy" | "medium" | "hard";
export const DIFFICULTIES: readonly Difficulty[] = ["easy", "medium", "hard"];

/** Per experience type: what the questions focus on. HR edits these lines. */
export type QuestionTemplate = {
  /** topics to cover, one per line */
  focus: string[];
  /** extra guidance for the AI interviewer */
  guidance: string;
  difficulty: Difficulty;
};

export const DEFAULT_FRESHER_TEMPLATE: QuestionTemplate = {
  focus: [
    "Personal introduction",
    "Educational background",
    "Academic or personal projects",
    "Programming and technical fundamentals",
    "Core subject knowledge for the role",
    "Practical problem solving",
    "Logical reasoning",
    "Communication",
    "Learning ability",
    "Job-related situational questions",
  ],
  guidance:
    "The candidate has little or no professional experience. Ask about fundamentals, concepts and their own projects. Prefer clear, single-part questions. Do not expect production experience.",
  difficulty: "easy",
};

export const DEFAULT_EXPERIENCED_TEMPLATE: QuestionTemplate = {
  focus: [
    "Professional introduction",
    "Previous company and responsibilities",
    "Technical expertise in the required skills",
    "Real-world project experience",
    "System design and architecture",
    "Problem-solving scenarios and production issues",
    "Team collaboration",
    "Ownership, leadership and decision-making",
    "Advanced technical questions",
    "Role-specific situational questions",
  ],
  guidance:
    "The candidate has professional experience. Ask scenario-based and in-depth questions grounded in what their resume says they did. Ask how and why, not only what.",
  difficulty: "medium",
};

// --- settings ---------------------------------------------------------------------------

export type ReminderOffset = 1440 | 60 | 15 | 0;
export const REMINDER_OFFSETS: readonly ReminderOffset[] = [1440, 60, 15, 0];
export const reminderLabel: Record<ReminderOffset, string> = {
  1440: "24 hours before",
  60: "1 hour before",
  15: "15 minutes before",
  0: "At the interview time",
};

/** Everything HR configures. A job opening can override the interview part (JobOverride). */
export type AiInterviewSettings = {
  enabled: boolean;
  /** schedule an interview automatically when someone applies */
  autoSchedule: boolean;
  /**
   * Start right away: the interview starts `inviteDelayMinutes` after the
   * candidate applies, whatever the time of day, and the invitation is sent at
   * that moment, so the link opens as soon as the candidate clicks it. Off:
   * `scheduleDelayHours`, rounded up to the next working slot.
   */
  startRightAway: boolean;
  /** minutes after applying that the invitation (and a working link) goes out, when startRightAway is on */
  inviteDelayMinutes: number;
  /** with startRightAway: days the candidate has to take it; the link closes at 11:59 pm India time on the last day (GrowthValley's windowDays) */
  linkOpenDays: number;
  /** how long after applying the interview is set, in hours (rounded up to the next working slot) */
  scheduleDelayHours: number;
  /** working hours for automatic slots, India time, 0–23 */
  workdayStartHour: number;
  workdayEndHour: number;
  /** skip Sundays for automatic slots */
  skipSundays: boolean;
  /** how long the link stays usable after the scheduled start, in hours (candidate may be late) */
  joinWindowHours: number;
  /** how early the link opens before the start, in minutes */
  earlyJoinMinutes: number;
  /** below this many years of experience the candidate is a fresher */
  fresherBelowYears: number;
  durationMinutes: number;
  questionCount: number;
  /** follow-up questions the AI may add, in total */
  maxFollowUps: number;
  /** weight per section key, in row order (kept in step with sectionRows) */
  sectionWeights: SectionWeights;
  /** weight per scoring area key (kept in step with criteriaRows) */
  criteriaWeights: CriteriaWeights;
  /** "Interview sections" rows with their names (GrowthValley); missing in older settings: sectionRowsOf() */
  sectionRows?: WeightRow[];
  /** "Scoring" rows with their names; missing in older settings: criteriaRowsOf() */
  criteriaRows?: WeightRow[];
  passingScore: number;
  fresher: QuestionTemplate;
  experienced: QuestionTemplate;
  /** technical question categories to emphasise, one per line (optional) */
  technicalCategories: string[];
  /**
   * Questions HR wants asked word for word, one per line, optionally starting
   * with a section ("behavioral: Tell me about…"; no section = job-specific).
   * They take the place of AI questions in their section.
   */
  mustAskQuestions: string[];
  /** a short timed multiple-choice test after the spoken part */
  mcqEnabled: boolean;
  mcqCount: number;
  mcqMinutes: number;
  /** weight of the test score in the overall score (0 = shown, not counted) */
  mcqWeight: number;
  /** BCP-47 tag for speech recognition and the AI voice, e.g. en-IN */
  language: string;
  /** GrowthValley's "Starts allowed" (1–3, counting the first start): see starts.ts */
  maxStarts: number;
  /** the older setting, kept as maxStarts - 1 for code that still reads it (starts.ts migrates it) */
  maxResumes: number;
  /** how many times a candidate may pick another time themselves from the interview page (0 = never) */
  candidateReschedules: number;
  recordVideo: boolean;
  /** recordings are deleted this many days after the interview (0 = keep) */
  retentionDays: number;
  channels: { email: boolean; whatsapp: boolean; calendar: boolean };
  reminders: ReminderOffset[];
  /** email the HR inbox when an evaluation is ready */
  notifyHrOnEvaluation: boolean;
  /** a short practice question on the interview page before Start (in the browser only: nothing saved or scored) */
  practiceEnabled: boolean;
  /** count faces in the camera during the interview (warnings for HR only), where the browser can */
  faceCheck: boolean;
  /** end the interview `durationMinutes + graceMinutes` after the candidate first started it */
  hardTimeLimit: boolean;
  graceMinutes: number;
  /** one summary email a day to the HR inbox, at this hour (India time) */
  digestEnabled: boolean;
  digestHour: number;
  /** applied once when an AI score is ready; never rejects anyone */
  automation: AutomationRules;
  /**
   * GrowthValley's "Match question difficulty to the expected salary": for a
   * job with a salary range, an expectation in the top third of the range (or
   * above it) gets questions one level harder, the bottom third one level
   * easier. Read by the question planner (difficultyForSalary() in salary-difficulty.ts).
   */
  salaryDifficulty?: boolean;
  /** "AI voice in the recording": the questions are spoken by Deepgram and recorded (off: the browser's voice) */
  aiVoice?: boolean;
  /** the "We received your interview" email (template "completed") when a candidate completes it */
  candidateCompletionEmail?: boolean;
  /** the company time zone (IANA), for deadlines, emails and the digest hour; shown in Settings with "Now there" */
  timeZone?: string;
  /** "Extra days a candidate may add" (GrowthValley's selfExtendDays): "I need more time" moves the deadline once by this many days; 0 = off */
  selfExtendDays?: number;
  /** the AI interviewer's Deepgram voice for English and Hinglish ("" = the server's DEEPGRAM_VOICE_MODEL, else aura-2-thalia-en; "off" = the browser's voice) */
  voiceModel?: string;
  /** the Deepgram voice for Hindi ("" = DEEPGRAM_VOICE_MODEL_HI, else the browser's Hindi voice) */
  voiceModelHi?: string;
  /**
   * GrowthValley's reminders.hoursBefore: for an interview sent with "Days to complete", reminders
   * this many hours before the deadline (whole hours 1–168, each sent once, only while not started).
   */
  reminderHoursBeforeDeadline?: number[];
  /** GrowthValley's reminders.continueReminder: one "Continue your interview" email to a candidate who started and stopped */
  continueReminder?: boolean;
  /** GrowthValley's reminders.inactiveMinutes: minutes without activity before that email (15–1440) */
  inactiveMinutes?: number;
};

/**
 * What happens on its own when an evaluation is ready (GrowthValley's
 * "Questions and automation"): shortlist at or above a score, and mark
 * "Needs review" below one. Off by default; HR can always change the outcome.
 */
export type AutomationRules = {
  shortlistOn: boolean; shortlistScore: number; reviewOn: boolean; reviewScore: number;
  /** "Notify HR immediately": at or above this score the HR email starts with "PRIORITY: " (GrowthValley's priority rule) */
  priorityOn: boolean; priorityScore: number;
};
export const DEFAULT_AUTOMATION: AutomationRules = { shortlistOn: false, shortlistScore: 80, reviewOn: false, reviewScore: 50, priorityOn: false, priorityScore: 85 };

/**
 * What the automation rules do with a new overall score (pure). Too few answers to judge
 * (`insufficient`): never shortlisted or priority, and "Needs review" when that rule is on.
 */
export function automationOutcome(rules: AutomationRules, overall: number, opts: { insufficient?: boolean } = {}): { shortlist: boolean; needsReview: boolean; priority: boolean } {
  const ok = Number.isFinite(overall) && !opts.insufficient;
  return {
    shortlist: ok && rules.shortlistOn && overall >= rules.shortlistScore,
    needsReview: Boolean(rules.reviewOn && (opts.insufficient || (Number.isFinite(overall) && overall < rules.reviewScore))),
    priority: ok && rules.priorityOn === true && overall >= (rules.priorityScore ?? 85),
  };
}

/** When a hard time limit ends an interview that started at `startedAt`, or null without one. */
export function timeLimitEndsAt(
  s: Pick<AiInterviewSettings, "hardTimeLimit" | "graceMinutes" | "durationMinutes">,
  startedAt: Date | null | undefined
): Date | null {
  if (!s.hardTimeLimit || !startedAt) return null;
  return new Date(new Date(startedAt).getTime() + (s.durationMinutes + Math.max(0, s.graceMinutes ?? 0)) * 60_000);
}

export const DEFAULT_SETTINGS: AiInterviewSettings = {
  enabled: false,
  autoSchedule: true,
  startRightAway: true,
  inviteDelayMinutes: 2,
  linkOpenDays: 3,
  scheduleDelayHours: 24,
  workdayStartHour: 10,
  workdayEndHour: 18,
  skipSundays: true,
  joinWindowHours: 24,
  earlyJoinMinutes: 15,
  fresherBelowYears: 1,
  durationMinutes: 25,
  questionCount: 10,
  maxFollowUps: 3,
  sectionWeights: DEFAULT_SECTION_WEIGHTS,
  criteriaWeights: DEFAULT_CRITERIA_WEIGHTS,
  passingScore: 60,
  fresher: DEFAULT_FRESHER_TEMPLATE,
  experienced: DEFAULT_EXPERIENCED_TEMPLATE,
  technicalCategories: [],
  mustAskQuestions: [],
  mcqEnabled: true,
  mcqCount: 5,
  mcqMinutes: 5,
  mcqWeight: 0,
  language: "en-IN",
  maxStarts: 2,
  maxResumes: 1,
  candidateReschedules: 1,
  recordVideo: true,
  retentionDays: 180,
  channels: { email: true, whatsapp: false, calendar: true },
  reminders: [1440, 60, 15, 0],
  notifyHrOnEvaluation: true,
  practiceEnabled: true,
  faceCheck: true,
  hardTimeLimit: false,
  graceMinutes: 5,
  digestEnabled: true,
  digestHour: 9,
  automation: DEFAULT_AUTOMATION,
  salaryDifficulty: true,
  aiVoice: true,
  candidateCompletionEmail: true,
  timeZone: "Asia/Kolkata",
  selfExtendDays: 2,
  voiceModel: "",
  voiceModelHi: "",
  reminderHoursBeforeDeadline: [24, 1],
  continueReminder: true,
  inactiveMinutes: 30,
};

/** Interview settings a single job opening may change. */
export type JobOverride = Partial<
  Pick<
    AiInterviewSettings,
    | "durationMinutes"
    | "questionCount"
    | "maxFollowUps"
    | "sectionWeights"
    | "criteriaWeights"
    | "sectionRows"
    | "criteriaRows"
    | "passingScore"
    | "fresher"
    | "experienced"
    | "technicalCategories"
    | "mustAskQuestions"
    | "mcqEnabled"
    | "mcqCount"
    | "mcqMinutes"
    | "mcqWeight"
    | "language"
    | "selfExtendDays"
    | "reminderHoursBeforeDeadline"
    | "continueReminder"
    | "inactiveMinutes"
    // GrowthValley's "Starts allowed" per job and in templates (maxResumes follows it: starts.ts)
    | "maxStarts"
    | "maxResumes"
  >
> & { enabled?: boolean };

/** The settings one interview runs with: global settings with the job's overrides on top. */
export function effectiveSettings(global: AiInterviewSettings, override?: JobOverride | null): AiInterviewSettings {
  if (!override) return global;
  const { enabled, ...rest } = override;
  const merged = { ...global };
  for (const [k, v] of Object.entries(rest)) if (v !== undefined) (merged as Record<string, unknown>)[k] = v;
  if (enabled === false) merged.enabled = false;
  return merged;
}

/** How many questions each section gets: proportional to its weight, at least one for any weighted section. */
export function allocateQuestions(total: number, weights: SectionWeights): Record<SectionKey, number> {
  const keys = Object.keys(weights);
  const out = Object.fromEntries(keys.map((k) => [k, 0])) as Record<SectionKey, number>;
  const active = keys.filter((k) => weights[k] > 0);
  if (!active.length || total <= 0) return out;
  const n = Math.max(total, active.length);
  const sum = active.reduce((s, k) => s + weights[k], 0);
  // Largest remainder: floor every share, then hand the rest to the biggest fractions.
  const shares = active.map((k) => ({ k, exact: (weights[k] / sum) * n }));
  for (const s of shares) out[s.k] = Math.max(1, Math.floor(s.exact));
  let left = n - active.reduce((t, k) => t + out[k], 0);
  for (const s of [...shares].sort((a, b) => (b.exact % 1) - (a.exact % 1))) {
    if (left <= 0) break;
    out[s.k]++;
    left--;
  }
  // Floors of 1 can overshoot on tiny totals: take back from the largest sections.
  while (left < 0) {
    const k = [...active].sort((a, b) => out[b] - out[a])[0];
    if (out[k] <= 1) break;
    out[k]--;
    left++;
  }
  return out;
}

/** Weighted overall score (0–100) from criterion scores, plus the test when it is weighted. */
export function overallScore(
  scores: Partial<Record<CriterionKey, number>>,
  weights: CriteriaWeights,
  test?: { score: number; weight: number } | null
): number {
  let total = 0;
  let weight = 0;
  for (const k of Object.keys(weights)) {
    const w = weights[k] ?? 0;
    const s = scores[k];
    if (w > 0 && typeof s === "number" && Number.isFinite(s)) {
      total += clamp(s, 0, 100) * w;
      weight += w;
    }
  }
  if (test && test.weight > 0 && Number.isFinite(test.score)) {
    total += clamp(test.score, 0, 100) * test.weight;
    weight += test.weight;
  }
  return weight ? Math.round((total / weight) * 10) / 10 : 0;
}

/**
 * Keeps the AI's recommendation consistent with the score: a candidate below the
 * passing score can't be "recommended", and a high score never reads "not recommended"
 * without HR looking. HR can still override either way.
 */
export function consistentRecommendation(ai: Recommendation, score: number, passing: number): Recommendation {
  if (score < passing && (ai === "strongly_recommended" || ai === "recommended")) return "hold";
  if (score >= passing + 15 && ai === "not_recommended") return "hold";
  return ai;
}

export const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

// --- scheduling -----------------------------------------------------------------------

/** The company time zone (Settings → timeZone), India time when unset or unknown. */
export const companyZone = (s?: { timeZone?: string } | null) => safeTimeZone(s?.timeZone);

/** Minutes `timeZone` is ahead of UTC at the instant `at` (DST aware). */
export function zoneOffsetMinutes(timeZone: string, at: Date): number {
  const tz = safeTimeZone(timeZone);
  if (tz === "Asia/Kolkata" || tz === "Asia/Calcutta") return 330;
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
  }).formatToParts(at);
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  const wall = Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
  return Math.round((wall - Math.floor(at.getTime() / 1000) * 1000) / 60_000);
}

/** The zone's wall clock at `d`, as a Date whose getUTC* fields read that wall clock. */
export const toZoneWall = (d: Date, timeZone: string) => new Date(d.getTime() + zoneOffsetMinutes(timeZone, d) * 60_000);

/** The real instant of a wall-clock time (a Date whose getUTC* fields are the wall clock) in `timeZone`. */
export function fromZoneWall(wall: Date, timeZone: string): Date {
  const w = wall.getTime();
  let t = w - zoneOffsetMinutes(timeZone, new Date(w)) * 60_000;
  t = w - zoneOffsetMinutes(timeZone, new Date(t)) * 60_000;
  return new Date(t);
}

/** "2026-11-30" in the zone. */
export const zoneDay = (d: Date, timeZone: string) => toZoneWall(d, timeZone).toISOString().slice(0, 10);
/** The hour (0–23) in the zone. */
export const zoneHour = (d: Date, timeZone: string) => toZoneWall(d, timeZone).getUTCHours();

/** "YYYY-MM-DD" → 11:59 pm that day in the zone, or null. */
export function endOfZoneDay(day: string, timeZone = "Asia/Kolkata"): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day.trim());
  if (!m) return null;
  const wall = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 23, 59, 0));
  if (wall.toISOString().slice(0, 10) !== day.trim()) return null;
  return fromZoneWall(wall, timeZone);
}

/** "2026-11-24T11:00" (a datetime-local value, no zone) read as wall-clock time in the zone, or null. */
export function parseZoneLocal(v: string, timeZone = "Asia/Kolkata"): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(v.trim());
  if (!m) return null;
  const wall = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], 0));
  return Number.isNaN(wall.getTime()) ? null : fromZoneWall(wall, timeZone);
}

/** 11:59 pm in the company zone (India time by default), `days` calendar days after `from` (the last day a right-away link is open). */
export function endOfDayAfter(from: Date, days: number, timeZone = "Asia/Kolkata"): Date {
  const w = toZoneWall(from, timeZone);
  const end = Date.UTC(w.getUTCFullYear(), w.getUTCMonth(), w.getUTCDate() + Math.max(0, Math.floor(days)), 23, 59, 0);
  return fromZoneWall(new Date(end), timeZone);
}

/**
 * The first working slot at or after `from + delayHours`: a :00 or :30 start
 * within working hours (company time zone, India time by default), leaving room
 * for the interview, skipping Sundays when asked.
 */
export function nextWorkingSlot(
  from: Date,
  opts: { delayHours: number; startHour: number; endHour: number; skipSundays: boolean; durationMinutes: number; timeZone?: string }
): Date {
  const tz = safeTimeZone(opts.timeZone);
  const startHour = clamp(Math.floor(opts.startHour), 0, 23);
  const endHour = clamp(Math.floor(opts.endHour), startHour + 1, 24);
  // Work in "zone wall-clock as UTC" so getUTC* reads the zone's time.
  let t = toZoneWall(new Date(from.getTime() + opts.delayHours * 3600_000), tz);
  // Round up to the next half hour.
  const mins = t.getUTCMinutes();
  t.setUTCSeconds(0, 0);
  if (mins % 30 !== 0) t.setUTCMinutes(mins + (30 - (mins % 30)));
  for (let guard = 0; guard < 14 * 48; guard++) {
    const h = t.getUTCHours() + t.getUTCMinutes() / 60;
    const endsBy = h + opts.durationMinutes / 60;
    const sunday = t.getUTCDay() === 0;
    if (!(opts.skipSundays && sunday) && h >= startHour && endsBy <= endHour) break;
    if (h < startHour && !(opts.skipSundays && sunday)) {
      t.setUTCHours(startHour, 0, 0, 0);
      continue;
    }
    // Next day at the start hour.
    t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), t.getUTCDate() + 1, startHour, 0, 0));
  }
  return fromZoneWall(t, tz);
}

/** A valid IANA time zone, else the fallback. */
export function safeTimeZone(tz: string | null | undefined, fallback = "Asia/Kolkata"): string {
  const z = String(tz ?? "").trim();
  if (!z || z.length > 64) return fallback;
  try {
    new Intl.DateTimeFormat("en", { timeZone: z });
    return z;
  } catch {
    return fallback;
  }
}

/** "Mon, 24 Nov 2026, 11:00 am (IST)" in the given zone. */
export function formatInZone(d: Date, timeZone: string): string {
  const tz = safeTimeZone(timeZone);
  const text = new Intl.DateTimeFormat("en-IN", {
    timeZone: tz,
    weekday: "short",
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(d);
  const name =
    new Intl.DateTimeFormat("en-IN", { timeZone: tz, timeZoneName: "short" }).formatToParts(d).find((p) => p.type === "timeZoneName")
      ?.value ?? tz;
  return `${text} (${tz === "Asia/Kolkata" ? "IST" : name})`;
}

// --- deadline reminders ("Days to complete", GrowthValley's reminders) --------------------------------

export const DEADLINE_REMINDER_MAX_HOURS = 168;
export const DEFAULT_DEADLINE_REMINDER_HOURS = [24, 1] as const;
export const DEFAULT_INACTIVE_MINUTES = 30;

/** Reminder offsets (hours before the deadline): whole numbers 1–168, largest first, no repeats (GrowthValley's reminderOffsets). */
export function deadlineReminderHours(list?: readonly unknown[] | null): number[] {
  const src = Array.isArray(list) ? list : DEFAULT_DEADLINE_REMINDER_HOURS;
  return [...new Set(src.map(Number).filter((h) => Number.isInteger(h) && h >= 1 && h <= DEADLINE_REMINDER_MAX_HOURS))].sort((a, b) => b - a);
}

/** "24, 1" (Settings field) → [24, 1], or an error text. Empty = no reminders. */
/** GrowthValley's limit (MAX_REMINDERS). */
export const DEADLINE_REMINDERS_MAX = 5;

export function parseDeadlineReminderHours(raw: string): { value: number[]; error?: string } {
  const parts = raw.split(/[\s,;]+/).map((p) => p.trim()).filter(Boolean);
  const bad = parts.filter((p) => !/^\d+$/.test(p) || +p < 1 || +p > DEADLINE_REMINDER_MAX_HOURS);
  const error = `Choose up to ${DEADLINE_REMINDERS_MAX} reminder times, each a whole number of hours from 1 to ${DEADLINE_REMINDER_MAX_HOURS} before the deadline.`;
  if (bad.length) return { value: deadlineReminderHours(parts.filter((p) => !bad.includes(p))).slice(0, DEADLINE_REMINDERS_MAX), error };
  if (new Set(parts.map(Number)).size > DEADLINE_REMINDERS_MAX) return { value: deadlineReminderHours(parts).slice(0, DEADLINE_REMINDERS_MAX), error };
  return { value: deadlineReminderHours(parts) };
}

/**
 * Whether the reminder `hours` before the deadline makes sense (GrowthValley's dueReminder `send`):
 * the invitation must have come at least max(1.25 × h, h + 2) hours before the deadline (24 h → 30 h, 1 h → 3 h).
 */
export function deadlineReminderSendable(hours: number, invitedAt: Date, deadline: Date): boolean {
  return deadline.getTime() - invitedAt.getTime() >= Math.max(hours * 1.25, hours + 2) * 3600_000;
}

/** "24 hours", "1 hour", "2 days", "36 hours" (GrowthValley's hoursText). */
export const hoursBeforeText = (h: number) => (h === 1 ? "1 hour" : h % 24 === 0 ? (h === 24 ? "24 hours" : `${h / 24} days`) : `${h} hours`);

/** The inactivity limit before "Continue your interview": 15–1440 minutes, default 30. */
export const inactiveMinutesOf = (s?: { inactiveMinutes?: number } | null) => {
  const m = Number(s?.inactiveMinutes);
  return Number.isInteger(m) && m >= 15 && m <= 1440 ? m : DEFAULT_INACTIVE_MINUTES;
};

/** When a reminder at `offset` minutes before `startsAt` is due. */
export const reminderDueAt = (startsAt: Date, offset: ReminderOffset) => new Date(startsAt.getTime() - offset * 60_000);

// --- what the portal and HR see ---------------------------------------------------------

// Integrity and technical flags: warnings HR reviews, never an automatic rejection,
// and never sent to the AI evaluator (only technical problems are, so they don't
// count against the answers).
export type CheatFlagKind =
  | "tab_hidden" | "window_blur" | "focus_lost" | "fullscreen_exit" | "camera_lost" | "mic_lost" | "paste" | "copy" | "text_inserted"
  | "second_screen" | "answer_rewritten" | "resumed" | "reconnected" | "multiple_faces" | "no_face" | "looking_away" | "reading_pattern"
  | "face_check_off" | "ai_voice_browser" | "offline";
// The same texts as GrowthValley (models/AiInterview.js FLAG_KINDS); window_blur, resumed and offline are Ukvalley's own.
export const cheatFlagLabel: Record<CheatFlagKind, string> = {
  tab_hidden: "Switched to another tab or window",
  window_blur: "Left the interview window",
  focus_lost: "Left the interview window",
  fullscreen_exit: "Left full screen during the interview",
  camera_lost: "Camera turned off or disconnected",
  mic_lost: "Microphone turned off or disconnected",
  paste: "Pasted (or tried to paste) text into an answer",
  copy: "Tried to copy the question or test text",
  text_inserted: "A large block of text appeared at once (not typed or spoken)",
  second_screen: "A second screen was connected",
  answer_rewritten: "Answer typed instead of spoken, or rewritten after speaking",
  resumed: "Resumed after an interruption",
  reconnected: "Reopened the interview (connection lost or page reloaded)",
  multiple_faces: "More than one face in the camera",
  no_face: "No face in the camera",
  looking_away: "Looked away from the screen for a long time",
  reading_pattern: "Eye movements looked like reading (check the recording)",
  face_check_off: "Face check could not run in this browser (no face warnings for this part)",
  ai_voice_browser: "AI voice played by the browser: the questions are not in the recording here",
  offline: "Lost the internet connection",
};
/** Flags the candidate's page may send (the server adds "resumed" and "answer_rewritten" itself). */
export const CLIENT_FLAG_KINDS: readonly CheatFlagKind[] = [
  "tab_hidden", "window_blur", "focus_lost", "fullscreen_exit", "camera_lost", "mic_lost", "paste", "copy", "text_inserted", "second_screen",
  "reconnected", "multiple_faces", "no_face", "looking_away", "reading_pattern", "face_check_off", "ai_voice_browser", "offline",
];
/** At most this many flags per interview; flags arriving up to FLAG_LATE_MS after completion are still kept. */
export const FLAGS_MAX = 300;
export const FLAG_LATE_MS = 2 * 60_000;
export const isCheatFlag = (v: unknown): v is CheatFlagKind => typeof v === "string" && Object.hasOwn(cheatFlagLabel, v);

/** The question the portal shows (never carries scoring hints). */
export type PortalQuestion = {
  id: string;
  index: number;
  total: number;
  section: SectionKey;
  text: string;
  followUp: boolean;
};

/** A test question as the candidate sees it (no answer key). */
export type PortalMcq = { id: string; question: string; options: string[] };

/** Text limits shared by the portal and the server. */
export const ANSWER_MAX = 6000;
export const ACCOMMODATION_NOTE_MAX = 1000;
export const HR_COMMENT_MAX = 3000;

// --- consent --------------------------------------------------------------------------------

export const CONSENT_VERSION = "2026-11-30";
/** What the candidate agrees to (shown on the portal, stored with the consent). Recording items are left out of a written (accommodation) interview; the face check only when it is on. */
export const CONSENT_ITEMS = {
  video: "Video recording of the interview",
  audio: "Audio recording of the interview",
  transcription: "Turning my spoken answers into text with a speech-to-text service (Deepgram, or my browser's own speech service: Google for Chrome, Microsoft for Edge), which receives the audio of my spoken answers only to produce the text",
  ai: "AI analysis of my answers to produce a job-related score and report for the HR team",
  storage: "Secure storage of the recording, transcript and report for the retention period",
  face_check: "A face and eye-direction check that runs only in my browser during the interview, to warn HR when no face or more than one face is seen, or when my eyes seem to read from somewhere else (only these warnings are sent; no images are analysed anywhere else, and it never decides anything by itself)",
} as const;
export type ConsentItem = keyof typeof CONSENT_ITEMS;

/** The consent items an interview asks for. */
export const consentItemsFor = (mode: InterviewMode, faceCheck: boolean): ConsentItem[] =>
  mode === "text" ? ["ai", "storage"] : ["video", "audio", "transcription", "ai", "storage", ...(faceCheck ? (["face_check"] as const) : [])];

// --- interview language ----------------------------------------------------------------------

/** The interview language as GrowthValley names it: English, Hindi or Hinglish. */
export type InterviewLanguage = "en" | "hi" | "hinglish";

/** en | hi | hinglish from the saved language (a BCP-47 tag such as en-IN or hi-IN, or "hinglish"). */
export function languageOf(tag: string | null | undefined): InterviewLanguage {
  const t = String(tag ?? "").trim().toLowerCase();
  if (t === "hinglish" || t === "hi-latn" || t.startsWith("hi-latn")) return "hinglish";
  if (t === "hi" || t.startsWith("hi-")) return "hi";
  return "en";
}

/** The language for the browser's speech recognition and voice (BCP-47). */
export function speechLangOf(tag: string | null | undefined): string {
  const lang = languageOf(tag);
  if (lang === "hi") return "hi-IN";
  if (lang === "hinglish") return "en-IN";
  const t = String(tag ?? "").trim();
  return /^en-[A-Za-z]{2}$/.test(t) ? t : "en-IN";
}

export const languageNameOf: Record<InterviewLanguage, string> = { en: "English", hi: "Hindi", hinglish: "Hinglish (Hindi and English mixed)" };

/** The practice question in the interview language (as on GrowthValley). */
export const PRACTICE_QUESTIONS: Record<InterviewLanguage, string> = {
  en: "Tell us what you did yesterday, in two or three sentences.",
  hi: "कल आपने क्या किया, दो-तीन वाक्यों में बताइए।",
  hinglish: "Kal aapne kya kiya, do-teen sentences mein batayiye.",
};

// --- must-ask questions ------------------------------------------------------------------------

export const MUST_ASK_MAX = 15;
export const MUST_ASK_TEXT_MAX = 500;

/**
 * Reads HR's must-ask lines: "section: question" or just "question"
 * (job-specific). A section can be its key or its label's first word
 * ("technical", "behavioural", "problem_solving"…). Empty lines are dropped.
 * `keys`: the interview's section keys, so sections HR added are read too
 * (a line without a known section goes to job-specific, else the first of them).
 */
export function parseMustAsk(lines: readonly string[], keys?: readonly string[]): { section: SectionKey; text: string }[] {
  const out: { section: SectionKey; text: string }[] = [];
  const alias: Record<string, SectionKey> = {
    intro: "intro", introduction: "intro", technical: "technical", problem_solving: "problem_solving", problem: "problem_solving",
    "problem solving": "problem_solving", job_specific: "job_specific", "job specific": "job_specific", job: "job_specific",
    experience: "experience", behavioral: "behavioral", behavioural: "behavioral",
  };
  for (const k of keys ?? []) alias[k] = k;
  const fallback = !keys?.length || keys.includes("job_specific") ? "job_specific" : keys[0];
  for (const raw of lines) {
    const line = raw.trim();
    if (!line) continue;
    const m = /^([a-z][a-z0-9 _]{1,39}):\s*(.+)$/i.exec(line);
    const section = m && Object.hasOwn(alias, m[1].trim().toLowerCase()) ? alias[m[1].trim().toLowerCase()] : undefined;
    const text = (section ? m![2] : line).trim().slice(0, MUST_ASK_TEXT_MAX);
    if (text.length >= 5) out.push({ section: section ?? fallback, text });
    if (out.length >= MUST_ASK_MAX) break;
  }
  return out;
}

// --- picking times ---------------------------------------------------------------------------------

export type SlotRules = { startHour: number; endHour: number; skipSundays: boolean; durationMinutes: number; timeZone?: string };

/** Whether a time is a slot an interview may start at: on the half hour, in working hours, not on a skipped Sunday. */
export function isWorkingSlot(t: Date, rules: SlotRules): boolean {
  if (t.getTime() % (30 * 60_000) !== 0) return false;
  return nextWorkingSlot(t, { ...rules, delayHours: 0 }).getTime() === t.getTime();
}

/**
 * The next `count` working slots from `from` (plus `minLeadHours`), at least
 * `gapHours` apart, so a candidate sees a spread of times rather than six
 * half-hours in a row. Slots never go past `maxDays` ahead.
 */
export function workingSlots(from: Date, rules: SlotRules, count: number, opts: { minLeadHours?: number; gapHours?: number; maxDays?: number } = {}): Date[] {
  const gap = (opts.gapHours ?? 3) * 3600_000;
  const until = from.getTime() + (opts.maxDays ?? 14) * 86400_000;
  const out: Date[] = [];
  let t = nextWorkingSlot(from, { ...rules, delayHours: opts.minLeadHours ?? 2 });
  while (out.length < count && t.getTime() <= until) {
    out.push(t);
    t = nextWorkingSlot(new Date(t.getTime() + gap), { ...rules, delayHours: 0 });
  }
  return out;
}

// --- work queues and bulk actions (admin) --------------------------------------------------------

/** Lists of interviews waiting for HR, shown as "Needs attention" on the dashboard. */
export const ATTENTION_QUEUES = ["awaiting_decision", "accommodation", "evaluation_failed", "unfinished", "missed", "unscheduled"] as const;
export type AttentionQueue = (typeof ATTENTION_QUEUES)[number];
export const isAttentionQueue = (v: unknown): v is AttentionQueue => typeof v === "string" && (ATTENTION_QUEUES as readonly string[]).includes(v);

export const attentionQueueInfo: Record<AttentionQueue, { label: string; hint: string }> = {
  awaiting_decision: { label: "Awaiting your decision", hint: "Evaluated, with no HR decision yet. Shortlist, reject or move them on." },
  accommodation: { label: "Accommodation requests", hint: "Candidates who asked for another way to interview. Allow a written interview or arrange one." },
  evaluation_failed: { label: "Evaluation failed", hint: "The AI couldn't score these. Evaluate again." },
  unfinished: { label: "Unfinished (link expired)", hint: "Started but not finished in time. Evaluate what was answered, or give a new time." },
  missed: { label: "Missed", hint: "The link closed without the interview being started. Give a new time or cancel." },
  unscheduled: { label: "Not scheduled", hint: "Created without a time. Schedule them to send the invitation." },
};

/** What HR can do to many interviews at once (Schedule → select → action). */
// resend / deadline / score / decision / export / cancel are GrowthValley's bulk bar; the rest stay for the API.
export const BULK_ACTIONS = ["remind", "resend_invite", "resend", "auto_schedule", "extend_24h", "deadline", "evaluate", "score", "decision", "shortlist", "reject", "cancel"] as const;
export type BulkAction = (typeof BULK_ACTIONS)[number];
export const isBulkAction = (v: unknown): v is BulkAction => typeof v === "string" && (BULK_ACTIONS as readonly string[]).includes(v);
export const BULK_MAX = 100;

export const bulkActionLabel: Record<BulkAction, string> = {
  remind: "Send a reminder",
  resend_invite: "Send the invitation again",
  auto_schedule: "Schedule at the next free time",
  extend_24h: "Keep the link open 24 hours longer",
  resend: "Resend the invitation",
  deadline: "Change the deadline",
  score: "Score again",
  decision: "Set the HR decision",
  evaluate: "Evaluate (again)",
  shortlist: "Shortlist",
  reject: "Reject",
  cancel: "Cancel the interview",
};

/** Limits for HR's own message to a candidate. */
export const HR_MESSAGE_SUBJECT_MAX = 150;
export const HR_MESSAGE_BODY_MAX = 4000;
/** Hours the link window can be extended by in one go. */
export const EXTEND_HOURS = [2, 6, 24, 48, 72] as const;
