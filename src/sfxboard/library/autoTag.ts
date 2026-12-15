/**
 * First guess at what a sound is, from its file and folder names (always editable in Settings → SFX Board).
 * `Bonk_Cartoon-03 (loud).wav` → words bonk, cartoon, loud → Comedy accent. Numbers and variant words are dropped,
 * and sounds that differ only by them share a family (`boing_01`, `boing_02`, `Boing (alt)` → "boing").
 */
import { LONG_SOUND_MS, MOOD_OF, type Category, type LibraryState, type Mood, type Sound, type SoundEdit, type SoundFacts } from "../types";
import { PHRASES, PRIORITY, WORDS } from "./synonyms";

/** The category a word points at ("impacts" counts as "impact"). */
const wordCat = (w: string): Category | undefined => WORDS.get(w) ?? (w.length > 3 && w.endsWith("s") ? WORDS.get(w.slice(0, -1)) : undefined);

/** Words that only say which take or version a file is (never part of what the sound is). */
const VARIANT = new Set(["alt", "alternate", "variant", "var", "v", "take", "version", "ver", "copy", "final", "new", "old", "edit", "mix", "sfx", "fx", "sound", "sounds", "effect", "effects", "wav", "mp3", "ogg", "flac", "m4a", "aiff", "aif", "short", "long", "loud", "soft", "quiet", "mono", "stereo", "hq", "lq", "the", "a", "an", "of", "and"]);

/** Lower-case words from a name: splits on non-letters and camelCase, drops numbers. */
export function words(s: string): string[] {
  return s
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 0);
}

/** The family key: the name's words without numbers and variant words. */
export function familyOf(name: string): string {
  const w = words(name).filter((x) => !VARIANT.has(x));
  return w.join(" ") || words(name).join(" ") || name.toLowerCase();
}

export interface Guess {
  category: Category;
  tags: string[];
  family: string;
  mood: Mood;
}

/** Category + tags from the file name and the folders it sits in. Deterministic. */
export function autoTag(name: string, subdirs: string[] = [], durMs = 0): Guess {
  const nameWords = words(name);
  const dirWords = subdirs.flatMap(words);
  const all = [...nameWords, ...dirWords];
  const text = ` ${all.join(" ")} `;
  const score = new Map<Category, number>();
  const tags = new Set<string>();
  const add = (c: Category, n: number) => score.set(c, (score.get(c) ?? 0) + n);
  // Phrases first ("slide whistle", "record scratch"), then single words. Words in the file name count more than
  // words in folder names (a "Cartoon" folder holding "laugh.wav" is a laugh).
  for (const [phrase, cat] of PHRASES) {
    if (text.includes(` ${phrase} `)) {
      add(cat, 3);
      tags.add(phrase);
    }
  }
  for (const w of nameWords) {
    const c = wordCat(w);
    if (c) {
      add(c, 2);
      tags.add(w);
    }
  }
  for (const w of dirWords) {
    const c = wordCat(w);
    if (c) {
      add(c, 1);
      tags.add(w);
    }
  }
  for (const w of nameWords) if (!VARIANT.has(w) && w.length > 2) tags.add(w);
  let category: Category = "uncategorised";
  let best = 0;
  for (const c of PRIORITY) {
    const s = score.get(c) ?? 0;
    if (s > best) {
      best = s;
      category = c;
    }
  }
  if (durMs > LONG_SOUND_MS && category !== "ambience" && category !== "suspense") {
    category = "ambience";
    tags.add("long");
  }
  return { category, tags: [...tags].sort(), family: familyOf(name), mood: MOOD_OF[category] };
}

/** The sound as the app sees it: facts + auto-tags, with Hayden's edits on top. */
export function resolveSound(f: SoundFacts, edit: SoundEdit | undefined, folderLicence = ""): Sound {
  const g = autoTag(f.name, f.subdirs, f.durMs);
  const category = edit?.category ?? g.category;
  return {
    ...f,
    category,
    tags: edit?.tags ?? g.tags,
    family: g.family,
    mood: edit?.mood ?? (edit?.category ? MOOD_OF[edit.category] : g.mood),
    licence: edit?.licence ?? folderLicence,
    favourite: edit?.favourite ?? false,
    neverSuggest: edit?.neverSuggest ?? false,
    tagSource: edit && (edit.category || edit.tags || edit.mood) ? "hayden" : "auto",
  };
}

export function resolveLibrary(lib: Pick<LibraryState, "folders" | "sounds" | "edits">): Sound[] {
  const lic = new Map(lib.folders.map((f) => [f.id, f.licence]));
  const off = new Set(lib.folders.filter((f) => f.offline).map((f) => f.id));
  return lib.sounds.map((s) => {
    const r = resolveSound(s, lib.edits[s.hash], lic.get(s.folderId) ?? "");
    return off.has(s.folderId) && !r.offline ? { ...r, offline: true } : r;
  });
}
