/**
 * The app store: the project (with undo history), recordings and their processing state, jobs, analysis, dialogs,
 * toasts and preferences. Edits go through `edit(op, label)`, so every change is one undo step.
 */
import { noteHandEdits, tidyMusic } from "../musicboard/track";
import { followRipple } from "../sfxboard/drag/ripple";
import { explain, problemText } from "./problem";
import { create } from "zustand";
import { NO_FILTER, type ClipFilter } from "../edit/filter";
import { applyPreset } from "../analysis/presets";
import { layoutKey } from "../analysis/roles";
import { applyChoice, type TrackChoice } from "../tracks/apply";
import { guessLayout, saveLayout } from "../tracks/layouts";
import { missingStreams, nameFor, streamLabel, syncTable } from "../tracks/trackTable";
import { syncLock } from "../tracks/syncLock";
import { withLaneStart } from "../tracks/sfxSlot";
import { placeAudio } from "../tracks/importAudio";
import { edgeProblem, safeEdge, type EdgeCtx } from "../analysis/edges";
import { backend, type AppInfo, type AppSettings, type Job, type MediaView, type RecentInfo } from "../backend";
import type { AnalysisSettings, PresetId, Role, Segment } from "../core/types";
import { commit, redo, replace, start, undo, type History } from "../edit/history";
import { f2ms, fpsValue, hms, layout, ms2f, type AudioFile, type Fps, type Media, type Project } from "../edit/model";
import { addMediaClips, allClips, relabel, runtimeMs, type Problem, type Safety as SafetyFn } from "../edit/ops";
import { thumbAt } from "../ui/thumbs";
import { newProject, parseProject, resolveRelative, serialise } from "../edit/projectfile";
import { classifyIn, sendLanes, lanesLoaded, type Safety } from "./analysis";
import { mergeKeymap, type Keymap } from "./keys";
import { usePlay } from "./playhead";

export type Screen = "intro" | "start" | "editor";
export type Panel = "bin" | "viewer" | "inspector" | "timeline";
export type Tool = "select" | "razor";

export interface Toast {
  id: number;
  text: string;
  kind: "info" | "good" | "warn" | "bad";
  actions?: { label: string; run: () => void }[];
  ttl?: number;
}

/** The sections of Settings (the dialog lists them in its own order). */
export type SettingsTab =
  | "workspaces" | "app" | "tags" | "analysis" | "detection" | "callout" | "swipe" | "tracks" | "exports" | "keys"
  | "defaults" | "cache" | "backup" | "sfx" | "music" | "cinematic" | "updates";

export type Dialog =
  | { kind: "tracks"; keys: string[] }
  | { kind: "auto"; text: string }
  | { kind: "fightCut"; ids: string[]; ripple: boolean; range?: [number, number]; words?: { fights: number; go: () => void } }
  | { kind: "bulk"; bulk: import("../edit/ops").BulkKind; count: number; ms: number }
  | { kind: "settings"; tab?: SettingsTab }
  | { kind: "export" }
  | { kind: "help" }
  | { kind: "palette" }
  | { kind: "calibrate"; key: string }
  | { kind: "relink"; key: string }
  | { kind: "restore"; json: string; from: string }
  | { kind: "rename"; what: "project" | "bin" | "tag" | "marker" | "track"; id?: string; value: string }
  | { kind: "backups" }
  | { kind: "newFromTemplate" }
  | { kind: "details"; what: string; cause: string; step: string; raw: string }
  | { kind: "confirm"; title: string; body: string; ok: string; danger?: boolean; run: () => void };

export interface MediaRt {
  view: MediaView | null;
  reading: boolean;
  error?: string;
  safety?: Safety;
  analysing?: boolean;
  /** Added (or reopened) with auto-analyse off: waits for "Analyse". */
  notAnalysed?: boolean;
  /** Filmstrip: `sheets` JPEG sprite sheets (thumbs_000.jpg, thumbs_001.jpg…) of cols×rows thumbnails at `times` (ms). */
  thumbs?: { times: number[]; sheets: number; cols: number; rows: number; w: number; h: number };
}

export type MotionMode = "full" | "reduced" | "off";

export interface Prefs {
  uiScale: number;
  /** True for Reduced and Off: the canvas and the sound effects read this one. */
  reduceMotion: boolean;
  motion: MotionMode;
  sfx: boolean;
  sfxVolume: number;
  snapping: boolean;
  swipeHints: boolean;
}

