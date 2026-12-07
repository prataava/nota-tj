/**
 * Nota TJ — tipe entitas.
 *
 * Aturan global:
 * - Semua nominal adalah INTEGER rupiah (number, bukan float, bukan string).
 * - Waktu disimpan sebagai ISO UTC (string), ditampilkan Asia/Jakarta via lib/format.
 * - Setiap record punya id unik + idempotencyKey + createdBy + createdAt.
 * - Field `isDemo` adalah LEGACY (mode demo dihapus 7 Des 2026): opsional,
 *   TIDAK PERNAH dibaca untuk logika apa pun. Record lama yang masih
 *   membawa isDemo === true diperlakukan sebagai DATA BIASA — tidak
 *   disembunyikan, tidak dihapus, tidak dipisah. Ledger menghitung semua
 *   record tanpa memandang flag ini.
 */

export type Role = 'BOS' | 'STAFF';

export type CashAccount = 'utama' | 'kembalian' | 'kecil';

export type PaymentMethod = 'tunai' | 'transfer' | 'qris';

/** Status verifikasi bos — LAPISAN KEDUA, tidak mengubah ledger. */
export type VerificationStatus = 'belum_diverifikasi' | 'diterima' | 'perlu_perbaikan';

export interface BaseRecord {
  id: string;
  /** Kunci idempotensi: duplikat ditolak di lib/db (addRecord). */
  idempotencyKey: string;
  createdBy: string; // user id
  createdAt: string; // ISO UTC
  updatedAt?: string; // ISO UTC
  /** LEGACY (mode demo dihapus 7 Des 2026): diabaikan sepenuhnya —
   * record lama dengan isDemo true tetap dihitung sebagai data biasa. */
  isDemo?: boolean;
}

export interface User extends BaseRecord {
  nama: string;
  role: Role;
  /** Foto muka staff (dataUrl / path) — dipakai di kartu info staff & verifikasi bos. */
  fotoUrl?: string;
  pinHash?: string; // SHA-256, hanya untuk BOS
  aktif: boolean;
}

export interface Store extends BaseRecord {
  nama: string;
  alamat?: string;
  telepon?: string;
}

export type ReceiptSource = 'scan' | 'manual' | 'digital';
export type ReceiptStatus = 'lunas' | 'belum_lunas' | 'batal';

export interface ReceiptItem {
  id: string;
  nama: string;
  qty: number;
  hargaSatuan: number; // integer rupiah
  jumlah: number; // qty * hargaSatuan, integer rupiah
  /** true bila OCR ragu membaca baris ini (mis. varian warna belum pasti). */
  lowConfidence?: boolean;
  catatan?: string;
}

export interface Receipt extends BaseRecord {
  nomor: string; // 'TJ-YYYYMMDD-####'
  tanggal: string; // ISO UTC
  pelanggan?: string;
  items: ReceiptItem[];
  ongkir?: number; // integer rupiah, default 0
  total: number; // integer rupiah
  metode: PaymentMethod;
  diterima?: number; // tunai: uang diterima
  kembalian?: number; // tunai: diterima - total
  status: ReceiptStatus;
  sumber: ReceiptSource;
  staffId?: string;
  staffNama?: string;
  /** Foto muka staff saat scan (dataUrl/path) — otomatis terlampir saat scan. */
  staffFotoUrl?: string;
  /** Lampiran foto asli nota (id ReceiptImage). */
  imageId?: string;
  /** Lampiran foto bukti transfer/QRIS (id ReceiptImage kedua) — wajib
   * diisi bila metode transfer/qris; kosong untuk tunai. */
  buktiImageId?: string;
  /** Verifikasi bos — lapisan kedua, TIDAK mengubah ledger. */
  verificationStatus: VerificationStatus;
  verifiedBy?: string;
  verifiedAt?: string; // ISO UTC
  verificationNote?: string;
  /**
   * Counter edit yang menghasilkan penyesuaian ledger (total/metode
   * berubah). Dipakai di idempotencyKey penyesuaian edit
   * (adj_<receiptId>_<editCount>_<totalLama>_<totalBaru>_<i>) supaya
   * transisi total yang persis sama dan berulang (100rb→150rb→100rb→150rb)
   * tidak tertolak sebagai duplikat. Receipt lama tanpa field ini dianggap 0.
   */
  editCount?: number;
}

export interface ReceiptImage extends BaseRecord {
  receiptId: string;
  /** Foto asli nota — disimpan terkompresi (JPEG q~0.8, maks sisi 1600px). */
  dataUrl: string; // data:image/jpeg;base64,... — bisa dibuka ukuran penuh
  thumbnailUrl?: string; // versi kecil untuk list
  mime: 'image/jpeg' | 'image/png' | 'image/webp';
  sizeBytes: number;
  width?: number;
  height?: number;
}

