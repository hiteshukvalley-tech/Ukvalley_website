// Which address candidates' AI interview links point to. Pure (no server imports), so it is unit-tested.
//
// INTERVIEW_BASE_URL (server env or Settings → API keys → "Interview link address") overrides the
// site address. It may only point at this site (with or without www.), the backend, Render's own
// address, or, on a developer's computer, localhost. On a production server a localhost address
// (e.g. a developer's .env.local uploaded with the app) is ignored: those links could only open on
// the server itself, so every candidate's link would be broken.

const LOCAL = /^(?:localhost|127\.0\.0\.1|\[::1\])$/i;
const bare = (h: string) => h.toLowerCase().replace(/^www\./, "");
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname;
  } catch {
    return "";
  }
};

export type InterviewBaseInput = {
  /** INTERVIEW_BASE_URL as saved (may be empty) */
  override: string;
  siteUrl: string;
  apiUrl: string;
  /** RENDER_EXTERNAL_HOSTNAME, when hosted on Render */
  renderHost?: string;
  /** process.env.NODE_ENV */
  nodeEnv?: string;
};

/** The address to use, and why the override was not used (for a warning), if it wasn't. */
export function pickInterviewBase({ override, siteUrl, apiUrl, renderHost = "", nodeEnv }: InterviewBaseInput): { base: string; ignored?: string } {
  const o = override.trim().replace(/\/+$/, "");
  if (!o) return { base: siteUrl };
  let url: URL;
  try {
    url = new URL(o);
  } catch {
    return { base: siteUrl, ignored: "INTERVIEW_BASE_URL is not a valid address" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { base: siteUrl, ignored: "INTERVIEW_BASE_URL is not a web address" };
  const host = url.hostname;
  if (LOCAL.test(host)) {
    if (nodeEnv === "production") return { base: siteUrl, ignored: "INTERVIEW_BASE_URL points to localhost on a production server (a local .env.local uploaded with the app?)" };
    return { base: o };
  }
  const own = [hostOf(siteUrl), hostOf(apiUrl), renderHost.trim()].filter(Boolean).map(bare);
  if (own.includes(bare(host))) return { base: o };
  return { base: siteUrl, ignored: "INTERVIEW_BASE_URL is not this site's address" };
}
