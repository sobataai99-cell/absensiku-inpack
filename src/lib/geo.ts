/** Jarak haversine dalam meter. Dijalankan DI SERVER, bukan di HP karyawan. */
export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return Math.round(2 * R * Math.asin(Math.sqrt(a)));
}

export type GpsVerdict =
  | { ok: true; status: "dalam_radius" | "diizinkan_luar_area" | "tanpa_gps"; distanceMeters: number | null }
  | { ok: false; status: "diluar_radius"; distanceMeters: number; reason: string };

/**
 * Periksa lokasi absen terhadap lokasi kantor (dari settings).
 * - Lokasi kantor belum diatur -> diterima dengan status tanpa_gps (admin wajib mengatur).
 * - Di dalam radius -> diterima.
 * - Di luar radius tapi karyawan diizinkan kerja di luar area -> diterima.
 * - Di luar radius -> DITOLAK dengan alasan yang ditampilkan ke karyawan.
 */
export function checkGps(
  lat: number | null,
  lng: number | null,
  officeLat: number | null,
  officeLng: number | null,
  radiusMeters: number,
  allowOutsideArea: boolean,
): GpsVerdict {
  if (lat == null || lng == null || officeLat == null || officeLng == null) {
    return { ok: true, status: "tanpa_gps", distanceMeters: null };
  }
  const distanceMeters = haversineMeters(officeLat, officeLng, lat, lng);
  if (distanceMeters <= radiusMeters) {
    return { ok: true, status: "dalam_radius", distanceMeters };
  }
  if (allowOutsideArea) {
    return { ok: true, status: "diizinkan_luar_area", distanceMeters };
  }
  return {
    ok: false,
    status: "diluar_radius",
    distanceMeters,
    reason: `Lokasi Anda ${distanceMeters} m dari kantor, di luar radius ${radiusMeters} m yang diizinkan. Absen ditolak — silakan absen dari area kantor atau hubungi HRD.`,
  };
}
