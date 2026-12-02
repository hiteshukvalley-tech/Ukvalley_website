import "server-only";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { applicationStatusLabel, isInterviewStatus, type ApplicationStatus } from "@/lib/applications-validation";
import type { StatusEmailRecord } from "@/lib/applications-store";
import { NEEDS_ACTION_HINTS, NEEDS_ACTION_KEYS, NEEDS_ACTION_LABELS, needsActionFilter, type NeedsActionKey } from "@/lib/needs-action-rules";

// The "Needs action" card (as GrowthValley's needsAction()): each rule with its
// count and the 5 oldest applicants. The rules live in needs-action-rules.ts.

export type NeedsActionItem = {
  id: string;
  name: string;
  position: string;
  status: ApplicationStatus;
  statusLabel: string;
  /** since when they wait (the interview's day for "interview_done"), YYYY-MM-DD or a Date */
  since: Date | string | null;
};
export type NeedsActionRule = { key: NeedsActionKey; label: string; hint: string; count: number; items: NeedsActionItem[] };
export type NeedsActionData = { rules: NeedsActionRule[]; total: number; dbError?: string };

/** Items shown per rule on the card. */
export const NEEDS_ACTION_ITEMS = 5;

type Doc = {
  _id: string; name: string; position: string; status: ApplicationStatus; createdAt: Date; updatedAt?: Date; statusChangedAt?: Date;
  statusEmails?: StatusEmailRecord[];
};

const lastInterviewDay = (d: Doc) =>
  [...(d.statusEmails ?? [])].reverse().find((e) => isInterviewStatus(e.status) && e.details?.interviewDate?.trim())?.details?.interviewDate ?? null;

/**
 * Only the count of each rule (no applicant lists): the cheap read behind the
 * notification bell's daily "waiting too long" reminder. Throws on a database error.
 */
export async function needsActionCounts(now = Date.now()): Promise<{ key: NeedsActionKey; count: number }[]> {
  if (!hasDatabaseUrl()) return [];
  const col = getDb().collection<Doc>("applications");
  return Promise.all(NEEDS_ACTION_KEYS.map(async (key) => ({ key, count: await col.countDocuments(needsActionFilter(key, now)) })));
}

export async function needsAction(now = Date.now()): Promise<NeedsActionData> {
  const empty = NEEDS_ACTION_KEYS.map((key) => ({ key, label: NEEDS_ACTION_LABELS[key], hint: NEEDS_ACTION_HINTS[key], count: 0, items: [] }));
  if (!hasDatabaseUrl()) return { rules: empty, total: 0, dbError: "MONGODB_URI is not set." };
  const col = getDb().collection<Doc>("applications");
  try {
    const rules = await Promise.all(
      NEEDS_ACTION_KEYS.map(async (key): Promise<NeedsActionRule> => {
        const filter = needsActionFilter(key, now);
        const sort: Record<string, 1> = key === "new_waiting" || key === "interview_done" ? { createdAt: 1 } : { statusChangedAt: 1, updatedAt: 1, createdAt: 1 };
        const [count, docs] = await Promise.all([
          col.countDocuments(filter),
          col
            .find(filter, { projection: { name: 1, position: 1, status: 1, createdAt: 1, updatedAt: 1, statusChangedAt: 1, ...(key === "interview_done" ? { statusEmails: 1 } : {}) } })
            .sort(sort)
            .limit(NEEDS_ACTION_ITEMS)
            .toArray(),
        ]);
        return {
          key,
          label: NEEDS_ACTION_LABELS[key],
          hint: NEEDS_ACTION_HINTS[key],
          count,
          items: docs.map((d) => ({
            id: d._id,
            name: d.name,
            position: d.position,
            status: d.status,
            statusLabel: applicationStatusLabel[d.status] ?? d.status,
            since: key === "interview_done" ? lastInterviewDay(d) : (d.statusChangedAt ?? (d.status === "new" ? d.createdAt : (d.updatedAt ?? d.createdAt)) ?? null),
          })),
        };
      })
    );
    return { rules, total: rules.reduce((n, r) => n + r.count, 0) };
  } catch (e) {
    return { rules: empty, total: 0, dbError: e instanceof Error ? e.message : "Could not read applications." };
  }
}
