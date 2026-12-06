import { defineConfig } from '@playwright/test';

// Config sekali-pakai untuk audit production build (tests/e2e/audit-viewport.spec.ts).
// TIDAK menjalankan webServer — server prod harus sudah jalan di PROD_URL
// (`npm run build` lalu `npm start`, port 3301), karena `next dev` akan
// menimpa artefak .next build produksi.
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  retries: 0,
  use: { trace: 'on-first-retry' },
  projects: [{ name: 'audit', use: {} }],
});
