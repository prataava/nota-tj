import { expect, test, type Page } from '@playwright/test';

// Audit viewport + peran di PRODUCTION BUILD (bukan dev).
// Dijalankan terhadap server prod di PROD_URL (default http://localhost:3301,
// `npm start` setelah `npm run build`). JANGAN jalankan bersama `next dev`
// — dev server menimpa artefak .next build produksi.
// 3 viewport × 2 peran × semua rute: overflow horizontal, console error,
// pageerror, guard peran, dan tombol operasional bos yang terlarang.
//
// Ditulis ulang ke DATA REAL 7 Des 2026 — mode demo + PIN default 1234
// dihapus sepenuhnya, tidak ada lagi lib/seed. Data: 4 penjualan tunai
// real @ Rp 240.000 → total toko Rp 960.000, semua
// 'belum_diverifikasi'; PIN bos 5678 diatur lewat UI "Atur PIN Bos
// (Pertama Kali)" karena TIDAK ADA PIN default.

const PROD = process.env.PROD_URL ?? 'http://localhost:3301';
const VIEWPORTS = [
  { nama: 'HP 390×844', width: 390, height: 844 },
  { nama: 'tablet 820×1180', width: 820, height: 1180 },
  { nama: 'desktop 1280×800', width: 1280, height: 800 },
] as const;

const STAFF_ROUTES = ['/', '/scan', '/nota', '/aktivitas', '/pengaturan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian'];
const STAFF_GUARDED = ['/kas', '/laporan', '/bos'];
const BOSS_ROUTES = ['/', '/kas', '/laporan', '/bos', '/nota', '/nota/r-real-1', '/aktivitas', '/pengaturan'];
const BOSS_GUARDED = ['/scan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian'];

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
  await page.goto(`${PROD}/`);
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
  await page.goto(`${PROD}/pengaturan`);
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('PIN baru', { exact: true }).fill(pin);
  await page.getByLabel('Konfirmasi PIN baru', { exact: true }).fill(pin);
  await page.getByRole('button', { name: 'Atur PIN Bos' }).click();
  await expect(page.getByText('PIN bos diatur')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
}

async function enterBossMode(page: Page, pin: string): Promise<void> {
  await page.goto(`${PROD}/`);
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

interface AuditCtx {
  errors: string[];
}

/** Pasang penangkap console error + pageerror; kembalikan pembersih. */
function armErrorTrap(page: Page, ctx: AuditCtx): void {
  page.on('console', (msg) => {
    if (msg.type() === 'error') ctx.errors.push(`console: ${msg.text()}`);
  });
  page.on('pageerror', (err) => {
    ctx.errors.push(`pageerror: ${err.message}`);
  });
}

async function assertNoOverflow(page: Page, route: string): Promise<void> {
  const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(o, `overflow horizontal di ${route}`).toBeLessThanOrEqual(0);
}

for (const vp of VIEWPORTS) {
  test.describe(`audit prod — ${vp.nama}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    test('staff real mode: semua rute tanpa error/overflow, guard bos-only', async ({ page }) => {
      test.setTimeout(180_000);
      const ctx: AuditCtx = { errors: [] };
      armErrorTrap(page, ctx);
      for (const route of STAFF_ROUTES) {
        await page.goto(`${PROD}${route}`);
        await expect(page.locator('main .stack, main').first()).toBeVisible({ timeout: 15_000 });
        await assertNoOverflow(page, route);
      }
      // Rute bos-only: staff ditolak, tanpa data bos.
      for (const route of STAFF_GUARDED) {
        await page.goto(`${PROD}${route}`);
        await expect(page.getByText('Hanya bos')).toBeVisible();
        await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
        await assertNoOverflow(page, route);
      }
      // Bukti visual dashboard staff.
      await page.goto(`${PROD}/`);
      await page.screenshot({ path: `/home/hatch/workspace/nota-tj-shots/audit/staff-${vp.width}.png` });
      expect(ctx.errors, `error di staff ${vp.nama}: ${ctx.errors.join(' | ')}`).toEqual([]);
    });

    test('bos mode real: monitoring-only, tanpa tombol operasional/error/overflow', async ({ page }) => {
      test.setTimeout(180_000);
      const ctx: AuditCtx = { errors: [] };
      armErrorTrap(page, ctx);
      await seedDataReal(page);
      await aturPinPertamaKali(page, BOSS_PIN);
      await enterBossMode(page, BOSS_PIN);
      // Dashboard bos: angka real + antrian, tanpa tombol operasional.
      // Hero di-scope ke .hero-value: 'Rp 960.000' muncul di 7 tempat
      // (hero + subtotal harian + Kas Utama + Tunai hari ini + performa
      // staff, …) karena semua nota bertanggal hari ini → getByText
      // strict-mode violation. Pola yang sama dengan integrasi.spec.ts.
      await expect(page.locator('.hero-value').first()).toContainText('Rp 960.000', { timeout: 10_000 });
      await expect(page.getByText('Aksi Cepat')).toHaveCount(0);
      await expect(page.getByText('SUDAH DIBERIKAN KE BOS')).toHaveCount(0);
      await assertNoOverflow(page, '/');
      await page.screenshot({ path: `/home/hatch/workspace/nota-tj-shots/audit/bos-${vp.width}.png` });
      for (const route of BOSS_ROUTES) {
        await page.goto(`${PROD}${route}`);
        await expect(page.locator('main .stack, main').first()).toBeVisible({ timeout: 15_000 });
        await assertNoOverflow(page, route);
      }
      // Detail nota real: tombol WA + kartu bukti (bukan hanya tombol).
      await page.goto(`${PROD}/nota/r-real-1`);
      await expect(page.getByTestId('wa-share-button')).toBeVisible();
      // /bos: riwayat saja, tanpa form pencatatan penyerahan.
      await page.goto(`${PROD}/bos`);
      await expect(page.getByRole('heading', { name: 'Penyerahan ke Bos' })).toBeVisible();
      await expect(page.getByText('SUDAH DIBERIKAN KE BOS')).toHaveCount(0);
      // Rute operasional: bos ditolak.
      for (const route of BOSS_GUARDED) {
        await page.goto(`${PROD}${route}`);
        await expect(page.getByText('Hanya staff')).toBeVisible();
        await assertNoOverflow(page, route);
      }
      expect(ctx.errors, `error di bos ${vp.nama}: ${ctx.errors.join(' | ')}`).toEqual([]);
    });
  });
}
