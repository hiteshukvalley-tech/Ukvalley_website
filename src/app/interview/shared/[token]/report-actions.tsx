"use client";

import { useEffect } from "react";
import { FileText } from "lucide-react";

// The shared report's Print button, and the page title with the candidate's
// name (set here, so opening the report counts one view only).

export function PrintButton() {
  return (
    <button type="button" onClick={() => window.print()} className="inline-flex h-10 items-center gap-2 rounded-xl border border-uk-line px-4 text-sm font-medium text-uk-body hover:bg-uk-surface-2 print:hidden">
      <FileText className="h-4 w-4" /> Print
    </button>
  );
}

export function ReportTitle({ name }: { name: string }) {
  useEffect(() => {
    document.title = `${name} · Interview report | Ukvalley`;
  }, [name]);
  return null;
}
