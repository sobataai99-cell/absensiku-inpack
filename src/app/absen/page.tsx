import Link from "next/link";
import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser } from "@/lib/session";
import {
  borrowedNote,
  getLogsForEmployee,
  getNextStage,
  getSettingsMap,
  getWeekRecap,
  settingNum,
  timeWib,
  todayWib,
} from "@/lib/data";
import { Card, DbNotice, SectionTitle } from "@/components/ui";
import SelfieCapture, { type PunchStage } from "@/components/SelfieCapture";
import { formatMenit, getObligations, leaveTypeName } from "@/lib/leave";

const CHIP_KIND_LABEL: Record<string, string> = {
  masuk: "Masuk",
  istirahat: "Istirahat",
  pulang: "Pulang",
  lembur: "Lembur",
  ganti_jam_masuk: "Mulai Ganti Jam",
  ganti_jam_pulang: "Selesai Ganti Jam",
};

export default async function AbsenPage() {
  await connection();
  const user = await requireUser();
  const today = todayWib();
  // Tiga query independen dijalankan PARALEL (bukan berurutan): log hari ini,
  // rekap 7 hari (satu query rentang), dan pengaturan. Tahap berikutnya
  // dihitung dari `logs` yang sudah diambil — tidak query ulang.
  const [logs, week, cfg, obligations] = await Promise.all([
    getLogsForEmployee(user.id, today, today),
    getWeekRecap(user.id),
    getSettingsMap(),
    getObligations(user.id),
  ]);
  const baseNext = await getNextStage(user.id, today, logs);
  // Sesudah pulang, tombol pintar mengikuti kewajiban (aturan lama):
  // sesi ganti jam berjalan wajib ditutup; lalu Izin Lembur ACC hari ini;
  // lalu cicilan hutang ganti jam. Pinjam HP tetap tahap biasa.
  const sudahLembur = logs.some((l) => l.kind === "lembur");
  const next: PunchStage = obligations.openSession
    ? { type: "ganti_jam_pulang", label: "SELESAI GANTI JAM" }
    : baseNext.type === "selesai" && obligations.todayLembur && !sudahLembur
      ? { type: "lembur", label: "MULAI LEMBUR" }
      : baseNext.type === "selesai" && obligations.gantiJam.length > 0
        ? { type: "ganti_jam_masuk", label: `MULAI GANTI JAM (sisa ${formatMenit(obligations.hutangJamMenit)})` }
        : baseNext;
  const officeLatRaw = cfg.office_lat ? Number(cfg.office_lat) : NaN;
  const officeLngRaw = cfg.office_lng ? Number(cfg.office_lng) : NaN;
  const office = {
    lat: Number.isFinite(officeLatRaw) ? officeLatRaw : null,
    lng: Number.isFinite(officeLngRaw) ? officeLngRaw : null,
    radius: user.radiusMeters ?? settingNum(cfg, "default_radius_m", 150),
  };
  const lastPunchAt = logs.length > 0 ? logs[logs.length - 1].clockTime.toISOString() : null;

  const istirahatLogs = logs.filter((l) => l.kind === "istirahat");
  const chips = [
    { label: "IN", time: logs.find((l) => l.kind === "masuk")?.clockTime },
    { label: "B-OUT", time: istirahatLogs[0]?.clockTime },
    { label: "B-IN", time: istirahatLogs[1]?.clockTime },
    { label: "OUT", time: logs.find((l) => l.kind === "pulang")?.clockTime },
  ];

  return (
    <div className="space-y-4">
      <SelfieCapture
        userName={user.name}
        nextStage={next}
        lastPunchAt={lastPunchAt}
        office={office}
        allowOutsideArea={user.allowOutsideArea}
      />
      {!hasDb && <DbNotice />}

      <Card>
        <SectionTitle title="Tahapan & Riwayat Absen Hari Ini" sub={`Tanggal: ${today} • Jam masuk Anda ${user.clockInTime} WIB`} />
        <div className="grid grid-cols-4 gap-2">
          {chips.map((c) => (
            <div
              key={c.label}
              className={`rounded-xl border px-2 py-3 text-center ${
                c.time ? "border-blue-700 bg-blue-50" : "border-slate-200 bg-slate-50"
              }`}
            >
              <p className="text-[11px] font-extrabold tracking-wide text-[#0a0f38]">{c.label}</p>
              <p className={`mt-1 text-sm font-bold tabular-nums ${c.time ? "text-blue-800" : "text-slate-400"}`}>
                {c.time ? timeWib(c.time) : "--:--"}
              </p>
            </div>
          ))}
        </div>
        <div className="mt-4">
          {logs.length === 0 ? (
            <p className="text-center text-sm text-[#4a5a7d]">Belum ada absensi hari ini.</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {logs.map((l, i) => {
                const istirahatIdx = l.kind === "istirahat" ? istirahatLogs.findIndex((x) => x.id === l.id) : -1;
                const label =
                  l.kind === "istirahat" ? (istirahatIdx === 0 ? "Istirahat Keluar (B-OUT)" : "Istirahat Masuk (B-IN)") : (CHIP_KIND_LABEL[l.kind] ?? l.kind);
                return (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <p className="text-sm">
                      <strong>{label}</strong> — {timeWib(l.clockTime)} WIB • {l.dayStatus === "terlambat" ? "Terlambat" : "Hadir"}
                      {l.gpsStatus === "dalam_radius" ? ` • GPS dalam radius (${l.distanceMeters ?? "?"} m)` : ""}
                      {l.gpsStatus === "diizinkan_luar_area" ? ` • Di luar area, diizinkan (${l.distanceMeters ?? "?"} m)` : ""}
                      {l.gpsStatus === "tanpa_gps" ? " • Tanpa GPS" : ""}
                      {l.isManual ? ` • Manual oleh ${l.recordedBy ?? "HRD"}` : ""}
                      {borrowedNote(l) ? ` • ${borrowedNote(l)}` : ""}
                    </p>
                    {l.photoId && (
                      <a href={`/api/photo/${l.photoId}`} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-800 underline">
                        Lihat foto
                      </a>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>

      {(obligations.gantiJam.length > 0 || obligations.gantiHari.length > 0 || obligations.todayLembur || obligations.openSession) && (
        <Card>
          <SectionTitle title="Kewajiban & Lembur Hari Ini" sub="Hutang jam dicicil sesudah pulang; lembur hanya bila Izin Lembur disetujui HRD." />
          <ul className="space-y-1 text-sm text-[#4a5a7d]">
            {obligations.openSession && (
              <li>
                Sesi ganti jam berjalan sejak {timeWib(obligations.openSession.inTime)} WIB — tekan
                tombol Selesai Ganti Jam bila sudah cukup.
              </li>
            )}
            {obligations.gantiJam.map((g) => (
              <li key={g.id}>
                Hutang jam {leaveTypeName(g)} {g.startDate}: sisa <strong>{formatMenit(g.remainingMinutes)}</strong>{" "}
                (tercicil {formatMenit(g.realizedMinutes)}/{formatMenit(g.targetMinutes)})
              </li>
            ))}
            {obligations.gantiHari.map((g) => (
              <li key={g.id}>
                Hutang hari {leaveTypeName(g)} izin {g.startDate}: wajib masuk pengganti <strong>{g.endDate}</strong>
                {g.endDate === today ? " (hari ini)" : ""}
              </li>
            ))}
            {obligations.todayLembur && (
              <li>
                Izin Lembur disetujui hari ini{sudahLembur ? " — lembur sudah tercatat" : " — tombol Lembur aktif sesudah pulang"}.
              </li>
            )}
          </ul>
        </Card>
      )}

      <Card>
        <SectionTitle title="Riwayat 7 Hari Terakhir" sub="IN, istirahat keluar/masuk, pulang, dan status tiap hari." />
        <div className="overflow-x-auto">
          <table className="w-full min-w-[420px] text-left text-xs">
            <thead>
              <tr className="border-b border-slate-200 text-slate-500">
                <th className="py-2 pr-2 font-bold">Tanggal</th>
                <th className="py-2 pr-2 font-bold">IN</th>
                <th className="py-2 pr-2 font-bold">B-OUT</th>
                <th className="py-2 pr-2 font-bold">B-IN</th>
                <th className="py-2 pr-2 font-bold">OUT</th>
                <th className="py-2 font-bold">Status</th>
              </tr>
            </thead>
            <tbody>
              {week.map((d) => (
                <tr key={d.date} className="border-b border-slate-100">
                  <td className="py-2 pr-2 font-semibold whitespace-nowrap">
                    {new Date(`${d.date}T00:00:00+07:00`).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Jakarta" })}
                  </td>
                  <td className="py-2 pr-2 tabular-nums">{d.in ?? "-"}</td>
                  <td className="py-2 pr-2 tabular-nums">{d.bOut ?? "-"}</td>
                  <td className="py-2 pr-2 tabular-nums">{d.bIn ?? "-"}</td>
                  <td className="py-2 pr-2 tabular-nums">{d.out ?? "-"}</td>
                  <td className="py-2">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${d.status === "Terlambat" ? "bg-amber-100 text-amber-800" : d.status === "—" ? "bg-slate-100 text-slate-500" : "bg-emerald-100 text-emerald-800"}`}>
                      {d.status}
                    </span>
                    {d.viaName && (
                      <span className="mt-1 block text-[11px] font-semibold text-amber-700">
                        {borrowedNote(d)}
                      </span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-right text-xs">
          <Link href="/rekap" className="font-bold text-blue-800 underline">
            Lihat Rekap Saya (bulan ini) →
          </Link>
        </p>
      </Card>
    </div>
  );
}
