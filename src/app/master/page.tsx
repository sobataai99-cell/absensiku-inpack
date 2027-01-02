import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireHrd } from "@/lib/session";
import { getHolidays, getSettingsMap, getTariffs } from "@/lib/data";
import { CATEGORY_LABEL, getLeaveTypes } from "@/lib/leave";
import { Card, DbNotice, SectionTitle } from "@/components/ui";

/**
 * Master & Aturan — LIHAT SAJA (untuk HRD).
 * Isi: tarif borongan (satu fee), hari libur, dan pengaturan aplikasi.
 * Pengubahan master hanya bisa dilakukan Admin (di /admin).
 */
export default async function MasterPage() {
  await connection();
  const user = await requireHrd();
  const tariffs = await getTariffs();
  const holidays = await getHolidays();
  const cfg = await getSettingsMap();
  const leaveTypes = await getLeaveTypes(false);
  const officeLat = cfg.office_lat || "";
  const officeLng = cfg.office_lng || "";

  return (
    <div className="space-y-4">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Master &amp; Aturan</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {user.name} • Data master hanya untuk dilihat. Pengubahan tarif, karyawan, dan pengaturan hanya bisa dilakukan Admin.
        </p>
      </section>
      {!hasDb && <DbNotice />}

      <Card>
        <SectionTitle title="Tarif Borongan" sub="Satu tarif (fee) per jenis pekerjaan — nilai saat ini masih provisional (FEE 1)." />
        {tariffs.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada tarif.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {tariffs.map((t) => (
              <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-sm">
                  <strong>{t.name}</strong> <span className="text-slate-500">({t.code} • {t.group})</span>
                </p>
                <p className="text-sm font-bold tabular-nums">Rp{t.fee.toLocaleString("id-ID")}/{t.unit}</p>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle title="Aturan Perizinan" sub="11 jenis izin — diubah Admin di Panel Admin → Perizinan. Poin telat aju tercatat untuk slip gaji." />
        {leaveTypes.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada jenis perizinan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {leaveTypes.map((t) => (
              <li key={t.id} className="py-2 text-sm">
                <strong>{t.name}</strong> <span className="text-slate-500">({CATEGORY_LABEL[t.category] ?? t.category}{t.active ? "" : " • nonaktif"})</span>
                <span className="block text-xs text-[#4a5a7d]">
                  Kuota {t.quotaMonthly ?? "—"}/{t.quotaYearly ?? "—"} {t.quotaUnit}
                  {t.quotaFreqMonthly != null ? ` • maks ${t.quotaFreqMonthly}x/bln` : ""} • batas aju H{t.maxSubmitDayOffset >= 0 ? "+" : ""}{t.maxSubmitDayOffset} {t.maxSubmitTime} WIB
                  {t.requiresProof ? " • wajib bukti" : ""}
                </span>
              </li>
            ))}
          </ul>
        )}
        <p className="mt-2 text-xs text-slate-500">Poin telat aju: {cfg.point_telat_perizinan ?? "1"} poin per pengajuan.</p>
      </Card>

      <Card>
        <SectionTitle title="Hari Libur" sub="Tanggal libur yang sudah diatur Admin." />
        {holidays.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada hari libur yang diatur.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {holidays.map((h) => (
              <li key={h.id} className="py-2 text-sm">
                <strong>{h.date}</strong>
                {h.description ? ` — ${h.description}` : ""}
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle title="Pengaturan Aplikasi" sub="Nilai yang dipakai server untuk absen & jam kerja." />
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Nama perusahaan</dt>
            <dd className="font-semibold">{cfg.company_name || "—"}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Jam masuk default</dt>
            <dd className="font-semibold tabular-nums">{cfg.default_clock_in || "08:00"} WIB</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Radius GPS default</dt>
            <dd className="font-semibold tabular-nums">{cfg.default_radius_m || "150"} m</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-slate-500">Lokasi kantor</dt>
            <dd className="font-semibold tabular-nums">
              {officeLat && officeLng ? `${officeLat}, ${officeLng}` : "Belum diatur — pemeriksaan radius GPS belum aktif"}
            </dd>
          </div>
        </dl>
      </Card>
    </div>
  );
}
