/**
 * lib/__tests__/ocr-parse.test.ts — parser OCR nota (lib/ocr.ts).
 *
 * Dua sumber kebenaran:
 * 1. Teks TASIK JAYA "bersih" (seolah OCR membaca sempurna), versi bertitik
 *    DAN tanpa titik — keduanya HARUS lolos validasi silang dengan angka
 *    yang sama (40×111.000=4.440.000, 50×78.000=3.900.000,
 *    25×78.000=1.950.000, TOTAL 10.290.000).
 * 2. Teks mentah OCR NYATA dari foto TASIK JAYA (tesseract.js v6 ind+eng,
 *    6 Des 2026 — lihat docs/OCR-TASIK-JAYA-TEST.md): parser TIDAK BOLEH
 *    mengarang item/total dari teks sampah; hasilnya harus needsManualEntry.
 */
import { describe, expect, it } from 'vitest';
import { crossValidateReceipt } from '../validate';
import {
  blocksToLines,
  parseOcrDate,
  parseReceiptText,
  type OcrLine,
} from '../ocr';

function lines(text: string, conf = 0.95, lowWords: Record<number, string[]> = {}): OcrLine[] {
  return text
    .split('\n')
    .filter((t) => t.trim().length > 0)
    .map((t, i) => ({
      text: t,
      confidence: conf,
      words: t
        .split(/\s+/)
        .map((w) => ({ text: w, confidence: (lowWords[i] ?? []).includes(w) ? 0.3 : conf })),
    }));
}

const TASIK_BERTITIK = `TASIK JAYA
Toko Perabotan
3/12/2026
40 Cangkir SET Merah 111.000 4.440.000
50 Cangkir SET Pink 78.000 3.900.000
25 Cangkir SET Biru Tua 78.000 1.950.000
TOTAL 10.290.000`;

const TASIK_TANPA_TITIK = `TASIK JAYA
3/12/2026
40 Cangkir SET Merah 111000 4440000
50 Cangkir SET Pink 78000 3900000
25 Cangkir SET Biru Tua 78000 1950000
TOTAL 10290000`;

describe('parseReceiptText — TASIK JAYA', () => {
  it('versi bertitik: 3 item + total lolos validasi silang', () => {
    const p = parseReceiptText(TASIK_BERTITIK, lines(TASIK_BERTITIK));
    expect(p.toko).toBe('TASIK JAYA');
    expect(p.tanggalIso).toBe('2026-12-03T00:00:00.000Z');
    expect(p.total).toBe(10290000);
    expect(p.items).toHaveLength(3);
    expect(p.items[0]!).toMatchObject({ nama: 'Cangkir SET Merah', qty: 40, hargaSatuan: 111000, jumlah: 4440000 });
    expect(p.items[1]!).toMatchObject({ nama: 'Cangkir SET Pink', qty: 50, hargaSatuan: 78000, jumlah: 3900000 });
    expect(p.items[2]!).toMatchObject({ nama: 'Cangkir SET Biru Tua', qty: 25, hargaSatuan: 78000, jumlah: 1950000 });
    expect(p.needsManualEntry).toBe(false);
    expect(crossValidateReceipt(p.items, p.total ?? 0).valid).toBe(true);
  });

  it('versi tanpa titik: angka dibaca apa adanya (111000, bukan 111)', () => {
    const p = parseReceiptText(TASIK_TANPA_TITIK, lines(TASIK_TANPA_TITIK));
    expect(p.total).toBe(10290000);
    expect(p.items).toHaveLength(3);
    expect(p.items[0]!).toMatchObject({ qty: 40, hargaSatuan: 111000, jumlah: 4440000 });
    expect(p.items[1]!).toMatchObject({ qty: 50, hargaSatuan: 78000, jumlah: 3900000 });
    expect(p.items[2]!).toMatchObject({ qty: 25, hargaSatuan: 78000, jumlah: 1950000 });
    expect(crossValidateReceipt(p.items, p.total ?? 0).valid).toBe(true);
  });

  it('baris 1 (varian warna) ditandai ragu bila kata variannya low-confidence', () => {
    // "Merah" terbaca dengan confidence rendah -> baris 1 lowConfidence.
    const ls = lines(TASIK_BERTITIK, 0.95, { 3: ['Merah'] });
    const p = parseReceiptText(TASIK_BERTITIK, ls);
    expect(p.items[0]!.lowConfidence).toBe(true);
    expect(p.items[0]!.note).toMatch(/ragu|belum pasti/i);
    // Baris lain tetap yakin.
    expect(p.items[1]!.lowConfidence).toBe(false);
    expect(p.items[2]!.lowConfidence).toBe(false);
  });

  it('baris dengan hitung silang salah ditandai (qty x harga != jumlah)', () => {
    const text = `TOKO ABC
10 Pensil 5000 49000
TOTAL 49000`;
    const p = parseReceiptText(text, lines(text));
    expect(p.items).toHaveLength(1);
    expect(p.items[0]!.lowConfidence).toBe(true);
    expect(crossValidateReceipt(p.items, p.total ?? 0).valid).toBe(false);
  });
});

