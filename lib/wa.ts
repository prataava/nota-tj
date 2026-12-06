/**
 * lib/wa.ts — Kirim ke Bos via WhatsApp (Nota TJ).
 *
 * SATU SUMBER nomor bos: settings key `bossWaNumber` (default
 * 0812-8600-4159). Jangan hardcode nomor di komponen lain — selalu lewat
 * getBossWaNumber() / buildWaUrl() di sini. Field Nomor WA Bos di
 * Pengaturan ditambahkan koordinator di tahap integrasi (memakai
 * getBossWaNumber / setBossWaNumber dari sini).
 *
 * ALUR KIRIM (shareReceiptToBoss):
 * 1. Utamakan Web Share API (navigator.share dengan files + text): di HP
 *    membuka share sheet → pilih WhatsApp → pilih Ibu → foto + teks
 *    terkirim bersama. Hanya dipakai bila navigator.canShare mendukung
 *    files.
 * 2. Fallback bila share API tidak tersedia / gagal / ditolak bukan oleh
 *    pengguna: buka wa.me/<nomor>?text=<teks> (teks terisi, chat terbuka)
 *    dan kembalikan cara 'wa-me' + fotoTerkirim false — pemanggil WAJIB
 *    menampilkan instruksi "lampirkan foto manual di WhatsApp".
 *
 * KEJUJURAN LAMPIRAN: klaim "terlampir" di teks HANYA bila file memang
 * akan ikut terkirim. Karena teks dibangun SEBELUM jalur kirim diketahui,
 * WaShareButton mengecek dulu supportsFileShare(): bila share file TIDAK
 * didukung, teks dibangun dengan adaFotoNota/adaBuktiBayar = false, jadi
 * teks fallback berkata jujur "belum terlampir di aplikasi — bisa
 * dilampirkan manual di WhatsApp". Bila pengguna membatalkan share sheet
 * (AbortError), tidak ada yang terkirim dan dibatalkan = true.
 */
import { db } from './db';
import { formatIDR, formatTanggalWIB } from './format';
import type { Receipt } from './types';

export const DEFAULT_BOSS_WA_NUMBER = '0812-8600-4159';

export const BOSS_WA_SETTINGS_KEY = 'bossWaNumber';

/**
 * Normalisasi nomor HP Indonesia ke format wa.me (62… tanpa '+').
 * "0812-8600-4159" → "6281286004159"; "+62 812-8600-4159" → sama;
 * "6281286004159" tetap; "81286004159" → "6281286004159".
 * Mengembalikan string digit saja (validasi ada di isValidWaNumber).
 */
export function normalizeWaNumber(input: string): string {
  if (typeof input !== 'string') return '';
  let s = input.trim().replace(/[\s\-().]/g, '');
  if (s.startsWith('+')) s = s.slice(1);
  if (s.startsWith('62')) return s;
  if (s.startsWith('0')) return `62${s.slice(1)}`;
  if (s.startsWith('8')) return `62${s}`;
  return s;
}

/** Nomor wa.me valid: 62 + 8 + 8..11 digit (total 12–15 digit). */
export function isValidWaNumber(normalized: string): boolean {
  return /^628\d{8,11}$/.test(normalized);
}

/** Baca nomor bos dari settings (key bossWaNumber), fallback default. */
export async function getBossWaNumber(): Promise<string> {
  try {
    const row = await db.settings.get(BOSS_WA_SETTINGS_KEY);
    const raw = row?.value?.trim();
    if (raw) {
      const normalized = normalizeWaNumber(raw);
      if (isValidWaNumber(normalized)) return normalized;
    }
  } catch {
    // IndexedDB tidak tersedia / rusak — pakai default.
  }
  return normalizeWaNumber(DEFAULT_BOSS_WA_NUMBER);
}

