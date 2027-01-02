"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  absensiSessions,
  attendanceLogs,
  employees,
  gantiJamSessions,
  holidays,
  leaveRequests,
  leaveTypes,
  settings,
  workReports,
  workTariffs,
} from "@/db/schema";
import { logAudit } from "@/lib/audit";
import {
  cancelLeave,
  completeObligation,
  createLeaveRequest,
  dayStatusForLeave,
  decideLeave,
  distributeGantiJam,
  editLeave,
  formatMenit,
  getLeaveTypeById,
  getObligations,
  leaveTypeName,
  masukNormal,
  saveOpeningBalance,
  susulanLeave,
  uploadProof,
} from "@/lib/leave";
import { hashPin, randomToken, verifyPin } from "@/lib/auth";
import { CLOCK_KINDS, punchAttendance } from "@/lib/attendance";
import { getCurrentUser, isAdmin, isHrd, SESSION_COOKIE, SESSION_DAYS } from "@/lib/session";
import {
  DAY_STATUS_LABEL,
  LEAVE_TYPE_LABEL,
  formatRupiah,
  getEmployeeById,
  getLeaveBalance,
  getLogsForEmployee,
  getSettingsMap,
  isHoliday,
  nextStageFromLogs,
  settingNum,
  timeWib,
  todayWib,
  type NextStage,
} from "@/lib/data";

/** Apakah tanggal ini hari Minggu (dicek tengah hari WIB supaya zona waktu tidak menggeser hari). */
function isSundayWib(date: string): boolean {
  return new Date(`${date}T12:00:00+07:00`).getDay() === 0;
}

export type ActionResult = { ok: boolean; message: string };

function noDb(): ActionResult {
  return { ok: false, message: "Database belum terhubung. Minta koordinator mengisi DATABASE_URL, lalu coba lagi." };
}

function toInt(v: FormDataEntryValue | null, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? Math.trunc(n) : fallback;
}

/* ---------- Audit log (Standar Pembalikan Transaksi) ---------- */

function logText(l: { date: string; kind: string; clockTime: Date; dayStatus: string }): string {
  return `${l.date} ${l.kind} ${timeWib(l.clockTime)} WIB status ${DAY_STATUS_LABEL[l.dayStatus] ?? l.dayStatus}`;
}

const DAY_STATUSES = ["hadir", "terlambat", "izin", "sakit", "cuti", "tanpa_kabar"];

/* ---------- Login / Logout ---------- */

export async function loginAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  if (!db) return noDb();
  const employeeId = String(formData.get("employeeId") ?? "");
  const pin = String(formData.get("pin") ?? "");
  if (!employeeId || !pin) return { ok: false, message: "Pilih nama dan masukkan PIN." };
  const rows = await db.select().from(employees).where(eq(employees.id, employeeId)).limit(1);
  const emp = rows[0];
  if (!emp || !emp.active || !verifyPin(pin, emp.pinHash)) {
    return { ok: false, message: "Nama atau PIN salah. Coba lagi." };
  }
  const token = randomToken();
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 24 * 60 * 60 * 1000);
  await db.insert(absensiSessions).values({ token, employeeId: emp.id, expiresAt });
  const jar = await cookies();
  jar.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    expires: expiresAt,
  });
  redirect("/");
}

export async function logoutAction(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (db && token) {
    await db.delete(absensiSessions).where(eq(absensiSessions.token, token));
  }
  jar.delete(SESSION_COOKIE);
  redirect("/login");
}

/* ---------- Absen ---------- */

/**
 * Satu tombol pintar: jenis ketukan DITENTUKAN SERVER dari log hari ini
 * (masuk → istirahat keluar → istirahat masuk → pulang → selesai).
 * Inti ketukannya di lib/attendance (punchAttendance) — dipakai juga absen
 * pinjam HP supaya aturannya persis sama. Lembur hanya sesudah pulang
 * (belum dibuka di tombol pintar — Tahap 3).
 */
export async function clockAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const kindAwal = String(formData.get("kind") ?? "");
  if (kindAwal === "ganti_jam_masuk" || kindAwal === "ganti_jam_pulang") {
    const obligations = await getObligations(user.id);
    if (kindAwal === "ganti_jam_masuk" && obligations.openSession) {
      return { ok: false, message: "Sesi ganti jam masih berjalan — selesaikan dulu." };
    }
    if (kindAwal === "ganti_jam_masuk" && obligations.gantiJam.length === 0) {
      return { ok: false, message: "Tidak ada hutang ganti jam aktif." };
    }
    if (kindAwal === "ganti_jam_pulang" && !obligations.openSession) {
      return { ok: false, message: "Tidak ada sesi ganti jam yang berjalan hari ini." };
    }
  }
  const latRaw = formData.get("lat");
  const lngRaw = formData.get("lng");
  const result = await punchAttendance(user, {
    kind: String(formData.get("kind") ?? ""),
    photo: String(formData.get("photo") ?? ""),
    lat: latRaw !== null && latRaw !== "" ? Number(latRaw) : null,
    lng: lngRaw !== null && lngRaw !== "" ? Number(lngRaw) : null,
    note: String(formData.get("note") ?? "").trim() || null,
  });
  if (result.ok) {
    const kind = String(formData.get("kind") ?? "");
    if (kind === "ganti_jam_masuk" || kind === "ganti_jam_pulang") {
      const gj = await handleGantiJamSession(user, kind, result.logId ?? null);
      revalidatePath("/absen");
      revalidatePath("/izin");
      revalidatePath("/hrd");
      return { ok: gj.ok, message: gj.message };
    }
    revalidatePath("/");
    revalidatePath("/absen");
    revalidatePath("/rekap");
    revalidatePath("/hrd");
  }
  return { ok: result.ok, message: result.message };
}

/** Sesi cicilan ganti jam sesudah ketukan selfie+GPS tercatat: mulai membuka
 * sesi pada kewajiban tertua, selesai menutup sesi dan mendistribusikan
 * menitnya FIFO ke kewajiban aktif (kelebihan tidak terbuang). */
async function handleGantiJamSession(
  user: { id: string; name: string; role: string },
  kind: string,
  logId: string | null,
): Promise<ActionResult> {
  if (!db) return noDb();
  const obligations = await getObligations(user.id);
  if (kind === "ganti_jam_masuk") {
    if (obligations.openSession) {
      return { ok: false, message: "Sesi ganti jam masih berjalan — selesaikan dulu." };
    }
    const target = obligations.gantiJam[0];
    if (!target) return { ok: false, message: "Tidak ada hutang ganti jam aktif." };
    await db.insert(gantiJamSessions).values({
      leaveRequestId: target.id,
      employeeId: user.id,
      date: todayWib(),
      inTime: new Date(),
      inLogId: logId,
      status: "open",
    });
    if (logId) {
      await db.update(attendanceLogs).set({ leaveRequestId: target.id }).where(eq(attendanceLogs.id, logId));
    }
    return {
      ok: true,
      message: `Mulai Ganti Jam tercatat pukul ${timeWib()} WIB. Sisa hutang ${formatMenit(obligations.hutangJamMenit)}. Tekan Selesai Ganti Jam bila sudah cukup.`,
    };
  }
  const session = obligations.openSession;
  if (!session) return { ok: false, message: "Tidak ada sesi ganti jam yang berjalan hari ini." };
  const outTime = new Date();
  const minutes = Math.max(0, Math.round((outTime.getTime() - session.inTime.getTime()) / 60000));
  const allocations = await distributeGantiJam(user.id, minutes);
  await db
    .update(gantiJamSessions)
    .set({ outTime, realizedMinutes: minutes, outLogId: logId, status: "closed", allocations: JSON.stringify(allocations) })
    .where(eq(gantiJamSessions.id, session.id));
  if (logId) {
    await db.update(attendanceLogs).set({ leaveRequestId: session.leaveRequestId }).where(eq(attendanceLogs.id, logId));
  }
  const after = await getObligations(user.id);
  await logAudit(user, {
    action: "cicilan_ganti_jam",
    entity: "ganti_jam_sessions",
    entityId: session.id,
    employeeId: user.id,
    date: session.date,
    reason: `Cicilan ganti jam ${minutes} menit didistribusikan FIFO ke ${allocations.length} kewajiban`,
    beforeText: `Hutang jam ${formatMenit(obligations.hutangJamMenit)}`,
    afterText: `Hutang jam ${formatMenit(after.hutangJamMenit)}`,
  });
  return {
    ok: true,
    message: `Selesai Ganti Jam: ${formatMenit(minutes)} tercicil (FIFO). Sisa hutang jam ${formatMenit(after.hutangJamMenit)}.`,
  };
}

