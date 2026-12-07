import { describe, expect, it } from 'vitest';
import { crossValidateReceipt } from '../validate';
import type { ReceiptItem } from '../types';
import { parseRupiah } from '../format';

/**
 * Data TASIK JAYA dalam DUA versi — angka bertitik dan TANPA titik.
 * Keduanya harus lolos validasi silang (qty × harga = jumlah, Σ = total).
 */
const TASIK_DOTTED = {
  items: [
    { nama: 'Cangkir SET', qty: 40, harga: '111.000', jumlah: '4.440.000' },
    { nama: 'Cangkir SET', qty: 50, harga: '78.000', jumlah: '3.900.000' },
    { nama: 'Cangkir SET', qty: 25, harga: '78.000', jumlah: '1.950.000' },
  ],
  total: '10.290.000',
};

const TASIK_PLAIN = {
  items: [
    { nama: 'Cangkir SET', qty: 40, harga: '111000', jumlah: '4440000' },
    { nama: 'Cangkir SET', qty: 50, harga: '78000', jumlah: '3900000' },
    { nama: 'Cangkir SET', qty: 25, harga: '78000', jumlah: '1950000' },
  ],
  total: '10290000',
};

function toItems(v: typeof TASIK_DOTTED) {
  return v.items.map((it, i) => ({
    id: `tasik-i${i + 1}`,
    nama: it.nama,
    qty: it.qty,
    hargaSatuan: parseRupiah(it.harga),
    jumlah: parseRupiah(it.jumlah),
  }));
}

describe('crossValidateReceipt — TASIK JAYA', () => {
  it('versi bertitik lolos', () => {
    const r = crossValidateReceipt(toItems(TASIK_DOTTED), parseRupiah(TASIK_DOTTED.total));
    expect(r.valid).toBe(true);
    expect(r.mismatches).toHaveLength(0);
  });

  it('versi TANPA titik lolos (angka OCR mentah)', () => {
    const r = crossValidateReceipt(toItems(TASIK_PLAIN), parseRupiah(TASIK_PLAIN.total));
    expect(r.valid).toBe(true);
    expect(r.mismatches).toHaveLength(0);
  });

  it('nota TASIK JAYA lolos validasi silang', () => {
    // Nota arsip TASIK JAYA (foto asli public/demo/tasik-jaya.jpg) —
    // dibangun langsung di sini, bukan dari seed demo (sudah dihapus).
    const tasikItems: ReceiptItem[] = toItems(TASIK_DOTTED).map((it, i) =>
      i === 0
        ? { ...it, lowConfidence: true, catatan: 'varian warna belum pasti — perlu dikoreksi' }
        : it,
    );
    const r = crossValidateReceipt(tasikItems, parseRupiah(TASIK_DOTTED.total), 0);
    expect(r.valid).toBe(true);
    // Baris 1 tetap ber-flag lowConfidence (varian warna belum pasti)
    const firstItem = tasikItems[0];
    if (!firstItem) throw new Error('nota TASIK JAYA harus punya minimal 1 item');
    expect(firstItem.lowConfidence).toBe(true);
    expect(firstItem.catatan).toContain('varian warna belum pasti');
  });

  it('menandai baris yang salah hitung (bukan throw diam-diam)', () => {
    const r = crossValidateReceipt(
      [
        { id: 'a', nama: 'Cangkir SET', qty: 40, hargaSatuan: 111000, jumlah: 4440000 },
        { id: 'b', nama: 'Cangkir SET', qty: 50, hargaSatuan: 78000, jumlah: 3900001 },
      ],
      8340001,
    );
    expect(r.valid).toBe(false);
    expect(r.mismatches.some((m) => m.kind === 'item' && m.itemId === 'b')).toBe(true);
  });

  it('menandai total yang tidak cocok', () => {
    const r = crossValidateReceipt(
      [{ id: 'a', nama: 'Meja', qty: 1, hargaSatuan: 160000, jumlah: 160000 }],
      170000,
    );
    expect(r.valid).toBe(false);
    expect(r.mismatches.some((m) => m.kind === 'total')).toBe(true);
  });
});
