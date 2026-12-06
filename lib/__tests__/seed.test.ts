// lib/__tests__/seed.test.ts — seed demo harus menulis SEMUA baris skenario
// Rp960.000 (FIX-DEMO: seed lama gagal diam-diam karena SubTransactionError
// syncQueue — flag tertulis, baris 0 — dan dashboard menampilkan banner
// "Data demo aktif" + angka Rp 0).
import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { addRecord, db } from '../db';
import { DEMO_EXPECTED, buildDemoSeed, cleanupBrokenDemoFlags, seedDemo, verifyDemoBalances } from '../seed';

beforeEach(async () => {
  await db.delete();
  await db.open();
});

describe('seedDemo — skenario Rp960.000', () => {
  it('menulis semua baris + flag demo + saldo cocok DEMO_EXPECTED', async () => {
    expect(await seedDemo()).toBe(true);
    expect(await db.users.count()).toBe(2);
    expect(await db.stores.count()).toBe(1);
    expect(await db.receipts.count()).toBe(4); // 3 penjualan + arsip TASIK JAYA
    expect(await db.receiptImages.count()).toBe(1);
    expect(await db.cashTransactions.count()).toBe(7);
    expect(await db.cashTransfers.count()).toBe(1);
    expect(await db.handovers.count()).toBe(1);
    expect(await db.auditLogs.count()).toBe(1);
    expect((await db.settings.get('demoSeeded'))?.value).toBe('1');
    expect((await db.settings.get('demoMode'))?.value).toBe('1');
    const b = verifyDemoBalances();
    expect(b.utama).toBe(DEMO_EXPECTED.utama);
    expect(b.kembalian).toBe(DEMO_EXPECTED.kembalian);
    expect(b.totalToko).toBe(DEMO_EXPECTED.totalToko);
    expect(b.totalKeBos).toBe(DEMO_EXPECTED.totalKeBos);
    expect(b.totalPenjualan).toBe(DEMO_EXPECTED.totalPenjualan);
    // Nota demo TASIK JAYA: foto asli + total ketik manual Rp10.290.000 (bukan OCR).
    const tasik = buildDemoSeed().receipts.find((r) => r.id === 'demo-tasik');
    expect(tasik?.total).toBe(10290000);
    expect(tasik?.imageId).toBe('demo-tasik-img');
  });

  it('idempotent — pemanggilan kedua tidak menggandakan', async () => {
    expect(await seedDemo()).toBe(true);
    expect(await seedDemo()).toBe(false);
    expect(await db.cashTransactions.count()).toBe(7);
    expect(await db.receipts.count()).toBe(4);
  });

  it('memperbaiki instalasi rusak: flag ada tapi 0 baris -> seed ulang', async () => {
    // Simulasikan keadaan instalasi rusak pra-FIX-DEMO: flag tertulis,
    // tidak ada baris. Opt-in menyalakan demo lagi dari nol.
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    await db.settings.put({ key: 'demoMode', value: '1' });
    expect(await seedDemo()).toBe(true);
    expect(await db.cashTransactions.count()).toBe(7);
    expect(await db.receipts.count()).toBe(4);
  });

  it('demo yang sengaja dihapus BISA dinyalakan lagi (opt-in eksplisit)', async () => {
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    // demoMode sengaja TIDAK diset = user sudah Hapus Data Demo.
    // Opt-in dari Pengaturan harus tetap bisa menyalakan demo lagi.
    expect(await seedDemo()).toBe(true);
    expect(await db.cashTransactions.count()).toBe(7);
  });

  it('addRecord di dalam transaksi luar yang menyertakan syncQueue jalan', async () => {
    await db.transaction('rw', [db.users, db.syncQueue], async () => {
      await addRecord('users', {
        id: 'u1',
        idempotencyKey: 'k_u1',
        nama: 'Tes',
        role: 'STAFF',
        aktif: true,
        createdBy: 'test',
        createdAt: '2026-12-06T07:00:00+07:00',
        isDemo: true,
      });
    });
    expect(await db.users.count()).toBe(1);
    expect(await db.syncQueue.count()).toBe(1);
  });
});

describe('cleanupBrokenDemoFlags — instalasi rusak kembali ke mode real', () => {
  it('menghapus kedua flag basi bila flag ada tapi 0 baris demo', async () => {
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    await db.settings.put({ key: 'demoMode', value: '1' });
    expect(await cleanupBrokenDemoFlags()).toBe(true);
    expect(await db.settings.get('demoSeeded')).toBeUndefined();
    expect(await db.settings.get('demoMode')).toBeUndefined();
  });

  it('tidak menyentuh demo yang sah (ada baris demo)', async () => {
    await seedDemo();
    expect(await cleanupBrokenDemoFlags()).toBe(false);
    expect((await db.settings.get('demoMode'))?.value).toBe('1');
    expect(await db.cashTransactions.count()).toBe(7);
  });

  it('tidak menyentuh instalasi yang sengaja menghapus demo', async () => {
    await db.settings.put({ key: 'demoSeeded', value: '1' });
    expect(await cleanupBrokenDemoFlags()).toBe(false);
    expect((await db.settings.get('demoSeeded'))?.value).toBe('1');
  });

  it('tidak menyentuh instalasi real yang bersih (tanpa flag)', async () => {
    expect(await cleanupBrokenDemoFlags()).toBe(false);
  });
});
