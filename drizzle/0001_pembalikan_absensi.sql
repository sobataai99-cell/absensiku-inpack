-- Standar Pembalikan Transaksi untuk AbsensiKu (29 Des 2026):
-- koreksi mengganti catatan lama berlog, batal = tandai (bukan hapus),
-- snapshot tarif borongan, tabel audit log, anti baris dobel per hari.
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "is_void" boolean DEFAULT false NOT NULL;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "voided_by" text;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "voided_at" timestamp;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "void_reason" text;
--> statement-breakpoint
ALTER TABLE "work_reports" ADD COLUMN IF NOT EXISTS "tariff_code" text;
--> statement-breakpoint
ALTER TABLE "work_reports" ADD COLUMN IF NOT EXISTS "tariff_name" text;
--> statement-breakpoint
ALTER TABLE "work_reports" ADD COLUMN IF NOT EXISTS "fee_snapshot" integer;
--> statement-breakpoint
ALTER TABLE "work_reports" ADD COLUMN IF NOT EXISTS "unit_snapshot" text;
--> statement-breakpoint
ALTER TABLE "work_reports" ADD COLUMN IF NOT EXISTS "original_qty" integer;
--> statement-breakpoint
-- Laporan lama: snapshot diisi dari tarif master saat ini (nilai terbaik yang
-- masih ada); sesudah ini mengubah master tidak mengubah laporan lama.
UPDATE "work_reports" wr SET "tariff_code" = t."code", "tariff_name" = t."name",
  "fee_snapshot" = t."fee", "unit_snapshot" = t."unit"
FROM "work_tariffs" t WHERE wr."tariff_id" = t."id" AND wr."fee_snapshot" IS NULL;
--> statement-breakpoint
UPDATE "work_reports" SET "original_qty" = "qty" WHERE "original_qty" IS NULL;
--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "absensi_audit_logs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"actor_id" uuid,
	"actor_name" text NOT NULL,
	"actor_role" text DEFAULT '' NOT NULL,
	"action" text NOT NULL,
	"entity" text NOT NULL,
	"entity_id" uuid,
	"employee_id" uuid,
	"date" text,
	"reason" text DEFAULT '' NOT NULL,
	"before_text" text DEFAULT '' NOT NULL,
	"after_text" text DEFAULT '' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- Satu catatan aktif per karyawan per tanggal untuk masuk/pulang/lembur
-- (istirahat boleh dua: keluar + masuk). Baris batal tidak menghalangi
-- pencatatan pengganti.
CREATE UNIQUE INDEX IF NOT EXISTS "attendance_logs_satu_per_hari"
  ON "attendance_logs" ("employee_id", "date", "kind")
  WHERE "kind" IN ('masuk', 'pulang', 'lembur') AND "is_void" = false;
--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "absensi_audit_logs_created_idx"
  ON "absensi_audit_logs" ("created_at" DESC);