/* ---------- Absen Pinjam HP ---------- */

/**
 * Karyawan yang lupa bawa HP absen lewat HP temannya (keputusan Amir
 * 2026-12-31): tab khusus "Pinjam HP" di HP teman yang sedang masuk,
 * peminjam memilih namanya + memasukkan PIN-nya sendiri, selfie + GPS
 * seperti absen biasa, tahap pintar milik PEMINJAM. Catatan ditandai
 * "via HP [pemilik]" dan masuk antrean Panel HRD untuk dicek manual
 * (semacam perizinan). TIDAK ada sesi login peminjam yang dibuat di HP
 * teman — sesi tetap milik pemilik HP.
 */

export type BorrowStageResult = ActionResult & {
  borrower?: {
    id: string;
    name: string;
    stage: NextStage;
    lastPunchAt: string | null;
    office: { lat: number | null; lng: number | null; radius: number };
    allowOutsideArea: boolean;
  };
};

/** Pemilik HP yang boleh meminjamkan: karyawan/admin yang sedang masuk.
 * HRD tidak punya absensi pribadi dan tidak memakai tab ini. */
function borrowOwnerGuard(user: { role: string } | null): string | null {
  if (!user) return "Sesi habis. Silakan masuk lagi.";
  if (user.role === "hrd") return "Tab Pinjam HP untuk karyawan/admin. HRD mengecek antreannya di Panel HRD.";
  return null;
}

/** Verifikasi peminjam: karyawan aktif, bukan pemilik HP itu sendiri,
 * bukan HRD, dan PIN-nya sendiri cocok. Pesan gagal tidak membocorkan
 * mana yang salah (nama atau PIN). */
async function verifyBorrower(
  ownerId: string,
  borrowerId: string,
  pin: string,
): Promise<{ borrower: NonNullable<Awaited<ReturnType<typeof getEmployeeById>>> } | { error: string }> {
  if (!borrowerId || !pin) return { error: "Pilih nama dan masukkan PIN." };
  if (borrowerId === ownerId) {
    return { error: "Ini HP Anda sendiri — absen seperti biasa di tab Absen." };
  }
  const borrower = await getEmployeeById(borrowerId);
  if (!borrower || !borrower.active || borrower.role === "hrd" || !verifyPin(pin, borrower.pinHash)) {
    return { error: "Nama atau PIN salah. Coba lagi." };
  }
  return { borrower };
}

/**
 * Langkah 1 pinjam HP: pilih nama + PIN peminjam → server memverifikasi PIN
 * dan mengembalikan tahap absen berikutnya MILIK PEMINJAM (untuk tombol
 * pintar), waktu ketukan terakhirnya (jeda 1 menit), dan radius kantor
 * menurut aturan peminjam. Belum ada catatan yang tersimpan di langkah ini.
 */
export async function borrowedStageAction(
  _prev: BorrowStageResult,
  formData: FormData,
): Promise<BorrowStageResult> {
  const user = await getCurrentUser();
  const guard = borrowOwnerGuard(user);
  if (guard || !user) return { ok: false, message: guard ?? "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const checked = await verifyBorrower(
    user.id,
    String(formData.get("borrowerId") ?? ""),
    String(formData.get("pin") ?? ""),
  );
  if ("error" in checked) return { ok: false, message: checked.error };
  const borrower = checked.borrower;
  const today = todayWib();
  const [logs, cfg] = await Promise.all([
    getLogsForEmployee(borrower.id, today, today),
    getSettingsMap(),
  ]);
  const officeLatRaw = cfg.office_lat ? Number(cfg.office_lat) : NaN;
  const officeLngRaw = cfg.office_lng ? Number(cfg.office_lng) : NaN;
  const lastPunch = logs.reduce<Date | null>(
    (acc, l) => (!acc || l.clockTime > acc ? l.clockTime : acc),
    null,
  );
  return {
    ok: true,
    message: `PIN ${borrower.name} cocok. Silakan selfie lalu tekan tombol absennya.`,
    borrower: {
      id: borrower.id,
      name: borrower.name,
      stage: nextStageFromLogs(logs),
      lastPunchAt: lastPunch ? lastPunch.toISOString() : null,
      office: {
        lat: Number.isFinite(officeLatRaw) ? officeLatRaw : null,
        lng: Number.isFinite(officeLngRaw) ? officeLngRaw : null,
        radius: borrower.radiusMeters ?? settingNum(cfg, "default_radius_m", 150),
      },
      allowOutsideArea: borrower.allowOutsideArea,
    },
  };
}

/**
 * Langkah 2 pinjam HP: ketukan absen peminjam lewat HP teman. PIN
 * diverifikasi ulang di server, lalu inti ketukan yang sama dengan absen
 * biasa (tahap server, selfie wajib, GPS radius, jeda 1 menit per
 * peminjam). Catatan tersimpan atas nama peminjam, ditandai via HP pemilik
 * sesi + status "menunggu" cek HRD. Sesi login tidak berubah.
 */
export async function borrowedClockAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  const guard = borrowOwnerGuard(user);
  if (guard || !user) return { ok: false, message: guard ?? "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const checked = await verifyBorrower(
    user.id,
    String(formData.get("borrowerId") ?? ""),
    String(formData.get("pin") ?? ""),
  );
  if ("error" in checked) return { ok: false, message: checked.error };
  const borrower = checked.borrower;
  const latRaw = formData.get("lat");
  const lngRaw = formData.get("lng");
  const result = await punchAttendance(borrower, {
    kind: String(formData.get("kind") ?? ""),
    photo: String(formData.get("photo") ?? ""),
    lat: latRaw !== null && latRaw !== "" ? Number(latRaw) : null,
    lng: lngRaw !== null && lngRaw !== "" ? Number(lngRaw) : null,
    via: { ownerId: user.id, ownerName: user.name },
  });
  if (result.ok) {
    await logAudit(user, {
      action: "absen_pinjam_hp",
      entity: "attendance_logs",
      entityId: result.logId ?? null,
      employeeId: borrower.id,
      date: todayWib(),
      reason: `Absen pinjam HP: ${borrower.name} absen lewat HP ${user.name} (nama + PIN peminjam), menunggu cek HRD`,
      beforeText: "— (belum ada catatan)",
      afterText: `${borrower.name} ${todayWib()} ${result.kind ?? ""} ${timeWib()} WIB via HP ${user.name} — menunggu cek HRD`,
    });
    revalidatePath("/pinjam-hp");
    revalidatePath("/hrd");
    revalidatePath("/rekap");
    revalidatePath("/absen");
  }
  return { ok: result.ok, message: result.message };
}

/**
 * Keputusan cek HRD/Admin atas absen pinjam HP (antrean semacam perizinan).
 * Disetujui → catatan sah seperti absensi biasa, tanda via HP tetap
 * kelihatan. Ditolak → mengikuti Standar Pembalikan: baris ditandai BATAL
 * (is_void, bukan dihapus), keluar dari hitungan hadir/rekap, dan karyawan
 * muncul lagi di Daftar Tidak Hadir tanggal itu. Anti dobel keputusan:
 * hanya catatan berstatus "menunggu" yang bisa diputuskan, satu kali.
 */
