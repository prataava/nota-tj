'use client';
/**
 * app/page.tsx — dashboard BOS vs STAFF (agen builder B1).
 *
 * - BOS (MONITORING-ONLY, rombak 6 Des 2026): HANYA memantau, read-only.
 *   Layout atas ke bawah: ringkasan uang (TOTAL UANG DI TOKO + kas utama /
 *   dana kembalian / kas kecil + penjualan tunai/transfer/QRIS + pengeluaran
 *   + total ke bos + jumlah transaksi) → antrian verifikasi (nota
 *   'belum_diverifikasi': thumbnail foto asli + ringkasan digital + total +
 *   nama staff + tombol Terima / Minta Perbaiki, logika sama dengan
 *   app/nota/[id]/page.tsx) → performa per staff → aktivitas terbaru →
 *   laporan (tautan ke /laporan, /kas, /aktivitas). TIDAK ADA tombol
 *   operasional di dashboard bos (tanpa Scan / Catat Penjualan / Ambil
 *   Uang / tambah-edit); operasional hanya lewat halaman staff. Yang
 *   tetap boleh bos: Terima / Minta Perbaiki, ganti PIN, pengaturan.
 * - STAFF: HANYA data sendiri (filter by createdBy / receipt.staffId =
 *   user saat ini). TIDAK ADA total uang toko, saldo kas, atau total ke bos.
 * - Shortcut PIN Mode Bos tersembunyi: Nav mengirim event
 *   'nota-tj:bos-pin-request' saat logo diketuk 3x (AppShell); halaman ini
 *   membuka PinPad. Judul "Nota TJ" di halaman ini juga bisa diketuk 3x
 *   (pengganti logo di HP — bottom nav tidak punya logo).
 * - Semua angka dari computeBalances() / agregat yang sama aturannya atas
 *   transaksi nyata (seed demo). TIDAK ADA angka hardcode.
 * - "Hari ini" dihitung WIB; bila belum ada transaksi hari ini, dipakai
 *   tanggal transaksi terakhir dan labelnya menampilkan tanggal itu.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Activity,
  ArrowLeftRight,
  Banknote,
  Camera,
  Check,
  Coins,
  FileText,
  HandCoins,
  Landmark,
  LogOut,
  MessageSquareWarning,
  MinusCircle,
  PiggyBank,
  PlusCircle,
  QrCode,
  Receipt,
  ScanLine,
  ShoppingCart,
  Users,
  Wallet,
} from 'lucide-react';
import { db, logAudit } from '@/lib/db';
import { computeBalances, type Balances } from '@/lib/ledger';
import { isTripleTap, recordTap } from '@/lib/tripleTap';
import { getCurrentUser, setRole } from '@/lib/auth';
import { formatIDR, formatTanggalWIB, formatTanggalWaktuWIB, tanggalWIB } from '@/lib/format';
import { AnimatedNumber, Badge, Btn, GlassCard, Modal, Skeleton, Toast, useToast } from '@/components/ui';
import { DemoBadge } from '@/components/DemoBadge';
import { PinPad } from '@/components/PinPad';
import type { CashTransaction, Receipt as ReceiptRecord, Role, User } from '@/lib/types';

const ACCOUNT_LABEL: Record<string, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};
const METHOD_LABEL: Record<string, string> = {
  tunai: 'Tunai',
  transfer: 'Transfer',
  qris: 'QRIS',
};

/** Agregat harian — aturan penjumlahan sama dengan computeBalances(), tanpa cek saldo negatif. */
interface DayAgg {
  totalPenjualan: number;
  totalTunai: number;
  totalTransfer: number;
  totalQris: number;
  totalPengeluaran: number;
  totalKeBos: number;
  totalKembalianPelanggan: number;
  jumlahTransaksi: number;
}

const EMPTY_DAY: DayAgg = {
  totalPenjualan: 0,
  totalTunai: 0,
  totalTransfer: 0,
  totalQris: 0,
  totalPengeluaran: 0,
  totalKeBos: 0,
  totalKembalianPelanggan: 0,
  jumlahTransaksi: 0,
};

function aggregateDay(txs: CashTransaction[]): DayAgg {
  const d: DayAgg = { ...EMPTY_DAY };
  for (const tx of txs) {
    if (tx.type === 'sale') {
      const total = tx.saleTotal ?? 0;
      d.totalPenjualan += total;
      d.jumlahTransaksi += 1;
      if (tx.method === 'tunai') d.totalTunai += total;
      if (tx.method === 'transfer') d.totalTransfer += total;
      if (tx.method === 'qris') d.totalQris += total;
      d.totalKembalianPelanggan += tx.changeGiven ?? 0;
    }
    if (tx.type === 'expense') d.totalPengeluaran += Math.abs(tx.amount);
    if (tx.type === 'handover') d.totalKeBos += Math.abs(tx.amount);
  }
  return d;
}

type Tone = 'success' | 'warning' | 'neutral' | 'danger';

interface ActivityRow {
  id: string;
  tx: CashTransaction;
  icon: typeof Wallet;
  label: string;
  sub: string;
  amountText: string;
  kind: 'plus' | 'minus' | 'neutral';
  statusLabel: string;
  statusTone: Tone;
  userName: string;
  staffId?: string;
  createdBy: string;
  beforeAfter: string;
}

