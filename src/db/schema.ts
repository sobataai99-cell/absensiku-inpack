import {
  boolean,
  integer,
  numeric,
  pgTable,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * Skema AbsensiKu (dibangun dari nol).
 * Database Neon dipakai BERSAMA SuperTimKu — nama tabel di bawah ini dipilih
 * supaya tidak bertabrakan dengan tabel SuperTimKu (campaigns, applicants,
 * screening_steps, activity_log, users, sessions). Khusus tabel sesi, namanya
 * `absensi_sessions`, BUKAN `sessions`.
 */

export const employees = pgTable("employees", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull(),
  /** kantor | manufaktur */
  type: text("type").notNull().default("manufaktur"),
  /** karyawan | hrd | admin */
  role: text("role").notNull().default("karyawan"),
  /** bulanan | harian | borongan — mode gaji pokok karyawan */
  salaryMode: text("salary_mode").notNull().default("bulanan"),
  baseSalary: integer("base_salary").notNull().default(0),
  positionAllowance: integer("position_allowance").notNull().default(0),
  tenureAllowance: integer("tenure_allowance").notNull().default(0),
  monthlyPcsTarget: integer("monthly_pcs_target").notNull().default(0),
  /** jam masuk yang diharapkan, format "08:00" */
  clockInTime: text("clock_in_time").notNull().default("08:00"),
  /** radius absensi khusus karyawan ini (meter); null = pakai radius default aplikasi */
  radiusMeters: integer("radius_meters"),
  /** true = karyawan ini diizinkan absen di luar area kantor */
  allowOutsideArea: boolean("allow_outside_area").notNull().default(false),
  /** hash PIN (scrypt + salt acak). TIDAK PERNAH menyimpan PIN teks biasa. */
  pinHash: text("pin_hash").notNull(),
  active: boolean("active").notNull().default(true),
  annualLeaveQuota: integer("annual_leave_quota").notNull().default(12),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const absensiSessions = pgTable("absensi_sessions", {
  id: uuid("id").primaryKey().defaultRandom(),
  token: text("token").notNull().unique(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  expiresAt: timestamp("expires_at").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const mediaUploads = pgTable("media_uploads", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** selfie | bukti_izin */
  kind: text("kind").notNull().default("selfie"),
  mime: text("mime").notNull().default("image/jpeg"),
  /** isi file sebagai base64 (tanpa prefix data:) agar tetap tersimpan di Neon/Vercel serverless */
  dataBase64: text("data_base64").notNull(),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const attendanceLogs = pgTable("attendance_logs", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  /** tanggal absen, format YYYY-MM-DD (zona Asia/Jakarta) */
  date: text("date").notNull(),
  /** masuk | istirahat | pulang | lembur */
  kind: text("kind").notNull(),
  clockTime: timestamp("clock_time").notNull().defaultNow(),
  latitude: numeric("latitude", { precision: 10, scale: 7 }),
  longitude: numeric("longitude", { precision: 10, scale: 7 }),
  distanceMeters: integer("distance_meters"),
  /** dalam_radius | diluar_radius | diizinkan_luar_area | tanpa_gps */
  gpsStatus: text("gps_status").notNull().default("tanpa_gps"),
  photoId: uuid("photo_id").references(() => mediaUploads.id),
  /** hadir | terlambat | izin | sakit | cuti | tanpa_kabar */
  dayStatus: text("day_status").notNull().default("hadir"),
  note: text("note"),
  /** nama yang mencatat, bila ini pencatatan manual oleh HRD */
  recordedBy: text("recorded_by"),
  isManual: boolean("is_manual").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const leaveRequests = pgTable("leave_requests", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  /** izin | sakit | cuti */
  type: text("type").notNull(),
  startDate: text("start_date").notNull(),
  endDate: text("end_date").notNull(),
  days: integer("days").notNull().default(1),
  reason: text("reason").notNull().default(""),
  proofId: uuid("proof_id").references(() => mediaUploads.id),
  /** menunggu | disetujui | ditolak */
  status: text("status").notNull().default("menunggu"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  note: text("note"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const workTariffs = pgTable("work_tariffs", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  /** produksi | nonproduksi */
  group: text("group").notNull().default("produksi"),
  /** SATU tarif per pekerjaan (bukan fee_1/2/3) */
  fee: integer("fee").notNull().default(0),
  unit: text("unit").notNull().default("pcs"),
  active: boolean("active").notNull().default(true),
});

export const workReports = pgTable("work_reports", {
  id: uuid("id").primaryKey().defaultRandom(),
  employeeId: uuid("employee_id")
    .notNull()
    .references(() => employees.id),
  date: text("date").notNull(),
  tariffId: uuid("tariff_id").references(() => workTariffs.id),
  /** produksi | nonproduksi */
  kind: text("kind").notNull().default("produksi"),
  qty: integer("qty").notNull().default(0),
  note: text("note"),
  /** menunggu | disetujui | ditolak */
  status: text("status").notNull().default("menunggu"),
  decidedBy: text("decided_by"),
  decidedAt: timestamp("decided_at"),
  createdAt: timestamp("created_at").notNull().defaultNow(),
});

export const holidays = pgTable("holidays", {
  id: uuid("id").primaryKey().defaultRandom(),
  /** format YYYY-MM-DD */
  date: text("date").notNull().unique(),
  description: text("description").notNull().default(""),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});