export async function decideBorrowedAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh memutuskan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const decision = String(formData.get("decision") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!["disetujui", "ditolak"].includes(decision)) return { ok: false, message: "Keputusan tidak dikenal." };
  const rows = await db.select().from(attendanceLogs).where(eq(attendanceLogs.id, id)).limit(1);
  const log = rows[0];
  if (!log || !log.borrowStatus) return { ok: false, message: "Catatan pinjam HP tidak ditemukan." };
  if (log.borrowStatus !== "menunggu" || log.isVoid) {
    return { ok: false, message: `Catatan ini sudah ${log.borrowStatus} (anti dobel keputusan).` };
  }
  const emp = await getEmployeeById(log.employeeId);
  const now = new Date();
  if (decision === "disetujui") {
    const updated = await db
      .update(attendanceLogs)
      .set({ borrowStatus: "disetujui", borrowDecidedBy: user.name, borrowDecidedAt: now })
      .where(
        and(
          eq(attendanceLogs.id, id),
          eq(attendanceLogs.borrowStatus, "menunggu"),
          eq(attendanceLogs.isVoid, false),
        ),
      )
      .returning({ id: attendanceLogs.id });
    if (updated.length === 0) return { ok: false, message: "Catatan baru saja diputuskan. Muat ulang halaman." };
    await logAudit(user, {
      action: "setujui_pinjam_hp",
      entity: "attendance_logs",
      entityId: id,
      employeeId: log.employeeId,
      date: log.date,
      reason: reason || "Absen pinjam HP disetujui setelah cek manual HRD (foto + GPS)",
      beforeText: `${emp?.name ?? ""} ${logText(log)} via HP ${log.viaName ?? "—"} menunggu cek HRD`,
      afterText: `${emp?.name ?? ""} ${logText(log)} via HP ${log.viaName ?? "—"} disetujui — sah seperti absensi biasa`,
    });
    revalidatePath("/hrd");
    revalidatePath("/rekap");
    revalidatePath("/absen");
    return { ok: true, message: `Absen pinjam HP ${emp?.name ?? ""} (${log.kind} ${log.date}) disetujui — sah seperti absensi biasa.` };
  }
  const voidReason = reason || "Absen pinjam HP ditolak HRD setelah cek manual";
  const updated = await db
    .update(attendanceLogs)
    .set({
      borrowStatus: "ditolak",
      borrowDecidedBy: user.name,
      borrowDecidedAt: now,
      isVoid: true,
      voidedBy: user.name,
      voidedAt: now,
      voidReason,
    })
    .where(
      and(
        eq(attendanceLogs.id, id),
        eq(attendanceLogs.borrowStatus, "menunggu"),
        eq(attendanceLogs.isVoid, false),
      ),
    )
    .returning({ id: attendanceLogs.id });
  if (updated.length === 0) return { ok: false, message: "Catatan baru saja diputuskan. Muat ulang halaman." };
  await logAudit(user, {
    action: "tolak_pinjam_hp",
    entity: "attendance_logs",
    entityId: id,
    employeeId: log.employeeId,
    date: log.date,
    reason: voidReason,
    beforeText: `${emp?.name ?? ""} ${logText(log)} via HP ${log.viaName ?? "—"} menunggu cek HRD`,
    afterText: "DITOLAK — catatan ditandai BATAL, tidak dihitung hadir, baris asal tetap tersimpan",
  });
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  revalidatePath("/absen");
  return {
    ok: true,
    message: `Absen pinjam HP ${emp?.name ?? ""} (${log.kind} ${log.date}) ditolak — tidak dihitung hadir dan muncul lagi di Daftar Tidak Hadir.`,
  };
}

/**
 * Pencatatan manual oleh HRD bila ada yang lupa absen — wajib alasan + nama
 * pencatat. Standar Pembalikan: bila catatan karyawan+tanggal+jenis itu
 * SUDAH ada, ini adalah KOREKSI — baris lama diganti (bukan menambah baris
 * dobel), berlog lama → baru, dan hanya Admin yang boleh. Satu catatan aktif
 * per karyawan per tanggal (masuk/pulang/lembur) dijaga juga indeks unik DB.
 */
export async function manualAttendanceAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh mencatat manual." };
  if (!db) return noDb();
  const employeeId = String(formData.get("employeeId") ?? "");
  const date = String(formData.get("date") ?? "");
  const kind = String(formData.get("kind") ?? "masuk");
  const time = String(formData.get("time") ?? "");
  const dayStatus = String(formData.get("dayStatus") ?? "hadir");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!employeeId || !date || !time || !reason) {
    return { ok: false, message: "Lengkapi karyawan, tanggal, jam, dan alasan pencatatan manual." };
  }
  if (!(CLOCK_KINDS as readonly string[]).includes(kind) || !DAY_STATUSES.includes(dayStatus)) {
    return { ok: false, message: "Jenis atau status hari tidak dikenal." };
  }
  const emp = await getEmployeeById(employeeId);
  if (!emp) return { ok: false, message: "Karyawan tidak ditemukan." };
  const [hh, mm] = time.split(":").map(Number);
  const clockTime = new Date(`${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`);
  const existing = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employeeId),
        eq(attendanceLogs.date, date),
        eq(attendanceLogs.kind, kind),
        eq(attendanceLogs.isVoid, false),
      ),
    )
    .orderBy(asc(attendanceLogs.clockTime));

  if (kind !== "istirahat" && existing[0]) {
    // Sudah ada catatan = koreksi: Admin saja, ganti baris lama, berlog.
    if (!isAdmin(user)) {
      return {
        ok: false,
        message: `${emp.name} sudah punya catatan ${kind} pada ${date} (${logText(existing[0])}). Menggantinya adalah koreksi — hanya Admin yang boleh, lewat tombol Koreksi di Panel HRD.`,
      };
    }
    const old = existing[0];
    const updated = await db
      .update(attendanceLogs)
      .set({ clockTime, dayStatus, note: reason, recordedBy: user.name, isManual: true })
      .where(
        and(
          eq(attendanceLogs.id, old.id),
          eq(attendanceLogs.isVoid, false),
          eq(attendanceLogs.clockTime, old.clockTime),
          eq(attendanceLogs.dayStatus, old.dayStatus),
        ),
      )
      .returning({ id: attendanceLogs.id });
    if (updated.length === 0) {
      return { ok: false, message: "Catatan baru saja berubah/dikoreksi orang lain. Muat ulang halaman lalu coba lagi." };
    }
    await logAudit(user, {
      action: "koreksi_absen",
      entity: "attendance_logs",
      entityId: old.id,
      employeeId,
      date,
      reason,
      beforeText: logText(old),
      afterText: logText({ date, kind, clockTime, dayStatus }),
    });
    revalidatePath("/hrd");
    revalidatePath("/rekap");
    return { ok: true, message: `Koreksi tersimpan: catatan ${kind} ${emp.name} ${date} diganti (bukan baris baru), tercatat di audit log.` };
  }
  if (kind === "istirahat" && existing.length >= 2) {
    return {
      ok: false,
      message: `${emp.name} sudah punya 2 catatan istirahat pada ${date}. Koreksi salah satunya lewat tombol Koreksi (Admin), jangan menambah baris ketiga.`,
    };
  }
  const inserted = await db
    .insert(attendanceLogs)
    .values({
      employeeId,
      date,
      kind,
      clockTime,
      gpsStatus: "tanpa_gps",
      dayStatus,
      note: reason,
      recordedBy: user.name,
      isManual: true,
    })
    .returning({ id: attendanceLogs.id });
  await logAudit(user, {
    action: "catatan_manual",
    entity: "attendance_logs",
    entityId: inserted[0]?.id ?? null,
    employeeId,
    date,
    reason,
    beforeText: "— (belum ada catatan)",
    afterText: logText({ date, kind, clockTime, dayStatus }),
  });
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  return { ok: true, message: `Catatan manual tersimpan (dicatat oleh ${user.name}).` };
}

/**
 * Koreksi satu catatan absen (Admin saja): jam/status diganti di baris yang
 * sama, history lama → baru + alasan + pelaku di audit log. Anti dobel klik:
 * update hanya jalan bila nilai lama masih sama seperti saat pop-up dibuka.
 */
