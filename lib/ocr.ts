/**
 * lib/ocr.ts — OCR nyata (Tesseract.js, ind+eng, client-side) + parser nota.
 *
 * CATATAN JUJUR (diuji 6 Des 2026 pada foto TASIK JAYA, lihat
 * docs/OCR-TASIK-JAYA-TEST.md): Tesseract membaca teks CETAK dengan baik
 * (nama toko, alamat, telepon — confidence 82–97), tetapi GAGAL TOTAL membaca
 * tulisan tangan kursif (item, qty, harga, jumlah, total, tanggal).
 * Karena itu parser ini TIDAK PERNAH menebak angka dari teks sampah:
 * field yang tidak terbaca dikembalikan kosong/undefined dan nota ditandai
 * `needsManualEntry` supaya staff mengisi manual lewat edit inline +
 * pop-up "Cek Lagi". Angka TANPA titik pemisah ribuan dibaca apa adanya
 * via normalizeOcrNumber ("111000" -> 111000).
 *
 * SELF-HOSTED (FIX2-D, 6 Des 2026): worker + core WASM + traineddata
 * dilayani dari aplikasi sendiri (public/tesseract/, public/tessdata/)
 * — TIDAK LAGI 100% bergantung CDN jsDelivr. Bila aset lokal gagal dimuat
 * (deploy lama, cache usang), runOcr() jatuh ke CDN default tesseract.js
 * sekali, lalu melempar error yang diklasifikasi describeOcrError()
 * untuk banner persisten di app/scan/page.tsx. Uji lokal Node:
 * /tmp/ocr-local-test.mjs — traineddata public/tessdata membaca header
 * "TASIK JAYA" (confidence 37, tanpa crop); OCR di browser + offline
 * penuh tetap UNTESTED (butuh browser sungguhan).
 *
 * Per-word confidence diambil dari output `blocks` (tesseract.js v6 HANYA
 * mengembalikan `text` bila argumen `output` tidak diisi — jadi recognize
 * dipanggil dengan { text: true, blocks: true }).
 */
import { createWorker } from 'tesseract.js';
import { normalizeOcrNumber } from './format';
import type { OcrFieldConfidence, PaymentMethod } from './types';

/** Ambang confidence: di bawah ini field/baris ditandai ragu. */
export const LOW_CONFIDENCE_THRESHOLD = 0.65;

export interface OcrWord {
  text: string;
  /** 0..1 */
  confidence: number;
}

export interface OcrLine {
  text: string;
  /** 0..1 — rata-rata confidence kata di baris ini (0 bila tak ada kata). */
  confidence: number;
  words: OcrWord[];
}

export interface ParsedItemDraft {
  id: string;
  nama: string;
  qty: number;
  hargaSatuan: number;
  jumlah: number;
  /** 0..1 */
  confidence: number;
  lowConfidence: boolean;
  /** Alasan ditandai ragu (ditampilkan di UI). */
  note?: string;
}

export interface ParsedReceipt {
  toko?: string;
  alamat?: string;
  telepon?: string;
  /** ISO UTC (tengah malam UTC supaya tampil tanggal yang sama di WIB). */
  tanggalIso?: string;
  nomorNota?: string;
  items: ParsedItemDraft[];
  subtotal?: number;
  diskon?: number;
  ongkir?: number;
  total?: number;
  metode?: PaymentMethod;
  diterima?: number;
  kembalian?: number;
  /** 0..1 — rata-rata confidence field yang berhasil diparse. */
  confidence: number;
  fieldConfidences: OcrFieldConfidence[];
  rawText: string;
  /** true bila item kosong atau total tidak terbaca — staff WAJIB isi manual. */
  needsManualEntry: boolean;
  warnings: string[];
}

export interface OcrRunResult {
  parsed: ParsedReceipt;
  rawText: string;
  /** 0..100 (skala Tesseract). */
  confidence: number;
  lines: OcrLine[];
}

// ---------------------------------------------------------------------------
// Util tanggal
// ---------------------------------------------------------------------------

const BULAN_ID: Record<string, number> = {
  jan: 1, januari: 1, feb: 2, februari: 2, mar: 3, maret: 3, apr: 4, april: 4,
  mei: 5, jun: 6, juni: 6, jul: 7, juli: 7, agu: 8, agustus: 8, sep: 9,
  september: 9, okt: 10, oktober: 10, nov: 11, november: 11, des: 12, desember: 12,
};

