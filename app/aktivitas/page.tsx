'use client';
/**
 * app/aktivitas/page.tsx — seluruh aktivitas toko.
 *
 * Gabungan transaksi ledger + audit log, terurut terbaru dulu, dengan saldo
 * sebelum & sesudah (running balance dari lib/reports.buildActivityFeed).
 * Filter: kategori, pengguna, tanggal. BOS melihat semua; STAFF melihat
 * HANYA aktivitasnya sendiri — termasuk entri audit (kind === 'audit')
 * dan TANPA baris saldo berjalan total toko.
 */
import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Banknote,
  FileText,
  HandCoins,
  ShieldCheck,
  ShoppingCart,
  Undo2,
  Wallet,
} from 'lucide-react';
import { db } from '@/lib/db';
import { buildActivityFeed, categoryLabel, type ActivityCategory, type ActivityEntry } from '@/lib/reports';
import { getCurrentUser } from '@/lib/auth';
import { formatIDR, formatTanggalWaktuWIB, tanggalWIB } from '@/lib/format';
import { GlassCard, TextInput } from '@/components/ui';
import type { AuditLog, CashTransaction, User } from '@/lib/types';

const CATEGORY_ICON: Record<ActivityCategory, React.ReactNode> = {
  sale: <ShoppingCart size={18} />,
  expense: <ArrowUpRight size={18} />,
  transfer_internal: <ArrowLeftRight size={18} />,
  handover: <HandCoins size={18} />,
  handover_cancel: <Undo2 size={18} />,
  opening: <Wallet size={18} />,
  cash_in: <ArrowDownLeft size={18} />,
  cash_out: <ArrowUpRight size={18} />,
  audit: <ShieldCheck size={18} />,
};

const CATEGORY_FILTERS: { key: '' | ActivityCategory; label: string }[] = [
  { key: '', label: 'Semua kategori' },
  { key: 'sale', label: 'Penjualan' },
  { key: 'expense', label: 'Pengeluaran' },
  { key: 'transfer_internal', label: 'Pindah Dana' },
  { key: 'handover', label: 'Ke Bos' },
  { key: 'handover_cancel', label: 'Batal Serah' },
  { key: 'opening', label: 'Saldo Awal' },
  { key: 'cash_in', label: 'Pemasukan Lain' },
  { key: 'cash_out', label: 'Pengambilan Lain' },
  { key: 'audit', label: 'Aktivitas Sistem' },
];

