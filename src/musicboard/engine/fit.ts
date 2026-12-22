/**
 * How well a song fits a range, 0–100, and the ranked pool the cards are dealt from. Pure and deterministic; runs in
 * a worker for a big library. What must never happen is a hard filter here, not a low score.
 */
import { foldBpm } from "../../cinematic/music";
import { STRICTNESS, type MusicPrefs } from "../prefs";
import { MOOD_NAME, type Song, type SongMood, type SyncStyle, type Vibe } from "../types";
import type { RangeContext } from "./context";
import type { HitMap } from "./hits";
import { solve, type SyncElim, type SyncInput, type SyncResult } from "./sync";
import { tasteScore, type MusicTaste } from "./taste";
import { barred, moodsFor } from "./vibe";

/** Under this there's nothing worth lining up. */
export const MIN_RANGE_MS = 3000;

export type FitSong = Pick<Song, "hash" | "name" | "moods" | "bpm" | "confidence" | "energy" | "artist" | "folderId" | "subdirs" | "vocals" | "favourite" | "never" | "offline" | "measured" | "unsure" | "fix">;

/** A song already kept somewhere in this video. */
export interface KeptUse {
  hash: string;
  artist: string | null;
  folder: string;
  /** Sequence ms of its middle. */
  atMs: number;
}

export interface FitInput {
  ctx: RangeContext;
  vibe: Vibe;
  prefs: MusicPrefs;
  taste: MusicTaste;
  uses: readonly KeptUse[];
  /** Sequence ms of the range's middle. */
  midMs: number;
  sync: Omit<SyncInput, "map" | "style" | "noDrop" | "splicesPer8" | "ending" | "loop">;
}

export interface FitParts {
  mood: number;
  tempo: number;
  energy: number;
  sync: number;
  taste: number;
  favourite: number;
  used: number;
  vocals: number;
}
export interface FitCard {
  hash: string;
  /** 0–100. */
  score: number;
  parts: FitParts;
  /** The mood it was chosen for. */
  mood: SongMood;
  note: string | null;
}

const clamp = (x: number, a: number, b: number) => Math.max(a, Math.min(b, x));
/** The folder the song sits in, for "not three from one folder". */
export const folderOf = (s: Pick<Song, "folderId" | "subdirs">) => `${s.folderId}/${s.subdirs.join("/")}`;

const TEMPO: Record<Vibe, [number, number]> = { fight: [120, 175], clutch: [100, 175], tense: [70, 110], funny: [95, 150], fail: [60, 130], victory: [100, 160], chill: [60, 100], emotional: [55, 95], cinematic: [55, 125] };
const ENERGY: Record<Vibe, number> = { fight: 0.75, clutch: 0.7, tense: 0.35, funny: 0.5, fail: 0.4, victory: 0.7, chill: 0.3, emotional: 0.22, cinematic: 0.35 };

export function tempoScore(bpm: number, vibe: Vibe, sure: boolean): number {
  if (!sure || bpm <= 0) return 6;
  const [a, b] = TEMPO[vibe];
  // 75 BPM counted double is 150: the closer reading is the one he hears.
  const best = [foldBpm(bpm), bpm, bpm * 2, bpm / 2].map((x) => (x < a ? a - x : x > b ? x - b : 0)).reduce((m, x) => Math.min(m, x), Infinity);
  return Math.round(15 * clamp(1 - best / 40, 0, 1));
}

/** What the song should feel like for this vibe, louder for a more intense fight. */
export function energyScore(energy: number, vibe: Vibe, intensity: number): number {
  const want = vibe === "fight" || vibe === "clutch" ? clamp(0.5 + intensity * 0.08, 0.5, 0.95) : ENERGY[vibe];
  return Math.round(15 * clamp(1 - Math.abs(energy - want) / 0.5, 0, 1));
}

/** The style this song can really play here (a protected clip and an untrusted beat are always Soft). */
export function styleFor(want: SyncStyle, ctx: Pick<RangeContext, "guarded">, map: Pick<HitMap, "drop" | "unsure">): SyncStyle {
  if (ctx.guarded || map.unsure) return "soft";
  return want === "drop" && map.drop === null ? "natural" : want;
}

