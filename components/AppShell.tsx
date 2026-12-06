'use client';
/**
 * components/AppShell.tsx — shell aplikasi: Nav + registrasi service worker.
 * Agen builder auth menyambungkan onLogoTripleTap ke PIN pad Mode Bos.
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
 *   yang sama (saat ini: app/page.tsx, masuk/keluar Mode Bos).
 * - Event 'storage' — perubahan 'nota-tj:user' dari tab lain.
 * - Event 'focus' — jaring pengaman: baca ulang role saat jendela kembali
 *   aktif (mis. role diubah tanpa event, mis. dari DevTools).
 */
import { useCallback, useEffect, useState } from 'react';
import { Nav } from '@/components/Nav';
import { getCurrentUser } from '@/lib/auth';
import { cleanupBrokenDemoFlags } from '@/lib/seed';
import type { Role } from '@/lib/types';

const USER_KEY = 'nota-tj:user';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<Role>('STAFF');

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

  return (
    <div className="app-shell">
      <Nav role={role} onLogoTripleTap={() => {
        // TODO (agen builder auth): buka PIN pad Mode Bos di sini.
        window.dispatchEvent(new CustomEvent('nota-tj:bos-pin-request'));
      }} />
      <main className="main-col">
        {children}
      </main>
    </div>
  );
}
