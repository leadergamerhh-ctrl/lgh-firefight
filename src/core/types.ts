import { T } from "../theme/tokens";
/** Shared types for Firefight's core. Times are milliseconds unless a name says frames. */
export const FRAME_MS = 50;

export type Label = "TALK" | "FIGHT" | "QUIET" | "DOWNTIME" | "DEAD_AIR" | "UNSURE";
export const LABELS: Label[] = ["TALK", "FIGHT", "QUIET", "DOWNTIME", "DEAD_AIR", "UNSURE"];

export interface LabelInfo {
  name: string;
  color: string;
  glyph: string;
  /** What the label suggests on its own. */
  suggest: "keep" | "cut" | "none";
  plain: string;
}
/** What the timeline and panels show. Settings → Labels may rename and recolour these (display only). */
export const LABEL_INFO: Record<Label, LabelInfo> = {
  TALK: { name: "TALK", color: T.labelTalk, glyph: "✦", suggest: "keep", plain: "Someone is talking" },
  FIGHT: { name: "FIGHT", color: T.labelFight, glyph: "✕", suggest: "keep", plain: "Game action: shot-like sounds, rumbles or loud game audio. Protected." },
  QUIET: { name: "QUIET PLAY", color: T.labelQuiet, glyph: "⌖", suggest: "none", plain: "Gameplay with no talking and no action" },
  DOWNTIME: { name: "DOWNTIME", color: T.labelDowntime, glyph: "◌", suggest: "cut", plain: "Nobody talking, game at its quiet level, still or menu-like picture" },
  DEAD_AIR: { name: "DEAD AIR", color: T.labelDeadAir, glyph: "···", suggest: "cut", plain: "Silence on the game track" },
  UNSURE: { name: "UNSURE", color: T.labelUnsure, glyph: "?", suggest: "none", plain: "Eclipse Slash can't tell from the audio it has (never cut automatically)" },
};

/** The labels' own names and colours: exports always use these, so renaming a label never changes a file. */
export const LABEL_DEFAULT: Readonly<Record<Label, Readonly<{ name: string; color: string }>>> = Object.freeze(
  Object.fromEntries(LABELS.map((l) => [l, Object.freeze({ name: LABEL_INFO[l].name, color: LABEL_INFO[l].color })])) as Record<Label, { name: string; color: string }>,
);

/**
 * What a recording's audio track carries. Roles only tell the analysis and Callout what's on a track: every track
 * reaches the timeline and Premiere whatever its role. "ignore" is the old (pre-1.2) name for "other"; projects and
 * remembered layouts that still say it are read as "other".
 */
export type Role = "game" | "mic" | "party" | "mix" | "music" | "other" | "ignore";
export const ROLES: Role[] = ["game", "mic", "party", "mix", "music", "other"];
export const ROLE_NAME: Record<Role, string> = { game: "Game", mic: "Mic", party: "Party", mix: "Mix", music: "Music", other: "Other", ignore: "Other" };

export interface TrackLane {
  index: number;
  error?: string | null;
  db: Float32Array;
  lowDb: Float32Array;
  base: Float32Array;
  st: Float32Array;
  vad: Uint8Array;
  hits: Uint8Array;
  boom: Uint8Array;
  hitTimes: Float64Array;
}

export interface MotionSample {
  tMs: number;
  diff: number;
  edges: number;
}

export interface Lanes {
  durationMs: number;
  frames: number;
  tracks: TrackLane[];
  motion?: { samples: MotionSample[]; spacingMs: number };
}

export type Sensitivity = "low" | "medium" | "high";
export const SENSITIVITY_DB: Record<Sensitivity, number> = { low: 12, medium: 9, high: 6 };

export type PresetId = "fps" | "battle-royale" | "chill" | "custom";

/** Analysis and suggestion settings (§6.6). */
export interface AnalysisSettings {
  preset: PresetId;
  sensitivity: Sensitivity;
  /** A calibrated threshold (dB over the quiet baseline) replaces the sensitivity level when set. */
  calibratedDb: number | null;
  /** Shot-like sounds per second that count as action. */
  hitsPerSec: number;
  mergeMs: number;
  minSegmentMs: number;
  fightLeadMs: number;
  fightTailMs: number;
  /** Game silence shorter than this is QUIET PLAY, longer is DEAD AIR. */
  deadAirAfterMs: number;
  useMotion: boolean;
  bleedGuard: boolean;
  /** Battle royale: quiet play right after a fight, with nobody talking, longer than this is DOWNTIME (0 = off). */
  quietAfterFightDowntimeMs: number;
  /** What Auto rough cut does with QUIET PLAY and UNSURE clips. */
  quietPolicy: "keep" | "leave";
  unsurePolicy: "keep" | "leave";
  /** Swipe review: skip clips shorter than 2 s. */
  skipShortMs: number;
  /** Runtime meter target. */
  targetRuntimeMs: number;
}

export interface Segment {
  id: string;
  startMs: number;
  endMs: number;
  label: Label;
  /** ★ REACTION: talk within 6 s after a fight. */
  reaction: boolean;
  /** ≈ shot-like sounds (never "kills"). */
  hits: number;
  booms: number;
  /** 0–5 */
  intensity: number;
  talkMs: number;
  confidence: "high" | "medium" | "low";
  evidence: string[];
  /** Safe-edge moves applied to this segment's start/end (ms). */
  edgeMovedMs?: [number, number];
}
