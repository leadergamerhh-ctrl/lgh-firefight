import { mockBackend } from "./mock";
import { tauriBackend } from "./tauri";
import type { Backend } from "./types";

export const backend: Backend = import.meta.env.VITE_MOCK === "1" ? mockBackend() : tauriBackend();
export * from "./types";
