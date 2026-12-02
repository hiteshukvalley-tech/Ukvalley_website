import Link from "@/components/site/intent-link";
import { ArrowRight, MailX } from "lucide-react";
import type { AdminRole } from "@/lib/admin-auth";
import { canManageKeys, canUseArea, type Access } from "@/lib/admin-access";
import { emailHealth, undeliveredInvites } from "@/lib/email-health";
import { mailboxSourceText } from "@/lib/email-health-shared";
import { ResendInvitesButton } from "./resend-invites-button";
import { panelStorageAlert } from "@/lib/storage-usage";
import { StorageNote } from "./storage-note";

// The notes at the top of every panel page (GrowthValley's EmailHealthBanner
// and the "storage almost full" note): red while the automatic emails keep
// failing, amber when the company mailbox was changed since (Settings →
// Connected services → Company email) and the next automatic email will tell;
// and when the database is filling up. Nothing otherwise.

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hour12: true }) : "";

export async function PanelNotices({ role, access }: { role: AdminRole; access: Access; hrPanel?: boolean }) {
  const aiAccess = canUseArea(role, access, "ai-interviews");
  const [h, storage, missed] = await Promise.all([emailHealth(), panelStorageAlert(), aiAccess ? undeliveredInvites() : Promise.resolve([])]);
  const failing = h?.status === "failing";
  const waiting = h?.status === "waiting";
  // Some candidates never got their AI interview link (shown also while the mailbox fails, as on GrowthValley).
  const hasMissed = missed.length > 0;
  // The mailbox works again, but some candidates never got their AI interview link.
  const worksAgain = !!h && !failing && !waiting && hasMissed;
  // Who can fix the company email: admins only (Settings → Connected services → Company email).
  const canFix = role === "admin" || canManageKeys(role, access);
  // The company email is a service under Connected services in Settings (both panels), as on GrowthValley.
  const fixHref = "/admin/account#integration-smtp";
  const logs = canUseArea(role, access, "applications");
  if (!failing && !waiting && !worksAgain && !storage) return null;

  return (
    <div className="mb-4 space-y-3">
      {h && (failing || waiting || worksAgain) && (
        <div
          role="alert"
          data-testid="email-health"
          className={`flex items-start gap-3 rounded-xl border px-4 py-3 text-sm ${failing ? "border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-200" : "border-amber-500/40 bg-amber-500/10 text-amber-900 dark:text-amber-100"}`}
        >
          <MailX className="mt-0.5 h-5 w-5 shrink-0" />
          <div className="min-w-0 flex-1 space-y-1.5">
            {failing ? (
              <>
                <p className="font-semibold">Automatic emails are not being sent{h.since ? ` since ${fmt(h.since)}` : ""}</p>
                <p>{h.failedCount} email(s) failed (thank-you emails, HR notices, AI interview invitations and reminders, Round 2 booking emails). {h.advice}</p>
                <p data-testid="email-health-where">
                  The company mailbox in use is <strong>{h.mailbox || "not set"}</strong>
                  {mailboxSourceText(h.mailboxSource)}. Save the new mailbox under{" "}
                  <strong>Settings → Connected services → Company email</strong>, not under “Your email (SMTP)” at the top of Settings: that one is only for the emails you send yourself.
                  {!canFix && " Ask an admin to fix it."}
                </p>
              </>
            ) : worksAgain ? (
              <p className="font-semibold">The company mailbox works again</p>
            ) : (
              <>
                <p className="font-semibold">Company email changed: waiting for the next automatic email</p>
                <p>
                  The company mailbox was changed on {fmt(h.mailboxChangedAt)} (now <strong>{h.mailbox}</strong>), after the last failed email. This note goes away when the
                  next automatic email is sent. Use <strong>Test</strong> on the company email to check it now.
                </p>
              </>
            )}
            {hasMissed && (
              <p>
                <strong>{missed.length}</strong> candidate(s) with an open AI interview never received the invitation email{failing ? ", so they cannot take it" : ""}.
                {failing ? " Fix the mailbox first, then send the invitations again here." : " Send them again now (deadlines ending within a day get 2 more days)."}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-0.5">
              {aiAccess && hasMissed && !failing && <ResendInvitesButton count={missed.length} />}
              {canFix && !worksAgain && (
                <Link href={fixHref} data-testid="fix-company-email" className="inline-flex items-center gap-1 font-semibold underline">
                  {waiting ? "Check the company email" : "Fix the company email"} <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
              {logs && (
                <Link href="/admin/email-logs" className="inline-flex items-center gap-1 font-semibold underline">
                  Email logs <ArrowRight className="h-3.5 w-3.5" />
                </Link>
              )}
            </div>
          </div>
        </div>
      )}
      {storage && <StorageNote level={storage.level} message={storage.message} canOpenSettings={canManageKeys(role, access)} />}
    </div>
  );
}