/** "3/12/2026" / "03-12-26" / "3 Des 2026" -> ISO tengah malam UTC, null bila tak valid. */
export function parseOcrDate(raw: string): string | null {
  const s = raw.trim();
  const m = s.match(/(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})/);
  if (m) {
    const [, d = '', mo = '', y = ''] = m;
    const day = Number(d);
    const month = Number(mo);
    let year = Number(y);
    if (year < 100) year += 2000;
    if (day < 1 || day > 31 || month < 1 || month > 12 || year < 1900 || year > 2100) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  }
  const m2 = s.match(/(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})/);
  if (m2) {
    const monthName = m2[2];
    if (!monthName) return null;
    const month = BULAN_ID[monthName.toLowerCase()];
    if (!month) return null;
    const day = Number(m2[1] ?? '');
    const year = Number(m2[3] ?? '');
    if (day < 1 || day > 31 || year < 1900 || year > 2100) return null;
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T00:00:00.000Z`;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Parser teks OCR (FUNGSI MURNI — bisa di-test tanpa Tesseract)
// ---------------------------------------------------------------------------

const LABELS_TOTAL = /total/i;
const LABELS_SKIP = /^(qty|nama barang|harga|jumlah|nota no|no\.?|kasir|tuan|toko|perhatian|terima kasih|hormat kami|tanda terima|ongkir\s*\/\s*dp|sisa)\b/i;
const NOISE_CHARS = /[^A-Za-z0-9\s.,&()/%\-+']/;

/** Ambil semua token angka dari sebuah baris (urut kemunculan). */
function numberTokens(line: string): { token: string; value: number; index: number }[] {
  const out: { token: string; value: number; index: number }[] = [];
  // Gabung dulu pemisah ribuan berupa spasi ("111 000" -> "111000") supaya
  // tidak terbaca sebagai dua angka; "40 50" tetap dua angka (50 = 2 digit).
  const joined = line.replace(/(\d)\s(?=\d{3}(?:\D|$))/g, '$1');
  const re = /(\d[\d.,]*\d|\d)/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(joined)) !== null) {
    const raw = m[1];
    if (raw === undefined) continue;
    const v = normalizeOcrNumber(raw);
    if (v !== null) out.push({ token: raw, value: v, index: m.index });
  }
  return out;
}

/** Angka TERAKHIR pada baris (biasanya nilai rupiah di kolom kanan). */
function lastNumber(line: string): number | null {
  const toks = numberTokens(line);
  const last = toks[toks.length - 1];
  return last ? last.value : null;
}

/** Bersihkan nama barang dari sisa OCR (tanda baca ganda, spasi ganda). */
export function cleanItemName(raw: string): string {
  return raw
    .replace(/[|_=\[\]{}<>*~^`]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '')
    .trim();
}

let itemSeq = 0;
function nextItemId(): string {
  itemSeq += 1;
  return `ocr-item-${itemSeq}`;
}

/**
 * Parse teks mentah OCR menjadi draf nota.
 * `lines` (opsional) membawa confidence per baris dari Tesseract; bila tidak
 * ada, semua confidence dianggap 0 (ragu) supaya UI menandai manual.
 */
