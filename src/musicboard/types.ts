/**
 * Music Board: songs from Hayden's own music folders, lined up with a clip and his eliminations. Nothing here places
 * or exports a song by itself: every card is Pending until Hayden keeps it.
 *
 * Honesty rule: the app finds "possible elims"; only marks Hayden placed or confirmed are called elims.
 */
import type { MusicFix } from "../cinematic/music";

// ------------------------------------------------------------------ songs

export type SongMood = "hype" | "aggressive" | "epic" | "tense" | "dark" | "funny" | "chill" | "sad" | "victory" | "cinematic" | "uncategorised";
export const SONG_MOODS: SongMood[] = ["hype", "aggressive", "epic", "tense", "dark", "funny", "chill", "sad", "victory", "cinematic", "uncategorised"];
export const MOOD_NAME: Record<SongMood, string> = {
  hype: "Hype",
  aggressive: "Aggressive",
  epic: "Epic",
  tense: "Tense",
  dark: "Dark",
  funny: "Funny / Quirky",
  chill: "Chill",
  sad: "Sad / Emotional",
  victory: "Victory",
  cinematic: "Cinematic / Ambient",
  uncategorised: "Uncategorised",
};

/** "safe" = safe for YouTube, "credit" = needs a credit line, "" = unknown. */
export type Licence = "safe" | "credit" | "";
export const LICENCES: Licence[] = ["", "safe", "credit"];
export const LICENCE_NAME: Record<Licence, string> = { "": "Unknown", safe: "Safe for YouTube", credit: "Needs credit" };
export const LICENCE_TIP: Record<Licence, string> = {
  "": "Check this song is OK for YouTube before you upload",
  safe: "You marked this as safe for YouTube",
  credit: "Needs a credit line in the description (the export writes one for you)",
};

/** What the scan measured about one song (src-tauri/src/musicboard/scan.rs). Never changes the file. */
export interface SongFacts {
  id: string;
  /** Content id: Hayden's edits and the project's kept songs are tied to it. */
  hash: string;
  /** Media cache key (also the project's `AudioFile.key`). */
  key: string;
  path: string;
  folderId: string;
  /** File name without its extension. */
  name: string;
  file: string;
  subdirs: string[];
  durMs: number;
  channels: number;
  codec: string;
  /** 0 until it has been measured. */
  measured: number;
  bpm: number;
  confidence: number;
  dropMs: number | null;
  /** 0–1. */
  energy: number;
  energyRange: number;
  brightness: number;
  hits: number;
  stops: number;
  /** 24 loudness points, 0–1. */
  line: number[];
  offline: boolean;
  also?: string[];
}

/** Hayden's own edits to a song (kept by content hash, so a rescan or a move never loses them). */
export interface SongEdit {
  moods?: SongMood[];
  /** Tempo, downbeat and drop fixes: the same fix Cinematic Open uses. */
  fix?: MusicFix;
  vocals?: boolean;
  licence?: Licence;
  credit?: string;
  favourite?: boolean;
  never?: boolean;
}

export interface MusicFolder {
  id: string;
  path: string;
  recursive: boolean;
  licence: Licence;
  scannedAt: number | null;
  count: number;
  offline: boolean;
  unreadable: { path: string; reason: string }[];
}

export interface MusicLibrary {
  folders: MusicFolder[];
  songs: SongFacts[];
  edits: Record<string, SongEdit>;
  scan: { done: number; total: number; folder: string } | null;
}

/** A song as the rest of Music Board sees it: the facts plus the moods, with Hayden's edits on top. */
export interface Song extends SongFacts {
  moods: SongMood[];
  /** Where the moods came from ("from the name", "150 BPM, high energy"…), for the tooltip. */
  moodWhy: string[];
  moodSource: "auto" | "hayden";
  /** From "Artist - Title" file names; null when the name doesn't say. */
  artist: string | null;
  vocals: boolean;
  licence: Licence;
  credit: string;
  favourite: boolean;
  never: boolean;
  fix: MusicFix;
  /** The beat can't be trusted (and Hayden hasn't fixed it): Soft sync only. */
  unsure: boolean;
}

// ------------------------------------------------------------------ elims

/**
 * A moment on a recording. "hayden" = he marked it; "finder" = the taught sound was heard there; "guess" = the end of
 * a burst of shot-like sounds. Possible ones are worked out again from the cache and never saved: the project only
 * holds Hayden's decisions (confirmed or rejected).
 */
