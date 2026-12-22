/**
 * Reads the `custom` section of settings.json (or an imported settings file) into a complete, valid `Custom`.
 * Anything missing or malformed falls back to its default, field by field, so a damaged or older file can never
 * break the app: it just loses the bad field. Versions: 1 is the first; a future v2 adds a step here.
 */
import { LABELS, ROLES, type Label, type Role } from "../core/types";
import { DEFAULT_CLEANUP, type SoftFiller } from "../callout/core";
import { DEFAULT_SETTINGS } from "../analysis/presets";
import { DEFAULT_DIRS, FILTERS, type DirMap, type SwipeAct } from "../swipe/deck";
import {
  BUILT_IN_WORKSPACES,
  CUSTOM_VERSION,
  DEFAULT_CUSTOM,
  DEFAULT_DEFAULTS,
  DEFAULT_LOOK,
  DEFAULT_SWIPE,
  EXTRA_FILES,
  type CleanupPreset,
  type Custom,
  type DetectionPreset,
  type ExportPreset,
  type LabelLook,
  type TemplateTrack,
  type TrackTemplate,
  type WorkspaceLayout,
} from "./schema";
import type { TagDef } from "../edit/model";
import { NEUTRAL } from "../theme/palette";

type O = Record<string, unknown>;
const isObj = (x: unknown): x is O => !!x && typeof x === "object" && !Array.isArray(x);
const str = (x: unknown, max = 60): string | null => (typeof x === "string" && x.trim() ? x.trim().slice(0, max) : null);
const num = (x: unknown, lo: number, hi: number, d: number) => (typeof x === "number" && Number.isFinite(x) ? Math.max(lo, Math.min(hi, x)) : d);
const bool = (x: unknown, d: boolean) => (typeof x === "boolean" ? x : d);
export const isHex = (x: unknown): x is string => typeof x === "string" && /^#[0-9a-fA-F]{6}$/.test(x);
const arr = (x: unknown): unknown[] => (Array.isArray(x) ? x : []);

function workspace(x: unknown): WorkspaceLayout | null {
  if (!isObj(x)) return null;
  const id = str(x.id, 40);
  const name = str(x.name, 32);
  if (!id || !name) return null;
  const tab = x.tab === "callout" || x.tab === "sfx" || x.tab === "music" ? x.tab : "inspector";
  return { id, name, bin: Math.round(num(x.bin, 160, 900, 280)), insp: Math.round(num(x.insp, 160, 1200, 330)), tl: Math.round(num(x.tl, 120, 1400, 300)), tab };
}

/** Built-ins always exist (Hayden may resize them; "Reset to default" puts them back). */
function workspaces(x: unknown): WorkspaceLayout[] {
  const got = arr(x).map(workspace).filter((w): w is WorkspaceLayout => !!w);
  const out: WorkspaceLayout[] = BUILT_IN_WORKSPACES.map((b) => {
    const mine = got.find((w) => w.id === b.id);
    return mine ? { ...mine, name: b.name, builtIn: true } : b;
  });
  for (const w of got) if (!out.some((o) => o.id === w.id)) out.push({ ...w, builtIn: undefined });
  return out.slice(0, 30);
}

function labels(x: unknown): LabelLook {
  const out: LabelLook = {};
  if (!isObj(x)) return out;
  for (const l of LABELS) {
    const v = x[l];
    if (!isObj(v)) continue;
    const name = str(v.name, 20);
    const color = isHex(v.color) ? v.color : null;
    if (name || color) out[l as Label] = { ...(name ? { name } : {}), ...(color ? { color } : {}) };
  }
  return out;
}

export function detectionSettings(x: unknown): DetectionPreset["s"] {
  const o = isObj(x) ? x : {};
  const d = DEFAULT_SETTINGS;
  const sens = o.sensitivity === "low" || o.sensitivity === "high" ? o.sensitivity : o.sensitivity === "medium" ? "medium" : d.sensitivity;
  return {
    sensitivity: sens,
    hitsPerSec: num(o.hitsPerSec, 0.5, 4, d.hitsPerSec),
    mergeMs: num(o.mergeMs, 2000, 20000, d.mergeMs),
    minSegmentMs: num(o.minSegmentMs, 500, 5000, d.minSegmentMs),
    fightLeadMs: num(o.fightLeadMs, 0, 6000, d.fightLeadMs),
    fightTailMs: num(o.fightTailMs, 0, 6000, d.fightTailMs),
    deadAirAfterMs: num(o.deadAirAfterMs, 2000, 15000, d.deadAirAfterMs),
    useMotion: bool(o.useMotion, d.useMotion),
    bleedGuard: bool(o.bleedGuard, d.bleedGuard),
    quietAfterFightDowntimeMs: num(o.quietAfterFightDowntimeMs, 0, 60000, d.quietAfterFightDowntimeMs),
    quietPolicy: o.quietPolicy === "leave" ? "leave" : o.quietPolicy === "keep" ? "keep" : d.quietPolicy,
    unsurePolicy: o.unsurePolicy === "keep" ? "keep" : o.unsurePolicy === "leave" ? "leave" : d.unsurePolicy,
    skipShortMs: num(o.skipShortMs, 0, 60000, d.skipShortMs),
    targetRuntimeMs: num(o.targetRuntimeMs, 3 * 60_000, 30 * 60_000, d.targetRuntimeMs),
  };
}

