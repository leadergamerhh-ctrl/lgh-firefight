/**
 * Pure helpers that turn "Make it yours" settings into changes: a new project's starting point, track templates,
 * detection presets, export file names, the swipe deck order. Project → Project, so each is one undo step.
 */
import { applyPreset } from "../analysis/presets";
import type { AnalysisSettings } from "../core/types";
import { tracksOf, newTrack, withTracks } from "../tracks/trackTable";
import type { Project } from "../edit/model";
import type { Custom, DetectionPreset, ExportPreset, TrackTemplate } from "./schema";

/**
 * A brand-new project with Hayden's defaults: his tags, target length and a track template — the default one, or
 * `tpl` when he picked one in "New project from template" (null: no template at all).
 */
export function freshProject(p: Project, c: Custom, tpl?: string | null): Project {
  let q = p;
  if (c.defaults.tags) q = { ...q, tags: c.defaults.tags.map((t) => ({ ...t })) };
  if (c.defaults.targetMin * 60_000 !== q.settings.targetRuntimeMs) q = { ...q, settings: { ...q.settings, targetRuntimeMs: Math.round(c.defaults.targetMin * 60_000) } };
  const want = tpl === undefined ? c.tracks.template : tpl;
  const t = c.templates.find((x) => x.id === want);
  if (t) q = applyTemplate(q, t);
  return q;
}

/** "Save track setup as template": Hayden's own tracks (names, colours, order, sync lock, volume), empty. */
export function templateFrom(p: Project, id: string, name: string): TrackTemplate {
  return { id, name, tracks: tracksOf(p).filter((t) => t.kind === "free").map((t) => ({ kind: "free" as const, name: t.name, colour: t.colour, syncLock: t.syncLock, volumeDb: t.volumeDb })) };
}

/**
 * Adds the template's tracks to the project (after the recording tracks), skipping any whose name is already
 * there. Never touches clips or recording tracks.
 */
export function applyTemplate(p: Project, tpl: TrackTemplate): Project {
  const cur = tracksOf(p);
  const taken = new Set(cur.map((t) => t.name.toLowerCase()));
  const add = tpl.tracks.filter((t) => !taken.has(t.name.toLowerCase())).map((t) => ({ ...newTrack("free", t.name, t.colour), syncLock: t.syncLock, volumeDb: t.volumeDb }));
  return add.length ? withTracks(p, [...cur, ...add]) : p;
}

/** A detection preset as analysis settings (keeps the project's calibration; "custom" so the built-ins don't light up). */
export function withDetection(s: AnalysisSettings, d: DetectionPreset): AnalysisSettings {
  return { ...applyPreset(s, "custom"), ...d.s, calibratedDb: s.calibratedDb, preset: "custom" };
}

const pad = (n: number) => String(n).padStart(2, "0");

/** File name (no extension) for an export preset: {project} {date} {time} {preset}. */
export function exportName(pr: Pick<ExportPreset, "pattern" | "name">, project: string, now = new Date()): string {
  const date = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}`;
  const out = pr.pattern.replace(/\{project\}/g, project || "Untitled").replace(/\{date\}/g, date).replace(/\{time\}/g, time).replace(/\{preset\}/g, pr.name);
  return out.replace(/[\\/:*?"<>|]/g, "_").trim() || "Eclipse Slash export";
}

/** The first of `name`, `name (2)`… that isn't in `taken` (so a preset export never replaces an earlier one). */
export function freeFileName(name: string, ext: string, taken: (n: string) => boolean): string {
  if (!taken(`${name}.${ext}`)) return `${name}.${ext}`;
  for (let n = 2; ; n++) if (!taken(`${name} (${n}).${ext}`)) return `${name} (${n}).${ext}`;
}

/** Track ids an export preset leaves out (its `off` names, case-insensitive). */
export function offTracks(p: Project, pr: ExportPreset): string[] {
  const off = new Set(pr.off.map((n) => n.toLowerCase()));
  return tracksOf(p).filter((t) => off.has(t.name.toLowerCase())).map((t) => t.id);
}

/** The swipe deck in Hayden's order. */
export function orderDeck(ids: string[], len: (id: string) => number, order: Custom["swipe"]["order"]): string[] {
  if (order === "timeline") return ids;
  const sign = order === "longest" ? -1 : 1;
  return ids.map((id, i) => ({ id, i, l: len(id) })).sort((a, b) => sign * (a.l - b.l) || a.i - b.i).map((x) => x.id);
}
