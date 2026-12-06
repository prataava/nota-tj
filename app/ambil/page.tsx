'use client';
/**
 * app/ambil/page.tsx — Ambil Uang (B4).
 * Pengambilan kas dari toko. Semua perubahan uang WAJIB via ledger +
 * addRecord (idempotencyKey) + logAudit + modal konfirmasi + tombol
 * disabled saat menyimpan (cegah double-submit).
 *
 * - Kategori "Pengambilan oleh bos" dicatat sebagai HANDOVER (penyerahan
 *   ke bos) via applyHandover.
 * - Kategori "Penggantian uang kembalian" dicatat sebagai TRANSFER INTERNAL
 *   (kas utama -> dana kembalian) via applyTransferInternal + record
 *   cashTransfers + audit log — total toko TIDAK berubah, BUKAN pengeluaran,
 *   dan TIDAK ada record expense untuknya.
 * - Kategori lain dicatat sebagai EXPENSE via applyExpense.
 * - Bukti foto disimpan di field `buktiFotoUrl` pada record Expense /
 *   Handover (transfer internal: pada transaksi kasnya, karena tidak ada
 *   record Expense/Handover).
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, HandCoins, ShieldAlert, Wallet } from 'lucide-react';
import { ALLOWED_IMAGE_MIME, MAX_IMAGE_BYTES, addRecord, db, logAudit, newId } from '@/lib/db';
import { applyExpense, applyHandover, applyTransferInternal, computeAccountBalances, computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, CashTransaction } from '@/lib/types';
import { Badge, Btn, GlassCard, Modal, MoneyInput, Skeleton, TextInput, Toast, useToast } from '@/components/ui';

const ACCOUNT_LABEL: Record<CashAccount, string> = {
  utama: 'Kas Utama',
  kembalian: 'Dana Kembalian',
  kecil: 'Kas Kecil',
};

const KATEGORI = [
  'Keperluan operasional',
  'Pengambilan oleh bos',
  'Keperluan lain',
  'Penggantian uang kembalian',
  'Pengeluaran lainnya',
] as const;

type Kategori = (typeof KATEGORI)[number];

function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Kompres foto bukti ke JPEG q~0.8, sisi maks 1600px (sesuai README). */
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

interface PendingAmbil {
  amount: number;
  account: CashAccount;
  kategori: Kategori;
  keperluan: string;
  tanggal: string;
  penerima: string;
  catatan: string;
  buktiDataUrl: string | null;
}

