import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";
import { clientIp } from "@/lib/client-ip";
import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { READ_LIMIT, limited } from "@/lib/round2/rate-limit";
import { Round2Error, bookingPage, type BookingPageView } from "@/lib/round2/service";
import { BookingPortal } from "./booking-portal";

// The candidate's Round 2 booking page: /interview/book/<token> (the same
// address shape as GrowthValley). Pick a free interview time, see the booking
// with its meeting link, change or cancel it until the limit set by HR. No
// site header or footer, never indexed, no referrer (the token is the key).

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Interview booking",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default async function BookingPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let initial: BookingPageView | null = null;
  let error = "";
  // As GrowthValley: a link that is wrong or gone (400/403/404/410) stays wrong, so no "Try again".
  let canRetry = true;
  let unknown = false;
  if (!hasDatabaseUrl()) error = "The booking service is unavailable right now. Please try again in a minute.";
  else if (limited(`read:${clientIp(await headers())}`, READ_LIMIT)) error = "Too many requests. Please wait a few minutes and try again.";
  else {
    try {
      await ensureIntegrationKeys();
      initial = await bookingPage(token);
    } catch (e) {
      error = e instanceof Round2Error ? e.message : "The booking service is unavailable right now. Please refresh this page in a minute. Your link is still valid.";
      if (e instanceof Round2Error && [400, 403, 404, 410].includes(e.status)) canRetry = false;
      if (e instanceof Round2Error && e.status === 404) unknown = true;
    }
  }
  // A link that matches no booking: a real 404 (QA), with a friendly page (not-found.tsx).
  if (unknown) notFound();
  return (
    <main id="main" className="min-h-screen bg-background">
      <BookingPortal token={token} initial={initial} initialError={error} initialCanRetry={canRetry} logo={OFFICIAL_LOGO} />
    </main>
  );
}
