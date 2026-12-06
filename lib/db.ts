/**
 * lib/db.ts — Dexie (IndexedDB) Nota TJ.
 *
 * KEPUTUSAN ARSITEKTUR: SATU database `notatj`, flag `isDemo` di tiap record.
 * Alasan: satu koneksi, satu migrasi, demo bisa dihapus massal lewat filter
 * `isDemo` tanpa menyentuh produksi; dua DB terpisah justru berisiko salah
 * koneksi saat builder menambah tabel baru. Hapus demo = delete semua record
 * isDemo === true di semua tabel (lihat clearDemoData()).
 *
 * PERINGATAN isDemo: flag ini BOOLEAN. Jangan pernah memakai
 * `.where('isDemo').equals(1)` (tidak cocok — boolean bukan 1) dan jangan
 * `.where('isDemo').equals(true)` (boolean BUKAN key IndexedDB yang valid —
 * Dexie/IndexedDB melempar DataError). Pakai `.filter(r => r.isDemo === true)`
 * yang dievaluasi di memori.
 *
 * Foto nota (ReceiptImage): disimpan TERKOMPRESI — JPEG kualitas ~0.8, sisi
 * terpanjang maks 1600px — supaya IndexedDB tidak membengkak. Batas upload:
 * maks 10 MB, MIME JPG/JPEG/PNG/WEBP saja (ditegakkan di UI scan; lihat README).
 * dataUrl bisa dibuka ukuran penuh (lightbox) dari detail nota.
 */
import Dexie, { type Table } from 'dexie';
import { DEMO_BOSS_PIN, hashPinSalted, randomPinSaltHex } from './pinHash';
import type {
  AuditLog,
  CashTransaction,
  CashTransfer,
  ChangeFund,
  DailyClosing,
  Expense,
  Handover,
  OcrJob,
  PaymentTransaction,
  Receipt,
  ReceiptImage,
  Settings,
  Store,
  SyncQueue,
  User,
} from './types';

export const DB_NAME = 'notatj';
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const ALLOWED_IMAGE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;

export class NotaTJDatabase extends Dexie {
  users!: Table<User, string>;
  stores!: Table<Store, string>;
  receipts!: Table<Receipt, string>;
  receiptImages!: Table<ReceiptImage, string>;
  ocrJobs!: Table<OcrJob, string>;
  cashTransactions!: Table<CashTransaction, string>;
  cashTransfers!: Table<CashTransfer, string>;
  changeFunds!: Table<ChangeFund, string>;
  handovers!: Table<Handover, string>;
  expenses!: Table<Expense, string>;
  paymentTransactions!: Table<PaymentTransaction, string>;
  auditLogs!: Table<AuditLog, string>;
  dailyClosings!: Table<DailyClosing, string>;
  syncQueue!: Table<SyncQueue, string>;
  settings!: Table<Settings, string>;

  constructor() {
    super(DB_NAME);
    this.version(1).stores({
      users: 'id, idempotencyKey, role, isDemo, createdAt',
      stores: 'id, idempotencyKey, isDemo, createdAt',
      receipts: 'id, idempotencyKey, nomor, tanggal, staffId, verificationStatus, isDemo, createdAt',
      receiptImages: 'id, idempotencyKey, receiptId, isDemo, createdAt',
      ocrJobs: 'id, idempotencyKey, receiptId, imageId, status, isDemo, createdAt',
      cashTransactions: 'id, idempotencyKey, type, account, method, relatedReceiptId, isDemo, createdAt',
      cashTransfers: 'id, idempotencyKey, transferGroupId, isDemo, createdAt',
      changeFunds: 'id, idempotencyKey, isDemo, createdAt',
      handovers: 'id, idempotencyKey, isDemo, createdAt',
      expenses: 'id, idempotencyKey, kategori, isDemo, createdAt',
      paymentTransactions: 'id, idempotencyKey, receiptId, method, isDemo, createdAt',
      auditLogs: 'id, idempotencyKey, aksi, entitas, entitasId, isDemo, createdAt',
      dailyClosings: 'id, idempotencyKey, tanggal, isDemo, createdAt',
      syncQueue: 'id, idempotencyKey, status, isDemo, createdAt',
      settings: 'key',
    });
  }
}

