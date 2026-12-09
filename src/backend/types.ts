/** What the interface needs from the desktop side. The real one talks to Rust; the mock runs in a browser for tests. */
import type { Role } from "../core/types";

export interface ProbeInfo {
  container: string;
  durationMs: number;
  size: number;
  video: { codec: string; width: number; height: number; fpsNum: number; fpsDen: number; pixFmt: string } | null;
  audio: { index: number; streamIndex: number; codec: string; channels: number; sampleRate: number; title: string | null }[];
}

export interface Done {
  playable: string | null;
  audio: string[];
  analysis: boolean;
  filmstrip: boolean;
  proxy: boolean;
  proxyChunks: number[];
  proxyEncoder: string | null;
}

export interface MediaView {
  key: string;
  contentId: string;
  path: string;
  name: string;
  probe: ProbeInfo;
  done: Done;
  offline: boolean;
}

export type JobKind = "playable" | "remux" | "audio" | "analysis" | "render" | "proxy";
export type JobStatus = { state: "queued" | "running" | "paused" | "done" | "cancelled" } | { state: "held" | "failed"; detail: string };

export interface Job {
  id: string;
  kind: JobKind;
  key: string;
  label: string;
  status: JobStatus;
  progress: number;
  mediaMs: number;
  speed: number | null;
  etaS: number | null;
  note: string | null;
  result: string | null;
}

export interface AppInfo {
  version: string;
  ffmpeg: string;
  ffmpegOk: boolean;
  hasAmf: boolean;
  mediaBase: string;
  cacheDir: string;
  backupsDir: string;
  crashed: { project: string | null; startedMs: number } | null;
  recovery: boolean;
  platform: string;
  /** GUI smoke tests only (FIREFIGHT_TEST_PICK / FIREFIGHT_TEST_SAVE_DIR): stand-ins for the native pickers. */
  testPick?: string[] | null;
  testSaveDir?: string | null;
}

export interface Backup {
  path: string;
  name: string;
  project: string;
  savedMs: number;
  size: number;
}

export interface CacheStats {
  bytes: number;
  entries: number;
  free: number;
  capBytes: number;
  dir: string;
}

export interface RenderSegment {
  key: string;
  inMs: number;
  outMs: number;
  audio: number[];
}

export interface RecentInfo {
  name: string;
  at: number;
  runtimeMs: number;
  clips: number;
  fights: number;
  /** Up to five filmstrip frames from the cut (cache sprite cells). */
  strip: { key: string; sheet: number; cell: number; cols: number; rows: number }[];
}

export interface AppSettings {
  keymap?: Record<string, string[]>;
  layouts?: Record<string, Role[]>;
  recent?: string[];
  /** What the start screen shows on each recent project's card (saved with the project, never read from footage). */
  recentInfo?: Record<string, RecentInfo>;
  uiScale?: number;
  reduceMotion?: boolean | null;
  sfx?: boolean;
  sfxVolume?: number;
  cacheCapGb?: number;
  introSeen?: boolean;
  swipeHints?: boolean;
}

export interface Backend {
  readonly kind: "tauri" | "mock" | "browser";
  appInfo(): Promise<AppInfo>;
  importMedia(paths: string[]): Promise<{ media: MediaView[]; failed: { path: string; message: string }[]; skipped: string[] }>;
  mediaViews(keys: string[]): Promise<(MediaView | null)[]>;
  ensureMedia(key: string, path: string): Promise<MediaView | null>;
  jobs(): Promise<Job[]>;
  onJobs(cb: (jobs: Job[]) => void): () => void;
  jobAction(id: string, action: "pause" | "resume" | "cancel" | "retry"): Promise<void>;
  setPlaying(playing: boolean): Promise<void>;
  setOpenKeys(keys: string[]): Promise<void>;
  cacheStats(): Promise<CacheStats>;
  cacheClear(): Promise<number>;
  relink(key: string, path: string): Promise<MediaView>;
  findRelink(key: string, folder: string): Promise<string | null>;
  pathsExist(paths: string[]): Promise<boolean[]>;
  /** `manual`: Hayden pressed Save (the browser edition then hands him the file; autosaves stay quiet). */
  projectSave(path: string, json: string, manual?: boolean): Promise<void>;
  projectOpen(path: string): Promise<string>;
  recoverySave(json: string): Promise<void>;
  recoveryRead(): Promise<string | null>;
  recoveryClear(): Promise<void>;
  backupsList(projectPath: string | null): Promise<Backup[]>;
  backupRead(path: string): Promise<string>;
  settingsGet(): Promise<AppSettings>;
  settingsSet(s: AppSettings): Promise<void>;
  exportWrite(path: string, text: string): Promise<void>;
  exportRemux(key: string): Promise<string>;
  exportRender(params: { out: string; segments: RenderSegment[]; height?: number }): Promise<string>;
  endSession(): Promise<void>;
  /** URL of a file in a recording's cache folder. */
  cacheUrl(key: string, file: string): string;
  /** URL of the original recording (read-only), for direct playback of H.264 MP4. */
  sourceUrl(key: string): string;
  pickMedia(): Promise<string[] | null>;
  pickFolder(): Promise<string | null>;
  pickProject(): Promise<string | null>;
  saveAs(opts: { title: string; defaultPath?: string; ext: string; name: string }): Promise<string | null>;
  setTitle(t: string): Promise<void>;
  onFileDrop(cb: (paths: string[]) => void): () => void;
}