interface State {
  screen: Screen;
  info: AppInfo | null;
  settings: AppSettings;
  prefs: Prefs;
  keymap: Keymap;
  h: History | null;
  projectPath: string | null;
  dirty: boolean;
  savedAt: number | null;
  media: Record<string, MediaRt>;
  jobs: Job[];
  jobsOpen: boolean;
  sel: string[];
  tool: Tool;
  zoom: number; // px per second
  scrollX: number;
  /** Vertical scroll of the audio tracks (V1 stays put). */
  scrollY: number;
  /** The timeline track whose header was clicked last (F2 renames it, Delete removes a free one). */
  selTrack: string | null;
  /** Selected clips on Hayden's own audio tracks. */
  aSel: string[];
  maximised: Panel | null;
  hoverPanel: Panel | null;
  inF: number | null;
  outF: number | null;
  binTab: string;
  source: { key: string; inF: number | null; outF: number | null; frame: number } | null;
  monitor: "program" | "source";
  swipe: boolean;
  /** Callout's "Swipe this": a ready deck of clip ids (null: Swipe review builds its own). */
  swipeDeck: string[] | null;
  /** §7: one filter for the bins (hide) and the timeline (dim). */
  filter: ClipFilter;
  toasts: Toast[];
  /** Signature moments: timestamps that restart a one-shot animation (export corona, ruler sweep). */
  moments: { corona: number; sweep: number };
  dialog: Dialog | null;
  preview: { settings: AnalysisSettings; cutMs: number; cutCount: number } | null;
}

/** Callout plugs in here (src/state/callout.ts) without the store importing it. */
export const hooks: { analysed: (key: string) => void; jobDone: (j: Job) => void; attached: (key: string) => void } = { analysed: () => {}, jobDone: () => {}, attached: () => {} };

let toastId = 0;
const DEFAULT_PREFS: Prefs = { uiScale: 1, reduceMotion: false, motion: "full", sfx: true, sfxVolume: 0.6, snapping: true, swipeHints: true };

export const useApp = create<State>(() => ({
  screen: "intro",
  info: null,
  settings: {},
  prefs: DEFAULT_PREFS,
  keymap: mergeKeymap(),
  h: null,
  projectPath: null,
  dirty: false,
  savedAt: null,
  media: {},
  jobs: [],
  jobsOpen: false,
  sel: [],
  tool: "select",
  zoom: 4,
  scrollX: 0,
  scrollY: 0,
  selTrack: null,
  aSel: [],
  maximised: null,
  hoverPanel: null,
  inF: null,
  outF: null,
  binTab: "recordings",
  source: null,
  monitor: "program",
  swipe: false,
  swipeDeck: null,
  filter: NO_FILTER,
  toasts: [],
  moments: { corona: 0, sweep: 0 },
  dialog: null,
  preview: null,
}));

const get = () => useApp.getState();
const set = (p: Partial<State> | ((s: State) => Partial<State>)) => useApp.setState(p);

export const project = (): Project => get().h!.present;
export const mediaOf = (key: string): Media | undefined => get().h?.present.media.find((m) => m.key === key);

// ------------------------------------------------------------------ toasts and dialogs

/** A short celebratory flourish. Skipped when Motion is Reduced or Off. */
export function moment(kind: "corona" | "sweep") {
  if (useApp.getState().prefs.reduceMotion) return;
  useApp.setState((s) => ({ moments: { ...s.moments, [kind]: Date.now() } }));
}

export function toast(text: string, kind: Toast["kind"] = "info", actions?: Toast["actions"], ttl = 5000): number {
  const id = ++toastId;
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, kind, actions, ttl }] }));
  if (ttl > 0) startToastTimer(id, ttl);
  return id;
}

// A toast under the pointer waits (its gold hairline pauses too) and then gets the time it had left.
const toastTimers = new Map<number, { timer: number; left: number; since: number }>();
function startToastTimer(id: number, left: number) {
  toastTimers.set(id, { timer: window.setTimeout(() => dismissToast(id), left), left, since: Date.now() });
}
export function pauseToast(id: number) {
  const t = toastTimers.get(id);
  if (!t) return;
  window.clearTimeout(t.timer);
  t.left = Math.max(800, t.left - (Date.now() - t.since));
}
export function resumeToast(id: number) {
  const t = toastTimers.get(id);
  if (t) startToastTimer(id, t.left);
}
/** A problem in plain English: what happened and what to do, with the raw text one click away under Details. */
export function reportProblem(what: string, err: unknown, ttl = 9000): number {
  const e = explain(err);
  return toast(problemText(what, err), "bad", [{ label: "Details", run: () => openDialog({ kind: "details", what: what.replace(/[.:]?\s*$/, "."), cause: e.cause, step: e.step, raw: e.raw }) }], ttl);
}
export const dismissToast = (id: number) => {
  const t = toastTimers.get(id);
  if (t) window.clearTimeout(t.timer);
  toastTimers.delete(id);
  set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }));
};
export const openDialog = (d: Dialog) => set({ dialog: d });
export const closeDialog = () => set({ dialog: null });

// ------------------------------------------------------------------ editing with history

/** Applies an edit as one undo step. */
export function edit(f: (p: Project) => Project, label: string): boolean {
  const h = get().h;
  if (!h) return false;
  let next = f(h.present);
  if (next === h.present) return false;
  // Music Board: a kept song he changes by hand is his from then on (2.9).
  next = noteHandEdits(h.present, next);
  // Sync lock: Hayden's own audio follows the recordings it was lined up with.
  next = syncLock(h.present, next);
  // Sounds pinned to a timeline time ride ripple edits before them, like markers (2.6 Drag Anywhere, §4.3).
  next = followRipple(h.present, next);
  // 2.8: the first kept sound in a project places the SFX lane where Settings says new projects start it.
  next = withLaneStart(h.present, next, get().settings.sfxBoard?.laneStart);
  next = tidyMusic(next);
  set({ h: commit(h, next, label), dirty: true });
  scheduleAutosave();
  return true;
}

