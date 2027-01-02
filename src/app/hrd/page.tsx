import { connection } from "next/server";
import { hasDb } from "@/db";
import { isAdmin, requireHrd } from "@/lib/session";
import {
  DAY_STATUS_LABEL,
  borrowedNote,
  getAllLeaves,
  getBorrowedPending,
  getEmployees,
  getHolidays,
  getLeaveBalance,
  getLeaves,
  getLogsForDate,
  getTariffs,
  formatRupiah,
  getWorkReports,
  timeWib,
  workReportFee,
  todayWib,
} from "@/lib/data";
import {
  OBLIGATION_LABEL,
  PROOF_LABEL,
  formatMenit,
  getLeaveTypes,
  getObligations,
  getOpeningBalances,
  leaveTypeName,
  scanHariBolong,
} from "@/lib/leave";
import {
  cancelLeaveAction,
  completeObligationAction,
  decideBorrowedAction,
  decideLeaveAction,
  decideWorkReportAction,
  editLeaveAction,
  manualAttendanceAction,
  masukNormalAction,
  saveOpeningBalanceAction,
  susulanLeaveAction,
  tanpaKabarAction,
} from "@/app/actions";
import { ProofUploadForm } from "@/components/LeaveForm";
import HelpTip from "@/components/HelpTip";
import { Card, DbNotice, SectionTitle, StatCard, btnSecondary, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import CorrectionButtons from "@/components/CorrectionButtons";

/** Label tanggal Indonesia, mis. "Rabu, 10 Desember 2026". */
function labelTanggal(date: string): string {
  return new Date(`${date}T12:00:00+07:00`).toLocaleDateString("id-ID", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "Asia/Jakarta",
  });
}

/** Lencana status hari — dipakai rekap harian (termasuk Tanpa Kabar hasil penandaan manual). */
function lencanaStatus(dayStatus: string): { cls: string; label: string } {
  switch (dayStatus) {
    case "hadir":
      return { cls: "bg-emerald-50 text-emerald-700", label: "Hadir" };
    case "terlambat":
      return { cls: "bg-amber-50 text-amber-700", label: "Terlambat" };
    case "tanpa_kabar":
      return { cls: "bg-rose-50 text-rose-700", label: "Tanpa Kabar" };
    case "izin":
      return { cls: "bg-blue-50 text-blue-800", label: "Izin" };
    case "sakit":
      return { cls: "bg-sky-50 text-sky-700", label: "Sakit" };
    case "cuti":
      return { cls: "bg-violet-50 text-violet-700", label: "Cuti" };
    default:
      return { cls: "bg-slate-100 text-slate-700", label: DAY_STATUS_LABEL[dayStatus] ?? dayStatus };
  }
}

