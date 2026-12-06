/**
 * lib/export.ts — export laporan (PDF via jspdf + autotable, Excel via xlsx).
 *
 * Dipakai halaman Laporan. Semua fungsi jalan di browser (client) — memicu
 * unduhan file lewat jsPDF/XLSX. JANGAN dipakai di server component.
 */
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { formatIDR } from './format';
import type { ReportSummary } from './reports';
import { categoryLabel } from './reports';
import type { CashTransaction } from './types';

export interface ExportMeta {
  storeName: string;
  periodLabel: string;
}

/** Unduh blob generik (dipakai backup JSON di Pengaturan juga). */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadTextFile(text: string, filename: string, mime = 'application/json'): void {
  downloadBlob(new Blob([text], { type: `${mime};charset=utf-8` }), filename);
}

function summaryRows(summary: ReportSummary): [string, string][] {
  return [
    ['Saldo pembukaan', formatIDR(summary.saldoPembukaan)],
    ['  Kas utama (awal)', formatIDR(summary.saldoPembukaanUtama)],
    ['  Dana kembalian (awal)', formatIDR(summary.saldoPembukaanKembalian)],
    ['  Kas kecil (awal)', formatIDR(summary.saldoPembukaanKecil)],
    ['Total penjualan', formatIDR(summary.totalPenjualan)],
    ['  Tunai', formatIDR(summary.totalTunai)],
    ['  Transfer', formatIDR(summary.totalTransfer)],
    ['  QRIS', formatIDR(summary.totalQris)],
    ['Kembalian pelanggan', formatIDR(summary.totalKembalianPelanggan)],
    ['Total pengeluaran', formatIDR(summary.totalPengeluaran)],
    ['Total uang ke bos', formatIDR(summary.totalKeBos)],
    ['Jumlah transaksi penjualan', String(summary.jumlahTransaksi)],
    ['Jumlah aktivitas ledger', String(summary.jumlahAktivitas)],
    ['Saldo penutupan (total toko)', formatIDR(summary.saldoPenutupan)],
    ['  Kas utama (akhir)', formatIDR(summary.saldoPenutupanUtama)],
    ['  Dana kembalian (akhir)', formatIDR(summary.saldoPenutupanKembalian)],
    ['  Kas kecil (akhir)', formatIDR(summary.saldoPenutupanKecil)],
    ['Uang masih di toko', formatIDR(summary.totalDiToko)],
  ];
}

function txRow(tx: CashTransaction): [string, string, string, string] {
  const waktu = new Date(tx.createdAt);
  const tanggal = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(waktu);
  const label =
    tx.type === 'sale' && tx.relatedReceiptNumber
      ? `Penjualan ${tx.relatedReceiptNumber}`
      : categoryLabel(tx.type);
  const nominal =
    tx.type === 'transfer_internal'
      ? `${formatIDR(tx.amount)} (${tx.fromAccount ?? '?'} → ${tx.toAccount ?? '?'})`
      : tx.account
        ? formatIDR(tx.amount)
        : 'Rp 0';
  return [tanggal, label, tx.catatan ?? tx.kategori ?? '-', nominal];
}

export function reportFileBase(summary: ReportSummary): string {
  return `Laporan_TJ_${summary.period.start}_sd_${summary.period.end}`;
}

/** Export laporan ke PDF (jspdf + autotable). */
export function exportReportPdf(
  summary: ReportSummary,
  txs: CashTransaction[],
  meta: ExportMeta,
  recon?: { hitungFisik: number; selisih: number },
): void {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const margin = 40;
  let y = 48;
  doc.setFontSize(18);
  doc.text(`Laporan Kas — ${meta.storeName}`, margin, y);
  y += 22;
  doc.setFontSize(11);
  doc.text(`Periode: ${meta.periodLabel} (${summary.period.start} s.d. ${summary.period.end})`, margin, y);
  y += 16;
  doc.text(`Dibuat: ${new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta' })} WIB`, margin, y);
  y += 10;

  autoTable(doc, {
    startY: y + 8,
    head: [['Uraian', 'Nominal']],
    body: summaryRows(summary).map(([a, b]) => [a, b]),
    theme: 'grid',
    headStyles: { fillColor: [22, 163, 74] },
    styles: { fontSize: 10 },
  });

  const afterSummary = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 200;

  if (recon) {
    doc.setFontSize(11);
    doc.text(`Rekonsiliasi kas — hitung fisik: ${formatIDR(recon.hitungFisik)}`, margin, afterSummary + 22);
    doc.text(
      recon.selisih === 0
        ? 'Selisih: Rp 0 (COCOK)'
        : `Selisih: ${formatIDR(recon.selisih)} (${recon.selisih > 0 ? 'kelebihan' : 'kekurangan'})`,
      margin,
      afterSummary + 38,
    );
  }

  if (txs.length > 0) {
    autoTable(doc, {
      startY: afterSummary + (recon ? 56 : 24),
      head: [['Waktu (WIB)', 'Aktivitas', 'Keterangan', 'Nominal']],
      body: txs.map(txRow),
      theme: 'striped',
      headStyles: { fillColor: [22, 163, 74] },
      styles: { fontSize: 9 },
    });
  }

  doc.save(`${reportFileBase(summary)}.pdf`);
}

