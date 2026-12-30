-- Fitur Pinjam HP AbsensiKu (31 Des 2026): karyawan yang lupa bawa HP absen
-- lewat HP teman memakai nama + PIN-nya sendiri. Catatan ditandai pemilik HP
-- (via_employee_id + snapshot via_name) dan status cek HRD
-- (menunggu | disetujui | ditolak). Penolakan memakai pola pembalikan yang
-- sudah ada: baris ditandai BATAL (is_void), bukan dihapus.
-- Kolom baru semuanya boleh kosong, jadi migrasi ini aman diterapkan SEBELUM
-- deploy kode baru (kode lama mengabaikan kolom ini).
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "via_employee_id" uuid REFERENCES "employees"("id");
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "via_name" text;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "borrow_status" text;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "borrow_decided_by" text;
--> statement-breakpoint
ALTER TABLE "attendance_logs" ADD COLUMN IF NOT EXISTS "borrow_decided_at" timestamp;
--> statement-breakpoint
-- Antrean cek HRD: cari cepat catatan pinjam HP yang masih menunggu.
CREATE INDEX IF NOT EXISTS "attendance_logs_pinjam_menunggu_idx"
  ON "attendance_logs" ("borrow_status")
  WHERE "borrow_status" = 'menunggu';
