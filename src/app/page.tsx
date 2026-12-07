import { connection } from "next/server";
import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/session";

/**
 * Halaman utama (/) — bukan dashboard lagi, langsung ke layar kerja tiap peran,
 * seperti aplikasi lama yang langsung membuka layar Absen:
 * - HRD → Panel HRD
 * - Karyawan / Admin → layar Absen (Admin juga absen seperti karyawan)
 */
export default async function HomePage() {
  await connection();
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  redirect(user.role === "hrd" ? "/hrd" : "/absen");
}
