'use client';
/**
 * app/scan/page.tsx — alur scan nota (TANPA jalan pintas):
 *
 * capture (kamera belakang / galeri)
 *   -> selfie (kamera depan, otomatis; gagal = pakai foto profil / "tidak tersedia", scan tetap jalan)
 *   -> edit (putar, brightness/contrast, grayscale, sharpen, crop drag-select)
 *   -> OCR nyata (Tesseract.js ind+eng) -> review (edit inline)
 *   -> pop-up "Cek Lagi" -> Simpan Nota (satu-satunya jalur simpan)
 *   -> done (nomor nota + ringkasan)
 *
 * Simpan: ReceiptImage (foto asli terkompresi) + Receipt + OcrJob +
 * CashTransaction via applySale (tunai: kas += total, BUKAN diterima;
 * transfer/QRIS: kas fisik += 0) + audit log. IdempotencyKey per sesi scan +
 * tombol disabled saat menyimpan mencegah double-submit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, Crop, RotateCw, ScanLine, Sparkles, User as UserIcon } from 'lucide-react';
import CameraCapture from '@/components/CameraCapture';
import ScanReview, { type ReceiptDraft, type SelfieStatus } from '@/components/ScanReview';
import { Badge, Btn, GlassCard, Toast, useToast } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth';
import { addRecord, db, DuplicateIdempotencyKeyError, logAudit, newId } from '@/lib/db';
import { formatIDR, tanggalWIB } from '@/lib/format';
import { applySale, nextReceiptNumber } from '@/lib/ledger';
import {
  compressImage,
  cropImage,
  describeOcrError,
  makeThumbnail,
  parseReceiptText,
  preprocessImage,
  runOcr,
  type OcrFailure,
  type ParsedReceipt,
} from '@/lib/ocr';
import type { CashTransaction, OcrJob, Receipt, ReceiptImage, User } from '@/lib/types';

type Step = 'capture' | 'selfie' | 'edit' | 'review' | 'done';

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

export default function ScanPage() {
  const { toasts, push } = useToast();
  const [user, setUser] = useState<User | null>(null);
  const [step, setStep] = useState<Step>('capture');
  const [originalPhoto, setOriginalPhoto] = useState<string | null>(null);
  const [selfie, setSelfie] = useState<string | null>(null);
  const [selfieStatus, setSelfieStatus] = useState<SelfieStatus>('tidak-tersedia');
  const [rotation, setRotation] = useState(0);
  const [brightness, setBrightness] = useState(1);
  const [contrast, setContrast] = useState(1);
  const [grayscale, setGrayscale] = useState(false);
  const [sharpen, setSharpen] = useState(false);
  const [ocrRunning, setOcrRunning] = useState(false);
  const [ocrProgress, setOcrProgress] = useState(0);
  const [ocrStatus, setOcrStatus] = useState('');
  /** Error OCR PERSISTEN (banner, bukan toast): tetap di layar sampai
   * pengguna tekan Coba Lagi / Isi Manual Saja / batal. */
  const [ocrError, setOcrError] = useState<OcrFailure | null>(null);
  const [parsed, setParsed] = useState<ParsedReceipt | null>(null);
  const [rawText, setRawText] = useState('');
  const [ocrConfidence, setOcrConfidence] = useState(0);
  const [saving, setSaving] = useState(false);
  const [savedNomor, setSavedNomor] = useState<string | null>(null);
  const [savedTotal, setSavedTotal] = useState(0);
  const [savedId, setSavedId] = useState<string | null>(null);
  const sessionKeyRef = useRef<string>('');
  const savingRef = useRef(false);

  useEffect(() => {
    setUser(getCurrentUser());
  }, []);

  const resetAll = useCallback(() => {
    setStep('capture');
    setOriginalPhoto(null);
    setSelfie(null);
    setSelfieStatus('tidak-tersedia');
    setRotation(0);
    setBrightness(1);
    setContrast(1);
    setGrayscale(false);
    setSharpen(false);
    setParsed(null);
    setRawText('');
    setOcrConfidence(0);
    setOcrError(null);
    setSavedNomor(null);
    setSavedId(null);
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

  const handleRunOcr = async () => {
    if (!originalPhoto) return;
    setOcrRunning(true);
    setOcrProgress(0);
    setOcrError(null);
    setOcrStatus('Menyiapkan gambar…');
    try {
      const processed = await preprocessImage(originalPhoto, {
        rotation,
        brightness,
        contrast,
        grayscale,
        sharpen,
      });
      setOcrStatus('Membaca teks (Tesseract)…');
      const result = await runOcr(processed, {
        onProgress: (p, status) => {
          setOcrProgress(Math.round(p * 100));
          setOcrStatus(status === 'recognizing text' ? 'Membaca teks (Tesseract)…' : 'Mengunduh model bahasa…');
        },
      });
      setParsed(result.parsed);
      setRawText(result.rawText);
      setOcrConfidence(result.confidence);
      setStep('review');
      if (result.parsed.needsManualEntry) {
        push('OCR tidak berhasil membaca item/total — isi manual lewat edit inline, lalu Cek Lagi.', 'info');
      } else {
        push(`OCR selesai (confidence ${Math.round(result.confidence)}%). Periksa di pop-up Cek Lagi.`, 'success');
      }
    } catch (e) {
      // Banner PERSISTEN (bukan cuma toast): penyebab + Coba Lagi + Isi Manual.
      setOcrError(describeOcrError(e));
      push(e instanceof Error ? `OCR gagal: ${e.message}` : 'OCR gagal.', 'error');
    } finally {
      setOcrRunning(false);
    }
  };

  /** Lewati OCR sepenuhnya: ke layar review dengan draf kosong — staff isi
   * semua field manual lewat edit inline + pop-up "Cek Lagi" seperti biasa. */
  const handleManualEntry = () => {
    setParsed(parseReceiptText(''));
    setRawText('');
    setOcrConfidence(0);
    setOcrError(null);
    setStep('review');
    push('Mode isi manual — OCR dilewati, isi semua field dari foto nota.', 'info');
  };

  const handleSave = async (draft: ReceiptDraft) => {
    if (!user || !originalPhoto || !parsed || savingRef.current) return;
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
        sizeBytes: Math.round(((compressed.length - 'data:image/jpeg;base64,'.length) * 3) / 4),
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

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
        staffNama: user.nama,
        staffFotoUrl: selfie ?? undefined,
        imageId,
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

      const ocrJob: OcrJob = {
        id: newId('ocr'),
        idempotencyKey: `${sessionKey}_ocr`,
        receiptId,
        imageId,
        status: 'done',
        rawText,
        fieldConfidences: parsed.fieldConfidences,
        confidence: parsed.confidence,
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

      try {
        await addRecord('receiptImages', image);
        await addRecord('receipts', receipt);
        await addRecord('cashTransactions', cashTx);
        await addRecord('ocrJobs', ocrJob);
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
        detail: `Nota ${nomor} — ${formatIDR(draft.total)} (${draft.metode}), scan oleh ${user.nama}`,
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

  return (
    <div className="stack">
      <header>
        <h1 className="page-title">Scan Nota</h1>
        <p className="page-sub">Arahkan kamera ke nota fisik — OCR membaca angka &amp; item otomatis, staff mengoreksi sebelum simpan.</p>
      </header>

      <Toast toasts={toasts} />

      {step === 'capture' && (
        <>
          <CameraCapture
            facingMode="environment"
            title="Pindai Nota"
            subtitle="Arahkan kamera ke nota • Nota TJ Kasir"
            captureLabel="Ambil Foto Nota"
            onCapture={handleCapture}
            onCancel={() => push('Scan dibatalkan.', 'info')}
          />
          <GlassCard className="hero-card">
            <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
              <Sparkles size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <p className="muted" style={{ fontSize: 13, margin: 0, flex: 1 }}>
                Belum ada nota? Coba foto demo TASIK JAYA (tulisan tangan miring + watermark).
                OCR kemungkinan besar gagal membaca itemnya — itu normal, isi manual lalu Cek Lagi.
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
                  Hadapkan kamera depan ke wajah {user?.nama ?? 'staff'} sebagai bukti siapa yang scan. Foto ini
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
              <h2 className="section-title">Perbaiki Foto Sebelum OCR</h2>
              <p className="muted" style={{ fontSize: 13 }}>
                Putar bila nota miring, naikkan kontras bila tulisan pudar, atau crop ke area nota. OCR jalan setelah
                ini — model OCR dimuat dari aplikasi ini (pertama kali butuh internet, lalu tersimpan di perangkat).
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
                Pratinjau di atas menampilkan foto asli; putar/kontras diterapkan saat OCR jalan.
              </span>
            </div>

            {ocrRunning && (
              <div>
                <p style={{ fontSize: 13, margin: '0 0 6px' }}>
                  {ocrStatus} {ocrProgress > 0 ? `${ocrProgress}%` : ''}
                </p>
                <div style={{ height: 8, borderRadius: 4, background: 'var(--input-bg)', overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${ocrProgress}%`, background: 'var(--accent)', transition: 'width 0.3s' }} />
                </div>
              </div>
            )}

            {ocrError && !ocrRunning && (
              <div
                role="alert"
                style={{
                  border: '1px solid rgba(248, 113, 113, 0.55)',
                  background: 'rgba(248, 113, 113, 0.10)',
                  borderRadius: 12,
                  padding: '14px 16px',
                }}
              >
                <p style={{ fontSize: 15, fontWeight: 800, margin: '0 0 4px', color: '#f87171' }}>
                  OCR gagal — {ocrError.title}
                </p>
                <p style={{ fontSize: 13.5, margin: '0 0 4px' }}>{ocrError.detail}</p>
                <p className="muted" style={{ fontSize: 12, margin: '0 0 12px', wordBreak: 'break-word' }}>
                  Detail teknis: {ocrError.rawMessage}
                </p>
                <div className="row" style={{ flexWrap: 'wrap' }}>
                  <Btn variant="primary" onClick={handleRunOcr}>
                    <ScanLine size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Coba Lagi
                  </Btn>
                  <Btn variant="outline" onClick={handleManualEntry}>
                    Isi Manual Saja
                  </Btn>
                </div>
              </div>
            )}

            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Btn onClick={handleRunOcr} disabled={ocrRunning} loading={ocrRunning}>
                <ScanLine size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
                Jalankan OCR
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

      {step === 'review' && parsed && originalPhoto && user && (
        <ScanReview
          key={sessionKeyRef.current}
          parsed={parsed}
          photoDataUrl={originalPhoto}
          staffNama={user.nama}
          staffFotoUrl={selfie}
          selfieStatus={selfieStatus}
          ocrConfidence={ocrConfidence}
          rawText={rawText}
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
