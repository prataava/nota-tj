import { expect, test } from '@playwright/test';

// Alur end-to-end scan FOTO SAJA (perintah user 14:06 WIB 6 Des 2026):
// nama dulu -> foto dari galeri (fixture TASIK JAYA) -> lewati selfie ->
// edit -> "Lanjut ke Isi Total" -> ketik total manual -> pop-up "Cek Lagi"
// -> simpan. TIDAK ADA OCR di alur ini: tidak ada request ke
// tesseract/tessdata/worker, tidak ada teks "OCR" yang terlihat di halaman.
//
// Ditulis ulang ke kontrak "SIMPEL + OTOMATIS" 7 Des 2026:
// - Tombol "Pakai Foto Demo TASIK JAYA" SUDAH DIHAPUS (agen auto-crop):
//   foto diunggah dari galeri (file JPG asli), seperti integrasi.spec.ts.
// - TUNAI SAJA (agen nama toko + tunai): tidak ada lagi pemilih metode
//   bayar, tidak ada cabang transfer/QRIS, tidak ada upload bukti.
//   Skenario lama "(d) mode Transfer tanpa bukti -> Simpan nonaktif"
//   DIHAPUS — diganti penegasan: review tidak punya pemilih metode /
//   bukti transfer.
// - OpenCV diblokir di test ini (pola yang sama dengan integrasi (5)):
//   OpenCV (auto-crop, 10 MB WASM) mengunci main thread renderer
//   headless-shell selama bermenit-menit sehingga simpan tidak pernah
//   selesai — BUKAN bug alur simpan (dengan OpenCV diblokir, simpan
//   selesai < 2 detik). Auto-crop punya fallback resmi ke foto asli,
//   dan yang diuji di sini pop-up "Cek Lagi" + simpan tunai, bukan crop.
//   Auto-crop sendiri diuji (dengan OpenCV NYATA) di autocrop.spec.ts.
//
// (a) langkah nama: tombol lanjut nonaktif saat nama kosong
// (b) Cek Lagi: Simpan nonaktif saat total kosong
// (c) isi total 10290000 -> Cek Lagi -> centang -> Simpan aktif -> simpan berhasil
// (d) review TUNAI SAJA: tanpa pemilih metode, tanpa bukti transfer/QRIS
// Screenshot 390px -> ~/workspace/nota-tj-shots/scan-foto/

const FOTO_NOTA = '/home/hatch/workspace/nota-tj/public/demo/tasik-jaya.jpg';

test('scan foto saja: nama -> foto galeri -> total manual -> cek lagi -> simpan tunai', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const shots = '/home/hatch/workspace/nota-tj-shots/scan-foto';

  // OpenCV diblokir (lihat header): auto-crop fallback ke foto asli.
  await page.route('**/opencv/opencv.js', (route) => route.abort());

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

  // (2) Foto dari galeri (file JPG asli) -> lewati selfie -> edit ->
  //     "Lanjut ke Isi Total" -> review.
  await expect(page.getByRole('button', { name: 'Pilih dari Galeri' })).toBeVisible({ timeout: 30_000 });
  await page.locator('input[type="file"]').first().setInputFiles(FOTO_NOTA);
  await page.getByRole('button', { name: /Lewati/ }).click();
  await page.getByRole('button', { name: 'Lanjut ke Isi Total' }).click();
  await expect(page.getByLabel('Total nota')).toBeVisible({ timeout: 30_000 });
  await waitNoToast();
  await assertNoOcr();
  await noOverflow();
  await page.screenshot({ path: `${shots}/01-review-total-kosong.png` });

  // (d) Review TUNAI SAJA: tidak ada pemilih metode bayar, tidak ada
  //     upload bukti transfer/QRIS, tidak ada teks transfer/QRIS.
  await expect(page.getByLabel('Metode bayar')).toHaveCount(0);
  await expect(page.getByTestId('bukti-upload')).toHaveCount(0);
  await expect(page.getByText('Transfer', { exact: false })).toHaveCount(0);
  await expect(page.getByText('QRIS')).toHaveCount(0);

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
  await page.screenshot({ path: `${shots}/05-review-tunai-saja.png` });
});
