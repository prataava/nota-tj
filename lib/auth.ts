/**
 * lib/auth.ts — role context sederhana (lokal, tanpa server).
 *
 * - Pengguna aktif disimpan di localStorage (nota-tj:user).
 * - PIN bos: disimpan sebagai HASH SHA-256 BERSALT di settings (Dexie),
 *   BUKAN plaintext. Salt acak per instalasi (settings bossPinSalt, 16 byte
 *   hex); hash = sha256(salt + ':' + pin). Instalasi lama dengan hash TANPA
 *   salt tetap bisa login sekali lalu OTOMATIS termigrasi ke format bersalt
 *   (lihat verifyBossPin). changePin/setBossPin SELALU menulis format bersalt.
 * - PIN default HANYA ada di mode demo dan berlabel DEMO (lihat DEMO_BOSS_PIN).
 *   Produksi WAJIB ganti PIN lewat Pengaturan (agen builder auth).
 *   Jangan pernah hardcode PIN produksi.
 * - Mode demo di-arm SECARA EKSPLISIT: settings demoMode HARUS '1'
 *   (ditulis seedDemo() saat seeding demo). Bila demoMode tidak diset /
 *   bernilai lain, PIN default DITOLAK — instalasi fresh tanpa demo tidak
 *   pernah bisa dibuka dengan PIN default.
 * - Lockout PIN (5 gagal → kunci 30 detik) dicatat di IndexedDB settings
 *   (key pinLockout), BUKAN localStorage — hapus localStorage saja tidak
 *   mereset lockout. JUJUR: ini tetap bukan keamanan server-side; siapa pun
 *   dengan DevTools bisa menghapus IndexedDB. Ini hanya menaikkan palang,
 *   bukan benteng.
 */
import { db } from './db';
import { DEMO_BOSS_PIN, hashPinSalted, randomPinSaltHex, sha256Hex } from './pinHash';
import type { Role, User } from './types';

// Re-export primitif hash PIN (implementasi di lib/pinHash.ts — dipisah
// agar lib/db.ts bisa memakainya tanpa import sirkular). Impor yang sudah
// ada dari '@/lib/auth' tetap berfungsi.
export { DEMO_BOSS_PIN, hashPinSalted, randomPinSaltHex, sha256Hex } from './pinHash';

const USER_KEY = 'nota-tj:user';
const THEME_KEY = 'nota-tj:theme';

function readLocalUser(): User | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as User) : null;
  } catch {
    return null;
  }
}

/** Pengguna aktif saat ini (default: staff demo Andi bila belum ada). */
export function getCurrentUser(): User {
  const u = readLocalUser();
  if (u) return u;
  return {
    id: 'demo-andi',
    idempotencyKey: 'demo_user_andi',
    nama: 'Andi Rahman',
    role: 'STAFF',
    aktif: true,
    createdBy: 'demo-bos',
    createdAt: new Date().toISOString(),
    isDemo: true,
  };
}

