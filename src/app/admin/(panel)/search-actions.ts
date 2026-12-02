"use server";

import { currentPanel, requireAdmin } from "@/lib/admin-session";
import { searchRecords, type RecordResult } from "@/lib/panel-search";

/**
 * The top bar's search over applicants, leads, job openings, content lists
 * and users. Open to every signed-in user; each section is searched only when
 * that user may open it (checked again inside searchRecords).
 */
export async function searchRecordsAction(query: string): Promise<RecordResult> {
  const user = await requireAdmin();
  // The HR panel finds candidates only (applicants, email logs, job openings, AI interviews), as on GrowthValley.
  const hrPanel = (await currentPanel()) === "hr";
  try {
    return await searchRecords(user.role, user.access, String(query ?? ""), hrPanel);
  } catch {
    return { hits: [], more: 0, dbError: "Could not search the database." };
  }
}
