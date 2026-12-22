/** What the interface needs from the desktop side. The real one talks to Rust; the mock runs in a browser for tests. */
import type { Role } from "../core/types";
import type { CleanupOpts } from "../callout/core";
import type { Transcript, VoiceTrack } from "../callout/types";

export interface ProbeInfo {
  container: string;
  durationMs: number;
  size: number;
  video: { codec: string; width: number; height: number; fpsNum: number; fpsDen: number; pixFmt: string } | null;
  /** channelLayout / startMs: 2.6+ (FFprobe's layout name; when the stream starts in the file's own timeline, ms). */
  audio: { index: number; streamIndex: number; codec: string; channels: number; sampleRate: number; title: string | null; channelLayout?: string; startMs?: number }[];
}

export interface Done {
  playable: string | null;
  audio: string[];
  analysis: boolean;
  filmstrip: boolean;
  proxy: boolean;
  proxyChunks: number[];
  proxyEncoder: string | null;
  /** Callout: the transcript file in the cache folder, once the words are ready. */
  transcript?: string | null;
  /** Cinematic Open: the shot finder has measured this recording (`shots.json` in the cache folder). */
  shots?: boolean;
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

/** Separate tracks: one WAV to write. The recording by its cache key; `stream` counts audio streams from 0. */
export interface WavItem {
  key: string;
  stream: number;
  /** `<recording>_A<N>_<TrackName>.wav` */
  fileName: string;
  /** null/absent: the whole stream; 0/1: only its left/right channel, as a mono WAV (stereo split into mono tracks). */
  channel?: 0 | 1 | null;
  /** "Only the parts I used": video-frame ranges [start, end) joined one after another; null = the whole stream. */
  frames?: [number, number][] | null;
  fpsNum?: number;
  fpsDen?: number;
}
export interface WavParams {
  outDir: string;
  items: WavItem[];
}
export interface WavResult {
  fileName: string;
  path: string;
  /** Written this time (false when reused from an earlier export, or skipped). */
  written: boolean;
  reused: boolean;
  bytes: number;
  channels: number;
  sampleRate: number;
  /** Why this track has no WAV, in plain English. */
  skipped: string | null;
}
export interface WavReport {
  outDir: string;
  items: WavResult[];
}

export type JobKind = "playable" | "remux" | "audio" | "analysis" | "render" | "proxy" | "transcribe" | "shots" | "wav" | "music" | "elims";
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
  /** Callout: the bundled speech engine and its two models (absent: this edition can't transcribe). */
  speech?: { engineOk: boolean; accurateOk: boolean; fastOk: boolean };
  /** GUI smoke tests only (FIREFIGHT_TEST_PICK / FIREFIGHT_TEST_SAVE_DIR): stand-ins for the native pickers. */
  testPick?: string[] | null;
  testSaveDir?: string | null;
  /** Real-app smoke run: the folder "Choose folder" returns (FIREFIGHT_TEST_FOLDER), instead of the dialog. */
  testFolder?: string | null;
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
  /** The cache folder Hayden picked, when it takes effect at the next start (differs from `dir`). */
  next?: string | null;
  /** A picked cache folder that wasn't there at start (drive unplugged): the default is used meanwhile. */
  missing?: string | null;
}

export interface RenderSegment {
  /** Empty: a black segment with silence (Cinematic Open's cards on their own). */
  key: string;
  inMs: number;
  outMs: number;
  audio: number[];
  /** Cinematic Open: a level per audio stream (dB, same order as `audio`). */
  audioDb?: number[];
  /** Cinematic Open: constant speed (0.5 = half-speed slow motion). */
  speed?: number;
  grade?: string;
  fadeOutMs?: number;
  /** Cinematic Open: "sketch" = pencil drawing on white whose lines fade away. */
  effect?: "sketch" | "behind"; /** Effect "behind": the title PNG that goes between background and character. */ text?: string;
  intensity?: number;
}