export async function correctAttendanceAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengoreksi absen." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const time = String(formData.get("time") ?? "");
  const dayStatus = String(formData.get("dayStatus") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id || !/^\d{2}:\d{2}$/.test(time) || !DAY_STATUSES.includes(dayStatus) || !reason) {
    return { ok: false, message: "Lengkapi jam baru, status hari, dan alasan koreksi (wajib)." };
  }
  const rows = await db.select().from(attendanceLogs).where(eq(attendanceLogs.id, id)).limit(1);
  const old = rows[0];
  if (!old || old.isVoid) return { ok: false, message: "Catatan tidak ditemukan atau sudah dibatalkan. Muat ulang halaman." };
  const [hh, mm] = time.split(":").map(Number);
  const clockTime = new Date(`${old.date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`);
  if (clockTime.getTime() === old.clockTime.getTime() && dayStatus === old.dayStatus) {
    return { ok: false, message: "Tidak ada perubahan — jam dan status sama seperti catatan lama." };
  }
  const updated = await db
    .update(attendanceLogs)
    .set({ clockTime, dayStatus, note: reason, recordedBy: user.name, isManual: true })
    .where(
      and(
        eq(attendanceLogs.id, id),
        eq(attendanceLogs.isVoid, false),
        eq(attendanceLogs.clockTime, old.clockTime),
        eq(attendanceLogs.dayStatus, old.dayStatus),
      ),
    )
    .returning({ id: attendanceLogs.id });
  if (updated.length === 0) {
    return { ok: false, message: "Catatan baru saja berubah/dikoreksi. Muat ulang halaman lalu coba lagi (anti dobel)." };
  }
  // Status hari mengikuti catatan masuk: samakan ketukan lain hari itu supaya
  // rekap tidak beda angka antarbaris.
  if (old.kind === "masuk" && dayStatus !== old.dayStatus) {
    await db
      .update(attendanceLogs)
      .set({ dayStatus })
      .where(
        and(
          eq(attendanceLogs.employeeId, old.employeeId),
          eq(attendanceLogs.date, old.date),
          eq(attendanceLogs.isVoid, false),
          ne(attendanceLogs.id, id),
        ),
      );
  }
  const emp = await getEmployeeById(old.employeeId);
  await logAudit(user, {
    action: "koreksi_absen",
    entity: "attendance_logs",
    entityId: id,
    employeeId: old.employeeId,
    date: old.date,
    reason,
    beforeText: `${emp?.name ?? ""} ${logText(old)}`,
    afterText: `${emp?.name ?? ""} ${logText({ date: old.date, kind: old.kind, clockTime, dayStatus })}`,
  });
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  revalidatePath("/absen");
  return { ok: true, message: `Koreksi tersimpan: ${logText(old)} → ${logText({ date: old.date, kind: old.kind, clockTime, dayStatus })}. Rekap mengikuti hasil koreksi satu kali.` };
}

/**
 * Batalkan catatan absen (Admin saja): baris ditandai BATAL (tidak dihapus),
 * keluar dari rekap/tahap absen, alasan + pelaku di audit log. Membatalkan
 * catatan masuk membatalkan seluruh ketukan hari itu (satu rantai).
 */
export async function cancelAttendanceAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh membatalkan absen." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id || !reason) return { ok: false, message: "Alasan pembatalan wajib diisi." };
  const rows = await db.select().from(attendanceLogs).where(eq(attendanceLogs.id, id)).limit(1);
  const old = rows[0];
  if (!old) return { ok: false, message: "Catatan tidak ditemukan." };
  if (old.isVoid) return { ok: false, message: "Catatan ini sudah dibatalkan sebelumnya (anti dobel)." };
  const targets =
    old.kind === "masuk"
      ? await db
          .select()
          .from(attendanceLogs)
          .where(
            and(
              eq(attendanceLogs.employeeId, old.employeeId),
              eq(attendanceLogs.date, old.date),
              eq(attendanceLogs.isVoid, false),
            ),
          )
          .orderBy(asc(attendanceLogs.clockTime))
      : [old];
  const emp = await getEmployeeById(old.employeeId);
  let cancelled = 0;
  for (const t of targets) {
    const updated = await db
      .update(attendanceLogs)
      .set({ isVoid: true, voidedBy: user.name, voidedAt: new Date(), voidReason: reason })
      .where(and(eq(attendanceLogs.id, t.id), eq(attendanceLogs.isVoid, false)))
      .returning({ id: attendanceLogs.id });
    if (updated.length === 0) continue;
    cancelled++;
    await logAudit(user, {
      action: "batal_absen",
      entity: "attendance_logs",
      entityId: t.id,
      employeeId: t.employeeId,
      date: t.date,
      reason,
      beforeText: `${emp?.name ?? ""} ${logText(t)}`,
      afterText: "BATAL — dikeluarkan dari rekap, baris asal tetap tersimpan",
    });
  }
  if (cancelled === 0) return { ok: false, message: "Catatan sudah dibatalkan (anti dobel). Muat ulang halaman." };
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  revalidatePath("/absen");
  return {
    ok: true,
    message: `${cancelled} catatan ${emp?.name ?? ""} ${old.date} dibatalkan dan keluar dari rekap. History tetap terbaca di audit log.`,
  };
}

/* ---------- Perizinan (Tahap 3: 11 jenis, kewajiban, lembur) ---------- */

function leaveInputFromForm(formData: FormData) {
  return {
    startDate: String(formData.get("startDate") ?? ""),
    endDate: String(formData.get("endDate") ?? formData.get("startDate") ?? ""),
    targetMinutes: toInt(formData.get("targetMinutes"), 0),
    startTime: String(formData.get("startTime") ?? "") || null,
    endTime: String(formData.get("endTime") ?? "") || null,
    reason: String(formData.get("reason") ?? "").trim(),
    proofDataUrl: String(formData.get("proof") ?? "") || null,
  };
}

export async function leaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const lt = await getLeaveTypeById(String(formData.get("leaveTypeId") ?? ""));
  if (!lt) return { ok: false, message: "Pilih jenis perizinan." };
  const result = await createLeaveRequest(user, lt, leaveInputFromForm(formData));
  if (result.ok) {
    revalidatePath("/izin");
    revalidatePath("/hrd");
    revalidatePath("/absen");
  }
  return result;
}

export async function uploadProofAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const result = await uploadProof(user, String(formData.get("id") ?? ""), String(formData.get("proof") ?? ""));
  if (result.ok) {
    revalidatePath("/izin");
    revalidatePath("/hrd");
  }
  return result;
}

export async function decideLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh memutuskan." };
  if (!db) return noDb();
  const result = await decideLeave(user, String(formData.get("id") ?? ""), String(formData.get("decision") ?? ""));
  if (result.ok) {
    revalidatePath("/izin");
    revalidatePath("/hrd");
    revalidatePath("/rekap");
    revalidatePath("/absen");
  }
  return result;
}

/**
 * Izin susulan ditentukan HRD/Admin dari Daftar Tidak Hadir / hari bolong:
 * 11 jenis, langsung disetujui, melewati kuota (aturan lama), opsi tanda
 * telat + langsung selesai kewajiban.
 */
export async function susulanLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh menentukan izin susulan." };
  if (!db) return noDb();
  const emp = await getEmployeeById(String(formData.get("employeeId") ?? ""));
  if (!emp) return { ok: false, message: "Karyawan tidak ditemukan." };
  const lt = await getLeaveTypeById(String(formData.get("leaveTypeId") ?? ""));
  if (!lt) return { ok: false, message: "Pilih jenis izin." };
  const date = String(formData.get("date") ?? "");
  if (isSundayWib(date)) return { ok: false, message: "Tanggal itu hari Minggu — tidak perlu izin susulan." };
  if (await isHoliday(date)) return { ok: false, message: "Tanggal itu hari libur — tidak perlu izin susulan." };
  const result = await susulanLeave(user, emp, lt, {
    startDate: date,
    endDate: String(formData.get("endDate") ?? "") || date,
    targetMinutes: toInt(formData.get("targetMinutes"), 0),
    reason: String(formData.get("reason") ?? "").trim(),
    isLate: formData.get("isLate") === "on",
    markCompleted: formData.get("markCompleted") === "on",
  });
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/izin");
    revalidatePath("/rekap");
    revalidatePath("/absen");
  }
  return result;
}

/** Masuk Normal (lupa absen): 4 ketukan baku 08:00/12:00/13:00/17:00. */
export async function masukNormalAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh mencatat Masuk Normal." };
  if (!db) return noDb();
  const emp = await getEmployeeById(String(formData.get("employeeId") ?? ""));
  if (!emp) return { ok: false, message: "Karyawan tidak ditemukan." };
  const result = await masukNormal(
    user,
    emp,
    String(formData.get("date") ?? ""),
    String(formData.get("reason") ?? "").trim(),
  );
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/rekap");
    revalidatePath("/absen");
  }
  return result;
}

