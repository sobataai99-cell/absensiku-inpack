import { and, asc, desc, eq, gte, lte } from "drizzle-orm";
import { db } from "@/db";
import {
  attendanceLogs,
  employees,
  holidays,
  leaveRequests,
  settings,
  workReports,
  workTariffs,
} from "@/db/schema";

/** Tanggal hari ini (YYYY-MM-DD) dan jam (HH:MM) zona Asia/Jakarta. */
export function todayWib(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

export function timeWib(d = new Date()): string {
  return d.toLocaleTimeString("id-ID", {
    timeZone: "Asia/Jakarta",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
}

export function formatRupiah(n: number): string {
  return "Rp" + n.toLocaleString("id-ID");
}

export const DAY_STATUS_LABEL: Record<string, string> = {
  hadir: "Hadir",
  terlambat: "Terlambat",
  izin: "Izin",
  sakit: "Sakit",
  cuti: "Cuti",
  tanpa_kabar: "Tanpa Kabar",
};

export const LEAVE_TYPE_LABEL: Record<string, string> = {
  izin: "Izin",
  sakit: "Sakit",
  cuti: "Cuti",
};

export async function getSettingsMap(): Promise<Record<string, string>> {
  if (!db) return {};
  const rows = await db.select().from(settings);
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

export function settingNum(map: Record<string, string>, key: string, fallback: number): number {
  const v = Number(map[key]);
  return Number.isFinite(v) && map[key] !== "" ? v : fallback;
}

export async function getEmployees(activeOnly = false) {
  if (!db) return [];
  const rows = await db.select().from(employees).orderBy(asc(employees.name));
  return activeOnly ? rows.filter((e) => e.active) : rows;
}

export async function getEmployeeById(id: string) {
  if (!db) return null;
  const rows = await db.select().from(employees).where(eq(employees.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function getTariffs() {
  if (!db) return [];
  return db.select().from(workTariffs).orderBy(asc(workTariffs.group), asc(workTariffs.name));
}

export async function getHolidays() {
  if (!db) return [];
  return db.select().from(holidays).orderBy(asc(holidays.date));
}

export async function getLogsForDate(date: string) {
  if (!db) return [];
  return db
    .select()
    .from(attendanceLogs)
    .where(eq(attendanceLogs.date, date))
    .orderBy(asc(attendanceLogs.clockTime));
}

export async function getLogsForEmployee(employeeId: string, from: string, to: string) {
  if (!db) return [];
  return db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employeeId),
        gte(attendanceLogs.date, from),
        lte(attendanceLogs.date, to),
      ),
    )
    .orderBy(desc(attendanceLogs.date), asc(attendanceLogs.clockTime));
}

export async function getLeaves(status?: string) {
  if (!db) return [];
  const rows = await db.select().from(leaveRequests).orderBy(desc(leaveRequests.createdAt));
  return status ? rows.filter((r) => r.status === status) : rows;
}

export async function getLeavesForEmployee(employeeId: string) {
  if (!db) return [];
  return db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.employeeId, employeeId))
    .orderBy(desc(leaveRequests.createdAt));
}

/** Sisa kuota cuti tahun berjalan: kuota tahunan - hari cuti yang sudah disetujui tahun ini. */
export async function getLeaveBalance(
  employeeId: string,
  year: number,
): Promise<{ quota: number; used: number; remaining: number }> {
  const emp = await getEmployeeById(employeeId);
  const quota = emp?.annualLeaveQuota ?? 12;
  if (!db) return { quota, used: 0, remaining: quota };
  const rows = await db
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        eq(leaveRequests.type, "cuti"),
        eq(leaveRequests.status, "disetujui"),
        gte(leaveRequests.startDate, `${year}-01-01`),
        lte(leaveRequests.startDate, `${year}-12-31`),
      ),
    );
  const used = rows.reduce((s, r) => s + r.days, 0);
  return { quota, used, remaining: quota - used };
}

export async function getWorkReports(employeeId?: string) {
  if (!db) return [];
  const rows = await db
    .select()
    .from(workReports)
    .orderBy(desc(workReports.date), desc(workReports.createdAt));
  return employeeId ? rows.filter((r) => r.employeeId === employeeId) : rows;
}

/** Apakah tanggal ini hari libur (dari tabel holidays)? */
export async function isHoliday(date: string): Promise<boolean> {
  if (!db) return false;
  const rows = await db.select().from(holidays).where(eq(holidays.date, date)).limit(1);
  return rows.length > 0;
}
