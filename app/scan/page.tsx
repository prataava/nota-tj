'use client';
/**
 * app/scan/page.tsx — alur scan nota FOTO SAJA (tanpa OCR):
 *
 * name (nama karyawan wajib diisi dulu — quick-pick Saep / Imam / Pian,
 *   satu ketuk langsung ke kamera; nama lain tetap bisa diketik manual)
 *   -> capture (kamera belakang / galeri) + AUTO-CROP otomatis
 *      (OpenCV.js deteksi area nota; gagal = foto asli utuh + catatan jujur)
 *   -> selfie (kamera depan, otomatis; gagal = pakai foto profil / "tidak tersedia", scan tetap jalan)
 *   -> edit (putar, brightness/contrast, grayscale, sharpen + tombol "Pakai foto asli" = undo crop otomatis)
 *   -> review (draf kosong — staff ketik total manual, lalu pop-up "Cek Lagi")
 *   -> pop-up "Cek Lagi" -> Simpan Nota (satu-satunya jalur simpan)
 *   -> done (nomor nota + ringkasan)
 *
 * TIDAK ADA OCR di alur ini (perintah user 14:06 WIB 6 Des 2026): hasil
 * scan adalah FOTO nota itu sendiri. lib/ocr.ts tetap ada tapi hanya
 * dipakai untuk util canvas murni (preprocessImage/compressImage/
 * makeThumbnail) — runOcr/parseReceiptText TIDAK pernah dipanggil di sini,
 * dan TIDAK ADA record OcrJob yang dibuat.
 *
 * TIDAK ADA crop manual (dihapus batch "SIMPEL + OTOMATIS" 7 Des 2026):
 * CropSelector drag-select sudah dihapus; satu-satunya crop adalah
 * auto-crop OpenCV di lib/autocrop.ts, dengan tombol "Pakai foto asli"
 * sebagai undo satu ketuk di langkah edit.
 *
 * TIDAK ADA foto demo di halaman ini: tombol foto demo sudah dihapus;
 * foto demo tetap ada di public/demo/tasik-jaya.jpg HANYA sebagai
 * fixture uji (e2e autocrop).
 *
 * Simpan TUNAI SAJA: Receipt + ReceiptImage (foto terkompresi, crop
 * otomatis + putar/kontras sudah diterapkan) + CashTransaction via
 * applySale tunai (kas += total; kembalian = diterima - total) + audit
 * log. TIDAK ADA cabang transfer/QRIS dan TIDAK ADA bukti kedua
 * (Receipt.buktiImageId) di alur ini — kontrak dengan ScanReview: draft
 * selalu { metode: 'tunai', total, diterima }.
 * IdempotencyKey per sesi scan + tombol disabled saat menyimpan mencegah
 * double-submit.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Camera, CheckCircle2, RotateCw, ScanLine, ShieldAlert, User as UserIcon } from 'lucide-react';
import CameraCapture from '@/components/CameraCapture';
import ScanReview, { type ReceiptDraft, type SelfieStatus } from '@/components/ScanReview';
import WaShareButton from '@/components/WaShareButton';
import { Badge, Btn, GlassCard, TextInput, Toast, useToast } from '@/components/ui';
import { getCurrentUser } from '@/lib/auth';
import { addRecord, db, DuplicateIdempotencyKeyError, logAudit, newId } from '@/lib/db';
import { formatIDR, tanggalWIB } from '@/lib/format';
import { applySale, nextReceiptNumber } from '@/lib/ledger';
import { compressImage, makeThumbnail, preprocessImage } from '@/lib/ocr';
import { autoCropReceipt } from '@/lib/autocrop';
import { STAFF_NAMES } from '@/lib/staff';
import type { CashTransaction, Receipt, ReceiptImage, User } from '@/lib/types';

type Step = 'name' | 'capture' | 'selfie' | 'edit' | 'review' | 'done';

/** Status auto-crop foto yang baru diambil. */
type AutoCropStatus = 'idle' | 'detecting' | 'done' | 'failed';

/** Ukuran byte kira-kira dari sebuah dataUrl base64. */
function dataUrlSizeBytes(dataUrl: string): number {
  const b64 = dataUrl.split(',')[1] ?? '';
  return Math.round((b64.length * 3) / 4);
}

