import "server-only";
import { STARTS_MAX, STARTS_MIN, migrateStarts } from "./starts";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { VOICE_NAME } from "./speech";
import {
  CRITERIA_KEYS, DEFAULT_SETTINGS, DIFFICULTIES, cleanWeightRows, criteriaRowsOf, sectionRowsOf, weightsOfRows, deadlineReminderHours, inactiveMinutesOf, parseDeadlineReminderHours, MUST_ASK_MAX, MUST_ASK_TEXT_MAX, REMINDER_OFFSETS, SECTION_KEYS, clamp, effectiveSettings, parseMustAsk, safeTimeZone,
  type AiInterviewSettings, type JobOverride, type QuestionTemplate, type ReminderOffset, type WeightRow,
} from "./types";
import {
  DEFAULT_TEMPLATES, EMAIL_BODY_MAX, EMAIL_BODY_MIN, EMAIL_SUBJECT_MAX, NOTIFICATION_KINDS, WA_LANGUAGE, WA_NAME, isEmailOnlyKind, isPlaceholder, unknownPlaceholders,
  type NotificationTemplates,
} from "./templates";

// AI interview settings (one document) and per-job overrides. Server-only.
// Collection "aiInterviewSettings": _id "global" holds the settings and the
// notification templates; _id "job:<careerSlug>" holds one job's overrides.

const COLLECTION = "aiInterviewSettings";

type GlobalDoc = { _id: "global"; settings: AiInterviewSettings; templates: NotificationTemplates; updatedAt: Date; updatedBy: string };
type JobDoc = { _id: string; careerSlug: string; override: JobOverride; updatedAt: Date; updatedBy: string };

const col = () => getDb().collection<GlobalDoc | JobDoc>(COLLECTION);

// Read on every application and portal request: keep it 30 s in memory.
const CACHE_MS = 30_000;
const g = globalThis as unknown as { _aiSettingsCache?: { at: number; value: { settings: AiInterviewSettings; templates: NotificationTemplates } } };

/** Merges a stored value over the defaults, so settings saved before a new field existed still work. */
function withDefaults(saved: Partial<AiInterviewSettings> | undefined): AiInterviewSettings {
  const s = { ...DEFAULT_SETTINGS, ...(saved ?? {}) };
  // "Starts allowed" (GrowthValley): migrated from the older "Resumes after interruption".
  const maxStarts = migrateStarts(saved);
  return {
    ...s,
    maxStarts,
    maxResumes: maxStarts - 1,
    // The section and scoring rows (GrowthValley's editable rows). Settings saved before them have
    // fixed weights per built-in key: those become rows with the built-in names (sectionRowsOf).
    ...rowFields(saved),
    channels: { ...DEFAULT_SETTINGS.channels, ...(saved?.channels ?? {}) },
    fresher: { ...DEFAULT_SETTINGS.fresher, ...(saved?.fresher ?? {}) },
    experienced: { ...DEFAULT_SETTINGS.experienced, ...(saved?.experienced ?? {}) },
    automation: { ...DEFAULT_SETTINGS.automation, ...(saved?.automation ?? {}) },
  };
}

/** sectionRows / criteriaRows and the weights by key, always in step (older settings: rows made from the weights). */
export function rowFields(saved: Partial<Pick<AiInterviewSettings, "sectionRows" | "sectionWeights" | "criteriaRows" | "criteriaWeights">> | undefined) {
  // A saved set of weights is used as it is (not merged over the defaults), so a removed row stays
  // removed. Older weights (built-in keys only, no rows) are filled from the defaults as before.
  const fill = (w: Record<string, number> | undefined, rows: unknown, def: Record<string, number>, builtIn: readonly string[]) =>
    w && Object.keys(w).length ? (!rows && Object.keys(w).every((k) => builtIn.includes(k)) ? { ...def, ...w } : w) : undefined;
  const sectionRows = sectionRowsOf({ sectionRows: saved?.sectionRows, sectionWeights: fill(saved?.sectionWeights, saved?.sectionRows, DEFAULT_SETTINGS.sectionWeights, SECTION_KEYS) });
  const criteriaRows = criteriaRowsOf({ criteriaRows: saved?.criteriaRows, criteriaWeights: fill(saved?.criteriaWeights, saved?.criteriaRows, DEFAULT_SETTINGS.criteriaWeights, CRITERIA_KEYS) });
  return { sectionRows, sectionWeights: weightsOfRows(sectionRows), criteriaRows, criteriaWeights: weightsOfRows(criteriaRows) };
}

