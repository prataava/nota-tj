import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // PWA siap di-Capacitor-kan: hindari API browser yang mustahil di WebView.
  // Tidak ada rewrites/proxy server-side; semua data lokal (IndexedDB via Dexie).
  reactStrictMode: true,
};

export default nextConfig;