export const db = new NotaTJDatabase();

export function newId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}

/** Error khusus duplikat idempotencyKey. */
export class DuplicateIdempotencyKeyError extends Error {
  constructor(key: string) {
    super(`Duplikat idempotencyKey: ${key}`);
    this.name = 'DuplicateIdempotencyKeyError';
  }
}

type TableName =
  | 'users'
  | 'stores'
  | 'receipts'
  | 'receiptImages'
  | 'ocrJobs'
  | 'cashTransactions'
  | 'cashTransfers'
  | 'changeFunds'
  | 'handovers'
  | 'expenses'
  | 'paymentTransactions'
  | 'auditLogs'
  | 'dailyClosings'
  | 'syncQueue';

/**
 * Tambah record dengan idempotencyKey — TOLAK duplikat (lempar
 * DuplicateIdempotencyKeyError). Dipakai semua penulisan agar double-submit
 * / retry tidak menggandakan ledger.
 *
 * ATOMIK: cek-duplikat + insert dibungkus dalam SATU transaksi Dexie, jadi
 * dua pemanggilan bersamaan dengan idempotencyKey sama tidak bisa sama-sama
 * lolos (transaksi IndexedDB pada satu store dieksekusi berurutan; yang
 * kedua melihat record pertama sudah ter-commit lalu melempar).
 *
 * SYNC QUEUE (V5-B2): setiap record baru JUGA mengantrekan satu entri
 * `syncQueue` (status 'pending') DALAM transaksi yang sama — jadi record
 * dan antreannya atomik: bila insert gagal/duplikat, antrean tidak
 * bertambah; bila insert berhasil, antrean pasti ada. Pengecualian:
 * penulisan ke tabel 'syncQueue' sendiri tidak mengantrekan lagi (menghindari
 * rekursi). Penulisan LANGSUNG ke Dexie di luar addRecord (db.*.add,
 * bulkPut/restore, logAudit, db.*.update) TIDAK mengantrekan — hanya jalur
 * addRecord yang dijamin masuk antrean. Belum ada pengirim sinkronisasi:
 * antrean saat ini hanya dicatat + ditampilkan di Pengaturan.
 */
export async function addRecord<T extends { id: string; idempotencyKey: string }>(
  table: TableName,
  record: T,
): Promise<T> {
  const enqueue = table !== 'syncQueue';
  const tables: Table[] = enqueue ? [db.table(table), db.syncQueue] : [db.table(table)];
  return db.transaction('rw', tables, async () => {
    const t = db.table(table) as Table<T, string>;
    const existing = await t.where('idempotencyKey').equals(record.idempotencyKey).first();
    if (existing) throw new DuplicateIdempotencyKeyError(record.idempotencyKey);
    await t.add(record);
    if (enqueue) await enqueueSync(table, record);
    return record;
  });
}

/**
 * Antrekan satu entri syncQueue untuk record yang baru ditulis (dipanggil
 * dari addRecord, DALAM transaksi yang sama). Idempotent: bila entri untuk
 * record ini sudah ada (mis. record dihapus lalu ditulis ulang dengan
 * idempotencyKey yang sama), antrean tidak digandakan.
 */
async function enqueueSync(
  table: TableName,
  record: { id: string; idempotencyKey: string; createdBy?: string; createdAt?: string; isDemo?: boolean },
): Promise<void> {
  const key = `sync_${table}_${record.idempotencyKey}`;
  const existing = await db.syncQueue.where('idempotencyKey').equals(key).first();
  if (existing) return;
  const now = new Date().toISOString();
  await db.syncQueue.add({
    id: newId('sync'),
    idempotencyKey: key,
    payload: JSON.stringify({ table, recordId: record.id, idempotencyKey: record.idempotencyKey }),
    status: 'pending',
    attempts: 0,
    createdBy: record.createdBy ?? 'system',
    createdAt: record.createdAt ?? now,
    isDemo: record.isDemo ?? false,
  });
}

/** Ambil foto asli nota berdasarkan receiptId (untuk lightbox ukuran penuh). */
export async function getReceiptImage(receiptId: string): Promise<ReceiptImage | undefined> {
  return db.receiptImages.where('receiptId').equals(receiptId).first();
}

