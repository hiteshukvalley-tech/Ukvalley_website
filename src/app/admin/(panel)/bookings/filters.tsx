"use client";

import { useEffect, useState, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { RefreshCw, Search } from "lucide-react";
import { toast } from "@/components/admin/toast";
import { btnGhost, input } from "./ui";

/** Search (as you type), job filter and Refresh for Round 2 bookings. The filters live in the address. */
export function BookingFilters({ jobs }: { jobs: { id: string; title: string }[] }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const q = params.get("q") ?? "";
  const [search, setSearch] = useState(q);
  const [refreshing, start] = useTransition();

  const setParam = (patch: Record<string, string>) => {
    const n = new URLSearchParams(params.toString());
    for (const [k, v] of Object.entries(patch)) {
      if (v) n.set(k, v);
      else n.delete(k);
    }
    n.delete("page");
    router.replace(`${pathname}${n.size ? `?${n}` : ""}`);
  };

  useEffect(() => {
    const t = setTimeout(() => {
      if (search.trim() !== q) setParam({ q: search.trim() });
    }, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [search]);

  return (
    <div className="mb-4 flex flex-wrap items-center gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-uk-muted" />
        <input aria-label="Search" className={`${input} w-64 pl-9`} placeholder="Candidate, email, interviewer…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </div>
      <select aria-label="Job" className={`${input} w-auto`} value={params.get("job") ?? ""} onChange={(e) => setParam({ job: e.target.value })}>
        <option value="">All jobs</option>
        {jobs.map((j) => (
          <option key={j.id} value={j.id}>{j.title}</option>
        ))}
      </select>
      <button
        type="button"
        className={`${btnGhost} h-10`}
        disabled={refreshing}
        aria-busy={refreshing}
        onClick={() =>
          start(() => {
            router.refresh();
            toast.success("Bookings updated.");
          })
        }
      >
        <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} /> {refreshing ? "Refreshing…" : "Refresh"}
      </button>
    </div>
  );
}