export async function editLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh mengedit perizinan." };
  if (!db) return noDb();
  const result = await editLeave(user, String(formData.get("id") ?? ""), {
    ...leaveInputFromForm(formData),
    isLate: formData.get("isLate") === "on",
  });
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/izin");
    revalidatePath("/rekap");
  }
  return result;
}

export async function cancelLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh membatalkan perizinan." };
  if (!db) return noDb();
  const result = await cancelLeave(
    user,
    String(formData.get("id") ?? ""),
    String(formData.get("reason") ?? "").trim(),
  );
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/izin");
    revalidatePath("/rekap");
    revalidatePath("/absen");
  }
  return result;
}

export async function completeObligationAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh menandai kewajiban selesai." };
  if (!db) return noDb();
  const result = await completeObligation(
    user,
    String(formData.get("id") ?? ""),
    String(formData.get("reason") ?? "").trim(),
  );
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/izin");
    revalidatePath("/absen");
  }
  return result;
}

/** Saldo awal migrasi per karyawan (admin/HRD): cuti terpakai + hutang. */
export async function saveOpeningBalanceAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh memasukkan saldo awal." };
  if (!db) return noDb();
  const emp = await getEmployeeById(String(formData.get("employeeId") ?? ""));
  if (!emp) return { ok: false, message: "Pilih karyawan." };
  const result = await saveOpeningBalance(user, emp, {
    year: toInt(formData.get("year"), new Date().getFullYear()),
    cutiUsedDays: toInt(formData.get("cutiUsedDays"), 0),
    hutangJamMenit: toInt(formData.get("hutangJamMenit"), 0),
    hutangHari: toInt(formData.get("hutangHari"), 0),
    note: String(formData.get("note") ?? "").trim(),
  });
  if (result.ok) {
    revalidatePath("/hrd");
    revalidatePath("/izin");
    revalidatePath("/absen");
  }
  return result;
}

/* ---------- Admin: Master jenis perizinan (Pengaturan Perizinan) ---------- */

function leaveTypeText(t: {
  name: string; category: string; quotaMonthly: number | null; quotaYearly: number | null;
  quotaUnit: string; quotaFreqMonthly: number | null; maxSubmitDayOffset: number;
  maxSubmitTime: string; requiresProof: boolean; missingPunchEffect: string; active: boolean;
}): string {
  return `${t.name} [${t.category}] kuota ${t.quotaMonthly ?? "—"}/${t.quotaYearly ?? "—"} ${t.quotaUnit} frek ${t.quotaFreqMonthly ?? "—"}x batas H${t.maxSubmitDayOffset >= 0 ? "+" : ""}${t.maxSubmitDayOffset} ${t.maxSubmitTime} bukti=${t.requiresProof ? "wajib" : "tidak"} efek=${t.missingPunchEffect} aktif=${t.active}`;
}

/** Tambah/ubah jenis perizinan — aturan bisnis bisa diubah Admin, berlog
 * lama→baru; pengajuan lama memakai snapshot nama/poinnya. */
export async function saveLeaveTypeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah aturan perizinan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "") || null;
  const code = String(formData.get("code") ?? "").trim().toUpperCase().replace(/[^A-Z0-9_]/g, "_");
  const name = String(formData.get("name") ?? "").trim();
  const category = String(formData.get("category") ?? "izin");
  if (!code || !name || !["izin", "ganti_hari", "ganti_jam", "lembur"].includes(category)) {
    return { ok: false, message: "Lengkapi kode, nama, dan kategori jenis izin." };
  }
  const numOrNull = (key: string): number | null | undefined => {
    const raw = String(formData.get(key) ?? "").trim();
    if (!raw) return null;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : undefined;
  };
  const quotaMonthly = numOrNull("quotaMonthly");
  const quotaYearly = numOrNull("quotaYearly");
  const quotaFreqMonthly = numOrNull("quotaFreqMonthly");
  const maxSubmitDayOffset = toInt(formData.get("maxSubmitDayOffset"), 0);
  const maxSubmitTime = String(formData.get("maxSubmitTime") ?? "23:59");
  if (quotaMonthly === undefined || quotaYearly === undefined || quotaFreqMonthly === undefined) {
    return { ok: false, message: "Kuota harus angka 0 atau lebih, atau kosongkan bila tanpa batas." };
  }
  if (!/^\d{2}:\d{2}$/.test(maxSubmitTime) || maxSubmitDayOffset < -7 || maxSubmitDayOffset > 7) {
    return { ok: false, message: "Batas aju: offset hari -7 s/d 7 dan jam format HH:MM." };
  }
  const values = {
    code,
    name,
    category,
    requiresReplacementDate: formData.get("requiresReplacementDate") === "on",
    requiresDurationMinutes: formData.get("requiresDurationMinutes") === "on",
    requiresProof: formData.get("requiresProof") === "on",
    maxSubmitDayOffset,
    maxSubmitTime,
    quotaMonthly,
    quotaYearly,
    quotaUnit: String(formData.get("quotaUnit") ?? "hari") === "menit" ? "menit" : "hari",
    quotaFreqMonthly,
    missingPunchEffect: ["exempt_all", "tolerate_1", "none"].includes(String(formData.get("missingPunchEffect")))
      ? String(formData.get("missingPunchEffect"))
      : "exempt_all",
    sortOrder: toInt(formData.get("sortOrder"), 99),
    active: formData.get("active") === "on",
    updatedAt: new Date(),
  };
  const byCode = (await db.select().from(leaveTypes).where(eq(leaveTypes.code, code)).limit(1))[0];
  const byId = id ? (await db.select().from(leaveTypes).where(eq(leaveTypes.id, id)).limit(1))[0] : undefined;
  if (id && !byId) return { ok: false, message: "Jenis izin tidak ditemukan. Muat ulang halaman." };
  if (byCode && byId && byCode.id !== byId.id) {
    return { ok: false, message: `Kode ${code} sudah dipakai jenis "${byCode.name}". Pakai kode lain.` };
  }
  const existing = byId ?? byCode;
  if (existing) {
    await db.update(leaveTypes).set(values).where(eq(leaveTypes.id, existing.id));
    await logAudit(user, {
      action: "ubah_jenis_izin",
      entity: "leave_types",
      entityId: existing.id,
      reason: "Ubah aturan perizinan (berlaku pengajuan berikutnya; data lama tidak berubah)",
      beforeText: leaveTypeText(existing),
      afterText: leaveTypeText(values),
    });
    revalidatePath("/admin/perizinan");
    revalidatePath("/izin");
    revalidatePath("/master");
    return { ok: true, message: `Aturan ${name} diubah. Berlaku untuk pengajuan berikutnya.` };
  }
  const inserted = await db.insert(leaveTypes).values(values).returning({ id: leaveTypes.id });
  await logAudit(user, {
    action: "tambah_jenis_izin",
    entity: "leave_types",
    entityId: inserted[0].id,
    reason: "Jenis perizinan baru",
    beforeText: "—",
    afterText: leaveTypeText(values),
  });
  revalidatePath("/admin/perizinan");
  revalidatePath("/izin");
  revalidatePath("/master");
  return { ok: true, message: `Jenis izin ${name} ditambahkan.` };
}

/** Poin telat aju perizinan (pengaturan, berlog). */
export async function saveLeavePointAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah pengaturan perizinan." };
  if (!db) return noDb();
  const poin = toInt(formData.get("pointTelatPerizinan"), -1);
  if (poin < 0) return { ok: false, message: "Poin telat aju harus angka 0 atau lebih." };
  const before = await getSettingsMap();
  await db
    .insert(settings)
    .values({ key: "point_telat_perizinan", value: String(poin) })
    .onConflictDoUpdate({ target: settings.key, set: { value: String(poin), updatedAt: new Date() } });
  await logAudit(user, {
    action: "ubah_pengaturan",
    entity: "settings",
    reason: "Ubah poin telat aju perizinan",
    beforeText: `point_telat_perizinan: ${before.point_telat_perizinan ?? "1"}`,
    afterText: `point_telat_perizinan: ${poin}`,
  });
  revalidatePath("/admin/perizinan");
  return { ok: true, message: `Poin telat aju perizinan disimpan: ${poin} poin.` };
}

