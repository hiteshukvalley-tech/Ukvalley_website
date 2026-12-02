import type { Metadata } from "next";
import { after } from "next/server";
import { notFound } from "next/navigation";
import { alertNoStartsLeft } from "@/lib/ai-interview/hr-tools";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";
import { deviceOk, interviewForToken, portalState } from "@/lib/ai-interview/portal";
import { audit, updateInterview } from "@/lib/ai-interview/store";
import { InterviewPortal } from "./portal";

// The candidate's interview page: /interview/<token>. No site header or
// footer (a quiet, distraction-free page), never indexed, never tracked
// (the token in the address is the candidate's credential).

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Your interview",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};


/** Statuses in which opening the link counts as "opened" (GrowthValley's open statuses). */
const OPENED_STATUSES = ["scheduled", "interrupted", "in_progress", "accommodation"];

export default async function InterviewPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  let i: Awaited<ReturnType<typeof interviewForToken>>;
  try {
    i = await interviewForToken(token);
  } catch {
    // The database is unreachable: not an invalid link, just try again shortly.
    return (
      <main id="main" className="flex min-h-screen items-center justify-center bg-background p-6">
        <div className="max-w-md text-center">
          {/* GrowthValley's wording when the session could not be loaded (server error). */}
          <h1 className="text-xl font-semibold">We could not load your interview</h1>
          <p className="mt-2 text-muted-foreground">Our server did not answer properly. Please try again in a moment; your progress is saved.</p>
          <a href="" className="mt-4 inline-flex h-11 items-center justify-center gap-2 rounded-xl bg-uk-blue px-5 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue-bright">Try again</a>
        </div>
      </main>
    );
  }

  // Opening the page while the interview is running means the earlier page is
  // gone (reload, crash, closed tab): treat it as an interruption, so the
  // candidate goes through the camera check again and continues where they stopped.
  if (i && i.status === "in_progress" && (await deviceOk(i))) {
    i = (await updateInterview(i.id, { $set: { status: "interrupted" } }, { status: "in_progress" })) ?? i;
    await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "interrupted", by: "candidate", detail: "page reopened" });
  }

  // The first time the candidate opens their link (GrowthValley's openedAt): set once, atomically.
  if (i && !i.linkOpenedAt && OPENED_STATUSES.includes(i.status)) {
    const opened = await updateInterview(i.id, { $set: { linkOpenedAt: new Date() } }, { linkOpenedAt: { $exists: false } }).catch(() => null);
    if (opened) {
      i = opened;
      await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "link_opened", by: "candidate", detail: "Candidate opened the link" });
    }
  }

  // A link that matches no interview: a real 404 (QA), with the same friendly message (not-found.tsx).
  if (!i) notFound();
  const state = await portalState(i);
  // Back after a long break with every start used: "Interview paused", and HR is told once (GrowthValley's outOfStarts).
  const paused = state.phase === "resume_limit" ? i : null;
  if (paused) after(() => alertNoStartsLeft(paused).catch(() => {}));
  return (
    // The portal renders its own <main id="main"> (header, main, footer, as on GrowthValley).
    <div className="min-h-screen bg-background">
      <InterviewPortal token={token} initial={state} logo={OFFICIAL_LOGO} />
    </div>
  );
}
