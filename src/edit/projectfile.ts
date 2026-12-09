/**
 * The *.firefight file: versioned JSON with migrations. Recordings are stored with their absolute path and a path
 * relative to the project file, so a project folder moved together with its recordings still opens.
 */
import { DEFAULT_SETTINGS } from "../analysis/presets";
import { DEFAULT_TAGS, uid, type Project } from "./model";

export const FORMAT = "lgh-firefight-project";
export const VERSION = 3;

/** Each migration takes version N to N+1. */
const MIGRATIONS: Record<number, (p: Record<string, unknown>) => Record<string, unknown>> = {
  // v1 → v2: tags became editable definitions; settings gained skipShortMs and targetRuntimeMs.
  1: (p) => ({ ...p, tags: p.tags ?? DEFAULT_TAGS, settings: { ...DEFAULT_SETTINGS, ...(p.settings as object) }, version: 2 }),
  // v2 → v3 (Callout): only adds Hayden's word fixes. Nothing else changes; the transcripts live in the cache.
  2: (p) => ({ ...p, wordEdits: p.wordEdits ?? {}, version: 3 }),
};

export function newProject(name = "Untitled"): Project {
  return { version: VERSION, id: uid("p"), name, createdAt: Date.now(), media: [], segments: {}, seq: { fps: [60, 1], items: [], markers: [] }, cutPile: [], bins: defaultBins(), tags: DEFAULT_TAGS.map((t) => ({ ...t })), subclips: [], settings: { ...DEFAULT_SETTINGS }, dontAskFightRipple: false, log: [], wordEdits: {} };
}

export function defaultBins(): Project["bins"] {
  return [
    { id: "recordings", name: "Recordings", kind: "recordings", items: [] },
    { id: "selects", name: "Selects ★", kind: "selects", items: [] },
    { id: "cutpile", name: "Cut pile", kind: "cutpile", items: [] },
  ];
}

function dirOf(p: string) {
  const i = Math.max(p.lastIndexOf("\\"), p.lastIndexOf("/"));
  return i >= 0 ? p.slice(0, i) : "";
}

/** Relative path from the project's folder to a recording ("..\\Recordings\\a.mkv"), or null across drives. */
export function relativePath(projectPath: string, target: string): string | null {
  const sep = projectPath.includes("\\") || target.includes("\\") ? "\\" : "/";
  const a = dirOf(projectPath).split(/[\\/]/).filter(Boolean);
  const b = target.split(/[\\/]/).filter(Boolean);
  if (!a.length || !b.length || a[0]!.toLowerCase() !== b[0]!.toLowerCase()) return null;
  let i = 0;
  while (i < a.length && i < b.length - 1 && a[i]!.toLowerCase() === b[i]!.toLowerCase()) i++;
  return [...new Array<string>(a.length - i).fill(".."), ...b.slice(i)].join(sep);
}

export function resolveRelative(projectPath: string, rel: string): string {
  const sep = projectPath.includes("\\") ? "\\" : "/";
  const parts = dirOf(projectPath).split(/[\\/]/);
  for (const s of rel.split(/[\\/]/)) {
    if (s === "..") parts.pop();
    else if (s && s !== ".") parts.push(s);
  }
  return parts.join(sep);
}

export function serialise(p: Project, projectPath: string | null): string {
  const media = p.media.map((m) => ({ ...m, relPath: projectPath ? relativePath(projectPath, m.path) : (m.relPath ?? null) }));
  return JSON.stringify({ format: FORMAT, savedAt: new Date().toISOString(), ...p, version: VERSION, media });
}

export class ProjectError extends Error {}

export function parseProject(text: string): Project {
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(text) as Record<string, unknown>;
  } catch {
    throw new ProjectError("This file isn't a Firefight project (it isn't readable JSON).");
  }
  if (raw.format !== FORMAT) throw new ProjectError("This file isn't a Firefight project.");
  let v = Number(raw.version) || 1;
  if (v > VERSION) throw new ProjectError(`This project was saved by a newer Firefight (format ${v}). Update Firefight to open it.`);
  while (v < VERSION) {
    raw = MIGRATIONS[v]!(raw);
    v++;
  }
  const p = raw as unknown as Project & { format?: string; savedAt?: string };
  delete p.format;
  delete p.savedAt;
  if (!Array.isArray(p.media) || !p.seq || !Array.isArray(p.seq.items)) throw new ProjectError("This project file is damaged (no timeline). Try a backup.");
  p.bins = p.bins?.length ? p.bins : defaultBins();
  p.cutPile ??= [];
  p.subclips ??= [];
  p.log ??= [];
  p.segments ??= {};
  p.seq.markers ??= [];
  p.wordEdits ??= {};
  return p;
}
