import { createHmac, timingSafeEqual } from "node:crypto";
import { authSecret } from "./admin-auth.ts";

// Signed resume links for exported application lists (Excel / PDF), as GrowthValley's
// services/resumeLink.js: whoever has the file can open each applicant's resume for
// RESUME_LINK_DAYS days without signing in (/careers/resume/<id>?t=…). The key is derived from
// AUTH_SECRET but differs from the session key ("resume-link" purpose), so a link token can never
// be used to sign in and a session cookie is never accepted as a link. Changing AUTH_SECRET ends
// every link straight away.

export const RESUME_LINK_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

const mac = (id: string, exp: number) =>
  createHmac("sha256", `${authSecret()}:resume-link`).update(`resume|${id}|${exp}`).digest("base64url");

/** "<expiry>.<signature>" for this application, valid RESUME_LINK_DAYS days from `now`. */
export function resumeToken(applicationId: string, now = Date.now()): string {
  const exp = Math.floor((now + RESUME_LINK_DAYS * DAY_MS) / 1000);
  return `${exp.toString(36)}.${mac(String(applicationId), exp)}`;
}

/** When links made now stop working. */
export const resumeLinksUntil = (now = Date.now()) => new Date(now + RESUME_LINK_DAYS * DAY_MS);

/** True when `token` is a valid, unexpired resume link for this application. */
export function verifyResumeToken(token: unknown, applicationId: string, now = Date.now()): boolean {
  if (typeof token !== "string" || token.length > 200) return false;
  const [e, sig] = token.split(".");
  if (!e || !sig || !/^[0-9a-z]{1,12}$/.test(e)) return false;
  const exp = parseInt(e, 36);
  if (!Number.isFinite(exp) || exp * 1000 < now) return false;
  try {
    const want = Buffer.from(mac(String(applicationId), exp));
    const got = Buffer.from(sig);
    return want.length === got.length && timingSafeEqual(want, got);
  } catch {
    return false;
  }
}
