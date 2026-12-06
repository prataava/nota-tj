'use client';
/**
 * components/AppShell.tsx — shell aplikasi: Nav + registrasi service worker
 * + PIN pad Mode Bos GLOBAL (FIX-PIN, BUG 2).
 *
 * PIN pad tinggal DI SINI (bukan di halaman Dashboard) supaya shortcut
 * tersembunyi ketuk logo 3x membuka dialog PIN dari SEMUA halaman — dulu
 * listener 'nota-tj:bos-pin-request' hanya ada di app/page.tsx sehingga
 * dari Pengaturan / halaman lain ketukan logo tidak membuka apa-apa.
 * AppShell mendengarkan event itu sendiri dan me-render PinPad.
 *
 * MODE REAL ADALAH DEFAULT (perintah user 14:11 WIB 6 Des 2026: "dan bukan
 * demo"): aplikasi TIDAK PERNAH otomatis men-seed data demo. Demo hanya
 * ada bila user sengaja menyalakannya dari Pengaturan → Mode Demo
 * (seedDemo() dipanggil dari sana). Yang dilakukan shell saat mount
 * hanyalah membersihkan flag demo basi dari instalasi rusak pra-FIX-DEMO
 * (cleanupBrokenDemoFlags) — tanpa gate, tanpa menunda render anak.
 *
 * Role dibaca dari localStorage (lib/auth.ts) dan DIPANTAU, bukan dibaca
 * sekali saat mount: pergantian role BOS <-> STAFF me-render ulang Nav
 * TANPA window.location.reload().
 * - Event 'nota-tj:role-changed' — di-dispatch pemanggil setRole() di tab
 *   yang sama (saat ini: AppShell saat PIN benar, app/page.tsx saat keluar
 *   Mode Bos).
 * - Event 'storage' — perubahan 'nota-tj:user' dari tab lain.
 * - Event 'focus' — jaring pengaman: baca ulang role saat jendela kembali
 *   aktif (mis. role diubah tanpa event, mis. dari DevTools).
 */
import { useCallback, useEffect, useState } from 'react';
import { Nav } from '@/components/Nav';
import { PinPad } from '@/components/PinPad';
import { getCurrentUser, setRole as setAuthRole } from '@/lib/auth';
import { logAudit } from '@/lib/db';
import { cleanupBrokenDemoFlags } from '@/lib/seed';
import type { Role } from '@/lib/types';

const USER_KEY = 'nota-tj:user';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<Role>('STAFF');
  const [pinOpen, setPinOpen] = useState(false);

  /** Baca ulang role dari localStorage; hanya setState bila benar berubah. */
  const refreshRole = useCallback(() => {
    setRole((prev) => {
      const next = getCurrentUser().role;
      return prev === next ? prev : next;
    });
  }, []);

  useEffect(() => {
    refreshRole();
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        // Offline tidak tersedia — aplikasi tetap jalan online.
      });
    }
    window.addEventListener('nota-tj:role-changed', refreshRole);
    const onStorage = (e: StorageEvent) => {
      if (e.key === USER_KEY) refreshRole();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener('focus', refreshRole);
    return () => {
      window.removeEventListener('nota-tj:role-changed', refreshRole);
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('focus', refreshRole);
    };
  }, [refreshRole]);

  // Bersihkan flag demo basi instalasi rusak (tanpa gate — anak langsung
  // render; mode real adalah default, demo hanya via opt-in Pengaturan).
  useEffect(() => {
    cleanupBrokenDemoFlags().catch(() => undefined);
  }, []);

  // PIN pad Mode Bos GLOBAL (FIX-PIN, BUG 2): AppShell sendiri yang
  // mendengarkan event triple-tap logo, jadi dialog PIN terbuka dari
  // SEMUA halaman — bukan hanya Dashboard.
  const openPinPad = useCallback(() => {
    if (getCurrentUser().role === 'BOS') return; // sudah Mode Bos
    setPinOpen(true);
  }, []);

  useEffect(() => {
    const onReq = () => openPinPad();
    window.addEventListener('nota-tj:bos-pin-request', onReq);
    return () => window.removeEventListener('nota-tj:bos-pin-request', onReq);
  }, [openPinPad]);

  const handlePinSuccess = useCallback(() => {
    setPinOpen(false);
    const u = getCurrentUser();
    // setAuthRole = auth.setRole (tulis localStorage) — JANGAN pakai
    // setRole state lokal di sini (nama sama, fungsi beda).
    setAuthRole('BOS');
    logAudit('auth.mode_bos', 'user', u.id, { detail: 'Masuk Mode Bos via PIN' }).catch(
      () => undefined,
    );
    // Beri tahu semua halaman (tanpa reload): Nav + halaman yang sedang
    // dibuka berganti ke BOS (halaman mendengarkan 'nota-tj:role-changed').
    window.dispatchEvent(
      new CustomEvent('nota-tj:role-changed', { detail: { role: 'BOS' as Role } }),
    );
  }, []);

  return (
    <div className="app-shell">
      <Nav role={role} onLogoTripleTap={() => {
        window.dispatchEvent(new CustomEvent('nota-tj:bos-pin-request'));
      }} />
      <main className="main-col">
        {children}
      </main>
      <PinPad open={pinOpen} onClose={() => setPinOpen(false)} onSuccess={handlePinSuccess} />
    </div>
  );
}
