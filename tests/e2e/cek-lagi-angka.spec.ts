import { expect, test } from '@playwright/test';

// Alur end-to-end scan FOTO SAJA (perintah user 14:06 WIB 6 Des 2026):
// nama dulu -> foto demo TASIK JAYA -> lewati selfie -> edit ->
// "Lanjut ke Isi Total" -> ketik total manual -> pop-up "Cek Lagi" -> simpan.
// TIDAK ADA OCR di alur ini: tidak ada request ke tesseract/tessdata/worker,
// tidak ada teks "OCR" yang terlihat di halaman.
// (a) langkah nama: tombol lanjut nonaktif saat nama kosong
// (b) Cek Lagi: Simpan nonaktif saat total kosong
// (c) isi total 10290000 -> Cek Lagi -> centang -> Simpan aktif -> simpan berhasil
// (d) mode Transfer tanpa bukti -> Simpan nonaktif + pesan bukti wajib;
//     upload bukti -> Simpan bisa -> simpan berhasil
// Screenshot 390px -> ~/workspace/nota-tj-shots/scan-foto/

test('scan foto saja: nama -> foto demo -> total manual -> cek lagi -> simpan; transfer wajib bukti', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const shots = '/home/hatch/workspace/nota-tj-shots/scan-foto';
  const buktiPath = '/home/hatch/workspace/nota-tj/public/demo/tasik-jaya.jpg';

  // (3) Lacak request jaringan ala OCR — harus NOL selama seluruh alur.
  const ocrRequests: string[] = [];
  page.on('request', (req) => {
    const u = req.url();
    if (/tesseract|tessdata|worker\.min\.js/i.test(u)) ocrRequests.push(u);
  });
  const assertNoOcr = async () => {
    await expect(page.getByText('OCR')).toHaveCount(0);
    expect(ocrRequests).toEqual([]);
  };

  const noOverflow = async () => {
    const o = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(o).toBeLessThanOrEqual(0);
  };
  const waitNoToast = async () => {
    await expect(page.locator('.toast')).toHaveCount(0, { timeout: 10_000 });
  };

  await page.goto('/scan');

  // (1) Langkah nama: tombol lanjut nonaktif saat nama kosong.
  const lanjut = page.getByRole('button', { name: 'Lanjut ke Kamera' });
  await expect(page.getByLabel('Nama karyawan')).toBeVisible();
  await expect(lanjut).toBeDisabled();
  await page.getByLabel('Nama karyawan').fill('Andi');
  await expect(lanjut).toBeEnabled();
  await lanjut.click();

  // (2) Foto demo -> lewati selfie -> edit -> "Lanjut ke Isi Total" -> review.
  await page.getByRole('button', { name: 'Pakai Foto Demo TASIK JAYA' }).click();
  await page.getByRole('button', { name: /Lewati/ }).click();
  await page.getByRole('button', { name: 'Lanjut ke Isi Total' }).click();
  await expect(page.getByLabel('Total nota')).toBeVisible({ timeout: 30_000 });
  await waitNoToast();
  await assertNoOcr();
  await noOverflow();
  await page.screenshot({ path: `${shots}/01-review-total-kosong.png` });

  // (4) Cek Lagi: Simpan nonaktif saat total kosong.
  await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
  const dialog = page.getByRole('dialog', { name: /Cek Lagi/ });
  await expect(dialog).toBeVisible();
  const simpan = dialog.getByTestId('simpan-nota');
  const konfirmasi = dialog.getByTestId('angka-konfirmasi');
  await expect(dialog.getByText('Belum ada angka')).toBeVisible();
  await expect(dialog.getByTestId('peringatan-angka')).toContainText('Total nota masih kosong');
  await expect(simpan).toBeDisabled();
  await expect(konfirmasi).toBeDisabled();
  await assertNoOcr();
  await page.screenshot({ path: `${shots}/02-cek-lagi-total-kosong.png` });

  // (5) Isi total 10290000 -> Cek Lagi -> centang -> Simpan aktif -> simpan berhasil.
  await dialog.getByRole('button', { name: 'Perbaiki Dulu' }).click();
  await page.getByLabel('Total nota').fill('10290000');
  await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText('Tanpa rincian baris')).toBeVisible();
  await expect(dialog.getByText('Rp 10.290.000').first()).toBeVisible();
  await expect(konfirmasi).toBeEnabled();
  await expect(simpan).toBeDisabled();
  await konfirmasi.check();
  await expect(simpan).toBeEnabled();
  await assertNoOcr();
  await noOverflow();
  await page.screenshot({ path: `${shots}/03-cek-lagi-total-benar.png` });

  await simpan.click();
  await expect(page.getByText(/masuk ke kas/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Rp 10.290.000')).toBeVisible();
  await waitNoToast();
  await assertNoOcr();
  await page.screenshot({ path: `${shots}/04-simpan-berhasil.png` });

  // (6) Scan kedua, mode Transfer: tanpa bukti Simpan nonaktif + pesan wajib.
  await page.getByRole('button', { name: 'Scan Nota Lain' }).click();
  await page.getByLabel('Nama karyawan').fill('Andi');
  await page.getByRole('button', { name: 'Lanjut ke Kamera' }).click();
  await page.getByRole('button', { name: 'Pakai Foto Demo TASIK JAYA' }).click();
  await page.getByRole('button', { name: /Lewati/ }).click();
  await page.getByRole('button', { name: 'Lanjut ke Isi Total' }).click();
  await expect(page.getByLabel('Total nota')).toBeVisible({ timeout: 30_000 });
  await page.getByLabel('Total nota').fill('10290000');
  await page.getByLabel('Metode bayar').selectOption('transfer');
  await expect(page.getByTestId('bukti-upload')).toHaveCount(1);
  await page.getByRole('button', { name: 'Cek Lagi Sebelum Simpan' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByTestId('peringatan-angka')).toContainText('Wajib upload bukti transfer/QRIS yang jelas');
  await expect(simpan).toBeDisabled();
  await expect(konfirmasi).toBeDisabled();
  await assertNoOcr();
  await page.screenshot({ path: `${shots}/05-transfer-tanpa-bukti.png` });

  // Upload bukti (pakai file demo sebagai bukti) -> Simpan bisa.
  await dialog.getByTestId('bukti-upload-modal').setInputFiles(buktiPath);
  await expect(dialog.getByTestId('bukti-preview-modal')).toBeVisible({ timeout: 30_000 });
  await expect(konfirmasi).toBeEnabled();
  await konfirmasi.check();
  await expect(simpan).toBeEnabled();
  await assertNoOcr();
  await noOverflow();
  await page.screenshot({ path: `${shots}/06-transfer-dengan-bukti.png` });

  await simpan.click();
  await expect(page.getByText(/masuk ke kas/)).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText('Rp 10.290.000')).toBeVisible();
  await waitNoToast();
  await assertNoOcr();
  await page.screenshot({ path: `${shots}/07-simpan-transfer-berhasil.png` });
});
