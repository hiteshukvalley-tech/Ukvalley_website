import { hasDatabaseUrl } from "@/lib/db/client";
import { recordingKeysView } from "@/lib/recording-keys";
import { RecordingKeysForm } from "./recording-keys-form";

/** Settings → Recording encryption keys (the key ring of recording-keys.ts). Admins only. */
export async function RecordingKeysSection({ canEdit }: { canEdit: boolean }) {
  if (!hasDatabaseUrl()) return null;
  const view = await recordingKeysView().catch(() => null);
  return (
    <section id="recording-keys" className="mt-12 scroll-mt-24 border-t border-uk-line pt-10">
      {view ? <RecordingKeysForm initial={view} canEdit={canEdit} /> : <p className="text-sm text-destructive">The recording keys can’t be read right now.</p>}
    </section>
  );
}