function templatesWithDefaults(saved: Partial<NotificationTemplates> | undefined): NotificationTemplates {
  return {
    email: { ...DEFAULT_TEMPLATES.email, ...(saved?.email ?? {}) },
    whatsapp: { ...DEFAULT_TEMPLATES.whatsapp, ...(saved?.whatsapp ?? {}) },
  };
}

/** Global settings and templates (defaults when nothing is saved or the database can't be read). */
export async function getAiSettings(): Promise<{ settings: AiInterviewSettings; templates: NotificationTemplates }> {
  const hit = g._aiSettingsCache;
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  let value = { settings: withDefaults(undefined), templates: templatesWithDefaults(undefined) };
  if (hasDatabaseUrl()) {
    try {
      const doc = (await col().findOne({ _id: "global" })) as GlobalDoc | null;
      if (doc) value = { settings: withDefaults(doc.settings), templates: templatesWithDefaults(doc.templates) };
    } catch {
      // The database is unreachable. Use the last good settings if there are
      // any, else the defaults (AI interviews off), and don't cache either:
      // the next call asks the database again, so a short outage doesn't turn
      // interviews off for every application in the next 30 seconds.
      return hit?.value ?? value;
    }
  }
  g._aiSettingsCache = { at: Date.now(), value };
  // The admin's date helper (ai-interviews/ui.tsx fmt) shows dates in the company time zone.
  (globalThis as { _aiCompanyTz?: string })._aiCompanyTz = safeTimeZone(value.settings.timeZone);
  return value;
}

export const clearAiSettingsCache = () => {
  g._aiSettingsCache = undefined;
};

export async function getJobOverride(careerSlug: string | null | undefined): Promise<JobOverride | null> {
  if (!careerSlug || !hasDatabaseUrl()) return null;
  try {
    const doc = (await col().findOne({ _id: `job:${careerSlug}` })) as JobDoc | null;
    return doc?.override ?? null;
  } catch {
    return null;
  }
}

/** The settings an interview for this job runs with. */
export async function settingsForJob(careerSlug: string | null | undefined): Promise<AiInterviewSettings> {
  const [{ settings }, override] = await Promise.all([getAiSettings(), getJobOverride(careerSlug)]);
  return effectiveSettings(settings, override);
}

export async function listJobOverrides(): Promise<JobDoc[]> {
  if (!hasDatabaseUrl()) return [];
  try {
    return (await col().find({ _id: { $regex: "^job:" } }).toArray()) as JobDoc[];
  } catch {
    return [];
  }
}

export async function saveAiSettings(settings: AiInterviewSettings, templates: NotificationTemplates, by: string) {
  await col().updateOne(
    { _id: "global" },
    { $set: { settings, templates, updatedAt: new Date(), updatedBy: by } },
    { upsert: true }
  );
  clearAiSettingsCache();
}

export async function saveJobOverride(careerSlug: string, override: JobOverride, by: string) {
  await col().updateOne(
    { _id: `job:${careerSlug}` },
    { $set: { careerSlug, override, updatedAt: new Date(), updatedBy: by } },
    { upsert: true }
  );
}

export async function deleteJobOverride(careerSlug: string) {
  await col().deleteOne({ _id: `job:${careerSlug}` });
}

// --- reading the settings form ---------------------------------------------------------

export type FieldErrors = Record<string, string>;

const num = (f: FormData, k: string, lo: number, hi: number, e: FieldErrors, label: string, fallback: number): number => {
  const raw = String(f.get(k) ?? "").trim();
  if (raw === "") return fallback;
  const n = Number(raw);
  // Whole numbers only, as GrowthValley ("must be a whole number from … to …").
  if (!Number.isInteger(n) || n < lo || n > hi) {
    e[k] = `${label} must be a whole number from ${lo} to ${hi}.`;
    return fallback;
  }
  return n;
};
const bool = (f: FormData, k: string) => f.get(k) === "on";
const lines = (raw: unknown, max: number) =>
  String(raw ?? "")
    .split(/\r?\n/)
    .map((l) => l.trim().slice(0, 200))
    .filter(Boolean)
    .slice(0, max);

