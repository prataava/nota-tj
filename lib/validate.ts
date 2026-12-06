/**
 * lib/validate.ts — validasi silang nota hasil OCR / input manual.
 *
 * Dipakai UI scan SEBELUM simpan ke ledger (pop-up "Cek Lagi"): fungsi ini
 * TIDAK melempar — ia mengembalikan daftar ketidakcocokan supaya UI bisa
 * menandai baris yang ragu dan staff bisa mengoreksi.
 */
import type { PaymentMethod, ReceiptItem } from './types';
import { formatIDR } from './format';

export interface ReceiptMismatch {
  /** 'item' = satu baris item salah hitung; 'total' = jumlah baris != total nota. */
  kind: 'item' | 'total';
  itemId?: string;
  itemNama?: string;
  expected: number; // nilai yang seharusnya (integer rupiah)
  actual: number; // nilai yang tertulis
  message: string;
}

export interface ReceiptValidation {
  valid: boolean;
  mismatches: ReceiptMismatch[];
}

export interface ValidatableItem {
  id?: string;
  nama: string;
  qty: number;
  hargaSatuan: number;
  jumlah: number;
}

/**
 * Periksa: qty × hargaSatuan = jumlah untuk tiap baris, dan Σ jumlah
 * − diskon + ongkir = total. Semua perbandingan integer rupiah.
 *
 * CATATAN (FIX-ANGKA): `diskon` sebelumnya TIDAK diperhitungkan — nota
 * berdiskon tidak pernah lolos validasi ini. Parameter ke-4 `diskon`
 * (default 0) memperbaikinya; pemanggil lama tanpa diskon berperilaku
 * sama seperti sebelumnya.
 */
export function crossValidateReceipt(
  items: ValidatableItem[],
  total: number,
  ongkir = 0,
  diskon = 0,
): ReceiptValidation {
  const mismatches: ReceiptMismatch[] = [];
  let sum = ongkir - diskon;
  for (const item of items) {
    const expected = item.qty * item.hargaSatuan;
    sum += item.jumlah;
    if (expected !== item.jumlah) {
      mismatches.push({
        kind: 'item',
        itemId: item.id,
        itemNama: item.nama,
        expected,
        actual: item.jumlah,
        message: `${item.nama}: ${item.qty} × ${item.hargaSatuan} seharusnya ${expected}, tertulis ${item.jumlah}`,
      });
    }
  }
  if (sum !== total) {
    mismatches.push({
      kind: 'total',
      expected: sum,
      actual: total,
      message: `Jumlah baris${diskon > 0 ? ` − diskon ${diskon}` : ''}${ongkir > 0 ? ` + ongkir ${ongkir}` : ''} ${sum} tidak sama dengan total nota ${total}`,
    });
  }
  return { valid: mismatches.length === 0, mismatches };
}

export interface AngkaGateResult {
  /** Semua angka lengkap + cocok silang + (tunai) uang diterima cukup. */
  numbersOk: boolean;
  /** id baris yang angkanya masih kosong (qty/harga/jumlah 0). */
  emptyRowIds: string[];
  /** id baris yang qty × harga != jumlah. */
  mismatchRowIds: string[];
  /** Total tertulis != hitungan item (− diskon + ongkir). */
  totalMismatch: boolean;
  /** Metode tunai tapi uang diterima < total. */
  diterimaKurang: boolean;
  /** Bukti transfer/QRIS sudah di-upload (true bila tidak butuh bukti). */
  buktiOk: boolean;
  /** Daftar masalah angka (Bahasa Indonesia, siap tampil di pop-up). */
  issues: string[];
}

/**
 * Gate ANGKA untuk pop-up "Cek Lagi" (FIX-ANGKA, perintah user 13:03 WIB
 * 6 Des 2026: "namanya gapapa salah, yg penting total angkanya ... harus
 * dicek lagi muncul pop up").
 *
 * Aturan: NAMA item tidak pernah menghalangi simpan (nama boleh salah /
 * kosong — hanya ditandai "Ragu" bila lowConfidence). Yang menghalangi:
 * angka kosong, qty × harga != jumlah, total tidak cocok dengan hitungan
 * item, atau (tunai) uang diterima kurang dari total. Parser tidak pernah
 * memalsukan angka — kosong tetap 0 di sini dan WAJIB diisi staff.
 *
 * MODE TOTAL-SAJA (scan foto, tanpa OCR, 6 Des 2026): bila items kosong,
 * TIDAK ada issue "Belum ada item" dan TIDAK ada cek silang total vs
 * hitungan item — total diketik manual adalah satu-satunya angka yang
 * dicek. 0 item + total > 0 LOLOS; 0 item + total 0 tetap diblokir.
 *
 * GATE BUKTI: bila opts.butuhBukti (metode transfer/QRIS) dan belum ada
 * bukti (opts.buktiAda false), Simpan diblokir + buktiOk false.
 */
