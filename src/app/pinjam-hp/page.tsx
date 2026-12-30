import { connection } from "next/server";
import { redirect } from "next/navigation";
import { hasDb } from "@/db";
import { requireUser } from "@/lib/session";
import { getEmployees } from "@/lib/data";
import { DbNotice } from "@/components/ui";
import BorrowedCapture from "@/components/BorrowedCapture";

/**
 * Tab Pinjam HP (karyawan + admin): teman yang lupa bawa HP absen lewat HP
 * ini dengan nama + PIN-nya sendiri. HRD tidak memakai tab ini — antrean
 * cek manualnya ada di Panel HRD.
 */
export default async function PinjamHpPage() {
  await connection();
  const user = await requireUser();
  if (user.role === "hrd") redirect("/hrd");
  const employees = (await getEmployees(true))
    .filter((e) => e.id !== user.id && e.role !== "hrd")
    .map((e) => ({ id: e.id, name: e.name }));

  return (
    <div className="space-y-4">
      {!hasDb && <DbNotice />}
      <BorrowedCapture ownerName={user.name} employees={employees} />
    </div>
  );
}
