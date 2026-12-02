import { ThemeToggle } from "@/components/site/theme-toggle";
import type { Metadata } from "next";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { CheckCircle2 } from "lucide-react";
import { getSession } from "@/lib/admin-session";
import { AutoDismiss } from "@/components/admin/auto-dismiss";
import { LoginForm } from "./login-form";
import { RESET_EMAIL_COOKIE, panelName, readPanel, safeNext } from "@/lib/panel-access";

type Props = { searchParams: Promise<{ reset?: string; panel?: string; next?: string }> };

// The browser tab names the panel: "Sign in | Ukvalley HR" on the HR sign-in (/hr), as the panel's pages do.
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const hr = readPanel((await searchParams).panel) === "hr";
  return { title: hr ? "Sign in | Ukvalley HR" : "Sign in | Ukvalley Admin", robots: { index: false, follow: false } };
}

export default async function LoginPage({ searchParams }: Props) {
  const { reset, panel: panelParam, next: nextParam } = await searchParams;
  // Back to the page that asked for sign-in (with its query), as on GrowthValley.
  const next = safeNext(nextParam);
  if (await getSession()) redirect(next);
  // Opened through /hr (the HR panel address): HR wording, and only admins and HR accounts may sign in.
  const panel = readPanel(panelParam);
  const hr = panel === "hr";
  // After a password reset the email is filled in (short-lived cookie set by Forgot password).
  const resetEmail = reset === "1" ? ((await cookies()).get(RESET_EMAIL_COOKIE)?.value ?? "") : "";
  return (
    <main className="relative flex min-h-screen items-center justify-center bg-uk-surface px-4 py-12">
      {/* light / dark, as on GrowthValley's sign-in pages */}
      <div className="fixed right-4 top-4 z-10"><ThemeToggle /></div>
      <div className="pointer-events-none absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-uk-blue/15 blur-[100px]" aria-hidden />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={OFFICIAL_LOGO} alt="Ukvalley Technologies" className="h-16 w-auto max-w-[16rem] object-contain" />
          <h1 className="font-heading text-2xl font-bold text-uk-heading">{hr ? "HR sign in" : "Admin sign in"}</h1>
          <p className="text-sm text-uk-muted">Ukvalley Technologies {panelName(panel)}</p>
        </div>
        <div className="rounded-2xl border border-uk-line bg-uk-card p-6 shadow-sm sm:p-8">
          {reset === "1" && (
            <AutoDismiss>
            <p role="status" className="mb-5 flex items-start gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-700 dark:text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              Password changed. Sign in with your new password.
            </p>
            </AutoDismiss>
          )}
          <LoginForm panel={panel} next={next === "/admin" ? "" : next} defaultEmail={resetEmail.slice(0, 200)} />
        </div>
      </div>
    </main>
  );
}
