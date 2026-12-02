import "server-only";
import { hasDatabaseUrl } from "@/lib/db/client";
import { col } from "./store";
import { feedOf, type FeedRow } from "./dashboard-feed-view";

export { HISTOGRAM_BUCKETS, type ActivityEvent } from "./dashboard-feed-view";

// Reads the AI dashboard's score histogram and "Recent activity" (for one role
// or all) over the newest 20,000 interviews; the counting is in dashboard-feed-view.ts.

const LIMIT = 20_000;

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export async function dashboardFeed(position = ""): Promise<ReturnType<typeof feedOf> & { dbError?: string }> {
  const empty = feedOf([]);
  if (!hasDatabaseUrl()) return empty;
  try {
    const rows = (await col()
      .find(
        { status: { $ne: "unscheduled" }, ...(position.trim() ? { position: { $regex: `^${escapeRegex(position.trim().slice(0, 150))}$`, $options: "i" } } : {}) },
        { projection: { applicationId: 1, attempt: 1, position: 1, status: 1, "candidate.name": 1, createdAt: 1, startedAt: 1, completedAt: 1, "evaluation.state": 1, "evaluation.result.overall": 1, "hr.current": 1, "hr.decisions": 1 } }
      )
      .sort({ createdAt: -1 })
      .limit(LIMIT)
      .toArray()) as unknown as FeedRow[];
    return feedOf(rows);
  } catch (e) {
    return { ...empty, dbError: e instanceof Error ? e.message : "Could not read interviews." };
  }
}
