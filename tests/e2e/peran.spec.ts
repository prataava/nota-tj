import { expect, test, type Page } from '@playwright/test';

// tests/e2e/peran.spec.ts — Role guards + dashboard bos monitoring-only
// (rombak 6 Des 2026; ditulis ulang ke DATA REAL 7 Des 2026 — mode demo +
// PIN default 1234 dihapus sepenuhnya, tidak ada lagi lib/seed).
//
// (a) Staff (default, mode real): buka langsung /bos, /kas, /laporan →
//     ditolak ("Hanya bos" + tombol kembali), bukan data bos.
// (b) Bos (PIN 5678, diatur dulu lewat "Atur PIN Bos (Pertama Kali)" —
//     TIDAK ADA PIN default): dashboard bos tampil ringkasan uang +
//     antrian verifikasi + performa staff + laporan, TANPA tombol
//     operasional; bos ditolak di halaman operasional (/scan, /penjualan,
//     /ambil, /pengeluaran, /kembalian) dan tetap bisa membuka halaman
//     monitoring (/kas, /laporan, /bos).
//     Data: 4 penjualan tunai real @ Rp 240.000 → total toko Rp 960.000,
//     semua 'belum_diverifikasi' → 4 tombol Terima di antrian.
// (c) Dashboard staff (data real) TIDAK menampilkan total toko/kas.
//
// Dijalankan di 390×844 (HP) dan 1280×800 (desktop) lewat viewport
// per-describe; kedua project Playwright (mobile + desktop) menjalankan
// keduanya.

const STAFF_ID = 'staff-andi';
const BOSS_PIN = '5678';

