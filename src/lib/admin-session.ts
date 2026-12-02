import { cache } from "react";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import {
  ENV_USER_ID,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  createSessionToken,
  verifySessionToken,
  type AdminRole,
  type SessionUser,
} from "./admin-auth";
import { hasDatabaseUrl } from "./db/client";
import { canUseArea, hrPanelAllows } from "./admin-access";
import { PANEL_COOKIE } from "./panel-access";
import { getOwner } from "./owner-password";
import { getUserDoc } from "./users-store";
import { ADMIN_PATH_HEADER, loginUrlFor } from "./login-return";

/**
 * The signed-in admin, or null. The cookie proves who signed in; database
 * users are re-checked here on every call, so a disabled account, a password
 * reset, or a changed role takes effect immediately — not when the cookie
 * expires. (proxy.ts only checks the signature; it has no database access.)
 */
// cache(): the panel layout and the page both ask for the session on every
// request; this makes that one database lookup instead of two.
export const getSession = cache(async function getSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const session = await verifySessionToken(token);
  if (!session) return null;

  if (session.id === ENV_USER_ID) {
    // The owner is valid only while it is still the account in the env vars
    // and the password (env or reset) has not changed since the cookie was issued.
    const owner = await getOwner();
    return owner && owner.email === session.email && owner.sv === session.sv ? owner : null;
  }

  if (!hasDatabaseUrl()) return null;
  try {
    const user = await getUserDoc(session.id);
    if (!user || !user.active || user.sessionVersion !== session.sv) return null;
    // Role and section access come from the database, not the cookie.
    return {
      id: user._id, email: user.email, role: user.role, sv: user.sessionVersion,
      ...(user.role !== "admin" && user.access ? { access: user.access } : {}),
      ...(user.title ? { title: user.title } : {}),
    };
  } catch {
    return null;
  }
});

/**
 * Any signed-in admin or team member. Redirects to the login page otherwise.
 * With `area` (a key from admin-access.ts), the user must also have that
 * section — every server action passes its section, so a team member can't
 * save to a section they weren't given, even by calling the action directly.
 */
export async function requireAdmin(area?: string): Promise<SessionUser> {
  const session = await getSession();
  // A session the server no longer accepts (password changed, account disabled): back to this
  // page after signing in again, as on GrowthValley (proxy.ts passes the page's address).
  if (!session) redirect(loginUrlFor(await currentPanel(), (await headers()).get(ADMIN_PATH_HEADER) ?? ""));
  if (area && !canUseArea(session.role, session.access, area)) redirect("/admin/no-access");
  return session;
}

/** The panel this browser signed in to: "hr" after /hr (see PANEL_COOKIE). */
export async function currentPanel(): Promise<"hr" | "admin"> {
  return (await cookies()).get(PANEL_COOKIE)?.value === "hr" ? "hr" : "admin";
}

/** Whether this page is shown in the current panel (the HR panel shows only the hiring sections). */
export async function panelShows(pathname: string): Promise<boolean> {
  return (await currentPanel()) !== "hr" || hrPanelAllows(pathname);
}

/** Requires the given role; editors who try admin-only pages are sent home. */
export async function requireRole(role: AdminRole): Promise<SessionUser> {
  const session = await requireAdmin();
  if (role === "admin" && session.role !== "admin") redirect("/admin/no-access");
  return session;
}

/** Writes the session cookie for a user (used by login and password change). */
export async function setSessionCookie(user: SessionUser) {
  (await cookies()).set(SESSION_COOKIE, await createSessionToken(user), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_MS / 1000,
  });
}
