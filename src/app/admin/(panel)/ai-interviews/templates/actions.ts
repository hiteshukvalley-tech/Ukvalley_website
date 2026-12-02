"use server";

import { revalidatePath } from "next/cache";
import { requireAdmin } from "@/lib/admin-session";
import { hasDatabaseUrl } from "@/lib/db/client";
import { getAiSettings, readInterviewFields, type FieldErrors } from "@/lib/ai-interview/settings-store";
import { effectiveSettings } from "@/lib/ai-interview/types";
import { TEMPLATE_DESCRIPTION_MAX, TEMPLATE_NAME_MAX } from "@/lib/ai-interview/interview-templates";
import {
  applyTemplate, createTemplate, deleteTemplate, getTemplate, templateFromJob, updateTemplate, type ApplyResult,
} from "@/lib/ai-interview/interview-templates-store";

// Server actions for AI interviews → Interview templates. Each checks the
// "ai-interviews" section itself.

export type TemplateActionResult = { ok: true; message: string; id?: string } | { ok: false; message: string; errors?: FieldErrors };

const AREA = "ai-interviews";
const NO_DB = { ok: false as const, message: "The database is not configured (MONGODB_URI)." };
const msg = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const refresh = () => {
  revalidatePath("/admin/ai-interviews/templates");
  revalidatePath("/admin/ai-interviews/settings");
};

function readNames(f: FormData, e: FieldErrors) {
  const name = String(f.get("name") ?? "").trim().replace(/\s+/g, " ");
  const description = String(f.get("description") ?? "").trim();
  if (name.length < 2) e.name = "Give the template a name (at least 2 characters).";
  else if (name.length > TEMPLATE_NAME_MAX) e.name = `Use ${TEMPLATE_NAME_MAX} characters or fewer.`;
  if (description.length > TEMPLATE_DESCRIPTION_MAX) e.description = `Use ${TEMPLATE_DESCRIPTION_MAX} characters or fewer.`;
  return { name, description };
}

/** Create (no id) or save (id) a template from the editor. */
export async function saveTemplateAction(_: TemplateActionResult | null, f: FormData): Promise<TemplateActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const id = String(f.get("id") ?? "").trim();
  const e: FieldErrors = {};
  const { name, description } = readNames(f, e);
  const { settings } = await getAiSettings();
  const existing = id ? await getTemplate(id) : null;
  if (id && !existing) return { ok: false, message: "Template not found." };
  const config = readInterviewFields(f, effectiveSettings(settings, existing?.config ?? null), e);
  // A template is applied to jobs: its interview must fit the working day, or no time could be offered.
  if (settings.workdayEndHour - settings.workdayStartHour < config.durationMinutes / 60) {
    e.durationMinutes = `Longer than the working day (${settings.workdayStartHour}:00–${settings.workdayEndHour}:00 in Settings).`;
  }
  if (Object.keys(e).length) return { ok: false, message: "Please fix the highlighted fields.", errors: e };
  try {
    const t = id ? await updateTemplate(id, { name, description, config }, me.email) : await createTemplate({ name, description, config }, me.email);
    refresh();
    return { ok: true, message: id ? "Template saved." : "Template created.", id: t.id };
  } catch (err) {
    return { ok: false, message: msg(err), ...(/name/i.test(msg(err)) ? { errors: { name: msg(err) } } : {}) };
  }
}

export async function deleteTemplateAction(id: string): Promise<TemplateActionResult> {
  await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  try {
    await deleteTemplate(String(id));
    refresh();
    return { ok: true, message: "Template deleted. Jobs it was applied to keep their settings." };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function applyTemplateAction(id: string, slugs: string[]): Promise<{ ok: boolean; message: string; result?: ApplyResult }> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const list = (Array.isArray(slugs) ? slugs : []).map(String).filter((s) => /^[a-z0-9-]{1,80}$/.test(s));
  if (!list.length) return { ok: false, message: "Choose at least one job opening." };
  try {
    const result = await applyTemplate(String(id), list, me.email);
    refresh();
    const message = result.skipped
      ? `Applied to ${result.done} job${result.done === 1 ? "" : "s"}; ${result.skipped} skipped.`
      : `Applied to ${result.done} job${result.done === 1 ? "" : "s"}. New interviews for them use these settings.`;
    return { ok: result.done > 0, message, result };
  } catch (e) {
    return { ok: false, message: msg(e) };
  }
}

export async function templateFromJobAction(_: TemplateActionResult | null, f: FormData): Promise<TemplateActionResult> {
  const me = await requireAdmin(AREA);
  if (!hasDatabaseUrl()) return NO_DB;
  const e: FieldErrors = {};
  const { name, description } = readNames(f, e);
  const slug = String(f.get("careerSlug") ?? "");
  if (!/^[a-z0-9-]{1,80}$/.test(slug)) e.careerSlug = "Choose a job opening.";
  if (Object.keys(e).length) return { ok: false, message: "Please fix the highlighted fields.", errors: e };
  try {
    const t = await templateFromJob(slug, { name, description }, me.email);
    refresh();
    return { ok: true, message: `Template "${t.name}" saved from the job.`, id: t.id };
  } catch (err) {
    return { ok: false, message: msg(err) };
  }
}