function readTemplate(f: FormData, prefix: string, fallback: QuestionTemplate, e: FieldErrors): QuestionTemplate {
  const focus = lines(f.get(`${prefix}.focus`), 20);
  const guidance = String(f.get(`${prefix}.guidance`) ?? "").trim().slice(0, 2000);
  const d = String(f.get(`${prefix}.difficulty`) ?? "");
  if (!focus.length) e[`${prefix}.focus`] = "Add at least one topic.";
  return {
    focus: focus.length ? focus : fallback.focus,
    guidance,
    difficulty: (DIFFICULTIES as readonly string[]).includes(d) ? (d as QuestionTemplate["difficulty"]) : fallback.difficulty,
  };
}

function readWeights<K extends string>(f: FormData, prefix: string, keys: readonly K[], e: FieldErrors, label: string): Record<K, number> {
  const out = {} as Record<K, number>;
  for (const k of keys) out[k] = num(f, `${prefix}.${k}`, 0, 100, e, label, 0);
  const sum = keys.reduce((s, k) => s + out[k], 0);
  if (sum !== 100) e[prefix] = `${label} must add up to 100 (now ${sum}).`;
  return out;
}

/**
 * "Interview sections" or "Scoring" rows (GrowthValley's editable rows), sent by the form as JSON in
 * `sectionRows` / `criteriaRows`. A form from before the rows (fixed fields `section.<key>`) still works.
 */
function readRows(f: FormData, field: "sectionRows" | "criteriaRows", prefix: "section" | "criteria", keys: readonly string[], e: FieldErrors, label: string, fallback: WeightRow[]): WeightRow[] {
  if (!f.has(field)) {
    const w = readWeights(f, prefix, keys, e, label);
    return keys.map((k) => ({ key: k, label: fallback.find((r) => r.key === k)?.label ?? k, weight: w[k] }));
  }
  let raw: unknown = null;
  try {
    raw = JSON.parse(String(f.get(field) ?? ""));
  } catch {
    raw = null;
  }
  const { rows, error } = cleanWeightRows(raw, label);
  if (error) {
    e[prefix] = error;
    return fallback;
  }
  return rows;
}

/** The section rows the form sends (for checking HR's questions); the saved ones when it sends none or they are invalid. */
function sectionRowsFromForm(f: FormData, base: AiInterviewSettings): WeightRow[] {
  if (!f.has("sectionRows")) return sectionRowsOf(base);
  try {
    const { rows } = cleanWeightRows(JSON.parse(String(f.get("sectionRows") ?? "")), "");
    return rows.length ? rows : sectionRowsOf(base);
  } catch {
    return sectionRowsOf(base);
  }
}

/** The section and scoring rows with their weights. */
function sectionAndScoring(f: FormData, base: AiInterviewSettings, e: FieldErrors) {
  const sectionRows = readRows(f, "sectionRows", "section", SECTION_KEYS, e, "Interview sections", sectionRowsOf(base));
  const criteriaRows = readRows(f, "criteriaRows", "criteria", CRITERIA_KEYS, e, "Scoring", criteriaRowsOf(base));
  return { sectionRows, sectionWeights: weightsOfRows(sectionRows), criteriaRows, criteriaWeights: weightsOfRows(criteriaRows) };
}

/** HR's must-ask questions: one per line, "section: question" or just the question. */
function readMustAsk(f: FormData, e: FieldErrors, sections: WeightRow[]): string[] {
  const raw = String(f.get("mustAskQuestions") ?? "").split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (raw.length > MUST_ASK_MAX) e.mustAskQuestions = `Up to ${MUST_ASK_MAX} questions.`;
  const long = raw.find((l) => l.length > MUST_ASK_TEXT_MAX + 20);
  if (long) e.mustAskQuestions = `Keep each question under ${MUST_ASK_TEXT_MAX} characters.`;
  const keys = sections.map((r) => r.key);
  const parsed = parseMustAsk(raw, keys);
  if (raw.length && parsed.length < Math.min(raw.length, MUST_ASK_MAX)) e.mustAskQuestions = "Each line needs a question of at least 5 characters.";
  // GrowthValley: an HR question whose section was removed must be moved to another one or deleted.
  const orphan = parsed.findIndex((q) => !keys.includes(q.section));
  if (orphan >= 0 && !e.mustAskQuestions) e.mustAskQuestions = `Question ${orphan + 1}: choose one of the interview sections (its section was removed).`;
  return raw.slice(0, MUST_ASK_MAX);
}

