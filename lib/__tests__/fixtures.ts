// lib/__tests__/fixtures.ts — data uji ledger (BUKAN demo).
//
// Skenario toko 6 Des 2026 (angka yang sama dengan skenario lama, kini
// sebagai record biasa — tanpa mode demo, tanpa isDemo):
//   Saldo awal            1.000.000 (kas utama)
//   Penjualan tunai         175.000 (diterima 200.000, kembalian 25.000)
//   Penjualan tunai         320.000 (diterima 500.000, kembalian 180.000)
//   Penjualan transfer      450.000
//   Operasional             -35.000 (Belanja perlengkapan toko)
//   Pindah dana kembalian   100.000 (utama -> kembalian)
//   Penyerahan ke bos       500.000
// AKHIR: kas utama 860.000, dana kembalian 100.000, TOTAL TOKO 960.000,
// ke bos 500.000, total penjualan 945.000, tunai 495.000, transfer 450.000,
// kembalian pelanggan 205.000.
import { computeBalances } from '../ledger';
import type { CashTransaction } from '../types';

export const SCENARIO_DATE = '2026-12-06';
const iso = (time: string) => `${SCENARIO_DATE}T${time}:00+07:00`;

export const SCENARIO_EXPECTED = {
  utama: 860000,
  kembalian: 100000,
  kecil: 0,
  totalToko: 960000,
  totalTunai: 495000,
  totalTransfer: 450000,
  totalQris: 0,
  totalPengeluaran: 35000,
  totalKeBos: 500000,
  totalKembalianPelanggan: 205000,
  totalPenjualan: 945000,
  jumlahTransaksi: 3,
};

function base(id: string, key: string, createdAt: string, createdBy: string) {
  return { id, idempotencyKey: key, createdBy, createdAt, isDemo: false };
}

/** 7 transaksi kas skenario toko (record biasa, isDemo false). */
export function buildScenarioTxs(): CashTransaction[] {
  return [
    {
      ...base('tx-open', 'tx_opening', iso('07:00'), 'bos'),
      type: 'opening',
      account: 'utama',
      amount: 1000000,
      catatan: 'Saldo awal toko',
    },
    {
      // Penjualan dibuat staff Andi — createdBy 'staff-andi' agar muncul
      // di /aktivitas milik-sendiri staff.
      ...base('tx-s1', 'tx_sale_0001', iso('08:15'), 'staff-andi'),
      type: 'sale',
      account: 'utama',
      amount: 175000,
      saleTotal: 175000,
      received: 200000,
      changeGiven: 25000,
      method: 'tunai',
      relatedReceiptId: 'r1',
      relatedReceiptNumber: 'TJ-20261206-0001',
    },
    {
      ...base('tx-s2', 'tx_sale_0002', iso('10:40'), 'staff-andi'),
      type: 'sale',
      account: 'utama',
      amount: 320000,
      saleTotal: 320000,
      received: 500000,
      changeGiven: 180000,
      method: 'tunai',
      relatedReceiptId: 'r2',
      relatedReceiptNumber: 'TJ-20261206-0002',
    },
    {
      ...base('tx-s3', 'tx_sale_0003', iso('13:20'), 'staff-andi'),
      type: 'sale',
      account: null,
      amount: 0,
      saleTotal: 450000,
      received: 450000,
      changeGiven: 0,
      method: 'transfer',
      relatedReceiptId: 'r3',
      relatedReceiptNumber: 'TJ-20261206-0003',
    },
    {
      ...base('tx-exp', 'tx_expense_1', iso('14:05'), 'bos'),
      type: 'expense',
      account: 'utama',
      amount: -35000,
      kategori: 'Belanja perlengkapan toko',
    },
    {
      ...base('tx-trf', 'tx_transfer_1', iso('15:00'), 'bos'),
      type: 'transfer_internal',
      account: null,
      amount: 100000,
      fromAccount: 'utama',
      toAccount: 'kembalian',
      transferGroupId: 'trf-1',
      catatan: 'Pindah dana kembalian',
    },
    {
      ...base('tx-ho', 'tx_handover_1', iso('17:30'), 'bos'),
      type: 'handover',
      account: 'utama',
      amount: -500000,
      penerima: 'Bos TJ',
      catatan: 'Penyerahan uang ke bos',
    },
  ];
}

/** Saldo skenario lewat ledger murni. */
export function verifyScenarioBalances() {
  return computeBalances(buildScenarioTxs());
}
