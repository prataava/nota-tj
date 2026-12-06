import { expect, test, type Page } from '@playwright/test';
import { buildDemoSeed } from '../../lib/seed';

/**
 * tests/e2e/peran.spec.ts — Role guards + dashboard bos monitoring-only
 * (rombak 6 Des 2026).
 *
 * (a) Staff (default, mode real): buka langsung /bos, /kas, /laporan →
 *     ditolak ("Hanya bos" + tombol kembali), bukan data bos.
 * (b) Bos (PIN 1234; demo di-seed dulu — lihat enableDemo): dashboard bos
 *     tampil ringkasan uang + antrian verifikasi + performa staff + laporan,
 *     TANPA tombol operasional; bos ditolak di halaman operasional
 *     (/scan, /penjualan, /ambil, /pengeluaran, /kembalian) dan tetap
 *     bisa membuka halaman monitoring (/kas, /laporan, /bos).
 *     CATATAN: toggle "Nyalakan Mode Demo" di Pengaturan kini bisa dipakai
 *     semua peran (perbaikan chicken-and-egg 6 Des 2026 — jalur UI-nya
 *     diuji di tests/e2e/integrasi.spec.ts); enableDemo di sini tetap
 *     memakai seed langsung ke IndexedDB karena lebih cepat.
 * (c) Dashboard staff (demo aktif) TIDAK menampilkan total toko/kas.
 * (c) Dashboard staff (demo aktif) TIDAK menampilkan total toko/kas.
 *
 * Dijalankan di 390×844 (HP) dan 1280×800 (desktop) lewat viewport
 * per-describe; kedua project Playwright (mobile + desktop) menjalankan
 * keduanya.
 */

/**
 * Nyalakan Mode Demo (skenario Rp960.000) lewat IndexedDB langsung.
 *
 * Jalur UI ("Nyalakan Mode Demo" di Pengaturan, kini bisa dipakai semua
 * peran — perbaikan chicken-and-egg 6 Des 2026) diuji di
 * tests/e2e/integrasi.spec.ts. Di sini tetap dipakai seed langsung karena
 * lebih cepat: data seed yang sama persis dengan yang dipakai seedDemo()
 * (buildDemoSeed dari lib/seed.ts) ditulis ke IndexedDB 'notatj'.
 */
async function enableDemo(page: Page): Promise<void> {
  await page.goto('/');
  // Tunggu dashboard selesai memuat — artinya Dexie sudah membuka DB 'notatj'.
  await expect(page.getByRole('heading', { name: 'Nota TJ' })).toBeVisible();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
  const seed = buildDemoSeed();
  await page.evaluate(async (d) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('notatj');
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    const putAll = (store: string, rows: unknown[]) =>
      new Promise<void>((resolve, reject) => {
        const tx = db.transaction(store, 'readwrite');
        const os = tx.objectStore(store);
        for (const row of rows) os.put(row as never);
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    // Sama seperti seedDemo(): semua tabel demo + flag demoMode/demoSeeded.
    await putAll('users', d.users);
    await putAll('stores', [d.store]);
    await putAll('receipts', d.receipts);
    await putAll('receiptImages', d.receiptImages);
    await putAll('cashTransactions', d.cashTransactions);
    await putAll('cashTransfers', d.cashTransfers);
    await putAll('handovers', d.handovers);
    await putAll('auditLogs', d.auditLogs);
    await putAll('settings', [
      { key: 'demoSeeded', value: '1' },
      { key: 'demoMode', value: '1' },
    ]);
    db.close();
  }, seed);
  await page.reload();
  await expect(page.getByText('Data demo aktif')).toBeVisible({ timeout: 10_000 });
}

/** Masuk Mode Bos: ketuk 3x judul "Nota TJ" di dashboard → PIN 1234. */
async function enterBossMode(page: Page): Promise<void> {
  await page.goto('/');
  const title = page.getByRole('heading', { name: 'Nota TJ' });
  await expect(title).toBeVisible();
  // Tiga ketukan terpisah (jendela triple-tap 2500 ms).
  await title.click();
  await title.click();
  await title.click();
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
  for (const d of ['1', '2', '3', '4']) {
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
    await enableDemo(page);
    await enterBossMode(page);

    // Ringkasan uang (data demo skenario Rp960.000).
    await expect(page.getByText('Rp 960.000')).toBeVisible();
    await expect(page.getByText('Kas Utama', { exact: true })).toBeVisible();
    await expect(page.getByText('Dana Kembalian', { exact: true })).toBeVisible();
    await expect(page.getByText('Kas Kecil', { exact: true })).toBeVisible();
    // Antrian verifikasi: 4 nota demo 'belum_diverifikasi'.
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
    await enableDemo(page);
    await page.goto('/');
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    // Label hero bos + angka total toko demo tidak ada di tampilan staff.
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
    await enableDemo(page);
    await enterBossMode(page);

    await expect(page.getByText('Rp 960.000')).toBeVisible();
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
    await enableDemo(page);
    await page.goto('/');
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    await expect(page.getByText('Rp960.000')).toHaveCount(0);
    await expect(page.getByText('Kas Utama')).toHaveCount(0);
  });
});
