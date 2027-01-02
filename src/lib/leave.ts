import { and, asc, desc, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  attendanceLogs,
  employees,
  gantiJamSessions,
  holidays,
  leaveOpeningBalances,
  leaveRequests,
  leaveTypes,
  mediaUploads,
} from "@/db/schema";
import { getEmployeeById, getSettingsMap, settingNum, timeWib, todayWib } from "@/lib/data";
import { logAudit, type Actor } from "@/lib/audit";

/**
 * Inti Tahap 3 Perizinan: 11 jenis izin aturan lama (master leave_types,
 * bisa diubah Admin di Pengaturan Perizinan), kuota bulanan/tahunan/
 * frekuensi, batas aju + TELAT AJU berpoin tercatat, bukti + susulan,
 * kewajiban ganti hari/ganti jam (hutang + cicilan FIFO), izin lembur,
 * prorata cuti dari tanggal masuk, saldo awal migrasi, Masuk Normal.
 * Aturan bawaan persis aplikasi lama; nilai yang diubah Admin berlaku
 * untuk pengajuan berikutnya — data lama tidak berubah diam-diam
 * (nama jenis + poin telat tersnapshot di baris izinnya).
 */

export type LeaveType = typeof leaveTypes.$inferSelect;
export type LeaveRequest = typeof leaveRequests.$inferSelect;
export type Employee = typeof employees.$inferSelect;
export type Result = { ok: boolean; message: string; id?: string };

export const CATEGORY_LABEL: Record<string, string> = {
  izin: "Izin",
  ganti_hari: "Ganti Hari",
  ganti_jam: "Ganti Jam",
  lembur: "Lembur",
};

export const OBLIGATION_LABEL: Record<string, string> = {
  none: "—",
  aktif: "Hutang aktif",
  kurang: "Hutang kurang (tercicil sebagian)",
  selesai: "Kewajiban selesai",
};

export const PROOF_LABEL: Record<string, string> = {
  tidak_wajib: "Bukti tidak wajib",
  belum_upload: "Bukti belum diunggah",
  sudah_upload: "Bukti sudah diunggah",
};

/** Nama tampil jenis izin: snapshot baru, atau label lama izin/sakit/cuti. */
export function leaveTypeName(l: { type: string; typeName?: string | null }): string {
  if (l.typeName) return l.typeName;
  return { izin: "Izin", sakit: "Sakit", cuti: "Cuti" }[l.type] ?? l.type;
}

/** Status hari (day_status) untuk izin disetujui, mengikuti jenisnya. */
export function dayStatusForLeave(l: { type: string; category?: string }): string {
  if (l.type === "CUTI" || l.type === "cuti") return "cuti";
  if (l.type === "SAKIT_SURAT" || l.type === "OPNAME" || l.type === "sakit") return "sakit";
  return "izin";
}

export function daysInclusive(start: string, end: string): number {
  const diff = Math.round(
    (new Date(`${end}T12:00:00+07:00`).getTime() - new Date(`${start}T12:00:00+07:00`).getTime()) /
      86400000,
  );
  return Math.max(1, diff + 1);
}

export function isSundayWib(date: string): boolean {
  return new Date(`${date}T12:00:00+07:00`).getDay() === 0;
}

export function formatMenit(m: number): string {
  const j = Math.floor(m / 60);
  const sisa = m % 60;
  if (j === 0) return `${sisa}m`;
  return sisa === 0 ? `${j}j` : `${j}j ${sisa}m`;
}

export async function getLeaveTypes(activeOnly = false): Promise<LeaveType[]> {
  if (!db) return [];
  const rows = await db
    .select()
    .from(leaveTypes)
    .orderBy(asc(leaveTypes.sortOrder), asc(leaveTypes.name));
  return activeOnly ? rows.filter((t) => t.active) : rows;
}

export async function getLeaveTypeById(id: string): Promise<LeaveType | null> {
  if (!db) return null;
  const rows = await db.select().from(leaveTypes).where(eq(leaveTypes.id, id)).limit(1);
  return rows[0] ?? null;
}

export async function getLeaveTypeByCode(code: string): Promise<LeaveType | null> {
  if (!db) return null;
  const rows = await db.select().from(leaveTypes).where(eq(leaveTypes.code, code)).limit(1);
  return rows[0] ?? null;
}

/**
 * Kuota cuti tahunan efektif dengan prorata tanggal masuk (keputusan Amir
 * 2026-12-10): masuk di tengah tahun → kuota = bulan tersisa (termasuk
 * bulan masuk) / 12 × kuota penuh. Masuk Juli = 6 hari, Oktober = 3 hari
 * (kuota penuh 12). Tanggal masuk kosong / sebelum tahun itu = penuh.
 */
export function prorataCutiQuota(emp: Employee, year: number): number {
  const penuh = emp.annualLeaveQuota ?? 12;
  if (!emp.tanggalMasuk) return penuh;
  const [y, m] = emp.tanggalMasuk.split("-").map(Number);
  if (!y || !m || y < year) return penuh;
  if (y > year) return 0;
  const bulanTersisa = 13 - m;
  return Math.round((penuh * bulanTersisa) / 12);
}

async function openingBalance(employeeId: string, year: number) {
  if (!db) return null;
  const rows = await db
    .select()
    .from(leaveOpeningBalances)
    .where(
      and(eq(leaveOpeningBalances.employeeId, employeeId), eq(leaveOpeningBalances.year, year)),
    )
    .limit(1);
  return rows[0] ?? null;
}

export type QuotaInfo = {
  type: LeaveType;
  usedMonth: number;
  quotaMonthly: number | null;
  remainingMonth: number | null;
  usedYear: number;
  quotaYearly: number | null;
  remainingYear: number | null;
  freqMonth: number;
};

