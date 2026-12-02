import "server-only";
import { randomUUID } from "node:crypto";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import {
  cancelInterview as cancelAppInterview, getApplication, recordStatusEmail, rescheduleInterview, updateApplication,
  type InterviewCancellation, type StatusEmailRecord,
} from "@/lib/applications-store";
import { applicationStatusLabel, isApplicationStatus, isInterviewStatus, type ApplicationStatus } from "@/lib/applications-validation";
import { statusEmailTemplate } from "@/lib/application-status-emails";
import { emailBrand } from "@/lib/application-emails";
import { applicantIcs, cancelForInterviewers, companyInterviewZone, currentInterview as calendarInterview, syncInterviewers } from "@/lib/interview-calendar";
import { INTERVIEW_ZONE_KEY } from "@/lib/interview-zone";
import { interviewStartsAt, listInterviews } from "@/lib/interviews-store";
import { getCareers, listCareersForAdmin } from "@/lib/careers-store";
import { getSiteSettings } from "@/lib/settings";
import { col as aiInterviews } from "@/lib/ai-interview/store";
import { CalendarNotConnected, calendarStatus, deleteMeetEvent, upsertMeetEvent } from "@/lib/ai-interview/google-calendar";
import {
  BOOKING_STATUS_LABELS, CANDIDATE_BY, CANDIDATE_STATUSES, DEFAULT_CANDIDATE_STATUSES, DEFAULT_TEXTS, INTERVIEW_DURATIONS,
  PLACEHOLDERS, cleanSettings, durationText, isBookingToken, isClosedStatus,
  type BookingStatus, type FieldErrors, type Interviewer, type MeetingMode, type Round2Settings,
} from "./shared";
import {
  canChange, changeUntil, clashWith, conflictReason, freeSlots as computeFreeSlots, groupByDay, interviewerOrder, interviewersFor, isOver, linkExpired,
  interviewerIdsOn, possibleStarts, shownStatus, withJobIds, type Busy, type FreeSlot,
} from "./slots";
import { DEFAULT_TIMEZONE, addDays, dayLabel, hmIn, longDateTime, tzLabel, tzOr, validYmd, ymdIn, zonedTime } from "./timezone";
import {
  bookings, ensureIndexes, getSettings, hashToken, historyPush, isDuplicate, isGlobalClash, newInterviewerId, newToken, openToken, saveSettings as storeSettings,
  sealToken, settingsMeta, type BookingDoc,
} from "./store";
import { googleClientView, googleExtras, setGoogleError } from "./google";
import { bookingLink, company, sendApplicantMail, sendBookingEmail, sendUpdateEmail } from "./emails";

// Round 2 self-booking, ported from GrowthValley (services/slotBookingService.js).
// Everything is set in Admin → Round 2 booking settings: the interviewers (and
// for which jobs), the weekly hours, slot length and gap, the dates, notice and
// change limits, the meeting links (a Google Meet per booking, or each
// interviewer's own link), automatic sending and the email texts.
//
// Flow: HR (or the automation, when HR records "Next round" on an AI interview)
// sends the candidate a private link (/interview/book/<token>). The page shows
// only free times. Booking takes the least busy free interviewer; a unique
// index makes a second booking of the same interviewer and time impossible.
// The booking is then written into the application's interview (the same as
// HR scheduling it): the candidate gets the "Interview Scheduled" email with a
// calendar file, the interviewer a calendar invite. The candidate can move or
// cancel it until "change until" hours before; HR can cancel it here.

