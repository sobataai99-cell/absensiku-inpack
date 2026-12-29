import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser } from "@/lib/session";
import { formatRupiah, getTariffs, getWorkReports, workReportValue } from "@/lib/data";
import { Card, DbNotice, SectionTitle } from "@/components/ui";
import WorkReportForm from "@/components/WorkReportForm";

const STATUS_LABEL: Record<string, string> = { menunggu: "Menunggu", disetujui: "Disetujui", ditolak: "Ditolak", dibatalkan: "BATAL" };

export default async function KerjaPage() {
  await connection();
  const user = await requireUser();
  // Tarif dan laporan tidak saling bergantung — jalankan paralel supaya
  // halaman tidak menunggu dua round-trip database berurutan.
  const [tariffsAll, mine] = await Promise.all([getTariffs(), getWorkReports(user.id)]);
  const tariffs = tariffsAll.filter((t) => t.active);
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Laporan Kerja Harian (SPK)</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          Catat pekerjaan yang Anda kerjakan hari ini — jumlah pcs dan pekerjaan nonproduksi.
          Laporan yang disetujui HRD menjadi dasar hitungan borongan di payroll (SuperTimKu, Tahap 3).
        </p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <SectionTitle title="Lapor pekerjaan hari ini" sub="Satu baris per jenis pekerjaan." />
        {tariffs.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada tarif borongan aktif. Minta Admin mengisi tarif dulu di Panel Admin → Tarif Borongan.</p>
        ) : (
          <WorkReportForm tariffs={tariffs.map((t) => ({ id: t.id, name: t.name, group: t.group, fee: t.fee, unit: t.unit }))} />
        )}
      </Card>
      <Card>
        <SectionTitle title="Laporan kerja saya" sub="Status terbaru di atas." />
        {mine.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada laporan kerja.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {mine.slice(0, 20).map((r) => {
              const t = tariffsAll.find((x) => x.id === r.tariffId);
              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <p className="text-sm">
                    <strong>{r.tariffName ?? t?.name ?? "—"}</strong> — {r.qty.toLocaleString("id-ID")} {r.unitSnapshot ?? t?.unit ?? ""} • {r.date}
                    {` • nilai borongan ${formatRupiah(workReportValue(r, t))} (tarif snapshot)`}
                    {r.note ? ` • ${r.note}` : ""}
                  </p>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${r.status === "disetujui" ? "bg-emerald-50 text-emerald-700" : r.status === "ditolak" || r.status === "dibatalkan" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                    {STATUS_LABEL[r.status] ?? r.status}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