/** Pemakaian kuota satu jenis: pengajuan menunggu+disetujui (bukan batal/
 * ditolak), satuan hari atau menit; cuti ditambah saldo awal terpakai. */
export async function quotaInfo(
  emp: Employee,
  lt: LeaveType,
  refDate: string,
  excludeId?: string,
): Promise<QuotaInfo> {
  const month = refDate.slice(0, 7);
  const year = Number(refDate.slice(0, 4));
  let usedMonth = 0;
  let usedYear = 0;
  let freqMonth = 0;
  if (db) {
    const rows = await db
      .select()
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, emp.id),
          eq(leaveRequests.leaveTypeId, lt.id),
          eq(leaveRequests.isVoid, false),
          ne(leaveRequests.status, "ditolak"),
          gte(leaveRequests.startDate, `${year}-01-01`),
          lte(leaveRequests.startDate, `${year}-12-31`),
        ),
      );
    for (const r of rows) {
      if (excludeId && r.id === excludeId) continue;
      const amt = lt.quotaUnit === "menit" ? r.targetMinutes : daysInclusive(r.startDate, r.endDate);
      usedYear += amt;
      if (r.startDate.startsWith(month)) {
        usedMonth += amt;
        freqMonth += 1;
      }
    }
  }
  if (lt.code === "CUTI") {
    const ob = await openingBalance(emp.id, year);
    if (ob) usedYear += ob.cutiUsedDays;
  }
  const quotaYearly =
    lt.code === "CUTI" ? prorataCutiQuota(emp, year) : lt.quotaYearly;
  return {
    type: lt,
    usedMonth,
    quotaMonthly: lt.quotaMonthly,
    remainingMonth: lt.quotaMonthly != null ? Math.max(0, lt.quotaMonthly - usedMonth) : null,
    usedYear,
    quotaYearly,
    remainingYear: quotaYearly != null ? Math.max(0, quotaYearly - usedYear) : null,
    freqMonth,
  };
}

export async function quotaSummary(emp: Employee, refDate = todayWib()): Promise<QuotaInfo[]> {
  const types = await getLeaveTypes(true);
  return Promise.all(types.map((t) => quotaInfo(emp, t, refDate)));
}

/** Batas waktu aju: tanggal mulai + offset hari, jam batas WIB (aturan lama). */
export function submitDeadline(lt: LeaveType, startDate: string): Date {
  const base = new Date(`${startDate}T00:00:00+07:00`).getTime() + lt.maxSubmitDayOffset * 86400000;
  const d = new Date(base).toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
  return new Date(`${d}T${lt.maxSubmitTime || "23:59"}:59+07:00`);
}

export type LeaveInput = {
  startDate: string;
  endDate: string;
  targetMinutes?: number;
  startTime?: string | null;
  endTime?: string | null;
  reason: string;
  proofDataUrl?: string | null;
};

/** Simpan bukti (data URL gambar) ke media_uploads; null bila kosong. */
export async function saveProof(dataUrl: string | null | undefined): Promise<string | null> {
  if (!db || !dataUrl) return null;
  const m = dataUrl.match(/^data:(image\/[a-z]+);base64,(.+)$/);
  if (!m || m[2].length > 1400000) throw new Error("Bukti tidak valid atau terlalu besar (maks ~1 MB).");
  const inserted = await db
    .insert(mediaUploads)
    .values({ kind: "bukti_izin", mime: m[1], dataBase64: m[2] })
    .returning({ id: mediaUploads.id });
  return inserted[0]?.id ?? null;
}

function validateDates(lt: LeaveType, input: LeaveInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(input.endDate)) {
    return "Tanggal tidak valid.";
  }
  if (lt.requiresReplacementDate) {
    if (input.endDate <= input.startDate) {
      return "Tanggal pengganti (Ganti Hari) harus sesudah tanggal asal izin.";
    }
  } else if (input.endDate < input.startDate) {
    return "Tanggal selesai tidak boleh sebelum tanggal mulai.";
  }
  if (lt.requiresDurationMinutes && (!input.targetMinutes || input.targetMinutes <= 0)) {
    return `Isi durasi menit untuk ${lt.name}.`;
  }
  if (!input.reason.trim()) return "Alasan wajib diisi.";
  return null;
}

async function quotaErrors(
  emp: Employee,
  lt: LeaveType,
  input: LeaveInput,
  excludeId?: string,
): Promise<string[]> {
  const info = await quotaInfo(emp, lt, input.startDate, excludeId);
  const amount =
    lt.quotaUnit === "menit"
      ? input.targetMinutes ?? 0
      : lt.requiresReplacementDate
        ? 1
        : daysInclusive(input.startDate, input.endDate);
  const errors: string[] = [];
  if (lt.quotaMonthly != null && info.usedMonth + amount > lt.quotaMonthly) {
    errors.push(
      `Melebihi kuota bulanan ${lt.name}: terpakai ${info.usedMonth} + ajuan ${amount} > maks ${lt.quotaMonthly} ${lt.quotaUnit}/bulan.`,
    );
  }
  if (info.quotaYearly != null && info.usedYear + amount > info.quotaYearly) {
    errors.push(
      `Melebihi kuota tahunan ${lt.name}: terpakai ${info.usedYear} + ajuan ${amount} > maks ${info.quotaYearly} ${lt.quotaUnit}/tahun${lt.code === "CUTI" && emp.tanggalMasuk ? " (prorata tanggal masuk)" : ""}.`,
    );
  }
  if (lt.quotaFreqMonthly != null && info.freqMonth + 1 > lt.quotaFreqMonthly) {
    errors.push(
      `Melebihi frekuensi bulanan ${lt.name}: sudah ${info.freqMonth}x bulan ini (maks ${lt.quotaFreqMonthly}x/bulan).`,
    );
  }
  return errors;
}

