# Nota TJ — Kas Toko (PWA)

Aplikasi web PWA manajemen nota + kas toko (Bahasa Indonesia, IDR).
Scan nota fisik + OCR, nota digital, ledger kas (kas utama, dana kembalian,
kas kecil), ambil uang, penyerahan ke bos, laporan + rekonsiliasi, role
BOS/STAFF, audit log. Data 100% lokal (IndexedDB via Dexie) — offline-ready.

> **Status scaffold:** fondasi + dashboard + placeholder halaman. Fitur per
> halaman dikerjakan agen builder (lihat placeholder di `app/`).

## Cara jalanin

```bash
npm install
npm run dev     # http://localhost:3300
npm run build   # production build (harus 0 error)
npm start       # http://localhost:3301
npm test        # vitest (unit: ledger, format, validasi, seed)
npm run test:e2e # playwright (butuh dev server / webServer otomatis)
```

Node >= 18.18. Playwright memakai Chromium yang sudah ada di
`~/.cache/ms-playwright` — jangan install ulang browser bila sudah ada
(`PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm install`).

## Struktur

```
app/                  Next.js 15 App Router (TypeScript strict)
  layout.tsx          metadata + manifest + viewport + tema + SW
  globals.css         token kaca (light/dark), tanpa gradient ungu / orb
  page.tsx            dashboard BOS vs STAFF (ledger + seed demo)
  scan/ nota/ nota/[id]/ penjualan/ kas/ kembalian/ ambil/ bos/
  pengeluaran/ laporan/ aktivitas/ pengaturan/   (placeholder "segera")
components/
  ui.tsx              GlassCard, Btn, Modal, Drawer, Toast, TextInput,
                      MoneyInput, Badge, Skeleton, AnimatedNumber
  Nav.tsx             sidebar desktop + bottom nav mobile (role-aware,
                      hook onLogoTripleTap untuk PIN pad Mode Bos)
  AppShell.tsx        shell + registrasi service worker
lib/
  types.ts            semua entitas (lihat bawah)
  db.ts               Dexie `notatj`, addRecord idempotent, backup/restore
  ledger.ts           FUNGSI MURNI: computeBalances, applySale,
                      applyExpense, applyTransferInternal, applyHandover,
                      nextReceiptNumber
  format.ts           formatIDR, formatTanggalWIB, parseRupiah,
                      normalizeOcrNumber (angka OCR tanpa titik)
  validate.ts         crossValidateReceipt (qty×harga, Σ=total)
  seed.ts             data demo skenario Rp960.000 + nota TASIK JAYA
  auth.ts             role lokal, PIN bos hash SHA-256 (PIN default demo — lihat kode demo)
public/
  manifest.webmanifest, sw.js (cache app shell, offline fallback)
  icons/icon-192.png, icon-512.png, apple-touch-icon.png (PIL, "TJ")
  demo/tasik-jaya.jpg  foto asli nota TASIK JAYA (lampiran demo)
```

## API / tipe yang WAJIB dipakai builder lain

- **Ledger — `lib/ledger.ts` (fungsi murni, tanpa IO):**
  `computeBalances(txs)` → saldo + agregat (totalToko = utama+kembalian+kecil).
  `applySale({total, diterima, metode})` — tunai: kas += total (BUKAN diterima);
  transfer/qris: kas fisik += 0. `applyExpense(current, …)`,
  `applyTransferInternal(current, …)` (total toko tidak berubah),
  `applyHandover(current, …)`, `nextReceiptNumber(date, existing)`.
  Semua apply melempar Error bila saldo tidak cukup / input tidak valid.
- **DB — `lib/db.ts`:** `db` (Dexie), `addRecord(table, record)` — tolak
  duplikat `idempotencyKey` (lempar `DuplicateIdempotencyKeyError`),
  `getReceiptImage(receiptId)`, `clearDemoData()`, `backup()`, `restore()`,
  `logAudit(aksi, entitas, createdBy, opts)`.
- **Format — `lib/format.ts`:** `formatIDR(n)`, `formatTanggalWIB(iso)`,
  `formatWaktuWIB(iso)`, `parseRupiah(str)` (melempar bila tak terbaca),
  `normalizeOcrNumber(str)` (null bila tak terbaca).
- **Validasi — `lib/validate.ts`:** `crossValidateReceipt(items, total, ongkir?)`
  → `{valid, mismatches[]}` (tidak throw; UI menandai baris ragu).
- **Seed — `lib/seed.ts`:** `buildDemoSeed()` (data murni), `seedDemo()`
  (idempotent), `verifyDemoBalances()`, `DEMO_EXPECTED`.
- **Auth — `lib/auth.ts`:** `getCurrentUser()`, `setRole()`, `isBoss()`,
  `verifyBossPin(pin)`, `setBossPin(pin)`, `getTheme()/setTheme()`.
