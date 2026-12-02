// Is this server the live one, or a developer's PC that happens to use the shared (live) database?
// (GrowthValley's config/runMode.js.) Client-safe, no database code: the file jobs, the storage
// pages and the tests read it.
//
// A developer's `.env` may point at the live MongoDB Atlas database without NODE_ENV=production.
// Such a server must never save or move resumes / recordings onto its own disk (the live server
// could not find them) and must not run the automatic file clean-up, the automatic move or the
// disk check next to the live server. Render sets NODE_ENV=production, so nothing here changes the
// live server.

const LOCAL_HOST = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;

/** True when the database is on another machine (e.g. Atlas), false for a local or in-memory one. */
export function usesRemoteDatabase(uri = process.env.MONGODB_URI ?? ""): boolean {
  const hosts = (/^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?([^/?]+)/i.exec(String(uri))?.[1] ?? "").split(",").filter(Boolean);
  if (!hosts.length) return false;
  return !hosts.every((h) => LOCAL_HOST.test(h));
}

/** A server that is not the production one but uses a remote (shared) database. */
export const devServerOnSharedDatabase = (env: Record<string, string | undefined> = process.env) =>
  env.NODE_ENV !== "production" && usesRemoteDatabase(env.MONGODB_URI ?? "");

/**
 * True when files must not be written to (or moved onto) this computer's disk: a developer's server
 * on the shared database. FILES_ON_THIS_COMPUTER=allow lifts it (only with a database of your own).
 */
export function notTheLiveDisk(env: Record<string, string | undefined> = process.env): boolean {
  if (/^(allow|1|true|yes)$/i.test(env.FILES_ON_THIS_COMPUTER?.trim() ?? "")) return false;
  return devServerOnSharedDatabase(env);
}

export const NOT_LIVE_DISK_TEXT =
  "This server is running on a computer that is not the live server, but it uses the shared database, so files saved or moved here would be missing on the live site. Use the live panel for this, or set FILES_ON_THIS_COMPUTER=allow only with a database of your own.";

/** Background file jobs (clean-up, automatic move, disk check) run only where this is true. */
export const fileJobsAllowed = (env: Record<string, string | undefined> = process.env) => !devServerOnSharedDatabase(env);
