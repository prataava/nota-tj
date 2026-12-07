'use client';
/**
 * app/penjualan/page.tsx — Penjualan Manual.
 *
 * Form tambah nota manual: baris barang dinamis (nama, qty, harga → jumlah
 * otomatis), pelanggan, diskon, biaya tambahan/ongkir, metode pembayaran
 * (tunai/transfer/QRIS), uang diterima → kembalian otomatis (tunai saja),
 * ringkasan konfirmasi sebelum simpan → simpan buat nota (nomor otomatis
 * TJ-YYYYMMDD-####) + ledger via applySale + audit log + idempotencyKey
 * + cegah double-submit (tombol loading + kunci idempotensi per sesi form).
 *
 * CATATAN: tipe Receipt tidak punya field diskon, jadi diskon disimpan
 * sebagai baris item negatif "Diskon" (qty 1, harga −diskon) supaya
 * crossValidateReceipt tetap lolos dan diskon terlihat di nota digital.
 */
import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, Plus, ShieldAlert, ShoppingCart, X } from 'lucide-react';
import { addRecord, db, logAudit, newId, DuplicateIdempotencyKeyError } from '@/lib/db';
import { applySale, nextReceiptNumber } from '@/lib/ledger';
import { formatIDR } from '@/lib/format';
import { crossValidateReceipt } from '@/lib/validate';
import { getCurrentUser } from '@/lib/auth';
import { Btn, GlassCard, Modal, MoneyInput, TextInput, Toast, useToast } from '@/components/ui';
import type { PaymentMethod, Receipt, ReceiptItem } from '@/lib/types';

interface FormRow {
  id: string;
  nama: string;
  qty: number;
  hargaSatuan: number;
}

