import { NextRequest, NextResponse } from "next/server";
import { SESSION_COOKIE } from "@/lib/session";

/**
 * Next.js 16: `middleware` diganti `proxy` (runtime nodejs).
 * Hanya memeriksa ADA-nya cookie sesi; validasi token ke database dilakukan
 * di tiap halaman lewat requireUser(). Halaman /login dan aset statis bebas.
 */
export function proxy(request: NextRequest) {
  const token = request.cookies.get(SESSION_COOKIE)?.value;
  if (!token) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|_next/static|_next/image|favicon.ico|favicon.png|icon.png|logo.png|rancang-alur.png|inpack-logo.jpg).*)"],
};
