import "server-only";
import { randomUUID } from "node:crypto";
import { getDb, hasDatabaseUrl } from "@/lib/db/client";
import { listCareersForAdmin } from "@/lib/careers-store";
import {
  BUILT_IN_TEMPLATES, TEMPLATES_MAX, TEMPLATE_FIELDS, mergeTemplateIntoOverride, templateOverride, templateProblems,
  type InterviewTemplate, type TemplateConfig,
} from "./interview-templates";
import { getAiSettings, getJobOverride, saveJobOverride, settingsForJob } from "./settings-store";

// Interview templates (collection "aiInterviewTemplates"). Server-only.
// Built-in presets are created when missing and can't be changed or deleted
// ("Save a copy under a new name instead"). Applying a template writes its
// settings into each chosen job's override (settings-store.ts).

type Doc = Omit<InterviewTemplate, "id"> & { _id: string; nameKey: string };

const col = () => getDb().collection<Doc>("aiInterviewTemplates");
const toTemplate = (d: Doc): InterviewTemplate => {
  const { _id, ...rest } = d;
  delete (rest as Partial<Doc>).nameKey;
  return { ...rest, id: _id } as InterviewTemplate;
};
const keyOf = (name: string) => name.trim().toLowerCase().replace(/\s+/g, " ");
const NAME_TAKEN = "A template with this name already exists. Choose another name.";
const BUILT_IN = "Built-in templates cannot be changed or deleted. Save a copy under a new name instead.";

let ready: Promise<void> | null = null;
/** Indexes and the built-in presets (once per process). Never throws for a preset whose name HR already uses. */
function ensureTemplates(): Promise<void> {
  ready ??= (async () => {
    await col().createIndex({ nameKey: 1 }, { unique: true });
    const now = new Date();
    for (const t of BUILT_IN_TEMPLATES) {
      await col()
        .updateOne(
          { _id: `builtin:${t.builtInKey}` },
          { $setOnInsert: { name: t.name, nameKey: keyOf(t.name), description: t.description, config: t.config, builtIn: true, builtInKey: t.builtInKey, createdBy: "System", updatedBy: "System", createdAt: now, updatedAt: now } },
          { upsert: true }
        )
        .catch((e) => {
          // HR's own template has the preset's name: the preset is left out.
          if ((e as { code?: number })?.code !== 11000) throw e;
        });
    }
  })().catch((e) => {
    ready = null;
    throw e;
  });
  return ready;
}

export async function listTemplates(): Promise<{ items: InterviewTemplate[]; dbError?: string }> {
  if (!hasDatabaseUrl()) return { items: [], dbError: "The database is not configured (MONGODB_URI)." };
  try {
    await ensureTemplates();
    const rows = await col().find({}).sort({ builtIn: -1, nameKey: 1 }).limit(TEMPLATES_MAX + 10).toArray();
    return { items: rows.map(toTemplate) };
  } catch (e) {
    return { items: [], dbError: `Templates could not be loaded: ${e instanceof Error ? e.message : String(e)}` };
  }
}

export async function getTemplate(id: string): Promise<InterviewTemplate | null> {
  if (!hasDatabaseUrl() || typeof id !== "string" || id.length > 80) return null;
  await ensureTemplates();
  const doc = await col().findOne({ _id: id });
  return doc ? toTemplate(doc) : null;
}

async function findOrThrow(id: string): Promise<InterviewTemplate> {
  const t = await getTemplate(id);
  if (!t) throw new Error("Template not found.");
  return t;
}

function checkConfig(config: TemplateConfig) {
  const problems = templateProblems(config);
  if (problems.length) throw new Error(problems.join(" "));
}

