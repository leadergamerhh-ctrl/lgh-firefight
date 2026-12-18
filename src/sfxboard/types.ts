/**
 * SFX Board: comedy sound ideas from Hayden's own sound library for clips he marks Funny (and, later, intro sound
 * design for Cinematic Open). Nothing here plays, places or exports a sound by itself: every idea is Pending until
 * Hayden approves it.
 */

/** Sound categories, from the LGH Sound Design Guide. */
export type Category = "comedy" | "fail" | "reaction" | "hype" | "impact" | "stop" | "transition" | "suspense" | "ambience" | "uncategorised";
export const CATEGORIES: Category[] = ["comedy", "fail", "reaction", "hype", "impact", "stop", "transition", "suspense", "ambience", "uncategorised"];
export const CATEGORY_NAME: Record<Category, string> = {
  comedy: "Comedy accent",
  fail: "Fail / letdown",
  reaction: "Reaction",
  hype: "Hype / win",
  impact: "Impact / emphasis",
  stop: "Stop / pause",
  transition: "Transition",
  suspense: "Suspense",
  ambience: "Cinematic ambience",
  uncategorised: "Uncategorised",
};
/** Categories SFX Board may offer for a funny clip. */
export const FUNNY_CATEGORIES: Category[] = ["comedy", "fail", "reaction", "impact", "stop"];

export type Mood = "comedy" | "neutral" | "serious";
export const MOOD_OF: Record<Category, Mood> = {
  comedy: "comedy",
  fail: "comedy",
  reaction: "comedy",
  hype: "comedy",
  stop: "comedy",
  impact: "neutral",
  transition: "neutral",
  uncategorised: "neutral",
  suspense: "serious",
  ambience: "serious",
};

/** Sounds longer than this are treated as ambience / long beds unless Hayden re-tags them. */
export const LONG_SOUND_MS = 8000;

/** What the scan measured about one file (src-tauri/src/sfxboard/scan.rs). Never changes the file. */
export interface SoundFacts {
  id: string;
  /** SHA-256 of the first 1 MB + the size: finds duplicates and relinks moved files. */
  hash: string;
  path: string;
  folderId: string;
  /** File name without the extension. */
  name: string;
  /** Folder names between the library folder and the file (help auto-tagging). */
  subdirs: string[];
  durMs: number;
  /** Integrated loudness (LUFS); short sounds fall back to their loudest 400 ms. */
  lufs: number;
  truePeakDb: number;
  /** From the start of the file to 3 dB under its peak. */
  attackMs: number;
  /** Where the sound starts (first sample within 40 dB of the peak), for skipping silence at the head. */
  headMs: number;
  /** 200 peak values, 0–1, for the waveform thumbnail. */
  peaks: number[];
  offline: boolean;
  /** Other places the same file (same hash) was found. */
  also?: string[];
}

/** Hayden's own edits to a sound (kept by content hash, so a rescan or a move never loses them). */
export interface SoundEdit {
  category?: Category;
  tags?: string[];
  mood?: Mood;
  favourite?: boolean;
  neverSuggest?: boolean;
  licence?: string;
}

export interface LibraryFolder {
  id: string;
  path: string;
  recursive: boolean;
  licence: string;
  scannedAt: number | null;
  count: number;
  offline: boolean;
  unreadable: { path: string; reason: string }[];
}

export interface LibraryState {
  folders: LibraryFolder[];
  sounds: SoundFacts[];
  edits: Record<string, SoundEdit>;
  scan: { done: number; total: number; etaS: number | null; folder: string } | null;
}

/** A sound as the rest of the app sees it: the facts plus the auto-tags, overridden by Hayden's edits. */
export interface Sound extends SoundFacts {
  category: Category;
  tags: string[];
  family: string;
  mood: Mood;
  licence: string;
  favourite: boolean;
  neverSuggest: boolean;
  tagSource: "auto" | "hayden";
}

// ------------------------------------------------------------------ cues (stored in the project)

export type MomentType = "reaction" | "pause" | "sudden" | "fail" | "marker" | "fallback" | "manual" | "intro";
export type CueStatus = "pending" | "approved" | "rejected" | "clean";
export type RejectReason = "vibe" | "much" | "timing" | "sound";
export const REJECT_REASON: Record<RejectReason, string> = { vibe: "Wrong vibe", much: "Too much", timing: "Bad timing", sound: "Don't like this sound" };

/**
 * A decision on a sound idea. Anchored to the recording's own frames (`mediaKey` + `srcF`), so trims, moves and
 * ripple deletes keep it on the same moment; when no kept clip covers that frame any more it is Orphaned (hidden,
 * never exported). "clean" = "Leave it clean": Hayden decided this clip gets no sound.
 */