- **UI — `components/ui.tsx`:** `GlassCard`, `Btn` (disabled saat loading),
  `Modal`, `Drawer`, `Toast` + `useToast`, `TextInput`, `MoneyInput`,
  `Badge`, `Skeleton`, `AnimatedNumber`.
- **Nav — `components/Nav.tsx`:** `NAV_ITEMS` (role-aware; STAFF tidak
  melihat Laporan), `onLogoTripleTap` (ketuk logo 3x → PIN pad Bos).

## Keputusan penting

- **Satu DB, bukan dua:** satu Dexie `notatj`, flag `isDemo` per record.
  Demo dihapus massal via `clearDemoData()` tanpa sentuh produksi.
- **Tailwind v4** (CSS-first, `@import "tailwindcss"`, `@tailwindcss/postcss`).
- **Ikon PWA:** dibuat dengan Python PIL (kotak hijau gelap + "TJ" hijau),
  192/512 + apple-touch-icon 180. Bukan aset desainer — ganti bila ada logo resmi.
- **Angka OCR tanpa titik (spek user 11:00 WIB 6 Des):** `parseRupiah` /
  `normalizeOcrNumber` membaca digit apa adanya — "111000" → 111000,
  "4440000" → 4440000, "10290000" → 10290000. Tidak ada tebakan skala.
  Diuji di `lib/__tests__/format.test.ts` + `validate.test.ts` (TASIK JAYA
  dua versi: bertitik & tanpa titik, keduanya lolos validasi silang).
- **Verifikasi bos = lapisan kedua (spek 11:01 WIB 6 Des):** `Receipt`
  punya `verificationStatus` (`belum_diverifikasi` | `diterima` |
  `perlu_perbaikan`), `verifiedBy`, `verifiedAt`, `verificationNote`;
  `ReceiptImage` menyimpan foto asli (bisa dibuka ukuran penuh/lightbox);
  `OcrJob` menyimpan `rawText` + `fieldConfidences` per field.
  Verifikasi bos TIDAK mengubah ledger — hanya status + audit log.
  Layout dua kolom (foto vs nota digital) didokumentasikan di
  `app/nota/[id]/page.tsx`. Data masuk ledger tetap lewat pop-up "Cek Lagi"
  + Simpan Nota oleh staff.
- **Foto nota:** batas upload **maks 10 MB, MIME JPG/JPEG/PNG/WEBP saja**;
  disimpan terkompresi (JPEG q~0.8, sisi maks 1600px) agar IndexedDB tidak
  membengkak. Foto demo TASIK JAYA memakai path publik `/demo/tasik-jaya.jpg`
  (bukan base64); scan produksi menyimpan base64 dataUrl.
- **PIN Bos:** hash SHA-256 di settings, bukan plaintext. PIN default demo
  hanya aktif bila mode demo di-arm secara eksplisit (ditulis saat seeding
  demo — lihat kode demo); segera ganti setelah instalasi.
- **Capacitor (APK nanti):** struktur sudah siap — tanpa API browser yang
  mustahil di WebView, tanpa dependensi Node-only di client, semua data lokal.
  Belum ada konfigurasi Capacitor (bukan bagian scaffold ini).

## Angka demo (harus cocok persis — diuji)

Saldo awal 1.000.000 → penjualan tunai 175.000 + 320.000, transfer 450.000,
operasional −35.000, pindah dana kembalian 100.000, ke bos 500.000.
Akhir: kas utama **860.000**, dana kembalian **100.000**, total toko **960.000**,
ke bos **500.000**, penjualan **945.000**, tunai **495.000**, transfer **450.000**,
kembalian pelanggan **205.000**.

Nota TASIK JAYA (3/12/2026, arsip scan — TIDAK masuk ledger): 40×111.000 =
4.440.000; 50×78.000 = 3.900.000; 25×78.000 = 1.950.000; total 10.290.000.
Baris 1 ber-flag `lowConfidence` ("varian warna belum pasti — perlu dikoreksi").

## Yang belum selesai / jujur (PARTIAL / UNTESTED)

- 12 halaman selain dashboard masih placeholder "Segera hadir" (agen builder).
- OCR (tesseract.js) terinstal tapi belum dipakai di halaman scan.
- Export PDF (jspdf) & XLSX (xlsx) terinstal tapi belum dipakai di laporan.
- PIN pad Mode Bos (ketuk logo 3x) baru hook-nya (`onLogoTripleTap`);
  implementasi milik agen builder auth.
- Tombol Terima / Minta Perbaiki + audit log verifikasi bos milik agen builder nota.
- Service worker terdaftar tapi belum diuji offline di browser sungguhan.
- Belum dites di HP fisik / WebView Capacitor.
- Belum ada konfigurasi Capacitor (APK nanti).
