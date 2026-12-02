import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { integrationKey } from "@/lib/integration-keys";
import { decryptText, encryptText } from "@/lib/ai-interview/crypto";
export { cleanGoogleClient } from "./google-client";

// The Google Calendar ID and the last Google error for Round 2 booking settings
// (as GrowthValley's googleCalendarService), kept next to the shared Google
// connection (AI interviews and Round 2 use one account) in "aiIntegrations":
// the connection is _id "google-calendar" (its calendarId is what events use),
// these settings _id "google-calendar-settings", so a Calendar ID set before
// connecting is used when Google is connected.

const COLLECTION = "aiIntegrations";
const CONNECTION_ID = "google-calendar";
const SETTINGS_ID = "google-calendar-settings";

type Doc = {
  _id: string;
  calendarId?: string;
  /** The Google OAuth client pasted on the booking settings page (GrowthValley's Google card). */
  clientId?: string;
  clientSecretEnc?: string;
  lastError?: string;
  lastErrorAt?: Date;
  updatedAt?: Date;
  updatedBy?: string;
};
const col = () => getDb().collection<Doc>(COLLECTION);

export const CALENDAR_ID_ERROR = 'Use "primary" or the calendar ID from Google Calendar settings.';

/** "primary" or a calendar ID (no spaces or slashes, up to 200 characters). */
export function cleanCalendarId(v: unknown): { value: string; error?: string } {
  const cal = String(v ?? "").trim() || "primary";
  if (cal.length > 200 || /[\s/]/.test(cal)) return { value: cal, error: CALENDAR_ID_ERROR };
  return { value: cal };
}

/** The Calendar ID in use (the connection's, else the saved one, else "primary") and the last Google error. */
export async function googleExtras(): Promise<{ calendarId: string; lastError: string }> {
  if (!hasDatabaseUrl()) return { calendarId: "primary", lastError: "" };
  try {
    const [conn, saved] = await Promise.all([col().findOne({ _id: CONNECTION_ID }, { projection: { calendarId: 1 } }), col().findOne({ _id: SETTINGS_ID })]);
    return { calendarId: conn?.calendarId || saved?.calendarId || "primary", lastError: saved?.lastError ?? "" };
  } catch {
    return { calendarId: "primary", lastError: "" };
  }
}

/**
 * Saves the Calendar ID (also on the current connection, so new events go
 * there; a server that has a Google access token cached picks it up when the
 * token is renewed, within the hour).
 */
export async function saveCalendarId(value: string, by: string) {
  const now = new Date();
  await col().updateOne({ _id: SETTINGS_ID }, { $set: { calendarId: value, updatedAt: now, updatedBy: by } }, { upsert: true });
  await col().updateOne({ _id: CONNECTION_ID }, { $set: { calendarId: value } });
}

/** Records (or with "" clears) the last Google error, shown in red on the settings page. Never throws. */
export async function setGoogleError(message: string) {
  if (!hasDatabaseUrl()) return;
  const set = message ? { $set: { lastError: message.slice(0, 300), lastErrorAt: new Date() } } : { $unset: { lastError: "", lastErrorAt: "" } };
  await col()
    .updateOne({ _id: SETTINGS_ID }, set as never, { upsert: !!message })
    .catch(() => {});
}

// --- The Google OAuth client (GrowthValley pastes it on the Booking settings page) ---------------------
// The client ID and secret saved on Round 2 booking settings come first; without them the keys in
// Site settings → API keys (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET) are used, so setups made there keep
// working. Read from memory (refreshed every 30 s) so the Google calls can stay synchronous.

type PageClient = { id: string; secret: string };
const g = globalThis as { _round2GoogleClient?: { at: number; value: PageClient | null } };
const CLIENT_CACHE_MS = 30_000;


/** Loads the client saved on the booking settings page (at most every 30 s). Never throws. */
export async function ensureGoogleClient(force = false): Promise<void> {
  const hit = g._round2GoogleClient;
  if (!force && hit && Date.now() - hit.at < CLIENT_CACHE_MS) return;
  if (!hasDatabaseUrl()) {
    g._round2GoogleClient = { at: Date.now(), value: null };
    return;
  }
  try {
    const doc = await col().findOne({ _id: SETTINGS_ID }, { projection: { clientId: 1, clientSecretEnc: 1 } });
    const secret = doc?.clientSecretEnc ? decryptText(doc.clientSecretEnc, "google-oauth") : null;
    g._round2GoogleClient = { at: Date.now(), value: doc?.clientId && secret ? { id: doc.clientId, secret } : null };
  } catch {
    // Keep the last good value during a database outage.
    g._round2GoogleClient = { at: Date.now(), value: hit?.value ?? null };
  }
}

const pageClient = () => g._round2GoogleClient?.value ?? null;

/** The Google OAuth client ID in use: the booking settings one, else Site settings → API keys. */
export const googleClientId = () => pageClient()?.id || integrationKey("GOOGLE_CLIENT_ID");
/** The Google OAuth client secret in use (same order). */
export const googleClientSecret = () => (pageClient() ? pageClient()!.secret : integrationKey("GOOGLE_CLIENT_SECRET"));
/** Where the client comes from: "page" (booking settings), "keys" (API keys) or "" (not set). */
export const googleClientSource = (): "page" | "keys" | "" =>
  pageClient() ? "page" : integrationKey("GOOGLE_CLIENT_ID") && integrationKey("GOOGLE_CLIENT_SECRET") ? "keys" : "";

/** What the booking settings page shows about the saved client (never the secret). */
export async function googleClientView(): Promise<{ clientId: string; hasSecret: boolean; source: "page" | "keys" | "" }> {
  await ensureGoogleClient();
  if (!hasDatabaseUrl()) return { clientId: "", hasSecret: false, source: googleClientSource() };
  try {
    const doc = await col().findOne({ _id: SETTINGS_ID }, { projection: { clientId: 1, clientSecretEnc: 1 } });
    return { clientId: doc?.clientId ?? "", hasSecret: !!doc?.clientSecretEnc, source: googleClientSource() };
  } catch {
    return { clientId: "", hasSecret: false, source: googleClientSource() };
  }
}

/**
 * Saves (or clears) the client on the booking settings page. Returns whether the client ID in use
 * changed, so the caller can disconnect a connection made with the old client.
 */
export async function saveGoogleClient(v: { clientId: string; clientSecret: string; clear: boolean }, by: string): Promise<{ idChanged: boolean }> {
  await ensureGoogleClient(true);
  const before = googleClientId();
  const now = new Date();
  if (v.clear) {
    await col().updateOne({ _id: SETTINGS_ID }, { $unset: { clientId: "", clientSecretEnc: "" }, $set: { updatedAt: now, updatedBy: by } });
  } else {
    const set: Partial<Doc> = { clientId: v.clientId, updatedAt: now, updatedBy: by };
    if (v.clientSecret) set.clientSecretEnc = encryptText(v.clientSecret, "google-oauth");
    await col().updateOne({ _id: SETTINGS_ID }, { $set: set, $unset: { lastError: "", lastErrorAt: "" } }, { upsert: true });
  }
  await ensureGoogleClient(true);
  return { idChanged: googleClientId() !== before };
}
