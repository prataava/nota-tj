import { expect, test, type Page } from '@playwright/test';

// PIN bos TANPA mode demo (7 Des 2026) — mode demo + PIN default 1234
// dihapus sepenuhnya. Yang diuji di sini:
// (a) Instalasi fresh: TIDAK ADA PIN default — 1234 ditolak; bos wajib
//     atur PIN lewat "Atur PIN Bos (Pertama Kali)"; PIN yang diatur
//     tetap berlaku setelah reload; status "PIN bos sudah diatur".
// (b) Ubah PIN (bos): PIN lama mati, PIN baru jalan.
// (c) Ketuk logo 3x membuka dialog PIN dari Dashboard, Pengaturan, /bos.
//
// Skenario lama "(a)/(b) PIN tetap jalan setelah Hapus Data Demo" DIHAPUS:
// tidak ada lagi fitur hapus data demo — tidak ada yang perlu diuji di sana.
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

/** Ketuk 3x judul "Nota TJ" di dashboard lalu masukkan PIN; kembalikan true bila masuk Mode Bos. */
async function tryBossPinViaTitle(page: Page, pin: string): Promise<boolean> {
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
  try {
    await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/** Masuk Mode Bos via ketuk 3x judul "Nota TJ" di dashboard (HP). */
async function enterBossModeViaTitle(page: Page, pin: string): Promise<void> {
  const ok = await tryBossPinViaTitle(page, pin);
  expect(ok).toBe(true);
}

test.describe('pin-bos tanpa demo — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(a) fresh: 1234 DITOLAK → atur PIN pertama 5678 → tetap jalan setelah reload', async ({ page }) => {
    test.setTimeout(180_000);
    // Belum ada PIN: form "Pertama Kali" tampil.
    await page.goto('/pengaturan');
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toBeVisible({ timeout: 15_000 });

    // PIN 1234 (dulu PIN default demo) HARUS ditolak di instalasi fresh.
    const ok1234 = await tryBossPinViaTitle(page, '1234');
    expect(ok1234).toBe(false);
    await expect(page.getByText('PIN salah')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Batal' }).click();

    // Atur PIN pertama kali.
    await setFirstPin(page, '5678');

    // PIN tetap berlaku setelah reload penuh.
    await page.reload();
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
    await enterBossModeViaTitle(page, '5678');

    // Status PIN jujur di Pengaturan (sebagai bos): sudah diatur.
    await page.goto('/pengaturan');
    await expect(page.getByText('PIN bos sudah diatur')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Belum ada PIN bos')).toHaveCount(0);
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);

    // Keluar Mode Bos, lalu 1234 tetap ditolak.
    await page.goto('/');
    await page.getByRole('button', { name: 'Keluar Mode Bos' }).click();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
    const ok1234Again = await tryBossPinViaTitle(page, '1234');
    expect(ok1234Again).toBe(false);
  });

  test('(b) ubah PIN bos: PIN lama mati, PIN baru jalan', async ({ page }) => {
    test.setTimeout(180_000);
    await setFirstPin(page, '5678');
    await enterBossModeViaTitle(page, '5678');

    // Ubah PIN lewat Pengaturan (sebagai bos).
    await page.goto('/pengaturan');
    await expect(page.getByText('Keamanan — PIN Bos')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('PIN lama', { exact: true }).fill('5678');
    await page.getByLabel('PIN baru', { exact: true }).fill('2468');
    await page.getByLabel('Konfirmasi PIN baru', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Ubah PIN Bos' }).click();
    await expect(page.getByText('PIN bos berhasil diubah')).toBeVisible({ timeout: 10_000 });

    // Keluar Mode Bos: PIN lama ditolak, PIN baru diterima.
    await page.goto('/');
    await page.getByRole('button', { name: 'Keluar Mode Bos' }).click();
    await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
    const okLama = await tryBossPinViaTitle(page, '5678');
    expect(okLama).toBe(false);
    await expect(page.getByText('PIN salah')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Batal' }).click();
    await enterBossModeViaTitle(page, '2468');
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
