'use client';
/**
 * app/bos/page.tsx — Penyerahan ke Bos (B4) — MONITORING-ONLY untuk bos
 * (rombak 6 Des 2026): bos HANYA memantau riwayat penyerahan + saldo.
 * Form pencatatan penyerahan ("SUDAH DIBERIKAN KE BOS") DIHAPUS dari
 * halaman ini — penyerahan dicatat STAFF lewat /ambil kategori
 * "Pengambilan oleh bos". Satu-satunya aksi bos di sini: Batalkan
 * penyerahan (keputusan koreksi ber-alasan + audit log; uang kembali
 * ke kas asal) — tanpa itu penyerahan yang salah catat tidak bisa
 * dikoreksi dari mana pun.
 * - Total yang BELUM diserahkan = total uang toko saat ini.
 * - Total yang SUDAH diserahkan = akumulasi penyerahan (tidak termasuk
 *   yang sudah dibatalkan).
 * - Reversal HANYA lewat pembatalan ber-alasan + audit log: pembatalan
 *   menulis transaksi 'handover_cancel' (kas kembali ke akun asal, amount
 *   positif) dan menandai Handover.status = 'dibatalkan'. computeBalances
 *   mengurangi totalKeBos sebesar handover_cancel, sehingga angka "Sudah
 *   Diserahkan" (balances.totalKeBos) SAMA dengan Σ handovers aktif.
 *   Record lama yang dibatalkan sebelum field status ada dikenali lewat
 *   marker '[DIBATALKAN]' di catatan (lihat isCancelled).
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, HandCoins, ShieldAlert, Undo2, Wallet } from 'lucide-react';
import { DuplicateIdempotencyKeyError, addRecord, db, logAudit, newId } from '@/lib/db';
import { applyHandoverCancel, computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, Handover } from '@/lib/types';
import { AnimatedNumber, Badge, Btn, GlassCard, Modal, Skeleton, TextInput, Toast, useToast } from '@/components/ui';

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
  const [userName, setUserName] = useState('');
  // BOS-ONLY: halaman penyerahan + saldo toko. Staff yang mau menyerahkan
  // uang memakai kategori "Pengambilan oleh bos" di /ambil (tetap berfungsi).
  const [isBoss, setIsBoss] = useState(false);

  const [cancelTarget, setCancelTarget] = useState<Handover | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [cancelling, setCancelling] = useState(false);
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
    setUserName(me.nama);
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
  // totalKeBos (lihat lib/ledger.ts). Total dibatalkan hanya info tampilan.
  const sudahDiserahkan = balances?.totalKeBos ?? 0;
  const totalDibatalkan = handovers
    .filter((h) => isCancelled(h))
    .reduce((sum, h) => sum + h.amount, 0);

  const confirmCancel = async () => {
    if (!cancelTarget || cancelling) return;
    // Cek defensif: pembatalan penyerahan hanya untuk Bos (halaman ini
    // sudah di-gate, tapi handler tetap dijaga bila dipanggil langsung).
    if (!isBoss) {
      push('Hanya Bos yang dapat membatalkan penyerahan', 'error');
      setCancelTarget(null);
      return;
    }
    if (isCancelled(cancelTarget)) {
      push('Penyerahan ini sudah dibatalkan.', 'error');
      setCancelTarget(null);
      return;
    }
    if (!cancelReason.trim()) {
      push('Alasan pembatalan wajib diisi', 'error');
      return;
    }
    setCancelling(true);
    try {
      const createdBy = userName || getCurrentUser().nama;
      const now = new Date().toISOString();
      const reason = cancelReason.trim();
      // Transaksi 'handover_cancel': uang kembali ke kas asal (amount positif)
      // dan totalKeBos berkurang sebesar amount (lihat lib/ledger.ts).
      const built = applyHandoverCancel({
        amount: cancelTarget.amount,
        fromAccount: cancelTarget.fromAccount,
        penerima: cancelTarget.penerima,
        catatan: `Pembatalan penyerahan ke ${cancelTarget.penerima} (${formatIDR(cancelTarget.amount)}) — alasan: ${reason}`,
      });
      const txId = newId('tx');
      try {
        await addRecord('cashTransactions', {
          ...built,
          id: txId,
          // Deterministik per handover — satu handover hanya bisa dibatalkan
          // sekali (status guard di atas), jadi retry tidak menggandakan ledger.
          idempotencyKey: `tx_ho_cancel_${cancelTarget.id}`,
          createdBy,
          createdAt: now,
          isDemo: false,
        });
      } catch (e) {
        // Transaksi batal sudah tercatat (retry setelah simpan sebagian) —
        // lanjut tandai handover-nya, jangan gandakan ledger.
        if (!(e instanceof DuplicateIdempotencyKeyError)) throw e;
      }
      const existingNote = (cancelTarget.catatan ?? '').trim();
      await db.handovers.update(cancelTarget.id, {
        status: 'dibatalkan',
        catatan: `${CANCEL_MARKER} ${formatTanggalWaktuWIB(now)} WIB oleh ${createdBy} — alasan: ${reason}${existingNote ? ` | catatan awal: ${existingNote}` : ''}`,
      });
      await logAudit('handover.cancel', 'handover', createdBy, {
        entitasId: cancelTarget.id,
        detail: `Pembatalan penyerahan ${formatIDR(cancelTarget.amount)} ke ${cancelTarget.penerima} — alasan: ${cancelReason.trim()}`,
        before: JSON.stringify({ status: 'diserahkan', amount: cancelTarget.amount }),
        after: JSON.stringify({ status: 'dibatalkan', amount: cancelTarget.amount }),
      });
      push('Penyerahan dibatalkan — uang kembali ke kas', 'success');
      setCancelTarget(null);
      setCancelReason('');
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal membatalkan penyerahan', 'error');
    } finally {
      setCancelling(false);
    }
  };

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
                      {!cancelled ? (
                        <Btn
                          variant="ghost"
                          onClick={() => setCancelTarget(h)}
                          style={{ marginTop: 8 }}
                        >
                          <Undo2 size={14} /> Batalkan
                        </Btn>
                      ) : null}
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={cancelTarget !== null}
        onClose={() => (cancelling ? undefined : setCancelTarget(null))}
        title="Batalkan Penyerahan"
      >
        {cancelTarget ? (
          <div className="stack">
            <p>
              Batalkan penyerahan <b>{formatIDR(cancelTarget.amount)}</b> ke{' '}
              <b>{cancelTarget.penerima}</b> ({formatTanggalWaktuWIB(cancelTarget.createdAt)} WIB)?
            </p>
            <p className="muted" style={{ fontSize: 13 }}>
              Uang sebesar nominal ini akan <b>kembali ke {ACCOUNT_LABEL[cancelTarget.fromAccount]}</b>
              lewat transaksi penyeimbang, dan pembatalan dicatat di audit log. Riwayat penyerahan
              tetap terlihat dengan status Dibatalkan.
            </p>
            <TextInput
              label="Alasan pembatalan (wajib)"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="cth. Salah nominal, uang belum benar-benar diserahkan"
            />
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn variant="ghost" onClick={() => setCancelTarget(null)} disabled={cancelling}>
                Batal
              </Btn>
              <Btn variant="danger" onClick={() => void confirmCancel()} loading={cancelling}>
                <Undo2 size={16} /> Ya, Batalkan Penyerahan
              </Btn>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
