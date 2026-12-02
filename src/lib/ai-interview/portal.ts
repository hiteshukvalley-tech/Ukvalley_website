import "server-only";
import { speechProvider, voiceProvider } from "./speech";
import { cookies } from "next/headers";
import { getSiteSettings } from "@/lib/settings";
import { hashDeviceKey, hashToken, isTokenShape, newDeviceKey, sameHash } from "./crypto";
import { currentQuestion, effectiveClosesAt, mainNumberOf, nothingLeft } from "./lifecycle";
import { selfRescheduleSlots, selfReschedulesLeft } from "./hr-tools";
import { INTERRUPTION_MS, followUpPending, interviewEndsAt, outOfStarts, resumeCounts, selfExtendInfo, startsAllowedOf, startsLeftOf, startsUsedOf, welcomeMcq } from "./rules";
import { getAiSettings } from "./settings-store";
import { audit, getInterview, getInterviewByTokenHash, updateInterview, type InterviewRecord } from "./store";
import {
  CONSENT_ITEMS, PRACTICE_QUESTIONS, consentItemsFor, languageNameOf, languageOf, safeTimeZone, sectionRowsOf, speechLangOf,
  type ConsentItem, type InterviewLanguage, type InterviewMode, type PortalMcq, type PortalQuestion, type SectionKey,
} from "./types";

// The candidate's side of an interview: which screen to show for a link, and
// the device lock. Server-only. The link token is the only credential; it
// works from `earlyJoinMinutes` before the start until `closesAt`. When the
// candidate starts, an httpOnly cookie binds the interview to that browser, so
// a forwarded link can't be used by someone else mid-interview (HR can
// release the lock).

// The consent texts and version live in types.ts (client-safe), so the portal page shows the same words.
export { CONSENT_ITEMS, CONSENT_VERSION, type ConsentItem } from "./types";

/** The consent items this interview asks for (the face check only when it is on). */
export const requiredConsent = (i: Pick<InterviewRecord, "mode" | "config">): ConsentItem[] => consentItemsFor(i.mode, i.config.faceCheck !== false);

const cookieName = (id: string) => `uk_iv_${id.replace(/[^a-z0-9]/gi, "").slice(0, 16)}`;

export type Phase =
  | "invalid"
  | "too_early"
  | "closed"
  | "cancelled"
  | "withdrawn"
  | "completed"
  | "accommodation_pending"
  | "other_device"
  | "resume_limit"
  | "welcome"
  /** started: the AI is preparing the questions */
  | "preparing"
  /** the last answer is saved and the AI is deciding on a follow-up */
  | "waiting"
  | "interview"
  | "test"
  /** everything answered: completing (the page asks for it at once) */
  | "finish";

