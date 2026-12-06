import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DEMO_BOSS_PIN, getBossPinHash, setBossPin, verifyBossPin } from '../auth';
import { db } from '../db';
import { seedDemo } from '../seed';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('verifyBossPin — PIN default HANYA bila mode demo di-arm (demoMode === \'1\')', () => {
  it('instalasi fresh TANPA demo → PIN default DITOLAK (demoMode undefined)', async () => {
    expect(await getBossPinHash()).toBeNull();
    expect((await db.settings.get('demoMode'))?.value).toBeUndefined();
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(false);
    expect(await verifyBossPin('0000')).toBe(false);
  });

  it('demoMode eksplisit "0" → PIN default DITOLAK', async () => {
    await db.settings.put({ key: 'demoMode', value: '0' });
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(false);
  });

  it('setelah seed demo → demoMode "1" tertulis dan PIN default DITERIMA', async () => {
    const seeded = await seedDemo();
    expect(seeded).toBe(true);
    expect((await db.settings.get('demoMode'))?.value).toBe('1');
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(true);
    expect(await verifyBossPin('0000')).toBe(false);
  });

  it('setelah user set PIN sendiri → hanya PIN itu yang diterima (PIN default mati)', async () => {
    await seedDemo();
    await setBossPin('987654');
    expect(await verifyBossPin('987654')).toBe(true);
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(false);
    expect(await verifyBossPin('123456')).toBe(false);
  });

  it('setelah hapus demo (clearDemoData) → PIN default DITOLAK lagi', async () => {
    const { clearDemoData } = await import('../db');
    await seedDemo();
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(true);
    await clearDemoData();
    expect(await verifyBossPin(DEMO_BOSS_PIN)).toBe(false);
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
