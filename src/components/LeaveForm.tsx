"use client";

import { useActionState } from "react";
import { leaveAction, type ActionResult } from "@/app/actions";
import { btnPrimary, FormMessage, inputCls } from "@/components/ui";

export default function LeaveForm({ remaining }: { remaining: number }) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(leaveAction, { ok: false, message: "" });
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage result={state.message ? state : null} />
      <p className="rounded-xl bg-blue-50 px-4 py-3 text-sm text-blue-900">
        Sisa kuota cuti Anda tahun ini: <strong>{remaining} hari</strong>. Pengajuan cuti tidak bisa melebihi sisa kuota.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="type">Jenis</label>
          <select id="type" name="type" className={inputCls} defaultValue="izin">
            <option value="izin">Izin</option>
            <option value="sakit">Sakit</option>
            <option value="cuti">Cuti</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="startDate">Dari tanggal</label>
          <input id="startDate" name="startDate" type="date" required className={inputCls} />
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="endDate">Sampai tanggal</label>
          <input id="endDate" name="endDate" type="date" required className={inputCls} />
        </div>
      </div>
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="reason">Alasan</label>
        <textarea id="reason" name="reason" required rows={3} className={inputCls} placeholder="Tulis alasan pengajuan Anda" />
      </div>
      <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Mengirim…" : "Kirim Pengajuan"}</button>
    </form>
  );
}
