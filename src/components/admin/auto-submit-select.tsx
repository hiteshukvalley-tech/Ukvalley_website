"use client";

import type { SelectHTMLAttributes } from "react";

/**
 * A <select> in a GET filter form that applies as soon as a choice is picked
 * (no extra "Apply" click). The form's other fields go with it as usual.
 */
export function AutoSubmitSelect(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} onChange={(e) => e.currentTarget.form?.requestSubmit()} />;
}