/** Tanggal masuk karyawan (prorata cuti) — Admin, berlog. Kosong = penuh. */
export async function setTanggalMasukAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah tanggal masuk." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const tanggalMasuk = String(formData.get("tanggalMasuk") ?? "").trim() || null;
  if (tanggalMasuk && !/^\d{4}-\d{2}-\d{2}$/.test(tanggalMasuk)) {
    return { ok: false, message: "Tanggal masuk tidak valid." };
  }
  const emp = await getEmployeeById(id);
  if (!emp) return { ok: false, message: "Karyawan tidak ditemukan." };
  await db.update(employees).set({ tanggalMasuk }).where(eq(employees.id, id));
  await logAudit(user, {
    action: "ubah_tanggal_masuk",
    entity: "employees",
    entityId: id,
    employeeId: id,
    reason: "Tanggal masuk untuk prorata cuti",
    beforeText: `${emp.name} tanggal masuk: ${emp.tanggalMasuk ?? "— (kuota penuh)"}`,
    afterText: `${emp.name} tanggal masuk: ${tanggalMasuk ?? "— (kuota penuh)"}`,
  });
  revalidatePath("/admin");
  revalidatePath("/izin");
  revalidatePath("/hrd");
  return { ok: true, message: `Tanggal masuk ${emp.name} disimpan${tanggalMasuk ? ` (${tanggalMasuk})` : " (dikosongkan = kuota cuti penuh)"}.` };
}

/**
 * Tandai karyawan sebagai Tanpa Kabar — memakai mekanisme pencatatan manual
 * yang sudah ada: satu baris log absen manual (kind masuk), alasan wajib,
 * nama pencatat (HRD/Admin yang sedang masuk) tersimpan. Bukan absen masuk
 * sungguhan: tombol pintar dan rekap mengabaikan catatan ini bila karyawan
 * datang belakangan dan absen masuk seperti biasa.
 */
export async function tanpaKabarAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh menandai Tanpa Kabar." };
  if (!db) return noDb();
  const employeeId = String(formData.get("employeeId") ?? "");
  const date = String(formData.get("date") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!employeeId || !date || !reason) {
    return { ok: false, message: "Lengkapi karyawan, tanggal, dan alasan." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayWib()) {
    return { ok: false, message: "Tanggal tidak valid atau masih di masa depan." };
  }
  if (isSundayWib(date) || (await isHoliday(date))) {
    return { ok: false, message: "Tanggal itu hari libur — tidak perlu ditandai." };
  }
  const emp = await getEmployeeById(employeeId);
  if (!emp) return { ok: false, message: "Karyawan tidak ditemukan." };
  const logs = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employeeId),
        eq(attendanceLogs.date, date),
        eq(attendanceLogs.isVoid, false),
      ),
    );
  if (logs.some((l) => l.kind === "masuk")) {
    return { ok: false, message: `${emp.name} sudah tercatat pada ${date}.` };
  }
  const [hh, mm] = (emp.clockInTime || "08:00").split(":").map(Number);
  const clockTime = new Date(
    `${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`,
  );
  const insertedTk = await db
    .insert(attendanceLogs)
    .values({
      employeeId,
      date,
      kind: "masuk",
      clockTime,
      gpsStatus: "tanpa_gps",
      dayStatus: "tanpa_kabar",
      note: reason,
      recordedBy: user.name,
      isManual: true,
    })
    .returning({ id: attendanceLogs.id });
  await logAudit(user, {
    action: "tanpa_kabar",
    entity: "attendance_logs",
    entityId: insertedTk[0]?.id ?? null,
    employeeId,
    date,
    reason,
    beforeText: `${emp.name} ${date} tidak hadir`,
    afterText: `${emp.name} ${date} masuk status Tanpa Kabar`,
  });
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  revalidatePath("/absen");
  return { ok: true, message: `${emp.name} ditandai Tanpa Kabar pada ${date} (dicatat oleh ${user.name}).` };
}

/* ---------- Laporan Kerja (SPK) ---------- */

export async function workReportAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const tariffId = String(formData.get("tariffId") ?? "") || null;
  const qty = toInt(formData.get("qty"), 0);
  const note = String(formData.get("note") ?? "").trim() || null;
  if (!tariffId || qty <= 0) {
    return { ok: false, message: "Pilih jenis pekerjaan dan isi jumlah hasil (lebih dari 0)." };
  }
  const tariffRows = await db.select().from(workTariffs).where(eq(workTariffs.id, tariffId)).limit(1);
  const tariff = tariffRows[0];
  if (!tariff) return { ok: false, message: "Jenis pekerjaan tidak ditemukan." };
  if (!tariff.active) return { ok: false, message: `Pekerjaan ${tariff.name} sudah dinonaktifkan Admin. Muat ulang halaman lalu pilih pekerjaan lain.` };
  // Snapshot tarif di laporan: ubah master tarif besok tidak mengubah
  // nilai borongan laporan ini (Standar Pembalikan — snapshot nilai).
  await db.insert(workReports).values({
    employeeId: user.id,
    date: todayWib(),
    tariffId,
    kind: tariff.group,
    qty,
    tariffCode: tariff.code,
    tariffName: tariff.name,
    feeSnapshot: tariff.fee,
    unitSnapshot: tariff.unit,
    originalQty: qty,
    note,
  });
  revalidatePath("/kerja");
  revalidatePath("/hrd");
  return { ok: true, message: `Laporan kerja tersimpan: ${qty} ${tariff.unit} ${tariff.name} — menunggu persetujuan HRD.` };
}

export async function decideWorkReportAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh memutuskan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (!["disetujui", "ditolak"].includes(decision)) return { ok: false, message: "Keputusan tidak dikenal." };
  const rows = await db.select().from(workReports).where(eq(workReports.id, id)).limit(1);
  const report = rows[0];
  if (!report) return { ok: false, message: "Laporan kerja tidak ditemukan." };
  if (report.status !== "menunggu") {
    return { ok: false, message: `Laporan ini sudah ${report.status} (anti dobel keputusan).` };
  }
  const updated = await db
    .update(workReports)
    .set({ status: decision, decidedBy: user.name, decidedAt: new Date() })
    .where(and(eq(workReports.id, id), eq(workReports.status, "menunggu")))
    .returning({ id: workReports.id });
  if (updated.length === 0) return { ok: false, message: "Laporan baru saja diputuskan. Muat ulang halaman." };
  const emp = await getEmployeeById(report.employeeId);
  await logAudit(user, {
    action: decision === "disetujui" ? "setujui_borongan" : "tolak_borongan",
    entity: "work_reports",
    entityId: id,
    employeeId: report.employeeId,
    date: report.date,
    reason: report.note ?? "",
    beforeText: `${emp?.name ?? ""} ${report.tariffName ?? ""} ${report.qty} ${report.unitSnapshot ?? ""} menunggu`,
    afterText: decision,
  });
  revalidatePath("/kerja");
  revalidatePath("/hrd");
  return { ok: true, message: `Laporan kerja ${decision}.` };
}

/**
 * Koreksi hasil borongan (Admin saja, berlog): qty baru hanya boleh
 * MENGURANGI dan tidak boleh melebihi qty asal — batas kumulatif koreksi
 * tidak pernah melewati dokumen asal. Hasil tambahan dilaporkan sebagai
 * laporan baru, bukan menaikkan laporan lama. Nilai memakai snapshot tarif.
 */