/**
 * Folds a follow-up change into the last undo step (2.6: a dropped card is kept, then moved to where it was dropped;
 * one Ctrl+Z takes both back). Only right after the `edit` it belongs to.
 */
export function amend(f: (p: Project) => Project, label?: string): boolean {
  const h = get().h;
  if (!h || !h.past.length) return false;
  const next = f(h.present);
  if (next === h.present) return false;
  set({ h: { ...replace(h, next), label: label ?? h.label }, dirty: true });
  scheduleAutosave();
  return true;
}

/** Changes the project without an undo step (analysis arriving, roles from the Tracks dialog). */
function quiet(f: (p: Project) => Project) {
  const h = get().h;
  if (!h) return;
  const next = f(h.present);
  if (next === h.present) return;
  set({ h: replace(h, next), dirty: true });
  scheduleAutosave();
}

export function doUndo() {
  const h = get().h;
  if (!h?.past.length) return toast("Nothing to undo.");
  const label = h.label;
  set({ h: undo(h), dirty: true });
  scheduleAutosave();
  toast(`Undid: ${label}`);
}
export function doRedo() {
  const h = get().h;
  if (!h?.future.length) return toast("Nothing to redo.");
  set({ h: redo(h), dirty: true });
  scheduleAutosave();
  toast(`Redid: ${get().h!.label}`);
}

// ------------------------------------------------------------------ safety (safe edges)

export const safety: SafetyFn = (key, srcMs): Problem => {
  const s = get().media[key]?.safety;
  if (!s) return null;
  return edgeProblem(srcMs, ctxOf(s));
};

const ctxOf = (s: Safety): EdgeCtx => ({ durationMs: s.durationMs, hitTimes: s.hitTimes, voice: s.voicePad, active: s.active });

export function nearestSafe(key: string, srcMs: number): number {
  const s = get().media[key]?.safety;
  if (!s) return srcMs;
  return safeEdge(srcMs, 1, ctxOf(s), 30_000).t;
}

// ------------------------------------------------------------------ start-up

export async function boot() {
  const [info, settings] = await Promise.all([backend.appInfo(), backend.settingsGet().catch(() => ({}) as AppSettings)]);
  const sysReduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  const motion: MotionMode = settings.motion ?? ((settings.reduceMotion ?? sysReduce) ? "reduced" : "full");
  const prefs: Prefs = { ...DEFAULT_PREFS, uiScale: settings.uiScale ?? 1, motion, reduceMotion: motion !== "full", sfx: settings.sfx ?? true, sfxVolume: settings.sfxVolume ?? 0.6, swipeHints: settings.swipeHints ?? true };
  set({ info, settings, prefs, keymap: mergeKeymap(settings.keymap) });
  backend.onJobs(onJobs);
  void backend.jobs().then(onJobs);
  if (info.crashed || info.recovery) {
    const json = await backend.recoveryRead().catch(() => null);
    if (json && info.crashed) openDialog({ kind: "restore", json, from: "Eclipse Slash didn't close properly last time." });
  }
}

export async function saveSettings(patch: Partial<AppSettings>) {
  const settings = { ...get().settings, ...patch };
  set({ settings });
  await backend.settingsSet(settings).catch(() => toast("Couldn't save your preferences.", "warn"));
}

export function setPrefs(patch: Partial<Prefs>) {
  const was = get().prefs;
  const next = { ...was, ...patch };
  // Motion and the older Reduce motion switch stay in step: either one can be set.
  if (patch.motion !== undefined) next.reduceMotion = patch.motion !== "full";
  else if (patch.reduceMotion !== undefined) next.motion = patch.reduceMotion ? (was.motion === "full" ? "reduced" : was.motion) : "full";
  const prefs = next;
  set({ prefs });
  void saveSettings({ uiScale: prefs.uiScale, reduceMotion: prefs.reduceMotion, motion: prefs.motion, sfx: prefs.sfx, sfxVolume: prefs.sfxVolume, swipeHints: prefs.swipeHints });
}

export function setKeymap(km: Keymap) {
  set({ keymap: km });
  void saveSettings({ keymap: km });
}

// ------------------------------------------------------------------ projects

function title() {
  const s = get();
  const name = s.h?.present.name ?? "";
  void backend.setTitle(s.h ? `Eclipse Slash — ${s.dirty ? "• " : ""}${name}` : "Eclipse Slash");
}
useApp.subscribe((s, p) => {
  if (s.dirty !== p.dirty || s.h?.present.name !== p.h?.present.name || !!s.h !== !!p.h) title();
});

export function startProject(p: Project, path: string | null) {
  set({ h: start(p), projectPath: path, dirty: false, savedAt: path ? Date.now() : null, screen: "editor", sel: [], media: {}, inF: null, outF: null, source: null, monitor: "program", scrollX: 0 });
  usePlay.getState().set({ frame: 0, playing: false });
  void backend.setOpenKeys(p.media.map((m) => m.key));
  for (const m of p.media) void attachMedia(m, path);
  for (const f of p.audioFiles ?? []) void attachAudio(f, path);
  fitZoomSoon();
}

