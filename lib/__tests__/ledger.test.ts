import { describe, expect, it } from 'vitest';
import { computeBalances, applyExpense, applyHandover, applySale, applyTransferInternal, nextReceiptNumber } from '../ledger';
import { buildDemoSeed, DEMO_EXPECTED, verifyDemoBalances } from '../seed';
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

describe('computeBalances — skenario demo Rp960.000', () => {
  it('angka akhir HARUS cocok persis', () => {
    const b = verifyDemoBalances();
    expect(b.utama).toBe(DEMO_EXPECTED.utama);
    expect(b.kembalian).toBe(DEMO_EXPECTED.kembalian);
    expect(b.kecil).toBe(DEMO_EXPECTED.kecil);
    expect(b.totalToko).toBe(DEMO_EXPECTED.totalToko);
    expect(b.totalTunai).toBe(DEMO_EXPECTED.totalTunai);
    expect(b.totalTransfer).toBe(DEMO_EXPECTED.totalTransfer);
    expect(b.totalQris).toBe(DEMO_EXPECTED.totalQris);
    expect(b.totalPengeluaran).toBe(DEMO_EXPECTED.totalPengeluaran);
    expect(b.totalKeBos).toBe(DEMO_EXPECTED.totalKeBos);
    expect(b.totalKembalianPelanggan).toBe(DEMO_EXPECTED.totalKembalianPelanggan);
    expect(b.totalPenjualan).toBe(DEMO_EXPECTED.totalPenjualan);
    expect(b.jumlahTransaksi).toBe(DEMO_EXPECTED.jumlahTransaksi);
    // Invarian
    expect(b.totalToko).toBe(b.utama + b.kembalian + b.kecil);
  });

  it('seed berisi transaksi yang benar', () => {
    const { cashTransactions } = buildDemoSeed();
    expect(cashTransactions).toHaveLength(7);
    expect(cashTransactions.filter((t) => t.type === 'sale')).toHaveLength(3);
    // FIX: transaksi penjualan demo dibuat staff Andi — createdBy-nya
    // demo-andi (bukan demo-bos) agar muncul di /aktivitas milik-sendiri.
    // Nominal/tanggal/jumlah transaksi TIDAK berubah.
    const sales = cashTransactions.filter((t) => t.type === 'sale');
    expect(sales.every((t) => t.createdBy === 'demo-andi')).toBe(true);
    expect(sales.map((t) => t.relatedReceiptId).sort()).toEqual(['demo-r1', 'demo-r2', 'demo-r3']);
    // Aksi bos / toko tetap demo-bos.
    const nonSales = cashTransactions.filter((t) => t.type !== 'sale');
    expect(nonSales.every((t) => t.createdBy === 'demo-bos')).toBe(true);
    // Feed aktivitas staff Andi kini berisi 3 entri penjualan (bukan 0).
    const feed = buildActivityFeed(cashTransactions, []);
    expect(feed.filter((e) => e.createdBy === 'demo-andi')).toHaveLength(3);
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
