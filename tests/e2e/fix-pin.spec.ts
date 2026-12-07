import { expect, test, type Page } from '@playwright/test';

// PIN bos TANPA mode demo (7 Des 2026) — mode demo + PIN default 1234
// dihapus sepenuhnya. Alur BARU (rombak 7 Des 2026):
// - PIN bos pertama kali dibuat LEWAT PinPad ("Buat PIN Bos", ketuk logo
//   3x) — TIDAK ADA lagi form "Atur PIN Bos (Pertama Kali)" di Pengaturan,
//   staff tidak melihat pengaturan PIN apa pun di sana.
// - PinPad dua tampilan: "Buat PIN Bos" (belum ada PIN) dan
//   "Mode Bos — Masukkan PIN" (PIN sudah ada, termasuk lockout 30 detik
//   setelah 5 kali salah).
// - "Ubah PIN Bos" di Pengaturan tetap BOS saja dan tetap butuh PIN lama.
// - TIDAK ADA PIN default: instalasi fresh tidak punya PIN yang bisa
//   ditebak — angka apa pun yang dimasukkan pertama kali MENJADI PIN baru,
//   jadi "1234 ditolak" hanya berlaku SETELAH PIN dibuat.
//
// Yang diuji di sini:
// (a) Fresh: Pengaturan staff TANPA "Atur PIN Bos (Pertama Kali)" →
//     ketuk logo 3x → "Buat PIN Bos" → konfirmasi tidak sama ditolak →
//     buat PIN 5678 → langsung masuk Mode Bos → setelah reload, 1234
//     ditolak, 5678 jalan; status "PIN bos sudah diatur".
// (b) Ubah PIN (bos): PIN lama salah ditolak, PIN lama benar → PIN lama
//     mati, PIN baru jalan.
// (c) Ketuk logo 3x buka dialog PIN dari Dashboard, Pengaturan, dan /bos.
// (d) Lockout: 5 kali PIN salah → terkunci 30 detik.
//
// Semua test jalan di profil fresh (IndexedDB kosong) per test.

/** Ketuk 3x judul "Nota TJ" di dashboard. */
async function tripleTapTitle(page: Page): Promise<void> {
  await page.goto('/');
  const title = page.getByRole('heading', { name: 'Nota TJ' });
  await expect(title).toBeVisible();
  await title.click();
  await title.click();
  await title.click();
}

/** Isi PIN lewat tombol angka PinPad (keypad 0-9). */
async function typePin(page: Page, pin: string): Promise<void> {
  for (const d of pin.split('')) {
    await page.getByRole('button', { name: `Angka ${d}` }).click();
  }
}

/** Buat PIN bos pertama kali lewat PinPad (profil fresh) → masuk Mode Bos. */
async function createFirstPin(page: Page, pin: string): Promise<void> {
  await tripleTapTitle(page);
  await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText('Buat PIN baru')).toBeVisible();
  await typePin(page, pin);
  await page.getByRole('button', { name: 'Lanjut' }).click();
  await expect(page.getByText('Ulangi PIN baru')).toBeVisible();
  await typePin(page, pin);
  await page.getByRole('button', { name: 'Buat PIN & Masuk' }).click();
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
}

/** Masuk Mode Bos via ketuk 3x judul "Nota TJ" (PIN sudah ada); kembalikan true bila masuk. */
async function tryBossPinViaTitle(page: Page, pin: string): Promise<boolean> {
  await tripleTapTitle(page);
  await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible({ timeout: 15_000 });
  await typePin(page, pin);
  await page.getByRole('button', { name: 'Masuk' }).click();
  try {
    await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });
    return true;
  } catch {
    return false;
  }
}

/** Masuk Mode Bos via ketuk 3x judul "Nota TJ" (PIN sudah ada). */
async function enterBossModeViaTitle(page: Page, pin: string): Promise<void> {
  const ok = await tryBossPinViaTitle(page, pin);
  expect(ok).toBe(true);
}

/** Keluar Mode Bos kembali ke tampilan staff. */
async function exitBossMode(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('button', { name: 'Keluar Mode Bos' }).click();
  await expect(page.getByText('Penjualan Saya Hari Ini')).toBeVisible({ timeout: 10_000 });
}