/** Reads the interview part of the form (shared by the global settings and a job override). */
export function readInterviewFields(f: FormData, base: AiInterviewSettings, e: FieldErrors) {
  return {
    durationMinutes: num(f, "durationMinutes", 10, 60, e, "Interview length", base.durationMinutes),
    questionCount: num(f, "questionCount", 4, 30, e, "Number of questions", base.questionCount),
    maxFollowUps: num(f, "maxFollowUps", 0, 10, e, "Follow-up questions", base.maxFollowUps),
    passingScore: num(f, "passingScore", 0, 100, e, "Passing score", base.passingScore),
    ...sectionAndScoring(f, base, e),
    fresher: readTemplate(f, "fresher", base.fresher, e),
    experienced: readTemplate(f, "experienced", base.experienced, e),
    technicalCategories: lines(f.get("technicalCategories"), 30),
    mustAskQuestions: readMustAsk(f, e, sectionRowsFromForm(f, base)),
    mcqEnabled: bool(f, "mcqEnabled"),
    mcqCount: num(f, "mcqCount", 1, 20, e, "Test questions", base.mcqCount),
    mcqMinutes: num(f, "mcqMinutes", 1, 30, e, "Test time", base.mcqMinutes),
    mcqWeight: num(f, "mcqWeight", 0, 100, e, "Test weight", base.mcqWeight),
    // A BCP-47 tag (en-IN, hi-IN) or "hinglish" (GrowthValley's interview languages: languageOf() in types.ts).
    language: /^(?:[a-z]{2,3}(?:-[A-Z]{2})?|hinglish)$/.test(String(f.get("language") ?? "")) ? String(f.get("language")) : base.language,
    // GrowthValley's per-job / template fields, only when the form has them (so a job or template
    // form without them doesn't pin the global value): selfExtendDays and the deadline reminders.
    ...(f.has("selfExtendDays") ? { selfExtendDays: num(f, "selfExtendDays", 0, 14, e, "Extra days a candidate may add", base.selfExtendDays ?? 2) } : {}),
    ...(f.has("reminderHoursBeforeDeadline") || f.has("inactiveMinutes") ? readDeadlineReminders(f, base, e) : {}),
    // "Starts allowed" (GrowthValley's maxAttempts, also per job and in templates), only when the form has it.
    ...(f.has("maxStarts") ? startsFields(num(f, "maxStarts", STARTS_MIN, STARTS_MAX, e, "Starts allowed", migrateStarts(base))) : {}),
  };
}

/** maxStarts with the older maxResumes kept in step (starts.ts). */
const startsFields = (maxStarts: number) => ({ maxStarts, maxResumes: maxStarts - 1 });

/** The company time zone: an IANA name the server knows (empty keeps the saved one). */
function readTimeZone(f: FormData, current: AiInterviewSettings, e: FieldErrors): string {
  const raw = String(f.get("timeZone") ?? "").trim();
  const keep = current.timeZone || DEFAULT_SETTINGS.timeZone || "Asia/Kolkata";
  if (!raw) return keep;
  const ok = safeTimeZone(raw, "");
  if (!ok) {
    e.timeZone = "Not a known time zone: choose one from the list (e.g. Asia/Kolkata, Europe/London, UTC).";
    return keep;
  }
  return ok;
}

/** reminderHoursBeforeDeadline ("24, 1"), continueReminder and inactiveMinutes; fields the form didn't send keep their saved value. */
function readDeadlineReminders(f: FormData, current: AiInterviewSettings, e: FieldErrors): Pick<AiInterviewSettings, "reminderHoursBeforeDeadline" | "continueReminder" | "inactiveMinutes"> {
  let hours = deadlineReminderHours(current.reminderHoursBeforeDeadline);
  if (f.has("reminderHoursBeforeDeadline")) {
    const r = parseDeadlineReminderHours(String(f.get("reminderHoursBeforeDeadline") ?? ""));
    if (r.error) e.reminderHoursBeforeDeadline = r.error;
    hours = r.value;
  }
  const hasInactive = f.has("inactiveMinutes");
  return {
    reminderHoursBeforeDeadline: hours,
    continueReminder: hasInactive || f.has("continueReminder") ? bool(f, "continueReminder") : current.continueReminder !== false,
    inactiveMinutes: hasInactive ? Math.round(num(f, "inactiveMinutes", 15, 1440, e, "Inactive minutes", inactiveMinutesOf(current))) : inactiveMinutesOf(current),
  };
}

/** The AI voice (Settings → Candidate interview page): "" = the server's default, a Deepgram voice name, or "off" (English only). */
function readVoice(f: FormData, k: string, current: string, e: FieldErrors, allowOff: boolean): string {
  if (!f.has(k)) return current;
  const raw = String(f.get(k) ?? "").trim().toLowerCase();
  if (!raw) return "";
  if ((raw === "off" && !allowOff) || !VOICE_NAME.test(raw)) {
    e[k] = "A Deepgram voice name such as aura-2-thalia-en" + (allowOff ? ", or off." : ".");
    return current;
  }
  return raw;
}

