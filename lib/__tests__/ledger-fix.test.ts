import { describe, expect, it } from 'vitest';
import {
  applyHandover,
  applyHandoverCancel,
  applySale,
  applySaleEdit,
  computeAccountBalances,
  computeBalances,
  type Balances,
} from '../ledger';
import { SCENARIO_EXPECTED, buildScenarioTxs, verifyScenarioBalances } from './fixtures';
import type { CashAccount, CashTransaction, Handover } from '../types';

function tx(partial: Partial<CashTransaction> & { type: CashTransaction['type'] }): CashTransaction {
  return {
    id: `t_${Math.random()}`,
    idempotencyKey: `k_${Math.random()}`,
    createdBy: 'test',
    createdAt: new Date().toISOString(),
    isDemo: false,
    account: null,
    amount: 0,
    ...partial,
  } as CashTransaction;
}

/** Saldo awal sederhana: kas utama berisi Rp1.000.000, sisanya 0. */
function baseTxs(): CashTransaction[] {
  return [
    tx({ type: 'opening', account: 'utama', amount: 1000000 }),
    tx({ type: 'sale', account: 'utama', amount: 200000, saleTotal: 200000, method: 'tunai' }),
  ];
}

function assertInvariant(b: Balances): void {
  expect(b.totalToko).toBe(b.utama + b.kembalian + b.kecil);
}

describe('applySaleEdit — tunai', () => {
  it('delta positif → 1 cash_in sebesar delta ke akun utama', () => {
    const adj = applySaleEdit({ oldTotal: 200000, newTotal: 250000, metode: 'tunai' });
    expect(adj).toHaveLength(1);
    expect(adj[0]?.type).toBe('cash_in');
    expect(adj[0]?.account).toBe('utama');
    expect(adj[0]?.amount).toBe(50000);
    // Diterapkan ke ledger: kas bertambah, invarian terjaga.
    const b = computeBalances([...baseTxs(), ...adj.map((a) => tx(a))]);
    expect(b.utama).toBe(1250000);
    assertInvariant(b);
  });

  it('delta negatif → 1 cash_out sebesar delta (negatif) dari akun utama', () => {
    const current = computeAccountBalances(baseTxs());
    const adj = applySaleEdit({ oldTotal: 200000, newTotal: 150000, metode: 'tunai', current });
    expect(adj).toHaveLength(1);
    expect(adj[0]?.type).toBe('cash_out');
    expect(adj[0]?.account).toBe('utama');
    expect(adj[0]?.amount).toBe(-50000);
    const b = computeBalances([...baseTxs(), ...adj.map((a) => tx(a))]);
    expect(b.utama).toBe(1150000);
    assertInvariant(b);
  });

  it('delta negatif melebihi saldo → throw', () => {
    const current: Record<CashAccount, number> = { utama: 30000, kembalian: 0, kecil: 0 };
    expect(() =>
      applySaleEdit({ oldTotal: 200000, newTotal: 100000, metode: 'tunai', current }),
    ).toThrow(/tidak cukup/);
  });

  it('delta nol → array kosong (tidak ada penyesuaian)', () => {
    expect(applySaleEdit({ oldTotal: 200000, newTotal: 200000, metode: 'tunai' })).toEqual([]);
  });

  it('akun bisa dipilih selain utama', () => {
    const adj = applySaleEdit({ oldTotal: 100000, newTotal: 120000, metode: 'tunai', akun: 'kecil' });
    expect(adj[0]?.account).toBe('kecil');
    expect(adj[0]?.amount).toBe(20000);
  });
});

describe('applySaleEdit — transfer/qris', () => {
  it('delta ≠ 0 → tetap 1 transaksi jejak amount 0, account null', () => {
    const adj = applySaleEdit({ oldTotal: 450000, newTotal: 500000, metode: 'transfer' });
    expect(adj).toHaveLength(1);
    expect(adj[0]?.type).toBe('cash_in');
    expect(adj[0]?.account).toBeNull();
    expect(adj[0]?.amount).toBe(0);
    expect(adj[0]?.method).toBe('transfer');
    expect(adj[0]?.catatan).toContain('kas fisik tidak berubah');
    // Kas fisik benar-benar tidak bergerak.
    const b = computeBalances([...baseTxs(), ...adj.map((a) => tx(a))]);
    expect(b.utama).toBe(1200000);
    assertInvariant(b);
  });

  it('qris berperilaku sama seperti transfer', () => {
    const adj = applySaleEdit({ oldTotal: 100000, newTotal: 80000, metode: 'qris' });
    expect(adj).toHaveLength(1);
    expect(adj[0]?.amount).toBe(0);
    expect(adj[0]?.account).toBeNull();
  });

  it('delta nol → array kosong', () => {
    expect(applySaleEdit({ oldTotal: 450000, newTotal: 450000, metode: 'transfer' })).toEqual([]);
    expect(applySaleEdit({ oldTotal: 450000, newTotal: 450000, metode: 'qris' })).toEqual([]);
  });
});