export async function createTemplate(input: { name: string; description: string; config: TemplateConfig }, by: string): Promise<InterviewTemplate> {
  await ensureTemplates();
  const config = templateOverride(input.config);
  checkConfig(config);
  if ((await col().countDocuments({ builtIn: { $ne: true } })) >= TEMPLATES_MAX) throw new Error(`Up to ${TEMPLATES_MAX} templates. Delete one you no longer use first.`);
  const now = new Date();
  const doc: Doc = {
    _id: randomUUID(), name: input.name.trim(), nameKey: keyOf(input.name), description: input.description.trim(), config,
    builtIn: false, builtInKey: null, createdBy: by, updatedBy: by, createdAt: now, updatedAt: now,
  };
  try {
    await col().insertOne(doc);
  } catch (e) {
    if ((e as { code?: number })?.code === 11000) throw new Error(NAME_TAKEN);
    throw e;
  }
  return toTemplate(doc);
}

export async function updateTemplate(id: string, input: { name: string; description: string; config: TemplateConfig }, by: string): Promise<InterviewTemplate> {
  const t = await findOrThrow(id);
  if (t.builtIn) throw new Error(BUILT_IN);
  const config = templateOverride(input.config);
  checkConfig(config);
  try {
    const doc = await col().findOneAndUpdate(
      { _id: id, builtIn: { $ne: true } },
      { $set: { name: input.name.trim(), nameKey: keyOf(input.name), description: input.description.trim(), config, updatedBy: by, updatedAt: new Date() } },
      { returnDocument: "after" }
    );
    if (!doc) throw new Error("Template not found.");
    return toTemplate(doc);
  } catch (e) {
    if ((e as { code?: number })?.code === 11000) throw new Error(NAME_TAKEN);
    throw e;
  }
}

export async function deleteTemplate(id: string): Promise<void> {
  const t = await findOrThrow(id);
  if (t.builtIn) throw new Error(BUILT_IN);
  await col().deleteOne({ _id: id, builtIn: { $ne: true } });
}

export type ApplyResult = { template: { id: string; name: string }; results: { slug: string; title: string; ok: boolean; message: string }[]; done: number; skipped: number };

/**
 * Writes the template's settings into each job's override, one by one. A job
 * whose interview would no longer fit the working day (Settings), or that no
 * longer exists, is reported and skipped.
 */
export async function applyTemplate(id: string, slugs: readonly string[], by: string): Promise<ApplyResult> {
  const t = await findOrThrow(id);
  const data = templateOverride(t.config);
  const [{ settings }, careers] = await Promise.all([getAiSettings(), listCareersForAdmin()]);
  const titles = new Map(careers.items.map((c) => [c.slug, c.role]));
  const results: ApplyResult["results"] = [];
  for (const slug of [...new Set(slugs)].slice(0, 200)) {
    const title = titles.get(slug) ?? "";
    try {
      if (!titles.has(slug)) throw new Error("Job not found (it may have been deleted).");
      const len = data.durationMinutes ?? (await settingsForJob(slug)).durationMinutes;
      if (settings.workdayEndHour - settings.workdayStartHour < len / 60) {
        throw new Error(`The interview (${len} min) is longer than the working day in Settings.`);
      }
      await saveJobOverride(slug, mergeTemplateIntoOverride(await getJobOverride(slug), data), by);
      results.push({ slug, title, ok: true, message: `Settings of "${t.name}" applied` });
    } catch (e) {
      results.push({ slug, title, ok: false, message: e instanceof Error ? e.message : "Something went wrong. Please try again." });
    }
  }
  return { template: { id: t.id, name: t.name }, results, done: results.filter((r) => r.ok).length, skipped: results.filter((r) => !r.ok).length };
}

/** A new template from a job's settings as they apply to it now (the general settings + its override). */
export async function templateFromJob(slug: string, input: { name: string; description?: string }, by: string): Promise<InterviewTemplate> {
  const careers = await listCareersForAdmin();
  const job = careers.items.find((c) => c.slug === slug);
  if (!job) throw new Error("Job not found.");
  const s = await settingsForJob(slug);
  const config = Object.fromEntries(TEMPLATE_FIELDS.map((k) => [k, s[k]])) as TemplateConfig;
  return createTemplate({ name: input.name, description: input.description?.trim() || `Saved from the job "${job.role}".`, config }, by);
}
