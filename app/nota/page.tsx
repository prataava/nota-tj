'use client';
/**
 * app/nota/page.tsx — Semua Nota.
 * Cari (nomor / nama barang / pelanggan), filter tanggal (WIB), metode
 * pembayaran, status nota, dan status verifikasi bos.
 * STAFF hanya melihat nota miliknya sendiri; BOS melihat semua.
 */
import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Receipt as ReceiptIcon, Search } from 'lucide-react';
import { db } from '@/lib/db';
import { getCurrentUser } from '@/lib/auth';
import { formatIDR, formatTanggalWIB, formatWaktuWIB, tanggalWIB } from '@/lib/format';
import { Badge, GlassCard } from '@/components/ui';
import { metodeLabel, receiptStatusLabel, receiptStatusTone, verificationLabel, verificationTone } from '@/components/ReceiptView';
import type { PaymentMethod, Receipt, ReceiptStatus, VerificationStatus } from '@/lib/types';

type StatusFilter = 'semua' | ReceiptStatus;
type VerifFilter = 'semua' | VerificationStatus;
type MetodeFilter = 'semua' | PaymentMethod;

export default function NotaListPage() {
  const [receipts, setReceipts] = useState<Receipt[]>([]);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<'BOS' | 'STAFF'>('STAFF');
  const [q, setQ] = useState('');
  const [dateFilter, setDateFilter] = useState('');
  const [metodeFilter, setMetodeFilter] = useState<MetodeFilter>('semua');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('semua');
  const [verifFilter, setVerifFilter] = useState<VerifFilter>('semua');

  useEffect(() => {
    const user = getCurrentUser();
    setRole(user.role);
    db.receipts
      .orderBy('tanggal')
      .reverse()
      .toArray()
      .then((rows) => {
        // STAFF: hanya nota milik sendiri. BOS: semua.
        const visible = user.role === 'BOS' ? rows : rows.filter((r) => r.staffId === user.id);
        setReceipts(visible);
        setLoading(false);
      })
      .catch(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return receipts.filter((r) => {
      if (needle) {
        const hay = [r.nomor, r.pelanggan ?? '', ...r.items.map((i) => i.nama)]
          .join(' ')
          .toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      if (dateFilter && tanggalWIB(new Date(r.tanggal)) !== dateFilter) return false;
      if (metodeFilter !== 'semua' && r.metode !== metodeFilter) return false;
      if (statusFilter !== 'semua' && r.status !== statusFilter) return false;
      if (verifFilter !== 'semua' && r.verificationStatus !== verifFilter) return false;
      return true;
    });
  }, [receipts, q, dateFilter, metodeFilter, statusFilter, verifFilter]);

  const totalFiltered = filtered
    .filter((r) => r.status !== 'batal')
    .reduce((sum, r) => sum + r.total, 0);

  if (loading) {
    return (
      <div className="stack">
        <h1 className="page-title">Semua Nota</h1>
        <p className="muted">Memuat nota…</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Semua Nota</h1>
        <p className="page-sub">
          {role === 'BOS'
            ? `Semua nota toko · ${filtered.length} dari ${receipts.length} nota`
            : `Nota milik Anda · ${filtered.length} nota`}
          {filtered.length > 0 ? ` · total ${formatIDR(totalFiltered)}` : ''}
        </p>
      </header>

      {/* Filter */}
      <GlassCard className="hero-card">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <div style={{ position: 'relative' }}>
            <Search size={17} style={{ position: 'absolute', left: 12, top: 12, color: 'var(--text-faint)' }} />
            <input
              className="input"
              style={{ paddingLeft: 38 }}
              placeholder="Cari nomor, pelanggan, atau nama barang…"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              aria-label="Cari nota"
            />
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))',
              gap: 10,
            }}
          >
            <label className="field">
              <span className="field-label">Tanggal</span>
              <input
                type="date"
                className="input"
                value={dateFilter}
                onChange={(e) => setDateFilter(e.target.value)}
              />
            </label>
            <label className="field">
              <span className="field-label">Metode</span>
              <select
                className="input"
                value={metodeFilter}
                onChange={(e) => setMetodeFilter(e.target.value as MetodeFilter)}
              >
                <option value="semua">Semua metode</option>
                <option value="tunai">Tunai</option>
                <option value="transfer">Transfer</option>
                <option value="qris">QRIS</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Status</span>
              <select
                className="input"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}
              >
                <option value="semua">Semua status</option>
                <option value="lunas">Lunas</option>
                <option value="belum_lunas">Belum Lunas</option>
                <option value="batal">Batal</option>
              </select>
            </label>
            <label className="field">
              <span className="field-label">Pemeriksaan Bos</span>
              <select
                className="input"
                value={verifFilter}
                onChange={(e) => setVerifFilter(e.target.value as VerifFilter)}
              >
                <option value="semua">Semua</option>
                <option value="belum_diverifikasi">Belum Diperiksa</option>
                <option value="diterima">Diterima Bos</option>
                <option value="perlu_perbaikan">Perlu Perbaikan</option>
              </select>
            </label>
          </div>
          {dateFilter || q || metodeFilter !== 'semua' || statusFilter !== 'semua' || verifFilter !== 'semua' ? (
            <button
              className="btn btn-ghost"
              style={{ alignSelf: 'flex-start', padding: '8px 14px', fontSize: 13.5 }}
              onClick={() => {
                setQ('');
                setDateFilter('');
                setMetodeFilter('semua');
                setStatusFilter('semua');
                setVerifFilter('semua');
              }}
            >
              Bersihkan filter
            </button>
          ) : null}
        </div>
      </GlassCard>

      {/* Daftar */}
      {filtered.length === 0 ? (
        <GlassCard className="hero-card">
          <p className="muted">
            {receipts.length === 0
              ? 'Belum ada nota. Catat penjualan pertama lewat menu Penjualan atau Scan Nota.'
              : 'Tidak ada nota yang cocok dengan filter.'}
          </p>
        </GlassCard>
      ) : (
        <div className="stack" style={{ gap: 10 }}>
          {filtered.map((r) => (
            <Link key={r.id} href={`/nota/${r.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
              <GlassCard className="stat-card">
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, flexWrap: 'wrap' }}>
                  <div style={{ minWidth: 0 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                      <ReceiptIcon size={17} style={{ color: 'var(--accent)', flex: 'none' }} />
                      <strong style={{ fontSize: 15.5 }}>{r.nomor}</strong>
                      <Badge tone={receiptStatusTone(r.status)}>{receiptStatusLabel(r.status)}</Badge>
                      <Badge tone={verificationTone(r.verificationStatus)}>
                        {verificationLabel(r.verificationStatus)}
                      </Badge>
                    </div>
                    <div className="muted" style={{ fontSize: 13, marginTop: 5 }}>
                      {formatTanggalWIB(r.tanggal)} · {formatWaktuWIB(r.tanggal)} WIB
                      {r.pelanggan ? ` · ${r.pelanggan}` : ''}
                      {role === 'BOS' && r.staffNama ? ` · kasir: ${r.staffNama}` : ''}
                    </div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                      {r.items.map((i) => `${i.qty}× ${i.nama}`).join(', ')}
                    </div>
                  </div>
                  <div style={{ textAlign: 'right', flex: 'none' }}>
                    <div style={{ fontWeight: 800, fontSize: 17 }}>{formatIDR(r.total)}</div>
                    <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                      {metodeLabel(r.metode)}
                      {r.metode === 'tunai' && r.kembalian !== undefined && r.kembalian > 0
                        ? ` · kembali ${formatIDR(r.kembalian)}`
                        : ''}
                    </div>
                  </div>
                </div>
              </GlassCard>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
}
