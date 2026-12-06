import { describe, expect, it } from 'vitest';
import { crossValidateReceipt, gateAngkaNota } from '../validate';

/**
 * Gate ANGKA pop-up "Cek Lagi" (FIX-ANGKA, perintah user 13:03 WIB 6 Des
 * 2026: "namanya gapapa salah, yg penting total angkanya ... harus dicek
 * lagi muncul pop up").
 *
 * Aturan yang diuji: nama TIDAK PERNAH menghalangi simpan; yang
 * menghalangi hanya angka kosong, qty × harga != jumlah, total tidak
 * cocok, atau (tunai) uang diterima kurang.
 */
const TASIK = [
  { id: 'i1', nama: 'Cangkir SET', qty: 40, hargaSatuan: 111000, jumlah: 4440000 },
  { id: 'i2', nama: 'Cangkir SET', qty: 50, hargaSatuan: 78000, jumlah: 3900000 },
  { id: 'i3', nama: 'Cangkir SET', qty: 25, hargaSatuan: 78000, jumlah: 1950000 },
];
const TASIK_TOTAL = 10290000;

describe('gateAngkaNota — angka TASIK JAYA', () => {
  it('angka TASIK JAYA yang benar lolos (tunai, diterima pas)', () => {
    const g = gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'tunai', diterima: TASIK_TOTAL });
    expect(g.numbersOk).toBe(true);
    expect(g.issues).toHaveLength(0);
  });

  it('angka TASIK JAYA lolos untuk transfer (diterima tidak dicek)', () => {
    const g = gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'transfer', diterima: 0 });
    expect(g.numbersOk).toBe(true);
  });

  it('diskon diperhitungkan: Σ − diskon = total lolos', () => {
    const g = gateAngkaNota(TASIK, TASIK_TOTAL - 90000, {
      diskon: 90000,
      metode: 'tunai',
      diterima: TASIK_TOTAL - 90000,
    });
    expect(g.numbersOk).toBe(true);
    expect(g.totalMismatch).toBe(false);
  });

  it('crossValidateReceipt dengan diskon lolos (regresi bug lama)', () => {
    const r = crossValidateReceipt(TASIK, TASIK_TOTAL - 90000, 0, 90000);
    expect(r.valid).toBe(true);
    // Tanpa diskon, total yang sama harus DITANDAI tidak cocok.
    expect(crossValidateReceipt(TASIK, TASIK_TOTAL - 90000).valid).toBe(false);
  });

  it('nama kosong / salah TIDAK menghalangi simpan', () => {
    const tanpaNama = TASIK.map((it) => ({ ...it, nama: '' }));
    const g = gateAngkaNota(tanpaNama, TASIK_TOTAL, { metode: 'tunai', diterima: TASIK_TOTAL });
    expect(g.numbersOk).toBe(true);
    const salahNama = TASIK.map((it) => ({ ...it, nama: 'SALAH TOTAL' }));
    expect(gateAngkaNota(salahNama, TASIK_TOTAL, { metode: 'tunai', diterima: TASIK_TOTAL }).numbersOk).toBe(true);
  });

  it('angka kosong memblokir + menandai barisnya', () => {
    const kosong = [{ id: 'x', nama: 'Cangkir SET', qty: 40, hargaSatuan: 0, jumlah: 0 }];
    const g = gateAngkaNota(kosong, 0, { metode: 'tunai', diterima: 0 });
    expect(g.numbersOk).toBe(false);
    expect(g.emptyRowIds).toContain('x');
    expect(g.issues.some((i) => i.includes('harga satuan') && i.includes('masih kosong'))).toBe(true);
    expect(g.issues.some((i) => i.includes('Total nota masih kosong'))).toBe(true);
  });

  it('0 item + total 0 tetap memblokir (total wajib diisi)', () => {
    const g = gateAngkaNota([], 0);
    expect(g.numbersOk).toBe(false);
    expect(g.issues.some((i) => i.includes('Total nota masih kosong'))).toBe(true);
  });

  it('0 item + total > 0 LOLOS (mode total-saja: tanpa rincian baris)', () => {
    const g = gateAngkaNota([], TASIK_TOTAL, { metode: 'tunai', diterima: TASIK_TOTAL });
    expect(g.numbersOk).toBe(true);
    expect(g.totalMismatch).toBe(false);
    expect(g.issues).toHaveLength(0);
    // Transfer juga lolos tanpa item.
    expect(gateAngkaNota([], TASIK_TOTAL, { metode: 'transfer' }).numbersOk).toBe(true);
  });

  it('gate bukti: transfer/QRIS tanpa bukti memblokir, dengan bukti lolos, tunai tanpa bukti lolos', () => {
    const tanpaBukti = gateAngkaNota([], TASIK_TOTAL, { metode: 'transfer', butuhBukti: true, buktiAda: false });
    expect(tanpaBukti.numbersOk).toBe(false);
    expect(tanpaBukti.buktiOk).toBe(false);
    expect(tanpaBukti.issues.some((i) => i.includes('Wajib upload bukti transfer/QRIS yang jelas'))).toBe(true);

    const denganBukti = gateAngkaNota([], TASIK_TOTAL, { metode: 'transfer', butuhBukti: true, buktiAda: true });
    expect(denganBukti.numbersOk).toBe(true);
    expect(denganBukti.buktiOk).toBe(true);

    const qrisDenganBukti = gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'qris', butuhBukti: true, buktiAda: true });
    expect(qrisDenganBukti.numbersOk).toBe(true);
    const qrisTanpaBukti = gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'qris', butuhBukti: true, buktiAda: false });
    expect(qrisTanpaBukti.numbersOk).toBe(false);

    // Tunai tidak butuh bukti.
    const tunai = gateAngkaNota([], TASIK_TOTAL, { metode: 'tunai', diterima: TASIK_TOTAL, butuhBukti: false, buktiAda: false });
    expect(tunai.numbersOk).toBe(true);
    expect(tunai.buktiOk).toBe(true);
  });

  it('qty × harga != jumlah memblokir + menandai baris + menyebut seharusnya', () => {
    const salah = [{ id: 'b', nama: 'Cangkir SET', qty: 50, hargaSatuan: 78000, jumlah: 3900001 }];
    const g = gateAngkaNota(salah, 3900001, { metode: 'transfer' });
    expect(g.numbersOk).toBe(false);
    expect(g.mismatchRowIds).toContain('b');
    expect(g.issues.some((i) => i.includes('seharusnya') && i.includes('3.900.000'))).toBe(true);
  });

  it('total tidak cocok dengan hitungan item memblokir', () => {
    const g = gateAngkaNota(TASIK, 10000000, { metode: 'transfer' });
    expect(g.numbersOk).toBe(false);
    expect(g.totalMismatch).toBe(true);
    expect(g.issues.some((i) => i.includes('Total tertulis') && i.includes('tidak sama'))).toBe(true);
  });

  it('tunai dengan uang diterima kurang memblokir; transfer tidak', () => {
    const kurang = gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'tunai', diterima: 10000000 });
    expect(kurang.numbersOk).toBe(false);
    expect(kurang.diterimaKurang).toBe(true);
    expect(gateAngkaNota(TASIK, TASIK_TOTAL, { metode: 'qris', diterima: 0 }).numbersOk).toBe(true);
  });

  it('ongkir masuk hitungan total', () => {
    const g = gateAngkaNota(TASIK, TASIK_TOTAL + 15000, { ongkir: 15000, metode: 'transfer' });
    expect(g.numbersOk).toBe(true);
    expect(gateAngkaNota(TASIK, TASIK_TOTAL, { ongkir: 15000, metode: 'transfer' }).numbersOk).toBe(false);
  });
});
