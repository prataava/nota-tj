'use client';
/**
 * components/AppShell.tsx — shell aplikasi: Nav + registrasi service worker
 * + pemicu seed demo.
 * Agen builder auth menyambungkan onLogoTripleTap ke PIN pad Mode Bos.
 *
 * SEED DEMO DI SINI (FIX2-D): seedDemo() dipicu saat AppShell mount — bukan
 * cuma saat dashboard (/) dikunjungi — supaya deep link (mis.
 * /nota/demo-tasik) langsung menampilkan data demo di browser fresh.
 * Anak (children) baru di-render SETELAH seed selesai: halaman detail nota
 * membaca IndexedDB sekali saat mount, dan efek anak jalan SEBELUM efek
 * parent di React — tanpa gate ini, deep link membaca DB sebelum seed
 * menulis dan menampilkan "Nota tidak ditemukan". seedDemo() idempotent
 * (guard settings demoSeeded) dan cepat bila sudah pernah seed (satu get);
 * bila IndexedDB gagal, gate tetap dibuka supaya halaman menampilkan
 * error-nya sendiri. Panggilan seedDemo() di app/page.tsx tetap ada
 * (redundan, tidak berbahaya).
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
import { seedDemo } from '@/lib/seed';
import type { Role } from '@/lib/types';

const USER_KEY = 'nota-tj:user';

export function AppShell({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<Role>('STAFF');
  /** Gate deep-link: children baru mount setelah seed demo selesai. */
  const [seedReady, setSeedReady] = useState(false);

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

  // Seed demo sekali saat shell mount (idempotent). Gate dibuka di finally
  // supaya halaman tetap tampil bila IndexedDB tidak tersedia.
  useEffect(() => {
    let alive = true;
    seedDemo()
      .catch(() => undefined)
      .finally(() => {
        if (alive) setSeedReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  return (
    <div className="app-shell">
      <Nav role={role} onLogoTripleTap={() => {
        // TODO (agen builder auth): buka PIN pad Mode Bos di sini.
        window.dispatchEvent(new CustomEvent('nota-tj:bos-pin-request'));
      }} />
      <main className="main-col">
        {seedReady ? children : <p className="muted">Memuat…</p>}
      </main>
    </div>
  );
}
