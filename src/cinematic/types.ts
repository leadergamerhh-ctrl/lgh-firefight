/** Cinematic Open: the measurements of footage (from the shot finder) and music, as the app reads them. */

export type Hud = "none" | "partial" | "full";
export type Move = "static" | "push" | "pan" | "orbit" | "fast";

/** One candidate stretch of a recording (1.5–10 s), as measured by `src-tauri/src/cinematic/shots.rs`. */
export interface ShotWindow {
  startMs: number;
  endMs: number;
  hud: Hud;
  hudConf: number;
  move: Move;
  motion: number;
  steadiness: number;
  brightness: number;
  contrast: number;
  colourful: number;
  /** Mean hue in degrees, −1 when mostly grey. */
  hue: number;
  sharp: number;
  silhouette: number;
  figure: number;
  sky: number;
  flash: number;
  fade: number;
}

export interface ShotIndex {
  version: number;
  durationMs: number;
  windows: ShotWindow[];
  hudFree: number;
  cinematic: boolean;
}

export const ROLES = ["establishing", "walkin", "portrait", "detail", "overhead", "action", "reaction", "hero", "backplate"] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_NAME: Record<Role, string> = {
  establishing: "Establishing",
  walkin: "Walk-in",
  portrait: "Portrait",
  detail: "Detail",
  overhead: "Overhead",
  action: "Action",
  reaction: "Reaction",
  hero: "Hero",
  backplate: "Backplate",
};

export type HueFamily = "blue" | "magenta" | "gold" | "green" | "red" | "neutral";
export const FAMILY_NAME: Record<HueFamily, string> = { blue: "blue night", magenta: "magenta", gold: "gold", green: "green day", red: "red", neutral: "neutral" };

/** A stretch of footage scored for every role. */
export interface Candidate {
  id: string;
  mediaKey: string;
  startMs: number;
  endMs: number;
  /** After Hayden's correction for this recording, if any. */
  hud: Hud;
  move: Move;
  family: HueFamily;
  roles: Record<Role, number>;
  quality: number;
  /** Tags of the timeline clip it sits in (Funny, Emotional…), for the comedy/protected rules. */
  tags: number[];
  /** Plain-English evidence: "No HUD · slow push · figure in the centre". */
  why: string;
  w: ShotWindow;
}

/** What Cinematic Open keeps in the project file (all optional; absent until Hayden does something here). */
export interface CinematicProject {
  /** Hayden's HUD correction per recording: "none" = cinematic footage, "full" = has a HUD. */
  hud?: Record<string, "none" | "full">;
  /** Up to 10 named intro versions; the active one is what the tab shows. */
  versions?: IntroVersion[];
  activeId?: string;
  /** Place names Hayden typed on location cards in this project (autocomplete; never guessed). */
  places?: string[];
}

export const MAX_VERSIONS = 10;

/** The song for the intro: which file (cache key = file hash), and Hayden's fixes to the measured grid. */
export interface MusicRef {
  key: string;
  path: string;
  name: string;
  durationMs: number;
  fix: import("./music").MusicFix;
}

/** Length: a target in ms, or "fit" (the whole song from the start offset). */
export type IntroLength = number | "fit";

/** Which footage Build may use (default: the whole project, HUD-free first). */
export interface SourceFilter {
  /** Only these recordings (empty or absent: all). */
  mediaKeys?: string[];
  /** Only stretches inside clips with one of these tags (absent: any). */
  tags?: number[];
}

/** One intro: its setup (style, length, music, source) and, once built, the assembly. */
export interface IntroVersion {
  id: string;
  name: string;
  styleId: string;
  length: IntroLength;
  /** Optional acts turned on (Recap, End card). */
  include: import("./styles").ActKind[];
  music?: MusicRef;
  source?: SourceFilter;
  seed: number;
  /** Absent until the first Build. Hayden's swaps and locks are kept in it. */
  built?: import("./assemble").Assembly;
  /** The words on the cards (Story text): all typed by Hayden. */
  text?: import("./cards").IntroText;
  /** Effects: camera feel, sketch, comic burst (Hayden's overrides of the defaults). */
  fx?: import("./treatments").IntroFx;
  /** Narration and captions (§B5): his voiceover or his commentary lines, and his caption fixes. */
  narration?: import("./captions").Narration;
  /** Intro sound design (§B10): Hayden's decisions on SFX Board's ideas (ideas themselves are worked out live). */
  sound?: import("./sound").IntroSound;
}
