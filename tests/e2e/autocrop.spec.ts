import { expect, test } from '@playwright/test';

// Auto-crop (batch "SIMPEL + OTOMATIS", 7 Des 2026): foto nyata
// public/demo/tasik-jaya.jpg (nota tulisan tangan miring ~55-70° +
// watermark, 2160x3840) diunggah lewat galeri — TANPA kamera fisik —
// lalu deteksi OpenCV jalan otomatis setelah capture.
//
// Assert:
// (a) script /opencv/opencv.js benar-benar dimuat (jalur deteksi jalan)
// (b) deteksi selesai (teks sukses ATAU catatan gagal jujur muncul)
// (c) bila crop berhasil: pratinjau hasil LEBIH KECIL dari foto asli
//     (2160x3840) dan luasnya 25-98% luas frame downscale (900x1600) —
//     artinya quad yang terdeteksi menutupi area nota, bukan seluruh
//     frame dan bukan potongan kecil
// (d) tombol "Pakai foto asli" (undo crop) mengembalikan foto asli utuh
//     2160x3840
// (e) TIDAK ADA crop manual: tidak ada teks "Seret di atas foto" dan
//     tidak ada tombol "Terapkan Crop" di langkah edit
//
// CATATAN JUJUR: test ini memakai foto fixture yang sama dengan yang
// dipakai staff; bila deteksi gagal pada fixture ini, test GAGAL dengan
// sengaja (bukan di-skip) supaya kegagalan terlihat — lihat laporan batch.

const DEMO_PHOTO = '/home/hatch/workspace/nota-tj/public/demo/tasik-jaya.jpg';
const ORIG_W = 2160;
const ORIG_H = 3840;
// Frame deteksi di-downscale ke sisi panjang 1600 -> 900x1600.
const FRAME_W = 900;
const FRAME_H = 1600;

test('auto-crop: foto demo TASIK JAYA terdeteksi + crop lebih kecil + undo foto asli', async ({ page }) => {
  test.setTimeout(240_000);
  await page.setViewportSize({ width: 390, height: 844 });

  const opencvRequests: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/opencv/opencv.js')) opencvRequests.push(req.url());
  });

  await page.goto('/scan');

  // (1) Nama karyawan -> lanjut ke kamera.
  await page.getByLabel('Nama karyawan').fill('Andi');
  await page.getByRole('button', { name: 'Lanjut ke Kamera' }).click();
  await expect(page.getByRole('button', { name: 'Pilih dari Galeri' })).toBeVisible({ timeout: 30_000 });

  // (2) Unggah foto demo lewat galeri (tanpa kamera fisik).
  await page.setInputFiles('input[type="file"]', DEMO_PHOTO);

  // (3) Langkah selfie muncul — deteksi auto-crop jalan di latar belakang.
  await expect(page.getByRole('heading', { name: 'Foto Muka Staff' })).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: /Lewati/ }).click();

  // (4) Langkah edit: pratinjau foto muncul.
  const preview = page.getByAltText('Pratinjau foto nota');
  await expect(preview).toBeVisible({ timeout: 30_000 });

  // (e) TIDAK ADA crop manual di langkah edit.
  await expect(page.getByText('Seret di atas foto')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Terapkan Crop' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Pakai Foto Demo TASIK JAYA' })).toHaveCount(0);

  // (a) OpenCV benar-benar dimuat.
  await expect
    .poll(() => opencvRequests.length, { timeout: 60_000 })
    .toBeGreaterThan(0);

  // (b) Tunggu deteksi selesai: sukses atau catatan gagal jujur.
  const successNote = page.getByText('Area nota terdeteksi');
  const failNote = page.getByText('Area nota tidak terdeteksi');
  await expect(successNote.or(failNote)).toBeVisible({ timeout: 120_000 });

  // (c) Bila crop berhasil: hasil lebih kecil dari aslinya + luas wajar.
  if (await successNote.isVisible()) {
    const size = await preview.evaluate((img) => ({
      w: (img as HTMLImageElement).naturalWidth,
      h: (img as HTMLImageElement).naturalHeight,
      srcLen: (img as HTMLImageElement).currentSrc.length,
    }));
    expect(size.w).toBeLessThan(ORIG_W);
    expect(size.h).toBeLessThan(ORIG_H);
    expect(size.srcLen).toBeGreaterThan(10_000); // dataUrl JPEG non-trivial
    const frac = (size.w * size.h) / (FRAME_W * FRAME_H);
    expect(frac).toBeGreaterThan(0.25);
    expect(frac).toBeLessThan(0.98);

    // (d) Undo: "Pakai foto asli" mengembalikan foto asli utuh 2160x3840.
    await page.getByRole('button', { name: 'Pakai foto asli' }).click();
    const restored = await preview.evaluate((img) => ({
      w: (img as HTMLImageElement).naturalWidth,
      h: (img as HTMLImageElement).naturalHeight,
    }));
    expect(restored.w).toBe(ORIG_W);
    expect(restored.h).toBe(ORIG_H);
    await expect(page.getByRole('button', { name: 'Pakai foto asli' })).toHaveCount(0);
  } else {
    // Deteksi gagal pada fixture ini: gagalkan test dengan pesan jelas
    // (bukan diam-diam lolos) — alur fallback-nya sendiri sudah benar
    // (foto asli dipakai), tapi klaim "crop berhasil" tidak boleh palsu.
    const note = (await failNote.textContent()) ?? 'tanpa catatan';
    throw new Error(`Auto-crop gagal pada foto fixture tasik-jaya.jpg: ${note}`);
  }
});
