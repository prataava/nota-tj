import { describe, expect, it } from 'vitest';
import { computeReport, verifyDemoReport } from '../reports';
import { buildDemoSeed, DEMO_EXPECTED } from '../seed';
import type { CashTransaction } from '../types';

describe('FIX2-C — verifyDemoReport 12 checks', () => {
  it('checklist lengkap 12/12 dan semuanya lolos pada seed demo', () => {
    const { cashTransactions } = buildDemoSeed();
    const v = verifyDemoReport(cashTransactions);
    expect(v.dataDitemukan).toBe(true);
    expect(v.checks).toHaveLength(12);
    expect(v.semuaLolos).toBe(true);
    const byLabel = new Map(v.checks.map((c) => [c.label, c]));
    // 3 checks yang dulu hilang:
    expect(byLabel.get('Penjualan QRIS')).toMatchObject({
      diharapkan: DEMO_EXPECTED.totalQris,
      aktual: 0,
      lolos: true,
    });
    expect(byLabel.get('Kas kecil')).toMatchObject({
      diharapkan: DEMO_EXPECTED.kecil,
      aktual: 0,
      lolos: true,
    });
    expect(byLabel.get('Jumlah transaksi')).toMatchObject({
      diharapkan: DEMO_EXPECTED.jumlahTransaksi,
      aktual: 3,
      lolos: true,
    });
  });
});

describe('FIX2-C — computeReport: opening di tanggal mulai periode', () => {
  it('laporan harian 6 Des 2026: pembukaan Rp1.000.000, penutupan tetap Rp960.000', () => {
    const { cashTransactions } = buildDemoSeed();
    const s = computeReport(cashTransactions, { start: '2026-12-06', end: '2026-12-06' });
    expect(s.saldoPembukaan).toBe(1000000);
    expect(s.saldoPembukaanUtama).toBe(1000000);
    expect(s.saldoPembukaanKembalian).toBe(0);
    expect(s.saldoPembukaanKecil).toBe(0);
    expect(s.saldoPenutupan).toBe(960000);
    expect(s.saldoPenutupanUtama).toBe(860000);
    expect(s.saldoPenutupanKembalian).toBe(100000);
    expect(s.saldoPenutupanKecil).toBe(0);
    // Angka lain tidak berubah:
    expect(s.totalPenjualan).toBe(945000);
    expect(s.totalTunai).toBe(495000);
    expect(s.totalTransfer).toBe(450000);
    expect(s.totalQris).toBe(0);
    expect(s.totalPengeluaran).toBe(35000);
    expect(s.totalKeBos).toBe(500000);
    expect(s.totalKembalianPelanggan).toBe(205000);
    expect(s.jumlahTransaksi).toBe(3);
    // 'opening' bukan lagi transaksi periode → aktivitas 7 → 6.
    expect(s.jumlahAktivitas).toBe(6);
  });

  it('opening SEBELUM periode tetap dihitung sebagai pembukaan (regresi)', () => {
    const { cashTransactions } = buildDemoSeed();
    // Periode 7 Des: tidak ada transaksi; semua 7 tx demo jatuh sebelum periode.
    const s = computeReport(cashTransactions, { start: '2026-12-07', end: '2026-12-07' });
    expect(s.saldoPembukaan).toBe(960000);
    expect(s.saldoPenutupan).toBe(960000);
    expect(s.jumlahAktivitas).toBe(0);
  });

  it('opening di DALAM periode tapi BUKAN tanggal mulai tetap transaksi periode (batas spek)', () => {
    const txs: CashTransaction[] = [
      {
        id: 't-open',
        idempotencyKey: 'k-open',
        createdBy: 'test',
        createdAt: '2026-12-06T07:00:00+07:00',
        isDemo: false,
        type: 'opening',
        account: 'utama',
        amount: 1000000,
      },
    ];
    // Periode mulai 5 Des — opening 6 Des bukan tanggal mulai.
    const s = computeReport(txs, { start: '2026-12-05', end: '2026-12-07' });
    expect(s.saldoPembukaan).toBe(0);
    expect(s.saldoPenutupan).toBe(1000000);
    expect(s.jumlahAktivitas).toBe(1);
  });
});
