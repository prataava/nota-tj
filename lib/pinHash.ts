/**
 * lib/pinHash.ts — primitif hash PIN bos (tanpa dependensi modul lain).
 *
 * Dipisah dari lib/auth.ts agar lib/db.ts bisa memakainya tanpa import
 * sirkular (auth.ts mengimpor db; db.ts TIDAK BOLEH mengimpor auth.ts).
 * Dipakai verifyBossPin() / setBossPin() di lib/auth.ts.
 *
 * - PIN disimpan sebagai HASH SHA-256 BERSALT: sha256(salt + ':' + pin).
 * - Salt acak 16 byte (32 hex) per instalasi, diganti tiap setBossPin.
 * - TIDAK ADA PIN default: instalasi baru wajib atur PIN lewat
 *   "Atur PIN Bos (Pertama Kali)" di Pengaturan sebelum bos bisa masuk.
 *   (Mode demo + PIN default 1234 dihapus 7 Des 2026.)
 */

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
