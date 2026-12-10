"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import {
  absensiSessions,
  attendanceLogs,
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
  LEAVE_TYPE_LABEL,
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
    .where(and(eq(attendanceLogs.employeeId, user.id), eq(attendanceLogs.date, date)));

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

/** Pencatatan manual oleh HRD bila ada yang lupa absen / koreksi — wajib alasan + nama pencatat. */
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
  const [hh, mm] = time.split(":").map(Number);
  const clockTime = new Date(`${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`);
  await db.insert(attendanceLogs).values({
    employeeId,
    date,
    kind,
    clockTime,
    gpsStatus: "tanpa_gps",
    dayStatus,
    note: reason,
    recordedBy: user.name,
    isManual: true,
  });
  revalidatePath("/hrd");
  revalidatePath("/rekap");
  return { ok: true, message: `Catatan manual tersimpan (dicatat oleh ${user.name}).` };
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
  await db
    .update(leaveRequests)
    .set({ status: decision, decidedBy: user.name, decidedAt: new Date() })
    .where(eq(leaveRequests.id, id));
  revalidatePath("/izin");
  revalidatePath("/hrd");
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
    .where(and(eq(attendanceLogs.employeeId, employeeId), eq(attendanceLogs.date, date)));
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
  // Bila hari itu sempat ditandai Tanpa Kabar, penanda itu diganti izin ini
  // (izin yang ditentukan HRD/Admin adalah keputusan akhirnya).
  await db
    .delete(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employeeId),
        eq(attendanceLogs.date, date),
        eq(attendanceLogs.kind, "masuk"),
        eq(attendanceLogs.dayStatus, "tanpa_kabar"),
      ),
    );
  const label = LEAVE_TYPE_LABEL[type] ?? type;
  await db.insert(leaveRequests).values({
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
  });
  revalidatePath("/hrd");
  revalidatePath("/izin");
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
    .where(and(eq(attendanceLogs.employeeId, employeeId), eq(attendanceLogs.date, date)));
  if (logs.some((l) => l.kind === "masuk")) {
    return { ok: false, message: `${emp.name} sudah tercatat pada ${date}.` };
  }
  const [hh, mm] = (emp.clockInTime || "08:00").split(":").map(Number);
  const clockTime = new Date(
    `${date}T${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}:00+07:00`,
  );
  await db.insert(attendanceLogs).values({
    employeeId,
    date,
    kind: "masuk",
    clockTime,
    gpsStatus: "tanpa_gps",
    dayStatus: "tanpa_kabar",
    note: reason,
    recordedBy: user.name,
    isManual: true,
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
  await db.insert(workReports).values({
    employeeId: user.id,
    date: todayWib(),
    tariffId,
    kind: tariff.group,
    qty,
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
  await db
    .update(workReports)
    .set({ status: decision, decidedBy: user.name, decidedAt: new Date() })
    .where(eq(workReports.id, id));
  revalidatePath("/kerja");
  revalidatePath("/hrd");
  return { ok: true, message: `Laporan kerja ${decision}.` };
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
    await db.update(workTariffs).set(values).where(eq(workTariffs.id, id));
  } else {
    await db.insert(workTariffs).values(values).onConflictDoNothing();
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
  for (const key of keys) {
    const value = String(formData.get(key) ?? "").trim();
    await db
      .insert(settings)
      .values({ key, value })
      .onConflictDoUpdate({ target: settings.key, set: { value, updatedAt: new Date() } });
  }
  revalidatePath("/admin/pengaturan");
  revalidatePath("/absen");
  return { ok: true, message: "Pengaturan tersimpan." };
}