describe('applySaleEdit — metode berubah', () => {
  it('tunai → transfer: kas dibalikkan penuh + jejak amount 0', () => {
    const current = computeAccountBalances(baseTxs());
    const adj = applySaleEdit({
      oldTotal: 200000,
      newTotal: 220000,
      metode: 'transfer',
      oldMetode: 'tunai',
      current,
    });
    expect(adj).toHaveLength(2);
    expect(adj[0]?.type).toBe('cash_out');
    expect(adj[0]?.amount).toBe(-200000);
    expect(adj[1]?.type).toBe('cash_in');
    expect(adj[1]?.amount).toBe(0);
    const b = computeBalances([...baseTxs(), ...adj.map((a) => tx(a))]);
    expect(b.utama).toBe(1000000); // kas kembali ke saldo awal
    assertInvariant(b);
  });

  it('transfer → tunai: kas bertambah sebesar total baru', () => {
    const adj = applySaleEdit({
      oldTotal: 450000,
      newTotal: 450000,
      metode: 'tunai',
      oldMetode: 'transfer',
    });
    expect(adj).toHaveLength(1);
    expect(adj[0]?.type).toBe('cash_in');
    expect(adj[0]?.amount).toBe(450000);
  });

  it('tunai → transfer dengan saldo tak cukup untuk pembalikan → throw', () => {
    const current: Record<CashAccount, number> = { utama: 50000, kembalian: 0, kecil: 0 };
    expect(() =>
      applySaleEdit({ oldTotal: 200000, newTotal: 200000, metode: 'transfer', oldMetode: 'tunai', current }),
    ).toThrow(/tidak cukup/);
  });
});

describe('applyHandoverCancel + computeBalances', () => {
  it('handover_cancel: amount positif, akun = kas asal', () => {
    const cancel = applyHandoverCancel({
      amount: 500000,
      fromAccount: 'utama',
      penerima: 'Bos TJ',
    });
    expect(cancel.type).toBe('handover_cancel');
    expect(cancel.account).toBe('utama');
    expect(cancel.amount).toBe(500000);
  });

  it('pembatalan penuh: totalKeBos kembali 0 dan kas kembali utuh', () => {
    const current = computeAccountBalances(baseTxs());
    const ho = applyHandover(current, { amount: 500000, penerima: 'Bos TJ' });
    const cancel = applyHandoverCancel({ amount: 500000, fromAccount: 'utama', penerima: 'Bos TJ' });
    const all = [...baseTxs(), tx(ho), tx(cancel)];
    const b = computeBalances(all);
    expect(b.totalKeBos).toBe(0);
    expect(b.utama).toBe(1200000);
    assertInvariant(b);
  });

  it('pembatalan sebagian: totalKeBos = handover − cancel', () => {
    const current = computeAccountBalances(baseTxs());
    const ho1 = applyHandover(current, { amount: 500000, penerima: 'Bos TJ' });
    const ho2 = applyHandover(
      { utama: 700000, kembalian: 0, kecil: 0 },
      { amount: 200000, penerima: 'Bos TJ' },
    );
    const cancel = applyHandoverCancel({ amount: 200000, fromAccount: 'utama', penerima: 'Bos TJ' });
    const b = computeBalances([...baseTxs(), tx(ho1), tx(ho2), tx(cancel)]);
    expect(b.totalKeBos).toBe(500000);
    assertInvariant(b);
  });

  it('totalKeBos SAMA dengan Σ handovers aktif (tanpa yang dibatalkan)', () => {
    // Simulasi tabel handovers: 2 aktif (500rb + 200rb), 1 dibatalkan (300rb).
    const handovers: Handover[] = [
      { id: 'ho1', idempotencyKey: 'k1', createdBy: 'u', createdAt: '', isDemo: false, amount: 500000, fromAccount: 'utama', penerima: 'Bos TJ', status: 'aktif' },
      { id: 'ho2', idempotencyKey: 'k2', createdBy: 'u', createdAt: '', isDemo: false, amount: 200000, fromAccount: 'utama', penerima: 'Bos TJ', status: 'aktif' },
      { id: 'ho3', idempotencyKey: 'k3', createdBy: 'u', createdAt: '', isDemo: false, amount: 300000, fromAccount: 'utama', penerima: 'Bos TJ', status: 'dibatalkan' },
    ];
    const sumAktif = handovers
      .filter((h) => h.status !== 'dibatalkan')
      .reduce((s, h) => s + h.amount, 0);
    const txs = [
      ...baseTxs(),
      tx({ type: 'handover', account: 'utama', amount: -500000 }),
      tx({ type: 'handover', account: 'utama', amount: -200000 }),
      tx({ type: 'handover', account: 'utama', amount: -300000 }),
      tx({ type: 'handover_cancel', account: 'utama', amount: 300000 }),
    ];
    const b = computeBalances(txs);
    expect(b.totalKeBos).toBe(sumAktif);
    expect(b.totalKeBos).toBe(700000);
    assertInvariant(b);
  });

  it('applyHandoverCancel menolak amount 0 / negatif', () => {
    expect(() => applyHandoverCancel({ amount: 0, fromAccount: 'utama', penerima: 'Bos TJ' })).toThrow();
    expect(() => applyHandoverCancel({ amount: -100, fromAccount: 'utama', penerima: 'Bos TJ' })).toThrow();
  });
});

