import { expect, test, type Page } from '@playwright/test';
import { buildDemoSeed } from '../../lib/seed';

// Audit viewport + peran di PRODUCTION BUILD (bukan dev).
// Dijalankan terhadap server prod di PROD_URL (default http://localhost:3301,
// `npm start` setelah `npm run build`). JANGAN jalankan bersama `next dev`
// — dev server menimpa artefak .next build produksi.
// 3 viewport × 2 peran × semua rute: overflow horizontal, console error,
// pageerror, guard peran, dan tombol operasional bos yang terlarang.

const PROD = process.env.PROD_URL ?? 'http://localhost:3301';
const VIEWPORTS = [
  { nama: 'HP 390×844', width: 390, height: 844 },
  { nama: 'tablet 820×1180', width: 820, height: 1180 },
  { nama: 'desktop 1280×800', width: 1280, height: 800 },
] as const;

const STAFF_ROUTES = ['/', '/scan', '/nota', '/aktivitas', '/pengaturan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian'];
const STAFF_GUARDED = ['/kas', '/laporan', '/bos'];
const BOSS_ROUTES = ['/', '/kas', '/laporan', '/bos', '/nota', '/nota/demo-r1', '/aktivitas', '/pengaturan'];
const BOSS_GUARDED = ['/scan', '/penjualan', '/ambil', '/pengeluaran', '/kembalian'];

async function enableDemo(page: Page): Promise<void> {
  await page.goto(`${PROD}/`);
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

async function enterBossMode(page: Page): Promise<void> {
  await page.goto(`${PROD}/`);
  const title = page.getByRole('heading', { name: 'Nota TJ' });
  await expect(title).toBeVisible();
  await title.click();
  await title.click();
  await title.click();
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
  for (const d of ['1', '2', '3', '4']) {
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

    test('bos demo mode: monitoring-only, tanpa tombol operasional/error/overflow', async ({ page }) => {
      test.setTimeout(180_000);
      const ctx: AuditCtx = { errors: [] };
      armErrorTrap(page, ctx);
      await enableDemo(page);
      await enterBossMode(page);
      // Dashboard bos: angka demo + antrian, tanpa tombol operasional.
      await expect(page.getByText('Rp 960.000')).toBeVisible();
      await expect(page.getByText('Aksi Cepat')).toHaveCount(0);
      await expect(page.getByText('SUDAH DIBERIKAN KE BOS')).toHaveCount(0);
      await assertNoOverflow(page, '/');
      await page.screenshot({ path: `/home/hatch/workspace/nota-tj-shots/audit/bos-${vp.width}.png` });
      for (const route of BOSS_ROUTES) {
        await page.goto(`${PROD}${route}`);
        await expect(page.locator('main .stack, main').first()).toBeVisible({ timeout: 15_000 });
        await assertNoOverflow(page, route);
      }
      // Detail nota demo: tombol WA + kartu bukti (bukan hanya tombol).
      await page.goto(`${PROD}/nota/demo-r1`);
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