export type PortalState = {
  phase: Phase;
  /** the server's clock when this was sent: the page times the test and the time limit against it */
  serverNow: string;
  /** speech-to-text engine: "deepgram" (live, any browser; token from the speech_token action) or the browser's own */
  speechProvider: "deepgram" | "browser";
  /** the AI voice: "server" (Deepgram, mixed into the recording; GET /interview/<token>/voice/<n>) or the browser's own */
  voice: "server" | "browser";
  company: string;
  candidateName: string;
  position: string;
  startsAt: string | null;
  closesAt: string | null;
  durationMinutes: number;
  sections: { key: SectionKey; label: string }[];
  questionCount: number;
  mode: InterviewMode;
  /** the saved language tag (en-IN…), the GrowthValley code, its name and the browser's speech language */
  language: string;
  languageCode: InterviewLanguage;
  languageName: string;
  speechLang: string;
  retentionDays: number;
  consented: boolean;
  /** what the consent screen asks for, in order */
  consentItems: { key: ConsentItem; label: string }[];
  /** the camera / microphone check passed (needed to start a video interview) */
  deviceChecked: boolean;
  /** an interview that was started and interrupted */
  resuming: boolean;
  question: (PortalQuestion & { number: number }) | null;
  /** the index of the current question in the list asked so far (for the AI voice) */
  questionIndex: number | null;
  answered: number;
  test: { questions: PortalMcq[]; minutes: number; count: number; deadline: string | null; submitted: boolean; chosen: Record<string, number> } | null;
  /** the multiple-choice test of this interview's settings, for the welcome screen (GrowthValley's `mcq`), or null */
  mcq: { count: number; minutes: number } | null;
  /** starts (first start plus resumes) still allowed (GrowthValley's attemptsLeft): 1 before the start = "You can start this interview once" */
  startsLeft: number;
  /** the next recording segment number */
  segment: number;
  startedAt: string | null;
  hrEmail: string;
  /** the candidate may move the interview themselves: the times offered, in their time zone */
  reschedule: { left: number; slots: string[]; timeZone: string } | null;
  /** offer the practice question before Start (settings), in the interview language */
  practice: boolean;
  practiceQuestion: string;
  /** count faces in the camera during the interview (settings and consent) */
  faceCheck: boolean;
  /** the hard time limit: its length, and when it ends (from the first question), or null */
  hardMinutes: number | null;
  endsAt: string | null;
  endedBy: "time_limit" | null;
  /** what the AI interviewer says first and last */
  greeting: string;
  closing: string;
  /** preparing the questions failed just now (the page keeps waiting; it is retried) */
  planFailed: boolean;
  /** the company time zone (AI interview settings): deadlines are shown in it next to the candidate's own time */
  companyTimeZone: string;
  /** "I need more time": the candidate may move the deadline once by `days` (settings → selfExtendDays) */
  extend: { canExtend: boolean; days: number; extendedAt: string | null };
};

/** The interview for a link, or null. Never throws on a malformed token. */
export async function interviewForToken(token: string): Promise<InterviewRecord | null> {
  if (!isTokenShape(token)) return null;
  // A database error throws (callers show "unavailable, try again"), so a
  // short outage never tells a candidate their link is invalid.
  return getInterviewByTokenHash(hashToken(token));
}

/** Whether this browser holds the device lock (or no lock is set yet). */
export async function deviceOk(i: InterviewRecord): Promise<boolean> {
  if (!i.device) return true;
  const key = (await cookies()).get(cookieName(i.id))?.value;
  return !!key && sameHash(hashDeviceKey(key), i.device.keyHash);
}

/** Binds the interview to this browser: sets the cookie and returns the hash to store. */
export async function bindDevice(i: InterviewRecord, token: string): Promise<string> {
  const key = newDeviceKey();
  (await cookies()).set(cookieName(i.id), key, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "strict",
    path: `/interview/${token}`,
    // Long enough to outlive a link extension or a later resume; the link itself still decides access.
    maxAge: DEVICE_COOKIE_SECONDS,
  });
  return hashDeviceKey(key);
}

const DEVICE_COOKIE_SECONDS = 14 * 86400;

/** Re-sends this browser's device cookie with a fresh lifetime (on every start or resume). */
export async function refreshDeviceCookie(i: InterviewRecord, token: string): Promise<void> {
  const jar = await cookies();
  const key = jar.get(cookieName(i.id))?.value;
  if (!key) return;
  jar.set(cookieName(i.id), key, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "strict", path: `/interview/${token}`, maxAge: DEVICE_COOKIE_SECONDS });
}

/** The saved consent covers everything this interview's mode records (switching written → video, or turning the face check on, asks again). */
export function consentCovers(i: Pick<InterviewRecord, "consent" | "mode" | "config" | "withdrawnAt">): boolean {
  if (!i.consent || i.withdrawnAt) return false;
  const given = new Set(i.consent.items ?? []);
  return requiredConsent(i).every((k) => given.has(k));
}

/** The face check runs only when it is on and the candidate agreed to it. */
const faceCheckOn = (i: InterviewRecord) => i.mode === "video" && i.config.faceCheck !== false && (i.consent?.items ?? []).includes("face_check");

