// Which panel a sign-in page belongs to, and who may sign in there (GrowthValley's
// PANEL_ROLES). Client-safe: the login form, the login action and the tests read it.
//
// One Next.js app serves both panels. /hr opens the sign-in with ?panel=hr
// (proxy.ts); there, admins and HR team members may sign in. On the admin
// sign-in (/admin/login), HR team members are sent to /hr, as on GrowthValley,
// where "HR accounts only the HR panel".

import type { AdminRole } from "./admin-auth";
import { ACCESS_AREAS, effectiveAccess, isHrMember, type Access } from "./admin-access.ts";

export type Panel = "admin" | "hr";

export const readPanel = (v: unknown): Panel => (v === "hr" ? "hr" : "admin");

/**
 * Remembers which panel this browser signed in to ("hr" after /hr), so the
 * HR panel stays the HR panel (sidebar, dashboard, no-access pages) and an
 * expired session goes back to the HR sign-in. Not a secret: what a user may
 * open is still decided by their session and access.
 */
export const PANEL_COOKIE = "uk_panel";

/** Shown under the panel's sign-in heading, e.g. "Ukvalley Technologies HR panel". */
export const panelName = (p: Panel) => (p === "hr" ? "HR panel" : "content management");

/** The login page of a panel (keeps ?panel=hr for the HR one). */
export const loginPath = (p: Panel) => (p === "hr" ? "/admin/login?panel=hr" : "/admin/login");

/**
 * Why this account may not sign in to this panel, or null when it may. HR team
 * members (only HR sections) belong to the HR panel; everyone else (admins and
 * content team members) to the admin panel; admins may open both.
 */
export function panelSignInError(panel: Panel, role: AdminRole, access: Access): string | null {
  if (role === "admin") return null;
  const hr = isHrMember(role, access);
  if (panel === "admin" && hr) return "This is an HR account. Sign in to the HR panel at /hr.";
  if (panel === "hr" && !hr) return "This account does not have HR access.";
  return null;
}

/**
 * Where to go after signing in: the page that asked for it (an /admin path on
 * this site, with its query), else the dashboard. Anything else is ignored, so
 * a crafted link can't send someone to another site.
 */
export function safeNext(next: unknown): string {
  if (typeof next !== "string" || next.length > 500) return "/admin";
  if (!/^\/admin(?:[/?#]|$)/.test(next) || next.startsWith("//") || /[\\\s]/.test(next)) return "/admin";
  if (/^\/admin\/(?:login|forgot-password)(?:[/?#]|$)/.test(next)) return "/admin";
  return next;
}

/**
 * Cookie that carries the email from Forgot password to the sign-in page for a
 * few minutes, so it is filled in after a reset (GrowthValley passes it in the
 * router state; a cookie keeps it out of the address bar and history).
 */
export const RESET_EMAIL_COOKIE = "uk_reset_email";

/**
 * One line about what an account can open (Settings → account card, as on
 * GrowthValley): "Full access", "HR panel: …" or the list of its sections.
 */
export function accessSummary(role: AdminRole, access: Access): string {
  if (role === "admin") return "Full access";
  const keys = effectiveAccess(access);
  const names = ACCESS_AREAS.filter((a) => keys.includes(a.key)).map((a) => a.label);
  if (isHrMember(role, access)) return `HR panel: Dashboard, ${names.join(", ")}`;
  return names.join(", ") || "No sections";
}
