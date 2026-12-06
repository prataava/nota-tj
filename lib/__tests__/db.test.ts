import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  DuplicateIdempotencyKeyError,
  addRecord,
  backup,
  clearDemoData,
  db,
  logAudit,
  restore,
  validateBackupJson,
} from '../db';
import type { CashTransaction, Receipt } from '../types';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function receipt(id: string, isDemo: unknown): Receipt {
  return {
    id,
    idempotencyKey: `k_${id}`,
    nomor: `TJ-${id}`,
    tanggal: '2026-12-06T08:00:00+07:00',
    items: [],
    ongkir: 0,
    total: 1000,
    metode: 'tunai',
    status: 'lunas',
    sumber: 'manual',
    staffId: 'demo-andi',
    staffNama: 'Andi',
    verificationStatus: 'belum_diverifikasi',
    createdBy: 'test',
    createdAt: '2026-12-06T08:00:00+07:00',
    isDemo: isDemo as boolean,
  };
}

function cashTx(id: string, isDemo: unknown): CashTransaction {
  return {
    id,
    idempotencyKey: `k_${id}`,
    type: 'sale',
    account: 'utama',
    amount: 1000,
    createdBy: 'test',
    createdAt: '2026-12-06T08:00:00+07:00',
    isDemo: isDemo as boolean,
  };
}

describe('clearDemoData — hanya isDemo === true (boolean) yang dihapus', () => {
  it('menghapus record true, menyisakan false dan angka 1, di semua tabel', async () => {
    await db.receipts.bulkAdd([
      receipt('r-true', true),
      receipt('r-false', false),
      receipt('r-satu', 1),
    ]);
    await db.cashTransactions.bulkAdd([
      cashTx('t-true', true),
      cashTx('t-false', false),
      cashTx('t-satu', 1),
    ]);
    await db.settings.put({ key: 'demoMode', value: '1' });

    await clearDemoData();

    expect(await db.receipts.toArray()).toHaveLength(2);
    expect((await db.receipts.toArray()).map((r) => r.id).sort()).toEqual(['r-false', 'r-satu']);
    expect(await db.cashTransactions.toArray()).toHaveLength(2);
    expect((await db.cashTransactions.toArray()).map((t) => t.id).sort()).toEqual(['t-false', 't-satu']);
  });

  it('tidak melempar DataError (regresi: .equals(true) dilarang)', async () => {
    await db.receipts.add(receipt('r-true', true));
    await expect(clearDemoData()).resolves.toBeUndefined();
    expect(await db.receipts.count()).toBe(0);
  });

  it('menghapus flag demoMode dan demoSeeded', async () => {
    await db.settings.put({ key: 'demoMode', value: '1' });
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    await db.receipts.add(receipt('r-true', true));
    await clearDemoData();
    expect(await db.settings.get('demoMode')).toBeUndefined();
    expect(await db.settings.get('demoSeeded')).toBeUndefined();
  });

  it('tidak menyentuh settings lain', async () => {
    await db.settings.put({ key: 'demoMode', value: '1' });
    await db.settings.put({ key: 'notifications', value: '1' });
    await clearDemoData();
    expect(await db.settings.get('notifications')).toEqual({ key: 'notifications', value: '1' });
  });
});

describe('addRecord — atomik (cek-duplikat + insert satu transaksi)', () => {
  it('menolak duplikat idempotencyKey berurutan', async () => {
    await addRecord('receipts', receipt('r1', false));
    const dupe = { ...receipt('r3', false), idempotencyKey: 'k_r1' };
    await expect(addRecord('receipts', dupe)).rejects.toThrow(DuplicateIdempotencyKeyError);
    expect(await db.receipts.count()).toBe(1);
  });

  it('race: dua addRecord paralel dengan key sama → satu berhasil, satu DuplicateIdempotencyKeyError', async () => {
    const a = receipt('race-a', false);
    const b = { ...receipt('race-b', false), idempotencyKey: a.idempotencyKey };
    const results = await Promise.allSettled([addRecord('receipts', a), addRecord('receipts', b)]);
    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter(
      (r) => r.status === 'rejected' && (r as PromiseRejectedResult).reason instanceof DuplicateIdempotencyKeyError,
    );
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(await db.receipts.count()).toBe(1);
  });
});

