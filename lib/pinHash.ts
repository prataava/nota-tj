/**
 * lib/pinHash.ts — primitif hash PIN bos (tanpa dependensi modul lain).
 *
 * Dipisah dari lib/auth.ts agar lib/db.ts bisa memakainya tanpa import
 * sirkular (auth.ts mengimpor db; db.ts TIDAK BOLEH mengimpor auth.ts).
 * Dipakai clearDemoData() untuk mengabadikan PIN yang sedang berlaku
 * sebelum flag demo dihapus (FIX-PIN, 6 Des 2026) dan verifyBossPin().
 *
 * - PIN disimpan sebagai HASH SHA-256 BERSALT: sha256(salt + ':' + pin).
 * - Salt acak 16 byte (32 hex) per instalasi, diganti tiap setBossPin.
 * - PIN default HANYA demo: '1234' (DEMO_BOSS_PIN).
 */
export const DEMO_BOSS_PIN = '1234';

export async function sha256Hex(text: string): Promise<string> {
  const data = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Salt acak 16 byte (32 hex) — satu salt per instalasi, diganti tiap setBossPin. */
export function randomPinSaltHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** Hash PIN format baru: sha256(salt + ':' + pin). */
export async function hashPinSalted(pin: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}:${pin}`);
}
