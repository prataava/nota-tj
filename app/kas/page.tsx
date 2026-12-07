'use client';
/**
 * app/kas/page.tsx — Kas Toko (B4).
 * Saldo kas utama / dana kembalian / kas kecil + TOTAL UANG DI TOKO,
 * ringkasan hari ini, dan riwayat uang masuk & keluar dengan saldo
 * sebelum & sesudah (running balance dari transaksi terurut).
 * Saldo dihitung dari ledger (computeBalances) — tidak pernah diedit langsung.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownLeft, ArrowLeft, ArrowUpRight, Banknote, Coins, HandCoins, Receipt, ShieldAlert, Wallet } from 'lucide-react';
import { db } from '@/lib/db';
import { computeBalances, type Balances } from '@/lib/ledger';
import { getCurrentUser } from '@/lib/auth';
import { formatIDR, formatTanggalWaktuWIB, tanggalWIB } from '@/lib/format';
import type { CashAccount, CashTransaction, CashTransactionType } from '@/lib/types';
import { AnimatedNumber, Badge, GlassCard, Skeleton } from '@/components/ui';

const TYPE_LABEL: Record<CashTransactionType, string> = {
  opening: 'Saldo awal',
  sale: 'Penjualan',
  expense: 'Pengeluaran',
  transfer_internal: 'Pindah dana antar-kas',
  handover: 'Penyerahan ke bos',
  handover_cancel: 'Penyerahan dibatalkan',
  cash_in: 'Pemasukan lain',
  cash_out: 'Pengambilan lain',
};

const ACCOUNT_LABEL: Record<CashAccount, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};

interface RunningRow {
  tx: CashTransaction;
  before: Record<CashAccount, number>;
  after: Record<CashAccount, number>;
  beforeTotal: number;
  afterTotal: number;
}

/** Running balance dari transaksi terurut (createdAt naik, lalu id). */
function buildRunning(txs: CashTransaction[]): RunningRow[] {
  const sorted = [...txs].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const acc: Record<CashAccount, number> = { utama: 0, kembalian: 0, kecil: 0 };
  const rows: RunningRow[] = [];
  for (const tx of sorted) {
    const before = { ...acc };
    const beforeTotal = acc.utama + acc.kembalian + acc.kecil;
    if (tx.type === 'transfer_internal' && tx.fromAccount && tx.toAccount) {
      acc[tx.fromAccount] -= tx.amount;
      acc[tx.toAccount] += tx.amount;
    } else if (tx.account) {
      acc[tx.account] += tx.amount;
    }
    rows.push({
      tx,
      before,
      after: { ...acc },
      beforeTotal,
      afterTotal: acc.utama + acc.kembalian + acc.kecil,
    });
  }
  return rows;
}

interface DailySummary {
  tunai: number;
  transfer: number;
  qris: number;
  pengeluaran: number;
  keBos: number;
  jumlahTransaksi: number;
  kembalianPelanggan: number;
}

function buildDailySummary(txs: CashTransaction[], todayWib: string): DailySummary {
  const s: DailySummary = {
    tunai: 0,
    transfer: 0,
    qris: 0,
    pengeluaran: 0,
    keBos: 0,
    jumlahTransaksi: 0,
    kembalianPelanggan: 0,
  };
  for (const tx of txs) {
    if (tanggalWIB(new Date(tx.createdAt)) !== todayWib) continue;
    if (tx.type === 'sale') {
      s.jumlahTransaksi += 1;
      const total = tx.saleTotal ?? 0;
      if (tx.method === 'tunai') s.tunai += total;
      if (tx.method === 'transfer') s.transfer += total;
      if (tx.method === 'qris') s.qris += total;
      s.kembalianPelanggan += tx.changeGiven ?? 0;
    }
    if (tx.type === 'expense') s.pengeluaran += Math.abs(tx.amount);
    if (tx.type === 'handover') s.keBos += Math.abs(tx.amount);
    if (tx.type === 'handover_cancel') s.keBos -= Math.abs(tx.amount);
  }
  return s;
}

function txDetail(tx: CashTransaction): string {
  const parts: string[] = [];
  if (tx.kategori) parts.push(tx.kategori);
  if (tx.relatedReceiptNumber) parts.push(`Nota ${tx.relatedReceiptNumber}`);
  if (tx.penerima) parts.push(`Penerima: ${tx.penerima}`);
  if (tx.fromAccount && tx.toAccount) {
    parts.push(`${ACCOUNT_LABEL[tx.fromAccount]} → ${ACCOUNT_LABEL[tx.toAccount]}`);
  }
  if (tx.changeGiven && tx.changeGiven > 0) {
    parts.push(`Kembalian pelanggan ${formatIDR(tx.changeGiven)}`);
  }
  if (tx.catatan) parts.push(tx.catatan);
  return parts.join(' · ') || '-';
}

