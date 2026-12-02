// Which admin-panel sections a user may open. Admins have every section;
// other users (role "editor", shown as "Team member") only have the sections
// ticked for them in Admin → Users. Client-safe (no database code): the user
// form, the sidebar, proxy.ts and the server-side checks all read this file.

import type { AdminRole } from "./admin-auth";

export type AccessArea = {
  key: string;
  label: string;
  /** Sidebar group the area sits in, for the checklist in Admin → Users */
  group: "Overview" | "Website" | "Careers & leads";
  /** One line for the checklist */
  hint?: string;
  /** /admin paths that belong to this area (a path and everything under it) */
  paths: string[];
};

export const ACCESS_AREAS: AccessArea[] = [
  { key: "home", label: "Home page", group: "Overview", paths: ["/admin/home"] },
  { key: "menu", label: "Main menu", group: "Overview", paths: ["/admin/menu"] },
  { key: "site", label: "Header & footer", group: "Overview", paths: ["/admin/site"] },
  { key: "texts", label: "Pages & text", group: "Overview", hint: "Every page's text, buttons, images and SEO", paths: ["/admin/texts"] },

  { key: "services", label: "Services", group: "Website", paths: ["/admin/services"] },
  { key: "solutions", label: "Solutions", group: "Website", paths: ["/admin/solutions"] },
  { key: "case-studies", label: "Case studies", group: "Website", paths: ["/admin/case-studies"] },
  { key: "products", label: "Products", group: "Website", paths: ["/admin/products"] },
  { key: "industries", label: "Industries", group: "Website", paths: ["/admin/industries"] },
  { key: "tech-stack", label: "Tech stack", group: "Website", paths: ["/admin/tech-stack"] },
  { key: "testimonials", label: "Testimonials", group: "Website", paths: ["/admin/testimonials"] },
  { key: "team", label: "Team", group: "Website", paths: ["/admin/team"] },
  { key: "process", label: "Process", group: "Website", paths: ["/admin/process"] },
  { key: "engagement", label: "Engagement models", group: "Website", paths: ["/admin/engagement"] },
  { key: "locations", label: "Locations", group: "Website", paths: ["/admin/locations"] },
  { key: "faqs", label: "FAQs", group: "Website", paths: ["/admin/faqs"] },
  { key: "pages", label: "Social impact & page heroes", group: "Website", paths: ["/admin/pages"] },
  { key: "hire", label: "Hire roles", group: "Website", paths: ["/admin/hire"] },
  { key: "blog", label: "Insights (articles)", group: "Website", paths: ["/admin/blog"] },

  { key: "careers", label: "Job openings", group: "Careers & leads", paths: ["/admin/careers"] },
  { key: "applications", label: "Job applications", group: "Careers & leads", hint: "Applicants' details, résumés, interviews, Round 2 bookings and email logs", paths: ["/admin/applications", "/admin/todays-applications", "/admin/interviews", "/admin/email-logs", "/admin/bookings", "/admin/booking-settings", "/admin/search"] },
  { key: "ai-interviews", label: "AI interviews", group: "Careers & leads", hint: "AI interview recordings, transcripts, scores, decisions and settings", paths: ["/admin/ai-interviews", "/admin/api/ai-interviews"] },
  { key: "leads", label: "Leads", group: "Careers & leads", hint: "Enquiries from the contact forms", paths: ["/admin/leads"] },
  { key: "media", label: "Media library", group: "Careers & leads", paths: ["/admin/media"] },
];

/**
 * The HR team's sections: job openings, applications (with interviews and
 * email logs) and AI interviews. "HR team" in Admin → Users ticks these.
 */
export const HR_ACCESS: readonly string[] = ["careers", "applications", "ai-interviews"];

/**
 * An HR team member: a team member whose sections are only HR ones (job
 * openings, applications, AI interviews). They see the panel as the "HR
 * panel" (brand label, sign-in wording), like GrowthValley's /hr panel.
 */
export function isHrMember(role: AdminRole, access: Access): boolean {
  return role !== "admin" && Array.isArray(access) && access.length > 0 && access.every((k) => HR_ACCESS.includes(k));
}

/**
 * The HR panel (signed in at /hr): as on GrowthValley, it shows only the
 * Dashboard, the hiring sections and System (My profile, Settings), also to an
 * admin who signs in there. Every other admin page, Leads included, says "no access".
 */