/** Draf kosong untuk review: tanpa item, total 0 — staff ketik manual. Tunai saja. */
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
  /** Foto asli SEBELUM crop otomatis — untuk tombol "Pakai foto asli" (undo). */
  const [preCropPhoto, setPreCropPhoto] = useState<string | null>(null);
  const [autoCropStatus, setAutoCropStatus] = useState<AutoCropStatus>('idle');
  /** true bila foto yang tampil saat ini adalah hasil crop otomatis. */
  const [autoCropped, setAutoCropped] = useState(false);
  /** Catatan jujur satu baris bila deteksi gagal (null bila sukses/belum jalan). */
  const [autoCropNote, setAutoCropNote] = useState<string | null>(null);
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
  const sessionKeyRef = useRef<string>('');
  const savingRef = useRef(false);
  /** Penanda sesi capture — hasil auto-crop basi (foto sudah diganti) diabaikan. */
  const captureSeqRef = useRef(0);

  useEffect(() => {
    setUser(getCurrentUser());
  }, []);

  /** Layar sukses: muat nota + foto tersimpan untuk tombol WA. */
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
    setPreCropPhoto(null);
    setAutoCropStatus('idle');
    setAutoCropped(false);
    setAutoCropNote(null);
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
    sessionKeyRef.current = '';
  }, []);

  /**
   * Quick-pick nama karyawan (toko punya 3 karyawan: Saep, Imam, Pian).
   * Satu ketuk = pilih nama + langsung lanjut ke kamera. BUKAN kunci —
   * nama lain tetap bisa diketik manual di kolom bawah.
   */
  const pickStaff = (nama: string) => {
    setStaffNama(nama);
    setStep('capture');
  };

  /**
   * Foto diambil -> langsung ke selfie (tidak diblokir deteksi), sementara
   * auto-crop jalan di latar belakang. Hasil crop menggantikan foto yang
   * tampil; bila deteksi gagal, foto asli utuh tetap dipakai + catatan
   * jujur satu baris di langkah edit. autoCropReceipt() tidak pernah
   * throw — fallback selalu foto asli.
   */
  const handleCapture = (dataUrl: string) => {
    sessionKeyRef.current = newId('scan');
    const seq = captureSeqRef.current + 1;
    captureSeqRef.current = seq;
    setPreCropPhoto(dataUrl);
    setOriginalPhoto(dataUrl);
    setAutoCropStatus('detecting');
    setAutoCropped(false);
    setAutoCropNote(null);
    setStep('selfie');
    void autoCropReceipt(dataUrl)
      .then((res) => {
        if (captureSeqRef.current !== seq) return; // foto sudah diganti
        if (res.cropped) {
          setOriginalPhoto(res.dataUrl);
          setAutoCropped(true);
          setAutoCropStatus('done');
        } else {
          console.warn('[auto-crop] gagal:', res.reason);
          setAutoCropStatus('failed');
          setAutoCropNote('Area nota tidak terdeteksi — foto asli dipakai');
        }
      })
      .catch(() => {
        console.warn('[auto-crop] gagal: exception tak terduga');
        if (captureSeqRef.current !== seq) return;
        setAutoCropStatus('failed');
        setAutoCropNote('Area nota tidak terdeteksi — foto asli dipakai');
      });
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

  /** Undo crop otomatis satu ketuk: kembali ke foto asli sebelum crop. BUKAN crop manual. */
  const handleUseOriginalPhoto = () => {
    if (!preCropPhoto) return;
    setOriginalPhoto(preCropPhoto);
    setAutoCropped(false);
    setAutoCropNote(null);
    push('Crop otomatis dibatalkan — foto asli dipakai.', 'info');
  };

  /**
   * Lanjut ke isi total: terapkan putar/kontras ke foto (canvas murni,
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

  /**
   * Simpan TUNAI SAJA (kontrak dengan ScanReview: draft selalu
   * { metode: 'tunai', total, diterima }, tanpa bukti transfer).
   * applySale tunai: kas += total, kembalian = diterima - total.
   * Gate pop-up "Cek Lagi" ada di ScanReview (di luar file ini) dan tetap
   * memblokir simpan bila angka kosong/tidak cocok — tidak disentuh.
   */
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

      const diterima = draft.diterima;
      const saleTx = applySale({ total: draft.total, diterima, metode: 'tunai' });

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
        metode: 'tunai',
        diterima,
        kembalian: diterima - draft.total,
        status: 'lunas',
        sumber: 'scan',
        staffId: user.id,
        staffNama: staffNama.trim(),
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
        detail: `Nota ${nomor} — ${formatIDR(draft.total)} (tunai), scan oleh ${staffNama.trim()}`,
      });
      await logAudit('sale.create', 'cash_transaction', user.id, {
        entitasId: cashTx.id,
        detail: `Penjualan ${nomor} — ${formatIDR(draft.total)} (tunai)`,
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
                Ketuk namamu — langsung lanjut ke kamera. Nama ini ditulis di nota, bersama
                foto wajahmu, supaya bos tahu siapa yang scan.
              </p>
            </div>
            {/* Quick-pick 3 karyawan toko — satu ketuk langsung ke kamera. */}
            <div
              style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(3, 1fr)' }}
              role="group"
              aria-label="Karyawan toko"
            >
              {STAFF_NAMES.map((nama) => (
                <Btn
                  key={nama}
                  variant="outline"
                  onClick={() => pickStaff(nama)}
                  style={{ padding: '16px 8px', fontSize: 17 }}
                >
                  {nama}
                </Btn>
              ))}
            </div>
            <p className="muted" style={{ fontSize: 12, margin: 0, textAlign: 'center' }}>
              atau ketik nama lain di bawah
            </p>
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
        <CameraCapture
          facingMode="environment"
          title="Pindai Nota"
          subtitle="Arahkan kamera ke nota • Nota TJ Kasir"
          captureLabel="Ambil Foto Nota"
          onCapture={handleCapture}
          onCancel={() => setStep('name')}
        />
      )}

      {step === 'selfie' && (
        <>
          <GlassCard className="hero-card">
            <div className="row" style={{ gap: 10 }}>
              <UserIcon size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <p style={{ fontSize: 14, margin: 0 }}>
                <strong>Foto wajah kamu.</strong>{' '}
                <span className="muted">
                  Hadapkan kamera depan ke wajahmu — jadi bukti siapa yang scan nota ini. Kalau gagal, scan tetap
                  jalan — pakai foto profil, atau dicatat &quot;foto muka tidak tersedia&quot;.
                </span>
              </p>
            </div>
            {autoCropStatus === 'detecting' && (
              <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
                Lagi motong foto nota otomatis… kamu tetap bisa lanjut.
              </p>
            )}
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
              <h2 className="section-title">Rapikan Foto Nota</h2>
              <p className="muted" style={{ fontSize: 13 }}>
                Foto nota sudah dipotong otomatis. Putar kalau nota miring, naikkan kontras kalau tulisan pudar.
              </p>
            </div>

            <img
              src={originalPhoto}
              alt="Pratinjau foto nota"
              style={{ width: '100%', display: 'block', borderRadius: 12, border: '1px solid var(--border)' }}
            />
            {autoCropStatus === 'detecting' && (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                Lagi motong foto nota otomatis…
              </p>
            )}
            {autoCropStatus === 'done' && autoCropped && (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                Area nota terdeteksi — foto sudah dipotong otomatis.
              </p>
            )}
            {autoCropStatus === 'failed' && autoCropNote && (
              <p className="muted" style={{ fontSize: 12, margin: 0 }}>
                {autoCropNote}
              </p>
            )}
            {autoCropped && preCropPhoto && (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <Btn variant="outline" onClick={handleUseOriginalPhoto}>
                  Pakai foto asli
                </Btn>
                <span className="muted" style={{ fontSize: 12 }}>
                  Batalkan crop otomatis — kembali ke foto asli utuh.
                </span>
              </div>
            )}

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
                Perubahan diterapkan saat kamu lanjut ke isi total.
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
              Total <strong>{formatIDR(savedTotal)}</strong> — menunggu diperiksa bos.
            </p>
            {savedReceipt ? (
              <WaShareButton
                receipt={savedReceipt}
                fotoNotaDataUrl={savedFotoDataUrl}
                buktiDataUrl={null}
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
