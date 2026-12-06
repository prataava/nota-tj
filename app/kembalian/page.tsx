'use client';
/**
 * app/kembalian/page.tsx — Dana Kembalian (B4).
 * Saldo dana kembalian + tambah dana dari kas utama / kembalikan sisa ke
 * kas utama (TRANSFER INTERNAL via applyTransferInternal — total toko
 * TIDAK berubah) + riwayat penggunaan.
 *
 * PENTING anti double-count: kembalian yang diberikan ke pelanggan SUDAH
 * dihitung bersih di penjualan (kas += total, BUKAN += diterima). Halaman
 * ini TIDAK pernah mengurangi kas untuk kembalian pelanggan.
 */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, ArrowLeftRight, Coins, Info, ShieldAlert, Wallet } from 'lucide-react';
import { addRecord, db, logAudit, newId } from '@/lib/db';
import { applyTransferInternal, computeAccountBalances, computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, CashTransaction } from '@/lib/types';
import { AnimatedNumber, Badge, Btn, GlassCard, Modal, MoneyInput, Skeleton, TextInput, Toast, useToast } from '@/components/ui';

const ACCOUNT_LABEL: Record<CashAccount, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};

interface PendingTransfer {
  from: CashAccount;
  to: CashAccount;
  amount: number;
  catatan: string;
}