/** Pengajuan perizinan oleh karyawan (11 jenis, kuota keras, TELAT AJU). */
export async function createLeaveRequest(emp: Employee, lt: LeaveType, input: LeaveInput): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  if (!lt.active) return { ok: false, message: `Jenis izin ${lt.name} sedang nonaktif.` };
  const invalid = validateDates(lt, input);
  if (invalid) return { ok: false, message: invalid };
  const errors = await quotaErrors(emp, lt, input);
  if (errors.length > 0) return { ok: false, message: errors.join(" ") };
  const cfg = await getSettingsMap();
  const late = new Date() > submitDeadline(lt, input.startDate);
  const latePoints = late ? settingNum(cfg, "point_telat_perizinan", 1) : 0;
  let proofId: string | null = null;
  try {
    proofId = await saveProof(input.proofDataUrl);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Bukti tidak valid." };
  }
  const days = lt.requiresReplacementDate ? 1 : daysInclusive(input.startDate, input.endDate);
  const inserted = await db
    .insert(leaveRequests)
    .values({
      employeeId: emp.id,
      type: lt.code,
      leaveTypeId: lt.id,
      typeName: lt.name,
      category: lt.category,
      startDate: input.startDate,
      endDate: input.endDate,
      days,
      targetMinutes: input.targetMinutes ?? 0,
      startTime: input.startTime ?? null,
      endTime: input.endTime ?? null,
      reason: input.reason.trim(),
      proofId,
      proofStatus: lt.requiresProof ? (proofId ? "sudah_upload" : "belum_upload") : "tidak_wajib",
      proofUploadedAt: proofId ? new Date() : null,
      isLateSubmission: late,
      latePoints,
      status: "menunggu",
      obligationStatus: "none",
    })
    .returning({ id: leaveRequests.id });
  const satuan = lt.quotaUnit === "menit" ? `${input.targetMinutes ?? 0} menit` : `${days} hari`;
  return {
    ok: true,
    id: inserted[0]?.id,
    message:
      `Pengajuan ${lt.name} ${satuan} terkirim, menunggu persetujuan HRD.` +
      (late ? ` Ditandai TELAT AJU (melewati batas ${lt.maxSubmitTime} WIB) — poin ${latePoints} tercatat.` : "") +
      (lt.requiresProof && !proofId ? " Bukti wajib belum diunggah — unggah susulan dari riwayat." : ""),
  };
}

/** Unggah bukti susulan (pemilik izin atau HRD/Admin). */
export async function uploadProof(
  actor: Actor & { role: string },
  leaveId: string,
  proofDataUrl: string,
): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, leaveId)).limit(1);
  const leave = rows[0];
  if (!leave || leave.isVoid) return { ok: false, message: "Pengajuan tidak ditemukan." };
  const isOwner = leave.employeeId === actor.id;
  const isHrdActor = actor.role === "hrd" || actor.role === "admin";
  if (!isOwner && !isHrdActor) return { ok: false, message: "Hanya pemilik izin atau HRD/Admin yang boleh mengunggah bukti." };
  let proofId: string | null;
  try {
    proofId = await saveProof(proofDataUrl);
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Bukti tidak valid." };
  }
  if (!proofId) return { ok: false, message: "Pilih foto bukti dulu." };
  await db
    .update(leaveRequests)
    .set({ proofId, proofStatus: "sudah_upload", proofUploadedAt: new Date() })
    .where(eq(leaveRequests.id, leaveId));
  await logAudit(actor, {
    action: "bukti_susulan",
    entity: "leave_requests",
    entityId: leaveId,
    employeeId: leave.employeeId,
    date: leave.startDate,
    reason: leave.reason,
    beforeText: `${leaveTypeName(leave)} ${leave.startDate} bukti: ${leave.proofStatus}`,
    afterText: `${leaveTypeName(leave)} ${leave.startDate} bukti: sudah_upload (${todayWib()} ${timeWib()} WIB)`,
  });
  return { ok: true, message: "Bukti susulan berhasil diunggah." };
}

/** Balik penanda Tanpa Kabar di rentang izin jadi status izin (baris sama, berlog). */
async function reverseTanpaKabar(actor: Actor, leave: LeaveRequest): Promise<void> {
  if (!db) return;
  const emp = await getEmployeeById(leave.employeeId);
  const tkRows = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, leave.employeeId),
        eq(attendanceLogs.kind, "masuk"),
        eq(attendanceLogs.dayStatus, "tanpa_kabar"),
        eq(attendanceLogs.isVoid, false),
        gte(attendanceLogs.date, leave.startDate),
        lte(attendanceLogs.date, leave.category === "ganti_hari" ? leave.startDate : leave.endDate),
      ),
    );
  for (const tk of tkRows) {
    await db
      .update(attendanceLogs)
      .set({ dayStatus: dayStatusForLeave(leave), note: leave.reason, recordedBy: actor.name, isManual: true })
      .where(and(eq(attendanceLogs.id, tk.id), eq(attendanceLogs.dayStatus, "tanpa_kabar")));
    await logAudit(actor, {
      action: "izin_susulan",
      entity: "attendance_logs",
      entityId: tk.id,
      employeeId: leave.employeeId,
      date: tk.date,
      reason: leave.reason,
      beforeText: `${emp?.name ?? ""} ${tk.date} masuk status Tanpa Kabar`,
      afterText: `${emp?.name ?? ""} ${tk.date} masuk status ${leaveTypeName(leave)} (izin disetujui, baris yang sama)`,
    });
  }
}

