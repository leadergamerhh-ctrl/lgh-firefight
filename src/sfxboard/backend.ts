/**
 * SFX Board's part of the backend. The desktop app reads Hayden's sound folders (Rust, read-only); the browser
 * edition has none (`sfx: null` → "SFX Board needs the desktop app"); the mock backend (tests, demo) has a small
 * in-memory library of synthesised tones so the whole flow can be exercised without any real sound files.
 */
import type { LibraryFolder, LibraryState, SoundEdit, SoundFacts } from "./types";

export interface SfxBackend {
  library(): Promise<LibraryState>;
  addFolder(path: string, recursive: boolean, licence: string): Promise<LibraryState>;
  updateFolder(id: string, patch: { recursive?: boolean; licence?: string }): Promise<LibraryState>;
  /** Takes the folder off the list; its files are not touched. */
  removeFolder(id: string): Promise<LibraryState>;
  rescan(id?: string): Promise<void>;
  cancelScan(): Promise<void>;
  /** Hayden's edits for these sounds (by content hash). A null field removes that edit (back to the auto-tag). */
  edit(hashes: string[], patch: { [K in keyof SoundEdit]?: SoundEdit[K] | null }): Promise<LibraryState>;
  onLibrary(cb: (l: LibraryState) => void): () => void;
  /** Where the page can play a library sound from (served read-only by the app). */
  soundUrl(id: string): string;
  tasteGet(): Promise<unknown>;
  tasteSet(t: unknown): Promise<void>;
}

// ------------------------------------------------------------------ mock

/** A short mono 16-bit WAV of a simple synthesised shape (tests and demo only). */
export function synthWav(kind: "boing" | "drop" | "hit" | "scratch" | "pad" | "tick", ms: number, rate = 22050): Uint8Array {
  const n = Math.round((ms / 1000) * rate);
  const pcm = new Int16Array(n);
  let seed = 7;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff) * 2 - 1;
  for (let i = 0; i < n; i++) {
    const t = i / rate;
    const k = i / n;
    let v: number;
    if (kind === "boing") v = Math.sin(2 * Math.PI * (220 + 180 * Math.sin(t * 30)) * t) * (1 - k);
    else if (kind === "drop") v = Math.sin(2 * Math.PI * (500 - 380 * k) * t) * (1 - k * 0.6);
    else if (kind === "hit") v = (Math.sin(2 * Math.PI * 60 * t) * 0.8 + rnd() * 0.3) * Math.exp(-k * 8);
    else if (kind === "scratch") v = rnd() * Math.abs(Math.sin(t * 40)) * (1 - k);
    else if (kind === "pad") v = (Math.sin(2 * Math.PI * 110 * t) + Math.sin(2 * Math.PI * 165 * t)) * 0.3 * Math.min(1, k * 4, (1 - k) * 4);
    else v = (i % Math.round(rate / 8) < 200 ? 1 : 0) * Math.sin(2 * Math.PI * 1500 * t);
    pcm[i] = Math.max(-1, Math.min(1, v * 0.7)) * 32767;
  }
  const buf = new ArrayBuffer(44 + n * 2);
  const d = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, j) => d.setUint8(o + j, c.charCodeAt(0)));
  str(0, "RIFF");
  d.setUint32(4, 36 + n * 2, true);
  str(8, "WAVEfmt ");
  d.setUint32(16, 16, true);
  d.setUint16(20, 1, true);
  d.setUint16(22, 1, true);
  d.setUint32(24, rate, true);
  d.setUint32(28, rate * 2, true);
  d.setUint16(32, 2, true);
  d.setUint16(34, 16, true);
  str(36, "data");
  d.setUint32(40, n * 2, true);
  new Int16Array(buf, 44).set(pcm);
  return new Uint8Array(buf);
}

