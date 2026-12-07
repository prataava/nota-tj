'use client';
/**
 * components/ReceiptView.tsx — tampilan nota digital format TJ.
 *
 * Dipakai di halaman detail nota (kolom kanan verifikasi bos) dan sebagai
 * area cetak. Semua nominal integer rupiah, format via lib/format.
 * Label + tone status diekspor agar halaman list memakai pemetaan yang sama.
 */
import type { Receipt, ReceiptStatus, VerificationStatus } from '@/lib/types';
import { formatIDR, formatTanggalWIB, formatWaktuWIB } from '@/lib/format';
import { Badge } from '@/components/ui';

export interface StoreInfo {
  nama: string;
  alamat?: string;
  telepon?: string;
}

/**
 * Nama toko dikunci 'TASIK JAYA' (perintah user 7 Des 2026) — nilai
 * store.nama dari database TIDAK lagi dipakai untuk tampilan, supaya nama
 * toko tidak bisa diganti dari mana pun. Alamat/telepon tetap dari store.
 */
export const STORE_NAME = 'TASIK JAYA';

export function verificationLabel(status: VerificationStatus): string {
  switch (status) {
    case 'diterima':
      return 'Diterima Bos';
    case 'perlu_perbaikan':
      return 'Perlu Perbaikan';
    default:
      return 'Belum Diverifikasi';
  }
}

export function verificationTone(status: VerificationStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'diterima':
      return 'success';
    case 'perlu_perbaikan':
      return 'danger';
    default:
      return 'warning';
  }
}

export function receiptStatusLabel(status: ReceiptStatus): string {
  switch (status) {
    case 'lunas':
      return 'LUNAS';
    case 'belum_lunas':
      return 'BELUM LUNAS';
    case 'batal':
      return 'BATAL';
    default:
      return status;
  }
}

export function receiptStatusTone(status: ReceiptStatus): 'success' | 'warning' | 'danger' | 'neutral' {
  switch (status) {
    case 'lunas':
      return 'success';
    case 'belum_lunas':
      return 'warning';
    case 'batal':
      return 'danger';
    default:
      return 'neutral';
  }
}

export function metodeLabel(metode: Receipt['metode']): string {
  switch (metode) {
    case 'tunai':
      return 'Tunai';
    case 'transfer':
      return 'Transfer';
    case 'qris':
      return 'QRIS';
    default:
      return metode;
  }
}

