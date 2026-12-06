import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { DuplicateIdempotencyKeyError, addRecord, db, newId } from '../db';
import { applySale, applySaleEdit, computeAccountBalances, computeBalances, receiptEditAdjustmentKey } from '../ledger';
import type { CashTransaction, Receipt } from '../types';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

function receiptBase(id: string, total: number): Receipt {
  // Sengaja TANPA editCount — receipt lama dianggap editCount 0.
  return {
    id,
    idempotencyKey: `k_${id}`,
    nomor: `TJ-${id}`,
    tanggal: '2026-12-06T08:00:00+07:00',
    items: [],
    ongkir: 0,
    total,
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

/**
 * Meniru alur handleSaveEdit di app/nota/[id]/page.tsx: hitung penyesuaian
 * (applySaleEdit), naikkan editCount, tulis receipt + penyesuaian dengan
 * kunci adj_<receiptId>_<editCount>_<old>_<new>_<i>.
 */
async function applyEdit(
  receiptId: string,
  oldTotal: number,
  newTotal: number,
  editCount: number,
): Promise<number> {
  const txs = await db.cashTransactions.toArray();
  const adjustments = applySaleEdit({
    oldTotal,
    newTotal,
    metode: 'tunai',
    current: computeAccountBalances(txs),
    relatedReceiptId: receiptId,
  });
  await db.receipts.update(receiptId, { total: newTotal, editCount });
  for (let i = 0; i < adjustments.length; i++) {
    const adj = adjustments[i]!;
    const draft: Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> = adj;
    await addRecord('cashTransactions', {
      ...draft,
      id: newId('tx'),
      idempotencyKey: receiptEditAdjustmentKey(receiptId, editCount, oldTotal, newTotal, i),
      createdBy: 'test',
      createdAt: new Date().toISOString(),
      isDemo: false,
    });
  }
  return adjustments.length;
}

describe('Fix-L — idempotency gap edit nota (counter editCount)', () => {
  it('receiptEditAdjustmentKey memuat editCount dalam format yang benar', () => {
    expect(receiptEditAdjustmentKey('r1', 2, 100000, 150000, 0)).toBe('adj_r1_2_100000_150000_0');
    expect(receiptEditAdjustmentKey('r1', 3, 100000, 150000, 0)).toBe('adj_r1_3_100000_150000_0');
  });

  it('edit 100rb→150rb→100rb→150rb SEMUANYA tercatat; saldo akhir benar', async () => {
    const receiptId = 'r-gap';
    // Penjualan awal 100rb tunai (1 transaksi).
    await addRecord('receipts', receiptBase(receiptId, 100000));
    const sale = applySale({ total: 100000, diterima: 100000, metode: 'tunai', relatedReceiptId: receiptId });
    await addRecord('cashTransactions', {
      ...sale,
      id: newId('tx'),
      idempotencyKey: `sale_${receiptId}`,
      createdBy: 'test',
      createdAt: new Date().toISOString(),
      isDemo: false,
    });

    // Edit 1: 100rb → 150rb (receipt lama tanpa editCount → 0, naik jadi 1).
    let editCount = (await db.receipts.get(receiptId))!.editCount ?? 0;
    expect(editCount).toBe(0);
    editCount += 1;
    expect(await applyEdit(receiptId, 100000, 150000, editCount)).toBe(1);

    // Edit 2: 150rb → 100rb (editCount 2).
    editCount = (await db.receipts.get(receiptId))!.editCount ?? 0;
    editCount += 1;
    expect(await applyEdit(receiptId, 150000, 100000, editCount)).toBe(1);

    // Edit 3: 100rb → 150rb LAGI — dulu tertolak sebagai duplikat, kini tercatat (editCount 3).
    editCount = (await db.receipts.get(receiptId))!.editCount ?? 0;
    editCount += 1;
    expect(await applyEdit(receiptId, 100000, 150000, editCount)).toBe(1);

    // 1 penjualan awal + 3 penyesuaian = 4 transaksi untuk nota ini.
    const txs = (await db.cashTransactions.toArray()).filter((t) => t.relatedReceiptId === receiptId);
    expect(txs).toHaveLength(4);
    expect((await db.receipts.get(receiptId))!.total).toBe(150000);
    expect((await db.receipts.get(receiptId))!.editCount).toBe(3);

    // Saldo akhir benar: 100rb + 50rb − 50rb + 50rb = 150rb di kas utama.
    const balances = computeBalances(await db.cashTransactions.toArray());
    expect(balances.utama).toBe(150000);
    expect(balances.totalToko).toBe(150000);
  });

  it('retry edit yang SAMA (editCount sama) tetap ditolak sebagai duplikat', async () => {
    const receiptId = 'r-retry';
    await addRecord('receipts', receiptBase(receiptId, 100000));
    const sale = applySale({ total: 100000, diterima: 100000, metode: 'tunai', relatedReceiptId: receiptId });
    await addRecord('cashTransactions', {
      ...sale,
      id: newId('tx'),
      idempotencyKey: `sale_${receiptId}`,
      createdBy: 'test',
      createdAt: new Date().toISOString(),
      isDemo: false,
    });

    expect(await applyEdit(receiptId, 100000, 150000, 1)).toBe(1);
    // Ulangi edit yang persis sama (editCount masih 1) → duplikat.
    await expect(applyEdit(receiptId, 100000, 150000, 1)).rejects.toThrow(
      DuplicateIdempotencyKeyError,
    );
    const txs = (await db.cashTransactions.toArray()).filter((t) => t.relatedReceiptId === receiptId);
    expect(txs).toHaveLength(2); // penjualan + 1 penyesuaian saja
    expect(computeBalances(await db.cashTransactions.toArray()).utama).toBe(150000);
  });
});
