import Link from "@/components/site/intent-link";
import {
  ArrowRight, BriefcaseBusiness, CalendarCheck, CalendarClock, Download, Eye, FileText, Filter,
  LayoutGrid, Mail, MapPin, Phone, Repeat, Search, Table2, X,
} from "lucide-react";
import { ExportApplications, type ExportRole } from "@/components/admin/export-applications";
import { inr } from "@/lib/salary-fit";
import { isNeedsActionKey } from "@/lib/needs-action-rules";
import { AllCheck, BulkProvider, RowCheck } from "./bulk-select";
import { ApplicantOrder } from "./applicant-order";
import { Pagination } from "@/components/admin/pagination";
import { DEFAULT_PAGE_SIZE as SHARED_DEFAULT_SIZE, PAGE_SIZES as SHARED_PAGE_SIZES, readPaging } from "@/lib/pagination";
import { formatPostedDate, isIsoDate, isOpenApplication } from "@/lib/careers-shared";
import type { ApplicationCounts, ColumnFilters, ListedApplication, RoleSummary } from "@/lib/applications-store";
import { APPLICATION_STATUSES, EXPERIENCE_OPTIONS, applicationStatusLabel, type ApplicationStatus } from "@/lib/applications-validation";
import { ApplicationStatusBadge, formatApplicationDate, scheduledInterview } from "./application-ui";
import { ColumnFilterSelect } from "./column-filter-select";
import { DateBoxes, DateModeSwitch, type DateMode } from "./date-filter";
import { AiInterviewCell, AiMinInput, AiScoreBadge, AutoSubmitSelect, RecordingBadge, RecordingCell, StageBadge } from "./ai-cells";
import {
  AI_RECORDING_FILTER_LABELS, AI_RESULT_FILTER_LABELS, APPLICATION_SORT_LABELS, aiParams, hasAiFilters, type AiListFilters,
} from "@/lib/applications-ai-shared";

/** Initials for the card's avatar, e.g. "Rahul Patil" → "RP". */
const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase() ?? "").join("") || "?";

/**
 * The icons repeated on every card and row, drawn once per page and reused with <use> (QA: a page of
 * 28 cards was 450 KB, a third of it the same few icons again and again).
 */
const SPRITE = {
  mail: Mail, phone: Phone, pin: MapPin, work: BriefcaseBusiness, joining: CalendarCheck, interview: CalendarClock,
  file: FileText, arrow: ArrowRight, repeat: Repeat, eye: Eye, download: Download,
} as const;
type SpriteKey = keyof typeof SPRITE;

function IconSprite() {
  return (
    <svg aria-hidden width="0" height="0" className="absolute h-0 w-0 overflow-hidden">
      <defs>
        {Object.entries(SPRITE).map(([k, I]) => (
          <symbol key={k} id={`ukv-app-${k}`} viewBox="0 0 24 24">
            <I width={24} height={24} />
          </symbol>
        ))}
      </defs>
    </svg>
  );
}

/** One of the SPRITE icons (IconSprite must be on the page). */
const Icon = ({ k, className }: { k: SpriteKey; className: string }) => (
  <svg aria-hidden viewBox="0 0 24 24" className={className}>
    <use href={`#ukv-app-${k}`} />
  </svg>
);

/** Other applications from the same email: a small "Repeat" badge (as GrowthValley), and "Phone differs". */
function RepeatBadge({ n, phoneDiffers }: { n: number; phoneDiffers?: boolean }) {
  if (!n) return null;
  return (
    <>
      <span
        className="inline-flex max-w-full items-center gap-1 truncate rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-semibold text-amber-800 dark:text-amber-300"
        title={`Applied ${n} other time${n === 1 ? "" : "s"} with this email`}
      >
        <Icon k="repeat" className="h-3 w-3" /> Repeat{n > 1 ? ` ×${n}` : ""}
      </span>
      {phoneDiffers && (
        <span className="rounded-full bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-800 dark:text-amber-300" title="The same email gave another phone number in another application">
          Phone differs
        </span>
      )}
    </>
  );
}

/** Closed as a duplicate of the same person's other application. */
const DuplicateBadge = ({ a }: { a: ListedApplication }) =>
  a.duplicateOf ? <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-xs font-semibold text-uk-muted">Duplicate</span> : null;

