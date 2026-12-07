import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  getBossPinHash,
  getBossPinSalt,
  hashPinSalted,
  setBossPin,
  sha256Hex,
  verifyBossPin,
} from '../auth';
import { db } from '../db';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('V6-2.2 — PIN hash bersalt', () => {
  it('setBossPin menyimpan salt acak + hash 64-hex (bukan plaintext, bukan hash tanpa salt)', async () => {
    await setBossPin('5555');
    const salt = await getBossPinSalt();
    const hash = await getBossPinHash();
    expect(salt).toMatch(/^[0-9a-f]{32}$/); // 16 byte hex
    expect(hash).toMatch(/^[0-9a-f]{64}$/); // sha256 hex
    expect(hash).not.toBe('5555');
    expect(hash).toBe(await hashPinSalted('5555', salt!));
    expect(hash).not.toBe(await sha256Hex('5555')); // bukan hash lama tanpa salt
    expect(await verifyBossPin('5555')).toBe(true);
    expect(await verifyBossPin('5556')).toBe(false);
  });

  it('salt berbeda per instalasi/set → PIN sama menghasilkan hash berbeda', async () => {
    await setBossPin('1111');
    const salt1 = await getBossPinSalt();
    const hash1 = await getBossPinHash();
    await setBossPin('1111');
    const salt2 = await getBossPinSalt();
    const hash2 = await getBossPinHash();
    expect(salt2).not.toBe(salt1);
    expect(hash2).not.toBe(hash1);
    expect(await verifyBossPin('1111')).toBe(true);
  });

  it('PIN lama (hash tanpa salt) tetap bisa login sekali lalu OTOMATIS termigrasi ke bersalt', async () => {
    // Simulasi instalasi lama: hash tanpa salt, tanpa bossPinSalt.
    const legacyHash = await sha256Hex('9876');
    await db.settings.put({ key: 'bossPinHash', value: legacyHash });
    expect(await getBossPinSalt()).toBeNull();

    expect(await verifyBossPin('9876')).toBe(true); // login lama berhasil

    // Setelah login itu, format sudah bersalt.
    const salt = await getBossPinSalt();
    expect(salt).toMatch(/^[0-9a-f]{32}$/);
    expect(await getBossPinHash()).toBe(await hashPinSalted('9876', salt!));
    expect(await getBossPinHash()).not.toBe(legacyHash);

    // Login berikutnya tetap berhasil dengan format baru.
    expect(await verifyBossPin('9876')).toBe(true);
    expect(await verifyBossPin('9877')).toBe(false);
  });

  it('PIN lama yang salah TIDAK memicu migrasi', async () => {
    await db.settings.put({ key: 'bossPinHash', value: await sha256Hex('9876') });
    expect(await verifyBossPin('0000')).toBe(false);
    expect(await getBossPinSalt()).toBeNull();
    expect(await getBossPinHash()).toBe(await sha256Hex('9876'));
  });

  it('TIDAK ADA PIN default: instalasi fresh menolak PIN apa pun sampai PIN diatur', async () => {
    // Mode demo + PIN default 1234 dihapus 7 Des 2026.
    expect(await getBossPinHash()).toBeNull();
    expect(await verifyBossPin('1234')).toBe(false);
    expect(await verifyBossPin('0000')).toBe(false);
    await setBossPin('2468');
    expect(await verifyBossPin('2468')).toBe(true);
    expect(await verifyBossPin('1234')).toBe(false);
  });

  it('hash bersalt ikut ter-restore dari backup (keputusan FIX2-B tetap berlaku)', async () => {
    const { restore } = await import('../db');
    await setBossPin('1357');
    const salt = await getBossPinSalt();
    const hash = await getBossPinHash();
    const json = JSON.stringify({
      app: 'nota-tj',
      version: 1,
      data: {
        settings: [
          { key: 'bossPinSalt', value: salt },
          { key: 'bossPinHash', value: hash },
        ],
      },
    });
    await db.delete();
    await db.open();
    await restore(json);
    expect(await getBossPinSalt()).toBe(salt);
    expect(await verifyBossPin('1357')).toBe(true);
  });
});
