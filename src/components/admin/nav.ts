import {
  LayoutDashboard, House, Settings, Wrench, Newspaper, Trophy, Boxes, Puzzle,
  Building2, /* UserPlus, */ MapPin, Users, MessageSquareQuote, Inbox, /* Image as ImageIcon, */
  ShieldCheck, DatabaseZap, Briefcase, HelpCircle, ListOrdered, Layers, Handshake,
  FolderKanban, Landmark, FileUser, PanelTop, PanelBottom, FileText, Menu, HeartHandshake, /* Mail, */ MailCheck, UserCog, CalendarCheck, CalendarClock, UserRound, ListChecks, Recycle, Bot, BarChart3, Table2, Video, BellRing, SlidersHorizontal, KeyRound, CalendarDays, Clock, LayoutTemplate, type LucideIcon,
} from "lucide-react";
import { HOME_SECTIONS } from "@/lib/home-schema";
import { canOpenPath, type Access } from "@/lib/admin-access";
import type { AdminRole } from "@/lib/admin-auth";

export type AdminNavLink = {
  label: string;
  href: string;
  icon?: LucideIcon;
  /** true = hidden from, and refused to, editors */
  adminOnly?: boolean;
  /** active only on this exact path (not its sub-pages) */
  exact?: boolean;
  /** a live count next to the link ("ai-inbox": interviews awaiting an HR decision) */
  badge?: "ai-inbox";
};

/** A sidebar entry: a link, or a main section that opens into sub-sections. */
export type AdminNavEntry = AdminNavLink & { icon: LucideIcon; children?: AdminNavLink[] };

/** "Pages & text": every page of a website section, edited section by section. */
const pagesLink = (slug: string): AdminNavLink => ({ label: "Pages & text", href: `/admin/texts/${slug}`, icon: FileText });

/**
 * The sidebar. "Website" mirrors the public site's main menu (Services,
 * Solutions, Work, Company, Hire, Insights): each section holds the lists it
 * manages (cards, articles, roles…) and "Pages & text", which lists all of its
 * pages for editing their text, buttons and images. What appears on every
 * page (main menu, header, footer) sits in Overview, beside the Home page.
 */
/**
 * A sidebar group. `step` numbers the hiring stages (as GrowthValley's HR
 * panel: 1 Job openings … 5 Candidate emails, then Hiring settings);
 * `section` is a heading shown once above the first group that carries it.
 */
export type AdminNavGroup = { group: string; items: AdminNavEntry[]; step?: number; section?: string; settings?: boolean };

