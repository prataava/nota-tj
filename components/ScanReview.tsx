'use client';
/**
 * components/ScanReview.tsx — hasil scan: edit inline cepat + pop-up "Cek Lagi".
 *
 * ATURAN:
 * - Tap angka/nama/baris apa pun -> langsung bisa diubah di tempat; validasi
 *   silang jalan ulang live; baris ragu tetap ditandai.
 * - TIDAK ADA tombol simpan di luar pop-up "Cek Lagi". Simpan Nota HANYA
 *   ada di dalam pop-up itu. Pop-up terbuka otomatis begitu OCR selesai.
 * - ANGKA adalah yang dicek (perintah user 13:03 WIB 6 Des 2026: "namanya
 *   gapapa salah, yg penting total angkanya ... harus dicek lagi muncul
 *   pop up"): nama item BOLEH salah/kosong dan tidak pernah menghalangi
 *   simpan. Yang menghalangi: angka kosong, qty × harga != jumlah, total
 *   tidak cocok dengan hitungan item, atau (tunai) uang diterima kurang.
 * - Simpan AKTIF hanya bila semua angka benar DAN staff mencentang
 *   "Angka sudah saya cek dan benar". Centang direset setiap kali draf
 *   berubah, jadi angka yang diedit ulang harus dicek ulang.
 */
import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Pencil, Plus, ScanLine, Trash2, User } from 'lucide-react';
import { Badge, Btn, GlassCard, Modal, TextInput } from './ui';
import { gateAngkaNota } from '@/lib/validate';
import { formatAngka, formatIDR, formatTanggalWIB, parseRupiahSafe } from '@/lib/format';
import type { ParsedReceipt } from '@/lib/ocr';
import type { PaymentMethod } from '@/lib/types';

export interface ReceiptDraftItem {
  id: string;
  nama: string;
  qty: number;
  hargaSatuan: number;
  jumlah: number;
  lowConfidence: boolean;
  note?: string;
}

export interface ReceiptDraft {
  toko: string;
  tanggalIso: string;
  items: ReceiptDraftItem[];
  diskon: number;
  ongkir: number;
  total: number;
  metode: PaymentMethod;
  diterima: number;
}

export type SelfieStatus = 'ok' | 'profil' | 'tidak-tersedia';

interface ScanReviewProps {
  parsed: ParsedReceipt;
  photoDataUrl: string;
  staffNama: string;
  staffFotoUrl?: string | null;
  selfieStatus: SelfieStatus;
  /** 0..100 (skala Tesseract). */
  ocrConfidence: number;
  rawText: string;
  saving: boolean;
  onSave: (draft: ReceiptDraft) => void;
  onRescan: () => void;
}

/** Input rupiah ringkas untuk sel tabel (ketik "111000" / "111.000" sama). */
function RupiahCell({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  ariaLabel: string;
}) {
  const [text, setText] = useState(value ? formatAngka(value) : '');
  useEffect(() => {
    setText(value ? formatAngka(value) : '');
  }, [value]);
  return (
    <input
      className="input"
      style={{ width: '100%', minWidth: 0, textAlign: 'right', padding: '6px 8px', fontSize: 13 }}
      inputMode="numeric"
      value={text}
      aria-label={ariaLabel}
      onChange={(e) => {
        setText(e.target.value);
        onChange(parseRupiahSafe(e.target.value));
      }}
    />
  );
}

function NumCell({
  value,
  onChange,
  ariaLabel,
}: {
  value: number;
  onChange: (n: number) => void;
  ariaLabel: string;
}) {
  return (
    <input
      className="input"
      style={{ width: '100%', minWidth: 0, textAlign: 'right', padding: '6px 8px', fontSize: 13 }}
      inputMode="numeric"
      type="number"
      min={0}
      value={Number.isFinite(value) ? value : ''}
      aria-label={ariaLabel}
      onChange={(e) => onChange(Math.max(0, Math.trunc(Number(e.target.value) || 0)))}
    />
  );
}

