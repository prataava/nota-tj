import { expect, test } from '@playwright/test';

// Alur end-to-end pop-up "Cek Lagi" yang diperkuat ANGKA (FIX-ANGKA,
// perintah user 13:03 WIB 6 Des 2026: nama boleh salah, angka tidak boleh
// salah — pop-up harus memaksa pengecekan ulang angka sebelum simpan).
//
// Foto demo TASIK JAYA (tulisan tangan) -> OCR 0 item -> isi manual ->
// (a) Simpan nonaktif saat angka kosong
// (b) peringatan saat qty×harga != jumlah
// (c) Simpan aktif setelah angka benar + konfirmasi dicentang
// (d) simpan berhasil
// Screenshot 390px -> ~/workspace/nota-tj-shots/cek-lagi-angka/

test('cek-lagi angka: kosong -> tidak cocok -> benar + konfirmasi -> simpan', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const shots = '/home/hatch/workspace/nota-tj-shots/cek-lagi-angka';

  const noOverflow = async () => {
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(0);
  };
  const waitNoToast = async () => {
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 });
  };

  await page.goto('/scan');
  await page.getByRole('button', { name: 'Pakai Foto Demo TASIK JAYA' }).click();
  await page.getByRole('button', { name: /Lewati/ }).click();
  await page.getByRole('button', { name: 'Jalankan OCR' }).click();

  const dialog = page.getByRole('dialog', { name: /Cek Lagi/ });
  await expect(dialog).toBeVisible({ timeout: 120_000 });
  await waitNoToast();

  // (a) Angka kosong (OCR gagal baca tulisan tangan) -> Simpan nonaktif.
  const simpan = dialog.getByTestId('simpan-nota');
  const konfirmasi = dialog.getByTestId('angka-konfirmasi');
  await expect(dialog.getByText('Belum ada angka')).toBeVisible();
  await expect(dialog.getByTestId('peringatan-angka')).toContainText('Belum ada item');
  await expect(simpan).toBeDisabled();
  await expect(konfirmasi).toBeDisabled();
  await noOverflow();
  await page.screenshot({ path: `${shots}/01-cek-lagi-angka-kosong.png` });

  // Isi 1 baris manual, lalu sengaja bikin jumlahnya salah.
  await dialog.getByRole('button', { name: 'Perbaiki Dulu' }).click();
  await page.getByRole('button', { name: 'Tambah Baris' }).click();
  await page.getByLabel('Nama barang').fill('Cangkir SET');
  await page.getByLabel('Jumlah barang').fill('40');
  await page.getByLabel('Harga satuan').fill('111000');
  // jumlah otomatis jadi 4.440.000 — timpa jadi salah:
  await page.getByLabel('Jumlah harga').fill('4000000');
  await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
  await expect(dialog).toBeVisible();

  // (b) Peringatan qty×harga != jumlah + Simpan tetap nonaktif.
  await expect(dialog.locator('[data-testid^="cek-row-"]').first()).toContainText('seharusnya Rp 4.440.000');
  await expect(dialog.getByTestId('peringatan-angka')).toContainText('seharusnya');
  await expect(simpan).toBeDisabled();
  await expect(konfirmasi).toBeDisabled();
  await noOverflow();
  await page.screenshot({ path: `${shots}/02-cek-lagi-angka-tidak-cocok.png` });

  // Perbaiki jumlah + total + uang diterima.
  await dialog.getByRole('button', { name: 'Perbaiki Dulu' }).click();
  await page.getByLabel('Jumlah harga').fill('4440000');
  await page.getByRole('button', { name: 'Hitung total dari item' }).click();
  await page.getByLabel('Uang diterima').fill('4440000');
  await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
  await expect(dialog).toBeVisible();

  // (c) Angka benar -> checkbox aktif; Simpan baru aktif setelah dicentang.
  await expect(konfirmasi).toBeEnabled();
  await expect(simpan).toBeDisabled();
  await konfirmasi.check();
  await expect(simpan).toBeEnabled();
  await expect(dialog.getByText('40 × Rp 111.000 = Rp 4.440.000')).toBeVisible();
  await noOverflow();
  await page.screenshot({ path: `${shots}/03-cek-lagi-angka-benar.png` });

  // (d) Simpan berhasil.
  await simpan.click();
  await expect(page.getByText(/masuk ke kas/)).toBeVisible({ timeout: 30_000 });
  await waitNoToast();
  await page.screenshot({ path: `${shots}/04-simpan-berhasil.png` });
});