export function syncInput(i: FitInput, map: HitMap, style: SyncStyle): SyncInput {
  return { ...i.sync, map, style: styleFor(style, i.ctx, map), splicesPer8: i.prefs.splicesPer8, ending: i.prefs.ending, loop: i.prefs.loop, noDrop: i.ctx.guarded };
}
export const syncsFor = (i: FitInput, map: HitMap, style: SyncStyle): SyncResult[] => solve(syncInput(i, map, style));

/** Everything except the sync part; null: this song may not be dealt here at all. */
export function baseFit(s: FitSong, i: FitInput, moods: readonly SongMood[], no: readonly SongMood[]): Omit<FitCard, "score"> | null {
  if (s.never || s.offline || !s.measured) return null;
  if (s.moods.some((m) => no.includes(m))) return null;
  const at = s.moods.map((m) => moods.indexOf(m)).filter((k) => k >= 0);
  if (!at.length) return null;
  const rank = Math.min(...at);
  const mood = moods[rank]!;
  const vibe = i.vibe;
  // His first mood for this vibe is worth 36, the next 31, then 26; a second fitting mood adds a little.
  const moodPts = Math.min(40, 36 - Math.min(2, rank) * 5 + (at.length > 1 ? 4 : 0));
  const t = i.prefs.learn ? tasteScore(i.taste, s.hash, s.moods, vibe) : { delta: 0, note: null };
  let used = 0;
  for (const u of i.uses) {
    if (u.hash === s.hash) used = Math.min(used, -40);
    else if (Math.abs(u.atMs - i.midMs) <= 180_000 && (u.folder === folderOf(s) || (u.artist !== null && u.artist === s.artist))) used = Math.min(used, -10);
  }
  return {
    hash: s.hash,
    mood,
    note: t.note,
    parts: { mood: moodPts, tempo: tempoScore(s.bpm, vibe, !s.unsure), energy: energyScore(s.energy, vibe, i.ctx.intensity), sync: 0, taste: t.delta, favourite: s.favourite ? 5 : 0, used, vocals: i.prefs.vocalsPenalty && s.vocals && i.ctx.talk >= 0.4 ? -10 : 0 },
  };
}

const total = (p: FitParts) => Math.round(clamp(p.mood + p.tempo + p.energy + p.sync + p.taste + p.favourite + p.used + p.vocals, 0, 100));

export interface RankOut {
  pool: FitCard[];
  /** Songs that suit the vibe but scored too low. */
  below: number;
  moods: SongMood[];
}

export function rankSongs(songs: readonly FitSong[], mapOf: (s: FitSong) => HitMap | null, i: FitInput): RankOut {
  const no = barred(i.vibe, i.ctx);
  const moods = moodsFor(i.vibe, i.prefs.palette, i.ctx);
  const cut = STRICTNESS[i.prefs.strictness];
  const pool: { c: FitCard; name: string; uses: number }[] = [];
  let below = 0;
  for (const s of songs) {
    const b = baseFit(s, i, moods, no);
    if (!b) continue;
    const m = mapOf(s);
    if (!m) continue;
    // Not even a perfect sync could carry it over the line: don't work one out.
    const most = total({ ...b.parts, sync: 20 });
    if (most < cut) {
      below++;
      continue;
    }
    const best = syncsFor(i, m, i.prefs.style)[0];
    if (!best) {
      below++;
      continue;
    }
    // A song that is over long before the clip is would leave a hole.
    const parts = { ...b.parts, sync: Math.round(20 * best.score) };
    const score = total(parts);
    if (score < cut) below++;
    else pool.push({ c: { ...b, parts, score }, name: s.name, uses: i.uses.filter((u) => u.hash === s.hash).length });
  }
  pool.sort((a, b) => b.c.score - a.c.score || a.uses - b.uses || (a.name < b.name ? -1 : a.name > b.name ? 1 : a.c.hash < b.c.hash ? -1 : 1));
  return { pool: pool.map((x) => x.c), below, moods };
}

/** 1–3 bars for the card. */
export const fitBars = (score: number) => (score >= 80 ? 3 : score >= 62 ? 2 : 1);
export const moodList = (ms: readonly SongMood[]) => ms.map((m) => MOOD_NAME[m]).join(" / ");
export const elimsForSync = (xs: readonly { elim: { id: string; hero?: boolean }; seqF: number }[]): SyncElim[] => xs.map((x) => ({ id: x.elim.id, f: x.seqF, ...(x.elim.hero ? { hero: true } : {}) }));