/** An error whose message is meant for people; `status` is the HTTP status to answer with. */
export class Round2Error extends Error {
  status: number;
  errors?: FieldErrors;
  constructor(status: number, message: string, errors?: FieldErrors) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

const NOT_VALID = "This booking link is not valid. Please use the link from your latest email.";
const CLOSED_LINK_TEXT = "This interview invitation is no longer open. Please reply to the invitation email if you have any questions.";
const TAKEN = "Sorry, this time was just taken. Please choose another time.";
const HELD_NOTE = "The interview time has passed: booking closed (kept as booked)";
const statusText = (s: string) => (isApplicationStatus(s) ? applicationStatusLabel[s] : s);
const ON_INTERVIEW: ApplicationStatus[] = ["interview-scheduled", "rescheduled"];

// --- applications -------------------------------------------------------------------------------------------

type AppDoc = {
  _id: string;
  name: string;
  email: string;
  position: string;
  careerSlug?: string | null;
  status: string;
  createdAt: Date;
  statusEmails?: StatusEmailRecord[];
  interviewCancelled?: InterviewCancellation;
};
const apps = () => getDb().collection<AppDoc>("applications");
const APP_FIELDS = { name: 1, email: 1, position: 1, careerSlug: 1, status: 1, createdAt: 1, statusEmails: 1, interviewCancelled: 1 } as const;
/** The application's job, as interviewers are matched to it (job id first, then the title). */
const jobOf = (a: { careerSlug?: string | null; position?: string }) => ({ id: a.careerSlug ?? "", title: a.position ?? "" });

type CurrentInterview = { start: number | null; end: number | null; cancelled: boolean; sentAt: number; bookingId: string };

/** The application's current interview (its latest interview entry), as interviews-store reads it. */
function currentInterview(a: Pick<AppDoc, "statusEmails" | "interviewCancelled">): CurrentInterview | null {
  const list = (a.statusEmails ?? []).filter((e) => isInterviewStatus(e.status) && !!e.details?.interviewDate?.trim());
  const last = list[list.length - 1];
  if (!last?.details) return null;
  const x = last.details;
  const sentAt = new Date(last.sentAt).getTime();
  const cancelled = !!a.interviewCancelled && new Date(a.interviewCancelled.at).getTime() >= sentAt;
  const start = interviewStartsAt({ date: x.interviewDate.trim(), time: (x.interviewTime ?? "").trim(), details: x });
  const minutes = Number(x.interviewDuration) || 60;
  return { start, end: start === null ? null : start + minutes * 60_000, cancelled, sentAt, bookingId: x.round2BookingId ?? "" };
}

/** True when the application's interview is the one this booking created. */
function interviewIsBooking(a: AppDoc | null, b: BookingDoc): boolean {
  const iv = a ? currentInterview(a) : null;
  if (!iv || iv.cancelled || !b.start) return false;
  return iv.bookingId === b._id || iv.start === new Date(b.start).getTime();
}

/** Back to "Shortlisted" when the interview is gone (as GrowthValley: the candidate waits for a new time). */
const backToShortlisted = (applicationId: string) =>
  apps().updateOne({ _id: applicationId, status: { $in: ON_INTERVIEW } }, { $set: { status: "shortlisted", updatedAt: new Date() } }).catch(() => {});

// --- busy times ---------------------------------------------------------------------------------------------

/**
 * Busy times of the interviewers between `from` and `to` (ms): their booked
 * slots and every other interview they are on (set by HR on an application,
 * matched by the interviewer's email). With `everyone` (one candidate at a
 * time) every booking and every HR interview counts, in busy.all.
 */
async function busyTimes(people: Interviewer[], from: number, to: number, opts: { exceptBooking?: string; exceptApplication?: string; everyone?: Interviewer[] } = {}): Promise<Busy> {
  const busy: Busy = { byId: new Map(people.map((p) => [p.id, []])), all: [] };
  const watched = opts.everyone ? [...people, ...opts.everyone.filter((p) => !people.some((q) => q.id === p.id))] : people;
  if (!watched.length) return busy;
  for (const p of watched) if (!busy.byId.has(p.id)) busy.byId.set(p.id, []);
  const pad = 24 * 3_600_000;
  const [booked, interviews] = await Promise.all([
    bookings()
      .find(
        {
          open: true,
          status: "booked",
          ...(opts.everyone ? {} : { interviewerId: { $in: people.map((p) => p.id) } }),
          start: { $gte: new Date(from - pad), $lte: new Date(to) },
          ...(opts.exceptBooking ? { _id: { $ne: opts.exceptBooking } } : {}),
        },
        { projection: { interviewerId: 1, start: 1, end: 1, applicationId: 1 } }
      )
      .toArray(),
    // Interview days are stored in the zone they were set in (interview-zone.ts): a day either side covers any zone.
    listInterviews({ from: addDays(ymdIn(from - pad, DEFAULT_TIMEZONE), -1), to: addDays(ymdIn(to + pad, DEFAULT_TIMEZONE), 1) }),
  ]);
  if (interviews.dbError) throw new Error(interviews.dbError);
  const bookedApps = new Set<string>();
  for (const b of booked) {
    if (!b.start) continue;
    const t: [number, number] = [b.start.getTime(), (b.end ?? b.start).getTime()];
    busy.byId.get(b.interviewerId ?? "")?.push(t);
    busy.all.push(t);
    bookedApps.add(b.applicationId);
  }
  for (const i of interviews.items) {
    // Interviews of applications whose hiring has ended never take place.
    if (i.cancelled || isClosedStatus(i.status) || i.applicationId === opts.exceptApplication) continue;
    const st = interviewStartsAt(i);
    if (st === null) continue;
    const t: [number, number] = [st, st + (Number(i.details.interviewDuration) || 60) * 60_000];
    // Every interviewer on the interview (the list, or the older single field).
    const ids = interviewerIdsOn(i.details, watched);
    for (const id of ids) busy.byId.get(id)?.push(t);
    if (ids.length || opts.everyone) busy.all.push(t);
  }
  return busy;
}

/** Free times for one booking (or, without application, for the settings preview). */
async function freeSlots(s: Round2Settings, b: { _id?: string; applicationId?: string; position: string; careerSlug?: string }): Promise<FreeSlot[]> {
  const people = interviewersFor(s, { id: b.careerSlug, title: b.position });
  const starts = possibleStarts(s);
  if (!people.length || !starts.length) return [];
  const busy = await busyTimes(people, starts[0].start.getTime(), starts[starts.length - 1].start.getTime() + s.slotMinutes * 60_000, {
    exceptBooking: b._id,
    exceptApplication: b.applicationId,
    ...(s.oneAtATime ? { everyone: s.interviewers } : {}),
  });
  return computeFreeSlots(s, people, starts, busy);
}

// --- settings -------------------------------------------------------------------------------------------------

export type JobOption = { id: string; title: string; status: "open" | "closed" };

/** Every job, by id (careers slug), as GrowthValley matches interviewers to jobs. */
async function jobOptions(): Promise<JobOption[]> {
  const { items, dbError } = await listCareersForAdmin().catch(() => ({ items: [], dbError: "unreadable" }));
  if (dbError || !items.length) return (await getCareers().catch(() => [])).map((c) => ({ id: c.slug, title: c.role, status: "open" as const }));
  return items.map((c) => ({ id: c.slug, title: c.role, status: c.published ? "open" : "closed" }));
}

export type GoogleView = {
  configured: boolean; connected: boolean; email?: string; unreadable?: boolean; calendarId: string; lastError: string;
  /** The OAuth client saved on this page (GrowthValley's Google card); `source` = the one in use: "page", "keys" (API keys) or "". */
  clientId: string; hasSecret: boolean; source: "page" | "keys" | "";
};

/** Everything the settings page needs. */
export async function settingsView() {
  const client = await googleClientView();
  const [saved, meta, jobs, google, extras] = await Promise.all([getSettings(true), settingsMeta(), jobOptions(), calendarStatus(), googleExtras()]);
  // Interviewers' jobs saved by name (before job ids) become ids, and are saved so, once.
  const settings = withJobIds(saved, jobs);
  if (settings !== saved) await storeSettings(settings, meta.updatedBy || "System").catch(() => {});
  return {
    settings,
    conflicts: await availabilityConflicts(settings),
    defaults: { texts: DEFAULT_TEXTS },
    placeholders: PLACEHOLDERS,
    durations: [...INTERVIEW_DURATIONS],
    jobs,
    google: { configured: google.configured, connected: google.connected, email: google.email, unreadable: google.unreadable, calendarId: extras.calendarId, lastError: extras.lastError, ...client } as GoogleView,
    updatedAt: meta.updatedAt,
    updatedBy: meta.updatedBy,
  };
}

/** Saves the whole settings form. Throws Round2Error(400) with every field problem. */
export async function saveSettings(body: unknown, by: string) {
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new Round2Error(400, "Send the booking settings as an object.");
  // Fields not sent keep their saved value (a partial save never wipes the interviewers or hours).
  const { value, errors } = cleanSettings({ ...(await getSettings(true)), ...(body as object) }, newInterviewerId);
  if (Object.keys(errors).length) throw new Round2Error(400, "Please check the highlighted fields.", errors);
  await storeSettings(value, by);
  return { settings: value, conflicts: await availabilityConflicts(value) };
}

// --- invitations (HR / automation) ----------------------------------------------------------------------------

export type AdminRow = ReturnType<typeof adminRow>;

function adminRow(b: BookingDoc, score?: { score: number; interviewId: string }) {
  const status = shownStatus(b) as BookingStatus;
  return {
    id: b._id,
    applicationId: b.applicationId,
    position: b.position,
    candidateName: b.candidateName,
    candidateEmail: b.candidateEmail,
    status,
    statusLabel: BOOKING_STATUS_LABELS[status],
    open: b.open,
    start: b.start?.toISOString() ?? null,
    end: b.end?.toISOString() ?? null,
    interviewerName: b.interviewerName ?? "",
    interviewerEmail: b.interviewerEmail ?? "",
    meetLink: b.meetLink ?? "",
    meetSource: b.meetSource ?? "",
    meetError: b.meetError ?? "",
    syncError: b.syncError ?? "",
    expiresAt: b.expiresAt?.toISOString() ?? null,
    invitedAt: b.invitedAt?.toISOString() ?? null,
    invitedBy: b.invitedBy ?? "",
    auto: !!b.auto,
    bookedAt: b.bookedAt?.toISOString() ?? null,
    changes: b.changes ?? 0,
    emailResult: b.emailResult ?? null,
    cancelledAt: b.cancelledAt?.toISOString() ?? null,
    cancelledBy: b.cancelledBy ?? "",
    cancelReason: b.cancelReason ?? "",
    history: (b.history ?? []).slice(-20).map((h) => ({ ...h, at: new Date(h.at).toISOString() })),
    aiScore: score?.score ?? null,
    aiInterviewId: score?.interviewId ?? null,
  };
}

/** The latest AI interview score of each application (only scored ones). */
async function aiScores(appIds: string[]): Promise<Map<string, { score: number; interviewId: string }>> {
  const map = new Map<string, { score: number; interviewId: string }>();
  if (!appIds.length) return map;
  const rows = await aiInterviews()
    .find({ applicationId: { $in: appIds } }, { projection: { applicationId: 1, attempt: 1, "evaluation.result.overall": 1 }, sort: { applicationId: 1, attempt: -1 } })
    .toArray()
    .catch(() => []);
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.applicationId)) continue;
    seen.add(r.applicationId);
    const overall = r.evaluation?.result?.overall;
    if (typeof overall === "number" && Number.isFinite(overall)) map.set(r.applicationId, { score: overall, interviewId: r._id });
  }
  return map;
}

/**
 * Sends the booking link to one application (or the same link again, with a
 * new end date, when it was sent before and not booked yet). `auto`: from the
 * automation (returns `skipped` instead of throwing for "already booked").
 */
