import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { attendanceLogs, leaveRequests, mediaUploads, type employees } from "@/db/schema";
import { checkGps } from "@/lib/geo";
import { getSettingsMap, nextStageFromLogs, settingNum, timeWib, todayWib } from "@/lib/data";

export type Employee = typeof employees.$inferSelect;

export const CLOCK_KINDS = ["masuk", "istirahat", "pulang", "lembur", "ganti_jam_masuk", "ganti_jam_pulang"] as const;
export type ClockKind = (typeof CLOCK_KINDS)[number];

export type PunchResult = {
  ok: boolean;
  message: string;
  /** id baris attendance_logs yang baru tersimpan (bila berhasil). */
  logId?: string;
  kind?: string;
  dayStatus?: string;
  gpsStatus?: string;
  distanceMeters?: number | null;
};

/**
 * Satu ketukan tombol pintar untuk seorang karyawan — dipakai absen HP
 * sendiri (clockAction) DAN absen pinjam HP (borrowedClockAction) supaya
 * aturannya persis sama: jenis ketukan DITENTUKAN SERVER dari log hari ini
 * (masuk → istirahat keluar → istirahat masuk → pulang → selesai), kiriman
 * yang tidak sesuai urutan ditolak, jeda 1 menit antar ketukan, foto selfie
 * wajib, GPS diperiksa server terhadap radius karyawan ini, jam server.
 *
 * Bila `via` diisi, ketukan ini absen pinjam HP: karyawan absen lewat HP
 * pemilik sesi `via` memakai nama + PIN-nya sendiri (PIN diverifikasi
 * pemanggil sebelum fungsi ini). Catatan ditandai via HP siapa dan status
 * cek HRD "menunggu" — selama menunggu tetap dihitung untuk tahap
 * berikutnya dan tidak muncul di Daftar Tidak Hadir, tandanya kelihatan.
 */