/** `tpl`: the track template to start with (undefined: Hayden's default one; null: none). */
export function newProjectAction(from?: (p: Project) => Project, tpl?: string | null) {
  const p = projectHooks.fresh(newProject(), tpl);
  startProject(from ? from(p) : p, null);
}

export async function openProjectAt(path: string) {
  try {
    const text = await backend.projectOpen(path);
    const p = parseProject(text);
    startProject(p, path);
    remember(path);
    toast(`Opened ${p.name}.`, "good");
  } catch (e) {
    reportProblem("Couldn't open that project.", e);
  }
}

export async function openProjectDialog() {
  const p = await backend.pickProject();
  if (p) await openProjectAt(p);
}

function remember(path: string) {
  const s = get();
  const recent = [path, ...(s.settings.recent ?? []).filter((x) => x !== path)].slice(0, 8);
  const old = s.settings.recentInfo ?? {};
  const info = s.h ? recentCard(s.h.present, s.media) : null;
  const recentInfo = Object.fromEntries(recent.map((r) => [r, r === path && info && (info.strip.length || !old[r]) ? info : old[r]]).filter((x): x is [string, RecentInfo] => !!x[1]));
  void saveSettings({ recent, recentInfo });
}

/** The start screen's card for a project: name, runtime, counts and a few frames from the cut (fights first). */
export function recentCard(p: Project, media: Record<string, MediaRt>): RecentInfo {
  const cs = allClips(p);
  const pick = cs.filter((c) => c.label === "FIGHT").length >= 5 ? cs.filter((c) => c.label === "FIGHT") : cs;
  const chosen = pick.length <= 5 ? pick : [0, 1, 2, 3, 4].map((k) => pick[Math.round((k * (pick.length - 1)) / 4)]!);
  const strip: RecentInfo["strip"] = [];
  for (const c of chosen) {
    const th = media[c.mediaKey]?.thumbs;
    const m = p.media.find((x) => x.key === c.mediaKey);
    if (!th || !m || !th.times.length) continue;
    const i = thumbAt(th.times, f2ms((c.inF + c.outF) / 2, m.fps));
    const per = th.cols * th.rows;
    strip.push({ key: c.mediaKey, sheet: Math.floor(i / per), cell: i % per, cols: th.cols, rows: th.rows });
  }
  return { name: p.name, at: Date.now(), runtimeMs: runtimeMs(p), clips: cs.length, fights: cs.filter((c) => c.label === "FIGHT").length, strip };
}

export async function save(as = false): Promise<boolean> {
  const s = get();
  if (!s.h) return false;
  let path = s.projectPath;
  if (!path || as) {
    path = await backend.saveAs({ title: "Save project", defaultPath: `${s.h.present.name || "Untitled"}.eclipse`, ext: "eclipse", name: "Eclipse Slash project" });
    if (!path) return false;
    // New projects are .eclipse; a .firefight file Hayden picks keeps its name (never renamed silently).
    if (!/\.(eclipse|firefight)$/i.test(path)) path += ".eclipse";
    const name = path.split(/[\\/]/).pop()!.replace(/\.(eclipse|firefight)$/i, "");
    set({ h: replace(s.h, { ...s.h.present, name }) });
  }
  try {
    await backend.projectSave(path, serialise(get().h!.present, path), true);
    set({ projectPath: path, dirty: false, savedAt: Date.now() });
    remember(path);
    void backend.recoveryClear();
    return true;
  } catch (e) {
    reportProblem("Couldn't save your project.", e);
    return false;
  }
}

let autosaveTimer: number | null = null;
/** How long after the last change autosave runs (Settings → Defaults sets it; 1 s by default). */
export const autosaveDelay = { ms: 1000 };
/** Settings → Defaults, "analyse recordings as soon as they're added" (kept here so the store needn't import settings). */
export const autoAnalyse = { on: true };
/** Hooks for "Make it yours" (src/settings/store.ts) without the store importing it: a new project's starting point. */
export const projectHooks: { fresh: (p: Project, tpl?: string | null) => Project; detection: (presetId: string, cur: AnalysisSettings) => { name: string; s: AnalysisSettings } | null } = { fresh: (p) => p, detection: () => null };

/** Autosave after the last change (1 s unless Hayden chose longer): to the project file (with backups) or recovery. */
export function scheduleAutosave() {
  if (autosaveTimer !== null) window.clearTimeout(autosaveTimer);
  autosaveTimer = window.setTimeout(() => {
    autosaveTimer = null;
    void autosaveNow();
  }, autosaveDelay.ms);
}

export async function autosaveNow() {
  const s = get();
  if (!s.h || !s.dirty) return;
  const json = serialise(s.h.present, s.projectPath);
  try {
    if (s.projectPath) await backend.projectSave(s.projectPath, json);
    else await backend.recoverySave(json);
    if (get().h?.present === s.h.present) set({ dirty: false, savedAt: Date.now() });
  } catch {
    /* a failed autosave is retried on the next change; manual save reports errors */
  }
}

