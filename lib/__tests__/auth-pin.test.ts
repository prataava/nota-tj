import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getBossPinHash,
  getBossPinSalt,
  setBossPin,
  verifyBossPin,
} from '../auth';
import { db } from '../db';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('verifyBossPin — TIDAK ADA PIN default (mode demo + PIN 1234 dihapus 7 Des 2026)', () => {
  it('instalasi fresh (belum ada PIN) → SEMUA PIN ditolak, termasuk 1234', async () => {
    expect(await getBossPinHash()).toBeNull();
    expect(await verifyBossPin('1234')).toBe(false);
    expect(await verifyBossPin('0000')).toBe(false);
    expect(await verifyBossPin('5678')).toBe(false);
  });

  it('flag demoMode/demoSeeded basi di settings TIDAK mengaktifkan PIN apa pun', async () => {
    await db.settings.put({ key: 'demoMode', value: '1' });
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    expect(await verifyBossPin('1234')).toBe(false);
  });

  it('setelah user set PIN sendiri → hanya PIN itu yang diterima', async () => {
    await setBossPin('987654');
    expect(await verifyBossPin('987654')).toBe(true);
    expect(await verifyBossPin('1234')).toBe(false);
    expect(await verifyBossPin('123456')).toBe(false);
  });

  it('PIN 1234 yang diatur eksplisit user tetap berfungsi sebagai PIN biasa (bukan default)', async () => {
    // User BOLEH memilih 1234 sebagai PIN-nya sendiri — yang dihapus adalah
    // PIN default yang berlaku tanpa diatur. Ini PIN yang diatur user.
    await setBossPin('1234');
    expect(await verifyBossPin('1234')).toBe(true);
    expect(await getBossPinHash()).not.toBeNull();
    expect(await getBossPinSalt()).toMatch(/^[0-9a-f]{32}$/);
  });

  it('ganti PIN → PIN lama mati, PIN baru jalan', async () => {
    await setBossPin('5678');
    expect(await verifyBossPin('5678')).toBe(true);
    await setBossPin('2468');
    expect(await verifyBossPin('5678')).toBe(false);
    expect(await verifyBossPin('2468')).toBe(true);
  });
});

describe('setBossPin', () => {
  it('menolak PIN bukan 4-6 digit angka', async () => {
    await expect(setBossPin('123')).rejects.toThrow(/4-6 digit/);
    await expect(setBossPin('1234567')).rejects.toThrow(/4-6 digit/);
    await expect(setBossPin('12ab')).rejects.toThrow(/4-6 digit/);
  });

  it('menyimpan hash, bukan plaintext', async () => {
    await setBossPin('5555');
    const stored = await getBossPinHash();
    expect(stored).not.toBe('5555');
    expect(stored).toMatch(/^[0-9a-f]{64}$/);
  });
});
