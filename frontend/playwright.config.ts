import { defineConfig } from '@playwright/test';

const baseURL = 'http://127.0.0.1:5184';
export default defineConfig({
  testDir: './tests',
  use: {
    baseURL, channel: process.env.UME_TEST_BROWSER, viewport: { width: 1440, height: 900 },
    // Exercise real browser history restoration of the one-time reveal.
    launchOptions: { ignoreDefaultArgs: ['--disable-back-forward-cache'] },
  },
  webServer: {
    command: 'npm run build && npm run preview -- --host 127.0.0.1 --port 5184 --strictPort --bypass-lock',
    url: baseURL, reuseExistingServer: false, env: { VITE_API_MODE: 'mock' },
  },
});
