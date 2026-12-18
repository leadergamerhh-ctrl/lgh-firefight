import { defineConfig, devices } from "@playwright/test";

// UI tests run the real interface against the in-browser mock backend (npm run build:mock). Media in the mock comes
// from the real Rust pipeline (scripts/make-mock-media.sh).
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:4173", trace: "off", viewport: { width: 1440, height: 900 } },
  webServer: { command: "npx vite preview --outDir dist-mock --port 4173 --strictPort --bypass-lock", url: "http://localhost:4173", reuseExistingServer: true, timeout: 30_000 },
});
