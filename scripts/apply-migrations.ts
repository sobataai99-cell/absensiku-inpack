/**
 * Terapkan migrasi Drizzle ke Neon lewat HTTP driver, lalu VERIFIKASI tabel benar-benar ada.
 * Kenapa tidak `drizzle-kit migrate`: dengan driver HTTP @neondatabase/serverless,
 * drizzle-kit migrate bisa exit 0 tanpa membuat tabel. Skrip ini menjalankan tiap
 * pernyataan SQL satu per satu dan memeriksa information_schema sesudahnya.
 *
 * Jalankan:  npm run db:apply   (butuh DATABASE_URL di .env.local)
 */
import "dotenv/config";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { neon } from "@neondatabase/serverless";

const EXPECTED_TABLES = [
  "employees",
  "absensi_sessions",
  "media_uploads",
  "attendance_logs",
  "leave_requests",
  "work_tariffs",
  "work_reports",
  "holidays",
  "settings",
  "absensi_audit_logs",
  "leave_types",
  "ganti_jam_sessions",
  "leave_opening_balances",
];

function splitStatements(sql: string): string[] {
  // File migrasi Drizzle memisahkan pernyataan dengan "--> statement-breakpoint".
  // JANGAN split pada ";\n" lalu membuang potongan yang diawali "--": potongan
  // setelah breakpoint diawali marker itu, sehingga semua CREATE TABLE sesudah
  // yang pertama ikut terbuang (bug yang membuat hanya absensi_sessions terbentuk).
  return sql
    .split("--> statement-breakpoint")
    .map((s) =>
      s
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim(),
    )
    .filter((s) => s.length > 0)
    .map((s) => (s.endsWith(";") ? s : `${s};`));
}

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) throw new Error("DATABASE_URL belum diisi di .env.local");
  const sql = neon(url);

  const drizzleDir = join(process.cwd(), "drizzle");
  const journal = JSON.parse(readFileSync(join(drizzleDir, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[];
  };
  const files = journal.entries.map((e) => `${e.tag}.sql`);
  const existing = new Set(readdirSync(drizzleDir).filter((f) => f.endsWith(".sql")));
  const missing = files.filter((f) => !existing.has(f));
  if (missing.length > 0) throw new Error(`File migrasi tidak ditemukan: ${missing.join(", ")}`);

  await sql.query(
    `CREATE TABLE IF NOT EXISTS absensi_migrations (tag text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`,
  );
  const appliedRows = (await sql.query(`SELECT tag FROM absensi_migrations`)) as { tag: string }[];
  const applied = new Set(appliedRows.map((r) => r.tag));

  for (const file of files) {
    const tag = file.replace(/\.sql$/, "");
    if (applied.has(tag)) {
      console.log(`Lewati (sudah diterapkan): ${file}`);
      continue;
    }
    const content = readFileSync(join(drizzleDir, file), "utf8");
    const statements = splitStatements(content);
    for (const stmt of statements) {
      await sql.query(stmt);
    }
    await sql.query(`INSERT INTO absensi_migrations (tag) VALUES ($1)`, [tag]);
    console.log(`Diterapkan: ${file} (${statements.length} pernyataan)`);
  }

  // Verifikasi: tabel benar-benar ada di database.
  const rows = (await sql.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' AND table_name = ANY($1)`,
    [EXPECTED_TABLES],
  )) as { table_name: string }[];
  const found = new Set(rows.map((r) => r.table_name));
  const absent = EXPECTED_TABLES.filter((t) => !found.has(t));
  console.log(`Tabel ditemukan (${found.size}/${EXPECTED_TABLES.length}): ${[...found].sort().join(", ")}`);
  if (absent.length > 0) {
    throw new Error(`VERIFIKASI GAGAL — tabel belum ada: ${absent.join(", ")}`);
  }

  // Verifikasi kolom hasil migrasi tambahan (pembalikan + pinjam HP) —
  // kode baru membaca kolom ini, jadi pastikan benar-benar terbentuk.
  const EXPECTED_COLUMNS: Record<string, string[]> = {
    attendance_logs: [
      "is_void",
      "voided_by",
      "voided_at",
      "void_reason",
      "via_employee_id",
      "via_name",
      "borrow_status",
      "borrow_decided_by",
      "borrow_decided_at",
    ],
    work_reports: ["tariff_code", "tariff_name", "fee_snapshot", "unit_snapshot", "original_qty"],
    employees: ["tanggal_masuk"],
    leave_requests: [
      "leave_type_id",
      "type_name",
      "category",
      "target_minutes",
      "realized_minutes",
      "proof_status",
      "is_late_submission",
      "late_points",
      "obligation_status",
      "is_void",
    ],
  };
  for (const [table, columns] of Object.entries(EXPECTED_COLUMNS)) {
    const colRows = (await sql.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = 'public' AND table_name = $1 AND column_name = ANY($2)`,
      [table, columns],
    )) as { column_name: string }[];
    const foundCols = new Set(colRows.map((r) => r.column_name));
    const absentCols = columns.filter((c) => !foundCols.has(c));
    console.log(`Kolom ${table} ditemukan (${foundCols.size}/${columns.length}): ${[...foundCols].sort().join(", ")}`);
    if (absentCols.length > 0) {
      throw new Error(`VERIFIKASI GAGAL — kolom ${table} belum ada: ${absentCols.join(", ")}`);
    }
  }
  const ltRows = (await sql.query(`SELECT count(*)::int AS c FROM leave_types`)) as { c: number }[];
  console.log(`Jenis perizinan ter-seed: ${ltRows[0]?.c ?? 0} (target 11)`);
  if ((ltRows[0]?.c ?? 0) < 11) {
    throw new Error("VERIFIKASI GAGAL — seed 11 jenis perizinan belum lengkap");
  }
  console.log("Migrasi OK: semua tabel + kolom AbsensiKu ada di database.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
