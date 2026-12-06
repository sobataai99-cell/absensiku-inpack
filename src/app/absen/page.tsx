import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser } from "@/lib/session";
import { getLogsForEmployee, todayWib, timeWib } from "@/lib/data";
import { Card, DbNotice, SectionTitle } from "@/components/ui";
import SelfieCapture from "@/components/SelfieCapture";

export default async function AbsenPage() {
  await connection();
  const user = await requireUser();
  const today = todayWib();
  const logs = await getLogsForEmployee(user.id, today, today);
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Absen</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {user.name} • Jam masuk Anda {user.clockInTime} WIB • {today}. Foto selfie wajib untuk absen masuk;
          lokasi GPS diperiksa server (radius {user.radiusMeters ?? "default aplikasi"} m
          {user.allowOutsideArea ? " — Anda diizinkan absen di luar area" : ""}).
        </p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <SectionTitle title="Absen hari ini" sub="Ambil foto selfie, baca lokasi, lalu tekan tombol absen." />
        <SelfieCapture />
      </Card>
      <Card>
        <SectionTitle title="Riwayat hari ini" sub="Ketukan absen Anda pada tanggal ini." />
        {logs.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada absen hari ini.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-sm">
                  <strong className="capitalize">{l.kind}</strong> — {timeWib(l.clockTime)} WIB • {l.dayStatus === "terlambat" ? "Terlambat" : "Hadir"}
                  {l.gpsStatus === "dalam_radius" ? ` • GPS dalam radius (${l.distanceMeters ?? "?"} m)` : ""}
                  {l.gpsStatus === "diizinkan_luar_area" ? ` • Di luar area, diizinkan (${l.distanceMeters ?? "?"} m)` : ""}
                  {l.gpsStatus === "tanpa_gps" ? " • Tanpa GPS" : ""}
                  {l.isManual ? ` • Manual oleh ${l.recordedBy ?? "HRD"}` : ""}
                </p>
                {l.photoId && (
                  <a href={`/api/photo/${l.photoId}`} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-800 underline">Lihat foto</a>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
