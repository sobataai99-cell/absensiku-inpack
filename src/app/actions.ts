"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, asc, eq, gte, lte, ne } from "drizzle-orm";
import { db } from "@/db";
import {
  absensiSessions,
  attendanceLogs,
  auditLogs,
  employees,
  holidays,
  leaveRequests,
  mediaUploads,
  settings,
  workReports,
  workTariffs,
} from "@/db/schema";
import { hashPin, randomToken, verifyPin } from "@/lib/auth";
import { checkGps } from "@/lib/geo";
import { getCurrentUser, isAdmin, isHrd, SESSION_COOKIE, SESSION_DAYS } from "@/lib/session";
import {
  DAY_STATUS_LABEL,
  LEAVE_TYPE_LABEL,
  formatRupiah,
  getEmployeeById,
  getLeaveBalance,
  getSettingsMap,
  isHoliday,
  nextStageFromLogs,
  settingNum,
  timeWib,
  todayWib,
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

type Actor = { id: string; name: string; role: string };

async function logAudit(
  actor: Actor,
  e: {
    action: string;
    entity: string;
    entityId?: string | null;
    employeeId?: string | null;
    date?: string | null;
    reason: string;
    beforeText: string;
    afterText: string;
  },
): Promise<void> {
  if (!db) return;
  await db.insert(auditLogs).values({
    actorId: actor.id,
    actorName: actor.name,
    actorRole: actor.role,
    action: e.action,
    entity: e.entity,
    entityId: e.entityId ?? null,
    employeeId: e.employeeId ?? null,
    date: e.date ?? null,
    reason: e.reason,
    beforeText: e.beforeText,
    afterText: e.afterText,
  });
}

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

const CLOCK_KINDS = ["masuk", "istirahat", "pulang", "lembur"] as const;

/**
 * Satu tombol pintar: jenis ketukan DITENTUKAN SERVER dari log hari ini
 * (masuk → istirahat keluar → istirahat masuk → pulang → selesai).
 * Kiriman klien yang tidak sesuai urutan ditolak; ketukan dobel ditolak;
 * antar ketukan ada jeda (cooldown) 1 menit, seperti aplikasi lama.
 * Lembur hanya sesudah pulang (belum dibuka di tombol pintar — Tahap 3).
 */
export async function clockAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const kind = String(formData.get("kind") ?? "");
  if (!(CLOCK_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, message: "Jenis absen tidak dikenal." };
  }
  const latRaw = formData.get("lat");
  const lngRaw = formData.get("lng");
  const lat = latRaw !== null && latRaw !== "" ? Number(latRaw) : null;
  const lng = lngRaw !== null && lngRaw !== "" ? Number(lngRaw) : null;
  const photo = String(formData.get("photo") ?? "");
  const note = String(formData.get("note") ?? "").trim() || null;
  const date = todayWib();

  const todayLogs = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, user.id),
        eq(attendanceLogs.date, date),
        eq(attendanceLogs.isVoid, false),
      ),
    );

  // Cooldown 1 menit sejak ketukan terakhir (jenis apa pun).
  const lastClock = todayLogs.reduce<Date | null>(
    (acc, l) => (!acc || l.clockTime > acc ? l.clockTime : acc),
    null,
  );
  if (lastClock && Date.now() - lastClock.getTime() < 60_000) {
    return { ok: false, message: "Absensi baru saja tercatat, coba lagi sebentar lagi." };
  }

  // Tahap berikutnya ditentukan server — tolak bila tidak sesuai urutan.
  const stage = nextStageFromLogs(todayLogs);
  if (kind === "lembur") {
    const hasPulang = todayLogs.some((l) => l.kind === "pulang");
    const hasLembur = todayLogs.some((l) => l.kind === "lembur");
    if (!hasPulang) return { ok: false, message: "Lembur hanya bisa dicatat sesudah absen pulang." };
    if (hasLembur) return { ok: false, message: "Lembur hari ini sudah tercatat." };
  } else if (stage.type === "selesai") {
    return { ok: false, message: "Absensi hari ini selesai. Anda sudah absen pulang." };
  } else if (kind !== stage.type) {
    return { ok: false, message: "Tahapan absen tidak sesuai urutan. Muat ulang halaman lalu coba lagi." };
  }

  // Foto selfie WAJIB untuk tiap ketukan tombol pintar (masuk/istirahat/pulang).
  if ((kind === "masuk" || kind === "istirahat" || kind === "pulang") && !photo) {
    return { ok: false, message: "Foto selfie wajib sebelum absen. Pastikan kamera aktif lalu tekan tombol absen." };
  }
  let photoId: string | null = null;
  if (photo) {
    const m = photo.match(/^data:(image\/[a-z]+);base64,(.+)$/);
    if (!m || m[2].length > 700000) {
      return { ok: false, message: "Foto tidak valid atau terlalu besar (maks ~500 KB). Coba lagi." };
    }
    const inserted = await db
      .insert(mediaUploads)
      .values({ kind: "selfie", mime: m[1], dataBase64: m[2] })
      .returning({ id: mediaUploads.id });
    photoId = inserted[0]?.id ?? null;
  }

  // GPS diperiksa DI SERVER terhadap lokasi kantor di settings.
  const cfg = await getSettingsMap();
  const officeLat = cfg.office_lat ? Number(cfg.office_lat) : null;
  const officeLng = cfg.office_lng ? Number(cfg.office_lng) : null;
  const radius = user.radiusMeters ?? settingNum(cfg, "default_radius_m", 150);
  const verdict = checkGps(
    Number.isFinite(lat) ? lat : null,
    Number.isFinite(lng) ? lng : null,
    Number.isFinite(officeLat) ? officeLat : null,
    Number.isFinite(officeLng) ? officeLng : null,
    radius,
    user.allowOutsideArea,
  );
  if (!verdict.ok) return { ok: false, message: verdict.reason };

  // Status hari: terlambat bila absen masuk melewati jam masuk karyawan.
  let dayStatus = "hadir";
  if (kind === "masuk") {
    const now = timeWib();
    if (now > user.clockInTime) dayStatus = "terlambat";
  } else {
    // Status hari mengikuti ketukan masuk — utamakan masuk sungguhan, bukan catatan Tanpa Kabar.
    const masuk =
      todayLogs.find((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar") ??
      todayLogs.find((l) => l.kind === "masuk");
    if (masuk) dayStatus = masuk.dayStatus;
  }

  await db.insert(attendanceLogs).values({
    employeeId: user.id,
    date,
    kind,
    clockTime: new Date(),
    latitude: lat != null && Number.isFinite(lat) ? String(lat) : null,
    longitude: lng != null && Number.isFinite(lng) ? String(lng) : null,
    distanceMeters: verdict.distanceMeters,
    gpsStatus: verdict.status,
    photoId,
    dayStatus,
    note,
  });
  revalidatePath("/");
  revalidatePath("/absen");
  revalidatePath("/rekap");
  revalidatePath("/hrd");
  const label =
    kind === "istirahat"
      ? stage.type === "istirahat" && stage.sub === "B-IN"
        ? "Istirahat masuk"
        : "Istirahat keluar"
      : { masuk: "Absen masuk", pulang: "Absen pulang", lembur: "Lembur" }[kind] ?? kind;
  return {
    ok: true,
    message:
      `${label} tercatat pukul ${timeWib()} WIB` +
      (dayStatus === "terlambat" ? " — status: Terlambat." : " — status: Hadir.") +
      (verdict.status === "diizinkan_luar_area" ? " (Di luar area — diizinkan.)" : "") +
      (verdict.status === "tanpa_gps" ? " (Lokasi kantor belum diatur / GPS tidak terbaca.)" : ""),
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

/* ---------- Izin & Cuti ---------- */

export async function leaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return { ok: false, message: "Sesi habis. Silakan masuk lagi." };
  if (!db) return noDb();
  const type = String(formData.get("type") ?? "");
  const startDate = String(formData.get("startDate") ?? "");
  const endDate = String(formData.get("endDate") ?? startDate);
  const reason = String(formData.get("reason") ?? "").trim();
  if (!["izin", "sakit", "cuti"].includes(type) || !startDate || !reason) {
    return { ok: false, message: "Lengkapi jenis, tanggal, dan alasan pengajuan." };
  }
  const days =
    Math.max(
      1,
      Math.round(
        (new Date(endDate).getTime() - new Date(startDate).getTime()) / (1000 * 60 * 60 * 24),
      ) + 1,
    );
  if (type === "cuti") {
    const bal = await getLeaveBalance(user.id, new Date(startDate).getFullYear());
    if (days > bal.remaining) {
      return { ok: false, message: `Sisa cuti Anda ${bal.remaining} hari — pengajuan ${days} hari melebihi kuota.` };
    }
  }
  await db.insert(leaveRequests).values({
    employeeId: user.id,
    type,
    startDate,
    endDate,
    days,
    reason,
  });
  revalidatePath("/izin");
  revalidatePath("/hrd");
  return { ok: true, message: `Pengajuan ${type} ${days} hari terkirim, menunggu persetujuan HRD.` };
}

export async function decideLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh memutuskan." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const decision = String(formData.get("decision") ?? "");
  if (!["disetujui", "ditolak"].includes(decision)) return { ok: false, message: "Keputusan tidak dikenal." };
  const rows = await db.select().from(leaveRequests).where(eq(leaveRequests.id, id)).limit(1);
  const leave = rows[0];
  if (!leave) return { ok: false, message: "Pengajuan tidak ditemukan." };
  if (leave.status !== "menunggu") {
    return { ok: false, message: `Pengajuan ini sudah ${leave.status} (anti dobel keputusan).` };
  }
  const updated = await db
    .update(leaveRequests)
    .set({ status: decision, decidedBy: user.name, decidedAt: new Date() })
    .where(and(eq(leaveRequests.id, id), eq(leaveRequests.status, "menunggu")))
    .returning({ id: leaveRequests.id });
  if (updated.length === 0) return { ok: false, message: "Pengajuan baru saja diputuskan. Muat ulang halaman." };
  const emp = await getEmployeeById(leave.employeeId);
  await logAudit(user, {
    action: decision === "disetujui" ? "setujui_izin" : "tolak_izin",
    entity: "leave_requests",
    entityId: id,
    employeeId: leave.employeeId,
    date: leave.startDate,
    reason: leave.reason,
    beforeText: `${emp?.name ?? ""} ${LEAVE_TYPE_LABEL[leave.type] ?? leave.type} ${leave.startDate} s/d ${leave.endDate} menunggu`,
    afterText: decision,
  });
  if (decision === "disetujui") {
    // Standar Pembalikan: penanda Tanpa Kabar di rentang izin dibalik jadi
    // status izin DI BARIS YANG SAMA berlog — bukan dihapus permanen.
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
          lte(attendanceLogs.date, leave.endDate),
        ),
      );
    for (const tk of tkRows) {
      await db
        .update(attendanceLogs)
        .set({ dayStatus: leave.type, note: leave.reason, recordedBy: user.name, isManual: true })
        .where(and(eq(attendanceLogs.id, tk.id), eq(attendanceLogs.dayStatus, "tanpa_kabar")));
      await logAudit(user, {
        action: "izin_susulan",
        entity: "attendance_logs",
        entityId: tk.id,
        employeeId: leave.employeeId,
        date: tk.date,
        reason: leave.reason,
        beforeText: `${emp?.name ?? ""} ${logText(tk)}`,
        afterText: `${emp?.name ?? ""} ${tk.date} masuk status ${LEAVE_TYPE_LABEL[leave.type] ?? leave.type} (izin disetujui, baris yang sama)`,
      });
    }
  }
  revalidatePath("/izin");
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  return { ok: true, message: `Pengajuan ${decision}.` };
}

