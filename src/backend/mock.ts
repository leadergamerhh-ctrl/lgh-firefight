/**
 * In-browser backend for the Playwright UI tests (`npm run build:mock`). Recordings come from `mock-media/`
 * (cache folders made by the real Rust pipeline, see scripts/make-mock-media.sh); jobs run on timers so the status
 * chips walk READING → PLAYABLE → PROXY % → ANALYSING % → READY; saved files and exports stay in memory and are
 * exposed on window.__ff for the tests. Same-origin only: it makes no outside requests either.
 */
import type { AppSettings, Backend, Job, MediaView, TranscribeParams, UpdateInfo, WavItem, WavParams, WavReport } from "./types";
import { isMockSong, mockMusicBackend, type MusicWavJob } from "../musicboard/backend";
import { mockSfxBackend } from "../sfxboard/backend";
import { mockCinematicBackend } from "../cinematic/backend";

interface Fixture {
  view: MediaView;
}

declare global {
  interface Window {
    __ff?: { files: Record<string, string>; exports: Record<string, string>; renders?: unknown[]; wavs?: unknown[]; musicWavs?: unknown[]; gone?: string[]; wavFreeBytes?: number; cardFrames?: Record<string, number>; jobsSpeed: number; pick?: string[]; pickAudio?: string[]; savePath?: string | null; settings: AppSettings; deleted: string[]; speech?: boolean; update?: UpdateInfo; updateChecks?: number; installed?: string; installFails?: string; pickFolder?: string; restarts?: number };
  }
}

