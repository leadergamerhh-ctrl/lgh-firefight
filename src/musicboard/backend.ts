/**
 * Music Board's part of the backend. The desktop app reads Hayden's music folders (Rust, read-only); the browser
 * edition has none (`music: null`); the mock backend (tests, demo) has a small library of synthesised songs whose
 * beats, drops and cut-outs are known exactly (`songs.fixture.ts`).
 */
import type { MusicAnalysis } from "../cinematic/music";
import type { MusicWavSpec } from "./exportPlan";
import type { ElimSounds, FoundElims, Licence, MusicFolder, MusicLibrary, SongEdit } from "./types";
import { analysisOf, factsOf, mockHash, mockKey, pcmOf, SONG_SPECS } from "./songs.fixture";

export type MusicDataFile = "music-taste";

export interface MusicBackend {
  library(): Promise<MusicLibrary>;
  addFolder(path: string, recursive: boolean, licence: Licence): Promise<MusicLibrary>;
  updateFolder(id: string, patch: { recursive?: boolean; licence?: Licence }): Promise<MusicLibrary>;
  /** Takes the folder off the list; its files are not touched. */
  removeFolder(id: string): Promise<MusicLibrary>;
  rescan(id?: string): Promise<void>;
  cancelScan(): Promise<void>;
  /** Hayden's edits for these songs (by content hash). A null field removes that edit. */
  edit(hashes: string[], patch: { [K in keyof SongEdit]?: SongEdit[K] | null }): Promise<MusicLibrary>;
  onLibrary(cb: (l: MusicLibrary) => void): () => void;
  /** Beat grids and hits (no waveform), by content hash. Songs not measured yet are left out. */
  grids(hashes: string[]): Promise<Record<string, MusicAnalysis>>;
  /** One song's whole analysis, waveform included. */
  analysis(hash: string): Promise<MusicAnalysis>;
  /** Samples [from, to) of a song at 48 kHz: stereo, 16-bit. `id` is its content hash or its cache key. */
  section(id: string, from: number, to: number): Promise<ArrayBuffer>;
  /** Music Board's own memory (what it learned, the taught elim sounds): app data only. */
  dataGet(name: MusicDataFile): Promise<unknown>;
  dataSet(name: MusicDataFile, v: unknown): Promise<void>;
  /** The elim sounds he taught (app data, per game). */
  elimSounds(): Promise<ElimSounds>;
  /** Learns the sound at this time on this recording's game track. */
  teachElim(key: string, track: number, ms: number, name: string): Promise<ElimSounds>;
  /** Removes a taught sound; "not-elims" forgets the ones he turned down. */
  forgetElim(id: string): Promise<ElimSounds>;
  /** He said this match is not an elim: sounds like it count for less. */
  notElim(key: string, track: number, ms: number): Promise<ElimSounds>;
  /** A taught sound as a WAV. */
  elimWav(id: string): Promise<ArrayBuffer>;
  /** What the finder heard last time (null: not looked yet, or the sounds changed). */
  foundElims(key: string, track: number): Promise<FoundElims | null>;
  /** Looks for the taught sounds in the background (an "elims" job). */
  findElims(key: string, track: number, label: string): Promise<void>;
  /** Renders the Music track to one WAV in the export folder (a "wav" job; its result is a WavReport). */
  exportWav(j: MusicWavJob): Promise<string>;
}
export interface MusicWavJob {
  outDir: string;
  fileName: string;
  music: MusicWavSpec;
}

// ------------------------------------------------------------------ mock

/** Where the mock's taught sound is "heard" in every recording (ms): the tests know the answer. */
export const MOCK_FOUND = [
  { ms: 6200, score: 0.93 },
  { ms: 12750, score: 0.86 },
  { ms: 19400, score: 0.74 },
  { ms: 26050, score: 0.6 },
  { ms: 90500, score: 0.91 },
];

/** One of the mock library's songs, wherever its folder is ("unplugged" plays a drive that isn't there). */
export const isMockSong = (path: string) => !/unplugged/i.test(path) && SONG_SPECS.some((s) => path.endsWith(`\\${s.name}.wav`));

