/**
 * Backup & move (Settings → Backup & move): every setting in one `.eclipse-settings` file, and back again, choosing
 * which sections to bring in. Pure functions: settings in, settings out. Not included on purpose: the recent
 * projects list and anything about one particular project (they belong to this PC's history, not Hayden's setup).
 * Imported values are checked field by field (customOf, mergeKeymap); a bad field is dropped, never trusted.
 */
import type { AppSettings, ObsLayout } from "../backend/types";
import { mergeKeymap } from "../state/keys";
import { customOf } from "./migrate";
import type { Custom } from "./schema";

export const SETTINGS_EXT = "eclipse-settings";
const KIND = "eclipse-slash-settings";

export type SectionId = "look" | "workspaces" | "labels" | "tags" | "detection" | "cleanup" | "swipe" | "tracks" | "exports" | "keys" | "defaults" | "sfx" | "music" | "cinematic";

/** Each section: its name in the dialog, the `custom` fields and the plain settings.json fields it carries. */
export const SECTIONS: { id: SectionId; name: string; custom: (keyof Custom)[]; plain: (keyof AppSettings)[] }[] = [
  { id: "look", name: "Look (accent, size, motion, sounds)", custom: ["look"], plain: ["uiScale", "reduceMotion", "motion", "sfx", "sfxVolume", "introSeen", "swipeHints"] },
  { id: "workspaces", name: "Workspaces", custom: ["workspaces"], plain: [] },
  { id: "labels", name: "Labels", custom: ["labels"], plain: [] },
  { id: "tags", name: "Tags for new projects", custom: [], plain: [] },
  { id: "detection", name: "Detection presets", custom: ["detection"], plain: [] },
  { id: "cleanup", name: "Callout and Clean up presets", custom: ["cleanup", "fillers"], plain: ["callout"] },
  { id: "swipe", name: "Swipe review", custom: ["swipe"], plain: [] },
  { id: "tracks", name: "Tracks, templates and OBS layouts", custom: ["tracks", "templates"], plain: ["obsLayouts", "layouts"] },
  { id: "exports", name: "Export presets", custom: ["exports", "defaultExport"], plain: [] },
  { id: "keys", name: "Keyboard shortcuts", custom: [], plain: ["keymap"] },
  { id: "defaults", name: "Defaults (autosave, backups, storage limit)", custom: ["defaults"], plain: ["cacheCapGb"] },
  { id: "sfx", name: "SFX Board rules", custom: [], plain: ["sfxBoard"] },
  { id: "music", name: "Music Board rules", custom: [], plain: ["musicBoard"] },
  { id: "cinematic", name: "Cinematic Open styles and sting", custom: [], plain: ["cinematic"] },
];

export interface SettingsFile {
  kind: typeof KIND;
  v: 1;
  /** Which app version wrote it (for Hayden's eyes; not used to refuse a file). */
  app: string;
  savedAt: number;
  sections: SectionId[];
  settings: AppSettings;
}

/** The Cinematic Open part that travels: styles, sting, licence note (not the music folder: it's this PC's path). */
const cineTravel = (c: AppSettings["cinematic"]) => (c ? { styles: c.styles, tagline: c.tagline, musicLicence: c.musicLicence } : undefined);

export function exportSettings(s: AppSettings, appVersion: string, now = Date.now()): string {
  const c = customOf(s.custom);
  const out: AppSettings = { custom: c };
  for (const sec of SECTIONS) for (const k of sec.plain) if (s[k] !== undefined) (out as Record<string, unknown>)[k] = k === "cinematic" ? cineTravel(s.cinematic) : s[k];
  const file: SettingsFile = { kind: KIND, v: 1, app: appVersion, savedAt: now, sections: SECTIONS.map((x) => x.id), settings: out };
  return JSON.stringify(file, null, 2);
}

export class SettingsFileError extends Error {}