export default async function HrdPage({
  searchParams,
}: {
  searchParams?: Promise<{ tanggal?: string }>;
}) {
  await connection();
  const user = await requireHrd();
  const today = todayWib();
  const rawTanggal = (await searchParams)?.tanggal ?? "";
  const selected = /^\d{4}-\d{2}-\d{2}$/.test(rawTanggal) ? rawTanggal : today;
  const isFuture = selected > today;
  const isSunday = new Date(`${selected}T12:00:00+07:00`).getDay() === 0;
  const holidays = await getHolidays();
  const holiday = holidays.find((h) => h.date === selected);
  const employees = await getEmployees(true);
  const todayLogs = await getLogsForDate(today);
  const masukToday = todayLogs.filter((l) => l.kind === "masuk");
  const masukIds = new Set(masukToday.map((l) => l.employeeId));
  const hadirCount = masukToday.filter((l) => l.dayStatus === "hadir" || l.dayStatus === "terlambat").length;
  const tanpaKabarCount = masukToday.filter((l) => l.dayStatus === "tanpa_kabar").length;
  const terlambat = masukToday.filter((l) => l.dayStatus === "terlambat").length;
  const belumMasuk = employees.filter((e) => !masukIds.has(e.id));
  const allLeaves = await getLeaves();
  const pendingLeaves = allLeaves.filter((l) => l.status === "menunggu");
  const allReports = await getWorkReports();
  const pendingReports = allReports.filter((r) => r.status === "menunggu");
  const pendingBorrowed = await getBorrowedPending();
  const recentReports = allReports.filter((r) => r.status !== "dibatalkan").slice(0, 20);
  const tariffs = await getTariffs();
  const balances = await Promise.all(
    employees.map(async (e) => ({ id: e.id, bal: await getLeaveBalance(e.id, new Date().getFullYear()) })),
  );
  const balanceOf = (id: string) => balances.find((b) => b.id === id)?.bal;
  const leaveTypes = await getLeaveTypes(true);
  const obligationsList = await Promise.all(
    employees.map(async (e) => ({ employee: e, obligations: await getObligations(e.id) })),
  );
  const hutangList = obligationsList.filter(
    (x) => x.obligations.hutangJamMenit > 0 || x.obligations.gantiHari.length > 0,
  );
  const hariBolong = await scanHariBolong(selected.slice(0, 7));
  const openingBalances = await getOpeningBalances();
  const recentLeaves = (await getAllLeaves()).slice(0, 20);

  // Daftar Tidak Hadir: karyawan aktif yang pada tanggal terpilih tidak punya
  // catatan absen masuk DAN tidak punya perizinan yang sudah disetujui.
  const selectedLogs = selected === today ? todayLogs : await getLogsForDate(selected);
  const masukSelectedIds = new Set(
    selectedLogs.filter((l) => l.kind === "masuk").map((l) => l.employeeId),
  );
  const covers = (l: { startDate: string; endDate: string }) => l.startDate <= selected && l.endDate >= selected;
  const approvedIds = new Set(
    allLeaves.filter((l) => l.status === "disetujui" && covers(l)).map((l) => l.employeeId),
  );
  const pendingIds = new Set(
    allLeaves.filter((l) => l.status === "menunggu" && covers(l)).map((l) => l.employeeId),
  );
  const tidakHadir = employees.filter((e) => !masukSelectedIds.has(e.id) && !approvedIds.has(e.id));

  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel HRD</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {user.name} • Rekap harian {today}, perizinan & absen pinjam HP yang menunggu dicek, dan pencatatan manual.
        </p>
      </section>
      {!hasDb && <DbNotice />}

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatCard tone="blue" label="Hadir Hari Ini" value={hadirCount} sub={`dari ${employees.length} karyawan aktif${tanpaKabarCount ? ` • ${tanpaKabarCount} tanpa kabar` : ""}`} />
        <StatCard tone="orange" label="Terlambat" value={terlambat} sub="Melewati jam masuk" />
        <StatCard tone="red" label="Belum Masuk" value={belumMasuk.length} sub="Belum ada absen masuk" />
        <StatCard tone="purple" label="Menunggu Keputusan" value={pendingLeaves.length + pendingReports.length + pendingBorrowed.length} sub={`${pendingLeaves.length} izin • ${pendingReports.length} laporan kerja • ${pendingBorrowed.length} pinjam HP`} />
      </div>

      <Card>
        <SectionTitle title="Rekap harian" sub="Siapa sudah masuk, siapa terlambat, siapa belum masuk." />
        {employees.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada karyawan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {employees.map((e) => {
              // Utamakan ketukan masuk sungguhan; catatan Tanpa Kabar hanya penanda manual.
              const m =
                masukToday.find((l) => l.employeeId === e.id && l.dayStatus !== "tanpa_kabar") ??
                masukToday.find((l) => l.employeeId === e.id);
              const badge = m ? lencanaStatus(m.dayStatus) : null;
              return (
                <li key={e.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                  <div>
                    <p className="text-sm font-semibold">{e.name}</p>
                    <p className="text-xs text-[#4a5a7d]">
                      Jam masuk {e.clockInTime} WIB
                      {m && (m.dayStatus === "hadir" || m.dayStatus === "terlambat")
                        ? ` • masuk ${timeWib(m.clockTime)} WIB`
                        : ""}
                      {m?.photoId ? " • ada foto" : ""}
                      {m?.isManual ? ` • manual oleh ${m.recordedBy ?? "HRD"}` : ""}
                      {m && borrowedNote(m) ? ` • ${borrowedNote(m)}` : ""}
                    </p>
                  </div>
                  {m && badge ? (
                    <span className={`rounded-full px-3 py-1 text-xs font-bold ${badge.cls}`}>
                      {badge.label}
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
        <SectionTitle
          title="Tidak Hadir"
          sub="Karyawan aktif yang tidak absen masuk dan tidak punya izin yang disetujui pada tanggal yang dipilih. Tentukan langsung dari sini: izin susulan (langsung disetujui atas nama Anda) atau tandai Tanpa Kabar."
        />
        <form method="get" className="mb-4 flex flex-wrap items-end gap-2">
          <div>
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="tanggal">
              Tanggal
            </label>
            <input
              id="tanggal"
              name="tanggal"
              type="date"
              required
              defaultValue={selected}
              max={today}
              className={inputCls}
            />
          </div>
          <button
            type="submit"
            className="rounded-xl bg-blue-800 px-4 py-2.5 text-sm font-bold text-white shadow hover:bg-blue-900"
          >
            Tampilkan
          </button>
        </form>
        {isFuture ? (
          <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            Tanggal yang dipilih masih di masa depan — pilih hari ini atau tanggal lampau.
          </p>
        ) : isSunday ? (
          <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {labelTanggal(selected)} adalah hari Minggu — bukan hari kerja, jadi tidak ada daftar tidak hadir.
          </p>
        ) : holiday ? (
          <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">
            {labelTanggal(selected)} adalah hari libur{holiday.description ? ` (${holiday.description})` : ""} —
            bukan hari kerja, jadi tidak ada daftar tidak hadir.
          </p>
        ) : tidakHadir.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">
            Semua karyawan hadir / sudah berizin pada {labelTanggal(selected)}.
          </p>
        ) : (
          <>
            <p className="mb-3 text-sm font-semibold text-rose-700">
              {tidakHadir.length} karyawan tidak hadir pada {labelTanggal(selected)}.
            </p>
            <ul className="space-y-4">
              {tidakHadir.map((e) => (
                <li key={e.id} className="rounded-xl border border-slate-200 p-3">
                  <p className="text-sm font-semibold">{e.name}</p>
                  <p className="text-xs text-[#4a5a7d]">
                    {e.type} • Jam masuk {e.clockInTime} WIB
                    {pendingIds.has(e.id)
                      ? " • Ada pengajuan izin yang masih menunggu — putuskan dulu di bagian Perizinan di bawah."
                      : ""}
                  </p>
                  <div className="mt-3 grid gap-4 md:grid-cols-2">
                    <ActionForm
                      action={susulanLeaveAction}
                      submitLabel="Simpan Izin Susulan"
                      submitClassName="rounded-xl bg-emerald-700 px-3 py-2 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50"
                    >
                      <input type="hidden" name="employeeId" value={e.id} />
                      <input type="hidden" name="date" value={selected} />
                      <div>
                        <label
                          className="mb-1 block text-sm font-semibold text-slate-700"
                          htmlFor={`susulan-type-${e.id}`}
                        >
                          Jenis izin
                        </label>
                        <select id={`susulan-type-${e.id}`} name="leaveTypeId" className={inputCls} defaultValue={leaveTypes[0]?.id}>
                          {leaveTypes.map((t) => (
                            <option key={t.id} value={t.id}>
                              {t.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label
                          className="mb-1 block text-sm font-semibold text-slate-700"
                          htmlFor={`susulan-reason-${e.id}`}
                        >
                          Alasan (wajib)
                        </label>
                        <input
                          id={`susulan-reason-${e.id}`}
                          name="reason"
                          required
                          className={inputCls}
                          placeholder="Contoh: sakit, ada keperluan keluarga"
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="mb-1 block text-sm font-semibold text-slate-700">
                            Selesai / pengganti
                          </label>
                          <input name="endDate" type="date" defaultValue={selected} className={inputCls} />
                        </div>
                        <div>
                          <label className="mb-1 block text-sm font-semibold text-slate-700">
                            Menit (ganti/kurang jam)
                          </label>
                          <input name="targetMinutes" type="number" min={0} defaultValue={0} className={inputCls} />
                        </div>
                      </div>
                      <div className="flex flex-wrap gap-3 text-xs font-semibold text-slate-700">
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" name="isLate" className="h-4 w-4" /> Telat perizinan (berpoin)
                        </label>
                        <label className="flex items-center gap-1.5">
                          <input type="checkbox" name="markCompleted" className="h-4 w-4" /> Kewajiban langsung selesai
                        </label>
                      </div>
                    </ActionForm>
                    <ActionForm
                      action={tanpaKabarAction}
                      submitLabel="Tandai Tanpa Kabar"
                      submitClassName="rounded-xl bg-rose-700 px-3 py-2 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50"
                    >
                      <input type="hidden" name="employeeId" value={e.id} />
                      <input type="hidden" name="date" value={selected} />
                      <div>
                        <label
                          className="mb-1 block text-sm font-semibold text-slate-700"
                          htmlFor={`tk-reason-${e.id}`}
                        >
                          Alasan (wajib)
                        </label>
                        <input
                          id={`tk-reason-${e.id}`}
                          name="reason"
                          required
                          className={inputCls}
                          placeholder="Contoh: tidak ada kabar sama sekali"
                        />
                      </div>
                    </ActionForm>
                  </div>
                  <div className="mt-3">
                    <ActionForm
                      action={masukNormalAction}
                      submitLabel="Masuk Normal (lupa absen 08:00–17:00)"
                      submitClassName="rounded-xl bg-blue-800 px-3 py-2 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-50"
                    >
                      <input type="hidden" name="employeeId" value={e.id} />
                      <input type="hidden" name="date" value={selected} />
                      <input
                        name="reason"
                        required
                        className={inputCls}
                        placeholder="Alasan Masuk Normal (wajib), contoh: lupa absen, HP mati"
                        aria-label={`Alasan Masuk Normal ${e.name}`}
                      />
                    </ActionForm>
                  </div>
                </li>
              ))}
            </ul>
          </>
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
                    <strong>{emp?.name ?? "—"}</strong> — {leaveTypeName(l)}{" "}
                    {l.targetMinutes > 0 ? formatMenit(l.targetMinutes) : `${l.days} hari`} ({l.startDate}
                    {l.endDate !== l.startDate ? ` s/d ${l.endDate}` : ""})
                    {l.type === "CUTI" && bal ? ` • sisa cuti ${bal.remaining} hari` : ""}
                  </p>
                  <p className="mt-1 text-sm text-[#4a5a7d]">Alasan: {l.reason}</p>
                  <p className="mt-1 flex flex-wrap gap-1 text-xs">
                    {l.isLateSubmission && (
                      <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">
                        TELAT AJU • poin {l.latePoints}
                      </span>
                    )}
                    {l.proofStatus !== "tidak_wajib" && (
                      <span className={`rounded-full px-2 py-0.5 font-bold ${l.proofStatus === "sudah_upload" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}>
                        {PROOF_LABEL[l.proofStatus] ?? l.proofStatus}
                      </span>
                    )}
                    {l.proofId && (
                      <a href={`/api/photo/${l.proofId}`} target="_blank" rel="noreferrer" className="font-bold text-blue-800 underline">
                        Lihat bukti
                      </a>
                    )}
                  </p>
                  {l.proofStatus === "belum_upload" && <ProofUploadForm leaveId={l.id} />}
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
        <SectionTitle
          title="Absen Pinjam HP — menunggu cek"
          sub="Karyawan yang lupa bawa HP dan absen lewat HP teman (nama + PIN peminjam). Cek foto selfie + GPS-nya secara manual, lalu setujui atau tolak. Selama menunggu, catatan tetap dihitung untuk tahap berikutnya; ditolak = tidak dihitung hadir."
        />
        {pendingBorrowed.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Tidak ada absen pinjam HP yang menunggu dicek.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {pendingBorrowed.map(({ log: l, borrowerName }) => (
              <li key={l.id} className="py-3">
                <p className="text-sm">
                  <strong>{borrowerName}</strong> —{" "}
                  {l.kind === "masuk" ? "Masuk" : l.kind === "istirahat" ? "Istirahat" : l.kind === "pulang" ? "Pulang" : l.kind}{" "}
                  {labelTanggal(l.date)}, {timeWib(l.clockTime)} WIB • via HP <strong>{l.viaName ?? "—"}</strong>
                </p>
                <p className="mt-1 text-sm text-[#4a5a7d]">
                  Status hari: {DAY_STATUS_LABEL[l.dayStatus] ?? l.dayStatus}
                  {l.gpsStatus === "dalam_radius" ? ` • GPS dalam radius (${l.distanceMeters ?? "?"} m dari kantor)` : ""}
                  {l.gpsStatus === "diizinkan_luar_area" ? ` • GPS di luar area, diizinkan (${l.distanceMeters ?? "?"} m dari kantor)` : ""}
                  {l.gpsStatus === "tanpa_gps" ? " • Tanpa GPS" : ""}
                  {l.photoId ? (
                    <>
                      {" • "}
                      <a href={`/api/photo/${l.photoId}`} target="_blank" rel="noreferrer" className="font-bold text-blue-800 underline">
                        Lihat foto selfie
                      </a>
                    </>
                  ) : (
                    " • tanpa foto"
                  )}
                </p>
                <div className="mt-2 flex flex-wrap items-end gap-2">
                  <ActionForm action={decideBorrowedAction} submitLabel="Setujui" submitClassName="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                    <input type="hidden" name="id" value={l.id} />
                    <input type="hidden" name="decision" value="disetujui" />
                  </ActionForm>
                  <ActionForm action={decideBorrowedAction} submitLabel="Tolak" submitClassName="rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50">
                    <input type="hidden" name="id" value={l.id} />
                    <input type="hidden" name="decision" value="ditolak" />
                    <input
                      name="reason"
                      className={`${inputCls} max-w-[260px]`}
                      placeholder="Alasan tolak (boleh kosong)"
                      aria-label={`Alasan menolak absen pinjam HP ${borrowerName}`}
                    />
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      <Card>
        <SectionTitle
          title="Hari bolong bulan ini"
          sub="Pindai hari kerja lampau tanpa absen masuk dan tanpa perizinan — tentukan izin susulan/Masuk Normal lewat daftar Tidak Hadir tanggalnya."
        />
        {hariBolong.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Tidak ada hari bolong bulan {selected.slice(0, 7)}.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {hariBolong.slice(0, 30).map((h) => (
              <li key={`${h.employee.id}-${h.date}`} className="flex flex-wrap items-center justify-between gap-2 py-2">
                <p className="text-sm">
                  <strong>{h.employee.name}</strong> — {labelTanggal(h.date)}
                </p>
                <a href={`/hrd?tanggal=${h.date}`} className="text-xs font-bold text-blue-800 underline">
                  Tentukan di daftar Tidak Hadir →
                </a>
              </li>
            ))}
          </ul>
        )}
        {hariBolong.length > 30 && (
          <p className="mt-2 text-xs text-slate-500">Menampilkan 30 dari {hariBolong.length} hari bolong.</p>
        )}
      </Card>

      <Card>
        <SectionTitle
          title="Hutang administrasi (ganti jam / ganti hari)"
          sub="Posisi hutang per karyawan. Tandai selesai manual bila sudah diganti di luar sistem — berlog."
        />
        {hutangList.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Tidak ada hutang jam/hari aktif.</p>
        ) : (
          <ul className="space-y-3">
            {hutangList.map(({ employee: e, obligations: ob }) => (
              <li key={e.id} className="rounded-xl border border-slate-200 p-3">
                <p className="text-sm font-semibold">
                  {e.name} — hutang jam {formatMenit(ob.hutangJamMenit)} • hutang hari {ob.gantiHari.length}
                </p>
                <ul className="mt-2 space-y-2">
                  {ob.gantiJam.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {leaveTypeName(g)} {g.startDate}: sisa <strong>{formatMenit(g.remainingMinutes)}</strong>{" "}
                        (tercicil {formatMenit(g.realizedMinutes)}/{formatMenit(g.targetMinutes)})
                      </span>
                      <ActionForm action={completeObligationAction} submitLabel="Tandai Selesai" submitClassName="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                        <input type="hidden" name="id" value={g.id} />
                        <input name="reason" className={`${inputCls} max-w-[220px]`} placeholder="Alasan (boleh kosong)" aria-label="Alasan tandai selesai" />
                      </ActionForm>
                    </li>
                  ))}
                  {ob.gantiHari.map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                      <span>
                        {leaveTypeName(g)} izin {g.startDate}: pengganti <strong>{g.endDate}</strong>
                      </span>
                      <ActionForm action={completeObligationAction} submitLabel="Tandai Selesai" submitClassName="rounded-xl bg-emerald-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-800 disabled:opacity-50">
                        <input type="hidden" name="id" value={g.id} />
                        <input name="reason" className={`${inputCls} max-w-[220px]`} placeholder="Alasan (boleh kosong)" aria-label="Alasan tandai selesai" />
                      </ActionForm>
                    </li>
                  ))}
                </ul>
                {ob.sessions.length > 0 && (
                  <p className="mt-2 text-xs text-[#4a5a7d]">
                    Log cicilan terakhir:{" "}
                    {ob.sessions
                      .slice(0, 3)
                      .map((x) => `${x.date} ${x.status === "closed" ? formatMenit(x.realizedMinutes) : x.status}`)
                      .join(" • ")}
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
        <div className="mt-4 border-t border-slate-200 pt-4">
          <p className="mb-2 text-sm font-bold text-slate-700">
            Saldo awal migrasi{" "}
            <HelpTip title="Saldo awal migrasi">
              Sisa dari aplikasi lama per karyawan: cuti sudah terpakai tahun ini, sisa hutang jam
              (menit), sisa hutang hari. Tercatat berlog; memasukkan ulang mengganti saldo
              sebelumnya, tidak dobel.
            </HelpTip>
          </p>
          <ActionForm action={saveOpeningBalanceAction} submitLabel="Simpan Saldo Awal">
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Karyawan</label>
                <select name="employeeId" required className={inputCls} defaultValue="">
                  <option value="" disabled>-- Pilih karyawan --</option>
                  {employees.map((e) => (
                    <option key={e.id} value={e.id}>{e.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Tahun</label>
                <input name="year" type="number" defaultValue={new Date().getFullYear()} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Cuti sudah terpakai (hari)</label>
                <input name="cutiUsedDays" type="number" min={0} defaultValue={0} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Sisa hutang jam (menit)</label>
                <input name="hutangJamMenit" type="number" min={0} defaultValue={0} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Sisa hutang hari</label>
                <input name="hutangHari" type="number" min={0} defaultValue={0} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Catatan</label>
                <input name="note" className={inputCls} placeholder="Contoh: migrasi aplikasi lama" />
              </div>
            </div>
          </ActionForm>
          {openingBalances.length > 0 && (
            <ul className="mt-3 divide-y divide-slate-100">
              {openingBalances.map((ob) => {
                const emp = employees.find((e) => e.id === ob.employeeId);
                return (
                  <li key={ob.id} className="py-1.5 text-xs text-[#4a5a7d]">
                    <strong>{emp?.name ?? "—"}</strong> {ob.year}: cuti terpakai {ob.cutiUsedDays} hari •
                    hutang jam {formatMenit(ob.hutangJamMenit)} • hutang hari {ob.hutangHari}
                    {ob.recordedBy ? ` • dicatat ${ob.recordedBy}` : ""}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </Card>

      <Card>
        <SectionTitle
          title="Perizinan terakhir — edit / batalkan"
          sub="Koreksi berlog lama→baru; batalkan menandai BATAL (kuota/hutang lepas), bukan menghapus history."
        />
        {recentLeaves.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada perizinan.</p>
        ) : (
          <ul className="space-y-3">
            {recentLeaves.map((l) => {
              const emp = employees.find((e) => e.id === l.employeeId);
              return (
                <li key={l.id} className="rounded-xl border border-slate-200 p-3">
                  <p className="text-sm">
                    <strong>{emp?.name ?? "—"}</strong> — {leaveTypeName(l)}{" "}
                    {l.targetMinutes > 0 ? formatMenit(l.targetMinutes) : `${l.days} hari`} ({l.startDate}
                    {l.endDate !== l.startDate ? ` s/d ${l.endDate}` : ""}) • {l.status}
                    {l.isVoid ? " • BATAL" : ""}
                    {l.isLateSubmission ? ` • TELAT AJU poin ${l.latePoints}` : ""}
                    {l.obligationStatus !== "none" ? ` • ${OBLIGATION_LABEL[l.obligationStatus] ?? l.obligationStatus}` : ""}
                  </p>
                  {!l.isVoid && (
                    <div className="mt-2 grid gap-3 md:grid-cols-2">
                      <ActionForm action={editLeaveAction} submitLabel="Simpan Edit" submitClassName="rounded-xl bg-blue-800 px-3 py-1.5 text-xs font-bold text-white hover:bg-blue-900 disabled:opacity-50">
                        <input type="hidden" name="id" value={l.id} />
                        <div className="grid grid-cols-2 gap-2">
                          <input name="startDate" type="date" defaultValue={l.startDate} required className={inputCls} aria-label="Tanggal mulai" />
                          <input name="endDate" type="date" defaultValue={l.endDate} required className={inputCls} aria-label="Tanggal selesai/pengganti" />
                          <input name="targetMinutes" type="number" min={0} defaultValue={l.targetMinutes} className={inputCls} aria-label="Menit" />
                          <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
                            <input type="checkbox" name="isLate" defaultChecked={l.isLateSubmission} className="h-4 w-4" />
                            Telat aju
                          </label>
                        </div>
                        <input name="reason" defaultValue={l.reason} required className={inputCls} aria-label="Alasan" />
                      </ActionForm>
                      <ActionForm action={cancelLeaveAction} submitLabel="Batalkan Perizinan" submitClassName="rounded-xl bg-rose-700 px-3 py-1.5 text-xs font-bold text-white hover:bg-rose-800 disabled:opacity-50">
                        <input type="hidden" name="id" value={l.id} />
                        <input name="reason" required className={inputCls} placeholder="Alasan pembatalan (wajib)" aria-label="Alasan pembatalan" />
                      </ActionForm>
                    </div>
                  )}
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
                    <strong>{emp?.name ?? "—"}</strong> — {r.tariffName ?? t?.name ?? "—"}: {r.qty.toLocaleString("id-ID")} {r.unitSnapshot ?? t?.unit ?? ""} • {r.date} • nilai {formatRupiah(r.qty * workReportFee(r, t))} (tarif snapshot)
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

      {isAdmin(user) && (
        <Card>
          <SectionTitle
            title="Koreksi / Batalkan catatan (Admin)"
            sub="Koreksi mengganti catatan lama di baris yang sama berlog (tidak dobel); Batalkan menandai BATAL dan mengeluarkan dari rekap, history tetap di audit log (Panel Admin → Pengaturan). Catatan tanggal lampau dikoreksi lewat Pencatatan manual di bawah — mengganti baris lama, Admin saja."
          />
          <p className="mb-2 text-sm font-bold text-slate-700">Absen hari ini ({today})</p>
          {todayLogs.length === 0 ? (
            <p className="text-sm text-[#4a5a7d]">Belum ada catatan absen hari ini.</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {todayLogs.map((l) => {
                const emp = employees.find((e) => e.id === l.employeeId);
                const badge = lencanaStatus(l.dayStatus);
                return (
                  <li key={l.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <p className="text-sm">
                      <strong>{emp?.name ?? "—"}</strong> — {l.kind} {timeWib(l.clockTime)} WIB{" "}
                      <span className={`rounded-full px-2 py-0.5 text-xs font-bold ${badge.cls}`}>{badge.label}</span>
                      {l.isManual ? ` • manual oleh ${l.recordedBy ?? "HRD"}` : ""}
                      {borrowedNote(l) ? ` • ${borrowedNote(l)}` : ""}
                    </p>
                    <CorrectionButtons
                      target="absensi"
                      id={l.id}
                      title={`${emp?.name ?? ""} ${l.kind} ${l.date}`}
                      summary={[
                        `Catatan lama: ${l.date} ${l.kind} ${timeWib(l.clockTime)} WIB status ${badge.label}`,
                        l.kind === "masuk"
                          ? "Koreksi status menyamakan ketukan lain hari itu; Batalkan membatalkan seluruh ketukan hari itu. Rekap berubah satu kali."
                          : "Rekap mengikuti hasil koreksi/pembatalan satu kali.",
                      ]}
                      defaultTime={timeWib(l.clockTime)}
                      defaultStatus={l.dayStatus}
                    />
                  </li>
                );
              })}
            </ul>
          )}
          <p className="mt-4 mb-2 text-sm font-bold text-slate-700">Laporan borongan terakhir</p>
          {recentReports.length === 0 ? (
            <p className="text-sm text-[#4a5a7d]">Belum ada laporan borongan.</p>
          ) : (
            <ul className="divide-y divide-slate-200">
              {recentReports.map((r) => {
                const emp = employees.find((e) => e.id === r.employeeId);
                const t = tariffs.find((x) => x.id === r.tariffId);
                const fee = workReportFee(r, t);
                return (
                  <li key={r.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
                    <p className="text-sm">
                      <strong>{emp?.name ?? "—"}</strong> — {r.tariffName ?? t?.name ?? "—"}:{" "}
                      {r.qty.toLocaleString("id-ID")} {r.unitSnapshot ?? t?.unit ?? ""} • {r.date} •{" "}
                      {formatRupiah(r.qty * fee)} • {r.status}
                    </p>
                    <CorrectionButtons
                      target="borongan"
                      id={r.id}
                      title={`${emp?.name ?? ""} ${r.tariffName ?? t?.name ?? ""} ${r.date}`}
                      summary={[
                        `Hasil lama: ${r.qty} ${r.unitSnapshot ?? t?.unit ?? ""} = ${formatRupiah(r.qty * fee)} (tarif snapshot ${formatRupiah(fee)}, qty asal ${r.originalQty ?? r.qty})`,
                        "Koreksi hanya mengurangi, tidak melebihi qty asal (batas kumulatif). Batalkan mengeluarkan nilai dari hitungan borongan.",
                      ]}
                      defaultQty={r.qty}
                      maxQty={r.qty}
                      unit={r.unitSnapshot ?? t?.unit ?? "pcs"}
                    />
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      )}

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
