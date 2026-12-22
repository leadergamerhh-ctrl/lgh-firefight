import { defineConfig, devices } from "@playwright/test";

// UI tests run the real interface against the in-browser mock backend (npm run build:mock). Media in the mock comes
// from the real Rust pipeline (scripts/make-mock-media.sh).
// FF_PORT / FF_DIST: a second build beside a run that is still going (scripts/e2e.sh runs the suite in parallel parts).
const PORT = process.env.FF_PORT ?? "4173";
const DIST = process.env.FF_DIST ?? "dist-mock";
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  reporter: [["list"]],
  use: { ...devices["Desktop Chrome"], baseURL: `http://localhost:${PORT}`, trace: "off", viewport: { width: 1440, height: 900 } },
  webServer: { command: `npx vite preview --outDir ${DIST} --port ${PORT} --strictPort --bypass-lock`, url: `http://localhost:${PORT}`, reuseExistingServer: true, timeout: 30_000 },
});
