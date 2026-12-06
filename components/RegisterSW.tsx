'use client';
/** components/RegisterSW.tsx — (cadangan) registrasi SW; AppShell sudah melakukannya. */
import { useEffect } from 'react';

export function RegisterSW() {
  useEffect(() => {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('/sw.js').catch(() => undefined);
    }
  }, []);
  return null;
}
