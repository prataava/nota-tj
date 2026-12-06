// lib/__tests__/triple-tap.test.ts — jendela triple-tap 2500 ms (FIX-DEMO:
// jendela 1500 ms terlalu ketat, ketukan tempo normal tidak membuka PIN).
import { describe, expect, it } from 'vitest';
import { TRIPLE_TAP_WINDOW_MS, isTripleTap, recordTap } from '../tripleTap';

describe('triple-tap — jendela 2500 ms', () => {
  it('jendela default 2500 ms', () => {
    expect(TRIPLE_TAP_WINDOW_MS).toBe(2500);
  });

  it('3 ketukan tempo normal (~0,9 detik antar ketukan) terhitung', () => {
    let taps: number[] = [];
    taps = recordTap(taps, 0);
    taps = recordTap(taps, 900);
    taps = recordTap(taps, 1800);
    expect(isTripleTap(taps)).toBe(true);
  });

  it('3 ketukan sangat cepat tetap terhitung', () => {
    let taps: number[] = [];
    taps = recordTap(taps, 0);
    taps = recordTap(taps, 120);
    taps = recordTap(taps, 240);
    expect(isTripleTap(taps)).toBe(true);
  });

  it('ketukan lebih tua dari jendela dibuang — 3 ketukan lambat bukan triple', () => {
    let taps: number[] = [];
    taps = recordTap(taps, 0);
    taps = recordTap(taps, 1300);
    taps = recordTap(taps, 2600);
    expect(isTripleTap(taps)).toBe(false);
    expect(taps).toHaveLength(2);
  });

  it('2 ketukan bukan triple', () => {
    let taps: number[] = [];
    taps = recordTap(taps, 0);
    taps = recordTap(taps, 500);
    expect(isTripleTap(taps)).toBe(false);
  });
});
