/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed dev port. `--mode mock` builds the UI against the in-browser mock backend
// (src/backend/mock.ts) for the Playwright UI tests: same UI, media served from a local test folder.
// `--mode web` is the browser edition (src/backend/browser.ts): Hayden's own recordings, read in the browser.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  base: mode === "web" ? "./" : "/",
  // Mock builds serve recordings processed by the real pipeline (scripts/make-mock-media.sh); the app build ships no public files.
  publicDir: mode === "mock" ? "fixtures/mock-public" : false,
  clearScreen: false,
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/fixtures/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  define: { "import.meta.env.VITE_MOCK": JSON.stringify(mode === "mock" ? "1" : ""), "import.meta.env.VITE_WEB": JSON.stringify(mode === "web" ? "1" : "") },
  build: { target: "chrome120", sourcemap: false },
  worker: { format: "es" },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./src/test/setup.ts"],
    include: process.env.FF_TRUTH ? ["src/**/*.truth.test.ts"] : ["src/**/*.test.{ts,tsx}"],
    exclude: process.env.FF_TRUTH ? [] : ["src/**/*.truth.test.ts", "node_modules/**"],
    testTimeout: 30000,
  },
}));
