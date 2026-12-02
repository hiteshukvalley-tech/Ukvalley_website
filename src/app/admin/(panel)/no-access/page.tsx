import Link from "@/components/site/intent-link";
import { Lock } from "lucide-react";
import { requireAdmin } from "@/lib/admin-session";

export const metadata = { title: "No access" };

/**
 * Shown when a page this account may not open is asked for (as GrowthValley's
 * NoAccess): an opened link never lands on the Dashboard silently.
 */
export default async function NoAccessPage() {
  await requireAdmin();
  return (
    <div className="mx-auto mt-12 max-w-md rounded-2xl border border-uk-line bg-uk-card p-8 text-center">
      <span className="mx-auto grid h-12 w-12 place-items-center rounded-full bg-uk-surface-2 text-uk-muted">
        <Lock className="h-5 w-5" />
      </span>
      <h1 className="mt-4 font-heading text-xl font-semibold text-uk-heading">You don&apos;t have access to this section</h1>
      <p className="mt-2 text-sm text-uk-body">
        Your account can only open the sections an admin gave it. Ask a full-access admin if you need more.
      </p>
      <Link
        href="/admin"
        className="mt-6 inline-flex h-10 items-center rounded-lg bg-uk-blue px-4 text-sm font-semibold text-uk-white transition-colors hover:bg-uk-blue/90"
      >
        Go to my sections
      </Link>
    </div>
  );
}
