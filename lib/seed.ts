/**
 * lib/seed.ts — data DEMO (berlabel DEMO, isDemo=true).
 *
 * Skenario angka HARUS cocok persis (diuji di lib/__tests__/seed.test.ts):
 *   Saldo awal            1.000.000 (kas utama)
 *   Penjualan tunai         175.000 (Kursi Lipat 2x75.000 + ongkir 25.000, diterima 200.000, kembalian 25.000)
 *   Penjualan tunai         320.000 (Meja kecil 2x160.000, diterima 500.000, kembalian 180.000)
 *   Penjualan transfer      450.000 (Lemari plastik 1x450.000)
 *   Operasional             -35.000 (Belanja perlengkapan toko)
 *   Pindah dana kembalian   100.000 (utama -> kembalian)
 *   Penyerahan ke bos       500.000
 * AKHIR: kas utama 860.000, dana kembalian 100.000, TOTAL TOKO 960.000,
 * ke bos 500.000, total penjualan 945.000, tunai 495.000, transfer 450.000,
 * kembalian pelanggan 205.000.
 *
 * Nota TASIK JAYA (foto asli di public/demo/tasik-jaya.jpg) adalah ARSIP SCAN
 * CONTOH — TIDAK masuk ledger skenario di atas (tidak ada transaksi kas
 * untuknya). Angka-angkanya (40×111.000 dst, total Rp10.290.000) adalah HASIL
 * KETIK MANUAL dari foto, BUKAN hasil OCR — alur scan baru tidak memakai OCR.
 * Baris 1 ("Cangkir SET", varian warna belum pasti) ber-flag
 * lowConfidence + catatan, JANGAN ditebak sebagai fakta.
 */
import { addRecord, db, newId } from './db';
import { computeBalances } from './ledger';
import { buildItem } from './validate';
import type {
  AuditLog,
  CashTransaction,
  CashTransfer,
  Handover,
  Receipt,
  ReceiptImage,
  Store,
  User,
} from './types';

export const DEMO_DATE = '2026-12-06';
const iso = (time: string) => `${DEMO_DATE}T${time}:00+07:00`;

export const DEMO_EXPECTED = {
  utama: 860000,
  kembalian: 100000,
  kecil: 0,
  totalToko: 960000,
  totalTunai: 495000,
  totalTransfer: 450000,
  totalQris: 0,
  totalPengeluaran: 35000,
  totalKeBos: 500000,
  totalKembalianPelanggan: 205000,
  totalPenjualan: 945000,
  jumlahTransaksi: 3,
};

const DEMO = true;
const CREATED_BY = 'demo-bos';
const CREATED_BY_STAFF = 'demo-andi';

function base(id: string, key: string, createdAt: string, createdBy: string = CREATED_BY) {
  return { id, idempotencyKey: key, createdBy, createdAt, isDemo: DEMO };
}