export function phaseOf(i: InterviewRecord, now: Date, onDevice: boolean): Phase {
  if (i.withdrawnAt) return "withdrawn";
  if (i.status === "cancelled") return "cancelled";
  if (i.status === "completed") return "completed";
  if (i.status === "missed" || i.status === "expired" || i.status === "unscheduled" || !i.schedule) return "closed";
  // A running interview keeps a grace period past the scheduled close (effectiveClosesAt).
  if (now > (effectiveClosesAt(i) ?? i.schedule.closesAt)) return "closed";
  if (now.getTime() < i.schedule.startsAt.getTime() - i.config.earlyJoinMinutes * 60_000) return "too_early";
  if (i.status === "accommodation") return "accommodation_pending";
  if (i.status === "in_progress" || i.status === "interrupted") {
    if (!onDevice) return "other_device";
    // All answered: completing (a reload must never block it: no camera check, no resume count).
    if (nothingLeft(i)) return "finish";
    // GrowthValley's rule (start and every room request): after a break of more than 15 minutes
    // continuing needs a new start; with every start used the interview is paused.
    if (outOfStarts(i, now.getTime())) return "resume_limit";
    if (i.status === "interrupted") return "welcome";
    if (!i.questions.length) return "preparing";
    if (followUpPending(i.followUpPendingAt, now.getTime())) return "waiting";
    if (currentQuestion(i)) return "interview";
    if (i.mcq && !i.mcq.submittedAt) return "test";
    return "finish";
  }
  return "welcome";
}

/**
 * GrowthValley's checkResume, run on every room request (state, answer, test): coming back to a
 * running interview after a break of more than 15 minutes is a new start, by the same rule as
 * "start". It uses one of the starts allowed (counted once, also when several requests arrive
 * together after the break); with none left the request is refused (`refused`: the route answers
 * 429 with GrowthValley's text). Returns the current interview.
 */
export async function checkResume(i: InterviewRecord, now = new Date()): Promise<{ i: InterviewRecord; refused: boolean }> {
  if (i.status !== "in_progress" || !resumeCounts(i, now.getTime())) return { i, refused: false };
  if (startsLeftOf(i) <= 0) return { i, refused: true };
  const last = i.lastActivityAt ?? i.startedAt;
  const away = Math.round((now.getTime() - (last ? last.getTime() : now.getTime() - INTERRUPTION_MS)) / 60_000);
  const allowed = startsAllowedOf(i.config);
  const updated = await updateInterview(
    i.id,
    { $inc: { resumes: 1 }, $set: { lastActivityAt: now }, $push: { flags: { kind: "resumed", at: now } } },
    { status: "in_progress", resumes: i.resumes, lastActivityAt: i.lastActivityAt ?? null }
  );
  if (!updated) return { i: (await getInterview(i.id)) ?? i, refused: false };
  await audit({
    interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, by: "candidate", action: "resumed",
    detail: `Back after ${away} minutes away · attempt ${startsUsedOf(updated)} of ${allowed}`,
  });
  return { i: updated, refused: false };
}

