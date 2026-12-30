import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireAdmin } from "@/lib/session";
import { formatRupiah, getTariffs } from "@/lib/data";
import { saveTariffAction, toggleTariffAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";

export default async function TarifPage() {
  await connection();
  await requireAdmin();
  const tariffs = await getTariffs();
  const produksi = tariffs.filter((t) => t.group === "produksi");
  const nonproduksi = tariffs.filter((t) => t.group === "nonproduksi");

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel Admin — Tarif Borongan</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          Satu tarif untuk satu jenis pekerjaan (tanpa tingkat fee_1/2/3). Semua karyawan yang mengerjakan
          pekerjaan yang sama dibayar dengan tarif yang sama.
        </p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <p className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          <strong>Nilai sementara (provisional).</strong> Tarif di bawah ini memakai nilai FEE 1 dari sistem lama
          sebagai tarif tunggal sementara — masih menunggu keputusan Amir tentang tarif fee tunggal.
          HRD/Admin boleh mengubahnya kapan saja di halaman ini.
        </p>
      </Card>

      <Card>
        <SectionTitle title="Tambah / ubah tarif" sub="Kode baru = tarif baru. Kode yang sudah ada = mengubah tarif itu (contoh kode: CUP, PAPER_CUP, CUCI_SCREEN)." />
        <ActionForm action={saveTariffAction} submitLabel="Simpan Tarif">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="code">Kode</label>
              <input id="code" name="code" required className={inputCls} placeholder="Contoh: CUP" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="name">Nama pekerjaan</label>
              <input id="name" name="name" required className={inputCls} placeholder="Contoh: CUP" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="group">Kelompok</label>
              <select id="group" name="group" className={inputCls} defaultValue="produksi">
                <option value="produksi">Produksi</option>
                <option value="nonproduksi">Nonproduksi</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="fee">Tarif (Rp)</label>
              <input id="fee" name="fee" type="number" min={0} required className={inputCls} placeholder="Contoh: 32" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="unit">Satuan</label>
              <input id="unit" name="unit" defaultValue="pcs" className={inputCls} placeholder="pcs / aktivitas / pekerjaan" />
            </div>
          </div>
        </ActionForm>
      </Card>

      {[
        { title: "Produksi", items: produksi },
        { title: "Nonproduksi", items: nonproduksi },
      ].map(({ title, items }) => (
        <Card key={title}>
          <SectionTitle title={title} sub={`${items.length} jenis pekerjaan.`} />
          {items.length === 0 ? (
            <p className="text-sm text-[#4a5a7d]">Belum ada tarif {title.toLowerCase()}.</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {items.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <p className="text-sm">
                    <strong>{t.name}</strong> <span className="text-slate-500">({t.code})</span> — {formatRupiah(t.fee)}/{t.unit}
                    {!t.active && <span className="ml-2 text-rose-600">(nonaktif)</span>}
                  </p>
                  <ActionForm
                    action={toggleTariffAction}
                    submitLabel={t.active ? "Nonaktifkan" : "Aktifkan"}
                    submitClassName="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <input type="hidden" name="id" value={t.id} />
                    <input type="hidden" name="active" value={t.active ? "false" : "true"} />
                  </ActionForm>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}
    </div>
  );
}