/**
 * Hapus SEMUA data demo (isDemo === true) di semua tabel — produksi tidak
 * tersentuh. Record dengan isDemo false ATAU isDemo 1 (angka, data korup/
 * legacy) TIDAK dihapus — hanya boolean true persis yang dihapus.
 *
 * JANGAN `.where('isDemo').equals(1)` (boolean tidak pernah == 1 di key
 * IndexedDB) dan JANGAN `.equals(true)` (boolean bukan key IndexedDB yang
 * valid — melempar DataError). `.filter()` dievaluasi di memori.
 *
 * PIN BOS TIDAK BOLEH IKUT TERHAPUS (FIX-PIN, BUG 1 — KRITIS): PIN default
 * 1234 hanya diterima bila demoMode === '1' (lihat verifyBossPin di
 * lib/auth.ts). Bila belum ada PIN tersimpan dan demoMode ikut dihapus,
 * bos langsung kekunci (PIN 1234 ditolak, "Belum ada PIN bos"). Maka
 * SEBELUM flag demo dihapus, PIN yang sedang berlaku diabadikan: bila
 * belum ada bossPinHash DAN demoMode sedang '1' (artinya PIN 1234 sedang
 * berlaku), PIN 1234 disimpan sebagai hash bersalt — jadi tetap berfungsi
 * setelah demo dibersihkan. Bila PIN lain sudah diatur (hash sudah ada),
 * hash/salt itu TIDAK disentuh. Data real TIDAK disentuh.
 * Flag demo yang dihapus: demoMode + demoSeeded.
 */
export async function clearDemoData(): Promise<void> {
  const tables: TableName[] = [
    'users',
    'stores',
    'receipts',
    'receiptImages',
    'ocrJobs',
    'cashTransactions',
    'cashTransfers',
    'changeFunds',
    'handovers',
    'expenses',
    'paymentTransactions',
    'auditLogs',
    'dailyClosings',
    'syncQueue',
  ];
  // Abadikan PIN yang sedang berlaku SEBELUM flag demo dihapus (di luar
  // transaksi hapus — hash/salt ditulis sebagai settings biasa).
  const demoMode = (await db.settings.get('demoMode'))?.value;
  const existingHash = await db.settings.get('bossPinHash');
  if (!existingHash && demoMode === '1') {
    const salt = randomPinSaltHex();
    const hash = await hashPinSalted(DEMO_BOSS_PIN, salt);
    await db.settings.put({ key: 'bossPinSalt', value: salt });
    await db.settings.put({ key: 'bossPinHash', value: hash });
  }
  await db.transaction('rw', [...tables.map((t) => db.table(t)), db.settings], async () => {
    for (const name of tables) {
      await db.table(name).filter((r: { isDemo?: unknown }) => r.isDemo === true).delete();
    }
    await db.settings.delete('demoMode');
    await db.settings.delete('demoSeeded');
  });
}

/** Export seluruh isi DB sebagai JSON (backup). */
export async function backup(): Promise<string> {
  const out: Record<string, unknown[]> = {};
  const tables: TableName[] = [
    'users',
    'stores',
    'receipts',
    'receiptImages',
    'ocrJobs',
    'cashTransactions',
    'cashTransfers',
    'changeFunds',
    'handovers',
    'expenses',
    'paymentTransactions',
    'auditLogs',
    'dailyClosings',
    'syncQueue',
  ];
  for (const name of tables) {
    out[name] = await db.table(name).toArray();
  }
  out.settings = await db.settings.toArray();
  return JSON.stringify({ app: 'nota-tj', version: 1, exportedAt: new Date().toISOString(), data: out });
}

/**
 * Validasi ketat isi file backup SEBELUM ada penulisan apa pun (restore()
 * memanggil ini dulu, jadi file yang tidak lolos tidak menulis satu record
 * pun). Syarat:
 * - JSON valid, berupa objek;
 * - app === 'nota-tj', version ada;
 * - data berupa objek; tiap tabel yang ada harus array;
 * - tiap record harus objek; record tabel biasa harus punya id string;
 * - record settings harus berupa { key: string, value: string }.
 * Nama tabel yang tidak dikenal diabaikan saat penulisan (forward-compat),
 * tapi bentuknya tetap divalidasi.
 */