export async function inviteApplication(applicationId: string, by: string, { auto = false } = {}): Promise<{ booking?: AdminRow; email?: "sent" | "failed"; error?: string; skipped?: string }> {
  await ensureIndexes();
  const s = await getSettings(true);
  if (!s.enabled) throw new Round2Error(400, "Round 2 booking is off. Turn it on in Round 2 booking settings first.");
  const app = await apps().findOne({ _id: String(applicationId) }, { projection: APP_FIELDS });
  if (!app) throw new Round2Error(404, "Application not found");
  if (!app.email) throw new Round2Error(400, "This application has no email address.");
  if (isClosedStatus(app.status)) {
    if (auto) return { skipped: "closed" };
    throw new Round2Error(400, `${app.name}'s application is "${statusText(app.status)}". Change the status first to send a Round 2 link.`);
  }
  if (!interviewersFor(s, jobOf(app)).length) throw new Round2Error(400, `No interviewer takes interviews for "${app.position}". Add one (or allow this job) in Round 2 booking settings.`);
  const tz = tzOr(s.timezone);
  const expiresAt = new Date(Date.now() + s.linkValidDays * 86_400_000);
  const invitedBy = auto ? "Automation" : by;
  let b = await bookings().findOne({ applicationId: app._id, open: true });
  if (b?.status === "booked") {
    if (auto) return { skipped: "booked", booking: adminRow(b) };
    throw new Round2Error(400, `${app.name} has already booked ${longDateTime(b.start!, tz)}. Cancel that booking first to send a new link.`);
  }
  let token: string | null;
  const now = new Date();
  if (b) {
    if (auto) return { skipped: "invited", booking: adminRow(b) };
    token = openToken(b.tokenEnc);
    const set: Partial<BookingDoc> = { expiresAt, reminderSentAt: null, candidateEmail: app.email, candidateName: app.name, position: app.position, ...(app.careerSlug ? { careerSlug: app.careerSlug } : {}), updatedAt: now };
    if (!token) {
      token = newToken();
      Object.assign(set, { tokenHash: hashToken(token), tokenEnc: sealToken(token) });
    }
    b = await bookings().findOneAndUpdate(
      { _id: b._id, status: "invited", open: true },
      { $set: set, $push: historyPush("resent", `Link sent again, valid until ${longDateTime(expiresAt, tz)}`, by) },
      { returnDocument: "after" }
    );
    if (!b) throw new Round2Error(409, "The candidate has just booked or the link was cancelled. Reload the page.");
  } else {
    token = newToken();
    const doc: BookingDoc = {
      _id: randomUUID(),
      applicationId: app._id,
      position: app.position,
      ...(app.careerSlug ? { careerSlug: app.careerSlug } : {}),
      candidateName: app.name,
      candidateEmail: app.email,
      tokenHash: hashToken(token),
      tokenEnc: sealToken(token),
      status: "invited",
      open: true,
      expiresAt,
      invitedAt: now,
      invitedBy,
      auto,
      changes: 0,
      reminderSentAt: null,
      history: [{ kind: "invited", note: `Booking link sent${auto ? " automatically" : ""}, valid until ${longDateTime(expiresAt, tz)}`, by: invitedBy, at: now }],
      createdAt: now,
      updatedAt: now,
    };
    try {
      await bookings().insertOne(doc);
    } catch (e) {
      if (isDuplicate(e)) {
        if (auto) return { skipped: "invited" };
        throw new Round2Error(409, "A booking link was just sent to this candidate. Reload the page.");
      }
      throw e;
    }
    b = doc;
  }
  const log = await sendBookingEmail(b, token, s, "invite", app.status, auto ? "" : by);
  await bookings().updateOne({ _id: b._id }, { $set: { emailResult: log.result, invitedAt: new Date() } });
  return { booking: adminRow({ ...b, emailResult: log.result }), email: log.result, error: log.error };
}