export default function KembalianPage() {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [transfers, setTransfers] = useState<CashTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [userName, setUserName] = useState('');
  // Peran: STAFF boleh memakai form + melihat riwayat transfernya SENDIRI,
  // tapi TIDAK melihat saldo Dana Kembalian / Kas Utama / total toko.
  const [userId, setUserId] = useState('');
  const [isBoss, setIsBoss] = useState(false);
  const [userNames, setUserNames] = useState<Record<string, string>>({});

  /** Milik user saat ini — cocok id, atau nama (record lama yang createdBy-nya masih nama). */
  const isMine = (createdBy: string) =>
    createdBy === userId || (userName !== '' && createdBy === userName);

  const [tambahAmount, setTambahAmount] = useState(0);
  const [tambahCatatan, setTambahCatatan] = useState('');
  const [kembaliAmount, setKembaliAmount] = useState(0);
  const [kembaliCatatan, setKembaliCatatan] = useState('');
  const [pending, setPending] = useState<PendingTransfer | null>(null);
  const [saving, setSaving] = useState(false);
  const { toasts, push } = useToast();

  const load = async () => {
    const txs = await db.cashTransactions.toArray();
    setBalances(computeBalances(txs));
    setTransfers(
      txs
        .filter(
          (t) =>
            t.type === 'transfer_internal' &&
            (t.fromAccount === 'kembalian' || t.toAccount === 'kembalian'),
        )
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
    const users = await db.users.toArray();
    const map: Record<string, string> = {};
    for (const u of users) map[u.id] = u.nama;
    setUserNames(map);
  };

  useEffect(() => {
    const me = getCurrentUser();
    setUserName(me.nama);
    setUserId(me.id);
    setIsBoss(me.role === 'BOS');
    (async () => {
      try {
        await load();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Gagal memuat dana kembalian');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  const openConfirm = (from: CashAccount, to: CashAccount, amount: number, catatan: string) => {
    if (!amount || amount <= 0) {
      push('Nominal harus lebih dari Rp0', 'error');
      return;
    }
    if (balances && amount > balances[from]) {
      push(
        isBoss
          ? `Saldo ${ACCOUNT_LABEL[from]} tidak cukup (${formatIDR(balances[from])})`
          : 'Saldo kas tidak cukup untuk nominal ini',
        'error',
      );
      return;
    }
    setPending({ from, to, amount, catatan: catatan.trim() });
  };

  const confirmSave = async () => {
    if (!pending || saving) return;
    setSaving(true);
    try {
      const txs = await db.cashTransactions.toArray();
      const current = computeAccountBalances(txs);
      const built = applyTransferInternal(current, {
        from: pending.from,
        to: pending.to,
        amount: pending.amount,
        catatan: pending.catatan || undefined,
      });
      const now = new Date().toISOString();
      const txId = newId('tx');
      const groupId = newId('trf');
      // createdBy = user ID (kontrak lib/types: "user id") — agar filter
      // "riwayat saya sendiri" bekerja; nama hanya untuk tampilan.
      const createdBy = userId || getCurrentUser().id;
      await addRecord('cashTransactions', {
        ...built,
        id: txId,
        idempotencyKey: `tx_trf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        transferGroupId: groupId,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await addRecord('cashTransfers', {
        id: newId('trf'),
        idempotencyKey: `cash_trf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        fromAccount: pending.from,
        toAccount: pending.to,
        amount: pending.amount,
        transferGroupId: groupId,
        catatan: pending.catatan || undefined,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await logAudit('transfer_internal.create', 'cash_transaction', createdBy, {
        entitasId: txId,
        detail: `Pindah dana ${formatIDR(pending.amount)}: ${ACCOUNT_LABEL[pending.from]} → ${ACCOUNT_LABEL[pending.to]}${pending.catatan ? ` — ${pending.catatan}` : ''}`,
        before: JSON.stringify({ [pending.from]: current[pending.from], [pending.to]: current[pending.to] }),
        after: JSON.stringify({
          [pending.from]: current[pending.from] - pending.amount,
          [pending.to]: current[pending.to] + pending.amount,
        }),
      });
      push('Dana berhasil dipindah (transfer internal — total toko tidak berubah)', 'success');
      setPending(null);
      setTambahAmount(0);
      setTambahCatatan('');
      setKembaliAmount(0);
      setKembaliCatatan('');
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal memindah dana', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading || !balances) {
    return (
      <div className="stack">
        <h1 className="page-title">Dana Kembalian</h1>
        <Skeleton className="hero-card" />
        <p className="muted">Memuat dana kembalian…</p>
      </div>
    );
  }

  // BOS monitoring-only (rombak 6 Des 2026): bos TIDAK melakukan
  // operasional — tidak memindah dana kembalian. Saldo dana kembalian
  // dipantau lewat dashboard, /kas, dan /laporan.
  if (isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Dana Kembalian</h1>
          <p className="page-sub">Saldo dana kembalian &amp; pindah dana dari/ke kas utama.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya staff — Mode Bos hanya memantau, tidak memindah dana kembalian.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Pindah dana dilakukan oleh staff. Bos memantau saldo lewat dashboard, Kas Toko,
            dan Laporan.
          </p>
          <Link href="/" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Dashboard
          </Link>
        </GlassCard>
      </div>
    );
  }

  // STAFF: hanya riwayat transfernya sendiri.
  const visibleTransfers = isBoss ? transfers : transfers.filter((t) => isMine(t.createdBy));

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Dana Kembalian</h1>
        <p className="page-sub">Saldo dana kembalian &amp; pindah dana dari/ke kas utama.</p>
      </header>

      {error ? <p className="toast toast-error">{error}</p> : null}
      <Toast toasts={toasts} />

      {/* Kartu saldo (Dana Kembalian / Kas Utama / total toko) HANYA untuk Bos. */}
      {isBoss ? (
        <GlassCard accent className="hero-card">
          <span className="hero-label">
            <Coins size={15} /> Dana Kembalian
          </span>
          <div className="hero-value">
            <AnimatedNumber value={balances.kembalian} />
          </div>
          <p className="muted">
            Kas utama {formatIDR(balances.utama)} · Total uang di toko {formatIDR(balances.totalToko)}
          </p>
        </GlassCard>
      ) : null}

      <GlassCard>
        <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <Info size={18} style={{ flexShrink: 0, marginTop: 2 }} />
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            Kembalian yang diberikan ke pelanggan sudah dihitung bersih di penjualan (kas bertambah
            sebesar total nota, bukan sebesar uang diterima) — jadi <b>jangan</b> kurangi kas lagi di
            sini.
            {isBoss ? (
              <>
                {' '}Total kembalian pelanggan sejauh ini:{' '}
                <b>{formatIDR(balances.totalKembalianPelanggan)}</b>.
              </>
            ) : null}
            {' '}Halaman ini hanya memindahkan dana antar-kas (transfer internal), bukan pengeluaran.
          </p>
        </div>
      </GlassCard>

      <div className="grid-cards">
        <GlassCard>
          <h2 className="section-title">Tambah Dana Kembalian</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            Pindah dari Kas Utama → Dana Kembalian. Transfer internal, bukan pengeluaran — total toko
            tidak berubah.
          </p>
          <div className="stack" style={{ marginTop: 12 }}>
            <MoneyInput label="Nominal" value={tambahAmount} onChange={setTambahAmount} />
            <TextInput
              label="Catatan (opsional)"
              value={tambahCatatan}
              onChange={(e) => setTambahCatatan(e.target.value)}
              placeholder="cth. Siapkan kembalian pagi"
            />
            <Btn
              onClick={() => openConfirm('utama', 'kembalian', tambahAmount, tambahCatatan)}
              disabled={saving || tambahAmount <= 0}
            >
              <ArrowLeftRight size={16} /> Pindah ke Dana Kembalian
            </Btn>
          </div>
        </GlassCard>

        <GlassCard>
          <h2 className="section-title">Kembalikan Sisa ke Kas Utama</h2>
          <p className="muted" style={{ fontSize: 13 }}>
            Pindah dari Dana Kembalian → Kas Utama. Transfer internal, bukan pemasukan — total toko
            tidak berubah.
          </p>
          <div className="stack" style={{ marginTop: 12 }}>
            <MoneyInput label="Nominal" value={kembaliAmount} onChange={setKembaliAmount} />
            <TextInput
              label="Catatan (opsional)"
              value={kembaliCatatan}
              onChange={(e) => setKembaliCatatan(e.target.value)}
              placeholder="cth. Sisa kembalian tutup toko"
            />
            <Btn
              variant="outline"
              onClick={() => openConfirm('kembalian', 'utama', kembaliAmount, kembaliCatatan)}
              disabled={saving || kembaliAmount <= 0}
            >
              <ArrowLeftRight size={16} /> Kembalikan ke Kas Utama
            </Btn>
          </div>
        </GlassCard>
      </div>

      <section>
        <h2 className="section-title">Riwayat Penggunaan Dana Kembalian{isBoss ? '' : ' Saya'}</h2>
        {visibleTransfers.length === 0 ? (
          <GlassCard>
            <p className="muted">Belum ada perpindahan dana kembalian.</p>
          </GlassCard>
        ) : (
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>
            {visibleTransfers.map((t) => {
              const masuk = t.toAccount === 'kembalian';
              return (
                <GlassCard key={t.id}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Badge tone={masuk ? 'success' : 'warning'}>
                          {masuk ? 'Masuk ke dana kembalian' : 'Keluar dari dana kembalian'}
                        </Badge>
                      </div>
                      <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>
                        {t.fromAccount ? ACCOUNT_LABEL[t.fromAccount] : '-'} →{' '}
                        {t.toAccount ? ACCOUNT_LABEL[t.toAccount] : '-'}
                        {t.catatan ? ` · ${t.catatan}` : ''}
                      </p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        {formatTanggalWaktuWIB(t.createdAt)} WIB · oleh {userNames[t.createdBy] ?? t.createdBy} · transfer
                        internal, total toko tidak berubah
                      </p>
                    </div>
                    <div
                      style={{
                        fontWeight: 700,
                        color: masuk ? '#4ade80' : '#fbbf24',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {masuk ? '+' : '−'}
                      {formatIDR(t.amount)}
                    </div>
                  </div>
                </GlassCard>
              );
            })}
          </div>
        )}
      </section>

      <Modal
        open={pending !== null}
        onClose={() => (saving ? undefined : setPending(null))}
        title="Konfirmasi Pindah Dana"
      >
        {pending ? (
          <div className="stack">
            <p>
              Pindah dana <b>{formatIDR(pending.amount)}</b>
            </p>
            <p className="muted">
              {ACCOUNT_LABEL[pending.from]} → {ACCOUNT_LABEL[pending.to]}
            </p>
            {/* Saldo sesudah + total toko HANYA untuk Bos. */}
            {isBoss ? (
              <p className="muted">
                Saldo {ACCOUNT_LABEL[pending.from]} sesudah: {formatIDR(balances[pending.from] - pending.amount)}
                <br />
                Saldo {ACCOUNT_LABEL[pending.to]} sesudah: {formatIDR(balances[pending.to] + pending.amount)}
                <br />
                Total uang di toko sesudah: {formatIDR(balances.totalToko)} (tidak berubah)
              </p>
            ) : null}
            {pending.catatan ? <p>Catatan: {pending.catatan}</p> : null}
            <p className="muted" style={{ fontSize: 13 }}>
              Ini transfer internal, <b>bukan pengeluaran</b> dan bukan pemasukan.
            </p>
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn variant="ghost" onClick={() => setPending(null)} disabled={saving}>
                Batal
              </Btn>
              <Btn onClick={confirmSave} loading={saving}>
                Ya, Pindah Dana
              </Btn>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
