import Link from "@/components/site/intent-link";
import { CalendarCheck, CircleCheck } from "lucide-react";
import { hasDatabaseUrl } from "@/lib/db/client";
import { bookingForApplication } from "@/lib/round2/service";
import { BookingCardActions } from "./booking-actions";
import { SendBookingLinkButton } from "./send-link-button";
import { fmt } from "./ui";

/**
 * On an application's page: its Round 2 self-booking (link sent / booked time
 * / meeting link) and the actions. Mount on /admin/applications/[id] for users
 * with the "applications" section, as GrowthValley's BookingCard
 * (id="round2-booking", so other pages can link to #round2-booking).
 */
export async function Round2BookingCard({ applicationId }: { applicationId: string }) {
  if (!hasDatabaseUrl()) return null;
  let data: Awaited<ReturnType<typeof bookingForApplication>>;
  try {
    data = await bookingForApplication(applicationId);
  } catch (e) {
    return (
      <section id="round2-booking" className="scroll-mt-20 rounded-2xl border border-uk-line bg-uk-card p-6">
        <p role="alert" className="text-sm text-destructive">Round 2 booking could not be loaded: {e instanceof Error ? e.message : "database error"}. Reload the page to try again.</p>
      </section>
    );
  }
  const b = data.booking;
  return (
    <section id="round2-booking" aria-labelledby="booking-title" className="scroll-mt-20 rounded-2xl border border-uk-line bg-uk-card p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="booking-title" className="flex items-center gap-2 font-heading text-lg font-semibold text-uk-heading">
            <CalendarCheck className="h-5 w-5 text-uk-blue" /> Round 2 booking
          </h2>
          <p className="mt-1 text-sm text-uk-muted">The candidate chooses a free interview time with a private link.</p>
        </div>
        <Link href="/admin/bookings" className="text-sm font-semibold text-uk-blue hover:underline">All bookings</Link>
      </div>
      <div className="mt-4 space-y-1 text-sm text-uk-body">
        {!data.enabled && !b && (
          <p>
            Round 2 booking is off. <Link href="/admin/booking-settings" className="font-semibold text-uk-blue underline">Turn it on in the settings</Link>.
          </p>
        )}
        {data.enabled && !data.hasInterviewer && !b && (
          <p className="text-amber-700 dark:text-amber-300">
            No interviewer takes interviews for this job. <Link href="/admin/booking-settings" className="font-semibold underline">Add one in the settings</Link>.
          </p>
        )}
        {b?.status === "booked" && (
          <>
            <p className="font-semibold text-emerald-700 dark:text-emerald-300">
              <CircleCheck className="mr-1 inline h-4 w-4" /> Booked: {fmt(b.start)}
            </p>
            <p>Interviewer: {b.interviewerName} ({b.interviewerEmail})</p>
            {b.meetLink ? (
              <p>
                Meeting: <a href={b.meetLink} target="_blank" rel="noreferrer" className="break-all text-uk-blue underline">{b.meetLink}</a>
              </p>
            ) : (
              <p className="text-amber-700 dark:text-amber-300">No meeting link yet{b.meetError ? `: ${b.meetError}` : "."}</p>
            )}
            {b.changes > 0 && <p className="text-xs text-uk-muted">The candidate moved it {b.changes} time{b.changes === 1 ? "" : "s"}.</p>}
            {!b.open && <p className="text-xs text-uk-muted">The interview time has passed.</p>}
          </>
        )}
        {b?.status === "invited" && (
          <p>
            Link sent {b.invitedAt ? fmt(b.invitedAt) : ""}
            {b.auto ? " (automatically)" : b.invitedBy ? ` by ${b.invitedBy}` : ""}, not booked yet. Valid until {fmt(b.expiresAt)}.
            {b.emailResult === "failed" && <span className="text-destructive"> The email could not be sent.</span>}
          </p>
        )}
        {b?.status === "expired" && <p className="text-amber-700 dark:text-amber-300">The link expired without a booking.</p>}
        {b?.status === "cancelled" && (
          <p className="text-uk-muted">
            Cancelled {b.cancelledAt ? fmt(b.cancelledAt) : ""}
            {b.cancelReason ? `: ${b.cancelReason}` : ""}.
          </p>
        )}
        {b?.syncError && <p className="text-destructive">{b.syncError}</p>}
      </div>
      {data.enabled && data.hasInterviewer && (
        <div className="mt-4 flex flex-wrap gap-2">
          {/* A booked time that has passed is closed: a new link can be sent for a later round. */}
          {b?.status === "booked" && !b.open ? (
            <SendBookingLinkButton applicationId={applicationId} />
          ) : (
            <BookingCardActions id={b?.id ?? ""} applicationId={applicationId} status={b?.status ?? ""} />
          )}
        </div>
      )}
    </section>
  );
}
