import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireHrd } from "@/lib/session";
import {
  LEAVE_TYPE_LABEL,
  getEmployees,
  getLeaveBalance,
  getLeaves,
  getLogsForDate,
  getTariffs,
  getWorkReports,
  timeWib,
  todayWib,
} from "@/lib/data";
import { decideLeaveAction, decideWorkReportAction, manualAttendanceAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, StatCard, btnSecondary, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";

export default async function HrdPage() {
  await connection();
  const user = await requireHrd();
  const today = todayWib();
  const employees = await getEmployees(true);
  const todayLogs = await getLogsForDate(today);
  const masukToday = todayLogs.filter((l) => l.kind === "masuk");
  const masukIds = new Set(masukToday.map((l) => l.employeeId));
  const terlambat = masukToday.filter((l) => l.dayStatus === "terlambat").length;
  const belumMasuk = employees.filter((e) => !masukIds.has(e.id));
  const pendingLeaves = await getLeaves("menunggu");
  const pendingReports = (await getWorkReports()).filter((r) => r.status === "menunggu");
  const tariffs = await getTariffs();
  const balances = await Promise.all(
    employees.map(async (e) => ({ id: e.id, bal: await getLeaveBalance(e.id, new Date().getFullYear()) })),
  );
  const balanceOf = (id: string) => balances.find((b) => b.id === id)?.bal;

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel HRD</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {user.name} • Rekap harian {today}, perizinan yang menunggu, dan pencatatan manual.
        </p>
      </section>
      {!hasDb && <DbNotice />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard tone="blue" label="Hadir Hari Ini" value={masukToday.length} sub={`dari ${employees.length} karyawan aktif`} />
        <StatCard tone="orange" label="Terlambat" value={terlambat} sub="Melewati jam masuk" />
        <StatCard tone="red" label="Belum Masuk" value={belumMasuk.length} sub="Belum ada absen masuk" />
        <StatCard tone="purple" label="Menunggu Keputusan" value={pendingLeaves.length + pendingReports.length} sub={`${pendingLeaves.length} izin • ${pendingReports.length} laporan kerja`} />
      </div>

      <Card>
        <SectionTitle title="Rekap harian" sub="Siapa sudah masuk, siapa terlambat, siapa belum masuk." />
        {employees.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada karyawan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {employees.map((e) => {
              const m = masukToday.find((l) => l.employeeId === e.id);
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <p className="text-sm font-semibold">{e.name}</p>
                    <p className="text-xs text-[#4a5a7d]">
                      Jam masuk {e.clockInTime} WIB
                      {m ? ` • masuk ${timeWib(m.clockTime)} WIB` : ""}
                      {m?.photoId ? " • ada foto" : ""}
                      {m?.isManual ? ` • manual oleh ${m.recordedBy ?? "HRD"}` : ""}
                    </p>
                  </div>
                  {m ? (
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${m.dayStatus === "terlambat" ? "bg-amber-50 text-amber-700" : "bg-emerald-50 text-emerald-700"}`}>
                      {m.dayStatus === "terlambat" ? "Terlambat" : "Hadir"}
                    </span>
                  ) : (
                    <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-700">Belum masuk</span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle title="Perizinan menunggu persetujuan" sub="Setujui atau tolak — keputusan tercatat atas nama Anda." />
        {pendingLeaves.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Tidak ada pengajuan yang menunggu.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {pendingLeaves.map((l) => {
              const emp = employees.find((e) => e.id === l.employeeId);
              const bal = balanceOf(l.employeeId);
              return (
                <li key={l.id} className="py-3">
                  <p className="text-sm">
                    <strong>{emp?.name ?? "—"}</strong> — {LEAVE_TYPE_LABEL[l.type] ?? l.type} {l.days} hari ({l.startDate} s/d {l.endDate})
                    {l.type === "cuti" && bal ? ` • sisa cuti ${bal.remaining} hari` : ""}
                  </p>
                  <p className="mt-1 text-sm text-[#4a5a7d]">Alasan: {l.reason}</p>
                  <div className="mt-2 flex gap-2">
                    <ActionForm action={decideLeaveAction} submitLabel="Setujui" submitClassName="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                      <input type="hidden" name="id" value={l.id} />
                      <input type="hidden" name="decision" value="disetujui" />
                    </ActionForm>
                    <ActionForm action={decideLeaveAction} submitLabel="Tolak" submitClassName="rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50">
                      <input type="hidden" name="id" value={l.id} />
                      <input type="hidden" name="decision" value="ditolak" />
                    </ActionForm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle title="Laporan kerja menunggu verifikasi" sub="Hasil pcs / nonproduksi yang dilaporkan karyawan hari-hari ini." />
        {pendingReports.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Tidak ada laporan kerja yang menunggu.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {pendingReports.slice(0, 20).map((r) => {
              const emp = employees.find((e) => e.id === r.employeeId);
              const t = tariffs.find((x) => x.id === r.tariffId);
              return (
                <li key={r.id} className="py-3">
                  <p className="text-sm">
                    <strong>{emp?.name ?? "—"}</strong> — {t?.name ?? "—"}: {r.qty.toLocaleString("id-ID")} {t?.unit ?? ""} • {r.date}
                    {r.note ? ` • ${r.note}` : ""}
                  </p>
                  <div className="mt-2 flex gap-2">
                    <ActionForm action={decideWorkReportAction} submitLabel="Setujui" submitClassName="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="decision" value="disetujui" />
                    </ActionForm>
                    <ActionForm action={decideWorkReportAction} submitLabel="Tolak" submitClassName="rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50">
                      <input type="hidden" name="id" value={r.id} />
                      <input type="hidden" name="decision" value="ditolak" />
                    </ActionForm>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle title="Pencatatan manual" sub="Bila ada karyawan lupa absen atau perlu koreksi. Alasan wajib diisi dan nama pencatat (Anda) tersimpan." />
        <ActionForm action={manualAttendanceAction} submitLabel="Simpan Catatan Manual">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="employeeId">Karyawan</label>
              <select id="employeeId" name="employeeId" required className={inputCls} defaultValue="">
                <option value="" disabled>-- Pilih karyawan --</option>
                {employees.map((e) => (<option key={e.id} value={e.id}>{e.name}</option>))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="kind">Jenis</label>
              <select id="kind" name="kind" className={inputCls} defaultValue="masuk">
                <option value="masuk">Masuk</option>
                <option value="istirahat">Istirahat</option>
                <option value="pulang">Pulang</option>
                <option value="lembur">Lembur</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="date">Tanggal</label>
              <input id="date" name="date" type="date" required defaultValue={today} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="time">Jam</label>
              <input id="time" name="time" type="time" required className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="dayStatus">Status hari</label>
              <select id="dayStatus" name="dayStatus" className={inputCls} defaultValue="hadir">
                <option value="hadir">Hadir</option>
                <option value="terlambat">Terlambat</option>
                <option value="izin">Izin</option>
                <option value="sakit">Sakit</option>
                <option value="cuti">Cuti</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="reason">Alasan (wajib)</label>
              <input id="reason" name="reason" required className={inputCls} placeholder="Contoh: lupa absen, HP mati" />
            </div>
          </div>
        </ActionForm>
      </Card>

      <Card>
        <SectionTitle title="Data karyawan & sisa cuti" sub={`Tahun ${new Date().getFullYear()} — kuota, terpakai, sisa.`} />
        {employees.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada karyawan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {employees.map((e) => {
              const bal = balanceOf(e.id);
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <p className="text-sm"><strong>{e.name}</strong> • {e.role === "admin" ? "Admin" : e.role === "hrd" ? "HRD" : "Karyawan"} • {e.type}</p>
                  <p className="text-sm text-[#4a5a7d]">
                    {bal ? `Cuti: kuota ${bal.quota} • terpakai ${bal.used} • sisa ${bal.remaining} hari` : "—"}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </div>
  );
}