export function mockMusicBackend(startJob: (key: string, label: string) => void = () => {}, exportWav: (j: MusicWavJob) => string = () => ""): MusicBackend {
  const taught: ElimSounds = { game: "Fortnite", sounds: [], notElims: 0, version: "v0" };
  let rev = 0;
  const book = (): ElimSounds => ({ ...taught, sounds: taught.sounds.slice(), version: `v${rev}` });
  const looked = new Map<string, string>();
  const listeners = new Set<(l: MusicLibrary) => void>();
  const data = new Map<string, unknown>();
  const st: MusicLibrary = { folders: [], songs: [], edits: {}, scan: null };
  const snap = (): MusicLibrary => ({ folders: st.folders.map((f) => ({ ...f })), songs: st.songs.slice(), edits: { ...st.edits }, scan: st.scan });
  const emit = () => {
    const s = snap();
    for (const l of listeners) l(s);
    return s;
  };
  const fill = (f: MusicFolder) => {
    // A path with "unplugged" in it plays the part of a drive that isn't there.
    f.offline = /unplugged/i.test(f.path);
    const mine = SONG_SPECS.map((s, i) => ({ ...factsOf(s, i, f.id, f.path), offline: f.offline }));
    st.songs = [...st.songs.filter((s) => s.folderId !== f.id), ...mine];
    f.count = mine.length;
    f.scannedAt = Date.now();
    f.unreadable = [{ path: `${f.path}\\broken.mp3`, reason: "not a sound file Eclipse Slash can read" }];
  };
  const specOf = (id: string) => {
    const i = SONG_SPECS.findIndex((_, k) => mockHash(k) === id || mockKey(k) === id);
    if (i < 0) throw new Error("This song isn't in your music library any more.");
    return SONG_SPECS[i]!;
  };
  return {
    library: async () => snap(),
    async addFolder(path, recursive, licence) {
      if (st.folders.some((f) => f.path === path)) throw new Error(`${path} is already in your music library.`);
      const f: MusicFolder = { id: `m${st.folders.length + 1}`, path, recursive, licence, scannedAt: null, count: 0, offline: false, unreadable: [] };
      st.folders.push(f);
      fill(f);
      return emit();
    },
    async updateFolder(id, patch) {
      const f = st.folders.find((x) => x.id === id);
      if (f) Object.assign(f, patch);
      return emit();
    },
    async removeFolder(id) {
      st.folders = st.folders.filter((f) => f.id !== id);
      st.songs = st.songs.filter((s) => s.folderId !== id);
      return emit();
    },
    async rescan() {
      for (const f of st.folders) fill(f);
      emit();
    },
    async cancelScan() {
      st.scan = null;
      emit();
    },
    async edit(hashes, patch) {
      for (const h of hashes) {
        const e: Record<string, unknown> = { ...(st.edits[h] ?? {}) };
        for (const [k, v] of Object.entries(patch)) {
          if (v === null || v === undefined) delete e[k];
          else e[k] = v;
        }
        if (Object.keys(e).length) st.edits[h] = e as SongEdit;
        else delete st.edits[h];
      }
      return emit();
    },
    onLibrary(cb) {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    grids: async (hashes) => Object.fromEntries(hashes.flatMap((h) => (st.songs.some((s) => s.hash === h) ? [[h, { ...analysisOf(specOf(h)), peaks: [] }]] : []))),
    analysis: async (h) => analysisOf(specOf(h)),
    section: async (id, from, to) => pcmOf(specOf(id), from, to).buffer as ArrayBuffer,
    dataGet: async (n) => data.get(n) ?? null,
    async dataSet(n, v) {
      data.set(n, JSON.parse(JSON.stringify(v)));
    },
    elimSounds: async () => book(),
    async teachElim(key, _track, ms, name) {
      rev++;
      taught.sounds.push({ id: `es${rev}`, name, mediaKey: key, srcMs: ms, at: Date.now() });
      return book();
    },
    async forgetElim(id) {
      rev++;
      if (id === "not-elims") taught.notElims = 0;
      else taught.sounds = taught.sounds.filter((s) => s.id !== id);
      return book();
    },
    async notElim() {
      taught.notElims++;
      return book();
    },
    elimWav: async () => new ArrayBuffer(44),
    foundElims: async (key) => (taught.sounds.length && looked.get(key) === `v${rev}` ? { version: `v${rev}`, found: MOCK_FOUND } : null),
    async exportWav(j) {
      return exportWav(j);
    },
    async findElims(key, _track, label) {
      if (!taught.sounds.length) throw new Error("Teach it the elim sound first: mark one elim, then right-click it.");
      looked.set(key, `v${rev}`);
      startJob(key, label);
    },
  };
}