/** Simpan nomor bos (validasi format HP Indonesia). */
export async function setBossWaNumber(nomor: string): Promise<void> {
  const normalized = normalizeWaNumber(nomor);
  if (!isValidWaNumber(normalized)) {
    throw new Error(
      'Nomor WA bos tidak valid — pakai nomor HP Indonesia, contoh: 0812-8600-4159',
    );
  }
  await db.settings.put({ key: BOSS_WA_SETTINGS_KEY, value: normalized });
}

function metodeLabelWa(metode: Receipt['metode']): string {
  switch (metode) {
    case 'tunai':
      return 'Tunai';
    case 'transfer':
      return 'Transfer';
    case 'qris':
      return 'QRIS';
    default:
      return metode;
  }
}

export interface BuildWaMessageOpts {
  /** Nama staff pengirim (dipakai bila receipt.staffNama kosong). */
  staffNama: string;
  /**
   * true bila foto nota AKAN ikut terkirim bersama teks (jalur share).
   * false → teks berkata jujur foto tidak terlampir.
   */
  adaFotoNota: boolean;
  /**
   * true bila foto bukti bayar (transfer/QRIS) AKAN ikut terkirim.
   * false → teks berkata jujur bukti belum terlampir (hanya transfer/QRIS).
   */
  adaBuktiBayar: boolean;
}

/**
 * Bangun teks WA otomatis (Bahasa Indonesia, menyapa "Ibu").
 * Diterima + kembalian HANYA bila tunai. Klaim lampiran JUJUR: "terlampir"
 * hanya bila flag opts true (file benar-benar ikut dikirim); bila tidak,
 * teks menulis "belum terlampir di aplikasi — bisa dilampirkan manual di
 * WhatsApp" (transfer/QRIS) / "tidak terlampir di aplikasi" (foto nota).
 */
export function buildWaMessage(receipt: Receipt, opts: BuildWaMessageOpts): string {
  const lines: string[] = [];
  lines.push('Halo Ibu, ada pemasukan baru:');
  lines.push('');
  lines.push(`Nota: ${receipt.nomor}`);
  lines.push(`Tanggal: ${formatTanggalWIB(receipt.tanggal)}`);
  for (const it of receipt.items) {
    lines.push(`• ${it.qty}× ${it.nama} — ${formatIDR(it.jumlah)}`);
  }
  if ((receipt.ongkir ?? 0) > 0) {
    lines.push(`Ongkir: ${formatIDR(receipt.ongkir ?? 0)}`);
  }
  lines.push(`Total: ${formatIDR(receipt.total)}`);
  lines.push(`Dibayar: ${metodeLabelWa(receipt.metode)}`);
  if (receipt.metode === 'tunai') {
    if (receipt.diterima !== undefined) {
      lines.push(`Diterima: ${formatIDR(receipt.diterima)}`);
    }
    if (receipt.kembalian !== undefined) {
      lines.push(`Kembalian: ${formatIDR(receipt.kembalian)}`);
    }
  }
  // --- Klaim lampiran (jujur, sesuai flag) ---
  if (opts.adaFotoNota) {
    lines.push('Foto nota terlampir.');
  } else {
    lines.push('Foto nota tidak terlampir di aplikasi.');
  }
  if (receipt.metode === 'transfer' || receipt.metode === 'qris') {
    const label = receipt.metode === 'transfer' ? 'Bukti transfer' : 'Bukti pembayaran QRIS';
    if (opts.adaBuktiBayar) {
      lines.push(`${label} terlampir.`);
    } else {
      lines.push(`${label} belum terlampir di aplikasi — bisa dilampirkan manual di WhatsApp.`);
    }
  }
  const staff = receipt.staffNama?.trim() || opts.staffNama.trim() || 'Staff';
  lines.push(`— ${staff}`);
  return lines.join('\n');
}

/** https://wa.me/<62…>?text=<teks ter-encode>. */
export function buildWaUrl(nomor: string, teks: string): string {
  const normalized = normalizeWaNumber(nomor);
  return `https://wa.me/${normalized}?text=${encodeURIComponent(teks)}`;
}

