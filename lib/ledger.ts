/**
 * lib/ledger.ts — FUNGSI MURNI (tanpa IO, gampang di-test).
 *
 * Aturan ledger Nota TJ:
 * - Semua nominal integer rupiah.
 * - Penjualan TUNAI: kas utama += total (BUKAN += diterima; kembalian dicatat terpisah).
 * - Penjualan TRANSFER/QRIS: kas fisik += 0 (uang masuk rekening, bukan laci).
 * - Transfer internal (utama <-> kembalian): total toko TIDAK berubah.
 * - Penyerahan ke bos: kas berkurang, catat penerima.
 * - Invarian: totalToko = utama + kembalian + kecil.
 * - Saldo tidak boleh negatif tanpa alasan -> lempar Error.
 */
import type { CashAccount, CashTransaction, PaymentMethod } from './types';
import { tanggalWIB } from './format';

export interface Balances {
  utama: number;
  kembalian: number;
  kecil: number;
  totalToko: number;
  totalTunai: number;
  totalTransfer: number;
  totalQris: number;
  totalPengeluaran: number;
  totalKeBos: number;
  totalKembalianPelanggan: number;
  totalPenjualan: number;
  jumlahTransaksi: number;
}

export const EMPTY_BALANCES: Balances = {
  utama: 0,
  kembalian: 0,
  kecil: 0,
  totalToko: 0,
  totalTunai: 0,
  totalTransfer: 0,
  totalQris: 0,
  totalPengeluaran: 0,
  totalKeBos: 0,
  totalKembalianPelanggan: 0,
  totalPenjualan: 0,
  jumlahTransaksi: 0,
};

function assertInt(n: number, field: string): void {
  if (!Number.isInteger(n)) throw new Error(`${field} harus integer rupiah, dapat: ${n}`);
}

function assertNonNegative(n: number, field: string): void {
  assertInt(n, field);
  if (n < 0) throw new Error(`${field} tidak boleh negatif: ${n}`);
}

/**
 * Hitung semua saldo dari daftar transaksi ledger.
 * Melempar Error bila ada saldo akun yang negatif (data korup / urutan salah).
 */
export function computeBalances(transactions: CashTransaction[]): Balances {
  const b: Balances = { ...EMPTY_BALANCES };
  for (const tx of transactions) {
    // Efek pada akun
    if (tx.account) {
      b[tx.account] += tx.amount;
    }
    if (tx.type === 'transfer_internal' && tx.fromAccount && tx.toAccount) {
      b[tx.fromAccount] -= tx.amount;
      b[tx.toAccount] += tx.amount;
    }
    // Agregat penjualan
    if (tx.type === 'sale') {
      const total = tx.saleTotal ?? 0;
      b.totalPenjualan += total;
      b.jumlahTransaksi += 1;
      if (tx.method === 'tunai') b.totalTunai += total;
      if (tx.method === 'transfer') b.totalTransfer += total;
      if (tx.method === 'qris') b.totalQris += total;
      b.totalKembalianPelanggan += tx.changeGiven ?? 0;
    }
    if (tx.type === 'expense') b.totalPengeluaran += Math.abs(tx.amount);
    if (tx.type === 'handover') b.totalKeBos += Math.abs(tx.amount);
    // Pembatalan penyerahan: kas kembali ke akun asal (amount positif, efek
    // akun sudah ditangani di atas) DAN totalKeBos berkurang — sehingga
    // balances.totalKeBos == Σ handovers aktif (tanpa yang dibatalkan).
    if (tx.type === 'handover_cancel') b.totalKeBos -= Math.abs(tx.amount);
  }
  b.totalToko = b.utama + b.kembalian + b.kecil;
  if (b.utama < 0 || b.kembalian < 0 || b.kecil < 0) {
    throw new Error(
      `Saldo negatif terdeteksi (utama=${b.utama}, kembalian=${b.kembalian}, kecil=${b.kecil})`,
    );
  }
  return b;
}

/** Saldo per akun saja (tanpa agregat) — dipakai validasi sebelum menulis transaksi. */
export function computeAccountBalances(transactions: CashTransaction[]): Record<CashAccount, number> {
  const acc: Record<CashAccount, number> = { utama: 0, kembalian: 0, kecil: 0 };
  for (const tx of transactions) {
    if (tx.account) acc[tx.account] += tx.amount;
    if (tx.type === 'transfer_internal' && tx.fromAccount && tx.toAccount) {
      acc[tx.fromAccount] -= tx.amount;
      acc[tx.toAccount] += tx.amount;
    }
  }
  return acc;
}

