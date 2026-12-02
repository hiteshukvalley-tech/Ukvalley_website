import "server-only";
import { sharedLimited } from "@/lib/shared-limit";

// GrowthValley's rate limits on the HR side of AI interviews (aiInterviewRoutes.js), per HR user:
// sending (invitations, resend, deadline, cancel, retake: 200 an hour), bulk actions and bulk
// invitations (30 in 15 minutes), scoring requests (60 an hour) and exports (60 in 15 minutes).
// Same words as GrowthValley's messages. Counted in MongoDB (shared-limit.ts), so a restart does
// not reset them and every server instance counts the same; on a database error the action is
// allowed (fail open) and the error is logged.

export const HR_LIMITS = {
  send: { windowMs: 60 * 60_000, max: 200, message: "Too many invitations sent. Please wait a while." },
  bulk: { windowMs: 15 * 60_000, max: 30, message: "Too many bulk actions. Please wait a few minutes." },
  evaluate: { windowMs: 60 * 60_000, max: 60, message: "Too many scoring requests. Please wait a while." },
  export: { windowMs: 15 * 60_000, max: 60, message: "Too many exports. Please wait a few minutes." },
} as const;

export type HrLimit = keyof typeof HR_LIMITS;

/** The message to show when `who` has used up `kind` (this request counted), else null. */
export async function hrLimited(kind: HrLimit, who: string): Promise<string | null> {
  const l = HR_LIMITS[kind];
  return (await sharedLimited(`hr-${kind}`, who, l.windowMs, l.max)) ? l.message : null;
}