/** Keputusan HRD atas perizinan: kuota diperiksa ulang saat ACC. */
export async function decideLeave(actor: Actor, leaveId: string, decision: string): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  if (!["disetujui", "ditolak"].includes(decision)) return { ok: false, message: "Keputusan tidak dikenal." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, leaveId)).limit(1);
  const leave = rows[0];
  if (!leave || leave.isVoid) return { ok: false, message: "Pengajuan tidak ditemukan." };
  if (leave.status !== "menunggu") {
    return { ok: false, message: `Pengajuan ini sudah ${leave.status} (anti dobel keputusan).` };
  }
  const emp = await getEmployeeById(leave.employeeId);
  if (decision === "disetujui" && leave.leaveTypeId && emp) {
    const lt = await getLeaveTypeById(leave.leaveTypeId);
    if (lt) {
      const errors = await quotaErrors(
        emp,
        lt,
        { startDate: leave.startDate, endDate: leave.endDate, targetMinutes: leave.targetMinutes, reason: leave.reason },
        leave.id,
      );
      if (errors.length > 0) {
        return { ok: false, message: `Tidak bisa disetujui — kuota diperiksa ulang: ${errors.join(" ")}` };
      }
    }
  }
  const obligationStatus =
    decision === "disetujui" && (leave.category === "ganti_hari" || leave.category === "ganti_jam")
      ? "aktif"
      : leave.obligationStatus;
  const updated = await db
    .update(leaveRequests)
    .set({ status: decision, decidedBy: actor.name, decidedAt: new Date(), obligationStatus })
    .where(and(eq(leaveRequests.id, leaveId), eq(leaveRequests.status, "menunggu"), eq(leaveRequests.isVoid, false)))
    .returning({ id: leaveRequests.id });
  if (updated.length === 0) return { ok: false, message: "Pengajuan baru saja diputuskan. Muat ulang halaman." };
  await logAudit(actor, {
    action: decision === "disetujui" ? "setujui_izin" : "tolak_izin",
    entity: "leave_requests",
    entityId: leaveId,
    employeeId: leave.employeeId,
    date: leave.startDate,
    reason: leave.reason,
    beforeText: `${emp?.name ?? ""} ${leaveTypeName(leave)} ${leave.startDate} s/d ${leave.endDate} menunggu${leave.isLateSubmission ? ` (TELAT AJU, poin ${leave.latePoints})` : ""}`,
    afterText: decision + (obligationStatus === "aktif" ? " — kewajiban hutang aktif" : ""),
  });
  if (decision === "disetujui") await reverseTanpaKabar(actor, leave);
  return { ok: true, message: `Pengajuan ${leaveTypeName(leave)} ${emp?.name ?? ""} ${decision}.` };
}

/**
 * Izin susulan ditentukan HRD/Admin (Daftar Tidak Hadir / hari bolong):
 * langsung disetujui, melewati kuota (aturan lama), opsi tanda telat +
 * langsung selesai untuk kewajiban. 11 jenis.
 */
