// Back to the page you were on after signing in again (GrowthValley: a session ended on the server,
// e.g. the password was changed elsewhere, still returns to that page). proxy.ts only checks the
// cookie's signature, so a cookie that the database no longer accepts reaches the page, and
// requireAdmin (admin-session.ts) sends the user to the sign-in page. The proxy passes the page's
// path in a request header for that redirect. Client-safe, pure helpers.

/** The request header proxy.ts sets on every signed-in /admin page request: the path and query. */
export const ADMIN_PATH_HEADER = "x-ukvalley-admin-path";

/** Query parameters that are never part of the page's address (Next's RSC fetches). */
const DROP_PARAMS = ["_rsc"];

/** The path and query to come back to, or "" when it is not a panel page worth returning to. */
export function returnPathOf(pathname: string, search = ""): string {
  if (!/^\/admin(?:\/|$)/.test(pathname) || /^\/admin\/(?:login|forgot-password|api\/|no-access)/.test(pathname) || pathname === "/admin" || pathname === "/admin/") return "";
  const params = new URLSearchParams(search);
  for (const p of DROP_PARAMS) params.delete(p);
  const qs = params.toString();
  const path = `${pathname}${qs ? `?${qs}` : ""}`;
  // What the sign-in page accepts (panel-access.ts safeNext: at most 500 characters, no spaces or
  // backslashes); also keeps the header small (431 Request Header Fields Too Large).
  const ok = (p: string) => p.length <= 500 && !/[\\\s]/.test(p) && !p.startsWith("//");
  return ok(path) ? path : ok(pathname) ? pathname : "";
}

/** The sign-in address for a session that ended: the panel's sign-in, with ?next= back to the page. */
export function loginUrlFor(panel: "hr" | "admin", returnPath: string): string {
  const qs = new URLSearchParams();
  if (panel === "hr") qs.set("panel", "hr");
  const q = returnPath.indexOf("?");
  const back = q < 0 ? returnPathOf(returnPath) : returnPathOf(returnPath.slice(0, q), returnPath.slice(q));
  if (back) qs.set("next", back);
  return qs.size ? `/admin/login?${qs}` : "/admin/login";
}