/** Export laporan ke Excel (.xlsx) — sheet Ringkasan + Transaksi. */
export function exportReportExcel(
  summary: ReportSummary,
  txs: CashTransaction[],
  meta: ExportMeta,
  recon?: { hitungFisik: number; selisih: number },
): void {
  const wb = XLSX.utils.book_new();
  const ringkasan: (string | number)[][] = [
    [`Laporan Kas — ${meta.storeName}`],
    [`Periode: ${meta.periodLabel} (${summary.period.start} s.d. ${summary.period.end})`],
    [],
    ['Uraian', 'Nominal (Rp)'],
    ...summaryRows(summary).map(([label, _formatted]) => {
      const key: Record<string, number> = {
        'Saldo pembukaan': summary.saldoPembukaan,
        '  Kas utama (awal)': summary.saldoPembukaanUtama,
        '  Dana kembalian (awal)': summary.saldoPembukaanKembalian,
        '  Kas kecil (awal)': summary.saldoPembukaanKecil,
        'Total penjualan': summary.totalPenjualan,
        '  Tunai': summary.totalTunai,
        '  Transfer': summary.totalTransfer,
        '  QRIS': summary.totalQris,
        'Kembalian pelanggan': summary.totalKembalianPelanggan,
        'Total pengeluaran': summary.totalPengeluaran,
        'Total uang ke bos': summary.totalKeBos,
        'Jumlah transaksi penjualan': summary.jumlahTransaksi,
        'Jumlah aktivitas ledger': summary.jumlahAktivitas,
        'Saldo penutupan (total toko)': summary.saldoPenutupan,
        '  Kas utama (akhir)': summary.saldoPenutupanUtama,
        '  Dana kembalian (akhir)': summary.saldoPenutupanKembalian,
        '  Kas kecil (akhir)': summary.saldoPenutupanKecil,
        'Uang masih di toko': summary.totalDiToko,
      };
      return [label, key[label] ?? 0];
    }),
  ];
  if (recon) {
    ringkasan.push([], ['Rekonsiliasi kas', '']);
    ringkasan.push(['Hitung fisik', recon.hitungFisik]);
    ringkasan.push(['Selisih (fisik - sistem)', recon.selisih]);
  }
  const wsSummary = XLSX.utils.aoa_to_sheet(ringkasan);
  wsSummary['!cols'] = [{ wch: 32 }, { wch: 22 }];
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan');

  const wsTx = XLSX.utils.aoa_to_sheet([
    ['Waktu (WIB)', 'Aktivitas', 'Keterangan', 'Nominal (Rp)'],
    ...txs.map((tx) => {
      const [waktu, label, ket, _nominal] = txRow(tx);
      const nominal =
        tx.type === 'transfer_internal' ? tx.amount : tx.account ? tx.amount : 0;
      return [waktu, label, ket, nominal];
    }),
  ]);
  wsTx['!cols'] = [{ wch: 22 }, { wch: 26 }, { wch: 34 }, { wch: 18 }];
  XLSX.utils.book_append_sheet(wb, wsTx, 'Transaksi');

  XLSX.writeFile(wb, `${reportFileBase(summary)}.xlsx`);
}

/** Teks ringkas laporan untuk dibagikan (navigator.share / salin). */
export function reportShareText(summary: ReportSummary, meta: ExportMeta): string {
  return [
    `Laporan Kas ${meta.storeName}`,
    `Periode: ${meta.periodLabel} (${summary.period.start} s.d. ${summary.period.end})`,
    `Penjualan: ${formatIDR(summary.totalPenjualan)} (${summary.jumlahTransaksi} transaksi)`,
    `Tunai ${formatIDR(summary.totalTunai)} · Transfer ${formatIDR(summary.totalTransfer)} · QRIS ${formatIDR(summary.totalQris)}`,
    `Pengeluaran: ${formatIDR(summary.totalPengeluaran)} · Ke bos: ${formatIDR(summary.totalKeBos)}`,
    `Kembalian pelanggan: ${formatIDR(summary.totalKembalianPelanggan)}`,
    `Saldo penutupan (total toko): ${formatIDR(summary.saldoPenutupan)}`,
  ].join('\n');
}

/**
 * Bagikan laporan: navigator.share bila tersedia, kalau tidak salin teks ke
 * clipboard. Mengembalikan 'shared' | 'copied' | 'unsupported'.
 */
export async function shareReport(summary: ReportSummary, meta: ExportMeta): Promise<'shared' | 'copied' | 'unsupported'> {
  const text = reportShareText(summary, meta);
  try {
    if (typeof navigator !== 'undefined' && 'share' in navigator) {
      await navigator.share({ title: `Laporan Kas ${meta.storeName}`, text });
      return 'shared';
    }
  } catch {
    // Pengguna membatalkan share sheet — anggap tidak dibagikan, jangan salin diam-diam.
    return 'unsupported';
  }
  try {
    // Cast: narrowing TS dari pengecekan 'share' di atas membuat navigator
    // ter-narrow ke never; clipboard selalu ada di browser modern.
    const nav = navigator as Navigator & { clipboard: Clipboard };
    await nav.clipboard.writeText(text);
    return 'copied';
  } catch {
    return 'unsupported';
  }
}
