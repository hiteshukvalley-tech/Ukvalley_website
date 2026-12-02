import { cookies } from "next/headers";
import { getSession } from "@/lib/admin-session";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { canUseArea } from "@/lib/admin-access";
import { API_URL, trustedRequestOrigin } from "@/lib/site-origin";
import { sameHash } from "@/lib/ai-interview/crypto";
import { completeConnection } from "@/lib/ai-interview/google-calendar";

export const dynamic = "force-dynamic";

const STATE_COOKIE = "uk_google_oauth_state";

/** Google sends the admin back here with a code; the state must match the cookie set by /connect. */
export async function GET(request: Request) {
  const origin = trustedRequestOrigin(request.headers) ?? API_URL;
  const url = new URL(request.url);
  const state = url.searchParams.get("state") ?? "";
  // Where to return: Round 2 booking settings when the connect started there (".booking" on the
  // state), else AI interview settings. Only these two fixed paths, so the state can't redirect elsewhere.
  const backTo = state.endsWith(".booking") ? "/admin/booking-settings" : "/admin/ai-interviews/settings";
  const back = (r: "connected" | "denied" | "expired" | "failed") => Response.redirect(`${origin}${backTo}?google=${r}`, 302);
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "ai-interviews")) return new Response("Forbidden", { status: 403 });
  await ensureIntegrationKeys();

  const jar = await cookies();
  const expected = jar.get(STATE_COOKIE)?.value ?? "";
  jar.delete({ name: STATE_COOKIE, path: "/admin/ai-interviews/settings/google" });
  const code = url.searchParams.get("code");
  // No cookie: the 10 minutes ran out (or another tab finished first).
  if (!expected) return back("expired");
  if (!sameHash(state, expected)) return back("failed");
  if (url.searchParams.get("error")) return back(url.searchParams.get("error") === "access_denied" ? "denied" : "failed");
  if (!code) return back("failed");
  try {
    await completeConnection(origin, code, session.email);
    return back("connected");
  } catch (e) {
    console.error("[ai-interview] Google connection failed:", e instanceof Error ? e.message : e);
    return back("failed");
  }
}
