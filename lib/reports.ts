/**
 * lib/reports.ts — agregasi LAPORAN murni (tanpa IO, gampang di-test).
 *
 * Dipakai halaman Laporan (rekap periode + rekonsiliasi kas) dan Aktivitas
 * (running balance saldo sebelum/sesudah per transaksi).
 *
 * Aturan:
 * - Semua nominal integer rupiah.
 * - Periode dibandingkan dalam tanggal WIB ("YYYY-MM-DD") dari createdAt.
 * - Saldo pembukaan = saldo akun dari transaksi SEBELUM periode, DITAMBAH
 *   transaksi bertipe 'opening' yang tanggal WIB-nya sama dengan tanggal
 *   mulai periode (saldo awal toko dicatat pada hari pertama periode itu
 *   sendiri, mis. 6 Des 07:00 untuk laporan harian 6 Des — bukan transaksi
 *   dalam periode).
 * - Saldo penutupan = pembukaan + delta akun transaksi DALAM periode.
 * - Transfer internal TIDAK mengubah total toko (delta total = 0).
 * - Penjualan transfer/qris TIDAK menambah kas fisik (delta total = 0),
 *   tapi tetap masuk total penjualan.
 */
import { DEMO_EXPECTED } from './seed';
import { tanggalWIB } from './format';
import type { AuditLog, CashAccount, CashTransaction, PaymentMethod } from './types';

export type ReportPreset = 'harian' | 'mingguan' | 'bulanan' | 'kustom';

export interface ReportPeriod {
  start: string; // 'YYYY-MM-DD' (WIB, inklusif)
  end: string; // 'YYYY-MM-DD' (WIB, inklusif)
}

export interface ReportSummary {
  period: ReportPeriod;
  /** Saldo akun di AWAL periode (sebelum transaksi pertama periode). */
  saldoPembukaan: number;
  saldoPembukaanUtama: number;
  saldoPembukaanKembalian: number;
  saldoPembukaanKecil: number;
  /** Saldo akun di AKHIR periode. */
  saldoPenutupan: number;
  saldoPenutupanUtama: number;
  saldoPenutupanKembalian: number;
  saldoPenutupanKecil: number;
  totalPenjualan: number;
  totalTunai: number;
  totalTransfer: number;
  totalQris: number;
  totalKembalianPelanggan: number;
  totalPengeluaran: number;
  totalKeBos: number;
  /** Uang masih di toko = saldo penutupan (total toko). */
  totalDiToko: number;
  jumlahTransaksi: number; // jumlah penjualan
  jumlahAktivitas: number; // semua transaksi ledger dalam periode
}

/** Rentang tanggal (WIB) untuk preset, relatif terhadap tanggal acuan. */
export function periodRange(preset: Exclude<ReportPreset, 'kustom'>, ref: Date = new Date()): ReportPeriod {
  const today = tanggalWIB(ref);
  if (preset === 'harian') return { start: today, end: today };
  if (preset === 'mingguan') {
    const d = new Date(ref.getTime() - 6 * 24 * 60 * 60 * 1000);
    return { start: tanggalWIB(d), end: today };
  }
  // bulanan: tanggal 1 bulan ini (WIB) s.d. hari ini
  const [y, m] = today.split('-').map(Number);
  const start = `${y}-${String(m).padStart(2, '0')}-01`;
  return { start, end: today };
}

/** Tanggal WIB ('YYYY-MM-DD') dari sebuah transaksi. */
export function txDateWIB(tx: CashTransaction): string {
  return tanggalWIB(new Date(tx.createdAt));
}

/** Filter transaksi ke dalam periode (inklusif, tanggal WIB). */
export function filterByPeriod(txs: CashTransaction[], period: ReportPeriod): CashTransaction[] {
  return txs.filter((tx) => {
    const d = txDateWIB(tx);
    return d >= period.start && d <= period.end;
  });
}

export function filterByStaff(txs: CashTransaction[], staffId: string | null): CashTransaction[] {
  if (!staffId) return txs;
  return txs.filter((tx) => tx.createdBy === staffId);
}

export function filterByMethod(txs: CashTransaction[], method: PaymentMethod | null): CashTransaction[] {
  if (!method) return txs;
  return txs.filter((tx) => tx.type === 'sale' && tx.method === method);
}

/**
 * Delta per akun dari SATU transaksi (tanpa mengubah total toko untuk
 * transfer internal / penjualan non-tunai).
 */
