import { and, asc, desc, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  attendanceLogs,
  auditLogs,
  employees,
  holidays,
  leaveOpeningBalances,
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

/** Status cek HRD untuk absen pinjam HP. */
export const BORROW_STATUS_LABEL: Record<string, string> = {
  menunggu: "Menunggu cek HRD",
  disetujui: "Disetujui HRD",
  ditolak: "Ditolak HRD",
};

/** Keterangan penanda absen pinjam HP untuk riwayat/rekap, mis.
 * "via HP Budi — menunggu cek HRD". Kosong bila absen HP sendiri. */
export function borrowedNote(l: { viaName?: string | null; borrowStatus?: string | null }): string {
  if (!l.viaName) return "";
  const status = l.borrowStatus ? (BORROW_STATUS_LABEL[l.borrowStatus] ?? l.borrowStatus) : "";
  return `via HP ${l.viaName}${status ? ` — ${status.toLowerCase()}` : ""}`;
}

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
    .where(and(eq(attendanceLogs.date, date), eq(attendanceLogs.isVoid, false)))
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
        eq(attendanceLogs.isVoid, false),
      ),
    )
    .orderBy(desc(attendanceLogs.date), asc(attendanceLogs.clockTime));
}

/** Antrean absen pinjam HP yang menunggu dicek HRD secara manual —
 * semacam antrean perizinan. Nama peminjam dari master karyawan, nama
 * pemilik HP dari snapshot di catatan (via_name). Terlama di atas. */
export async function getBorrowedPending() {
  if (!db) return [];
  return db
    .select({ log: attendanceLogs, borrowerName: employees.name })
    .from(attendanceLogs)
    .innerJoin(employees, eq(attendanceLogs.employeeId, employees.id))
    .where(and(eq(attendanceLogs.borrowStatus, "menunggu"), eq(attendanceLogs.isVoid, false)))
    .orderBy(asc(attendanceLogs.clockTime));
}

export async function getLeaves(status?: string) {
  if (!db) return [];
  const rows = await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.isVoid, false))
    .orderBy(desc(leaveRequests.createdAt));
  return status ? rows.filter((r) => r.status === status) : rows;
}

/** Semua perizinan termasuk yang dibatalkan (untuk daftar edit/batal HRD). */
export async function getAllLeaves() {
  if (!db) return [];
  return db.select().from(leaveRequests).orderBy(desc(leaveRequests.createdAt));
}

export async function getLeavesForEmployee(employeeId: string) {
  if (!db) return [];
  return db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, employeeId), eq(leaveRequests.isVoid, false)))
    .orderBy(desc(leaveRequests.createdAt));
}

/** Sisa kuota cuti tahun berjalan: kuota prorata tanggal masuk dikurangi
 * cuti menunggu+disetujui tahun ini dan saldo awal terpakai migrasi. */
export async function getLeaveBalance(
  employeeId: string,
  year: number,
): Promise<{ quota: number; used: number; remaining: number }> {
  const emp = await getEmployeeById(employeeId);
  let quota = emp?.annualLeaveQuota ?? 12;
  if (emp?.tanggalMasuk) {
    const [y, m] = emp.tanggalMasuk.split("-").map(Number);
    if (y === year && m) quota = Math.round((quota * (13 - m)) / 12);
    else if (y > year) quota = 0;
  }
  if (!db) return { quota, used: 0, remaining: quota };
  const rows = await db
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        eq(leaveRequests.type, "CUTI"),
        eq(leaveRequests.isVoid, false),
        ne(leaveRequests.status, "ditolak"),
        gte(leaveRequests.startDate, `${year}-01-01`),
        lte(leaveRequests.startDate, `${year}-12-31`),
      ),
    );
  const legacy = await db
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
  const ob = await db
    .select()
    .from(leaveOpeningBalances)
    .where(
      and(eq(leaveOpeningBalances.employeeId, employeeId), eq(leaveOpeningBalances.year, year)),
    )
    .limit(1);
  const used =
    rows.reduce((sum, r) => sum + r.days, 0) +
    legacy.reduce((sum, r) => sum + r.days, 0) +
    (ob[0]?.cutiUsedDays ?? 0);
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

export async function getAuditLogs(limit = 50) {
  if (!db) return [];
  return db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(limit);
}

/** Nilai borongan dari SNAPSHOT tarif di laporan (bukan master hari ini).
 * Laporan lama tanpa snapshot memakai tarif master sebagai cadangan. */
export function workReportFee(
  r: { feeSnapshot: number | null },
  tariff?: { fee: number } | null,
): number {
  return r.feeSnapshot ?? tariff?.fee ?? 0;
}

export function workReportValue(
  r: { qty: number; feeSnapshot: number | null },
  tariff?: { fee: number } | null,
): number {
  return r.qty * workReportFee(r, tariff);
}

