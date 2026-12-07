import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DuplicateIdempotencyKeyError, addRecord, db, newId } from '../db';
import type { CashTransaction, Receipt, SyncQueue } from '../types';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function receipt(id: string): Receipt {
  return {
    id,
    idempotencyKey: `k_${id}`,
    nomor: `TJ-${id}`,
    tanggal: '2026-12-06T08:00:00+07:00',
    items: [],
    ongkir: 0,
    total: 100000,
    metode: 'tunai',
    status: 'lunas',
    sumber: 'manual',
    staffId: 'demo-andi',
    staffNama: 'Andi',
    verificationStatus: 'belum_diverifikasi',
    createdBy: 'test',
    createdAt: '2026-12-06T08:00:00+07:00',
    isDemo: false,
  };
}

function cashTx(id: string, key: string): CashTransaction {
  return {
    id,
    idempotencyKey: key,
    type: 'sale',
    account: 'utama',
    amount: 100000,
    saleTotal: 100000,
    method: 'tunai',
    createdBy: 'test',
    createdAt: '2026-12-06T08:00:00+07:00',
    isDemo: false,
  };
}

describe('V5-B2 — addRecord mengantrekan syncQueue dalam transaksi yang sama', () => {
  it('addRecord → antrean berisi 1 entri pending untuk record itu', async () => {
    await addRecord('receipts', receipt('r1'));

    const queue = await db.syncQueue.toArray();
    expect(queue).toHaveLength(1);
    const entry: SyncQueue = queue[0]!;
    expect(entry.status).toBe('pending');
    expect(entry.attempts).toBe(0);
    expect(entry.idempotencyKey).toBe('sync_receipts_k_r1');
    const payload = JSON.parse(entry.payload) as { table: string; recordId: string };
    expect(payload.table).toBe('receipts');
    expect(payload.recordId).toBe('r1');
    expect(entry.createdBy).toBe('test');
    expect(entry.isDemo).toBe(false);
  });

  it('tiap tabel yang ditulis via addRecord ikut mengantre (kas, nota, dsb.)', async () => {
    await addRecord('receipts', receipt('r1'));
    await addRecord('cashTransactions', cashTx('t1', 'k_t1'));
    const queue = await db.syncQueue.toArray();
    expect(queue).toHaveLength(2);
    expect(queue.map((q) => q.idempotencyKey).sort()).toEqual([
      'sync_cashTransactions_k_t1',
      'sync_receipts_k_r1',
    ]);
    expect(queue.every((q) => q.status === 'pending')).toBe(true);
  });

  it('duplikat ditolak → antrean TIDAK bertambah (atomik dengan insert)', async () => {
    await addRecord('receipts', receipt('r1'));
    expect(await db.syncQueue.count()).toBe(1);
    const dupe = { ...receipt('r2'), idempotencyKey: 'k_r1' };
    await expect(addRecord('receipts', dupe)).rejects.toThrow(DuplicateIdempotencyKeyError);
    expect(await db.receipts.count()).toBe(1);
    expect(await db.syncQueue.count()).toBe(1);
  });

  it('race: dua addRecord paralel key sama → 1 record + 1 entri antrean', async () => {
    const a = receipt('race-a');
    const b = { ...receipt('race-b'), idempotencyKey: a.idempotencyKey };
    const results = await Promise.allSettled([addRecord('receipts', a), addRecord('receipts', b)]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.filter((r) => r.status === 'rejected')).toHaveLength(1);
    expect(await db.receipts.count()).toBe(1);
    expect(await db.syncQueue.count()).toBe(1);
  });

  it('addRecord ke syncQueue sendiri TIDAK mengantrekan lagi (tanpa rekursi)', async () => {
    const entry: SyncQueue = {
      id: newId('sync'),
      idempotencyKey: 'manual_q1',
      payload: '{}',
      status: 'pending',
      attempts: 0,
      createdBy: 'test',
      createdAt: new Date().toISOString(),
      isDemo: false,
    };
    await addRecord('syncQueue', entry);
    expect(await db.syncQueue.count()).toBe(1);
  });

  it('record lama ber-flag isDemo true tetap mengantre & TIDAK dihapus (flag legacy diabaikan)', async () => {
    // Mode demo dihapus — tidak ada lagi penghapusan massal. Record lama
    // dengan isDemo true diperlakukan sebagai data biasa.
    await addRecord('receipts', { ...receipt('r-legacy'), isDemo: true });
    expect((await db.syncQueue.toArray())[0]!.isDemo).toBe(true);
    expect(await db.receipts.count()).toBe(1);
    expect(await db.syncQueue.count()).toBe(1);
  });
});
