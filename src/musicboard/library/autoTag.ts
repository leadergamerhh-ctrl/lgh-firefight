/**
 * First guess at a song's moods, from its file and folder names, then refined with what was measured. Always editable
 * in Settings → Music Board, and Hayden's edits always win (a rescan never touches them).
 *
 * The measured rules (only with a beat the analyser trusts, and never against what the name says):
 *   ≥ 140 BPM and energy ≥ 0.60                        → Hype
 *   ≥ 140 BPM, energy ≥ 0.70 and brightness ≥ 0.45     → Aggressive
 *   ≥ 110 BPM, energy ≥ 0.55, a drop, range ≥ 0.50     → Epic
 *   ≤  90 BPM and energy ≤ 0.45                        → Chill
 *   energy ≤ 0.25 and brightness ≤ 0.25 (any tempo)    → Cinematic / Ambient
 */
import { foldBpm, UNSURE } from "../../cinematic/music";
import { words } from "../../sfxboard/library/autoTag";
import type { MusicLibrary, Song, SongEdit, SongFacts, SongMood } from "../types";
import { MOOD_ORDER, MOOD_PHRASES, MOOD_WORDS, NO_VOCAL_WORDS, OPPOSITE, VOCAL_WORDS } from "./synonyms";

const moodOfWord = (w: string) => MOOD_WORDS.get(w) ?? (w.length > 4 && w.endsWith("s") ? MOOD_WORDS.get(w.slice(0, -1)) : undefined);

export interface MoodGuess {
  moods: SongMood[];
  why: string[];
}

export type Measured = Pick<SongFacts, "measured" | "bpm" | "confidence" | "dropMs" | "energy" | "energyRange" | "brightness">;

/** Moods the names point at. Words in the file name count twice as much as words in folder names. */
export function moodsFromName(name: string, subdirs: readonly string[] = []): SongMood[] {
  const nameWords = words(name);
  const dirWords = subdirs.flatMap(words);
  const score = new Map<SongMood, number>();
  const add = (m: SongMood, n: number) => score.set(m, (score.get(m) ?? 0) + n);
  const take = (ws: string[], n: number) => {
    let text = ` ${ws.join(" ")} `;
    for (const [phrase, m] of MOOD_PHRASES)
      if (text.includes(` ${phrase} `)) {
        add(m, n + 1);
        text = text.replace(` ${phrase} `, "  ");
      }
    for (const w of text.split(" ").filter(Boolean)) {
      const m = moodOfWord(w);
      if (m) add(m, n);
    }
  };
  take(nameWords, 2);
  take(dirWords, 1);
  const best = Math.max(0, ...score.values());
  // A mood only a folder hints at is dropped when the file name says something stronger.
  return MOOD_ORDER.filter((m) => (score.get(m) ?? 0) * 2 >= best && best > 0).slice(0, 3);
}

export function guessMoods(name: string, subdirs: readonly string[], m: Measured | null): MoodGuess {
  const moods: SongMood[] = moodsFromName(name, subdirs);
  const why = moods.length ? ["from the file and folder names"] : [];
  if (m && m.measured) {
    const bpm = m.confidence >= UNSURE ? foldBpm(m.bpm) : 0;
    const add = (x: SongMood, text: string) => {
      if (moods.includes(x) || (OPPOSITE[x] ?? []).some((o) => moods.includes(o))) return;
      moods.push(x);
      why.push(text);
    };
    const at = `${Math.round(bpm)} BPM`;
    if (bpm >= 140 && m.energy >= 0.6) add("hype", `${at} and high energy`);
    if (bpm >= 140 && m.energy >= 0.7 && m.brightness >= 0.45) add("aggressive", `${at}, very high energy, sharp sound`);
    if (bpm >= 110 && m.energy >= 0.55 && m.dropMs !== null && m.energyRange >= 0.5) add("epic", "builds up to a big drop");
    if (bpm > 0 && bpm <= 90 && m.energy <= 0.45) add("chill", `${at} and low energy`);
    if (m.energy <= 0.25 && m.brightness <= 0.25) add("cinematic", "very quiet and dark");
  }
  return moods.length ? { moods, why } : { moods: ["uncategorised"], why: ["nothing in the name or the sound says what it is"] };
}

/** "Artist - Title" → the artist (lower case, for "one song per artist"). Track numbers aren't artists. */
export function artistOf(name: string): string | null {
  const m = /^(.{2,60}?)\s+[-–—]\s+\S/.exec(name.replace(/_/g, " "));
  const a = m?.[1]?.replace(/^\d+[.\s]*/, "").trim().toLowerCase();
  return a && /[a-z]/.test(a) ? a : null;
}

export function vocalsFromName(name: string, subdirs: readonly string[] = []): boolean {
  const ws = [...words(name), ...subdirs.flatMap(words)];
  return ws.some((w) => VOCAL_WORDS.has(w)) && !ws.some((w) => NO_VOCAL_WORDS.has(w));
}

/** The song as the app sees it: facts + guesses, with Hayden's edits on top. */
export function resolveSong(f: SongFacts, edit: SongEdit | undefined, folderLicence: Song["licence"] = ""): Song {
  const fix = edit?.fix ?? {};
  // A fixed tempo or drop also changes what the measured rules see.
  const m: Measured = { ...f, bpm: fix.bpm ?? f.bpm, confidence: fix.bpm ? 1 : f.confidence, dropMs: fix.dropMs !== undefined ? fix.dropMs : f.dropMs };
  const g = edit?.moods?.length ? { moods: edit.moods, why: ["you set these"] } : guessMoods(f.name, f.subdirs, m);
  return {
    ...f,
    bpm: m.bpm,
    dropMs: m.dropMs,
    moods: g.moods,
    moodWhy: g.why,
    moodSource: edit?.moods?.length ? "hayden" : "auto",
    artist: artistOf(f.name),
    vocals: edit?.vocals ?? vocalsFromName(f.name, f.subdirs),
    licence: edit?.licence ?? folderLicence,
    credit: edit?.credit ?? "",
    favourite: edit?.favourite ?? false,
    never: edit?.never ?? false,
    fix,
    unsure: f.measured > 0 && f.confidence < UNSURE && fix.bpm === undefined && fix.downbeatMs === undefined,
  };
}

export function resolveLibrary(lib: Pick<MusicLibrary, "folders" | "songs" | "edits">): Song[] {
  const lic = new Map(lib.folders.map((f) => [f.id, f.licence]));
  const off = new Set(lib.folders.filter((f) => f.offline).map((f) => f.id));
  return lib.songs.map((s) => {
    const r = resolveSong(s, lib.edits[s.hash], lic.get(s.folderId) ?? "");
    return off.has(s.folderId) && !r.offline ? { ...r, offline: true } : r;
  });
}