export interface SaleInput {
  total: number;
  diterima: number;
  metode: PaymentMethod;
  relatedReceiptId?: string;
  relatedReceiptNumber?: string;
}

/**
 * Bangun transaksi ledger untuk satu penjualan (BELUM disimpan ke DB).
 * - Tunai: kas utama += total; kembalian = diterima - total (harus >= 0).
 * - Transfer/QRIS: kas fisik += 0; diterima diabaikan (harus == total bila diisi).
 * Mengembalikan SATU CashTransaction (tanpa id — id diisi saat insert via db.addRecord).
 */
export function applySale(input: SaleInput): Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> {
  assertNonNegative(input.total, 'total');
  if (input.total === 0) throw new Error('total penjualan harus > 0');
  assertNonNegative(input.diterima, 'diterima');
  if (input.metode === 'tunai') {
    if (input.diterima < input.total) {
      throw new Error(`Uang diterima (${input.diterima}) kurang dari total (${input.total})`);
    }
    return {
      type: 'sale',
      account: 'utama',
      amount: input.total,
      saleTotal: input.total,
      received: input.diterima,
      changeGiven: input.diterima - input.total,
      method: 'tunai',
      relatedReceiptId: input.relatedReceiptId,
      relatedReceiptNumber: input.relatedReceiptNumber,
    };
  }
  // transfer / qris: tidak ada kas fisik yang bergerak
  return {
    type: 'sale',
    account: null,
    amount: 0,
    saleTotal: input.total,
    received: input.total,
    changeGiven: 0,
    method: input.metode,
    relatedReceiptId: input.relatedReceiptId,
    relatedReceiptNumber: input.relatedReceiptNumber,
  };
}

export interface ExpenseInput {
  account: CashAccount;
  amount: number; // positif
  kategori: string;
  catatan?: string;
}

/** Pengeluaran: akun berkurang. Lempar bila saldo tidak cukup. */
export function applyExpense(
  current: Record<CashAccount, number>,
  input: ExpenseInput,
): Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> {
  assertNonNegative(input.amount, 'amount pengeluaran');
  if (input.amount === 0) throw new Error('pengeluaran harus > 0');
  if (!input.kategori.trim()) throw new Error('kategori pengeluaran wajib diisi');
  if (current[input.account] - input.amount < 0) {
    throw new Error(
      `Saldo ${input.account} tidak cukup: ${current[input.account]} - ${input.amount}`,
    );
  }
  return {
    type: 'expense',
    account: input.account,
    amount: -input.amount,
    kategori: input.kategori,
    catatan: input.catatan,
  };
}

export interface TransferInternalInput {
  from: CashAccount;
  to: CashAccount;
  amount: number; // positif
  catatan?: string;
}

/**
 * Pindah dana antar akun. Total toko TIDAK berubah.
 * Mengembalikan SATU transaksi dengan fromAccount/toAccount (computeBalances
 * mengurai kedua kakinya). transferGroupId diisi pemanggil bila perlu jejak ganda.
 */
export function applyTransferInternal(
  current: Record<CashAccount, number>,
  input: TransferInternalInput,
): Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> {
  assertNonNegative(input.amount, 'amount transfer');
  if (input.amount === 0) throw new Error('jumlah transfer harus > 0');
  if (input.from === input.to) throw new Error('akun asal dan tujuan tidak boleh sama');
  if (current[input.from] - input.amount < 0) {
    throw new Error(
      `Saldo ${input.from} tidak cukup: ${current[input.from]} - ${input.amount}`,
    );
  }
  return {
    type: 'transfer_internal',
    account: null,
    amount: input.amount,
    fromAccount: input.from,
    toAccount: input.to,
    catatan: input.catatan,
  };
}

export interface HandoverInput {
  amount: number; // positif
  penerima: string;
  fromAccount?: CashAccount; // default 'utama'
  catatan?: string;
}

/** Penyerahan uang ke bos: kas berkurang, catat penerima. */
export function applyHandover(
  current: Record<CashAccount, number>,
  input: HandoverInput,
): Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> {
  const from = input.fromAccount ?? 'utama';
  assertNonNegative(input.amount, 'amount penyerahan');
  if (input.amount === 0) throw new Error('jumlah penyerahan harus > 0');
  if (!input.penerima.trim()) throw new Error('nama penerima (bos) wajib diisi');
  if (current[from] - input.amount < 0) {
    throw new Error(`Saldo ${from} tidak cukup: ${current[from]} - ${input.amount}`);
  }
  return {
    type: 'handover',
    account: from,
    amount: -input.amount,
    penerima: input.penerima,
    catatan: input.catatan,
  };
}