export function readSettingsForm(f: FormData, current: AiInterviewSettings): { value: AiInterviewSettings; errors: FieldErrors } {
  const e: FieldErrors = {};
  const reminders = REMINDER_OFFSETS.filter((o) => bool(f, `reminder.${o}`)) as ReminderOffset[];
  const value: AiInterviewSettings = {
    ...current,
    enabled: bool(f, "enabled"),
    autoSchedule: bool(f, "autoSchedule"),
    startRightAway: bool(f, "startRightAway"),
    inviteDelayMinutes: num(f, "inviteDelayMinutes", 0, 60, e, "Invitation delay", current.inviteDelayMinutes),
    linkOpenDays: num(f, "linkOpenDays", 1, 30, e, "Days to take it", current.linkOpenDays),
    scheduleDelayHours: num(f, "scheduleDelayHours", 0, 336, e, "Schedule delay", current.scheduleDelayHours),
    workdayStartHour: num(f, "workdayStartHour", 0, 22, e, "Working day start", current.workdayStartHour),
    workdayEndHour: num(f, "workdayEndHour", 1, 24, e, "Working day end", current.workdayEndHour),
    skipSundays: bool(f, "skipSundays"),
    joinWindowHours: num(f, "joinWindowHours", 1, 168, e, "Link open for", current.joinWindowHours),
    earlyJoinMinutes: num(f, "earlyJoinMinutes", 0, 120, e, "Early join", current.earlyJoinMinutes),
    fresherBelowYears: num(f, "fresherBelowYears", 0, 10, e, "Fresher threshold", current.fresherBelowYears),
    maxStarts: num(f, "maxStarts", STARTS_MIN, STARTS_MAX, e, "Starts allowed", migrateStarts(current)),
    maxResumes: 0, // maxStarts - 1, set below
    candidateReschedules: num(f, "candidateReschedules", 0, 5, e, "Candidate reschedules", current.candidateReschedules),
    recordVideo: bool(f, "recordVideo"),
    retentionDays: num(f, "retentionDays", 0, 3650, e, "Retention", current.retentionDays),
    channels: { email: bool(f, "channel.email"), whatsapp: bool(f, "channel.whatsapp"), calendar: bool(f, "channel.calendar") },
    reminders,
    notifyHrOnEvaluation: bool(f, "notifyHrOnEvaluation"),
    practiceEnabled: bool(f, "practiceEnabled"),
    faceCheck: bool(f, "faceCheck"),
    hardTimeLimit: bool(f, "hardTimeLimit"),
    graceMinutes: num(f, "graceMinutes", 0, 30, e, "Grace minutes", current.graceMinutes),
    digestEnabled: bool(f, "digestEnabled"),
    digestHour: num(f, "digestHour", 0, 23, e, "Digest hour", current.digestHour),
    // GrowthValley parity (Settings → Interview, Reminders, Time zone).
    salaryDifficulty: bool(f, "salaryDifficulty"),
    aiVoice: bool(f, "aiVoice"),
    candidateCompletionEmail: bool(f, "candidateCompletionEmail"),
    timeZone: readTimeZone(f, current, e),
    selfExtendDays: num(f, "selfExtendDays", 0, 14, e, "Extra days a candidate may add", current.selfExtendDays ?? 2),
    voiceModel: readVoice(f, "voiceModel", current.voiceModel ?? "", e, true),
    voiceModelHi: readVoice(f, "voiceModelHi", current.voiceModelHi ?? "", e, false),
    // GrowthValley's reminders: hours before the deadline ("24, 1"), and "Continue your interview"
    // after `inactiveMinutes`. A form without these fields (older page) keeps the saved values.
    ...readDeadlineReminders(f, current, e),
    automation: {
      shortlistOn: bool(f, "automation.shortlistOn"),
      shortlistScore: num(f, "automation.shortlistScore", 0, 100, e, "Shortlist score", current.automation.shortlistScore),
      reviewOn: bool(f, "automation.reviewOn"),
      reviewScore: num(f, "automation.reviewScore", 0, 100, e, "Review score", current.automation.reviewScore),
      // "Notify HR immediately" (GrowthValley's priority rule): PRIORITY in the HR email at or above this score.
      priorityOn: bool(f, "automation.priorityOn"),
      priorityScore: num(f, "automation.priorityScore", 0, 100, e, "Priority score", current.automation.priorityScore ?? 85),
    },
    ...readInterviewFields(f, current, e),
  };
  // The older setting follows "Starts allowed" (code that still reads it keeps the same rule).
  value.maxResumes = value.maxStarts - 1;
  if (value.automation.shortlistOn && value.automation.reviewOn && value.automation.reviewScore > value.automation.shortlistScore) {
    e["automation.reviewScore"] = "The review score must not be above the shortlist score.";
  }
  if (value.workdayEndHour <= value.workdayStartHour) e.workdayEndHour = "The working day must end after it starts.";
  if (value.workdayEndHour - value.workdayStartHour < value.durationMinutes / 60) {
    e.workdayEndHour = "The working day is shorter than one interview.";
  }
  return { value, errors: e };
}

