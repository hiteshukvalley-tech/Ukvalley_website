"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import Link from "@/components/site/intent-link";
import { Loader2, Send } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { CANDIDATE_STATUSES, DEFAULT_CANDIDATE_STATUSES } from "@/lib/round2/shared";
import type { CandidateRow } from "@/lib/round2/service";
import { inviteManyAction, listCandidatesAction } from "./actions";
import { AiScore, Modal, btnPrimary, btnSecondary, check, fmt, input, label } from "./ui";

type Job = { id: string; title: string; status: string };

/** "Send booking links": the button and the dialog to pick candidates by job, status and AI score. */
export function InviteButton({ jobs, disabled }: { jobs: Job[]; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={btnPrimary} disabled={disabled} onClick={() => setOpen(true)}>
        <Send className="h-4 w-4" /> Send booking links
      </button>
      {open && <InviteDialog jobs={jobs} onClose={() => setOpen(false)} />}
    </>
  );
}

function InviteDialog({ jobs, onClose }: { jobs: Job[]; onClose: () => void }) {
  const router = useRouter();
  const [job, setJob] = useState("");
  const [statuses, setStatuses] = useState<string[]>(DEFAULT_CANDIDATE_STATUSES);
  const [minScore, setMinScore] = useState("");
  const [onlyNew, setOnlyNew] = useState(true);
  const [rows, setRows] = useState<CandidateRow[] | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [error, setError] = useState("");
  const [pending, start] = useTransition();

  useEffect(() => {
    // A changed filter starts over: nothing stays selected, and an older answer that arrives late is ignored.
    let live = true;
    const t = setTimeout(() => {
      setRows(null);
      setPicked(new Set());
      setError("");
      listCandidatesAction({ job, statuses, minScore, notInvited: onlyNew })
        .then((r) => {
          if (!live) return;
          if (!r.ok) return setError(r.message);
          const data = r.data ?? [];
          setRows(data);
          setPicked(new Set(data.filter((c) => !c.booking && c.hasInterviewer).map((c) => c.id)));
        })
        .catch(() => live && setError("Could not load the candidates."));
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [job, statuses, minScore, onlyNew]);

  const selectable = (rows ?? []).filter((c) => c.hasInterviewer && c.booking?.status !== "booked");
  const toggle = (id: string, on: boolean) =>
    setPicked((p) => {
      const n = new Set(p);
      if (on) n.add(id);
      else n.delete(id);
      return n;
    });
  const send = () =>
    start(async () => {
      const r = await inviteManyAction([...picked]);
      toast.result(r, "Booking links sent");
      if (r.ok) {
        router.refresh();
        onClose();
      }
    });

  return (
    <Modal
      wide
      title="Send booking links"
      onClose={onClose}
      footer={
        <>
          <span className="mr-auto text-sm text-uk-muted">{picked.size} selected</span>
          <button type="button" className={btnSecondary} onClick={onClose}>Close</button>
          <button type="button" className={btnPrimary} disabled={pending || !rows || !picked.size} onClick={send}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Send {picked.size} link{picked.size === 1 ? "" : "s"}
          </button>
        </>
      }
    >
      <div className="grid gap-3 sm:grid-cols-3">
        <div>
          <label htmlFor="inv-job" className={label}>Job</label>
          <select id="inv-job" className={input} value={job} onChange={(e) => setJob(e.target.value)}>
            <option value="">All jobs</option>
            {jobs.map((j) => (
              <option key={j.id} value={j.id}>{j.title}{j.status !== "open" ? ` (${j.status})` : ""}</option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="inv-score" className={label}>Minimum AI score</label>
          <input id="inv-score" type="number" min={0} max={100} className={input} placeholder="Any" value={minScore} onChange={(e) => setMinScore(e.target.value)} />
        </div>
        <label className="flex items-end gap-2 pb-2 text-sm text-uk-body">
          <input type="checkbox" className={check} checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> Only candidates without a link yet
        </label>
      </div>
      <fieldset className="mt-3 flex flex-wrap gap-3">
        <legend className="mb-1 text-sm font-medium text-uk-heading">Application status</legend>
        {CANDIDATE_STATUSES.map(([v, l]) => (
          <label key={v} className="flex items-center gap-2 text-sm text-uk-body">
            <input type="checkbox" className={check} checked={statuses.includes(v)} onChange={(e) => setStatuses((s) => (e.target.checked ? [...s, v] : s.filter((x) => x !== v)))} /> {l}
          </label>
        ))}
      </fieldset>
      <div className="mt-4 max-h-[50vh] overflow-y-auto rounded-xl border border-uk-line">
        {error && <p role="alert" className="p-4 text-sm text-destructive">{error}</p>}
        {!rows && !error && (
          <p className="flex items-center gap-2 p-4 text-sm text-uk-muted"><Loader2 className="h-4 w-4 animate-spin" /> Loading candidates…</p>
        )}
        {rows && !rows.length && <p className="p-4 text-sm text-uk-muted">No candidates match these filters.</p>}
        {rows && rows.length > 0 && (
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-uk-surface-2 text-left text-xs uppercase text-uk-muted">
              <tr>
                <th className="p-2">
                  <input
                    type="checkbox"
                    aria-label="Select all"
                    className={check}
                    checked={selectable.length > 0 && selectable.every((c) => picked.has(c.id))}
                    onChange={(e) => setPicked(e.target.checked ? new Set(selectable.map((c) => c.id)) : new Set())}
                  />
                </th>
                <th className="p-2">Candidate</th>
                <th className="p-2">Job</th>
                <th className="p-2">AI score</th>
                <th className="p-2">Status</th>
                <th className="p-2">Booking</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((c) => {
                const can = c.hasInterviewer && c.booking?.status !== "booked";
                return (
                  <tr key={c.id} className="border-t border-uk-line">
                    <td className="p-2">
                      <input type="checkbox" aria-label={`Select ${c.name}`} className={check} disabled={!can} checked={picked.has(c.id)} onChange={(e) => toggle(c.id, e.target.checked)} />
                    </td>
                    <td className="p-2">
                      <Link href={`/admin/applications/${c.id}`} className="font-medium text-uk-heading hover:text-uk-blue">{c.name}</Link>
                      <span className="block text-xs text-uk-muted">{c.email}</span>
                    </td>
                    <td className="p-2 text-uk-body">{c.position}</td>
                    <td className="p-2"><AiScore value={c.aiScore} id={c.aiInterviewId} /></td>
                    <td className="p-2 text-xs text-uk-body">{c.statusLabel}</td>
                    <td className="p-2 text-xs text-uk-body">
                      {!c.hasInterviewer ? (
                        <span className="text-destructive">No interviewer for this job</span>
                      ) : c.booking ? (
                        c.booking.status === "booked" ? `Booked ${fmt(c.booking.start)}` : c.booking.status === "invited" ? "Link sent (send again)" : "Link expired (send again)"
                      ) : (
                        "Not sent"
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </Modal>
  );
}