export function readSettingsFile(text: string): SettingsFile {
  let o: unknown;
  try {
    o = JSON.parse(text);
  } catch {
    throw new SettingsFileError("That file isn't an Eclipse Slash settings file (it can't be read).");
  }
  const f = o as Partial<SettingsFile>;
  if (!f || typeof f !== "object" || f.kind !== KIND || !f.settings || typeof f.settings !== "object") throw new SettingsFileError("That file isn't an Eclipse Slash settings file.");
  const sections = (Array.isArray(f.sections) ? f.sections : []).filter((x): x is SectionId => SECTIONS.some((s) => s.id === x));
  return { kind: KIND, v: 1, app: typeof f.app === "string" ? f.app.slice(0, 20) : "?", savedAt: typeof f.savedAt === "number" ? f.savedAt : 0, sections, settings: f.settings };
}

const num = (x: unknown, lo: number, hi: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : undefined);
const bool = (x: unknown) => (typeof x === "boolean" ? x : undefined);

/** One plain field from a file, checked: undefined when it doesn't look right. */
function plainField(k: keyof AppSettings, v: unknown): unknown {
  switch (k) {
    case "uiScale":
      return num(v, 0.8, 1.5);
    case "sfxVolume":
      return num(v, 0, 1);
    case "cacheCapGb":
      return num(v, 1, 2000);
    case "motion":
      return v === "full" || v === "reduced" || v === "off" ? v : undefined;
    case "reduceMotion":
    case "sfx":
    case "introSeen":
    case "swipeHints":
      return bool(v);
    case "keymap":
      return v && typeof v === "object" ? mergeKeymap(v as Record<string, string[]>) : undefined;
    case "obsLayouts": {
      if (!v || typeof v !== "object") return undefined;
      const out: Record<string, ObsLayout> = {};
      for (const [key, l] of Object.entries(v as Record<string, ObsLayout>)) {
        if (!l || typeof l.name !== "string" || !Array.isArray(l.roles) || !Array.isArray(l.include) || !Array.isArray(l.names)) continue;
        out[key] = { name: l.name.slice(0, 40), roles: l.roles, include: l.include.map((x) => x !== false), names: l.names.map((n) => String(n).slice(0, 40)), savedAt: typeof l.savedAt === "number" ? l.savedAt : 0, ...(typeof l.detection === "string" ? { detection: l.detection.slice(0, 40) } : {}) };
      }
      return out;
    }
    case "layouts":
    case "callout":
    case "sfxBoard":
    case "musicBoard":
      return v && typeof v === "object" && !Array.isArray(v) ? v : undefined;
    case "cinematic":
      return v && typeof v === "object" ? cineTravel(v as AppSettings["cinematic"]) : undefined;
    default:
      return undefined;
  }
}

/**
 * The settings after bringing in `chosen` sections from `file`. Sections not chosen stay exactly as they are; the
 * music folder (a path on this PC) is always kept.
 */
export function importSettings(cur: AppSettings, file: SettingsFile, chosen: SectionId[]): AppSettings {
  const next: AppSettings = { ...cur };
  const mine = customOf(cur.custom);
  const theirs = customOf(file.settings.custom);
  const c: Custom = { ...mine };
  for (const id of chosen) {
    const sec = SECTIONS.find((s) => s.id === id);
    if (!sec) continue;
    for (const k of sec.custom) (c as unknown as Record<string, unknown>)[k] = theirs[k];
    if (id === "tags") c.defaults = { ...c.defaults, tags: theirs.defaults.tags };
    if (id === "defaults") c.defaults = { ...theirs.defaults, tags: c.defaults.tags };
    for (const k of sec.plain) {
      const v = plainField(k, (file.settings as Record<string, unknown>)[k]);
      if (v === undefined) continue;
      if (k === "cinematic") next.cinematic = { ...cur.cinematic, ...(v as object) };
      else (next as Record<string, unknown>)[k] = v;
    }
  }
  // A preset or template id that only made sense with the old lists is dropped by customOf.
  next.custom = customOf(c);
  return next;
}