export function restoreFrom(json: string) {
  try {
    const p = parseProject(json);
    startProject(p, null);
    set({ dirty: true });
    toast("Restored your unsaved work. Save it to keep it.", "good", undefined, 8000);
  } catch (e) {
    reportProblem("Couldn't restore that project.", e);
  }
}

// ------------------------------------------------------------------ recordings

export function mediaFromView(v: MediaView, s: Pick<AppSettings, "layouts" | "obsLayouts"> = {}): Media {
  const fps: Fps = v.probe.video ? [v.probe.video.fpsNum, v.probe.video.fpsDen] : [60, 1];
  const tracks = v.probe.audio.map((a, i) => ({ index: i, codec: a.codec, channels: a.channels, title: a.title, ...(a.sampleRate ? { sampleRate: a.sampleRate } : {}) }));
  const g = guessLayout(tracks, s);
  const include = tracks.map((_, i) => g.include?.[i] ?? true);
  return { key: v.key, contentId: v.contentId, path: v.path, name: v.name, durationMs: v.probe.durationMs, fps, width: v.probe.video?.width ?? 1920, height: v.probe.video?.height ?? 1080, container: v.probe.container, videoCodec: v.probe.video?.codec ?? null, tracks, roles: g.roles, rolesHow: g.how, gains: tracks.map(() => 1), include, ...(g.trackNames ? { trackNames: g.trackNames } : {}), addedAt: Date.now() };
}

export async function importPaths(paths: string[]) {
  if (!get().h) newProjectAction();
  if (!paths.length) return;
  const temp = paths.map((p) => `reading:${p}`);
  set((s) => ({ media: { ...s.media, ...Object.fromEntries(temp.map((k) => [k, { view: null, reading: true }])) } }));
  try {
    const analyse = autoAnalyse.on;
    const r = await backend.importMedia(paths, { analyse });
    set((s) => {
      const media = { ...s.media };
      for (const k of temp) delete media[k];
      for (const v of r.media) media[v.key] = { ...media[v.key], view: v, reading: false, notAnalysed: !analyse && !v.done.analysis && !!v.probe.video };
      return { media };
    });
    // Audio files (no picture) dropped or picked with recordings go on Hayden's own tracks.
    const audioOnly = r.media.filter((v) => !v.probe.video && v.probe.audio.length);
    if (audioOnly.length) placeAudio(audioOnly);
    // Hayden's own audio is small and needs its waveform: it's read whatever the auto-analyse setting.
    if (!analyse && audioOnly.length) void backend.analyseMedia(audioOnly.map((v) => v.key));
    r.media = r.media.filter((v) => !audioOnly.includes(v));
    const known = new Set(project().media.map((m) => m.key));
    const added = r.media.filter((v) => !known.has(v.key));
    if (added.length) {
      const ms = added.map((v) => mediaFromView(v, get().settings));
      // Every audio stream of the new recordings goes on a timeline track (old recordings' tracks are left alone).
      edit((p) => syncTable({ ...p, media: [...p.media, ...ms] }, ms.map((m) => m.key)), `Added ${ms.length} recording${ms.length === 1 ? "" : "s"}`);
      void backend.setOpenKeys(project().media.map((m) => m.key));
      // The Tracks dialog only for layouts Firefight hasn't been told to remember (§4).
      const fresh = ms.filter((m) => m.tracks.length > 1 && m.rolesHow !== "remembered");
      if (fresh.length) openDialog({ kind: "tracks", keys: fresh.map((m) => m.key) });
      else if (ms.some((m) => m.rolesHow === "remembered")) toast("Used your remembered track layout. Change it any time from the recording's Tracks button.", "info", undefined, 5000);
      // A detection preset Hayden chose for this OBS layout (Settings → Detection presets) switches on by itself.
      const want = ms.map((m) => get().settings.obsLayouts?.[layoutKey(m.tracks)]?.detection).find((d): d is string => !!d);
      const d = want ? projectHooks.detection(want, project().settings) : null;
      if (d && JSON.stringify(d.s) !== JSON.stringify(project().settings)) {
        await setSettings(d.s, true);
        toast(`Using your “${d.name}” detection preset for this OBS layout.`, "info", undefined, 5000);
      }
      for (const v of added) void maybeAnalyse(v.key);
      if (!analyse && added.some((v) => !v.done.analysis)) toast("Added without analysing (Settings → Defaults). Press Analyse on a recording when you want its clips.", "info", undefined, 6000);
    }
    if (r.failed.length) toast(r.failed.map((f) => f.message).join(" "), "bad", undefined, 9000);
    if (r.skipped.length) toast(`Skipped ${r.skipped.length} file${r.skipped.length === 1 ? "" : "s"} that aren't recordings.`, "warn");
    if (added.length < r.media.length && !added.length) toast("Those recordings are already in this project.");
  } catch (e) {
    set((s) => {
      const media = { ...s.media };
      for (const k of temp) delete media[k];
      return { media };
    });
    reportProblem("Couldn't add those recordings.", e);
  }
}

export async function importDialog() {
  const p = await backend.pickMedia();
  if (p?.length) await importPaths(p);
}

