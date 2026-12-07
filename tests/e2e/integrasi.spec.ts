import { expect, test, type Page } from '@playwright/test';

// Integrasi — DATA REAL (mode demo + PIN default 1234 dihapus 7 Des 2026):
// record dibuat langsung ke IndexedDB `notatj` (tanpa seed demo), foto
// scan diunggah dari galeri (file JPG asli), PIN bos diatur lewat UI
// "Atur PIN Bos (Pertama Kali)" karena TIDAK ADA PIN default.
// (1) Mode real default (fresh): Rp 0, TANPA banner demo, TANPA pesan
//     "sudah dihapus" yang menyesatkan.
// (2) Penjualan tunai real (seed IndexedDB) → dashboard bos Rp175.000.
// (3) Atur PIN Bos pertama kali (staff, instalasi fresh tanpa PIN) → PIN
//     baru bisa dipakai masuk Mode Bos → Laporan bos tampil data real.
// (4) Nomor WA Bos di Pengaturan (bos): default 0812-8600-4159, bisa
//     diubah + tersimpan.
// (5) Tombol "Kirim ke Bos via WA" di layar sukses setelah simpan scan
//     (bukan hanya di detail nota) → fallback wa.me berisi nomor nota +
//     total + "Halo Ibu".
//
// Semua test jalan di profil fresh (IndexedDB kosong) per test.

const FOTO_NOTA = '/home/hatch/workspace/nota-tj/public/demo/tasik-jaya.jpg';
const STAFF_ID = 'staff-andi';

/** Tulis record langsung ke IndexedDB `notatj` (DB sudah dibuka aplikasi). */
async function seedDb(page: Page, tables: Record<string, Record<string, unknown>[]>) {
  await page.waitForFunction(async () => {
    const dbs = await indexedDB.databases();
    return dbs.some((d) => d.name === 'notatj');
  }, undefined, { timeout: 15_000 });
  await page.evaluate(async (data) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('notatj');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    try {
      for (const [table, rows] of Object.entries(data)) {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(table, 'readwrite');
          const store = tx.objectStore(table);
          for (const row of rows) store.put(row);
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      }
    } finally {
      db.close();
    }
  }, tables);
}

/**
 * Seed SATU penjualan tunai real (nota + transaksi ledger, persis seperti
 * yang ditulis alur scan): total Rp 175.000, diterima Rp 200.000,
 * kembalian Rp 25.000, tanggal hari ini supaya masuk agregat harian.
 */
async function seedPenjualanTunai(page: Page) {
  const nowIso = new Date().toISOString();
  const receipt = {
    id: 'r-real-1',
    idempotencyKey: 'k_r_real_1',
    nomor: 'TJ-REAL-0001',
    tanggal: nowIso,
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
    staffId: STAFF_ID,
    staffNama: 'Andi Rahman',
    verificationStatus: 'belum_diverifikasi',
    createdBy: STAFF_ID,
    createdAt: nowIso,
    isDemo: false,
  };
  const saleTx = {
    id: 'tx-real-1',
    idempotencyKey: 'k_tx_real_1',
    type: 'sale',
    account: 'utama',
    amount: 175000,
    saleTotal: 175000,
    received: 200000,
    changeGiven: 25000,
    method: 'tunai',
    relatedReceiptId: 'r-real-1',
    relatedReceiptNumber: 'TJ-REAL-0001',
    createdBy: STAFF_ID,
    createdAt: nowIso,
    isDemo: false,
  };
  await seedDb(page, { receipts: [receipt], cashTransactions: [saleTx] });
}