export async function punchAttendance(
  employee: Employee,
  input: {
    kind: string;
    photo: string;
    lat: number | null;
    lng: number | null;
    note?: string | null;
    via?: { ownerId: string; ownerName: string } | null;
  },
): Promise<PunchResult> {
  if (!db) {
    return { ok: false, message: "Database belum terhubung. Minta koordinator mengisi DATABASE_URL, lalu coba lagi." };
  }
  const { kind, photo, lat, lng } = input;
  const note = input.note ?? null;
  const via = input.via ?? null;
  if (!(CLOCK_KINDS as readonly string[]).includes(kind)) {
    return { ok: false, message: "Jenis absen tidak dikenal." };
  }
  const date = todayWib();

  const todayLogs = await db
    .select()
    .from(attendanceLogs)
    .where(
      and(
        eq(attendanceLogs.employeeId, employee.id),
        eq(attendanceLogs.date, date),
        eq(attendanceLogs.isVoid, false),
      ),
    );

  // Cooldown 1 menit sejak ketukan terakhir karyawan ini (jenis apa pun,
  // termasuk ketukan pinjam HP sebelumnya).
  const lastClock = todayLogs.reduce<Date | null>(
    (acc, l) => (!acc || l.clockTime > acc ? l.clockTime : acc),
    null,
  );
  if (lastClock && Date.now() - lastClock.getTime() < 60_000) {
    return { ok: false, message: "Absensi baru saja tercatat, coba lagi sebentar lagi." };
  }

  // Tahap berikutnya ditentukan server dari catatan karyawan ini — tolak
  // bila tidak sesuai urutan.
  const stage = nextStageFromLogs(todayLogs);
  let leaveRequestId: string | null = null;
  if (kind === "lembur") {
    const hasPulang = todayLogs.some((l) => l.kind === "pulang");
    const hasLembur = todayLogs.some((l) => l.kind === "lembur");
    if (!hasPulang) return { ok: false, message: "Lembur hanya bisa dicatat sesudah absen pulang." };
    if (hasLembur) return { ok: false, message: "Lembur hari ini sudah tercatat (satu kali per hari)." };
    // Aturan lama: tombol lembur hanya untuk Izin Lembur yang sudah ACC hari ini.
    const lemburRows = await db
      .select()
      .from(leaveRequests)
      .where(
        and(
          eq(leaveRequests.employeeId, employee.id),
          eq(leaveRequests.category, "lembur"),
          eq(leaveRequests.status, "disetujui"),
          eq(leaveRequests.isVoid, false),
        ),
      );
    const izinLembur = lemburRows.find((r) => r.startDate <= date && r.endDate >= date);
    if (!izinLembur) {
      return { ok: false, message: "Belum ada Izin Lembur yang disetujui HRD untuk hari ini. Ajukan dulu di tab Perizinan." };
    }
    leaveRequestId = izinLembur.id;
  } else if (kind === "ganti_jam_masuk" || kind === "ganti_jam_pulang") {
    // Sesi cicilan ganti jam diatur pemanggil (lib/leave + actions);
    // tahap harian biasa tidak diubah ketukan ini.
  } else if (stage.type === "selesai") {
    return {
      ok: false,
      message: via
        ? `Absensi ${employee.name} hari ini selesai. Sudah absen pulang.`
        : "Absensi hari ini selesai. Anda sudah absen pulang.",
    };
  } else if (kind !== stage.type) {
    return { ok: false, message: "Tahapan absen tidak sesuai urutan. Muat ulang halaman lalu coba lagi." };
  }

  // Foto selfie WAJIB untuk tiap ketukan tombol pintar (masuk/istirahat/pulang).
  if ((kind === "masuk" || kind === "istirahat" || kind === "pulang" || kind.startsWith("ganti_jam")) && !photo) {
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

  // GPS diperiksa DI SERVER terhadap lokasi kantor di settings, memakai
  // radius + izin luar area milik karyawan yang absen (peminjam), bukan
  // pemilik HP.
  const cfg = await getSettingsMap();
  const officeLat = cfg.office_lat ? Number(cfg.office_lat) : null;
  const officeLng = cfg.office_lng ? Number(cfg.office_lng) : null;
  const radius = employee.radiusMeters ?? settingNum(cfg, "default_radius_m", 150);
  const verdict = checkGps(
    Number.isFinite(lat) ? lat : null,
    Number.isFinite(lng) ? lng : null,
    Number.isFinite(officeLat) ? officeLat : null,
    Number.isFinite(officeLng) ? officeLng : null,
    radius,
    employee.allowOutsideArea,
  );
  if (!verdict.ok) return { ok: false, message: verdict.reason };

  // Status hari: terlambat bila absen masuk melewati jam masuk karyawan.
  let dayStatus = "hadir";
  if (kind === "masuk") {
    const now = timeWib();
    if (now > employee.clockInTime) dayStatus = "terlambat";
  } else {
    // Status hari mengikuti ketukan masuk — utamakan masuk sungguhan, bukan catatan Tanpa Kabar.
    const masuk =
      todayLogs.find((l) => l.kind === "masuk" && l.dayStatus !== "tanpa_kabar") ??
      todayLogs.find((l) => l.kind === "masuk");
    if (masuk) dayStatus = masuk.dayStatus;
  }

  const insertedLog = await db
    .insert(attendanceLogs)
    .values({
      employeeId: employee.id,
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
      viaEmployeeId: via?.ownerId ?? null,
      viaName: via?.ownerName ?? null,
      borrowStatus: via ? "menunggu" : null,
      leaveRequestId,
    })
    .returning({ id: attendanceLogs.id });

  const label =
    kind === "istirahat"
      ? stage.type === "istirahat" && stage.sub === "B-IN"
        ? "Istirahat masuk"
        : "Istirahat keluar"
      : ({ masuk: "Absen masuk", pulang: "Absen pulang", lembur: "Lembur", ganti_jam_masuk: "Mulai Ganti Jam", ganti_jam_pulang: "Selesai Ganti Jam" }[kind] ?? kind);
  const message =
    (via ? `${label} ${employee.name} via HP ${via.ownerName} tercatat pukul ${timeWib()} WIB` : `${label} tercatat pukul ${timeWib()} WIB`) +
    (dayStatus === "terlambat" ? " — status: Terlambat." : " — status: Hadir.") +
    (verdict.status === "diizinkan_luar_area" ? " (Di luar area — diizinkan.)" : "") +
    (verdict.status === "tanpa_gps" ? " (Lokasi kantor belum diatur / GPS tidak terbaca.)" : "") +
    (via ? " Ditandai untuk dicek HRD secara manual." : "");
  return {
    ok: true,
    message,
    logId: insertedLog[0]?.id,
    kind,
    dayStatus,
    gpsStatus: verdict.status,
    distanceMeters: verdict.distanceMeters,
  };
}
