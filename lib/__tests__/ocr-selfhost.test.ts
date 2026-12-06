/**
 * lib/__tests__/ocr-selfhost.test.ts — FIX2-D: OCR self-hosted + klasifikasi
 * error + draf kosong untuk "Isi Manual Saja".
 *
 * - LOCAL_OCR menunjuk ke aset public/ (bukan CDN).
 * - describeOcrError() membedakan CDN / lokal / worker / unknown dari
 *   pesan error mentah (dipakai banner persisten app/scan/page.tsx).
 * - parseReceiptText('') menghasilkan draf kosong needsManualEntry (jalur
 *   "Isi Manual Saja" tanpa OCR).
 */
import { describe, expect, it } from 'vitest';
import { describeOcrError, LOCAL_OCR, parseReceiptText } from '../ocr';

describe('LOCAL_OCR (self-hosted)', () => {
  it('menunjuk ke aset public/, bukan CDN', () => {
    expect(LOCAL_OCR.workerPath).toBe('/tesseract/worker.min.js');
    expect(LOCAL_OCR.corePath).toBe('/tesseract');
    expect(LOCAL_OCR.langPath).toBe('/tessdata');
    expect(LOCAL_OCR.workerPath).not.toContain('cdn');
    expect(LOCAL_OCR.langPath).not.toContain('cdn');
  });
});

describe('describeOcrError', () => {
  // CATATAN: kind 'offline' hanya terjangkau di browser (butuh window +
  // navigator.onLine === false); di Node, navigator.onLine selalu false
  // sehingga sengaja diabaikan — tidak di-test di sini.
  it('CDN tidak terjangkau (pesan menyebut jsdelivr)', () => {
    const f = describeOcrError(
      new Error('Network error while fetching https://cdn.jsdelivr.net/npm/@tesseract.js-data/ind/4.0.0_best_int/ind.traineddata.gz. Response code: 503'),
    );
    expect(f.kind).toBe('cdn');
    expect(f.title).toMatch(/cadangan/i);
  });

  it('file lokal tidak ditemukan (pesan menyebut /tessdata/)', () => {
    const f = describeOcrError(
      new Error('Network error while fetching http://localhost:3000/tessdata/ind.traineddata. Response code: 404'),
    );
    expect(f.kind).toBe('local');
  });

  it('worker gagal dimuat', () => {
    const f = describeOcrError(new Error('Failed to load TesseractCore'));
    expect(f.kind).toBe('worker');
  });

  it('error tak dikenal tetap menghasilkan banner (unknown)', () => {
    const f = describeOcrError(new Error('sesuatu yang aneh'));
    expect(f.kind).toBe('unknown');
    expect(f.title).toBeTruthy();
    expect(f.detail).toBeTruthy();
    expect(f.rawMessage).toBe('sesuatu yang aneh');
  });

  it('localFailed=true ikut dijelaskan pada kind cdn', () => {
    const err = new Error('Network error while fetching https://cdn.jsdelivr.net/npm/x. Response code: 503');
    (err as Error & { localFailed?: boolean }).localFailed = true;
    const f = describeOcrError(err);
    expect(f.kind).toBe('cdn');
    expect(f.detail).toMatch(/lokal/i);
  });
});

describe('draf kosong untuk Isi Manual Saja', () => {
  it("parseReceiptText('') -> needsManualEntry, aman untuk ScanReview", () => {
    const p = parseReceiptText('');
    expect(p.needsManualEntry).toBe(true);
    expect(p.items).toEqual([]);
    expect(p.total).toBeUndefined();
    expect(p.warnings.length).toBeGreaterThan(0);
  });
});
