import { describe, expect, it } from 'vitest';
import {
  AUTOCROP_MAX_AREA_FRACTION,
  AUTOCROP_MIN_AREA_FRACTION,
  isConvexQuad,
  isValidReceiptQuad,
  orderPoints,
  padQuad,
  polygonArea,
  type Point,
} from '../autocrop';

// Foto acuan 900x1600 (hasil downscale foto demo 2160x3840).
const W = 900;
const H = 1600;

describe('orderPoints', () => {
  it('mengurutkan 4 titik acak menjadi TL, TR, BR, BL', () => {
    const shuffled: Point[] = [
      { x: 800, y: 1500 }, // BR
      { x: 100, y: 100 }, // TL
      { x: 800, y: 100 }, // TR
      { x: 100, y: 1500 }, // BL
    ];
    const [tl, tr, br, bl] = orderPoints(shuffled);
    expect(tl).toEqual({ x: 100, y: 100 });
    expect(tr).toEqual({ x: 800, y: 100 });
    expect(br).toEqual({ x: 800, y: 1500 });
    expect(bl).toEqual({ x: 100, y: 1500 });
  });

  it('menangani quad miring (rotasi ~60 derajat)', () => {
    // Persegi panjang miring: sudut-sudutnya tidak lagi sejajar sumbu.
    const pts: Point[] = [
      { x: 650, y: 200 },
      { x: 200, y: 500 },
      { x: 500, y: 1400 },
      { x: 850, y: 1100 },
    ];
    const [tl, tr, br, bl] = orderPoints(pts);
    // TL = jumlah x+y terkecil, BR = terbesar.
    expect(tl).toEqual({ x: 200, y: 500 });
    expect(br).toEqual({ x: 850, y: 1100 });
    expect(tr).toEqual({ x: 650, y: 200 });
    expect(bl).toEqual({ x: 500, y: 1400 });
  });

  it('melempar bila bukan 4 titik', () => {
    expect(() => orderPoints([{ x: 0, y: 0 }])).toThrow();
  });
});

describe('polygonArea', () => {
  it('luas persegi 700x1400 = 980.000', () => {
    const pts: Point[] = [
      { x: 100, y: 100 },
      { x: 800, y: 100 },
      { x: 800, y: 1500 },
      { x: 100, y: 1500 },
    ];
    expect(polygonArea(pts)).toBe(700 * 1400);
  });

  it('luas tidak bergantung urutan (searah / berlawanan jarum jam)', () => {
    const cw: Point[] = [
      { x: 100, y: 100 },
      { x: 800, y: 100 },
      { x: 800, y: 1500 },
      { x: 100, y: 1500 },
    ];
    const ccw = [...cw].reverse();
    expect(polygonArea(ccw)).toBe(polygonArea(cw));
  });
});

describe('isConvexQuad', () => {
  it('persegi panjang = cembung', () => {
    expect(
      isConvexQuad([
        { x: 100, y: 100 },
        { x: 800, y: 100 },
        { x: 800, y: 1500 },
        { x: 100, y: 1500 },
      ]),
    ).toBe(true);
  });

  it('quad cekung (satu titik masuk ke dalam) = tidak cembung', () => {
    expect(
      isConvexQuad([
        { x: 100, y: 100 },
        { x: 800, y: 100 },
        { x: 400, y: 700 },
        { x: 100, y: 1500 },
      ]),
    ).toBe(false);
  });
});

describe('isValidReceiptQuad', () => {
  it('menerima quad nota normal (700x1400 di foto 900x1600, ~68% luas)', () => {
    const quad: Point[] = [
      { x: 100, y: 100 },
      { x: 800, y: 100 },
      { x: 800, y: 1500 },
      { x: 100, y: 1500 },
    ];
    const frac = polygonArea(quad) / (W * H);
    expect(frac).toBeGreaterThan(AUTOCROP_MIN_AREA_FRACTION);
    expect(frac).toBeLessThan(AUTOCROP_MAX_AREA_FRACTION);
    expect(isValidReceiptQuad(quad, W, H)).toEqual({ valid: true });
  });

  it('menerima quad miring yang masih dominan di frame', () => {
    const quad: Point[] = [
      { x: 200, y: 500 },
      { x: 650, y: 200 },
      { x: 850, y: 1100 },
      { x: 500, y: 1400 },
    ];
    expect(isValidReceiptQuad(quad, W, H).valid).toBe(true);
  });

  it('menolak quad terlalu kecil (<25% luas foto)', () => {
    const quad: Point[] = [
      { x: 350, y: 600 },
      { x: 550, y: 600 },
      { x: 550, y: 1000 },
      { x: 350, y: 1000 },
    ];
    const res = isValidReceiptQuad(quad, W, H);
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/terlalu kecil/);
  });

  it('menolak quad hampir seluruh frame (>98% luas foto)', () => {
    const quad: Point[] = [
      { x: 2, y: 2 },
      { x: 898, y: 2 },
      { x: 898, y: 1598 },
      { x: 2, y: 1598 },
    ];
    const res = isValidReceiptQuad(quad, W, H);
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/seluruh frame/);
  });

  it('menolak quad cekung', () => {
    const quad: Point[] = [
      { x: 100, y: 100 },
      { x: 800, y: 100 },
      { x: 400, y: 700 },
      { x: 100, y: 1500 },
    ];
    const res = isValidReceiptQuad(quad, W, H);
    expect(res.valid).toBe(false);
    expect(res.reason).toMatch(/cembung/);
  });

  it('menolak quad dengan sisi terlalu pendek (garis, bukan nota)', () => {
    const quad: Point[] = [
      { x: 100, y: 700 },
      { x: 800, y: 700 },
      { x: 800, y: 730 },
      { x: 100, y: 730 },
    ];
    const res = isValidReceiptQuad(quad, W, H);
    expect(res.valid).toBe(false);
  });

  it('menolak bila bukan 4 titik', () => {
    expect(isValidReceiptQuad([{ x: 0, y: 0 }], W, H).valid).toBe(false);
  });
});

describe('padQuad', () => {
  it('mengembangkan quad ~2% dari titik tengah dan tetap di dalam frame', () => {
    const quad = orderPoints([
      { x: 100, y: 100 },
      { x: 800, y: 100 },
      { x: 800, y: 1500 },
      { x: 100, y: 1500 },
    ]);
    const padded = padQuad(quad, W, H);
    // Setiap sudut bergerak menjauhi titik tengah (450, 800).
    expect(padded[0]?.x).toBeLessThan(100);
    expect(padded[0]?.y).toBeLessThan(100);
    expect(padded[2]?.x).toBeGreaterThan(800);
    expect(padded[2]?.y).toBeGreaterThan(1500);
    for (const p of padded) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(W - 1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(H - 1);
    }
  });

  it('menjepit (clamp) sudut yang keluar frame', () => {
    const quad = orderPoints([
      { x: 0, y: 0 },
      { x: 900, y: 0 },
      { x: 900, y: 1600 },
      { x: 0, y: 1600 },
    ]);
    const padded = padQuad(quad, W, H);
    for (const p of padded) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(W - 1);
      expect(p.y).toBeGreaterThanOrEqual(0);
      expect(p.y).toBeLessThanOrEqual(H - 1);
    }
  });
});