/**
 * Bangun baris aktivitas dari transaksi ledger, lengkap dengan saldo
 * sebelum/sesudah (dihitung mundur kronologis per akun, meniru aturan
 * computeBalances: kaki akun + kaki transfer internal).
 */
function buildActivityRows(
  txs: CashTransaction[],
  receipts: ReceiptRecord[],
  users: User[],
): ActivityRow[] {
  const byReceipt = new Map(receipts.map((r) => [r.id, r]));
  const byUser = new Map(users.map((u) => [u.id, u]));
  const asc = [...txs].sort(
    (a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id),
  );
  const acc: Record<'utama' | 'kembalian' | 'kecil', number> = { utama: 0, kembalian: 0, kecil: 0 };
  const info = new Map<string, { accountLabel: string; before: number; after: number }>();
  for (const tx of asc) {
    const totalBefore = acc.utama + acc.kembalian + acc.kecil;
    if (tx.type === 'transfer_internal' && tx.fromAccount && tx.toAccount) {
      const before = acc[tx.fromAccount];
      acc[tx.fromAccount] -= tx.amount;
      acc[tx.toAccount] += tx.amount;
      info.set(tx.id, {
        accountLabel: ACCOUNT_LABEL[tx.fromAccount] ?? tx.fromAccount,
        before,
        after: acc[tx.fromAccount],
      });
    } else if (tx.account) {
      const before = acc[tx.account];
      acc[tx.account] += tx.amount;
      info.set(tx.id, {
        accountLabel: ACCOUNT_LABEL[tx.account] ?? tx.account,
        before,
        after: acc[tx.account],
      });
    } else {
      // Penjualan transfer/qris: kas fisik tidak bergerak.
      info.set(tx.id, { accountLabel: 'Total Toko', before: totalBefore, after: totalBefore });
    }
  }

  const desc = [...txs].sort(
    (a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id),
  );
  return desc.map((tx) => {
    const receipt = tx.relatedReceiptId ? byReceipt.get(tx.relatedReceiptId) : undefined;
    const userName = receipt?.staffNama ?? byUser.get(tx.createdBy)?.nama ?? tx.createdBy;
    const bal = info.get(tx.id) ?? { accountLabel: 'Total Toko', before: 0, after: 0 };
    const beforeAfter = `${bal.accountLabel}: ${formatIDR(bal.before)} → ${formatIDR(bal.after)}`;
    const base: Pick<ActivityRow, 'id' | 'tx' | 'userName' | 'staffId' | 'createdBy' | 'beforeAfter'> = {
      id: tx.id,
      tx,
      userName,
      staffId: receipt?.staffId,
      createdBy: tx.createdBy,
      beforeAfter,
    };
    switch (tx.type) {
      case 'sale':
        return {
          ...base,
          icon: ShoppingCart,
          label: `Penjualan ${METHOD_LABEL[tx.method ?? 'tunai'] ?? 'Tunai'} — ${receipt?.pelanggan ?? 'Pelanggan'}`,
          sub: receipt?.nomor ?? tx.catatan ?? '',
          amountText: `+${formatIDR(tx.saleTotal ?? 0)}`,
          kind: 'plus' as const,
          statusLabel: receipt?.status === 'lunas' ? 'Lunas' : 'Nota',
          statusTone: receipt?.status === 'lunas' ? ('success' as const) : ('neutral' as const),
        };
      case 'expense':
        return {
          ...base,
          icon: FileText,
          label: `Pengeluaran — ${tx.kategori ?? 'Operasional'}`,
          sub: tx.catatan ?? '',
          amountText: formatIDR(tx.amount),
          kind: 'minus' as const,
          statusLabel: 'Pengeluaran',
          statusTone: 'neutral' as const,
        };
      case 'transfer_internal':
        return {
          ...base,
          icon: ArrowLeftRight,
          label: `Pindah dana ${ACCOUNT_LABEL[tx.fromAccount ?? 'utama'] ?? ''} → ${ACCOUNT_LABEL[tx.toAccount ?? 'kembalian'] ?? ''}`,
          sub: tx.catatan ?? '',
          amountText: formatIDR(tx.amount),
          kind: 'neutral' as const,
          statusLabel: 'Pindah Dana',
          statusTone: 'neutral' as const,
        };
      case 'handover':
        return {
          ...base,
          icon: HandCoins,
          label: `Penyerahan ke ${tx.penerima ?? 'Bos'}`,
          sub: tx.catatan ?? '',
          amountText: formatIDR(tx.amount),
          kind: 'minus' as const,
          statusLabel: 'Diserahkan',
          statusTone: 'success' as const,
        };
      case 'opening':
        return {
          ...base,
          icon: Wallet,
          label: tx.catatan ?? 'Saldo awal toko',
          sub: '',
          amountText: `+${formatIDR(tx.amount)}`,
          kind: 'plus' as const,
          statusLabel: 'Saldo Awal',
          statusTone: 'neutral' as const,
        };
      case 'cash_in':
        return {
          ...base,
          icon: PlusCircle,
          label: tx.catatan ?? 'Kas masuk',
          sub: '',
          amountText: `+${formatIDR(tx.amount)}`,
          kind: 'plus' as const,
          statusLabel: 'Masuk',
          statusTone: 'success' as const,
        };
      default: // cash_out
        return {
          ...base,
          icon: MinusCircle,
          label: tx.catatan ?? 'Kas keluar',
          sub: '',
          amountText: formatIDR(tx.amount),
          kind: 'minus' as const,
          statusLabel: 'Keluar',
          statusTone: 'warning' as const,
        };
    }
  });
}

