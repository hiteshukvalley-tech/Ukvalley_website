import "server-only";
import { createHash, randomBytes } from "node:crypto";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { decryptText, encryptText } from "@/lib/ai-interview/crypto";
import { mergeSettings, type BookingStatus, type MeetingMode, type Round2Settings } from "./shared";

// Round 2 self-booking: the database side. Server-only.
//   • "round2Settings": _id "global" holds Admin → Round 2 booking settings.
//   • "round2Bookings": one document per invitation of one application. HR (or
//     the automation) sends the candidate a private link; the candidate picks
//     a free time, may change or cancel it, and the booking is written into
//     the application's interview like an interview HR scheduled by hand.
// Unique indexes make double bookings impossible, even when many candidates
// click at once:
//   • one interviewer, one start time: only one open booked document;
//   • one application: only one open invitation / booking at a time;
//   • with "Only one candidate at any time" on: one start time across all
//     interviewers (`globalStart`, set only on bookings made while it is on).

export type HistoryEntry = { kind: string; note?: string; by: string; at: Date };

export type BookingDoc = {
  _id: string;
  applicationId: string;
  /** the job role (application position) */
  position: string;
  /** the job's id (careers slug), when the application has one */
  careerSlug?: string;
  candidateName: string;
  candidateEmail: string;
  /** the private link: only its hash is searched; the encrypted copy lets HR resend the same link */
  tokenHash: string;
  tokenEnc: string;
  status: BookingStatus;
  /** true while invited or booked; false once closed. See the indexes. */
  open: boolean;
  expiresAt: Date;
  start?: Date;
  end?: Date;
  globalStart?: Date;
  interviewerId?: string;
  interviewerName?: string;
  interviewerEmail?: string;
  interviewerPhone?: string;
  meetLink?: string;
  meetSource?: MeetingMode;
  meetError?: string;
  /** a problem HR must look at (booked, but the interview could not be written to the application) */
  syncError?: string;
  googleEventId?: string;
  invitedAt: Date;
  invitedBy: string;
  /** sent by the automation */
  auto: boolean;
  bookedAt?: Date;
  /** times the candidate moved the booking */
  changes: number;
  cancelledAt?: Date;
  cancelledBy?: string;
  cancelReason?: string;
  reminderSentAt?: Date | null;
  emailResult?: "sent" | "failed";
  history: HistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
};

const COL = "round2Bookings";
const SETTINGS = "round2Settings";

export const bookings = () => getDb().collection<BookingDoc>(COL);
const settingsCol = () => getDb().collection<{ _id: string; value: Round2Settings; updatedAt: Date; updatedBy: string }>(SETTINGS);

let indexes: Promise<void> | null = null;
/** Creates the indexes once per process (cheap no-ops when they exist). */
export function ensureIndexes(): Promise<void> {
  indexes ??= (async () => {
    const c = bookings();
    await Promise.all([
      c.createIndex({ interviewerId: 1, start: 1 }, { unique: true, partialFilterExpression: { open: true, status: "booked" }, name: "one_booking_per_slot" }),
      c.createIndex({ globalStart: 1 }, { unique: true, partialFilterExpression: { open: true, status: "booked", globalStart: { $exists: true } }, name: "one_candidate_at_a_time" }),
      c.createIndex({ applicationId: 1 }, { unique: true, partialFilterExpression: { open: true }, name: "one_open_per_application" }),
      c.createIndex({ tokenHash: 1 }, { unique: true }),
      c.createIndex({ applicationId: 1, updatedAt: -1 }),
      c.createIndex({ status: 1, expiresAt: 1 }),
      c.createIndex({ status: 1, start: 1 }),
      c.createIndex({ updatedAt: -1 }),
    ]);
  })().catch((e) => {
    indexes = null;
    throw e;
  });
  return indexes;
}

// --- tokens -----------------------------------------------------------------------------------------------

/** A new random link token (URL-safe, 256 bits, 43 characters). */
export const newToken = () => randomBytes(32).toString("base64url");
/** The stored, searchable form of a token. */
export const hashToken = (token: string) => createHash("sha256").update(`round2-booking|${token}`).digest("hex");
export const sealToken = (token: string) => encryptText(token, "link");
export const openToken = (sealed: string | undefined) => (sealed ? decryptText(sealed, "link") : null);
/** A short random id for interviewers. */
export const newInterviewerId = () => randomBytes(5).toString("hex");

/** A $push of one history line (the last 100 are kept). */
export const historyPush = (kind: string, note: string | undefined, by: string) => ({
  history: { $each: [{ kind, ...(note ? { note: note.slice(0, 500) } : {}), by: by || "", at: new Date() }], $slice: -100 },
});

/** Duplicate key error (a unique index refused the write). */
export const isDuplicate = (e: unknown) => !!e && typeof e === "object" && (e as { code?: number }).code === 11000;
export const isGlobalClash = (e: unknown) => isDuplicate(e) && /one_candidate_at_a_time|globalStart/.test(String((e as Error).message ?? ""));

// --- settings ---------------------------------------------------------------------------------------------

const CACHE_MS = 15_000;
const g = globalThis as unknown as { _round2Settings?: { at: number; value: Round2Settings } };

/** The saved settings over the defaults (defaults when nothing is saved). */
export async function getSettings(fresh = false): Promise<Round2Settings> {
  const hit = g._round2Settings;
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  if (!hasDatabaseUrl()) return mergeSettings(null);
  const doc = await settingsCol().findOne({ _id: "global" });
  const value = mergeSettings(doc?.value);
  g._round2Settings = { at: Date.now(), value };
  return value;
}

export async function settingsMeta(): Promise<{ updatedAt: Date | null; updatedBy: string }> {
  const doc = await settingsCol().findOne({ _id: "global" }, { projection: { updatedAt: 1, updatedBy: 1 } });
  return { updatedAt: doc?.updatedAt ?? null, updatedBy: doc?.updatedBy ?? "" };
}

export async function saveSettings(value: Round2Settings, by: string) {
  await settingsCol().updateOne({ _id: "global" }, { $set: { value, updatedAt: new Date(), updatedBy: by } }, { upsert: true });
  g._round2Settings = { at: Date.now(), value };
}
