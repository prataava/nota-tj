'use client';
/**
 * app/bos/page.tsx — Penyerahan ke Bos (B4) — MONITORING-ONLY untuk bos
 * (rombak 6 Des 2026; keputusan user 7 Des 2026: tombol "Batalkan
 * penyerahan" DIHAPUS — bos 100% tanpa aksi kas, hanya memantau).
 * Bos HANYA memantau riwayat penyerahan + saldo. Form pencatatan
 * penyerahan ("SUDAH DIBERIKAN KE BOS") sudah dihapus dari halaman ini —
 * penyerahan dicatat STAFF lewat /ambil kategori "Pengambilan oleh bos".
 * Record penyerahan yang sudah dibatalkan SEBELUM penghapusan tombol tetap
 * tampil berstatus 'Dibatalkan' (lihat isCancelled) — hanya riwayat,
 * tidak ada aksi pembatalan lagi dari halaman ini.
 * - Total yang BELUM diserahkan = total uang toko saat ini.
 * - Total yang SUDAH diserahkan = akumulasi penyerahan (tidak termasuk
 *   yang sudah dibatalkan).
 * - Ledger: transaksi 'handover_cancel' lama tetap mengurangi totalKeBos
 *   (lihat lib/ledger.ts), sehingga angka "Sudah Diserahkan"
 *   (balances.totalKeBos) SAMA dengan Σ handovers aktif.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, HandCoins, ShieldAlert, Wallet } from 'lucide-react';
import { db } from '@/lib/db';
import { computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, Handover } from '@/lib/types';
import { AnimatedNumber, Badge, GlassCard, Skeleton, Toast, useToast } from '@/components/ui';

const ACCOUNT_LABEL: Record<CashAccount, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};

const CANCEL_MARKER = '[DIBATALKAN]';

function isCancelled(h: Handover): boolean {
  // Sumber kebenaran: Handover.status. Fallback untuk record lama (dibatalkan
  // sebelum field status ada): marker '[DIBATALKAN]' di awal catatan.
  if (h.status) return h.status === 'dibatalkan';
  return (h.catatan ?? '').startsWith(CANCEL_MARKER);
}

export default function BosPage() {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [handovers, setHandovers] = useState<Handover[]>([]);
  const [userNames, setUserNames] = useState<Record<string, string>>({});
  const [proofs, setProofs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  // BOS-ONLY: halaman penyerahan + saldo toko. Staff yang mau menyerahkan
  // uang memakai kategori "Pengambilan oleh bos" di /ambil (tetap berfungsi).
  const [isBoss, setIsBoss] = useState(false);

  const { toasts, push } = useToast();

  const load = async () => {
    const txs = await db.cashTransactions.toArray();
    setBalances(computeBalances(txs));
    const hs = await db.handovers.toArray();
    hs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    setHandovers(hs);
    const users = await db.users.toArray();
    const map: Record<string, string> = {};
    for (const u of users) map[u.id] = u.nama;
    setUserNames(map);
    const txIds = hs.map((h) => h.cashTransactionId).filter((x): x is string => Boolean(x));
    const proofMap: Record<string, string> = {};
    if (txIds.length > 0) {
      const imgs = await db.receiptImages.where('receiptId').anyOf(txIds).toArray();
      for (const im of imgs) proofMap[im.receiptId] = im.dataUrl;
    }
    setProofs(proofMap);
  };

  useEffect(() => {
    const me = getCurrentUser();
    setIsBoss(me.role === 'BOS');
    (async () => {
      try {
        await load();
      } catch {
        push('Gagal memuat data penyerahan', 'error');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // "Sudah Diserahkan" HARUS dari ledger (balances.totalKeBos), bukan hitung
  // manual dari tabel — keduanya sama karena handover_cancel mengurangi
  // totalKeBos (lihat lib/ledger.ts). Pembatalan sudah dihapus dari halaman
  // ini (keputusan user 7 Des 2026); "Total Dibatalkan" hanya info tampilan
  // untuk record yang dibatalkan sebelum penghapusan.
  const sudahDiserahkan = balances?.totalKeBos ?? 0;
  const totalDibatalkan = handovers
    .filter((h) => isCancelled(h))
    .reduce((sum, h) => sum + h.amount, 0);

  if (loading || !balances) {
    return (
      <div className="stack">
        <h1 className="page-title">Penyerahan ke Bos</h1>
        <Skeleton className="hero-card" />
        <p className="muted">Memuat data penyerahan…</p>
      </div>
    );
  }

  if (!isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Penyerahan ke Bos</h1>
          <p className="page-sub">
            Serahkan uang kas ke bos — kas berkurang, penerima tercatat. Sebagian boleh diserahkan,
            dan penyerahan boleh dilakukan lebih dari satu kali.
          </p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya bos. Staff tidak dapat melihat penyerahan ke bos.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Untuk menyerahkan uang ke bos, gunakan menu Ambil Uang dengan kategori &quot;Pengambilan oleh bos&quot;.
          </p>
          <Link href="/" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Dashboard
          </Link>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Penyerahan ke Bos</h1>
        <p className="page-sub">
          Pantau penyerahan uang kas ke bos — dicatat oleh staff lewat menu Ambil Uang
          (kategori &quot;Pengambilan oleh bos&quot;). Bos tidak mencatat penyerahan dari sini.
        </p>
      </header>

      <Toast toasts={toasts} />

      <GlassCard accent className="hero-card">
        <span className="hero-label">
          <Wallet size={15} /> Belum Diserahkan (Total Uang di Toko)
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
            <HandCoins size={15} /> Sudah Diserahkan (Akumulasi)
          </span>
          <div className="stat-value">{formatIDR(sudahDiserahkan)}</div>
          <p className="muted">{handovers.filter((h) => !isCancelled(h)).length} penyerahan tercatat</p>
        </GlassCard>
        <GlassCard className="stat-card">
          <span className="stat-label">Total Dibatalkan</span>
          <div className="stat-value">{formatIDR(totalDibatalkan)}</div>
          <p className="muted">
            {handovers.filter((h) => isCancelled(h)).length} penyerahan dibatalkan · uang kembali
            ke kas
          </p>
        </GlassCard>
      </div>

      <section>
        <h2 className="section-title">Riwayat Penyerahan</h2>
        {handovers.length === 0 ? (
          <GlassCard>
            <p className="muted">Belum ada penyerahan ke bos.</p>
          </GlassCard>
        ) : (
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>
            {handovers.map((h) => {
              const cancelled = isCancelled(h);
              const staffNama = userNames[h.createdBy] ?? h.createdBy;
              // Bukti foto: field buktiFotoUrl (kontrak baru) didahulukan;
              // fallback ke receiptImages lama yang dikunci cashTransactionId.
              const proofUrl =
                h.buktiFotoUrl ?? (h.cashTransactionId ? proofs[h.cashTransactionId] : undefined);
              return (
                <GlassCard key={h.id}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Badge tone={cancelled ? 'danger' : 'success'}>
                          {cancelled ? 'Dibatalkan' : 'Diserahkan'}
                        </Badge>
                        <span className="muted" style={{ fontSize: 13 }}>
                          {ACCOUNT_LABEL[h.fromAccount]}
                        </span>
                      </div>
                      <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>
                        {formatIDR(h.amount)} · Penerima: {h.penerima}
                      </p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        {formatTanggalWaktuWIB(h.createdAt)} WIB · Staff: {staffNama}
                      </p>
                      {h.catatan ? (
                        <p className="muted" style={{ fontSize: 13 }}>
                          {h.catatan}
                        </p>
                      ) : null}
                      {proofUrl ? (
                        <a href={proofUrl} target="_blank" rel="noreferrer">
                          <img
                            src={proofUrl}
                            alt="Bukti penyerahan"
                            style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, marginTop: 6 }}
                          />
                        </a>
                      ) : null}
                    </div>
                    <div style={{ textAlign: 'right' }}>
                      <div style={{ fontWeight: 700, color: cancelled ? '#f87171' : '#4ade80', whiteSpace: 'nowrap' }}>
                        −{formatIDR(h.amount)}
                      </div>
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