describe('parseReceiptText — pola nota umum', () => {
  it('pola "nama qty x harga" (nota cetak)', () => {
    const text = `TOKO JAYA
Kopi Hitam 1 x Rp 25.000
Nasi Goreng 1 x Rp 90.000
Es Teh Manis 2 x 20000
TOTAL 155.000`;
    const p = parseReceiptText(text, lines(text));
    expect(p.items).toHaveLength(3);
    expect(p.items[0]!).toMatchObject({ nama: 'Kopi Hitam', qty: 1, hargaSatuan: 25000, jumlah: 25000 });
    expect(p.items[2]!).toMatchObject({ nama: 'Es Teh Manis', qty: 2, hargaSatuan: 20000, jumlah: 40000 });
    expect(p.total).toBe(155000);
    expect(crossValidateReceipt(p.items, p.total ?? 0).valid).toBe(true);
  });

  it('pola "nama harga jumlah" tanpa qty eksplisit (qty = jumlah/harga)', () => {
    const text = `TOKO JAYA
Gula Pasir 15000 45000
TOTAL 45000`;
    const p = parseReceiptText(text, lines(text));
    expect(p.items).toHaveLength(1);
    expect(p.items[0]!).toMatchObject({ nama: 'Gula Pasir', qty: 3, hargaSatuan: 15000, jumlah: 45000 });
  });

  it('subtotal, diskon, ongkir, diterima, kembalian, metode tunai terbaca', () => {
    const text = `TOKO JAYA
Beras 2 x 50000
SUBTOTAL 100.000
DISKON 10.000
TOTAL 90.000
TUNAI 100.000
KEMBALI 10.000`;
    const p = parseReceiptText(text, lines(text));
    expect(p.subtotal).toBe(100000);
    expect(p.diskon).toBe(10000);
    expect(p.total).toBe(90000);
    expect(p.diterima).toBe(100000);
    expect(p.kembalian).toBe(10000);
    expect(p.metode).toBe('tunai');
  });

  it('tanggal Indonesia "3 Des 2026" terbaca', () => {
    const text = `TOKO JAYA
3 Des 2026
Beras 1 x 50000
TOTAL 50000`;
    const p = parseReceiptText(text, lines(text));
    expect(p.tanggalIso).toBe('2026-12-03T00:00:00.000Z');
  });
});

