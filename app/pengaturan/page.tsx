'use client';
/**
 * app/pengaturan/page.tsx — Pengaturan Nota TJ.
 *
 * - Semua role: tema gelap/terang, notifikasi, profil sendiri, Mode Demo
 *   (opt-in, berlabel DEMO — bisa dinyalakan siapa saja; data demo terpisah
 *   dari data real), dan — bila belum ada PIN bos tersimpan — atur PIN bos
 *   pertama kali (menutup deadlock instalasi fresh: staff tidak bisa masuk
 *   Mode Bos tanpa PIN, bos tidak bisa masuk tanpa demo).
 * - BOS SAJA: profil toko + logo, nomor WA bos, backup/restore, kelola staff,
 *   keamanan (ubah PIN bos, hash SHA-256 via lib/auth), hapus data demo,
 *   ekspor data, riwayat sinkronisasi.
 * - Sinkronisasi antarperangkat BELUM ADA backend-nya: antrean sync_queue
 *   ditampilkan apa adanya dengan keterangan jujur "menunggu backend".
 */
import { useEffect, useRef, useState } from 'react';
import {
  Bell,
  CalendarCheck,
  Database,
  Download,
  FlaskConical,
  KeyRound,
  MessageCircle,
  Moon,
  RefreshCw,
  ShieldAlert,
  Store,
  Sun,
  Trash2,
  Upload,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  ALLOWED_IMAGE_MIME,
  MAX_IMAGE_BYTES,
  DuplicateIdempotencyKeyError,
  addRecord,
  backup,
  clearDemoData,
  db,
  logAudit,
  newId,
  restore,
} from '@/lib/db';
import { getBossPinHash, getCurrentUser, getTheme, isBossPinDefault, setBossPin, setCurrentUser, setTheme, verifyBossPin } from '@/lib/auth';
import { getBossWaNumber, setBossWaNumber } from '@/lib/wa';
import { downloadTextFile } from '@/lib/export';
import { formatIDR, formatTanggalWaktuWIB, tanggalWIB } from '@/lib/format';
import { computeReport, reconcileCash, type ReportSummary } from '@/lib/reports';
import { seedDemo } from '@/lib/seed';
import { Badge, Btn, GlassCard, Modal, MoneyInput, TextInput, Toast, useToast } from '@/components/ui';
import type { DailyClosing, Store as StoreType, SyncQueue, User } from '@/lib/types';

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <GlassCard className="hero-card">
      <h2 className="section-title row">{icon} {title}</h2>
      <div style={{ marginTop: 12 }} className="stack">{children}</div>
    </GlassCard>
  );
}

