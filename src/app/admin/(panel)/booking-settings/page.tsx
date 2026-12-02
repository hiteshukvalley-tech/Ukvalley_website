import { headers } from "next/headers";
import Link from "@/components/site/intent-link";
import { CalendarDays } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { canManageKeys, canUseArea } from "@/lib/admin-access";
import { hasDatabaseUrl } from "@/lib/db/client";
import { ensureIntegrationKeys } from "@/lib/integration-keys";
import { settingsView } from "@/lib/round2/service";
import { redirectUri } from "@/lib/ai-interview/google-calendar";
import { API_URL, trustedRequestOrigin } from "@/lib/site-origin";
import { btnSecondary } from "../bookings/ui";
import { BookingSettingsForm } from "./settings-form";

export const metadata = { title: "Round 2 booking settings" };
export const dynamic = "force-dynamic";

/**
 * Careers → Round 2 booking settings: everything about candidates choosing
 * their own interview time (src/lib/round2). Nothing here is fixed in the code.
 */
export default async function BookingSettingsPage() {
  const me = await requireAdmin("applications");
  const header = (
    <PageHeader
      title="Round 2 booking settings"
      crumbs={[{ label: "Round 2 interviews", href: "/admin/bookings" }, { label: "Booking settings" }]}
      description="Shortlisted candidates get a link and choose a free interview time themselves. No two candidates can book the same interviewer at the same time."
      action={
        <Link href="/admin/bookings" className={btnSecondary}>
          <CalendarDays className="h-4 w-4" /> Bookings
        </Link>
      }
    />
  );
  if (!hasDatabaseUrl()) {
    return (
      <>
        {header}
        <p role="alert" className="text-sm text-destructive">The database is not configured (MONGODB_URI).</p>
      </>
    );
  }
  await ensureIntegrationKeys();
  let view: Awaited<ReturnType<typeof settingsView>>;
  try {
    view = await settingsView();
  } catch (e) {
    return (
      <>
        {header}
        <p role="alert" className="text-sm text-destructive">Could not read the settings ({e instanceof Error ? e.message : "database error"}). Reload the page to try again.</p>
      </>
    );
  }
  return (
    <>
      {header}
      <BookingSettingsForm
        initial={view.settings}
        conflicts={view.conflicts}
        defaults={view.defaults}
        placeholders={view.placeholders}
        durations={view.durations}
        jobs={view.jobs}
        // The Google OAuth client (ID and secret) is a company key: admins only (QA #46).
        google={canManageKeys(me.role, me.access) ? view.google : { ...view.google, clientId: "" }}
        canEditGoogleClient={canManageKeys(me.role, me.access)}
        canConnectGoogle={canUseArea(me.role, me.access, "ai-interviews")}
        googleRedirectUri={redirectUri(trustedRequestOrigin(await headers()) ?? API_URL)}
        updatedAt={view.updatedAt ? view.updatedAt.toISOString() : null}
        updatedBy={view.updatedBy}
      />
    </>
  );
}
