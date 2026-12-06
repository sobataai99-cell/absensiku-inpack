import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

/**
 * PIN di-hash dengan scrypt + salt acak (Node crypto bawaan).
 * Format simpan: "salt_hex:hash_hex". TIDAK ADA PIN default/hardcode di mana pun.
 */
export function hashPin(pin: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(pin, salt, 64).toString("hex");
  return `${salt}:${hash}`;
}

export function verifyPin(pin: string, stored: string): boolean {
  const [salt, hashHex] = stored.split(":");
  if (!salt || !hashHex) return false;
  const hash = scryptSync(pin, salt, 64);
  const expected = Buffer.from(hashHex, "hex");
  if (hash.length !== expected.length) return false;
  return timingSafeEqual(hash, expected);
}

/** PIN acak 6 digit — dipakai seed hanya bila env INITIAL_*_PIN tidak diisi. */
export function randomPin(): string {
  return String(100000 + randomBytes(4).readUInt32BE(0) % 900000);
}

/** Token sesi acak. */
export function randomToken(): string {
  return randomBytes(32).toString("hex");
}