export async function correctWorkReportAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengoreksi borongan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const qtyBaru = toInt(formData.get("qty"), -1);
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id || qtyBaru < 0 || !reason) {
    return { ok: false, message: "Isi qty hasil yang benar (0 atau lebih) dan alasan koreksi (wajib)." };
  }
  const rows = await db.select().from(workReports).where(eq(workReports.id, id)).limit(1);
  const old = rows[0];
  if (!old) return { ok: false, message: "Laporan kerja tidak ditemukan." };
  if (old.status === "dibatalkan") return { ok: false, message: "Laporan ini sudah dibatalkan — tidak bisa dikoreksi." };
  const batasAsal = old.originalQty ?? old.qty;
  if (qtyBaru > batasAsal) {
    return {
      ok: false,
      message: `Qty koreksi ${qtyBaru} melebihi qty asal ${batasAsal} — ditolak (batas kumulatif). Hasil tambahan laporkan sebagai laporan baru.`,
    };
  }
  if (qtyBaru === old.qty) return { ok: false, message: "Tidak ada perubahan — qty sama seperti catatan lama." };
  if (qtyBaru > old.qty) {
    return {
      ok: false,
      message: `Koreksi hanya mengurangi hasil (sekarang ${old.qty}). Hasil tambahan laporkan sebagai laporan baru agar jejaknya jelas.`,
    };
  }
  const updated = await db
    .update(workReports)
    .set({ qty: qtyBaru })
    .where(
      and(
        eq(workReports.id, id),
        eq(workReports.qty, old.qty),
        ne(workReports.status, "dibatalkan"),
      ),
    )
    .returning({ id: workReports.id });
  if (updated.length === 0) {
    return { ok: false, message: "Laporan baru saja berubah/dikoreksi. Muat ulang halaman (anti dobel)." };
  }
  const fee = old.feeSnapshot ?? 0;
  const emp = await getEmployeeById(old.employeeId);
  await logAudit(user, {
    action: "koreksi_borongan",
    entity: "work_reports",
    entityId: id,
    employeeId: old.employeeId,
    date: old.date,
    reason,
    beforeText: `${emp?.name ?? ""} ${old.tariffName ?? ""} ${old.qty} ${old.unitSnapshot ?? ""} = ${formatRupiah(old.qty * fee)} (tarif snapshot ${formatRupiah(fee)})`,
    afterText: `${emp?.name ?? ""} ${old.tariffName ?? ""} ${qtyBaru} ${old.unitSnapshot ?? ""} = ${formatRupiah(qtyBaru * fee)}`,
  });
  revalidatePath("/kerja");
  revalidatePath("/hrd");
  return {
    ok: true,
    message: `Koreksi borongan tersimpan: ${old.qty} → ${qtyBaru} ${old.unitSnapshot ?? ""} (${formatRupiah(old.qty * fee)} → ${formatRupiah(qtyBaru * fee)}, tarif snapshot).`,
  };
}

/** Batalkan laporan borongan (Admin saja): status BATAL, nilai keluar dari
 * hitungan, baris asal + history tetap terbaca di audit log. */
export async function cancelWorkReportAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh membatalkan borongan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!id || !reason) return { ok: false, message: "Alasan pembatalan wajib diisi." };
  const rows = await db.select().from(workReports).where(eq(workReports.id, id)).limit(1);
  const old = rows[0];
  if (!old) return { ok: false, message: "Laporan kerja tidak ditemukan." };
  if (old.status === "dibatalkan") return { ok: false, message: "Laporan ini sudah dibatalkan sebelumnya (anti dobel)." };
  const updated = await db
    .update(workReports)
    .set({ status: "dibatalkan", decidedBy: user.name, decidedAt: new Date() })
    .where(and(eq(workReports.id, id), ne(workReports.status, "dibatalkan")))
    .returning({ id: workReports.id });
  if (updated.length === 0) return { ok: false, message: "Laporan sudah dibatalkan (anti dobel). Muat ulang halaman." };
  const fee = old.feeSnapshot ?? 0;
  const emp = await getEmployeeById(old.employeeId);
  await logAudit(user, {
    action: "batal_borongan",
    entity: "work_reports",
    entityId: id,
    employeeId: old.employeeId,
    date: old.date,
    reason,
    beforeText: `${emp?.name ?? ""} ${old.tariffName ?? ""} ${old.qty} ${old.unitSnapshot ?? ""} = ${formatRupiah(old.qty * fee)} status ${old.status}`,
    afterText: "BATAL — nilai borongan keluar dari hitungan, baris asal tetap tersimpan",
  });
  revalidatePath("/kerja");
  revalidatePath("/hrd");
  return { ok: true, message: `Laporan borongan ${emp?.name ?? ""} dibatalkan (${formatRupiah(old.qty * fee)} keluar dari hitungan).` };
}

/* ---------- Admin: Karyawan ---------- */

export async function addEmployeeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh menambah karyawan." };
  if (!db) return noDb();
  const name = String(formData.get("name") ?? "").trim();
  const pin = String(formData.get("pin") ?? "");
  if (!name || pin.length < 4) {
    return { ok: false, message: "Isi nama karyawan dan PIN (minimal 4 digit)." };
  }
  const type = String(formData.get("type") ?? "manufaktur");
  const role = String(formData.get("role") ?? "karyawan");
  const salaryMode = String(formData.get("salaryMode") ?? "bulanan");
  if (!["manufaktur", "kantor"].includes(type) || !["karyawan", "hrd", "admin"].includes(role) || !["bulanan", "harian", "borongan"].includes(salaryMode)) {
    return { ok: false, message: "Jenis, peran, atau mode gaji tidak dikenal." };
  }
  // Angka kosong = 0 (kuota cuti kosong = 12), angka negatif/sampah ditolak —
  // jangan diam-diam tersimpan 0 padahal Admin mengisi lain.
  const numField = (key: string, fallback: number): number | null => {
    const raw = String(formData.get(key) ?? "").trim();
    if (!raw) return fallback;
    const n = Number(raw);
    return Number.isFinite(n) && n >= 0 ? Math.trunc(n) : null;
  };
  const baseSalary = numField("baseSalary", 0);
  const positionAllowance = numField("positionAllowance", 0);
  const tenureAllowance = numField("tenureAllowance", 0);
  const monthlyPcsTarget = numField("monthlyPcsTarget", 0);
  const annualLeaveQuota = numField("annualLeaveQuota", 12);
  const radiusMeters = numField("radiusMeters", -1);
  if ([baseSalary, positionAllowance, tenureAllowance, monthlyPcsTarget, annualLeaveQuota, radiusMeters].some((n) => n === null)) {
    return { ok: false, message: "Gaji/tunjangan/target/radius/kuota harus angka 0 atau lebih." };
  }
  // Jam masuk kosong mewarisi Pengaturan default_clock_in (bukan 08:00 mati),
  // supaya isian Pengaturan benar-benar berefek ke karyawan baru.
  const clockInRaw = String(formData.get("clockInTime") ?? "").trim();
  const cfg = await getSettingsMap();
  const clockInTime = clockInRaw || (/^\d{2}:\d{2}$/.test(cfg.default_clock_in ?? "") ? cfg.default_clock_in : "08:00");
  if (!/^\d{2}:\d{2}$/.test(clockInTime)) {
    return { ok: false, message: "Jam masuk harus format HH:MM." };
  }
  await db.insert(employees).values({
    name,
    type,
    role,
    salaryMode,
    baseSalary: baseSalary as number,
    positionAllowance: positionAllowance as number,
    tenureAllowance: tenureAllowance as number,
    monthlyPcsTarget: monthlyPcsTarget as number,
    clockInTime,
    radiusMeters: radiusMeters === -1 ? null : radiusMeters,
    allowOutsideArea: formData.get("allowOutsideArea") === "on",
    pinHash: hashPin(pin),
    annualLeaveQuota: annualLeaveQuota as number,
    tanggalMasuk: /^\d{4}-\d{2}-\d{2}$/.test(String(formData.get("tanggalMasuk") ?? ""))
      ? String(formData.get("tanggalMasuk"))
      : null,
  });
  revalidatePath("/admin");
  return { ok: true, message: `Karyawan ${name} ditambahkan. Beri tahu PIN-nya secara langsung — PIN tidak ditampilkan di sini.` };
}

export async function setEmployeePinAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengatur PIN." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const pin = String(formData.get("pin") ?? "");
  if (!id || pin.length < 4) return { ok: false, message: "PIN baru minimal 4 digit." };
  const updated = await db.update(employees).set({ pinHash: hashPin(pin) }).where(eq(employees.id, id)).returning({ id: employees.id });
  if (updated.length === 0) return { ok: false, message: "Karyawan tidak ditemukan. Muat ulang halaman." };
  revalidatePath("/admin");
  return { ok: true, message: "PIN karyawan diperbarui." };
}

