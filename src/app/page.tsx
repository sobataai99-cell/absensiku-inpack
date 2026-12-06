import Link from "next/link";
import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser, isHrd } from "@/lib/session";
import { DAY_STATUS_LABEL, getEmployees, getLeaves, getLogsForDate, getLogsForEmployee, getWorkReports, timeWib, todayWib } from "@/lib/data";
import { Card, DbNotice, SectionTitle, StatCard } from "@/components/ui";
import { logoutAction } from "@/app/actions";

export default async function DashboardPage() {
  await connection();
  const user = await requireUser();
  const today = todayWib();
  const hrd = isHrd(user);

  const employees = await getEmployees(true);
  const todayLogs = await getLogsForDate(today);
  const pendingLeaves = await getLeaves("menunggu");
  const myLogs = await getLogsForEmployee(user.id, today, today);
  const myReports = (await getWorkReports(user.id)).filter((r) => r.date === today);

  const masukToday = todayLogs.filter((l) => l.kind === "masuk");
  const terlambat = masukToday.filter((l) => l.dayStatus === "terlambat").length;
  const masukIds = new Set(masukToday.map((l) => l.employeeId));
  const belumMasuk = employees.filter((e) => !masukIds.has(e.id));
  const myMasuk = myLogs.find((l) => l.kind === "masuk");
  const myPulang = myLogs.find((l) => l.kind === "pulang");

  return (
    <div className="space-y-6">
      <section className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_10px_rgba(10,15,56,0.07)]">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-bold uppercase tracking-widest text-blue-800">Dashboard • {today}</p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#0a0f38] md:text-3xl">
              Selamat {Number(timeWib().slice(0, 2)) < 11 ? "pagi" : Number(timeWib().slice(0, 2)) < 15 ? "siang" : "sore"}, {user.name}
            </h1>
            <p className="mt-1 text-sm text-[#4a5a7d]">
              {hrd ? "Ringkasan kehadiran hari ini dan yang menunggu keputusan Anda." : "Status absen Anda hari ini dan jalan pintas ke menu yang sering dipakai."}
            </p>
          </div>
          <form action={logoutAction}>
            <button type="submit" className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-bold text-slate-700 hover:bg-slate-50">
              Keluar
            </button>
          </form>
        </div>
      </section>

      {!hasDb && <DbNotice />}

      {hrd ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <StatCard tone="blue" label="Hadir Hari Ini" value={masukToday.length} sub={`dari ${employees.length} karyawan aktif`} />
            <StatCard tone="orange" label="Terlambat" value={terlambat} sub="Absen masuk melewati jam masuk" />
            <StatCard tone="red" label="Belum Masuk" value={belumMasuk.length} sub="Belum ada absen masuk hari ini" />
            <StatCard tone="purple" label="Izin Menunggu" value={pendingLeaves.length} sub="Pengajuan izin/sakit/cuti" />
          </div>
          <Card>
            <SectionTitle title="Belum masuk hari ini" sub="Karyawan aktif yang belum absen masuk. Hubungi bila sampai siang belum ada kabar." />
            {belumMasuk.length === 0 ? (
              <p className="text-sm text-[#4a5a7d]">Semua karyawan sudah absen masuk. 🎉</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {belumMasuk.map((e) => (
                  <li key={e.id} className="flex items-center justify-between gap-3 py-2">
                    <div>
                      <p className="text-sm font-semibold">{e.name}</p>
                      <p className="text-xs text-[#4a5a7d]">Jam masuk {e.clockInTime} WIB • {e.type === "manufaktur" ? "Manufaktur" : "Kantor"}</p>
                    </div>
                    <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700">Belum masuk</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <SectionTitle title="Perlu diputuskan" sub="Pengajuan izin/sakit/cuti yang masih menunggu." />
            {pendingLeaves.length === 0 ? (
              <p className="text-sm text-[#4a5a7d]">Tidak ada pengajuan yang menunggu.</p>
            ) : (
              <ul className="divide-y divide-slate-200">
                {pendingLeaves.slice(0, 5).map((l) => {
                  const emp = employees.find((e) => e.id === l.employeeId);
                  return (
                    <li key={l.id} className="flex items-center justify-between gap-3 py-2">
                      <p className="text-sm"><strong>{emp?.name ?? "—"}</strong> — {l.type} {l.days} hari ({l.startDate} s/d {l.endDate}): {l.reason}</p>
                      <Link href="/hrd" className="shrink-0 rounded-full border border-slate-300 px-3 py-1 text-xs font-bold">Putuskan →</Link>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="mt-3 text-xs text-[#4a5a7d]">Sisa kuota cuti tiap karyawan terlihat di halaman Izin &amp; Cuti dan Panel HRD.</p>
          </Card>
        </>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <StatCard tone="blue" label="Absen Masuk" value={myMasuk ? timeWib(myMasuk.clockTime) : "—"} sub={myMasuk ? DAY_STATUS_LABEL[myMasuk.dayStatus] ?? myMasuk.dayStatus : "Belum absen masuk"} />
            <StatCard tone="green" label="Absen Pulang" value={myPulang ? timeWib(myPulang.clockTime) : "—"} sub={myPulang ? "Sudah pulang" : "Belum absen pulang"} />
            <StatCard tone="purple" label="Laporan Kerja Hari Ini" value={myReports.length} sub={myReports.length ? `${myReports.reduce((s, r) => s + r.qty, 0)} pcs/unit dilaporkan` : "Belum ada laporan"} />
          </div>
          <Card>
            <SectionTitle title="Jalan pintas" sub="Yang biasa dipakai setiap hari." />
            <div className="flex flex-wrap gap-3">
              <Link href="/absen" className="rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-blue-900">Absen Sekarang →</Link>
              <Link href="/izin" className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">Ajukan Izin / Cuti</Link>
              <Link href="/kerja" className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">Lapor Kerja Hari Ini</Link>
              <Link href="/rekap" className="rounded-xl border border-slate-300 bg-white px-4 py-2.5 text-sm font-bold text-slate-700 hover:bg-slate-50">Lihat Rekap Saya</Link>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