export function setCurrentUser(user: User): void {
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function setRole(role: Role): void {
  const u = getCurrentUser();
  setCurrentUser({ ...u, role });
}

export function isBoss(user: User): boolean {
  return user.role === 'BOS';
}

/** Ambil hash PIN bos tersimpan (null bila belum pernah diset). */
export async function getBossPinHash(): Promise<string | null> {
  const row = await db.settings.get('bossPinHash');
  return row?.value ?? null;
}

/** Ambil salt PIN bos tersimpan (null bila instalasi lama / belum pernah diset). */
export async function getBossPinSalt(): Promise<string | null> {
  const row = await db.settings.get('bossPinSalt');
  return row?.value ?? null;
}

/**
 * Apakah PIN bos yang sedang berlaku MASIH PIN default 1234? (FIX-PIN,
 * BUG 1b — status di Pengaturan HARUS membandingkan nilai PIN, bukan
 * sekadar "ada hash tersimpan".)
 *
 * - Belum ada hash tersimpan: efektif default hanya bila mode demo di-arm
 *   (demoMode === '1') — tanpa itu tidak ada PIN yang berlaku.
 * - Hash tersimpan: bandingkan hash PIN default dengan salt yang sama
 *   (format bersalt; format lama tanpa salt dibandingkan langsung).
 */
export async function isBossPinDefault(): Promise<boolean> {
  const stored = await getBossPinHash();
  if (!stored) {
    return (await db.settings.get('demoMode'))?.value === '1';
  }
  const salt = await getBossPinSalt();
  if (salt) return (await hashPinSalted(DEMO_BOSS_PIN, salt)) === stored;
  return (await sha256Hex(DEMO_BOSS_PIN)) === stored;
}

/**
 * Simpan PIN bos baru — SELALU format bersalt: salt acak baru + hash
 * sha256(salt + ':' + pin). PIN 4-6 digit angka.
 */
export async function setBossPin(pin: string): Promise<void> {
  if (!/^\d{4,6}$/.test(pin)) throw new Error('PIN harus 4-6 digit angka');
  const salt = randomPinSaltHex();
  const hash = await hashPinSalted(pin, salt);
  await db.settings.put({ key: 'bossPinSalt', value: salt });
  await db.settings.put({ key: 'bossPinHash', value: hash });
}

/**
 * Verifikasi PIN bos. Bila sudah ada PIN tersimpan, hanya PIN itu yang
 * diterima (PIN default ikut mati). Bila BELUM ada PIN tersimpan, PIN
 * default DEMO diterima — HANYA bila mode demo di-arm secara eksplisit
 * (settings demoMode === '1', ditulis seedDemo()).
 *
 * MIGRASI (V6-2.2): bila salt ADA → cek hash bersalt. Bila salt BELUM ada
 * (instalasi lama, hash tanpa salt) → cek hash lama; bila cocok, login
 * DITERIMA dan PIN langsung di-re-hash ke format bersalt (setBossPin).
 * Kegagalan tulis migrasi tidak menggagalkan login — format lama tetap
 * berlaku sampai migrasi berhasil.
 *
 * KRITIS: syaratnya demoMode === '1' PERSIS. demoMode undefined / '0' /
 * nilai lain → PIN default DITOLAK. Instalasi fresh tanpa demo tidak
 * pernah bisa dibuka dengan PIN default.
 */
export async function verifyBossPin(pin: string): Promise<boolean> {
  const stored = await getBossPinHash();
  if (stored) {
    const salt = await getBossPinSalt();
    if (salt) {
      return (await hashPinSalted(pin, salt)) === stored;
    }
    // Format lama (hash tanpa salt): cocok → terima + migrasi ke bersalt.
    if ((await sha256Hex(pin)) !== stored) return false;
    try {
      await setBossPin(pin);
    } catch {
      // Migrasi gagal: login tetap sah, format lama tetap berlaku.
    }
    return true;
  }
  const demoMode = (await db.settings.get('demoMode'))?.value;
  if (demoMode !== '1') return false; // tanpa demoMode eksplisit = tolak
  return pin === DEMO_BOSS_PIN;
}

// ---------------------------------------------------------------------------
// Lockout PIN — dicatat di IndexedDB settings (key 'pinLockout'), BUKAN
// localStorage, supaya hapus localStorage saja tidak mereset lockout.
// Perilaku: 5 gagal → kunci 30 detik. Nilai disimpan sebagai JSON string
// { attempts, lockedUntil } (epoch ms; lockedUntil 0 = tidak terkunci).
// ---------------------------------------------------------------------------

/** Jumlah percobaan gagal sebelum kunci. */
export const MAX_PIN_FAILS = 5;
/** Durasi kunci setelah MAX_PIN_FAILS gagal (ms). */
export const PIN_LOCK_MS = 30_000;

export interface PinLockoutState {
  attempts: number; // percobaan gagal sejak reset terakhir
  lockedUntil: number; // epoch ms; 0 = tidak terkunci
}

export function emptyPinLockout(): PinLockoutState {
  return { attempts: 0, lockedUntil: 0 };
}

/** Logika MURNI: satu kegagalan lagi → state berikutnya (kunci bila mencapai MAX). */
export function nextPinLockoutState(prev: PinLockoutState, nowMs: number): PinLockoutState {
  const attempts = prev.attempts + 1;
  return { attempts, lockedUntil: attempts >= MAX_PIN_FAILS ? nowMs + PIN_LOCK_MS : 0 };
}

/** Logika MURNI: apakah state sedang terkunci pada waktu nowMs. */
export function isPinLocked(state: PinLockoutState, nowMs: number): boolean {
  return state.lockedUntil > nowMs;
}

/**
 * Logika MURNI: bila kunci sudah kedaluwarsa, reset hitungan ke nol.
 * Dipanggil saat PinPad dibuka — kunci yang sudah lewat tidak menghantui.
 */
export function expiredPinLockout(state: PinLockoutState, nowMs: number): PinLockoutState {
  if (state.lockedUntil > 0 && state.lockedUntil <= nowMs) return emptyPinLockout();
  return state;
}

const PIN_LOCKOUT_KEY = 'pinLockout';

/** Baca state lockout dari IndexedDB settings (aman bila rusak/kosong → 0/0). */
export async function getPinLockout(): Promise<PinLockoutState> {
  const row = await db.settings.get(PIN_LOCKOUT_KEY);
  if (!row) return emptyPinLockout();
  try {
    const parsed = JSON.parse(row.value) as Partial<PinLockoutState>;
    return {
      attempts: Number(parsed.attempts) || 0,
      lockedUntil: Number(parsed.lockedUntil) || 0,
    };
  } catch {
    return emptyPinLockout();
  }
}

/** Tulis state lockout ke IndexedDB settings. */
export async function savePinLockout(state: PinLockoutState): Promise<void> {
  await db.settings.put({ key: PIN_LOCKOUT_KEY, value: JSON.stringify(state) });
}

/** Catat satu percobaan gagal (naikkan attempts, kunci bila mencapai MAX). */
export async function recordPinFailure(nowMs: number = Date.now()): Promise<PinLockoutState> {
  const prev = await getPinLockout();
  const next = nextPinLockoutState(prev, nowMs);
  await savePinLockout(next);
  return next;
}

/** Hapus lockout (dipanggil setelah PIN benar). */
export async function clearPinLockout(): Promise<void> {
  await db.settings.delete(PIN_LOCKOUT_KEY);
}

export function getTheme(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'dark';
  const t = localStorage.getItem(THEME_KEY);
  return t === 'light' ? 'light' : 'dark';
}

export function setTheme(theme: 'dark' | 'light'): void {
  localStorage.setItem(THEME_KEY, theme);
  document.documentElement.setAttribute('data-theme', theme);
}
