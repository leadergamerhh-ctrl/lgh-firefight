import { browserBackend } from "./browser";
import { mockBackend } from "./mock";
import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

/** Desktop app: Rust. UI tests: the mock. Web edition (`npm run build:web`): recordings read in the browser. */
export const backend: Backend = import.meta.env.VITE_WEB === "1" ? browserBackend() : import.meta.env.VITE_MOCK === "1" ? mockBackend() : tauriBackend();
export * from "./types";

