import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  MAX_PIN_FAILS,
  PIN_LOCK_MS,
  clearPinLockout,
  emptyPinLockout,
  expiredPinLockout,
  getPinLockout,
  isPinLocked,
  nextPinLockoutState,
  recordPinFailure,
  savePinLockout,
} from '../auth';
import { db } from '../db';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('V6-2.3 — logika lockout PIN (murni)', () => {
  it('attempts bertambah 1 per gagal; belum kunci sebelum 5', () => {
    const t0 = 1_700_000_000_000;
    let s = emptyPinLockout();
    for (let i = 1; i < MAX_PIN_FAILS; i++) {
      s = nextPinLockoutState(s, t0);
      expect(s.attempts).toBe(i);
      expect(s.lockedUntil).toBe(0);
      expect(isPinLocked(s, t0)).toBe(false);
    }
  });

  it('kunci tepat setelah 5 gagal, selama 30 detik', () => {
    const t0 = 1_700_000_000_000;
    let s = emptyPinLockout();
    for (let i = 0; i < MAX_PIN_FAILS; i++) s = nextPinLockoutState(s, t0);
    expect(s.attempts).toBe(5);
    expect(s.lockedUntil).toBe(t0 + PIN_LOCK_MS);
    expect(PIN_LOCK_MS).toBe(30_000);
    expect(isPinLocked(s, t0)).toBe(true);
    expect(isPinLocked(s, t0 + PIN_LOCK_MS - 1)).toBe(true);
    expect(isPinLocked(s, t0 + PIN_LOCK_MS)).toBe(false); // tepat 30 detik → buka
  });

  it('kunci kedaluwarsa → hitungan direset (expiredPinLockout)', () => {
    const t0 = 1_700_000_000_000;
    const locked = { attempts: 5, lockedUntil: t0 + PIN_LOCK_MS };
    expect(expiredPinLockout(locked, t0 + PIN_LOCK_MS - 1)).toEqual(locked); // belum lewat
    expect(expiredPinLockout(locked, t0 + PIN_LOCK_MS)).toEqual(emptyPinLockout());
    expect(expiredPinLockout(locked, t0 + PIN_LOCK_MS + 60_000)).toEqual(emptyPinLockout());
  });
});

describe('V6-2.3 — lockout tersimpan di IndexedDB settings (bukan localStorage)', () => {
  it('recordPinFailure menaikkan attempts dan bertahan di settings', async () => {
    const t0 = Date.now();
    await recordPinFailure(t0);
    await recordPinFailure(t0);
    const s = await getPinLockout();
    expect(s.attempts).toBe(2);
    expect(s.lockedUntil).toBe(0);
    // Bukti penyimpanan: kuncinya ada di tabel settings IndexedDB.
    const row = await db.settings.get('pinLockout');
    expect(row).toBeDefined();
    expect(JSON.parse(row!.value) as { attempts: number }).toMatchObject({ attempts: 2 });
  });

  it('5 gagal → terkunci 30 detik (terbaca kembali dari IndexedDB)', async () => {
    const t0 = Date.now();
    let last = emptyPinLockout();
    for (let i = 0; i < MAX_PIN_FAILS; i++) last = await recordPinFailure(t0);
    expect(last.lockedUntil).toBe(t0 + PIN_LOCK_MS);
    const stored = await getPinLockout();
    expect(isPinLocked(stored, t0)).toBe(true);
    expect(isPinLocked(stored, t0 + PIN_LOCK_MS)).toBe(false);
  });

  it('clearPinLockout menghapus state (dipanggil setelah PIN benar)', async () => {
    await recordPinFailure();
    expect((await getPinLockout()).attempts).toBe(1);
    await clearPinLockout();
    expect(await getPinLockout()).toEqual(emptyPinLockout());
    expect(await db.settings.get('pinLockout')).toBeUndefined();
  });

  it('settings pinLockout yang rusak dibaca sebagai kosong (tidak crash)', async () => {
    await db.settings.put({ key: 'pinLockout', value: 'bukan-json{' });
    expect(await getPinLockout()).toEqual(emptyPinLockout());
    await db.settings.put({ key: 'pinLockout', value: JSON.stringify({ attempts: 'x' }) });
    expect(await getPinLockout()).toEqual(emptyPinLockout());
  });

  it('savePinLockout + getPinLockout round-trip (dipakai PinPad saat kunci kedaluwarsa)', async () => {
    await savePinLockout({ attempts: 5, lockedUntil: Date.now() - 1000 });
    const expired = expiredPinLockout(await getPinLockout(), Date.now());
    expect(expired).toEqual(emptyPinLockout());
  });
});
