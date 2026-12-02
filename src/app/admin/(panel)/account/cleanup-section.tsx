import { Trash2 } from "lucide-react";
import { hasDatabaseUrl } from "@/lib/db/client";
import { cleanupView } from "@/lib/file-cleanup";
import { CleanupForm } from "./cleanup-form";

/**
 * Settings → Automatic file clean-up (GrowthValley's FileCleanupSettings). Only for HR users and
 * admins (the page passes `show`); OFF until they switch it on.
 */
export async function CleanupSection({ show }: { show: boolean }) {
  if (!show) return null;
  let view = null;
  let error = "";
  if (!hasDatabaseUrl()) error = "The database is not configured (MONGODB_URI).";
  else view = await cleanupView().catch((e) => ((error = e instanceof Error ? e.message : "The settings can’t be read."), null));
  return (
    <section id="cleanup" className="mt-12 scroll-mt-24 space-y-5 border-t border-uk-line pt-10 text-left">
      <div>
        <h2 className="flex items-center gap-2 font-heading text-xl font-semibold text-uk-heading">
          <Trash2 className="h-5 w-5 text-uk-blue" /> Automatic file clean-up
        </h2>
        <p className="mt-1 max-w-3xl text-sm text-uk-muted">
          Delete resumes and AI interview recordings you no longer need, by application status and after the number of days you choose. Only the files are deleted: the
          application, notes, emails, interview transcript, scores and report stay.
        </p>
      </div>
      {error && <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</p>}
      {view && <CleanupForm initial={view} />}
    </section>
  );
}
