import 'fake-indexeddb/auto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_BOSS_WA_NUMBER,
  buildWaMessage,
  buildWaUrl,
  dataUrlToFile,
  getBossWaNumber,
  isValidWaNumber,
  normalizeWaNumber,
  setBossWaNumber,
  shareReceiptToBoss,
} from '../wa';
import { db } from '../db';
import type { Receipt } from '../types';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function receiptBase(over: Partial<Receipt> = {}): Receipt {
  return {
    id: 'r1',
    idempotencyKey: 'k_r1',
    nomor: 'TJ-20261206-0001',
    tanggal: '2026-12-06T08:15:00+07:00',
    items: [
      { id: 'i1', nama: 'Kursi Lipat', qty: 2, hargaSatuan: 75000, jumlah: 150000 },
      { id: 'i2', nama: 'Biaya angkut', qty: 1, hargaSatuan: 25000, jumlah: 25000 },
    ],
    ongkir: 0,
    total: 175000,
    metode: 'tunai',
    diterima: 200000,
    kembalian: 25000,
    status: 'lunas',
    sumber: 'manual',
    staffId: 'demo-andi',
    staffNama: 'Andi Rahman',
    verificationStatus: 'belum_diverifikasi',
    createdBy: 'demo-andi',
    createdAt: '2026-12-06T08:15:00+07:00',
    isDemo: true,
    ...over,
  };
}

describe('normalizeWaNumber', () => {
  it('0812… → 62812…', () => {
    expect(normalizeWaNumber('0812-8600-4159')).toBe('6281286004159');
    expect(normalizeWaNumber('0812 8600 4159')).toBe('6281286004159');
    expect(normalizeWaNumber('081286004159')).toBe('6281286004159');
  });
  it('+62812… → 62812… (tanpa +)', () => {
    expect(normalizeWaNumber('+6281286004159')).toBe('6281286004159');
    expect(normalizeWaNumber('+62 812-8600-4159')).toBe('6281286004159');
  });
  it('62812… tetap', () => {
    expect(normalizeWaNumber('6281286004159')).toBe('6281286004159');
  });
  it('812… (tanpa 0/62) → 62812…', () => {
    expect(normalizeWaNumber('81286004159')).toBe('6281286004159');
  });
  it('default = 0812-8600-4159', () => {
    expect(DEFAULT_BOSS_WA_NUMBER).toBe('0812-8600-4159');
    expect(normalizeWaNumber(DEFAULT_BOSS_WA_NUMBER)).toBe('6281286004159');
  });
});

describe('isValidWaNumber', () => {
  it('menerima nomor HP Indonesia yang benar', () => {
    expect(isValidWaNumber('6281286004159')).toBe(true);
    expect(isValidWaNumber('628123456789')).toBe(true);
  });
  it('menolak nomor terlalu pendek / bukan 08', () => {
    expect(isValidWaNumber('62812')).toBe(false);
    expect(isValidWaNumber('62123456789')).toBe(false); // 62 + 1… bukan 8
    expect(isValidWaNumber('081286004159')).toBe(false); // belum dinormalisasi
    expect(isValidWaNumber('')).toBe(false);
  });
});

describe('get/set nomor bos (settings bossWaNumber)', () => {
  it('default bila belum pernah diset', async () => {
    expect(await getBossWaNumber()).toBe('6281286004159');
  });
  it('set lalu get mengembalikan nomor baru (ternormalisasi)', async () => {
    await setBossWaNumber('0813-1111-2222');
    expect(await getBossWaNumber()).toBe('6281311112222');
    // Disimpan sebagai settings key bossWaNumber.
    expect((await db.settings.get('bossWaNumber'))?.value).toBe('6281311112222');
  });
  it('set menolak nomor tidak valid', async () => {
    await expect(setBossWaNumber('123')).rejects.toThrow(/tidak valid/);
    await expect(setBossWaNumber('bukan nomor')).rejects.toThrow(/tidak valid/);
    expect(await getBossWaNumber()).toBe('6281286004159');
  });
  it('get mengabaikan settings rusak dan memakai default', async () => {
    await db.settings.put({ key: 'bossWaNumber', value: 'rusak' });
    expect(await getBossWaNumber()).toBe('6281286004159');
  });
});