export async function susulanLeave(
  actor: Actor,
  emp: Employee,
  lt: LeaveType,
  input: LeaveInput & { isLate?: boolean; markCompleted?: boolean },
): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  const invalid = validateDates(lt, input);
  if (invalid) return { ok: false, message: invalid };
  if (input.startDate > todayWib()) return { ok: false, message: "Tanggal izin susulan tidak boleh di masa depan." };
  const logs = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, emp.id),
        eq(attendanceLogs.date, input.startDate),
        eq(attendanceLogs.isVoid, false),
      ),
    );
  if (logs.some((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar")) {
    return { ok: false, message: `${emp.name} sudah absen masuk pada ${input.startDate}.` };
  }
  const existing = await db
    .select()
    .from(leaveRequests)
    .where(and(eq(leaveRequests.employeeId, emp.id), eq(leaveRequests.isVoid, false), ne(leaveRequests.status, "ditolak")));
  if (
    existing.some(
      (l) =>
        l.startDate <= input.startDate &&
        (l.category === "ganti_hari" ? l.startDate : l.endDate) >= input.startDate,
    )
  ) {
    return { ok: false, message: `${emp.name} sudah punya perizinan untuk ${input.startDate}.` };
  }
  const cfg = await getSettingsMap();
  const latePoints = input.isLate ? settingNum(cfg, "point_telat_perizinan", 1) : 0;
  const isObligation = lt.category === "ganti_hari" || lt.category === "ganti_jam";
  const days = lt.requiresReplacementDate ? 1 : daysInclusive(input.startDate, input.endDate);
  const inserted = await db
    .insert(leaveRequests)
    .values({
      employeeId: emp.id,
      type: lt.code,
      leaveTypeId: lt.id,
      typeName: lt.name,
      category: lt.category,
      startDate: input.startDate,
      endDate: input.endDate,
      days,
      targetMinutes: input.targetMinutes ?? 0,
      realizedMinutes: input.markCompleted && lt.category === "ganti_jam" ? input.targetMinutes ?? 0 : 0,
      reason: input.reason.trim(),
      proofStatus: lt.requiresProof ? "belum_upload" : "tidak_wajib",
      isLateSubmission: Boolean(input.isLate),
      latePoints,
      status: "disetujui",
      obligationStatus: isObligation ? (input.markCompleted ? "selesai" : "aktif") : "none",
      decidedBy: actor.name,
      decidedAt: new Date(),
      note: `Izin susulan — ditentukan ${actor.name} pada ${todayWib()}.`,
    })
    .returning({ id: leaveRequests.id });
  const leave = (await db.select().from(leaveRequests).where(eq(leaveRequests.id, inserted[0].id)).limit(1))[0];
  await reverseTanpaKabar(actor, leave);
  await logAudit(actor, {
    action: "izin_susulan",
    entity: "leave_requests",
    entityId: inserted[0]?.id ?? null,
    employeeId: emp.id,
    date: input.startDate,
    reason: input.reason.trim(),
    beforeText: `${emp.name} ${input.startDate} tidak hadir`,
    afterText: `${emp.name} ${input.startDate} ${lt.name} disetujui (izin susulan oleh ${actor.name})${input.isLate ? ` TELAT AJU poin ${latePoints}` : ""}`,
  });
  return {
    ok: true,
    id: inserted[0]?.id,
    message: `Izin susulan ${lt.name} untuk ${emp.name} pada ${input.startDate} tersimpan (disetujui oleh ${actor.name}).`,
  };
}

/**
 * Masuk Normal (lupa absen): 4 ketukan baku 08:00/12:00/13:00/17:00 oleh
 * HRD/Admin, beralasan + berlog, tanpa foto. Penanda Tanpa Kabar hari itu
 * dibalik di baris yang sama. Kewajiban Ganti Hari yang tanggal penggantinya
 * hari itu ditandai selesai.
 */
export async function masukNormal(actor: Actor, emp: Employee, date: string, reason: string): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayWib()) {
    return { ok: false, message: "Tanggal tidak valid atau masih di masa depan." };
  }
  if (!reason.trim()) return { ok: false, message: "Alasan Masuk Normal wajib diisi." };
  if (isSundayWib(date)) return { ok: false, message: "Tanggal itu hari Minggu — bukan hari kerja." };
  const hol = await db.select().from(holidays).where(eq(holidays.date, date)).limit(1);
  if (hol.length > 0) return { ok: false, message: `Tanggal itu hari libur (${hol[0].description}).` };
  const logs = await db
    .select()
    .from(attendanceLogs)
    .where(and(eq(attendanceLogs.employeeId, emp.id), eq(attendanceLogs.date, date), eq(attendanceLogs.isVoid, false)));
  if (logs.some((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar")) {
    return { ok: false, message: `${emp.name} sudah absen masuk pada ${date} — Masuk Normal tidak diperlukan.` };
  }
  const note = `Masuk Normal (lupa absen) — izin susulan oleh ${actor.name}: ${reason.trim()}`;
  const baku: { kind: string; time: string }[] = [
    { kind: "masuk", time: "08:00" },
    { kind: "istirahat", time: "12:00" },
    { kind: "istirahat", time: "13:00" },
    { kind: "pulang", time: "17:00" },
  ];
  const tk = logs.find((l) => l.kind === "masuk" && l.dayStatus === "tanpa_kabar");
  let dibuat = 0;
  for (const b of baku) {
    const clockTime = new Date(`${date}T${b.time}:00+07:00`);
    if (b.kind === "masuk" && tk) {
      await db
        .update(attendanceLogs)
        .set({ clockTime, dayStatus: "hadir", note, recordedBy: actor.name, isManual: true })
        .where(and(eq(attendanceLogs.id, tk.id), eq(attendanceLogs.dayStatus, "tanpa_kabar")));
      dibuat++;
      continue;
    }
    const sudahAda =
      b.kind === "istirahat"
        ? logs.filter((l) => l.kind === "istirahat").length >= baku.filter((x) => x.kind === "istirahat" && x.time <= b.time).length
        : logs.some((l) => l.kind === b.kind);
    if (sudahAda) continue;
    await db.insert(attendanceLogs).values({
      employeeId: emp.id,
      date,
      kind: b.kind,
      clockTime,
      gpsStatus: "tanpa_gps",
      dayStatus: "hadir",
      note,
      recordedBy: actor.name,
      isManual: true,
    });
    dibuat++;
  }
  // Ganti Hari yang diganti hari itu = kewajiban selesai.
  await db
    .update(leaveRequests)
    .set({ obligationStatus: "selesai" })
    .where(
      and(
        eq(leaveRequests.employeeId, emp.id),
        eq(leaveRequests.category, "ganti_hari"),
        eq(leaveRequests.status, "disetujui"),
        eq(leaveRequests.isVoid, false),
        ne(leaveRequests.obligationStatus, "selesai"),
        eq(leaveRequests.endDate, date),
      ),
    );
  await logAudit(actor, {
    action: "masuk_normal",
    entity: "attendance_logs",
    employeeId: emp.id,
    date,
    reason: reason.trim(),
    beforeText: `${emp.name} ${date} ${tk ? "Tanpa Kabar" : "tidak ada catatan"}`,
    afterText: `${emp.name} ${date} Masuk Normal 08:00/12:00/13:00/17:00 (${dibuat} ketukan, oleh ${actor.name})`,
  });
  return { ok: true, message: `Masuk Normal ${emp.name} pada ${date} tercatat (08:00–17:00, oleh ${actor.name}).` };
}

/** Edit perizinan oleh HRD/Admin — koreksi berlog lama→baru, kuota dicek. */
export async function editLeave(
  actor: Actor,
  leaveId: string,
  input: LeaveInput & { isLate?: boolean },
): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, leaveId)).limit(1);
  const old = rows[0];
  if (!old || old.isVoid) return { ok: false, message: "Perizinan tidak ditemukan atau sudah dibatalkan." };
  const emp = await getEmployeeById(old.employeeId);
  const lt = old.leaveTypeId ? await getLeaveTypeById(old.leaveTypeId) : null;
  if (lt) {
    const invalid = validateDates(lt, input);
    if (invalid) return { ok: false, message: invalid };
    if (emp && old.status !== "ditolak") {
      const errors = await quotaErrors(emp, lt, input, old.id);
      if (errors.length > 0) return { ok: false, message: errors.join(" ") };
    }
  }
  const cfg = await getSettingsMap();
  const isLate = input.isLate ?? old.isLateSubmission;
  const latePoints = isLate ? (old.isLateSubmission ? old.latePoints : settingNum(cfg, "point_telat_perizinan", 1)) : 0;
  const days = lt?.requiresReplacementDate ? 1 : daysInclusive(input.startDate, input.endDate);
  const obligationStatus =
    old.category === "ganti_jam" && old.status === "disetujui"
      ? old.realizedMinutes >= (input.targetMinutes ?? 0) && (input.targetMinutes ?? 0) > 0
        ? "selesai"
        : old.realizedMinutes > 0
          ? "kurang"
          : "aktif"
      : old.obligationStatus;
  await db
    .update(leaveRequests)
    .set({
      startDate: input.startDate,
      endDate: input.endDate,
      days,
      targetMinutes: input.targetMinutes ?? old.targetMinutes,
      reason: input.reason.trim() || old.reason,
      isLateSubmission: isLate,
      latePoints,
      obligationStatus,
    })
    .where(and(eq(leaveRequests.id, leaveId), eq(leaveRequests.isVoid, false)));
  await logAudit(actor, {
    action: "edit_izin",
    entity: "leave_requests",
    entityId: leaveId,
    employeeId: old.employeeId,
    date: input.startDate,
    reason: input.reason.trim(),
    beforeText: `${emp?.name ?? ""} ${leaveTypeName(old)} ${old.startDate} s/d ${old.endDate} ${old.targetMinutes} menit telat=${old.isLateSubmission} poin=${old.latePoints} status=${old.status}`,
    afterText: `${emp?.name ?? ""} ${leaveTypeName(old)} ${input.startDate} s/d ${input.endDate} ${input.targetMinutes ?? old.targetMinutes} menit telat=${isLate} poin=${latePoints} status=${old.status}`,
  });
  return { ok: true, message: `Perizinan ${leaveTypeName(old)} ${emp?.name ?? ""} diperbarui (berlog lama→baru).` };
}

