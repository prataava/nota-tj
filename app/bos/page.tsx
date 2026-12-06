'use client';
/**
 * app/bos/page.tsx — Penyerahan ke Bos (B4).
 * - Total yang BELUM diserahkan = total uang toko saat ini.
 * - Total yang SUDAH diserahkan = akumulasi penyerahan (tidak termasuk
 *   yang sudah dibatalkan).
 * - Tombol [SUDAH DIBERIKAN KE BOS] → modal konfirmasi (nominal, sumber
 *   uang, nama penerima, catatan, foto bukti opsional) → ringkasan →
 *   simpan via applyHandover (kas toko berkurang + audit log).
 * - Sebagian boleh diserahkan; penyerahan boleh lebih dari satu kali.
 * - Staff boleh mencatat penyerahan (muncul di riwayat untuk verifikasi bos).
 * - Reversal HANYA lewat pembatalan ber-alasan + audit log: pembatalan
 *   menulis transaksi 'handover_cancel' (kas kembali ke akun asal, amount
 *   positif) dan menandai Handover.status = 'dibatalkan'. computeBalances
 *   mengurangi totalKeBos sebesar handover_cancel, sehingga angka "Sudah
 *   Diserahkan" (balances.totalKeBos) SAMA dengan Σ handovers aktif.
 *   Record lama yang dibatalkan sebelum field status ada dikenali lewat
 *   marker '[DIBATALKAN]' di catatan (lihat isCancelled).
 */
import { useEffect, useRef, useState } from 'react';
import { Camera, HandCoins, ShieldAlert, Undo2, Wallet } from 'lucide-react';
import { ALLOWED_IMAGE_MIME, DuplicateIdempotencyKeyError, MAX_IMAGE_BYTES, addRecord, db, logAudit, newId } from '@/lib/db';
import { applyHandover, applyHandoverCancel, computeAccountBalances, computeBalances, type Balances } from '@/lib/ledger';
import { formatIDR, formatTanggalWaktuWIB } from '@/lib/format';
import { getCurrentUser } from '@/lib/auth';
import type { CashAccount, Handover } from '@/lib/types';
import { AnimatedNumber, Badge, Btn, GlassCard, Modal, MoneyInput, Skeleton, TextInput, Toast, useToast } from '@/components/ui';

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

async function saveProofPhoto(txId: string, dataUrl: string, createdBy: string): Promise<void> {
  await addRecord('receiptImages', {
    id: newId('proof'),
    idempotencyKey: `proof_${txId}`,
    receiptId: txId,
    dataUrl,
    mime: 'image/jpeg',
    sizeBytes: Math.round(dataUrl.length * 0.75),
    createdBy,
    createdAt: new Date().toISOString(),
    isDemo: false,
  });
}

interface PendingHandover {
  amount: number;
  fromAccount: CashAccount;
  penerima: string;
  catatan: string;
  tanggal: string;
  buktiDataUrl: string | null;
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

  const [formOpen, setFormOpen] = useState(false);
  const [amount, setAmount] = useState(0);
  const [fromAccount, setFromAccount] = useState<CashAccount>('utama');
  const [penerima, setPenerima] = useState('Bos TJ');
  const [catatan, setCatatan] = useState('');
  const [tanggal, setTanggal] = useState(() => toLocalInput(new Date()));
  const [buktiDataUrl, setBuktiDataUrl] = useState<string | null>(null);
  const [buktiName, setBuktiName] = useState('');
  const [pending, setPending] = useState<PendingHandover | null>(null);
  const [saving, setSaving] = useState(false);
  const savingRef = useRef(false);
  const fileRef = useRef<HTMLInputElement>(null);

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
    if (!penerima.trim()) {
      push('Nama penerima (bos) wajib diisi', 'error');
      return;
    }
    if (balances && amount > balances[fromAccount]) {
      push(`Saldo ${ACCOUNT_LABEL[fromAccount]} tidak cukup (${formatIDR(balances[fromAccount])})`, 'error');
      return;
    }
    setPending({
      amount,
      fromAccount,
      penerima: penerima.trim(),
      catatan: catatan.trim(),
      tanggal,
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
      const built = applyHandover(current, {
        amount: pending.amount,
        penerima: pending.penerima,
        fromAccount: pending.fromAccount,
        catatan: pending.catatan || undefined,
      });
      const now = new Date(pending.tanggal).toISOString();
      const createdBy = userName || getCurrentUser().nama;
      const txId = newId('tx');
      await addRecord('cashTransactions', {
        ...built,
        id: txId,
        idempotencyKey: `tx_ho_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await addRecord('handovers', {
        id: newId('ho'),
        idempotencyKey: `ho_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
        amount: pending.amount,
        fromAccount: pending.fromAccount,
        penerima: pending.penerima,
        catatan: pending.catatan || undefined,
        cashTransactionId: txId,
        createdBy,
        createdAt: now,
        isDemo: false,
      });
      await logAudit('handover.create', 'cash_transaction', createdBy, {
        entitasId: txId,
        detail: `Penyerahan ke bos ${formatIDR(pending.amount)} dari ${ACCOUNT_LABEL[pending.fromAccount]} ke ${pending.penerima}${pending.catatan ? ` — ${pending.catatan}` : ''}`,
        before: JSON.stringify({ [pending.fromAccount]: current[pending.fromAccount] }),
        after: JSON.stringify({ [pending.fromAccount]: current[pending.fromAccount] - pending.amount }),
      });
      if (pending.buktiDataUrl) {
        await saveProofPhoto(txId, pending.buktiDataUrl, createdBy);
      }
      push('Penyerahan ke bos berhasil dicatat', 'success');
      setPending(null);
      setFormOpen(false);
      setAmount(0);
      setCatatan('');
      setBuktiDataUrl(null);
      setBuktiName('');
      if (fileRef.current) fileRef.current.value = '';
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan penyerahan', 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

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
          <p className="row"><ShieldAlert size={20} /> Halaman ini hanya untuk Bos. Staff tidak dapat melihat penyerahan ke bos.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Untuk menyerahkan uang ke bos, gunakan menu Ambil Uang dengan kategori &quot;Pengambilan oleh bos&quot;.
          </p>
        </GlassCard>
      </div>
    );
  }

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Penyerahan ke Bos</h1>
        <p className="page-sub">
          Serahkan uang kas ke bos — kas berkurang, penerima tercatat. Sebagian boleh diserahkan,
          dan penyerahan boleh dilakukan lebih dari satu kali.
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

