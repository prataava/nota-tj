import { expect, test, type Page } from '@playwright/test';

// Rombak dashboard + pindah setup PIN bos (7 Des 2026) — verifikasi akhir:
// (a) staff TIDAK melihat total toko / data & nama staff lain (dashboard +
//     /nota — termasuk subtitle /nota yang tidak lagi membocorkan jumlah
//     nota toko: "Nota milik Anda · N nota", tanpa "dari …").
// (b) bos fresh (belum ada penjualan): total toko + antrean + Performa
//     Staff menampilkan ketiganya — Saep, Imam, Pian — masing-masing Rp 0.
// (e) Pengaturan staff: TIDAK ADA "Atur PIN Bos (Pertama Kali)".
// (f) quick-pick scan: ketuk "Saep" langsung ke kamera; ketik manual tetap jalan.
// Screenshot dashboard staff vs bos (390px + desktop 1280px) →
// ~/workspace/nota-tj-shots/rombak-dashboard/ (0 overflow, 0 console error).
//
// (c) fresh PIN flow, (d) ubah PIN, (g) alur scan lengkap sudah diuji di
// fix-pin.spec.ts / integrasi.spec.ts / cek-lagi-angka.spec.ts.

const SHOTS = '/home/hatch/workspace/nota-tj-shots/rombak-dashboard';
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

/** Seed 2 penjualan TUNAI milik staff LAIN (Saep) @ Rp 240.000. */
async function seedOtherStaffSales(page: Page): Promise<void> {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Nota TJ' })).toBeVisible();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
  const receipts: Record<string, unknown>[] = [];
  const txs: Record<string, unknown>[] = [];
  for (let i = 1; i <= 2; i++) {
    const iso = new Date(Date.now() - (2 - i) * 60_000).toISOString();
    receipts.push({
      id: `r-lain-${i}`,
      idempotencyKey: `k_r_lain_${i}`,
      nomor: `TJ-LAIN-000${i}`,
      tanggal: iso,
      items: [{ id: `i${i}`, nama: 'Kursi Lipat', qty: 2, hargaSatuan: 120000, jumlah: 240000 }],
      ongkir: 0,
      total: 240000,
      metode: 'tunai',
      diterima: 240000,
      kembalian: 0,
      status: 'lunas',
      sumber: 'manual',
      staffId: 'staff-saep',
      staffNama: 'Saep',
      verificationStatus: 'belum_diverifikasi',
      createdBy: 'staff-saep',
      createdAt: iso,
      isDemo: false,
    });
    txs.push({
      id: `tx-lain-${i}`,
      idempotencyKey: `k_tx_lain_${i}`,
      type: 'sale',
      account: 'utama',
      amount: 240000,
      saleTotal: 240000,
      received: 240000,
      changeGiven: 0,
      method: 'tunai',
      relatedReceiptId: `r-lain-${i}`,
      relatedReceiptNumber: `TJ-LAIN-000${i}`,
      createdBy: 'staff-saep',
      createdAt: iso,
      isDemo: false,
    });
  }
  await seedDb(page, { receipts, cashTransactions: txs });
  await page.reload();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
}

/** Buat PIN bos pertama kali lewat PinPad (profil fresh) → langsung masuk Mode Bos. */
async function buatPinBosPertamaKali(page: Page, pin: string): Promise<void> {
  await page.goto('/');
  const title = page.getByRole('heading', { name: 'Nota TJ' });
  await expect(title).toBeVisible();
  await title.click();
  await title.click();
  await title.click();
  await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 15_000 });
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
  await page.getByRole('button', { name: 'Lanjut' }).click();
  await expect(page.getByText('Ulangi PIN baru')).toBeVisible();
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
  await page.getByRole('button', { name: 'Buat PIN & Masuk' }).click();
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
}

async function assertNoOverflow(page: Page, label: string): Promise<void> {
  const o = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(o, `overflow horizontal di ${label}`).toBeLessThanOrEqual(0);
}