/** Data demo murni (tanpa IO) — dipakai test & seedDemo(). */
export function buildDemoSeed() {
  const users: User[] = [
    {
      ...base('demo-bos', 'demo_user_bos', iso('07:00')),
      nama: 'Bos TJ',
      role: 'BOS',
      aktif: true,
    },
    {
      ...base('demo-andi', 'demo_user_andi', iso('07:00')),
      nama: 'Andi Rahman',
      role: 'STAFF',
      aktif: true,
    },
  ];

  const store: Store = {
    ...base('demo-store', 'demo_store_tj', iso('07:00')),
    nama: 'TASIK JAYA',
    alamat: 'Psr. Mampang Prpt Jl. Mampang Prapatan Raya No. 58, Jaksel 12790',
    telepon: '0821 2976 2986',
  };

  const receipts: Receipt[] = [
    {
      ...base('demo-r1', 'demo_receipt_0001', iso('08:15')),
      nomor: 'TJ-20261206-0001',
      tanggal: iso('08:15'),
      pelanggan: 'Budi',
      items: [
        buildItem('demo-r1-i1', 'Kursi Lipat', 2, 75000),
        buildItem('demo-r1-i2', 'Biaya angkut', 1, 25000),
      ],
      ongkir: 0,
      total: 175000,
      metode: 'tunai',
      diterima: 200000,
      kembalian: 25000,
      status: 'lunas',
      sumber: 'manual',
      staffId: 'demo-andi',
      staffNama: 'Andi Rahman',
      verificationStatus: 'belum_diverifikasi',
    },
    {
      ...base('demo-r2', 'demo_receipt_0002', iso('10:40')),
      nomor: 'TJ-20261206-0002',
      tanggal: iso('10:40'),
      pelanggan: 'Sari',
      items: [buildItem('demo-r2-i1', 'Meja kecil', 2, 160000)],
      ongkir: 0,
      total: 320000,
      metode: 'tunai',
      diterima: 500000,
      kembalian: 180000,
      status: 'lunas',
      sumber: 'manual',
      staffId: 'demo-andi',
      staffNama: 'Andi Rahman',
      verificationStatus: 'belum_diverifikasi',
    },
    {
      ...base('demo-r3', 'demo_receipt_0003', iso('13:20')),
      nomor: 'TJ-20261206-0003',
      tanggal: iso('13:20'),
      pelanggan: 'Joko',
      items: [buildItem('demo-r3-i1', 'Lemari plastik', 1, 450000)],
      ongkir: 0,
      total: 450000,
      metode: 'transfer',
      status: 'lunas',
      sumber: 'manual',
      staffId: 'demo-andi',
      staffNama: 'Andi Rahman',
      verificationStatus: 'belum_diverifikasi',
    },
    // --- Nota TASIK JAYA: arsip scan contoh, TIDAK masuk ledger ---
    {
      ...base('demo-tasik', 'demo_receipt_tasik', '2026-12-03T10:00:00+07:00'),
      nomor: 'TJ-20261203-0001',
      tanggal: '2026-12-03T10:00:00+07:00',
      items: [
        buildItem('demo-tasik-i1', 'Cangkir SET', 40, 111000, {
          lowConfidence: true,
          catatan: 'varian warna belum pasti — perlu dikoreksi',
        }),
        buildItem('demo-tasik-i2', 'Cangkir SET', 50, 78000),
        buildItem('demo-tasik-i3', 'Cangkir SET', 25, 78000),
      ],
      ongkir: 0,
      total: 10290000,
      metode: 'tunai',
      status: 'lunas',
      sumber: 'scan',
      staffId: 'demo-andi',
      staffNama: 'Andi Rahman',
      imageId: 'demo-tasik-img',
      verificationStatus: 'belum_diverifikasi',
    },
  ];

  const receiptImages: ReceiptImage[] = [
    {
      ...base('demo-tasik-img', 'demo_image_tasik', '2026-12-03T10:00:00+07:00'),
      receiptId: 'demo-tasik',
      // Demo: memakai path publik (bukan base64). Scan produksi menyimpan
      // dataUrl base64 terkompresi di sini.
      dataUrl: '/demo/tasik-jaya.jpg',
      mime: 'image/jpeg',
      sizeBytes: 1500837,
      width: 2160,
      height: 3840,
    },
  ];

  const cashTransactions: CashTransaction[] = [
    {
      ...base('demo-tx-open', 'demo_tx_opening', iso('07:00')),
      type: 'opening',
      account: 'utama',
      amount: 1000000,
      catatan: 'Saldo awal toko',
    },
    {
      // Penjualan dibuat staff Andi (nota staffId demo-andi) — transaksi
      // kasnya ikut ber-createdBy demo-andi agar muncul di /aktivitas
      // milik-sendiri staff. Nominal/tanggal TIDAK berubah.
      ...base('demo-tx-s1', 'demo_tx_sale_0001', iso('08:15'), CREATED_BY_STAFF),
      type: 'sale',
      account: 'utama',
      amount: 175000,
      saleTotal: 175000,
      received: 200000,
      changeGiven: 25000,
      method: 'tunai',
      relatedReceiptId: 'demo-r1',
      relatedReceiptNumber: 'TJ-20261206-0001',
    },
    {
      ...base('demo-tx-s2', 'demo_tx_sale_0002', iso('10:40'), CREATED_BY_STAFF),
      type: 'sale',
      account: 'utama',
      amount: 320000,
      saleTotal: 320000,
      received: 500000,
      changeGiven: 180000,
      method: 'tunai',
      relatedReceiptId: 'demo-r2',
      relatedReceiptNumber: 'TJ-20261206-0002',
    },
    {
      ...base('demo-tx-s3', 'demo_tx_sale_0003', iso('13:20'), CREATED_BY_STAFF),
      type: 'sale',
      account: null,
      amount: 0,
      saleTotal: 450000,
      received: 450000,
      changeGiven: 0,
      method: 'transfer',
      relatedReceiptId: 'demo-r3',
      relatedReceiptNumber: 'TJ-20261206-0003',
    },
    {
      ...base('demo-tx-exp', 'demo_tx_expense_1', iso('14:05')),
      type: 'expense',
      account: 'utama',
      amount: -35000,
      kategori: 'Belanja perlengkapan toko',
    },
    {
      ...base('demo-tx-trf', 'demo_tx_transfer_1', iso('15:00')),
      type: 'transfer_internal',
      account: null,
      amount: 100000,
      fromAccount: 'utama',
      toAccount: 'kembalian',
      transferGroupId: 'demo-trf-1',
      catatan: 'Pindah dana kembalian',
    },
    {
      ...base('demo-tx-ho', 'demo_tx_handover_1', iso('17:30')),
      type: 'handover',
      account: 'utama',
      amount: -500000,
      penerima: 'Bos TJ',
      catatan: 'Penyerahan uang ke bos',
    },
  ];

  const cashTransfers: CashTransfer[] = [
    {
      ...base('demo-trf-1', 'demo_cash_transfer_1', iso('15:00')),
      fromAccount: 'utama',
      toAccount: 'kembalian',
      amount: 100000,
      transferGroupId: 'demo-trf-1',
      catatan: 'Pindah dana kembalian',
    },
  ];

  const handovers: Handover[] = [
    {
      ...base('demo-ho-1', 'demo_handover_1', iso('17:30')),
      amount: 500000,
      fromAccount: 'utama',
      penerima: 'Bos TJ',
      cashTransactionId: 'demo-tx-ho',
      catatan: 'Penyerahan uang ke bos',
    },
  ];

  const auditLogs: AuditLog[] = [
    {
      ...base('demo-aud-1', 'demo_audit_1', iso('07:00')),
      aksi: 'demo.seed',
      entitas: 'store',
      entitasId: 'demo-store',
      detail: 'Data demo dimuat (skenario Rp960.000)',
    },
  ];

  return { users, store, receipts, receiptImages, cashTransactions, cashTransfers, handovers, auditLogs };
}