const HR_PANEL_PATHS = ["/admin", "/admin/account", "/admin/profile", "/admin/media/upload", "/admin/no-access"];

/** Whether the HR panel shows this /admin path (the user's own access is checked separately). */
export function hrPanelAllows(pathname: string): boolean {
  const p = (pathname.split(/[?#]/)[0] || "/").toLowerCase().replace(/\/+$/, "") || "/";
  if (HR_PANEL_PATHS.some((base) => (base === "/admin" ? p === base : p === base || p.startsWith(`${base}/`)))) return true;
  const area = areaForPath(p);
  return !!area && HR_ACCESS.includes(area.key);
}

/**
 * Who may see and change the company's keys and settings in Settings: the Claude keys, the company
 * mailbox and other connected services, file storage, backups, the file clean-up and the recording
 * encryption keys. Admins only (QA, security): an HR login could otherwise read or replace them.
 * GrowthValley let HR staff do this too; HR still sets up their own mailbox and password.
 */
export function canManageKeys(role: AdminRole, _access?: Access): boolean {
  void _access;
  return role === "admin";
}

export const ACCESS_KEYS: readonly string[] = ACCESS_AREAS.map((a) => a.key);

/** Pages only admins can open (never grantable to a team member). */
export const ADMIN_ONLY_PATHS = ["/admin/settings", "/admin/users", "/admin/migration"];

/**
 * Pages every signed-in user can open. The upload route is used by the image
 * fields in every section, not only the Media library, so any team member may
 * upload (it still needs a valid session).
 */
const OPEN_PATHS = ["/admin", "/admin/account", "/admin/profile", "/admin/media/upload", "/admin/no-access"];

const under = (path: string, base: string) => path === base || path.startsWith(`${base}/`);

/** The area an /admin path belongs to, or null (dashboard, account, admin-only pages). */
export function areaForPath(pathname: string): AccessArea | null {
  const p = (pathname.split(/[?#]/)[0] || "/").toLowerCase().replace(/\/+$/, "") || "/";
  return ACCESS_AREAS.find((a) => a.paths.some((base) => under(p, base))) ?? null;
}

/**
 * Areas holding people's personal data (applicants, their résumés and emails,
 * contact-form leads). A team member only gets these when ticked explicitly.
 */
const SENSITIVE_AREAS: readonly string[] = ["applications", "leads", "ai-interviews"];

/**
 * A user's access as stored: `undefined` = every content area except the
 * sensitive ones (accounts made before per-section access).
 */
export type Access = readonly string[] | undefined;

/** Whether this user may use the given area. */
export function canUseArea(role: AdminRole, access: Access, area: string): boolean {
  if (role === "admin") return true;
  return access === undefined ? !SENSITIVE_AREAS.includes(area) : access.includes(area);
}

/**
 * Whether the top-bar search looks in this section (`area` from ACCESS_AREAS,
 * or "users", admins only). The HR panel searches the hiring sections only
 * (candidates, as on GrowthValley's HR panel), also for an admin.
 */
export function searchAreaAllowed(role: AdminRole, access: Access, area: string, hrPanel = false): boolean {
  if (hrPanel && !HR_ACCESS.includes(area)) return false;
  return area === "users" ? role === "admin" : canUseArea(role, access, area);
}

/** Whether this user may open the given /admin path. */
export function canOpenPath(role: AdminRole, access: Access, pathname: string): boolean {
  const p = (pathname.split(/[?#]/)[0] || "/").toLowerCase().replace(/\/+$/, "") || "/";
  if (ADMIN_ONLY_PATHS.some((base) => under(p, base))) return role === "admin";
  if (OPEN_PATHS.includes(p)) return true;
  const area = areaForPath(p);
  return area ? canUseArea(role, access, area.key) : role === "admin";
}

/**
 * The sections a team member can actually open, as a list: their stored list,
 * or for an account made before per-section access, every section except the
 * sensitive ones (the same rule as canUseArea). The user form starts from this,
 * so saving it unchanged never grants more than the person already had.
 */
export function effectiveAccess(access: Access): string[] {
  return access === undefined ? ACCESS_KEYS.filter((k) => !SENSITIVE_AREAS.includes(k)) : cleanAccess(access);
}

/** Keeps only known area keys, in the checklist's order, without duplicates. */
export function cleanAccess(keys: readonly string[]): string[] {
  const wanted = new Set(keys);
  return ACCESS_KEYS.filter((k) => wanted.has(k));
}
