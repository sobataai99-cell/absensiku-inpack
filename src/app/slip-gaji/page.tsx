import { connection } from "next/server";
import { requireUser } from "@/lib/session";
import { Card } from "@/components/ui";

export default async function SlipGajiPage() {
  await connection();
  await requireUser();
  return (
    <div className="space-y-6">
      <section>
        <h1 className="text-2xl font-bold tracking-tight text-[#0a0f38]">Slip Gaji</h1>
        <p className="mt-1 text-sm text-[#4a5a7d]">Slip gaji Anda per periode.</p>
      </section>
      <Card>
        <p className="text-base font-semibold text-[#0a0f38]">Slip gaji akan tampil setelah modul Payroll (Tahap 3).</p>
        <p className="mt-2 text-sm leading-relaxed text-[#4a5a7d]">
          Payroll — hitung gaji dari absensi dan laporan kerja, beserta slip gaji yang bisa dikunci — dibangun di
          SuperTimKu pada Tahap 3 blueprint SuperTeamKu. Sampai saat itu, aplikasi ini tidak menampilkan angka gaji
          apa pun, supaya tidak ada angka yang keliru atau menyesatkan.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-[#4a5a7d]">
          Yang sudah tercatat dan akan dipakai menghitung gaji nanti: kehadiran dan keterlambatan Anda (menu Rekap Saya),
          sisa cuti (menu Izin &amp; Cuti), dan laporan kerja yang sudah disetujui HRD (menu Laporan Kerja).
        </p>
      </Card>
    </div>
  );
}
