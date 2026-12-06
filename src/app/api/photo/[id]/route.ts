import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { mediaUploads } from "@/db/schema";
import { getCurrentUser } from "@/lib/session";

/** Foto absensi/bukti izin (base64 di Neon) disajikan kembali sebagai gambar. Hanya untuk pengguna yang masuk. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser();
  if (!user) return new NextResponse("Unauthorized", { status: 401 });
  if (!db) return new NextResponse("Database belum terhubung", { status: 503 });
  const { id } = await ctx.params;
  const rows = await db.select().from(mediaUploads).where(eq(mediaUploads.id, id)).limit(1);
  const row = rows[0];
  if (!row) return new NextResponse("Not found", { status: 404 });
  return new NextResponse(Buffer.from(row.dataBase64, "base64"), {
    headers: { "Content-Type": row.mime, "Cache-Control": "private, max-age=3600" },
  });
}
