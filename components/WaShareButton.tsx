'use client';
/**
 * components/WaShareButton.tsx — tombol "Kirim ke Bos via WA".
 *
 * Pemakaian (dipakai di detail nota; koordinator akan memasangnya juga di
 * layar sukses setelah simpan):
 *
 *   <WaShareButton
 *     receipt={receipt}
 *     fotoNotaDataUrl={image?.dataUrl ?? null}
 *     buktiDataUrl={buktiImage?.dataUrl ?? null}
 *     staffNama={userName}
 *   />
 *
 * - Nomor bos dimuat via getBossWaNumber() (settings bossWaNumber,
 *   default 0812-8600-4159).
 * - Teks dibangun otomatis via buildWaMessage() — SELALU versi tunai
 *   (total + cash masuk + kembalian), tanpa varian transfer/QRIS.
 *   Klaim "terlampir" di teks HANYA muncul bila file memang bisa ikut
 *   terkirim (supportsFileShare()); bila share file tidak didukung, teks
 *   berkata jujur "tidak terlampir di aplikasi".
 * - Status JUJUR setelah ditekan:
 *   - share  → "Terkirim lewat berbagi — foto + teks ikut terkirim."
 *   - wa-me  → "Chat WA terbuka, teks sudah terisi — lampirkan foto
 *     manual di WhatsApp." (foto TIDAK ikut terkirim)
 *   - batal → pengguna membatalkan share sheet; tidak ada yang terkirim.
 * - Prop buktiDataUrl (LEGASI): foto bukti bayar dari catatan transfer
 *   LAMA, bila ada, tetap ikut dilampirkan lewat share file — teks WA
 *   tidak lagi menyebutnya.
 */
import { useEffect, useState } from 'react';
import { MessageCircle } from 'lucide-react';
import {
  buildWaMessage,
  fileExtFromDataUrl,
  getBossWaNumber,
  normalizeWaNumber,
  shareReceiptToBoss,
  supportsFileShare,
} from '@/lib/wa';
import type { Receipt } from '@/lib/types';
import { Btn } from '@/components/ui';

export interface WaShareButtonProps {
  receipt: Receipt;
  /** Foto asli nota (dataUrl / path publik). null bila tidak ada. */
  fotoNotaDataUrl?: string | null;
  /** Foto bukti bayar dari catatan transfer LAMA (legasi). null bila tidak ada. */
  buktiDataUrl?: string | null;
  /** Nama staff pengirim (fallback bila receipt.staffNama kosong). */
  staffNama?: string;
  label?: string;
}

type Status =
  | { kind: 'idle' }
  | { kind: 'share' }
  | { kind: 'wa-me' }
  | { kind: 'dibatalkan' }
  | { kind: 'error'; pesan: string };

export default function WaShareButton({
  receipt,
  fotoNotaDataUrl,
  buktiDataUrl,
  staffNama,
  label = 'Kirim ke Bos via WA',
}: WaShareButtonProps) {
  const [nomorBos, setNomorBos] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<Status>({ kind: 'idle' });

  useEffect(() => {
    let hidup = true;
    getBossWaNumber()
      .then((n) => {
        if (hidup) setNomorBos(n);
      })
      .catch(() => undefined);
    return () => {
      hidup = false;
    };
  }, []);

  async function handleClick() {
    if (busy) return;
    setBusy(true);
    setStatus({ kind: 'idle' });
    try {
      const nomor = nomorBos || normalizeWaNumber('0812-8600-4159');
      // Cek DULU apakah file bisa ikut terkirim — teks harus jujur soal
      // lampiran: klaim "terlampir" hanya bila share file didukung.
      const bisaShareFile = supportsFileShare();
      const adaFotoNota = Boolean(fotoNotaDataUrl) && bisaShareFile;
      const teks = buildWaMessage(receipt, {
        staffNama: staffNama ?? receipt.staffNama ?? '',
        adaFotoNota,
      });
      const foto: { nama: string; dataUrl: string }[] = [];
      if (fotoNotaDataUrl) {
        foto.push({
          nama: `nota-${receipt.nomor}.${fileExtFromDataUrl(fotoNotaDataUrl)}`,
          dataUrl: fotoNotaDataUrl,
        });
      }
      if (buktiDataUrl) {
        foto.push({
          nama: `bukti-${receipt.nomor}.${fileExtFromDataUrl(buktiDataUrl)}`,
          dataUrl: buktiDataUrl,
        });
      }
      const hasil = await shareReceiptToBoss({ teks, nomor, foto });
      if (hasil.dibatalkan) {
        setStatus({ kind: 'dibatalkan' });
      } else if (hasil.cara === 'share') {
        setStatus({ kind: 'share' });
      } else {
        setStatus({ kind: 'wa-me' });
      }
    } catch (e) {
      setStatus({
        kind: 'error',
        pesan: e instanceof Error ? e.message : 'Gagal membuka WhatsApp.',
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <Btn variant="primary" loading={busy} onClick={handleClick} data-testid="wa-share-button">
        <MessageCircle size={17} /> {label}
      </Btn>
      {status.kind === 'share' ? (
        <p data-testid="wa-status" style={{ fontSize: 13.5, marginTop: 8, color: 'var(--accent)' }}>
          Terkirim lewat berbagi — foto + teks ikut terkirim ke WhatsApp bos.
        </p>
      ) : null}
      {status.kind === 'wa-me' ? (
        <p data-testid="wa-status" style={{ fontSize: 13.5, marginTop: 8 }}>
          Chat WA terbuka, teks sudah terisi — lampirkan foto manual di
          WhatsApp. Foto bisa diunduh dari halaman ini.
        </p>
      ) : null}
      {status.kind === 'dibatalkan' ? (
        <p data-testid="wa-status" style={{ fontSize: 13.5, marginTop: 8 }} className="muted">
          Berbagi dibatalkan — tidak ada yang terkirim. Ketuk lagi bila ingin mengirim.
        </p>
      ) : null}
      {status.kind === 'error' ? (
        <p data-testid="wa-status" style={{ fontSize: 13.5, marginTop: 8, color: '#f87171' }}>
          {status.pesan}
        </p>
      ) : null}
    </div>
  );
}
