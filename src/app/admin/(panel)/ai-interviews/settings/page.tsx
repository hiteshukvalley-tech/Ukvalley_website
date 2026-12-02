import Link from "@/components/site/intent-link";
import { CheckCircle2, CircleAlert, Pencil } from "lucide-react";
import { PageHeader } from "@/components/admin/page-header";
import { requireAdmin } from "@/lib/admin-session";
import { hasMailer } from "@/lib/mailer";
import { listCareersForAdmin } from "@/lib/careers-store";
import { API_URL } from "@/lib/site-origin";
import { aiConfigured, aiModel, isMockAi } from "@/lib/ai-interview/ai";
import { ensureIntegrationKeys, integrationKey } from "@/lib/integration-keys";
import { calendarStatus, googleConfigured } from "@/lib/ai-interview/google-calendar";
import { storageKind } from "@/lib/ai-interview/recordings";
import { getAiSettings, getJobOverride, listJobOverrides } from "@/lib/ai-interview/settings-store";
import { effectiveSettings } from "@/lib/ai-interview/types";
import { whatsappConfigured } from "@/lib/ai-interview/whatsapp";
import { Panel, fmt } from "../ui";
import { DisconnectGoogle } from "./disconnect-google";
import { RebuildModels } from "./rebuild-models";
import { modelCounts } from "@/lib/ai-interview/models-store";
import { MODEL_COLLECTIONS, type ModelKey } from "@/lib/ai-interview/models";
import { JobOverrideForm, SettingsForm, UseDefaultsButton } from "./settings-form";
import { speechProvider, voiceModelFor } from "@/lib/ai-interview/speech";
import { interviewBaseUrl } from "@/lib/ai-interview/notify";
import { fixedSetSlugs } from "@/lib/ai-interview/question-set-store";
import { PreviewButtons } from "./preview-modal";
import { QuestionSet } from "./question-set";
import { VoiceSample } from "./settings-extras";

export const metadata = { title: "AI interview settings" };
export const dynamic = "force-dynamic";

function Status({ ok, children }: { ok: boolean; children: React.ReactNode }) {
  return (
    <li className="flex items-start gap-2 text-sm">
      {ok ? <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" /> : <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-600" />}
      <span className="text-uk-body">{children}</span>
    </li>
  );
}