/** Saldo awal toko (modal awal). */
export function applyOpening(
  account: CashAccount,
  amount: number,
): Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> {
  assertNonNegative(amount, 'saldo awal');
  if (amount === 0) throw new Error('saldo awal harus > 0');
  return { type: 'opening', account, amount, catatan: 'Saldo awal toko' };
}

export interface SaleEditInput {
  oldTotal: number;
  newTotal: number;
  /** Metode BARU (setelah edit). */
  metode: PaymentMethod;
  /** Metode LAMA (sebelum edit) — bila berbeda dari `metode`, kas dibalikkan
   *  penuh: tunai lama dibatalkan dari kas, tunai baru masuk ke kas. */
  oldMetode?: PaymentMethod;
  /** Akun kas yang dipakai untuk penyesuaian tunai (default 'utama'). */
  akun?: CashAccount;
  /** Saldo akun saat ini — WAJIB diisi bila penyesuaian bisa negatif
   *  (delta negatif / pembalikan tunai lama); tanpa ini, saldo tak cukup
   *  TIDAK bisa dicek di sini dan computeBalances akan menolaknya belakangan. */
  current?: Record<CashAccount, number>;
  relatedReceiptId?: string;
  relatedReceiptNumber?: string;
}

type TxDraft = Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'>;

/**
 * Bangun transaksi penyesuaian ledger untuk EDIT nota (BELUM disimpan ke DB).
 *
 * - TUNAI, metode sama: delta = newTotal - oldTotal.
 *   delta > 0 → cash_in sebesar delta; delta < 0 → cash_out sebesar |delta|
 *   (lempar Error bila saldo akun tak cukup); delta 0 → [] (tak ada yang diubah).
 * - TRANSFER/QRIS, metode sama: kas fisik TIDAK bergerak. Tetap dikembalikan
 *   SATU transaksi penyesuaian amount 0 (account null) dengan keterangan,
 *   agar perubahan total tetap terlacak di laporan/aktivitas — KEPUTUSAN:
 *   jejak nol-rupiah lebih baik daripada diam-diam tanpa jejak, karena bos
 *   harus bisa melihat bahwa total nota berubah walau kas tak bergerak.
 *   Bila delta 0 (total tak berubah) → [].
 * - METODE BERUBAH (tunai ↔ transfer/qris): penjualan lama dibalikkan penuh
 *   dari kas (tunai lama → cash_out oldTotal; transfer/qris lama tak
 *   menyentuh kas), lalu penjualan baru dicatat (tunai baru → cash_in
 *   newTotal; transfer/qris baru → jejak amount 0).
 *
 * CATATAN: penyesuaian memakai tipe cash_in/cash_out (bukan 'sale'), jadi
 * agregat totalPenjualan/totalTunai/totalTransfer di computeBalances TIDAK
 * berubah oleh edit — yang berubah hanya saldo kas. Total nota yang benar
 * tetap terbaca dari tabel receipts (nomor nota + total terbaru).
 */
export function applySaleEdit(input: SaleEditInput): TxDraft[] {
  assertNonNegative(input.oldTotal, 'oldTotal');
  assertNonNegative(input.newTotal, 'newTotal');
  const akun = input.akun ?? 'utama';
  const oldMetode = input.oldMetode ?? input.metode;
  const delta = input.newTotal - input.oldTotal;
  const base = {
    method: input.metode,
    relatedReceiptId: input.relatedReceiptId,
    relatedReceiptNumber: input.relatedReceiptNumber,
  };
  const note = (oldTotal: number, newTotal: number) =>
    `Penyesuaian edit nota ${input.relatedReceiptNumber ?? ''} (total ${oldTotal} → ${newTotal})`.trim();

  function assertCashEnough(account: CashAccount, keluar: number): void {
    if (input.current && input.current[account] - keluar < 0) {
      throw new Error(
        `Saldo ${account} tidak cukup untuk penyesuaian edit: ${input.current[account]} - ${keluar}`,
      );
    }
  }

  // --- Metode berubah: balikkan penjualan lama, lalu catat penjualan baru.
  if (oldMetode !== input.metode) {
    const out: TxDraft[] = [];
    if (oldMetode === 'tunai' && input.oldTotal > 0) {
      assertCashEnough(akun, input.oldTotal);
      out.push({
        type: 'cash_out',
        account: akun,
        amount: -input.oldTotal,
        method: oldMetode,
        relatedReceiptId: input.relatedReceiptId,
        relatedReceiptNumber: input.relatedReceiptNumber,
        catatan: `${note(input.oldTotal, input.newTotal)} — metode lama tunai dibalikkan dari kas`,
      });
    }
    if (input.metode === 'tunai') {
      if (input.newTotal > 0) {
        out.push({
          type: 'cash_in',
          account: akun,
          amount: input.newTotal,
          ...base,
          catatan: `${note(input.oldTotal, input.newTotal)} — metode baru tunai masuk kas`,
        });
      }
    } else if (input.newTotal > 0 || input.oldTotal > 0) {
      // Transfer/QRIS baru: kas fisik 0, tapi jejak perubahan tetap ada.
      out.push({
        type: 'cash_in',
        account: null,
        amount: 0,
        ...base,
        catatan: `${note(input.oldTotal, input.newTotal)} — transfer/qris, kas fisik tidak berubah`,
      });
    }
    return out;
  }

  // --- Metode sama.
  if (delta === 0) return [];
  if (input.metode === 'tunai') {
    if (delta < 0) assertCashEnough(akun, -delta);
    return [
      {
        type: delta > 0 ? 'cash_in' : 'cash_out',
        account: akun,
        amount: delta,
        ...base,
        catatan: note(input.oldTotal, input.newTotal),
      },
    ];
  }
  // Transfer/QRIS: kas fisik delta 0, tapi tetap 1 jejak amount 0.
  return [
    {
      type: 'cash_in',
      account: null,
      amount: 0,
      ...base,
      catatan: `${note(input.oldTotal, input.newTotal)} — transfer/qris, kas fisik tidak berubah`,
    },
  ];
}

