import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";
import { getEmployees } from "@/lib/data";
import { hasDb } from "@/db";
import LoginForm from "@/components/LoginForm";
import { DbNotice } from "@/components/ui";

export default async function LoginPage() {
  await connection();
  const existing = await getCurrentUser();
  if (existing) redirect("/");
  const employees = await getEmployees(true);
  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md space-y-6">
        <div className="text-center">
          <img src="/logo.png" alt="Logo AbsensiKu" className="mx-auto h-32 w-auto rounded-2xl bg-white p-2 shadow-md" />
          <h1 className="mt-3 text-2xl font-bold tracking-tight text-[#0a0f38]">AbsensiKu</h1>
          <p className="mt-1 text-sm text-[#4a5a7d]">Absensi &amp; Payroll Hybrid</p>
        </div>
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-[0_2px_10px_rgba(10,15,56,0.07)]">
          {!hasDb ? (
            <DbNotice />
          ) : employees.length === 0 ? (
            <p className="text-sm text-slate-600">
              Belum ada karyawan aktif. Admin perlu menambahkan karyawan dulu lewat Panel Admin
              (atau jalankan seed awal — lihat DEPLOY_NOTES.md).
            </p>
          ) : (
            <LoginForm employees={employees.map((e) => ({ id: e.id, name: e.name, role: e.role }))} />
          )}
        </div>
        <div className="text-center">
          <p className="text-xs text-slate-400">Digunakan oleh</p>
          <div className="mx-auto mt-2 w-32 max-w-full rounded-2xl bg-white p-2 shadow-md">
            <img src="/inpack-logo.jpg" alt="Inpack Solution" className="h-auto w-full" />
          </div>
        </div>
        <div className="text-center">
          <p className="text-[11px] leading-tight text-slate-500">by</p>
          <div className="mx-auto mt-1 w-[140px] rounded-xl bg-white p-1.5 shadow-sm">
            <img src="/rancang-alur.png" alt="Rancang Alur" className="h-auto w-full" />
          </div>
          <p className="mt-1.5 text-[11px] font-medium leading-tight text-slate-500">Rancang Sistem Sesuai Alurmu</p>
        </div>
      </div>
    </div>
  );
}