const code = "rounded bg-uk-surface-2 px-1 font-mono text-xs";

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ job?: string; google?: string }> }) {
  const me = await requireAdmin("ai-interviews");
  await ensureIntegrationKeys();
  const sp = await searchParams;
  // Keys are edited in Site settings → API keys (admins only).
  const keysLink = me.role === "admin" ? <a href="/admin/settings/api-keys" className="text-uk-blue hover:underline">API keys</a> : <>API keys (ask an admin)</>;
  const [{ settings, templates }, mail, cal, careers, overrides, fixedSets] = await Promise.all([getAiSettings(), hasMailer(), calendarStatus(), listCareersForAdmin(), listJobOverrides(), fixedSetSlugs()]);
  const voice = voiceModelFor(settings.language, settings);
  const deepgram = speechProvider() === "deepgram";
  const wa = templates.whatsapp;
  const counts = await modelCounts();
  const recStore = await storageKind();
  const job = careers.items.find((c) => c.slug === sp.job);
  const override = job ? await getJobOverride(job.slug) : null;
  const overridden = new Set(overrides.map((o) => o.careerSlug));
  // Links to this computer (a developer's .env.local): candidates elsewhere can't open them.
  const localLinks = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/i.test(interviewBaseUrl());
  // Plain http (not https): browsers refuse the camera and microphone there, so a video interview can't start (QA #27, #33).
  const httpLinks = !localLinks && /^http:\/\//i.test(interviewBaseUrl());

  return (
    <>
      <PageHeader
        title="AI interview settings"
        crumbs={[{ label: "AI interviews", href: "/admin/ai-interviews" }, { label: "Settings" }]}
        description="How first-round AI interviews work for every job. Each job can change these under “Settings per job” below. Changes apply to interviews sent from now on."
      />

      {sp.google === "connected" && <p role="status" className="mb-4 rounded-xl bg-emerald-500/10 px-4 py-3 text-sm text-emerald-800 dark:text-emerald-300">Google Calendar connected.</p>}
      {sp.google && sp.google !== "connected" && (
        <p role="alert" className="mb-4 rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
          {sp.google === "denied" ? "Google Calendar was not connected: access was not allowed on Google's page." : sp.google === "expired" ? "The Google sign-in took too long. Please connect again." : "Google Calendar could not be connected. Check the OAuth client's redirect address and try again."}
        </p>
      )}

      <div className="mx-auto max-w-5xl space-y-6">
        {/* A long page (QA): jump to a section. */}
        <nav aria-label="Sections of this page" className="sticky top-2 z-20 -mx-1 flex gap-1 overflow-x-auto rounded-xl border border-uk-line bg-uk-card/95 p-1.5 text-sm shadow-sm backdrop-blur">
          {[
            ["#settings-connections", "Connections"],
            ["#settings-onoff", "On / off"],
            ["#settings-interview", "Interview"],
            ["#settings-questions", "Questions"],
            ["#settings-sections", "Sections and scoring"],
            ["#settings-timezone", "Time zone"],
            ["#settings-reminders", "Reminders"],
            ["#settings-emails", "Email texts"],
            ["#settings-jobs", "Per job"],
          ].map(([href, label]) => (
            <a key={href} href={href} className="shrink-0 rounded-lg px-2.5 py-1.5 text-uk-body hover:bg-uk-surface-2 hover:text-uk-heading">{label}</a>
          ))}
        </nav>
        <div id="settings-connections" className="scroll-mt-24">
        <Panel title="Connections">
          <ul className="space-y-3">
            <Status ok={aiConfigured()}>
              <strong>AI (Claude API):</strong>{" "}
              {isMockAi() ? <>test mode: fixed questions and scores, not real. Switch AI mode to Live in {keysLink}.</> : aiConfigured() ? <>configured, model <span className={code}>{aiModel()}</span>.</> : <>add the Anthropic API key in {keysLink}.</>}
            </Status>
            <Status ok={mail}>
              <strong>Email:</strong> {mail ? "the company email (Settings → Connected services → Company email) sends interview emails." : "not configured: set up the company email (SMTP) in Settings → Connected services."}
            </Status>
            <Status ok={whatsappConfigured()}>
              <strong>WhatsApp (Meta WhatsApp Cloud API):</strong>{" "}
              {whatsappConfigured() ? <>configured. Delivery receipts: <span className={code}>{API_URL}/whatsapp/webhook</span></> : <>add the access token and phone number ID in {keysLink}; templates must be approved in WhatsApp Manager.</>}
              <span className="mt-1 block text-xs text-uk-muted">Templates: {wa.invite.name}, {wa.reminder.name}, {wa.rescheduled.name} ({wa.invite.language})</span>
            </Status>
            <Status ok={cal.connected && !cal.unreadable}>
              <strong>Google Calendar:</strong>{" "}
              {!googleConfigured() ? (
                <>add the OAuth client ID and secret in {keysLink}. Until then, invitations carry a calendar file.</>
              ) : cal.connected ? (
                <>
                  connected as {cal.email || "a Google account"} ({fmt(cal.connectedAt)}){cal.unreadable ? ": the saved token can't be read, connect again." : "."}
                  <span className="mt-2 flex gap-2">
                    {/* A route that redirects to Google, not a page: a plain link on purpose. */}
                    {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                    <a href="/admin/ai-interviews/settings/google/connect" className="text-uk-blue hover:underline">Reconnect</a>
                    <DisconnectGoogle />
                  </span>
                </>
              ) : (
                <>
                  not connected.{" "}
                  {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
                  <a href="/admin/ai-interviews/settings/google/connect" className="text-uk-blue hover:underline">Connect Google Calendar</a>
                  <span className="mt-1 block text-xs text-uk-muted">Redirect URI to register: <span className={code}>{API_URL}/admin/ai-interviews/settings/google/callback</span></span>
                </>
              )}
            </Status>
            <Status ok={recStore !== "gridfs"}>
              <strong>Recording storage:</strong> every piece encrypted, stored in {recStore === "s3" ? (me.role === "admin" ? `a private S3 bucket (${integrationKey("S3_RECORDINGS_BUCKET") || "bucket not set"})` : "a private S3 bucket") : recStore === "r2" ? "a private Cloudflare R2 bucket" : recStore === "disk" ? "the server disk (wiped on Render without a persistent disk)" : "MongoDB (GridFS): about 60–90 MB per interview, fills a small database plan quickly"} ({me.role === "admin" ? "Settings → File storage" : "set by an admin"}). Played only through the admin.
              {recStore === "gridfs" && (
                <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
                  New recordings go into the MongoDB database. A 512 MB plan is full after about 5–8 interviews, and then the whole site stops saving. Add a private Cloudflare R2 or Amazon S3 bucket in Settings → Connected services: once one is set up, new recordings go there automatically (or choose it in Settings → File storage).
                </span>
              )}
            </Status>
            <Status ok={deepgram}>
              <strong>Speech-to-text:</strong>{" "}
              {deepgram ? "Deepgram: spoken answers appear while the candidate speaks, in every browser." : <>the browser&apos;s own speech recognition (Chrome and Edge only, slower). Add a Deepgram key in {keysLink} for live text.</>}
            </Status>
            <Status ok={!!voice && settings.aiVoice !== false}>
              <strong>AI interviewer voice:</strong>{" "}
              {settings.aiVoice === false ? (
                <>off (Settings → Candidate interview page): the browser reads the questions and only the candidate is recorded.</>
              ) : voice ? (
                <>Deepgram voice <span className={code}>{voice}</span>, also in the recording. Candidates can choose &quot;Speak slower&quot; in the interview. Choose the voice under Candidate interview page (the server&apos;s <span className={code}>DEEPGRAM_VOICE_MODEL</span> is the fallback).<VoiceSample /></>
              ) : (
                <>without Deepgram (or for Hindi without a Hindi voice) the candidate&apos;s browser reads the questions. Add a Deepgram key for a clearer AI voice that is also in the recording.</>
              )}
            </Status>
            <Status ok={!localLinks && !httpLinks}>
              <strong>Candidate interview page:</strong> <span className={code}>{interviewBaseUrl()}/interview/…</span>
              {localLinks && (
                <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
                  This address only works on this computer, so candidates cannot open their links. On the live site it must be https://ukvalley.com: remove INTERVIEW_BASE_URL from .env.local (or Settings → Connected services → Interview link address).
                </span>
              )}
              {httpLinks && (
                <span className="mt-1 block text-xs font-medium text-amber-800 dark:text-amber-300">
                  This address is not https: browsers block the camera and microphone on plain http pages, so candidates can&apos;t start a video interview. Use the https address of the site.
                </span>
              )}
            </Status>
          </ul>
        </Panel>
        </div>

        <SettingsForm settings={settings} templates={templates} />

        <section id="settings-jobs" className="scroll-mt-24 overflow-hidden rounded-2xl border border-uk-line bg-uk-card">
          <div className="p-5 pb-3">
            <h2 className="font-heading text-lg font-semibold text-uk-heading">Settings per job</h2>
            <p className="mt-1 text-sm text-uk-muted">Turn AI interviews off for a role, or give it its own length, difficulty, sections, topics and a fixed question set. Same settings for several jobs? Use <Link href="/admin/ai-interviews/templates" className="text-uk-blue hover:underline">Interview templates</Link>.</p>
          </div>
          <ul className="divide-y divide-uk-line border-t border-uk-line">
            {careers.items.length === 0 && <li className="px-5 py-4 text-sm text-uk-muted">{careers.dbError ? "Job openings come from Careers once they are in the database." : "No job openings yet."}</li>}
            {careers.items.map((c) => {
              const o = overrides.find((x) => x.careerSlug === c.slug);
              return (
                <li key={c.slug} className={`flex flex-wrap items-center justify-between gap-3 px-5 py-3 ${job?.slug === c.slug ? "bg-uk-surface-2" : ""}`}>
                  <div className="min-w-0">
                    <p className="font-medium text-uk-heading">{c.role}</p>
                    <p className="text-xs text-uk-muted">
                      {c.published ? "Published" : c.closed ? "Closed" : "Draft"} · {!o ? "Default settings" : o.override.enabled === false ? "AI interviews off for this job" : "Own settings"}
                      {fixedSets.has(c.slug) && " · Fixed question set"}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <PreviewButtons small careerSlug={c.slug} jobTitle={c.role} />
                    <Link href={`?job=${c.slug}#job`} className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-uk-line px-2.5 text-xs font-medium text-uk-body hover:bg-uk-surface-2"><Pencil className="h-3.5 w-3.5" /> Edit</Link>
                    {overridden.has(c.slug) && <UseDefaultsButton careerSlug={c.slug} />}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      {job && (
        <section id="job" className="rounded-2xl border border-uk-line bg-uk-card p-5">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <h2 className="font-heading text-lg font-semibold text-uk-heading">Interview settings for {job.role}</h2>
            <PreviewButtons small careerSlug={job.slug} jobTitle={job.role} />
          </div>
          <div className="mb-6 rounded-xl border border-uk-line p-4">
            <QuestionSet key={job.slug} careerSlug={job.slug} />
          </div>
          <JobOverrideForm key={job.slug} careerSlug={job.slug} role={job.role} base={effectiveSettings(settings, override)} enabled={override?.enabled !== false} />
        </section>
      )}

        <Panel title="Data models">
          <p className="text-sm text-uk-muted">Each interview is also stored as separate records, kept up to date automatically (also readable through the HR API).</p>
          {counts ? (
            <ul className="mt-3 space-y-1 text-sm">
              {(Object.keys(MODEL_COLLECTIONS) as ModelKey[]).map((k) => (
                <li key={k} className="flex justify-between gap-3">
                  <span className={code}>{MODEL_COLLECTIONS[k]}</span>
                  <span className="tabular-nums text-uk-heading">{counts[k].toLocaleString("en-IN")}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2 text-xs text-uk-muted">Available once the database is connected.</p>
          )}
          {counts && <RebuildModels />}
        </Panel>

      </div>
    </>
  );
}