export function gateAngkaNota(
  items: ValidatableItem[],
  total: number,
  opts: {
    diskon?: number;
    ongkir?: number;
    metode?: PaymentMethod;
    diterima?: number;
    /** Metode transfer/QRIS: bukti wajib di-upload sebelum simpan. */
    butuhBukti?: boolean;
    /** true bila foto bukti transfer/QRIS sudah di-upload. */
    buktiAda?: boolean;
  } = {},
): AngkaGateResult {
  const diskon = opts.diskon ?? 0;
  const ongkir = opts.ongkir ?? 0;
  const issues: string[] = [];
  const emptyRowIds: string[] = [];
  const mismatchRowIds: string[] = [];
  const hasItems = items.length > 0;

  items.forEach((it, idx) => {
    const label = `Baris ${idx + 1}${it.nama.trim() ? ` (${it.nama.trim()})` : ''}`;
    const kosong: string[] = [];
    if (it.qty <= 0) kosong.push('qty');
    if (it.hargaSatuan <= 0) kosong.push('harga satuan');
    if (it.jumlah <= 0) kosong.push('jumlah');
    if (kosong.length > 0) {
      if (it.id) emptyRowIds.push(it.id);
      issues.push(`${label}: ${kosong.join(', ')} masih kosong — isi dulu.`);
    }
    if (it.qty * it.hargaSatuan !== it.jumlah) {
      if (it.id) mismatchRowIds.push(it.id);
      issues.push(
        `${label}: ${it.qty} × ${formatIDR(it.hargaSatuan)} seharusnya ${formatIDR(it.qty * it.hargaSatuan)}, tertulis ${formatIDR(it.jumlah)}.`,
      );
    }
  });

  if (total <= 0) issues.push('Total nota masih kosong (Rp 0) — isi totalnya.');

  // Cek silang total vs hitungan item HANYA bila ada item (mode total-saja
  // tidak punya hitungan item untuk dibandingkan).
  let totalMismatch = false;
  if (hasItems) {
    const cross = crossValidateReceipt(items, total, ongkir, diskon);
    totalMismatch = cross.mismatches.some((m) => m.kind === 'total');
    if (totalMismatch) {
      const hitungan = items.reduce((a, i) => a + i.jumlah, 0) - diskon + ongkir;
      issues.push(`Total tertulis ${formatIDR(total)} tidak sama dengan hitungan item ${formatIDR(hitungan)}.`);
    }
  }

  const diterimaKurang = opts.metode === 'tunai' && (opts.diterima ?? 0) < total;
  if (diterimaKurang) {
    issues.push(`Uang diterima ${formatIDR(opts.diterima ?? 0)} kurang dari total ${formatIDR(total)}.`);
  }

  const buktiOk = !(opts.butuhBukti ?? false) || !!opts.buktiAda;
  if (!buktiOk) {
    issues.push('Wajib upload bukti transfer/QRIS yang jelas sebelum simpan.');
  }

  const numbersOk =
    total > 0 &&
    emptyRowIds.length === 0 &&
    mismatchRowIds.length === 0 &&
    !totalMismatch &&
    !diterimaKurang &&
    buktiOk;
  return { numbersOk, emptyRowIds, mismatchRowIds, totalMismatch, diterimaKurang, buktiOk, issues };
}

/** Helper: bangun ReceiptItem dari angka mentah (dipakai seed & test). */
export function buildItem(
  id: string,
  nama: string,
  qty: number,
  hargaSatuan: number,
  extra?: Partial<ReceiptItem>,
): ReceiptItem {
  return { id, nama, qty, hargaSatuan, jumlah: qty * hargaSatuan, ...extra };
}
