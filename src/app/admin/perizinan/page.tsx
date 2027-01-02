import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireAdmin } from "@/lib/session";
import { getSettingsMap, settingNum } from "@/lib/data";
import { CATEGORY_LABEL, getLeaveTypes } from "@/lib/leave";
import { saveLeavePointAction, saveLeaveTypeAction } from "@/app/actions";
import { Card, DbNotice, SectionTitle, inputCls } from "@/components/ui";
import ActionForm from "@/components/ActionForm";
import HelpTip from "@/components/HelpTip";

/**
 * Pengaturan Perizinan (sub-menu Pengaturan Admin): aturan 11 jenis izin
 * TIDAK ditanam mati — Admin bisa mengubah kuota, batas aju, wajib bukti,
 * efek absen bolong, aktif/nonaktif. Perubahan berlog lama→baru dan hanya
 * berlaku pengajuan berikutnya; data lama tidak berubah diam-diam.
 */
export default async function AdminPerizinanPage() {
  await connection();
  await requireAdmin();
  const [types, cfg] = await Promise.all([getLeaveTypes(false), getSettingsMap()]);
  const poin = settingNum(cfg, "point_telat_perizinan", 1);
  return (
    <div className="space-y-4">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">
          Pengaturan Perizinan{" "}
          <HelpTip title="Aturan perizinan">
            Nilai bawaan mengikuti aturan perusahaan lama. Mengubah kuota/batas aju di sini berlaku
            untuk pengajuan berikutnya dan tercatat di audit log (siapa, kapan, nilai lama ke baru).
            Pengajuan yang sudah ada tidak berubah. Kuota kosong = tanpa batas. Batas aju: offset
            -1 = H-1, 0 = hari yang sama, 1 = H+1, ditambah jam batas WIB.
          </HelpTip>
        </h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          {types.length} jenis perizinan. Ubah langsung di barisnya lalu Simpan.
        </p>
      </section>
      {!hasDb && <DbNotice />}

      <Card>
        <SectionTitle title="Poin telat aju" sub="Poin tercatat di izin yang melewati batas aju, dipakai slip gaji Tahap 5." />
        <ActionForm action={saveLeavePointAction} submitLabel="Simpan Poin">
          <div className="max-w-xs">
            <label className="mb-1 block text-sm font-semibold text-slate-700" htmlFor="pointTelatPerizinan">
              Poin per pengajuan telat
            </label>
            <input
              id="pointTelatPerizinan"
              name="pointTelatPerizinan"
              type="number"
              min={0}
              defaultValue={poin}
              className={inputCls}
            />
          </div>
        </ActionForm>
      </Card>

      {types.map((t) => (
        <Card key={t.id}>
          <SectionTitle
            title={`${t.name} (${t.code})`}
            sub={`${CATEGORY_LABEL[t.category] ?? t.category} • ${t.active ? "Aktif" : "Nonaktif"}`}
          />
          <ActionForm action={saveLeaveTypeAction} submitLabel="Simpan Aturan">
            <input type="hidden" name="id" value={t.id} />
            <input type="hidden" name="code" value={t.code} />
            <input type="hidden" name="sortOrder" value={t.sortOrder} />
            <div className="grid gap-3 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Nama</label>
                <input name="name" defaultValue={t.name} required className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Kategori</label>
                <select name="category" defaultValue={t.category} className={inputCls}>
                  <option value="izin">Izin</option>
                  <option value="ganti_hari">Ganti Hari (hutang hari)</option>
                  <option value="ganti_jam">Ganti Jam (hutang jam)</option>
                  <option value="lembur">Lembur</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Satuan kuota</label>
                <select name="quotaUnit" defaultValue={t.quotaUnit} className={inputCls}>
                  <option value="hari">Hari</option>
                  <option value="menit">Menit</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Kuota bulanan (kosong = bebas)</label>
                <input name="quotaMonthly" type="number" min={0} defaultValue={t.quotaMonthly ?? ""} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Kuota tahunan (kosong = bebas)</label>
                <input name="quotaYearly" type="number" min={0} defaultValue={t.quotaYearly ?? ""} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Maks kali/bulan (kosong = bebas)</label>
                <input name="quotaFreqMonthly" type="number" min={0} defaultValue={t.quotaFreqMonthly ?? ""} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Batas aju (offset hari)</label>
                <input name="maxSubmitDayOffset" type="number" min={-7} max={7} defaultValue={t.maxSubmitDayOffset} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Jam batas aju (WIB)</label>
                <input name="maxSubmitTime" type="time" defaultValue={t.maxSubmitTime} className={inputCls} />
              </div>
              <div>
                <label className="mb-1 block text-sm font-semibold text-slate-700">Efek absen bolong</label>
                <select name="missingPunchEffect" defaultValue={t.missingPunchEffect} className={inputCls}>
                  <option value="exempt_all">Bebas semua ketukan</option>
                  <option value="tolerate_1">Toleransi 1 ketukan</option>
                  <option value="none">Tidak ada efek</option>
                </select>
              </div>
            </div>
            <div className="flex flex-wrap gap-4 text-sm font-semibold text-slate-700">
              <label className="flex items-center gap-2">
                <input type="checkbox" name="requiresProof" defaultChecked={t.requiresProof} className="h-4 w-4" />
                Wajib bukti foto
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="requiresDurationMinutes" defaultChecked={t.requiresDurationMinutes} className="h-4 w-4" />
                Pakai durasi menit
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="requiresReplacementDate" defaultChecked={t.requiresReplacementDate} className="h-4 w-4" />
                Pakai tanggal pengganti
              </label>
              <label className="flex items-center gap-2">
                <input type="checkbox" name="active" defaultChecked={t.active} className="h-4 w-4" />
                Aktif
              </label>
            </div>
          </ActionForm>
        </Card>
      ))}

      <Card>
        <SectionTitle title="Tambah jenis perizinan baru" sub="Kode unik huruf besar, contoh: IZIN_MELAHIRKAN." />
        <ActionForm action={saveLeaveTypeAction} submitLabel="Tambah Jenis Izin">
          <div className="grid gap-3 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Kode</label>
              <input name="code" required className={inputCls} placeholder="IZIN_BARU" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Nama</label>
              <input name="name" required className={inputCls} placeholder="Nama jenis izin" />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Kategori</label>
              <select name="category" defaultValue="izin" className={inputCls}>
                <option value="izin">Izin</option>
                <option value="ganti_hari">Ganti Hari (hutang hari)</option>
                <option value="ganti_jam">Ganti Jam (hutang jam)</option>
                <option value="lembur">Lembur</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Satuan kuota</label>
              <select name="quotaUnit" defaultValue="hari" className={inputCls}>
                <option value="hari">Hari</option>
                <option value="menit">Menit</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Kuota bulanan (kosong = bebas)</label>
              <input name="quotaMonthly" type="number" min={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Kuota tahunan (kosong = bebas)</label>
              <input name="quotaYearly" type="number" min={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Maks kali/bulan (kosong = bebas)</label>
              <input name="quotaFreqMonthly" type="number" min={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Batas aju (offset hari)</label>
              <input name="maxSubmitDayOffset" type="number" min={-7} max={7} defaultValue={0} className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Jam batas aju (WIB)</label>
              <input name="maxSubmitTime" type="time" defaultValue="23:59" className={inputCls} />
            </div>
            <div>
              <label className="mb-1 block text-sm font-semibold text-slate-700">Efek absen bolong</label>
              <select name="missingPunchEffect" defaultValue="exempt_all" className={inputCls}>
                <option value="exempt_all">Bebas semua ketukan</option>
                <option value="tolerate_1">Toleransi 1 ketukan</option>
                <option value="none">Tidak ada efek</option>
              </select>
            </div>
          </div>
          <div className="flex flex-wrap gap-4 text-sm font-semibold text-slate-700">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="requiresProof" className="h-4 w-4" /> Wajib bukti foto
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="requiresDurationMinutes" className="h-4 w-4" /> Pakai durasi menit
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="requiresReplacementDate" className="h-4 w-4" /> Pakai tanggal pengganti
            </label>
            <label className="flex items-center gap-2">
              <input type="checkbox" name="active" defaultChecked className="h-4 w-4" /> Aktif
            </label>
          </div>
        </ActionForm>
      </Card>
    </div>
  );
}