export function readTemplatesForm(f: FormData, current: NotificationTemplates): { value: NotificationTemplates; errors: FieldErrors } {
  const e: FieldErrors = {};
  const value: NotificationTemplates = { email: { ...current.email }, whatsapp: { ...current.whatsapp } };
  for (const kind of NOTIFICATION_KINDS) {
    // A template the form did not send (a page from before it existed) keeps its saved text.
    if (!f.has(`email.${kind}.subject`) && !f.has(`email.${kind}.body`)) continue;
    const subject = String(f.get(`email.${kind}.subject`) ?? "").trim();
    const body = String(f.get(`email.${kind}.body`) ?? "").replace(/\r\n/g, "\n").trim();
    // GrowthValley's template rules: a subject up to 200 characters, a message of at least 10, and
    // only known placeholders (a typo such as {{nmae}} would otherwise reach the candidate as a gap).
    if (!subject || subject.length > EMAIL_SUBJECT_MAX) e[`email.${kind}.subject`] = `Enter a subject (up to ${EMAIL_SUBJECT_MAX} characters).`;
    if (body.length < EMAIL_BODY_MIN || body.length > EMAIL_BODY_MAX) e[`email.${kind}.body`] = `Write the message (${EMAIL_BODY_MIN} to ${EMAIL_BODY_MAX} characters).`;
    for (const [part, text] of [["subject", subject], ["body", body]] as const) {
      const unknown = unknownPlaceholders(text);
      if (unknown.length && !e[`email.${kind}.${part}`]) {
        e[`email.${kind}.${part}`] = `Unknown placeholder ${unknown.map((k) => `{{${k}}}`).join(", ")}. Use only the placeholders listed above.`;
      }
    }
    if (!e[`email.${kind}.subject`] && !e[`email.${kind}.body`]) value.email[kind] = { subject, body };
    if (isEmailOnlyKind(kind)) continue;
    const name = String(f.get(`wa.${kind}.name`) ?? "").trim();
    const language = String(f.get(`wa.${kind}.language`) ?? "").trim();
    const params = String(f.get(`wa.${kind}.params`) ?? "")
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (!WA_NAME.test(name)) e[`wa.${kind}.name`] = "Lowercase letters, numbers and _ only (the template's name in Meta).";
    if (!WA_LANGUAGE.test(language)) e[`wa.${kind}.language`] = "A language code such as en or en_US.";
    const bad = params.filter((p) => !isPlaceholder(p));
    if (bad.length) e[`wa.${kind}.params`] = `Unknown placeholder: ${bad.join(", ")}.`;
    if (WA_NAME.test(name) && WA_LANGUAGE.test(language) && !bad.length) {
      value.whatsapp[kind] = { name, language, params: params.filter(isPlaceholder).slice(0, 10) };
    }
  }
  return { value, errors: e };
}

/** Keeps only valid numbers in a per-job override read from the form. */
export function readJobOverrideForm(f: FormData, base: AiInterviewSettings): { value: JobOverride; errors: FieldErrors } {
  const e: FieldErrors = {};
  const fields = readInterviewFields(f, base, e);
  // The job's interview must still fit in the general working day, or no time could ever be offered.
  const len = (fields as { durationMinutes?: number }).durationMinutes;
  if (typeof len === "number" && base.workdayEndHour - base.workdayStartHour < len / 60) {
    e.durationMinutes = `Longer than the working day (${base.workdayStartHour}:00–${base.workdayEndHour}:00 in Settings). Shorten it, or lengthen the working day first.`;
  }
  return { value: { enabled: bool(f, "enabled"), ...fields }, errors: e };
}

export { clamp, safeTimeZone };
