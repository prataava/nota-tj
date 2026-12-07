import { expect, test, type Page } from '@playwright/test';

// Kirim ke Bos via WA — DATA REAL (mode demo dihapus 7 Des 2026):
// record dibuat langsung ke IndexedDB `notatj` (tanpa seed demo).
// (a) tombol "Kirim ke Bos via WA" muncul di detail nota tunai real
// (b) klik di headless (navigator.share tidak tersedia) → fallback wa.me:
//     tangkap popup window.open, URL-nya https://wa.me/6281286004159?text=…
//     berisi nomor nota + total ter-encode
// (c) instruksi "lampirkan foto manual" tampil setelah fallback
// (d) nota transfer LAMA (data lama) → teks WA tetap versi tunai
//
// Viewport 390×844 (HP). Tiap test jalan di profil fresh (IndexedDB kosong).

const BOS_USER = {
  id: 'bos',
  idempotencyKey: 'user_bos',
  nama: 'Bos TJ',
  role: 'BOS',
  aktif: true,
  createdBy: 'bos',
  createdAt: '2026-12-07T00:00:00+07:00',
  isDemo: false,
};

const STAFF_ID = 'staff-andi';
const NOW_ISO = '2026-12-07T08:15:00+07:00';

/** Tulis record langsung ke IndexedDB `notatj` (DB sudah dibuka aplikasi). */
async function seedDb(page: Page, tables: Record<string, Record<string, unknown>[]>) {
  await page.waitForFunction(async () => {
    const dbs = await indexedDB.databases();
    return dbs.some((d) => d.name === 'notatj');
  }, undefined, { timeout: 15_000 });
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

/** Nota tunai real: total Rp 175.000, diterima Rp 200.000, kembalian Rp 25.000. */
function notaTunai() {
  return {
    id: 'r-wa-tunai',
    idempotencyKey: 'k_r_wa_tunai',
    nomor: 'TJ-20261207-0001',
    tanggal: NOW_ISO,
    items: [
      { id: 'i1', nama: 'Kursi Lipat', qty: 2, hargaSatuan: 75000, jumlah: 150000 },
      { id: 'i2', nama: 'Biaya angkut', qty: 1, hargaSatuan: 25000, jumlah: 25000 },
    ],
    ongkir: 0,
    total: 175000,
    metode: 'tunai',
    diterima: 200000,
    kembalian: 25000,
    status: 'lunas',
    sumber: 'manual',
    staffId: STAFF_ID,
    staffNama: 'Andi Rahman',
    verificationStatus: 'belum_diverifikasi',
    createdBy: STAFF_ID,
    createdAt: NOW_ISO,
    isDemo: false,
  };
}

/** Nota transfer LAMA (data lama, sebelum entri tunai saja): total Rp 450.000. */
function notaTransferLama() {
  return {
    id: 'r-wa-transfer',
    idempotencyKey: 'k_r_wa_transfer',
    nomor: 'TJ-20261207-0003',
    tanggal: '2026-12-07T13:20:00+07:00',
    items: [{ id: 'i1', nama: 'Lemari plastik', qty: 1, hargaSatuan: 450000, jumlah: 450000 }],
    ongkir: 0,
    total: 450000,
    metode: 'transfer',
    status: 'lunas',
    sumber: 'manual',
    staffId: STAFF_ID,
    staffNama: 'Andi Rahman',
    verificationStatus: 'belum_diverifikasi',
    createdBy: STAFF_ID,
    createdAt: '2026-12-07T13:20:00+07:00',
    isDemo: false,
  };
}

/** Tangkap URL window.open (stub, bukan navigasi eksternal ke wa.me). */
async function tangkapWindowOpen(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __waOpened?: string[] };
    w.__waOpened = [];
    const orig = window.open;
    window.open = function (url?: string | URL, target?: string, features?: string) {
      if (url !== undefined) w.__waOpened!.push(String(url));
      return orig.call(window, url, target, features);
    };
  });
}

async function teksWaTerkirim(page: Page): Promise<string> {
  const opened = await page.evaluate(
    () => (window as unknown as { __waOpened?: string[] }).__waOpened ?? [],
  );
  expect(opened).toHaveLength(1);
  const url = opened[0]!;
  expect(url.startsWith('https://wa.me/6281286004159?text=')).toBe(true);
  return new URL(url).searchParams.get('text') ?? '';
}

test('kirim WA: nota tunai real → fallback wa.me + instruksi lampirkan manual', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });

  // Jadi BOS agar bisa membuka nota milik staff.
  await page.addInitScript((user) => {
    localStorage.setItem('nota-tj:user', JSON.stringify(user));
  }, BOS_USER);

  // Buka aplikasi dulu (IndexedDB `notatj` dibuat + dashboard termuat),
  // lalu seed nota tunai real.
  await page.goto('/');
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 15_000 });
  await seedDb(page, { receipts: [notaTunai()] });

  // (a) Tombol WA muncul di detail nota tunai real.
  await page.goto('/nota/r-wa-tunai');
  await expect(page.getByRole('heading', { name: 'TJ-20261207-0001' })).toBeVisible();
  const waButton = page.getByTestId('wa-share-button');
  await expect(waButton).toBeVisible();
  await expect(waButton).toContainText('Kirim ke Bos via WA');
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);

  // (b) Klik → headless tidak punya navigator.share → fallback wa.me.
  await tangkapWindowOpen(page);
  await waButton.click();
  const teks = await teksWaTerkirim(page);
  expect(teks).toContain('TJ-20261207-0001');
  expect(teks).toContain('Rp 175.000');
  expect(teks).toContain('Halo Ibu');
  expect(teks).toContain('Dibayar: Tunai');
  expect(teks).toContain('Diterima: Rp 200.000');
  expect(teks).toContain('Kembalian: Rp 25.000');
  // Jujur soal lampiran di jalur fallback: foto TIDAK diklaim terlampir.
  expect(teks).not.toContain('Foto nota terlampir.');

  // (c) Instruksi lampirkan foto manual tampil setelah fallback.
  await expect(page.getByTestId('wa-status')).toContainText('lampirkan foto manual di WhatsApp');
});

test('kirim WA: nota transfer LAMA → teks tetap versi tunai (tanpa kata transfer/bukti)', async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript((user) => {
    localStorage.setItem('nota-tj:user', JSON.stringify(user));
  }, BOS_USER);

  await page.goto('/');
  await expect(page.getByText('Total Uang di Toko')).toBeVisible({ timeout: 15_000 });
  await seedDb(page, { receipts: [notaTransferLama()] });

  // Nota transfer lama (data lama) tetap bisa dibuka; teks WA-nya tunai.
  await page.goto('/nota/r-wa-transfer');
  await expect(page.getByRole('heading', { name: 'TJ-20261207-0003' })).toBeVisible();
  const waButton = page.getByTestId('wa-share-button');
  await expect(waButton).toBeVisible();
  await tangkapWindowOpen(page);
  await waButton.click();
  const teks = await teksWaTerkirim(page);
  expect(teks).toContain('TJ-20261207-0003');
  expect(teks).toContain('Total: Rp 450.000');
  expect(teks).toContain('Dibayar: Tunai');
  expect(teks).not.toContain('Transfer');
  expect(teks).not.toContain('QRIS');
  expect(teks).not.toContain('Bukti transfer');
  expect(teks).not.toContain('Bukti pembayaran QRIS');
  expect(teks).not.toContain('Diterima:');
  expect(teks).not.toContain('Kembalian:');
  await expect(page.getByTestId('wa-status')).toContainText('lampirkan foto manual di WhatsApp');
});