export async function portalState(i: InterviewRecord, now = new Date()): Promise<PortalState> {
  const [settings, ai] = await Promise.all([getSiteSettings(), getAiSettings()]);
  const onDevice = await deviceOk(i);
  const phase = phaseOf(i, now, onDevice);
  const q = phase === "interview" ? currentQuestion(i) : null;
  // The first time a question is shown is when it was asked (the transcript's
  // interviewer turn, and the start of the hard time limit). Atomic: a reload keeps the first time.
  if (q && !q.askedAt) {
    await updateInterview(i.id, { $set: { "questions.$.askedAt": now } }, { questions: { $elemMatch: { id: q.id, askedAt: { $exists: false } } } }).catch(() => null);
    q.askedAt = now;
  }
  // The interview's sections with a weight, under the names HR gave them (Settings → Interview sections).
  const sections = sectionRowsOf(i.config).filter((r) => r.weight > 0).map(({ key, label }) => ({ key, label }));
  const showInterview = phase === "interview" || phase === "test" || phase === "finish" || phase === "waiting";
  const lang = languageOf(i.config.language);
  const ended = phase === "completed";
  const endsAt = interviewEndsAt(i.config, i);
  return {
    phase,
    serverNow: now.toISOString(),
    company: settings.name,
    candidateName: i.candidate.name,
    position: i.position,
    startsAt: i.schedule?.startsAt.toISOString() ?? null,
    closesAt: i.schedule?.closesAt.toISOString() ?? null,
    durationMinutes: i.config.durationMinutes,
    sections,
    questionCount: i.questions.filter((x) => !x.followUpOf).length || i.config.questionCount,
    mode: i.mode,
    language: i.config.language,
    languageCode: lang,
    languageName: languageNameOf[lang],
    speechLang: speechLangOf(i.config.language),
    speechProvider: speechProvider(),
    // Settings → "AI voice in the recording" (off: the browser speaks the questions).
    voice: i.mode === "video" && i.config.aiVoice !== false ? voiceProvider(i.config.language, ai.settings) : "browser",
    retentionDays: i.config.retentionDays,
    consented: consentCovers(i),
    consentItems: requiredConsent(i).map((key) => ({ key, label: CONSENT_ITEMS[key] })),
    deviceChecked: i.mode === "text" || Boolean(i.deviceCheck?.camera && i.deviceCheck?.microphone),
    resuming: i.answers.length > 0,
    question: q
      ? { id: q.id, index: i.answers.length, total: i.questions.length, section: q.section, text: q.text, followUp: Boolean(q.followUpOf), number: mainNumberOf(i.questions, q.id) }
      : null,
    questionIndex: q ? i.questions.findIndex((x) => x.id === q.id) : null,
    answered: i.answers.length,
    test:
      showInterview && i.mcq
        ? {
            questions: phase === "test" && i.mcq.startedAt ? i.mcq.questions.map((m) => ({ id: m.id, question: m.question, options: m.options })) : [],
            minutes: i.config.mcqMinutes,
            count: i.mcq.questions.length,
            deadline: i.mcq.deadline?.toISOString() ?? null,
            submitted: Boolean(i.mcq.submittedAt),
            chosen: Object.fromEntries(Object.entries(i.mcq.answers ?? {}).filter((e): e is [string, number] => typeof e[1] === "number")),
          }
        : null,
    mcq: welcomeMcq(i),
    startsLeft: startsLeftOf(i),
    segment: i.recording.segments,
    startedAt: i.startedAt?.toISOString() ?? null,
    practice: i.config.practiceEnabled !== false && !i.startedAt,
    practiceQuestion: PRACTICE_QUESTIONS[lang],
    faceCheck: faceCheckOn(i),
    hardMinutes: i.config.hardTimeLimit ? i.config.durationMinutes + Math.max(0, i.config.graceMinutes ?? 0) : null,
    endsAt: endsAt?.toISOString() ?? null,
    endedBy: i.endedBy ?? null,
    greeting: showInterview ? i.greeting ?? "" : "",
    closing: ended || showInterview ? i.closing ?? "" : "",
    planFailed: phase === "preparing" && Boolean(i.plan?.failedAt) && (!i.plan?.startedAt || i.plan.startedAt <= i.plan.failedAt!),
    hrEmail: settings.hr.email || settings.email,
    companyTimeZone: safeTimeZone(ai.settings.timeZone || i.config.timeZone),
    extend: (() => {
      const x = selfExtendInfo(i, now.getTime());
      return { canExtend: x.canExtend, days: x.days, extendedAt: x.extendedAt };
    })(),
    reschedule: (() => {
      // Before starting (welcome, too early) or after missing it.
      if (!["welcome", "too_early", "closed"].includes(phase)) return null;
      const left = selfReschedulesLeft(i);
      const slots = left > 0 ? selfRescheduleSlots(i, now).map((d) => d.toISOString()) : [];
      return slots.length ? { left, slots, timeZone: i.candidate.timeZone } : null;
    })(),
  };
}