export default function KasPage() {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [running, setRunning] = useState<RunningRow[]>([]);
  const [daily, setDaily] = useState<DailySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  // BOS-ONLY: halaman ringkasan saldo toko — staff tidak boleh melihat
  // total uang toko / saldo kas / riwayat mutasi kas (keputusan user 10:53).
  const [isBoss, setIsBoss] = useState(false);

  useEffect(() => {
    setIsBoss(getCurrentUser().role === 'BOS');
    (async () => {
      try {
        const txs = await db.cashTransactions.toArray();
        setBalances(computeBalances(txs));
        setRunning(buildRunning(txs));
        setDaily(buildDailySummary(txs, tanggalWIB(new Date())));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Gagal memuat kas toko');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  if (loading || !balances || !daily) {
    return (
      <div className="stack">
        <h1 className="page-title">Kas Toko</h1>
        <Skeleton className="hero-card" />
        <Skeleton className="stat-card" />
        <p className="muted">Memuat kas toko…</p>
      </div>
    );
  }

  if (!isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Kas Toko</h1>
          <p className="page-sub">Lihat semua uang di toko dan setiap uang yang masuk atau keluar.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya bos. Staff tidak dapat melihat kas toko.</p>
          <Link href="/" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Dashboard
          </Link>
        </GlassCard>
      </div>
    );
  }

  const historyDesc = [...running].reverse();

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Kas Toko</h1>
        <p className="page-sub">Lihat semua uang di toko dan setiap uang yang masuk atau keluar.</p>
      </header>

      {error ? <p className="toast toast-error">{error}</p> : null}

      <GlassCard accent className="hero-card">
        <span className="hero-label">
          <Wallet size={15} /> Total Uang di Toko
        </span>
        <div className="hero-value">
          <AnimatedNumber value={balances.totalToko} />
        </div>
        <p className="muted">
          Kas utama {formatIDR(balances.utama)} · Dana kembalian {formatIDR(balances.kembalian)} · Kas
          kecil {formatIDR(balances.kecil)}
        </p>
      </GlassCard>

      <div className="grid-cards">
        <GlassCard className="stat-card">
          <span className="stat-label">
            <Wallet size={15} /> Kas Utama
          </span>
          <div className="stat-value">{formatIDR(balances.utama)}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <span className="stat-label">
            <Coins size={15} /> Dana Kembalian
          </span>
          <div className="stat-value">{formatIDR(balances.kembalian)}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <span className="stat-label">
            <Banknote size={15} /> Kas Kecil
          </span>
          <div className="stat-value">{formatIDR(balances.kecil)}</div>
        </GlassCard>
      </div>

      <section>
        <h2 className="section-title">Ringkasan Hari Ini</h2>
        <div className="grid-cards" style={{ marginTop: 10 }}>
          <GlassCard className="stat-card">
            <span className="stat-label">
              <Receipt size={15} /> Penjualan Tunai
            </span>
            <div className="stat-value">{formatIDR(daily.tunai)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">Transfer</span>
            <div className="stat-value">{formatIDR(daily.transfer)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">QRIS</span>
            <div className="stat-value">{formatIDR(daily.qris)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">
              <ArrowUpRight size={15} /> Pengeluaran
            </span>
            <div className="stat-value">{formatIDR(daily.pengeluaran)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">
              <HandCoins size={15} /> Ke Bos
            </span>
            <div className="stat-value">{formatIDR(daily.keBos)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">Jumlah Transaksi</span>
            <div className="stat-value">{daily.jumlahTransaksi}</div>
            <p className="muted">Kembalian pelanggan {formatIDR(daily.kembalianPelanggan)}</p>
          </GlassCard>
        </div>
      </section>

      <section>
        <h2 className="section-title">Riwayat Uang Masuk &amp; Keluar</h2>
        {historyDesc.length === 0 ? (
          <GlassCard>
            <p className="muted">Belum ada pergerakan uang.</p>
          </GlassCard>
        ) : (
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>
            {historyDesc.map(({ tx, before, after, beforeTotal, afterTotal }) => {
              const isOut = tx.amount < 0;
              const isTransfer = tx.type === 'transfer_internal';
              return (
                <GlassCard key={tx.id}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Badge tone={isTransfer ? 'neutral' : isOut ? 'danger' : 'success'}>
                          {TYPE_LABEL[tx.type]}
                        </Badge>
                        {tx.account ? (
                          <span className="muted" style={{ fontSize: 13 }}>
                            {ACCOUNT_LABEL[tx.account]}
                          </span>
                        ) : null}
                      </div>
                      <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>{txDetail(tx)}</p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        {formatTanggalWaktuWIB(tx.createdAt)} WIB · oleh {tx.createdBy}
                      </p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        Total uang toko: {formatIDR(beforeTotal)} → {formatIDR(afterTotal)}
                        {tx.account
                          ? ` · ${ACCOUNT_LABEL[tx.account]}: ${formatIDR(before[tx.account])} → ${formatIDR(after[tx.account])}`
                          : ''}
                        {isTransfer && tx.fromAccount && tx.toAccount
                          ? ` · ${ACCOUNT_LABEL[tx.fromAccount]}: ${formatIDR(before[tx.fromAccount])} → ${formatIDR(after[tx.fromAccount])} · ${ACCOUNT_LABEL[tx.toAccount]}: ${formatIDR(before[tx.toAccount])} → ${formatIDR(after[tx.toAccount])}`
                          : ''}
                      </p>
                    </div>
                    <div
                      style={{
                        fontWeight: 700,
                        color: isTransfer ? 'var(--hatch-widget-text)' : isOut ? '#f87171' : '#4ade80',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {isTransfer ? (
                        <span>
                          <ArrowDownLeft size={14} /> {formatIDR(tx.amount)}
                        </span>
                      ) : (
                        `${isOut ? '−' : '+'}${formatIDR(Math.abs(tx.amount))}`
                      )}
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
