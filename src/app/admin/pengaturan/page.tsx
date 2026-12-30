import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireAdmin } from "@/lib/session";
import { getAuditLogs, getSettingsMap, settingNum, timeWib } from "@/lib/data";
import { saveSettingsAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";

export default async function PengaturanPage() {
  await connection();
  await requireAdmin();
  const cfg = await getSettingsMap();
  const audit = await getAuditLogs(50);
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel Admin — Pengaturan Aplikasi</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          Lokasi kantor dipakai server untuk memeriksa GPS saat absen. Isi koordinat kantor Inpack
          (latitude &amp; longitude desimal, contoh: -6.200000, 106.816666) agar pemeriksaan radius berjalan.
        </p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <SectionTitle title="Pengaturan umum" sub="Kosongkan lokasi kantor bila pemeriksaan GPS belum mau dipakai — absen tetap tercatat dengan status tanpa GPS." />
        <ActionForm action={saveSettingsAction} submitLabel="Simpan Pengaturan">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="company_name">Nama perusahaan</label>
              <input id="company_name" name="company_name" defaultValue={cfg.company_name ?? "Inpack Solution"} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="default_clock_in">Jam masuk default karyawan baru (form Tambah Karyawan)</label>
              <input id="default_clock_in" name="default_clock_in" type="time" defaultValue={cfg.default_clock_in ?? "08:00"} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="office_lat">Latitude kantor</label>
              <input id="office_lat" name="office_lat" inputMode="decimal" defaultValue={cfg.office_lat ?? ""} className={inputCls} placeholder="Contoh: -6.200000" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="office_lng">Longitude kantor</label>
              <input id="office_lng" name="office_lng" inputMode="decimal" defaultValue={cfg.office_lng ?? ""} className={inputCls} placeholder="Contoh: 106.816666" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="default_radius_m">Radius default (meter)</label>
              <input id="default_radius_m" name="default_radius_m" type="number" min={0} defaultValue={settingNum(cfg, "default_radius_m", 150)} className={inputCls} />
            </div>
          </div>
        </ActionForm>
      </Card>
      <Card>
        <SectionTitle title="Aturan yang berlaku" sub="Ditentukan blueprint SuperTeamKu v1.1 — tidak bisa diubah dari halaman ini." />
        <ul className="list-disc space-y-1 pl-5 text-sm text-[#4a5a7d]">
          <li>PIN karyawan disimpan sebagai hash (scrypt + salt acak), tidak pernah sebagai teks biasa. Tidak ada PIN bawaan.</li>
          <li>Tarif borongan: satu tarif per pekerjaan, tanpa tingkat fee_1/2/3.</li>
          <li>Uang makan Rp15.000/hari hadir dan bonus KPI dipakai di modul Payroll (Tahap 3, SuperTimKu).</li>
          <li>Foto selfie wajib untuk absen masuk; GPS diperiksa di server.</li>
          <li>Tidak ada fungsi simulasi GPS di aplikasi ini.</li>
          <li>Koreksi absen/borongan hanya Admin, mengganti catatan lama berlog (tidak dobel); pembatalan menandai BATAL, bukan menghapus. Izin susulan membalik status Tanpa Kabar di baris yang sama. Nilai borongan memakai snapshot tarif saat laporan dibuat.</li>
        </ul>
      </Card>
      <Card>
        <SectionTitle title="Audit Log" sub="50 catatan terakhir: koreksi, pembatalan, izin susulan, keputusan, perubahan tarif & pengaturan — siapa, kapan, alasan, nilai lama → baru." />
        {audit.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada catatan audit.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {audit.map((a) => (
              <li key={a.id} className="py-2">
                <p className="text-sm">
                  <strong>{a.action.replaceAll("_", " ")}</strong> • {a.actorName} ({a.actorRole}) •{" "}
                  {a.createdAt.toLocaleDateString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", year: "numeric" })}{" "}
                  {timeWib(a.createdAt)} WIB
                </p>
                <p className="mt-0.5 text-xs text-[#4a5a7d]">
                  {a.beforeText} → {a.afterText}
                  {a.reason ? ` • Alasan: ${a.reason}` : ""}
                </p>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}