export default function AmbilPage() {
  const [balances, setBalances] = useState<Balances | null>(null);
  const [history, setHistory] = useState<CashTransaction[]>([]);
  const [loading, setLoading] = useState(true);
  const [userName, setUserName] = useState('');
  // Peran: STAFF boleh memakai form + melihat riwayat pengambilannya SENDIRI,
  // tapi TIDAK melihat saldo Kas Utama / Kas Kecil / riwayat staff lain.
  const [userId, setUserId] = useState('');
  const [isBoss, setIsBoss] = useState(false);
  const [userNames, setUserNames] = useState<Record<string, string>>({});

  /** Milik user saat ini — cocok id, atau nama (record lama yang createdBy-nya masih nama). */
  const isMine = (createdBy: string) =>
    createdBy === userId || (userName !== '' && createdBy === userName);

  const [amount, setAmount] = useState(0);
  const [account, setAccount] = useState<CashAccount>('utama');
  const [kategori, setKategori] = useState<Kategori>('Keperluan operasional');
  const [keperluan, setKeperluan] = useState('');
  const [tanggal, setTanggal] = useState(() => toLocalInput(new Date()));
  const [penerima, setPenerima] = useState('Bos TJ');
  const [catatan, setCatatan] = useState('');
  const [buktiDataUrl, setBuktiDataUrl] = useState<string | null>(null);
  const [buktiName, setBuktiName] = useState('');
  const [pending, setPending] = useState<PendingAmbil | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const { toasts, push } = useToast();

  const load = async () => {
    const txs = await db.cashTransactions.toArray();
    setBalances(computeBalances(txs));
    setHistory(
      txs
        .filter((t) => t.type === 'expense' || t.type === 'handover' || t.type === 'cash_out')
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, 20),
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
      } catch {
        push('Gagal memuat kas toko', 'error');
      } finally {
        setLoading(false);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    if (!amount || amount <= 0) {
      push('Nominal harus lebih dari Rp0', 'error');
      return;
    }
    if (!keperluan.trim()) {
      push('Keperluan wajib diisi', 'error');
      return;
    }
    // "Penggantian uang kembalian" adalah transfer internal dari Kas Utama
    // (bukan dari akun yang dipilih di form) — cek saldo Kas Utama.
    const sourceAccount: CashAccount =
      kategori === 'Penggantian uang kembalian' ? 'utama' : account;
    if (balances && amount > balances[sourceAccount]) {
      push(
        isBoss
          ? `Saldo ${ACCOUNT_LABEL[sourceAccount]} tidak cukup (${formatIDR(balances[sourceAccount])})`
          : 'Saldo kas tidak cukup untuk nominal ini',
        'error',
      );
      return;
    }
    if (kategori === 'Pengambilan oleh bos' && !penerima.trim()) {
      push('Nama penerima (bos) wajib diisi', 'error');
      return;
    }
    setPending({
      amount,
      account,
      kategori,
      keperluan: keperluan.trim(),
      tanggal,
      penerima: penerima.trim(),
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
      const now = new Date(pending.tanggal).toISOString();
      // createdBy = user ID (kontrak lib/types: "user id") — agar filter
      // "riwayat saya sendiri" bekerja; nama hanya untuk tampilan.
      const createdBy = userId || getCurrentUser().id;
      const fullCatatan = pending.catatan
        ? `${pending.keperluan} — ${pending.catatan}`
        : pending.keperluan;
      const txId = newId('tx');
      const key = `tx_ambil_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

      let successMsg = 'Pengambilan uang berhasil dicatat';
      if (pending.kategori === 'Penggantian uang kembalian') {
        // TRANSFER INTERNAL kas utama -> dana kembalian, BUKAN pengeluaran:
        // total toko tidak berubah dan TIDAK ada record expense.
        const built = applyTransferInternal(current, {
          from: 'utama',
          to: 'kembalian',
          amount: pending.amount,
          catatan: fullCatatan,
        });
        const groupId = newId('trf');
        await addRecord('cashTransactions', {
          ...built,
          id: txId,
          idempotencyKey: key,
          transferGroupId: groupId,
          // Bukti foto menempel di transaksi kas — transfer internal tidak
          // punya record Expense/Handover.
          buktiFotoUrl: pending.buktiDataUrl ?? undefined,
          createdBy,
          createdAt: now,
          isDemo: false,
        });
        await addRecord('cashTransfers', {
          id: newId('trf'),
          idempotencyKey: `cash_trf_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          fromAccount: 'utama',
          toAccount: 'kembalian',
          amount: pending.amount,
          transferGroupId: groupId,
          catatan: fullCatatan,
          createdBy,
          createdAt: now,
          isDemo: false,
        });
        await logAudit('transfer_internal.create', 'cash_transaction', createdBy, {
          entitasId: txId,
          detail: `Penggantian uang kembalian ${formatIDR(pending.amount)}: Kas Utama → Dana Kembalian — ${fullCatatan}`,
          before: JSON.stringify({ utama: current.utama, kembalian: current.kembalian }),
          after: JSON.stringify({
            utama: current.utama - pending.amount,
            kembalian: current.kembalian + pending.amount,
          }),
        });
        successMsg =
          'Dana berhasil dipindah ke Dana Kembalian (transfer internal — total toko tidak berubah)';
      } else if (pending.kategori === 'Pengambilan oleh bos') {
        const built = applyHandover(current, {
          amount: pending.amount,
          penerima: pending.penerima,
          fromAccount: pending.account,
          catatan: fullCatatan,
        });
        await addRecord('cashTransactions', {
          ...built,
          id: txId,
          idempotencyKey: key,
          createdBy,
          createdAt: now,
          isDemo: false,
        });
        await addRecord('handovers', {
          id: newId('ho'),
          idempotencyKey: `ho_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
          amount: pending.amount,
          fromAccount: pending.account,
          penerima: pending.penerima,
          catatan: fullCatatan,
          cashTransactionId: txId,
          buktiFotoUrl: pending.buktiDataUrl ?? undefined,
          createdBy,
          createdAt: now,
          isDemo: false,
        });
        await logAudit('handover.create', 'cash_transaction', createdBy, {
          entitasId: txId,
          detail: `Pengambilan oleh bos ${formatIDR(pending.amount)} dari ${ACCOUNT_LABEL[pending.account]} — ${fullCatatan}`,
          before: JSON.stringify({ [pending.account]: current[pending.account] }),
          after: JSON.stringify({ [pending.account]: current[pending.account] - pending.amount }),
        });
      } else {
        const built = applyExpense(current, {
          account: pending.account,
          amount: pending.amount,
          kategori: pending.kategori,
          catatan: fullCatatan,
        });
        await addRecord('cashTransactions', {
          ...built,
          id: txId,
          idempotencyKey: key,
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
      }

      push(successMsg, 'success');
      setPending(null);
      setAmount(0);
      setKeperluan('');
      setCatatan('');
      setBuktiDataUrl(null);
      setBuktiName('');
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan pengambilan uang', 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  if (loading || !balances) {
    return (
      <div className="stack">
        <h1 className="page-title">Ambil Uang</h1>
        <Skeleton className="hero-card" />
        <p className="muted">Memuat kas toko…</p>
      </div>
    );
  }

  // BOS monitoring-only (rombak 6 Des 2026): bos TIDAK melakukan
  // operasional — tidak ambil uang. Riwayat penyerahan dipantau di /bos.
  if (isBoss) {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Ambil Uang</h1>
          <p className="page-sub">Pengambilan kas untuk keperluan toko (dicatat + audit log).</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya staff — Mode Bos hanya memantau, tidak mengambil uang.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Ambil uang dilakukan oleh staff. Bos memantau riwayat penyerahan di halaman
            Penyerahan ke Bos.
          </p>
          <Link href="/" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Dashboard
          </Link>
        </GlassCard>
      </div>
    );
  }

  // STAFF: hanya riwayat pengambilannya sendiri (termasuk nominal
  // penyerahan ke bos milik staff lain — tersembunyi lewat filter ini).
  const visibleHistory = isBoss ? history : history.filter((t) => isMine(t.createdBy));

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Ambil Uang</h1>
        <p className="page-sub">
          Pengambilan kas untuk keperluan toko (dicatat + audit log). Kecuali kategori
          &quot;Penggantian uang kembalian&quot;: itu transfer internal Kas Utama → Dana
          Kembalian, bukan pengeluaran — total toko tidak berubah.
        </p>
      </header>

      <Toast toasts={toasts} />

      {/* Kartu saldo Kas Utama / Kas Kecil HANYA untuk Bos. */}
      {isBoss ? (
        <div className="grid-cards">
          <GlassCard className="stat-card">
            <span className="stat-label">
              <Wallet size={15} /> Kas Utama
            </span>
            <div className="stat-value">{formatIDR(balances.utama)}</div>
          </GlassCard>
          <GlassCard className="stat-card">
            <span className="stat-label">
              <Wallet size={15} /> Kas Kecil
            </span>
            <div className="stat-value">{formatIDR(balances.kecil)}</div>
          </GlassCard>
        </div>
      ) : null}

      <GlassCard>
        <h2 className="section-title">Form Ambil Uang</h2>
        <div className="stack" style={{ marginTop: 12 }}>
          <MoneyInput label="Nominal" value={amount} onChange={setAmount} />
          {kategori === 'Penggantian uang kembalian' ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Sumber kas:{' '}
              {isBoss ? (
                <b>Kas Utama ({formatIDR(balances.utama)})</b>
              ) : (
                <b>Kas Utama</b>
              )}{' '}
              → Dana Kembalian
              {isBoss ? ` (${formatIDR(balances.kembalian)})` : ''}
            </p>
          ) : (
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
          )}
          <label className="field">
            <span className="field-label">Kategori</span>
            <select
              className="input"
              value={kategori}
              onChange={(e) => setKategori(e.target.value as Kategori)}
            >
              {KATEGORI.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          {kategori === 'Pengambilan oleh bos' ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Kategori ini dicatat sebagai <b>penyerahan ke bos</b> (handover), bukan pengeluaran
              operasional.
            </p>
          ) : null}
          {kategori === 'Penggantian uang kembalian' ? (
            <p className="muted" style={{ fontSize: 13 }}>
              Kategori ini dicatat sebagai <b>transfer internal</b> Kas Utama → Dana Kembalian —
              total toko <b>tidak berubah</b>, bukan pengeluaran.
            </p>
          ) : null}
          <TextInput
            label="Keperluan"
            value={keperluan}
            onChange={(e) => setKeperluan(e.target.value)}
            placeholder="cth. Beli kantong plastik"
          />
          {kategori === 'Pengambilan oleh bos' ? (
            <TextInput
              label="Nama penerima (bos)"
              value={penerima}
              onChange={(e) => setPenerima(e.target.value)}
              placeholder="cth. Bos TJ"
            />
          ) : null}
          <TextInput
            label="Tanggal & waktu"
            type="datetime-local"
            value={tanggal}
            onChange={(e) => setTanggal(e.target.value)}
          />
          <TextInput label="Nama pengguna" value={userName} disabled />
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
            <Camera size={16} /> Lanjut ke Konfirmasi
          </Btn>
        </div>
      </GlassCard>

      <section>
        <h2 className="section-title">Riwayat Pengambilan Terakhir{isBoss ? '' : ' Saya'}</h2>
        {visibleHistory.length === 0 ? (
          <GlassCard>
            <p className="muted">Belum ada pengambilan uang.</p>
          </GlassCard>
        ) : (
          <div className="stack" style={{ gap: 10, marginTop: 10 }}>
            {visibleHistory.map((t) => (
              <GlassCard key={t.id}>
                <div className="row" style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                  <div>
                    <Badge tone={t.type === 'handover' ? 'warning' : 'danger'}>
                      {t.type === 'handover' ? 'Penyerahan ke bos' : 'Pengeluaran'}
                    </Badge>
                    <p style={{ margin: '6px 0 2px', fontWeight: 600 }}>
                      {t.kategori ?? t.catatan ?? '-'}
                      {t.penerima ? ` · Penerima: ${t.penerima}` : ''}
                    </p>
                    <p className="muted" style={{ fontSize: 13 }}>
                      {formatTanggalWaktuWIB(t.createdAt)} WIB · {t.account ? ACCOUNT_LABEL[t.account] : ''} ·
                      oleh {userNames[t.createdBy] ?? t.createdBy}
                    </p>
                  </div>
                  <div style={{ fontWeight: 700, color: '#f87171', whiteSpace: 'nowrap' }}>
                    −{formatIDR(Math.abs(t.amount))}
                  </div>
                </div>
              </GlassCard>
            ))}
          </div>
        )}
      </section>

      <Modal
        open={pending !== null}
        onClose={() => (saving ? undefined : setPending(null))}
        title="Konfirmasi Ambil Uang"
      >
        {pending ? (
          <div className="stack">
            {pending.kategori === 'Penggantian uang kembalian' ? (
              <>
                <p>
                  Pindah dana <b>{formatIDR(pending.amount)}</b> dari <b>Kas Utama</b> ke{' '}
                  <b>Dana Kembalian</b>
                </p>
                <p className="muted">
                  Kategori: {pending.kategori}
                  <br />
                  Keperluan: {pending.keperluan}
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
                    Saldo Kas Utama sesudah: {formatIDR(balances.utama - pending.amount)}
                    <br />
                    Saldo Dana Kembalian sesudah: {formatIDR(balances.kembalian + pending.amount)}
                    <br />
                    Total uang di toko sesudah: {formatIDR(balances.totalToko)} (tidak berubah)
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
                <p className="muted" style={{ fontSize: 13 }}>
                  Ini <b>transfer internal, bukan pengeluaran</b>. Uang tidak keluar dari toko.
                </p>
              </>
            ) : (
              <>
                <p>
                  Ambil uang <b>{formatIDR(pending.amount)}</b> dari{' '}
                  <b>{ACCOUNT_LABEL[pending.account]}</b>
                </p>
                <p className="muted">
                  Kategori: {pending.kategori}
                  <br />
                  Keperluan: {pending.keperluan}
                  <br />
                  {pending.kategori === 'Pengambilan oleh bos' ? (
                    <>
                      Penerima: {pending.penerima}
                      <br />
                    </>
                  ) : null}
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
                {/* Saldo sesudah HANYA untuk Bos. */}
                {isBoss ? (
                  <p className="muted">
                    Saldo {ACCOUNT_LABEL[pending.account]} sesudah:{' '}
                    {formatIDR(balances[pending.account] - pending.amount)}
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
                <p className="muted" style={{ fontSize: 13 }}>
                  Uang ini <b>keluar dari toko</b>. Pastikan nominal dan keperluan sudah benar.
                </p>
              </>
            )}
            <div className="row" style={{ justifyContent: 'flex-end' }}>
              <Btn variant="ghost" onClick={() => setPending(null)} disabled={saving}>
                Batal
              </Btn>
              <Btn onClick={() => void confirmSave()} loading={saving}>
                <HandCoins size={16} />{' '}
                {pending.kategori === 'Penggantian uang kembalian' ? 'Ya, Pindah Dana' : 'Ya, Simpan'}
              </Btn>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