/** Atur PIN bos pertama kali lewat UI Pengaturan (tidak ada PIN default). */
async function aturPinPertamaKali(page: Page, pin: string) {
  await page.goto('/pengaturan');
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('PIN baru', { exact: true }).fill(pin);
  await page.getByLabel('Konfirmasi PIN baru', { exact: true }).fill(pin);
  await page.getByRole('button', { name: 'Atur PIN Bos' }).click();
  await expect(page.getByText('PIN bos diatur')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
}

/** Masuk Mode Bos: ketuk 3x judul "Nota TJ" di dashboard → masukkan PIN. */
async function enterBossMode(page: Page, pin: string): Promise<void> {
  await page.goto('/');
  const title = page.getByRole('heading', { name: 'Nota TJ' });
  await expect(title).toBeVisible();
  await title.click();
  await title.click();
  await title.click();
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
}

test.describe('integrasi — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(1) mode real default: Rp 0, tanpa banner demo, tanpa pesan menyesatkan', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Nota TJ' })).toBeVisible();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    await expect(page.getByText('Belum ada nota Anda.')).toBeVisible();
    await expect(page.getByText('Data demo aktif')).toHaveCount(0);
    await expect(page.getByText('Rp960.000')).toHaveCount(0);
    // /laporan dijaga bos-only: staff hanya melihat penolakan, bukan klaim
    // apa pun (pesan "Mode demo tidak aktif" sudah tidak ada — seksi
    // verifikasi demo di Laporan dihapus bersama mode demo).
    await page.goto('/laporan');
    await expect(page.getByText('Hanya bos')).toBeVisible();
    await expect(page.getByText('sudah dihapus')).toHaveCount(0);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('(2) penjualan tunai real (seed IndexedDB) → dashboard bos Rp175.000', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/');
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
    await seedPenjualanTunai(page);

    await aturPinPertamaKali(page, '5678');
    await enterBossMode(page, '5678');
    // Total toko (hero) = Rp 175.000; Kas Utama juga Rp 175.000.
    // (Jumlah kemunculan 'Rp 175.000' di halaman tidak diasumsikan —
    // dashboard juga menampilkannya di subtotal harian + daftar nota.)
    await expect(page.locator('.hero-value').first()).toContainText('Rp 175.000', { timeout: 10_000 });
    await expect(page.getByText('Kas Utama', { exact: true })).toBeVisible();
  });

  test('(3) atur PIN bos pertama kali (staff, fresh) → PIN baru bisa masuk Mode Bos', async ({ page }) => {
    test.setTimeout(120_000);
    await aturPinPertamaKali(page, '5678');
    await enterBossMode(page, '5678');
    // Sebagai bos di mode real: Laporan menampilkan saldo real (Rp 0,
    // belum ada transaksi), bukan klaim demo apa pun.
    await page.goto('/laporan');
    await expect(page.getByText('Uang Masih di Toko')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('sudah dihapus')).toHaveCount(0);
  });

  test('(4) nomor WA bos di Pengaturan: default tampil, diubah tersimpan', async ({ page }) => {
    test.setTimeout(120_000);
    await aturPinPertamaKali(page, '5678');
    await enterBossMode(page, '5678');
    await page.goto('/pengaturan');
    await expect(page.getByRole('heading', { name: 'Nomor WA Bos' })).toBeVisible();
    const field = page.getByLabel('Nomor WA bos');
    // Nilai tampil tanpa tanda hubung (bentuk ternormalisasi 08…).
    await expect(field).toHaveValue('081286004159', { timeout: 15_000 });
    await field.fill('0812-1111-2222');
    await page.getByRole('button', { name: 'Simpan Nomor WA Bos' }).click();
    await expect(page.getByText('Nomor WA bos disimpan.')).toBeVisible({ timeout: 10_000 });
    await page.reload();
    await expect(page.getByLabel('Nomor WA bos')).toHaveValue('081211112222', { timeout: 15_000 });
  });

  test('(5) tombol WA di layar sukses setelah simpan scan → fallback wa.me', async ({ page }) => {
    test.setTimeout(240_000);
    // OpenCV (auto-crop, 10 MB WASM) mengunci main thread renderer
    // headless-shell selama bermenit-menit sehingga simpan tidak pernah
    // selesai — BUKAN bug alur simpan (dengan OpenCV diblokir, simpan
    // selesai < 2 detik). Blokir script-nya: auto-crop punya fallback
    // resmi ke foto asli, dan yang diuji di sini tombol WA, bukan crop.
    await page.route('**/opencv/opencv.js', (route) => route.abort());
    await page.goto('/scan');
    const lanjut = page.getByRole('button', { name: 'Lanjut ke Kamera' });
    await expect(lanjut).toBeDisabled();
    await page.getByLabel('Nama karyawan').fill('Andi');
    await lanjut.click();
    // Foto nota dari galeri (file JPG asli) — tombol foto demo sudah dihapus.
    await expect(page.getByRole('button', { name: 'Pilih dari Galeri' })).toBeVisible({ timeout: 30_000 });
    await page.locator('input[type="file"]').first().setInputFiles(FOTO_NOTA);
    await page.getByRole('button', { name: /Lewati/ }).click();
    await page.getByRole('button', { name: 'Lanjut ke Isi Total' }).click();
    await expect(page.getByLabel('Total nota')).toBeVisible({ timeout: 30_000 });
    await page.getByLabel('Total nota').fill('10290000');
    await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
    const dialog = page.getByRole('dialog', { name: /Cek Lagi/ });
    await expect(dialog).toBeVisible();
    await dialog.getByTestId('angka-konfirmasi').check();
    await dialog.getByTestId('simpan-nota').click();
    await expect(page.getByText(/masuk ke kas/)).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText('Rp 10.290.000')).toBeVisible();

    // Tombol WA ada di layar sukses (bukan hanya detail nota).
    const waButton = page.getByTestId('wa-share-button');
    await expect(waButton).toBeVisible({ timeout: 10_000 });
    await expect(waButton).toContainText('Kirim ke Bos via WA');

    // Klik → headless tanpa navigator.share → fallback wa.me.
    await page.evaluate(() => {
      const w = window as unknown as { __waOpened?: string[] };
      w.__waOpened = [];
      const orig = window.open;
      window.open = function (url?: string | URL, target?: string, features?: string) {
        if (url !== undefined) w.__waOpened!.push(String(url));
        return orig.call(window, url, target, features);
      };
    });
    await waButton.click();
    const opened = await page.evaluate(
      () => (window as unknown as { __waOpened?: string[] }).__waOpened ?? [],
    );
    expect(opened).toHaveLength(1);
    const url = opened[0]!;
    expect(url.startsWith('https://wa.me/6281286004159?text=')).toBe(true);
    const teks = new URL(url).searchParams.get('text') ?? '';
    expect(teks).toContain('Halo Ibu');
    expect(teks).toContain('Rp 10.290.000');
    expect(teks).toContain('Dibayar: Tunai');
    expect(teks).toContain('— Andi');
    await expect(page.getByTestId('wa-status')).toContainText('lampirkan foto manual di WhatsApp');
  });
});