      <Btn onClick={() => setFormOpen(true)}>
        <HandCoins size={18} /> SUDAH DIBERIKAN KE BOS
      </Btn>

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

      <Modal open={formOpen} onClose={() => (saving ? undefined : setFormOpen(false))} title="Penyerahan ke Bos">
        <div className="stack">
          <MoneyInput label="Nominal" value={amount} onChange={setAmount} />
          <label className="field">
            <span className="field-label">Sumber uang</span>
            <select
              className="input"
              value={fromAccount}
              onChange={(e) => setFromAccount(e.target.value as CashAccount)}
            >
              <option value="utama">Kas Utama ({formatIDR(balances.utama)})</option>
              <option value="kembalian">Dana Kembalian ({formatIDR(balances.kembalian)})</option>
              <option value="kecil">Kas Kecil ({formatIDR(balances.kecil)})</option>
            </select>
          </label>
          <TextInput
            label="Nama penerima (bos)"
            value={penerima}
            onChange={(e) => setPenerima(e.target.value)}
            placeholder="cth. Bos TJ"
          />
          <TextInput
            label="Tanggal & waktu"
            type="datetime-local"
            value={tanggal}
            onChange={(e) => setTanggal(e.target.value)}
          />
          <TextInput label="Dicatat oleh (staff)" value={userName} disabled />
          <TextInput
            label="Catatan (opsional)"
            value={catatan}
            onChange={(e) => setCatatan(e.target.value)}
            placeholder="cth. Setoran sore"
          />
          <label className="field">
            <span className="field-label">Foto bukti (opsional, maks 10 MB, JPG/PNG/WEBP)</span>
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
          <p className="muted" style={{ fontSize: 13 }}>
            Boleh sebagian — tidak harus seluruh saldo. Kas toko berkurang sebesar nominal ini.
          </p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => setFormOpen(false)} disabled={saving}>
              Batal
            </Btn>
            <Btn
              onClick={() => {
                openConfirm();
                setFormOpen(false);
              }}
              disabled={saving || amount <= 0}
            >
              <Camera size={16} /> Lanjut ke Konfirmasi
            </Btn>
          </div>
        </div>
      </Modal>

      <Modal
        open={pending !== null}
        onClose={() => (saving ? undefined : setPending(null))}
        title="Konfirmasi Penyerahan ke Bos"
      >
        {pending ? (
          <div className="stack">
            <p>
              Serahkan <b>{formatIDR(pending.amount)}</b> dari{' '}
              <b>{ACCOUNT_LABEL[pending.fromAccount]}</b> ke <b>{pending.penerima}</b>
            </p>
            <p className="muted">
              Dicatat oleh: {userName}
              <br />
              Tanggal: {formatTanggalWaktuWIB(new Date(pending.tanggal).toISOString())} WIB
              {pending.catatan ? (
                <>
                  <br />
                  Catatan: {pending.catatan}
                </>
              ) : null}
            </p>
            <p className="muted">
              Saldo {ACCOUNT_LABEL[pending.fromAccount]} sesudah: {formatIDR(balances[pending.fromAccount] - pending.amount)}
              <br />
              Total uang di toko sesudah: {formatIDR(balances.totalToko - pending.amount)}
              <br />
              Sudah diserahkan sesudah: {formatIDR(sudahDiserahkan + pending.amount)}
              {pending.buktiDataUrl ? (
                <>
                  <br />
                  Bukti foto terlampir.
                </>
              ) : null}
            </p>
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
                <HandCoins size={16} /> Ya, Sudah Diberikan
              </Btn>
            </div>
          </div>
        ) : null}
      </Modal>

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