/** Verifikasi angka skenario demo lewat ledger murni (dipakai test). */
export function verifyDemoBalances() {
  const { cashTransactions } = buildDemoSeed();
  return computeBalances(cashTransactions);
}

/**
 * Masukkan data demo ke IndexedDB — HANYA bila user sengaja menyalakan
 * Mode Demo dari Pengaturan (OPT-IN, perintah user 14:11 WIB 6 Des 2026:
 * "dan bukan demo" — aplikasi default REAL dan kosong; kunjungan pertama
 * TIDAK BOLEH otomatis men-seed demo).
 *
 * Idempotent: bila baris demo sudah ada, kembalikan false (jangan
 * gandakan). Bila belum ada baris demo — termasuk instalasi yang dulu
 * sengaja menghapus demo — seed lagi dari nol (flag basi dibersihkan dulu).
 *
 * Menandai mode demo: settings demoMode = '1', yang mengaktifkan PIN
 * default demo (lihat verifyBossPin di lib/auth.ts). Tanpa penanda ini PIN
 * default DITOLAK — jadi demoMode HANYA ada bila demo benar-benar di-seed.
 */
export async function seedDemo(): Promise<boolean> {
  const txDemo = await db.cashTransactions.filter((t) => t.isDemo === true).count();
  const rcDemo = await db.receipts.filter((r) => r.isDemo === true).count();
  if (txDemo > 0 || rcDemo > 0) return false; // demo sudah aktif
  // Bersihkan flag basi (instalasi rusak pra-FIX-DEMO / demo lama yang
  // dihapus) agar seed bersih.
  await db.settings.delete('demoSeeded').catch(() => undefined);
  await db.settings.delete('demoMode').catch(() => undefined);
  const d = buildDemoSeed();
  await db.transaction(
    'rw',
    // WAJIB sertakan syncQueue: addRecord() membuka sub-transaksi atas
    // [tabel, syncQueue] untuk mengantrekan sync — Dexie menolak
    // sub-transaksi yang menyentuh tabel di luar transaksi induk
    // (SubTransactionError) dan seed lama menelan error itu diam-diam.
    [db.users, db.stores, db.receipts, db.receiptImages, db.cashTransactions, db.cashTransfers, db.handovers, db.auditLogs, db.settings, db.syncQueue],
    async () => {
      for (const u of d.users) await addRecord('users', u).catch(() => undefined);
      await addRecord('stores', d.store).catch(() => undefined);
      for (const r of d.receipts) await addRecord('receipts', r).catch(() => undefined);
      for (const im of d.receiptImages) await addRecord('receiptImages', im).catch(() => undefined);
      for (const tx of d.cashTransactions) await addRecord('cashTransactions', tx).catch(() => undefined);
      for (const t of d.cashTransfers) await addRecord('cashTransfers', t).catch(() => undefined);
      for (const h of d.handovers) await addRecord('handovers', h).catch(() => undefined);
      for (const a of d.auditLogs) await addRecord('auditLogs', a).catch(() => undefined);
      await db.settings.put({ key: 'demoSeeded', value: '1' });
      await db.settings.put({ key: 'demoMode', value: '1' });
    },
  );
  return true;
}

/**
 * Bersihkan flag demo basi dari instalasi rusak pra-FIX-DEMO: kedua flag
 * demoSeeded/demoMode '1' TAPI 0 baris demo (seed lama gagal diam-diam
 * karena SubTransactionError syncQueue). Dipanggil AppShell saat mount
 * (murah, tanpa gate) agar instalasi lama kembali ke mode real yang
 * bersih. Instalasi demo yang sah (ada baris demo) dan instalasi yang
 * sengaja menghapus demo (demoMode sudah tidak ada) TIDAK disentuh.
 */
export async function cleanupBrokenDemoFlags(): Promise<boolean> {
  const seeded = (await db.settings.get('demoSeeded'))?.value;
  const mode = (await db.settings.get('demoMode'))?.value;
  if (seeded !== '1' || mode !== '1') return false;
  const txDemo = await db.cashTransactions.filter((t) => t.isDemo === true).count();
  const rcDemo = await db.receipts.filter((r) => r.isDemo === true).count();
  if (txDemo > 0 || rcDemo > 0) return false;
  await db.settings.delete('demoSeeded');
  await db.settings.delete('demoMode');
  return true;
}

export { newId };