export interface SfxCue {
  id: string;
  /** The clip it was decided on (for the panel; the anchor is the source frame). */
  clipId: string;
  mediaKey: string;
  /** Source frame at the recording's own rate. */
  srcF: number;
  momentType: MomentType;
  soundId: string | null;
  soundHash: string | null;
  soundPath: string | null;
  soundName: string | null;
  category: Category | null;
  gainDb: number;
  /** Where in the sound file playback starts (skips silence at its head). */
  soundStartMs: number;
  /** From that start to the sound's hit (its attack), so the hit lands on the cue. Older cues: 0. */
  leadMs?: number;
  durMs: number;
  status: CueStatus;
  reason?: RejectReason;
  /** Approved on a protected clip after Hayden allowed it. */
  override?: boolean;
  source: "suggested" | "manual";
  /** The evidence line shown when it was suggested (goes into the cue sheet). */
  evidence: string;
  licence: string;
  createdAt: number;
  decidedAt: number | null;
  /**
   * 2.6 Drag Anywhere (all optional, written only when Hayden drags, moves or pins a sound, so older cues and
   * files stay byte-identical). Where the sound lives: on the recording's frame (`mediaKey` + `srcF`, the default)
   * or at a timeline time (`seqF`, sequence frames) — a "free" sound on a gap, or one Hayden pinned to the timeline.
   */
  anchor?: "source" | "sequence";
  seqF?: number;
  /** Where in the sound file playback stops (trimmed tail); absent = the end of the file. */
  soundEndMs?: number;
  /** How it got onto the timeline; absent = suggested by SFX Board (2.5 and earlier). */
  placedBy?: "suggested" | "swipe" | "drag" | "library";
  /** Hayden moved it away from where it was suggested. */
  moved?: boolean;
}

/** Per-project SFX Board data (project format 5). */
export interface SfxProject {
  cues: SfxCue[];
  /** Tag ids that never get comedy sounds (default: Cinematic, Emotional). */
  protectedTags: number[];
  /** Tag id that triggers suggestions (default: the tag named Funny). */
  funnyTag: number;
  /** Clip ids where Hayden allowed comedy sounds despite a protected tag. */
  overrides: string[];
  /** Export dialog choices, remembered per project. */
  exportTrack: boolean;
  exportIdeas: boolean;
  /**
   * 2.5 Swipe Picks, per clip id: sounds Hayden swiped away (never dealt again for that clip; content hashes) and
   * the moment he set with the Moment chip. Added only once he makes such a decision.
   */
  picks?: Record<string, ClipPicksRecord>;
}

export interface ClipPicksRecord {
  rejected?: string[];
  intent?: import("./engine/palette").Intent;
  /**
   * The Swipe Picks hand on screen (in memory only: kept here so every swipe is one step in the shared undo
   * history, and stripped when the project is saved, so the file only holds decisions).
   */
  hand?: PicksHand;
}

/** One card slot: a pending sound (by content hash), a kept one (with its approved cue), or empty (hash null). */
export interface PicksSlot {
  hash: string | null;
  cueId?: string;
}

export interface PicksHand {
  /** Which cue candidate the hand was dealt for. */
  cueIdx: number;
  slots: PicksSlot[];
  /** Every sound dealt for this clip in this session (never dealt again until all fitting sounds were seen). */
  seen: string[];
  /** Swapped without counting as a dislike. */
  skipped: string[];
  rerolls: number;
  /** "You've seen them all; showing the best again", after a deal had to start over. */
  note: string | null;
}

/** App-wide SFX Board preferences (settings.json → sfxBoard). */
export interface SfxPrefs {
  /** Don't re-suggest a sound used within this much sequence time. */
  repeatWindowMs: number;
  /** …or more than this many times in the video. */
  maxUses: number;
  /** Heavy penalty for the same family within this window. */
  familyWindowMs: number;
  /** Ask before approving more than one comedy sound in this window. */
  densityWindowMs: number;
  /** Swipe review: pick sounds at the end of the deck, or right away under the card. */
  swipeMode: "end" | "now";
  /** Play approved sounds while the timeline plays. */
  hearApproved: boolean;
  /** Words that hint at a funny moment (lower case). */
  triggerWords: string[];
  /** 2.5 Swipe Picks settings, read through pickPrefsOf (missing = defaults). */
  picks?: unknown;
  /** 2.6 the SFX lane under V1: shown (default on) and collapsed to a thin strip. */
  lane?: boolean;
  laneCollapsed?: boolean;
  /** 2.8 where the SFX lane starts in a new project (the first time it gets a kept sound): under the picture (default) or after the tracks. */
  laneStart?: "under" | "after";
  /** 2.8 the "you can drag the SFX lane" hint has been shown once. */
  laneHintSeen?: boolean;
  /** 2.6 Drag Anywhere: hear a sound quietly when a drag rests for 300 ms (default on), and what a dragged sound snaps to. */
  dragPreview?: boolean;
  snapWords?: boolean;
  snapVoice?: boolean;
  snapGame?: boolean;
  /** After moving a kept sound onto a different kind of moment, say so quietly in the toast (default on). */
  momentNote?: boolean;
}

export const DEFAULT_PREFS: SfxPrefs = {
  repeatWindowMs: 180_000,
  maxUses: 2,
  familyWindowMs: 90_000,
  densityWindowMs: 20_000,
  swipeMode: "end",
  hearApproved: true,
  triggerWords: ["bruh", "no way", "what", "oh no", "bro", "nah", "how", "why"],
};
