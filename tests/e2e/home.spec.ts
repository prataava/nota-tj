import { expect, test } from '@playwright/test';

test('homepage memuat dan menampilkan Nota TJ', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Nota TJ' })).toBeVisible();
  await expect(page.locator('.page-sub')).toContainText('store cash app');
});

test('halaman scan memuat alur OCR', async ({ page }) => {
  await page.goto('/scan');
  await expect(page.getByRole('heading', { name: 'Scan Nota' })).toBeVisible();
  // Sub-teks halaman scan saat ini (app/scan/page.tsx): OCR + koreksi staff.
  await expect(page.getByText(/OCR membaca angka/)).toBeVisible();
  // Langkah pertama alur scan: kamera (CameraCapture "Pindai Nota").
  await expect(page.getByText('Pindai Nota')).toBeVisible();
});

test('dashboard staff tidak menampilkan total uang toko', async ({ page }) => {
  await page.goto('/');
  // Default role STAFF: hero-nya "Penjualan Saya", bukan "Total Uang di Toko".
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible();
  await expect(page.getByText('Total Uang di Toko')).toHaveCount(0);
});
