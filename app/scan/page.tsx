'use client';
/**
 * app/scan/page.tsx — alur scan nota FOTO SAJA (tanpa OCR):
 *
 * name (nama karyawan wajib diisi dulu)
 *   -> capture (kamera belakang / galeri)
 *   -> selfie (kamera depan, otomatis; gagal = pakai foto profil / "tidak tersedia", scan tetap jalan)
 *   -> edit (putar, brightness/contrast, grayscale, sharpen, crop drag-select)
 *   -> review (draf kosong — staff ketik total manual, lalu pop-up "Cek Lagi")
 *   -> pop-up "Cek Lagi" -> Simpan Nota (satu-satunya jalur simpan)
 *   -> done (nomor nota + ringkasan)
 *
 * TIDAK ADA OCR di alur ini (perintah user 14:06 WIB 6 Des 2026): hasil
 * scan adalah FOTO nota itu sendiri. lib/ocr.ts tetap ada tapi hanya
 * dipakai untuk util canvas murni (preprocessImage/compressImage/
 * cropImage/makeThumbnail) — runOcr/parseReceiptText TIDAK pernah dipanggil
 * di sini, dan TIDAK ADA record OcrJob yang dibuat.
 *
 * Simpan: ReceiptImage (foto asli terkompresi, putar/kontras/crop sudah
 * diterapkan) + Receipt + [bila transfer/QRIS] ReceiptImage kedua sebagai
 * bukti (Receipt.buktiImageId) + CashTransaction via applySale (tunai:
 * kas += total, BUKAN diterima; transfer/QRIS: kas fisik += 0) + audit log.
 * IdempotencyKey per sesi scan + tombol disabled saat menyimpan mencegah
 * double-submit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, CheckCircle2, Crop, RotateCw, ScanLine, ShieldAlert, Sparkles, User as UserIcon } from 'lucide-react';
import CameraCapture from '@/components/CameraCapture';
import ScanReview, { type ReceiptDraft, type SelfieStatus } from '@/components/ScanReview';
import WaShareButton from '@/components/WaShareButton';
import { Badge, Btn, GlassCard, TextInput, Toast, useToast } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth';
import { addRecord, db, DuplicateIdempotencyKeyError, logAudit, newId } from '@/lib/db';
import { formatIDR, tanggalWIB } from '@/lib/format';
import { applySale, nextReceiptNumber } from '@/lib/ledger';
import { compressImage, cropImage, makeThumbnail, preprocessImage } from '@/lib/ocr';
import type { CashTransaction, Receipt, ReceiptImage, User } from '@/lib/types';

type Step = 'name' | 'capture' | 'selfie' | 'edit' | 'review' | 'done';

interface CropRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/** Pilih area persegi dengan drag di atas pratinjau foto (mouse + sentuh). */
function CropSelector({
  src,
  onApply,
}: {
  src: string;
  onApply: (rect: { x: number; y: number; width: number; height: number }) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);
  const [sel, setSel] = useState<CropRect | null>(null);
  const [dragging, setDragging] = useState(false);

  const point = (e: React.PointerEvent) => {
    const box = boxRef.current?.getBoundingClientRect();
    if (!box) return { x: 0, y: 0 };
    return { x: e.clientX - box.left, y: e.clientY - box.top };
  };

  const onDown = (e: React.PointerEvent) => {
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
    const p = point(e);
    setSel({ x0: p.x, y0: p.y, x1: p.x, y1: p.y });
    setDragging(true);
  };
  const onMove = (e: React.PointerEvent) => {
    if (!dragging || !sel) return;
    const p = point(e);
    setSel({ ...sel, x1: p.x, y1: p.y });
  };
  const onUp = () => setDragging(false);

  const apply = () => {
    const img = imgRef.current;
    const box = boxRef.current;
    if (!img || !box || !sel) return;
    const dispW = box.clientWidth;
    const dispH = box.clientHeight;
    const scaleX = img.naturalWidth / dispW;
    const scaleY = img.naturalHeight / dispH;
    const x = Math.min(sel.x0, sel.x1) * scaleX;
    const y = Math.min(sel.y0, sel.y1) * scaleY;
    const w = Math.abs(sel.x1 - sel.x0) * scaleX;
    const h = Math.abs(sel.y1 - sel.y0) * scaleY;
    if (w < 20 || h < 20) return;
    onApply({ x, y, width: w, height: h });
    setSel(null);
  };

  const rect =
    sel !== null
      ? {
          left: Math.min(sel.x0, sel.x1),
          top: Math.min(sel.y0, sel.y1),
          width: Math.abs(sel.x1 - sel.x0),
          height: Math.abs(sel.y1 - sel.y0),
        }
      : null;

  return (
    <div>
      <div
        ref={boxRef}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        style={{ position: 'relative', touchAction: 'none', cursor: 'crosshair', userSelect: 'none' }}
      >
        <img ref={imgRef} src={src} alt="Pratinjau foto nota" style={{ width: '100%', display: 'block', borderRadius: 12, border: '1px solid var(--border)' }} draggable={false} />
        {rect && (
          <div
            style={{
              position: 'absolute',
              left: rect.left,
              top: rect.top,
              width: rect.width,
              height: rect.height,
              border: '2px solid #22c55e',
              background: 'rgba(34,197,94,0.15)',
              pointerEvents: 'none',
            }}
          />
        )}
      </div>
      <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
        Seret di atas foto untuk memilih area nota, lalu tekan Terapkan Crop.
      </p>
      <div className="row" style={{ marginTop: 8 }}>
        <Btn variant="outline" onClick={apply} disabled={!sel}>
          <Crop size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Terapkan Crop
        </Btn>
        {sel && (
          <Btn variant="ghost" onClick={() => setSel(null)}>
            Batalkan Pilihan
          </Btn>
        )}
      </div>
    </div>
  );
}

