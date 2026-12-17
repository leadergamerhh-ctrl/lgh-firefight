import { defineConfig, devices } from "@playwright/test";

// The browser edition (npm run build:web) on the real fixture recordings: picked through the file chooser, read and
// analysed by the page itself (WebCodecs, workers, IndexedDB). Slower than the mock suite: it really decodes video.
export default defineConfig({
  testDir: "tests/web",
  timeout: 300_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], screenshot: "only-on-failure", baseURL: "http://localhost:4174", trace: "off", viewport: { width: 1440, height: 900 }, acceptDownloads: true },
  webServer: { command: "npx vite preview --outDir dist-web --port 4174 --strictPort --bypass-lock", url: "http://localhost:4174", reuseExistingServer: true, timeout: 30_000 },
});