function initials(nama: string): string {
  const parts = nama.trim().split(/\s+/);
  const first = parts[0]?.[0] ?? '?';
  const second = parts[1]?.[0] ?? '';
  return (first + second).toUpperCase();
}

const avatarStyle: React.CSSProperties = {
  width: 42,
  height: 42,
  flex: 'none',
  display: 'grid',
  placeItems: 'center',
  borderRadius: '50%',
  background: 'var(--accent-soft)',
  border: '1px solid rgba(34, 197, 94, 0.45)',
  color: 'var(--accent)',
  fontWeight: 800,
  fontSize: 16,
};

function ActivityList({ rows, showBalance }: { rows: ActivityRow[]; showBalance: boolean }) {
  if (rows.length === 0) return <p className="muted">Belum ada aktivitas.</p>;
  return (
    <GlassCard>
      <div style={{ display: 'flex', flexDirection: 'column' }}>
        {rows.map((row, i) => {
          const Icon = row.icon;
          return (
            <div
              key={row.id}
              style={{
                display: 'flex',
                gap: 12,
                padding: '12px 16px',
                borderTop: i === 0 ? 'none' : '1px solid var(--border)',
                alignItems: 'flex-start',
              }}
            >
              <span
                style={{
                  width: 38,
                  height: 38,
                  flex: 'none',
                  display: 'grid',
                  placeItems: 'center',
                  borderRadius: 12,
                  background: 'var(--panel-strong)',
                  border: '1px solid var(--border)',
                  color: 'var(--accent)',
                }}
              >
                <Icon size={18} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14.5 }}>{row.label}</div>
                {row.sub ? (
                  <div className="muted" style={{ fontSize: 12.5 }}>
                    {row.sub}
                  </div>
                ) : null}
                <div className="muted" style={{ fontSize: 12.5, marginTop: 2 }}>
                  {formatTanggalWaktuWIB(row.tx.createdAt)} WIB · {row.userName}
                </div>
                {/* Baris saldo berjalan total toko HANYA untuk Bos. */}
                {showBalance ? (
                  <div className="muted" style={{ fontSize: 12 }}>
                    {row.beforeAfter}
                  </div>
                ) : null}
              </div>
              <div style={{ textAlign: 'right', flex: 'none' }}>
                <div
                  style={{
                    fontWeight: 800,
                    fontSize: 14.5,
                    color:
                      row.kind === 'plus'
                        ? 'var(--accent)'
                        : row.kind === 'minus'
                          ? '#f87171'
                          : 'var(--text)',
                  }}
                >
                  {row.amountText}
                </div>
                <div style={{ marginTop: 4 }}>
                  <Badge tone={row.statusTone}>{row.statusLabel}</Badge>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </GlassCard>
  );
}

export default function DashboardPage() {
  const { toasts, push } = useToast();
  const pushRef = useRef(push);
  pushRef.current = push;

  const [user, setUser] = useState<User | null>(null);
  const [balances, setBalances] = useState<Balances | null>(null);
  const [txs, setTxs] = useState<CashTransaction[]>([]);
  const [receipts, setReceipts] = useState<ReceiptRecord[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [isDemo, setIsDemo] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [pinOpen, setPinOpen] = useState(false);
  const titleTapsRef = useRef<number[]>([]);
  // Antrian verifikasi (BOS): thumbnail foto asli per nota menunggu.
  const [pendingImages, setPendingImages] = useState<Record<string, string>>({});
  // Target modal "Minta Perbaiki" + catatan + status verifikasi berjalan.
  const [fixTarget, setFixTarget] = useState<ReceiptRecord | null>(null);
  const [fixNote, setFixNote] = useState('');
  const [verifying, setVerifying] = useState(false);

  const role: Role = user?.role ?? 'STAFF';

  useEffect(() => {
    setUser(getCurrentUser());
    (async () => {
      try {
        // Mode real adalah default: TIDAK ada seed otomatis di sini.
        // Demo hanya via opt-in Pengaturan → Mode Demo.
        const [allTxs, allReceipts, allUsers] = await Promise.all([
          db.cashTransactions.toArray(),
          db.receipts.toArray(),
          db.users.toArray(),
        ]);
        // FIX-DEMO: JANGAN set demo=true hanya karena count===0 — seed bisa
        // gagal diam-diam (dulu begitu) dan banner "Data demo aktif" jadi
        // bohong sementara semua angka Rp 0. Demo = data demo benar ada.
        const demo = allTxs.some((t) => t.isDemo) || allReceipts.some((r) => r.isDemo);
        setTxs(allTxs);
        setReceipts(allReceipts);
        setUsers(allUsers);
        setBalances(computeBalances(allTxs));
        setIsDemo(demo);
        // Thumbnail foto asli HANYA untuk nota yang menunggu verifikasi —
        // satu lookup kecil by id (bulkGet), bukan fetch semua gambar.
        const pendingImageIds = allReceipts
          .filter((r) => r.verificationStatus === 'belum_diverifikasi' && r.imageId)
          .map((r) => r.imageId as string);
        if (pendingImageIds.length > 0) {
          const imgs = await db.receiptImages.bulkGet(pendingImageIds);
          const map: Record<string, string> = {};
          for (const im of imgs) {
            if (im) map[im.receiptId] = im.dataUrl;
          }
          setPendingImages(map);
        }
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Gagal memuat data kas.');
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  /** Tanggal kerja aktif (WIB): hari ini bila ada transaksi, kalau tidak tanggal terakhir. */
  const dayInfo = useMemo(() => {
    const todayStr = tanggalWIB(new Date());
    if (txs.length === 0) return { label: 'Hari ini', dateStr: todayStr, txs: [] as CashTransaction[] };
    const hasToday = txs.some((t) => tanggalWIB(new Date(t.createdAt)) === todayStr);
    const latest = txs.reduce(
      (max, t) => (t.createdAt > max ? t.createdAt : max),
      txs[0]?.createdAt ?? new Date().toISOString(),
    );
    const dateStr = hasToday ? todayStr : tanggalWIB(new Date(latest));
    const dayTxs = txs.filter((t) => tanggalWIB(new Date(t.createdAt)) === dateStr);
    const label =
      dateStr === todayStr ? 'Hari ini' : formatTanggalWIB(`${dateStr}T00:00:00.000Z`);
    return { label, dateStr, txs: dayTxs };
  }, [txs]);

  const dayAgg = useMemo(() => aggregateDay(dayInfo.txs), [dayInfo]);
  const activityRows = useMemo(
    () => buildActivityRows(txs, receipts, users),
    [txs, receipts, users],
  );

  /** Performa staff (BOS): penjualan per staff pada tanggal kerja aktif. */
  const staffPerf = useMemo(() => {
    const byReceipt = new Map(receipts.map((r) => [r.id, r]));
    const map = new Map<string, { nama: string; total: number; count: number }>();
    for (const tx of dayInfo.txs) {
      if (tx.type !== 'sale') continue;
      const receipt = tx.relatedReceiptId ? byReceipt.get(tx.relatedReceiptId) : undefined;
      const key = receipt?.staffId ?? tx.createdBy;
      const nama =
        receipt?.staffNama ?? users.find((u) => u.id === tx.createdBy)?.nama ?? tx.createdBy;
      const cur = map.get(key) ?? { nama, total: 0, count: 0 };
      cur.total += tx.saleTotal ?? 0;
      cur.count += 1;
      map.set(key, cur);
    }
    const rows = [...map.values()].sort((a, b) => b.total - a.total);
    return {
      rows,
      max: rows[0]?.total ?? 0,
      total: rows.reduce((s, r) => s + r.total, 0),
    };
  }, [dayInfo, receipts, users]);

  /** Antrian verifikasi (BOS): nota dengan verificationStatus 'belum_diverifikasi'. */
  const pendingReceipts = useMemo(
    () =>
      receipts
        .filter((r) => r.verificationStatus === 'belum_diverifikasi')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id)),
    [receipts],
  );

  /**
   * Verifikasi dari antrian dashboard — logika SAMA dengan handleVerify di
   * app/nota/[id]/page.tsx (update verificationStatus + verifiedBy/At +
   * audit 'receipt.verify'; TIDAK menyentuh ledger).
   */
  const handleVerifyQueue = useCallback(
    async (accept: boolean, receipt: ReceiptRecord) => {
      if (role !== 'BOS' || verifying) return;
      if (!accept && !fixNote.trim()) {
        pushRef.current('Tulis alasan / catatan perbaikan dulu.', 'error');
        return;
      }
      setVerifying(true);
      try {
        const now = new Date().toISOString();
        const before = JSON.stringify({ verificationStatus: receipt.verificationStatus });
        const after = JSON.stringify({
          verificationStatus: accept ? 'diterima' : 'perlu_perbaikan',
          verifiedBy: user?.nama ?? '',
          verifiedAt: now,
        });
        await db.receipts.update(receipt.id, {
          verificationStatus: accept ? 'diterima' : 'perlu_perbaikan',
          verifiedBy: user?.nama ?? '',
          verifiedAt: now,
          verificationNote: accept ? receipt.verificationNote : fixNote.trim(),
          updatedAt: now,
        });
        await logAudit('receipt.verify', 'receipt', user?.id ?? '', {
          entitasId: receipt.id,
          detail: accept
            ? `Bos menerima nota ${receipt.nomor}`
            : `Bos meminta perbaikan nota ${receipt.nomor}: ${fixNote.trim()}`,
          before,
          after,
          isDemo: receipt.isDemo,
        });
        setReceipts((prev) =>
          prev.map((r) =>
            r.id === receipt.id
              ? {
                  ...r,
                  verificationStatus: accept ? 'diterima' : 'perlu_perbaikan',
                  verifiedBy: user?.nama ?? '',
                  verifiedAt: now,
                  verificationNote: accept ? r.verificationNote : fixNote.trim(),
                  updatedAt: now,
                }
              : r,
          ),
        );
        setFixTarget(null);
        setFixNote('');
        pushRef.current(
          accept ? 'Nota diterima.' : 'Nota dikembalikan untuk diperbaiki.',
          'success',
        );
      } catch {
        pushRef.current('Gagal menyimpan verifikasi.', 'error');
      } finally {
        setVerifying(false);
      }
    },
    [role, verifying, fixNote, user],
  );

  /** Data staff: HANYA milik user saat ini (staffId / createdBy == user.id). */
  const myId = user?.id ?? '';
  const myReceipts = useMemo(
    () =>
      receipts
        .filter((r) => r.staffId === myId)
        .sort((a, b) => b.tanggal.localeCompare(a.tanggal) || b.id.localeCompare(a.id)),
    [receipts, myId],
  );
  const myDayAgg = useMemo(() => {
    const byReceipt = new Map(receipts.map((r) => [r.id, r]));
    const mine = dayInfo.txs.filter((tx) => {
      const receipt = tx.relatedReceiptId ? byReceipt.get(tx.relatedReceiptId) : undefined;
      return receipt?.staffId === myId || tx.createdBy === myId;
    });
    return aggregateDay(mine);
  }, [dayInfo, receipts, myId]);
  const myActivityRows = useMemo(
    () => activityRows.filter((r) => r.staffId === myId || r.createdBy === myId),
    [activityRows, myId],
  );

  const openPinPad = useCallback(() => {
    if (getCurrentUser().role === 'BOS') {
      pushRef.current('Anda sudah dalam Mode Bos', 'info');
      return;
    }
    setPinOpen(true);
  }, []);

  // Shortcut tersembunyi: AppShell mengirim event ini saat logo diketuk 3x.
  useEffect(() => {
    const onReq = () => openPinPad();
    window.addEventListener('nota-tj:bos-pin-request', onReq);
    return () => window.removeEventListener('nota-tj:bos-pin-request', onReq);
  }, [openPinPad]);

  const handlePinSuccess = useCallback(() => {
    setPinOpen(false);
    const u = getCurrentUser();
    setRole('BOS');
    setUser(getCurrentUser());
    logAudit('auth.mode_bos', 'user', u.id, { detail: 'Masuk Mode Bos via PIN' }).catch(
      () => undefined,
    );
    // Beri tahu AppShell (tanpa reload): Nav + dashboard berganti ke BOS.
    window.dispatchEvent(
      new CustomEvent('nota-tj:role-changed', { detail: { role: 'BOS' as Role } }),
    );
    pushRef.current('Mode Bos aktif', 'success');
  }, []);

  const exitBoss = useCallback(() => {
    const u = getCurrentUser();
    setRole('STAFF');
    setUser(getCurrentUser());
    logAudit('auth.mode_bos_keluar', 'user', u.id, { detail: 'Keluar Mode Bos' }).catch(
      () => undefined,
    );
    // Beri tahu AppShell (tanpa reload): Nav + dashboard kembali ke STAFF.
    window.dispatchEvent(
      new CustomEvent('nota-tj:role-changed', { detail: { role: 'STAFF' as Role } }),
    );
    pushRef.current('Kembali ke Mode Staff', 'success');
  }, []);

  // Pengganti logo di HP: bottom nav tidak punya logo, jadi judul bisa diketuk 3x.
  const handleTitleTap = () => {
    if (role !== 'STAFF') return;
    // Jendela 2500 ms (lib/tripleTap): ketukan tempo normal tetap terhitung.
    titleTapsRef.current = recordTap(titleTapsRef.current, Date.now());
    if (isTripleTap(titleTapsRef.current)) {
      titleTapsRef.current = [];
      openPinPad();
    }
  };

  const header = (
    <header>
      {/* flex-wrap: di HP 390px tombol "Keluar Mode Bos" turun ke baris
          berikutnya, bukan ter-clip; judul "Nota TJ" tidak wrap 2 baris. */}
      <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 8 }}>
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title" onClick={handleTitleTap} style={{ whiteSpace: 'nowrap' }}>
            Nota TJ
          </h1>
          <p className="page-sub">
            store cash app · {role === 'BOS' ? 'Mode Bos' : 'Staff'} · {user?.nama ?? ''}
            {role === 'BOS' ? '' : ''}
          </p>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flex: 'none', flexWrap: 'wrap', justifyContent: 'flex-end' }}>
          <DemoBadge isDemo={isDemo} />
          {role === 'BOS' ? (
            <>
              <Badge tone="success">Mode Bos</Badge>
              <Btn variant="ghost" onClick={exitBoss}>
                <LogOut size={16} /> Keluar Mode Bos
              </Btn>
            </>
          ) : (
            <>
              {user?.fotoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={user.fotoUrl}
                  alt={user.nama}
                  style={{ ...avatarStyle, objectFit: 'cover' }}
                />
              ) : (
                <span style={avatarStyle}>{initials(user?.nama ?? '?')}</span>
              )}
              <div style={{ textAlign: 'right' }}>
                <div style={{ fontWeight: 800 }}>{user?.nama ?? ''}</div>
                <Badge tone="success">Staff</Badge>
              </div>
            </>
          )}
        </div>
      </div>
    </header>
  );

  if (loading || !balances) {
    return (
      <div className="stack">
        {header}
        <Skeleton className="hero-card" />
        <div className="grid-cards">
          <Skeleton />
          <Skeleton />
          <Skeleton />
          <Skeleton />
        </div>
        <p className="muted">Memuat kas toko…</p>
        <Toast toasts={toasts} />
      </div>
    );
  }

  if (error) {
    return (
      <div className="stack">
        {header}
        <GlassCard>
          <p style={{ color: '#f87171', fontWeight: 700 }}>Gagal memuat dashboard: {error}</p>
        </GlassCard>
        <Btn variant="primary" onClick={() => window.location.reload()}>
          Muat Ulang
        </Btn>
        <Toast toasts={toasts} />
      </div>
    );
  }

  return (
    <div className="stack">
      {header}

      {role === 'BOS' ? (
        <>
          <GlassCard accent className="hero-card">
            <span className="hero-label">
              <Wallet size={15} /> Total Uang di Toko
            </span>
            <div className="hero-value">
              <AnimatedNumber value={balances.totalToko} />
            </div>
            <p className="muted">
              Penjualan {dayInfo.label} {formatIDR(dayAgg.totalPenjualan)} ·{' '}
              {dayAgg.jumlahTransaksi} transaksi
            </p>
            {isDemo ? (
              <p className="muted" style={{ fontSize: 13 }}>
                Data demo — skenario Rp960.000.
              </p>
            ) : null}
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
                <PiggyBank size={15} /> Kas Kecil
              </span>
              <div className="stat-value">{formatIDR(balances.kecil)}</div>
            </GlassCard>
            <GlassCard className="stat-card">
              <span className="stat-label">
                <HandCoins size={15} /> Sudah ke Bos
              </span>
              <div className="stat-value">{formatIDR(balances.totalKeBos)}</div>
            </GlassCard>
          </div>

          <div className="grid-cards">
            <GlassCard className="stat-card">
              {/* Label dipendekkan + nowrap agar tidak wrap 2 baris di tablet 820px (grid 4 kolom). */}
              <span className="stat-label" style={{ whiteSpace: 'nowrap' }}>
                <Banknote size={15} /> Tunai {dayInfo.label}
              </span>
              <div className="stat-value">{formatIDR(dayAgg.totalTunai)}</div>
            </GlassCard>
            <GlassCard className="stat-card">
              <span className="stat-label">
                <Landmark size={15} /> Transfer {dayInfo.label}
              </span>
              <div className="stat-value">{formatIDR(dayAgg.totalTransfer)}</div>
            </GlassCard>
            <GlassCard className="stat-card">
              <span className="stat-label">
                <QrCode size={15} /> QRIS {dayInfo.label}
              </span>
              <div className="stat-value">{formatIDR(dayAgg.totalQris)}</div>
            </GlassCard>
            <GlassCard className="stat-card">
              <span className="stat-label">
                <FileText size={15} /> Pengeluaran {dayInfo.label}
              </span>
              <div className="stat-value">{formatIDR(dayAgg.totalPengeluaran)}</div>
            </GlassCard>
          </div>
          <p className="muted" style={{ fontSize: 13 }}>
            Kembalian ke pelanggan {dayInfo.label}: {formatIDR(dayAgg.totalKembalianPelanggan)} ·
            Jumlah transaksi {dayInfo.label}: {dayAgg.jumlahTransaksi}
          </p>

          <section>
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <h2 className="section-title">
                <Camera size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Antrian Verifikasi — Menunggu ({pendingReceipts.length})
              </h2>
              <Link href="/nota" className="muted" style={{ fontSize: 13 }}>
                Lihat Semua Nota
              </Link>
            </div>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Nota yang belum diverifikasi — periksa foto asli vs nota digital, lalu Terima
              atau Minta Perbaiki. Verifikasi tidak mengubah kas.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
              {pendingReceipts.length === 0 ? (
                <p className="muted">Tidak ada nota menunggu verifikasi.</p>
              ) : (
                pendingReceipts.map((r) => {
                  const thumb = pendingImages[r.id];
                  return (
                    <GlassCard key={r.id} className="stat-card">
                      <div
                        className="row"
                        style={{ justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}
                      >
                        <div
                          style={{ display: 'flex', gap: 12, alignItems: 'flex-start', minWidth: 0, flex: 1 }}
                        >
                          {thumb ? (
                            <Link href={`/nota/${r.id}`} style={{ flex: 'none' }}>
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={thumb}
                                alt={`Foto asli nota ${r.nomor}`}
                                style={{
                                  width: 64,
                                  height: 64,
                                  objectFit: 'cover',
                                  borderRadius: 10,
                                  border: '1px solid var(--border)',
                                }}
                              />
                            </Link>
                          ) : (
                            <span
                              style={{
                                width: 64,
                                height: 64,
                                flex: 'none',
                                display: 'grid',
                                placeItems: 'center',
                                borderRadius: 10,
                                background: 'var(--panel-strong)',
                                border: '1px solid var(--border)',
                                color: 'var(--accent)',
                              }}
                            >
                              <Camera size={22} />
                            </span>
                          )}
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 800, fontSize: 14.5 }}>Nota {r.nomor}</div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              {r.staffNama ?? '—'} · {formatTanggalWaktuWIB(r.createdAt)} WIB
                              {r.pelanggan ? ` · ${r.pelanggan}` : ''}
                            </div>
                            <div style={{ fontWeight: 800, fontSize: 16, marginTop: 4 }}>
                              {formatIDR(r.total)}
                            </div>
                            <Badge tone="warning">Belum diverifikasi</Badge>
                          </div>
                        </div>
                        <div
                          style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 'none' }}
                        >
                          <Btn
                            variant="primary"
                            loading={verifying}
                            onClick={() => void handleVerifyQueue(true, r)}
                          >
                            <Check size={16} /> Terima
                          </Btn>
                          <Btn
                            variant="outline"
                            onClick={() => {
                              setFixNote('');
                              setFixTarget(r);
                            }}
                          >
                            <MessageSquareWarning size={16} /> Minta Perbaiki
                          </Btn>
                          <Link href={`/nota/${r.id}`} className="btn btn-ghost">
                            Lihat Detail
                          </Link>
                        </div>
                      </div>
                    </GlassCard>
                  );
                })
              )}
            </div>
          </section>

          <section>
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <h2 className="section-title">
                <Users size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Performa Staff — Penjualan {dayInfo.label}
              </h2>
              <span className="muted" style={{ fontSize: 13 }}>
                {staffPerf.rows.length} staff · total {formatIDR(staffPerf.total)}
              </span>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
              {staffPerf.rows.length === 0 ? (
                <p className="muted">Belum ada penjualan {dayInfo.label.toLowerCase()}.</p>
              ) : (
                staffPerf.rows.map((s) => (
                  <GlassCard key={s.nama} className="stat-card">
                    <div className="row">
                      <span style={avatarStyle}>{initials(s.nama)}</span>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ fontWeight: 800 }}>{s.nama}</div>
                        <div className="muted" style={{ fontSize: 12.5 }}>
                          Penjualan · {s.count} transaksi
                        </div>
                        <div
                          style={{
                            height: 6,
                            borderRadius: 999,
                            background: 'var(--panel-strong)',
                            marginTop: 8,
                            overflow: 'hidden',
                          }}
                        >
                          <div
                            style={{
                              height: '100%',
                              width: `${staffPerf.max ? (s.total / staffPerf.max) * 100 : 0}%`,
                              background: 'var(--accent)',
                              borderRadius: 999,
                            }}
                          />
                        </div>
                      </div>
                      <div style={{ fontWeight: 800, fontSize: 17, flex: 'none' }}>
                        {formatIDR(s.total)}
                      </div>
                    </div>
                  </GlassCard>
                ))
              )}
            </div>
          </section>

          <section>
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <h2 className="section-title">
                <Activity size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Aktivitas Terbaru
              </h2>
              <Link href="/aktivitas" className="muted" style={{ fontSize: 13 }}>
                Lihat Semua
              </Link>
            </div>
            <div style={{ marginTop: 10 }}>
              <ActivityList rows={activityRows.slice(0, 8)} showBalance />
            </div>
          </section>

          <section>
            <h2 className="section-title">
              <FileText size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Laporan
            </h2>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Pantau saja — laporan &amp; rekonsiliasi dihitung dari data yang sama, tanpa
              mengubah kas.
            </p>
            <div className="row" style={{ flexWrap: 'wrap', marginTop: 10 }}>
              <Link href="/laporan" className="btn btn-ghost">
                <FileText size={18} /> Laporan &amp; Rekonsiliasi
              </Link>
              <Link href="/kas" className="btn btn-ghost">
                <Wallet size={18} /> Kas Toko &amp; Riwayat Mutasi
              </Link>
              <Link href="/aktivitas" className="btn btn-ghost">
                <Activity size={18} /> Audit Log
              </Link>
            </div>
          </section>

          {isDemo ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Data demo aktif (skenario Rp960.000). Hapus lewat Pengaturan → Hapus Data Demo.
            </p>
          ) : null}
        </>
      ) : (
        <>
          <GlassCard accent className="hero-card">
            <Link
              href="/scan"
              className="btn btn-primary"
              style={{ width: '100%', padding: '20px', fontSize: 22, borderRadius: 18 }}
            >
              <ScanLine size={28} /> SCAN NOTA
            </Link>
            <p className="muted" style={{ textAlign: 'center', fontSize: 13, marginTop: 10 }}>
              Scan nota pembelian untuk catat transaksi
            </p>
          </GlassCard>

          <GlassCard accent className="hero-card">
            <span className="hero-label">
              <ShoppingCart size={15} /> Penjualan Saya Hari Ini
            </span>
            <div className="hero-value">
              <AnimatedNumber value={myDayAgg.totalPenjualan} />
            </div>
            <p className="muted">
              {myDayAgg.jumlahTransaksi} transaksi · tunai {formatIDR(myDayAgg.totalTunai)} ·
              transfer {formatIDR(myDayAgg.totalTransfer)}
            </p>
            <Badge tone="success">Hanya untuk Anda</Badge>
          </GlassCard>

          <section>
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <h2 className="section-title">Nota Saya</h2>
              <Link href="/nota" className="muted" style={{ fontSize: 13 }}>
                Lihat Semua · {myReceipts.length} nota
              </Link>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginTop: 10 }}>
              {myReceipts.length === 0 ? (
                <p className="muted">Belum ada nota Anda.</p>
              ) : (
                myReceipts.slice(0, 5).map((r) => (
                  <Link key={r.id} href={`/nota/${r.id}`} style={{ textDecoration: 'none' }}>
                    <GlassCard className="stat-card">
                      <div className="row" style={{ justifyContent: 'space-between' }}>
                        <div style={{ display: 'flex', gap: 12, alignItems: 'center', minWidth: 0 }}>
                          <span
                            style={{
                              width: 38,
                              height: 38,
                              flex: 'none',
                              display: 'grid',
                              placeItems: 'center',
                              borderRadius: 12,
                              background: 'var(--panel-strong)',
                              border: '1px solid var(--border)',
                              color: 'var(--accent)',
                            }}
                          >
                            <Receipt size={18} />
                          </span>
                          <div style={{ minWidth: 0 }}>
                            {/* nowrap + ellipsis: nomor nota tidak wrap di tengah angka
                                ("TJ-20261206-0003" tidak terpotong di tengah). */}
                            <div
                              style={{
                                fontWeight: 800,
                                fontSize: 13.5,
                                whiteSpace: 'nowrap',
                                overflow: 'hidden',
                                textOverflow: 'ellipsis',
                              }}
                            >
                              Nota {r.nomor}
                            </div>
                            <div className="muted" style={{ fontSize: 12.5 }}>
                              {formatTanggalWaktuWIB(r.tanggal)} WIB
                              {r.pelanggan ? ` · ${r.pelanggan}` : ''}
                            </div>
                          </div>
                        </div>
                        <div style={{ textAlign: 'right', flex: 'none' }}>
                          <div style={{ fontWeight: 800, fontSize: 16 }}>{formatIDR(r.total)}</div>
                          <Badge
                            tone={
                              r.status === 'lunas'
                                ? 'success'
                                : r.status === 'batal'
                                  ? 'danger'
                                  : 'warning'
                            }
                          >
                            {r.status === 'lunas'
                              ? 'Lunas'
                              : r.status === 'batal'
                                ? 'Batal'
                                : 'Belum Lunas'}
                          </Badge>
                        </div>
                      </div>
                    </GlassCard>
                  </Link>
                ))
              )}
            </div>
          </section>

          <section>
            <div
              className="row"
              style={{ justifyContent: 'space-between', alignItems: 'baseline' }}
            >
              <h2 className="section-title">Aktivitas Saya</h2>
              <Link href="/aktivitas" className="muted" style={{ fontSize: 13 }}>
                Lihat Semua
              </Link>
            </div>
            <div style={{ marginTop: 10 }}>
              <ActivityList rows={myActivityRows.slice(0, 5)} showBalance={false} />
            </div>
          </section>

          <section>
            <h2 className="section-title">Aksi Cepat</h2>
            <div className="row" style={{ flexWrap: 'wrap', marginTop: 10 }}>
              <Link href="/penjualan" className="btn btn-ghost">
                <ShoppingCart size={18} /> Catat Penjualan
              </Link>
              <Link href="/nota" className="btn btn-ghost">
                <Receipt size={18} /> Nota Saya
              </Link>
            </div>
          </section>

          {isDemo ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Data demo aktif. Total uang toko hanya terlihat oleh Bos.
            </p>
          ) : (
            <p className="muted" style={{ fontSize: 13 }}>
              Total uang toko hanya terlihat oleh Bos.
            </p>
          )}
        </>
      )}

      <Modal
        open={fixTarget !== null}
        onClose={() => setFixTarget(null)}
        title={fixTarget ? `Minta Perbaiki Nota ${fixTarget.nomor}` : 'Minta Perbaiki Nota'}
      >
        <div className="stack">
          <p className="muted" style={{ fontSize: 14 }}>
            Tulis alasan / catatan perbaikan untuk staff. Nota akan berstatus{' '}
            <strong>Perlu Perbaikan</strong>. Ledger tidak berubah.
          </p>
          <label className="field">
            <span className="field-label">Alasan / catatan *</span>
            <textarea
              className="input"
              rows={4}
              value={fixNote}
              onChange={(e) => setFixNote(e.target.value)}
              placeholder="Contoh: harga baris 1 salah, tolong cek ulang foto asli…"
            />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => setFixTarget(null)}>
              Batal
            </Btn>
            <Btn
              variant="primary"
              loading={verifying}
              disabled={!fixNote.trim()}
              onClick={() => fixTarget && void handleVerifyQueue(false, fixTarget)}
            >
              Kirim Perbaikan
            </Btn>
          </div>
        </div>
      </Modal>

      <PinPad open={pinOpen} onClose={() => setPinOpen(false)} onSuccess={handlePinSuccess} />
      <Toast toasts={toasts} />
    </div>
  );
}
