import { expect, test } from '@playwright/test';

// Kirim ke Bos via WA (perintah user 14:10 WIB 6 Des 2026):
// (a) tombol "Kirim ke Bos via WA" muncul di detail nota demo
// (b) klik di headless (navigator.share tidak tersedia) → fallback wa.me:
//     tangkap popup window.open, URL-nya https://wa.me/6281286004159?text=…
//     berisi nomor nota + total ter-encode
// (c) instruksi "lampirkan foto manual" tampil setelah fallback
//
// Aplikasi default mode REAL (tanpa demo): demo dinyalakan dulu lewat
// Pengaturan → "Nyalakan Mode Demo" (BOS saja — localStorage diisi user
// BOS demo sebelum load). Viewport 390×844 (HP).

const BOS_USER = {
  id: 'demo-bos',
  idempotencyKey: 'demo_user_bos',
  nama: 'Bos TJ',
  role: 'BOS',
  aktif: true,
  createdBy: 'demo-bos',
  createdAt: '2026-12-06T07:00:00+07:00',
  isDemo: true,
};

test('kirim WA: tombol ada → fallback wa.me + instruksi lampirkan manual', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });

  // Jadi BOS (demo) agar bisa menyalakan Mode Demo dari Pengaturan.
  await page.addInitScript((user) => {
    localStorage.setItem('nota-tj:user', JSON.stringify(user));
  }, BOS_USER);

  // Nyalakan Mode Demo bila belum aktif. Tunggu dulu seksi demo ter-render
  // (loadAll async) — count() tanpa tunggu bisa 0 padahal tombol belum muncul.
  await page.goto('/pengaturan');
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText(/Mode Demo (TIDAK AKTIF|AKTIF)/)).toBeVisible({ timeout: 15_000 });
  const nyalakanDemo = page.getByRole('button', { name: 'Nyalakan Mode Demo' });
  if (await nyalakanDemo.count()) {
    await nyalakanDemo.click();
    await page.waitForTimeout(2_000); // seed + reload otomatis (800 ms)
  }

  // (a) Tombol WA muncul di detail nota demo tunai (demo-r1).
  await page.goto('/nota/demo-r1');
  await expect(page.getByRole('heading', { name: 'TJ-20261206-0001' })).toBeVisible();
  const waButton = page.getByTestId('wa-share-button');
  await expect(waButton).toBeVisible();
  await expect(waButton).toContainText('Kirim ke Bos via WA');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // (b) Klik → headless tidak punya navigator.share → fallback wa.me.
  // Tangkap URL window.open lewat stub (bukan menunggu navigasi eksternal
  // ke wa.me — sandbox tidak bisa diandalkan untuk memuat situs luar).
  await page.evaluate(() => {
    const w = window as unknown as { __waOpened?: string[] };
    w.__waOpened = [];
    const orig = window.open;
    window.open = function (url?: string | URL, target?: string, features?: string) {
      if (url !== undefined) w.__waOpened!.push(String(url));
      return orig.call(window, url, target, features);
    };
  });
  await waButton.click();
  const opened = await page.evaluate(
    () => (window as unknown as { __waOpened?: string[] }).__waOpened ?? [],
  );
  expect(opened).toHaveLength(1);
  const url = opened[0]!;
  expect(url.startsWith('https://wa.me/6281286004159?text=')).toBe(true);
  const teks = new URL(url).searchParams.get('text') ?? '';
  expect(teks).toContain('TJ-20261206-0001');
  expect(teks).toContain('Rp 175.000');
  expect(teks).toContain('Halo Ibu');
  expect(teks).toContain('Dibayar: Tunai');
  expect(teks).toContain('Diterima: Rp 200.000');
  expect(teks).toContain('Kembalian: Rp 25.000');
  // Jujur soal lampiran di jalur fallback: foto TIDAK diklaim terlampir.
  expect(teks).not.toContain('Foto nota terlampir.');

  // (c) Instruksi lampirkan foto manual tampil setelah fallback.
  await expect(page.getByTestId('wa-status')).toContainText('lampirkan foto bukti manual di WhatsApp');
});

test('kirim WA: nota transfer tanpa bukti → teks jujur "belum terlampir"', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((user) => {
    localStorage.setItem('nota-tj:user', JSON.stringify(user));
  }, BOS_USER);

  await page.goto('/pengaturan');
  await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
  await expect(page.getByText(/Mode Demo (TIDAK AKTIF|AKTIF)/)).toBeVisible({ timeout: 15_000 });
  const nyalakanDemo = page.getByRole('button', { name: 'Nyalakan Mode Demo' });
  if (await nyalakanDemo.count()) {
    await nyalakanDemo.click();
    await page.waitForTimeout(2_000);
  }

  // demo-r3 = transfer Rp 450.000 tanpa foto bukti.
  await page.goto('/nota/demo-r3');
  await expect(page.getByRole('heading', { name: 'TJ-20261206-0003' })).toBeVisible();
  const waButton = page.getByTestId('wa-share-button');
  await expect(waButton).toBeVisible();
  await page.evaluate(() => {
    const w = window as unknown as { __waOpened?: string[] };
    w.__waOpened = [];
    const orig = window.open;
    window.open = function (url?: string | URL, target?: string, features?: string) {
      if (url !== undefined) w.__waOpened!.push(String(url));
      return orig.call(window, url, target, features);
    };
  });
  await waButton.click();
  const opened = await page.evaluate(
    () => (window as unknown as { __waOpened?: string[] }).__waOpened ?? [],
  );
  expect(opened).toHaveLength(1);
  const teks = new URL(opened[0]!).searchParams.get('text') ?? '';
  expect(teks).toContain('TJ-20261206-0003');
  expect(teks).toContain('Total: Rp 450.000');
  expect(teks).toContain('Dibayar: Transfer');
  expect(teks).not.toContain('Bukti transfer terlampir.');
  expect(teks).toContain('Bukti transfer belum terlampir di aplikasi');
  expect(teks).not.toContain('Diterima:');
  expect(teks).not.toContain('Kembalian:');
  await expect(page.getByTestId('wa-status')).toContainText('lampirkan foto bukti manual di WhatsApp');
});