/** Cinematic Open's comic-panel page: frames popping in on the beats. */
export interface RenderComic {
  frames: { key: string; ms: number; atMs: number }[];
  durMs: number;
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
  /** Pre-1.2 "Remember this layout": roles only, by layout key. Still read; new saves also go to `obsLayouts`. */
  layouts?: Record<string, Role[]>;
  /** Saved OBS layouts (1.2): named, by layout key; applied automatically to recordings with the same tracks. */
  obsLayouts?: Record<string, ObsLayout>;
  /** Projects where Hayden said "Not now" to the missing-tracks banner (by project id). */
  trackBannerDismissed?: string[];
  recent?: string[];
  /** What the start screen shows on each recent project's card (saved with the project, never read from footage). */
  recentInfo?: Record<string, RecentInfo>;
  uiScale?: number;
  reduceMotion?: boolean | null;
  /** Motion: Full, Reduced (fades only) or Off. Older settings files only have `reduceMotion`. */
  motion?: "full" | "reduced" | "off" | null;
  sfx?: boolean;
  sfxVolume?: number;
  cacheCapGb?: number;
  /** A folder Hayden picked for the cache (Eclipse Slash makes its own "Eclipse Slash cache" folder inside). Empty: the default. */
  cacheFolder?: string;
  introSeen?: boolean;
  swipeHints?: boolean;
  callout?: Partial<CalloutSettings>;
  /** Settings → SFX Board (suggestion rules). The library and the learned taste have their own files. */
  sfxBoard?: Partial<import("../sfxboard/types").SfxPrefs>;
  /** Music Board (2.9): matching, elims, sync, ducking and swipe settings. */
  musicBoard?: Partial<import("../musicboard/prefs").MusicPrefs>;
  /** Settings → Cinematic Open (the music folder and its licence note). */
  cinematic?: { musicFolder?: string; musicLicence?: string; /** Hayden's own styles ("Save my style"). */ styles?: import("../cinematic/styles").Style[]; /** The bumper's channel sting (default "LGH STUDIOS"), reused in every project. */ tagline?: string; /** Episode titles used before (the Recap card suggests them). */ recentTitles?: string[] };
  /** Settings → Updates. */
  updates?: Partial<UpdateSettings>;
  /** "Make it yours" (workspaces, look, labels, presets, templates, defaults): read through settings/migrate.ts. */
  custom?: import("../settings/schema").Custom;
}

/** A saved OBS track layout: what each audio track is, whether it goes on the timeline, and its track name. */
export interface ObsLayout {
  name: string;
  roles: Role[];
  include: boolean[];
  names: string[];
  savedAt: number;
  /** A detection preset (id) to switch to when a recording with this layout is added. */
  detection?: string;
}

/** Updates (DEVLOG 36): Firefight's one use of the internet, which Hayden can switch off. */
export interface UpdateSettings {
  /** Ask the installers page for a newer version when Firefight starts. */
  auto: boolean;
  /** A version Hayden chose to skip: not offered again on start (Check now still shows it). */
  skip: string | null;
  /** When the last check finished (ms). */
  lastCheck: number | null;
}

export type UpdateInfo =
  | { status: "latest"; current: string }
  | { status: "available"; current: string; version: string; notes: string; date: string | null; canInstall: boolean; page: string }
  /** This copy doesn't take updates; nothing was sent. */
  | { status: "unsupported"; reason: string }
  | { status: "failed"; reason: string; detail: string };

export interface UpdateProgress {
  got: number;
  total: number | null;
  stage: "downloading" | "installing";
}

/** Callout preferences (Settings → Callout). */
export interface CalloutSettings {
  /** Transcribe every recording automatically after its analysis. */
  auto: boolean;
  /** "auto": Accurate, unless it measured slower than ×8 real time on this PC (then Fast). */
  model: "auto" | "accurate" | "fast";
  /** The Accurate model's measured speed on this PC (× real time), once known. */
  accurateSpeed: number | null;
  /** Hold speech-to-text while a video is playing in Firefight. */
  pauseWhilePlaying: boolean;
  /** Captions on swipe cards. */
  captions: boolean;
  /** "YOU:" / "PARTY:" before each subtitle line. */
  srtSpeakers: boolean;
  /** The Clean up sheet remembers its last choices. */
  cleanup: CleanupOpts | null;
}

export interface TranscribeParams {
  tracks: { index: number; role: VoiceTrack }[];
  model: "accurate" | "fast";
}

