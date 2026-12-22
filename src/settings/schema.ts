/**
 * "Make it yours" (tracks add-on §4): one versioned schema for everything Hayden can customise that isn't already its
 * own setting. It lives in settings.json under `custom` (older settings files simply don't have it: every field
 * falls back to the app's defaults, so nothing changes until Hayden changes it). Pure data + pure helpers only.
 */
import type { AnalysisSettings, Label, Role } from "../core/types";
import type { CleanupOpts } from "../callout/core";
import type { DirMap, Filter } from "../swipe/deck";
import type { TagDef } from "../edit/model";

export const CUSTOM_VERSION = 1;

/** A saved panel layout (Settings → Workspaces, Alt+1…Alt+9). Sizes are CSS pixels at 100 % interface size. */
export interface WorkspaceLayout {
  id: string;
  name: string;
  bin: number;
  insp: number;
  tl: number;
  /** What the right-hand panel shows: the clip inspector, Callout's words, SFX Board or Music Board. */
  tab: "inspector" | "callout" | "sfx" | "music";
  builtIn?: boolean;
}

export interface Look {
  /** The accent colour (null: Corona Gold, the app's own). */
  accent: string | null;
  /** Callout's words, in px. */
  transcriptPx: number;
  /** Film-strip pictures inside timeline clips. */
  clipThumbs: boolean;
  /** Label text inside timeline clips. */
  clipText: boolean;
}

/** Display names and colours for the analysis labels. Internal kinds and exports never change. */
export type LabelLook = Partial<Record<Label, { name?: string; color?: string }>>;

/** Detection settings saved under a name ("Fortnite", "Warzone"…). */
export interface DetectionPreset {
  id: string;
  name: string;
  s: Omit<AnalysisSettings, "calibratedDb" | "preset">;
}

/** Callout's Clean up choices saved under a name ("Tight", "Natural"). */
export interface CleanupPreset {
  id: string;
  name: string;
  opts: Omit<CleanupOpts, "scope">;
}

export interface SwipePrefs {
  /** What ↑ does, as 2.2/2.3 stored it (kept equal to `dirs.up` when it's star or a tag, for older versions). */
  up: "star" | number;
  /** What each direction does (2.4): keep, cut, star, later, or keep and add a tag (tag id). */
  dirs: DirMap;
  card: "s" | "m" | "l";
  /** Playback speed a card starts at. */
  speed: number;
  /** The deck Swipe review opens with. */
  deck: Filter;
  order: "timeline" | "longest" | "shortest";
}

/** One track of a saved track setup. Source tracks keep their name and colour; free tracks arrive empty. */
export interface TemplateTrack {
  kind: "source" | "free";
  name: string;
  colour: string;
  syncLock: boolean;
  volumeDb: number;
}

export interface TrackTemplate {
  id: string;
  name: string;
  tracks: TemplateTrack[];
}

export interface TrackPrefs {
  /** Track template every new project starts with (null: none). */
  template: string | null;
  /** Colour for a new recording track by its role (missing: the app's colour). */
  roleColours: Partial<Record<Role, string>>;
  /** Sync lock on for new free tracks. */
  syncLock: boolean;
}

export type ExtraFile = "xml" | "edl" | "csv" | "srt" | "txt" | "mp4";
export const EXTRA_FILES: { id: ExtraFile; name: string }[] = [
  { id: "xml", name: "Premiere XML" },
  { id: "edl", name: "EDL" },
  { id: "csv", name: "Markers CSV" },
  { id: "srt", name: "Subtitles (SRT)" },
  { id: "txt", name: "Script (TXT)" },
  { id: "mp4", name: "Quick render (MP4)" },
];

export interface ExportPreset {
  id: string;
  name: string;
  /** File name pattern: {project} {date} {time} {preset}. The extension is added per file. */
  pattern: string;
  /** Where the files go (null: ask each time). */
  folder: string | null;
  files: Record<ExtraFile, boolean>;
  stereo: "stereo" | "mono";
  skipEmpty: boolean;
  /** Tracks left out of the XML, by name (case-insensitive), so the preset works in every project. */
  off: string[];
  /** Quick render height. */
  height: number;
  /** Separate tracks (2.6; absent: the defaults): a WAV per track or linked to the recording, only the used parts,
   *  sound effects on SFX tracks and their layout. */
  audio?: "wav" | "link";
  onlyUsed?: boolean;
  sfxTrack?: boolean;
  sfxLayout?: import("../export/septracks/sfxLayout").SfxLayout;
}

