"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Download, FileText, Info, Loader2, Table2, X } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { formatPostedDate } from "@/lib/careers-shared";
import { NEEDS_ACTION_LABELS, isNeedsActionKey } from "@/lib/needs-action-rules";
import { describeAiFilters, readAiFilters } from "@/lib/applications-ai-shared";

/** A role in the picker: open, closed (unpublished), removed (no longer in Careers) or "general" (open applications). */
export type ExportRole = { position: string; status: "open" | "draft" | "closed" | "removed" | "general"; total: number };

const COLUMN_LABELS: [string, string][] = [["c_name", "Name"], ["c_pos", "Position"], ["c_loc", "Location"], ["c_exp", "Experience"], ["c_email", "Email"], ["c_phone", "Phone"]];

/** A page's filters in words ("Status: Shortlisted Candidate", "Applied: 1 Oct – 5 Oct 2026"). */
export function describeFilters(f: Record<string, string>): string[] {
  return [
    isApplicationStatus(f.status) ? `Status: ${applicationStatusLabel[f.status]}` : "",
    f.from && !f.to ? `Applied on ${formatPostedDate(f.from)}` : "",
    f.from && f.to ? `Applied ${formatPostedDate(f.from)} – ${formatPostedDate(f.to)}` : "",
    f.q ? `Search: "${f.q}"` : "",
    ...COLUMN_LABELS.map(([k, l]) => (f[k] ? `${l}: ${f[k]}` : "")),
    isNeedsActionKey(f.needs) ? `Needs action: ${NEEDS_ACTION_LABELS[f.needs]}` : "",
    ...describeAiFilters(readAiFilters(f)),
  ].filter(Boolean);
}

const FORMATS = [
  { key: "xlsx", label: "Excel (.xlsx)", icon: Table2, text: "Every detail in its own column, with filters. Opens in Excel or Google Sheets." },
  { key: "pdf", label: "PDF", icon: FileText, text: "A printable table (A3 landscape), ready to share or print." },
] as const;

// Open roles first, then closed / past roles, then open applications; roles nobody applied to
// are left out unless they are open.
const sortRoles = (roles: ExportRole[]) => {
  const rank = (r: ExportRole) => (r.status === "general" ? 2 : r.status === "open" ? 0 : 1);
  return roles.filter((r) => r.total > 0 || r.status === "open").sort((a, b) => rank(a) - rank(b));
};

const option = (active: boolean) =>
  `flex w-full items-start gap-3 rounded-lg border p-3 text-left transition-colors ${active ? "border-uk-blue bg-uk-blue/10" : "border-uk-line hover:bg-uk-surface-2"}`;

/**
 * "Export" button + dialog (as GrowthValley's ExportApplications) for every
 * page that lists applications. Downloads an Excel workbook or a PDF table (GET /admin/applications/export)
 * with every detail of each applicant, a resume link and a link to the
 * application.
 *
 * roles:        every role with its application count (Job applications page rows)
 * filters:      the page's own filters, as its address parameters (status, q, mode, from, to, c_*, needs)
 * defaultRoles: roles ticked when the dialog opens (e.g. the role the page shows)
 */