/** Kecilkan logo ke maks 512px (JPEG q0.85) agar IndexedDB tidak membengkak. */
function downscaleLogo(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Gagal membaca file logo'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('File bukan gambar yang valid'));
      img.onload = () => {
        const maxSide = 512;
        const scale = Math.min(1, maxSide / Math.max(img.width, img.height));
        const w = Math.max(1, Math.round(img.width * scale));
        const h = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return reject(new Error('Canvas tidak tersedia'));
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL('image/jpeg', 0.85));
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/** Tampilkan nomor wa.me (62…) sebagai 08… di field input. */
function toLocalWa(normalized: string): string {
  return normalized.startsWith('62') ? `0${normalized.slice(2)}` : normalized;
}

export default function PengaturanPage() {
  const { toasts, push } = useToast();
  const [loading, setLoading] = useState(true);
  const [me, setMe] = useState<User | null>(null);
  const [isBoss, setIsBoss] = useState(false);

  // Tema & notifikasi
  const [theme, setThemeState] = useState<'dark' | 'light'>('dark');
  const [notif, setNotif] = useState(true);

  // Profil toko
  const [store, setStore] = useState<StoreType | null>(null);
  const [storeNama, setStoreNama] = useState('');
  const [storeAlamat, setStoreAlamat] = useState('');
  const [storeTelepon, setStoreTelepon] = useState('');
  const [logoUrl, setLogoUrl] = useState('');
  const logoInputRef = useRef<HTMLInputElement>(null);

  // Profil sendiri
  const [myNama, setMyNama] = useState('');

  // Staff
  const [users, setUsers] = useState<User[]>([]);
  const [newStaffNama, setNewStaffNama] = useState('');

  // PIN
  const [pinSudahDiubah, setPinSudahDiubah] = useState(false);
  // Ada PIN tersimpan (hash ada) — bedakan dari "PIN sudah diubah dari
  // default": hash 1234 yang diabadikan saat hapus demo tetap berarti
  // PIN masih default (FIX-PIN, BUG 1b).
  const [hasPin, setHasPin] = useState(false);
  const [pinLama, setPinLama] = useState('');
  const [pinBaru, setPinBaru] = useState('');
  const [pinKonfirm, setPinKonfirm] = useState('');

  // Restore / hapus demo
  const [restoreFile, setRestoreFile] = useState<{ name: string; json: string; ringkasan: string } | null>(null);
  const [confirmHapusDemo, setConfirmHapusDemo] = useState(false);
  const [demoCount, setDemoCount] = useState(0);
  const [demoLoading, setDemoLoading] = useState(false);

  // Nomor WA bos (BOS saja)
  const [waBos, setWaBos] = useState('');
  const [waBosSaving, setWaBosSaving] = useState(false);

  // Sinkronisasi
  const [syncQueue, setSyncQueue] = useState<SyncQueue[]>([]);

  // Penutupan Harian (BOS saja)
  const [todaySummary, setTodaySummary] = useState<ReportSummary | null>(null);
  const [closings, setClosings] = useState<DailyClosing[]>([]);
  const [closingModal, setClosingModal] = useState(false);
  const [fisik, setFisik] = useState(0);
  const [closingCatatan, setClosingCatatan] = useState('');
  const [closingSaving, setClosingSaving] = useState(false);

  const loadAll = async () => {
    const user = getCurrentUser();
    setMe(user);
    setIsBoss(user.role === 'BOS');
    setMyNama(user.nama);
    setThemeState(getTheme());
    const notifRow = await db.settings.get('notifications');
    setNotif(notifRow?.value !== '0');
    const stores = await db.stores.toArray();
    if (stores[0]) {
      setStore(stores[0]);
      setStoreNama(stores[0].nama);
      setStoreAlamat(stores[0].alamat ?? '');
      setStoreTelepon(stores[0].telepon ?? '');
    }
    const logoRow = await db.settings.get('storeLogo');
    if (logoRow?.value) setLogoUrl(logoRow.value);
    setUsers(await db.users.toArray());
    // Status PIN membandingkan NILAI PIN dengan default (FIX-PIN, BUG 1b):
    // hash 1234 yang diabadikan saat hapus demo tetap "Masih PIN default".
    const pinHash = await getBossPinHash();
    setHasPin(pinHash !== null);
    setPinSudahDiubah(!(await isBossPinDefault()));
    setWaBos(toLocalWa(await getBossWaNumber()));
    // isDemo boolean — JANGAN .equals(1) (tidak cocok) / .equals(true) (DataError).
    setDemoCount(await db.cashTransactions.filter((r) => r.isDemo === true).count());
    setSyncQueue(await db.syncQueue.toArray());
    // Penutupan Harian: ringkasan hari ini (WIB) + riwayat 10 terakhir.
    const today = tanggalWIB(new Date());
    const allTxs = await db.cashTransactions.toArray();
    setTodaySummary(computeReport(allTxs, { start: today, end: today }));
    setClosings(await db.dailyClosings.orderBy('tanggal').reverse().limit(10).toArray());
  };

  useEffect(() => {
    loadAll().catch(() => undefined).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Mode Bos bisa dibuka dari AppShell (PinPad global, FIX-PIN BUG 2) —
  // segarkan halaman ini tanpa reload saat role berubah di halaman mana pun.
  useEffect(() => {
    const onRole = () => {
      loadAll().catch(() => undefined);
    };
    window.addEventListener('nota-tj:role-changed', onRole);
    return () => window.removeEventListener('nota-tj:role-changed', onRole);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const saveStoreProfile = async () => {
    if (!me) return;
    const nama = storeNama.trim();
    if (!nama) return push('Nama toko wajib diisi.', 'error');
    try {
      const now = new Date().toISOString();
      if (store) {
        await db.stores.put({ ...store, nama, alamat: storeAlamat.trim() || undefined, telepon: storeTelepon.trim() || undefined, updatedAt: now });
      } else {
        await addRecord('stores', {
          id: newId('store'),
          idempotencyKey: `store_${Date.now()}`,
          nama,
          alamat: storeAlamat.trim() || undefined,
          telepon: storeTelepon.trim() || undefined,
          createdBy: me.id,
          createdAt: now,
          isDemo: false,
        });
      }
      await logAudit('settings.store.update', 'store', me.id, { detail: `Profil toko diubah: ${nama}` });
      push('Profil toko disimpan.', 'success');
      await loadAll();
    } catch (e) {
      push(`Gagal menyimpan profil toko: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const saveMyProfile = async () => {
    if (!me) return;
    const nama = myNama.trim();
    if (!nama) return push('Nama wajib diisi.', 'error');
    try {
      await db.users.update(me.id, { nama });
      setCurrentUser({ ...me, nama });
      setMe({ ...me, nama });
      push('Profil disimpan.', 'success');
    } catch (e) {
      push(`Gagal menyimpan profil: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const onLogoChange = async (file: File | undefined) => {
    if (!file) return;
    if (!(ALLOWED_IMAGE_MIME as readonly string[]).includes(file.type)) {
      return push('Logo harus JPG, PNG, atau WEBP.', 'error');
    }
    if (file.size > MAX_IMAGE_BYTES) {
      return push('Logo maksimal 10 MB.', 'error');
    }
    try {
      const dataUrl = await downscaleLogo(file);
      await db.settings.put({ key: 'storeLogo', value: dataUrl });
      setLogoUrl(dataUrl);
      push('Logo toko disimpan.', 'success');
    } catch (e) {
      push(`Gagal memproses logo: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const toggleTheme = (t: 'dark' | 'light') => {
    setTheme(t);
    setThemeState(t);
  };

  const toggleNotif = async () => {
    const next = !notif;
    setNotif(next);
    await db.settings.put({ key: 'notifications', value: next ? '1' : '0' });
    push(next ? 'Notifikasi diaktifkan.' : 'Notifikasi dimatikan.', 'info');
  };

  const doBackup = async (label: string) => {
    try {
      const json = await backup();
      const stamp = tanggalWIB(new Date()).replace(/-/g, '');
      downloadTextFile(json, `backup-nota-tj-${stamp}.json`);
      push(`${label} diunduh (JSON).`, 'success');
    } catch (e) {
      push(`Gagal backup: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const onRestoreFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const json = String(reader.result);
        const parsed = JSON.parse(json) as { app?: string; data?: Record<string, unknown[]> };
        if (parsed.app !== 'nota-tj' || !parsed.data || typeof parsed.data !== 'object') {
          return push('File backup tidak valid (bukan backup Nota TJ).', 'error');
        }
        const total = Object.values(parsed.data).reduce((n, rows) => n + (Array.isArray(rows) ? rows.length : 0), 0);
        setRestoreFile({ name: file.name, json, ringkasan: `${Object.keys(parsed.data).length} tabel, ${total} record` });
      } catch {
        push('File bukan JSON yang valid.', 'error');
      }
    };
    reader.readAsText(file);
  };

  const doRestore = async () => {
    if (!restoreFile || !me) return;
    try {
      await restore(restoreFile.json);
      await logAudit('settings.restore', 'settings', me.id, { detail: `Restore dari ${restoreFile.name}` });
      setRestoreFile(null);
      push('Restore berhasil. Memuat ulang…', 'success');
      window.setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      push(`Gagal restore: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const addStaff = async () => {
    if (!me) return;
    const nama = newStaffNama.trim();
    if (!nama) return push('Nama staff wajib diisi.', 'error');
    try {
      await addRecord('users', {
        id: newId('usr'),
        idempotencyKey: `user_${Date.now()}`,
        nama,
        role: 'STAFF',
        aktif: true,
        createdBy: me.id,
        createdAt: new Date().toISOString(),
        isDemo: false,
      });
      await logAudit('user.create', 'user', me.id, { detail: `Staff baru: ${nama}` });
      setNewStaffNama('');
      push(`Staff "${nama}" ditambahkan.`, 'success');
      await loadAll();
    } catch (e) {
      push(`Gagal menambah staff: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const toggleUserAktif = async (u: User) => {
    if (!me) return;
    try {
      await db.users.update(u.id, { aktif: !u.aktif });
      await logAudit('user.toggle', 'user', me.id, { detail: `${u.nama} → ${u.aktif ? 'dinonaktifkan' : 'diaktifkan'}` });
      push(`${u.nama} ${u.aktif ? 'dinonaktifkan' : 'diaktifkan'}.`, 'success');
      await loadAll();
    } catch (e) {
      push(`Gagal mengubah status: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const changePin = async () => {
    if (!me) return;
    if (!/^\d{4,6}$/.test(pinBaru)) return push('PIN baru harus 4-6 digit angka.', 'error');
    if (pinBaru !== pinKonfirm) return push('Konfirmasi PIN tidak sama dengan PIN baru.', 'error');
    try {
      // Bila belum ada PIN tersimpan (mis. demo baru dihapus dan PIN default
      // ikut nonaktif), ini pengaturan PIN pertama — tidak ada PIN lama yang
      // perlu diverifikasi. Form ini hanya bisa dibuka peran BOS, jadi
      // pengecualian ini aman. Bila sudah ada PIN, PIN lama WAJIB benar.
      const hasPin = (await getBossPinHash()) !== null;
      if (hasPin) {
        const ok = await verifyBossPin(pinLama);
        if (!ok) return push('PIN lama salah.', 'error');
      }
      await setBossPin(pinBaru);
      await logAudit('settings.pin.change', 'settings', me.id, { detail: 'PIN bos diubah' });
      setPinLama('');
      setPinBaru('');
      setPinKonfirm('');
      setHasPin(true);
      setPinSudahDiubah(!(await isBossPinDefault()));
      push('PIN bos berhasil diubah.', 'success');
    } catch (e) {
      push(`Gagal mengubah PIN: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  /** Simpan Nomor WA Bos (BOS saja) — dipakai tombol "Kirim ke Bos via WA". */
  const saveWaBos = async () => {
    if (!me) return;
    setWaBosSaving(true);
    try {
      await setBossWaNumber(waBos);
      setWaBos(toLocalWa(await getBossWaNumber()));
      await logAudit('settings.wa.update', 'settings', me.id, { detail: 'Nomor WA bos diubah' });
      push('Nomor WA bos disimpan.', 'success');
    } catch (e) {
      push(e instanceof Error ? e.message : 'Gagal menyimpan nomor WA bos.', 'error');
    } finally {
      setWaBosSaving(false);
    }
  };

  /**
   * Atur PIN Bos PERTAMA KALI (bila belum ada PIN tersimpan). Tanpa ini,
   * instalasi fresh menemui jalan buntu: staff tidak bisa masuk Mode Bos
   * tanpa PIN, dan PIN default 1234 hanya aktif bila Mode Demo menyala.
   * Form ini hanya tampil bila belum ada PIN — setelah PIN diatur, hanya
   * bos yang bisa mengubahnya (form "Ubah PIN Bos" di atas).
   */
  const setPinPertama = async () => {
    if (!me) return;
    if (!/^\d{4,6}$/.test(pinBaru)) return push('PIN baru harus 4-6 digit angka.', 'error');
    if (pinBaru !== pinKonfirm) return push('Konfirmasi PIN tidak sama dengan PIN baru.', 'error');
    try {
      await setBossPin(pinBaru);
      await logAudit('settings.pin.set-first', 'settings', me.id, { detail: 'PIN bos pertama kali diatur' });
      setPinLama('');
      setPinBaru('');
      setPinKonfirm('');
      setHasPin(true);
      setPinSudahDiubah(!(await isBossPinDefault()));
      push('PIN bos diatur. Bos kini bisa masuk Mode Bos dengan PIN ini.', 'success');
    } catch (e) {
      push(`Gagal mengatur PIN: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  const doClearDemo = async () => {
    if (!me) return;
    try {
      await clearDemoData();
      await logAudit('settings.demo.clear', 'settings', me.id, { detail: 'Data demo dihapus' });
      setConfirmHapusDemo(false);
      push('Data demo dihapus. Memuat ulang…', 'success');
      window.setTimeout(() => window.location.reload(), 800);
    } catch (e) {
      push(`Gagal menghapus data demo: ${e instanceof Error ? e.message : 'error'}`, 'error');
    }
  };

  /** Nyalakan Mode Demo (OPT-IN): seed skenario Rp960.000. Aplikasi
   * default REAL dan kosong — demo hanya ada bila sengaja dinyalakan. */
  const doEnableDemo = async () => {
    if (!me) return;
    setDemoLoading(true);
    try {
      const ok = await seedDemo();
      if (ok) {
        await logAudit('settings.demo.enable', 'settings', me.id, { detail: 'Mode Demo dinyalakan (skenario Rp960.000)' });
        push('Mode Demo aktif (skenario Rp960.000). Memuat ulang…', 'success');
        window.setTimeout(() => window.location.reload(), 800);
      } else {
        push('Mode Demo sudah aktif.', 'info');
      }
    } catch (e) {
      push(`Gagal menyalakan Mode Demo: ${e instanceof Error ? e.message : 'error'}`, 'error');
    } finally {
      setDemoLoading(false);
    }
  };

  /** Simpan Penutupan Harian: saldo sistem hari ini vs hitung fisik (rekonsiliasi). */
  const saveClosing = async () => {
    if (!me || !todaySummary) return;
    const today = tanggalWIB(new Date());
    const rec = reconcileCash(todaySummary.saldoPenutupan, fisik);
    try {
      setClosingSaving(true);
      const now = new Date().toISOString();
      const catatanParts = [`Hitung fisik: ${formatIDR(fisik)}`];
      if (closingCatatan.trim()) catatanParts.push(closingCatatan.trim());
      const record: DailyClosing = {
        id: newId('close'),
        idempotencyKey: `closing_${today}`,
        tanggal: today,
        saldoUtama: todaySummary.saldoPenutupanUtama,
        saldoKembalian: todaySummary.saldoPenutupanKembalian,
        saldoKecil: todaySummary.saldoPenutupanKecil,
        totalToko: todaySummary.saldoPenutupan,
        totalPenjualan: todaySummary.totalPenjualan,
        totalPengeluaran: todaySummary.totalPengeluaran,
        totalKeBos: todaySummary.totalKeBos,
        selisih: rec.selisih,
        catatan: catatanParts.join(' · '),
        ditutupOleh: me.id,
        createdBy: me.id,
        createdAt: now,
        isDemo: false,
      };
      await addRecord('dailyClosings', record);
      await logAudit('closing.create', 'daily_closing', me.id, {
        entitasId: record.id,
        detail: `Penutupan harian ${today}: sistem ${formatIDR(rec.saldoSistem)}, fisik ${formatIDR(fisik)}, selisih ${formatIDR(rec.selisih)}${rec.cocok ? ' (cocok)' : ''}`,
        before: JSON.stringify({ saldoSistem: rec.saldoSistem }),
        after: JSON.stringify({ hitungFisik: fisik, selisih: rec.selisih }),
      });
      push(
        rec.cocok
          ? 'Penutupan harian disimpan — kas cocok.'
          : `Penutupan harian disimpan — selisih ${formatIDR(rec.selisih)}.`,
        rec.cocok ? 'success' : 'info',
      );
      setClosingModal(false);
      setFisik(0);
      setClosingCatatan('');
      await loadAll();
    } catch (e) {
      if (e instanceof DuplicateIdempotencyKeyError) {
        push('Penutupan hari ini sudah disimpan sebelumnya.', 'error');
      } else {
        push(`Gagal menyimpan penutupan: ${e instanceof Error ? e.message : 'error'}`, 'error');
      }
    } finally {
      setClosingSaving(false);
    }
  };

  if (loading || !me) {
    return (
      <div className="stack">
        <h1 className="page-title">Pengaturan</h1>
        <p className="muted">Memuat pengaturan…</p>
      </div>
    );
  }

  return (
    <div className="stack">
      <Toast toasts={toasts} />
      <header>
        <h1 className="page-title">Pengaturan</h1>
        <p className="page-sub">
          {isBoss ? 'Mode Bos — semua pengaturan tersedia.' : 'Staff — hanya tema, notifikasi, dan profil sendiri.'}
        </p>
      </header>

      {/* ---- Profil sendiri ---- */}
      <Section title="Profil Saya" icon={<Users size={18} />}>
        <TextInput label="Nama" value={myNama} onChange={(e) => setMyNama(e.target.value)} />
        <p className="muted">Peran: <strong>{me.role}</strong> · ID: {me.id}</p>
        <div><Btn onClick={saveMyProfile}>Simpan Profil</Btn></div>
      </Section>

      {/* ---- Tema & notifikasi ---- */}
      <Section title="Tampilan & Notifikasi" icon={theme === 'dark' ? <Moon size={18} /> : <Sun size={18} />}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <Btn variant={theme === 'dark' ? 'primary' : 'ghost'} onClick={() => toggleTheme('dark')}><Moon size={17} /> Gelap</Btn>
          <Btn variant={theme === 'light' ? 'primary' : 'ghost'} onClick={() => toggleTheme('light')}><Sun size={17} /> Terang</Btn>
        </div>
        <label className="row" style={{ gap: 10, cursor: 'pointer' }}>
          <input type="checkbox" checked={notif} onChange={toggleNotif} style={{ width: 18, height: 18, accentColor: '#22c55e' }} />
          <span className="row" style={{ gap: 6 }}><Bell size={17} /> Notifikasi (tersimpan di perangkat ini)</span>
        </label>
      </Section>

      {/* ---- Mata uang & nomor nota ---- */}
      <Section title="Mata Uang & Nomor Nota" icon={<Store size={18} />}>
        <p>Mata uang: <strong>IDR (Rupiah)</strong> — terkunci, tidak dapat diubah.</p>
        <p>Format nomor nota: <strong>TJ-YYYYMMDD-####</strong> — prefix <strong>TJ</strong> tetap, urutan otomatis per tanggal.</p>
        <p className="muted" style={{ fontSize: 13 }}>Contoh: TJ-20261206-0001 untuk nota pertama tanggal 6 Des 2026.</p>
      </Section>

      {!isBoss ? (
        <GlassCard className="hero-card">
          <p className="muted row"><ShieldAlert size={18} /> Pengaturan toko, nomor WA bos, backup/restore, kelola staff, dan keamanan hanya untuk Bos. Mode Demo di bawah bisa dinyalakan siapa saja (berlabel DEMO, data terpisah dari data real).</p>
        </GlassCard>
      ) : (
        <>
          {/* ---- Profil toko ---- */}
          <Section title="Profil Toko" icon={<Store size={18} />}>
            <div className="row" style={{ alignItems: 'flex-start' }}>
              {logoUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={logoUrl} alt="Logo toko" style={{ width: 72, height: 72, objectFit: 'cover', borderRadius: 14, border: '1px solid var(--border)' }} />
              ) : (
                <span className="logo-icon" style={{ width: 72, height: 72 }}><Store size={30} /></span>
              )}
              <div>
                <input
                  ref={logoInputRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  hidden
                  onChange={(e) => { void onLogoChange(e.target.files?.[0]); e.target.value = ''; }}
                />
                <Btn variant="outline" onClick={() => logoInputRef.current?.click()}><Upload size={17} /> Upload Logo</Btn>
                <p className="muted" style={{ fontSize: 13, marginTop: 6 }}>JPG/PNG/WEBP, maks 10 MB. Logo dikecilkan otomatis (maks 512px) sebelum disimpan.</p>
              </div>
            </div>
            <TextInput label="Nama toko" value={storeNama} onChange={(e) => setStoreNama(e.target.value)} />
            <TextInput label="Alamat" value={storeAlamat} onChange={(e) => setStoreAlamat(e.target.value)} />
            <TextInput label="Telepon" value={storeTelepon} onChange={(e) => setStoreTelepon(e.target.value)} inputMode="tel" />
            <div><Btn onClick={saveStoreProfile}>Simpan Profil Toko</Btn></div>
          </Section>

          {/* ---- Nomor WA bos ---- */}
          <Section title="Nomor WA Bos" icon={<MessageCircle size={18} />}>
            <p className="muted">
              Nomor WhatsApp bos untuk tombol &quot;Kirim ke Bos via WA&quot; di nota. Staff mengirim laporan
              penjualan ke nomor ini. Default: 0812-8600-4159.
            </p>
            <TextInput label="Nomor WA bos" value={waBos} onChange={(e) => setWaBos(e.target.value)} placeholder="0812-8600-4159" inputMode="tel" />
            <div><Btn onClick={saveWaBos} disabled={waBosSaving} loading={waBosSaving}>Simpan Nomor WA Bos</Btn></div>
          </Section>

          {/* ---- Backup & restore ---- */}
          <Section title="Backup & Restore" icon={<Database size={18} />}>
            <p className="muted">Backup mengunduh SEMUA data (nota, kas, pengguna, pengaturan) sebagai file JSON.</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <Btn onClick={() => void doBackup('Backup')}><Download size={17} /> Backup (Export JSON)</Btn>
              <Btn variant="outline" onClick={() => void doBackup('Ekspor seluruh data')}><Download size={17} /> Ekspor Seluruh Data</Btn>
            </div>
            <label className="field">
              <span className="field-label">Restore dari file backup (.json)</span>
              <input
                type="file"
                accept="application/json,.json"
                className="input"
                onChange={(e) => { onRestoreFile(e.target.files?.[0]); e.target.value = ''; }}
              />
            </label>
            <p className="muted" style={{ fontSize: 13 }}>Restore menimpa/menambah record dari file backup (bulkPut per tabel). Selalu backup dulu sebelum restore.</p>
          </Section>

          {/* ---- Kelola staff ---- */}
          <Section title="Manajemen Pengguna" icon={<Users size={18} />}>
            <div className="stack">
              {users.map((u) => (
                <div key={u.id} className="row" style={{ justifyContent: 'space-between' }}>
                  <span>
                    <strong>{u.nama}</strong> <span className="muted">· {u.role}{u.isDemo ? ' · DEMO' : ''}</span>
                    <br />
                    <Badge tone={u.aktif ? 'success' : 'danger'}>{u.aktif ? 'Aktif' : 'Nonaktif'}</Badge>
                  </span>
                  {u.role === 'STAFF' ? (
                    <Btn variant="ghost" onClick={() => void toggleUserAktif(u)}>
                      {u.aktif ? 'Nonaktifkan' : 'Aktifkan'}
                    </Btn>
                  ) : null}
                </div>
              ))}
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <TextInput label="Nama staff baru" value={newStaffNama} onChange={(e) => setNewStaffNama(e.target.value)} placeholder="cth. Budi Santoso" />
              <Btn onClick={addStaff} style={{ alignSelf: 'flex-end' }}><UserPlus size={17} /> Tambah Staff</Btn>
            </div>
            <p className="muted" style={{ fontSize: 13 }}>Staff baru dibuat dengan peran STAFF dan status aktif. Akun Bos tidak dapat dinonaktifkan dari sini.</p>
          </Section>

          {/* ---- Keamanan: PIN bos ---- */}
          <Section title="Keamanan — PIN Bos" icon={<KeyRound size={18} />}>
            <p>
              Status PIN:{' '}
              {pinSudahDiubah ? (
                <Badge tone="success">Sudah diubah dari default</Badge>
              ) : (
                <Badge tone="warning">Masih PIN default — segera ganti</Badge>
              )}
            </p>
            <TextInput label="PIN lama" type="password" inputMode="numeric" value={pinLama} onChange={(e) => setPinLama(e.target.value)} placeholder="4-6 digit" />
            <TextInput label="PIN baru" type="password" inputMode="numeric" value={pinBaru} onChange={(e) => setPinBaru(e.target.value)} placeholder="4-6 digit angka" />
            <TextInput label="Konfirmasi PIN baru" type="password" inputMode="numeric" value={pinKonfirm} onChange={(e) => setPinKonfirm(e.target.value)} placeholder="Ulangi PIN baru" />
            <div><Btn onClick={changePin}>Ubah PIN Bos</Btn></div>
            <p className="muted" style={{ fontSize: 13 }}>PIN disimpan sebagai hash SHA-256, bukan teks biasa. PIN dipakai untuk masuk Mode Bos.</p>
          </Section>

          {/* ---- Penutupan Harian ---- */}
          <Section title="Penutupan Harian" icon={<CalendarCheck size={18} />}>
            {(() => {
              const today = tanggalWIB(new Date());
              const todayClosing = closings.find((c) => c.tanggal === today);
              const userName = (id: string) => users.find((u) => u.id === id)?.nama ?? id;
              return (
                <>
                  <p className="muted">
                    Tutup kas hari ini ({today}): bandingkan saldo sistem dengan uang fisik yang dihitung langsung,
                    lalu simpan sebagai record penutupan. Satu penutupan per hari.
                  </p>
                  {todaySummary ? (
                    <div className="stack">
                      <p>Saldo sistem hari ini: <strong>{formatIDR(todaySummary.saldoPenutupan)}</strong>{' '}
                        <span className="muted">(utama {formatIDR(todaySummary.saldoPenutupanUtama)} · kembalian {formatIDR(todaySummary.saldoPenutupanKembalian)} · kecil {formatIDR(todaySummary.saldoPenutupanKecil)})</span></p>
                      <p className="muted" style={{ fontSize: 13 }}>
                        Penjualan {formatIDR(todaySummary.totalPenjualan)} · Pengeluaran {formatIDR(todaySummary.totalPengeluaran)} · Ke bos {formatIDR(todaySummary.totalKeBos)} · {todaySummary.jumlahAktivitas} aktivitas
                      </p>
                    </div>
                  ) : (
                    <p className="muted">Memuat ringkasan hari ini…</p>
                  )}
                  {todayClosing ? (
                    <p>
                      <Badge tone={todayClosing.selisih === 0 ? 'success' : todayClosing.selisih !== undefined && todayClosing.selisih > 0 ? 'warning' : 'danger'}>
                        {todayClosing.selisih === 0
                          ? 'Hari ini sudah ditutup — kas cocok'
                          : `Hari ini sudah ditutup — selisih ${formatIDR(todayClosing.selisih ?? 0)}`}
                      </Badge>
                    </p>
                  ) : null}
                  <div>
                    <Btn
                      disabled={!todaySummary || !!todayClosing}
                      onClick={() => { setFisik(0); setClosingCatatan(''); setClosingModal(true); }}
                    >
                      <CalendarCheck size={17} /> Simpan Penutupan Harian
                    </Btn>
                  </div>
                  {closings.length === 0 ? (
                    <p className="muted">Belum ada penutupan harian tersimpan.</p>
                  ) : (
                    <div className="stack">
                      <p><strong>Riwayat penutupan</strong> <span className="muted">({closings.length} terakhir)</span></p>
                      {closings.map((c) => (
                        <div key={c.id} className="row" style={{ justifyContent: 'space-between' }}>
                          <span>
                            <strong>{c.tanggal}</strong> <span className="muted">· {formatIDR(c.totalToko)} · {userName(c.ditutupOleh)} · {formatTanggalWaktuWIB(c.createdAt)} WIB</span>
                            {c.catatan ? <><br /><span className="muted" style={{ fontSize: 13 }}>{c.catatan}</span></> : null}
                          </span>
                          <Badge tone={c.selisih === 0 ? 'success' : (c.selisih ?? 0) > 0 ? 'warning' : 'danger'}>
                            {c.selisih === 0 ? 'Cocok' : c.selisih !== undefined && c.selisih > 0 ? `Lebih ${formatIDR(c.selisih)}` : `Kurang ${formatIDR(Math.abs(c.selisih ?? 0))}`}
                          </Badge>
                        </div>
                      ))}
                    </div>
                  )}
                </>
              );
            })()}
          </Section>

          {/* ---- Riwayat sinkronisasi ---- */}
          <Section title="Riwayat Sinkronisasi" icon={<RefreshCw size={18} />}>
            <p className="muted">
              Backend sinkronisasi antarperangkat <strong>belum ada</strong> — data saat ini 100% lokal di perangkat ini.
              Antrean di bawah ini hanya penampung payload yang menunggu backend; <strong>tidak ada data yang tersinkronisasi</strong> sampai backend tersedia.
              Jaga data dengan Backup (JSON) di atas.
            </p>
            {syncQueue.length === 0 ? (
              <p className="muted">Antrean sinkronisasi kosong.</p>
            ) : (
              <div className="stack">
                {syncQueue.map((q) => (
                  <div key={q.id} className="row" style={{ justifyContent: 'space-between' }}>
                    <span>
                      <strong>{q.status}</strong> <span className="muted">· percobaan {q.attempts} · {formatTanggalWaktuWIB(q.createdAt)} WIB</span>
                      {q.lastError ? <><br /><span className="muted" style={{ fontSize: 13 }}>{q.lastError}</span></> : null}
                    </span>
                    <Badge tone={q.status === 'sent' ? 'success' : q.status === 'failed' ? 'danger' : 'warning'}>{q.status}</Badge>
                  </div>
                ))}
              </div>
            )}
          </Section>
        </>
      )}

      {/* ---- Mode Demo (opt-in) — semua peran ---- */}
      <Section title="Mode Demo" icon={<FlaskConical size={18} />}>
        <p className="muted">
          {demoCount > 0
            ? `Mode Demo AKTIF — ada ${demoCount} transaksi demo di database (skenario Rp960.000). Semua data demo berlabel DEMO dan tidak mencampuri data produksi.`
            : 'Mode Demo TIDAK AKTIF — aplikasi berjalan mode real (kosong bila belum ada data). Nyalakan demo untuk mencoba aplikasi dengan data contoh skenario Rp960.000.'}
          {' '}Hapus demo hanya menghapus record berlabel demo — data produksi tidak tersentuh.
        </p>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          {demoCount === 0 && (
            <Btn onClick={doEnableDemo} disabled={demoLoading} loading={demoLoading}>
              <FlaskConical size={17} /> Nyalakan Mode Demo
            </Btn>
          )}
          <Btn variant="danger" disabled={demoCount === 0} onClick={() => setConfirmHapusDemo(true)}>
            <Trash2 size={17} /> Hapus Data Demo
          </Btn>
        </div>
      </Section>

      {/* ---- PIN bos pertama kali — hanya bila belum ada PIN tersimpan ---- */}
      {!isBoss && !hasPin ? (
        <Section title="Atur PIN Bos (Pertama Kali)" icon={<KeyRound size={18} />}>
          <p className="muted">
            Belum ada PIN bos di perangkat ini. Atur PIN pertama kali di sini — PIN ini dipakai bos untuk
            masuk Mode Bos (ketuk logo 3× lalu masukkan PIN). Setelah PIN diatur, hanya bos yang bisa
            mengubahnya. PIN default demo 1234 hanya aktif bila Mode Demo menyala.
          </p>
          <TextInput label="PIN baru" type="password" inputMode="numeric" value={pinBaru} onChange={(e) => setPinBaru(e.target.value)} placeholder="4-6 digit angka" />
          <TextInput label="Konfirmasi PIN baru" type="password" inputMode="numeric" value={pinKonfirm} onChange={(e) => setPinKonfirm(e.target.value)} placeholder="Ulangi PIN baru" />
          <div><Btn onClick={setPinPertama}>Atur PIN Bos</Btn></div>
        </Section>
      ) : null}

      {/* ---- Modal restore ---- */}
      <Modal open={restoreFile !== null} onClose={() => setRestoreFile(null)} title="Konfirmasi Restore">
        {restoreFile ? (
          <div className="stack">
            <p>File: <strong>{restoreFile.name}</strong></p>
            <p className="muted">{restoreFile.ringkasan}</p>
            <p>Restore akan menimpa/menambah data dari file ini. Lanjutkan?</p>
            <div className="row">
              <Btn onClick={doRestore}>Ya, Restore</Btn>
              <Btn variant="ghost" onClick={() => setRestoreFile(null)}>Batal</Btn>
            </div>
          </div>
        ) : null}
      </Modal>

      {/* ---- Modal hapus demo ---- */}
      <Modal open={confirmHapusDemo} onClose={() => setConfirmHapusDemo(false)} title="Hapus Data Demo?">
        <div className="stack">
          <p>Semua record demo ({demoCount} transaksi + nota, pengguna, dan audit demo) akan dihapus permanen. Data produksi TIDAK tersentuh. PIN bos juga TIDAK ikut terhapus.</p>
          <div className="row">
            <Btn variant="danger" onClick={doClearDemo}>Ya, Hapus Demo</Btn>
            <Btn variant="ghost" onClick={() => setConfirmHapusDemo(false)}>Batal</Btn>
          </div>
        </div>
      </Modal>

      {/* ---- Modal penutupan harian ---- */}
      <Modal open={closingModal} onClose={() => setClosingModal(false)} title={`Penutupan Harian — ${tanggalWIB(new Date())}`}>
        {todaySummary ? (
          <div className="stack">
            <div className="stack">
              <p>Saldo sistem: <strong>{formatIDR(todaySummary.saldoPenutupan)}</strong></p>
              <p className="muted" style={{ fontSize: 13 }}>
                Utama {formatIDR(todaySummary.saldoPenutupanUtama)} · Kembalian {formatIDR(todaySummary.saldoPenutupanKembalian)} · Kecil {formatIDR(todaySummary.saldoPenutupanKecil)}
                <br />Penjualan {formatIDR(todaySummary.totalPenjualan)} · Pengeluaran {formatIDR(todaySummary.totalPengeluaran)} · Ke bos {formatIDR(todaySummary.totalKeBos)}
              </p>
            </div>
            <MoneyInput label="Hitung fisik — uang tunai di toko (dihitung langsung)" value={fisik} onChange={setFisik} placeholder="0" />
            {(() => {
              const rec = reconcileCash(todaySummary.saldoPenutupan, fisik);
              return (
                <p>
                  <Badge tone={rec.cocok ? 'success' : rec.selisih > 0 ? 'warning' : 'danger'}>
                    {rec.cocok ? 'Cocok' : rec.selisih > 0 ? `Lebih ${formatIDR(rec.selisih)}` : `Kurang ${formatIDR(Math.abs(rec.selisih))}`}
                  </Badge>
                  {' '}<span className="muted" style={{ fontSize: 13 }}>{rec.penjelasan}</span>
                </p>
              );
            })()}
            <TextInput label="Catatan (opsional)" value={closingCatatan} onChange={(e) => setClosingCatatan(e.target.value)} placeholder="cth. selisih karena kembalian pelanggan belum dicatat" />
            <div className="row">
              <Btn disabled={closingSaving} onClick={saveClosing}>
                {closingSaving ? 'Menyimpan…' : 'Simpan Penutupan'}
              </Btn>
              <Btn variant="ghost" onClick={() => setClosingModal(false)}>Batal</Btn>
            </div>
          </div>
        ) : (
          <p className="muted">Memuat ringkasan hari ini…</p>
        )}
      </Modal>
    </div>
  );
}