export async function toggleEmployeeAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah status karyawan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const active = formData.get("active") === "true";
  if (id === user.id && !active) return { ok: false, message: "Anda tidak bisa menonaktifkan akun sendiri." };
  const updated = await db.update(employees).set({ active }).where(eq(employees.id, id)).returning({ id: employees.id });
  if (updated.length === 0) return { ok: false, message: "Karyawan tidak ditemukan. Muat ulang halaman." };
  revalidatePath("/admin");
  return { ok: true, message: active ? "Karyawan diaktifkan." : "Karyawan dinonaktifkan." };
}

/* ---------- Admin: Tarif borongan ---------- */

export async function saveTariffAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah tarif." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "") || null;
  const code = String(formData.get("code") ?? "").trim();
  const name = String(formData.get("name") ?? "").trim();
  const fee = toInt(formData.get("fee"), 0);
  if (!code || !name || fee < 0) return { ok: false, message: "Lengkapi kode, nama, dan tarif (Rp)." };
  const values = {
    code,
    name,
    group: String(formData.get("group") ?? "produksi"),
    fee,
    unit: String(formData.get("unit") ?? "pcs") || "pcs",
    active: true,
  };
  if (!["produksi", "nonproduksi"].includes(values.group)) {
    return { ok: false, message: "Kelompok tarif tidak dikenal." };
  }
  // Form "Tambah / ubah tarif" tidak mengirim id: kode yang sudah ada berarti
  // MENGUBAH tarif itu. Dulu insert onConflictDoNothing membuang isian baru
  // diam-diam tetapi tetap menjawab "tersimpan" (sukses palsu).
  const byCode = (await db.select().from(workTariffs).where(eq(workTariffs.code, code)).limit(1))[0];
  const byId = id ? (await db.select().from(workTariffs).where(eq(workTariffs.id, id)).limit(1))[0] : undefined;
  if (id && !byId) return { ok: false, message: "Tarif tidak ditemukan. Muat ulang halaman." };
  if (byCode && byId && byCode.id !== byId.id) {
    return { ok: false, message: `Kode ${code} sudah dipakai tarif "${byCode.name}". Pakai kode lain.` };
  }
  const existing = byId ?? byCode;
  if (existing) {
    const updated = await db.update(workTariffs).set(values).where(eq(workTariffs.id, existing.id)).returning({ id: workTariffs.id });
    if (updated.length === 0) return { ok: false, message: "Tarif tidak ditemukan. Muat ulang halaman." };
    await logAudit(user, {
      action: "ubah_tarif",
      entity: "work_tariffs",
      entityId: existing.id,
      reason: "Ubah master tarif (laporan lama tetap memakai snapshot tarifnya)",
      beforeText: `${existing.name} ${formatRupiah(existing.fee)}/${existing.unit}`,
      afterText: `${name} ${formatRupiah(fee)}/${values.unit}`,
    });
    revalidatePath("/admin/tarif");
    revalidatePath("/kerja");
    return { ok: true, message: `Tarif ${name} diubah (Rp${fee.toLocaleString("id-ID")}/${values.unit}). Laporan lama tetap memakai snapshot tarifnya.` };
  }
  const inserted = await db.insert(workTariffs).values(values).returning({ id: workTariffs.id });
  await logAudit(user, {
    action: "tambah_tarif",
    entity: "work_tariffs",
    entityId: inserted[0].id,
    reason: "Tarif baru",
    beforeText: "—",
    afterText: `${name} ${formatRupiah(fee)}/${values.unit}`,
  });
  revalidatePath("/admin/tarif");
  revalidatePath("/kerja");
  return { ok: true, message: `Tarif ${name} ditambahkan (Rp${fee.toLocaleString("id-ID")}/${values.unit}).` };
}

export async function toggleTariffAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah tarif." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const active = formData.get("active") === "true";
  const updated = await db.update(workTariffs).set({ active }).where(eq(workTariffs.id, id)).returning({ id: workTariffs.id });
  if (updated.length === 0) return { ok: false, message: "Tarif tidak ditemukan. Muat ulang halaman." };
  revalidatePath("/admin/tarif");
  return { ok: true, message: active ? "Tarif diaktifkan." : "Tarif dinonaktifkan." };
}

/* ---------- Admin: Hari libur & Pengaturan ---------- */

export async function addHolidayAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengatur hari libur." };
  if (!db) return noDb();
  const date = String(formData.get("date") ?? "");
  const description = String(formData.get("description") ?? "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { ok: false, message: "Isi tanggal libur." };
  // Tanggal yang sudah ada berarti mengubah keterangannya. Dulu
  // onConflictDoNothing membuang keterangan baru tetapi tetap menjawab
  // "ditambahkan" (sukses palsu).
  const existing = (await db.select().from(holidays).where(eq(holidays.date, date)).limit(1))[0];
  await db
    .insert(holidays)
    .values({ date, description })
    .onConflictDoUpdate({ target: holidays.date, set: { description } });
  revalidatePath("/admin/libur");
  return {
    ok: true,
    message: existing ? `Keterangan hari libur ${date} diubah.` : `Hari libur ${date} ditambahkan.`,
  };
}

export async function deleteHolidayAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengatur hari libur." };
  if (!db) return noDb();
  const deleted = await db.delete(holidays).where(eq(holidays.id, String(formData.get("id") ?? ""))).returning({ id: holidays.id });
  if (deleted.length === 0) return { ok: false, message: "Hari libur tidak ditemukan. Muat ulang halaman." };
  revalidatePath("/admin/libur");
  return { ok: true, message: "Hari libur dihapus." };
}

export async function saveSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah pengaturan." };
  if (!db) return noDb();
  const keys = ["company_name", "office_lat", "office_lng", "default_radius_m", "default_clock_in"];
  // Validasi dulu, simpan belakangan: koordinat/radius sampah yang tersimpan
  // membuat pemeriksaan GPS mati (atau menolak semua absen) diam-diam padahal
  // pesannya "Pengaturan tersimpan".
  const raw = Object.fromEntries(keys.map((k) => [k, String(formData.get(k) ?? "").trim()]));
  if (!raw.company_name) return { ok: false, message: "Nama perusahaan tidak boleh kosong." };
  if (!/^\d{2}:\d{2}$/.test(raw.default_clock_in)) {
    return { ok: false, message: "Jam masuk default harus format HH:MM." };
  }
  const lat = raw.office_lat === "" ? null : Number(raw.office_lat);
  const lng = raw.office_lng === "" ? null : Number(raw.office_lng);
  if ((lat === null) !== (lng === null)) {
    return { ok: false, message: "Latitude dan longitude kantor harus diisi dua-duanya, atau dikosongkan dua-duanya." };
  }
  if (lat !== null && (!Number.isFinite(lat) || lat < -90 || lat > 90)) {
    return { ok: false, message: "Latitude kantor harus angka antara -90 dan 90 (contoh: -7.254422)." };
  }
  if (lng !== null && (!Number.isFinite(lng) || lng < -180 || lng > 180)) {
    return { ok: false, message: "Longitude kantor harus angka antara -180 dan 180 (contoh: 112.761917)." };
  }
  const radius = Number(raw.default_radius_m);
  if (raw.default_radius_m === "" || !Number.isFinite(radius) || radius < 0) {
    return { ok: false, message: "Radius default harus angka 0 atau lebih (meter)." };
  }
  const before = await getSettingsMap();
  const changed: string[] = [];
  for (const key of keys) {
    const value = String(formData.get(key) ?? "").trim();
    if ((before[key] ?? "") !== value) changed.push(`${key}: ${before[key] ?? "—"} → ${value || "—"}`);
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  }
  if (changed.length > 0) {
    await logAudit(user, {
      action: "ubah_pengaturan",
      entity: "settings",
      reason: "Ubah pengaturan aplikasi",
      beforeText: changed.map((c) => c.split(" → ")[0]).join("; "),
      afterText: changed.join("; "),
    });
  }
  revalidatePath("/admin/pengaturan");
  revalidatePath("/absen");
  return { ok: true, message: "Pengaturan tersimpan." };
}