export default function PenjualanPage() {
  const router = useRouter();
  const { toasts, push } = useToast();
  const [pelanggan, setPelanggan] = useState('');
  const [rows, setRows] = useState<FormRow[]>([{ id: newId('it'), nama: '', qty: 1, hargaSatuan: 0 }]);
  const [diskon, setDiskon] = useState(0);
  const [ongkir, setOngkir] = useState(0);
  const [metode, setMetode] = useState<PaymentMethod>('tunai');
  const [diterima, setDiterima] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedReceiptId, setSavedReceiptId] = useState<string | null>(null);
  // Satu kunci idempotensi per sesi form — double-submit / retry tidak
  // menggandakan nota maupun ledger.
  const idempotencyRef = useRef(`sale_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`);
  const savedRef = useRef(false);

  const subtotal = rows.reduce((s, r) => s + r.qty * r.hargaSatuan, 0);
  const total = Math.max(0, subtotal - diskon + ongkir);
  const kembalian = metode === 'tunai' ? diterima - total : 0;

  // BOS monitoring-only (rombak 6 Des 2026): bos TIDAK input penjualan.
  const [role, setRole] = useState<'BOS' | 'STAFF'>('STAFF');

  useEffect(() => {
    setRole(getCurrentUser().role);
  }, []);

  useEffect(() => {
    if (metode !== 'tunai') setDiterima(total);
  }, [metode, total]);

  function validateForm(): string | null {
    if (rows.length === 0) return 'Tambah minimal 1 barang.';
    if (rows.some((r) => !r.nama.trim())) return 'Nama barang wajib diisi di semua baris.';
    if (rows.some((r) => r.qty <= 0)) return 'Qty harus lebih dari 0.';
    if (rows.some((r) => r.hargaSatuan < 0)) return 'Harga tidak boleh negatif.';
    if (diskon < 0) return 'Diskon tidak boleh negatif.';
    if (diskon > subtotal) return 'Diskon tidak boleh lebih besar dari subtotal.';
    if (total <= 0) return 'Total harus lebih dari Rp0.';
    if (metode === 'tunai' && diterima < total) {
      return `Uang diterima (${formatIDR(diterima)}) kurang dari total (${formatIDR(total)}).`;
    }
    return null;
  }

  function openConfirm() {
    const err = validateForm();
    if (err) {
      push(err, 'error');
      return;
    }
    setConfirmOpen(true);
  }

  async function handleSave() {
    if (savedRef.current || saving) return; // cegah double-submit
    const err = validateForm();
    if (err) {
      setConfirmOpen(false);
      push(err, 'error');
      return;
    }
    setSaving(true);
    try {
      const user = getCurrentUser();
      const now = new Date();
      const nowIso = now.toISOString();
      const key = idempotencyRef.current;

      // Nomor otomatis TJ-YYYYMMDD-#### berdasarkan nota hari ini (WIB).
      // Hitung tanggal WIB dari offset zona waktu perangkat.
      const wibDate = new Date(now.getTime() + (7 * 60 + now.getTimezoneOffset()) * 60000);
      const ymd = `${wibDate.getFullYear()}${String(wibDate.getMonth() + 1).padStart(2, '0')}${String(
        wibDate.getDate(),
      ).padStart(2, '0')}`;
      const wibPrefix = `TJ-${ymd}-`;
      const existing = await db.receipts
        .where('nomor')
        .startsWith(wibPrefix)
        .toArray();
      const nomor = nextReceiptNumber(now, existing.map((r) => r.nomor));

      const items: ReceiptItem[] = rows.map((r) => ({
        id: r.id,
        nama: r.nama.trim(),
        qty: r.qty,
        hargaSatuan: r.hargaSatuan,
        jumlah: r.qty * r.hargaSatuan,
      }));
      if (diskon > 0) {
        items.push({
          id: newId('it'),
          nama: 'Diskon',
          qty: 1,
          hargaSatuan: -diskon,
          jumlah: -diskon,
        });
      }
      const check = crossValidateReceipt(items, total, ongkir);
      if (!check.valid) {
        throw new Error(check.mismatches[0]?.message ?? 'Hitungan nota tidak cocok.');
      }

      const receiptId = newId('rc');
      const receipt: Receipt = {
        id: receiptId,
        idempotencyKey: `receipt_${key}`,
        nomor,
        tanggal: nowIso,
        pelanggan: pelanggan.trim() || undefined,
        items,
        ongkir,
        total,
        metode,
        diterima: metode === 'tunai' ? diterima : undefined,
        kembalian: metode === 'tunai' ? diterima - total : undefined,
        status: 'lunas',
        sumber: 'manual',
        staffId: user.id,
        staffNama: user.nama,
        verificationStatus: 'belum_diverifikasi',
        createdBy: user.id,
        createdAt: nowIso,
        isDemo: false,
      };

      // Ledger via applySale (tunai: kas += total; transfer/QRIS: kas fisik 0).
      const saleTx = applySale({
        total,
        diterima: metode === 'tunai' ? diterima : total,
        metode,
        relatedReceiptId: receiptId,
        relatedReceiptNumber: nomor,
      });

      try {
        await addRecord('receipts', receipt);
        await addRecord('cashTransactions', {
          ...saleTx,
          id: newId('tx'),
          idempotencyKey: `tx_${key}`,
          createdBy: user.id,
          createdAt: nowIso,
          isDemo: false,
        });
      } catch (e) {
        if (e instanceof DuplicateIdempotencyKeyError) {
          // Sudah tersimpan sebelumnya (retry / double-submit) — ambil nota
          // yang sudah ada, jangan buat duplikat.
          const existingReceipt = await db.receipts.where('idempotencyKey').equals(`receipt_${key}`).first();
          if (existingReceipt) {
            savedRef.current = true;
            setSavedReceiptId(existingReceipt.id);
            setConfirmOpen(false);
            push('Nota ini sudah tersimpan sebelumnya.', 'info');
            router.push(`/nota/${existingReceipt.id}`);
            return;
          }
        }
        throw e;
      }

      await logAudit('sale.create', 'receipt', user.id, {
        entitasId: receiptId,
        detail: `Penjualan manual ${nomor} — ${formatIDR(total)} (${metode}) oleh ${user.nama}`,
        after: JSON.stringify({ nomor, total, metode }),
        isDemo: false,
      });

      savedRef.current = true;
      setSavedReceiptId(receiptId);
      setConfirmOpen(false);
      push(`Nota ${nomor} tersimpan.`, 'success');
      router.push(`/nota/${receiptId}`);
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan penjualan.', 'error');
    } finally {
      setSaving(false);
    }
  }

  // BOS monitoring-only: bos TIDAK mencatat penjualan.
  if (role === 'BOS') {
    return (
      <div className="stack">
        <header>
          <h1 className="page-title">Penjualan</h1>
          <p className="page-sub">Catat penjualan baru — tunai, transfer, atau QRIS. Nota dibuat otomatis.</p>
        </header>
        <GlassCard className="hero-card">
          <p className="row"><ShieldAlert size={20} /> Hanya staff — Mode Bos hanya memantau, tidak mencatat penjualan.</p>
          <p className="muted" style={{ marginTop: 8, fontSize: 13 }}>
            Penjualan dicatat oleh staff. Bos memantau penjualan per staff dari dashboard.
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
        <h1 className="page-title">Penjualan</h1>
        <p className="page-sub">Catat penjualan baru — tunai, transfer, atau QRIS. Nota dibuat otomatis.</p>
      </header>

      <GlassCard className="hero-card">
        <div className="stack">
          <TextInput
            label="Pelanggan (opsional)"
            value={pelanggan}
            onChange={(e) => setPelanggan(e.target.value)}
            placeholder="Nama pelanggan"
          />

          {/* Baris barang dinamis */}
          <div>
            <span className="field-label">Barang</span>
            <div className="stack" style={{ gap: 10, marginTop: 6 }}>
              {rows.map((row, idx) => (
                <div
                  key={row.id}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: '1fr 64px 1fr 34px',
                    gap: 8,
                    alignItems: 'end',
                  }}
                >
                  <TextInput
                    label={idx === 0 ? 'Nama barang *' : undefined}
                    value={row.nama}
                    onChange={(e) =>
                      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, nama: e.target.value } : r)))
                    }
                    placeholder="Contoh: Cangkir SET"
                  />
                  <label className="field">
                    {idx === 0 ? <span className="field-label">Qty *</span> : null}
                    <input
                      type="number"
                      className="input"
                      min={1}
                      step={1}
                      value={row.qty}
                      onChange={(e) =>
                        setRows((prev) =>
                          prev.map((r) =>
                            r.id === row.id ? { ...r, qty: Math.max(1, Math.trunc(Number(e.target.value)) || 1) } : r,
                          ),
                        )
                      }
                    />
                  </label>
                  <MoneyInput
                    label={idx === 0 ? 'Harga satuan *' : undefined}
                    value={row.hargaSatuan}
                    onChange={(n) =>
                      setRows((prev) =>
                        prev.map((r) => (r.id === row.id ? { ...r, hargaSatuan: Math.max(0, Math.trunc(n)) } : r)),
                      )
                    }
                  />
                  <button
                    className="icon-btn"
                    style={{ marginBottom: 2 }}
                    onClick={() => setRows((prev) => prev.filter((r) => r.id !== row.id))}
                    disabled={rows.length <= 1}
                    aria-label="Hapus baris barang"
                  >
                    <X size={16} />
                  </button>
                </div>
              ))}
            </div>
            <Btn
              variant="ghost"
              style={{ marginTop: 10 }}
              onClick={() => setRows((prev) => [...prev, { id: newId('it'), nama: '', qty: 1, hargaSatuan: 0 }])}
            >
              <Plus size={17} /> Tambah Barang
            </Btn>
          </div>

          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))',
              gap: 12,
            }}
          >
            <MoneyInput label="Diskon" value={diskon} onChange={(n) => setDiskon(Math.max(0, Math.trunc(n)))} />
            <MoneyInput label="Biaya tambahan / ongkir" value={ongkir} onChange={(n) => setOngkir(Math.max(0, Math.trunc(n)))} />
          </div>

          <label className="field">
            <span className="field-label">Cara bayar *</span>
            <select className="input" value={metode} onChange={(e) => setMetode(e.target.value as PaymentMethod)}>
              <option value="tunai">Tunai</option>
              <option value="transfer">Transfer</option>
              <option value="qris">QRIS</option>
            </select>
          </label>

          {metode === 'tunai' ? (
            <>
              <MoneyInput label="Uang diterima *" value={diterima} onChange={(n) => setDiterima(Math.max(0, Math.trunc(n)))} />
              <p style={{ fontSize: 14 }}>
                Kembalian: <strong>{formatIDR(Math.max(0, kembalian))}</strong>
                {kembalian < 0 ? (
                  <span style={{ color: '#f87171' }}> — uang diterima kurang dari total!</span>
                ) : null}
              </p>
            </>
          ) : (
            <p className="muted" style={{ fontSize: 13.5 }}>
              Transfer / QRIS: tidak ada uang tunai yang masuk laci — kas fisik tidak berubah.
            </p>
          )}
        </div>
      </GlassCard>

      {/* Ringkasan */}
      <GlassCard className="hero-card">
        <h2 className="section-title" style={{ marginBottom: 8 }}>Ringkasan Nota</h2>
        <div style={{ fontSize: 14.5 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
            <span>Subtotal ({rows.length} barang)</span>
            <span>{formatIDR(subtotal)}</span>
          </div>
          {diskon > 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
              <span>Diskon</span>
              <span>−{formatIDR(diskon)}</span>
            </div>
          ) : null}
          {ongkir > 0 ? (
            <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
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
            <span>{formatIDR(total)}</span>
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
            <span>Cara bayar</span>
            <span>{metode === 'tunai' ? 'Tunai' : metode === 'transfer' ? 'Transfer' : 'QRIS'}</span>
          </div>
          {metode === 'tunai' ? (
            <>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span>Uang diterima</span>
                <span>{formatIDR(diterima)}</span>
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '4px 0' }}>
                <span>Kembalian</span>
                <span>{formatIDR(Math.max(0, kembalian))}</span>
              </div>
            </>
          ) : null}
        </div>
        <Btn
          variant="primary"
          loading={saving}
          disabled={savedRef.current && savedReceiptId !== null}
          onClick={openConfirm}
          style={{ marginTop: 14, width: '100%' }}
        >
          <ShoppingCart size={18} /> Simpan Penjualan
        </Btn>
      </GlassCard>

      {/* Modal konfirmasi sebelum simpan */}
      <Modal open={confirmOpen} onClose={() => setConfirmOpen(false)} title="Periksa Sebelum Disimpan">
        <div className="stack">
          <p className="muted" style={{ fontSize: 14 }}>Periksa kembali sebelum disimpan ke kas:</p>
          <div style={{ fontSize: 14.5 }}>
            {rows.map((r) => (
              <div key={r.id} style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                <span>
                  {r.qty}× {r.nama.trim()}
                </span>
                <span>{formatIDR(r.qty * r.hargaSatuan)}</span>
              </div>
            ))}
            {diskon > 0 ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                <span>Diskon</span>
                <span>−{formatIDR(diskon)}</span>
              </div>
            ) : null}
            {ongkir > 0 ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', padding: '3px 0' }}>
                <span>Biaya tambahan / ongkir</span>
                <span>{formatIDR(ongkir)}</span>
              </div>
            ) : null}
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontWeight: 800, fontSize: 16 }}>
            <span>TOTAL</span>
            <span>{formatIDR(total)}</span>
          </div>
          <div style={{ fontSize: 14 }}>
            <div>Pelanggan: {pelanggan.trim() || '—'}</div>
            <div>
              Cara bayar: {metode === 'tunai' ? 'Tunai' : metode === 'transfer' ? 'Transfer' : 'QRIS'}
              {metode === 'tunai' ? ` · diterima ${formatIDR(diterima)} · kembali ${formatIDR(Math.max(0, kembalian))}` : ''}
            </div>
          </div>
          <div className="row" style={{ justifyContent: 'flex-end' }}>
            <Btn variant="ghost" onClick={() => setConfirmOpen(false)}>Perbaiki</Btn>
            <Btn variant="primary" loading={saving} onClick={handleSave}>
              Ya, Simpan Nota
            </Btn>
          </div>
        </div>
      </Modal>

      <Toast toasts={toasts} />
    </div>
  );
}