describe('restore — validasi ketat sebelum menulis', () => {
  it('round-trip backup() → restore() memulihkan data', async () => {
    await db.receipts.add(receipt('r1', false));
    await db.settings.put({ key: 'demoMode', value: '1' });
    const json = await backup();
    await db.delete();
    await db.open();
    await restore(json);
    expect(await db.receipts.get('r1')).toBeDefined();
    expect((await db.settings.get('demoMode'))?.value).toBe('1');
  });

  it('menolak app bukan nota-tj', () => {
    expect(() => validateBackupJson(JSON.stringify({ app: 'lain', version: 1, data: {} }))).toThrow(
      /app bukan "nota-tj"/,
    );
  });

  it('menolak version yang tidak ada', () => {
    expect(() => validateBackupJson(JSON.stringify({ app: 'nota-tj', data: {} }))).toThrow(/version tidak ada/);
  });

  it('menolak data bukan objek', () => {
    expect(() =>
      validateBackupJson(JSON.stringify({ app: 'nota-tj', version: 1, data: [] })),
    ).toThrow(/data harus berupa objek/);
    expect(() => validateBackupJson(JSON.stringify({ app: 'nota-tj', version: 1 }))).toThrow(
      /data harus berupa objek/,
    );
  });

  it('menolak tabel bukan array', () => {
    expect(() =>
      validateBackupJson(JSON.stringify({ app: 'nota-tj', version: 1, data: { receipts: {} } })),
    ).toThrow(/tabel "receipts" harus berupa array/);
  });

  it('menolak record bukan objek / tanpa id string', () => {
    expect(() =>
      validateBackupJson(
        JSON.stringify({ app: 'nota-tj', version: 1, data: { receipts: ['bukan-objek'] } }),
      ),
    ).toThrow(/harus berupa objek/);
    expect(() =>
      validateBackupJson(
        JSON.stringify({ app: 'nota-tj', version: 1, data: { receipts: [{ id: 123 }] } }),
      ),
    ).toThrow(/harus punya id string/);
  });

  it('menolak record settings tanpa key/value string', () => {
    expect(() =>
      validateBackupJson(
        JSON.stringify({ app: 'nota-tj', version: 1, data: { settings: [{ key: 'bossPinHash' }] } }),
      ),
    ).toThrow(/record settings harus berupa/);
  });

  it('menolak JSON bukan objek / bukan JSON', () => {
    expect(() => validateBackupJson('bukan json')).toThrow(/bukan JSON yang valid/);
    expect(() => validateBackupJson(JSON.stringify([1, 2, 3]))).toThrow(/harus berupa objek JSON/);
  });

  it('file tidak valid tidak menulis apa pun (data lama utuh)', async () => {
    await db.receipts.add(receipt('r-keep', false));
    const bad = JSON.stringify({ app: 'nota-tj', version: 1, data: { receipts: [{ id: 1 }] } });
    await expect(restore(bad)).rejects.toThrow(/harus punya id string/);
    expect(await db.receipts.get('r-keep')).toBeDefined();
    expect(await db.receipts.count()).toBe(1);
  });

  it('settings.bossPinHash BOLEH ikut ter-restore (backup milik user sendiri)', async () => {
    const { sha256Hex } = await import('../auth');
    const hash = await sha256Hex('987654');
    const json = JSON.stringify({
      app: 'nota-tj',
      version: 1,
      data: { settings: [{ key: 'bossPinHash', value: hash }] },
    });
    await restore(json);
    expect((await db.settings.get('bossPinHash'))?.value).toBe(hash);
  });
});

describe('logAudit — dipakai PinPad untuk gagal PIN / lockout', () => {
  it('menulis entri audit dengan aksi yang diberikan', async () => {
    await logAudit('auth.pin.fail', 'settings', 'demo-andi', { detail: 'Percobaan PIN bos gagal ke-1' });
    const rows = await db.auditLogs.toArray();
    expect(rows).toHaveLength(1);
    const row = rows[0]!;
    expect(row.aksi).toBe('auth.pin.fail');
    expect(row.detail).toBe('Percobaan PIN bos gagal ke-1');
    expect(row.createdBy).toBe('demo-andi');
  });
});
