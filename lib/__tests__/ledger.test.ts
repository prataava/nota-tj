import { describe, expect, it } from 'vitest';
import { computeBalances, applyExpense, applyHandover, applySale, applyTransferInternal, nextReceiptNumber } from '../ledger';
import { SCENARIO_EXPECTED, buildScenarioTxs, verifyScenarioBalances } from './fixtures';
import { buildActivityFeed } from '../reports';
import type { CashTransaction } from '../types';

function tx(partial: Partial<CashTransaction> & { type: CashTransaction['type'] }): CashTransaction {
  return {
    id: `t_${Math.random()}`,
    idempotencyKey: `k_${Math.random()}`,
    createdBy: 'test',
    createdAt: new Date().toISOString(),
    isDemo: false,
    account: null,
    amount: 0,
    ...partial,
  } as CashTransaction;
}

describe('computeBalances — skenario toko Rp960.000', () => {
  it('angka akhir HARUS cocok persis', () => {
    const b = verifyScenarioBalances();
    expect(b.utama).toBe(SCENARIO_EXPECTED.utama);
    expect(b.kembalian).toBe(SCENARIO_EXPECTED.kembalian);
    expect(b.kecil).toBe(SCENARIO_EXPECTED.kecil);
    expect(b.totalToko).toBe(SCENARIO_EXPECTED.totalToko);
    expect(b.totalTunai).toBe(SCENARIO_EXPECTED.totalTunai);
    expect(b.totalTransfer).toBe(SCENARIO_EXPECTED.totalTransfer);
    expect(b.totalQris).toBe(SCENARIO_EXPECTED.totalQris);
    expect(b.totalPengeluaran).toBe(SCENARIO_EXPECTED.totalPengeluaran);
    expect(b.totalKeBos).toBe(SCENARIO_EXPECTED.totalKeBos);
    expect(b.totalKembalianPelanggan).toBe(SCENARIO_EXPECTED.totalKembalianPelanggan);
    expect(b.totalPenjualan).toBe(SCENARIO_EXPECTED.totalPenjualan);
    expect(b.jumlahTransaksi).toBe(SCENARIO_EXPECTED.jumlahTransaksi);
    // Invarian
    expect(b.totalToko).toBe(b.utama + b.kembalian + b.kecil);
  });

  it('fixture berisi transaksi yang benar', () => {
    const cashTransactions = buildScenarioTxs();
    expect(cashTransactions).toHaveLength(7);
    expect(cashTransactions.filter((t) => t.type === 'sale')).toHaveLength(3);
    // Transaksi penjualan dibuat staff Andi — createdBy-nya 'staff-andi'
    // (bukan 'bos') agar muncul di /aktivitas milik-sendiri.
    const sales = cashTransactions.filter((t) => t.type === 'sale');
    expect(sales.every((t) => t.createdBy === 'staff-andi')).toBe(true);
    expect(sales.map((t) => t.relatedReceiptId).sort()).toEqual(['r1', 'r2', 'r3']);
    // Aksi bos / toko tetap 'bos'.
    const nonSales = cashTransactions.filter((t) => t.type !== 'sale');
    expect(nonSales.every((t) => t.createdBy === 'bos')).toBe(true);
    // Feed aktivitas staff Andi berisi 3 entri penjualan (bukan 0).
    const feed = buildActivityFeed(cashTransactions, []);
    expect(feed.filter((e) => e.createdBy === 'staff-andi')).toHaveLength(3);
  });
});

describe('applySale', () => {
  it('tunai: kas += total, BUKAN += diterima', () => {
    const s = applySale({ total: 175000, diterima: 200000, metode: 'tunai' });
    expect(s.amount).toBe(175000);
    expect(s.changeGiven).toBe(25000);
    expect(s.account).toBe('utama');
  });

  it('transfer/qris: kas fisik += 0', () => {
    const s = applySale({ total: 450000, diterima: 450000, metode: 'transfer' });
    expect(s.amount).toBe(0);
    expect(s.account).toBeNull();
    expect(s.saleTotal).toBe(450000);
  });

  it('menolak diterima < total', () => {
    expect(() => applySale({ total: 100000, diterima: 50000, metode: 'tunai' })).toThrow();
  });
});

describe('applyExpense / applyTransferInternal / applyHandover', () => {
  const current = { utama: 100000, kembalian: 50000, kecil: 0 };

  it('pengeluaran mengurangi akun & menolak saldo tidak cukup', () => {
    expect(applyExpense(current, { account: 'utama', amount: 35000, kategori: 'ATK' }).amount).toBe(-35000);
    expect(() => applyExpense(current, { account: 'utama', amount: 200000, kategori: 'ATK' })).toThrow();
  });

  it('transfer internal tidak mengubah total toko', () => {
    const t = applyTransferInternal(current, { from: 'utama', to: 'kembalian', amount: 10000 });
    const after = computeBalances([
      tx({ type: 'opening', account: 'utama', amount: 100000 }),
      tx({ type: 'opening', account: 'kembalian', amount: 50000 }),
      tx({ ...t, id: 'x', idempotencyKey: 'kx' }),
    ]);
    expect(after.totalToko).toBe(150000);
    expect(after.utama).toBe(90000);
    expect(after.kembalian).toBe(60000);
  });

  it('handover mengurangi kas & wajib ada penerima', () => {
    expect(applyHandover(current, { amount: 50000, penerima: 'Bos' }).amount).toBe(-50000);
    expect(() => applyHandover(current, { amount: 50000, penerima: '  ' })).toThrow();
    expect(() => applyHandover(current, { amount: 200000, penerima: 'Bos' })).toThrow();
  });

  it('computeBalances menolak saldo negatif', () => {
    expect(() =>
      computeBalances([tx({ type: 'expense', account: 'utama', amount: -5000 })]),
    ).toThrow(/negatif/);
  });
});

describe('nextReceiptNumber', () => {
  it('format TJ-YYYYMMDD-#### dan naik berurutan', () => {
    const d = new Date('2026-12-06T10:00:00+07:00');
    expect(nextReceiptNumber(d, [])).toBe('TJ-20261206-0001');
    expect(nextReceiptNumber(d, ['TJ-20261206-0001', 'TJ-20261206-0002'])).toBe('TJ-20261206-0003');
    // nomor tanggal lain tidak dihitung
    expect(nextReceiptNumber(d, ['TJ-20261205-0009'])).toBe('TJ-20261206-0001');
  });
});
