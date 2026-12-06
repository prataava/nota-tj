'use client';
/**
 * app/laporan/page.tsx — Laporan kas (KHUSUS BOS).
 *
 * Periode Harian / Mingguan / Bulanan / rentang bebas, filter staff & metode.
 * Rekap dari lib/reports (computeReport) + rekonsiliasi kas (hitung fisik vs
 * saldo sistem) + export PDF / Excel / Print / Share (lib/export).
 * Termasuk checklist verifikasi angka demo 6 Des 2026 (skenario Rp960.000).
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Banknote,
  BarChart3,
  CheckCircle2,
  Coins,
  Download,
  FileSpreadsheet,
  HandCoins,
  Printer,
  Scale,
  Share2,
  ShieldAlert,
  Wallet,
  XCircle,
} from 'lucide-react';
import { db } from '@/lib/db';
import { computeReport, filterByMethod, filterByPeriod, periodRange, reconcileCash, verifyDemoReport, type ReportPreset, type ReportSummary } from '@/lib/reports';
import { exportReportExcel, exportReportPdf, shareReport } from '@/lib/export';
import { getCurrentUser } from '@/lib/auth';
import { formatIDR, tanggalWIB } from '@/lib/format';
import { Btn, GlassCard, MoneyInput, TextInput, Toast, useToast } from '@/components/ui';
import type { CashTransaction, PaymentMethod, User } from '@/lib/types';

const PRESETS: { key: ReportPreset; label: string }[] = [
  { key: 'harian', label: 'Harian' },
  { key: 'mingguan', label: 'Mingguan' },
  { key: 'bulanan', label: 'Bulanan' },
  { key: 'kustom', label: 'Rentang Tanggal' },
];

function Stat({ icon, label, value, accent }: { icon: React.ReactNode; label: string; value: string; accent?: boolean }) {
  return (
    <GlassCard className="stat-card" accent={accent}>
      <span className="stat-label">{icon} {label}</span>
      <div className="stat-value">{value}</div>
    </GlassCard>
  );
}

export default function LaporanPage() {
  const { toasts, push } = useToast();
  const [isBoss, setIsBoss] = useState(false);
  const [loading, setLoading] = useState(true);
  const [allTxs, setAllTxs] = useState<CashTransaction[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [storeName, setStoreName] = useState('TASIK JAYA');
  const [preset, setPreset] = useState<ReportPreset>('harian');
  const [startDate, setStartDate] = useState(tanggalWIB(new Date()));
  const [endDate, setEndDate] = useState(tanggalWIB(new Date()));
  const [staffId, setStaffId] = useState('');
  const [method, setMethod] = useState<'' | PaymentMethod>('');
  const [fisik, setFisik] = useState(0);
  const [fisikDiisi, setFisikDiisi] = useState(false);

  useEffect(() => {
    const user = getCurrentUser();
    setIsBoss(user.role === 'BOS');
    (async () => {
      const [txs, us, stores] = await Promise.all([
        db.cashTransactions.toArray(),
        db.users.toArray(),
        db.stores.toArray(),
      ]);
      setAllTxs(txs);
      setUsers(us.filter((u) => u.aktif));
      if (stores[0]?.nama) setStoreName(stores[0].nama);
      setLoading(false);
    })().catch(() => setLoading(false));
  }, []);

  const period = useMemo(() => {
    if (preset === 'kustom') {
      const s = startDate <= endDate ? startDate : endDate;
      const e = startDate <= endDate ? endDate : startDate;
      return { start: s, end: e };
    }
    return periodRange(preset);
  }, [preset, startDate, endDate]);

  const periodLabel = useMemo(() => {
    if (period.start === period.end) return `Tanggal ${period.start}`;
    return `${period.start} s.d. ${period.end}`;
  }, [period]);

  const staffTxs = useMemo(
    () => (staffId ? allTxs.filter((tx) => tx.createdBy === staffId) : allTxs),
    [allTxs, staffId],
  );

  const summary: ReportSummary | null = useMemo(() => {
    if (loading) return null;
    const base = computeReport(staffTxs, period);
    if (!method) return base;
    // Filter metode: hanya agregat PENJUALAN yang menyempit; saldo kas
    // (pembukaan/penutupan) dan pengeluaran/ke bos tetap periode penuh.
    const salesTxs = filterByMethod(filterByPeriod(staffTxs, period), method);
    let totalPenjualan = 0;
    let totalTunai = 0;
    let totalTransfer = 0;
    let totalQris = 0;
    let totalKembalianPelanggan = 0;
    for (const tx of salesTxs) {
      const total = tx.saleTotal ?? 0;
      totalPenjualan += total;
      if (tx.method === 'tunai') totalTunai += total;
      if (tx.method === 'transfer') totalTransfer += total;
      if (tx.method === 'qris') totalQris += total;
      totalKembalianPelanggan += tx.changeGiven ?? 0;
    }
    return {
      ...base,
      totalPenjualan,
      totalTunai,
      totalTransfer,
      totalQris,
      totalKembalianPelanggan,
      jumlahTransaksi: salesTxs.length,
    };
  }, [loading, staffTxs, period, method]);

  const listTxs = useMemo(() => {
    let list = filterByPeriod(staffTxs, period);
    if (method) list = list.filter((tx) => tx.type !== 'sale' || tx.method === method);
    return [...list].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [staffTxs, period, method]);

  const demo = useMemo(() => (loading ? null : verifyDemoReport(allTxs)), [loading, allTxs]);
  const recon = useMemo(
    () => (summary ? reconcileCash(summary.saldoPenutupan, fisik) : null),
    [summary, fisik],
  );

  const doExportPdf = () => {
    if (!summary) return;
    try {
      exportReportPdf(summary, [...listTxs].reverse(), { storeName, periodLabel }, fisikDiisi ? { hitungFisik: fisik, selisih: recon?.selisih ?? 0 } : undefined);
      push('PDF laporan diunduh.', 'success');
    } catch (e) {
      push(`Gagal export PDF: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };
  const doExportExcel = () => {
    if (!summary) return;
    try {
      exportReportExcel(summary, [...listTxs].reverse(), { storeName, periodLabel }, fisikDiisi ? { hitungFisik: fisik, selisih: recon?.selisih ?? 0 } : undefined);
      push('Excel laporan diunduh.', 'success');
    } catch (e) {
      push(`Gagal export Excel: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };
  const doShare = async () => {
    if (!summary) return;
    const r = await shareReport(summary, { storeName, periodLabel });
    if (r === 'shared') push('Laporan dibagikan.', 'success');
    else if (r === 'copied') push('Ringkasan laporan disalin ke clipboard.', 'success');
    else push('Berbagi tidak tersedia di perangkat ini.', 'error');
  };

  if (loading) {
    return (
      <div className="stack">
        <h1 className="page-title">Laporan</h1>
        <p className="muted">Memuat laporan…</p>
      </div>
    );
  }

  if (!isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Laporan</h1>
          <p className="page-sub">Laporan harian &amp; rekonsiliasi — khusus Bos.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya bos. Staff tidak dapat melihat laporan kas toko.</p>
          <Link href="/" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Dashboard
          </Link>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="stack">
      <Toast toasts={toasts} />
      <header>
        <h1 className="page-title">Laporan</h1>
        <p className="page-sub">Laporan kas {storeName} — khusus Bos · {periodLabel}</p>
      </header>

      {/* ---- Filter periode & staff & metode ---- */}
      <GlassCard className="hero-card">
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          {PRESETS.map((p) => (
            <Btn key={p.key} variant={preset === p.key ? 'primary' : 'ghost'} onClick={() => setPreset(p.key)}>
              {p.label}
            </Btn>
          ))}
        </div>
        {preset === 'kustom' ? (
          <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
            <TextInput label="Dari tanggal" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
            <TextInput label="Sampai tanggal" type="date" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          </div>
        ) : null}
        <div className="row" style={{ marginTop: 12, flexWrap: 'wrap' }}>
          <label className="field" style={{ minWidth: 180 }}>
            <span className="field-label">Staff</span>
            <select className="input" value={staffId} onChange={(e) => setStaffId(e.target.value)}>
              <option value="">Semua staff</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.nama} ({u.role})</option>
              ))}
            </select>
          </label>
          <label className="field" style={{ minWidth: 180 }}>
            <span className="field-label">Metode pembayaran</span>
            <select className="input" value={method} onChange={(e) => setMethod(e.target.value as '' | PaymentMethod)}>
              <option value="">Semua metode</option>
              <option value="tunai">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
            </select>
          </label>
        </div>
        {method ? <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>Filter metode hanya menyempitkan angka penjualan; saldo kas &amp; pengeluaran tetap periode penuh.</p> : null}
      </GlassCard>

      {summary ? (
        <>
          <GlassCard accent className="hero-card">
            <span className="hero-label"><Wallet size={15} /> Uang Masih di Toko (Saldo Penutupan)</span>
            <div className="hero-value">{formatIDR(summary.totalDiToko)}</div>
            <p className="muted">Saldo pembukaan {formatIDR(summary.saldoPembukaan)} · Kas utama {formatIDR(summary.saldoPenutupanUtama)} · Dana kembalian {formatIDR(summary.saldoPenutupanKembalian)} · Kas kecil {formatIDR(summary.saldoPenutupanKecil)}</p>
          </GlassCard>

          <div className="grid-cards">
            <Stat icon={<Banknote size={15} />} label="Total Penjualan" value={formatIDR(summary.totalPenjualan)} />
            <Stat icon={<Banknote size={15} />} label="Tunai" value={formatIDR(summary.totalTunai)} />
            <Stat icon={<Banknote size={15} />} label="Transfer" value={formatIDR(summary.totalTransfer)} />
            <Stat icon={<Banknote size={15} />} label="QRIS" value={formatIDR(summary.totalQris)} />
            <Stat icon={<Coins size={15} />} label="Kembalian Pelanggan" value={formatIDR(summary.totalKembalianPelanggan)} />
            <Stat icon={<BarChart3 size={15} />} label="Pengeluaran" value={formatIDR(summary.totalPengeluaran)} />
            <Stat icon={<HandCoins size={15} />} label="Uang ke Bos" value={formatIDR(summary.totalKeBos)} />
            <Stat icon={<BarChart3 size={15} />} label="Jumlah Transaksi" value={`${summary.jumlahTransaksi} penjualan · ${summary.jumlahAktivitas} aktivitas`} />
          </div>

          {/* ---- Rekonsiliasi kas ---- */}
          <GlassCard className="hero-card">
            <h2 className="section-title row"><Scale size={18} /> Rekonsiliasi Kas</h2>
            <p className="muted" style={{ marginTop: 4 }}>Hitung uang fisik di laci, lalu bandingkan dengan saldo sistem ({formatIDR(summary.saldoPenutupan)}).</p>
            <div style={{ marginTop: 12, maxWidth: 320 }}>
              <MoneyInput
                label="Hitung uang fisik (total di laci)"
                value={fisik}
                onChange={(n) => { setFisik(n); setFisikDiisi(true); }}
              />
            </div>
            {fisikDiisi && recon ? (
              <div style={{ marginTop: 12 }}>
                <p style={{ fontWeight: 800, fontSize: 18, color: recon.cocok ? 'var(--accent)' : 'var(--danger)' }}>
                  {recon.cocok ? 'COCOK — selisih Rp 0' : `SELISIH ${formatIDR(recon.selisih)}`}
                </p>
                <p className="muted" style={{ marginTop: 4 }}>{recon.penjelasan}</p>
              </div>
            ) : (
              <p className="muted" style={{ marginTop: 12 }}>Isi hitung fisik untuk melihat selisih.</p>
            )}
          </GlassCard>

          {/* ---- Export ---- */}
          <GlassCard className="hero-card">
            <h2 className="section-title">Export &amp; Bagikan</h2>
            <div className="row" style={{ flexWrap: 'wrap', marginTop: 12 }}>
              <Btn onClick={doExportPdf}><Download size={17} /> Download PDF</Btn>
              <Btn variant="outline" onClick={doExportExcel}><FileSpreadsheet size={17} /> Export Excel</Btn>
              <Btn variant="ghost" onClick={() => window.print()}><Printer size={17} /> Print</Btn>
              <Btn variant="ghost" onClick={doShare}><Share2 size={17} /> Share</Btn>
            </div>
            <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>Share memakai menu berbagi perangkat bila tersedia, kalau tidak teks ringkasan disalin ke clipboard.</p>
          </GlassCard>
        </>
      ) : null}

      {/* ---- Verifikasi angka demo ---- */}
      {demo ? (
        <GlassCard className="hero-card">
          <h2 className="section-title">Verifikasi Data Demo — 6 Des 2026</h2>
          {!demo.dataDitemukan ? (
            <p className="muted" style={{ marginTop: 8 }}>Mode demo tidak aktif — tidak ada data demo di perangkat ini. Nyalakan dari Pengaturan → Mode Demo untuk mencoba skenario Rp960.000.</p>
          ) : (
            <>
              <p className="muted" style={{ marginTop: 4 }}>
                Laporan harian 6 Des 2026 dari data demo harus cocok dengan skenario Rp960.000:{' '}
                <strong style={{ color: demo.semuaLolos ? 'var(--accent)' : 'var(--danger)' }}>
                  {demo.semuaLolos ? 'SEMUA COCOK' : 'ADA YANG TIDAK COCOK'}
                </strong>
              </p>
              <div style={{ marginTop: 12 }} className="stack">
                {demo.checks.map((c) => (
                  <div key={c.label} className="row" style={{ justifyContent: 'space-between' }}>
                    <span className="row" style={{ gap: 8 }}>
                      {c.lolos ? <CheckCircle2 size={18} color="var(--accent)" /> : <XCircle size={18} color="var(--danger)" />}
                      {c.label}
                    </span>
                    <span className="muted">{formatIDR(c.aktual)} <span style={{ fontSize: 12 }}>(harus {formatIDR(c.diharapkan)})</span></span>
                  </div>
                ))}
              </div>
            </>
          )}
        </GlassCard>
      ) : null}
    </div>
  );
}
