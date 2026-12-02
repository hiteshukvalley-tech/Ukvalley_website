"use client";

import { useState, type ReactNode } from "react";
import { Play, X } from "lucide-react";
import { RecordingVideo } from "../[id]/recording-player";

/**
 * "Play" on the Recordings list (GrowthValley's AiRecordings → Players): opens the interview's
 * recording parts right in the row, played through the admin's recording route. `children`: the
 * row's other buttons, after Play (as on GrowthValley); the players open below the whole row.
 */
export function InlinePlayer({ id, segments, children }: { id: string; segments: number; children?: ReactNode }) {
  const [open, setOpen] = useState(false);
  const parts = Array.from({ length: Math.max(0, segments) }, (_, n) => n);
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
          data-testid="rec-play"
          className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-uk-blue px-3 text-xs font-semibold text-uk-white hover:bg-uk-blue-bright"
        >
          {open ? <X className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />} {open ? "Close" : "Play"}
        </button>
        {children}
      </div>
      {open && (
        <div className="mt-4 w-full basis-full space-y-4 border-t border-uk-line pt-4 text-left">
          {parts.length === 0 ? (
            <p className="text-sm text-uk-muted">No video to play.</p>
          ) : (
            parts.map((n) => (
              <div key={n}>
                {parts.length > 1 && <p className="mb-1 text-xs font-semibold text-uk-body">Part {n + 1}</p>}
                <RecordingVideo segment={n} src={`/admin/ai-interviews/${id}/recording/${n}`} />
              </div>
            ))
          )}
        </div>
      )}
    </>
  );
}
