import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Hanya unit test murni (node env). E2E Playwright di tests/e2e/ —
    // dijalankan via `npm run test:e2e`, BUKAN vitest.
    include: ['lib/**/*.test.ts'],
    exclude: ['tests/e2e/**', 'node_modules/**'],
    environment: 'node',
  },
});
