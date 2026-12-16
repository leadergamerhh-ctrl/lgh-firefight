/**
 * Cinematic Open's part of the backend: music. The desktop app analyses a song Hayden chose (Rust, read-only; the
 * analysis is cached by file hash) and lists his music folder; the browser edition has none (`cinematic: null`);
 * the mock backend serves songs analysed by the REAL analyser when the mock media was built.
 */
import type { MusicAnalysis } from "./music";
import type { Word } from "../callout/types";

export const CANT_READ = "Can't read this file. Use a WAV/MP3/FLAC/M4A you own.";

/** A chosen song and its analysis. `key` is its cache key (a hash of the file). */
export interface MusicFile {
  key: string;
  path: string;
  name: string;
  durationMs: number;
  analysis: MusicAnalysis;
}

/** One audio file in Hayden's music folder. Length and BPM are known once the song has been used. */
export interface FolderSong {
  path: string;
  name: string;
  size: number;
  durationMs: number | null;
  bpm: number | null;
  /** Up to 24 loudness points (0–1) for the energy thumbnail; empty until analysed. */
  energy: number[];
}

export interface CinematicBackend {
  /** Asks Hayden for one song (null: cancelled). */
  pickMusic(): Promise<string | null>;
  /** Reads and analyses a song (cached after the first time). Rejects with a plain-English message. */
  music(path: string): Promise<MusicFile>;
  /** The audio files directly in a folder. Nothing in it is opened for writing. */
  musicFolder(path: string): Promise<FolderSong[]>;
  /** Where the page plays the song from (the original, read-only). */
  musicUrl(m: Pick<MusicFile, "key" | "path">): string;
  /** §B5: asks Hayden for a voiceover file he recorded (null: cancelled). */
  pickVoiceover(): Promise<string | null>;
  /** §B5: reads the voiceover in place and starts Callout's speech-to-text on it (job null: the words are ready). */
  voiceover(path: string): Promise<{ file: VoiceoverFile; job: string | null }>;
  /** §B5: the voiceover's words, once its speech job is done (null: not yet / none). */
  voiceoverWords(key: string): Promise<Word[] | null>;
}

export interface VoiceoverFile {
  key: string;
  path: string;
  name: string;
  durationMs: number;
}

// ------------------------------------------------------------------ mock

/** The speech fixture in the mock media (scripts/make-mock-media.sh). Its key is a fingerprint that includes the
 *  file's modified time, so it is read from the fixture's index instead of being written down here. */
let mockVo: Promise<string | null> | null = null;
const mockVoKey = () =>
  (mockVo ??= fetch("mock-media/callout-index.json")
    .then(async (r) => (r.ok ? ((await r.json()) as { key: string }[])[0]?.key ?? null : null))
    .catch(() => null));

interface MockSong extends MusicFile {
  file: string;
}

/** Songs made and analysed by scripts/make-mock-media.sh (mock-media/music/index.json). */
export function mockCinematicBackend(): CinematicBackend {
  let songs: Promise<MockSong[]> | null = null;
  const all = () =>
    (songs ??= fetch("mock-media/music/index.json")
      .then((r) => (r.ok ? (r.json() as Promise<MockSong[]>) : []))
      .catch(() => []));
  const base = (p: string) => p.split(/[\\/]/).pop() ?? p;
  const used = new Set<string>();
  return {
    async pickMusic() {
      const w = window as unknown as { __ff?: { musicPick?: string | null } };
      if (w.__ff?.musicPick !== undefined) return w.__ff.musicPick;
      return (await all())[0]?.path ?? null;
    },
    async music(path) {
      const s = (await all()).find((x) => base(x.path) === base(path));
      if (!s) throw new Error(CANT_READ);
      used.add(s.key);
      return { key: s.key, name: s.name, durationMs: s.durationMs, analysis: s.analysis, path };
    },
    async musicFolder(path) {
      const list = (await all()).filter((s) => s.path.slice(0, s.path.length - base(s.path).length - 1) === path);
      return list.map((s) => {
        const known = used.has(s.key);
        const e = s.analysis.energyPerBeat;
        return {
          path: s.path,
          name: base(s.path),
          size: Math.round(s.durationMs * 44.1),
          durationMs: known ? s.durationMs : null,
          bpm: known ? s.analysis.bpm : null,
          energy: known ? Array.from({ length: 24 }, (_, i) => Math.max(...e.slice(Math.floor((i * e.length) / 24), Math.max(Math.floor(((i + 1) * e.length) / 24), Math.floor((i * e.length) / 24) + 1)))) : [],
        };
      });
    },
    musicUrl: (m) => `mock-media/music/${encodeURIComponent(base(m.path))}`,
    // A voiceover in the mock: the speech fixture's mic track (its words are the REAL transcription of it).
    async pickVoiceover() {
      const w = window as unknown as { __ff?: { voPick?: string | null } };
      return w.__ff?.voPick !== undefined ? w.__ff.voPick : "C:\\Users\\Hayden\\Music\\Voiceover\\intro take 3.wav";
    },
    async voiceover(path) {
      if (!/\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(path)) throw new Error("Can't read this file. Use a WAV/MP3/FLAC/M4A you recorded.");
      const key = await mockVoKey();
      if (!key) throw new Error("The test voiceover isn't there. Run scripts/make-mock-media.sh.");
      return { file: { key, path, name: base(path), durationMs: 120_000 }, job: null };
    },
    async voiceoverWords(key) {
      const vo = await mockVoKey();
      if (!vo || key !== vo) return null;
      const r = await fetch(`mock-media/${vo}/transcript.json`).catch(() => null);
      if (!r?.ok) return null;
      const t = (await r.json()) as import("../callout/types").Transcript;
      return t.tracks.filter((x) => x.role === "mic").flatMap((x) => x.words.map((w) => ({ ...w, trackIndex: 0 })));
    },
  };
}