export interface Backend {
  readonly kind: "tauri" | "mock" | "browser";
  /** SFX Board's sound library; null where there are no sound folders to read (the browser edition). */
  readonly sfx: import("../sfxboard/backend").SfxBackend | null;
  /** Music Board's music library; null where there are no music folders to read (the browser edition). */
  readonly music: import("../musicboard/backend").MusicBackend | null;
  /** Cinematic Open's music (analysis, Hayden's music folder); null where songs can't be read (the browser edition). */
  readonly cinematic: import("../cinematic/backend").CinematicBackend | null;
  appInfo(): Promise<AppInfo>;
  /** `analyse: false` (Settings → Defaults) queues only what playback needs; `analyseMedia` starts the rest later. */
  importMedia(paths: string[], opts?: { analyse?: boolean }): Promise<{ media: MediaView[]; failed: { path: string; message: string }[]; skipped: string[] }>;
  mediaViews(keys: string[]): Promise<(MediaView | null)[]>;
  ensureMedia(key: string, path: string, opts?: { analyse?: boolean }): Promise<MediaView | null>;
  /** Queues everything still missing (audio, analysis, shots) for these recordings; resolves how many were found. */
  analyseMedia(keys: string[]): Promise<number>;
  jobs(): Promise<Job[]>;
  onJobs(cb: (jobs: Job[]) => void): () => void;
  jobAction(id: string, action: "pause" | "resume" | "cancel" | "retry"): Promise<void>;
  setPlaying(playing: boolean): Promise<void>;
  setOpenKeys(keys: string[]): Promise<void>;
  cacheStats(): Promise<CacheStats>;
  cacheClear(): Promise<number>;
  /** Checks a folder Hayden picked for the cache (it exists, Eclipse Slash can make its own folder in it). */
  checkCacheFolder(path: string): Promise<{ dir: string; free: number }>;
  /** Restarts the app (after a change that needs a fresh start, such as the cache folder). */
  restartApp(): Promise<void>;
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
  /** How many backups to keep per project (Settings → Defaults). Desktop only. */
  backupsKeep?(n: number): Promise<void>;
  settingsGet(): Promise<AppSettings>;
  settingsSet(s: AppSettings): Promise<void>;
  exportWrite(path: string, text: string): Promise<void>;
  /** Cinematic Open's own overlays (PNG cards, captions); the file name must contain " - Cinematic Open". Desktop only. */
  exportWriteBytes?(path: string, data: Uint8Array): Promise<void>;
  /** One drawn frame (PNG) of an animated Cinematic Open card, into the app's cache (`set`: hex). Desktop only. */
  cardFrame?(set: string, index: number, data: Uint8Array): Promise<void>;
  exportRemux(key: string): Promise<string>;
  /** Separate tracks: queue one WAV per audio stream into `outDir` (job kind "wav"; its result is a WavReport as JSON). */
  exportWavs(params: WavParams): Promise<string>;
  /** Separate tracks: bytes the WAVs still to write need (reused ones count nothing) and the free space there. */
  exportWavSpace(params: WavParams): Promise<{ needBytes: number; freeBytes: number; spareBytes: number }>;
  exportRender(params: { out: string; segments: RenderSegment[]; height?: number; fps?: number; letterbox?: boolean; vignette?: number; music?: { key: string; offsetMs: number; db: number; fadeOutMs: number }; /** Music Board's kept songs (quick render). */ boardMusic?: import("../musicboard/exportPlan").MusicWavSpec; comic?: RenderComic; reuse?: boolean; overlays?: { path: string; startMs: number; endMs: number }[]; frames?: { set: string; fps: number; count: number } }): Promise<string>;
  endSession(): Promise<void>;
  /** URL of a file in a recording's cache folder. */
  cacheUrl(key: string, file: string): string;
  /** URL of the original recording (read-only), for direct playback of H.264 MP4. */
  sourceUrl(key: string): string;
  pickMedia(): Promise<string[] | null>;
  /** Music, sound effects, voiceover (WAV, MP3, M4A, AAC, FLAC, OGG). null: cancelled, or this edition can't. */
  pickAudio(): Promise<string[] | null>;
  /** Whether audio files can be imported here (the browser edition can't decode them). */
  readonly audioFiles: boolean;
  pickFolder(): Promise<string | null>;
  pickProject(): Promise<string | null>;
  saveAs(opts: { title: string; defaultPath?: string; ext: string; name: string }): Promise<string | null>;
  setTitle(t: string): Promise<void>;
  /** Callout: queue speech-to-text for a recording (after its analysis). Rejects with a plain-English reason. */
  transcribeStart(key: string, params: TranscribeParams, pauseWhilePlaying: boolean): Promise<string>;
  /** Callout: the finished transcript (null when there is none yet). */
  transcriptGet(key: string): Promise<Transcript | null>;
  calloutPrefs(pauseWhilePlaying: boolean): Promise<void>;
  onFileDrop(cb: (paths: string[]) => void): () => void;
  /** Updates: ask the installers page whether a newer signed version exists. */
  updateCheck(): Promise<UpdateInfo>;
  /** Download the version the last check found, verify its signature and install it (Firefight closes and reopens). */
  updateInstall(onProgress: (p: UpdateProgress) => void): Promise<void>;
}