export default function ReceiptView({
  receipt,
  store,
  className = '',
}: {
  receipt: Receipt;
  store?: StoreInfo;
  className?: string;
}) {
  const subtotal = receipt.items.reduce((sum, it) => sum + it.jumlah, 0);
  const ongkir = receipt.ongkir ?? 0;
  const isBatal = receipt.status === 'batal';

  return (
    <div className={`receipt-paper ${className}`}>
      {/* Kop toko */}
      <div style={{ textAlign: 'center', marginBottom: 14 }}>
        <div style={{ fontSize: 20, fontWeight: 800, letterSpacing: '0.04em' }}>
          {STORE_NAME}
        </div>
        {store?.alamat ? <div className="muted" style={{ fontSize: 12.5 }}>{store.alamat}</div> : null}
        {store?.telepon ? <div className="muted" style={{ fontSize: 12.5 }}>Telp: {store.telepon}</div> : null}
      </div>

      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap', fontSize: 13.5 }}>
        <span>
          <strong>No. Nota:</strong> {receipt.nomor}
        </span>
        <span>
          {formatTanggalWIB(receipt.tanggal)} · {formatWaktuWIB(receipt.tanggal)} WIB
        </span>
      </div>
      <div style={{ fontSize: 13.5, marginTop: 4 }}>
        <strong>Pelanggan:</strong> {receipt.pelanggan?.trim() ? receipt.pelanggan : '—'}
      </div>
      <div style={{ fontSize: 13.5, marginTop: 2 }}>
        <strong>Kasir:</strong> {receipt.staffNama ?? '—'}
        {receipt.sumber ? <span className="muted"> · sumber: {receipt.sumber === 'scan' ? 'Scan' : receipt.sumber === 'manual' ? 'Manual' : 'Digital'}</span> : null}
      </div>

      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        <Badge tone={receiptStatusTone(receipt.status)}>{receiptStatusLabel(receipt.status)}</Badge>
        <Badge tone={verificationTone(receipt.verificationStatus)}>
          {verificationLabel(receipt.verificationStatus)}
        </Badge>
      </div>

      {/* Tabel barang */}
      <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 13.5, marginTop: 12 }}>
        <thead>
          <tr style={{ borderBottom: '1px solid var(--border-bright)' }}>
            <th style={{ textAlign: 'left', padding: '8px 4px' }}>Barang</th>
            <th style={{ textAlign: 'center', padding: '8px 4px' }}>Qty</th>
            <th style={{ textAlign: 'right', padding: '8px 4px' }}>Harga</th>
            <th style={{ textAlign: 'right', padding: '8px 4px' }}>Jumlah</th>
          </tr>
        </thead>
        <tbody>
          {receipt.items.map((it) => (
            <tr key={it.id} style={{ borderBottom: '1px solid var(--border)' }}>
              <td style={{ padding: '8px 4px' }}>
                {it.nama}
                {it.lowConfidence ? (
                  <span
                    style={{
                      display: 'inline-block',
                      marginLeft: 6,
                      padding: '1px 7px',
                      borderRadius: 999,
                      fontSize: 11,
                      fontWeight: 700,
                      color: '#f59e0b',
                      border: '1px solid rgba(245,158,11,0.45)',
                      background: 'rgba(245,158,11,0.12)',
                    }}
                  >
                    perlu dicek
                  </span>
                ) : null}
                {it.catatan ? <div className="muted" style={{ fontSize: 11.5 }}>{it.catatan}</div> : null}
              </td>
              <td style={{ textAlign: 'center', padding: '8px 4px' }}>{it.qty}</td>
              <td style={{ textAlign: 'right', padding: '8px 4px' }}>{formatIDR(it.hargaSatuan)}</td>
              <td style={{ textAlign: 'right', padding: '8px 4px' }}>{formatIDR(it.jumlah)}</td>
            </tr>
          ))}
        </tbody>
      </table>

      {/* Ringkasan */}
      <div style={{ marginTop: 12, fontSize: 14 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0' }}>
          <span>Subtotal</span>
          <span>{formatIDR(subtotal)}</span>
        </div>
        {ongkir > 0 ? (
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0' }}>
            <span>Biaya tambahan / ongkir</span>
            <span>{formatIDR(ongkir)}</span>
          </div>
        ) : null}
        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            padding: '8px 0',
            borderTop: '1px solid var(--border-bright)',
            marginTop: 6,
            fontWeight: 800,
            fontSize: 17,
          }}
        >
          <span>TOTAL</span>
          <span>{formatIDR(receipt.total)}</span>
        </div>
        <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0' }}>
          <span>Pembayaran</span>
          <span>{metodeLabel(receipt.metode)}</span>
        </div>
        {receipt.metode === 'tunai' ? (
          <>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0' }}>
              <span>Uang diterima</span>
              <span>{receipt.diterima !== undefined ? formatIDR(receipt.diterima) : '—'}</span>
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '5px 0' }}>
              <span>Kembalian</span>
              <span>{receipt.kembalian !== undefined ? formatIDR(receipt.kembalian) : '—'}</span>
            </div>
          </>
        ) : null}
      </div>

      {receipt.verificationNote ? (
        <div
          style={{
            marginTop: 12,
            padding: 10,
            borderRadius: 12,
            border: '1px solid rgba(245,158,11,0.45)',
            background: 'rgba(245,158,11,0.10)',
            fontSize: 13.5,
          }}
        >
          <strong>Catatan bos:</strong> {receipt.verificationNote}
        </div>
      ) : null}
      {receipt.verifiedBy && receipt.verifiedAt ? (
        <div className="muted" style={{ fontSize: 12.5, marginTop: 8 }}>
          Diverifikasi oleh {receipt.verifiedBy} · {formatTanggalWIB(receipt.verifiedAt)}{' '}
          {formatWaktuWIB(receipt.verifiedAt)} WIB
        </div>
      ) : null}
      {isBatal ? (
        <div
          style={{
            marginTop: 12,
            padding: 10,
            borderRadius: 12,
            border: '1px solid rgba(239,68,68,0.5)',
            background: 'rgba(239,68,68,0.10)',
            fontSize: 13.5,
          }}
        >
          Nota ini dibatalkan. Histori keuangan tetap tersimpan (reversal tercatat di ledger).
        </div>
      ) : null}
      <p className="muted" style={{ fontSize: 12, textAlign: 'center', marginTop: 14 }}>
        Terima kasih telah berbelanja di {STORE_NAME}
      </p>
    </div>
  );
}