describe('parseReceiptText — teks mentah OCR NYATA TASIK JAYA (jujur)', () => {
  // Teks VERBATIM dari tesseract.js v6 ind+eng, 6 Des 2026 (crop + upscale,
  // confidence keseluruhan 66). Lihat docs/OCR-TASIK-JAYA-TEST.md.
  const RAW_CROP_BIG = `roko Perabotan . Peralatan Rumah Tangga . Elektronik KASIR Pu Rab bada PA ama kasa aa Maa APA
Alamat : Par, Mampang Prpt, Jl. Mampang Prapatan Raya No. SB,
A | Mampang Prapatan, Jakarta Selatan, 12790 TUAN MS cation EA : ;
No. Telp : 0821 2976 2086 . 0812 8488 22583 TOKO SR
SD | | Pun EY row 24906 7 aN |
ea pe 9 D4
PE R H A T I A N || / Tanda Terima Hormat Kami, TOTAL /0 i 7 0 an
Parang Sudah dibelj tidak bisa | 4
" lukar aq, dikembalikan, ONGKIR / pp
6Cualj ada Perjanjian Sebelumnya
( ) ) SISA |
i ods & BA Fy
YE Te`;

  const RAW_CROP = `Ti £2 WTA : .
ren poy....., 20,9 { ARE
TASIK JAYA Ff TEMA
Toko Perabotan . Peralatan Rumah Tangga * Blektronik KASIR PUN Pena baka diarea oi ISLE Ws
Alamat Par Mampang Prpt, Jl. Mampang Prapatan Raya No. 58, :
A | Mampang Prapatan, Jakarta Selatan, 12790 TUAN oy a ws ei pis ea NE ¢ :
¢ No Telp 0821 2976 2986 0812 8488 2253 TOKO i rR
OTA NO : te nan aden, 5 459 :
ary) MA Meh nba spa na | Harga | JUMLAH Gd
so | | Pos | 35mg | 3960 om
fe Ba ? £2 4 :
"ERY AT) a N |i Tanda Terima Hormat Kami, TOTAL /0 Zz 7 0 an
parang Sudah dibeli tidak bisa .
”! tukar ata, dikembalikan, ONGKIR / pp
Kecuali ada Perjanjian Sebelumnya
( ) ) SISA`;

  it('crop+upscale: TIDAK mengarang item/total — wajib input manual', () => {
    const p = parseReceiptText(RAW_CROP_BIG);
    expect(p.items).toHaveLength(0);
    expect(p.total).toBeUndefined();
    expect(p.tanggalIso).toBeUndefined();
    expect(p.needsManualEntry).toBe(true);
    expect(p.warnings.length).toBeGreaterThan(0);
  });

  it('crop biasa: nama toko terbaca, tapi item/total tetap tidak terbaca', () => {
    const p = parseReceiptText(RAW_CROP);
    expect(p.toko).toMatch(/^TASIK JAYA/);
    expect(p.items).toHaveLength(0);
    expect(p.total).toBeUndefined();
    expect(p.needsManualEntry).toBe(true);
  });
});

describe('parseOcrDate', () => {
  it.each([
    ['3/12/2026', '2026-12-03T00:00:00.000Z'],
    ['03-12-26', '2026-12-03T00:00:00.000Z'],
    ['3 Des 2026', '2026-12-03T00:00:00.000Z'],
    ['21/10/2024 09:38', '2024-10-21T00:00:00.000Z'],
  ])('%s -> %s', (input, expected) => {
    expect(parseOcrDate(input)).toBe(expected);
  });

  it.each([['32/13/2026'], ['99/99/9999'], ['bukan tanggal'], ['']])(
    '%s -> null',
    (input) => {
      expect(parseOcrDate(input)).toBeNull();
    },
  );
});

describe('blocksToLines', () => {
  it('mengubah blocks Tesseract menjadi baris + confidence kata (0..1)', () => {
    const blocks = [
      {
        paragraphs: [
          {
            lines: [
              { words: [{ text: 'TASIK', confidence: 96 }, { text: 'JAYA', confidence: 94 }] },
              { words: [{ text: 'TOTAL', confidence: 90 }, { text: '10290000', confidence: 40 }] },
            ],
          },
        ],
      },
    ];
    const ls = blocksToLines(blocks);
    expect(ls).toHaveLength(2);
    expect(ls[0]).toMatchObject({ text: 'TASIK JAYA', confidence: 0.95 });
    expect(ls[1]?.words[1]).toMatchObject({ text: '10290000', confidence: 0.4 });
  });

  it('blocks kosong -> baris kosong', () => {
    expect(blocksToLines(undefined)).toEqual([]);
    expect(blocksToLines([])).toEqual([]);
  });
});