/** Ukuran byte kira-kira dari sebuah dataUrl base64. */
function dataUrlSizeBytes(dataUrl: string): number {
  const b64 = dataUrl.split(',')[1] ?? '';
  return Math.round((b64.length * 3) / 4);
}

/** Draf kosong untuk review: tanpa item, total 0 — staff ketik manual. */
function emptyDraft(): ReceiptDraft {
  return {
    toko: '',
    tanggalIso: new Date().toISOString(),
    items: [],
    diskon: 0,
    ongkir: 0,
    total: 0,
    metode: 'tunai',
    diterima: 0,
    buktiDataUrl: null,
  };
}

export default function ScanPage() {
  const { toasts, push } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [step, setStep] = useState<Step>('name');
  /** Nama karyawan yang memfoto — wajib diisi di langkah pertama, menempel
   * di nota sebagai staffNama (bukan user.nama). */
  const [staffNama, setStaffNama] = useState('');
  const [originalPhoto, setOriginalPhoto] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [selfieStatus, setSelfieStatus] = useState<SelfieStatus>('tidak-tersedia');
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [grayscale, setGrayscale] = useState(false);
  const [sharpen, setSharpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedNomor, setSavedNomor] = useState<string | null>(null);
  const [savedTotal, setSavedTotal] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  /** Nota + foto yang baru disimpan — untuk tombol WA di layar sukses. */
  const [savedReceipt, setSavedReceipt] = useState<Receipt | null>(null);
  const [savedFotoDataUrl, setSavedFotoDataUrl] = useState<string | null>(null);
  const [savedBuktiDataUrl, setSavedBuktiDataUrl] = useState<string | null>(null);
  const sessionKeyRef = useRef<string>('');
  const savingRef = useRef(false);

  useEffect(() => {
    setUser(getCurrentUser());
  }, []);

  /** Layar sukses: muat nota + foto/bukti tersimpan untuk tombol WA. */
  useEffect(() => {
    if (step !== 'done' || !savedId) return;
    let hidup = true;
    (async () => {
      try {
        const receipt = await db.receipts.get(savedId);
        if (!hidup || !receipt) return;
        const images = await db.receiptImages.where('receiptId').equals(savedId).toArray();
        if (!hidup) return;
        setSavedReceipt(receipt);
        setSavedFotoDataUrl(images.find((im) => im.id === receipt.imageId)?.dataUrl ?? null);
        setSavedBuktiDataUrl(
          receipt.buktiImageId
            ? (images.find((im) => im.id === receipt.buktiImageId)?.dataUrl ?? null)
            : null,
        );
      } catch {
        // Tombol WA tidak muncul bila muat gagal — nota tetap tersimpan.
      }
    })();
    return () => {
      hidup = false;
    };
  }, [step, savedId]);

  const resetAll = useCallback(() => {
    setStep('name');
    setStaffNama('');
    setOriginalPhoto(null);
    setSelfie(null);
    setSelfieStatus('tidak-tersedia');
    setRotation(0);
    setBrightness(1);
    setContrast(1);
    setGrayscale(false);
    setSharpen(false);
    setSavedNomor(null);
    setSavedId(null);
    setSavedReceipt(null);
    setSavedFotoDataUrl(null);
    setSavedBuktiDataUrl(null);
    sessionKeyRef.current = '';
  }, []);

  const handleCapture = (dataUrl: string) => {
    sessionKeyRef.current = newId('scan');
    setOriginalPhoto(dataUrl);
    setStep('selfie');
  };

  const handleSelfie = async (dataUrl: string) => {
    try {
      const thumb = await makeThumbnail(dataUrl, 256);
      setSelfie(thumb);
      setSelfieStatus('ok');
    } catch {
      setSelfie(null);
      setSelfieStatus('tidak-tersedia');
    }
    setStep('edit');
  };

  const skipSelfie = () => {
    if (user?.fotoUrl) {
      setSelfie(user.fotoUrl);
      setSelfieStatus('profil');
    } else {
      setSelfie(null);
      setSelfieStatus('tidak-tersedia');
    }
    setStep('edit');
  };

  const handleDemoPhoto = async () => {
    try {
      const res = await fetch('/demo/tasik-jaya.jpg');
      if (!res.ok) throw new Error('Foto demo tidak ditemukan');
      const blob = await res.blob();
      const reader = new FileReader();
      reader.onload = () => {
        sessionKeyRef.current = newId('scan');
        setOriginalPhoto(String(reader.result));
        setRotation(70);
        setGrayscale(true);
        setSharpen(true);
        setStep('selfie');
        push('Foto demo TASIK JAYA dimuat. Foto ini miring ~70° — putaran sudah disetel, selfie tetap diminta.', 'info');
      };
      reader.readAsDataURL(blob);
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal memuat foto demo.', 'error');
    }
  };

  const handleCrop = async (rect: { x: number; y: number; width: number; height: number }) => {
    if (!originalPhoto) return;
    try {
      const cropped = await cropImage(originalPhoto, rect);
      setOriginalPhoto(cropped);
      push('Crop diterapkan.', 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : 'Crop gagal.', 'error');
    }
  };

  /**
   * Lanjut ke isi total: terapkan putar/kontras/crop ke foto (canvas murni,
   * BUKAN pembaca teks) lalu ke layar review dengan draf kosong. Bila
   * preprocessing gagal, pakai foto asli — alur tetap jalan.
   */
  const handleToReview = async () => {
    if (!originalPhoto) return;
    setProcessing(true);
    try {
      const processed = await preprocessImage(originalPhoto, {
        rotation,
        brightness,
        contrast,
        grayscale,
        sharpen,
      });
      setOriginalPhoto(processed);
    } catch {
      push('Perbaikan foto gagal diterapkan — memakai foto asli.', 'info');
    } finally {
      setProcessing(false);
      setStep('review');
    }
  };

  const handleSave = async (draft: ReceiptDraft) => {
    if (!user || !originalPhoto || savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const sessionKey = sessionKeyRef.current || newId('scan');
      const now = new Date();
      const nowIso = now.toISOString();
      const prefix = `TJ-${tanggalWIB(now).replace(/-/g, '')}-`;
      const existing = await db.receipts.where('nomor').startsWith(prefix).toArray();
      const nomor = nextReceiptNumber(now, existing.map((r) => r.nomor));

      const diterima = draft.metode === 'tunai' ? draft.diterima : draft.total;
      const saleTx = applySale({ total: draft.total, diterima, metode: draft.metode });

      const receiptId = newId('rcp');
      const compressed = await compressImage(originalPhoto, 1600, 0.82);
      const imageId = newId('img');

      const image: ReceiptImage = {
        id: imageId,
        idempotencyKey: `${sessionKey}_img`,
        receiptId,
        dataUrl: compressed,
        mime: 'image/jpeg',
        sizeBytes: dataUrlSizeBytes(compressed),
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

      // Bukti transfer/QRIS (bila ada): ReceiptImage kedua + Receipt.buktiImageId.
      let buktiImageId: string | undefined;
      if (draft.buktiDataUrl) {
        const buktiCompressed = await compressImage(draft.buktiDataUrl, 1600, 0.82);
        buktiImageId = newId('img');
        const buktiImage: ReceiptImage = {
          id: buktiImageId,
          idempotencyKey: `${sessionKey}_bukti`,
          receiptId,
          dataUrl: buktiCompressed,
          mime: 'image/jpeg',
          sizeBytes: dataUrlSizeBytes(buktiCompressed),
          createdBy: user.id,
          createdAt: nowIso,
          isDemo: false,
        };
        await addRecord('receiptImages', buktiImage);
      }

      const receipt: Receipt = {
        id: receiptId,
        idempotencyKey: `${sessionKey}_receipt`,
        nomor,
        tanggal: draft.tanggalIso,
        items: draft.items.map((it) => ({
          id: it.id,
          nama: it.nama,
          qty: it.qty,
          hargaSatuan: it.hargaSatuan,
          jumlah: it.jumlah,
          lowConfidence: it.lowConfidence,
          catatan: it.note,
        })),
        ongkir: draft.ongkir,
        total: draft.total,
        metode: draft.metode,
        diterima: draft.metode === 'tunai' ? diterima : undefined,
        kembalian: draft.metode === 'tunai' ? diterima - draft.total : undefined,
        status: 'lunas',
        sumber: 'scan',
        staffId: user.id,
        staffNama: staffNama.trim(),
        staffFotoUrl: selfie ?? undefined,
        imageId,
        buktiImageId,
        verificationStatus: 'belum_diverifikasi',
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

      const cashTx: CashTransaction = {
        ...saleTx,
        id: newId('tx'),
        idempotencyKey: `${sessionKey}_sale`,
        relatedReceiptId: receiptId,
        relatedReceiptNumber: nomor,
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

      try {
        await addRecord('receiptImages', image);
        await addRecord('receipts', receipt);
        await addRecord('cashTransactions', cashTx);
      } catch (e) {
        if (e instanceof DuplicateIdempotencyKeyError) {
          // Retry / double-submit: nota sudah tersimpan, jangan gandakan ledger.
          push('Nota ini sudah tersimpan sebelumnya (duplikat dicegah).', 'info');
          setSavedNomor(nomor);
          setSavedTotal(draft.total);
          setSavedId(receiptId);
          setStep('done');
          return;
        }
        throw e;
      }

      await logAudit('receipt.create', 'receipt', user.id, {
        entitasId: receiptId,
        detail: `Nota ${nomor} — ${formatIDR(draft.total)} (${draft.metode}), scan oleh ${staffNama.trim()}`,
      });
      await logAudit('sale.create', 'cash_transaction', user.id, {
        entitasId: cashTx.id,
        detail: `Penjualan ${nomor} — ${formatIDR(draft.total)} (${draft.metode})`,
      });

      setSavedNomor(nomor);
      setSavedTotal(draft.total);
      setSavedId(receiptId);
      setStep('done');
      push(`Nota ${nomor} tersimpan ke kas.`, 'success');
    } catch (e) {
      push(e instanceof Error ? `Gagal menyimpan: ${e.message}` : 'Gagal menyimpan nota.', 'error');
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  };

  // BOS monitoring-only (rombak 6 Des 2026): bos TIDAK scan nota.
  // Alur scan di bawah ini TIDAK diubah — hanya gate peran di depan.
  if (user?.role === 'BOS') {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Scan Nota</h1>
          <p className="page-sub">Arahkan kamera ke nota fisik — staff mengoreksi sebelum simpan.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya staff — Mode Bos hanya memantau, tidak scan nota.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Scan nota dilakukan oleh staff. Bos memantau nota masuk dari dashboard (Antrian
            Verifikasi).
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
        <h1 className="page-title">Scan Nota</h1>
        <p className="page-sub">Foto nota, ketik total manual, cek lagi, simpan. Hasil scan adalah foto nota itu sendiri.</p>
      </header>

      <Toast toasts={toasts} />

      {step === 'name' && (
        <GlassCard className="hero-card">
          <div className="stack">
            <div>
              <h2 className="section-title">Siapa yang scan?</h2>
              <p className="muted" style={{ fontSize: 13 }}>
                Isi nama karyawan yang memfoto nota ini. Nama ini menempel di nota beserta foto muka, untuk
                verifikasi bos.
              </p>
            </div>
            <TextInput
              label="Nama karyawan"
              value={staffNama}
              placeholder="cth. Andi"
              autoFocus
              autoComplete="off"
              onChange={(e) => setStaffNama(e.target.value)}
            />
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Btn onClick={() => setStep('capture')} disabled={staffNama.trim().length === 0}>
                <Camera size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Lanjut ke Kamera
              </Btn>
            </div>
            {staffNama.trim().length === 0 && (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                Isi nama dulu — tombol kamera aktif setelah nama terisi.
              </p>
            )}
          </div>
        </GlassCard>
      )}

      {step === 'capture' && (
        <>
          <CameraCapture
            facingMode="environment"
            title="Pindai Nota"
            subtitle="Arahkan kamera ke nota • Nota TJ Kasir"
            captureLabel="Ambil Foto Nota"
            onCapture={handleCapture}
            onCancel={() => setStep('name')}
          />
          <GlassCard className="hero-card">
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <Sparkles size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <p className="muted" style={{ fontSize: 13, margin: 0, flex: 1 }}>
                Belum ada nota? Coba foto demo TASIK JAYA (tulisan tangan miring + watermark). Foto ini miring ~70° —
                putaran sudah disetel, selfie tetap diminta.
              </p>
              <Btn variant="outline" onClick={handleDemoPhoto}>
                Pakai Foto Demo TASIK JAYA
              </Btn>
            </div>
          </GlassCard>
        </>
      )}

      {step === 'selfie' && (
        <>
          <GlassCard className="hero-card">
            <div className="row" style={{ gap: 10 }}>
              <UserIcon size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <p style={{ fontSize: 14, margin: 0 }}>
                <strong>Foto muka staff (otomatis).</strong>{' '}
                <span className="muted">
                  Hadapkan kamera depan ke wajah {staffNama.trim() || 'staff'} sebagai bukti siapa yang scan. Foto ini
                  terlampir di nota untuk verifikasi bos. Kalau gagal, scan tetap jalan — pakai foto profil, atau
                  dicatat &quot;foto muka tidak tersedia&quot;.
                </span>
              </p>
            </div>
          </GlassCard>
          <CameraCapture
            facingMode="user"
            title="Foto Muka Staff"
            subtitle="Kamera depan — wajah staff yang sedang scan"
            captureLabel="Ambil Foto Muka"
            onCapture={handleSelfie}
            onCancel={skipSelfie}
          />
          <Btn variant="ghost" onClick={skipSelfie}>
            Lewati — Pakai Foto Profil
          </Btn>
        </>
      )}

      {step === 'edit' && originalPhoto && (
        <GlassCard className="hero-card">
          <div className="stack">
            <div>
              <h2 className="section-title">Perbaiki Foto Sebelum Disimpan</h2>
              <p className="muted" style={{ fontSize: 13 }}>
                Putar bila nota miring, naikkan kontras bila tulisan pudar, atau crop ke area nota. Perbaikan ini
                diterapkan ke foto yang disimpan.
              </p>
            </div>

            <CropSelector src={originalPhoto} onApply={handleCrop} />

            <div style={{ display: 'grid', gap: 12, gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))' }}>
              <label className="field">
                <span className="field-label">Putar ({rotation}°)</span>
                <span className="row">
                  <input
                    type="range"
                    min={-180}
                    max={180}
                    step={5}
                    value={rotation}
                    onChange={(e) => setRotation(Number(e.target.value))}
                    style={{ flex: 1 }}
                    aria-label="Sudut putar"
                  />
                  <Btn variant="outline" onClick={() => setRotation(((rotation + 90 + 180) % 360) - 180)}>
                    <RotateCw size={16} /> 90°
                  </Btn>
                </span>
              </label>
              <label className="field">
                <span className="field-label">Kecerahan ({brightness.toFixed(2)})</span>
                <input type="range" min={0.5} max={1.5} step={0.05} value={brightness} onChange={(e) => setBrightness(Number(e.target.value))} aria-label="Kecerahan" />
              </label>
              <label className="field">
                <span className="field-label">Kontras ({contrast.toFixed(2)})</span>
                <input type="range" min={0.5} max={1.5} step={0.05} value={contrast} onChange={(e) => setContrast(Number(e.target.value))} aria-label="Kontras" />
              </label>
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <label className="row" style={{ fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={grayscale} onChange={(e) => setGrayscale(e.target.checked)} /> Hitam-putih
              </label>
              <label className="row" style={{ fontSize: 14, cursor: 'pointer' }}>
                <input type="checkbox" checked={sharpen} onChange={(e) => setSharpen(e.target.checked)} /> Tajamkan
              </label>
              <span className="muted" style={{ fontSize: 12 }}>
                Pratinjau di atas menampilkan foto asli; putar/kontras diterapkan saat lanjut ke isi total.
              </span>
            </div>

            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Btn onClick={handleToReview} disabled={processing} loading={processing}>
                <ScanLine size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Lanjut ke Isi Total
              </Btn>
              <Btn variant="outline" onClick={() => setStep('capture')}>
                <Camera size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Scan Ulang
              </Btn>
              <Btn variant="ghost" onClick={resetAll}>
                Batalkan
              </Btn>
            </div>
          </div>
        </GlassCard>
      )}

      {step === 'review' && originalPhoto && user && (
        <ScanReview
          key={sessionKeyRef.current}
          initialDraft={emptyDraft()}
          photoDataUrl={originalPhoto}
          staffNama={staffNama.trim()}
          staffFotoUrl={selfie}
          selfieStatus={selfieStatus}
          saving={saving}
          onSave={handleSave}
          onRescan={resetAll}
        />
      )}

      {step === 'done' && savedNomor && (
        <GlassCard className="hero-card">
          <div className="stack" style={{ alignItems: 'flex-start' }}>
            <Badge tone="success">
              <CheckCircle2 size={14} style={{ verticalAlign: '-2px', marginRight: 4 }} /> Tersimpan
            </Badge>
            <h2 className="section-title">Nota {savedNomor} masuk ke kas</h2>
            <p style={{ fontSize: 15, margin: 0 }}>
              Total <strong>{formatIDR(savedTotal)}</strong> — menunggu verifikasi bos.
            </p>
            {savedReceipt ? (
              <WaShareButton
                receipt={savedReceipt}
                fotoNotaDataUrl={savedFotoDataUrl}
                buktiDataUrl={savedBuktiDataUrl}
                staffNama={staffNama.trim()}
              />
            ) : null}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Btn onClick={resetAll}>
                <ScanLine size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Scan Nota Lain
              </Btn>
              {savedId && (
                <a href={`/nota/${savedId}`} className="btn btn-outline" style={{ textDecoration: 'none' }}>
                  Lihat Nota
                </a>
              )}
            </div>
          </div>
        </GlassCard>
      )}
    </div>
  );
}