/** Batalkan perizinan (pengganti hapus): BATAL berlog, kuota/hutang lepas. */
export async function cancelLeave(actor: Actor, leaveId: string, reason: string): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  if (!reason.trim()) return { ok: false, message: "Alasan pembatalan wajib diisi." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, leaveId)).limit(1);
  const old = rows[0];
  if (!old) return { ok: false, message: "Perizinan tidak ditemukan." };
  if (old.isVoid) return { ok: false, message: "Perizinan ini sudah dibatalkan (anti dobel)." };
  const emp = await getEmployeeById(old.employeeId);
  const updated = await db
    .update(leaveRequests)
    .set({ isVoid: true, voidedBy: actor.name, voidedAt: new Date(), voidReason: reason.trim(), obligationStatus: "none" })
    .where(and(eq(leaveRequests.id, leaveId), eq(leaveRequests.isVoid, false)))
    .returning({ id: leaveRequests.id });
  if (updated.length === 0) return { ok: false, message: "Perizinan sudah dibatalkan. Muat ulang halaman." };
  await logAudit(actor, {
    action: "batal_izin",
    entity: "leave_requests",
    entityId: leaveId,
    employeeId: old.employeeId,
    date: old.startDate,
    reason: reason.trim(),
    beforeText: `${emp?.name ?? ""} ${leaveTypeName(old)} ${old.startDate} s/d ${old.endDate} status=${old.status} kewajiban=${old.obligationStatus}`,
    afterText: "BATAL — kuota/hutang lepas, baris asal tetap tersimpan",
  });
  return { ok: true, message: `Perizinan ${leaveTypeName(old)} ${emp?.name ?? ""} dibatalkan (history tetap di audit log).` };
}

/** Tandai kewajiban ganti hari/ganti jam selesai manual (berlog). */
export async function completeObligation(actor: Actor, leaveId: string, reason: string): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, leaveId)).limit(1);
  const old = rows[0];
  if (!old || old.isVoid) return { ok: false, message: "Kewajiban tidak ditemukan." };
  if (old.obligationStatus === "selesai") return { ok: false, message: "Kewajiban ini sudah selesai (anti dobel)." };
  if (!["aktif", "kurang"].includes(old.obligationStatus)) {
    return { ok: false, message: "Perizinan ini tidak punya kewajiban aktif." };
  }
  const emp = await getEmployeeById(old.employeeId);
  await db
    .update(leaveRequests)
    .set({
      obligationStatus: "selesai",
      realizedMinutes: old.category === "ganti_jam" ? Math.max(old.realizedMinutes, old.targetMinutes) : old.realizedMinutes,
    })
    .where(and(eq(leaveRequests.id, leaveId), ne(leaveRequests.obligationStatus, "selesai")));
  await logAudit(actor, {
    action: "kewajiban_selesai",
    entity: "leave_requests",
    entityId: leaveId,
    employeeId: old.employeeId,
    date: old.startDate,
    reason: reason.trim() || "Ditandai selesai manual",
    beforeText: `${emp?.name ?? ""} ${leaveTypeName(old)} ${old.startDate} kewajiban=${old.obligationStatus} terealisasi=${old.realizedMinutes}/${old.targetMinutes} menit`,
    afterText: `${emp?.name ?? ""} ${leaveTypeName(old)} kewajiban=selesai (manual oleh ${actor.name})`,
  });
  return { ok: true, message: `Kewajiban ${leaveTypeName(old)} ${emp?.name ?? ""} ditandai selesai.` };
}

export type Obligations = {
  gantiJam: (LeaveRequest & { remainingMinutes: number })[];
  gantiHari: LeaveRequest[];
  todayLembur: LeaveRequest | null;
  openSession: typeof gantiJamSessions.$inferSelect | null;
  sessions: (typeof gantiJamSessions.$inferSelect)[];
  hutangJamMenit: number;
};

/** Kewajiban aktif karyawan. Sesi ganti jam kemarin yang lupa ditutup
 * di-EXPIRED-kan; ganti hari yang tanggal penggantinya sudah absen masuk
 * (lampau) / pulang ditandai selesai — seperti aplikasi lama. */