/** The mock library: names chosen to cover every category the auto-tagger knows. */
export const MOCK_SOUNDS: [string, string, "boing" | "drop" | "hit" | "scratch" | "pad" | "tick", number][] = [
  ["Comedy", "Boing Cartoon 01", "boing", 700],
  ["Comedy", "Boing Cartoon 02", "boing", 650],
  ["Comedy", "Bonk", "hit", 400],
  ["Fails", "Sad Trombone", "drop", 1800],
  ["Fails", "Womp Womp", "drop", 1200],
  ["Fails", "Record Scratch", "scratch", 600],
  ["Reactions", "Crowd Gasp", "scratch", 1100],
  ["Reactions", "Huh Question", "boing", 500],
  ["Impacts", "Deep Boom Hit", "hit", 900],
  ["Impacts", "Punch Thud", "hit", 350],
  ["Stops", "Freeze Frame Stop", "tick", 800],
  ["Transitions", "Whoosh Swipe", "scratch", 700],
  ["Cinematic", "Dark Ambience Drone", "pad", 12_000],
  ["Cinematic", "Tension Riser", "pad", 4000],
];

export function mockSfxBackend(): SfxBackend {
  const urls = new Map<string, string>();
  const listeners = new Set<(l: LibraryState) => void>();
  let taste: unknown = null;
  const state: LibraryState = { folders: [], sounds: [], edits: {}, scan: null };
  const snapshot = (): LibraryState => ({ folders: state.folders.map((f) => ({ ...f })), sounds: state.sounds.slice(), edits: { ...state.edits }, scan: state.scan });
  const emit = () => {
    const s = snapshot();
    for (const l of listeners) l(s);
  };
  function fill(folder: LibraryFolder) {
    const mine: SoundFacts[] = MOCK_SOUNDS.map(([dir, name, kind, ms], i) => {
      const hash = `mock${String(i).padStart(4, "0")}${"0".repeat(56)}`;
      const peaks = Array.from({ length: 200 }, (_, j) => Math.round(Math.abs(Math.sin(j / 7 + i)) * (kind === "pad" ? 0.5 : 1 - j / 220) * 100) / 100);
      return { id: hash.slice(0, 16), hash, path: `${folder.path}/${dir}/${name}.wav`, folderId: folder.id, name, subdirs: [dir], durMs: ms, lufs: kind === "pad" ? -26 : -14 - (i % 5), truePeakDb: -2 - (i % 3), attackMs: kind === "pad" ? ms / 3 : 15, headMs: 0, peaks, offline: false };
    });
    state.sounds = [...state.sounds.filter((s) => s.folderId !== folder.id), ...mine];
    folder.count = mine.length;
    folder.scannedAt = Date.now();
  }
  return {
    library: async () => snapshot(),
    async addFolder(path, recursive, licence) {
      if (state.folders.some((f) => f.path === path)) throw new Error("That folder is already in your library.");
      const f: LibraryFolder = { id: `f${state.folders.length + 1}`, path, recursive, licence, scannedAt: null, count: 0, offline: false, unreadable: [] };
      state.folders.push(f);
      fill(f);
      emit();
      return snapshot();
    },
    async updateFolder(id, patch) {
      const f = state.folders.find((x) => x.id === id);
      if (f) Object.assign(f, patch);
      emit();
      return snapshot();
    },
    async removeFolder(id) {
      state.folders = state.folders.filter((f) => f.id !== id);
      state.sounds = state.sounds.filter((s) => s.folderId !== id);
      emit();
      return snapshot();
    },
    async rescan() {
      for (const f of state.folders) fill(f);
      emit();
    },
    async cancelScan() {},
    async edit(hashes, patch) {
      for (const h of hashes) {
        const e: Record<string, unknown> = { ...(state.edits[h] ?? {}) };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined) delete e[k];
          else e[k] = v;
        }
        if (Object.keys(e).length) state.edits[h] = e as SoundEdit;
        else delete state.edits[h];
      }
      emit();
      return snapshot();
    },
    onLibrary(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    soundUrl(id) {
      let u = urls.get(id);
      if (!u) {
        const i = state.sounds.findIndex((s) => s.id === id);
        const spec = MOCK_SOUNDS[Number(state.sounds[i]?.hash.slice(4, 8) ?? 0)] ?? MOCK_SOUNDS[0]!;
        const wav = synthWav(spec[2], Math.min(spec[3], 4000));
        u = typeof URL.createObjectURL === "function" ? URL.createObjectURL(new Blob([wav as BlobPart], { type: "audio/wav" })) : `data:audio/wav;base64,`;
        urls.set(id, u);
      }
      return u;
    },
    tasteGet: async () => taste,
    async tasteSet(t) {
      taste = JSON.parse(JSON.stringify(t));
    },
  };
}
