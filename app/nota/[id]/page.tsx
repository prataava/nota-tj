'use client';
/**
 * app/nota/[id]/page.tsx — Detail Nota + verifikasi bos berdampingan.
 *
 * Layout (sesuai komentar struktur scaffold):
 * - Desktop: .verify-grid 2 kolom — KIRI foto fisik asli (klik → lightbox
 *   fullscreen), KANAN nota digital (ReceiptView).
 * - Mobile: stacked / tab "Foto Asli" | "Nota Digital".
 * - Kartu info staff: nama + foto muka + waktu scan.
 * - Tombol Terima / Minta Perbaiki HANYA untuk BOS — ubah
 *   verificationStatus + verifiedBy/At + audit log; TIDAK menyentuh ledger.
 * - Edit / Batalkan nota HANYA untuk STAFF pemilik nota (rombak 6 Des 2026:
 *   bos monitoring-only — bos TIDAK edit/batalkan nota; bos hanya
 *   Terima / Minta Perbaiki).
 * - Cetak (window.print + CSS print), Download PDF (jspdf), Bagikan
 *   (navigator.share, fallback salin tautan), Edit nota (audit log
 *   lama→baru), Pembatalan/reversal (record reversal + audit log, nota
 *   TIDAK dihapus — histori keuangan tetap ada).
 */
import { use, useEffect, useState } from 'react';
import Link from 'next/link';
import {
  ArrowLeft,
  Ban,
  Camera,
  Check,
  Download,
  MessageSquareWarning,
  Pencil,
  Printer,
  Share2,
  User,
  X,
  ZoomIn,
} from 'lucide-react';
import { addRecord, db, getReceiptImage, logAudit, newId, DuplicateIdempotencyKeyError } from '@/lib/db';
import { applySaleEdit, computeAccountBalances, receiptEditAdjustmentKey } from '@/lib/ledger';
import { getCurrentUser } from '@/lib/auth';
import { formatIDR, formatTanggalWIB, formatTanggalWaktuWIB, formatWaktuWIB, tanggalWIB } from '@/lib/format';
import { crossValidateReceipt } from '@/lib/validate';
import { Badge, Btn, GlassCard, Modal, MoneyInput, TextInput, Toast, useToast } from '@/components/ui';
import ReceiptView, {
  metodeLabel,
  receiptStatusLabel,
  receiptStatusTone,
  verificationLabel,
  verificationTone,
  type StoreInfo,
} from '@/components/ReceiptView';
import WaShareButton from '@/components/WaShareButton';
import type { CashTransaction, PaymentMethod, Receipt, ReceiptImage, ReceiptItem } from '@/lib/types';

const DEFAULT_STORE: StoreInfo = {
  nama: 'TASIK JAYA',
  alamat: 'Psr. Mampang Prpt Jl. Mampang Prapatan Raya No. 58, Jaksel 12790',
  telepon: '0821 2976 2986',
};

type Tab = 'foto' | 'nota';

interface EditRow {
  id: string;
  nama: string;
  qty: number;
  hargaSatuan: number;
}