/** Ekstensi file dari dataUrl (image/jpeg → jpg, dst.); default 'jpg'. */
export function fileExtFromDataUrl(dataUrl: string): string {
  const m = /^data:image\/(jpeg|png|webp|gif)/i.exec(dataUrl);
  if (!m) return 'jpg';
  const ext = m[1]!.toLowerCase();
  return ext === 'jpeg' ? 'jpg' : ext;
}

/** Ubah dataUrl (atau URL path relatif) menjadi File. */
export async function dataUrlToFile(dataUrl: string, nama: string): Promise<File> {
  const res = await fetch(dataUrl);
  const blob = await res.blob();
  const type = blob.type || `image/${fileExtFromDataUrl(dataUrl)}`;
  return new File([blob], nama, { type });
}

/**
 * Apakah Web Share API di perangkat ini bisa berbagi FILE (bukan cuma teks)?
 * Dipakai WaShareButton SEBELUM membangun teks, supaya klaim "terlampir"
 * di teks hanya muncul bila file memang bisa ikut terkirim.
 */
export function supportsFileShare(): boolean {
  try {
    if (typeof navigator === 'undefined') return false;
    const nav = navigator as Navigator & {
      canShare?: (data: { files?: File[] }) => boolean;
      share?: (data: { files?: File[]; text?: string; title?: string }) => Promise<void>;
    };
    if (typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return false;
    // canShare butuh contoh File; File kosong 0-byte cukup untuk cek dukungan.
    const probe = new File([''], 'probe.jpg', { type: 'image/jpeg' });
    return nav.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export interface ShareReceiptArgs {
  teks: string;
  nomor: string;
  foto: { nama: string; dataUrl: string }[];
}

export interface ShareReceiptResult {
  /** 'share' = Web Share API (foto + teks); 'wa-me' = chat wa.me (teks saja). */
  cara: 'share' | 'wa-me';
  teksTerkirim: boolean;
  fotoTerkirim: boolean;
  /** true bila pengguna membatalkan share sheet (tidak ada yang terkirim). */
  dibatalkan?: boolean;
}

/**
 * Kirim teks + foto ke bos. Utamakan navigator.share({ files, text });
 * fallback buka wa.me (teks saja, fotoTerkirim false).
 * TIDAK PERNAH mengklaim foto terkirim bila hanya teks yang terkirim —
 * pemanggil harus menampilkan status berbeda untuk 'share' vs 'wa-me'.
 */
export async function shareReceiptToBoss(args: ShareReceiptArgs): Promise<ShareReceiptResult> {
  const url = buildWaUrl(args.nomor, args.teks);
  const nav =
    typeof navigator !== 'undefined'
      ? (navigator as Navigator & {
          canShare?: (data: { files?: File[] }) => boolean;
          share?: (data: { files?: File[]; text?: string; title?: string }) => Promise<void>;
        })
      : undefined;

  if (args.foto.length > 0 && nav && typeof nav.share === 'function') {
    try {
      const files = await Promise.all(
        args.foto.map((f) => dataUrlToFile(f.dataUrl, f.nama)),
      );
      const bisaShare =
        typeof nav.canShare === 'function' ? nav.canShare({ files }) : true;
      if (bisaShare) {
        await nav.share({ files, text: args.teks, title: 'Nota TJ' });
        return { cara: 'share', teksTerkirim: true, fotoTerkirim: true };
      }
    } catch (e) {
      // Batal oleh pengguna (AbortError) = tidak ada yang terkirim.
      if (e instanceof DOMException && e.name === 'AbortError') {
        return { cara: 'share', teksTerkirim: false, fotoTerkirim: false, dibatalkan: true };
      }
      // Gagal lain (mis. file terlalu besar) → lanjut ke fallback wa.me.
    }
  }

  // Fallback: buka chat wa.me (teks terisi). Foto TIDAK ikut terkirim.
  if (typeof window !== 'undefined' && typeof window.open === 'function') {
    window.open(url, '_blank', 'noopener');
  }
  return { cara: 'wa-me', teksTerkirim: true, fotoTerkirim: false };
}