async function attachMedia(m: Media, projectPath: string | null) {
  set((s) => ({ media: { ...s.media, [m.key]: { view: null, reading: true } } }));
  let path = m.path;
  const [exists] = await backend.pathsExist([path]);
  if (!exists && m.relPath && projectPath) {
    const alt = resolveRelative(projectPath, m.relPath);
    const [ok] = await backend.pathsExist([alt]);
    if (ok) path = alt;
  }
  const analyse = autoAnalyse.on;
  const v = await backend.ensureMedia(m.key, path, { analyse }).catch(() => null);
  set((s) => ({ media: { ...s.media, [m.key]: { ...s.media[m.key], notAnalysed: !!v && !analyse && !v.done.analysis && !!v.probe.video, view: v ?? { key: m.key, contentId: m.contentId, path: m.path, name: m.name, probe: { container: m.container, durationMs: m.durationMs, size: 0, video: null, audio: [] }, done: { playable: null, audio: [], analysis: false, filmstrip: false, proxy: false, proxyChunks: [], proxyEncoder: null }, offline: true }, reading: false } } }));
  if (v && v.path !== m.path) quiet((p) => ({ ...p, media: p.media.map((x) => (x.key === m.key ? { ...x, path: v.path } : x)) }));
  if (v) void maybeAnalyse(m.key);
  if (v) hooks.attached(m.key);
}

/** Hayden's own audio files: found again (by path or next to the project) so they play and show waveforms. */
async function attachAudio(f: AudioFile, projectPath: string | null) {
  let path = f.path;
  const [exists] = await backend.pathsExist([path]);
  if (!exists && f.relPath && projectPath) {
    const alt = resolveRelative(projectPath, f.relPath);
    const [ok] = await backend.pathsExist([alt]);
    if (ok) path = alt;
  }
  const v = await backend.ensureMedia(f.key, path).catch(() => null);
  set((s) => ({ media: { ...s.media, [f.key]: { ...s.media[f.key], view: v ?? { key: f.key, contentId: f.contentId, path: f.path, name: f.name, probe: { container: "", durationMs: f.durationMs, size: 0, video: null, audio: [] }, done: { playable: null, audio: [], analysis: false, filmstrip: false, proxy: false, proxyChunks: [], proxyEncoder: null }, offline: true }, reading: false } } }));
}

/** "Analyse" / "Analyse all" (auto-analyse off): queues the analysis for these recordings. */
export async function analyseRecordings(keys: string[]) {
  if (!keys.length) return;
  set((s) => ({ media: Object.fromEntries(Object.entries(s.media).map(([k, v]) => [k, keys.includes(k) ? { ...v, notAnalysed: false } : v])) }));
  try {
    const n = await backend.analyseMedia(keys);
    if (n < keys.length) toast(`${keys.length - n} recording${keys.length - n === 1 ? " is" : "s are"} offline: relink ${keys.length - n === 1 ? "it" : "them"} first.`, "warn");
    else toast(n === 1 ? "Analysing. The clips appear when it's done." : `Analysing ${n} recordings, one at a time.`, "info");
  } catch (e) {
    reportProblem("Couldn't start the analysis.", e);
  }
}

/** Recordings in this project still waiting for "Analyse". */
export function waitingForAnalyse(): string[] {
  const s = get();
  return (s.h?.present.media ?? []).map((m) => m.key).filter((k) => {
    const rt = s.media[k];
    return !!rt?.view && !rt.view.offline && !rt.view.done.analysis && notAnalysedNow(k);
  });
}

function notAnalysedNow(key: string): boolean {
  const s = get();
  const busy = s.jobs.some((j) => j.key === key && j.kind === "analysis" && ["running", "queued", "held", "paused", "failed"].includes(j.status.state));
  return !!s.media[key]?.notAnalysed && !busy;
}

/** Loads a recording's analysis into the worker (once) and classifies it. */
export async function maybeAnalyse(key: string, force = false) {
  const rt = get().media[key];
  const m = mediaOf(key);
  if (!rt?.view?.done.analysis || !m) return;
  if (rt.analysing) return;
  set((s) => ({ media: { ...s.media, [key]: { ...s.media[key]!, analysing: true } } }));
  try {
    if (!lanesLoaded(key)) {
      const r = await fetch(backend.cacheUrl(key, "lanes.bin"));
      if (!r.ok) throw new Error(`analysis file missing (${r.status})`);
      sendLanes(key, await r.arrayBuffer());
      if (rt.view.done.filmstrip)
        void fetch(backend.cacheUrl(key, "thumbs.json"))
          .then((x) => x.json())
          .then((t: MediaRt["thumbs"]) => set((s) => ({ media: { ...s.media, [key]: { ...s.media[key]!, thumbs: t } } })))
          .catch(() => {});
    }
    const p = project();
    const { segments, safety: sf } = await classifyIn(key, m.roles, p.settings, fpsValue(m.fps));
    set((s) => ({ media: { ...s.media, [key]: { ...s.media[key]!, safety: sf, analysing: false } } }));
    applySegments(key, segments, force);
    dropUnreadable(key, sf?.bad ?? []);
    hooks.analysed(key);
  } catch (e) {
    set((s) => ({ media: { ...s.media, [key]: { ...s.media[key]!, analysing: false, error: String(e) } } }));
    toast(`Couldn't load the analysis for ${m.name}.`, "bad");
  }
}

