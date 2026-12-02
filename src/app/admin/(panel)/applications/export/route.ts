import { getSession } from "@/lib/admin-session";
import { canUseArea } from "@/lib/admin-access";
import { listApplications, storedResumeIds } from "@/lib/applications-store";
import {
  EXPORT_MAX, applicationsCsv, buildPdf, buildXlsx, exportFileName, isExportFormat, toExportRows, tooManyMessage,
} from "@/lib/applications-export";
import { describeAiFilters, readAiFilters } from "@/lib/applications-ai-shared";
import { applicationStatusLabel, isApplicationStatus } from "@/lib/applications-validation";
import { formatPostedDate, todayInIndia } from "@/lib/careers-shared";
import { NEEDS_ACTION_LABELS, isNeedsActionKey } from "@/lib/needs-action-rules";
import { resumeLinksUntil, resumeToken } from "@/lib/resume-link";
import { getSiteSettings } from "@/lib/settings";
import { API_URL, SITE_URL } from "@/lib/site-origin";
import { readColumns, readDates } from "../applications-list";

export const dynamic = "force-dynamic";

const COLUMN_LABELS: [keyof ReturnType<typeof readColumns>, string][] = [
  ["name", "Name"], ["position", "Position"], ["location", "Location"], ["email", "Email"], ["phone", "Phone"], ["experience", "Experience"],
];

/**
 * GET /admin/applications/export?format=xlsx|pdf: the applications as an Excel workbook or a PDF
 * table (Export on the applicant lists, as GrowthValley). Takes the list's own filters (status, q,
 * dates, the table's column filters, needs, the AI filters and sort) plus `role` (repeated) for
 * "Selected roles". format=csv still gives the older CSV file.
 */
export async function GET(request: Request) {
  const session = await getSession();
  if (!session) return new Response("Unauthorized", { status: 401 });
  if (!canUseArea(session.role, session.access, "applications")) return new Response("Forbidden", { status: 403 });

  const url = new URL(request.url);
  const sp = Object.fromEntries(url.searchParams);
  const format = isExportFormat(sp.format) ? sp.format : sp.format === "csv" ? "csv" : null;
  if (!format) return new Response("Choose Excel or PDF.", { status: 400 });
  const roles = [...new Set(url.searchParams.getAll("role").map((r) => r.trim().slice(0, 100)).filter(Boolean))].slice(0, 500);
  const dates = readDates(sp);
  const columns = readColumns(sp);
  const ai = readAiFilters(sp);
  const { items, total, dbError } = await listApplications({
    status: sp.status,
    q: sp.q,
    from: dates.from,
    to: dates.to,
    columns,
    needs: sp.needs,
    positions: roles,
    ai,
    sort: ai.sort || undefined,
    page: 1,
    pageSize: EXPORT_MAX,
  });
  if (dbError) return new Response(`Could not read applications (${dbError}).`, { status: 503 });
  if (total > EXPORT_MAX) return new Response(tooManyMessage(total), { status: 400 });

  const today = todayInIndia();
  if (format === "csv") {
    return file(applicationsCsv(items, API_URL), exportFileName(today, "csv", roles), "text/csv; charset=utf-8");
  }

  const stored = await storedResumeIds(items);
  const rows = toExportRows(items, { baseUrl: API_URL, stored, resumeUrl: (id) => `${SITE_URL}/careers/resume/${id}?t=${resumeToken(id)}` });
  const site = await getSiteSettings();
  const filters: [string, string][] = [["Job roles", roles.length ? roles.join(", ") : "All roles"]];
  if (isApplicationStatus(sp.status)) filters.push(["Status", applicationStatusLabel[sp.status]]);
  if (dates.from) filters.push(dates.to ? ["Applied", `${formatPostedDate(dates.from)} – ${formatPostedDate(dates.to)}`] : ["Applied on", formatPostedDate(dates.from)]);
  if (sp.q?.trim()) filters.push(["Search", sp.q.trim().slice(0, 100)]);
  for (const [k, label] of COLUMN_LABELS) if (columns[k]) filters.push([label, columns[k]!]);
  if (isNeedsActionKey(sp.needs)) filters.push(["Needs action", NEEDS_ACTION_LABELS[sp.needs]]);
  for (const d of describeAiFilters(ai)) {
    const [k, ...v] = d.split(": ");
    filters.push(v.length ? [k, v.join(": ")] : ["Sorted by", "Highest AI score"]);
  }
  const meta = { company: site.name || "Ukvalley Technologies", by: session.email || "Admin", filters, linksUntil: resumeLinksUntil() };
  const name = exportFileName(today, format, roles);
  return format === "xlsx"
    ? file(await buildXlsx(rows, meta), name, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")
    : file(buildPdf(rows, meta), name, "application/pdf");
}

function file(body: string | Buffer, name: string, type: string) {
  return new Response(typeof body === "string" ? body : new Uint8Array(body), {
    headers: {
      "Content-Type": type,
      "Content-Disposition": `attachment; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