describe('buildWaMessage — tunai', () => {
  const r = receiptBase();
  it('berisi nomor nota, tanggal Indonesia, item, total, cara bayar, diterima + kembalian, Ibu, nama staff', () => {
    const teks = buildWaMessage(r, { staffNama: 'Andi Rahman', adaFotoNota: true, adaBuktiBayar: false });
    expect(teks).toContain('Halo Ibu');
    expect(teks).toContain('TJ-20261206-0001');
    expect(teks).toContain('6 Desember 2026');
    expect(teks).toContain('• 2× Kursi Lipat — Rp 150.000');
    expect(teks).toContain('• 1× Biaya angkut — Rp 25.000');
    expect(teks).toContain('Total: Rp 175.000');
    expect(teks).toContain('Dibayar: Tunai');
    expect(teks).toContain('Diterima: Rp 200.000');
    expect(teks).toContain('Kembalian: Rp 25.000');
    expect(teks).toContain('— Andi Rahman');
  });
  it('klaim foto terlampir hanya bila adaFotoNota true', () => {
    expect(
      buildWaMessage(r, { staffNama: 'Andi', adaFotoNota: true, adaBuktiBayar: false }),
    ).toContain('Foto nota terlampir.');
    const tanpa = buildWaMessage(r, { staffNama: 'Andi', adaFotoNota: false, adaBuktiBayar: false });
    expect(tanpa).not.toContain('Foto nota terlampir.');
    expect(tanpa).toContain('Foto nota tidak terlampir di aplikasi.');
  });
  it('tidak menyebut bukti transfer untuk tunai', () => {
    const teks = buildWaMessage(r, { staffNama: 'Andi', adaFotoNota: false, adaBuktiBayar: false });
    expect(teks).not.toMatch(/Bukti transfer|Bukti pembayaran QRIS/);
  });
});

describe('buildWaMessage — transfer / QRIS (klaim lampiran jujur)', () => {
  const transfer = receiptBase({
    nomor: 'TJ-20261206-0003',
    items: [{ id: 'i1', nama: 'Lemari plastik', qty: 1, hargaSatuan: 450000, jumlah: 450000 }],
    total: 450000,
    metode: 'transfer',
    diterima: undefined,
    kembalian: undefined,
  });
  it('transfer tanpa bukti → "belum terlampir", tanpa diterima/kembalian', () => {
    const teks = buildWaMessage(transfer, { staffNama: 'Andi Rahman', adaFotoNota: false, adaBuktiBayar: false });
    expect(teks).toContain('TJ-20261206-0003');
    expect(teks).toContain('Total: Rp 450.000');
    expect(teks).toContain('Dibayar: Transfer');
    expect(teks).not.toContain('Diterima:');
    expect(teks).not.toContain('Kembalian:');
    expect(teks).not.toContain('Bukti transfer terlampir.');
    expect(teks).toContain('Bukti transfer belum terlampir di aplikasi — bisa dilampirkan manual di WhatsApp.');
  });
  it('transfer dengan bukti → klaim "Bukti transfer terlampir."', () => {
    const teks = buildWaMessage(transfer, { staffNama: 'Andi Rahman', adaFotoNota: true, adaBuktiBayar: true });
    expect(teks).toContain('Bukti transfer terlampir.');
    expect(teks).not.toContain('belum terlampir');
  });
  it('QRIS tanpa bukti → klaim jujur QRIS, dengan bukti → terlampir', () => {
    const qris = receiptBase({ metode: 'qris', diterima: undefined, kembalian: undefined });
    const tanpa = buildWaMessage(qris, { staffNama: 'Andi', adaFotoNota: false, adaBuktiBayar: false });
    expect(tanpa).toContain('Dibayar: QRIS');
    expect(tanpa).toContain('Bukti pembayaran QRIS belum terlampir di aplikasi — bisa dilampirkan manual di WhatsApp.');
    const dengan = buildWaMessage(qris, { staffNama: 'Andi', adaFotoNota: false, adaBuktiBayar: true });
    expect(dengan).toContain('Bukti pembayaran QRIS terlampir.');
  });
  it('nama staff fallback ke opts.staffNama bila receipt.staffNama kosong', () => {
    const teks = buildWaMessage({ ...transfer, staffNama: undefined }, { staffNama: 'Budi', adaFotoNota: false, adaBuktiBayar: false });
    expect(teks).toContain('— Budi');
  });
});

