import "server-only";
import { changeDeadline } from "./hr-tools";
import { adminInterviewUrl, tellHr } from "./notify";
import { OPEN_FOR_EXTEND, selfExtendInfo, selfExtendRefusal } from "./rules";
import { audit, getInterview, updateInterview, type InterviewRecord } from "./store";
import { formatInZone } from "./types";

// "I need more time" on the candidate's interview page (GrowthValley's extendSelf): the
// candidate moves the deadline once by the interview's `selfExtendDays` (Settings → "Extra days
// a candidate may add"), while it is open (also while it is running) and before the deadline,
// whatever the deadline type (days to complete or a booked slot). Like HR's "Change the deadline": the reminders
// before the close move with it and the candidate gets the new deadline by email; HR is told.

export class SelfExtendError extends Error {}

/** Extends the deadline. Throws SelfExtendError with the candidate-facing reason when it can't. */
export async function extendSelf(i: InterviewRecord): Promise<InterviewRecord> {
  const info = selfExtendInfo(i);
  if (!info.canExtend || !info.newDeadline || !i.schedule) throw new SelfExtendError(selfExtendRefusal(i));
  const before = i.schedule.closesAt;
  const at = new Date(info.newDeadline);
  // Claimed first (atomic): two clicks at once extend only once.
  const claimed = await updateInterview(
    i.id,
    { $set: { selfExtendedAt: new Date() } },
    { selfExtendedAt: { $exists: false }, "schedule.closesAt": before, status: { $in: OPEN_FOR_EXTEND } }
  );
  if (!claimed) {
    const now = await getInterview(i.id);
    throw new SelfExtendError(now ? selfExtendRefusal(now) : "This interview no longer exists.");
  }
  let updated: InterviewRecord;
  try {
    updated = await changeDeadline(i.id, at, "candidate", { notify: true });
  } catch (e) {
    await updateInterview(i.id, { $unset: { selfExtendedAt: "" } }).catch(() => null);
    throw new SelfExtendError(e instanceof Error ? e.message : "Extending the deadline is not available right now.");
  }
  const tz = i.config.timeZone || "Asia/Kolkata";
  const change = `${formatInZone(before, tz)} → ${formatInZone(at, tz)}`;
  await audit({ interviewId: i.id, applicationId: i.applicationId, candidateName: i.candidate.name, action: "self_extended", by: "candidate", detail: `Extended by the candidate (${info.days} day(s)): ${change}` });
  await tellHr(i, `AI interview: ${i.candidate.name} extended the deadline (${i.position})`, [
    `${i.candidate.name} (${i.candidate.email}) used the one-time extension for the AI interview for ${i.position}.`,
    `Deadline: ${change}, ${info.days} day(s) more.`,
    "",
    `Interview: ${adminInterviewUrl(i.id)}`,
  ]).catch(() => "failed");
  return updated;
}
