'use client';
/**
 * app/pengeluaran/page.tsx — Pengeluaran (B4).
 * Form pengeluaran operasional + daftar pengeluaran + total hari ini.
 * Semua perubahan uang WAJIB via applyExpense + addRecord (idempotencyKey)
 * + logAudit + modal konfirmasi + tombol disabled saat menyimpan.
 *
 * Dengan data demo: pengeluaran operasional Rp35.000 ("Belanja perlengkapan
 * toko") tampil di daftar, dan total toko akhir tetap Rp960.000.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, Receipt, ShieldAlert, Wallet } from 'lucide-react';
import { ALLOWED_IMAGE_MIME, MAX_IMAGE_BYTES, addRecord, db, logAudit, newId } from '@/lib/db';
import { applyExpense, computeAccountBalances, computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB, tanggalWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, CashTransaction } from '@/lib/types';
import { Badge, Btn, GlassCard, Modal, MoneyInput, Skeleton, TextInput, Toast, useToast } from '@/components/ui';

const ACCOUNT_LABEL: Record<CashAccount, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};

const KATEGORI = [
  'Belanja perlengkapan toko',
  'Listrik & air',
  'Transportasi',
  'Makan & minum',
  'Perawatan toko',
  'Lainnya',
] as const;

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

async function compressImage(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const maxSide = 1600;
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas tidak tersedia di browser ini');
  ctx.drawImage(bitmap, 0, 0, w, h);
  return canvas.toDataURL('image/jpeg', 0.8);
}

interface PendingExpense {
  amount: number;
  account: CashAccount;
  kategori: string;
  keperluan: string;
  tanggal: string;
  catatan: string;
  buktiDataUrl: string | null;
}

export default function PengeluaranPage() {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [expenses, setExpenses] = useState<CashTransaction[]>([]);
  const [proofs, setProofs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState('');
  // Peran: STAFF hanya melihat pengeluarannya SENDIRI (bukan semua staff)
  // dan TIDAK melihat saldo kas / total uang toko (keputusan user 10:53).
  const [userId, setUserId] = useState('');
  const [isBoss, setIsBoss] = useState(false);
  // user id -> nama, untuk menampilkan nama pencatat (createdBy kini id).
  const [userNames, setUserNames] = useState<Record<string, string>>({});

  /** Milik user saat ini — cocok id, atau nama (record lama yang createdBy-nya masih nama). */
  const isMine = (createdBy: string) =>
    createdBy === userId || (userName !== '' && createdBy === userName);

  const [keperluan, setKeperluan] = useState('');
  const [amount, setAmount] = useState(0);
  const [kategori, setKategori] = useState<string>(KATEGORI[0] ?? 'Lainnya');
  const [account, setAccount] = useState<CashAccount>('utama');
  const [tanggal, setTanggal] = useState(() => toLocalInput(new Date()));
  const [catatan, setCatatan] = useState('');
  const [buktiDataUrl, setBuktiDataUrl] = useState<string | null>(null);
  const [buktiName, setBuktiName] = useState('');
  const [pending, setPending] = useState<PendingExpense | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { toasts, push } = useToast();

  const load = async () => {
    const txs = await db.cashTransactions.toArray();
    setBalances(computeBalances(txs));
    const exps = txs
      .filter((t) => t.type === 'expense')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    setExpenses(exps);
    const proofMap: Record<string, string> = {};
    // Bukti foto kini menempel di field `buktiFotoUrl` pada record Expense
    // (bukan lagi tabel receiptImages) — petakan via cashTransactionId.
    const expRows = await db.expenses.toArray();
    for (const row of expRows) {
      if (row.cashTransactionId && row.buktiFotoUrl) {
        proofMap[row.cashTransactionId] = row.buktiFotoUrl;
      }
    }
    setProofs(proofMap);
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
      } catch {
        push('Gagal memuat pengeluaran', 'error');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const todayWib = tanggalWIB(new Date());
  // STAFF: total dihitung HANYA dari pengeluarannya sendiri; BOS: semua staff.
  const visibleExpenses = isBoss ? expenses : expenses.filter((t) => isMine(t.createdBy));
  const totalHariIni = visibleExpenses
    .filter((t) => tanggalWIB(new Date(t.createdAt)) === todayWib)
    .reduce((sum, t) => sum + Math.abs(t.amount), 0);
  const totalSemua = visibleExpenses.reduce((sum, t) => sum + Math.abs(t.amount), 0);

  const onFileChange = async (file: File | undefined) => {
    if (!file) return;
    if (!ALLOWED_IMAGE_MIME.includes(file.type as (typeof ALLOWED_IMAGE_MIME)[number])) {
      push('Foto harus JPG, PNG, atau WEBP', 'error');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      push('Foto maksimal 10 MB', 'error');
      return;
    }
    try {
      setBuktiDataUrl(await compressImage(file));
      setBuktiName(file.name);
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal memproses foto', 'error');
    }
  };

  const openConfirm = () => {
    if (!keperluan.trim()) {
      push('Keperluan wajib diisi', 'error');
      return;
    }
    if (!amount || amount <= 0) {
      push('Nominal harus lebih dari Rp0', 'error');
      return;
    }
    if (balances && amount > balances[account]) {
      // Pesan untuk staff tanpa angka saldo (saldo kas hanya untuk Bos).
      push(
        isBoss
          ? `Saldo ${ACCOUNT_LABEL[account]} tidak cukup (${formatIDR(balances[account])})`
          : 'Saldo kas tidak cukup untuk nominal ini',
        'error',
      );
      return;
    }
    setPending({
      amount,
      account,
      kategori,
      keperluan: keperluan.trim(),
      tanggal,
      catatan: catatan.trim(),
      buktiDataUrl,
    });
  };

  const confirmSave = async () => {
    if (!pending || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const txs = await db.cashTransactions.toArray();
      const current = computeAccountBalances(txs);
      const fullCatatan = pending.catatan
        ? `${pending.keperluan} — ${pending.catatan}`
        : pending.keperluan;
      const built = applyExpense(current, {
        account: pending.account,
        amount: pending.amount,
        kategori: pending.kategori,
        catatan: fullCatatan,
      });
      const now = new Date(pending.tanggal).toISOString();
      // createdBy = user ID (kontrak lib/types: "user id") — agar filter
      // "pengeluaran saya sendiri" bekerja; nama hanya untuk tampilan.
      const createdBy = userId || getCurrentUser().id;
      const txId = newId('tx');
      await addRecord('cashTransactions', {
        ...built,
        id: txId,
        idempotencyKey: `tx_exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await addRecord('expenses', {
        id: newId('exp'),
        idempotencyKey: `exp_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount: pending.amount,
        account: pending.account,
        kategori: pending.kategori,
        catatan: fullCatatan,
        cashTransactionId: txId,
        buktiFotoUrl: pending.buktiDataUrl ?? undefined,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await logAudit('expense.create', 'cash_transaction', createdBy, {
        entitasId: txId,
        detail: `Pengeluaran ${pending.kategori} ${formatIDR(pending.amount)} dari ${ACCOUNT_LABEL[pending.account]} — ${fullCatatan}`,
        before: JSON.stringify({ [pending.account]: current[pending.account] }),
        after: JSON.stringify({ [pending.account]: current[pending.account] - pending.amount }),
      });
      push('Pengeluaran berhasil dicatat', 'success');
      setPending(null);
      setKeperluan('');
      setAmount(0);
      setCatatan('');
      setBuktiDataUrl(null);
      setBuktiName('');
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan pengeluaran', 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loading || !balances) {
    return (
      <div className="stack">
        <h1 className="page-title">Pengeluaran</h1>
        <Skeleton className="hero-card" />
        <p className="muted">Memuat pengeluaran…</p>
      </div>
    );
  }

  // BOS monitoring-only (rombak 6 Des 2026): bos TIDAK melakukan
  // operasional — tidak mencatat pengeluaran. Pengeluaran dipantau lewat
  // dashboard, /kas, dan /laporan.
  if (isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Pengeluaran</h1>
          <p className="page-sub">Catat uang yang keluar untuk keperluan toko, lengkap dengan bukti foto.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya staff — Mode Bos hanya memantau, tidak mencatat pengeluaran.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Pengeluaran dicatat oleh staff. Bos memantau lewat dashboard, Kas Toko, dan Laporan.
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
        <h1 className="page-title">Pengeluaran</h1>
        <p className="page-sub">Catat uang yang keluar untuk keperluan toko, lengkap dengan bukti foto.</p>
      </header>

      <Toast toasts={toasts} />

      <div className="grid-cards">
        <GlassCard className="stat-card">
          <span className="stat-label">
            <Receipt size={15} /> Total Pengeluaran Hari Ini
          </span>
          <div className="stat-value">{formatIDR(totalHariIni)}</div>
        </GlassCard>
        <GlassCard className="stat-card">
          <span className="stat-label">Total Semua Pengeluaran</span>
          <div className="stat-value">{formatIDR(totalSemua)}</div>
        </GlassCard>
        {/* Kartu Total Uang di Toko + saldo kas HANYA untuk Bos. */}
        {isBoss ? (
          <GlassCard className="stat-card">
            <span className="stat-label">
              <Wallet size={15} /> Total Uang di Toko
            </span>
            <div className="stat-value">{formatIDR(balances.totalToko)}</div>
            <p className="muted">Kas utama {formatIDR(balances.utama)}</p>
          </GlassCard>
        ) : null}
      </div>

      <GlassCard>
        <h2 className="section-title">Catat Pengeluaran Baru</h2>
        <div className="stack" style={{ marginTop: 12 }}>
          <TextInput
            label="Keperluan"
            value={keperluan}
            onChange={(e) => setKeperluan(e.target.value)}
            placeholder="cth. Beli kantong plastik"
          />
          <MoneyInput label="Nominal" value={amount} onChange={setAmount} />
          <label className="field">
            <span className="field-label">Kategori</span>
            <select
              className="input"
              value={kategori}
              onChange={(e) => setKategori(e.target.value)}
            >
              {KATEGORI.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span className="field-label">Sumber kas</span>
            <select
              className="input"
              value={account}
              onChange={(e) => setAccount(e.target.value as CashAccount)}
            >
              {/* Saldo per akun hanya tampil untuk Bos. */}
              <option value="utama">
                {isBoss ? `Kas Utama (${formatIDR(balances.utama)})` : 'Kas Utama'}
              </option>
              <option value="kecil">
                {isBoss ? `Kas Kecil (${formatIDR(balances.kecil)})` : 'Kas Kecil'}
              </option>
            </select>
          </label>
          <TextInput
            label="Tanggal & waktu"
            type="datetime-local"
            value={tanggal}
            onChange={(e) => setTanggal(e.target.value)}
          />
          <TextInput label="Dicatat oleh" value={userName} disabled />
          <TextInput
            label="Catatan (opsional)"
            value={catatan}
            onChange={(e) => setCatatan(e.target.value)}
            placeholder="Keterangan tambahan"
          />
          <label className="field">
            <span className="field-label">Bukti foto (opsional, maks 10 MB, JPG/PNG/WEBP)</span>
            <input
              ref={fileRef}
              className="input"
              type="file"
              accept="image/jpeg,image/png,image/webp"
              onChange={(e) => void onFileChange(e.target.files?.[0])}
            />
          </label>
          {buktiDataUrl ? (
            <div className="row" style={{ gap: 10, alignItems: 'center' }}>
              <img
                src={buktiDataUrl}
                alt="Bukti foto"
                style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8 }}
              />
              <span className="muted" style={{ fontSize: 13 }}>
                {buktiName}
              </span>
              <Btn
                variant="ghost"
                onClick={() => {
                  setBuktiDataUrl(null);
                  setBuktiName('');
                  if (fileRef.current) fileRef.current.value = '';
                }}
              >
                Hapus foto
              </Btn>
            </div>
          ) : null}
          <Btn onClick={openConfirm} disabled={saving || amount <= 0}>
            <Camera size={16} /> Periksa &amp; Simpan
          </Btn>
        </div>
      </GlassCard>

      <section>
        <h2 className="section-title">Daftar Pengeluaran{isBoss ? '' : ' Saya'}</h2>
        {visibleExpenses.length === 0 ? (
          <GlassCard>
            <p className="muted">Belum ada pengeluaran.</p>
          </GlassCard>
        ) : (
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>
            {visibleExpenses.map((t) => {
              const proofUrl = proofs[t.id];
              return (
                <GlassCard key={t.id}>
                  <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <div>
                      <div className="row" style={{ gap: 8, alignItems: 'center' }}>
                        <Badge tone="danger">{t.kategori ?? 'Pengeluaran'}</Badge>
                        {t.account ? (
                          <span className="muted" style={{ fontSize: 13 }}>
                            {ACCOUNT_LABEL[t.account]}
                          </span>
                        ) : null}
                        {proofUrl ? <Badge tone="success">Bukti terlampir</Badge> : null}
                      </div>
                      <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>{t.catatan ?? t.kategori ?? '-'}</p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        {formatTanggalWaktuWIB(t.createdAt)} WIB · oleh {userNames[t.createdBy] ?? t.createdBy}
                      </p>
                      {proofUrl ? (
                        <a href={proofUrl} target="_blank" rel="noreferrer">
                          <img
                            src={proofUrl}
                            alt="Bukti pengeluaran"
                            style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 8, marginTop: 6 }}
                          />
                        </a>
                      ) : null}
                    </div>
                    <div style={{ fontWeight: 700, color: '#f87171', whiteSpace: 'nowrap' }}>
                      −{formatIDR(Math.abs(t.amount))}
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
        title="Periksa Sebelum Disimpan"
      >
        {pending ? (
          <div className="stack">
            <p>
              Pengeluaran <b>{formatIDR(pending.amount)}</b> dari{' '}
              <b>{ACCOUNT_LABEL[pending.account]}</b>
            </p>
            <p className="muted">
              Keperluan: {pending.keperluan}
              <br />
              Kategori: {pending.kategori}
              <br />
              Tanggal: {formatTanggalWaktuWIB(new Date(pending.tanggal).toISOString())} WIB
              <br />
              Oleh: {userName}
              {pending.catatan ? (
                <>
                  <br />
                  Catatan: {pending.catatan}
                </>
              ) : null}
            </p>
            {/* Saldo sesudah + total toko HANYA untuk Bos. */}
            {isBoss ? (
              <p className="muted">
                Saldo {ACCOUNT_LABEL[pending.account]} sesudah: {formatIDR(balances[pending.account] - pending.amount)}
                <br />
                Total uang di toko sesudah: {formatIDR(balances.totalToko - pending.amount)}
                {pending.buktiDataUrl ? (
                  <>
                    <br />
                    Bukti foto terlampir.
                  </>
                ) : null}
              </p>
            ) : pending.buktiDataUrl ? (
              <p className="muted">Bukti foto terlampir.</p>
            ) : null}
            {pending.buktiDataUrl ? (
              <img
                src={pending.buktiDataUrl}
                alt="Bukti foto"
                style={{ width: '100%', maxHeight: 220, objectFit: 'contain', borderRadius: 8 }}
              />
            ) : null}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn variant="ghost" onClick={() => setPending(null)} disabled={saving}>
                Batal
              </Btn>
              <Btn onClick={() => void confirmSave()} loading={saving}>
                <Receipt size={16} /> Ya, Simpan
              </Btn>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
