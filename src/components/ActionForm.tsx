"use client";

import { useActionState } from "react";
import type { ActionResult } from "@/app/actions";
import { FormMessage } from "@/components/ui";

/**
 * Pembungkus generik untuk server action berbentuk form:
 * menampilkan pesan berhasil/gagal dari action tanpa halaman terpisah.
 */
export default function ActionForm({
  action,
  children,
  submitLabel,
  submitClassName,
  pendingLabel,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  children: React.ReactNode;
  submitLabel: string;
  submitClassName?: string;
  pendingLabel?: string;
}) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(action, { ok: false, message: "" });
  return (
    <form action={formAction} className="space-y-3">
      <FormMessage result={state.message ? state : null} />
      {children}
      <button
        type="submit"
        disabled={pending}
        className={submitClassName ?? "rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-blue-900 disabled:opacity-50"}
      >
        {pending ? pendingLabel ?? "Menyimpan…" : submitLabel}
      </button>
    </form>
  );
}