export const adminNav: AdminNavGroup[] = [
  {
    group: "Overview",
    items: [
      { label: "Dashboard", href: "/admin", icon: LayoutDashboard, exact: true },
      {
        label: "Home page",
        href: "/admin/home",
        icon: House,
        children: [
          { label: "All sections & order", href: "/admin/home", exact: true },
          ...HOME_SECTIONS.map((s) => ({ label: s.label, href: `/admin/home/${s.key}` })),
          // every other line, button and image on the home page (Pages & text)
          { label: "All text & images", href: "/admin/texts?path=%2F" },
        ],
      },
      { label: "Main menu", href: "/admin/menu", icon: Menu },
      { label: "Header", href: "/admin/site/header", icon: PanelTop },
      { label: "Footer", href: "/admin/site/footer", icon: PanelBottom },
    ],
  },
  {
    group: "Website",
    items: [
      {
        label: "Services",
        href: "/admin/services",
        icon: Wrench,
        children: [{ label: "Service cards", href: "/admin/services", icon: Wrench }, pagesLink("services")],
      },
      {
        label: "Solutions",
        href: "/admin/solutions",
        icon: Puzzle,
        children: [{ label: "Solution cards", href: "/admin/solutions", icon: Puzzle }, pagesLink("solutions")],
      },
      {
        label: "Work",
        href: "/admin/case-studies",
        icon: FolderKanban,
        children: [
          { label: "Case studies", href: "/admin/case-studies", icon: Trophy },
          { label: "Products", href: "/admin/products", icon: Boxes },
          { label: "Industries", href: "/admin/industries", icon: Building2 },
          { label: "Tech stack", href: "/admin/tech-stack", icon: Layers },
          { label: "Testimonials", href: "/admin/testimonials", icon: MessageSquareQuote },
          pagesLink("work"),
        ],
      },
      {
        label: "Company",
        href: "/admin/team",
        icon: Landmark,
        children: [
          { label: "Team", href: "/admin/team", icon: Users },
          { label: "Process", href: "/admin/process", icon: ListOrdered },
          { label: "Engagement models", href: "/admin/engagement", icon: Handshake },
          { label: "Locations", href: "/admin/locations", icon: MapPin },
          { label: "FAQs", href: "/admin/faqs", icon: HelpCircle },
          pagesLink("company"),
        ],
      },
      // Our social impact page: its intro and event sections (add / edit / reorder / remove).
      // A top-level entry so it is easy to find, not hidden in the Company dropdown.
      { label: "Social impact", href: "/admin/pages/social-impact", icon: HeartHandshake },
      // Hire is hidden from the sidebar for now. The /admin/hire pages stay in
      // place; uncomment this entry (and UserPlus above) to show it again.
      // {
      //   label: "Hire",
      //   href: "/admin/hire",
      //   icon: UserPlus,
      //   children: [{ label: "Hire roles", href: "/admin/hire", icon: UserPlus }, pagesLink("hire")],
      // },
      {
        label: "Insights",
        href: "/admin/blog",
        icon: Newspaper,
        children: [{ label: "Articles", href: "/admin/blog", icon: Newspaper }, pagesLink("insights")],
      },
    ],
  },
  // Hiring: the HR pages step by step, in the order HR works (as on
  // GrowthValley's HR panel, lib/siteMap.js HIRING_FLOW). Only the most
  // specific link lights up, so the AI dashboard (/admin/ai-interviews) is exact.
  {
    group: "Job openings",
    section: "Hiring",
    step: 1,
    items: [
      { label: "Job openings", href: "/admin/careers", icon: Briefcase },
      { label: "Recycle openings", href: "/admin/careers/recycle", icon: Recycle },
    ],
  },
  {
    group: "Applications",
    section: "Hiring",
    step: 2,
    items: [
      { label: "Today's applications", href: "/admin/todays-applications", icon: CalendarCheck },
      { label: "Job applications", href: "/admin/applications", icon: FileUser },
      { label: "Application status", href: "/admin/applications/status", icon: ListChecks },
    ],
  },
  {
    group: "AI interview · Round 1",
    section: "Hiring",
    step: 3,
    items: [
      { label: "AI interviews", href: "/admin/ai-interviews/schedule", icon: Bot },
      { label: "Recordings", href: "/admin/ai-interviews/recordings", icon: Video },
      { label: "Compare AI scores", href: "/admin/ai-interviews/compare", icon: Table2 },
      { label: "Awaiting decision", href: "/admin/ai-interviews/inbox", icon: Inbox, badge: "ai-inbox" },
      { label: "AI dashboard", href: "/admin/ai-interviews", icon: BarChart3, exact: true },
    ],
  },
  {
    group: "Interviews · Round 2",
    section: "Hiring",
    step: 4,
    items: [
      { label: "Round 2 bookings", href: "/admin/bookings", icon: CalendarDays },
      { label: "Daily interviews", href: "/admin/interviews", icon: CalendarClock },
    ],
  },
  {
    group: "Candidate emails",
    section: "Hiring",
    step: 5,
    items: [
      { label: "Email logs", href: "/admin/email-logs", icon: MailCheck },
      // Ukvalley extra: AI interview invitations / reminders (email, WhatsApp) and their delivery.
      { label: "AI notifications", href: "/admin/ai-interviews/notifications", icon: BellRing },
    ],
  },
  {
    group: "Hiring settings",
    section: "Hiring",
    settings: true,
    items: [
      { label: "AI interview settings", href: "/admin/ai-interviews/settings", icon: SlidersHorizontal },
      { label: "Interview templates", href: "/admin/ai-interviews/templates", icon: LayoutTemplate },
      { label: "Round 2 booking settings", href: "/admin/booking-settings", icon: Clock },
    ],
  },
  {
    group: "System",
    items: [
      { label: "Leads", href: "/admin/leads", icon: Inbox },
      // Media is hidden from the sidebar for now. The /admin/media pages and
      // the upload route stay in place (the Home page editor uploads through
      // it); uncomment this line (and ImageIcon above) to show it again.
      // { label: "Media", href: "/admin/media", icon: ImageIcon },
      { label: "Site settings", href: "/admin/settings", icon: Settings, adminOnly: true, exact: true },
      { label: "API keys", href: "/admin/settings/api-keys", icon: KeyRound, adminOnly: true },
      // The HR mail server is now edited in Site settings, and each user's own
      // in Settings below; /admin/settings/email redirects to Site settings.
      // { label: "Email (SMTP)", href: "/admin/settings/email", icon: Mail, adminOnly: true },
      { label: "Users", href: "/admin/users", icon: ShieldCheck, adminOnly: true },
      { label: "Migration", href: "/admin/migration", icon: DatabaseZap, adminOnly: true },
      // Every user's own profile (name, photo, contact, qualification) and settings
      // (own email SMTP, password) — admins and team members alike.
      { label: "My profile", href: "/admin/profile", icon: UserRound },
      { label: "Settings", href: "/admin/account", icon: UserCog },
    ],
  },
];

/**
 * Whether this user may see a link: team members only get the sections ticked
 * for them in Admin → Users, and never admin-only pages (proxy.ts and the
 * pages' own checks refuse them too).
 */
export function canSeeLink(role: AdminRole, access: Access, link: AdminNavLink): boolean {
  return (!link.adminOnly || role === "admin") && canOpenPath(role, access, link.href);
}

/** A panel section the top-bar search can jump to. */
export type NavTarget = { label: string; href: string; parent: string; icon?: LucideIcon };

/** Every sidebar link this user may open, once each (a dropdown's own entry is skipped when a child has its address). */
export function navTargets(role: AdminRole, access: Access): NavTarget[] {
  const out: NavTarget[] = [];
  const seen = new Set<string>();
  const add = (t: NavTarget) => {
    if (seen.has(t.href)) return;
    seen.add(t.href);
    out.push(t);
  };
  for (const g of adminNav) {
    for (const item of g.items) {
      if (item.children) {
        for (const c of item.children) if (canSeeLink(role, access, c)) add({ label: c.label, href: c.href, parent: item.label, icon: c.icon ?? item.icon });
      } else if (canSeeLink(role, access, item)) add({ label: item.label, href: item.href, parent: g.group, icon: item.icon });
    }
  }
  return out;
}

/** Whether `pathname` is this link's page (or one of its sub-pages). */
export function isActive(link: AdminNavLink, pathname: string): boolean {
  // The admin proxy lowercases addresses (/admin/home/caseStudies -> /casestudies), so compare ignoring case.
  const here = pathname.toLowerCase();
  const href = link.href.toLowerCase();
  return link.exact ? here === href : here === href || here.startsWith(`${href}/`);
}
