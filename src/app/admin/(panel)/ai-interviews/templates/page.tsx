import Link from "@/components/site/intent-link";
import { FolderOpen, Lock, Pencil, Plus } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { listCareersForAdmin } from "@/lib/careers-store";
import { getAiSettings, listJobOverrides } from "@/lib/ai-interview/settings-store";
import { listTemplates } from "@/lib/ai-interview/interview-templates-store";
import { templateSummary } from "@/lib/ai-interview/interview-templates";
import { effectiveSettings } from "@/lib/ai-interview/types";
import { DbError, Panel, fmt } from "../ui";
import { ApplyTemplate, DeleteTemplate, FromJobForm, TemplateEditor, TemplateSettings } from "./template-parts";

export const metadata = { title: "Interview templates" };
export const dynamic = "force-dynamic";

/**
 * AI interviews → Interview templates (GrowthValley's AiTemplates): named sets
 * of interview settings HR applies to one or many job openings at once.
 */
export default async function TemplatesPage({ searchParams }: { searchParams: Promise<{ edit?: string; copy?: string; new?: string }> }) {
  await requireAdmin("ai-interviews");
  const sp = await searchParams;
  const [{ items, dbError }, careers, { settings }, overrides] = await Promise.all([listTemplates(), listCareersForAdmin(), getAiSettings(), listJobOverrides()]);
  const jobs = careers.items.map((c) => ({ slug: c.slug, role: c.role, published: c.published, closed: !!c.closed, own: overrides.some((o) => o.careerSlug === c.slug) }));
  const editing = sp.edit ? items.find((t) => t.id === sp.edit && !t.builtIn) : undefined;
  const copying = sp.copy ? items.find((t) => t.id === sp.copy) : undefined;
  const creating = sp.new === "1" || !!copying;

  const card = (t: (typeof items)[number]) => (
    <li key={t.id} className="rounded-2xl border border-uk-line bg-uk-card p-5" data-testid="template-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <h3 className="flex flex-wrap items-center gap-2 font-heading text-base font-semibold text-uk-heading">
            {t.name}
            {t.builtIn && <span className="inline-flex items-center gap-1 rounded-full bg-uk-blue/10 px-2 py-0.5 text-[11px] font-semibold text-uk-blue"><Lock className="h-3 w-3" /> Built-in</span>}
          </h3>
          {t.description && <p className="mt-1 text-sm text-uk-body">{t.description}</p>}
          {!t.builtIn && <p className="mt-1 text-xs text-uk-muted">Updated {fmt(t.updatedAt)}{t.updatedBy ? ` by ${t.updatedBy}` : ""}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <ApplyTemplate id={t.id} name={t.name} jobs={jobs} summary={templateSummary(t.config)} />
          <TemplateSettings summary={templateSummary(t.config)} />
          {!t.builtIn && <Link href={`?edit=${t.id}`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2"><Pencil className="h-3.5 w-3.5" /> Edit</Link>}
          <Link href={`?copy=${t.id}`} className="inline-flex h-8 items-center rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2">Save a copy</Link>
          {!t.builtIn && <DeleteTemplate id={t.id} name={t.name} />}
        </div>
      </div>
    </li>
  );
  const builtIn = items.filter((t) => t.builtIn);
  const own = items.filter((t) => !t.builtIn);

  return (
    <>
      <PageHeader
        title="Interview templates"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews" }, { label: "Templates" }]}
        description="Ready-made AI interview setups to apply to one or many jobs. Save a job's setup as a template with “Save a job's settings as a template” on this page; adjust one job in AI interview settings → Settings per job."
        action={
          !creating && !editing ? (
            <Link href="?new=1" className="inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white">
              <Plus className="h-4 w-4" /> New template
            </Link>
          ) : undefined
        }
      />
      <DbError message={dbError} />

      {(creating || editing) && (
        <section className="mb-6 rounded-2xl border border-uk-line bg-uk-card p-5">
          <h2 className="mb-4 font-heading text-lg font-semibold text-uk-heading">
            {editing ? `Edit “${editing.name}”` : copying ? `Copy of “${copying.name}”` : "New template"}
          </h2>
          <TemplateEditor
            key={editing?.id ?? copying?.id ?? "new"}
            id={editing?.id}
            name={editing?.name ?? (copying ? `${copying.name} (copy)` : "")}
            description={editing?.description ?? copying?.description ?? ""}
            base={effectiveSettings(settings, (editing ?? copying)?.config ?? null)}
          />
        </section>
      )}

      <div className="grid gap-6 xl:grid-cols-[1fr_22rem] [&>*]:min-w-0">
        <div className="min-w-0">
          <section aria-labelledby="tpl-builtin">
            <h2 id="tpl-builtin" className="mb-3 text-sm font-semibold uppercase tracking-wider text-uk-muted">Built-in (read-only)</h2>
            <ul className="space-y-3">{builtIn.map(card)}</ul>
          </section>
          <section aria-labelledby="tpl-own" className="mt-8">
            <h2 id="tpl-own" className="mb-3 text-sm font-semibold uppercase tracking-wider text-uk-muted">Your templates</h2>
            {own.length ? (
              <ul className="space-y-3">{own.map(card)}</ul>
            ) : (
              !dbError && (
                <div className="rounded-2xl border border-dashed border-uk-line bg-uk-card p-8 text-center">
                  <FolderOpen className="mx-auto h-7 w-7 text-uk-muted" />
                  <p className="mt-2 font-heading text-base font-semibold text-uk-heading">No templates of your own yet</p>
                  <p className="mt-1 text-sm text-uk-muted">Create one here, or save a job&apos;s setup as a template.</p>
                </div>
              )
            )}
          </section>
        </div>

        <aside className="space-y-6">
          <Panel title="Save a job's settings as a template">
            <p className="mb-3 text-sm text-uk-muted">Takes the settings a job uses now (the general settings with its own changes).</p>
            <FromJobForm jobs={jobs} />
          </Panel>
          <Panel title="How templates work">
            <ul className="list-disc space-y-1.5 pl-5 text-sm text-uk-body">
              <li>Applying writes the template&apos;s interview settings into each chosen job (its own settings). Other settings of the job stay.</li>
              <li>A job&apos;s on/off switch is never changed by a template.</li>
              <li>Built-in templates can&apos;t be changed: save a copy under a new name to adjust one.</li>
              <li>Deleting a template doesn&apos;t change jobs it was applied to.</li>
            </ul>
            <Link href="/admin/ai-interviews/settings" className="mt-3 inline-block text-sm text-uk-blue hover:underline">Settings for one job</Link>
          </Panel>
        </aside>
      </div>
    </>
  );
}
