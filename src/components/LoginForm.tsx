"use client";

import { useActionState } from "react";
import { loginAction, type ActionResult } from "@/app/actions";
import { btnPrimary, FormMessage, inputCls } from "@/components/ui";
import PasswordInput from "@/components/PasswordInput";

export default function LoginForm({ employees }: { employees: { id: string; name: string; role: string }[] }) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(loginAction, { ok: false, message: "" });
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage result={state.message ? state : null} />
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="employeeId">Nama Anda</label>
        <select id="employeeId" name="employeeId" required className={inputCls} defaultValue="">
          <option value="" disabled>-- Pilih nama --</option>
          {employees.map((e) => (
            <option key={e.id} value={e.id}>{e.name}</option>
          ))}
        </select>
      </div>
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="pin">PIN</label>
        <PasswordInput
          id="pin"
          name="pin"
          secretLabel="PIN"
          inputMode="numeric"
          autoComplete="current-password"
          required
          placeholder="Masukkan PIN Anda"
        />
      </div>
      <button type="submit" disabled={pending} className={`${btnPrimary} w-full py-3`}>
        {pending ? "Memeriksa…" : "Masuk"}
      </button>
      <p className="text-center text-xs text-slate-500">
        Lupa PIN? Minta HRD/Admin mengatur ulang PIN Anda. PIN tidak pernah dikirim lewat aplikasi.
      </p>
    </form>
  );
}
