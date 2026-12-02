import { clientIp } from "@/lib/client-ip";
import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { API_HOST, SITE_HOST } from "@/lib/site-origin";
import { READ_LIMIT, WRITE_LIMIT, limited } from "@/lib/round2/rate-limit";
import { Round2Error, bookSlot, bookingPage, cancelByCandidate } from "@/lib/round2/service";

// The candidate's booking page API: GET /interview/book/<token>/api/state,
// POST …/api/book { start } and POST …/api/cancel { reason }. No sign-in: the
// token in the address is the key (only its hash is stored).

export const dynamic = "force-dynamic";

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" } });
const fail = (message: string, status = 400) => json({ ok: false, message }, status);

/** Changes must come from the booking page itself (blocks cross-site form posts). */
function sameSite(h: Headers): boolean {
  if (process.env.NODE_ENV === "development") return true;
  const source = h.get("origin") || h.get("referer");
  if (!source) return false;
  try {
    const host = new URL(source).hostname.toLowerCase();
    const own = (h.get("x-forwarded-host") ?? h.get("host") ?? "").split(",")[0].trim().replace(/:\d+$/, "").toLowerCase();
    return host === own || host === SITE_HOST || host === API_HOST;
  } catch {
    return false;
  }
}

async function body(request: Request): Promise<Record<string, unknown>> {
  try {
    const text = await request.text();
    if (!text || text.length > 8 * 1024) return {};
    const v = JSON.parse(text);
    return v && typeof v === "object" && !Array.isArray(v) ? v : {};
  } catch {
    return {};
  }
}

async function run(fn: () => Promise<unknown>, message?: string) {
  try {
    return json({ ok: true, ...(message ? { message } : {}), data: await fn() });
  } catch (e) {
    if (e instanceof Round2Error) return fail(e.message, e.status);
    console.error("[round2] booking page api:", e);
    return fail("The booking service is unavailable right now. Please try again in a minute.", 503);
  }
}

export async function GET(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (action !== "state") return fail("Not found", 404);
  if (!hasDatabaseUrl()) return fail("The booking service is unavailable right now.", 503);
  if (limited(`read:${clientIp(request.headers)}`, READ_LIMIT)) return fail("Too many requests. Please wait a few minutes and try again.", 429);
  await ensureIntegrationKeys();
  return run(() => bookingPage(token));
}

export async function POST(request: Request, { params }: { params: Promise<{ token: string; action: string }> }) {
  const { token, action } = await params;
  if (action !== "book" && action !== "cancel") return fail("Not found", 404);
  if (!sameSite(request.headers)) return fail("Please open the booking page from its link.", 403);
  if (!hasDatabaseUrl()) return fail("The booking service is unavailable right now.", 503);
  if (limited(`write:${clientIp(request.headers)}`, WRITE_LIMIT)) return fail("Too many changes. Please wait a few minutes and try again.", 429);
  await ensureIntegrationKeys();
  const b = await body(request);
  if (action === "book") return run(() => bookSlot(token, b.start), "Your interview is booked.");
  return run(() => cancelByCandidate(token, b.reason), "Your booking is cancelled.");
}