test.describe('rombak dashboard — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(a) staff tidak melihat data staff lain (dashboard + /nota)', async ({ page }) => {
    test.setTimeout(120_000);
    await seedOtherStaffSales(page);
    // Dashboard staff: hanya data sendiri (kosong) — tanpa total toko,
    // tanpa nama/angka staff lain.
    await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
    await expect(page.getByText('Rp 480.000')).toHaveCount(0);
    await expect(page.getByText('TJ-LAIN-0001')).toHaveCount(0);
    await expect(page.getByText('Belum ada nota Anda.')).toBeVisible();
    // /nota staff: subtitle hanya hitungan sendiri, tanpa total toko.
    await page.goto('/nota');
    const sub = page.locator('.page-sub');
    await expect(sub).toContainText('Nota milik Anda · 0 nota');
    await expect(sub).not.toContainText('dari');
    await expect(page.getByText('TJ-LAIN-0001')).toHaveCount(0);
    await assertNoOverflow(page, '/nota staff');
  });

  test('(b) bos fresh: Saep/Imam/Pian tampil Rp 0 + screenshot 390px', async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    await buatPinBosPertamaKali(page, BOSS_PIN);
    await expect(page.getByText('Dashboard Bos')).toBeVisible();
    await expect(page.getByRole('heading', { name: /Performa Staff/ })).toBeVisible();
    // Ketiga staff SELALU tampil, masing-masing Rp 0 / belum ada penjualan.
    const perfSection = page.locator('section', { hasText: 'Performa Staff' });
    for (const nama of ['Saep', 'Imam', 'Pian']) {
      await expect(perfSection.getByText(nama, { exact: true })).toBeVisible();
    }
    await expect(perfSection.getByText('Belum ada penjualan')).toHaveCount(3);
    // "Rp 0" muncul 4× di seksi ini: 1× total header ("3 staff · total Rp 0") + 3× baris staff.
    await expect(perfSection.getByText('Rp 0')).toHaveCount(4);
    await assertNoOverflow(page, 'dashboard bos 390');
    await page.screenshot({ path: `${SHOTS}/bos-390.png` });
    expect(errors, `error di dashboard bos 390: ${errors.join(' | ')}`).toEqual([]);
  });

  test('(e) Pengaturan staff tanpa "Atur PIN Bos (Pertama Kali)"', async ({ page }) => {
    await page.goto('/pengaturan');
    await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
    await expect(page.getByText('Ubah PIN Bos')).toHaveCount(0);
  });

  test('(f) quick-pick scan: ketuk Saep langsung ke kamera; ketik manual tetap jalan', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/scan');
    await expect(page.getByText('Siapa yang scan?')).toBeVisible();
    await page.getByRole('button', { name: 'Saep', exact: true }).click();
    await expect(page.getByText('Pindai Nota')).toBeVisible({ timeout: 10_000 });
    // Ketik manual: nama lain tetap bisa lanjut ke kamera.
    await page.goto('/scan');
    await expect(page.getByText('Siapa yang scan?')).toBeVisible();
    const lanjut = page.getByRole('button', { name: 'Lanjut ke Kamera' });
    await expect(lanjut).toBeDisabled();
    await page.getByLabel('Nama karyawan').fill('Budi');
    await expect(lanjut).toBeEnabled();
    await lanjut.click();
    await expect(page.getByText('Pindai Nota')).toBeVisible({ timeout: 10_000 });
  });

  test('screenshot dashboard staff 390px', async ({ page }) => {
    test.setTimeout(120_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    await page.goto('/');
    await expect(page.getByText('Dashboard Staff')).toBeVisible();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
    await assertNoOverflow(page, 'dashboard staff 390');
    await page.screenshot({ path: `${SHOTS}/staff-390.png` });
    expect(errors, `error di dashboard staff 390: ${errors.join(' | ')}`).toEqual([]);
  });
});

test.describe('rombak dashboard — desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('screenshot dashboard staff + bos desktop', async ({ page }) => {
    test.setTimeout(180_000);
    const errors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console: ${msg.text()}`);
    });
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    // Staff dulu (profil fresh).
    await page.goto('/');
    await expect(page.getByText('Dashboard Staff')).toBeVisible();
    await assertNoOverflow(page, 'dashboard staff desktop');
    await page.screenshot({ path: `${SHOTS}/staff-1280.png` });
    // Lalu bos (buat PIN via PinPad) di viewport yang sama.
    await buatPinBosPertamaKali(page, BOSS_PIN);
    await expect(page.getByText('Dashboard Bos')).toBeVisible();
    for (const nama of ['Saep', 'Imam', 'Pian']) {
      await expect(page.getByText(nama, { exact: true })).toBeVisible();
    }
    await assertNoOverflow(page, 'dashboard bos desktop');
    await page.screenshot({ path: `${SHOTS}/bos-1280.png` });
    expect(errors, `error di dashboard desktop: ${errors.join(' | ')}`).toEqual([]);
  });
});
