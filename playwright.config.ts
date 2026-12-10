import { defineConfig, devices } from '@playwright/test';

/**
 * End-to-end tests run against the Firebase Emulator Suite (Auth, Firestore, Storage,
 * Functions with the emulator-only mock gateway) and production builds of both apps.
 *   pnpm test:e2e
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: [['list']],
  use: { trace: 'off', screenshot: 'only-on-failure' },
  projects: [
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        // Optional: reuse a system Chromium when the pinned Playwright browser is not installed.
        launchOptions: process.env.PW_CHROMIUM_PATH
          ? { executablePath: process.env.PW_CHROMIUM_PATH }
          : {},
      },
    },
  ],
  webServer: [
    {
      command: 'pnpm --filter @ro/customer exec vite preview --port 4173 --strictPort',
      url: 'http://localhost:4173',
      reuseExistingServer: true,
    },
    {
      command: 'pnpm --filter @ro/admin exec vite preview --port 4174 --strictPort',
      url: 'http://localhost:4174/admin/login',
      reuseExistingServer: true,
    },
  ],
});
