/**
 * lib/tripleTap.ts — deteksi ketukan 3× (shortcut tersembunyi Mode Bos).
 *
 * Dipakai logo (Nav, desktop) dan judul "Nota TJ" (dashboard, HP).
 * Jendela 2500 ms: ketukan normal (tempo santai, ~0,9 detik antar ketukan)
 * tetap terhitung — jendela 1500 ms sebelumnya terlalu ketat dan hanya
 * ketukan sangat cepat yang membuka layar PIN.
 */

/** Jendela waktu triple-tap (ms). */
export const TRIPLE_TAP_WINDOW_MS = 2500;

/**
 * Catat satu ketukan: buang ketukan yang lebih tua dari jendela, lalu
 * tambahkan ketukan sekarang. Murni (mudah diuji).
 */
export function recordTap(taps: number[], now: number, windowMs: number = TRIPLE_TAP_WINDOW_MS): number[] {
  return [...taps.filter((t) => now - t < windowMs), now];
}

/** Benar bila sudah ada >= 3 ketukan dalam jendela. */
export function isTripleTap(taps: number[]): boolean {
  return taps.length >= 3;
}
