import { connection } from "next/server";
import { hasDb } from "@/db";
import { requireUser, isHrd } from "@/lib/session";
import { LEAVE_TYPE_LABEL, getLeaveBalance, getLeavesForEmployee } from "@/lib/data";
import { Card, DbNotice, SectionTitle } from "@/components/ui";
import LeaveForm from "@/components/LeaveForm";

const STATUS_LABEL: Record<string, string> = { menunggu: "Menunggu", disetujui: "Disetujui", ditolak: "Ditolak" };

export default async function IzinPage() {
  await connection();
  const user = await requireUser();
  const year = new Date().getFullYear();
  const [balance, mine] = await Promise.all([
    getLeaveBalance(user.id, year),
    getLeavesForEmployee(user.id),
  ]);
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Izin &amp; Cuti</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">
          Ajukan izin, sakit, atau cuti. HRD menyetujui atau menolak — keputusannya tercatat beserta namanya.
          {isHrd(user) ? " Persetujuan dilakukan di Panel HRD." : ""}
        </p>
      </section>
      {!hasDb && <DbNotice />}
      <Card>
        <SectionTitle title="Ajukan izin / sakit / cuti" sub={`Kuota cuti tahun ${year}: ${balance.quota} hari • Sudah dipakai: ${balance.used} hari • Sisa: ${balance.remaining} hari.`} />
        <LeaveForm remaining={balance.remaining} />
      </Card>
      <Card>
        <SectionTitle title="Riwayat pengajuan saya" sub="Status terbaru di atas." />
        {mine.length === 0 ? (
          <p className="text-sm text-[#4a5a7d]">Belum ada pengajuan.</p>
        ) : (
          <ul className="divide-y divide-slate-200">
            {mine.map((l) => (
              <li key={l.id} className="py-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-semibold">{LEAVE_TYPE_LABEL[l.type] ?? l.type} — {l.days} hari ({l.startDate} s/d {l.endDate})</p>
                  <span className={`rounded-full px-3 py-1 text-xs font-bold ${l.status === "disetujui" ? "bg-emerald-50 text-emerald-700" : l.status === "ditolak" ? "bg-rose-50 text-rose-700" : "bg-amber-50 text-amber-700"}`}>
                    {STATUS_LABEL[l.status] ?? l.status}
                  </span>
                </div>
                <p className="mt-1 text-sm text-[#4a5a7d]">{l.reason}</p>
                {l.note ? <p className="mt-1 text-xs text-[#4a5a7d]">{l.note}</p> : null}
                {l.decidedBy && <p className="mt-1 text-xs text-slate-500">Diputuskan oleh {l.decidedBy}{l.decidedAt ? ` • ${new Date(l.decidedAt).toLocaleDateString("id-ID")}` : ""}</p>}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
