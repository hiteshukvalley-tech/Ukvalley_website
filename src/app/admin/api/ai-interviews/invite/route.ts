import { fail, hrApi, int, ok, readJson, refreshPanel, text } from "@/lib/ai-interview/http";
import { hrLimited } from "@/lib/ai-interview/hr-limits";
import { bulkInvite } from "@/lib/ai-interview/hr-tools";
import { DEFAULT_INVITE_STATUSES, inviteCandidates } from "@/lib/ai-interview/store";
import { aiConfigured } from "@/lib/ai-interview/ai";
import { getAiSettings, getJobOverride, settingsForJob } from "@/lib/ai-interview/settings-store";
import { revalidatePath } from "next/cache";

export const dynamic = "force-dynamic";

/**
 * GET /admin/api/ai-interviews/invite?position=…&status=new,reviewing (or "all"): the applications
 * for one position without an open AI interview (GrowthValley's invite-candidates), plus every
 * position and whether AI interviews can be sent for it.
 */
export function GET(request: Request) {
  return hrApi(request, async () => {
    const p = new URL(request.url).searchParams;
    const raw = text(p.get("status"), 400);
    const statuses = raw === "all" ? [] : raw ? raw.split(",").map((s) => s.trim()) : [...DEFAULT_INVITE_STATUSES];
    const position = text(p.get("position"), 150);
    const r = await inviteCandidates({ position, statuses });
    if (!position) return ok({ positions: r.positions, items: [], total: 0, ai: null });
    const [cfg, global, override] = await Promise.all([settingsForJob(r.careerSlug), getAiSettings(), getJobOverride(r.careerSlug)]);
    return ok({
      positions: r.positions,
      statuses: statuses.length ? statuses : ["all"],
      ai: { enabled: cfg.enabled, disabledForJob: global.settings.enabled && override?.enabled === false, aiReady: aiConfigured(), linkOpenDays: cfg.linkOpenDays },
      total: r.total,
      truncated: r.truncated,
      items: r.items,
    });
  });
}

/** POST /admin/api/ai-interviews/invite { applicationIds: string[] (≤100), days?: 1–30 }: send each an AI interview now. */
export function POST(request: Request) {
  return hrApi(request, async (me) => {
    const limited = await hrLimited("bulk", me.email);
    if (limited) return fail(limited, 429);
    const b = await readJson(request);
    const ids = Array.isArray(b.applicationIds) ? b.applicationIds.filter((x): x is string => typeof x === "string" && x.length > 0 && x.length <= 80) : [];
    if (!ids.length) return fail("applicationIds must list at least one application.", 422);
    if (ids.length > 100) return fail("At most 100 applications at a time.", 422);
    const days = b.days === undefined && b.windowDays === undefined ? undefined : int(String(b.days ?? b.windowDays), 0, 30);
    const r = await bulkInvite(ids, me.email, days || undefined);
    refreshPanel();
    revalidatePath("/admin/applications", "layout");
    return ok(r);
  });
}