/** Tulis record langsung ke IndexedDB `notatj` (DB sudah dibuka aplikasi). */
async function seedDb(page: Page, tables: Record<string, Record<string, unknown>[]>) {
  await page.waitForFunction(
    async () => {
      const dbs = await indexedDB.databases();
      return dbs.some((d) => d.name === 'notatj');
    },
    undefined,
    { timeout: 15_000 },
  );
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
 * Seed 4 penjualan TUNAI real (nota + transaksi ledger, persis seperti
 * yang ditulis alur scan): masing-masing Rp 240.000, diterima Rp 240.000,
 * tanggal hari ini supaya masuk agregat harian. Total toko Rp 960.000,
 * 4 nota 'belum_diverifikasi' untuk antrian verifikasi bos.
 */
async function seedDataReal(page: Page): Promise<void> {
  await page.goto('/');
  // Tunggu dashboard selesai memuat — artinya Dexie sudah membuka DB 'notatj'.
  await expect(page.getByRole('heading', { name: 'Nota TJ' })).toBeVisible();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
  const receipts: Record<string, unknown>[] = [];
  const txs: Record<string, unknown>[] = [];
  for (let i = 1; i <= 4; i++) {
    const iso = new Date(Date.now() - (4 - i) * 60_000).toISOString();
    receipts.push({
      id: `r-real-${i}`,
      idempotencyKey: `k_r_real_${i}`,
      nomor: `TJ-REAL-000${i}`,
      tanggal: iso,
      items: [{ id: `i${i}`, nama: 'Kursi Lipat', qty: 2, hargaSatuan: 120000, jumlah: 240000 }],
      ongkir: 0,
      total: 240000,
      metode: 'tunai',
      diterima: 240000,
      kembalian: 0,
      status: 'lunas',
      sumber: 'manual',
      staffId: STAFF_ID,
      staffNama: 'Andi Rahman',
      verificationStatus: 'belum_diverifikasi',
      createdBy: STAFF_ID,
      createdAt: iso,
      isDemo: false,
    });
    txs.push({
      id: `tx-real-${i}`,
      idempotencyKey: `k_tx_real_${i}`,
      type: 'sale',
      account: 'utama',
      amount: 240000,
      saleTotal: 240000,
      received: 240000,
      changeGiven: 0,
      method: 'tunai',
      relatedReceiptId: `r-real-${i}`,
      relatedReceiptNumber: `TJ-REAL-000${i}`,
      createdBy: STAFF_ID,
      createdAt: iso,
      isDemo: false,
    });
  }
  await seedDb(page, { receipts, cashTransactions: txs });
  await page.reload();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
}

/** Atur PIN bos pertama kali lewat UI Pengaturan (tidak ada PIN default). */
async function aturPinPertamaKali(page: Page, pin: string): Promise<void> {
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
  // Tiga ketukan terpisah (jendela triple-tap 2500 ms).
  await title.click();
  await title.click();
  await title.click();
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
  await page.getByRole('button', { name: 'Masuk' }).click();
  // Dashboard berganti ke cabang BOS (hero ringkasan uang).
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
}

test.describe('role guards — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(a) staff ditolak di /bos, /kas, /laporan', async ({ page }) => {
    for (const route of ['/bos', '/kas', '/laporan']) {
      await page.goto(route);
      await expect(page.getByText('Hanya bos')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Kembali ke Dashboard' })).toBeVisible();
      // Bukan data bos: tidak ada ringkasan uang toko.
      await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    }
    // Tombol kembali benar-benar membawa ke dashboard staff.
    await page.goto('/kas');
    await page.getByRole('link', { name: 'Kembali ke Dashboard' }).click();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
  });

  test('(b) dashboard bos monitoring-only + guard operasional', async ({ page }) => {
    test.setTimeout(60_000);
    await seedDataReal(page);
    await aturPinPertamaKali(page, BOSS_PIN);
    await enterBossMode(page, BOSS_PIN);

    // Ringkasan uang (data real: 4 × Rp 240.000 = Rp 960.000).
    // getByText('Rp 960.000') TIDAK bisa dipakai: angka yang sama muncul
    // di 7 tempat (hero + subtotal harian + Kas Utama + Tunai hari ini +
    // performa staff, …) karena semua nota bertanggal hari ini → strict
    // mode violation. Pakai hero-value (pola integrasi.spec.ts).
    await expect(page.locator('.hero-value').first()).toContainText('Rp 960.000', { timeout: 10_000 });
    await expect(page.getByText('Kas Utama', { exact: true })).toBeVisible();
    await expect(page.getByText('Dana Kembalian', { exact: true })).toBeVisible();
    await expect(page.getByText('Kas Kecil', { exact: true })).toBeVisible();
    // Antrian verifikasi: 4 nota real 'belum_diverifikasi'.
    await expect(page.getByRole('heading', { name: /Antrian Verifikasi/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Terima' })).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'Minta Perbaiki' })).toHaveCount(4);
    // Performa per staff + laporan.
    await expect(page.getByRole('heading', { name: /Performa Staff/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Laporan & Rekonsiliasi/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Kas Toko & Riwayat Mutasi/ })).toBeVisible();

    // TANPA tombol operasional di dashboard bos (dan di nav bos).
    await expect(page.getByText('Aksi Cepat')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Scan Nota' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Catat Penjualan' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ambil Uang' })).toHaveCount(0);

    // Bos ditolak di halaman operasional (URL langsung).
    for (const route of ['/scan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian']) {
      await page.goto(route);
      await expect(page.getByText('Hanya staff')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Kembali ke Dashboard' })).toBeVisible();
    }

    // Bos tetap bisa membuka halaman monitoringnya sendiri.
    await page.goto('/kas');
    await expect(page.getByText('Total Uang di Toko')).toBeVisible();
    await page.goto('/laporan');
    await expect(page.getByRole('heading', { name: 'Laporan' })).toBeVisible();
    await page.goto('/bos');
    await expect(page.getByRole('heading', { name: 'Penyerahan ke Bos' })).toBeVisible();
  });

  test('(c) dashboard staff tidak menampilkan total toko/kas', async ({ page }) => {
    await seedDataReal(page);
    await page.goto('/');
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    // Label hero bos + angka total toko tidak ada di tampilan staff.
    await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    await expect(page.getByText('Rp960.000')).toHaveCount(0);
    await expect(page.getByText('Kas Utama')).toHaveCount(0);
  });
});

test.describe('role guards — desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('(a) staff ditolak di /bos, /kas, /laporan', async ({ page }) => {
    for (const route of ['/bos', '/kas', '/laporan']) {
      await page.goto(route);
      await expect(page.getByText('Hanya bos')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Kembali ke Dashboard' })).toBeVisible();
      await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    }
  });

  test('(b) dashboard bos monitoring-only + guard operasional', async ({ page }) => {
    test.setTimeout(60_000);
    await seedDataReal(page);
    await aturPinPertamaKali(page, BOSS_PIN);
    await enterBossMode(page, BOSS_PIN);

    // Hero total toko — scoped ke .hero-value (lihat komentar di atas:
    // 'Rp 960.000' muncul di 7 tempat, getByText strict-mode violation).
    await expect(page.locator('.hero-value').first()).toContainText('Rp 960.000', { timeout: 10_000 });
    await expect(page.getByRole('heading', { name: /Antrian Verifikasi/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Terima' })).toHaveCount(4);
    await expect(page.getByRole('button', { name: 'Minta Perbaiki' })).toHaveCount(4);
    await expect(page.getByRole('heading', { name: /Performa Staff/ })).toBeVisible();
    await expect(page.getByRole('link', { name: /Laporan & Rekonsiliasi/ })).toBeVisible();

    await expect(page.getByText('Aksi Cepat')).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Scan Nota' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Catat Penjualan' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Ambil Uang' })).toHaveCount(0);

    for (const route of ['/scan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian']) {
      await page.goto(route);
      await expect(page.getByText('Hanya staff')).toBeVisible();
    }

    await page.goto('/kas');
    await expect(page.getByText('Total Uang di Toko')).toBeVisible();
    await page.goto('/laporan');
    await expect(page.getByRole('heading', { name: 'Laporan' })).toBeVisible();
    await page.goto('/bos');
    await expect(page.getByRole('heading', { name: 'Penyerahan ke Bos' })).toBeVisible();
  });

  test('(c) dashboard staff tidak menampilkan total toko/kas', async ({ page }) => {
    await seedDataReal(page);
    await page.goto('/');
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    await expect(page.getByText('Rp960.000')).toHaveCount(0);
    await expect(page.getByText('Kas Utama')).toHaveCount(0);
  });
});
