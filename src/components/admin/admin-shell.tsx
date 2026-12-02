"use client";

import { Suspense, useEffect, useRef, useState } from "react";
import Link from "@/components/site/intent-link";
import { usePathname } from "next/navigation";
import { ChevronDown, Menu, X, ExternalLink, Settings } from "lucide-react";
import { ThemeToggle } from "@/components/site/theme-toggle";
import { GlobalSearch } from "./global-search";
import { NotificationBell } from "./notification-bell";
import { InterviewReminder } from "./interview-reminder";
import { UserMenu } from "./user-menu";
import { adminNav, canSeeLink, isActive, type AdminNavEntry, type AdminNavLink } from "./nav";
import { Toaster } from "./toast";
import { ConfirmHost } from "./confirm-dialog";
import { BackButton } from "./back-button";
import type { AdminRole } from "@/lib/admin-auth";
import { canUseArea, hrPanelAllows, isHrMember, type Access } from "@/lib/admin-access";
import { roleLabel } from "@/lib/users-validation";
import { firstName } from "@/lib/profile-validation";
import { cn } from "@/lib/utils";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";

function Brand({ hr = false }: { hr?: boolean }) {
  return (
    <Link href="/admin" className="flex flex-col gap-1" aria-label={`Ukvalley Technologies ${hr ? "HR" : "admin"} panel home`}>
      {/* the official logo (public/brand, built by scripts/build-brand-assets.mjs) */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={OFFICIAL_LOGO} alt="Ukvalley Technologies" className="h-10 w-auto max-w-[11rem] object-contain object-left" />
      <span className="pl-0.5 text-[11px] font-semibold uppercase tracking-[0.2em] text-uk-muted">{hr ? "HR panel" : "Admin panel"}</span>
    </Link>
  );
}

const linkBase = "flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors";
const linkActive = "bg-uk-blue text-uk-white shadow-glow-blue-sm";
const linkIdle = "text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading";

/** The sub-section link for this page: of the ones that match, the one with the longest address. */
function mostSpecific(links: AdminNavLink[], pathname: string): AdminNavLink | undefined {
  return links
    .filter((l) => isActive(l, pathname))
    .reduce<AdminNavLink | undefined>((best, l) => (!best || l.href.length > best.href.length ? l : best), undefined);
}

/** A main section that opens into its sub-sections. */
function NavSection({
  entry, pathname, open, onToggle, onNavigate,
}: {
  entry: AdminNavEntry & { children: AdminNavLink[] };
  pathname: string;
  /** whether this section's dropdown is open (only one is, at a time) */
  open: boolean;
  onToggle: () => void;
  onNavigate?: () => void;
}) {
  const holdsActive = entry.children.some((c) => isActive(c, pathname));
  const Icon = entry.icon;
  const listId = `nav-${entry.label.toLowerCase().replace(/\s+/g, "-")}`;
  return (
    <li>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        aria-controls={listId}
        className={cn(linkBase, "w-full", holdsActive ? "text-uk-heading" : linkIdle)}
      >
        <Icon className={cn("h-4 w-4", holdsActive && "text-uk-blue")} />
        <span className="flex-1 text-left">{entry.label}</span>
        <ChevronDown className={cn("h-4 w-4 text-uk-muted transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul id={listId} className="mb-1 ml-5 mt-0.5 space-y-0.5 border-l border-uk-line pl-2">
          {entry.children.map((child) => {
            // Only the most specific match lights up: on /admin/applications/status,
            // "Application status", not also "Job applications" (/admin/applications).
            const active = child === mostSpecific(entry.children, pathname);
            const ChildIcon = child.icon;
            return (
              <li key={child.href + child.label}>
                <Link
                  href={child.href}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={cn(linkBase, "py-1.5 text-[13px]", active ? linkActive : linkIdle)}
                >
                  {ChildIcon && <ChildIcon className="h-3.5 w-3.5" />}
                  {child.label}
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </li>
  );
}

/**
 * The "Awaiting decision" count for the sidebar badge (as in GrowthValley):
 * refreshed every minute, on every page change, and when a decision is saved
 * (the "ai-inbox-changed" event). Null while unknown or without access.
 */
function useAiInboxCount(enabled: boolean, pathname: string): number | null {
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (!enabled) return;
    let alive = true;
    const load = () =>
      fetch("/admin/api/ai-interviews/inbox-count", { cache: "no-store" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: { ok?: boolean; data?: { count?: number } } | null) => {
          if (alive && j?.ok && typeof j.data?.count === "number") setCount(j.data.count);
        })
        .catch(() => {});
    void load();
    const timer = setInterval(load, 60_000);
    window.addEventListener("ai-inbox-changed", load);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("ai-inbox-changed", load);
    };
  }, [enabled, pathname]);
  return enabled ? count : null;
}

function NavList({ role, access, hrPanel = false, onNavigate }: { role: AdminRole; access: Access; hrPanel?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const inboxCount = useAiInboxCount(canUseArea(role, access, "ai-interviews"), pathname);
  // Which section's dropdown is open: one at a time. Opening another section,
  // or going to any other tab, closes the previous one.
  const sectionHolding = (path: string) =>
    adminNav.flatMap((g) => g.items).find((i) => i.children?.some((c) => isActive(c, path)))?.label ?? null;
  const [openSection, setOpenSection] = useState<string | null>(() => sectionHolding(pathname));
  const [seenPath, setSeenPath] = useState(pathname);
  if (pathname !== seenPath) {
    // Navigated: show the section the new page belongs to (none for a plain tab).
    setSeenPath(pathname);
    setOpenSection(sectionHolding(pathname));
  }
  // The HR panel shows only Dashboard, the hiring steps and System (My profile, Settings).
  const allowed = (l: AdminNavLink) => canSeeLink(role, access, l) && (!hrPanel || hrPanelAllows(l.href));
  const groups = adminNav
    .map((g) => ({
      ...g,
      items: g.items
        .map((i) => (i.children ? { ...i, children: i.children.filter(allowed) } : i))
        // a dropdown with nothing left in it disappears
        .filter((i) => (i.children ? i.children.length > 0 : allowed(i))),
    }))
    .filter((g) => g.items.length > 0);
  // Plain links: only the most specific match lights up, across every group
  // (on /admin/applications/status, "Application status", not "Job applications").
  const activeHref = mostSpecific(groups.flatMap((g) => g.items.filter((i) => !i.children)), pathname)?.href;
  return (
    <nav aria-label="Admin" className="flex-1 space-y-6 overflow-y-auto px-3 py-4">
      {groups.map((g, gi) => {
        const here = g.items.some((i) => !i.children && i.href === activeHref);
        const firstOfSection = !!g.section && groups[gi - 1]?.section !== g.section;
        return (
        <div key={g.group} data-step={g.step} className={cn(g.section && !firstOfSection && "-mt-4")}>
          {firstOfSection && (
            <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-uk-muted">{g.section}</p>
          )}
          {g.section ? (
            // A hiring step: its number (or a cog for the settings) and name, as on GrowthValley's HR panel
            <p className={cn("flex items-center gap-2 px-3 pb-0.5 pt-1 text-[11px] font-semibold uppercase tracking-wider", here ? "text-uk-blue" : "text-uk-muted")}>
              {g.step ? (
                <span aria-hidden="true" className={cn("grid h-[18px] w-[18px] shrink-0 place-items-center rounded-full text-[10px] font-bold", here ? "bg-uk-blue text-uk-white" : "bg-uk-surface-2 text-uk-body")}>
                  {g.step}
                </span>
              ) : (
                <Settings className="h-3.5 w-3.5" />
              )}
              <span>
                {g.step ? <span className="sr-only">Step {g.step}: </span> : null}
                {g.group}
              </span>
            </p>
          ) : (
            <p className="px-3 pb-2 text-[11px] font-semibold uppercase tracking-[0.14em] text-uk-muted">
              {g.group}
            </p>
          )}
          <ul className="space-y-0.5">
            {g.items.map((item) => {
              if (item.children?.length) {
                return (
                  <NavSection
                    key={item.label}
                    entry={{ ...item, children: item.children }}
                    pathname={pathname}
                    open={openSection === item.label}
                    onToggle={() => setOpenSection(openSection === item.label ? null : item.label)}
                    onNavigate={onNavigate}
                  />
                );
              }
              const active = item.href === activeHref;
              const Icon = item.icon;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={() => {
                      setOpenSection(null);
                      onNavigate?.();
                    }}
                    aria-current={active ? "page" : undefined}
                    className={cn(linkBase, g.section && "py-1.5", active ? linkActive : linkIdle)}
                  >
                    <Icon className="h-4 w-4" />
                    <span className="flex-1">{item.label}</span>
                    {item.badge === "ai-inbox" && !!inboxCount && (
                      <span
                        className={cn("min-w-5 rounded-full px-1.5 text-center text-[11px] font-bold tabular-nums", active ? "bg-uk-white/25 text-uk-white" : "bg-uk-blue text-uk-white")}
                        aria-label={`${inboxCount} awaiting a decision`}
                        title={`${inboxCount} AI interview(s) awaiting your decision`}
                      >
                        {inboxCount > 99 ? "99+" : inboxCount}
                      </span>
                    )}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        );
      })}
    </nav>
  );
}

export function AdminShell({
  children,
  notices,
  user,
  panel = "admin",
}: {
  children: React.ReactNode;
  /** notes shown above "Go back" on every page (email health, storage), as GrowthValley's banners */
  notices?: React.ReactNode;
  /** "hr" when signed in at /hr: the HR panel (only the hiring sections) */
  panel?: "admin" | "hr";
  user: { email: string; role: AdminRole; access?: string[]; title?: string; name?: string; photo?: string };
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  // The dashboard has its own, larger welcome.
  const onDashboard = pathname === "/admin";
  const hrPanel = panel === "hr";
  const hrBrand = hrPanel || isHrMember(user.role, user.access);
  // Phone menu: closes on a page change and with Esc; focus moves into it and stays there (as on GrowthValley).
  const [menuPath, setMenuPath] = useState(pathname);
  if (menuPath !== pathname) {
    setMenuPath(pathname);
    setOpen(false);
  }
  const drawerRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!open) return;
    const el = drawerRef.current;
    const focusable = () => Array.from(el?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? []);
    focusable().find((f) => f.tagName === "A")?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        return;
      }
      if (e.key !== "Tab") return;
      const items = focusable();
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <div className="min-h-screen bg-uk-surface text-uk-body">
      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col border-r border-uk-line bg-uk-card lg:flex">
        <div className="border-b border-uk-line px-5 py-4">
          <Brand hr={hrBrand} />
        </div>
        <NavList role={user.role} access={user.access} hrPanel={hrPanel} />
      </aside>

      {/* Mobile drawer */}
      {open && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <button
            aria-label="Close menu"
            className="absolute inset-0 bg-black/50"
            onClick={() => setOpen(false)}
          />
          <aside ref={drawerRef} role="dialog" aria-modal="true" aria-label="Menu" className="absolute inset-y-0 left-0 flex w-72 max-w-[85vw] flex-col border-r border-uk-line bg-uk-card">
            <div className="flex items-center justify-between border-b border-uk-line px-5 py-4">
              <Brand hr={hrBrand} />
              <button
                aria-label="Close menu"
                onClick={() => setOpen(false)}
                className="rounded-lg p-1.5 text-uk-muted hover:bg-uk-surface-2"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <NavList role={user.role} access={user.access} hrPanel={hrPanel} onNavigate={() => setOpen(false)} />
          </aside>
        </div>
      )}

      <div className="lg:pl-64">
        <header className="sticky top-0 z-20 flex h-16 items-center gap-3 border-b border-uk-line bg-uk-card/90 px-4 backdrop-blur sm:px-6">
          <button
            aria-label="Open menu"
            onClick={() => setOpen(true)}
            className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-uk-line text-uk-muted hover:bg-uk-surface-2 lg:hidden"
          >
            <Menu className="h-4 w-4" />
          </button>
          {/* Welcome: the name from My profile (else the email's name part) */}
          <p className={cn("hidden min-w-0 truncate text-sm text-uk-muted", !onDashboard && "xl:block")}>
            Welcome, <span className="font-semibold text-uk-heading">{firstName(user.name, user.email)}</span>! Have a good day.
          </p>
          {/* every user: searches the sections they may open (page text only with "Pages & text") */}
          {/* useSearchParams (the box shows the search on its results page) needs a Suspense boundary */}
          <Suspense fallback={<div className="min-w-0 max-w-xl flex-1" />}>
            <GlobalSearch role={user.role} access={user.access} hrPanel={hrPanel} canTexts={!hrPanel && canUseArea(user.role, user.access, "texts")} />
          </Suspense>
          <div className="flex-1" />
          <Link
            href="/"
            target="_blank"
            className="hidden items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium text-uk-muted hover:bg-uk-surface-2 hover:text-uk-heading sm:inline-flex"
          >
            View site <ExternalLink className="h-3.5 w-3.5" />
          </Link>
          <ThemeToggle />
          {/* new applications, today's interviews and applicants' emails to HR */}
          {canUseArea(user.role, user.access, "applications") ? <NotificationBell /> : null}
          {/* popup + desktop notification 30 minutes before each of today's interviews */}
          {canUseArea(user.role, user.access, "applications") ? <InterviewReminder /> : null}
          {/* the user's name: opens My profile, Settings and Sign out */}
          <UserMenu switchTo={user.role === "admin" ? (hrPanel ? "admin" : "hr") : undefined} name={user.name} email={user.email} photo={user.photo} badge={user.title || roleLabel[user.role]} />
        </header>
        {/* A page holding a wide table ([data-wide]) gets the full width */}
        <main id="main" data-admin="" className="mx-auto w-full max-w-6xl px-4 py-8 sm:px-6 has-[[data-wide]]:max-w-none">
          {notices}
          {/* every page: back to the previous panel page (or one level up) */}
          <BackButton />
          {children}
        </main>
      </div>
      <Toaster />
      <ConfirmHost />
    </div>
  );
}