export async function getObligations(employeeId: string): Promise<Obligations> {
  const empty: Obligations = {
    gantiJam: [],
    gantiHari: [],
    todayLembur: null,
    openSession: null,
    sessions: [],
    hutangJamMenit: 0,
  };
  if (!db) return empty;
  const today = todayWib();
  await db
    .update(gantiJamSessions)
    .set({ status: "expired" })
    .where(
      and(
        eq(gantiJamSessions.employeeId, employeeId),
        eq(gantiJamSessions.status, "open"),
        lte(gantiJamSessions.date, addDays(today, -1)),
      ),
    );
  const rows = await db
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        eq(leaveRequests.status, "disetujui"),
        eq(leaveRequests.isVoid, false),
      ),
    )
    .orderBy(asc(leaveRequests.startDate), asc(leaveRequests.createdAt));
  const gantiJam = rows
    .filter(
      (r) =>
        r.category === "ganti_jam" &&
        ["aktif", "kurang"].includes(r.obligationStatus) &&
        r.realizedMinutes < r.targetMinutes,
    )
    .map((r) => ({ ...r, remainingMinutes: Math.max(0, r.targetMinutes - r.realizedMinutes) }));
  const gantiHari: LeaveRequest[] = [];
  for (const r of rows.filter(
    (x) => x.category === "ganti_hari" && ["aktif", "kurang"].includes(x.obligationStatus),
  )) {
    const logs = await db
      .select()
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.employeeId, employeeId),
          eq(attendanceLogs.date, r.endDate),
          eq(attendanceLogs.isVoid, false),
        ),
      );
    const done =
      logs.some((l) => l.kind === "pulang") ||
      (r.endDate < today && logs.some((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar"));
    if (done) {
      await db
        .update(leaveRequests)
        .set({ obligationStatus: "selesai" })
        .where(eq(leaveRequests.id, r.id));
    } else {
      gantiHari.push(r);
    }
  }
  const todayLembur =
    rows.find((r) => r.category === "lembur" && r.startDate <= today && r.endDate >= today) ?? null;
  const sessions = await db
    .select()
    .from(gantiJamSessions)
    .where(eq(gantiJamSessions.employeeId, employeeId))
    .orderBy(desc(gantiJamSessions.date), desc(gantiJamSessions.createdAt))
    .limit(30);
  const openSession = sessions.find((s) => s.status === "open" && s.date === today) ?? null;
  return {
    gantiJam,
    gantiHari,
    todayLembur,
    openSession,
    sessions,
    hutangJamMenit: gantiJam.reduce((a, g) => a + g.remainingMinutes, 0),
  };
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T12:00:00+07:00`);
  d.setDate(d.getDate() + n);
  return d.toLocaleDateString("en-CA", { timeZone: "Asia/Jakarta" });
}

/**
 * Distribusi FIFO menit cicilan ganti jam ke kewajiban aktif tertua dulu —
 * kelebihan menit tidak terbuang (aturan lama). Mengembalikan log alokasi.
 */
export async function distributeGantiJam(
  employeeId: string,
  minutes: number,
): Promise<{ leaveRequestId: string; minutes: number }[]> {
  if (!db || minutes <= 0) return [];
  const obligations = await db
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, employeeId),
        eq(leaveRequests.category, "ganti_jam"),
        eq(leaveRequests.status, "disetujui"),
        eq(leaveRequests.isVoid, false),
      ),
    )
    .orderBy(asc(leaveRequests.startDate), asc(leaveRequests.createdAt));
  let sisa = minutes;
  const allocations: { leaveRequestId: string; minutes: number }[] = [];
  for (const ob of obligations) {
    if (sisa <= 0) break;
    if (!["aktif", "kurang"].includes(ob.obligationStatus)) continue;
    const remaining = ob.targetMinutes - ob.realizedMinutes;
    if (remaining <= 0) continue;
    const dipakai = Math.min(remaining, sisa);
    const realized = ob.realizedMinutes + dipakai;
    await db
      .update(leaveRequests)
      .set({
        realizedMinutes: realized,
        obligationStatus: realized >= ob.targetMinutes ? "selesai" : "kurang",
      })
      .where(eq(leaveRequests.id, ob.id));
    allocations.push({ leaveRequestId: ob.id, minutes: dipakai });
    sisa -= dipakai;
  }
  return allocations;
}

/**
 * Saldo awal migrasi (admin/HRD): cuti sudah terpakai tahun ini + sisa
 * hutang jam/hari dari aplikasi lama. Tercatat berlog; hutang dibuatkan
 * kewajiban saldo-awal supaya cicilan FIFO + panel hutang menyambung.
 * Memasukkan ulang mengganti saldo sebelumnya (kewajiban saldo-awal lama
 * dibatalkan berlog, bukan dihapus) — tidak dobel.
 */
export async function saveOpeningBalance(
  actor: Actor,
  emp: Employee,
  input: { year: number; cutiUsedDays: number; hutangJamMenit: number; hutangHari: number; note: string },
): Promise<Result> {
  if (!db) return { ok: false, message: "Database belum terhubung." };
  const { year, cutiUsedDays, hutangJamMenit, hutangHari } = input;
  if ([cutiUsedDays, hutangJamMenit, hutangHari].some((n) => !Number.isFinite(n) || n < 0)) {
    return { ok: false, message: "Saldo awal harus angka 0 atau lebih." };
  }
  const before = await openingBalance(emp.id, year);
  // Batalkan kewajiban saldo-awal sebelumnya (penanda note) agar tidak dobel.
  const oldSynthetic = await db
    .select()
    .from(leaveRequests)
    .where(
      and(
        eq(leaveRequests.employeeId, emp.id),
        eq(leaveRequests.isVoid, false),
      ),
    );
  for (const r of oldSynthetic.filter((x) => (x.note ?? "").startsWith(`Saldo awal migrasi ${year}`))) {
    await db
      .update(leaveRequests)
      .set({ isVoid: true, voidedBy: actor.name, voidedAt: new Date(), voidReason: "Diganti saldo awal baru", obligationStatus: "none" })
      .where(eq(leaveRequests.id, r.id));
  }
  await db
    .insert(leaveOpeningBalances)
    .values({
      employeeId: emp.id,
      year,
      cutiUsedDays,
      hutangJamMenit,
      hutangHari,
      note: input.note.trim() || null,
      recordedBy: actor.name,
    })
    .onConflictDoUpdate({
      target: [leaveOpeningBalances.employeeId, leaveOpeningBalances.year],
      set: { cutiUsedDays, hutangJamMenit, hutangHari, note: input.note.trim() || null, recordedBy: actor.name, updatedAt: new Date() },
    });
  const today = todayWib();
  if (hutangJamMenit > 0) {
    const lt = await getLeaveTypeByCode("IZIN_GANTI_JAM");
    await db.insert(leaveRequests).values({
      employeeId: emp.id,
      type: "IZIN_GANTI_JAM",
      leaveTypeId: lt?.id ?? null,
      typeName: lt?.name ?? "Izin Ganti Jam",
      category: "ganti_jam",
      startDate: today,
      endDate: today,
      days: 1,
      targetMinutes: hutangJamMenit,
      reason: `Saldo awal hutang jam migrasi ${year}`,
      status: "disetujui",
      obligationStatus: "aktif",
      decidedBy: actor.name,
      decidedAt: new Date(),
      note: `Saldo awal migrasi ${year} — dicatat ${actor.name} pada ${today}.`,
    });
  }
  for (let i = 0; i < hutangHari; i++) {
    const lt = await getLeaveTypeByCode("GANTI_HARI");
    await db.insert(leaveRequests).values({
      employeeId: emp.id,
      type: "GANTI_HARI",
      leaveTypeId: lt?.id ?? null,
      typeName: lt?.name ?? "Ganti Hari",
      category: "ganti_hari",
      startDate: today,
      endDate: today,
      days: 1,
      reason: `Saldo awal hutang hari migrasi ${year} (${i + 1} dari ${hutangHari})`,
      status: "disetujui",
      obligationStatus: "aktif",
      decidedBy: actor.name,
      decidedAt: new Date(),
      note: `Saldo awal migrasi ${year} — dicatat ${actor.name} pada ${today}. Tanggal pengganti ditentukan HRD (edit perizinan).`,
    });
  }
  await logAudit(actor, {
    action: "saldo_awal",
    entity: "leave_opening_balances",
    employeeId: emp.id,
    date: today,
    reason: input.note.trim() || "Saldo awal migrasi dari aplikasi lama",
    beforeText: before
      ? `${emp.name} ${year}: cuti terpakai ${before.cutiUsedDays} hari, hutang jam ${before.hutangJamMenit} menit, hutang hari ${before.hutangHari}`
      : `${emp.name} ${year}: belum ada saldo awal`,
    afterText: `${emp.name} ${year}: cuti terpakai ${cutiUsedDays} hari, hutang jam ${hutangJamMenit} menit (${formatMenit(hutangJamMenit)}), hutang hari ${hutangHari}`,
  });
  return {
    ok: true,
    message: `Saldo awal ${emp.name} ${year} tersimpan: cuti terpakai ${cutiUsedDays} hari, hutang jam ${formatMenit(hutangJamMenit)}, hutang hari ${hutangHari}.`,
  };
}

export async function getOpeningBalances() {
  if (!db) return [];
  return db.select().from(leaveOpeningBalances).orderBy(desc(leaveOpeningBalances.year));
}

/** Hari bolong bulan berjalan/lampau: hari kerja lewat tanpa absen masuk
 * dan tanpa perizinan menunggu/disetujui (pindai Perizinan Susulan lama). */
export async function scanHariBolong(month: string): Promise<{ employee: Employee; date: string }[]> {
  if (!db) return [];
  const today = todayWib();
  const [y, m] = month.split("-").map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const dates: string[] = [];
  for (let d = 1; d <= lastDay; d++) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    if (date < today && !isSundayWib(date)) dates.push(date);
  }
  if (dates.length === 0) return [];
  const [emps, holRows, logs, leaves] = await Promise.all([
    db.select().from(employees).where(eq(employees.active, true)).orderBy(asc(employees.name)),
    db.select().from(holidays),
    db
      .select()
      .from(attendanceLogs)
      .where(
        and(
          eq(attendanceLogs.kind, "masuk"),
          eq(attendanceLogs.isVoid, false),
          gte(attendanceLogs.date, dates[0]),
          lte(attendanceLogs.date, dates[dates.length - 1]),
        ),
      ),
    db
      .select()
      .from(leaveRequests)
      .where(and(eq(leaveRequests.isVoid, false), ne(leaveRequests.status, "ditolak"))),
  ]);
  const holidaySet = new Set(holRows.map((h) => h.date));
  const masukSet = new Set(logs.map((l) => `${l.employeeId}|${l.date}`));
  const out: { employee: Employee; date: string }[] = [];
  for (const date of dates) {
    if (holidaySet.has(date)) continue;
    for (const emp of emps) {
      if (emp.role === "hrd") continue;
      if (emp.tanggalMasuk && date < emp.tanggalMasuk) continue;
      if (masukSet.has(`${emp.id}|${date}`)) continue;
      const covered = leaves.some(
        (l) =>
          l.employeeId === emp.id &&
          l.startDate <= date &&
          (l.category === "ganti_hari" ? l.startDate : l.endDate) >= date,
      );
      if (!covered) out.push({ employee: emp, date });
    }
  }
  return out.slice(0, 100);
}