export default function ScanReview({
  parsed,
  photoDataUrl,
  staffNama,
  staffFotoUrl,
  selfieStatus,
  ocrConfidence,
  rawText,
  saving,
  onSave,
  onRescan,
}: ScanReviewProps) {
  const [draft, setDraft] = useState<ReceiptDraft>(() => toDraft(parsed));
  const [checkOpen, setCheckOpen] = useState(true); // pop-up "Cek Lagi" otomatis muncul
  const [lightbox, setLightbox] = useState(false);
  /** Konfirmasi sadar staff: "Angka sudah saya cek dan benar". Direset
   * setiap kali draf berubah — angka yang diedit ulang wajib dicek ulang. */
  const [angkaDicek, setAngkaDicek] = useState(false);
  useEffect(() => {
    setAngkaDicek(false);
  }, [draft]);

  function toDraft(p: ParsedReceipt): ReceiptDraft {
    return {
      toko: p.toko ?? '',
      tanggalIso: p.tanggalIso ?? new Date().toISOString(),
      items: p.items.map((i) => ({
        id: i.id,
        nama: i.nama,
        qty: i.qty,
        hargaSatuan: i.hargaSatuan,
        jumlah: i.jumlah,
        lowConfidence: i.lowConfidence,
        note: i.note,
      })),
      diskon: p.diskon ?? 0,
      ongkir: p.ongkir ?? 0,
      total: p.total ?? 0,
      metode: p.metode ?? 'tunai',
      diterima: p.diterima ?? p.total ?? 0,
    };
  }

  const sumItems = useMemo(() => draft.items.reduce((a, i) => a + i.jumlah, 0), [draft.items]);
  const expectedTotal = sumItems - draft.diskon + draft.ongkir;
  /** Gate ANGKA (FIX-ANGKA): nama tidak pernah menghalangi simpan. */
  const gate = useMemo(
    () =>
      gateAngkaNota(draft.items, draft.total, {
        diskon: draft.diskon,
        ongkir: draft.ongkir,
        metode: draft.metode,
        diterima: draft.diterima,
      }),
    [draft],
  );
  const numbersOk = gate.numbersOk;
  const emptyIds = useMemo(() => new Set(gate.emptyRowIds), [gate.emptyRowIds]);
  const mismatchIds = useMemo(() => new Set(gate.mismatchRowIds), [gate.mismatchRowIds]);
  const canSave = numbersOk && angkaDicek;

  const updateItem = (id: string, patch: Partial<ReceiptDraftItem>) => {
    setDraft((d) => ({
      ...d,
      items: d.items.map((it) => {
        if (it.id !== id) return it;
        const next = { ...it, ...patch };
        // Ubah qty/harga -> jumlah ikut dihitung ulang (kecuali jumlah diubah langsung).
        if ((patch.qty !== undefined || patch.hargaSatuan !== undefined) && patch.jumlah === undefined) {
          next.jumlah = next.qty * next.hargaSatuan;
        }
        return next;
      }),
    }));
  };

  const addItem = () => {
    setDraft((d) => ({
      ...d,
      items: [
        ...d.items,
        {
          id: `manual-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          nama: '',
          qty: 1,
          hargaSatuan: 0,
          jumlah: 0,
          lowConfidence: false,
        },
      ],
    }));
  };

  const removeItem = (id: string) => {
    setDraft((d) => ({ ...d, items: d.items.filter((it) => it.id !== id) }));
  };

  const selfieLabel =
    selfieStatus === 'ok'
      ? 'Foto muka terlampir (selfie saat scan)'
      : selfieStatus === 'profil'
        ? 'Foto profil dipakai (selfie gagal)'
        : 'Foto muka tidak tersedia';

  return (
    <div className="stack">
      <GlassCard className="hero-card">
        <div className="row" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <div>
            <span className="hero-label">
              <ScanLine size={14} /> Hasil OCR
            </span>
            <p className="muted" style={{ fontSize: 13, marginTop: 4 }}>
              Ketuk angka atau nama barang untuk mengoreksi langsung. Confidence OCR:{' '}
              <strong style={{ color: ocrConfidence >= 70 ? 'var(--accent)' : '#fbbf24' }}>
                {Math.round(ocrConfidence)}%
              </strong>
              {ocrConfidence < 70 && ' — OCR kurang yakin, periksa semua angka.'}
            </p>
          </div>
          <Badge tone={parsed.needsManualEntry ? 'warning' : 'success'}>
            {parsed.needsManualEntry ? 'Perlu input manual' : 'Terbaca OCR'}
          </Badge>
        </div>

        {parsed.warnings.length > 0 && (
          <div style={{ marginTop: 12, display: 'grid', gap: 6 }}>
            {parsed.warnings.map((w, i) => (
              <p key={i} style={{ display: 'flex', gap: 8, fontSize: 13, color: '#fbbf24', margin: 0 }}>
                <AlertTriangle size={15} style={{ flexShrink: 0, marginTop: 1 }} /> {w}
              </p>
            ))}
          </div>
        )}

        {/* Kartu staff + foto nota */}
        <div className="row" style={{ marginTop: 14, flexWrap: 'wrap', gap: 12 }}>
          <div className="row" style={{ gap: 10 }}>
            {staffFotoUrl ? (
              <img
                src={staffFotoUrl}
                alt={`Foto ${staffNama}`}
                style={{ width: 44, height: 44, borderRadius: '50%', objectFit: 'cover', border: '1px solid var(--border)' }}
              />
            ) : (
              <span
                style={{
                  width: 44,
                  height: 44,
                  borderRadius: '50%',
                  display: 'grid',
                  placeItems: 'center',
                  background: 'var(--input-bg)',
                  border: '1px solid var(--border)',
                }}
              >
                <User size={20} />
              </span>
            )}
            <div>
              <div style={{ fontWeight: 700, fontSize: 14 }}>{staffNama}</div>
              <div className="muted" style={{ fontSize: 12 }}>{selfieLabel}</div>
            </div>
          </div>
          <button
            onClick={() => setLightbox(true)}
            style={{ border: '1px solid var(--border)', borderRadius: 10, padding: 0, background: 'none', cursor: 'zoom-in' }}
            aria-label="Lihat foto nota ukuran penuh"
          >
            <img
              src={photoDataUrl}
              alt="Foto nota"
              style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 10, display: 'block' }}
            />
          </button>
        </div>

        {/* Field header */}
        <div style={{ display: 'grid', gap: 10, marginTop: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}>
          <TextInput
            label="Nama toko"
            value={draft.toko}
            placeholder="Nama toko (isi bila kosong)"
            onChange={(e) => setDraft((d) => ({ ...d, toko: e.target.value }))}
          />
          <label className="field">
            <span className="field-label">Tanggal nota</span>
            <input
              className="input"
              type="date"
              value={draft.tanggalIso.slice(0, 10)}
              onChange={(e) => {
                const v = e.target.value;
                if (v) setDraft((d) => ({ ...d, tanggalIso: `${v}T00:00:00.000Z` }));
              }}
            />
          </label>
          <label className="field">
            <span className="field-label">Metode bayar</span>
            <select
              className="input"
              value={draft.metode}
              onChange={(e) =>
                setDraft((d) => ({
                  ...d,
                  metode: e.target.value as PaymentMethod,
                  diterima: e.target.value === 'tunai' ? d.diterima : d.total,
                }))
              }
            >
              <option value="tunai">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
            </select>
          </label>
        </div>

        {/* Item — edit inline */}
        <h3 className="section-title" style={{ marginTop: 18, fontSize: 15 }}>
          Item <span className="muted" style={{ fontWeight: 400, fontSize: 12 }}>({draft.items.length} baris)</span>
        </h3>
        {draft.items.length === 0 ? (
          <p className="muted" style={{ fontSize: 13 }}>
            Belum ada item — OCR tidak berhasil membaca baris barang. Tambah manual di bawah.
          </p>
        ) : (
          <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
            {draft.items.map((it) => (
              <div
                key={it.id}
                style={{
                  border: `1px solid ${it.lowConfidence ? 'rgba(251,191,36,0.6)' : 'var(--border)'}`,
                  borderLeft: it.lowConfidence ? '3px solid #fbbf24' : undefined,
                  borderRadius: 12,
                  padding: 10,
                  background: 'var(--input-bg)',
                }}
              >
                <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
                  <input
                    className="input"
                    style={{ flex: '1 1 160px', minWidth: 0, padding: '6px 8px', fontSize: 13 }}
                    value={it.nama}
                    placeholder="Nama barang"
                    aria-label="Nama barang"
                    onChange={(e) => updateItem(it.id, { nama: e.target.value })}
                  />
                  <div style={{ width: 64 }}>
                    <NumCell value={it.qty} ariaLabel="Jumlah barang" onChange={(n) => updateItem(it.id, { qty: n })} />
                  </div>
                  <div style={{ width: 110 }}>
                    <RupiahCell value={it.hargaSatuan} ariaLabel="Harga satuan" onChange={(n) => updateItem(it.id, { hargaSatuan: n })} />
                  </div>
                  <div style={{ width: 120 }}>
                    <RupiahCell value={it.jumlah} ariaLabel="Jumlah harga" onChange={(n) => updateItem(it.id, { jumlah: n })} />
                  </div>
                  <button className="icon-btn" onClick={() => removeItem(it.id)} aria-label="Hapus baris">
                    <Trash2 size={16} />
                  </button>
                </div>
                <div className="row" style={{ marginTop: 6, gap: 8, flexWrap: 'wrap' }}>
                  <span className="muted" style={{ fontSize: 12 }}>
                    {it.qty} × {formatIDR(it.hargaSatuan)} = {formatIDR(it.qty * it.hargaSatuan)}
                  </span>
                  {it.qty * it.hargaSatuan !== it.jumlah && (
                    <Badge tone="danger">Jumlah tidak cocok (seharusnya {formatIDR(it.qty * it.hargaSatuan)})</Badge>
                  )}
                  {it.lowConfidence && (
                    <Badge tone="warning">
                      <AlertTriangle size={12} style={{ verticalAlign: '-2px', marginRight: 4 }} />
                      Ragu{it.note ? ` — ${it.note}` : ''}
                    </Badge>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
        <div style={{ marginTop: 10 }}>
          <Btn variant="outline" onClick={addItem}>
            <Plus size={16} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Tambah Baris
          </Btn>
        </div>

        {/* Diskon / ongkir / total / diterima */}
        <div style={{ display: 'grid', gap: 10, marginTop: 16, gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))' }}>
          <label className="field">
            <span className="field-label">Diskon (Rp)</span>
            <RupiahCell value={draft.diskon} ariaLabel="Diskon" onChange={(n) => setDraft((d) => ({ ...d, diskon: n }))} />
          </label>
          <label className="field">
            <span className="field-label">Ongkir (Rp)</span>
            <RupiahCell value={draft.ongkir} ariaLabel="Ongkir" onChange={(n) => setDraft((d) => ({ ...d, ongkir: n }))} />
          </label>
          <label className="field">
            <span className="field-label">Total nota (Rp)</span>
            <RupiahCell value={draft.total} ariaLabel="Total nota" onChange={(n) => setDraft((d) => ({ ...d, total: n }))} />
          </label>
          {draft.metode === 'tunai' && (
            <label className="field">
              <span className="field-label">Uang diterima (Rp)</span>
              <RupiahCell value={draft.diterima} ariaLabel="Uang diterima" onChange={(n) => setDraft((d) => ({ ...d, diterima: n }))} />
            </label>
          )}
        </div>

        <div className="row" style={{ marginTop: 12, justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 13 }}>
            Σ item {formatIDR(sumItems)}
            {draft.diskon > 0 ? ` − diskon ${formatIDR(draft.diskon)}` : ''}
            {draft.ongkir > 0 ? ` + ongkir ${formatIDR(draft.ongkir)}` : ''} = {formatIDR(expectedTotal)}
          </span>
          <Btn variant="ghost" onClick={() => setDraft((d) => ({ ...d, total: expectedTotal }))}>
            Hitung total dari item
          </Btn>
        </div>

        {/* Peringatan validasi ANGKA (live) — nama tidak pernah masuk sini */}
        {gate.issues.length > 0 && (
          <div style={{ marginTop: 10, display: 'grid', gap: 6 }} data-testid="peringatan-angka-review">
            {gate.issues.map((issue, i) => (
              <p key={i} style={{ color: '#fca5a5', fontSize: 13, margin: 0 }}>
                {issue}
              </p>
            ))}
          </div>
        )}

        <div className="row" style={{ marginTop: 16, flexWrap: 'wrap' }}>
          <Btn variant="outline" onClick={() => setCheckOpen(true)}>
            <CheckCircle2 size={18} style={{ verticalAlign: '-3px', marginRight: 6 }} /> Cek Lagi Sebelum Simpan
          </Btn>
          <Btn variant="ghost" onClick={onRescan}>
            Scan Ulang
          </Btn>
        </div>

        <details style={{ marginTop: 14 }}>
          <summary className="muted" style={{ fontSize: 13, cursor: 'pointer' }}>
            Lihat teks mentah OCR
          </summary>
          <pre
            style={{
              whiteSpace: 'pre-wrap',
              wordBreak: 'break-word',
              fontSize: 12,
              background: 'var(--input-bg)',
              border: '1px solid var(--border)',
              borderRadius: 10,
              padding: 10,
              marginTop: 8,
              maxHeight: 220,
              overflow: 'auto',
            }}
          >
            {rawText || '(tidak ada teks terbaca)'}
          </pre>
        </details>
      </GlassCard>

      {/* Lightbox foto nota */}
      {lightbox && (
        <div className="lightbox" onClick={() => setLightbox(false)}>
          <img src={photoDataUrl} alt="Foto nota ukuran penuh" />
        </div>
      )}

      {/* POP-UP WAJIB "Cek Lagi" — satu-satunya jalur Simpan Nota.
          FIX-ANGKA: ANGKA jadi fokus utama. Nama boleh salah (tidak pernah
          menghalangi simpan); harga satuan, jumlah per baris, dan TOTAL
          harus benar + staff mencentang konfirmasi sebelum Simpan aktif. */}
      <Modal open={checkOpen} onClose={() => setCheckOpen(false)} title="Cek Lagi — Periksa Angka">
        <div className="stack" data-testid="cek-lagi-modal">
          <p className="muted" style={{ fontSize: 13, margin: 0 }}>
            <strong style={{ color: 'var(--text)' }}>Nama barang boleh salah — yang dicek di sini ANGKA.</strong>{' '}
            Cocokkan harga satuan, jumlah tiap baris, dan TOTAL dengan foto nota. Ketuk{' '}
            <strong>Perbaiki Dulu</strong> untuk kembali mengedit.
          </p>
          <div style={{ display: 'grid', gap: 8, fontSize: 14 }}>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted">Toko</span>
              <strong>{draft.toko || '(belum diisi)'}</strong>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted">Tanggal</span>
              <strong>{formatTanggalWIB(draft.tanggalIso)}</strong>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted">Dipindai oleh</span>
              <strong>{staffNama}</strong>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted">Foto muka</span>
              <strong>{selfieStatus === 'tidak-tersedia' ? 'Tidak tersedia' : 'Terlampir'}</strong>
            </div>
            <div className="row" style={{ justifyContent: 'space-between' }}>
              <span className="muted">Confidence OCR</span>
              <strong>{Math.round(ocrConfidence)}%</strong>
            </div>
          </div>

          {/* ANGKA PER BARIS — fokus utama */}
          <h3 className="section-title" style={{ fontSize: 15, marginTop: 4 }}>
            Angka per baris
          </h3>
          {draft.items.length === 0 ? (
            <div
              role="alert"
              style={{
                border: '1px solid rgba(248,113,113,0.55)',
                background: 'rgba(248,113,113,0.10)',
                borderRadius: 12,
                padding: '12px 14px',
              }}
            >
              <p style={{ fontSize: 14, fontWeight: 800, margin: '0 0 4px', color: '#f87171' }}>
                Belum ada angka — OCR tidak membaca item/total.
              </p>
              <p style={{ fontSize: 13, margin: 0 }}>
                Tutup pop-up ini, tekan “Tambah Baris”, lalu isi qty, harga satuan, dan jumlahnya dari foto nota.
              </p>
            </div>
          ) : (
            <div style={{ display: 'grid', gap: 8 }}>
              {draft.items.map((it, idx) => {
                const kosong = emptyIds.has(it.id);
                const salahHitung = mismatchIds.has(it.id);
                const bermasalah = kosong || salahHitung;
                return (
                  <div
                    key={it.id}
                    data-testid={`cek-row-${it.id}`}
                    style={{
                      border: `1px solid ${bermasalah ? 'rgba(248,113,113,0.65)' : it.lowConfidence ? 'rgba(251,191,36,0.6)' : 'var(--border)'}`,
                      borderLeft: bermasalah ? '3px solid #f87171' : it.lowConfidence ? '3px solid #fbbf24' : undefined,
                      borderRadius: 12,
                      padding: 10,
                      background: 'var(--input-bg)',
                    }}
                  >
                    <div className="row" style={{ justifyContent: 'space-between', gap: 8 }}>
                      <span style={{ fontSize: 13, minWidth: 0, overflowWrap: 'anywhere' }}>
                        {it.nama || '(tanpa nama)'} <span className="muted">· baris {idx + 1}</span>
                      </span>
                      {it.lowConfidence && (
                        <Badge tone="warning">
                          <Pencil size={11} style={{ verticalAlign: '-1px', marginRight: 3 }} /> Ragu
                        </Badge>
                      )}
                    </div>
                    <div
                      style={{
                        fontSize: 17,
                        fontWeight: 800,
                        marginTop: 6,
                        fontVariantNumeric: 'tabular-nums',
                        overflowWrap: 'anywhere',
                        color: bermasalah ? '#fca5a5' : 'inherit',
                      }}
                    >
                      {it.qty} × {formatIDR(it.hargaSatuan)} = {formatIDR(it.jumlah)}
                    </div>
                    {kosong && (
                      <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: '6px 0 0' }}>
                        Angka masih kosong — isi qty / harga satuan / jumlah di layar edit.
                      </p>
                    )}
                    {salahHitung && (
                      <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: '6px 0 0' }}>
                        Hitungan tidak cocok — seharusnya {formatIDR(it.qty * it.hargaSatuan)}.
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* REKONSILIASI TOTAL */}
          <div
            style={{
              border: `1px solid ${gate.totalMismatch ? 'rgba(248,113,113,0.65)' : 'var(--border)'}`,
              borderRadius: 12,
              padding: '12px 14px',
              background: 'var(--input-bg)',
              display: 'grid',
              gap: 6,
            }}
          >
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span className="muted">Σ item</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatIDR(sumItems)}</strong>
            </div>
            {draft.diskon > 0 && (
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
                <span className="muted">− Diskon</span>
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatIDR(draft.diskon)}</strong>
              </div>
            )}
            {draft.ongkir > 0 && (
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
                <span className="muted">+ Ongkir</span>
                <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatIDR(draft.ongkir)}</strong>
              </div>
            )}
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span className="muted">= Hitungan item</span>
              <strong style={{ fontVariantNumeric: 'tabular-nums' }}>{formatIDR(expectedTotal)}</strong>
            </div>
            <div className="row" style={{ justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 8 }}>
              <strong>Total tertulis</strong>
              <strong
                style={{
                  fontSize: 22,
                  color: gate.totalMismatch ? '#f87171' : 'var(--accent)',
                  fontVariantNumeric: 'tabular-nums',
                }}
              >
                {formatIDR(draft.total)}
              </strong>
            </div>
            {gate.totalMismatch && (
              <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: 0 }}>
                Total tertulis tidak sama dengan hitungan item ({formatIDR(expectedTotal)}). Perbaiki total atau
                itemnya.
              </p>
            )}
            {draft.metode === 'tunai' && (
              <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
                <span className="muted">Uang diterima</span>
                <strong
                  style={{ color: gate.diterimaKurang ? '#f87171' : 'inherit', fontVariantNumeric: 'tabular-nums' }}
                >
                  {formatIDR(draft.diterima)}
                </strong>
              </div>
            )}
            {gate.diterimaKurang && (
              <p role="alert" style={{ color: '#fca5a5', fontSize: 13, margin: 0 }}>
                Uang diterima kurang dari total — kembalian tidak bisa dihitung.
              </p>
            )}
          </div>

          {/* DAFTAR MASALAH ANGKA */}
          {gate.issues.length > 0 && (
            <div
              role="alert"
              data-testid="peringatan-angka"
              style={{
                border: '1px solid rgba(248,113,113,0.55)',
                background: 'rgba(248,113,113,0.10)',
                borderRadius: 12,
                padding: '12px 14px',
              }}
            >
              <p style={{ fontSize: 14, fontWeight: 800, margin: '0 0 6px', color: '#f87171' }}>
                Belum bisa disimpan — ada {gate.issues.length} masalah angka:
              </p>
              <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 13 }}>
                {gate.issues.map((issue, i) => (
                  <li key={i}>{issue}</li>
                ))}
              </ul>
            </div>
          )}

          {/* KONFIRMASI EKSPLISIT — satu aksi sadar sebelum Simpan aktif */}
          <label
            style={{
              display: 'flex',
              gap: 10,
              alignItems: 'flex-start',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '12px 14px',
              background: 'var(--input-bg)',
              cursor: numbersOk ? 'pointer' : 'not-allowed',
              opacity: numbersOk ? 1 : 0.6,
            }}
          >
            <input
              type="checkbox"
              checked={angkaDicek}
              disabled={!numbersOk}
              onChange={(e) => setAngkaDicek(e.target.checked)}
              aria-label="Angka sudah saya cek dan benar"
              data-testid="angka-konfirmasi"
              style={{ width: 20, height: 20, marginTop: 2, flexShrink: 0, accentColor: '#22c55e' }}
            />
            <span style={{ fontSize: 14 }}>
              <strong>Angka sudah saya cek dan benar</strong>
              <span className="muted" style={{ display: 'block', fontSize: 12, marginTop: 2 }}>
                Harga satuan, jumlah per baris, dan total sudah sesuai foto nota. Nama barang boleh salah.
              </span>
            </span>
          </label>
          {!numbersOk && (
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>
              Perbaiki dulu masalah angka di atas — centang konfirmasi baru bisa ditekan.
            </p>
          )}

          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Btn variant="outline" onClick={() => setCheckOpen(false)} style={{ flex: 1 }}>
              Perbaiki Dulu
            </Btn>
            <Btn
              variant="primary"
              disabled={!canSave || saving}
              loading={saving}
              onClick={() => onSave(draft)}
              style={{ flex: 1 }}
              data-testid="simpan-nota"
            >
              Simpan Nota
            </Btn>
          </div>
          {numbersOk && !angkaDicek && (
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>
              Centang “Angka sudah saya cek dan benar” untuk mengaktifkan Simpan Nota.
            </p>
          )}
        </div>
      </Modal>
    </div>
  );
}
