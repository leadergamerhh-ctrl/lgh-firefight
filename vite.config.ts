/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Tauri expects a fixed dev port. `--mode mock` builds the UI against the in-browser mock backend
// (src/backend/mock.ts) for the Playwright UI tests: same UI, media served from a local test folder.
export default defineConfig(({ mode }) => ({
  plugins: [react()],
  // Mock builds serve recordings processed by the real pipeline (scripts/make-mock-media.sh); the app build ships no public files.
  publicDir: mode === "mock" ? "fixtures/mock-public" : false,
  clearScreen: false,
  server: { port: 1430, strictPort: true, watch: { ignored: ["**/src-tauri/**", "**/fixtures/**"] } },
  envPrefix: ["VITE_", "TAURI_ENV_"],
  define: { "import.meta.env.VITE_MOCK": JSON.stringify(mode === "mock" ? "1" : "") },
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
