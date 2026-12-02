"use client";

import { useTransition } from "react";
import { Trash2 } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { confirmDialog } from "@/components/admin/confirm-dialog";
import { deleteCommentAction } from "../actions";

/** "Delete my note": only on HR's own notes (the server checks again). */
export function DeleteNote({ id, at }: { id: string; at: string }) {
  const [pending, start] = useTransition();
  return (
    <button
      type="button"
      aria-label="Delete my note"
      title="Delete my note"
      disabled={pending}
      className="ml-1 inline-flex items-center align-middle text-uk-muted hover:text-red-700 dark:hover:text-red-300"
      onClick={() =>
        start(async () => {
          if (!(await confirmDialog("Delete this note? It is removed for everyone."))) return;
          toast.result(await deleteCommentAction(id, at), "Deleted.");
        })
      }
    >
      <Trash2 className="h-3.5 w-3.5" />
    </button>
  );
}