export default function NotaDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { toasts, push } = useToast();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [image, setImage] = useState<ReceiptImage | null>(null);
  // Foto bukti bayar transfer/QRIS — field Receipt.buktiImageId ditambahkan
  // agen SCAN ke lib/types.ts; sampai ada, baca via cast agar tsc tetap lolos.
  const [buktiImage, setBuktiImage] = useState<ReceiptImage | null>(null);
  const [store, setStore] = useState<StoreInfo>(DEFAULT_STORE);
  const [role, setRole] = useState<'BOS' | 'STAFF'>('STAFF');
  const [userName, setUserName] = useState('');
  const [userId, setUserId] = useState('');
  const [loading, setLoading] = useState(true);
  const [forbidden, setForbidden] = useState(false);
  const [tab, setTab] = useState<Tab>('nota');
  const [lightbox, setLightbox] = useState(false);
  const [busy, setBusy] = useState(false);
  const [pdfBusy, setPdfBusy] = useState(false);

  // Modal verifikasi / edit / batal
  const [fixOpen, setFixOpen] = useState(false);
  const [fixNote, setFixNote] = useState('');
  const [editOpen, setEditOpen] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');

  // State form edit
  const [editPelanggan, setEditPelanggan] = useState('');
  const [editRows, setEditRows] = useState<EditRow[]>([]);
  const [editOngkir, setEditOngkir] = useState(0);
  const [editMetode, setEditMetode] = useState<PaymentMethod>('tunai');
  const [editDiterima, setEditDiterima] = useState(0);

  async function load() {
    const user = getCurrentUser();
    setRole(user.role);
    setUserName(user.nama);
    setUserId(user.id);
    try {
      const r = await db.receipts.get(id);
      if (!r) {
        setLoading(false);
        return;
      }
      // STAFF hanya boleh membuka nota miliknya sendiri.
      if (user.role !== 'BOS' && r.staffId && r.staffId !== user.id) {
        setForbidden(true);
        setLoading(false);
        return;
      }
      setReceipt(r);
      const img = r.imageId
        ? await db.receiptImages.get(r.imageId)
        : await getReceiptImage(r.id);
      setImage(img ?? null);
      const buktiId = (r as { buktiImageId?: string }).buktiImageId;
      setBuktiImage(buktiId ? (await db.receiptImages.get(buktiId)) ?? null : null);
      const stores = await db.stores.toArray();
      if (stores[0]) {
        // Nama toko dikunci 'TASIK JAYA' (perintah user 7 Des 2026) —
        // hanya alamat/telepon yang diambil dari database.
        setStore({
          nama: DEFAULT_STORE.nama,
          alamat: stores[0].alamat,
          telepon: stores[0].telepon,
        });
      }
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    load().catch(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const isBoss = role === 'BOS';
  // BOS monitoring-only: bos TIDAK edit / batalkan nota (reversal menyentuh
  // ledger) — bos hanya Terima / Minta Perbaiki. Edit/batal hanya staff pemilik.
  const canEdit = !!receipt && receipt.status !== 'batal' && !isBoss && receipt.staffId === userId;
  const canCancel = !!receipt && receipt.status !== 'batal' && !isBoss && receipt.staffId === userId && receipt.verificationStatus === 'belum_diverifikasi';
  const editTotal = editRows.reduce((s, r) => s + r.qty * r.hargaSatuan, 0) + editOngkir;
  const editKembalian = editMetode === 'tunai' ? editDiterima - editTotal : 0;

  function openEdit() {
    if (!receipt) return;
    setEditPelanggan(receipt.pelanggan ?? '');
    setEditRows(receipt.items.map((it) => ({ id: it.id, nama: it.nama, qty: it.qty, hargaSatuan: it.hargaSatuan })));
    setEditOngkir(receipt.ongkir ?? 0);
    setEditMetode(receipt.metode);
    setEditDiterima(receipt.diterima ?? receipt.total);
    setEditOpen(true);
  }

  async function handleVerify(accept: boolean) {
    if (!receipt || !isBoss) return;
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const before = JSON.stringify({ verificationStatus: receipt.verificationStatus });
      const after = JSON.stringify({
        verificationStatus: accept ? 'diterima' : 'perlu_perbaikan',
        verifiedBy: userName,
        verifiedAt: now,
      });
      await db.receipts.update(receipt.id, {
        verificationStatus: accept ? 'diterima' : 'perlu_perbaikan',
        verifiedBy: userName,
        verifiedAt: now,
        verificationNote: accept ? receipt.verificationNote : fixNote.trim(),
        updatedAt: now,
      });
      await logAudit('receipt.verify', 'receipt', userId, {
        entitasId: receipt.id,
        detail: accept
          ? `Bos menerima nota ${receipt.nomor}`
          : `Bos meminta perbaikan nota ${receipt.nomor}: ${fixNote.trim()}`,
        before,
        after,
        isDemo: receipt.isDemo,
      });
      setFixOpen(false);
      setFixNote('');
      push(accept ? 'Nota diterima.' : 'Nota dikembalikan untuk diperbaiki.', 'success');
      await load();
    } catch {
      push('Gagal menyimpan verifikasi.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveEdit() {
    if (!receipt) return;
    if (editRows.length === 0) {
      push('Nota harus punya minimal 1 barang.', 'error');
      return;
    }
    if (editRows.some((r) => !r.nama.trim() || r.qty <= 0 || r.hargaSatuan < 0)) {
      push('Periksa baris barang: nama wajib diisi, qty > 0, harga >= 0.', 'error');
      return;
    }
    if (editMetode === 'tunai' && editDiterima < editTotal) {
      push(`Uang diterima (${formatIDR(editDiterima)}) kurang dari total (${formatIDR(editTotal)}).`, 'error');
      return;
    }
    const newItems: ReceiptItem[] = editRows.map((r) => ({
      id: r.id,
      nama: r.nama.trim(),
      qty: r.qty,
      hargaSatuan: r.hargaSatuan,
      jumlah: r.qty * r.hargaSatuan,
    }));
    const check = crossValidateReceipt(newItems, editTotal, editOngkir);
    if (!check.valid) {
      push(`Hitungan tidak cocok: ${check.mismatches[0]?.message ?? ''}`, 'error');
      return;
    }
    setBusy(true);
    try {
      const now = new Date().toISOString();
      const totalBerubah = editTotal !== receipt.total;
      const metodeBerubah = editMetode !== receipt.metode;
      // Counter edit (receipt lama tanpa editCount dianggap 0) — naik HANYA
      // bila edit ini menghasilkan penyesuaian ledger, supaya kunci
      // idempotensi penyesuaian unik per edit (lihat receiptEditAdjustmentKey).
      const editCountBaru =
        totalBerubah || metodeBerubah ? (receipt.editCount ?? 0) + 1 : (receipt.editCount ?? 0);
      // Hitung penyesuaian ledger DULU (fungsi murni — bisa throw bila saldo
      // tak cukup untuk delta negatif) supaya nota tidak tersimpan tanpa
      // penyesuaiannya. Penyesuaian dibuat bila total ATAU metode berubah.
      let adjustments: ReturnType<typeof applySaleEdit> = [];
      if (totalBerubah || metodeBerubah) {
        const txs = await db.cashTransactions.toArray();
        adjustments = applySaleEdit({
          oldTotal: receipt.total,
          newTotal: editTotal,
          metode: editMetode,
          oldMetode: receipt.metode,
          current: computeAccountBalances(txs),
          relatedReceiptId: receipt.id,
          relatedReceiptNumber: receipt.nomor,
        });
      }
      const before = JSON.stringify({
        pelanggan: receipt.pelanggan,
        items: receipt.items,
        ongkir: receipt.ongkir ?? 0,
        total: receipt.total,
        metode: receipt.metode,
        diterima: receipt.diterima,
      });
      const after = JSON.stringify({
        pelanggan: editPelanggan.trim() || undefined,
        items: newItems,
        ongkir: editOngkir,
        total: editTotal,
        metode: editMetode,
        diterima: editMetode === 'tunai' ? editDiterima : undefined,
      });
      await db.receipts.update(receipt.id, {
        pelanggan: editPelanggan.trim() || undefined,
        items: newItems,
        ongkir: editOngkir,
        total: editTotal,
        metode: editMetode,
        diterima: editMetode === 'tunai' ? editDiterima : undefined,
        kembalian: editMetode === 'tunai' ? editDiterima - editTotal : undefined,
        // Counter edit naik HANYA bila edit ini menghasilkan penyesuaian
        // ledger (total/metode berubah) — dipakai di idempotencyKey di bawah.
        editCount: editCountBaru,
        updatedAt: now,
      });
      await logAudit('receipt.edit', 'receipt', userId, {
        entitasId: receipt.id,
        detail: `Edit nota ${receipt.nomor} (total ${formatIDR(receipt.total)} → ${formatIDR(editTotal)})`,
        before,
        after,
        isDemo: receipt.isDemo,
      });
      // Simpan transaksi penyesuaian ledger.
      // idempotencyKey DETERMINISTIK: adj_<receiptId>_<editCount>_<totalLama>_<totalBaru>_<indeks>
      // — retry simpan yang sama tidak menggandakan ledger, dan transisi
      // total yang persis sama dan berulang (100rb→150rb→100rb→150rb) tetap
      // tercatat karena tiap edit punya editCount berbeda.
      let adjSaved = 0;
      for (let i = 0; i < adjustments.length; i++) {
        const adj = adjustments[i];
        if (!adj) continue;
        try {
          await addRecord('cashTransactions', {
            ...adj,
            id: newId('tx'),
            idempotencyKey: receiptEditAdjustmentKey(receipt.id, editCountBaru, receipt.total, editTotal, i),
            createdBy: userId,
            createdAt: now,
            isDemo: receipt.isDemo,
          });
          adjSaved += 1;
        } catch (e) {
          // Penyesuaian dengan kunci yang sama sudah tercatat (retry) —
          // lanjut, jangan gandakan ledger.
          if (!(e instanceof DuplicateIdempotencyKeyError)) throw e;
        }
      }
      if (adjSaved > 0) {
        await logAudit('receipt.edit_adjust', 'cash_transaction', userId, {
          entitasId: receipt.id,
          detail: `Penyesuaian ledger edit nota ${receipt.nomor}: total ${formatIDR(receipt.total)} → ${formatIDR(editTotal)} (${metodeLabel(receipt.metode)} → ${metodeLabel(editMetode)}), ${adjSaved} transaksi penyesuaian`,
          before: JSON.stringify({ total: receipt.total, metode: receipt.metode }),
          after: JSON.stringify({ total: editTotal, metode: editMetode }),
          isDemo: receipt.isDemo,
        });
      }
      setEditOpen(false);
      push(
        adjSaved > 0
          ? `Nota berhasil diubah. Total ${formatIDR(receipt.total)} → ${formatIDR(editTotal)} — penyesuaian ledger (${adjSaved} transaksi) sudah dicatat, kas menyesuaikan selisihnya.`
          : totalBerubah || metodeBerubah
            ? 'Nota berhasil diubah. Total/metode berubah tapi tidak ada kas yang bergerak (transfer/QRIS) — jejak penyesuaian sudah dicatat.'
            : 'Nota berhasil diubah.',
        'success',
      );
      await load();
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan perubahan.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function handleCancel() {
    if (!receipt || !canCancel) return;
    if (!cancelReason.trim()) {
      push('Alasan pembatalan wajib diisi.', 'error');
      return;
    }
    setBusy(true);
    try {
      const now = new Date().toISOString();
      // Record reversal di ledger — nota TIDAK dihapus, histori tetap ada.
      // Tunai: kas utama berkurang sebesar total. Transfer/QRIS: kas fisik
      // tidak bergerak (amount 0, account null) — sama seperti penjualan awal.
      const reversal: Omit<CashTransaction, 'id' | 'idempotencyKey' | 'createdBy' | 'createdAt' | 'isDemo'> = {
        type: 'cash_out',
        account: receipt.metode === 'tunai' ? 'utama' : null,
        amount: receipt.metode === 'tunai' ? -receipt.total : 0,
        method: receipt.metode,
        relatedReceiptId: receipt.id,
        relatedReceiptNumber: receipt.nomor,
        catatan: `Reversal nota ${receipt.nomor} — ${cancelReason.trim()}`,
      };
      try {
        await addRecord('cashTransactions', {
          ...reversal,
          id: newId('tx'),
          idempotencyKey: `reversal_${receipt.id}`,
          createdBy: userId,
          createdAt: now,
          isDemo: receipt.isDemo,
        });
      } catch (e) {
        // Reversal sudah pernah dibuat (idempotencyKey duplikat) — lanjut
        // tandai nota batal saja, jangan gandakan ledger.
        if (!(e instanceof DuplicateIdempotencyKeyError)) throw e;
      }
      await db.receipts.update(receipt.id, { status: 'batal', updatedAt: now });
      await logAudit('receipt.cancel', 'receipt', userId, {
        entitasId: receipt.id,
        detail: `Batalkan nota ${receipt.nomor} (${formatIDR(receipt.total)}): ${cancelReason.trim()}`,
        before: JSON.stringify({ status: receipt.status }),
        after: JSON.stringify({ status: 'batal' }),
        isDemo: receipt.isDemo,
      });
      setCancelOpen(false);
      setCancelReason('');
      push('Nota dibatalkan. Reversal tercatat di ledger; nota tetap tersimpan.', 'success');
      await load();
    } catch {
      push('Gagal membatalkan nota.', 'error');
    } finally {
      setBusy(false);
    }
  }

  async function downloadPdf() {
    if (!receipt) return;
    setPdfBusy(true);
    try {
      const { jsPDF } = await import('jspdf');
      const autoTable = (await import('jspdf-autotable')).default;
      const doc = new jsPDF();
      doc.setFontSize(16);
      doc.text(store.nama, 105, 16, { align: 'center' });
      doc.setFontSize(10);
      if (store.alamat) doc.text(store.alamat, 105, 23, { align: 'center' });
      if (store.telepon) doc.text(`Telp: ${store.telepon}`, 105, 29, { align: 'center' });
      doc.setFontSize(11);
      doc.text(`No. Nota: ${receipt.nomor}`, 14, 40);
      doc.text(`${formatTanggalWIB(receipt.tanggal)} ${formatWaktuWIB(receipt.tanggal)} WIB`, 14, 46);
      doc.text(`Pelanggan: ${receipt.pelanggan ?? '-'}`, 14, 52);
      doc.text(`Kasir: ${receipt.staffNama ?? '-'}`, 14, 58);
      autoTable(doc, {
        startY: 64,
        head: [['Barang', 'Qty', 'Harga', 'Jumlah']],
        body: receipt.items.map((it) => [it.nama, String(it.qty), formatIDR(it.hargaSatuan), formatIDR(it.jumlah)]),
        styles: { fontSize: 10 },
        headStyles: { fillColor: [22, 163, 74] },
      });
      const y = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 70;
      let cy = y + 10;
      doc.setFontSize(11);
      doc.text(`Subtotal: ${formatIDR(receipt.items.reduce((s, it) => s + it.jumlah, 0))}`, 14, cy);
      cy += 7;
      if ((receipt.ongkir ?? 0) > 0) {
        doc.text(`Biaya tambahan: ${formatIDR(receipt.ongkir ?? 0)}`, 14, cy);
        cy += 7;
      }
      doc.setFontSize(13);
      doc.text(`TOTAL: ${formatIDR(receipt.total)}`, 14, cy);
      cy += 8;
      doc.setFontSize(11);
      doc.text(`Pembayaran: ${metodeLabel(receipt.metode)}`, 14, cy);
      if (receipt.metode === 'tunai') {
        cy += 7;
        doc.text(`Uang diterima: ${receipt.diterima !== undefined ? formatIDR(receipt.diterima) : '-'}`, 14, cy);
        cy += 7;
        doc.text(`Kembalian: ${receipt.kembalian !== undefined ? formatIDR(receipt.kembalian) : '-'}`, 14, cy);
      }
      cy += 10;
      doc.setFontSize(10);
      doc.text(`Status: ${receiptStatusLabel(receipt.status)} · Verifikasi: ${verificationLabel(receipt.verificationStatus)}`, 14, cy);
      doc.save(`${receipt.nomor}.pdf`);
      push('PDF nota diunduh.', 'success');
    } catch {
      push('Gagal membuat PDF.', 'error');
    } finally {
      setPdfBusy(false);
    }
  }

  async function shareReceipt() {
    if (!receipt) return;
    const text = `Nota ${receipt.nomor} — ${store.nama} — Total ${formatIDR(receipt.total)} (${metodeLabel(receipt.metode)})`;
    const url = window.location.href;
    try {
      if (navigator.share) {
        await navigator.share({ title: `Nota ${receipt.nomor}`, text, url });
        return;
      }
      throw new Error('share tidak tersedia');
    } catch (e) {
      // Batal share oleh pengguna (AbortError) bukan kegagalan — diam saja.
      if (e instanceof DOMException && e.name === 'AbortError') return;
      try {
        await navigator.clipboard.writeText(`${text}\n${url}`);
        push('Tautan nota disalin.', 'success');
      } catch {
        push('Bagikan tidak tersedia di browser ini.', 'error');
      }
    }
  }

  if (loading) {
    return (
      <div className="stack">
        <h1 className="page-title">Detail Nota</h1>
        <p className="muted">Memuat nota…</p>
      </div>
    );
  }

  if (forbidden) {
    return (
      <div className="stack">
        <h1 className="page-title">Detail Nota</h1>
        <GlassCard className="hero-card">
          <p className="muted">Anda tidak berhak melihat nota ini (nota milik staff lain).</p>
          <Link href="/nota" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Semua Nota
          </Link>
        </GlassCard>
      </div>
    );
  }

  if (!receipt) {
    return (
      <div className="stack">
        <h1 className="page-title">Detail Nota</h1>
        <GlassCard className="hero-card">
          <p className="muted">Nota tidak ditemukan.</p>
          <Link href="/nota" className="btn btn-ghost" style={{ marginTop: 12 }}>
            <ArrowLeft size={17} /> Kembali ke Semua Nota
          </Link>
        </GlassCard>
      </div>
    );
  }

  const photoSrc = image?.dataUrl;
  const isBatal = receipt.status === 'batal';

  return (
    <div className="stack">
      <style>{`
        .verify-tabbar { display: none; }
        @media (max-width: 899px) {
          .verify-tabbar { display: flex; gap: 8px; }
          .verify-panel-mobile-hidden { display: none; }
        }
        @media print {
          body * { visibility: hidden !important; }
          .print-area, .print-area * { visibility: visible !important; }
          .print-area { position: absolute; left: 0; top: 0; width: 100%; }
          .print-area .glass-panel { background: #fff !important; color: #111 !important; border-color: #999 !important; box-shadow: none !important; }
          .print-area .muted { color: #555 !important; }
          .print-area .badge { border-color: #999 !important; color: #111 !important; background: #fff !important; }
        }
      `}</style>

      <header>
        <Link href="/nota" className="btn btn-ghost" style={{ padding: '8px 14px', fontSize: 13.5, marginBottom: 10 }}>
          <ArrowLeft size={16} /> Semua Nota
        </Link>
        <h1 className="page-title">{receipt.nomor}</h1>
        <p className="page-sub">
          {formatTanggalWIB(receipt.tanggal)} · {formatWaktuWIB(receipt.tanggal)} WIB
          {' · '}dibuat {formatTanggalWaktuWIB(receipt.createdAt)} WIB
        </p>
      </header>

      {/* Tab mobile: Foto Asli | Nota Digital */}
      {photoSrc ? (
        <div className="verify-tabbar" role="tablist" aria-label="Tampilan verifikasi">
          <button
            className={`btn ${tab === 'foto' ? 'btn-primary' : 'btn-ghost'}`}
            style={{ flex: 1 }}
            onClick={() => setTab('foto')}
            role="tab"
            aria-selected={tab === 'foto'}
          >
            <Camera size={16} /> Foto Asli
          </button>
          <button
            className={`btn ${tab === 'nota' ? 'btn-primary' : 'btn-ghost'}`}
            style={{ flex: 1 }}
            onClick={() => setTab('nota')}
            role="tab"
            aria-selected={tab === 'nota'}
          >
            Nota Digital
          </button>
        </div>
      ) : null}

      {/* Verifikasi berdampingan */}
      <div className="verify-grid">
        {/* KIRI: foto fisik asli */}
        <section className={photoSrc && tab !== 'foto' ? 'verify-panel-mobile-hidden' : ''}>
          <GlassCard className="hero-card">
            <h2 className="section-title" style={{ marginBottom: 10 }}>
              <Camera size={17} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Foto Fisik Asli
            </h2>
            {photoSrc ? (
              <div style={{ position: 'relative' }}>
                <img
                  src={photoSrc}
                  alt={`Foto asli nota ${receipt.nomor}`}
                  className="verify-photo"
                  onClick={() => setLightbox(true)}
                />
                <button
                  className="icon-btn"
                  style={{ position: 'absolute', right: 10, bottom: 10 }}
                  onClick={() => setLightbox(true)}
                  aria-label="Perbesar foto"
                >
                  <ZoomIn size={18} />
                </button>
              </div>
            ) : (
              <p className="muted">
                Tidak ada foto fisik terlampir — nota ini dibuat manual (bukan dari scan).
              </p>
            )}
            <p className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
              Klik foto untuk melihat ukuran penuh.
            </p>
            {photoSrc ? (
              <div style={{ marginTop: 10 }}>
                <a
                  href={photoSrc}
                  download={`nota-${receipt.nomor}.jpg`}
                  className="btn btn-ghost"
                  style={{ fontSize: 13.5 }}
                >
                  <Download size={16} /> Unduh Foto Nota
                </a>
              </div>
            ) : null}
          </GlassCard>
        </section>

        {/* KANAN: nota digital */}
        <section className={photoSrc && tab !== 'nota' ? 'verify-panel-mobile-hidden' : ''}>
          <GlassCard className="hero-card print-area">
            <ReceiptView receipt={receipt} store={store} />
          </GlassCard>
        </section>
      </div>

      {/* Bukti pembayaran transfer/QRIS (bila ada) + unduh untuk lampiran manual WA */}
      {receipt.metode !== 'tunai' ? (
        <GlassCard className="hero-card">
          <h2 className="section-title" style={{ marginBottom: 10 }}>
            Bukti Pembayaran ({metodeLabel(receipt.metode)})
          </h2>
          {buktiImage ? (
            <div>
              <img
                src={buktiImage.dataUrl}
                alt={`Bukti pembayaran nota ${receipt.nomor}`}
                style={{ maxWidth: '100%', borderRadius: 12, border: '1px solid var(--border-bright)' }}
              />
              <div style={{ marginTop: 10 }}>
                <a
                  href={buktiImage.dataUrl}
                  download={`bukti-${receipt.nomor}.jpg`}
                  className="btn btn-ghost"
                  style={{ fontSize: 13.5 }}
                >
                  <Download size={16} /> Unduh Bukti Pembayaran
                </a>
              </div>
            </div>
          ) : (
            <p className="muted" style={{ fontSize: 13.5 }}>
              Belum ada foto bukti {metodeLabel(receipt.metode).toLowerCase()} terlampir pada
              nota ini — pesan WA ke bos akan menulis itu dengan jujur.
            </p>
          )}
        </GlassCard>
      ) : null}

      {/* Kartu info staff */}
      <GlassCard className="hero-card">
        <h2 className="section-title" style={{ marginBottom: 10 }}>Info Staff</h2>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
          {receipt.staffFotoUrl ? (
            <img
              src={receipt.staffFotoUrl}
              alt={`Foto ${receipt.staffNama ?? 'staff'}`}
              style={{ width: 64, height: 64, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border-bright)' }}
            />
          ) : (
            <span
              style={{
                width: 64,
                height: 64,
                borderRadius: '50%',
                display: 'grid',
                placeItems: 'center',
                background: 'var(--accent-soft)',
                border: '1px solid rgba(34,197,94,0.4)',
                color: 'var(--accent)',
                flex: 'none',
              }}
            >
              <User size={30} />
            </span>
          )}
          <div>
            <div style={{ fontWeight: 800, fontSize: 16 }}>{receipt.staffNama ?? '—'}</div>
            <div className="muted" style={{ fontSize: 13 }}>
              Waktu scan / dibuat: {formatTanggalWaktuWIB(receipt.createdAt)} WIB
            </div>
            <div className="muted" style={{ fontSize: 13 }}>
              Nomor nota dibuat {tanggalWIB(new Date(receipt.tanggal))}
            </div>
            {receipt.staffFotoUrl ? null : (
              <div className="muted" style={{ fontSize: 12.5 }}>Foto muka staff tidak terlampir.</div>
            )}
          </div>
        </div>
      </GlassCard>

      {/* Status verifikasi saat ini */}
      <GlassCard className="hero-card">
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <span className="field-label">Status verifikasi:</span>
          <Badge tone={verificationTone(receipt.verificationStatus)}>
            {verificationLabel(receipt.verificationStatus)}
          </Badge>
          <Badge tone={receiptStatusTone(receipt.status)}>{receiptStatusLabel(receipt.status)}</Badge>
        </div>
        {receipt.verificationNote ? (
          <p style={{ marginTop: 8, fontSize: 14 }}>
            <strong>Catatan bos:</strong> {receipt.verificationNote}
          </p>
        ) : null}
        {receipt.verifiedBy && receipt.verifiedAt ? (
          <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
            Diverifikasi oleh {receipt.verifiedBy} · {formatTanggalWaktuWIB(receipt.verifiedAt)} WIB
          </p>
        ) : null}
        {isBoss && !isBatal ? (
          <div className="row" style={{ marginTop: 14, flexWrap: 'wrap' }}>
            <Btn
              variant="primary"
              loading={busy}
              disabled={receipt.verificationStatus === 'diterima'}
              onClick={() => handleVerify(true)}
            >
              <Check size={17} /> Terima
            </Btn>
            <Btn variant="outline" loading={busy} onClick={() => { setFixNote(''); setFixOpen(true); }}>
              <MessageSquareWarning size={17} /> Minta Perbaiki
            </Btn>
          </div>
        ) : null}
        {!isBoss && receipt.verificationStatus === 'perlu_perbaikan' ? (
          <p className="muted" style={{ fontSize: 13.5, marginTop: 10 }}>
            Bos meminta perbaikan pada nota ini. Perbaiki lewat tombol Edit di bawah, lalu bos akan
            memverifikasi ulang.
          </p>
        ) : null}
      </GlassCard>

      {/* Aksi: cetak / PDF / bagikan / edit / batal */}
      <GlassCard className="hero-card">
        <h2 className="section-title" style={{ marginBottom: 12 }}>Aksi</h2>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <WaShareButton
            receipt={receipt}
            fotoNotaDataUrl={photoSrc ?? null}
            buktiDataUrl={buktiImage?.dataUrl ?? null}
            staffNama={userName}
          />
          <Btn variant="ghost" onClick={() => window.print()}>
            <Printer size={17} /> Cetak
          </Btn>
          <Btn variant="ghost" loading={pdfBusy} onClick={downloadPdf}>
            <Download size={17} /> Download PDF
          </Btn>
          <Btn variant="ghost" onClick={shareReceipt}>
            <Share2 size={17} /> Bagikan
          </Btn>
          {canEdit ? (
            <Btn variant="outline" onClick={openEdit}>
              <Pencil size={17} /> Edit Nota
            </Btn>
          ) : null}
          {canCancel ? (
            <Btn variant="danger" onClick={() => { setCancelReason(''); setCancelOpen(true); }}>
              <Ban size={17} /> Batalkan Nota
            </Btn>
          ) : null}
        </div>
        {isBatal ? (
          <p className="muted" style={{ fontSize: 13, marginTop: 10 }}>
            Nota batal — reversal sudah tercatat di ledger dan nota tetap tersimpan sebagai arsip.
          </p>
        ) : null}
      </GlassCard>

      {/* Lightbox foto ukuran penuh */}
      {lightbox && photoSrc ? (
        <div className="lightbox" onClick={() => setLightbox(false)} role="dialog" aria-label="Foto nota ukuran penuh">
          <button
            className="icon-btn"
            style={{ position: 'absolute', top: 16, right: 16 }}
            onClick={() => setLightbox(false)}
            aria-label="Tutup"
          >
            <X size={20} />
          </button>
          <img src={photoSrc} alt={`Foto asli nota ${receipt.nomor} ukuran penuh`} onClick={(e) => e.stopPropagation()} />
        </div>
      ) : null}

      {/* Modal: Minta Perbaiki */}
      <Modal open={fixOpen} onClose={() => setFixOpen(false)} title="Minta Perbaiki Nota">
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
            <Btn variant="ghost" onClick={() => setFixOpen(false)}>Batal</Btn>
            <Btn
              variant="primary"
              loading={busy}
              disabled={!fixNote.trim()}
              onClick={() => handleVerify(false)}
            >
              Kirim Perbaikan
            </Btn>
          </div>
        </div>
      </Modal>

      {/* Modal: Edit Nota */}
      <Modal open={editOpen} onClose={() => setEditOpen(false)} title={`Edit Nota ${receipt.nomor}`}>
        <div className="stack">
          <p className="muted" style={{ fontSize: 13.5 }}>
            Perubahan dicatat di audit log (nilai lama → baru). Bila total atau metode
            pembayaran berubah, penyesuaian ledger dibuat otomatis: kas menyesuaikan
            selisih (tunai), atau dicatat sebagai jejak tanpa menggerakkan kas
            (transfer/QRIS).
          </p>
          <TextInput
            label="Pelanggan"
            value={editPelanggan}
            onChange={(e) => setEditPelanggan(e.target.value)}
            placeholder="Nama pelanggan (opsional)"
          />
          <div className="stack" style={{ gap: 10 }}>
            {editRows.map((row, idx) => (
              <div key={row.id} style={{ display: 'grid', gridTemplateColumns: '1fr 64px 1fr 34px', gap: 8, alignItems: 'end' }}>
                <TextInput
                  label={idx === 0 ? 'Barang' : undefined}
                  value={row.nama}
                  onChange={(e) =>
                    setEditRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, nama: e.target.value } : r)))
                  }
                  placeholder="Nama barang"
                />
                <label className="field">
                  {idx === 0 ? <span className="field-label">Qty</span> : null}
                  <input
                    type="number"
                    className="input"
                    min={1}
                    step={1}
                    value={row.qty}
                    onChange={(e) =>
                      setEditRows((prev) =>
                        prev.map((r) => (r.id === row.id ? { ...r, qty: Math.max(1, Math.trunc(Number(e.target.value)) || 1) } : r)),
                      )
                    }
                  />
                </label>
                <MoneyInput
                  label={idx === 0 ? 'Harga satuan' : undefined}
                  value={row.hargaSatuan}
                  onChange={(n) =>
                    setEditRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, hargaSatuan: Math.max(0, Math.trunc(n)) } : r)))
                  }
                />
                <button
                  className="icon-btn"
                  style={{ marginBottom: 2 }}
                  onClick={() => setEditRows((prev) => prev.filter((r) => r.id !== row.id))}
                  disabled={editRows.length <= 1}
                  aria-label="Hapus baris"
                >
                  <X size={16} />
                </button>
              </div>
            ))}
          </div>
          <Btn
            variant="ghost"
            onClick={() =>
              setEditRows((prev) => [...prev, { id: newId('it'), nama: '', qty: 1, hargaSatuan: 0 }])
            }
          >
            + Tambah Barang
          </Btn>
          <MoneyInput label="Biaya tambahan / ongkir" value={editOngkir} onChange={(n) => setEditOngkir(Math.max(0, Math.trunc(n)))} />
          <label className="field">
            <span className="field-label">Metode pembayaran</span>
            <select className="input" value={editMetode} onChange={(e) => setEditMetode(e.target.value as PaymentMethod)}>
              <option value="tunai">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
            </select>
          </label>
          {editMetode === 'tunai' ? (
            <>
              <MoneyInput label="Uang diterima" value={editDiterima} onChange={(n) => setEditDiterima(Math.max(0, Math.trunc(n)))} />
              <p style={{ fontSize: 14 }}>
                Kembalian: <strong>{formatIDR(Math.max(0, editKembalian))}</strong>
                {editKembalian < 0 ? <span style={{ color: '#f87171' }}> — uang diterima kurang dari total!</span> : null}
              </p>
            </>
          ) : null}
          <p style={{ fontSize: 15 }}>
            Total baru: <strong>{formatIDR(editTotal)}</strong>
            {receipt.total !== editTotal ? (
              <span className="muted"> (sebelumnya {formatIDR(receipt.total)})</span>
            ) : null}
          </p>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => setEditOpen(false)}>Batal</Btn>
            <Btn variant="primary" loading={busy} onClick={handleSaveEdit}>
              Simpan Perubahan
            </Btn>
          </div>
        </div>
      </Modal>

      {/* Modal: Batalkan Nota */}
      <Modal open={cancelOpen} onClose={() => setCancelOpen(false)} title="Batalkan Nota">
        <div className="stack">
          <p style={{ fontSize: 14 }}>
            Nota <strong>{receipt.nomor}</strong> ({formatIDR(receipt.total)}) akan dibatalkan.
            {receipt.metode === 'tunai'
              ? ' Kas utama akan berkurang sebesar total (reversal).'
              : ' Tidak ada kas fisik yang bergerak (transfer/QRIS).'}{' '}
            Nota <strong>tidak dihapus</strong> — tetap tersimpan sebagai arsip beserta reversal-nya.
          </p>
          <label className="field">
            <span className="field-label">Alasan pembatalan *</span>
            <textarea
              className="input"
              rows={3}
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder="Contoh: pelanggan membatalkan pesanan…"
            />
          </label>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => setCancelOpen(false)}>Batal</Btn>
            <Btn variant="danger" loading={busy} disabled={!cancelReason.trim()} onClick={handleCancel}>
              <Ban size={17} /> Ya, Batalkan Nota
            </Btn>
          </div>
        </div>
      </Modal>

      <Toast toasts={toasts} />
    </div>
  );
}