describe('buildWaUrl', () => {
  it('wa.me 6281286004159 + teks ter-encode', () => {
    const url = buildWaUrl('0812-8600-4159', 'Halo Ibu, Nota TJ-20261206-0001 Total Rp 175.000');
    expect(url.startsWith('https://wa.me/6281286004159?text=')).toBe(true);
    expect(url).toContain(encodeURIComponent('Halo Ibu, Nota TJ-20261206-0001 Total Rp 175.000'));
    expect(new URL(url).searchParams.get('text')).toBe('Halo Ibu, Nota TJ-20261206-0001 Total Rp 175.000');
  });
  it('menerima nomor +62 / 62 langsung', () => {
    expect(buildWaUrl('+6281286004159', 'x')).toBe('https://wa.me/6281286004159?text=x');
  });
});

describe('dataUrlToFile', () => {
  it('dataUrl PNG 1×1 → File dengan nama + tipe benar', async () => {
    const tiny =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    const f = await dataUrlToFile(tiny, 'nota-TJ-1.png');
    expect(f.name).toBe('nota-TJ-1.png');
    expect(f.type).toBe('image/png');
    expect(f.size).toBeGreaterThan(0);
  });
});

describe('shareReceiptToBoss', () => {
  const teks = 'Halo Ibu, Nota TJ-20261206-0001 Total Rp 175.000';
  const tiny =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

  it('fallback wa-me bila navigator.share tidak tersedia (headless): window.open dipanggil, fotoTerkirim false', async () => {
    const open = vi.fn();
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('window', { open });
    const hasil = await shareReceiptToBoss({
      teks,
      nomor: '0812-8600-4159',
      foto: [{ nama: 'nota.jpg', dataUrl: tiny }],
    });
    expect(hasil).toEqual({ cara: 'wa-me', teksTerkirim: true, fotoTerkirim: false });
    expect(open).toHaveBeenCalledTimes(1);
    const url = String(open.mock.calls[0]![0]);
    expect(url.startsWith('https://wa.me/6281286004159?text=')).toBe(true);
    expect(url).toContain(encodeURIComponent(teks));
  });

  it('share sukses bila canShare files true: fotoTerkirim true, window.open TIDAK dipanggil', async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const open = vi.fn();
    vi.stubGlobal('navigator', { share, canShare: () => true });
    vi.stubGlobal('window', { open });
    const hasil = await shareReceiptToBoss({
      teks,
      nomor: '0812-8600-4159',
      foto: [{ nama: 'nota.png', dataUrl: tiny }],
    });
    expect(hasil).toEqual({ cara: 'share', teksTerkirim: true, fotoTerkirim: true });
    expect(share).toHaveBeenCalledTimes(1);
    const arg = share.mock.calls[0]![0] as { files: File[]; text: string };
    expect(arg.text).toBe(teks);
    expect(arg.files).toHaveLength(1);
    expect(arg.files[0]!.name).toBe('nota.png');
    expect(open).not.toHaveBeenCalled();
  });

  it('pengguna membatalkan share (AbortError) → dibatalkan true, tidak fallback ke wa.me', async () => {
    const err = new DOMException('Batal', 'AbortError');
    const share = vi.fn().mockRejectedValue(err);
    const open = vi.fn();
    vi.stubGlobal('navigator', { share, canShare: () => true });
    vi.stubGlobal('window', { open });
    const hasil = await shareReceiptToBoss({
      teks,
      nomor: '0812-8600-4159',
      foto: [{ nama: 'nota.png', dataUrl: tiny }],
    });
    expect(hasil.dibatalkan).toBe(true);
    expect(hasil.teksTerkirim).toBe(false);
    expect(hasil.fotoTerkirim).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });

  it('canShare false → fallback wa-me (foto TIDAK diklaim terkirim)', async () => {
    const share = vi.fn();
    const open = vi.fn();
    vi.stubGlobal('navigator', { share, canShare: () => false });
    vi.stubGlobal('window', { open });
    const hasil = await shareReceiptToBoss({
      teks,
      nomor: '0812-8600-4159',
      foto: [{ nama: 'nota.png', dataUrl: tiny }],
    });
    expect(hasil.cara).toBe('wa-me');
    expect(hasil.fotoTerkirim).toBe(false);
    expect(share).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
