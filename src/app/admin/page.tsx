import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireAdmin } from "@/lib/session";
import { getEmployees, getSettingsMap } from "@/lib/data";
import { addEmployeeAction, setEmployeePinAction, setTanggalMasukAction, toggleEmployeeAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, btnSecondary, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import PasswordInput from "@/components/PasswordInput";

export default async function AdminPage() {
  await connection();
  const user = await requireAdmin();
  const employees = await getEmployees(false);
  const cfg = await getSettingsMap();
  const defaultClockIn = /^\d{2}:\d{2}$/.test(cfg.default_clock_in ?? "") ? cfg.default_clock_in : "08:00";
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Panel Admin — Karyawan</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {user.name} • Data master karyawan. Karyawan baru ditambahkan di sini (oleh Admin), bukan lewat seed.
          PIN diatur di sini dan hanya diketahui Admin + karyawan yang bersangkutan.
        </p>
      </section>
      {!hasDb && <DbNotice />}

      <Card>
        <SectionTitle
          title="Panel HRD"
          sub="Daftar Tidak Hadir, persetujuan perizinan, dan pencatatan manual ada di Panel HRD — Admin juga berhak membukanya."
        />
        <a href="/hrd" className={btnSecondary}>
          Buka Panel HRD →
        </a>
      </Card>

      <Card>
        <SectionTitle title="Tambah karyawan" sub="PIN minimal 4 digit. Radius kosong = memakai radius default aplikasi (150 m)." />
        <ActionForm action={addEmployeeAction} submitLabel="Tambah Karyawan">
          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="name">Nama lengkap</label>
              <input id="name" name="name" required className={inputCls} placeholder="Contoh: Budi Santoso" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="pin">PIN awal</label>
              <PasswordInput id="pin" name="pin" secretLabel="PIN" inputMode="numeric" required minLength={4} placeholder="Minimal 4 digit" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="type">Jenis</label>
              <select id="type" name="type" className={inputCls} defaultValue="manufaktur">
                <option value="manufaktur">Manufaktur</option>
                <option value="kantor">Kantor</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="role">Peran</label>
              <select id="role" name="role" className={inputCls} defaultValue="karyawan">
                <option value="karyawan">Karyawan</option>
                <option value="hrd">HRD</option>
                <option value="admin">Admin</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="salaryMode">Mode gaji</label>
              <select id="salaryMode" name="salaryMode" className={inputCls} defaultValue="bulanan">
                <option value="bulanan">Bulanan</option>
                <option value="harian">Harian</option>
                <option value="borongan">Borongan</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="baseSalary">Gaji pokok (Rp/bulan)</label>
              <input id="baseSalary" name="baseSalary" type="number" min={0} defaultValue={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="positionAllowance">Tunjangan jabatan (Rp)</label>
              <input id="positionAllowance" name="positionAllowance" type="number" min={0} defaultValue={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="tenureAllowance">Tunjangan masa kerja (Rp)</label>
              <input id="tenureAllowance" name="tenureAllowance" type="number" min={0} defaultValue={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="monthlyPcsTarget">Target pcs bulanan</label>
              <input id="monthlyPcsTarget" name="monthlyPcsTarget" type="number" min={0} defaultValue={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="clockInTime">Jam masuk</label>
              <input id="clockInTime" name="clockInTime" type="time" defaultValue={defaultClockIn} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="radiusMeters">Radius absensi khusus (meter, kosong = default)</label>
              <input id="radiusMeters" name="radiusMeters" type="number" min={0} className={inputCls} placeholder="Contoh: 300" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="annualLeaveQuota">Kuota cuti tahunan (hari)</label>
              <input id="annualLeaveQuota" name="annualLeaveQuota" type="number" min={0} defaultValue={12} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="tanggalMasuk">Tanggal masuk (prorata cuti, boleh kosong)</label>
              <input id="tanggalMasuk" name="tanggalMasuk" type="date" className={inputCls} />
            </div>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-700">
              <input type="checkbox" name="allowOutsideArea" className="h-4 w-4" /> Diizinkan absen di luar area
            </label>
          </div>
        </ActionForm>
      </Card>

      <Card>
        <SectionTitle title="Daftar karyawan" sub={`${employees.length} karyawan (termasuk yang nonaktif).`} />
        {employees.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada karyawan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {employees.map((e) => (
              <li key={e.id} className="py-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-semibold">{e.name} {!e.active && <span className="text-rose-600">(nonaktif)</span>}</p>
                    <p className="text-xs text-[#4a5a7d]">
                      {e.role === "admin" ? "Admin" : e.role === "hrd" ? "HRD" : "Karyawan"} • {e.type} • Mode gaji {e.salaryMode} • Gaji pokok Rp{e.baseSalary.toLocaleString("id-ID")} • Tunjangan jabatan Rp{e.positionAllowance.toLocaleString("id-ID")} • Tunjangan masa kerja Rp{e.tenureAllowance.toLocaleString("id-ID")} • Target {e.monthlyPcsTarget.toLocaleString("id-ID")} pcs/bulan • Kuota cuti {e.annualLeaveQuota} hari • Jam masuk {e.clockInTime} WIB
                      {e.radiusMeters != null ? ` • Radius ${e.radiusMeters} m` : ""}{e.allowOutsideArea ? " • Boleh di luar area" : ""}{e.tanggalMasuk ? ` • Masuk ${e.tanggalMasuk}` : " • Tanggal masuk belum diisi (kuota cuti penuh)"}
                    </p>
                  </div>
                  <ActionForm
                    action={toggleEmployeeAction}
                    submitLabel={e.active ? "Nonaktifkan" : "Aktifkan"}
                    submitClassName="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  >
                    <input type="hidden" name="id" value={e.id} />
                    <input type="hidden" name="active" value={e.active ? "false" : "true"} />
                  </ActionForm>
                </div>
                <div className="mt-3 grid max-w-xl gap-3 sm:grid-cols-2">
                  <ActionForm action={setTanggalMasukAction} submitLabel="Simpan Tanggal Masuk" submitClassName="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <input type="hidden" name="id" value={e.id} />
                    <input name="tanggalMasuk" type="date" defaultValue={e.tanggalMasuk ?? ""} className={inputCls} aria-label={`Tanggal masuk ${e.name}`} />
                  </ActionForm>
                  <ActionForm action={setEmployeePinAction} submitLabel="Atur Ulang PIN" submitClassName="rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
                    <input type="hidden" name="id" value={e.id} />
                    <div className="flex gap-2">
                      <div className="w-full"><PasswordInput name="pin" secretLabel="PIN" inputMode="numeric" required minLength={4} placeholder="PIN baru (min 4 digit)" /></div>
                    </div>
                  </ActionForm>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