export function detectionPreset(x: unknown): DetectionPreset | null {
  if (!isObj(x)) return null;
  const id = str(x.id, 40);
  const name = str(x.name, 32);
  return id && name ? { id, name, s: detectionSettings(x.s) } : null;
}

const SOFT: SoftFiller[] = ["like", "youKnow", "iMean", "so", "basically"];
export function cleanupOpts(x: unknown): CleanupPreset["opts"] {
  const o = isObj(x) ? x : {};
  const d = DEFAULT_CLEANUP;
  const soft = isObj(o.soft) ? o.soft : {};
  return {
    pauses: bool(o.pauses, d.pauses),
    pauseMs: num(o.pauseMs, 300, 10000, d.pauseMs),
    pauseMode: o.pauseMode === "remove" ? "remove" : "shorten",
    keepMs: num(o.keepMs, 0, 2000, d.keepMs),
    hard: bool(o.hard, d.hard),
    soft: Object.fromEntries(SOFT.map((k) => [k, bool(soft[k], d.soft[k])])) as CleanupPreset["opts"]["soft"],
    maybe: bool(o.maybe, d.maybe),
    ...(Array.isArray(o.extra) ? { extra: fillerList(o.extra) } : {}),
  };
}

function cleanupPreset(x: unknown): CleanupPreset | null {
  if (!isObj(x)) return null;
  const id = str(x.id, 40);
  const name = str(x.name, 32);
  return id && name ? { id, name, opts: cleanupOpts(x.opts) } : null;
}