/**
 * Kunci idempotensi penyesuaian edit nota — DETERMINISTIK per edit.
 * Format: adj_<receiptId>_<editCount>_<totalLama>_<totalBaru>_<indeks>.
 *
 * editCount naik tiap edit yang menghasilkan penyesuaian (total/metode
 * berubah), jadi transisi yang persis sama dan berulang
 * (100rb→150rb→100rb→150rb) TIDAK lagi tertolak sebagai duplikat — tiap
 * edit punya editCount berbeda. Retry edit yang SAMA (editCount sama)
 * tetap ditolak sebagai duplikat. Receipt lama tanpa editCount dianggap 0
 * (pemanggil memakai `receipt.editCount ?? 0`).
 */
export function receiptEditAdjustmentKey(
  receiptId: string,
  editCount: number,
  oldTotal: number,
  newTotal: number,
  index: number,
): string {
  return `adj_${receiptId}_${editCount}_${oldTotal}_${newTotal}_${index}`;
}

export interface HandoverCancelInput {
  amount: number; // positif — sama dengan handover yang dibatalkan
  fromAccount: CashAccount; // kas asal (umumnya 'utama')
  penerima: string;
  relatedHandoverId?: string;
  catatan?: string;
}

/**
 * Bangun transaksi pembatalan penyerahan ke bos (BELUM disimpan ke DB).
 * Uang kembali ke kas asal (amount POSITIF) dan bertipe 'handover_cancel'
 * supaya computeBalances mengurangi totalKeBos sebesar amount — sehingga
 * balances.totalKeBos == Σ handovers aktif. Handler wajib juga menandai
 * Handover.status = 'dibatalkan' + logAudit (lihat app/bos/page.tsx).
 */
export function applyHandoverCancel(input: HandoverCancelInput): TxDraft {
  assertNonNegative(input.amount, 'amount pembatalan');
  if (input.amount === 0) throw new Error('jumlah pembatalan harus > 0');
  return {
    type: 'handover_cancel',
    account: input.fromAccount,
    amount: input.amount,
    penerima: input.penerima,
    catatan:
      input.catatan ??
      `Pembatalan penyerahan ke ${input.penerima} (${input.amount}) — uang kembali ke kas`,
  };
}

/**
 * Nomor nota berikutnya: 'TJ-YYYYMMDD-####'.
 * `date` = tanggal transaksi (default sekarang, WIB).
 * `existingNumbers` = nomor-nomor yang sudah ada pada tanggal itu.
 */
export function nextReceiptNumber(date: Date = new Date(), existingNumbers: string[] = []): string {
  const ymd = tanggalWIB(date).replace(/-/g, ''); // YYYYMMDD
  const prefix = `TJ-${ymd}-`;
  let max = 0;
  for (const n of existingNumbers) {
    if (n.startsWith(prefix)) {
      const seq = Number(n.slice(prefix.length));
      if (Number.isInteger(seq) && seq > max) max = seq;
    }
  }
  return `${prefix}${String(max + 1).padStart(4, '0')}`;
}
