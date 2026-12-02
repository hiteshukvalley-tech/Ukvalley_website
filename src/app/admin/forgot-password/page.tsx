import { ThemeToggle } from "@/components/site/theme-toggle";
import type { Metadata } from "next";
import { OFFICIAL_LOGO } from "@/lib/site-content-schema";
import { ForgotForm } from "./forgot-form";
import { panelName, readPanel } from "@/lib/panel-access";

type Props = { searchParams: Promise<{ panel?: string }> };

// The browser tab names the panel, as on the sign-in page: "Forgot password | Ukvalley HR" from the HR sign-in (/hr).
export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const hr = readPanel((await searchParams).panel) === "hr";
  return { title: hr ? "Forgot password | Ukvalley HR" : "Forgot password | Ukvalley Admin", robots: { index: false, follow: false } };
}

export default async function ForgotPasswordPage({ searchParams }: Props) {
  const panel = readPanel((await searchParams).panel);
  return (
    <main className="relative flex min-h-screen items-center justify-center bg-uk-surface px-4 py-12">
      {/* light / dark, as on GrowthValley's sign-in pages */}
      <div className="fixed right-4 top-4 z-10"><ThemeToggle /></div>
      <div className="pointer-events-none absolute left-1/2 top-1/3 h-72 w-72 -translate-x-1/2 rounded-full bg-uk-blue/15 blur-[100px]" aria-hidden />
      <div className="relative w-full max-w-md">
        <div className="mb-8 flex flex-col items-center gap-3 text-center">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={OFFICIAL_LOGO} alt="Ukvalley Technologies" className="h-16 w-auto max-w-[16rem] object-contain" />
          <h1 className="font-heading text-2xl font-bold text-uk-heading">Reset your password</h1>
          <p className="text-sm text-uk-muted">Ukvalley Technologies {panelName(panel)}</p>
        </div>
        <div className="rounded-2xl border border-uk-line bg-uk-card p-6 shadow-sm sm:p-8">
          <ForgotForm panel={panel} />
        </div>
      </div>
    </main>
  );
}
