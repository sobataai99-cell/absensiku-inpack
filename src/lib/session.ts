import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { absensiSessions, employees } from "@/db/schema";

export const SESSION_COOKIE = "absensi_session";
export const SESSION_DAYS = 30;

export type SessionUser = typeof employees.$inferSelect;

/** Karyawan yang sedang masuk (dari cookie sesi). null bila belum masuk / sesi tidak valid / DB belum terhubung. */
export async function getCurrentUser(): Promise<SessionUser | null> {
  if (!db) return null;
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const rows = await db
    .select({ employee: employees, expiresAt: absensiSessions.expiresAt })
    .from(absensiSessions)
    .innerJoin(employees, eq(absensiSessions.employeeId, employees.id))
    .where(eq(absensiSessions.token, token))
    .limit(1);
  const row = rows[0];
  if (!row || row.expiresAt < new Date() || !row.employee.active) return null;
  return row.employee;
}

/** Halaman yang butuh login: lempar ke /login bila belum masuk. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return user;
}

export function isHrd(user: SessionUser): boolean {
  return user.role === "hrd" || user.role === "admin";
}

export function isAdmin(user: SessionUser): boolean {
  return user.role === "admin";
}

/** Halaman HRD: hanya hrd/admin. */
export async function requireHrd(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isHrd(user)) redirect("/");
  return user;
}

/** Halaman Admin: hanya admin. */
export async function requireAdmin(): Promise<SessionUser> {
  const user = await requireUser();
  if (!isAdmin(user)) redirect("/");
  return user;
}