/** Single lower-case words, letters/digits/apostrophes only, no repeats. */
export function fillerList(x: unknown): string[] {
  const out: string[] = [];
  for (const w of arr(x)) {
    if (typeof w !== "string") continue;
    const t = w.trim().toLowerCase().replace(/[^\p{L}\p{N}']/gu, "");
    if (t && t.length <= 24 && !out.includes(t)) out.push(t);
  }
  return out.slice(0, 100);
}

function templateTrack(x: unknown): TemplateTrack | null {
  if (!isObj(x)) return null;
  const name = str(x.name, 40);
  if (!name) return null;
  return { kind: x.kind === "source" ? "source" : "free", name, colour: isHex(x.colour) ? x.colour : NEUTRAL, syncLock: bool(x.syncLock, x.kind !== "source"), volumeDb: num(x.volumeDb, -60, 12, 0) };
}

function template(x: unknown): TrackTemplate | null {
  if (!isObj(x)) return null;
  const id = str(x.id, 40);
  const name = str(x.name, 40);
  if (!id || !name) return null;
  return { id, name, tracks: arr(x.tracks).map(templateTrack).filter((t): t is TemplateTrack => !!t).slice(0, 64) };
}

/** Characters Windows can't have in a file name are replaced, so a pattern can never make a bad path. */
export const safePattern = (s: string) => s.replace(/[\\/:*?"<>|]/g, "_").slice(0, 80);

export function exportPreset(x: unknown): ExportPreset | null {
  if (!isObj(x)) return null;
  const id = str(x.id, 40);
  const name = str(x.name, 32);
  if (!id || !name) return null;
  const f = isObj(x.files) ? x.files : {};
  const files = Object.fromEntries(EXTRA_FILES.map((e) => [e.id, bool(f[e.id], e.id === "xml")])) as ExportPreset["files"];
  return {
    id,
    name,
    pattern: safePattern(str(x.pattern, 80) ?? "{project}_{date}_roughcut"),
    folder: str(x.folder, 1000),
    files,
    stereo: x.stereo === "mono" ? "mono" : "stereo",
    skipEmpty: bool(x.skipEmpty, false),
    off: arr(x.off).filter((s): s is string => typeof s === "string" && !!s.trim()).map((s) => s.trim().slice(0, 40)).slice(0, 64),
    height: [480, 720, 1080].includes(x.height as number) ? (x.height as number) : 720,
    ...(x.audio === "wav" || x.audio === "link" ? { audio: x.audio } : {}),
    ...(typeof x.onlyUsed === "boolean" ? { onlyUsed: x.onlyUsed } : {}),
    ...(typeof x.sfxTrack === "boolean" ? { sfxTrack: x.sfxTrack } : {}),
    ...(x.sfxLayout === "overlap" || x.sfxLayout === "kind" || x.sfxLayout === "single" ? { sfxLayout: x.sfxLayout } : {}),
  };
}

function tags(x: unknown): TagDef[] | null {
  if (!Array.isArray(x)) return null;
  const out: TagDef[] = [];
  for (const t of x) {
    if (!isObj(t) || typeof t.id !== "number" || !Number.isInteger(t.id) || t.id < 1) continue;
    const name = str(t.name, 24);
    if (!name || out.some((o) => o.id === t.id)) continue;
    const key = typeof t.key === "number" && Number.isInteger(t.key) && t.key >= 0 && t.key <= 18 ? t.key : undefined;
    out.push({ id: t.id, name, color: isHex(t.color) ? t.color : NEUTRAL, ...(key === undefined ? {} : { key }) });
  }
  return out.length ? out.slice(0, 99) : null;
}

const uniqById = <T extends { id: string }>(xs: (T | null)[]): T[] => {
  const out: T[] = [];
  for (const x of xs) if (x && !out.some((o) => o.id === x.id)) out.push(x);
  return out;
};

/** The complete settings for "Make it yours" from whatever settings.json holds (or nothing). */
export function customOf(raw: unknown): Custom {
  if (!isObj(raw)) return DEFAULT_CUSTOM;
  const v = typeof raw.v === "number" ? raw.v : 1;
  // Newer than this app knows: read what we understand, keep the version so nothing is claimed about the rest.
  const look = isObj(raw.look) ? raw.look : {};
  const sw = isObj(raw.swipe) ? raw.swipe : {};
  const tr = isObj(raw.tracks) ? raw.tracks : {};
  const df = isObj(raw.defaults) ? raw.defaults : {};
  const rc = isObj(tr.roleColours) ? tr.roleColours : {};
  const exports = uniqById(arr(raw.exports).map(exportPreset)).slice(0, 30);
  const templates = uniqById(arr(raw.templates).map(template)).slice(0, 30);
  const up = sw.up === "star" ? "star" : typeof sw.up === "number" && Number.isInteger(sw.up) ? sw.up : DEFAULT_SWIPE.up;
  const dirs = swipeDirs(sw.dirs, up);
  return {
    v: Math.max(CUSTOM_VERSION, v),
    workspaces: workspaces(raw.workspaces),
    look: {
      accent: isHex(look.accent) ? look.accent : null,
      transcriptPx: Math.round(num(look.transcriptPx, 12, 24, DEFAULT_LOOK.transcriptPx)),
      clipThumbs: bool(look.clipThumbs, true),
      clipText: bool(look.clipText, true),
    },
    labels: labels(raw.labels),
    detection: uniqById(arr(raw.detection).map(detectionPreset)).slice(0, 30),
    cleanup: uniqById(arr(raw.cleanup).map(cleanupPreset)).slice(0, 30),
    fillers: fillerList(raw.fillers),
    swipe: {
      up: dirs.up === "star" || typeof dirs.up === "number" ? dirs.up : up,
      dirs,
      card: sw.card === "s" || sw.card === "l" ? sw.card : "m",
      speed: [0.5, 1, 1.5, 2, 3].includes(sw.speed as number) ? (sw.speed as number) : 1,
      deck: FILTERS.some((f) => f.id === sw.deck) ? (sw.deck as Custom["swipe"]["deck"]) : DEFAULT_SWIPE.deck,
      order: sw.order === "longest" || sw.order === "shortest" ? sw.order : "timeline",
    },
    tracks: {
      template: str(tr.template, 40) && templates.some((t) => t.id === tr.template) ? (tr.template as string) : null,
      roleColours: Object.fromEntries(ROLES.filter((r) => isHex(rc[r])).map((r) => [r, rc[r]])) as Partial<Record<Role, string>>,
      syncLock: bool(tr.syncLock, true),
    },
    templates,
    exports,
    defaultExport: typeof raw.defaultExport === "string" && exports.some((e) => e.id === raw.defaultExport) ? raw.defaultExport : null,
    defaults: {
      autosaveSec: [1, 5, 15, 30, 60].includes(df.autosaveSec as number) ? (df.autosaveSec as number) : DEFAULT_DEFAULTS.autosaveSec,
      backups: Math.round(num(df.backups, 3, 100, DEFAULT_DEFAULTS.backups)),
      targetMin: num(df.targetMin, 3, 30, DEFAULT_DEFAULTS.targetMin),
      tags: tags(df.tags),
      autoAnalyse: df.autoAnalyse !== false,
    },
  };
}

const isAct = (x: unknown): x is SwipeAct => x === "keep" || x === "cut" || x === "star" || x === "later" || (typeof x === "number" && Number.isInteger(x) && x >= 1);

/** Each direction's action; a direction that's missing or damaged falls back to its 2.2/2.3 meaning (↑: `up`). */
function swipeDirs(x: unknown, up: "star" | number): DirMap {
  const d = isObj(x) ? x : {};
  const base: DirMap = { ...DEFAULT_DIRS, up };
  return { right: isAct(d.right) ? d.right : base.right, left: isAct(d.left) ? d.left : base.left, up: isAct(d.up) ? d.up : base.up, down: isAct(d.down) ? d.down : base.down };
}
