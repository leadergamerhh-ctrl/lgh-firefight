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
}
