import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireAdmin } from "@/lib/session";
import { getHolidays } from "@/lib/data";
import { addHolidayAction, deleteHolidayAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";

export default async function LiburPage() {
  await connection();
  await requireAdmin();
  const holidays = await getHolidays();
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel Admin — Hari Libur</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">Tanggal libur perusahaan. Dipakai rekap dan (nanti) perhitungan payroll.</p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <SectionTitle title="Tambah / ubah hari libur" sub="Tanggal yang sudah ada = mengubah keterangannya." />
        <ActionForm action={addHolidayAction} submitLabel="Tambah Libur">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="date">Tanggal</label>
              <input id="date" name="date" type="date" required className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="description">Keterangan</label>
              <input id="description" name="description" className={inputCls} placeholder="Contoh: Hari Raya Idul Fitri" />
            </div>
          </div>
        </ActionForm>
      </Card>
      <Card>
        <SectionTitle title="Daftar hari libur" sub={`${holidays.length} hari libur tercatat.`} />
        {holidays.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada hari libur.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {holidays.map((h) => (
              <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-sm"><strong>{h.date}</strong> — {h.description || "—"}</p>
                <ActionForm action={deleteHolidayAction} submitLabel="Hapus" submitClassName="rounded-xl border border-rose-300 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 hover:bg-rose-100 disabled:opacity-50">
                  <input type="hidden" name="id" value={h.id} />
                </ActionForm>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
