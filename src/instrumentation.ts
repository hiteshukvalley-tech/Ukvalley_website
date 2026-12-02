// Runs once when the server starts. Loads the admin's text overrides
// (Admin → All page text) so pages render them, and keeps them fresh: a
// second instance, or an edit made elsewhere, shows up within 30 seconds.
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { refreshTexts } = await import("@/lib/texts-store");
  await refreshTexts();
  const timer = setInterval(() => void refreshTexts(), 30_000);
  timer.unref?.();

  // API keys saved in Site settings → API keys (encrypted in the database):
  // loaded now and refreshed every 30 seconds.
  const { startIntegrationKeyRefresh } = await import("@/lib/integration-keys");
  await startIntegrationKeyRefresh();

  // BACKGROUND_JOBS=off: a server that only serves pages (a local production build measured or tested
  // against the shared database) must not send invitations or reminders, or change records.
  if (/^(off|0|false|no)$/i.test(process.env.BACKGROUND_JOBS?.trim() ?? "")) return;

  // AI interviews: the background worker that sends invitations and reminders,
  // syncs Google Calendar, evaluates finished interviews and deletes old
  // recordings. Importing lifecycle registers the job handlers.
  await import("@/lib/ai-interview/lifecycle");
  const { startJobWorker } = await import("@/lib/ai-interview/jobs");
  startJobWorker();

  // Daily interviews: reminder emails 1 day and 1 hour before each interview,
  // to the applicant and the interviewers (INTERVIEW_REMINDERS=off turns them off).
  const { startInterviewReminders } = await import("@/lib/interview-reminders");
  startInterviewReminders();

  // Round 2 self-booking: expired links, reminders to book, bookings catching up with HR changes (every 10 minutes).
  const { startBookingChecks } = await import("@/lib/round2/service");
  startBookingChecks();
}