/* ---------- Daftar Tidak Hadir (Panel HRD) — HRD dan Admin ---------- */

/**
 * Izin susulan yang ditentukan HRD/Admin untuk karyawan yang tidak masuk:
 * jenis dari daftar jenis izin yang sudah ada, tanggal + alasan wajib,
 * langsung DISETUJUI atas nama HRD/Admin yang menentukan (bukan menunggu).
 * Penanda "susulan" disimpan di kolom note agar jejaknya jelas di riwayat.
 */
export async function susulanLeaveAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isHrd(user)) return { ok: false, message: "Hanya HRD/Admin yang boleh menentukan izin susulan." };
  if (!db) return noDb();
  const employeeId = String(formData.get("employeeId") ?? "");
  const date = String(formData.get("date") ?? "");
  const type = String(formData.get("type") ?? "");
  const reason = String(formData.get("reason") ?? "").trim();
  if (!employeeId || !date || !["izin", "sakit", "cuti"].includes(type) || !reason) {
    return { ok: false, message: "Lengkapi karyawan, tanggal, jenis izin, dan alasan." };
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date > todayWib()) {
    return { ok: false, message: "Tanggal tidak valid atau masih di masa depan." };
  }
  if (isSundayWib(date) || (await isHoliday(date))) {
    return { ok: false, message: "Tanggal itu hari libur — tidak perlu izin susulan." };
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
  if (logs.some((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar")) {
    return { ok: false, message: `${emp.name} sudah absen masuk pada ${date}.` };
  }
  const existing = await db
    .select()
    .from(leaveRequests)
    .where(eq(leaveRequests.employeeId, employeeId));
  if (existing.some((l) => l.status !== "ditolak" && l.startDate <= date && l.endDate >= date)) {
    return { ok: false, message: `${emp.name} sudah punya pengajuan izin untuk ${date}.` };
  }
  if (type === "cuti") {
    const bal = await getLeaveBalance(employeeId, new Date(`${date}T12:00:00+07:00`).getFullYear());
    if (1 > bal.remaining) {
      return { ok: false, message: `Sisa cuti ${emp.name} ${bal.remaining} hari — izin susulan cuti tidak bisa disimpan.` };
    }
  }
  // Standar Pembalikan: bila hari itu sempat ditandai Tanpa Kabar, statusnya
  // dibalik jadi izin DI BARIS YANG SAMA (bukan dihapus permanen), berlog
  // lama → baru, sehingga rekap berubah tepat satu kali tanpa baris dobel.
  const label = LEAVE_TYPE_LABEL[type] ?? type;
  const tkRows = logs.filter((l) => l.kind === "masuk" && l.dayStatus === "tanpa_kabar");
  for (const tk of tkRows) {
    const updated = await db
      .update(attendanceLogs)
      .set({ dayStatus: type, note: reason, recordedBy: user.name, isManual: true })
      .where(
        and(
          eq(attendanceLogs.id, tk.id),
          eq(attendanceLogs.dayStatus, "tanpa_kabar"),
          eq(attendanceLogs.isVoid, false),
        ),
      )
      .returning({ id: attendanceLogs.id });
    if (updated.length > 0) {
      await logAudit(user, {
        action: "izin_susulan",
        entity: "attendance_logs",
        entityId: tk.id,
        employeeId,
        date,
        reason,
        beforeText: `${emp.name} ${logText(tk)}`,
        afterText: `${emp.name} ${date} masuk status ${label} (izin susulan, baris yang sama)`,
      });
    }
  }
  const insertedLeave = await db.insert(leaveRequests).values({
    employeeId,
    type,
    startDate: date,
    endDate: date,
    days: 1,
    reason,
    status: "disetujui",
    decidedBy: user.name,
    decidedAt: new Date(),
    note: `Izin susulan — ditentukan ${user.name} pada ${todayWib()}.`,
  }).returning({ id: leaveRequests.id });
  await logAudit(user, {
    action: "izin_susulan",
    entity: "leave_requests",
    entityId: insertedLeave[0]?.id ?? null,
    employeeId,
    date,
    reason,
    beforeText: tkRows.length > 0 ? `${emp.name} ${date} Tanpa Kabar` : `${emp.name} ${date} tidak hadir`,
    afterText: `${emp.name} ${date} ${label} disetujui (izin susulan)`,
  });
  revalidatePath("/hrd");
  revalidatePath("/izin");
  revalidatePath("/rekap");
  return { ok: true, message: `Izin susulan ${label} untuk ${emp.name} pada ${date} tersimpan (disetujui oleh ${user.name}).` };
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
  const radiusRaw = String(formData.get("radiusMeters") ?? "").trim();
  await db.insert(employees).values({
    name,
    type: String(formData.get("type") ?? "manufaktur"),
    role: String(formData.get("role") ?? "karyawan"),
    salaryMode: String(formData.get("salaryMode") ?? "bulanan"),
    baseSalary: toInt(formData.get("baseSalary"), 0),
    positionAllowance: toInt(formData.get("positionAllowance"), 0),
    tenureAllowance: toInt(formData.get("tenureAllowance"), 0),
    monthlyPcsTarget: toInt(formData.get("monthlyPcsTarget"), 0),
    clockInTime: String(formData.get("clockInTime") ?? "08:00") || "08:00",
    radiusMeters: radiusRaw ? toInt(radiusRaw, 0) || null : null,
    allowOutsideArea: formData.get("allowOutsideArea") === "on",
    pinHash: hashPin(pin),
    annualLeaveQuota: toInt(formData.get("annualLeaveQuota"), 12),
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
  await db.update(employees).set({ pinHash: hashPin(pin) }).where(eq(employees.id, id));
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
  await db.update(employees).set({ active }).where(eq(employees.id, id));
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
  if (id) {
    const oldRows = await db.select().from(workTariffs).where(eq(workTariffs.id, id)).limit(1);
    const oldTariff = oldRows[0];
    await db.update(workTariffs).set(values).where(eq(workTariffs.id, id));
    await logAudit(user, {
      action: "ubah_tarif",
      entity: "work_tariffs",
      entityId: id,
      reason: "Ubah master tarif (laporan lama tetap memakai snapshot tarifnya)",
      beforeText: oldTariff ? `${oldTariff.name} ${formatRupiah(oldTariff.fee)}/${oldTariff.unit}` : "—",
      afterText: `${name} ${formatRupiah(fee)}/${values.unit}`,
    });
  } else {
    const inserted = await db
      .insert(workTariffs)
      .values(values)
      .onConflictDoNothing()
      .returning({ id: workTariffs.id });
    if (inserted[0]) {
      await logAudit(user, {
        action: "tambah_tarif",
        entity: "work_tariffs",
        entityId: inserted[0].id,
        reason: "Tarif baru",
        beforeText: "—",
        afterText: `${name} ${formatRupiah(fee)}/${values.unit}`,
      });
    }
  }
  revalidatePath("/admin/tarif");
  revalidatePath("/kerja");
  return { ok: true, message: `Tarif ${name} tersimpan (Rp${fee.toLocaleString("id-ID")}/${values.unit}).` };
}

export async function toggleTariffAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah tarif." };
  if (!db) return noDb();
  const id = String(formData.get("id") ?? "");
  const active = formData.get("active") === "true";
  await db.update(workTariffs).set({ active }).where(eq(workTariffs.id, id));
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
  if (!date) return { ok: false, message: "Isi tanggal libur." };
  await db.insert(holidays).values({ date, description }).onConflictDoNothing();
  revalidatePath("/admin/libur");
  return { ok: true, message: `Hari libur ${date} ditambahkan.` };
}

export async function deleteHolidayAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengatur hari libur." };
  if (!db) return noDb();
  await db.delete(holidays).where(eq(holidays.id, String(formData.get("id") ?? "")));
  revalidatePath("/admin/libur");
  return { ok: true, message: "Hari libur dihapus." };
}

export async function saveSettingsAction(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user || !isAdmin(user)) return { ok: false, message: "Hanya Admin yang boleh mengubah pengaturan." };
  if (!db) return noDb();
  const keys = ["company_name", "office_lat", "office_lng", "default_radius_m", "default_clock_in"];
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