export type OcrStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface OcrFieldConfidence {
  field: string; // mis. 'nomor' | 'total' | 'items[0].hargaSatuan'
  value: string;
  confidence: number; // 0..1
}

export interface OcrJob extends BaseRecord {
  receiptId?: string;
  imageId?: string;
  status: OcrStatus;
  /** Teks mentah hasil OCR (tesseract). */
  rawText?: string;
  /** Confidence per field hasil parsing. */
  fieldConfidences?: OcrFieldConfidence[];
  /** Rata-rata confidence 0..1. */
  confidence?: number;
  error?: string;
}

export type CashTransactionType =
  | 'opening' // saldo awal
  | 'sale' // penjualan (tunai: kas += total; transfer/qris: kas fisik += 0)
  | 'expense' // pengeluaran operasional
  | 'transfer_internal' // pindah dana antar akun (total toko TIDAK berubah)
  | 'handover' // penyerahan uang ke bos
  | 'handover_cancel' // pembatalan penyerahan: kas kembali, totalKeBos berkurang
  | 'cash_in' // pemasukan lain
  | 'cash_out'; // pengambilan lain

export interface CashTransaction extends BaseRecord {
  type: CashTransactionType;
  /** Akun yang berubah. null untuk penjualan transfer/qris (tidak ada kas fisik). */
  account: CashAccount | null;
  /** Efek pada akun (integer, bisa negatif). 0 untuk transfer/qris. */
  amount: number;
  /** Untuk transfer_internal: akun asal / tujuan. */
  fromAccount?: CashAccount;
  toAccount?: CashAccount;
  /** Untuk sale: total penjualan (integer). Untuk expense: kategori. */
  saleTotal?: number;
  received?: number; // tunai: uang diterima
  changeGiven?: number; // tunai: kembalian ke pelanggan
  method?: PaymentMethod;
  kategori?: string;
  relatedReceiptId?: string;
  relatedReceiptNumber?: string;
  /** Kelompok transfer internal (dua kaki berbagi id yang sama). */
  transferGroupId?: string;
  penerima?: string; // handover: nama penerima (bos)
  catatan?: string;
  /** Foto bukti transaksi (dataUrl / path) — mis. bukti penyerahan ke bos. */
  buktiFotoUrl?: string;
}

export interface CashTransfer extends BaseRecord {
  fromAccount: CashAccount;
  toAccount: CashAccount;
  amount: number; // integer rupiah
  transferGroupId: string; // merujuk ke CashTransaction.transferGroupId
  catatan?: string;
}

export interface ChangeFund extends BaseRecord {
  /** Saldo dana kembalian saat ini (mirror dari ledger; sumber kebenaran tetap CashTransaction). */
  balance: number;
  catatan?: string;
}

export interface Handover extends BaseRecord {
  amount: number; // integer rupiah
  fromAccount: CashAccount; // umumnya 'utama'
  penerima: string; // nama bos
  diterimaOleh?: string;
  catatan?: string;
  cashTransactionId?: string;
  /** Foto bukti penyerahan (dataUrl / path). */
  buktiFotoUrl?: string;
  /** 'aktif' (default) atau 'dibatalkan' — pembatalan TIDAK menghapus record. */
  status?: 'aktif' | 'dibatalkan';
}

export interface Expense extends BaseRecord {
  amount: number; // integer rupiah (positif; efek ledger negatif)
  account: CashAccount;
  kategori: string;
  catatan?: string;
  cashTransactionId?: string;
  /** Foto bukti pengeluaran (dataUrl / path). */
  buktiFotoUrl?: string;
}

export interface PaymentTransaction extends BaseRecord {
  receiptId: string;
  method: PaymentMethod;
  amount: number; // integer rupiah
  received?: number;
  changeGiven?: number;
  referensi?: string; // mis. nama bank / no. transfer
}

export interface AuditLog extends BaseRecord {
  aksi: string; // mis. 'sale.create' | 'receipt.verify' | 'handover.create'
  entitas: string; // mis. 'receipt' | 'cash_transaction'
  entitasId?: string;
  detail?: string;
  /** Nilai sebelum/sesudah (JSON string) bila relevan. */
  before?: string;
  after?: string;
}

export interface DailyClosing extends BaseRecord {
  tanggal: string; // 'YYYY-MM-DD' (WIB)
  saldoUtama: number;
  saldoKembalian: number;
  saldoKecil: number;
  totalToko: number;
  totalPenjualan: number;
  totalPengeluaran: number;
  totalKeBos: number;
  selisih?: number; // hitung fisik - sistem
  catatan?: string;
  ditutupOleh: string;
}

export interface SyncQueue extends BaseRecord {
  /** Payload yang menunggu sinkronisasi (saat ini lokal saja; disiapkan untuk server). */
  payload: string; // JSON
  status: 'pending' | 'sent' | 'failed';
  attempts: number;
  lastError?: string;
}

export interface Settings {
  key: string;
  value: string; // JSON string
}
