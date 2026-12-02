"use client";

import { useEffect } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { saveApplicantOrder, type ApplicantRef } from "@/lib/applicant-nav";

/** Saves the list on screen, so Previous / Next on the application page follow it. Renders nothing. */
export function ApplicantOrder({ items }: { items: ApplicantRef[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const key = items.map((x) => x.id).join(",");
  useEffect(() => {
    const qs = params.toString();
    saveApplicantOrder(items, qs ? `${pathname}?${qs}` : pathname);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the ids say when the list changed
  }, [key, pathname, params]);
  return null;
}
