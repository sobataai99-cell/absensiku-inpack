"use client";

import { useActionState } from "react";
import { workReportAction, type ActionResult } from "@/app/actions";
import { btnPrimary, FormMessage, inputCls } from "@/components/ui";
import { formatRupiah } from "@/lib/data";

export default function WorkReportForm({ tariffs }: { tariffs: { id: string; name: string; group: string; fee: number; unit: string }[] }) {
  const [state, formAction, pending] = useActionState<ActionResult, FormData>(workReportAction, { ok: false, message: "" });
  return (
    <form action={formAction} className="space-y-4">
      <FormMessage result={state.message ? state : null} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="tariffId">Jenis pekerjaan</label>
          <select id="tariffId" name="tariffId" required className={inputCls} defaultValue="">
            <option value="" disabled>-- Pilih pekerjaan --</option>
            {tariffs.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name} — {formatRupiah(t.fee)}/{t.unit} ({t.group === "produksi" ? "Produksi" : "Nonproduksi"})
              </option>
            ))}
          </select>
          <p className="mt-1 text-xs text-slate-500">Tarif di atas adalah tarif tunggal per pekerjaan (satu fee, tanpa tingkat).</p>
        </div>
        <div>
          <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="qty">Jumlah hasil</label>
          <input id="qty" name="qty" type="number" min={1} required className={inputCls} placeholder="Contoh: 2000" />
        </div>
      </div>
      <div>
        <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="note">Catatan pekerjaan (opsional)</label>
        <input id="note" name="note" className={inputCls} placeholder="Contoh: CUP order Toko A, 2 warna" />
      </div>
      <button type="submit" disabled={pending} className={btnPrimary}>{pending ? "Menyimpan…" : "Simpan Laporan Kerja"}</button>
    </form>
  );
}