test.describe('pin-bos tanpa demo — HP 390×844', () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test('(a) fresh: staff tanpa atur PIN → buat PIN 5678 di PinPad → tetap jalan setelah reload', async ({ page }) => {
    test.setTimeout(180_000);
    // Pengaturan staff: TIDAK ADA pengaturan PIN apa pun.
    await page.goto('/pengaturan');
    await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);
    await expect(page.getByText('Keamanan — PIN Bos')).toHaveCount(0);
    await expect(page.getByText('Ubah PIN Bos')).toHaveCount(0);

    // Ketuk logo 3x di instalasi fresh → tampilan "Buat PIN Bos",
    // BUKAN "Masukkan PIN".
    await tripleTapTitle(page);
    await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toHaveCount(0);

    // Konfirmasi tidak sama → ditolak, kembali ke tahap awal.
    await typePin(page, '5678');
    await page.getByRole('button', { name: 'Lanjut' }).click();
    await expect(page.getByText('Ulangi PIN baru')).toBeVisible();
    await typePin(page, '5679');
    await page.getByRole('button', { name: 'Buat PIN & Masuk' }).click();
    await expect(page.getByText('PIN yang diulang tidak sama, isi lagi dari awal.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Buat PIN baru')).toBeVisible();

    // Buat PIN 5678 dengan benar → langsung masuk Mode Bos.
    await typePin(page, '5678');
    await page.getByRole('button', { name: 'Lanjut' }).click();
    await expect(page.getByText('Ulangi PIN baru')).toBeVisible();
    await typePin(page, '5678');
    await page.getByRole('button', { name: 'Buat PIN & Masuk' }).click();
    await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 10_000 });

    // PIN tetap berlaku setelah reload penuh; tampilan kini "Masukkan PIN".
    await page.reload();
    await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toHaveCount(0);
    await exitBossMode(page);
    const ok1234 = await tryBossPinViaTitle(page, '1234');
    expect(ok1234).toBe(false);
    await expect(page.getByText('PIN salah, coba lagi.')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Batal' }).click();
    await enterBossModeViaTitle(page, '5678');

    // Status PIN jujur di Pengaturan (sebagai bos): sudah diatur.
    await page.goto('/pengaturan');
    await expect(page.getByText('PIN bos sudah diatur')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Belum ada PIN bos')).toHaveCount(0);
    await expect(page.getByText('Atur PIN Bos (Pertama Kali)')).toHaveCount(0);

    // Keluar Mode Bos, lalu 1234 tetap ditolak.
    await exitBossMode(page);
    const ok1234Again = await tryBossPinViaTitle(page, '1234');
    expect(ok1234Again).toBe(false);
  });

  test('(b) ubah PIN bos: PIN lama salah ditolak, PIN lama mati, PIN baru jalan', async ({ page }) => {
    test.setTimeout(180_000);
    await createFirstPin(page, '5678');

    // Ubah PIN lewat Pengaturan (sebagai bos): PIN lama salah → ditolak.
    await page.goto('/pengaturan');
    await expect(page.getByText('Keamanan — PIN Bos')).toBeVisible({ timeout: 10_000 });
    await page.getByLabel('PIN lama', { exact: true }).fill('0000');
    await page.getByLabel('PIN baru', { exact: true }).fill('2468');
    await page.getByLabel('Ulangi PIN baru', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Ubah PIN Bos' }).click();
    await expect(page.getByText('PIN lama salah, coba lagi.')).toBeVisible({ timeout: 10_000 });

    // PIN lama benar → PIN berubah.
    await page.getByLabel('PIN lama', { exact: true }).fill('5678');
    await page.getByLabel('PIN baru', { exact: true }).fill('2468');
    await page.getByLabel('Ulangi PIN baru', { exact: true }).fill('2468');
    await page.getByRole('button', { name: 'Ubah PIN Bos' }).click();
    await expect(page.getByText('PIN bos berhasil diubah')).toBeVisible({ timeout: 10_000 });

    // Keluar Mode Bos: PIN lama ditolak, PIN baru diterima.
    await exitBossMode(page);
    const okLama = await tryBossPinViaTitle(page, '5678');
    expect(okLama).toBe(false);
    await expect(page.getByText('PIN salah, coba lagi.')).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Batal' }).click();
    await enterBossModeViaTitle(page, '2468');
  });

  test('(d) lockout: 5 kali PIN salah → terkunci 30 detik', async ({ page }) => {
    test.setTimeout(180_000);
    await createFirstPin(page, '5678');
    await exitBossMode(page);

    // Buka PinPad sekali, lalu 5 kali salah tanpa menutup dialog.
    await tripleTapTitle(page);
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toBeVisible({ timeout: 15_000 });
    for (let i = 1; i <= 4; i++) {
      await typePin(page, '0000');
      await page.getByRole('button', { name: 'Masuk' }).click();
      await expect(page.getByText(`PIN salah, coba lagi. Sisa percobaan: ${5 - i} kali.`)).toBeVisible({ timeout: 10_000 });
    }
    await typePin(page, '0000');
    await page.getByRole('button', { name: 'Masuk' }).click();
    await expect(page.getByText('PIN salah 5 kali. Tunggu 30 detik sebelum coba lagi.')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText(/Terkunci — coba lagi dalam \d+ detik\./)).toBeVisible({ timeout: 10_000 });
    await page.getByRole('button', { name: 'Batal' }).click();
  });
});

test.describe('fix-pin — triple-tap logo desktop 1280×800', () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test('(c) ketuk logo 3x buka dialog "Buat PIN Bos" dari Dashboard, Pengaturan, dan /bos', async ({ page }) => {
    test.setTimeout(120_000);
    const logo = page.getByRole('button', { name: /ketuk 3x untuk Mode Bos/ });
    const batal = page.getByRole('button', { name: 'Batal' });

    await page.goto('/');
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 10_000 });
    await expect(page.getByText('Masukkan PIN untuk melanjutkan')).toHaveCount(0);
    await batal.click();

    await page.goto('/pengaturan');
    await expect(page.getByRole('heading', { name: 'Pengaturan' })).toBeVisible();
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 10_000 });
    await batal.click();

    await page.goto('/bos');
    await expect(page.getByText('Hanya bos')).toBeVisible();
    await expect(logo).toBeVisible();
    await logo.click();
    await logo.click();
    await logo.click();
    await expect(page.getByRole('heading', { name: 'Buat PIN Bos' })).toBeVisible({ timeout: 10_000 });
  });
});
