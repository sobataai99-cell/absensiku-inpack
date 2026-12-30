import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser } from "@/lib/session";
import { DAY_STATUS_LABEL, borrowedNote, getLogsForEmployee, timeWib, todayWib } from "@/lib/data";
import { Card, DbNotice, SectionTitle, StatCard } from "@/components/ui";

function monthRange(d: Date): { from: string; to: string; label: string } {
  const y = d.getFullYear();
  const m = d.getMonth();
  const from = `${y}-${String(m + 1).padStart(2, "0")}-01`;
  const last = new Date(y, m + 1, 0).getDate();
  const to = `${y}-${String(m + 1).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  const label = d.toLocaleDateString("id-ID", { month: "long", year: "numeric" });
  return { from, to, label };
}

export default async function RekapPage() {
  await connection();
  const user = await requireUser();
  const now = new Date();
  const { from, to, label } = monthRange(now);
  const logs = await getLogsForEmployee(user.id, from, to);
  const masuk = logs.filter((l) => l.kind === "masuk");
  const days = new Map<string, (typeof logs)[number][]>();
  for (const l of logs) {
    const arr = days.get(l.date) ?? [];
    arr.push(l);
    days.set(l.date, arr);
  }
  // Satu catatan per karyawan per tanggal: hitung per tanggal (bukan per
  // baris) supaya koreksi tidak pernah membuat rekap dobel.
  const statusPerTanggal = new Map<string, string>();
  for (const l of masuk) {
    const prev = statusPerTanggal.get(l.date);
    if (!prev || prev === "tanpa_kabar") statusPerTanggal.set(l.date, l.dayStatus);
  }
  const hadir = [...statusPerTanggal.values()].filter((v) => v === "hadir").length;
  const terlambat = [...statusPerTanggal.values()].filter((v) => v === "terlambat").length;
  const lembur = new Set(logs.filter((l) => l.kind === "lembur").map((l) => l.date)).size;

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Rekap Saya — {label}</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">Hanya rekap absensi Anda sendiri yang tampil di sini.</p>
      </section>
      {!hasDb && <DbNotice />}
      <div className="grid gap-4 sm:grid-cols-3">
        <StatCard tone="blue" label="Hari Hadir" value={hadir} sub={`Bulan ${label}`} />
        <StatCard tone="orange" label="Terlambat" value={terlambat} sub="Absen masuk melewati jam masuk" />
        <StatCard tone="purple" label="Ketukan Lembur" value={lembur} sub="Bulan berjalan" />
      </div>
      <Card>
        <SectionTitle title="Rincian harian" sub="Tanggal terbaru di atas." />
        {days.size === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada catatan absensi bulan ini.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {[...days.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([date, items]) => {
              const m =
                items.find((i) => i.kind === "masuk" && i.dayStatus !== "tanpa_kabar") ??
                items.find((i) => i.kind === "masuk");
              return (
                <li key={date} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-semibold">{date}</p>
                    <span className="rounded-full bg-blue-50 px-3 py-1 text-xs font-bold text-blue-800">
                      {m ? DAY_STATUS_LABEL[m.dayStatus] ?? m.dayStatus : "—"}
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-[#4a5a7d]">
                    {items
                      .map(
                        (i) =>
                          `${i.kind}: ${timeWib(i.clockTime)} WIB${borrowedNote(i) ? ` (${borrowedNote(i)})` : ""}`,
                      )
                      .join(" • ")}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <p className="text-xs text-slate-500">
        Rekap bulanan per karyawan untuk payroll dipakai SuperTimKu (Tahap 3) — angka di sini dihitung dari catatan yang sama.
      </p>
    </div>
  );
}
