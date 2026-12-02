import { HardDrive, Info, KeyRound, Lock, Mail, ShieldCheck, Sparkles, Trash2, UserRound } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { SmtpSection } from "@/components/admin/smtp/smtp-section";
import { ENV_USER_ID } from "@/lib/admin-auth";
import { requireAdmin } from "@/lib/admin-session";
import { roleNameOf } from "@/lib/users-validation";
import { canManageKeys, canUseArea } from "@/lib/admin-access";
import { ApiKeysSection } from "../settings/api-keys/section";
import { PasswordForm } from "./password-form";
import { accessSummary } from "@/lib/panel-access";
import { aiStatus } from "@/lib/ai-keys";
import { AiSection } from "./ai-section";
import { StorageSection } from "./storage-section";
import { CleanupSection } from "./cleanup-section";
import { RecordingKeysSection } from "./recording-keys-section";
import { HashHighlight } from "@/components/admin/hash-highlight";

export const metadata = { title: "Settings" };
export const dynamic = "force-dynamic";

/**
 * Every user's own settings (admins and team members alike): their account,
 * their own mail server for the emails they send, and their password.
 */
export default async function AccountPage() {
  const me = await requireAdmin();
  const isOwner = me.id === ENV_USER_ID;
  const canEdit = canManageKeys(me.role, me.access);
  const canCleanup = canEdit && canUseArea(me.role, me.access, "applications");
  // Company settings (keys, mailbox, storage, encryption) only reach admins (QA, security).
  const ai = canEdit ? await aiStatus() : null;

  return (
    <>
      <PageHeader
        title="Settings"
        crumbs={[{ label: "Settings" }]}
        description={canEdit ? "Your account, your own email (SMTP) settings, the AI assistant keys, where résumés and recordings are saved (file storage), the connected services (company email, recording storage, WhatsApp, Google Calendar, speech-to-text) and your password." : "Your account, your own email (SMTP) settings and your password."}
      />

      {/* A #link (e.g. #integration-smtp from the email note) scrolls to its section and rings it briefly, as on GrowthValley. */}
      <HashHighlight />
      {/* Jump links: this page holds several separate forms. */}
      <nav aria-label="On this page" className="mb-6 flex flex-wrap gap-2">
        {[
          { href: "#smtp", label: "Your email (SMTP)", icon: Mail },
          ...(canEdit
            ? [
                { href: "#ai", label: "AI assistant", icon: Sparkles },
                { href: "#storage", label: "File storage", icon: HardDrive },
                ...(canCleanup ? [{ href: "#cleanup", label: "Automatic file clean-up", icon: Trash2 }] : []),
                { href: "#recording-keys", label: "Recording encryption keys", icon: ShieldCheck },
                { href: "#integration-smtp", label: "Company email (SMTP)", icon: Mail },
                { href: "#api-keys", label: "Connected services", icon: KeyRound },
              ]
            : []),
          { href: "#password", label: "Password", icon: UserRound },
        ].map((l) => (
          <a
            key={l.href}
            href={l.href}
            className="inline-flex items-center gap-1.5 rounded-full border border-uk-line bg-uk-card px-3 py-1.5 text-sm font-medium text-uk-body transition-colors hover:border-uk-blue hover:text-uk-blue"
          >
            <l.icon className="h-4 w-4" /> {l.label}
          </a>
        ))}
      </nav>

      <section className="mb-10 rounded-2xl border border-uk-line bg-uk-card p-6">
        <dl className="grid gap-4 sm:grid-cols-2">
          <div>
            <dt className="text-sm font-medium text-uk-muted">Email</dt>
            <dd className="mt-1 break-all text-sm text-uk-heading">{me.email}</dd>
          </div>
          <div>
            <dt className="text-sm font-medium text-uk-muted">Role</dt>
            <dd className="mt-1 text-sm text-uk-heading">
              {/* The job title shown in the top bar (Admin → Users), then the access level: one name everywhere. */}
              {isOwner ? "Owner (admin)" : me.title || roleNameOf(me.role, me.access)}
              <span className="block text-xs text-uk-muted">{!isOwner && me.title ? `${roleNameOf(me.role, me.access)} access · ` : ""}{accessSummary(me.role, me.access)}</span>
            </dd>
          </div>
        </dl>
      </section>

      <SmtpSection
        scope={{ kind: "user", userId: me.id }}
        testTo={me.email}
        who="You"
        title="Your email (SMTP)"
        description="Your own mail server. Status emails and manual emails you send to applicants go out through it, from your address, and replies come back to you. Leave it empty to send through the company email (Connected services)."
        note={
          <>
            Only for the emails <strong>you</strong> send. The automatic emails (application notices, thank-yous, Round 2 booking emails, password codes) use the{" "}
            {canEdit ? <a href="#integration-smtp" className="font-semibold underline">company email (SMTP) under Connected services below</a> : "company email (SMTP), set by an admin"}.
          </>
        }
      />

      {canEdit && ai ? (
        <>
          {/* AI assistant: several saved Claude keys, one in use, model and automatic fallback. Admins only. */}
          <AiSection ai={ai} canEdit />

          {/* File storage: how full the database is and where résumés and recordings are. */}
          <StorageSection canEdit me={me} />

          {/* Automatic file clean-up (GrowthValley's FileCleanupSettings): admins; OFF until switched on. */}
          <CleanupSection show={canCleanup} />

          {/* Recording encryption keys (the key ring): the key can change without older recordings becoming unreadable. */}
          <RecordingKeysSection canEdit />

          {/* Connected services (company mailbox, Deepgram, Google Calendar, WhatsApp, recordings): add, replace, remove and test. */}
          <div className="mt-12 border-t border-uk-line pt-10">
            <ApiKeysSection />
          </div>
        </>
      ) : (
        <section id="company-settings" className="mt-12 border-t border-uk-line pt-10">
          <p className="flex items-start gap-2 rounded-lg bg-uk-surface-2 px-4 py-3 text-sm text-uk-body">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" />
            <span>The company settings (AI assistant keys, company email, file storage, recording encryption keys and connected services) are managed by an admin. Ask an admin if something there needs changing.</span>
          </p>
        </section>
      )}

      <div id="password" className="mt-12 scroll-mt-24 border-t border-uk-line pt-10">
        <h2 className="mb-6 font-heading text-xl font-semibold text-uk-heading">Password</h2>
        {isOwner ? (
          <div className="flex items-start gap-2 rounded-xl border border-uk-line bg-uk-card px-4 py-3 text-sm text-uk-body">
            <Info className="mt-0.5 h-4 w-4 shrink-0 text-uk-blue" />
            <span>
              This is the owner account. Its password is set by <code>ADMIN_PASSWORD</code> in the server environment. To change it, use <strong>Forgot password?</strong> on the sign-in page (a code is emailed to you), or change <code>ADMIN_PASSWORD</code>, which also cancels a password set that way.
            </span>
          </div>
        ) : (
          <PasswordForm />
        )}
      </div>
    </>
  );
}