export function accountDelta(tx: CashTransaction): Record<CashAccount, number> {
  const d: Record<CashAccount, number> = { utama: 0, kembalian: 0, kecil: 0 };
  if (tx.type === 'transfer_internal' && tx.fromAccount && tx.toAccount) {
    d[tx.fromAccount] -= tx.amount;
    d[tx.toAccount] += tx.amount;
    return d;
  }
  if (tx.account) d[tx.account] += tx.amount;
  return d;
}

/** Delta TOTAL TOKO dari satu transaksi (0 untuk transfer internal & non-tunai). */
export function totalDelta(tx: CashTransaction): number {
  if (tx.type === 'transfer_internal') return 0;
  if (!tx.account) return 0;
  return tx.amount;
}

function sumAccounts(acc: Record<CashAccount, number>): number {
  return acc.utama + acc.kembalian + acc.kecil;
}

/** Hitung rekap laporan untuk satu periode dari SEMUA transaksi ledger.
 * Pengecualian: transaksi 'opening' yang tanggal WIB-nya SAMA DENGAN tanggal
 * mulai periode dihitung sebagai SALDO PEMBUKAAN (bukan transaksi periode),
 * supaya laporan harian di hari saldo awal dicatat menampilkan pembukaan
 * yang benar (mis. Rp1.000.000 pada 6 Des 2026, bukan Rp0). */
export function computeReport(allTxs: CashTransaction[], period: ReportPeriod): ReportSummary {
  const opening: Record<CashAccount, number> = { utama: 0, kembalian: 0, kecil: 0 };
  const periodTxs: CashTransaction[] = [];
  for (const tx of allTxs) {
    const d = txDateWIB(tx);
    // 'opening' di tanggal mulai periode = saldo pembukaan, bukan aktivitas
    // periode (jumlahAktivitas ikut berkurang 1 — konsekuensi yang dimaksud).
    if (d < period.start || (tx.type === 'opening' && d === period.start)) {
      const delta = accountDelta(tx);
      opening.utama += delta.utama;
      opening.kembalian += delta.kembalian;
      opening.kecil += delta.kecil;
    } else if (d <= period.end) {
      periodTxs.push(tx);
    }
  }

  const closing = { ...opening };
  let totalPenjualan = 0;
  let totalTunai = 0;
  let totalTransfer = 0;
  let totalQris = 0;
  let totalKembalianPelanggan = 0;
  let totalPengeluaran = 0;
  let totalKeBos = 0;
  let jumlahTransaksi = 0;

  for (const tx of periodTxs) {
    const delta = accountDelta(tx);
    closing.utama += delta.utama;
    closing.kembalian += delta.kembalian;
    closing.kecil += delta.kecil;
    if (tx.type === 'sale') {
      const total = tx.saleTotal ?? 0;
      totalPenjualan += total;
      jumlahTransaksi += 1;
      if (tx.method === 'tunai') totalTunai += total;
      if (tx.method === 'transfer') totalTransfer += total;
      if (tx.method === 'qris') totalQris += total;
      totalKembalianPelanggan += tx.changeGiven ?? 0;
    }
    if (tx.type === 'expense') totalPengeluaran += Math.abs(tx.amount);
    if (tx.type === 'handover') totalKeBos += Math.abs(tx.amount);
    if (tx.type === 'handover_cancel') totalKeBos -= Math.abs(tx.amount);
  }

  const saldoPembukaan = sumAccounts(opening);
  const saldoPenutupan = sumAccounts(closing);
  return {
    period,
    saldoPembukaan,
    saldoPembukaanUtama: opening.utama,
    saldoPembukaanKembalian: opening.kembalian,
    saldoPembukaanKecil: opening.kecil,
    saldoPenutupan,
    saldoPenutupanUtama: closing.utama,
    saldoPenutupanKembalian: closing.kembalian,
    saldoPenutupanKecil: closing.kecil,
    totalPenjualan,
    totalTunai,
    totalTransfer,
    totalQris,
    totalKembalianPelanggan,
    totalPengeluaran,
    totalKeBos,
    totalDiToko: saldoPenutupan,
    jumlahTransaksi,
    jumlahAktivitas: periodTxs.length,
  };
}

/** Hasil rekonsiliasi kas: hitung fisik vs saldo sistem. */
export interface Reconciliation {
  saldoSistem: number;
  hitungFisik: number;
  selisih: number; // fisik - sistem
  cocok: boolean;
  penjelasan: string;
}

