import { neon } from "@neondatabase/serverless";
import { drizzle } from "drizzle-orm/neon-http";
import * as schema from "./schema";

// DATABASE_URL diisi dari .env.local (lokal) / Vercel Environment Variables (deploy).
// Proyek Neon baru dibuat koordinator dan dipakai BERSAMA SuperTimKu.
// Kalau belum diisi, db = null dan halaman menampilkan pesan jujur
// "database belum terhubung" — build tetap berhasil tanpa Neon.
const url = process.env.DATABASE_URL;

export const db = url ? drizzle(neon(url), { schema }) : null;
export const hasDb = Boolean(url);
export { schema };
