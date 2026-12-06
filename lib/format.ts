/**
 * lib/format.ts — format & parsing rupiah / tanggal WIB.
 *
 * PENTING (spek user 11:00 WIB 6 Des): OCR sering membaca angka TANPA titik
 * pemisah ribuan ("111000", "4440000"). parseRupiah HARUS menormalisasi angka
 * tanpa titik menjadi integer rupiah yang benar — jangan pernah membagi atau
 * mengalikan berdasarkan tebakan jumlah digit.
 *
 * Aturan parseRupiah:
 * - Hapus "Rp", spasi, dan pemisah ribuan ('.' atau spasi tipis).
 * - Koma desimal (",00") dibuang — rupiah tidak punya sen.
 * - "111000" -> 111000 (BUKAN 111, BUKAN 111.000.000).
 * - "111.000" -> 111000. "111 000" -> 111000. "Rp 111000" -> 111000.
 */

const IDR = new Intl.NumberFormat('id-ID', {
  style: 'currency',
  currency: 'IDR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

/** 111000 -> "Rp 111.000" (spasi biasa, bukan NBSP dari Intl) */
export function formatIDR(n: number): string {
  if (!Number.isFinite(n)) return 'Rp 0';
  return IDR.format(Math.trunc(n)).replace(/ /g, ' ');
}

/** 111000 -> "111.000" (tanpa Rp) */
export function formatAngka(n: number): string {
  if (!Number.isFinite(n)) return '0';
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 }).format(Math.trunc(n));
}

const fmtTanggal = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'long',
  year: 'numeric',
});

const fmtWaktu = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

const fmtTanggalWaktu = new Intl.DateTimeFormat('id-ID', {
  timeZone: 'Asia/Jakarta',
  day: '2-digit',
  month: 'short',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
});

/** ISO UTC -> "06 Desember 2026" (WIB) */
export function formatTanggalWIB(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return fmtTanggal.format(d);
}

/** ISO UTC -> "17:32" (WIB) */
export function formatWaktuWIB(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return fmtWaktu.format(d);
}

/** ISO UTC -> "06 Des 2026, 17:32" (WIB) */
export function formatTanggalWaktuWIB(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '-';
  return fmtTanggalWaktu.format(d);
}

/**
 * Normalisasi SATU token angka hasil OCR menjadi integer rupiah.
 *
 * Menangani: "111.000", "111000", "111 000", "Rp111.000", "Rp 111000",
 * "111.000,00", "111000,00", "4.440.000", "4440000".
 *
 * Cara kerja:
 * 1. Buang awalan "Rp" (case-insensitive) dan spasi di sekelilingnya.
 * 2. Buang spasi di dalam angka (pemisah ribuan ala OCR: "111 000").
 * 3. Buang bagian desimal setelah koma (",00" / ",50") — rupiah integer.
 * 4. Buang semua titik (pemisah ribuan).
 * 5. Sisa digit dibaca apa adanya sebagai integer — TANPA skala ulang.
 *    Inilah yang membuat "111000" tetap 111000, bukan 111.
 *
 * Mengembalikan null bila tidak ada digit sama sekali.
 */
export function normalizeOcrNumber(str: string): number | null {
  if (typeof str !== 'string') return null;
  let s = str.trim();
  if (!s) return null;
  // 1. buang "Rp" di depan
  s = s.replace(/^\s*rp\.?\s*/i, '');
  // 2. buang spasi di dalam angka
  s = s.replace(/\s+/g, '');
  // 3. buang desimal setelah koma (",00" dst.) — rupiah tidak pakai sen
  const commaIdx = s.indexOf(',');
  if (commaIdx >= 0) s = s.slice(0, commaIdx);
  // 4. buang titik pemisah ribuan
  s = s.replace(/\./g, '');
  // 5. hanya digit yang tersisa
  if (!/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

/**
 * parseRupiah(str) — alias utama untuk normalizeOcrNumber.
 * Melempar Error bila input tidak mengandung angka yang valid, supaya
 * pemanggil (UI scan) bisa menandai field yang ragu, bukan diam-diam 0.
 */
export function parseRupiah(str: string): number {
  const n = normalizeOcrNumber(str);
  if (n === null) throw new Error(`Tidak dapat membaca angka rupiah dari: "${str}"`);
  return n;
}

/** Versi aman: kembalikan 0 bila tidak terbaca (untuk input form). */
export function parseRupiahSafe(str: string): number {
  return normalizeOcrNumber(str) ?? 0;
}

/** "YYYY-MM-DD" (WIB) dari Date — dipakai nomor nota & penutupan harian. */
export function tanggalWIB(date: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
  return parts; // en-CA = YYYY-MM-DD
}
