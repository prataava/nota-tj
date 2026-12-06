import { defineConfig, devices } from '@playwright/test';

// Browser SUDAH terinstal di mesin (~/.cache/ms-playwright/chromium-1255).
// Jangan install ulang: jalankan dengan PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1
// saat pertama kali, atau pastikan browser sudah ada.
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  retries: 0,
  use: {
    baseURL: 'http://localhost:3300',
    trace: 'on-first-retry',
  },
  projects: [
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
  ],
  webServer: {
    command: 'npm run dev',
    url: 'http://localhost:3300',
    reuseExistingServer: true,
    timeout: 120_000,
  },
});
