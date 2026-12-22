/** The real backend: Tauri commands, events and native dialogs. */
import { Channel, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { open, save } from "@tauri-apps/plugin-dialog";
import type { AppInfo, Backend, UpdateProgress } from "./types";
import type { MusicBackend } from "../musicboard/backend";
import type { MusicLibrary } from "../musicboard/types";
import type { SfxBackend } from "../sfxboard/backend";
import type { CinematicBackend, FolderSong, MusicFile, VoiceoverFile } from "../cinematic/backend";
import type { Transcript } from "../callout/types";
import type { LibraryState } from "../sfxboard/types";

const MEDIA_EXTS = ["mkv", "mp4", "mov", "m4v", "flv", "ts", "webm", "avi"];
export const AUDIO_EXTS = ["wav", "mp3", "m4a", "aac", "flac", "ogg"];

export function tauriBackend(): Backend {
  let base = "";
  const ready = invoke<AppInfo>("app_info").then((i) => {
    base = i.mediaBase;
    return i;
  });
  const first = { info: ready as Promise<AppInfo> | null };
  return {
    kind: "tauri",
    music: tauriMusic(),
    sfx: tauriSfx(() => base),
    cinematic: tauriCinematic(() => base, () => ready),
    async appInfo() {
      // The first call returns the start-up info (including the crash flag); later calls ask again.
      if (first.info) {
        const p = first.info;
        first.info = null;
        return p;
      }
      return invoke<AppInfo>("app_info");
    },
    importMedia: (paths, opts) => invoke("import_media", { paths, analyse: opts?.analyse ?? true }),
    mediaViews: (keys) => invoke("media_views", { keys }),
    ensureMedia: (key, path, opts) => invoke("ensure_media", { key, path, analyse: opts?.analyse ?? true }),
    analyseMedia: (keys) => invoke("analyse_media", { keys }),
    jobs: () => invoke("jobs"),
    onJobs(cb) {
      let un: (() => void) | null = null;
      let dead = false;
      void listen<Parameters<typeof cb>[0]>("jobs", (e) => cb(e.payload)).then((u) => (dead ? u() : (un = u)));
      return () => {
        dead = true;
        un?.();
      };
    },
    jobAction: (id, action) => invoke("job_action", { id, action }),
    setPlaying: (playing) => invoke("set_playing", { playing }),
    setOpenKeys: (keys) => invoke("set_open_keys", { keys }),
    cacheStats: () => invoke("cache_stats"),
    cacheClear: () => invoke("cache_clear"),
    checkCacheFolder: (path) => invoke("check_cache_folder", { path }),
    restartApp: () => invoke("restart_app"),
    relink: (key, path) => invoke("relink", { key, path }),
    findRelink: (key, folder) => invoke("find_relink", { key, folder }),
    pathsExist: (paths) => invoke("paths_exist", { paths }),
    projectSave: (path, json) => invoke("project_save", { path, json }),
    projectOpen: (path) => invoke("project_open", { path }),
    recoverySave: (json) => invoke("recovery_save", { json }),
    recoveryRead: () => invoke("recovery_read"),
    recoveryClear: () => invoke("recovery_clear"),
    backupsList: (projectPath) => invoke("backups_list", { projectPath }),
    backupRead: (path) => invoke("backup_read", { path }),
    backupsKeep: (n) => invoke("backups_keep", { n }),
    settingsGet: () => invoke("settings_get"),
    settingsSet: (value) => invoke("settings_set", { value }),
    exportWrite: (path, text) => invoke("export_write", { path, text }),
    exportWriteBytes: (path, data) => invoke("export_write_bytes", { path, data: Array.from(data) }),
    cardFrame: (set, index, data) => invoke("cine_card_frame", { set, index, data: Array.from(data) }),
    exportRemux: (key) => invoke("export_remux", { key }),
    exportWavs: (params) => invoke("export_wavs", { params }),
    exportWavSpace: (params) => invoke("export_wav_space", { params }),
    exportRender: (params) => invoke("export_render", { params }),
    endSession: () => invoke("end_session"),
    cacheUrl: (key, file) => `${base}/c/${key}/${encodeURIComponent(file)}`,
    sourceUrl: (key) => `${base}/s/${key}`,
    async pickMedia() {
      // Smoke runs list a song next to the recording; only recordings go to "Add recordings".
      const t = (await ready).testPick?.filter((p) => !AUDIO_EXTS.includes(p.split(".").pop()!.toLowerCase()));
      if (t?.length) return t;
      const r = await open({ multiple: true, title: "Add recordings", filters: [{ name: "Recordings", extensions: MEDIA_EXTS }] });
      return r === null ? null : Array.isArray(r) ? r : [r];
    },
    audioFiles: true,
    async pickAudio() {
      const t = (await ready).testPick?.filter((p) => AUDIO_EXTS.includes(p.split(".").pop()!.toLowerCase()));
      if (t?.length) return t;
      const r = await open({ multiple: true, title: "Import audio", filters: [{ name: "Audio", extensions: AUDIO_EXTS }] });
      return r === null ? null : Array.isArray(r) ? r : [r];
    },
    async pickFolder() {
      const t = (await ready).testFolder;
      if (t) return t;
      const r = await open({ directory: true, title: "Choose a folder" });
      return typeof r === "string" ? r : null;
    },
    async pickProject() {
      const r = await open({ multiple: false, title: "Open project", filters: [{ name: "Eclipse Slash project", extensions: ["eclipse", "firefight"] }] });
      return typeof r === "string" ? r : null;
    },
    async saveAs(o) {
      const dir = (await ready).testSaveDir;
      if (dir) {
        const name = o.defaultPath?.split(/[\\/]/).pop() || "Eclipse Slash";
        return `${dir}/${name.toLowerCase().endsWith(`.${o.ext}`) ? name : `${name}.${o.ext}`}`;
      }
      const r = await save({ title: o.title, defaultPath: o.defaultPath, filters: [{ name: o.name, extensions: [o.ext] }] });
      return r ?? null;
    },
    setTitle: (t) => getCurrentWindow().setTitle(t),
    transcribeStart: (key, params, pauseWhilePlaying) => invoke("transcribe_start", { key, params, pauseWhilePlaying }),
    transcriptGet: (key) => invoke("transcript_get", { key }),
    calloutPrefs: (pauseWhilePlaying) => invoke("callout_prefs", { pauseWhilePlaying }),
    updateCheck: () => invoke("update_check"),
    updateInstall(onProgress) {
      const progress = new Channel<UpdateProgress>();
      progress.onmessage = onProgress;
      return invoke("update_install", { progress });
    },
    onFileDrop(cb) {
      let un: (() => void) | null = null;
      let dead = false;
      void getCurrentWebview()
        .onDragDropEvent((e) => {
          if (e.payload.type === "drop") cb(e.payload.paths);
        })
        .then((u) => (dead ? u() : (un = u)));
      return () => {
        dead = true;
        un?.();
      };
    },
  };
}

/** Cinematic Open's music through Rust: analysed read-only (cached by file hash), played from the original. */
function tauriCinematic(base: () => string, ready: () => Promise<AppInfo>): CinematicBackend {
  return {
    async pickMusic() {
      const t = (await ready()).testPick?.find((p) => AUDIO_EXTS.includes(p.split(".").pop()!.toLowerCase()));
      if (t) return t;
      const r = await open({ multiple: false, title: "Choose music", filters: [{ name: "Music", extensions: AUDIO_EXTS }] });
      return typeof r === "string" ? r : null;
    },
    music: (path) => invoke<MusicFile>("cine_music", { path }),
    musicFolder: (path) => invoke<FolderSong[]>("cine_music_folder", { path }),
    musicUrl: (m) => `${base()}/s/${m.key}`,
    async pickVoiceover() {
      const t = (await ready()).testPick?.find((p) => AUDIO_EXTS.includes(p.split(".").pop()!.toLowerCase()));
      if (t) return t;
      const r = await open({ multiple: false, title: "Choose your voiceover", filters: [{ name: "Audio", extensions: AUDIO_EXTS }] });
      return typeof r === "string" ? r : null;
    },
    async voiceover(path) {
      const file = await invoke<VoiceoverFile>("cine_voiceover", { path });
      const done = await invoke<Transcript | null>("transcript_get", { key: file.key }).catch(() => null);
      if (done) return { file, job: null };
      const job = await invoke<string>("transcribe_start", { key: file.key, params: { tracks: [{ index: 0, role: "mic" }], model: "accurate" }, pauseWhilePlaying: false });
      return { file, job };
    },
    async voiceoverWords(key) {
      const t = await invoke<Transcript | null>("transcript_get", { key });
      return t ? t.tracks.flatMap((x) => x.words) : null;
    },
  };
}

/** Music Board through Rust: Hayden's music folders are only read; previews come as decoded samples. */
function tauriMusic(): MusicBackend {
  return {
    library: () => invoke<MusicLibrary>("music_library"),
    addFolder: (path, recursive, licence) => invoke("music_add_folder", { path, recursive, licence }),
    updateFolder: (id, patch) => invoke("music_update_folder", { id, recursive: patch.recursive ?? null, licence: patch.licence ?? null }),
    removeFolder: (id) => invoke("music_remove_folder", { id }),
    rescan: (id) => invoke("music_rescan", { id: id ?? null }),
    cancelScan: () => invoke("music_cancel_scan"),
    edit: (hashes, patch) => invoke("music_edit", { hashes, patch }),
    onLibrary(cb) {
      let un: (() => void) | null = null;
      let dead = false;
      void listen<MusicLibrary>("music-library", (e) => cb(e.payload)).then((u) => (dead ? u() : (un = u)));
      return () => {
        dead = true;
        un?.();
      };
    },
    grids: (hashes) => invoke("music_grids", { hashes }),
    exportWav: (params) => invoke("music_export_wav", { params }),
    analysis: (hash) => invoke("music_analysis", { hash }),
    section: (id, from, to) => invoke<ArrayBuffer>("music_section", { id, from, to }),
    dataGet: (name) => invoke("music_data_get", { name }),
    dataSet: (name, value) => invoke("music_data_set", { name, value }),
    elimSounds: () => invoke("elim_sounds"),
    teachElim: (key, track, ms, name) => invoke("elim_teach", { key, track, ms, name }),
    forgetElim: (id) => invoke("elim_forget", { id }),
    notElim: (key, track, ms) => invoke("elim_not", { key, track, ms }),
    elimWav: (id) => invoke<ArrayBuffer>("elim_wav", { id }),
    foundElims: (key, track) => invoke("elim_found", { key, track }),
    findElims: async (key, track, label) => void (await invoke("elim_find", { key, track, label })),
  };
}

/** SFX Board through Rust: the library is read-only on disk; sounds play from the local media server by id. */
function tauriSfx(base: () => string): SfxBackend {
  return {
    library: () => invoke<LibraryState>("sfx_library"),
    addFolder: (path, recursive, licence) => invoke("sfx_add_folder", { path, recursive, licence }),
    updateFolder: (id, patch) => invoke("sfx_update_folder", { id, recursive: patch.recursive ?? null, licence: patch.licence ?? null }),
    removeFolder: (id) => invoke("sfx_remove_folder", { id }),
    rescan: (id) => invoke("sfx_rescan", { id: id ?? null }),
    cancelScan: () => invoke("sfx_cancel_scan"),
    edit: (hashes, patch) => invoke("sfx_edit", { hashes, patch }),
    onLibrary(cb) {
      let un: (() => void) | null = null;
      let dead = false;
      void listen<LibraryState>("sfx-library", (e) => cb(e.payload)).then((u) => (dead ? u() : (un = u)));
      return () => {
        dead = true;
        un?.();
      };
    },
    soundUrl: (id) => `${base()}/x/${encodeURIComponent(id)}`,
    tasteGet: () => invoke("sfx_taste_get"),
    tasteSet: (taste) => invoke("sfx_taste_set", { taste }),
  };
}