function applySegments(key: string, segs: Segment[], asStep: boolean) {
  const p = project();
  const onTimeline = allClips(p).some((c) => c.mediaKey === key) || p.cutPile.some((e) => e.clip.mediaKey === key);
  const f = (q: Project) => (onTimeline ? relabel(q, key, segs) : addMediaClips({ ...q, segments: { ...q.segments, [key]: segs } }, key));
  if (asStep) edit(f, "Re-labelled clips");
  else quiet(f);
  if (!onTimeline) fitZoomSoon();
}

/** Re-runs classification for every recording (settings or roles changed) as one undo step. */
export async function reclassifyAll(label = "Changed analysis settings") {
  const p = project();
  const results = await Promise.all(p.media.filter((m) => get().media[m.key]?.view?.done.analysis && lanesLoaded(m.key)).map(async (m) => ({ m, r: await classifyIn(m.key, m.roles, p.settings, fpsValue(m.fps)) })));
  set((s) => {
    const media = { ...s.media };
    for (const { m, r } of results) media[m.key] = { ...media[m.key]!, safety: r.safety };
    return { media };
  });
  edit((q) => results.reduce((acc, { m, r }) => relabel(acc, m.key, r.segments), q), label);
}

export async function setSettings(patch: Partial<AnalysisSettings>, presetSwitch = false) {
  const cur = project().settings;
  const next: AnalysisSettings = presetSwitch ? { ...cur, ...patch } : { ...cur, ...patch, preset: "preset" in patch ? patch.preset! : "custom" };
  quiet((p) => ({ ...p, settings: next }));
  await reclassifyAll();
}

export async function choosePreset(id: PresetId) {
  quiet((p) => ({ ...p, settings: applyPreset(p.settings, id) }));
  await reclassifyAll(`Preset: ${id}`);
}

/** Live preview for the settings dialog: what would be suggested as cuts with these settings. */
export async function previewSettings(s: AnalysisSettings) {
  const p = project();
  let cutMs = 0;
  let cutCount = 0;
  for (const m of p.media) {
    if (!lanesLoaded(m.key)) continue;
    const r = await classifyIn(m.key, m.roles, s, fpsValue(m.fps), true);
    for (const x of r.segments)
      if (x.label === "DOWNTIME" || x.label === "DEAD_AIR") {
        cutMs += x.endMs - x.startMs;
        cutCount++;
      }
  }
  set({ preview: { settings: s, cutMs, cutCount } });
}

export function setRoles(key: string, roles: Role[], rememberLayout: boolean) {
  const m = mediaOf(key);
  if (!m) return;
  quiet((p) => ({ ...p, media: p.media.map((x) => (x.key === key ? { ...x, roles, rolesHow: "set" as const } : x)) }));
  if (rememberLayout) void saveSettings({ layouts: { ...(get().settings.layouts ?? {}), [layoutKey(m.tracks)]: roles } });
}

/** The Tracks dialog's answer for one recording: roles, included streams, names and target tracks (one undo step). */
export function applyTrackChoice(key: string, c: TrackChoice, saveAs: string | null): boolean {
  const m = mediaOf(key);
  if (!m) return false;
  const rolesChanged = c.roles.join() !== m.roles.join();
  edit((p) => applyChoice(p, key, c), "Changed audio tracks");
  if (saveAs !== null) {
    const names = c.names.map((n, i) => n.trim() || nameFor(m, i));
    void saveSettings({ layouts: { ...(get().settings.layouts ?? {}), [layoutKey(m.tracks)]: c.roles }, obsLayouts: saveLayout(get().settings, m.tracks, { name: saveAs, roles: c.roles, include: c.include, names }) });
  }
  return rolesChanged;
}

/** A stream that couldn't be decoded is left off the timeline (it would only be silence), and Hayden is told. */
function dropUnreadable(key: string, bad: number[]) {
  const m = mediaOf(key);
  const off = m ? bad.filter((i) => i < m.tracks.length && m.include?.[i] !== false) : [];
  if (!m || !off.length) return;
  quiet((p) => syncTable({ ...p, media: p.media.map((x) => (x.key === key ? { ...x, include: x.tracks.map((_, i) => x.include?.[i] !== false && !off.includes(i)) } : x)) }, [key]));
  toast(`${off.map((i) => streamLabel(m, i)).join(", ")} in ${m.name} couldn't be read, so ${off.length === 1 ? "it's" : "they're"} left off the timeline.`, "warn", undefined, 9000);
}

/** Old-project banner: puts every stream that isn't on the timeline yet on a track. */
export function addMissingTracks() {
  const n = missingStreams(project()).length;
  if (!n) return;
  edit((p) => syncTable(p), n === 1 ? "Added the missing audio track" : `Added ${n} missing audio tracks`);
  toast(n === 1 ? "Added it. It's on the timeline and goes to Premiere." : `Added them. All ${n} are on the timeline and go to Premiere.`, "good");
}

