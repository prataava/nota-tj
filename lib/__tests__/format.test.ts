import { describe, expect, it } from 'vitest';
import { formatIDR, formatTanggalWIB, normalizeOcrNumber, parseRupiah } from '../format';

describe('formatIDR', () => {
  it('memformat integer rupiah', () => {
    expect(formatIDR(960000)).toBe('Rp 960.000');
    expect(formatIDR(0)).toBe('Rp 0');
    expect(formatIDR(10290000)).toBe('Rp 10.290.000');
  });
});

describe('parseRupiah — angka TANPA titik pemisah ribuan (spek OCR 11:00 WIB)', () => {
  it.each([
    ['111000', 111000],
    ['78000', 78000],
    ['4440000', 4440000],
    ['10290000', 10290000],
    ['Rp 78000', 78000],
    ['Rp78000', 78000],
  ])('%s -> %d', (input, expected) => {
    expect(parseRupiah(input)).toBe(expected);
  });

  it('angka bertitik tetap benar', () => {
    expect(parseRupiah('111.000')).toBe(111000);
    expect(parseRupiah('4.440.000')).toBe(4440000);
    expect(parseRupiah('10.290.000')).toBe(10290000);
    expect(parseRupiah('Rp111.000')).toBe(111000);
  });

  it('varian spasi & desimal', () => {
    expect(parseRupiah('111 000')).toBe(111000);
    expect(parseRupiah('111.000,00')).toBe(111000);
    expect(parseRupiah('111000,00')).toBe(111000);
    expect(parseRupiah('  78.000  ')).toBe(78000);
  });

  it('tidak pernah salah skala: "111000" bukan 111 dan bukan 111.000.000', () => {
    const n = parseRupiah('111000');
    expect(n).not.toBe(111);
    expect(n).not.toBe(111000000);
    expect(n).toBe(111000);
  });

  it('melempar untuk input tanpa angka', () => {
    expect(() => parseRupiah('abc')).toThrow();
    expect(() => parseRupiah('')).toThrow();
    expect(normalizeOcrNumber('Rp')).toBeNull();
  });
});

describe('formatTanggalWIB', () => {
  it('menampilkan tanggal WIB', () => {
    // 2026-12-06T10:00:00Z = 17:00 WIB 6 Des 2026
    expect(formatTanggalWIB('2026-12-06T10:00:00.000Z')).toContain('6 Desember 2026');
  });
});
