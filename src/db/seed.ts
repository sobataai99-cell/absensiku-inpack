/**
 * Seed AbsensiKu ke Neon (database bersama SuperTimKu).
 * Jalankan:  npm run db:apply && npm run db:seed
 * Membutuhkan DATABASE_URL di .env.local.
 *
 * PIN awal HANYA dari environment (.env.local):
 *   INITIAL_IFA_PIN — PIN admin Ifa
 *   INITIAL_HRD_PIN — PIN akun HRD
 * Bila env tidak diisi, dibuat PIN acak 6 digit dan dicetak SEKALI ke stdout.
 * PIN TIDAK PERNAH ditulis ke file mana pun — yang disimpan hanya hash-nya.
 */
import "dotenv/config";
import { db } from "./index";
import * as schema from "./schema";
import { hashPin, randomPin } from "@/lib/auth";

/** Tarif borongan provisional — nilai FEE 1 dari sistem lama sebagai tarif tunggal sementara. */
const TARIFFS: { code: string; name: string; group: string; fee: number; unit: string }[] = [
  { code: "CUP", name: "CUP", group: "produksi", fee: 32, unit: "pcs" },
  { code: "CUP_2000", name: "CUP ≥2.000", group: "produksi", fee: 30, unit: "pcs" },
  { code: "CUP_5000", name: "CUP ≥5.000", group: "produksi", fee: 28, unit: "pcs" },
  { code: "CUP_WARNA2", name: "CUP Warna Ke-2", group: "produksi", fee: 50, unit: "pcs" },
  { code: "PAPER_CUP", name: "Paper Cup", group: "produksi", fee: 35, unit: "pcs" },
  { code: "PAPER_CUP_2000", name: "Paper Cup ≥2.000", group: "produksi", fee: 33, unit: "pcs" },
  { code: "PAPER_CUP_5000", name: "Paper Cup ≥5.000", group: "produksi", fee: 31, unit: "pcs" },
  { code: "LID_SEALER", name: "Lid Sealer", group: "produksi", fee: 28, unit: "pcs" },
  { code: "LID_SEALER_WARNA2", name: "Lid Sealer Warna Ke-2", group: "produksi", fee: 40, unit: "pcs" },
  { code: "BOTOL", name: "Botol", group: "produksi", fee: 125, unit: "pcs" },
  { code: "DATAR_OTOMATIS", name: "Datar Otomatis", group: "produksi", fee: 40, unit: "pcs" },
  { code: "DATAR_MANUAL", name: "Datar Manual", group: "produksi", fee: 65, unit: "pcs" },
  { code: "CUCI_SCREEN", name: "Cuci Screen", group: "nonproduksi", fee: 3000, unit: "aktivitas" },
  { code: "PASANG_SCREEN", name: "Pasang Screen", group: "nonproduksi", fee: 3000, unit: "aktivitas" },
  { code: "FILM", name: "Film", group: "nonproduksi", fee: 2500, unit: "aktivitas" },
  { code: "KIRIM", name: "Kirim", group: "nonproduksi", fee: 5000, unit: "aktivitas" },
  { code: "RUTE", name: "Rute", group: "nonproduksi", fee: 3800, unit: "aktivitas" },
  { code: "SETTING", name: "Setting", group: "nonproduksi", fee: 5000, unit: "aktivitas" },
  { code: "FEE_LT500", name: "Fee <500 pcs", group: "nonproduksi", fee: 10000, unit: "pekerjaan" },
  { code: "HAPUSAN_BERSAMA", name: "Hapusan Bersama", group: "nonproduksi", fee: 85, unit: "pcs" },
];

async function main() {
  if (!db) throw new Error("DATABASE_URL belum diisi di .env.local");

  // Pengaturan default aplikasi.
  const settings: [string, string][] = [
    ["company_name", "Inpack Solution"],
    ["default_radius_m", "150"],
    ["default_clock_in", "08:00"],
    ["office_lat", ""],
    ["office_lng", ""],
  ];
  for (const [key, value] of settings) {
    await db.insert(schema.settings).values({ key, value }).onConflictDoNothing();
  }

  // Tarif borongan provisional (FEE 1).
  for (const t of TARIFFS) {
    await db.insert(schema.workTariffs).values(t).onConflictDoNothing();
  }

  // Akun awal: Ifa (admin) dan HRD. PIN dari env, atau acak (dicetak sekali).
  const ifaPin = process.env.INITIAL_IFA_PIN?.trim() || randomPin();
  const hrdPin = process.env.INITIAL_HRD_PIN?.trim() || randomPin();
  const ifaFromEnv = Boolean(process.env.INITIAL_IFA_PIN?.trim());
  const hrdFromEnv = Boolean(process.env.INITIAL_HRD_PIN?.trim());

  const existing = await db.select({ name: schema.employees.name }).from(schema.employees);
  const names = new Set(existing.map((e) => e.name));
  if (!names.has("Ifa")) {
    await db.insert(schema.employees).values({
      name: "Ifa",
      type: "kantor",
      role: "admin",
      salaryMode: "bulanan",
      baseSalary: 0,
      clockInTime: "08:00",
      pinHash: hashPin(ifaPin),
    });
  }
  if (!names.has("HRD Inpack")) {
    await db.insert(schema.employees).values({
      name: "HRD Inpack",
      type: "kantor",
      role: "hrd",
      salaryMode: "bulanan",
      baseSalary: 0,
      clockInTime: "08:00",
      pinHash: hashPin(hrdPin),
    });
  }

  console.log("Seed selesai:");
  console.log(`- Pengaturan default: ${settings.length} kunci (radius 150 m, jam masuk 08:00; lokasi kantor BELUM diatur — isi di Panel Admin → Pengaturan).`);
  console.log(`- Tarif borongan provisional (FEE 1): ${TARIFFS.length} tarif.`);
  console.log("- Karyawan awal: Ifa (admin), HRD Inpack (hrd).");
  if (!ifaFromEnv) console.log(`  PIN AWAL Ifa (acak, simpan baik-baik, hanya tampil sekali): ${ifaPin}`);
  if (!hrdFromEnv) console.log(`  PIN AWAL HRD Inpack (acak, simpan baik-baik, hanya tampil sekali): ${hrdPin}`);
  if (ifaFromEnv && hrdFromEnv) console.log("  PIN awal diambil dari INITIAL_IFA_PIN / INITIAL_HRD_PIN (tidak ditampilkan).");
  console.log("Karyawan lain ditambahkan HRD/Admin lewat Panel Admin — bukan lewat seed.");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
