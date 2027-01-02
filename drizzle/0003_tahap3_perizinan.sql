-- Tahap 3 Perizinan AbsensiKu (2 Jan 2027): master 11 jenis izin aturan lama,
-- kewajiban ganti hari/ganti jam, izin lembur, prorata cuti, saldo awal.
-- Semua kolom baru boleh kosong / ber-default, tabel baru terpisah — aman
-- diterapkan SEBELUM deploy kode baru (kode lama mengabaikannya).
-- Tabel SuperTimKu tidak disentuh.
ALTER TABLE "employees" ADD COLUMN IF NOT EXISTS "tanggal_masuk" text;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "leave_request_id" uuid;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_types" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "code" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "category" text NOT NULL DEFAULT 'izin',
  "requires_replacement_date" boolean NOT NULL DEFAULT false,
  "requires_duration_minutes" boolean NOT NULL DEFAULT false,
  "requires_proof" boolean NOT NULL DEFAULT false,
  "max_submit_day_offset" integer NOT NULL DEFAULT 0,
  "max_submit_time" text NOT NULL DEFAULT '23:59',
  "quota_monthly" integer,
  "quota_yearly" integer,
  "quota_unit" text NOT NULL DEFAULT 'hari',
  "quota_freq_monthly" integer,
  "missing_punch_effect" text NOT NULL DEFAULT 'exempt_all',
  "sort_order" integer NOT NULL DEFAULT 0,
  "active" boolean NOT NULL DEFAULT true,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "leave_type_id" uuid REFERENCES "leave_types"("id");
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "type_name" text;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "category" text NOT NULL DEFAULT 'izin';
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "target_minutes" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "realized_minutes" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "start_time" text;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "end_time" text;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "proof_status" text NOT NULL DEFAULT 'tidak_wajib';
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "proof_uploaded_at" timestamp;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "is_late_submission" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "late_points" integer NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "obligation_status" text NOT NULL DEFAULT 'none';
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "is_void" boolean NOT NULL DEFAULT false;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "voided_by" text;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "voided_at" timestamp;
--> statement-breakpoint
ALTER TABLE "leave_requests" ADD COLUMN IF NOT EXISTS "void_reason" text;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "ganti_jam_sessions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "leave_request_id" uuid NOT NULL REFERENCES "leave_requests"("id"),
  "employee_id" uuid NOT NULL REFERENCES "employees"("id"),
  "date" text NOT NULL,
  "in_time" timestamp NOT NULL,
  "out_time" timestamp,
  "realized_minutes" integer NOT NULL DEFAULT 0,
  "in_log_id" uuid,
  "out_log_id" uuid,
  "status" text NOT NULL DEFAULT 'open',
  "allocations" text,
  "created_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "leave_opening_balances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  "employee_id" uuid NOT NULL REFERENCES "employees"("id"),
  "year" integer NOT NULL,
  "cuti_used_days" integer NOT NULL DEFAULT 0,
  "hutang_jam_menit" integer NOT NULL DEFAULT 0,
  "hutang_hari" integer NOT NULL DEFAULT 0,
  "note" text,
  "recorded_by" text,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "leave_opening_balances_emp_year_idx"
  ON "leave_opening_balances" ("employee_id", "year");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_requests_emp_status_idx"
  ON "leave_requests" ("employee_id", "status");
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "leave_requests_obligation_idx"
  ON "leave_requests" ("employee_id", "obligation_status")
  WHERE "obligation_status" IN ('aktif', 'kurang');
--> statement-breakpoint
-- Seed 11 jenis izin persis aturan aplikasi lama (spreadsheet SETTING).
-- ON CONFLICT DO NOTHING: menjalankan ulang tidak menimpa ubahan Admin.
INSERT INTO "leave_types" ("code","name","category","requires_replacement_date","requires_duration_minutes","requires_proof","max_submit_day_offset","max_submit_time","quota_monthly","quota_yearly","quota_unit","quota_freq_monthly","missing_punch_effect","sort_order") VALUES
  ('IZIN_KURANG_JAM','Izin Kurang Jam','izin',false,true,false,0,'10:00',180,NULL,'menit',NULL,'tolerate_1',1),
  ('CUTI','Cuti','izin',false,false,false,-1,'21:00',3,12,'hari',NULL,'exempt_all',2),
  ('SAKIT_SURAT','Sakit dengan Surat','izin',false,false,true,0,'11:00',3,NULL,'hari',2,'exempt_all',3),
  ('NIKAH','Nikah','izin',false,false,false,-1,'21:00',5,NULL,'hari',NULL,'exempt_all',4),
  ('KESUSAHAN_INTI','Kesusahan Keluarga Inti','izin',false,false,false,0,'23:59',4,NULL,'hari',NULL,'exempt_all',5),
  ('ACARA_INTI','Acara Keluarga Inti','izin',false,false,false,-1,'21:00',2,NULL,'hari',NULL,'exempt_all',6),
  ('ACARA_NON_INTI','Acara Keluarga Non Inti','izin',false,false,false,-1,'21:00',1,NULL,'hari',NULL,'exempt_all',7),
  ('OPNAME','Opname','izin',false,false,true,0,'23:59',NULL,NULL,'hari',NULL,'exempt_all',8),
  ('GANTI_HARI','Ganti Hari','ganti_hari',true,false,false,0,'07:00',NULL,NULL,'hari',NULL,'exempt_all',9),
  ('IZIN_GANTI_JAM','Izin Ganti Jam','ganti_jam',false,true,false,0,'10:00',480,NULL,'menit',NULL,'tolerate_1',10),
  ('IZIN_LEMBUR','Izin Lembur','lembur',false,false,false,1,'08:00',NULL,NULL,'hari',NULL,'none',11)
ON CONFLICT ("code") DO NOTHING;
--> statement-breakpoint
-- Poin telat aju perizinan (aturan lama POINT_TELAT_PERIZINAN = 1), bisa
-- diubah Admin di Pengaturan Perizinan. Nilai tercatat snapshot di izinnya.
INSERT INTO "settings" ("key","value") VALUES ('point_telat_perizinan','1')
ON CONFLICT ("key") DO NOTHING;
