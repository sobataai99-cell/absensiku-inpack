import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser, isHrd } from "@/lib/session";
import { getLeavesForEmployee, timeWib } from "@/lib/data";
import {
  OBLIGATION_LABEL,
  PROOF_LABEL,
  formatMenit,
  getObligations,
  leaveTypeName,
  quotaSummary,
} from "@/lib/leave";
import { Card, DbNotice, SectionTitle, StatCard } from "@/components/ui";
import LeaveForm, { ProofUploadForm } from "@/components/LeaveForm";
import HelpTip from "@/components/HelpTip";

const STATUS_LABEL: Record<string, string> = { menunggu: "Menunggu", disetujui: "Disetujui", ditolak: "Ditolak" };

export default async function IzinPage() {
  await connection();
  const user = await requireUser();
  const [quotas, mine, obligations] = await Promise.all([
    quotaSummary(user),
    getLeavesForEmployee(user.id),
    getObligations(user.id),
  ]);
  const cuti = quotas.find((q) => q.type.code === "CUTI");
  return (
    <div className="space-y-4">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">
          Perizinan{" "}
          <HelpTip title="Perizinan">
            11 jenis izin aturan perusahaan. Kuota dan batas waktu aju tampil di form — lewat batas
            ditandai TELAT AJU dan poinnya tercatat. Ganti Hari/Ganti Jam menimbulkan hutang yang
            harus diganti; cicilan ganti jam lewat tombol Ganti Jam di tab Absen sesudah pulang.
            Izin Lembur yang disetujui membuka tombol Lembur di tab Absen.
            {isHrd(user) ? " Persetujuan dilakukan di Panel HRD." : ""}
          </HelpTip>
        </h1>
      </section>
      {!hasDb && <DbNotice />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard
          tone="blue"
          label="Sisa Cuti"
          value={cuti ? `${cuti.remainingYear ?? 0} hari` : "—"}
          sub={cuti ? `kuota ${cuti.quotaYearly ?? 0} • terpakai ${cuti.usedYear}${user.tanggalMasuk ? " • prorata tanggal masuk" : ""}` : undefined}
        />
        <StatCard
          tone={obligations.hutangJamMenit > 0 ? "orange" : "green"}
          label="Hutang Jam"
          value={formatMenit(obligations.hutangJamMenit)}
          sub={obligations.gantiJam.length > 0 ? `${obligations.gantiJam.length} kewajiban aktif` : "Tidak ada hutang jam"}
        />
        <StatCard
          tone={obligations.gantiHari.length > 0 ? "orange" : "green"}
          label="Hutang Hari"
          value={`${obligations.gantiHari.length} hari`}
          sub={
            obligations.gantiHari.length > 0
              ? `pengganti terdekat ${obligations.gantiHari[0].endDate}`
              : "Tidak ada hutang hari"
          }
        />
        <StatCard
          tone="purple"
          label="Menunggu HRD"
          value={mine.filter((l) => l.status === "menunggu").length}
          sub="Pengajuan belum diputuskan"
        />
      </div>

      <Card>
        <SectionTitle title="Sisa kuota per jenis" sub="Bulan & tahun berjalan. Kuota penuh = pengajuan ditolak sistem." />
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {quotas.map((q) => (
            <div key={q.type.id} className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
              <p className="text-xs font-extrabold tracking-wide text-[#0a0f38] uppercase">{q.type.name}</p>
              <p className="mt-0.5 text-xs text-[#4a5a7d]">
                {q.quotaMonthly != null && (
                  <>Bulan: sisa {q.remainingMonth}/{q.quotaMonthly} {q.type.quotaUnit}. </>
                )}
                {q.quotaYearly != null && (
                  <>Tahun: sisa {q.remainingYear}/{q.quotaYearly} {q.type.quotaUnit}. </>
                )}
                {q.quotaMonthly == null && q.quotaYearly == null && <>Tanpa batas kuota. </>}
                {q.type.quotaFreqMonthly != null && <>Maks {q.type.quotaFreqMonthly}x/bln.</>}
              </p>
            </div>
          ))}
        </div>
      </Card>

      <Card>
        <SectionTitle title="Ajukan perizinan" />
        <LeaveForm
          types={quotas.map((q) => ({
            id: q.type.id,
            code: q.type.code,
            name: q.type.name,
            category: q.type.category,
            requiresReplacementDate: q.type.requiresReplacementDate,
            requiresDurationMinutes: q.type.requiresDurationMinutes,
            requiresProof: q.type.requiresProof,
            maxSubmitDayOffset: q.type.maxSubmitDayOffset,
            maxSubmitTime: q.type.maxSubmitTime,
            quotaMonthly: q.quotaMonthly,
            quotaYearly: q.quotaYearly,
            quotaUnit: q.type.quotaUnit,
            quotaFreqMonthly: q.type.quotaFreqMonthly,
            remainingMonth: q.remainingMonth,
            remainingYear: q.remainingYear,
          }))}
        />
      </Card>

      {(obligations.gantiJam.length > 0 || obligations.gantiHari.length > 0 || obligations.sessions.length > 0) && (
        <Card>
          <SectionTitle
            title="Kewajiban saya"
            sub="Hutang jam dicicil di tab Absen sesudah pulang (tombol Ganti Jam). Log cicilan di bawah."
          />
          <ul className="divide-y divide-slate-200">
            {obligations.gantiJam.map((g) => (
              <li key={g.id} className="py-2 text-sm">
                <strong>{leaveTypeName(g)}</strong> {g.startDate} — hutang {formatMenit(g.targetMinutes)},
                tercicil {formatMenit(g.realizedMinutes)}, <strong>sisa {formatMenit(g.remainingMinutes)}</strong>
              </li>
            ))}
            {obligations.gantiHari.map((g) => (
              <li key={g.id} className="py-2 text-sm">
                <strong>{leaveTypeName(g)}</strong> izin {g.startDate} — wajib masuk pengganti{" "}
                <strong>{g.endDate}</strong>
              </li>
            ))}
          </ul>
          {obligations.sessions.length > 0 && (
            <>
              <p className="mt-3 mb-1 text-sm font-bold text-slate-700">Log cicilan ganti jam</p>
              <ul className="divide-y divide-slate-100">
                {obligations.sessions.slice(0, 10).map((s) => (
                  <li key={s.id} className="py-1.5 text-xs text-[#4a5a7d]">
                    {s.date} • {timeWib(s.inTime)}–{s.outTime ? timeWib(s.outTime) : "…"} WIB •{" "}
                    {s.status === "closed"
                      ? `${formatMenit(s.realizedMinutes)} tercicil`
                      : s.status === "expired"
                        ? "sesi kedaluwarsa (lupa ditutup)"
                        : "sesi berjalan"}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}

      <Card>
        <SectionTitle title="Riwayat pengajuan saya" sub="Status terbaru di atas." />
        {mine.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada pengajuan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {mine.map((l) => (
              <li key={l.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">
                    {leaveTypeName(l)} —{" "}
                    {l.targetMinutes > 0 ? formatMenit(l.targetMinutes) : `${l.days} hari`} ({l.startDate}
                    {l.endDate !== l.startDate ? ` s/d ${l.endDate}` : ""})
                  </p>
                  <span
                    className={`rounded-full px-3 py-1 text-xs font-bold ${l.status === "disetujui" ? "bg-emerald-50 text-emerald-700" : l.status === "ditolak" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}
                  >
                    {STATUS_LABEL[l.status] ?? l.status}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#4a5a7d]">{l.reason}</p>
                <p className="mt-1 flex flex-wrap gap-1 text-xs">
                  {l.isLateSubmission && (
                    <span className="rounded-full bg-rose-100 px-2 py-0.5 font-bold text-rose-700">
                      TELAT AJU • poin {l.latePoints}
                    </span>
                  )}
                  {l.proofStatus !== "tidak_wajib" && (
                    <span
                      className={`rounded-full px-2 py-0.5 font-bold ${l.proofStatus === "sudah_upload" ? "bg-emerald-100 text-emerald-700" : "bg-amber-100 text-amber-800"}`}
                    >
                      {PROOF_LABEL[l.proofStatus] ?? l.proofStatus}
                    </span>
                  )}
                  {l.obligationStatus !== "none" && (
                    <span className="rounded-full bg-blue-100 px-2 py-0.5 font-bold text-blue-800">
                      {OBLIGATION_LABEL[l.obligationStatus] ?? l.obligationStatus}
                      {l.category === "ganti_jam"
                        ? ` • tercicil ${formatMenit(l.realizedMinutes)}/${formatMenit(l.targetMinutes)}`
                        : ""}
                    </span>
                  )}
                  {l.proofId && (
                    <a href={`/api/photo/${l.proofId}`} target="_blank" rel="noreferrer" className="font-bold text-blue-800 underline">
                      Lihat bukti
                    </a>
                  )}
                </p>
                {l.note ? <p className="mt-1 text-xs text-[#4a5a7d]">{l.note}</p> : null}
                {l.decidedBy && (
                  <p className="mt-1 text-xs text-slate-500">
                    Diputuskan oleh {l.decidedBy}
                    {l.decidedAt ? ` • ${new Date(l.decidedAt).toLocaleDateString("id-ID")}` : ""}
                  </p>
                )}
                {l.proofStatus === "belum_upload" && l.status !== "ditolak" && (
                  <ProofUploadForm leaveId={l.id} />
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
