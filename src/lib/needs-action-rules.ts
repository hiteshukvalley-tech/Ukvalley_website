import { INTERVIEW_STATUSES } from "./applications-validation.ts";

// "Needs action" (as GrowthValley's services/applicationActivity.js): applicants
// waiting too long at a step. The dashboard card shows each rule with its count
// and the 5 oldest; "Open the list" opens the applicants table filtered to the
// rule (?needs=<key>). Pure (no database): the filters are plain Mongo queries,
// built for a given "now" so they can be unit-tested.

const DAY = 24 * 60 * 60 * 1000;
const HOUR = 60 * 60 * 1000;

/** The interview statuses that need a date (Interview Scheduled, Rescheduled, Next Round). */
const INTERVIEW_STEPS = ["interview-scheduled", "rescheduled", "next-round"];

export const NEEDS_ACTION_KEYS = ["new_waiting", "interview_done", "shortlisted_waiting", "selected_no_offer", "offer_no_reply", "on_hold_long"] as const;
export type NeedsActionKey = (typeof NEEDS_ACTION_KEYS)[number];
export const isNeedsActionKey = (v: unknown): v is NeedsActionKey => typeof v === "string" && (NEEDS_ACTION_KEYS as readonly string[]).includes(v);

export const NEEDS_ACTION_LABELS: Record<NeedsActionKey, string> = {
  new_waiting: "New applications not reviewed for 2+ days",
  interview_done: "Interview time passed, no result yet",
  shortlisted_waiting: "Shortlisted 3+ days, no interview set",
  selected_no_offer: "Selected 3+ days, no offer letter yet",
  offer_no_reply: "Offer sent 5+ days ago, no reply",
  on_hold_long: "On hold for 14+ days",
};

/** Short forms for one-line reminders ("14 shortlisted 3+ days"): the dashboard alert and the bell. */
export const NEEDS_ACTION_SHORT: Record<NeedsActionKey, string> = {
  new_waiting: "new, not reviewed 2+ days",
  interview_done: "interviewed, no result yet",
  shortlisted_waiting: "shortlisted 3+ days, no interview",
  selected_no_offer: "selected 3+ days, no offer",
  offer_no_reply: "offer sent 5+ days, no reply",
  on_hold_long: "on hold 14+ days",
};

export const NEEDS_ACTION_HINTS: Record<NeedsActionKey, string> = {
  new_waiting: "Open them and move each one on (Under review, Shortlisted or Rejected).",
  interview_done: "Set the outcome: Next round, Selected, Rejected or Not appeared.",
  shortlisted_waiting: "Schedule the interview or send the Round 2 booking link.",
  selected_no_offer: "Send the offer letter (status Offer Letter Issued).",
  offer_no_reply: "Follow up with the candidate: accepted or declined?",
  on_hold_long: "Decide: move them on or reject, so they are not left waiting.",
};

/** "YYYY-MM-DDTHH:MM" in India time, comparable as text with an interview's date and time. */
export function istKey(d: Date): string {
  return new Date(d.getTime() + 330 * 60 * 1000).toISOString().slice(0, 16);
}

/**
 * The applicant's current interview entry (the latest interview status email
 * with a date), as an aggregation expression; missing when there is none.
 */
export const lastInterviewExpr = {
  $arrayElemAt: [
    {
      $filter: {
        input: { $ifNull: ["$statusEmails", []] },
        as: "e",
        cond: {
          $and: [
            { $in: ["$$e.status", [...INTERVIEW_STATUSES]] },
            { $gt: [{ $strLenCP: { $trim: { input: { $ifNull: ["$$e.details.interviewDate", ""] } } } }, 0] },
          ],
        },
      },
    },
    -1,
  ],
};

/** Whether the applicant has an interview that is on (set and not cancelled since). */
export const liveInterviewExpr = {
  $let: {
    vars: { iv: lastInterviewExpr },
    in: {
      $and: [
        { $ne: [{ $type: "$$iv" }, "missing"] },
        {
          $not: [
            {
              $and: [
                { $ne: [{ $type: "$interviewCancelled.at" }, "missing"] },
                { $gte: ["$interviewCancelled.at", "$$iv.sentAt"] },
              ],
            },
          ],
        },
      ],
    },
  },
};

/** When the live interview starts, as "YYYY-MM-DDTHH:MM" (no time given: the end of that day). */
const interviewKeyExpr = {
  $let: {
    vars: { iv: lastInterviewExpr },
    in: {
      $concat: [
        { $trim: { input: { $ifNull: ["$$iv.details.interviewDate", ""] } } },
        "T",
        {
          $cond: [
            { $regexMatch: { input: { $ifNull: ["$$iv.details.interviewTime", ""] }, regex: "^\\d{2}:\\d{2}$" } },
            "$$iv.details.interviewTime",
            "23:59",
          ],
        },
      ],
    },
  },
};

/** In this status since before `ms` ago (older records without statusChangedAt: the last update, else when they applied). */
function changedBefore(now: number, ms: number) {
  const t = new Date(now - ms);
  return {
    $or: [
      { statusChangedAt: { $lt: t } },
      { statusChangedAt: { $exists: false }, updatedAt: { $lt: t } },
      { statusChangedAt: { $exists: false }, updatedAt: { $exists: false }, createdAt: { $lt: t } },
    ],
  };
}

/** The Mongo filter of one rule, for "now". */
export function needsActionFilter(key: NeedsActionKey, now = Date.now()): Record<string, unknown> {
  switch (key) {
    case "new_waiting":
      return { status: "new", createdAt: { $lt: new Date(now - 2 * DAY) } };
    case "interview_done":
      return {
        status: { $in: INTERVIEW_STEPS },
        $expr: { $and: [liveInterviewExpr, { $lt: [interviewKeyExpr, istKey(new Date(now - 2 * HOUR))] }] },
      };
    case "shortlisted_waiting":
      return { status: "shortlisted", $and: [{ $expr: { $not: [liveInterviewExpr] } }, changedBefore(now, 3 * DAY)] };
    case "selected_no_offer":
      return { status: "selected", ...changedBefore(now, 3 * DAY) };
    case "offer_no_reply":
      return { status: "offer-issued", ...changedBefore(now, 5 * DAY) };
    case "on_hold_long":
      return { status: "on-hold", ...changedBefore(now, 14 * DAY) };
  }
}

/** The list a rule opens (the applicants table, filtered). */
export const needsActionHref = (key: NeedsActionKey) => `/admin/applications/applicants?view=table&needs=${key}`;