export interface Defaults {
  /** Seconds after the last change before autosave. */
  autosaveSec: number;
  /** Backups kept per project. */
  backups: number;
  /** Target runtime for new projects (minutes). */
  targetMin: number;
  /** Tags new projects start with (null: the app's eight + Emotional). */
  tags: TagDef[] | null;
  /** 2.4: analyse recordings as soon as they're added (off: only the playable copy is made; "Analyse" starts the rest). */
  autoAnalyse: boolean;
}

export interface Custom {
  v: number;
  workspaces: WorkspaceLayout[];
  look: Look;
  labels: LabelLook;
  detection: DetectionPreset[];
  cleanup: CleanupPreset[];
  /** Extra words Clean up offers to cut (single words, e.g. a catchphrase). */
  fillers: string[];
  swipe: SwipePrefs;
  tracks: TrackPrefs;
  templates: TrackTemplate[];
  exports: ExportPreset[];
  /** The export preset Ctrl+Shift+E runs (null: the first one). */
  defaultExport: string | null;
  defaults: Defaults;
}

export const BUILT_IN_WORKSPACES: WorkspaceLayout[] = [
  { id: "editing", name: "Editing", bin: 280, insp: 330, tl: 300, tab: "inspector", builtIn: true },
  { id: "swipe", name: "Swipe", bin: 240, insp: 300, tl: 220, tab: "inspector", builtIn: true },
  { id: "callout", name: "Callout", bin: 220, insp: 520, tl: 260, tab: "callout", builtIn: true },
  { id: "big-timeline", name: "Big timeline", bin: 240, insp: 300, tl: 520, tab: "inspector", builtIn: true },
];

export const DEFAULT_LOOK: Look = { accent: null, transcriptPx: 15, clipThumbs: true, clipText: true };
export const DEFAULT_SWIPE: SwipePrefs = { up: "star", dirs: { right: "keep", left: "cut", up: "star", down: "later" }, card: "m", speed: 1, deck: "suggested", order: "timeline" };
export const DEFAULT_TRACK_PREFS: TrackPrefs = { template: null, roleColours: {}, syncLock: true };
export const DEFAULT_DEFAULTS: Defaults = { autosaveSec: 1, backups: 20, targetMin: 12, tags: null, autoAnalyse: true };
export const ALL_FILES_OFF: Record<ExtraFile, boolean> = { xml: false, edl: false, csv: false, srt: false, txt: false, mp4: false };

export const DEFAULT_CUSTOM: Custom = {
  v: CUSTOM_VERSION,
  workspaces: BUILT_IN_WORKSPACES,
  look: DEFAULT_LOOK,
  labels: {},
  detection: [],
  cleanup: [],
  fillers: [],
  swipe: DEFAULT_SWIPE,
  tracks: DEFAULT_TRACK_PREFS,
  templates: [],
  exports: [],
  defaultExport: null,
  defaults: DEFAULT_DEFAULTS,
};

export const AUTOSAVE_CHOICES = [1, 5, 15, 30, 60];
export const SPEEDS = [0.5, 1, 1.5, 2, 3];

/** A short id that's not one of `taken`. */
export function newId(prefix: string, taken: { id: string }[]): string {
  const ids = new Set(taken.map((x) => x.id));
  for (let n = taken.length + 1; ; n++) if (!ids.has(`${prefix}${n}`)) return `${prefix}${n}`;
}

/** A name that doesn't clash (case-insensitive) with `taken`: "Fortnite", "Fortnite 2"… */
export function freeName(name: string, taken: { name: string }[]): string {
  const t = new Set(taken.map((x) => x.name.trim().toLowerCase()));
  const base = name.trim() || "Untitled";
  if (!t.has(base.toLowerCase())) return base;
  for (let n = 2; ; n++) if (!t.has(`${base} ${n}`.toLowerCase())) return `${base} ${n}`;
}
