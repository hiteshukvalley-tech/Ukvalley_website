import { requireAdmin } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { needsAction, type NeedsActionData } from "@/lib/needs-action";
import { NeedsActionView } from "./needs-action-view";

/**
 * Dashboard card "Needs action" (as GrowthValley's HiringOverview NeedsAction):
 * applicants waiting too long at a step, each rule with its count, the 5
 * oldest and "Open the list". Shows nothing for users without Applications.
 * Mount it on the dashboard: <NeedsAction /> (or <NeedsAction data={…} /> when already read).
 */
export async function NeedsAction({ data: given }: { data?: NeedsActionData | null } = {}) {
  const me = await requireAdmin();
  if (!canUseArea(me.role, me.access, "applications")) return null;
  // The dashboard reads it once for its reminder line and passes it in.
  const data = given ?? (await needsAction());
  return <NeedsActionView data={data} />;
}
