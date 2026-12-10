import { defineConfig, devices } from "@playwright/test";
import base from "./playwright.config";

// Eclipse Slash look check: screenshots of the key screens at 1920×1080 into build-cache/shots (not a test gate).
// Run: npm run build:mock && npx playwright test -c playwright.shots.config.ts
export default defineConfig({
  ...base,
  testDir: "tests/shots",
  use: { ...devices["Desktop Chrome"], baseURL: "http://localhost:4173", trace: "off", viewport: { width: 1920, height: 1080 } },
});