describe('invarian totalToko setelah edit + batal', () => {
  it('rangkaian edit tunai naik/turun + handover + batal tetap memenuhi invarian', () => {
    const txs = [...baseTxs()];
    const current = computeAccountBalances(txs);
    // Edit nota tunai naik 50rb
    const adjUp = applySaleEdit({ oldTotal: 200000, newTotal: 250000, metode: 'tunai', current });
    txs.push(...adjUp.map((a) => tx(a)));
    // Handover 400rb lalu dibatalkan
    const cur2 = computeAccountBalances(txs);
    txs.push(tx(applyHandover(cur2, { amount: 400000, penerima: 'Bos TJ' })));
    txs.push(tx(applyHandoverCancel({ amount: 400000, fromAccount: 'utama', penerima: 'Bos TJ' })));
    // Edit nota tunai turun 30rb
    const cur3 = computeAccountBalances(txs);
    const adjDown = applySaleEdit({ oldTotal: 250000, newTotal: 220000, metode: 'tunai', current: cur3 });
    txs.push(...adjDown.map((a) => tx(a)));
    const b = computeBalances(txs);
    expect(b.utama).toBe(1220000);
    expect(b.totalKeBos).toBe(0);
    assertInvariant(b);
  });
});

describe('skenario toko tetap 960.000 / 860.000 / 100.000 / 500.000', () => {
  it('angka skenario tidak berubah setelah perbaikan ledger', () => {
    const b = verifyScenarioBalances();
    expect(b.totalToko).toBe(960000);
    expect(b.utama).toBe(860000);
    expect(b.kembalian).toBe(100000);
    expect(b.kecil).toBe(SCENARIO_EXPECTED.kecil);
    expect(b.totalKeBos).toBe(500000);
    expect(b).toEqual(expect.objectContaining(SCENARIO_EXPECTED));
    assertInvariant(b);
  });

  it('skenario + 1 handover_cancel fiktif mengurangi totalKeBos tapi invarian tetap', () => {
    const cashTransactions = buildScenarioTxs();
    const cancel = tx({
      type: 'handover_cancel',
      account: 'utama',
      amount: 500000,
      penerima: 'Bos TJ',
      catatan: 'Pembatalan penyerahan (uji)',
    });
    const b = computeBalances([...cashTransactions, cancel]);
    expect(b.totalKeBos).toBe(0);
    expect(b.utama).toBe(1360000);
    expect(b.totalToko).toBe(1460000);
    assertInvariant(b);
  });
});

describe('applySale tetap konsisten (regresi)', () => {
  it('penjualan tunai baru tetap masuk kas utama sebesar total', () => {
    const s = applySale({ total: 100000, diterima: 100000, metode: 'tunai' });
    expect(s.amount).toBe(100000);
    expect(s.account).toBe('utama');
  });
});
