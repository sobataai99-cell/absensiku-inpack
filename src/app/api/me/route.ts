import { getCurrentUser } from "@/lib/session";

/**
 * Info pengguna yang sedang login, untuk AppShell (client).
 * Route handler selalu dinamis — dipakai karena layout root harus tetap
 * statis supaya bisa di-prerender (Next.js 16 + cacheComponents):
 * layout TIDAK BOLEH membaca cookies/sesi, kalau tidak build gagal
 * di halaman /_not-found. AppShell mengambil info ini sendiri.
 */
export async function GET() {
  const u = await getCurrentUser();
  return Response.json({
    user: u ? { name: u.name, role: u.role, type: u.type } : null,
  });
}
