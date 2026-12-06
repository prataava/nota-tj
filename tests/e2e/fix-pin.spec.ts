import { expect, test, type Page } from '@playwright/test';

// FIX-PIN (6 Des 2026) — verifikasi e2e perbaikan 2 bug live:
// BUG 1 (KRITIS): "Hapus Data Demo" ikut menghapus PIN bos (PIN 1234
//   ditolak setelah hapus demo, "Atur PIN Bos (Pertama Kali)" muncul).
//   Perilaku baru: PIN yang sedang berlaku diabadikan sebagai hash
//   sebelum flag demo dihapus — PIN tetap berfungsi setelah hapus demo.
// BUG 1b: status PIN membandingkan NILAI PIN dengan default, bukan
//   sekadar "ada hash" — PIN 1234 (termasuk yang diabadikan) tampil
//   "Masih PIN default — segera ganti".
// BUG 2: ketuk logo 3x membuka dialog PIN dari SEMUA halaman (PinPad
//   pindah ke AppShell) — bukan hanya Dashboard.
//
// Semua test jalan di profil fresh (IndexedDB kosong) per test.

/** Atur PIN bos pertama kali lewat UI Pengaturan (sebagai staff). */
async function setFirstPin(page: Page, pin: string): Promise<void> {
  await page.goto('/pengaturan');
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toBeVisible({ timeout: 15_000 });
  await page.getByLabel('PIN baru', { exact: true }).fill(pin);
  await page.getByLabel('Konfirmasi PIN baru', { exact: true }).fill(pin);
  await page.getByRole('button', { name: 'Atur PIN Bos' }).click();
  await expect(page.getByText('PIN bos diatur')).toBeVisible({ timeout: 10_000 });
  await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
}

/** Nyalakan Mode Demo lewat UI Pengaturan (bisa sebagai staff). */
async function enableDemoViaUI(page: Page): Promise<void> {
  await page.goto('/pengaturan');
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText(/Mode Demo (TIDAK AKTIF|AKTIF)/)).toBeVisible({ timeout: 15_000 });
  const nyalakan = page.getByRole('button', { name: 'Nyalakan Mode Demo' });
  await expect(nyalakan).toBeVisible();
  await nyalakan.click();
  await page.waitForTimeout(2_000); // seed + reload otomatis (800 ms)
  await page.goto('/');
  await expect(page.getByText('Data demo aktif')).toBeVisible({ timeout: 10_000 });
}

/** Hapus Data Demo lewat UI Pengaturan. */
async function clearDemoViaUI(page: Page): Promise<void> {
  await page.goto('/pengaturan');
  await expect(page.getByText(/Mode Demo AKTIF/)).toBeVisible({ timeout: 15_000 });
  await page.getByRole('button', { name: 'Hapus Data Demo' }).click();
  await page.getByRole('button', { name: 'Ya, Hapus Demo' }).click();
  await page.waitForTimeout(2_000); // hapus + reload otomatis (800 ms)
}

/** Masuk Mode Bos via ketuk 3x judul "Nota TJ" di dashboard (HP). */
async function enterBossModeViaTitle(page: Page, pin: string): Promise<void> {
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

/** Masuk Mode Bos via ketuk 3x logo di sidebar (desktop). */
async function enterBossModeViaLogo(page: Page, pin: string): Promise<void> {
  const logo = page.getByRole('button', { name: /ketuk 3x untuk Mode Bos/ });
  await expect(logo).toBeVisible();
  await logo.click();
  await logo.click();
  await logo.click();
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
  await page.getByRole('button', { name: 'Masuk' }).click();
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
}

/** Simpan satu nota REAL via alur scan (foto demo + total ketik manual). */
async function saveRealReceiptViaScan(page: Page): Promise<void> {
  await page.goto('/scan');
  const lanjut = page.getByRole('button', { name: 'Lanjut ke Kamera' });
  await expect(lanjut).toBeDisabled();
  await page.getByLabel('Nama karyawan').fill('Andi');
  await lanjut.click();
  await page.getByRole('button', { name: 'Pakai Foto Demo TASIK JAYA' }).click();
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
}

test.describe('fix-pin — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(a) PIN 5678 → demo → hapus demo → PIN 5678 tetap jalan, data real utuh', async ({ page }) => {
    test.setTimeout(240_000);
    await setFirstPin(page, '5678');
    await saveRealReceiptViaScan(page);
    await enableDemoViaUI(page);
    await clearDemoViaUI(page);
    await page.goto('/');
    await expect(page.getByText('Data demo aktif')).toHaveCount(0);
    await expect(page.getByText('Rp 960.000')).toHaveCount(0);

    // PIN lama (1234) harus DITOLAK — PIN 5678 yang berlaku.
    const title = page.getByRole('heading', { name: 'Nota TJ' });
    await expect(title).toBeVisible();
    await title.click();
    await title.click();
    await title.click();
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible();
    for (const d of '1234') {
      await page.getByRole('button', { name: `Angka ${d}` }).click();
    }
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByText('PIN salah')).toBeVisible({ timeout: 10_000 });

    // PIN 5678 tetap berfungsi masuk Mode Bos setelah hapus demo.
    for (const d of '5678') {
      await page.getByRole('button', { name: `Angka ${d}` }).click();
    }
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
    // Data real tidak tersentuh: nota Rp 10.290.000 masih ada (muncul di
    // banyak tempat dashboard bos — pakai .first() karena strict mode),
    // demo hilang.
    await expect(page.getByText('Rp 10.290.000').first()).toBeVisible();
    await expect(page.getByText('Rp 960.000')).toHaveCount(0);
  });

  test('(b) PIN default 1234 → demo → hapus demo → PIN 1234 tetap jalan + status jujur', async ({ page }) => {
    test.setTimeout(180_000);
    await enableDemoViaUI(page);
    await enterBossModeViaTitle(page, '1234');
    await clearDemoViaUI(page);
    await page.goto('/');
    await expect(page.getByText('Data demo aktif')).toHaveCount(0);
    // Keluar Mode Bos dulu agar judul bisa diketuk lagi.
    await page.getByRole('button', { name: 'Keluar Mode Bos' }).click();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });

    // PIN 1234 tetap berfungsi setelah hapus demo (BUG 1).
    await enterBossModeViaTitle(page, '1234');

    // Status PIN jujur: nilainya masih 1234 → "Masih PIN default" (BUG 1b),
    // dan form "Pertama Kali" tidak muncul (PIN sudah tersimpan).
    await page.goto('/pengaturan');
    await expect(page.getByText('Masih PIN default — segera ganti')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Sudah diubah dari default')).toHaveCount(0);
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
  });
});

test.describe('fix-pin — triple-tap logo desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('(c) ketuk logo 3x buka dialog PIN dari Dashboard, Pengaturan, dan /bos', async ({ page }) => {
    test.setTimeout(120_000);
    const logo = page.getByRole('button', { name: /ketuk 3x untuk Mode Bos/ });
    const batal = page.getByRole('button', { name: 'Batal' });

    await page.goto('/');
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible({ timeout: 10_000 });
    await batal.click();

    await page.goto('/pengaturan');
    await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible({ timeout: 10_000 });
    await batal.click();

    await page.goto('/bos');
    await expect(page.getByText('Hanya bos')).toBeVisible();
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible({ timeout: 10_000 });
  });
});