export function reconcileCash(saldoSistem: number, hitungFisik: number): Reconciliation {
  const selisih = hitungFisik - saldoSistem;
  return {
    saldoSistem,
    hitungFisik,
    selisih,
    cocok: selisih === 0,
    penjelasan:
      selisih === 0
        ? 'Cocok — uang fisik sama dengan saldo sistem.'
        : selisih > 0
          ? `Uang fisik LEBIH ${selisih} dari sistem — ada kelebihan kas yang belum tercatat. Periksa kembali hitungan atau cari transaksi yang belum dicatat.`
          : `Uang fisik KURANG ${Math.abs(selisih)} dari sistem — ada kekurangan kas. Periksa kembali hitungan, kembalian yang diberikan, atau pengeluaran yang belum dicatat.`,
  };
}

// ---------------------------------------------------------------------------
// Aktivitas: running balance + label kategori
// ---------------------------------------------------------------------------

export type ActivityCategory =
  | 'sale'
  | 'expense'
  | 'transfer_internal'
  | 'handover'
  | 'handover_cancel'
  | 'opening'
  | 'cash_in'
  | 'cash_out'
  | 'audit';

export interface ActivityEntry {
  id: string;
  kind: 'tx' | 'audit';
  kategori: ActivityCategory;
  /** Label utama, mis. "Penjualan TJ-20261206-0001". */
  label: string;
  detail?: string;
  /** Nominal bertanda (+ masuk, − keluar, 0 tidak ada kas). */
  nominal: number;
  createdAt: string;
  createdBy: string;
  /** Saldo total toko sebelum/sesudah (hanya untuk transaksi ledger). */
  saldoSebelum?: number;
  saldoSesudah?: number;
  /** Status tampilan. */
  status: string;
  relatedReceiptNumber?: string;
  aksi?: string;
}

const CATEGORY_LABEL: Record<Exclude<ActivityCategory, 'audit'>, string> = {
  sale: 'Penjualan',
  expense: 'Pengeluaran',
  transfer_internal: 'Pindah Dana',
  handover: 'Ke Bos',
  handover_cancel: 'Batal Serah',
  opening: 'Saldo Awal',
  cash_in: 'Pemasukan Lain',
  cash_out: 'Pengambilan Lain',
};

export function categoryLabel(kategori: ActivityCategory): string {
  return kategori === 'audit' ? 'Aktivitas Sistem' : CATEGORY_LABEL[kategori];
}

/** Label + nominal tampilan untuk satu transaksi ledger. */
export function describeTransaction(tx: CashTransaction): { label: string; detail?: string; nominal: number } {
  switch (tx.type) {
    case 'sale': {
      const nomor = tx.relatedReceiptNumber ? ` ${tx.relatedReceiptNumber}` : '';
      return {
        label: `Penjualan${nomor}`,
        detail: tx.method === 'tunai' ? `Tunai — diterima ${tx.received ?? 0}, kembalian ${tx.changeGiven ?? 0}` : `Metode ${tx.method ?? '-'}`,
        nominal: tx.account ? tx.amount : 0,
      };
    }
    case 'expense':
      return { label: 'Pengeluaran', detail: tx.kategori ?? tx.catatan, nominal: tx.amount };
    case 'transfer_internal':
      return {
        label: 'Pindah Dana',
        detail: `${tx.fromAccount ?? '?'} → ${tx.toAccount ?? '?'}`,
        nominal: 0,
      };
    case 'handover':
      return { label: 'Penyerahan ke Bos', detail: tx.penerima ? `Penerima: ${tx.penerima}` : tx.catatan, nominal: tx.amount };
    case 'handover_cancel':
      return { label: 'Pembatalan Penyerahan', detail: tx.catatan, nominal: tx.amount };
    case 'opening':
      return { label: 'Saldo Awal', detail: tx.catatan, nominal: tx.amount };
    case 'cash_in':
      return { label: 'Pemasukan Lain', detail: tx.catatan, nominal: tx.amount };
    case 'cash_out':
      return { label: 'Pengambilan Lain', detail: tx.catatan, nominal: tx.amount };
    default:
      return { label: tx.type, detail: tx.catatan, nominal: tx.amount };
  }
}

/**
 * Bangun daftar aktivitas gabungan (ledger + audit) terurut terbaru dulu.
 * Running balance dihitung dari transaksi terurut menaik (saldo sebelum &
 * sesudah per transaksi). Audit log tidak mengubah saldo.
 */
