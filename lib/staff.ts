/**
 * lib/staff.ts — daftar karyawan Toko Tasik Jaya (satu tempat bersama).
 *
 * Toko punya tepat 3 karyawan: Saep, Imam, Pian (perintah user 7 Des 2026).
 * Dipakai DUA tempat secara konsisten:
 * - app/scan/page.tsx — quick-pick nama di langkah pertama scan
 *   (pemilih identitas diri sendiri, BUKAN data staff lain).
 * - app/page.tsx — performa per-staff di dashboard bos: ketiga nama
 *   SELALU tampil, termasuk yang belum ada penjualan (Rp 0).
 *
 * Nama BARU (di luar tiga ini) tetap bisa dipakai — quick-pick hanya
 * jalan pintas, kolom ketik manual tetap ada dan tidak dikunci.
 */

/** Tiga karyawan toko — urutan tampil apa adanya. */
export const STAFF_NAMES = ['Saep', 'Imam', 'Pian'] as const;

export type StaffName = (typeof STAFF_NAMES)[number];

/** Kunci perbandingan nama: tanpa spasi ujung + huruf kecil. */
export function staffKey(nama: string): string {
  return nama.trim().toLowerCase();
}

/** Nama kanonis dari STAFF_NAMES bila cocok (abaikan besar-kecil huruf),
 *  null bila nama di luar daftar. */
export function canonicalStaffName(nama: string): StaffName | null {
  const key = staffKey(nama);
  for (const n of STAFF_NAMES) {
    if (staffKey(n) === key) return n;
  }
  return null;
}