export function parseReceiptText(rawText: string, lines?: OcrLine[]): ParsedReceipt {
  const textLines: OcrLine[] = lines ?? rawText.split('\n').map((t) => ({ text: t, confidence: 0, words: [] }));
  const fieldConfidences: OcrFieldConfidence[] = [];
  const warnings: string[] = [];
  const parsed: ParsedReceipt = {
    items: [],
    confidence: 0,
    fieldConfidences,
    rawText,
    needsManualEntry: false,
    warnings,
  };

  const pushField = (field: string, value: string, confidence: number) => {
    fieldConfidences.push({ field, value, confidence });
  };

  // --- Nama toko: baris pertama yang mirip nama (huruf dominan, tanpa digit,
  // bukan label nota). Diambil dari 6 baris pertama. ---
  for (let i = 0; i < Math.min(6, textLines.length); i += 1) {
    const line = textLines[i];
    if (!line) continue;
    const t = line.text.trim();
    if (!t || LABELS_SKIP.test(t)) continue;
    const letters = (t.match(/[A-Za-z]/g) ?? []).length;
    const digits = (t.match(/\d/g) ?? []).length;
    if (letters >= 3 && digits === 0 && letters / Math.max(1, t.length) > 0.5 && t.length <= 40) {
      parsed.toko = t.replace(/\s+/g, ' ').toUpperCase();
      pushField('toko', parsed.toko, line.confidence);
      break;
    }
  }

  // --- Alamat & telepon: baris yang mengandung kata kunci. ---
  for (const ln of textLines) {
    const t = ln.text.trim();
    if (!parsed.alamat && /alamat|jl\.?|jalan|psr\.?|mampang|jakarta|bandung|surabaya/i.test(t) && t.length > 12) {
      parsed.alamat = t.replace(/^(alamat\s*:?\s*)/i, '').trim();
      pushField('alamat', parsed.alamat, ln.confidence);
    }
    if (!parsed.telepon && /(telp|telepon|hp|wa|081|082|085|087|089)/i.test(t)) {
      // Cari per potongan angka (jangan gabung dua nomor jadi satu).
      const chunk = t.split(/[^0-9]+/).find((c) => /^0\d{9,12}$/.test(c));
      if (chunk) {
        parsed.telepon = chunk;
        pushField('telepon', parsed.telepon, ln.confidence);
      }
    }
  }

  // --- Tanggal & nomor nota. ---
  for (const ln of textLines) {
    const t = ln.text.trim();
    if (!parsed.tanggalIso) {
      const iso = parseOcrDate(t);
      if (iso) {
        parsed.tanggalIso = iso;
        pushField('tanggal', t, ln.confidence);
      }
    }
    if (!parsed.nomorNota) {
      // Hanya terima label eksplisit ("NOTA NO:", "Invoice", "No: 123") atau
      // "No" yang diikuti angka — "No. Telp" BUKAN nomor nota.
      const m =
        t.match(/(?:nota\s*no|invoice)\s*:?\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,})/i) ??
        t.match(/\bno\s*:\s*([A-Za-z0-9][A-Za-z0-9\-/]{2,})/i) ??
        t.match(/\bno\.?\s+(\d[\d\-/]{2,})/i);
      if (m) {
        const code = m[1];
        if (code && !/^\d{1,2}[/.-]\d{1,2}[/.-]/.test(code)) {
          parsed.nomorNota = code.toUpperCase();
          pushField('nomorNota', parsed.nomorNota, ln.confidence);
        }
      }
    }
  }

  // --- Metode pembayaran. ---
  const joined = rawText.toLowerCase();
  if (/\bqris\b/.test(joined)) parsed.metode = 'qris';
  else if (/transfer|bca|bri|mandiri|bni|dana|ovo|gopay/.test(joined)) parsed.metode = 'transfer';
  else if (/\btunai\b|cash/.test(joined)) parsed.metode = 'tunai';

  // --- Baris total / subtotal / diskon / ongkir / diterima / kembalian. ---
  for (const ln of textLines) {
    const t = ln.text.trim();
    const low = t.toLowerCase();
    if (!t) continue;
    if (/sub\s*total/.test(low)) {
      const v = lastNumber(t);
      if (v !== null && v > 0 && parsed.subtotal === undefined) {
        parsed.subtotal = v;
        pushField('subtotal', String(v), ln.confidence);
      }
      continue;
    }
    if (/diskon|discount|potongan/.test(low)) {
      const v = lastNumber(t);
      if (v !== null && v > 0 && parsed.diskon === undefined) {
        parsed.diskon = v;
        pushField('diskon', String(v), ln.confidence);
      }
      continue;
    }
    if (/ongkir|biaya kirim|delivery/.test(low)) {
      const v = lastNumber(t);
      if (v !== null && v > 0 && parsed.ongkir === undefined) {
        parsed.ongkir = v;
        pushField('ongkir', String(v), ln.confidence);
      }
      continue;
    }
    if (/kembali|kembalian|change/.test(low)) {
      const v = lastNumber(t);
      if (v !== null && v > 0 && parsed.kembalian === undefined) {
        parsed.kembalian = v;
        pushField('kembalian', String(v), ln.confidence);
      }
      continue;
    }
    if (/diterima|uang diterima|dibayar|bayar tunai/.test(low) || /^(tunai|cash)\b/.test(low)) {
      // "TUNAI 100.000" pada nota cetak = uang diterima.
      const v = lastNumber(t);
      if (v !== null && v > 0 && parsed.diterima === undefined) {
        parsed.diterima = v;
        pushField('diterima', String(v), ln.confidence);
      }
      continue;
    }
    if (LABELS_TOTAL.test(t) && !/sub/.test(low)) {
      const v = lastNumber(t);
      if (v !== null && v > 0) {
        // "TOTAL BAYAR" / "GRAND TOTAL" lebih dipercaya daripada "TOTAL" biasa.
        if (parsed.total === undefined || /bayar|grand|akhir/.test(low)) {
          parsed.total = v;
          pushField('total', String(v), ln.confidence);
        }
      }
      continue;
    }
  }

  // --- Baris item. ---
  for (const ln of textLines) {
    const t = ln.text.trim();
    if (!t || LABELS_SKIP.test(t)) continue;
    if (LABELS_TOTAL.test(t) || /sub\s*total|diskon|ongkir|diterima|kembali|tunai|transfer|qris|terima kasih|hormat kami|tanda terima|perhatian/i.test(t)) continue;

    const toks = numberTokens(t);
    if (toks.length === 0) continue;

    let qty: number | null = null;
    let harga: number | null = null;
    let jumlah: number | null = null;
    let namaRaw = '';

    // Pola A (tabel): "40 Cangkir SET Merah 111000 4440000"
    // -> qty = token pertama (integer kecil di awal), 2 angka terakhir = harga & jumlah.
    const firstTok = toks[0];
    const startsWithQty = /^\s*\d{1,4}\s/.test(t) && firstTok !== undefined && firstTok.value >= 1 && firstTok.value <= 9999;
    if (startsWithQty && toks.length >= 3) {
      const last = toks[toks.length - 1];
      const prev = toks[toks.length - 2];
      if (firstTok === undefined || last === undefined || prev === undefined) continue;
      qty = firstTok.value;
      harga = prev.value;
      jumlah = last.value;
      // Nama = teks di antara token qty dan token harga.
      const nameStart = t.indexOf(firstTok.token) + firstTok.token.length;
      const nameEnd = t.lastIndexOf(prev.token);
      namaRaw = nameEnd > nameStart ? t.slice(nameStart, nameEnd) : '';
    } else if (/[xX×]/.test(t) && toks.length >= 2) {
      // Pola B: "Cangkir SET 2 x 111000" -> nama, qty, harga.
      const m = t.match(/^(.*?)\s*(\d{1,4})\s*[xX×]\s*(?:Rp\.?\s*)?([\d.,]+)\s*$/);
      if (m) {
        const namaB = m[1];
        const qtyB = m[2];
        const hargaB = m[3];
        if (namaB !== undefined && qtyB !== undefined && hargaB !== undefined) {
          namaRaw = namaB;
          qty = Number(qtyB);
          harga = normalizeOcrNumber(hargaB);
          jumlah = harga !== null ? qty * harga : null;
        }
      }
    } else if (toks.length >= 2) {
      // Pola C: "Cangkir SET 111000 4440000" -> harga & jumlah, qty = jumlah/harga.
      const last = toks[toks.length - 1];
      const prev = toks[toks.length - 2];
      if (last === undefined || prev === undefined) continue;
      if (prev.value > 0 && last.value % prev.value === 0) {
        const q = last.value / prev.value;
        if (q >= 1 && q <= 999) {
          qty = q;
          harga = prev.value;
          jumlah = last.value;
          const nameEnd = t.lastIndexOf(prev.token);
          namaRaw = nameEnd > 0 ? t.slice(0, nameEnd) : '';
        }
      }
    }

    if (qty === null || harga === null || jumlah === null) continue;
    const nama = cleanItemName(namaRaw);
    if (nama.length < 2 || qty <= 0 || harga <= 0 || jumlah <= 0) continue;
    // Harga/jumlah di bawah Rp100 tidak ada di peredaran toko — hampir pasti
    // artefak OCR ("£2 4" -> 2×2=4). Tolak supaya tidak jadi item karangan.
    if (harga < 100 || jumlah < 100) continue;
    // Tolak baris yang jelas-jelas header/angka tanggal (mis. "3/12 2026").
    if (/^\d{1,2}\/\d{1,2}/.test(nama)) continue;

    const reasons: string[] = [];
    if (ln.confidence < LOW_CONFIDENCE_THRESHOLD) reasons.push('confidence OCR rendah');
    if (qty * harga !== jumlah) reasons.push(`hitung silang tidak cocok (${qty}×${harga}≠${jumlah})`);
    if (NOISE_CHARS.test(nama)) reasons.push('nama mengandung karakter aneh');
    const lowWord = ln.words.find((w) => w.confidence < 0.5);
    if (lowWord) reasons.push(`kata "${lowWord.text}" ragu dibaca`);
    // Varian warna/ukuran setelah "SET" dsb. sering salah baca pada tulisan tangan.
    if (/\bset\b/i.test(nama) && ln.words.some((w) => w.confidence < 0.6)) {
      reasons.push('varian barang belum pasti — periksa manual');
    }

    parsed.items.push({
      id: nextItemId(),
      nama,
      qty,
      hargaSatuan: harga,
      jumlah,
      confidence: ln.confidence,
      lowConfidence: reasons.length > 0,
      note: reasons.length > 0 ? reasons.join('; ') : undefined,
    });
  }

  // --- Ringkasan. ---
  const confs = fieldConfidences.map((f) => f.confidence);
  const itemConfs = parsed.items.map((i) => i.confidence);
  const all = [...confs, ...itemConfs];
  parsed.confidence = all.length > 0 ? all.reduce((a, b) => a + b, 0) / all.length : 0;

  if (parsed.items.length === 0) {
    parsed.needsManualEntry = true;
    warnings.push('Tidak ada baris item yang berhasil dibaca — isi item secara manual.');
  }
  if (parsed.total === undefined) {
    parsed.needsManualEntry = true;
    warnings.push('Total nota tidak terbaca — isi total secara manual.');
  }
  if (parsed.items.length > 0 && parsed.total !== undefined) {
    const sum = parsed.items.reduce((a, i) => a + i.jumlah, 0) + (parsed.ongkir ?? 0) - (parsed.diskon ?? 0);
    if (sum !== parsed.total) {
      warnings.push(`Jumlah item (${sum}) tidak sama dengan total terbaca (${parsed.total}) — periksa baris yang ditandai.`);
    }
  }
  return parsed;
}