/** Apakah tanggal ini hari libur (dari tabel holidays)? */
export async function isHoliday(date: string): Promise<boolean> {
  if (!db) return false;
  const rows = await db.select().from(holidays).where(eq(holidays.date, date)).limit(1);
  return rows.length > 0;
}

/* ---------- Tahap berikutnya & rekap mingguan (tombol pintar) ---------- */

/** Urutan tombol pintar (ditentukan server, seperti aplikasi lama):
 * masuk (IN) → istirahat ke-1 (B-OUT) → istirahat ke-2 (B-IN) → pulang (OUT) → selesai. */
export type NextStage =
  | { type: "masuk"; label: string }
  | { type: "istirahat"; sub: "B-OUT" | "B-IN"; label: string }
  | { type: "pulang"; label: string }
  | { type: "selesai"; label: string };

export function nextStageFromLogs(logs: Array<{ kind: string; dayStatus?: string }>): NextStage {
  // Catatan "Tanpa Kabar" (ditandai manual oleh HRD/Admin) bukan absen masuk
  // sungguhan: abaikan saat menentukan tahap — karyawan yang datang belakangan
  // tetap bisa absen masuk seperti biasa.
  const real = logs.filter((l) => !(l.kind === "masuk" && l.dayStatus === "tanpa_kabar"));
  const has = (k: string) => real.some((l) => l.kind === k);
  const istirahatCount = real.filter((l) => l.kind === "istirahat").length;
  if (!has("masuk")) return { type: "masuk", label: "ABSEN MASUK (IN)" };
  if (has("pulang")) return { type: "selesai", label: "Absensi hari ini selesai" };
  if (istirahatCount === 0) return { type: "istirahat", sub: "B-OUT", label: "ISTIRAHAT KELUAR (B-OUT)" };
  if (istirahatCount === 1) return { type: "istirahat", sub: "B-IN", label: "ISTIRAHAT MASUK (B-IN)" };
  return { type: "pulang", label: "ABSEN PULANG (OUT)" };
}

export async function getNextStage(
  employeeId: string,
  date: string,
  logs?: Array<{ kind: string }>,
): Promise<NextStage> {
  // Bila log hari ini sudah diambil pemanggil, pakai itu — jangan query dua kali.
  const rows = logs ?? (await getLogsForEmployee(employeeId, date, date));
  return nextStageFromLogs(rows);
}

export type WeekDay = {
  date: string;
  in: string | null;
  bOut: string | null;
  bIn: string | null;
  out: string | null;
  status: string;
  /** Penanda pinjam HP pada ketukan masuk hari itu (nama pemilik HP + status cek), bila ada. */
  viaName: string | null;
  borrowStatus: string | null;
};

/** Murni (tanpa DB): susun rekap mingguan dari baris log + daftar tanggal. */
export function weekRecapFromLogs(
  logs: Array<{
    date: string;
    kind: string;
    clockTime: Date;
    dayStatus: string;
    viaName?: string | null;
    borrowStatus?: string | null;
  }>,
  dates: string[],
): WeekDay[] {
  const byDate = new Map<string, typeof logs>();
  for (const l of logs) {
    const arr = byDate.get(l.date);
    if (arr) arr.push(l);
    else byDate.set(l.date, [l]);
  }
  return dates.map((dateStr) => {
    const dayLogs = byDate.get(dateStr) ?? [];
    const at = (k: string, idx = 0) => {
      const found = dayLogs.filter((l) => l.kind === k);
      return found[idx] ? timeWib(found[idx].clockTime) : null;
    };
    const masuk =
      dayLogs.find((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar") ??
      dayLogs.find((l) => l.kind === "masuk");
    const masukNyata = dayLogs.find(
      (l) => l.kind === "masuk" && (l.dayStatus === "hadir" || l.dayStatus === "terlambat"),
    );
    return {
      date: dateStr,
      in: masukNyata ? timeWib(masukNyata.clockTime) : null,
      bOut: at("istirahat", 0),
      bIn: at("istirahat", 1),
      out: at("pulang"),
      status: masuk ? (DAY_STATUS_LABEL[masuk.dayStatus] ?? masuk.dayStatus) : "—",
      viaName: masukNyata?.viaName ?? null,
      borrowStatus: masukNyata?.borrowStatus ?? null,
    };
  });
}

/** Rekap 7 hari terakhir (hari ini + 6 hari sebelumnya), untuk layar absen.
 * SATU query rentang tanggal (bukan 7 query berurutan), lalu dikelompokkan
 * per tanggal di memori. */
export async function getWeekRecap(employeeId: string): Promise<WeekDay[]> {
  const now = Date.now();
  const dates: string[] = [];
  for (let i = 6; i >= 0; i--) {
    const d = new Date(now - i * 24 * 60 * 60 * 1000);
    dates.push(d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" }));
  }
  const logs = await getLogsForEmployee(employeeId, dates[0], dates[dates.length - 1]);
  return weekRecapFromLogs(logs, dates);
}