export function buildActivityFeed(
  txs: CashTransaction[],
  audits: AuditLog[],
  opts?: { saldoAwal?: number },
): ActivityEntry[] {
  const sortedAsc = [...txs].sort((a, b) => {
    const c = a.createdAt.localeCompare(b.createdAt);
    return c !== 0 ? c : a.id.localeCompare(b.id);
  });
  let running = opts?.saldoAwal ?? 0;
  const txEntries: ActivityEntry[] = sortedAsc.map((tx) => {
    const sebelum = running;
    running += totalDelta(tx);
    const d = describeTransaction(tx);
    return {
      id: tx.id,
      kind: 'tx',
      kategori: tx.type,
      label: d.label,
      detail: d.detail,
      nominal: d.nominal,
      createdAt: tx.createdAt,
      createdBy: tx.createdBy,
      saldoSebelum: sebelum,
      saldoSesudah: running,
      status: tx.type === 'sale' ? 'Lunas' : 'Tercatat',
      relatedReceiptNumber: tx.relatedReceiptNumber,
    };
  });
  const auditEntries: ActivityEntry[] = audits.map((a) => ({
    id: a.id,
    kind: 'audit',
    kategori: 'audit',
    label: a.aksi,
    detail: a.detail,
    nominal: 0,
    createdAt: a.createdAt,
    createdBy: a.createdBy,
    status: 'Sistem',
    aksi: a.aksi,
  }));
  const all = [...txEntries, ...auditEntries];
  all.sort((a, b) => {
    const c = b.createdAt.localeCompare(a.createdAt);
    return c !== 0 ? c : a.id.localeCompare(b.id);
  });
  return all;
}

// ---------------------------------------------------------------------------
// Verifikasi angka demo (skenario Rp960.000, 6 Des 2026)
// ---------------------------------------------------------------------------

export interface DemoCheck {
  label: string;
  diharapkan: number;
  aktual: number;
  lolos: boolean;
}

export interface DemoVerification {
  tanggal: string;
  checks: DemoCheck[];
  semuaLolos: boolean;
  dataDitemukan: boolean;
}

/**
 * Verifikasi laporan harian 6 Des 2026 terhadap DEMO_EXPECTED dari lib/seed.
 * Dipakai halaman Laporan untuk menampilkan checklist angka demo.
 */
export function verifyDemoReport(allTxs: CashTransaction[], tanggal = '2026-12-06'): DemoVerification {
  const demoTxs = allTxs.filter((tx) => tx.isDemo && txDateWIB(tx) === tanggal);
  // Rekap dihitung HANYA dari transaksi demo agar data produksi di tanggal
  // yang sama tidak mengacaukan pengecekan skenario demo.
  const summary = computeReport(demoTxs, { start: tanggal, end: tanggal });
  const defs: { label: string; diharapkan: number; aktual: number }[] = [
    { label: 'Total penjualan', diharapkan: DEMO_EXPECTED.totalPenjualan, aktual: summary.totalPenjualan },
    { label: 'Penjualan tunai', diharapkan: DEMO_EXPECTED.totalTunai, aktual: summary.totalTunai },
    { label: 'Penjualan transfer', diharapkan: DEMO_EXPECTED.totalTransfer, aktual: summary.totalTransfer },
    { label: 'Penjualan QRIS', diharapkan: DEMO_EXPECTED.totalQris, aktual: summary.totalQris },
    { label: 'Pengeluaran', diharapkan: DEMO_EXPECTED.totalPengeluaran, aktual: summary.totalPengeluaran },
    { label: 'Uang ke bos', diharapkan: DEMO_EXPECTED.totalKeBos, aktual: summary.totalKeBos },
    { label: 'Kembalian pelanggan', diharapkan: DEMO_EXPECTED.totalKembalianPelanggan, aktual: summary.totalKembalianPelanggan },
    { label: 'Saldo penutupan (total toko)', diharapkan: DEMO_EXPECTED.totalToko, aktual: summary.saldoPenutupan },
    { label: 'Kas utama', diharapkan: DEMO_EXPECTED.utama, aktual: summary.saldoPenutupanUtama },
    { label: 'Dana kembalian', diharapkan: DEMO_EXPECTED.kembalian, aktual: summary.saldoPenutupanKembalian },
    { label: 'Kas kecil', diharapkan: DEMO_EXPECTED.kecil, aktual: summary.saldoPenutupanKecil },
    { label: 'Jumlah transaksi', diharapkan: DEMO_EXPECTED.jumlahTransaksi, aktual: summary.jumlahTransaksi },
  ];
  const checks: DemoCheck[] = defs.map((d) => ({ ...d, lolos: d.diharapkan === d.aktual }));
  return {
    tanggal,
    checks,
    semuaLolos: checks.every((c) => c.lolos),
    dataDitemukan: demoTxs.length > 0,
  };
}