export async function reclassifyMedia(key: string) {
  const m = mediaOf(key);
  if (!m || !lanesLoaded(key)) return;
  const r = await classifyIn(key, m.roles, project().settings, fpsValue(m.fps));
  set((s) => ({ media: { ...s.media, [key]: { ...s.media[key]!, safety: r.safety } } }));
  edit((p) => relabel(p, key, r.segments), "Changed track roles");
}

// ------------------------------------------------------------------ jobs

function onJobs(jobs: Job[]) {
  const prev = get().jobs;
  set({ jobs });
  const finished = jobs.filter((j) => j.status.state === "done" && prev.find((p) => p.id === j.id)?.status.state !== "done");
  const failed = jobs.filter((j) => j.status.state === "failed" && prev.find((p) => p.id === j.id)?.status.state !== "failed");
  // Listening for elims and measuring songs change nothing about a recording's own analysis: labelling its clips again would drop the selection.
  const keys = [...new Set(finished.filter((j) => j.kind !== "elims" && j.kind !== "music").map((j) => j.key).filter((k) => k in get().media))];
  if (keys.length)
    void backend.mediaViews(keys).then((vs) => {
      set((s) => {
        const media = { ...s.media };
        vs.forEach((v, i) => {
          if (v) media[keys[i]!] = { ...media[keys[i]!]!, view: v };
        });
        return { media };
      });
      for (const k of keys) void maybeAnalyse(k);
    });
  for (const j of finished) {
    if (j.kind === "remux" && j.result) {
      quiet((p) => ({ ...p, media: p.media.map((m) => (m.key === j.key ? { ...m, mp4Copy: j.result } : m)) }));
      toast(`MP4 copy ready. Saved to ${j.result}`, "good", undefined, 8000);
    }
    if (j.kind === "analysis") moment("sweep");
    if (j.kind === "render" && j.result) toast(`Render finished. Saved to ${j.result}`, "good", undefined, 8000);
    hooks.jobDone(j);
  }
  for (const j of failed) reportProblem(`${j.label} didn't finish.`, "detail" in j.status ? j.status.detail : "");
}

// ------------------------------------------------------------------ view helpers

export function fitZoom() {
  const p = get().h?.present;
  if (!p) return;
  const L = layout(p);
  const total = L.length ? L[L.length - 1]!.end : 0;
  const w = (document.querySelector("[data-timeline]")?.clientWidth ?? 1200) - 120;
  const secs = Math.max(10, total / fpsValue(p.seq.fps));
  set({ zoom: Math.max(0.02, Math.min(400, w / secs)), scrollX: 0 });
}
function fitZoomSoon() {
  window.setTimeout(fitZoom, 50);
}

export const seqMs = (frame: number) => f2ms(frame, project().seq.fps);
export const seqFrame = (ms: number) => ms2f(ms, project().seq.fps);
export { hms };

/** Plain chip text for a recording's processing state. */
export function chips(key: string): { text: string; tone: "busy" | "ok" | "bad" | "dim"; pct?: number }[] {
  const s = get();
  const rt = s.media[key];
  if (!rt) return [];
  if (rt.reading || !rt.view) return [{ text: "READING", tone: "busy" }];
  if (rt.view.offline) return [{ text: "OFFLINE", tone: "bad" }];
  const out: ReturnType<typeof chips> = [];
  const job = (k: Job["kind"]) => s.jobs.find((j) => j.key === key && j.kind === k && ["running", "queued", "held", "paused"].includes(j.status.state));
  const d = rt.view.done;
  const ready = d.analysis && (d.proxy || !!d.playable || !rt.view.probe.video);
  const pj = job("proxy");
  if (pj) out.push({ text: pj.status.state === "held" ? "PROXY · waiting" : pj.status.state === "paused" ? "PROXY · paused" : `PROXY ${Math.round(pj.progress * 100)}%`, tone: "busy", pct: pj.progress });
  // With auto-analyse off the track audio is still read (playback needs it), shown as AUDIO, not ANALYSING.
  const aj = rt.notAnalysed && !job("analysis") ? undefined : (job("analysis") ?? job("audio"));
  const audioOnlyJob = aj ? undefined : job("audio");
  if (aj) out.push({ text: `ANALYSING ${Math.round((aj.kind === "audio" ? aj.progress * 0.2 : 0.2 + aj.progress * 0.8) * 100)}%`, tone: "busy", pct: aj.progress });
  if (audioOnlyJob) out.push({ text: `AUDIO ${Math.round(audioOnlyJob.progress * 100)}%`, tone: "busy", pct: audioOnlyJob.progress });
  // The shot finder is optional: a recording it can't read is skipped (listed in Cinematic Open), not a PROBLEM.
  const failed = s.jobs.find((j) => j.key === key && j.status.state === "failed" && j.kind !== "shots");
  if (failed) out.push({ text: "PROBLEM", tone: "bad" });
  if (rt.notAnalysed && !d.analysis && !aj && !failed) out.push({ text: "NOT ANALYSED", tone: "dim" });
  if (ready && !pj && !aj && !failed) out.unshift({ text: "READY", tone: "ok" });
  else if (d.playable || d.proxy) out.unshift({ text: "PLAYABLE", tone: "ok" });
  return out;
}