/** The Grid view: one card per applicant. The whole card opens the application. */
function ApplicationCards({ items, showPosition }: { items: ListedApplication[]; showPosition: boolean }) {
  const detail = "flex min-w-0 items-center gap-2 text-sm text-uk-body";
  const icon = "h-4 w-4 shrink-0 text-uk-muted";
  return (
    <ul className="grid gap-4 p-4 sm:grid-cols-2 xl:grid-cols-4">
      {items.map((a) => {
        const interview = scheduledInterview(a);
        return (
          <li key={a.id} className="min-w-0">
            <Link
              href={`/admin/applications/${a.id}`}
              className="group flex h-full flex-col rounded-xl border border-uk-line bg-uk-card shadow-sm transition-all hover:-translate-y-0.5 hover:border-uk-blue/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {/* Who, and where they are in the hiring process */}
              <div className="flex items-start gap-3 border-b border-uk-line p-4">
                <span aria-hidden className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-uk-blue/15 text-sm font-bold text-uk-blue">
                  {initials(a.name)}
                </span>
                <div className="min-w-0 flex-1">
                  <p className={`truncate text-base text-uk-heading ${a.status === "new" ? "font-bold" : "font-semibold"}`} title={a.name}>
                    {a.name}
                  </p>
                  {showPosition && <p className="truncate text-sm font-medium text-uk-blue" title={a.position}>{a.position}</p>}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5"><ApplicationStatusBadge status={a.status} /><DuplicateBadge a={a} /><RepeatBadge n={a.repeatCount} phoneDiffers={a.phoneDiffers} /><AiScoreBadge ai={a.ai} /><RecordingBadge ai={a.ai} /><StageBadge stage={a.stage} /></div>
                </div>
              </div>

              {/* Contact and profile */}
              <div className="flex flex-1 flex-col gap-2 p-4">
                <p className={detail}><Icon k="mail" className={icon} /><span className="truncate" title={a.email}>{a.email}</span></p>
                <p className={detail}><Icon k="phone" className={icon} /><span className="truncate">{a.phone}</span></p>
                <p className={detail}><Icon k="pin" className={icon} /><span className="truncate" title={a.location}>{a.location}</span></p>
                <p className={detail}><Icon k="work" className={icon} /><span className="truncate">{a.experience}</span></p>
                {a.joiningDate && (
                  <p className={detail}><Icon k="joining" className={icon} /><span className="truncate">Expected joining: {formatPostedDate(a.joiningDate)}</span></p>
                )}
                {interview && (
                  <p className="mt-1 flex min-w-0 items-center gap-2 rounded-lg bg-violet-500/10 px-2.5 py-1.5 text-xs font-medium text-violet-700 dark:text-violet-300">
                    <Icon k="interview" className="h-4 w-4 shrink-0" />
                    <span className="truncate">Interview: {interview.date}{interview.time && `, ${interview.time}`}{interview.mode && ` · ${interview.mode}`}</span>
                  </p>
                )}
              </div>

              {/* Applied on, résumé, open */}
              {/* On a narrow card the links drop below the date instead of squeezing it onto two lines */}
              <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1.5 border-t border-uk-line px-4 py-3 text-xs text-uk-muted">
                <span className="whitespace-nowrap">Applied {formatApplicationDate(a.createdAt)}</span>
                <span className="inline-flex shrink-0 items-center gap-3">
                  <span className="inline-flex items-center gap-1"><Icon k="file" className="h-3.5 w-3.5" /> Resume</span>
                  <span className="inline-flex items-center gap-1 font-semibold text-uk-blue">
                    View <Icon k="arrow" className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </span>
              </div>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

/** The chosen day (`to` empty) or range of days, from the address. */
export type Dates = { mode: DateMode; from: string; to: string };

/**
 * Reads ?mode=&from=&to= (and the older ?date=). Invalid dates are dropped, a
 * reversed range is swapped, and an end date alone becomes a single day.
 */
export function readDates(sp: { mode?: string; from?: string; to?: string; date?: string }): Dates {
  const mode: DateMode = sp.mode === "range" ? "range" : "single";
  let from = isIsoDate(sp.from ?? "") ? sp.from! : isIsoDate(sp.date ?? "") ? sp.date! : "";
  let to = mode === "range" && isIsoDate(sp.to ?? "") ? sp.to! : "";
  if (!from && to) [from, to] = [to, ""];
  if (from && to && to < from) [from, to] = [to, from];
  if (to === from) to = "";
  return { mode, from, to };
}

/** "2 Oct 2026" or "1 Oct 2026 – 9 Oct 2026". */
export const datesLabel = ({ from, to }: Dates) => (to ? `${formatPostedDate(from)} – ${formatPostedDate(to)}` : formatPostedDate(from));

function setDates(p: URLSearchParams, { mode, from, to }: Dates) {
  if (mode === "range") p.set("mode", "range");
  if (from) p.set("from", from);
  if (to) p.set("to", to);
}

export type ListFilters = {
  /** this page's address, e.g. /admin/applications */
  basePath: string;
  /** extra address parameters this page always keeps (e.g. the role) */
  keep?: Record<string, string>;
  status: ApplicationStatus | "all";
  q: string;
  dates: Dates;
  pageSize: number;
  /** the table view's per-column filters */
  columns?: ColumnFilters;
  /** the page fixes the day (Today's applications): no date controls */
  lockDates?: boolean;
  /** Dashboard → Needs action → "Open the list" (a rule key) */
  needs?: string;
  /** AI interview filters and the sort ("AI score from", AI result, Recording, "Highest AI score") */
  ai?: AiListFilters;
};

/** Address parameter of each table-header filter. */
const COLUMN_PARAMS = {
  name: "c_name",
  email: "c_email",
  phone: "c_phone",
  location: "c_loc",
  position: "c_pos",
  experience: "c_exp",
} as const satisfies Record<keyof ColumnFilters, string>;

/** Reads the table-header filters from the address; unknown values are dropped. */
export function readColumns(sp: Record<string, string | undefined>): ColumnFilters {
  const get = (k: keyof ColumnFilters) => (sp[COLUMN_PARAMS[k]] ?? "").trim().slice(0, 100);
  const experience = get("experience");
  return {
    name: get("name"),
    email: get("email"),
    phone: get("phone"),
    location: get("location"),
    position: get("position"),
    experience: (EXPERIENCE_OPTIONS as readonly string[]).includes(experience) ? experience : "",
  };
}

export const hasColumns = (c?: ColumnFilters) => !!c && Object.values(c).some(Boolean);

function setColumns(p: URLSearchParams, c?: ColumnFilters) {
  if (!c) return;
  for (const k of Object.keys(COLUMN_PARAMS) as (keyof ColumnFilters)[]) {
    if (c[k]) p.set(COLUMN_PARAMS[k], c[k]);
  }
}

/**
 * open = a published job opening; draft = an unpublished one not yet opened;
 * closed = a past one that takes no new applications; removed =
 * a past opening no longer in Careers (applications only come in for open
 * roles, so every applied-for position was once an opening).
 */
export type RoleStatus = "open" | "draft" | "closed" | "removed" | "general";
export type RoleRow = { position: string; status: RoleStatus; total: number; new: number; latest: Date | null };

/**
 * Every job opening, present and past (even with no applications yet): open
 * ones first, then closed ones, each in the Careers order. Then past openings
 * since deleted or renamed in Careers, known only from their applications.
 */
export function roleRows(roles: RoleSummary[], careers: { role: string; published: boolean; closed?: boolean }[]): RoleRow[] {
  const byKey = new Map(roles.map((r) => [r.position.toLowerCase(), r]));
  // A role name listed twice (an old closed copy and a new open one) shows once, as open.
  const openings = new Map<string, { role: string; published: boolean; closed?: boolean }>();
  for (const c of careers) {
    const key = c.role.toLowerCase();
    if (!openings.has(key) || (c.published && !openings.get(key)!.published)) openings.set(key, c);
  }
  const listed = [...openings.values()];
  const row = (c: { role: string; published: boolean; closed?: boolean }): RoleRow => {
    const r = byKey.get(c.role.toLowerCase());
    // Draft and Closed are told apart, as on Job openings (a Draft was shown as "Closed" here before).
    return { position: c.role, status: c.published ? "open" : c.closed ? "closed" : "draft", total: r?.total ?? 0, new: r?.new ?? 0, latest: r?.latest ?? null };
  };
  return [
    ...listed.filter((c) => c.published).map(row),
    ...listed.filter((c) => !c.published).map(row),
    ...roles
      .filter((r) => !openings.has(r.position.toLowerCase()) && !isOpenApplication(r.position))
      .map((r) => ({ ...r, status: "removed" as const })),
    // "Open application (any role)" from the Apply form: its own row, last.
    ...roles.filter((r) => isOpenApplication(r.position) && !openings.has(r.position.toLowerCase())).map((r) => ({ ...r, status: "general" as const })),
  ];
}

/** "Open", "Draft", "Closed" or "Removed" next to a role's name (the same words as Job openings). */
export function RoleStatusBadge({ status }: { status: RoleStatus }) {
  const open = status === "open" || status === "general";
  return (
    <span
      title={status === "removed" ? "Past job opening, no longer in Job openings or Recycle openings" : status === "general" ? "Applications for any role (no job opening)" : status === "draft" ? "Hidden from the live site; publish it in Job openings" : undefined}
      className={
        open
          ? "ml-2 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.7rem] font-semibold text-emerald-700 dark:text-emerald-300"
          : status === "draft"
            ? "ml-2 rounded-full bg-amber-500/15 px-2 py-0.5 text-[0.7rem] font-semibold text-amber-800 dark:text-amber-300"
            : "ml-2 rounded-full bg-uk-surface-3 px-2 py-0.5 text-[0.7rem] font-semibold text-uk-muted"
      }
    >
      {open ? "Open" : status === "draft" ? "Draft" : status === "removed" ? "Removed" : "Closed"}
    </span>
  );
}

export const APPLICANTS_PATH = "/admin/applications/applicants";

/** How the list is shown: cards (the default) or a table with one row per applicant. */
export type ListView = "grid" | "table";
export const readView = (v?: string): ListView => (v === "table" ? "table" : "grid");

/** Per-page choices: the same for both views and every admin list (src/lib/pagination.ts). */
const PAGE_SIZES_FOR: Record<ListView, readonly number[]> = { grid: SHARED_PAGE_SIZES, table: SHARED_PAGE_SIZES };
const DEFAULT_PAGE_SIZE: Record<ListView, number> = { grid: SHARED_DEFAULT_SIZE, table: SHARED_DEFAULT_SIZE };

/** Page and page size from the address, for this view. */
export const readListPaging = (view: ListView, pageParam?: string, perParam?: string) =>
  readPaging(pageParam, perParam, DEFAULT_PAGE_SIZE[view], PAGE_SIZES_FOR[view]);

/** The list's view, from the parameters it keeps in its links. */
const viewOf = (f: ListFilters): ListView => (f.keep?.view === "table" ? "table" : "grid");
/** Whether the page size differs from the view's default (and so goes in the address). */
const customSize = (f: ListFilters) => f.pageSize !== DEFAULT_PAGE_SIZE[viewOf(f)];

/** The applicants page: every applicant, or one job role's (`position`), keeping the chosen dates and view. */
export function applicantsHref(position = "", dates?: Dates, view: ListView = "grid") {
  const p = new URLSearchParams();
  if (position) p.set("role", position);
  if (view === "table") p.set("view", "table");
  if (dates) setDates(p, dates);
  const qs = p.toString();
  return qs ? `${APPLICANTS_PATH}?${qs}` : APPLICANTS_PATH;
}

/** Link to the page with some filters changed; `null` clears one. */
export function listHref(f: ListFilters, over: { status?: string; q?: string | null; page?: number } = {}) {
  const p = new URLSearchParams(f.keep);
  const s = over.status ?? f.status;
  const search = over.q === null ? "" : (over.q ?? f.q).trim();
  if (s !== "all") p.set("status", s);
  if (!f.lockDates) setDates(p, f.dates);
  if (search) p.set("q", search);
  setColumns(p, f.columns);
  if (isNeedsActionKey(f.needs)) p.set("needs", f.needs);
  for (const [k, v] of Object.entries(aiParams(f.ai))) p.set(k, v);
  if (over.page && over.page > 1) p.set("page", String(over.page));
  if (customSize(f)) p.set("per", String(f.pageSize));
  const qs = p.toString();
  return qs ? `${f.basePath}?${qs}` : f.basePath;
}

/**
 * The same list in the other view; the view is kept in `keep` so every filter
 * link carries it. The column filters belong to the table, so Grid drops them.
 */
function viewHref(f: ListFilters, view: ListView) {
  const keep = { ...f.keep };
  if (view === "table") keep.view = "table";
  else delete keep.view;
  // Each view has its own page sizes, so switching starts at the new view's default size, on page 1.
  return listHref({ ...f, keep, columns: view === "table" ? f.columns : undefined, pageSize: DEFAULT_PAGE_SIZE[view] }, { page: 1 });
}

const viewBtn = (active: boolean) =>
  active
    ? "inline-flex h-8 items-center gap-1.5 rounded-md bg-uk-blue px-3 text-sm font-semibold text-uk-white"
    : "inline-flex h-8 items-center gap-1.5 rounded-md px-3 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading";

// Every cell stays on one line (no squeezed, wrapped text); the table scrolls
// sideways when the screen is narrower than it.
const th = "whitespace-nowrap border-b border-uk-line px-5 py-3.5 text-left text-xs font-semibold uppercase tracking-wider text-uk-muted";
const td = "whitespace-nowrap px-5 py-4 align-middle text-sm text-uk-body";
// The applicant column stays in view while the rest scrolls sideways.
const stickyCol = "sticky left-0 z-10 border-r border-uk-line bg-uk-card group-hover:bg-uk-surface-2";
const muted = <span className="text-uk-muted">—</span>;

// Filter row under the column titles.
const FILTER_FORM = "applicant-column-filters";
const fth = "border-b border-uk-line px-3 py-2 align-middle font-normal";
const filterInput = (active: boolean) =>
  `h-8 w-full min-w-32 rounded-md border bg-uk-card px-2 text-xs text-uk-heading outline-none placeholder:text-uk-muted focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/50 ${
    active ? "border-uk-blue/60" : "border-uk-line"
  }`;

const STATUS_OPTIONS = APPLICATION_STATUSES.map((s) => ({ value: s, label: applicationStatusLabel[s] }));
const EXPERIENCE_FILTER_OPTIONS = EXPERIENCE_OPTIONS.map((e) => ({ value: e, label: e }));

/**
 * The filter form behind the table's filter row (the inputs sit in the header
 * cells and join it with `form=`). Carries every other filter so applying one
 * keeps the rest; the page goes back to 1.
 */
function ColumnFilterForm({ f }: { f: ListFilters }) {
  return (
    <form id={FILTER_FORM} method="get" action={f.basePath} className="hidden">
      {Object.entries(f.keep ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {customSize(f) && <input type="hidden" name="per" value={String(f.pageSize)} />}
      {!f.lockDates && f.dates.mode === "range" && <input type="hidden" name="mode" value="range" />}
      {!f.lockDates && f.dates.from && <input type="hidden" name="from" value={f.dates.from} />}
      {!f.lockDates && f.dates.to && <input type="hidden" name="to" value={f.dates.to} />}
      {f.q.trim() && <input type="hidden" name="q" value={f.q.trim()} />}
      {isNeedsActionKey(f.needs) && <input type="hidden" name="needs" value={f.needs} />}
      <AiHidden f={f} />
    </form>
  );
}

/** The AI filters and the sort as hidden fields, so the other filter forms keep them. */
function AiHidden({ f }: { f: ListFilters }) {
  return (
    <>
      {Object.entries(aiParams(f.ai)).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
    </>
  );
}

function TextFilter({ f, field, label }: { f: ListFilters; field: "name" | "email" | "phone" | "location" | "position"; label: string }) {
  const value = f.columns?.[field] ?? "";
  return (
    <input
      form={FILTER_FORM}
      type="search"
      name={COLUMN_PARAMS[field]}
      defaultValue={value}
      placeholder={`Filter ${label.toLowerCase()}…`}
      aria-label={`Filter by ${label.toLowerCase()}`}
      maxLength={100}
      className={filterInput(!!value)}
    />
  );
}

/** One row per applicant with every detail and the CV, with a filter under each column title. */
function ApplicationsTable({ f, items, showPosition, first }: { f: ListFilters; items: ListedApplication[]; showPosition: boolean; first: number }) {
  // The table's own filters (columns and status; the AI filters sit above the table, with their own Clear).
  const filtered = hasColumns(f.columns) || f.status !== "all";
  const yesterday = isYesterday(f);
  const columnCount = showPosition ? 16 : 15;
  return (
    <div className="overflow-x-auto">
      <ColumnFilterForm f={f} />
      <table className="w-full min-w-max border-separate border-spacing-0">
        <thead className="bg-uk-surface-2">
          <tr>
            <th scope="col" className={`${th} w-16 text-right`}>
              {/* Tick every applicant on this page (bulk status change). */}
              <AllCheck ids={items.map((a) => a.id)}>#</AllCheck>
            </th>
            <th scope="col" className={`${th} sticky left-0 z-10 border-r bg-uk-surface-2`}>Name</th>
            {showPosition && <th scope="col" className={th}>Position Applied</th>}
            <th scope="col" className={th}>Location</th>
            <th scope="col" className={th}>Experience</th>
            <th scope="col" className={th}>Expected salary</th>
            <th scope="col" className={th}>Email</th>
            <th scope="col" className={th}>Phone</th>
            <th scope="col" className={th}>Status</th>
            <th scope="col" className={th}>AI score</th>
            <th scope="col" className={th}>Recording</th>
            <th scope="col" className={th}>Stage</th>
            <th scope="col" className={th}>Expected joining</th>
            <th scope="col" className={th}>Applied on</th>
            <th scope="col" className={th}>Heard about us</th>
            <th scope="col" className={`${th} text-center`}>CV</th>
          </tr>
          {/* Column filters: type and press Enter (or Apply); dropdowns apply at once */}
          <tr className="bg-uk-surface-2/60">
            <td className={fth}>
              <button
                type="submit"
                form={FILTER_FORM}
                title="Apply filters"
                aria-label="Apply column filters"
                className="inline-flex h-8 w-8 items-center justify-center rounded-md bg-uk-blue text-uk-white transition-colors hover:bg-uk-blue-bright"
              >
                <Filter className="h-3.5 w-3.5" />
              </button>
            </td>
            <td className={`${fth} sticky left-0 z-10 border-r bg-uk-surface-2`}><TextFilter f={f} field="name" label="Name" /></td>
            {showPosition && <td className={fth}><TextFilter f={f} field="position" label="Position" /></td>}
            <td className={fth}><TextFilter f={f} field="location" label="Location" /></td>
            <td className={fth}>
              <ColumnFilterSelect form={FILTER_FORM} name={COLUMN_PARAMS.experience} value={f.columns?.experience ?? ""} label="experience" options={EXPERIENCE_FILTER_OPTIONS} />
            </td>
            <td className={fth} />
            <td className={fth}><TextFilter f={f} field="email" label="Email" /></td>
            <td className={fth}><TextFilter f={f} field="phone" label="Phone" /></td>
            <td className={fth}>
              <ColumnFilterSelect form={FILTER_FORM} name="status" value={f.status === "all" ? "" : f.status} label="status" options={STATUS_OPTIONS} />
            </td>
            <td className={`${fth} text-xs text-uk-muted`}>Use the AI filters above</td>
            <td className={fth} />
            <td className={fth} />
            <td className={fth} />
            <td className={`${fth} text-xs text-uk-muted`}>{f.lockDates ? (yesterday ? "Yesterday" : "Today") : "Use the date box above"}</td>
            <td className={fth} />
            <td className={`${fth} text-center`}>
              {filtered && (
                <Link
                  href={listHref({ ...f, status: "all", columns: undefined }, { page: 1 })}
                  className="inline-flex h-8 items-center gap-1 rounded-md border border-uk-line px-2.5 text-xs font-medium text-uk-body transition-colors hover:bg-uk-surface-3 hover:text-uk-heading"
                >
                  <X className="h-3.5 w-3.5" /> Clear
                </Link>
              )}
            </td>
          </tr>
        </thead>
        <tbody>
          {items.length === 0 && (
            <tr>
              <td colSpan={columnCount} className="px-5 py-10 text-center text-sm text-uk-muted">
                {f.lockDates && !filtered && !f.q.trim() ? (yesterday ? "No applications came in yesterday." : "No applications have come in today yet.") : "No applicants match these filters."}
              </td>
            </tr>
          )}
          {items.map((a, i) => {
            const resume = `/admin/applications/${a.id}/resume`;
            const cell = (extra = "") => `${td} border-b border-uk-line ${extra}`;
            return (
              <tr key={a.id} className="group transition-colors hover:bg-uk-surface-2">
                <td className={cell("text-right text-xs tabular-nums text-uk-muted")}><RowCheck id={a.id} name={a.name}>{first + i}</RowCheck></td>
                <td className={cell(stickyCol)}>
                  <Link
                    href={`/admin/applications/${a.id}`}
                    className={`text-[0.95rem] text-uk-heading hover:text-uk-blue hover:underline ${a.status === "new" ? "font-bold" : "font-semibold"}`}
                  >
                    {a.name}
                  </Link>
                </td>
                {showPosition && <td className={cell("font-medium text-uk-heading")}>{a.position}</td>}
                <td className={cell()}>{a.location || muted}</td>
                <td className={cell()}>{a.experience || muted}</td>
                <td className={cell()}>
                  {a.expectedSalary ? (
                    <span
                      className={a.salaryFit === "above_accepted" ? "text-amber-700 dark:text-amber-300" : ""}
                      title={a.salaryFit === "above_accepted" ? `Above the role's maximum: accepted up to ${inr(a.salaryCapAccepted ?? 0)}` : a.salaryFit === "within" ? "Within the role's salary range" : undefined}
                    >
                      {a.expectedSalary}
                      {a.salaryFit === "above_accepted" && (
                        <span className="block text-xs">accepted {inr(a.salaryCapAccepted ?? 0)}{a.expectedSalaryPeriod === "month" ? "/month" : "/year"}</span>
                      )}
                    </span>
                  ) : muted}
                </td>
                <td className={cell()}>
                  <a href={`mailto:${a.email}`} className="hover:text-uk-blue hover:underline">{a.email}</a>
                </td>
                <td className={cell("tabular-nums")}>
                  <a href={`tel:${a.phone.replace(/[^\d+]/g, "")}`} className="hover:text-uk-blue hover:underline">{a.phone}</a>
                </td>
                <td className={cell()}><div className="flex flex-wrap items-center gap-1"><ApplicationStatusBadge status={a.status} /><DuplicateBadge a={a} /><RepeatBadge n={a.repeatCount} phoneDiffers={a.phoneDiffers} /></div></td>
                <td className={cell()}><AiInterviewCell ai={a.ai} /></td>
                <td className={cell()}><RecordingCell ai={a.ai} name={a.name} /></td>
                <td className={cell()}><StageBadge stage={a.stage} /></td>
                <td className={cell()}>{a.joiningDate ? formatPostedDate(a.joiningDate) : muted}</td>
                <td className={cell("text-uk-muted")}>{formatApplicationDate(a.createdAt)}</td>
                <td className={cell()}>{a.source || muted}</td>
                <td className={cell()}>
                  <div className="flex items-center justify-center gap-1.5">
                    <a
                      href={resume}
                      target="_blank"
                      rel="noopener"
                      title={`View ${a.resume.name}`}
                      aria-label={`View ${a.name}'s CV`}
                      className="inline-flex h-8 items-center gap-1.5 rounded-md border border-uk-line px-2.5 text-xs font-medium text-uk-body transition-colors hover:border-uk-blue/50 hover:text-uk-blue"
                    >
                      <Icon k="eye" className="h-3.5 w-3.5" /> View
                    </a>
                    <a
                      href={`${resume}?download`}
                      title={`Download ${a.resume.name}`}
                      aria-label={`Download ${a.name}'s CV`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-uk-line text-uk-body transition-colors hover:border-uk-blue/50 hover:text-uk-blue"
                    >
                      <Icon k="download" className="h-3.5 w-3.5" />
                    </a>
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Status tabs with a date box beside them, search, the applications and paging. */
export function ApplicationsList({
  filters: f, items, total, counts, page, today, noneYet, dbError, showPosition = true, view = "grid", viewSwitch = false, statusTabs = true,
  canEmail = false, exportRoles, defaultExportRoles = [],
}: {
  filters: ListFilters;
  items: ListedApplication[];
  total: number;
  counts: ApplicationCounts;
  page: number;
  /** today in India, the latest date the calendar offers */
  today: string;
  /** true when there are no applications at all in this list's scope */
  noneYet: boolean;
  dbError?: string;
  showPosition?: boolean;
  /** cards ("grid") or one row per applicant ("table") */
  view?: ListView;
  /** show the Grid / Table switch */
  viewSwitch?: boolean;
  /** show the status tabs (off when the page picks the status itself, e.g. Application status) */
  statusTabs?: boolean;
  /** email is set up for this user (bulk status emails) */
  canEmail?: boolean;
  /** the roles offered by Export (none: no Export button) */
  exportRoles?: ExportRole[];
  /** roles ticked when Export opens (e.g. the role the page shows) */
  defaultExportRoles?: string[];
}) {
  const tabs = [{ key: "all", label: "All" }, ...APPLICATION_STATUSES.map((s) => ({ key: s, label: applicationStatusLabel[s] }))] as const;

  return (
    <>
      {/* Grid / Table switch, and the date filter type; the date boxes sit in the table header */}
      <div className="mb-3 flex flex-wrap items-center justify-end gap-2">
        {viewSwitch && (
          <div role="group" aria-label="View" className="mr-auto inline-flex rounded-lg border border-uk-line bg-uk-card p-0.5">
            <Link href={viewHref(f, "grid")} aria-current={view === "grid" ? "page" : undefined} className={viewBtn(view === "grid")}>
              <LayoutGrid className="h-4 w-4" /> Grid
            </Link>
            <Link href={viewHref(f, "table")} aria-current={view === "table" ? "page" : undefined} className={viewBtn(view === "table")}>
              <Table2 className="h-4 w-4" /> Table
            </Link>
          </div>
        )}
        {!f.lockDates && (
          <>
            <span className="text-sm text-uk-muted">Filter by</span>
            <DateModeSwitch mode={f.dates.mode} from={f.dates.from} to={f.dates.to} />
          </>
        )}
        {/* CSV of these applications: the role(s) to include and this page's filters */}
        {exportRoles && <ExportApplications roles={exportRoles} defaultRoles={defaultExportRoles} filters={exportFilters(f)} />}
      </div>
      {/* Previous / Next on the application page follow this list */}
      <ApplicantOrder items={items.map((a) => ({ id: a.id, name: a.name }))} />
      {/* data-wide: with the Grid / Table switch, both views get the whole screen width (the admin page drops its width limit) */}
      <section data-wide={viewSwitch || undefined} className="rounded-2xl border border-uk-line bg-uk-card">
        <IconSprite />
        <div className="flex flex-wrap items-center gap-1.5 border-b border-uk-line p-3">
          {statusTabs && (
          <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter by status">
            {/* Statuses with nobody in them are hidden (QA: 7 tabs at 0); "All" and the open tab always show. */}
            {tabs.filter((t) => t.key === "all" || f.status === t.key || (counts[t.key] ?? 0) > 0).map((t) => {
              const active = f.status === t.key;
              return (
                <Link
                  key={t.key}
                  href={listHref(f, { status: t.key, page: 1 })}
                  role="tab"
                  aria-selected={active}
                  className={
                    active
                      ? "inline-flex h-9 items-center gap-2 rounded-lg bg-uk-blue/15 px-3 text-sm font-semibold text-uk-blue"
                      : "inline-flex h-9 items-center gap-2 rounded-lg px-3 text-sm font-medium text-uk-muted transition-colors hover:bg-uk-surface-2 hover:text-uk-heading"
                  }
                >
                  {t.label}
                  <span className="rounded-full bg-uk-surface-3 px-2 py-0.5 text-[0.7rem] font-semibold text-uk-body">{counts[t.key]}</span>
                </Link>
              );
            })}
          </div>
          )}
          {!f.lockDates && <DateBoxes mode={f.dates.mode} from={f.dates.from} to={f.dates.to} max={today} />}
        </div>

        {f.dates.from && (
          <p className="border-b border-uk-line px-4 py-2.5 text-sm text-uk-body">
            <span className="font-semibold text-uk-heading">{counts.all}</span> {counts.all === 1 ? "application" : "applications"}{" "}
            {f.dates.to ? "from" : "on"}{" "}
            <span className="font-semibold text-uk-heading">{formatPostedDate(f.dates.from)}</span>
            {f.dates.to && (
              <>
                {" "}to <span className="font-semibold text-uk-heading">{formatPostedDate(f.dates.to)}</span>
              </>
            )}
          </p>
        )}

        <form method="get" action={f.basePath} className="flex flex-wrap items-center gap-3 border-b border-uk-line p-4">
          {Object.entries(f.keep ?? {}).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {customSize(f) && <input type="hidden" name="per" value={String(f.pageSize)} />}
          {f.status !== "all" && <input type="hidden" name="status" value={f.status} />}
          {isNeedsActionKey(f.needs) && <input type="hidden" name="needs" value={f.needs} />}
          {!f.lockDates && f.dates.mode === "range" && <input type="hidden" name="mode" value="range" />}
          {!f.lockDates && f.dates.from && <input type="hidden" name="from" value={f.dates.from} />}
          {!f.lockDates && f.dates.to && <input type="hidden" name="to" value={f.dates.to} />}
          {hasColumns(f.columns) &&
            Object.entries(COLUMN_PARAMS).map(([k, param]) => {
              const v = f.columns?.[k as keyof ColumnFilters];
              return v ? <input key={param} type="hidden" name={param} value={v} /> : null;
            })}
          <label className="relative min-w-52 flex-1 basis-full">
            <span className="sr-only">Search applications</span>
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
            <input
              type="search"
              name="q"
              defaultValue={f.q}
              placeholder={showPosition ? "Search by name, email, phone, location or position" : "Search by name, email, phone or location"}
              className="h-10 w-full rounded-lg border border-input bg-transparent pl-9 pr-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
            />
          </label>
          {/* AI interview: minimum score (applies with Search / Enter), result, recording and sort (at once) */}
          <label className="flex items-center gap-2 text-sm text-uk-body">
            <span className="whitespace-nowrap">AI score from</span>
            {/* applies with Search / Enter, or when the box is left (as GrowthValley) */}
            <AiMinInput value={f.ai?.aiMin ?? ""} />
          </label>
          <AutoSubmitSelect
            id="ai-result"
            name="aiResult"
            value={f.ai?.aiResult ?? ""}
            label="AI interview result"
            options={[{ value: "", label: "Any AI result" }, ...Object.entries(AI_RESULT_FILTER_LABELS).map(([value, label]) => ({ value, label }))]}
          />
          <AutoSubmitSelect
            id="ai-recording"
            name="aiRecording"
            value={f.ai?.aiRecording ?? ""}
            label="AI interview recording"
            options={[{ value: "", label: "Recording: any" }, ...Object.entries(AI_RECORDING_FILTER_LABELS).map(([value, label]) => ({ value, label: `Recording: ${label.toLowerCase()}` }))]}
          />
          <AutoSubmitSelect
            id="app-sort"
            name="sort"
            value={f.ai?.sort === "ai_score" ? "ai_score" : ""}
            label="Sort"
            highlight={false}
            options={[{ value: "", label: APPLICATION_SORT_LABELS.newest }, { value: "ai_score", label: APPLICATION_SORT_LABELS.ai_score }]}
          />
          <button type="submit" className="h-10 rounded-lg border border-uk-line px-4 text-sm font-medium text-uk-body transition-colors hover:bg-uk-surface-2 hover:text-uk-heading">
            Search
          </button>
          {(f.q.trim() || hasAiFilters(f.ai) || f.ai?.sort) && (
            <Link href={listHref({ ...f, ai: undefined }, { q: null, page: 1 })} className="text-sm text-uk-muted hover:text-uk-heading">
              Clear
            </Link>
          )}
        </form>

        {!dbError && noneYet ? (
          <div className="p-10 text-center">
            <h2 className="font-heading text-lg font-semibold text-uk-heading">No applications yet</h2>
            <p className="mx-auto mt-1 max-w-lg text-sm text-uk-muted">
              When someone applies from the Careers page, the application appears here and HR gets an email.
            </p>
          </div>
        ) : items.length === 0 && (dbError || view !== "table") ? (
          // (the table shows its own "no match" row, keeping its filters in reach)
          <p className="p-8 text-center text-sm text-uk-muted">
            {dbError
              ? "No data."
              : f.lockDates && counts.all === 0 && !f.q.trim()
                ? isYesterday(f)
                  ? "No applications came in yesterday."
                  : "No applications have come in today yet. They appear here as soon as someone applies."
                : f.dates.from ? `No applications ${f.dates.to ? "between" : "on"} ${datesLabel(f.dates)} match these filters.` : "No applications match these filters."}
          </p>
        ) : (
          <>
            {view === "table" ? (
              <BulkProvider ids={items.map((a) => a.id)} names={Object.fromEntries(items.map((a) => [a.id, a.name]))} canEmail={canEmail}>
                <ApplicationsTable f={f} items={items} showPosition={showPosition} first={(page - 1) * f.pageSize + 1} />
              </BulkProvider>
            ) : (
              <ApplicationCards items={items} showPosition={showPosition} />
            )}

            <Pagination total={total} page={page} pageSize={f.pageSize} sizes={PAGE_SIZES_FOR[view]} defaultSize={DEFAULT_PAGE_SIZE[view]} noun="applications" />
          </>
        )}
      </section>
    </>
  );
}

/** Today's applications showing yesterday's (?day=yesterday). */
const isYesterday = (f: ListFilters) => !!f.lockDates && f.keep?.day === "yesterday";

/** The list's filters as address parameters, for Export. */
function exportFilters(f: ListFilters): Record<string, string> {
  const out: Record<string, string> = {};
  if (f.status !== "all") out.status = f.status;
  if (f.q.trim()) out.q = f.q.trim();
  if (f.dates.from) {
    out.from = f.dates.from;
    if (f.dates.to) {
      out.mode = "range";
      out.to = f.dates.to;
    }
  }
  for (const [k, param] of Object.entries(COLUMN_PARAMS)) {
    const v = f.columns?.[k as keyof ColumnFilters];
    if (v) out[param] = v;
  }
  if (isNeedsActionKey(f.needs)) out.needs = f.needs;
  Object.assign(out, aiParams(f.ai));
  return out;
}

/** Every role with its application count, for Export's role picker. */
export const exportRolesOf = (rows: RoleRow[]): ExportRole[] => rows.map((r) => ({ position: r.position, status: r.status, total: r.total }));