export function validateBackupJson(json: string): {
  app: 'nota-tj';
  version: unknown;
  data: Record<string, unknown[]>;
} {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error('File backup tidak valid: bukan JSON yang valid');
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new Error('File backup tidak valid: isi harus berupa objek JSON');
  }
  const p = parsed as Record<string, unknown>;
  if (p.app !== 'nota-tj') throw new Error('File backup tidak valid: app bukan "nota-tj"');
  if (p.version === undefined || p.version === null) {
    throw new Error('File backup tidak valid: version tidak ada');
  }
  if (typeof p.data !== 'object' || p.data === null || Array.isArray(p.data)) {
    throw new Error('File backup tidak valid: data harus berupa objek');
  }
  const data = p.data as Record<string, unknown>;
  for (const [name, rows] of Object.entries(data)) {
    if (!Array.isArray(rows)) {
      throw new Error(`File backup tidak valid: tabel "${name}" harus berupa array`);
    }
    for (const row of rows) {
      if (typeof row !== 'object' || row === null || Array.isArray(row)) {
        throw new Error(`File backup tidak valid: record di tabel "${name}" harus berupa objek`);
      }
      const rec = row as Record<string, unknown>;
      if (name === 'settings') {
        if (typeof rec.key !== 'string' || typeof rec.value !== 'string') {
          throw new Error('File backup tidak valid: record settings harus berupa { key: string, value: string }');
        }
      } else if (typeof rec.id !== 'string') {
        throw new Error(`File backup tidak valid: record di tabel "${name}" harus punya id string`);
      }
    }
  }
  return parsed as { app: 'nota-tj'; version: unknown; data: Record<string, unknown[]> };
}

/**
 * Restore dari JSON hasil backup() — MENGGANTI isi tabel yang ada di file
 * (bulkPut per tabel; record yang tidak ada di file tidak dihapus).
 * Isi divalidasi ketat dulu oleh validateBackupJson() — cek app/version/
 * bentuk data — agar file asing/tidak valid tidak bisa menimpa DB, termasuk
 * lewat pemanggilan restore() langsung (bypass cek UI di Pengaturan).
 *
 * KEPUTUSAN: settings.bossPinHash BOLEH ikut ter-restore. File backup adalah
 * milik user sendiri (dibuat dari perangkatnya via Backup), jadi memulihkan
 * PIN dari backup itu sah — sama seperti memulihkan data lainnya. Yang
 * dicegah adalah file TIDAK VALID / file aplikasi lain yang menimpa
 * sembarang key, dan itu ditangani validasi di atas.
 */
export async function restore(json: string): Promise<void> {
  const parsed = validateBackupJson(json);
  const tables: TableName[] = [
    'users',
    'stores',
    'receipts',
    'receiptImages',
    'ocrJobs',
    'cashTransactions',
    'cashTransfers',
    'changeFunds',
    'handovers',
    'expenses',
    'paymentTransactions',
    'auditLogs',
    'dailyClosings',
    'syncQueue',
  ];
  await db.transaction('rw', [...tables.map((t) => db.table(t)), db.settings], async () => {
    for (const name of tables) {
      const rows = (parsed.data[name] ?? []) as { id: string }[];
      if (rows.length > 0) {
        await db.table(name).bulkPut(rows);
      }
    }
    const settings = (parsed.data.settings ?? []) as { key: string; value: string }[];
    if (settings.length > 0) await db.settings.bulkPut(settings);
  });
}

/** Tulis entri audit log (dipakai tiap aksi penting, termasuk verifikasi bos). */
export async function logAudit(
  aksi: string,
  entitas: string,
  createdBy: string,
  opts?: { entitasId?: string; detail?: string; before?: string; after?: string; isDemo?: boolean },
): Promise<void> {
  const now = new Date().toISOString();
  await db.auditLogs.add({
    id: newId('aud'),
    idempotencyKey: `aud_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    aksi,
    entitas,
    entitasId: opts?.entitasId,
    detail: opts?.detail,
    before: opts?.before,
    after: opts?.after,
    createdBy,
    createdAt: now,
    isDemo: opts?.isDemo ?? false,
  });
}