export function mockBackend(): Backend {
  const g = (window.__ff ??= { files: {}, exports: {}, jobsSpeed: 1, settings: {}, deleted: [] });
  try {
    g.settings = { ...JSON.parse(localStorage.getItem("ff-mock-settings") ?? "{}"), ...g.settings };
  } catch {
    /* private mode */
  }
  // The cache folder, decided once per start like the desktop app (a new choice takes effect after a restart).
  const CACHE_SUBDIR = "Eclipse Slash cache";
  const DEFAULT_CACHE = "C:\\Users\\Hayden\\AppData\\Local\\LGH Eclipse Slash\\cache";
  const cacheFor = (f: string | undefined) => (f?.trim() ? `${f.trim().replace(/\\$/, "")}\\${CACHE_SUBDIR}` : DEFAULT_CACHE);
  const cacheAtStart = ((): { dir: string; missing: string | null } => {
    const want = cacheFor(g.settings.cacheFolder);
    return want !== DEFAULT_CACHE && /unplugged/i.test(want) ? { dir: DEFAULT_CACHE, missing: want } : { dir: want, missing: null };
  })();
  let fixtures: Record<string, Fixture> | null = null;
  const extra = new Map<string, Fixture>();
  const all = async () => ({ ...(await load()), ...Object.fromEntries(extra) });
  const load = async () => {
    if (fixtures) return fixtures;
    const r = await fetch("mock-media/index.json");
    const list = (await r.json()) as MediaView[];
    fixtures = Object.fromEntries(list.map((v) => [v.path, { view: v }]));
    // Callout's spoken test recording (transcribed by the real engine): only picked when a test asks for it.
    const c = await fetch("mock-media/callout-index.json").catch(() => null);
    if (c?.ok) for (const v of (await c.json()) as MediaView[]) extra.set(v.path, { view: v });
    return fixtures;
  };
  const views = new Map<string, MediaView>();
  const jobs: Job[] = [];
  const subs = new Set<(j: Job[]) => void>();
  const emit = () => subs.forEach((f) => f(jobs.map((j) => ({ ...j }))));
  let timer: number | null = null;
  const tick = () => {
    const running = jobs.filter((j) => j.status.state === "running");
    const queued = jobs.filter((j) => j.status.state === "queued");
    for (const q of queued) if (running.length < 2 && (q.kind !== "analysis" || !jobs.some((a) => a.key === q.key && a.kind === "audio" && a.status.state !== "done"))) {
      q.status = { state: "running" };
      running.push(q);
    }
    for (const j of running) {
      j.progress = Math.min(1, j.progress + 0.25 * g.jobsSpeed);
      j.speed = 12.5;
      j.etaS = Math.round((1 - j.progress) * 4);
      if (j.progress >= 1) {
        j.status = { state: "done" };
        j.etaS = null;
        const v = views.get(j.key);
        const full = [...Object.values(fixtures ?? {}), ...extra.values()].find((f) => f.view.key === j.key)?.view;
        if (v && full) {
          if (j.kind === "playable") v.done.playable = full.done.playable;
          if (j.kind === "audio") v.done.audio = full.done.audio;
          if (j.kind === "analysis") {
            v.done.analysis = true;
            v.done.filmstrip = full.done.filmstrip;
          }
          if (j.kind === "proxy") v.done.proxy = full.done.proxy;
          if (j.kind === "shots") v.done.shots = full.done.shots;
          if (j.kind === "transcribe") {
            // Like the real job: a recording with no talking still gets a transcript, with a note per track.
            v.done.transcript = full.done.transcript ?? "empty";
            j.result = v.done.transcript === "empty" ? "0 words" : "words ready";
          }
        }
        if (j.kind === "remux") j.result = (views.get(j.key)?.path ?? "").replace(/\.mkv$/i, ".mp4");
        if (j.kind === "render") j.result = j.label;
        if (j.kind === "wav") j.result = musicWavs.get(j.id) ?? JSON.stringify(wavReport(wavAsked.get(j.id)!));
      }
    }
    emit();
    if (!jobs.some((j) => j.status.state === "running" || j.status.state === "queued")) {
      if (timer !== null) window.clearInterval(timer);
      timer = null;
    }
  };
  const asked = new Map<string, TranscribeParams>();
  // Separate tracks: what each "wav" job was asked for, and the WAVs already written (for reuse).
  const wavAsked = new Map<string, WavParams>();
  const wavMade = new Set<string>();
  // Music Board's rendered track: its report, ready when the job is done.
  const musicWavs = new Map<string, string>();
  const exportMusicWav = (m: MusicWavJob) => {
    (g.musicWavs ??= []).push(m);
    const id = push("wav", `wav-music-${g.musicWavs.length}`, "Music track: 1 WAV");
    const path = `${m.outDir}${m.outDir.includes("\\") ? "\\" : "/"}${m.fileName}`;
    const made = `${path}|${JSON.stringify(m.music)}`;
    const reused = wavMade.has(made);
    wavMade.add(made);
    musicWavs.set(id, JSON.stringify({ outDir: m.outDir, items: [{ fileName: m.fileName, path, written: !reused, reused, bytes: Math.round(m.music.lenMs * 288), channels: 2, sampleRate: 48000, skipped: null }] }));
    return id;
  };
  const wavBytes = (it: WavItem) => {
    const v = views.get(it.key);
    const ch = v?.probe.audio[it.stream]?.channels ?? 2;
    const rate = v?.probe.audio[it.stream]?.sampleRate ?? 48000;
    const secs = it.frames?.length ? it.frames.reduce((n, [a, b]) => n + (b - a), 0) * ((it.fpsDen ?? 1) / (it.fpsNum ?? 60)) : (v?.probe.durationMs ?? 0) / 1000;
    return Math.ceil(secs * rate) * ch * 3 + 4096;
  };
  const wavReport = (p: WavParams): WavReport => {
    const sep = p.outDir.includes("\\") ? "\\" : "/";
    return {
      outDir: p.outDir,
      items: p.items.map((it) => {
        const v = views.get(it.key);
        const path = `${p.outDir}${sep}${it.fileName}`;
        const a = v?.probe.audio[it.stream];
        if (!v || !a) return { fileName: it.fileName, path, written: false, reused: false, bytes: 0, channels: 0, sampleRate: 0, skipped: v ? `the recording has no audio track ${it.stream + 1}` : "The recording is offline" };
        const id = `${path}|${it.key}|${it.stream}|${JSON.stringify(it.frames ?? null)}`;
        const reused = wavMade.has(id);
        wavMade.add(id);
        return { fileName: it.fileName, path, written: !reused, reused, bytes: wavBytes(it), channels: a.channels, sampleRate: a.sampleRate, skipped: null };
      }),
    };
  };
  const push = (kind: Job["kind"], key: string, label: string) => {
    if (jobs.some((j) => j.kind === kind && j.key === key && ["queued", "running"].includes(j.status.state))) return "";
    const id = `job${jobs.length + 1}`;
    jobs.push({ id, kind, key, label, status: { state: "queued" }, progress: 0, mediaMs: 60000, speed: null, etaS: null, note: null, result: null });
    timer ??= window.setInterval(tick, 300);
    emit();
    return id;
  };
  // Like pipeline::enqueue_with: with `analyse` false only what playback needs is queued.
  const enqueue = (v: MediaView, full: MediaView, analyse = true) => {
    if (!v.done.playable && full.done.playable && full.done.playable !== "source") push("playable", v.key, v.name);
    if (!v.done.audio.length && full.done.audio.length) push("audio", v.key, v.name);
    if (analyse && !v.done.analysis) push("analysis", v.key, v.name);
    if (!v.done.proxy && full.done.proxy) push("proxy", v.key, v.name);
    if (analyse && !v.done.shots && full.done.shots) push("shots", v.key, v.name);
  };
  const saveSettings = () => {
    try {
      localStorage.setItem("ff-mock-settings", JSON.stringify(g.settings));
    } catch {
      /* ignore */
    }
  };
  return {
    kind: "mock",
    sfx: mockSfxBackend(),
    music: mockMusicBackend((key, label) => void push("elims", key, label), exportMusicWav),
    cinematic: mockCinematicBackend(),
    async appInfo() {
      return { version: "1.0.0-mock", ffmpeg: "ffmpeg (mock)", ffmpegOk: true, hasAmf: false, mediaBase: "mock-media", cacheDir: "C:\\Users\\Hayden\\AppData\\Local\\LGH Eclipse Slash\\cache", backupsDir: "C:\\Users\\Hayden\\AppData\\Local\\LGH Eclipse Slash\\backups", crashed: (window as { __ffCrashed?: boolean }).__ffCrashed ? { project: null, startedMs: Date.now() - 60000 } : null, recovery: !!g.files["__recovery"], platform: "windows", ...(g.speech ? { speech: { engineOk: true, accurateOk: true, fastOk: true } } : {}) };
    },
    async importMedia(paths, opts) {
      const fx = await all();
      const media: MediaView[] = [];
      const failed: { path: string; message: string }[] = [];
      for (const p of paths) {
        const f = fx[p];
        if (!f) {
          failed.push({ path: p, message: `Couldn't read ${p}` });
          continue;
        }
        const existing = views.get(f.view.key);
        const v: MediaView = existing ?? { ...f.view, done: { playable: f.view.done.playable === "source" ? "source" : null, audio: [], analysis: false, filmstrip: false, proxy: false, proxyChunks: [], proxyEncoder: null, transcript: null } };
        views.set(v.key, v);
        enqueue(v, f.view, opts?.analyse ?? true);
        media.push({ ...v, done: { ...v.done } });
      }
      return { media, failed, skipped: [] };
    },
    async mediaViews(keys) {
      return keys.map((k) => {
        const v = views.get(k);
        return v ? { ...v, done: { ...v.done } } : null;
      });
    },
    async ensureMedia(key, path) {
      const fx = await all();
      const f = Object.values(fx).find((x) => x.view.key === key) ?? fx[path];
      if (!f) return null;
      if (!views.has(f.view.key)) views.set(f.view.key, { ...f.view, done: { ...f.view.done } });
      return { ...views.get(f.view.key)! };
    },
    async analyseMedia(keys) {
      const fx = await all();
      let n = 0;
      for (const k of keys) {
        const v = views.get(k);
        const full = [...Object.values(fx), ...extra.values()].find((f) => f.view.key === k)?.view;
        if (v && full) {
          enqueue(v, full);
          n++;
        }
      }
      return n;
    },
    async jobs() {
      return jobs.map((j) => ({ ...j }));
    },
    onJobs(cb) {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    async jobAction(id, action) {
      const j = jobs.find((x) => x.id === id);
      if (!j) return;
      if (action === "pause") j.status = { state: "paused" };
      if (action === "resume") j.status = { state: "queued" };
      if (action === "cancel") j.status = { state: "cancelled" };
      if (action === "retry") j.status = { state: "queued" };
      timer ??= window.setInterval(tick, 300);
      emit();
    },
    async setPlaying() {},
    async setOpenKeys() {},
    async cacheStats() {
      // Like paths::cache_dir: decided once per run; a picked folder on a drive that's gone falls back to the default.
      const want = cacheFor(g.settings.cacheFolder);
      const missing = cacheAtStart.missing;
      return { bytes: 1.2e9, entries: views.size, free: 220e9, capBytes: (g.settings.cacheCapGb ?? 50) * 2 ** 30, dir: cacheAtStart.dir, next: want !== cacheAtStart.dir && want !== missing ? want : null, missing };
    },
    async checkCacheFolder(path) {
      if (!/^[A-Za-z]:\\/.test(path) || /unplugged/i.test(path)) throw new Error("That folder isn't there.");
      return { dir: `${path.replace(/\\$/, "")}\\${CACHE_SUBDIR}`, free: 480e9 };
    },
    async restartApp() {
      g.restarts = (g.restarts ?? 0) + 1;
    },
    async cacheClear() {
      return 0;
    },
    async relink(key, path) {
      const v = views.get(key)!;
      v.path = path;
      v.offline = false;
      return { ...v };
    },
    async findRelink() {
      return null;
    },
    async pathsExist(paths) {
      const fx = await all();
      return paths.map((p) => !!fx[p] || !!g.files[p] || g.exports[p] !== undefined || (isMockSong(p) && !g.gone?.includes(p)));
    },
    async projectSave(path, json) {
      if (!/\.(eclipse|firefight)$/i.test(path)) throw new Error("Projects are saved as .eclipse files.");
      g.files[path] = json;
    },
    async projectOpen(path) {
      const f = g.files[path];
      if (f === undefined) throw new Error(`Couldn't open ${path}`);
      return f;
    },
    async recoverySave(json) {
      g.files["__recovery"] = json;
    },
    async recoveryRead() {
      return g.files["__recovery"] ?? null;
    },
    async recoveryClear() {
      delete g.files["__recovery"];
    },
    async backupsList() {
      return [];
    },
    async backupRead(path) {
      return g.files[path] ?? "";
    },
    async settingsGet() {
      return { ...g.settings };
    },
    async settingsSet(s) {
      g.settings = { ...s };
      saveSettings();
    },
    async exportWrite(path, text) {
      g.exports[path] = text;
    },
    async exportWriteBytes(path, data) {
      if (!path.includes(" - Cinematic Open") || !/\.png$/i.test(path)) throw new Error("Only Cinematic Open's own files.");
      // Kept as a short description (the tests check the PNG signature and size).
      g.exports[path] = `binary ${data.length} bytes, starts ${Array.from(data.slice(0, 8)).join(",")}`;
    },
    async cardFrame(set, index, data) {
      if (!/^[0-9a-f]{8,40}$/.test(set) || !Array.from(data.slice(0, 4)).every((b, i) => b === [137, 80, 78, 71][i])) throw new Error("Bad card frame.");
      const f = (g.cardFrames ??= {});
      f[set] = Math.max(f[set] ?? 0, index + 1);
    },
    async exportRemux(key) {
      return push("remux", key, `MP4 copy of ${views.get(key)?.name ?? key}`);
    },
    async exportWavs(p) {
      // Like the real job: every WAV written (or reused when the same one was asked for before), into outDir.
      (g.wavs ??= []).push(p);
      const id = push("wav", `wav-${(g.wavs as unknown[]).length}`, `Separate tracks: ${p.items.length} WAV${p.items.length === 1 ? "" : "s"}`);
      wavAsked.set(id, p);
      return id;
    },
    async exportWavSpace(p) {
      return { needBytes: p.items.reduce((n, it) => n + wavBytes(it), 0), freeBytes: g.wavFreeBytes ?? 500e9, spareBytes: 256 * 1024 * 1024 };
    },
    async exportRender(p) {
      // Cinematic Open's effect clips each get their own job (keyed by their file); the quick render stays one job.
      (g.renders ??= []).push(p);
      return push("render", p.reuse ? p.out : "render", p.out);
    },
    async endSession() {},
    cacheUrl: (key, file) => `mock-media/${key}/${file}`,
    sourceUrl: (key) => `mock-media/${key}/source.mp4`,
    async pickMedia() {
      const fx = await load();
      return g.pick ?? Object.keys(fx);
    },
    audioFiles: true,
    async pickAudio() {
      await load();
      return g.pickAudio ?? [...extra.keys()].filter((k) => /\.(wav|mp3|m4a|aac|flac|ogg)$/i.test(k));
    },
    async pickFolder() {
      return g.pickFolder ?? "E:\\VIDEO DIRECTOR\\Recordings";
    },
    async pickProject() {
      return Object.keys(g.files).find((f) => /\.(eclipse|firefight)$/.test(f)) ?? null;
    },
    async saveAs(o) {
      return g.savePath !== undefined ? g.savePath : `E:\\VIDEO DIRECTOR\\Exports\\${o.defaultPath ?? "Eclipse Slash"}`;
    },
    async setTitle(t) {
      document.title = t;
    },
    async transcribeStart(key, params) {
      if (!g.speech) throw new Error("Speech model missing, reinstall Eclipse Slash");
      if (!params.tracks.length) throw new Error("No voice tracks to transcribe.");
      asked.set(key, params);
      return push("transcribe", key, `Words: ${views.get(key)?.name ?? key}`);
    },
    async transcriptGet(key) {
      const v = views.get(key);
      if (!v?.done.transcript) return null;
      if (v.done.transcript === "empty") {
        const tracks = (asked.get(key)?.tracks ?? []).map((t) => ({ index: t.index, role: t.role, words: [], note: "No talking found on this track", speechMs: 0, droppedNoVoice: 0, droppedRepeats: 0, droppedAbsurd: 0 }));
        return { version: 1, mediaId: key, model: asked.get(key)?.model ?? "accurate", device: "cpu", tracks, seconds: 0, mediaMs: v.probe.durationMs };
      }
      const r = await fetch(`mock-media/${key}/transcript.json`);
      return r.ok ? r.json() : null;
    },
    async calloutPrefs() {},
    // Updates: UI tests set __ff.update to what the "installers page" says; the install counts up like a download.
    async updateCheck() {
      g.updateChecks = (g.updateChecks ?? 0) + 1;
      await new Promise((r) => setTimeout(r, 50));
      return g.update ?? { status: "latest", current: "1.0.0-mock" };
    },
    async updateInstall(onProgress) {
      const u = g.update;
      if (!u || u.status !== "available" || !u.canInstall) throw new Error("This copy of Eclipse Slash can't update itself.");
      const total = 300 * 2 ** 20;
      for (let got = 0; got <= total; got += total / 10) {
        await new Promise((r) => setTimeout(r, 40));
        onProgress({ got, total, stage: "downloading" });
      }
      if (g.installFails) throw new Error(g.installFails);
      onProgress({ got: total, total, stage: "installing" });
      g.installed = u.version;
    },
    onFileDrop() {
      return () => {};
    },
  };
}