export interface Elim {
  id: string;
  mediaKey: string;
  /** Time in the recording (ms), so it follows the clip through every edit. */
  srcMs: number;
  source: "hayden" | "finder" | "guess";
  status: "possible" | "confirmed" | "rejected";
  /** 0–1. */
  confidence: number;
  /** He asked for the drop on this one. */
  hero?: boolean;
}

/** An elim sound Hayden taught (app data, per game; not in projects). */
export interface ElimSound {
  id: string;
  name: string;
  /** Where he took it from. */
  mediaKey: string;
  srcMs: number;
  at: number;
}
export interface ElimSounds {
  game: string;
  sounds: ElimSound[];
  /** Sounds he said are not an elim. */
  notElims: number;
  /** Changes whenever the finder would give a different answer. */
  version: string;
}
/** What the finder heard in one recording. */
export interface FoundElims {
  /** `ElimSounds.version` it was made with. */
  version: string;
  found: { ms: number; score: number }[];
}

// ------------------------------------------------------------------ kept music

export type SyncStyle = "natural" | "tight" | "drop" | "soft";
export const SYNC_STYLES: SyncStyle[] = ["natural", "tight", "drop", "soft"];
export const STYLE_NAME: Record<SyncStyle, string> = { natural: "Natural", tight: "Tight", drop: "Drop only", soft: "Soft" };

/** One continuous piece of a song. Whole sequence frames on both sides, so every program places it identically. */
export interface MusicPiece {
  /** Where the piece starts in the song, in sequence frames from the start of the file. */
  songInF: number;
  lenF: number;
  seqF: number;
}

/** Music he kept for a range. */
export interface MusicCue {
  id: string;
  rangeId: string;
  /** The clips the range covered when he kept it. */
  clipIds: string[];
  songHash: string;
  songKey: string;
  songName: string;
  style: SyncStyle;
  /** Which sync option (0 = best) was on the card. */
  option: number;
  pieces: MusicPiece[];
  /** The elims it was synced to (Hayden's or confirmed only, unless he switched the setting on). */
  elimIds: string[];
  heroElimId?: string;
  onHit: number;
  total: number;
  /** For each elim: the song moment (ms) it landed on, so a later edit that moves it is noticed. */
  landed: Record<string, number>;
  /** Elims that landed on a hit of the song, within a frame. */
  hits?: string[];
  /** Where the drop lands on the timeline (absent: no drop placed). */
  dropF?: number;
  keptAt: number;
  editedByHand?: boolean;
  /** He allowed this on a protected clip. */
  override?: boolean;
}

export type Vibe = "fight" | "clutch" | "tense" | "funny" | "fail" | "victory" | "chill" | "emotional" | "cinematic";
export const VIBES: Vibe[] = ["fight", "clutch", "tense", "funny", "fail", "victory", "chill", "emotional", "cinematic"];
export const VIBE_NAME: Record<Vibe, string> = {
  fight: "Fight / Hype",
  clutch: "Clutch / Epic",
  tense: "Tense / Sneaky",
  funny: "Funny / Chaos",
  fail: "Fail / Letdown",
  victory: "Victory",
  chill: "Chill / Explore",
  emotional: "Emotional",
  cinematic: "Cinematic",
};

export interface SongSlot {
  /** The song on this card; null: nothing left to deal. */
  hash: string | null;
  /** Set once he kept it. */
  cueId?: string;
}
/** The cards on screen: kept in the project for undo only, never saved. */
export interface MusicHand {
  slots: SongSlot[];
  seen: string[];
  /** Per song: the sync style and option he chose on its card. */
  sync: Record<string, { style?: SyncStyle; option?: number }>;
  /** Songs he put on a card himself from the library: they stay whatever their fit. */
  own?: string[];
  note?: string;
}
export interface MusicPicksRecord {
  /** The clips this range covers (a range survives saves by its first clip and its length). */
  clipIds?: string[];
  rejected?: string[];
  vibe?: Vibe;
  /** "No music here". */
  none?: boolean;
  hand?: MusicHand;
}

export interface MusicProject {
  elims: Elim[];
  cues: MusicCue[];
  picks: Record<string, MusicPicksRecord>;
  /** The Music track (absent until the first keep). */
  trackId?: string;
  /** Protected clips he allowed hype, funny and drops on. */
  overrides?: string[];
  /** How the music goes to Premiere (absent: song clips). */
  exportAs?: "clips" | "wav";
}