// ---------------------------------------------------------------------------
// Preprocessing gambar (canvas, browser only)
// ---------------------------------------------------------------------------

export interface PreprocessOptions {
  /** Derajat putar (searah jarum jam positif). 0 = tanpa putar. */
  rotation?: number;
  /** 0..2 — 1 = normal. */
  brightness?: number;
  /** 0..2 — 1 = normal. */
  contrast?: number;
  grayscale?: boolean;
  /** Tajamkan tepi (konvolusi 3x3). */
  sharpen?: boolean;
  /** Sisi terpanjang hasil (px). Default 1600. */
  maxSide?: number;
  /** Kualitas JPEG 0..1. Default 0.85. */
  quality?: number;
}

function loadImageEl(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Gagal memuat gambar'));
    img.src = src;
  });
}

function applySharpen(ctx: CanvasRenderingContext2D, w: number, h: number): void {
  const src = ctx.getImageData(0, 0, w, h);
  const dst = ctx.createImageData(w, h);
  const s = src.data;
  const d = dst.data;
  // Kernel sharpen: [0 -1 0; -1 5 -1; 0 -1 0]
  for (let y = 0; y < h; y += 1) {
    for (let x = 0; x < w; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let ky = -1; ky <= 1; ky += 1) {
        for (let kx = -1; kx <= 1; kx += 1) {
          const px = Math.min(w - 1, Math.max(0, x + kx));
          const py = Math.min(h - 1, Math.max(0, y + ky));
          const idx = (py * w + px) * 4;
          const weight = kx === 0 && ky === 0 ? 5 : kx === 0 || ky === 0 ? -1 : 0;
          r += (s[idx] ?? 0) * weight;
          g += (s[idx + 1] ?? 0) * weight;
          b += (s[idx + 2] ?? 0) * weight;
        }
      }
      const i = (y * w + x) * 4;
      d[i] = Math.min(255, Math.max(0, r));
      d[i + 1] = Math.min(255, Math.max(0, g));
      d[i + 2] = Math.min(255, Math.max(0, b));
      d[i + 3] = s[i + 3] ?? 255;
    }
  }
  ctx.putImageData(dst, 0, 0);
}