export default function AktivitasPage() {
  const [loading, setLoading] = useState(true);
  const [entries, setEntries] = useState<ActivityEntry[]>([]);
  const [users, setUsers] = useState<User[]>([]);
  const [userMap, setUserMap] = useState<Record<string, string>>({});
  const [isBoss, setIsBoss] = useState(false);
  const [myId, setMyId] = useState('');
  const [myName, setMyName] = useState('');

  /** Milik user saat ini — cocok id, atau nama (record lama yang createdBy-nya masih nama). */
  const isMine = (createdBy: string) =>
    createdBy === myId || (myName !== '' && createdBy === myName);
  const [kategori, setKategori] = useState<'' | ActivityCategory>('');
  const [userId, setUserId] = useState('');
  const [tanggal, setTanggal] = useState('');

  useEffect(() => {
    const me = getCurrentUser();
    setIsBoss(me.role === 'BOS');
    setMyId(me.id);
    setMyName(me.nama);
    // Staff: dropdown "Pengguna" hanya berisi dirinya — pilih dirinya
    // langsung agar tidak tampak kosong (filter milik-sendiri tetap jalan).
    if (me.role !== 'BOS') setUserId(me.id);
    (async () => {
      const [txs, audits, us] = await Promise.all([
        db.cashTransactions.toArray(),
        db.auditLogs.toArray(),
        db.users.toArray(),
      ]);
      setUsers(us);
      const map: Record<string, string> = {};
      for (const u of us) map[u.id] = u.nama;
      setUserMap(map);
      setEntries(buildActivityFeed(txs as CashTransaction[], audits as AuditLog[]));
      setLoading(false);
    })().catch(() => setLoading(false));
  }, []);

  const filtered = useMemo(() => {
    return entries.filter((e) => {
      // KRITIS: staff hanya melihat entri miliknya sendiri — SEMUA kind,
      // termasuk audit (sebelumnya hanya kind === 'tx' yang difilter, jadi
      // entri audit staff lain + detail kas toko bocor ke staff).
      if (!isBoss && !isMine(e.createdBy)) return false;
      if (kategori && e.kategori !== kategori) return false;
      // Filter "Pengguna" hanya berlaku untuk Bos — staff sudah dibatasi
      // ke entrinya sendiri oleh isMine di atas (termasuk record lama yang
      // createdBy-nya masih nama, bukan id).
      if (userId && isBoss && e.createdBy !== userId) return false;
      if (tanggal && tanggalWIB(new Date(e.createdAt)) !== tanggal) return false;
      return true;
    });
  }, [entries, kategori, userId, tanggal, isBoss, myId, myName]);

  const namaUser = (id: string) => userMap[id] ?? id;

  if (loading) {
    return (
      <div className="stack">
        <h1 className="page-title">Aktivitas</h1>
        <p className="muted">Memuat aktivitas…</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Aktivitas</h1>
        <p className="page-sub">
          Semua transaksi ledger + audit log · {filtered.length} entri
          {isBoss ? '' : ' · staff hanya melihat aktivitasnya sendiri'}
        </p>
      </header>

      <GlassCard className="hero-card">
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <label className="field" style={{ minWidth: 180 }}>
            <span className="field-label">Kategori</span>
            <select className="input" value={kategori} onChange={(e) => setKategori(e.target.value as '' | ActivityCategory)}>
              {CATEGORY_FILTERS.map((c) => (
                <option key={c.key} value={c.key}>{c.label}</option>
              ))}
            </select>
          </label>
          <label className="field" style={{ minWidth: 180 }}>
            <span className="field-label">Pengguna</span>
            <select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}>
              {/* STAFF: dropdown hanya menampilkan dirinya sendiri. */}
              {isBoss ? <option value="">Semua pengguna</option> : null}
              {isBoss ? (
                users.map((u) => (
                  <option key={u.id} value={u.id}>{u.nama} ({u.role})</option>
                ))
              ) : (
                <option value={myId}>{myName} (STAFF)</option>
              )}
            </select>
          </label>
          <TextInput label="Tanggal" type="date" value={tanggal} onChange={(e) => setTanggal(e.target.value)} />
          {tanggal ? (
            <button className="btn btn-ghost" style={{ alignSelf: 'flex-end' }} onClick={() => setTanggal('')}>
              Hapus tanggal
            </button>
          ) : null}
        </div>
      </GlassCard>

      {filtered.length === 0 ? (
        <GlassCard className="hero-card">
          <p className="muted row"><Activity size={18} /> Tidak ada aktivitas yang cocok dengan filter.</p>
        </GlassCard>
      ) : (
        <div className="stack">
          {filtered.map((e) => (
            <GlassCard key={`${e.kind}-${e.id}`} className="stat-card">
              <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <div className="row" style={{ alignItems: 'flex-start' }}>
                  <span className="logo-icon" style={{ width: 38, height: 38 }}>{CATEGORY_ICON[e.kategori]}</span>
                  <div>
                    <div style={{ fontWeight: 700 }}>{e.label}</div>
                    <div className="muted" style={{ fontSize: 13 }}>
                      {categoryLabel(e.kategori)} · {formatTanggalWaktuWIB(e.createdAt)} WIB · {namaUser(e.createdBy)}
                    </div>
                    {e.detail ? <div className="muted" style={{ fontSize: 13, marginTop: 2 }}>{e.detail}</div> : null}
                    {/* Baris saldo berjalan total toko HANYA untuk Bos. */}
                    {isBoss && e.kind === 'tx' && e.saldoSebelum !== undefined && e.saldoSesudah !== undefined ? (
                      <div className="muted" style={{ fontSize: 13, marginTop: 4 }}>
                        Saldo toko: {formatIDR(e.saldoSebelum)} → {formatIDR(e.saldoSesudah)}
                      </div>
                    ) : null}
                  </div>
                </div>
                <div style={{ textAlign: 'right', flex: 'none' }}>
                  {e.kind === 'tx' ? (
                    <div
                      style={{
                        fontWeight: 800,
                        fontSize: 16,
                        color: e.nominal > 0 ? 'var(--accent)' : e.nominal < 0 ? 'var(--danger)' : 'var(--text-muted)',
                      }}
                    >
                      {e.nominal > 0 ? '+' : ''}{e.nominal === 0 ? 'Rp 0' : formatIDR(e.nominal)}
                    </div>
                  ) : (
                    <div style={{ fontWeight: 700, fontSize: 14, color: 'var(--text-muted)' }}>
                      <FileText size={15} style={{ verticalAlign: -2 }} /> {e.status}
                    </div>
                  )}
                  <div className="muted" style={{ fontSize: 12, marginTop: 2 }}>{e.status}</div>
                </div>
              </div>
            </GlassCard>
          ))}
        </div>
      )}

      {/* Penjelasan running balance hanya relevan untuk Bos (staff tidak melihat saldo). */}
      {isBoss ? (
        <p className="muted" style={{ fontSize: 13 }}>
          <Banknote size={14} style={{ verticalAlign: -2 }} /> Saldo sebelum/sesudah dihitung dari urutan transaksi
          (running balance total toko). Pindah dana tidak mengubah total toko; penjualan transfer/QRIS tidak menambah kas fisik.
        </p>
      ) : null}
    </div>
  );
}