/** Booking links for many applications (Round 2 bookings → Send booking links). */
export async function inviteMany(ids: string[], by: string) {
  const results: { id: string; ok: boolean; email?: string; error?: string }[] = [];
  for (const id of [...new Set(ids.map(String))]) {
    try {
      const r = await inviteApplication(id, by);
      results.push({ id, ok: true, email: r.email });
    } catch (e) {
      results.push({ id, ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  }
  return { results, sent: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length };
}

/** Automation (HR decision "Next round" on an AI interview): sends the link when switched on. Never throws. */
export async function autoInvite(applicationId: string) {
  try {
    if (!hasDatabaseUrl()) return null;
    const s = await getSettings(true);
    if (!s.enabled || !s.autoSend) return null;
    return await inviteApplication(applicationId, "Automation", { auto: true });
  } catch (e) {
    console.error(`[round2] booking link for application ${applicationId} not sent automatically:`, e instanceof Error ? e.message : e);
    return null;
  }
}

// --- candidate page (public, by token) -------------------------------------------------------------------------

async function findByToken(token: string): Promise<BookingDoc> {
  if (!isBookingToken(token)) throw new Round2Error(404, NOT_VALID);
  const b = await bookings().findOne({ tokenHash: hashToken(token) });
  if (!b) throw new Round2Error(404, NOT_VALID);
  return b;
}

async function closeBooking(b: BookingDoc, note: string, by: string) {
  const res = await bookings().updateOne(
    { _id: b._id, open: true },
    { $set: { status: "cancelled", open: false, cancelledAt: new Date(), cancelledBy: by, cancelReason: note, updatedAt: new Date() }, $push: historyPush("cancelled", note, by) }
  );
  if (res.modifiedCount && b.googleEventId) await deleteMeetEvent(b.googleEventId).catch(() => {});
  return res.modifiedCount > 0;
}

/** The application behind a link was closed (rejected, joined…) after the link was sent: the link closes. */
async function closeIfApplicationClosed(b: BookingDoc): Promise<boolean> {
  if (!b.open) return false;
  const app = await apps().findOne({ _id: b.applicationId }, { projection: { status: 1 } });
  if (app && !isClosedStatus(app.status)) return false;
  await closeBooking(b, app ? `Application is "${statusText(app.status)}": booking link closed` : "The application was deleted: booking link closed", "System");
  return true;
}

export type BookingPageView = {
  name: string;
  jobTitle: string;
  company: string;
  hrEmail: string;
  round: string;
  agenda: string;
  minutes: number;
  duration: string;
  timezone: string;
  timezoneLabel: string;
  meeting: MeetingMode;
  status: BookingStatus;
  expiresText: string;
  changeUntilHours: number;
  paused?: boolean;
  booking?: { start: string; text: string; meetLink: string; interviewer: string; canChange: boolean; changeUntilText: string };
  days: { day: string; label: string; times: { start: string; label: string }[] }[];
  justBooked?: boolean;
  emailSent?: boolean;
};

export async function bookingPage(token: string): Promise<BookingPageView> {
  let b = await findByToken(token);
  if (await closeIfApplicationClosed(b)) b = await findByToken(token);
  const [s, site] = await Promise.all([getSettings(), getSiteSettings()]);
  const tz = tzOr(s.timezone);
  const status = shownStatus(b) as BookingStatus;
  const view: BookingPageView = {
    name: String(b.candidateName || "").trim().split(/\s+/)[0] || "there",
    jobTitle: b.position,
    company: site.name || "Ukvalley Technologies",
    hrEmail: site.hr.email || site.email || "",
    round: s.roundName,
    agenda: s.agenda,
    minutes: s.slotMinutes,
    duration: durationText(s.slotMinutes),
    timezone: tz,
    timezoneLabel: tzLabel(tz),
    meeting: s.meeting,
    status,
    expiresText: b.expiresAt ? longDateTime(b.expiresAt, tz) : "",
    changeUntilHours: s.changeUntilHours,
    days: [],
  };
  if (b.status === "booked" && b.start) {
    view.booking = {
      start: b.start.toISOString(),
      text: longDateTime(b.start, tz),
      meetLink: b.meetLink ?? "",
      interviewer: b.interviewerName ?? "",
      canChange: canChange(b, s.changeUntilHours),
      changeUntilText: longDateTime(changeUntil(b, s.changeUntilHours)!, tz),
    };
  }
  const choosing = s.enabled && (status === "invited" || (b.status === "booked" && canChange(b, s.changeUntilHours)));
  if (!s.enabled && (status === "invited" || status === "booked")) view.paused = true;
  if (choosing) view.days = groupByDay(await freeSlots(s, b), tz);
  return view;
}

/** The meeting link of a booking: a Google Meet event, the interviewer's own link, or none. */
async function arrangeMeeting(b: BookingDoc, s: Round2Settings, person: Pick<Interviewer, "name" | "email" | "meetLink">, previousEventId?: string) {
  const own = person.meetLink || "";
  if (s.meeting === "google") {
    try {
      const { eventId, meetLink } = await upsertMeetEvent({
        eventId: previousEventId,
        summary: `${s.roundName}: ${b.candidateName} (${b.position})`,
        description: `Candidate: ${b.candidateName} <${b.candidateEmail}>\nPosition: ${b.position}\nInterviewer: ${person.name} <${person.email}>\nBooked by the candidate through the ${await company()} careers booking page.`,
        start: b.start!,
        end: b.end ?? b.start!,
        timeZone: tzOr(s.timezone),
      });
      await setGoogleError("");
      return { meetLink, meetSource: "google" as MeetingMode, googleEventId: eventId, meetError: "" };
    } catch (e) {
      const why = e instanceof CalendarNotConnected ? "Google Calendar is not connected" : e instanceof Error ? e.message : String(e);
      console.error(`[round2] Google Meet link for booking ${b._id} not created:`, why);
      if (!(e instanceof CalendarNotConnected)) await setGoogleError(`Google Meet link not created: ${why}`);
      if (previousEventId) await deleteMeetEvent(previousEventId).catch(() => {});
      return { meetLink: own, meetSource: (own ? "interviewer" : "none") as MeetingMode, googleEventId: "", meetError: `Google Meet link not created: ${why}`.slice(0, 500) };
    }
  }
  if (previousEventId) await deleteMeetEvent(previousEventId).catch(() => {});
  if (s.meeting === "interviewer") return { meetLink: own, meetSource: (own ? "interviewer" : "none") as MeetingMode, googleEventId: "", meetError: own ? "" : `${person.name} has no meeting link saved.` };
  return { meetLink: "", meetSource: "none" as MeetingMode, googleEventId: "", meetError: "" };
}

/** Who sends the interview calendar emails (the same as HR scheduling on the application page). */
async function calendarCtx(sentBy: string) {
  const site = await getSiteSettings();
  return { brand: emailBrand(site), organizer: site.hr.email || site.email, sentBy };
}

/** The interview cancel to every interviewer holding the application's calendar event. Never throws. */
async function cancelTeam(applicationId: string, by: string, reason = "") {
  const app = await getApplication(applicationId).catch(() => null);
  if (!app) return;
  await cancelForInterviewers(app, { ...(await calendarCtx(by)), ...(reason ? { reason } : {}) }).catch((e) =>
    console.error(`[round2] interview cancel for application ${applicationId} not sent to the interviewers:`, e instanceof Error ? e.message : e)
  );
}

/**
 * Writes the booking into the application's interview and emails the candidate
 * and the interviewers as HR scheduling does: the application's one calendar
 * event (UID interview-<id>), the candidate's with the status email, the
 * interviewers' with the full interviewer email (candidate details, resume).
 */
async function scheduleOnApplication(b: BookingDoc, s: Round2Settings, person: Interviewer, moved: boolean): Promise<{ ok: boolean; email?: "sent" | "failed"; error?: string }> {
  const app = await getApplication(b.applicationId);
  if (!app) return { ok: false, error: "Application not found" };
  // The Meet call can take seconds: HR may have rejected the candidate or cancelled the booking meanwhile.
  const still = await bookings().countDocuments({ _id: b._id, open: true, status: "booked", start: b.start });
  if (!still || isClosedStatus(app.status)) return { ok: false, error: "The booking or the application was closed meanwhile" };
  const status: ApplicationStatus = moved ? "rescheduled" : "interview-scheduled";
  const start = b.start!;
  // The day and time in the company time zone, saved with it (as HR's manual interviews, interview-zone.ts).
  const zone = await companyInterviewZone();
  const details: Record<string, string> = Object.fromEntries(
    Object.entries({
      interviewDate: ymdIn(start, zone),
      interviewTime: hmIn(start, zone),
      [INTERVIEW_ZONE_KEY]: zone,
      interviewMode: "Online",
      interviewVenue: b.meetLink ?? "",
      interviewRound: s.roundName,
      interviewers: JSON.stringify([{ name: person.name, email: person.email, phone: person.phone || "" }]),
      interviewerName: person.name,
      interviewerEmail: person.email,
      interviewerPhone: person.phone,
      interviewAgenda: s.agenda,
      interviewDuration: String(s.slotMinutes),
      round2BookingId: b._id,
      ...(moved ? { rescheduleReason: "Moved by the candidate on the booking page" } : {}),
    }).filter(([, v]) => v)
  );
  const email = statusEmailTemplate(status, { id: app.id, name: app.name, position: app.position, appliedOn: app.createdAt });
  const before = calendarInterview(app);
  const sentAt = new Date();
  const entry: StatusEmailRecord = { status, subject: email.subject, edited: false, sentBy: CANDIDATE_BY, sentAt, details, emailed: true };
  try {
    const found = moved ? await rescheduleInterview(app.id, entry) : (await updateApplication(app.id, { status })) && (await recordStatusEmail(app.id, entry), true);
    if (!found) throw new Error("Application not found");
    await bookings().updateOne({ _id: b._id }, { $unset: { syncError: "" } });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.error(`[round2] booking ${b._id}: the interview could not be written to the application:`, why);
    await bookings().updateOne(
      { _id: b._id },
      {
        $set: { syncError: `Booked, but the interview was not added to the application (no emails or calendar invites were sent): ${why}`.slice(0, 500) },
        $push: historyPush("error", `The interview could not be added to the application: ${why}`, "System"),
      }
    );
    return { ok: false, error: why };
  }
  const after = await getApplication(app.id).catch(() => null);
  const ctx = await calendarCtx(CANDIDATE_BY);
  // The application's calendar event, updated (a moved booking moves the same event).
  const calendar = after ? await applicantIcs(after, "REQUEST", ctx.organizer).catch(() => null) : null;
  const log = await sendApplicantMail(
    { applicationId: app.id, name: app.name, email: app.email, position: app.position, status, appliedOn: app.createdAt },
    { kind: "status", status, email, extras: details, attachments: calendar ? [calendar] : [], sentBy: CANDIDATE_BY }
  );
  if (log.result === "failed") {
    await apps()
      .updateOne({ _id: app.id, statusEmails: { $elemMatch: { sentAt, "details.round2BookingId": b._id } } }, { $set: { "statusEmails.$.emailed": false } })
      .catch(() => {});
  }
  // The interviewers: invite (or update), and a cancel to one taken off (a moved booking with another interviewer).
  if (after) {
    await syncInterviewers(after, before ? { details: before.details, start: before.start, cancelled: before.cancelled } : null, { ...ctx, notify: true }).catch((e) =>
      console.error(`[round2] booking ${b._id}: interviewer invites not sent:`, e instanceof Error ? e.message : e)
    );
  }
  return { ok: true, email: log.result };
}

/**
 * One candidate at a time, the rare race the unique index can't see: two
 * overlapping bookings with different start times written at the same moment.
 * The one booked later (then the larger id) gives way.
 */
async function lostOverlap(mine: BookingDoc, s: Round2Settings): Promise<boolean> {
  const gap = s.gapMinutes * 60_000;
  const st = mine.start!.getTime();
  const en = (mine.end ?? mine.start!).getTime();
  const others = await bookings()
    .find({ _id: { $ne: mine._id }, open: true, status: "booked", start: { $lt: new Date(en + gap) }, end: { $gt: new Date(st - gap) } }, { projection: { bookedAt: 1 } })
    .toArray();
  const t = (x: { bookedAt?: Date }) => new Date(x.bookedAt ?? 0).getTime();
  return others.some((o) => t(o) < t(mine) || (t(o) === t(mine) && o._id < mine._id));
}

const BOOKING_FIELDS = ["start", "end", "globalStart", "interviewerId", "interviewerName", "interviewerEmail", "interviewerPhone", "bookedAt"] as const;

/** Puts a booking back the way it was before bookSlot wrote it (only if nothing changed since). */
async function undoBooking(before: BookingDoc, written: BookingDoc) {
  const cond = { _id: written._id, status: "booked" as const, start: written.start };
  const unsetAll: Record<string, ""> = Object.fromEntries(BOOKING_FIELDS.map((k) => [k, ""] as const));
  if (before.status === "booked") {
    const $set = Object.fromEntries(BOOKING_FIELDS.filter((k) => before[k] != null).map((k) => [k, before[k]])) as Partial<BookingDoc>;
    const $unset: Record<string, ""> = Object.fromEntries(BOOKING_FIELDS.filter((k) => before[k] == null).map((k) => [k, ""] as const));
    try {
      await bookings().updateOne(cond, { $set, ...(Object.keys($unset).length ? { $unset } : {}), $inc: { changes: -1 } });
      return;
    } catch (e) {
      if (!isDuplicate(e)) throw e;
      // The old time was taken meanwhile: the link stays open to choose again, and the old interview goes.
      await bookings().updateOne(cond, { $set: { status: "invited" }, $unset: unsetAll, $push: historyPush("error", "The new time clashed with another booking and the old time was taken meanwhile: the candidate chooses again", "System") });
      await cancelAppInterview(before.applicationId, { at: new Date(), by: CANDIDATE_BY, reason: "The new time clashed with another booking" }).catch(() => {});
      return;
    }
  }
  await bookings().updateOne(cond, { $set: { status: "invited" }, $unset: unsetAll });
}

/** The candidate picks (or moves to) the time `startIso`. */
export async function bookSlot(token: string, startIso: unknown): Promise<BookingPageView> {
  await ensureIndexes();
  const b = await findByToken(token);
  if (await closeIfApplicationClosed(b)) throw new Round2Error(400, CLOSED_LINK_TEXT);
  const s = await getSettings(true);
  const tz = tzOr(s.timezone);
  if (!s.enabled) throw new Round2Error(400, "Booking is paused at the moment. Please try again later or reply to the invitation email.");
  if (b.status === "cancelled" || b.status === "expired" || linkExpired(b)) throw new Round2Error(400, "This booking link can no longer be used. Please reply to the invitation email if you still want an interview.");
  if (b.status === "booked" && !canChange(b, s.changeUntilHours)) {
    throw new Round2Error(400, `Your interview can no longer be changed here (changes are possible until ${s.changeUntilHours} hours before it). Please reply to the invitation email.`);
  }
  const want = new Date(String(startIso ?? ""));
  if (Number.isNaN(want.getTime())) throw new Round2Error(400, "Choose a time from the list.");
  if (b.status === "booked" && b.start && b.start.getTime() === want.getTime()) throw new Round2Error(400, "This is already your interview time.");
  const slot = (await freeSlots(s, b)).find((x) => x.start.getTime() === want.getTime());
  if (!slot) throw new Round2Error(409, TAKEN);

  // The least busy free interviewer that day first (ties: random), so interviews are shared out.
  const dayFrom = zonedTime(slot.day, "00:00:00", tz);
  const dayTo = zonedTime(addDays(slot.day, 1), "00:00:00", tz);
  const loads = new Map(
    (
      await bookings()
        .aggregate<{ _id: string; n: number }>([
          { $match: { open: true, status: "booked", interviewerId: { $in: slot.freeIds }, start: { $gte: dayFrom, $lt: dayTo } } },
          { $group: { _id: "$interviewerId", n: { $sum: 1 } } },
        ])
        .toArray()
    ).map((r) => [r._id, r.n])
  );
  const moved = b.status === "booked";
  const end = new Date(want.getTime() + s.slotMinutes * 60_000);
  let updated: BookingDoc | null = null;
  let person: Interviewer | undefined;
  for (const id of interviewerOrder(slot.freeIds, loads)) {
    person = s.interviewers.find((p) => p.id === id);
    if (!person) continue;
    try {
      updated = await bookings().findOneAndUpdate(
        // Only if nothing changed since it was read (another tab, HR).
        { _id: b._id, open: true, status: b.status, start: b.start ?? null } as never,
        {
          $set: {
            status: "booked", start: want, end, interviewerId: person.id, interviewerName: person.name, interviewerEmail: person.email, interviewerPhone: person.phone,
            bookedAt: new Date(), updatedAt: new Date(), ...(s.oneAtATime ? { globalStart: want } : {}),
          },
          ...(!s.oneAtATime ? { $unset: { globalStart: "" } } : {}),
          ...(moved ? { $inc: { changes: 1 } } : {}),
          $push: historyPush(moved ? "moved" : "booked", `${longDateTime(want, tz)} with ${person.name}${moved && b.start ? ` (was ${longDateTime(b.start, tz)})` : ""}`, "Candidate"),
        },
        { returnDocument: "after" }
      );
      if (!updated) throw new Round2Error(409, "Your booking was changed in another window. Please reload the page.");
      break;
    } catch (e) {
      if (isDuplicate(e)) {
        updated = null;
        if (isGlobalClash(e)) break; // one candidate at a time: another candidate took this time
        continue; // this interviewer was booked a moment ago: try the next one
      }
      throw e;
    }
  }
  if (!updated || !person) throw new Round2Error(409, TAKEN);
  if (s.oneAtATime && (await lostOverlap(updated, s))) {
    await undoBooking(b, updated);
    throw new Round2Error(409, TAKEN);
  }
  // A moved booking that changes hands: scheduleOnApplication sends the old interviewer the cancel.
  const meet = await arrangeMeeting(updated, s, person, b.googleEventId);
  await bookings().updateOne({ _id: b._id }, { $set: meet });
  const scheduled = await scheduleOnApplication({ ...updated, ...meet }, s, person, moved);
  return { ...(await bookingPage(token)), justBooked: true, emailSent: scheduled.ok && scheduled.email === "sent" };
}

const BOOKED_UNSET: Record<string, ""> = { start: "", end: "", globalStart: "", interviewerId: "", interviewerName: "", interviewerEmail: "", interviewerPhone: "", meetLink: "", meetSource: "", meetError: "", googleEventId: "", bookedAt: "", syncError: "" };

/** The candidate cancels the booking: the time is freed and they may choose a new one with the same link. */
export async function cancelByCandidate(token: string, reason: unknown): Promise<BookingPageView> {
  const b = await findByToken(token);
  const s = await getSettings(true);
  const tz = tzOr(s.timezone);
  if (b.status !== "booked" || !b.open || !b.start) throw new Round2Error(400, "There is no booked interview to cancel.");
  if (!canChange(b, s.changeUntilHours)) throw new Round2Error(400, `Your interview can no longer be cancelled here (until ${s.changeUntilHours} hours before it). Please reply to the invitation email.`);
  const why = String(reason ?? "").trim().slice(0, 300);
  const expiresAt = new Date(Math.max(new Date(b.expiresAt ?? 0).getTime(), Date.now() + s.linkValidDays * 86_400_000));
  const res = await bookings().updateOne(
    { _id: b._id, status: "booked", start: b.start },
    {
      $set: { status: "invited", expiresAt, reminderSentAt: new Date(), updatedAt: new Date() },
      $unset: BOOKED_UNSET,
      $push: historyPush("cancelled_by_candidate", `${longDateTime(b.start, tz)} cancelled by the candidate${why ? `: ${why}` : ""}`, "Candidate"),
    }
  );
  if (!res.modifiedCount) throw new Round2Error(409, "Your booking was changed in another window. Please reload the page.");
  if (b.googleEventId) await deleteMeetEvent(b.googleEventId).catch(() => {});
  const appNow = await apps().findOne({ _id: b.applicationId }, { projection: APP_FIELDS });
  if (interviewIsBooking(appNow, b)) {
    await cancelAppInterview(b.applicationId, { at: new Date(), by: CANDIDATE_BY, reason: `Cancelled by the candidate${why ? `: ${why}` : ""}` }).catch(() => {});
    // The interviewers' calendars drop the event.
    await cancelTeam(b.applicationId, CANDIDATE_BY, `Cancelled by the candidate${why ? `: ${why}` : ""}`);
    // No interview any more: back to waiting for a new time, as after the link was sent.
    await backToShortlisted(b.applicationId);
  }
  await sendUpdateEmail(b, appNow?.status ?? "shortlisted", {
    subject: `Interview Booking Cancelled: ${b.position} | ${await company()}`,
    message: `Dear ${b.candidateName},\n\nYour interview on ${longDateTime(b.start, tz)} (${tzLabel(tz)}) has been cancelled as you asked.\n\nYou can choose a new time with the same link from your invitation email until ${longDateTime(expiresAt, tz)} (${tzLabel(tz)}).`,
  });
  return bookingPage(token);
}

// --- HR lists ----------------------------------------------------------------------------------------------------

const escapeRegex = (v: string) => v.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Round 2 bookings: the bookings with filters and the counts per tab. */
export async function listBookings(q: { status?: string; job?: string; q?: string; from?: string; to?: string; page?: number; limit?: number } = {}) {
  const now = new Date();
  const filter: Record<string, unknown> = {};
  const status = q.status;
  if (status === "expired") filter.$or = [{ status: "expired" }, { status: "invited", expiresAt: { $lt: now } }];
  else if (status === "invited") Object.assign(filter, { status: "invited", expiresAt: { $gte: now } });
  else if (status === "upcoming") Object.assign(filter, { status: "booked", start: { $gte: now } });
  else if (status === "past") Object.assign(filter, { status: "booked", start: { $lt: now } });
  else if (status === "booked" || status === "cancelled") filter.status = status;
  const and: Record<string, unknown>[] = [];
  if (q.job?.trim()) and.push({ position: { $regex: `^\\s*${q.job.trim().split(/\s+/).map(escapeRegex).join("\\s+")}\\s*$`, $options: "i" } });
  if (q.q?.trim()) {
    const rx = { $regex: escapeRegex(q.q.trim().slice(0, 100)), $options: "i" };
    and.push({ $or: [{ candidateName: rx }, { candidateEmail: rx }, { position: rx }, { interviewerName: rx }] });
  }
  if (and.length) filter.$and = and;
  if (q.from || q.to) {
    // Narrows the tab (Upcoming stays after now, Past before now), in the company's time zone.
    const tz = tzOr((await getSettings()).timezone);
    const range: Record<string, Date> = { ...((filter.start as Record<string, Date>) ?? {}) };
    if (q.from && validYmd(q.from)) {
      const d = zonedTime(q.from, "00:00:00", tz);
      range.$gte = range.$gte && range.$gte > d ? range.$gte : d;
    }
    if (q.to && validYmd(q.to)) {
      const d = zonedTime(addDays(q.to, 1), "00:00:00", tz);
      range.$lt = range.$lt && range.$lt < d ? range.$lt : d;
    }
    if (Object.keys(range).length) filter.start = range;
  }
  const limit = Math.min(Math.max(Number(q.limit) || 50, 1), 200);
  const page = Math.max(Number(q.page) || 1, 1);
  const sort: Record<string, 1 | -1> = status === "booked" || status === "upcoming" ? { start: 1 } : status === "past" ? { start: -1 } : { updatedAt: -1 };
  const [rows, total, counts] = await Promise.all([
    bookings().find(filter).sort(sort).skip((page - 1) * limit).limit(limit).toArray(),
    bookings().countDocuments(filter),
    bookings()
      .aggregate<{ _id: string; n: number }>([
        {
          $project: {
            s: {
              $cond: [
                { $and: [{ $eq: ["$status", "invited"] }, { $lt: ["$expiresAt", now] }] },
                "expired",
                { $cond: [{ $and: [{ $eq: ["$status", "booked"] }, { $gte: ["$start", now] }] }, "upcoming", { $cond: [{ $eq: ["$status", "booked"] }, "past", "$status"] }] },
              ],
            },
          },
        },
        { $group: { _id: "$s", n: { $sum: 1 } } },
      ])
      .toArray(),
  ]);
  const scores = await aiScores(rows.map((r) => r.applicationId));
  const c = Object.fromEntries(counts.map((r) => [r._id, r.n])) as Record<string, number>;
  return {
    items: rows.map((r) => adminRow(r, scores.get(r.applicationId))),
    total,
    page,
    pages: Math.max(1, Math.ceil(total / limit)),
    counts: {
      all: Object.values(c).reduce((n, v) => n + v, 0),
      invited: c.invited ?? 0,
      upcoming: c.upcoming ?? 0,
      past: c.past ?? 0,
      cancelled: c.cancelled ?? 0,
      expired: c.expired ?? 0,
    } as Record<string, number>,
  };
}

export type CandidateRow = {
  id: string;
  name: string;
  email: string;
  position: string;
  status: string;
  statusLabel: string;
  appliedAt: string;
  aiScore: number | null;
  aiInterviewId: string | null;
  booking: { status: string; start: string | null } | null;
  hasInterviewer: boolean;
};

/**
 * Candidates who can be sent a booking link: applications in the chosen
 * statuses (default Shortlisted and Next round), with their latest AI
 * interview score; `minScore` keeps only those scored at least that.
 */
export async function bookingCandidates(q: { job?: string; minScore?: string; statuses?: string[]; notInvited?: boolean } = {}): Promise<CandidateRow[]> {
  const allowed = CANDIDATE_STATUSES.map(([k]) => k as string);
  const list = (q.statuses ?? []).filter((v) => allowed.includes(v));
  const filter: Record<string, unknown> = { status: { $in: list.length ? list : DEFAULT_CANDIDATE_STATUSES } };
  if (q.job?.trim()) filter.position = { $regex: `^\\s*${q.job.trim().split(/\s+/).map(escapeRegex).join("\\s+")}\\s*$`, $options: "i" };
  const rows = await apps().find(filter, { projection: { name: 1, email: 1, position: 1, careerSlug: 1, status: 1, createdAt: 1 } }).sort({ createdAt: -1 }).limit(5000).toArray();
  const ids = rows.map((a) => a._id);
  const [scores, open, s] = await Promise.all([
    aiScores(ids),
    bookings().find({ applicationId: { $in: ids }, open: true }, { projection: { applicationId: 1, status: 1, start: 1, expiresAt: 1 } }).toArray(),
    getSettings(),
  ]);
  const byApp = new Map(open.map((b) => [b.applicationId, b]));
  const min = q.minScore === undefined || q.minScore === "" ? null : Number(q.minScore);
  return rows
    .map((a) => {
      const sc = scores.get(a._id);
      const b = byApp.get(a._id);
      return {
        id: a._id,
        name: a.name,
        email: a.email,
        position: a.position,
        status: a.status,
        statusLabel: statusText(a.status),
        appliedAt: new Date(a.createdAt).toISOString(),
        aiScore: sc?.score ?? null,
        aiInterviewId: sc?.interviewId ?? null,
        booking: b ? { status: shownStatus(b), start: b.start?.toISOString() ?? null } : null,
        hasInterviewer: interviewersFor(s, jobOf(a)).length > 0,
      };
    })
    .filter((r) => (min === null || Number.isNaN(min) || (r.aiScore !== null && r.aiScore >= min)) && (!q.notInvited || !r.booking))
    .sort((a, z) => (z.aiScore ?? -1) - (a.aiScore ?? -1));
}

/** The booking of one application, for its page (the latest one, open or not). */
export async function bookingForApplication(applicationId: string) {
  const [b, s, app] = await Promise.all([
    bookings().find({ applicationId }).sort({ open: -1, updatedAt: -1 }).limit(1).next(),
    getSettings(),
    apps().findOne({ _id: applicationId }, { projection: { position: 1, careerSlug: 1 } }),
  ]);
  return {
    enabled: s.enabled,
    hasInterviewer: app ? interviewersFor(s, jobOf(app)).length > 0 : false,
    booking: b ? adminRow(b, (await aiScores([b.applicationId])).get(b.applicationId)) : null,
  };
}

/** HR cancels a booking (and its interview) or a link not booked yet. */
export async function cancelByHr(id: string, { reason, notify }: { reason?: string; notify?: boolean }, by: string) {
  const b = await bookings().findOne({ _id: String(id) });
  if (!b || !b.open) throw new Round2Error(404, "This booking is not open any more.");
  const why = String(reason ?? "").trim().slice(0, 300);
  if (b.status === "booked") {
    const app = await apps().findOne({ _id: b.applicationId }, { projection: APP_FIELDS });
    // Only the interview this booking made: never a later round HR set on the application.
    const ours = interviewIsBooking(app, b) && !!b.start && b.start > new Date();
    if (ours) {
      // As Daily interviews -> Cancel: the interviewers get the calendar cancel, the candidate (when asked) the cancel email with it.
      await cancelAppInterview(b.applicationId, { at: new Date(), by, ...(why ? { reason: why } : {}) });
      await backToShortlisted(b.applicationId);
      const full = await getApplication(b.applicationId).catch(() => null);
      const ctx = await calendarCtx(by);
      if (full) await cancelForInterviewers(full, { ...ctx, ...(why ? { reason: why } : {}) }).catch(() => null);
      if (notify && full) {
        const ics = await applicantIcs(full, "CANCEL", ctx.organizer).catch(() => null);
        await sendUpdateEmail(
          b,
          full.status,
          {
            subject: `Interview Cancelled: ${b.position} | ${await company()}`,
            message: `Dear ${b.candidateName},\n\nWe regret to inform you that your interview for the position of ${b.position} has been cancelled.${why ? `\n\nReason: ${why}` : ""}`,
            closing: "We apologise for the inconvenience. Our HR team will contact you if a new interview is scheduled.",
          },
          by,
          ics ? { attachments: [ics] } : {}
        );
      }
    }
    await closeBooking(b, why ? `Cancelled by HR: ${why}` : "Cancelled by HR", by);
  } else {
    await closeBooking(b, why ? `Link cancelled by HR: ${why}` : "Link cancelled by HR", by);
  }
  return bookingForApplication(b.applicationId);
}

/**
 * HR: a booked candidate chooses again (e.g. the interviewer is not free that
 * day any more). The interview comes off the application, the same link opens
 * again and the candidate is emailed the link with HR's reason.
 */
export async function reopenByHr(id: string, { reason }: { reason?: string }, by: string) {
  const b = await bookings().findOne({ _id: String(id) });
  if (!b) throw new Round2Error(404, "Booking not found");
  if (!b.open || b.status !== "booked" || !b.start) throw new Round2Error(400, "Only a booked interview can be opened again for a new time.");
  const s = await getSettings(true);
  if (!s.enabled) throw new Round2Error(400, "Round 2 booking is off. Turn it on first, so the candidate can choose a new time.");
  const tz = tzOr(s.timezone);
  const why = String(reason ?? "").trim().slice(0, 300);
  let token = openToken(b.tokenEnc);
  const expiresAt = new Date(Math.max(new Date(b.expiresAt ?? 0).getTime(), Date.now() + s.linkValidDays * 86_400_000));
  const set: Partial<BookingDoc> = { status: "invited", expiresAt, reminderSentAt: new Date(), updatedAt: new Date() };
  if (!token) {
    token = newToken();
    Object.assign(set, { tokenHash: hashToken(token), tokenEnc: sealToken(token) });
  }
  const res = await bookings().updateOne(
    { _id: b._id, open: true, status: "booked", start: b.start },
    { $set: set, $unset: BOOKED_UNSET, $push: historyPush("reopened", `${longDateTime(b.start, tz)} freed by HR: the candidate chooses a new time${why ? ` (${why})` : ""}`, by) }
  );
  if (!res.modifiedCount) throw new Round2Error(409, "This booking was just changed. Reload the page.");
  if (b.googleEventId) await deleteMeetEvent(b.googleEventId).catch(() => {});
  const appNow = await apps().findOne({ _id: b.applicationId }, { projection: APP_FIELDS });
  if (interviewIsBooking(appNow, b)) {
    await cancelAppInterview(b.applicationId, { at: new Date(), by, reason: why || "The candidate chooses a new time" }).catch(() => {});
    // The old interview goes from the interviewers' calendars; the candidate gets the email below with the link instead.
    await cancelTeam(b.applicationId, by, why || "The candidate will choose a new time.");
    await backToShortlisted(b.applicationId);
  }
  const message = [
    `Dear ${b.candidateName},`,
    "",
    `We are sorry, but your ${s.roundName} on ${longDateTime(b.start, tz)} (${tzLabel(tz)}) can no longer take place at that time${why ? `: ${why}` : "."}`,
    "",
    `Please choose a new time with this link: ${bookingLink(token)}`,
    `The link is valid until ${longDateTime(expiresAt, tz)} (${tzLabel(tz)}).`,
  ].join("\n");
  const log = await sendUpdateEmail(b, appNow?.status ?? "shortlisted", { subject: `Please Choose a New Interview Time: ${b.position} | ${await company()}`, message }, by);
  await bookings().updateOne({ _id: b._id }, { $set: { emailResult: log.result } });
  return { ...(await bookingForApplication(b.applicationId)), email: log.result };
}

export type Conflict = { id: string; applicationId: string; candidateName: string; position: string; start: string; text: string; interviewerName: string; reason: string };

/**
 * Booked interviews (still to come) that no longer fit the availability after
 * HR changed it. Shown on the settings page; HR lets the candidate choose a new
 * time (reopenByHr) or keeps it.
 */
export async function availabilityConflicts(s?: Round2Settings, now = Date.now()): Promise<Conflict[]> {
  const settings = s ?? (await getSettings());
  const tz = tzOr(settings.timezone);
  const rows = await bookings()
    .find({ open: true, status: "booked", start: { $gte: new Date(now) } }, { projection: { applicationId: 1, candidateName: 1, position: 1, start: 1, end: 1, interviewerId: 1, interviewerName: 1 } })
    .sort({ start: 1 })
    .limit(1000)
    .toArray();
  const out: Conflict[] = [];
  for (const b of rows) {
    if (!b.start) continue;
    const reason = conflictReason(settings, { start: b.start, end: b.end, interviewerId: b.interviewerId });
    if (reason) out.push({ id: b._id, applicationId: b.applicationId, candidateName: b.candidateName, position: b.position, start: b.start.toISOString(), text: longDateTime(b.start, tz), interviewerName: b.interviewerName ?? "", reason });
  }
  return out;
}

/** Settings page preview: free places per day for a job (its id; or every job) over the coming days. */
export async function previewSlots(job = "") {
  const s = await getSettings(true);
  const tz = tzOr(s.timezone);
  const title = job ? ((await jobOptions()).find((j) => j.id === job)?.title ?? job) : "";
  const people = interviewersFor(s, job ? { id: job, title } : null);
  const slots = await freeSlots(s, { position: title, careerSlug: job || undefined });
  const days: { day: string; label: string; times: number; places: number }[] = [];
  for (const sl of slots) {
    let d = days[days.length - 1];
    if (!d || d.day !== sl.day) days.push((d = { day: sl.day, label: dayLabel(sl.day, tz), times: 0, places: 0 }));
    d.times += 1;
    d.places += s.oneAtATime ? 1 : sl.freeIds.length;
  }
  return { interviewers: people.length, days, places: days.reduce((n, d) => n + d.places, 0), enabled: s.enabled, oneAtATime: s.oneAtATime };
}

/** Settings → Test: creates a short event with a Meet link and deletes it again. */
export async function testGoogleMeet() {
  const start = new Date(Date.now() + 24 * 3_600_000);
  try {
    const { eventId, meetLink } = await upsertMeetEvent({ summary: "Ukvalley booking test (deleted at once)", description: "Test from Round 2 booking settings.", start, end: new Date(start.getTime() + 15 * 60_000), timeZone: DEFAULT_TIMEZONE });
    await deleteMeetEvent(eventId).catch(() => {});
    await setGoogleError("");
    return meetLink;
  } catch (e) {
    await setGoogleError(e instanceof Error ? e.message : String(e));
    throw e;
  }
}

// --- hooks for HR changes on an application ----------------------------------------------------------------------

/**
 * HR sets an interview time by hand while "Only one candidate at any time" is
 * on: the candidate whose interview (or booked Round 2 time) overlaps it, else
 * null. Call before saving an interview on the application page.
 */
export async function hrTimeClash(applicationId: string, at: Date, durationMin = 60): Promise<{ name: string; at: Date; timezone: string } | null> {
  const s = await getSettings();
  if (!s.enabled || !s.oneAtATime) return null;
  const gap = s.gapMinutes * 60_000;
  const st = at.getTime();
  const en = st + durationMin * 60_000;
  const booked = await bookings()
    .find({ open: true, status: "booked", applicationId: { $ne: applicationId }, start: { $lt: new Date(en + gap) }, end: { $gt: new Date(st - gap) } }, { projection: { candidateName: 1, start: 1 } })
    .limit(1)
    .toArray();
  if (booked[0]?.start) return { name: booked[0].candidateName, at: booked[0].start, timezone: s.timezone };
  const day = ymdIn(st, DEFAULT_TIMEZONE);
  const { items } = await listInterviews({ from: addDays(day, -1), to: addDays(day, 1) });
  const busy = items
    .filter((i) => i.applicationId !== applicationId && !i.cancelled && !isClosedStatus(i.status))
    .flatMap((i) => {
      const t = interviewStartsAt(i);
      return t === null ? [] : [{ name: i.name, start: t, end: t + (Number(i.details.interviewDuration) || 60) * 60_000 }];
    });
  const hit = clashWith(busy, st, en, gap);
  return hit ? { name: hit.name, at: new Date(hit.start), timezone: s.timezone } : null;
}

/**
 * After HR changed an application (status form, Daily interviews reschedule or
 * cancel): its Round 2 booking follows.
 *   • hiring ended (rejected, joined…) or application deleted → the link / booking closes;
 *   • HR set the interview themselves while the link was open → the link closes;
 *   • interview cancelled → the booking closes (its time is free again);
 *   • interview moved → the booking moves to the same time.
 * Never throws. The 10-minute background check runs it too, so bookings catch up
 * even when a page doesn't call it.
 */
export async function syncFromApplication(applicationId: string, by = "HR"): Promise<void> {
  try {
    const b = await bookings().findOne({ applicationId, open: true });
    if (!b) return;
    const app = await apps().findOne({ _id: applicationId }, { projection: APP_FIELDS });
    await syncOne(b, app, by);
  } catch (e) {
    console.error(`[round2] booking of application ${applicationId} not updated:`, e instanceof Error ? e.message : e);
  }
}

async function syncOne(b: BookingDoc, app: AppDoc | null, by: string) {
  if (!app) {
    await closeBooking(b, "The application was deleted: booking link closed", by);
    return;
  }
  if (isClosedStatus(app.status)) {
    await closeBooking(b, `Application set to "${statusText(app.status)}": booking link closed`, by);
    return;
  }
  const iv = currentInterview(app);
  if (b.status !== "booked") {
    // HR scheduled the interview themselves after the link was sent: the link closes,
    // or the candidate could still book another time and replace HR's.
    // As GrowthValley: a live interview closes it (one still to come, or one set after the link was first sent;
    // an earlier round that has already taken place does not).
    const linkSent = new Date(b.createdAt ?? b.invitedAt).getTime();
    if (b.status === "invited" && iv && !iv.cancelled && ((iv.start !== null && iv.start > Date.now()) || iv.sentAt > linkSent)) {
      await closeBooking(b, "HR scheduled the interview on the application page: booking link closed", by);
    }
    return;
  }
  if (isOver(b)) {
    // The booked interview already took place: a new time on the application is a new interview.
    await bookings().updateOne({ _id: b._id, open: true, status: "booked" }, { $set: { open: false, updatedAt: new Date() }, $push: historyPush("held", HELD_NOTE, "System") });
    return;
  }
  // Only entries written at or after the booking count (before that, the booking's own entry may not be written yet).
  if (!iv || !b.bookedAt || iv.sentAt < new Date(b.bookedAt).getTime() - 1000) return;
  if (iv.cancelled) {
    // HR's cancel (Daily interviews, application page) has already sent the interviewers the calendar cancel.
    await closeBooking(b, "Interview cancelled by HR", by);
    return;
  }
  if (iv.start === null || !b.start || iv.start === b.start.getTime()) return;
  const s = await getSettings();
  const tz = tzOr(s.timezone);
  const at = new Date(iv.start);
  const end = new Date(iv.end ?? iv.start + s.slotMinutes * 60_000);
  try {
    await bookings().updateOne(
      { _id: b._id, open: true, status: "booked" },
      { $set: { start: at, end, ...(b.globalStart ? { globalStart: at } : {}), updatedAt: new Date() }, $unset: { syncError: "" }, $push: historyPush("moved", `Moved by HR to ${longDateTime(at, tz)} (was ${longDateTime(b.start, tz)})`, by) }
    );
    if (b.googleEventId) {
      const person = s.interviewers.find((p) => p.id === b.interviewerId) ?? { name: b.interviewerName ?? "", email: b.interviewerEmail ?? "", meetLink: "" };
      const meet = await arrangeMeeting({ ...b, start: at, end }, s, person, b.googleEventId).catch(() => null);
      if (meet) await bookings().updateOne({ _id: b._id, open: true }, { $set: meet }).catch(() => {});
    }
  } catch (e) {
    if (!isDuplicate(e)) throw e;
    // Another booking holds that exact start: the booking follows HR's time without the unique start, and HR is told.
    await bookings().updateOne(
      { _id: b._id },
      { $set: { start: at, end, syncError: "HR moved this interview onto a time another booking also holds. Check Round 2 bookings." }, $unset: { globalStart: "" }, $push: historyPush("moved", `Moved by HR to ${longDateTime(at, tz)} (clashes with another booking)`, by) }
    );
  }
}

/**
 * As GrowthValley's releaseForApplication: HR cancelled the interview elsewhere
 * (Daily interviews, application page), so a self-booked Round 2 time of the
 * application closes too (its time is free again), with HR's reason. Never throws.
 */
export async function releaseForApplication(applicationId: string, by: string, reason = ""): Promise<void> {
  try {
    const b = await bookings().findOne({ applicationId, open: true, status: "booked" });
    if (b) await closeBooking(b, reason ? `Interview cancelled by HR: ${reason}` : "Interview cancelled by HR", by);
  } catch (e) {
    console.error(`[round2] booking of application ${applicationId} not closed:`, e instanceof Error ? e.message : e);
  }
}

/** Called when an application is deleted: its bookings and Meet events go too. */
export async function deleteForApplication(applicationId: string) {
  const list = await bookings().find({ applicationId }, { projection: { googleEventId: 1, open: 1 } }).toArray();
  for (const b of list) if (b.open && b.googleEventId) await deleteMeetEvent(b.googleEventId).catch(() => {});
  await bookings().deleteMany({ applicationId });
}

// --- background: reminders to book, expired links, catching up with HR changes -------------------------------

let busy = false;
export async function runBookingChecks(now = new Date()) {
  if (busy || !hasDatabaseUrl()) return;
  busy = true;
  try {
    await ensureIndexes();
    await bookings().updateMany(
      { status: "invited", open: true, expiresAt: { $lt: now } },
      { $set: { status: "expired", open: false, updatedAt: now }, $push: historyPush("expired", "The booking link expired without a booking", "System") }
    );
    await bookings().updateMany(
      { status: "booked", open: true, $or: [{ end: { $lt: now } }, { end: null, start: { $lt: new Date(now.getTime() - 6 * 3_600_000) } }] } as never,
      { $set: { open: false, updatedAt: now }, $push: historyPush("held", HELD_NOTE, "System") }
    );
    // HR changes made where no hook calls syncFromApplication (catch-up, at most 500 a run).
    const open = await bookings().find({ open: true }).sort({ updatedAt: 1 }).limit(500).toArray();
    if (open.length) {
      const docs = await apps().find({ _id: { $in: open.map((b) => b.applicationId) } }, { projection: APP_FIELDS }).toArray();
      const byId = new Map(docs.map((a) => [a._id, a]));
      for (const b of open) await syncOne(b, byId.get(b.applicationId) ?? null, "System").catch(() => {});
    }
    const s = await getSettings(true);
    if (!s.enabled || !s.remindAfterHours) return;
    const due = await bookings()
      .find({ status: "invited", open: true, reminderSentAt: null, invitedAt: { $lte: new Date(now.getTime() - s.remindAfterHours * 3_600_000) }, expiresAt: { $gt: new Date(now.getTime() + 3_600_000) } })
      .limit(50)
      .toArray();
    for (const b of due) {
      if (await closeIfApplicationClosed(b)) continue;
      // Claimed first, so two servers (or a restart) never send it twice.
      const claim = await bookings().updateOne({ _id: b._id, reminderSentAt: null, status: "invited" }, { $set: { reminderSentAt: now } });
      if (!claim.modifiedCount) continue;
      const token = openToken(b.tokenEnc);
      if (!token) continue;
      const app = await apps().findOne({ _id: b.applicationId }, { projection: { status: 1 } });
      const log = await sendBookingEmail(b, token, s, "reminder", app?.status ?? "shortlisted");
      await bookings().updateOne({ _id: b._id }, { $push: historyPush("reminder", `Reminder to book sent (${log.result})`, "System") });
    }
  } catch (e) {
    console.error("[round2] booking checks:", e instanceof Error ? e.message : e);
  } finally {
    busy = false;
  }
}

const gt = globalThis as unknown as { _round2Timer?: ReturnType<typeof setInterval> };
/** Every 10 minutes (the first run 90 seconds after start). Called from instrumentation.ts. */
export function startBookingChecks() {
  if (gt._round2Timer || !hasDatabaseUrl()) return;
  gt._round2Timer = setInterval(() => void runBookingChecks(), 10 * 60_000);
  gt._round2Timer.unref?.();
  setTimeout(() => void runBookingChecks(), 90_000).unref?.();
}