/**
 * Preprocessing: putar, grayscale, brightness/contrast, sharpen, resize.
 * Mengembalikan dataUrl JPEG. Hanya jalan di browser (butuh canvas).
 */
export async function preprocessImage(dataUrl: string, opts: PreprocessOptions = {}): Promise<string> {
  const rotation = opts.rotation ?? 0;
  const brightness = opts.brightness ?? 1;
  const contrast = opts.contrast ?? 1;
  const grayscale = opts.grayscale ?? false;
  const sharpen = opts.sharpen ?? false;
  const maxSide = opts.maxSide ?? 1600;
  const quality = opts.quality ?? 0.85;

  const img = await loadImageEl(dataUrl);
  const rad = (rotation * Math.PI) / 180;
  const sin = Math.abs(Math.sin(rad));
  const cos = Math.abs(Math.cos(rad));
  const rotW = Math.round(img.naturalWidth * cos + img.naturalHeight * sin);
  const rotH = Math.round(img.naturalWidth * sin + img.naturalHeight * cos);
  const scale = Math.min(1, maxSide / Math.max(rotW, rotH));
  const w = Math.max(1, Math.round(rotW * scale));
  const h = Math.max(1, Math.round(rotH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, w, h);
  const filters: string[] = [];
  if (grayscale) filters.push('grayscale(1)');
  if (brightness !== 1) filters.push(`brightness(${brightness})`);
  if (contrast !== 1) filters.push(`contrast(${contrast})`);
  if (filters.length > 0) {
    try {
      ctx.filter = filters.join(' ');
    } catch {
      // Browser lama tanpa ctx.filter — lanjut tanpa filter.
    }
  }
  ctx.translate(w / 2, h / 2);
  ctx.rotate(rad);
  ctx.scale(scale, scale);
  ctx.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  ctx.filter = 'none';
  if (sharpen) applySharpen(ctx, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

/** Potong gambar ke persegi (koordinat piksel asli) lalu kompres JPEG. */
export async function cropImage(
  dataUrl: string,
  rect: { x: number; y: number; width: number; height: number },
  quality = 0.88,
): Promise<string> {
  const img = await loadImageEl(dataUrl);
  const x = Math.max(0, Math.round(rect.x));
  const y = Math.max(0, Math.round(rect.y));
  const w = Math.min(img.naturalWidth - x, Math.round(rect.width));
  const h = Math.min(img.naturalHeight - y, Math.round(rect.height));
  if (w <= 0 || h <= 0) throw new Error('Area crop tidak valid');
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D tidak tersedia');
  ctx.drawImage(img, x, y, w, h, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', quality);
}

/** Kompresi umum foto (dipakai menyimpan lampiran nota & thumbnail selfie). */
export async function compressImage(dataUrl: string, maxSide = 1600, quality = 0.82): Promise<string> {
  return preprocessImage(dataUrl, { maxSide, quality });
}

/** Thumbnail kecil (default 256px) untuk foto muka staff. */
export async function makeThumbnail(dataUrl: string, size = 256): Promise<string> {
  return preprocessImage(dataUrl, { maxSide: size, quality: 0.8 });
}

// ---------------------------------------------------------------------------
// OCR nyata via Tesseract.js — SELF-HOSTED + fallback CDN
// ---------------------------------------------------------------------------

/**
 * Aset OCR self-hosted (public/tesseract/ + public/tessdata/), disalin dari
 * node_modules (tesseract.js v6.0.1 + tesseract.js-core 6.1.2) dan file
 * traineddata repo — JANGAN hapus file-file ini tanpa mengganti jalur di
 * bawah (OCR kembali 100% bergantung CDN).
 *
 * - workerPath: script worker tesseract.js (diambil dari dist/).
 * - corePath: DIREKTORI (bukan file) — worker memilih varian core sendiri
 *   berdasarkan dukungan SIMD + OEM: simd-lstm / lstm / simd / biasa.
 *   Keempat varian WAJIB ada. Masing-masing file `.wasm.js` SUDAH
 *   mengandung biner WASM (build SINGLE_FILE, base64) sehingga file
 *   `.wasm` terpisah TIDAK dibutuhkan.
 * - langPath: direktori traineddata. File lokal TIDAK dikompres
 *   (gzip:false) — CDN menyajikan `.traineddata.gz`, file lokal tidak.
 */
export const LOCAL_OCR = {
  workerPath: '/tesseract/worker.min.js',
  corePath: '/tesseract',
  langPath: '/tessdata',
} as const;

export interface RunOcrOptions {
  /** 'ind+eng' default. */
  langs?: string;
  onProgress?: (progress: number, status: string) => void;
}

/** Penyebab kegagalan OCR yang bisa dibedakan untuk banner error. */
export type OcrFailureKind = 'offline' | 'cdn' | 'local' | 'worker' | 'unknown';

export interface OcrFailure {
  kind: OcrFailureKind;
  title: string;
  detail: string;
  /** Pesan error mentah (untuk debug). */
  rawMessage: string;
}

type OcrErrorWithFlag = Error & { localFailed?: boolean };

/**
 * Klasifikasi error OCR menjadi penyebab yang bisa dijelaskan ke staff.
 * `localFailed` (disetel runOcr bila jalur lokal gagal lalu CDN juga gagal)
 * membedakan "CDN tidak terjangkau" dari "aset lokal rusak".
 * Urutan penting: sinyal SPESIFIK dari pesan error (URL lokal / CDN /
 * worker) didahulukan atas flag offline generik — `navigator.onLine`
 * hanya sinyal yang bisa dipercaya di jendela browser (di Node nilainya
 * selalu false, jadi diabaikan bila `window` tidak ada).
 */
export function describeOcrError(err: unknown): OcrFailure {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const msg = rawMessage.toLowerCase();
  const localFailed = (err as OcrErrorWithFlag | null)?.localFailed === true;
  const offline =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    navigator.onLine === false;
  const mentionsLocal = /\/tessdata\/|\/tesseract\//.test(rawMessage);
  const mentionsCdn = /cdn\.jsdelivr\.net/.test(rawMessage);
  const workerish =
    /tesseractcore|importscripts|worker|loading tesseract core|failed to load/i.test(msg);
  const networkish =
    /network error|failed to fetch|networkerror|err_internet|err_name_not_resolved|err_connection|load failed|response code: 404|response code: 500|response code: 503/.test(
      msg,
    );

  // URL lokal konkret di pesan (mis. 404 /tessdata/...) = aset lokal yang
  // gagal — bukan masalah koneksi (server sempat menjawab).
  if (mentionsLocal && !mentionsCdn) {
    return {
      kind: 'local',
      title: 'File OCR di aplikasi tidak ditemukan',
      detail:
        'Model OCR yang tersimpan di aplikasi (tessdata / core) gagal dimuat dan jalur cadangan juga gagal — kemungkinan aplikasi belum diperbarui atau cache lama. Muat ulang halaman lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  // URL jsDelivr konkret di pesan = CDN yang gagal dijangkau.
  if (mentionsCdn) {
    return {
      kind: 'cdn',
      title: 'Jalur cadangan OCR tidak terjangkau',
      detail:
        (localFailed ? 'File OCR lokal gagal dimuat, dan ' : '') +
        'cadangan dari CDN (jsDelivr) juga tidak bisa dijangkau. Periksa koneksi internet lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  if (workerish && !networkish) {
    return {
      kind: 'worker',
      title: 'Worker OCR gagal dimuat',
      detail:
        'Mesin OCR tidak bisa dijalankan di browser ini. Coba muat ulang halaman lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  if (offline) {
    return {
      kind: 'offline',
      title: 'Perangkat sedang offline',
      detail:
        'OCR tidak bisa dimuat karena tidak ada internet dan file OCR belum tersimpan di perangkat ini. Sambungkan internet lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  if (networkish) {
    return {
      kind: 'cdn',
      title: 'Jalur cadangan OCR tidak terjangkau',
      detail:
        (localFailed ? 'File OCR lokal gagal dimuat, dan ' : '') +
        'cadangan dari CDN (jsDelivr) juga tidak bisa dijangkau. Periksa koneksi internet lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  if (workerish) {
    return {
      kind: 'worker',
      title: 'Worker OCR gagal dimuat',
      detail:
        'Mesin OCR tidak bisa dijalankan di browser ini. Coba muat ulang halaman lalu tekan Coba Lagi, atau isi nota secara manual.',
      rawMessage,
    };
  }
  return {
    kind: 'unknown',
    title: 'OCR gagal',
    detail: 'OCR tidak berhasil membaca foto ini. Tekan Coba Lagi, atau isi nota secara manual.',
    rawMessage,
  };
}

/**
 * Buat worker Tesseract: coba aset LOKAL dulu; bila gagal (deploy lama,
 * SW usang, file corrupt), coba sekali lewat CDN default tesseract.js.
 * createWorker() v6 otomatis menjalankan load + loadLanguage + initialize,
 * jadi bila promise ini resolve, worker siap dipakai; bila reject, KEDUA
 * jalur sudah dicoba. Error akhir membawa flag `localFailed` bila jalur
 * lokal ikut gagal (dipakai describeOcrError()).
 * CATATAN: worker lokal yang gagal load tidak bisa di-terminate (handle
 * tidak dikembalikan saat createWorker reject) — satu worker bocor di
 * jalur error yang jarang terjadi ini, diterima apa adanya.
 */
async function createOcrWorker(
  langs: string,
  logger: (m: { status: string; progress: number }) => void,
) {
  try {
    return await createWorker(langs, undefined, {
      logger,
      workerPath: LOCAL_OCR.workerPath,
      corePath: LOCAL_OCR.corePath,
      langPath: LOCAL_OCR.langPath,
      gzip: false,
    });
  } catch (localErr) {
    try {
      return await createWorker(langs, undefined, { logger });
    } catch (cdnErr) {
      const err: OcrErrorWithFlag =
        cdnErr instanceof Error ? cdnErr : new Error(String(cdnErr));
      err.localFailed = true;
      (err as Error & { cause?: unknown }).cause = localErr;
      throw err;
    }
  }
}

interface TesseractBlock {
  paragraphs?: {
    lines?: {
      words?: { text?: string; confidence?: number }[];
    }[];
  }[];
}

/** Ubah output `blocks` Tesseract menjadi baris + confidence per kata. */
export function blocksToLines(blocks: unknown): OcrLine[] {
  const out: OcrLine[] = [];
  const list = (blocks as TesseractBlock[] | undefined) ?? [];
  for (const block of list) {
    for (const para of block.paragraphs ?? []) {
      for (const line of para.lines ?? []) {
        const words: OcrWord[] = (line.words ?? [])
          .map((w) => ({ text: w.text ?? '', confidence: (w.confidence ?? 0) / 100 }))
          .filter((w) => w.text.trim().length > 0);
        if (words.length === 0) continue;
        const text = words.map((w) => w.text).join(' ');
        const conf = words.reduce((a, w) => a + w.confidence, 0) / words.length;
        out.push({ text, confidence: conf, words });
      }
    }
  }
  return out;
}

/**
 * Jalankan OCR NYATA pada gambar (dataUrl / Blob / elemen gambar).
 * Mengembalikan teks mentah + hasil parse + confidence per baris.
 * Aset OCR dilayani dari aplikasi sendiri (self-hosted, lihat LOCAL_OCR);
 * pertama kali tetap butuh internet untuk mengunduhnya sekali, lalu
 * tersimpan di cache (service worker + IndexedDB tesseract.js).
 * Bila aset lokal + CDN sama-sama gagal, error dilempar dan bisa
 * diklasifikasi dengan describeOcrError().
 */
export async function runOcr(
  image: string | Blob | HTMLImageElement | HTMLCanvasElement,
  opts: RunOcrOptions = {},
): Promise<OcrRunResult> {
  const langs = opts.langs ?? 'ind+eng';
  const worker = await createOcrWorker(langs, (m) => {
    if (m.status === 'recognizing text' && opts.onProgress) opts.onProgress(m.progress, m.status);
    else if (opts.onProgress && (m.status === 'loading tesseract core' || m.status === 'loading language traineddata')) {
      opts.onProgress(m.progress, m.status);
    }
  });
  try {
    // PENTING: v6 hanya mengembalikan `text` bila `output` tidak diisi.
    // `blocks` dibutuhkan untuk confidence per kata/baris.
    const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
    const rawText = data.text ?? '';
    const lines = blocksToLines(data.blocks as unknown);
    const parsed = parseReceiptText(rawText, lines.length > 0 ? lines : undefined);
    return { parsed, rawText, confidence: data.confidence ?? 0, lines };
  } finally {
    await worker.terminate();
  }
}