export function ExportApplications({
  roles = [],
  filters = {},
  defaultRoles = [],
  className = "inline-flex h-9 items-center gap-2 rounded-lg border border-uk-line px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading",
}: {
  roles?: ExportRole[];
  filters?: Record<string, string>;
  defaultRoles?: string[];
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [format, setFormat] = useState<"xlsx" | "pdf">("xlsx");
  const [scope, setScope] = useState<"all" | "selected">("all");
  const [picked, setPicked] = useState<string[]>([]);
  const [useFilters, setUseFilters] = useState(true);
  const [busy, setBusy] = useState(false);
  const list = sortRoles(roles);
  const active = Object.fromEntries(Object.entries(filters).filter(([, v]) => v));
  const labels = describeFilters(active);
  const selectedTotal = list.filter((r) => picked.includes(r.position)).reduce((n, r) => n + r.total, 0);
  const allTotal = list.reduce((n, r) => n + r.total, 0);
  const canExport = scope === "all" || picked.length > 0;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !busy && setOpen(false);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open, busy]);

  const show = () => {
    setScope(defaultRoles.length ? "selected" : "all");
    setPicked(defaultRoles);
    setUseFilters(true);
    setOpen(true);
  };
  const toggle = (p: string) => setPicked((x) => (x.includes(p) ? x.filter((y) => y !== p) : [...x, p]));

  const run = async () => {
    if (!canExport) return;
    setBusy(true);
    const qs = new URLSearchParams({ format, ...(useFilters ? active : {}) });
    if (scope === "selected") picked.forEach((p) => qs.append("role", p));
    try {
      const res = await fetch(`/admin/applications/export?${qs}`);
      if (!res.ok) throw new Error((await res.text()) || "Could not export.");
      const name = /filename="([^"]+)"/.exec(res.headers.get("content-disposition") ?? "")?.[1] ?? `job-applications.${format}`;
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success(`Downloaded ${name}`);
      setOpen(false);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not export.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <button type="button" className={className} onClick={show}>
        <Download className="h-4 w-4" /> Export
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onPointerDown={(e) => e.target === e.currentTarget && !busy && setOpen(false)}>
            <div role="dialog" aria-modal="true" aria-labelledby="export-title" data-lenis-prevent className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-uk-line bg-uk-card p-5 shadow-xl">
              <div className="mb-4 flex items-center justify-between gap-3">
                <h2 id="export-title" className="font-heading text-lg font-semibold text-uk-heading">Export applications</h2>
                <button type="button" onClick={() => setOpen(false)} disabled={busy} aria-label="Close" className="rounded-lg p-1 text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="space-y-6">
                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-semibold text-uk-heading">Format</legend>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {FORMATS.map((f) => (
                      <button key={f.key} type="button" role="radio" aria-checked={format === f.key} className={option(format === f.key)} onClick={() => setFormat(f.key)}>
                        <f.icon className={`mt-0.5 h-5 w-5 shrink-0 ${format === f.key ? "text-uk-blue" : "text-uk-muted"}`} />
                        <span>
                          <span className="block text-sm font-semibold text-uk-heading">{f.label}</span>
                          <span className="block text-xs text-uk-muted">{f.text}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </fieldset>

                <fieldset className="min-w-0">
                  <legend className="mb-2 text-sm font-semibold text-uk-heading">Job roles</legend>
                  <div className="mb-2 flex flex-wrap gap-4 text-sm text-uk-body">
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input type="radio" name="export-scope" checked={scope === "all"} onChange={() => setScope("all")} className="accent-[var(--uk-blue)]" />
                      All roles <span className="text-uk-muted">({allTotal})</span>
                    </label>
                    <label className="inline-flex cursor-pointer items-center gap-2">
                      <input type="radio" name="export-scope" checked={scope === "selected"} onChange={() => setScope("selected")} className="accent-[var(--uk-blue)]" />
                      Selected roles
                      {scope === "selected" && <span className="text-uk-muted">({picked.length} chosen · {selectedTotal} applications)</span>}
                    </label>
                  </div>
                  {scope === "selected" && (
                    <div className="rounded-lg border border-uk-line">
                      <div className="flex items-center justify-between border-b border-uk-line px-3 py-2 text-xs">
                        <span className="text-uk-muted">Tick the roles to include</span>
                        <span className="flex gap-3">
                          <button type="button" className="font-medium text-uk-blue hover:underline" onClick={() => setPicked(list.map((r) => r.position))}>Select all</button>
                          <button type="button" className="font-medium text-uk-muted hover:underline" onClick={() => setPicked([])}>Clear</button>
                        </span>
                      </div>
                      {list.length === 0 ? (
                        <p className="p-4 text-center text-sm text-uk-muted">No job roles yet.</p>
                      ) : (
                        <ul className="max-h-64 divide-y divide-uk-line overflow-y-auto">
                          {list.map((r) => (
                            <li key={r.position}>
                              <label className="flex cursor-pointer items-center gap-3 px-3 py-2 text-sm hover:bg-uk-surface-2">
                                <input type="checkbox" checked={picked.includes(r.position)} onChange={() => toggle(r.position)} className="accent-[var(--uk-blue)]" />
                                <span className="min-w-0 flex-1 truncate text-uk-heading" title={r.position}>{r.position}</span>
                                {r.status !== "general" && (
                                  <span className={`rounded-full px-2 py-0.5 text-[0.7rem] font-semibold ${r.status === "open" ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" : "bg-uk-surface-3 text-uk-muted"}`}>
                                    {r.status === "open" ? "Open" : "Closed"}
                                  </span>
                                )}
                                <span className="w-10 text-right tabular-nums text-uk-muted">{r.total}</span>
                              </label>
                            </li>
                          ))}
                        </ul>
                      )}
                      {!picked.length && <p className="border-t border-uk-line px-3 py-2 text-xs text-destructive">Choose at least one role.</p>}
                    </div>
                  )}
                </fieldset>

                {labels.length > 0 && (
                  <fieldset className="min-w-0">
                    <legend className="mb-2 text-sm font-semibold text-uk-heading">Filters on this page</legend>
                    <label className="flex cursor-pointer items-start gap-2 text-sm text-uk-body">
                      <input type="checkbox" className="mt-1 accent-[var(--uk-blue)]" checked={useFilters} onChange={(e) => setUseFilters(e.target.checked)} />
                      <span>
                        Only applications matching these filters
                        <span className="mt-1 flex flex-wrap gap-1.5">
                          {labels.map((l) => <span key={l} className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs text-uk-body">{l}</span>)}
                        </span>
                      </span>
                    </label>
                  </fieldset>
                )}

                <p className="flex gap-2 rounded-lg bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-200">
                  <Info className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>
                    Each row has the applicant&apos;s full details, an <strong>Open resume</strong> link and a link to the application here. Resume links work for 7 days without signing in, so share the file only with people allowed to see applicants&apos; details.
                  </span>
                </p>
              </div>
              <div className="mt-5 flex justify-end gap-2 border-t border-uk-line pt-4">
                <button type="button" onClick={() => setOpen(false)} disabled={busy} className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2">Cancel</button>
                <button type="button" onClick={run} disabled={busy || !canExport} className="inline-flex h-10 items-center gap-2 rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white hover:bg-uk-blue-bright disabled:opacity-60">
                  {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  {busy ? "Preparing…" : `Export ${format === "pdf" ? "PDF" : "Excel"}`}
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
