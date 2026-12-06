'use client';
/**
 * components/CameraCapture.tsx — kamera perangkat + galeri untuk scan nota.
 *
 * - Kamera belakang (environment) untuk nota, kamera depan (user) untuk selfie staff.
 * - Galeri: JPG/JPEG/PNG/WEBP, maks 10 MB (ditegakkan di sini, pakai konstanta
 *   lib/db) — file lain ditolak dengan pesan jelas.
 * - Tombol: ambil foto, ganti kamera, senter (best-effort, bila didukung),
 *   batalkan. Stream selalu dimatikan saat unmount / setelah ambil foto.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, FlipHorizontal2, ImagePlus, X, Zap, ZapOff } from 'lucide-react';
import { ALLOWED_IMAGE_MIME, MAX_IMAGE_BYTES } from '@/lib/db';
import { Btn, GlassCard } from './ui';

export type FacingMode = 'environment' | 'user';

interface CameraCaptureProps {
  facingMode: FacingMode;
  title: string;
  subtitle: string;
  captureLabel: string;
  onCapture: (dataUrl: string) => void;
  onCancel: () => void;
  /** Tampilkan tombol galeri (default true). */
  allowGallery?: boolean;
}

export default function CameraCapture({
  facingMode,
  title,
  subtitle,
  captureLabel,
  onCapture,
  onCancel,
  allowGallery = true,
}: CameraCaptureProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const [mode, setMode] = useState<FacingMode>(facingMode);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(true);
  const [torchOn, setTorchOn] = useState(false);
  const [torchSupported, setTorchSupported] = useState(false);
  const [capturing, setCapturing] = useState(false);

  const stopStream = useCallback(() => {
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const startStream = useCallback(
    async (m: FacingMode) => {
      setStarting(true);
      setError(null);
      setTorchOn(false);
      setTorchSupported(false);
      stopStream();
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error('Kamera tidak tersedia di perangkat/browser ini.');
        }
        const stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: m,
            width: { ideal: 1920 },
            height: { ideal: 1080 },
          },
          audio: false,
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
        const track = stream.getVideoTracks()[0];
        const caps = track?.getCapabilities?.() as { torch?: boolean } | undefined;
        if (caps?.torch) setTorchSupported(true);
      } catch (e) {
        const msg =
          e instanceof DOMException && e.name === 'NotAllowedError'
            ? 'Izin kamera ditolak. Izinkan kamera di pengaturan browser, atau pakai galeri di bawah.'
            : e instanceof DOMException && e.name === 'NotFoundError'
              ? 'Tidak ada kamera yang ditemukan di perangkat ini. Pakai galeri di bawah.'
              : e instanceof Error
                ? e.message
                : 'Kamera tidak bisa dibuka. Pakai galeri di bawah.';
        setError(msg);
      } finally {
        setStarting(false);
      }
    },
    [stopStream],
  );

  useEffect(() => {
    startStream(mode);
    return () => stopStream();
  }, [mode, startStream, stopStream]);

  const toggleTorch = async () => {
    const track = streamRef.current?.getVideoTracks()[0];
    if (!track) return;
    try {
      await track.applyConstraints({ advanced: [{ torch: !torchOn } as MediaTrackConstraintSet] });
      setTorchOn(!torchOn);
    } catch {
      setTorchSupported(false);
    }
  };

  const handleCapture = () => {
    const video = videoRef.current;
    if (!video || video.videoWidth === 0) return;
    setCapturing(true);
    try {
      const canvas = document.createElement('canvas');
      canvas.width = video.videoWidth;
      canvas.height = video.videoHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Canvas tidak tersedia');
      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
      stopStream();
      onCapture(dataUrl);
    } finally {
      setCapturing(false);
    }
  };

  const handleFile = (file: File | undefined) => {
    if (!file) return;
    if (!(ALLOWED_IMAGE_MIME as readonly string[]).includes(file.type)) {
      setError(`Format tidak didukung (${file.type || 'tidak dikenal'}). Pakai JPG, PNG, atau WEBP.`);
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setError(`Foto terlalu besar (${(file.size / 1024 / 1024).toFixed(1)} MB). Maksimal 10 MB.`);
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result);
      stopStream();
      onCapture(dataUrl);
    };
    reader.onerror = () => setError('Gagal membaca file dari galeri.');
    reader.readAsDataURL(file);
  };

  return (
    <GlassCard className="hero-card">
      <div className="stack">
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <div>
            <h2 className="section-title">{title}</h2>
            <p className="muted" style={{ fontSize: 13 }}>{subtitle}</p>
          </div>
          <button className="icon-btn" onClick={onCancel} aria-label="Batalkan">
            <X size={20} />
          </button>
        </div>

        <div
          style={{
            position: 'relative',
            borderRadius: 14,
            overflow: 'hidden',
            background: '#000',
            aspectRatio: '4 / 3',
            border: '1px solid var(--border)',
          }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            style={{ width: '100%', height: '100%', objectFit: 'cover', display: error ? 'none' : 'block' }}
          />
          {/* Bingkai bidik nota */}
          {!error && (
            <div
              aria-hidden
              style={{
                position: 'absolute',
                inset: '8%',
                border: '2px solid rgba(34,197,94,0.85)',
                borderRadius: 12,
                pointerEvents: 'none',
              }}
            />
          )}
          {starting && !error && (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', color: '#fff' }}>
              <span className="muted">Membuka kamera…</span>
            </div>
          )}
          {error && (
            <div style={{ position: 'absolute', inset: 0, display: 'grid', placeItems: 'center', padding: 20, textAlign: 'center' }}>
              <p style={{ color: '#fca5a5', fontSize: 14, lineHeight: 1.5 }}>{error}</p>
            </div>
          )}
        </div>

        {error && (
          <p className="muted" style={{ fontSize: 13 }}>
            Kamera tidak bisa dipakai — silakan pilih foto dari galeri di bawah, atau coba lagi.
          </p>
        )}

        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Btn onClick={handleCapture} disabled={!!error || starting || capturing} loading={capturing}>
            <Camera size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            {captureLabel}
          </Btn>
          <Btn variant="outline" onClick={() => setMode(mode === 'environment' ? 'user' : 'environment')}>
            <FlipHorizontal2 size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
            Ganti Kamera
          </Btn>
          {torchSupported && (
            <Btn variant="ghost" onClick={toggleTorch}>
              {torchOn ? <ZapOff size={18} /> : <Zap size={18} />}
              {torchOn ? 'Matikan Senter' : 'Senter'}
            </Btn>
          )}
          <Btn variant="ghost" onClick={onCancel}>
            Batalkan
          </Btn>
        </div>

        {allowGallery && (
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              onChange={(e) => {
                handleFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />
            <Btn variant="outline" onClick={() => fileRef.current?.click()}>
              <ImagePlus size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} />
              Pilih dari Galeri
            </Btn>
            <p className="muted" style={{ fontSize: 12, marginTop: 6 }}>
              JPG, PNG, atau WEBP — maksimal 10 MB.
            </p>
          </div>
        )}
      </div>
    </GlassCard>
  );
}
