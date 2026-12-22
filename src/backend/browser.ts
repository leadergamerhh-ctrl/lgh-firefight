/**
 * The web edition's backend: Hayden's own recordings, read in place in the browser. Nothing is uploaded and the
 * files are never changed. Recordings are indexed (MP4 / MKV readers), each OBS track becomes its own playable
 * audio file (slices of the original, no copy), and a worker runs the same analysis the desktop app does. Results
 * live in this browser's IndexedDB so a project reopens without re-reading; recordings themselves have to be picked
 * again after a reload (browsers don't keep file access), and the relink dialog matches them by content.
 */
import { idbDelete, idbGet, idbKeys, idbPut } from "../webmedia/idb";
import { demuxMkv } from "../webmedia/mkv";
import { demuxMp4 } from "../webmedia/mp4";
import { audioMp4 } from "../webmedia/mux";
import { MediaError, blobSource, type Demuxed } from "../webmedia/types";
import type { MediaIn, MediaOut } from "../webmedia/media.worker";
import type { AppSettings, Backend, Job, JobKind, MediaView } from "./types";
import { offerFile, pickFiles, pickProjectFile } from "./web";

const VIDEO_EXT = /\.(mp4|m4v|mov|mkv|webm)$/i;
const ACCEPT = ".mp4,.m4v,.mov,.mkv,.webm,video/mp4,video/x-matroska,video/webm,video/quicktime";
const STORE_FILES = "ff-web-files";
const STORE_SETTINGS = "ff-web-settings";
const MISSING = "blob:missing";
const base = (p: string) => p.split(/[\\/]/).pop() || p;

const CONTAINER: Record<Demuxed["container"], string> = { mp4: "mov,mp4,m4a,3gp,3g2,mj2", matroska: "matroska,webm", webm: "matroska,webm" };
const VCODEC: Record<string, string> = { "H.264": "h264", HEVC: "hevc", AV1: "av1", VP9: "vp9", VP8: "vp8" };
const ACODEC: Record<string, string> = { AAC: "aac", Opus: "opus", MP3: "mp3", Vorbis: "vorbis", FLAC: "flac", PCM: "pcm_s16le" };

interface Entry {
  view: MediaView;
  demux: Demuxed | null;
  /** True once every frame is indexed (MKV starts with just its header). */
  indexed: boolean;
  file: File | null;
  urls: Map<string, string>;
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
const u64 = (n: number) => {
  const b = new ArrayBuffer(8);
  new DataView(b).setBigUint64(0, BigInt(Math.max(0, Math.floor(n))), true);
  return new Uint8Array(b);
};

/** Same fingerprint as the desktop app (cache.rs): content id from size + first/last MB, key adds the file time. */
export async function fingerprint(f: Blob & { lastModified?: number }): Promise<{ key: string; contentId: string }> {
  const MB = 1 << 20;
  const sha = async (b: BufferSource) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
  const head = await sha(await f.slice(0, Math.min(MB, f.size)).arrayBuffer());
  const tail = await sha(await f.slice(f.size - Math.min(MB, f.size)).arrayBuffer());
  const c = new Uint8Array(8 + 32 + 32);
  c.set(u64(f.size), 0);
  c.set(head, 8);
  c.set(tail, 40);
  const content = await sha(c);
  const k = new Uint8Array(40);
  k.set(content, 0);
  k.set(u64(f.lastModified ?? 0), 32);
  const key = await sha(k);
  return { key: hex(key.buffer).slice(0, 20), contentId: hex(content.buffer).slice(0, 32) };
}

/** Frame rate from the video's frame times, snapped to the usual recording rates. */
export function fpsOf(d: Demuxed): [number, number] {
  const s = d.video?.samples;
  if (!s || s.n < 2) return [60, 1];
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 0; i < s.n; i++) {
    lo = Math.min(lo, s.ptsMs[i]!);
    hi = Math.max(hi, s.ptsMs[i]!);
  }
  const fps = ((s.n - 1) * 1000) / (hi - lo);
  let best: [number, number] | null = null;
  let err = 0.004;
  for (const [n, dd] of [[24000, 1001], [24, 1], [25, 1], [30000, 1001], [30, 1], [48, 1], [50, 1], [60000, 1001], [60, 1], [72, 1], [90, 1], [100, 1], [120000, 1001], [120, 1], [144, 1], [165, 1], [240, 1]] as const) {
    const e = Math.abs(fps - n / dd) / (n / dd);
    if (e < err) {
      err = e;
      best = [n, dd];
    }
  }
  if (best) return best;
  return [Math.round(fps), 1];
}

function probeOf(d: Demuxed, size: number): MediaView["probe"] {
  const v = d.video;
  return {
    container: CONTAINER[d.container],
    durationMs: d.durationMs,
    size,
    video: v ? { codec: VCODEC[v.format] ?? v.format.toLowerCase(), width: v.width, height: v.height, fpsNum: fpsOf(d)[0], fpsDen: fpsOf(d)[1], pixFmt: "yuv420p" } : null,
    audio: d.audio.map((a, i) => ({ index: i, streamIndex: i + (v ? 1 : 0), codec: ACODEC[a.format] ?? a.format.toLowerCase(), channels: a.channels, sampleRate: a.sampleRate, title: a.title })),
  };
}

/** Does this browser actually show the picture? (Loads the first frame of the file in a hidden player.) */
function canPlay(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    const v = document.createElement("video");
    v.muted = true;
    v.preload = "auto";
    const done = (ok: boolean) => {
      clearTimeout(t);
      v.removeAttribute("src");
      v.load();
      resolve(ok);
    };
    const t = setTimeout(() => done(v.videoWidth > 0), 10000);
    v.addEventListener("loadeddata", () => done(v.videoWidth > 0), { once: true });
    v.addEventListener("error", () => done(false), { once: true });
    v.src = url;
  });
}

function mediaWorker(): Worker {
  return new Worker(new URL("../webmedia/media.worker.ts", import.meta.url), { type: "module" });
}

export function browserBackend(): Backend {
  // ---------------------------------------------------------------- saved projects and settings (this browser only)
  let files: Record<string, string> = {};
  let settings: AppSettings = {};
  try {
    files = JSON.parse(localStorage.getItem(STORE_FILES) ?? "{}") as Record<string, string>;
    settings = JSON.parse(localStorage.getItem(STORE_SETTINGS) ?? "{}") as AppSettings;
  } catch {
    /* storage blocked: projects last until the page closes (and Save hands over the file) */
  }
  const keepFiles = () => {
    try {
      localStorage.setItem(STORE_FILES, JSON.stringify(files));
    } catch {
      /* full or blocked: the downloaded file is the real copy */
    }
  };

  // ---------------------------------------------------------------- recordings picked this session
  const picked = new Map<string, File>();
  const register = (f: File, path = f.name) => {
    let p = path;
    for (let n = 2; picked.has(p) && (picked.get(p)!.size !== f.size || picked.get(p)!.lastModified !== f.lastModified); n++) p = path.replace(/(\.[^.]+)?$/, ` (${n})$1`);
    picked.set(p, f);
    return p;
  };
  const entries = new Map<string, Entry>();
  let openKeys: string[] = [];
  const url = (e: Entry, name: string, data: Blob | ArrayBuffer) => {
    const old = e.urls.get(name);
    if (old) URL.revokeObjectURL(old);
    e.urls.set(name, URL.createObjectURL(data instanceof Blob ? data : new Blob([data])));
  };
  const persist = (e: Entry) => void idbPut(`v/${e.view.key}`, { ...e.view, offline: false, done: { ...e.view.done, playable: null, audio: [] } });

  /** Each OBS track as its own playable file. */
  const buildAudio = (e: Entry) => {
    if (!e.file || !e.demux || !e.indexed) return;
    e.view.done.audio = e.demux.audio.map((t, i) => {
      const name = `track_${i}.m4a`;
      try {
        url(e, name, audioMp4(e.file!, t, t.title ?? `Track ${i + 1}`));
        return name;
      } catch {
        return "";
      }
    });
  };
  const attachFile = async (e: Entry, f: File, path: string) => {
    e.file = f;
    e.view.path = path;
    e.view.name = base(path);
    e.view.offline = false;
    const src = URL.createObjectURL(f);
    const old = e.urls.get("__source");
    if (old) URL.revokeObjectURL(old);
    e.urls.set("__source", src);
    buildAudio(e);
    // Whether the browser shows the picture is checked in the background (a first-frame load), not during import.
    push("playable", e.view.key, e.view.name, e.view.probe.durationMs);
  };
  /** Analysis results from this browser's storage, if this recording was analysed before. */
  const loadCached = async (e: Entry) => {
    const key = e.view.key;
    const lanes = await idbGet<ArrayBuffer>(`f/${key}/lanes.bin`);
    if (!lanes) return false;
    url(e, "lanes.bin", lanes);
    for (let i = 0; i < e.view.probe.audio.length; i++) {
      const w = await idbGet<ArrayBuffer>(`f/${key}/wave_${i}.bin`);
      if (w) url(e, `wave_${i}.bin`, w);
    }
    const tj = await idbGet<string>(`f/${key}/thumbs.json`);
    if (tj) {
      url(e, "thumbs.json", new Blob([tj], { type: "application/json" }));
      const n = (JSON.parse(tj) as { sheets: number }).sheets;
      for (let i = 0; i < n; i++) {
        const b = await idbGet<Blob>(`f/${key}/thumbs_${String(i).padStart(3, "0")}.jpg`);
        if (b) url(e, `thumbs_${String(i).padStart(3, "0")}.jpg`, b);
      }
    }
    e.view.done.analysis = true;
    e.view.done.filmstrip = !!tj;
    return true;
  };

  // ---------------------------------------------------------------- jobs (one at a time per worker, like the desktop)
  const jobs: Job[] = [];
  const subs = new Set<(j: Job[]) => void>();
  const emit = () => subs.forEach((f) => f(jobs.map((j) => ({ ...j, status: { ...j.status } }))));
  const workers: Partial<Record<"index" | "analyse", Worker>> = {};
  const handlers = new Map<string, (m: MediaOut) => void>();
  let holding = false;
  const worker = (w: "index" | "analyse") => {
    if (!workers[w]) {
      const wk = mediaWorker();
      wk.onmessage = (ev: MessageEvent<MediaOut>) => handlers.get(ev.data.id)?.(ev.data);
      wk.postMessage({ op: "hold", on: holding } satisfies MediaIn);
      workers[w] = wk;
    }
    return workers[w]!;
  };
  let seq = 0;
  const push = (kind: JobKind, key: string, label: string, mediaMs: number) => {
    const live = jobs.find((j) => j.kind === kind && j.key === key && ["queued", "running", "paused"].includes(j.status.state));
    if (live) return live.id;
    const id = `web${++seq}`;
    jobs.push({ id, kind, key, label, status: { state: "queued" }, progress: 0, mediaMs, speed: null, etaS: null, note: null, result: null });
    emit();
    queueMicrotask(pump);
    return id;
  };
  const running = new Map<string, () => void>();
  const pump = () => {
    for (const lane of ["probe", "index", "analyse"] as const) {
      if ([...running.keys()].some((id) => laneOf(jobs.find((j) => j.id === id)!) === lane)) continue;
      const next = jobs.find((j) => j.status.state === "queued" && laneOf(j) === lane && depsDone(j));
      if (next) void run(next);
    }
  };
  const laneOf = (j: Job) => (j.kind === "analysis" ? "analyse" : j.kind === "playable" ? "probe" : "index");
  const depsDone = (j: Job) => j.kind !== "analysis" || !jobs.some((a) => a.key === j.key && a.kind === "audio" && a.status.state !== "done" && a.status.state !== "failed" && a.status.state !== "cancelled");
  const checkPlayable = async (j: Job, e: Entry) => {
    j.status = { state: "running" };
    emit();
    const ok = await canPlay(e.urls.get("__source") ?? MISSING);
    e.view.done.playable = ok ? "source" : null;
    const fmt = e.demux?.video ? `${e.demux.video.format} video` : "this video";
    j.status = ok ? { state: "done" } : { state: "failed", detail: `This browser can't play ${fmt} in ${e.view.name}. The analysis still works; to watch it here, record in H.264 (or remux to MP4 in OBS), or use the desktop app.` };
    j.progress = ok ? 1 : 0;
    emit();
    pump();
  };
  const run = async (j: Job) => {
    const e = entries.get(j.key);
    if (j.kind === "playable" && e?.file) return checkPlayable(j, e);
    if (!e?.file || !e.demux) {
      j.status = { state: "failed", detail: "The recording isn't available: pick it again (relink) to continue." };
      emit();
      return;
    }
    j.status = { state: "running" };
    j.progress = 0;
    emit();
    const started = performance.now();
    const w = worker(j.kind === "analysis" ? "analyse" : "index");
    const out = await new Promise<MediaOut>((resolve) => {
      handlers.set(j.id, (m) => {
        if (m.type === "progress") {
          j.progress = m.f;
          const el = (performance.now() - started) / 1000;
          j.speed = el > 1 && m.f > 0 ? (m.f * j.mediaMs) / 1000 / el : null;
          j.etaS = el > 2 && m.f > 0.02 ? Math.round((el * (1 - m.f)) / m.f) : null;
          emit();
        } else resolve(m);
      });
      running.set(j.id, () => w.postMessage({ op: "cancel", id: j.id } satisfies MediaIn));
      const msg: MediaIn = j.kind === "analysis" ? { op: "analyse", id: j.id, file: e.file!, demux: e.demux! } : { op: "index", id: j.id, file: e.file!, kind: e.demux!.container === "mp4" ? "mp4" : "mkv" };
      w.postMessage(msg);
    });
    handlers.delete(j.id);
    running.delete(j.id);
    if (out.type === "cancelled") {
      if (j.status.state === "running") j.status = { state: "cancelled" };
    } else if (out.type === "failed") j.status = { state: "failed", detail: out.message };
    else if (out.type === "indexed") {
      e.demux = out.demux;
      e.indexed = true;
      e.view.probe = probeOf(out.demux, e.file.size);
      buildAudio(e);
      void idbPut(`d/${j.key}`, out.demux);
      persist(e);
      j.status = { state: "done" };
    } else if (out.type === "analysed") {
      const r = out.out;
      const key = j.key;
      url(e, "lanes.bin", r.lanes);
      void idbPut(`f/${key}/lanes.bin`, r.lanes);
      r.waves.forEach((w, i) => {
        if (!w) return;
        url(e, `wave_${i}.bin`, w);
        void idbPut(`f/${key}/wave_${i}.bin`, w);
      });
      if (r.thumbs) {
        url(e, "thumbs.json", new Blob([r.thumbs.json], { type: "application/json" }));
        void idbPut(`f/${key}/thumbs.json`, r.thumbs.json);
        r.thumbs.sheets.forEach((b, i) => {
          const n = `thumbs_${String(i).padStart(3, "0")}.jpg`;
          url(e, n, b);
          void idbPut(`f/${key}/${n}`, b);
        });
      }
      e.view.done.analysis = true;
      e.view.done.filmstrip = !!r.thumbs;
      j.note = r.notes.length ? r.notes.join(" ") : null;
      persist(e);
      j.status = { state: "done" };
    }
    j.progress = j.status.state === "done" ? 1 : j.progress;
    j.etaS = null;
    emit();
    pump();
  };

  // ---------------------------------------------------------------- reading a recording
  const open = async (f: File, path: string): Promise<Entry> => {
    const fp = await fingerprint(f);
    const known = entries.get(fp.key);
    if (known) {
      if (!known.file || known.view.offline) await attachFile(known, f, path);
      return known;
    }
    const cachedView = await idbGet<MediaView>(`v/${fp.key}`);
    let demux = await idbGet<Demuxed>(`d/${fp.key}`);
    let indexed = !!demux;
    if (!demux) {
      const src = blobSource(f);
      const head = new Uint8Array(await f.slice(0, 4).arrayBuffer());
      const isMkv = head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
      demux = isMkv ? await demuxMkv(src, { headerOnly: true }) : await demuxMp4(src);
      indexed = !isMkv;
      if (indexed) void idbPut(`d/${fp.key}`, demux);
    }
    if (!demux.video && !demux.audio.length) throw new MediaError(`${base(path)} has no video or audio the app can read.`);
    const view: MediaView = cachedView
      ? { ...cachedView, path, name: base(path), offline: false }
      : { key: fp.key, contentId: fp.contentId, path, name: base(path), probe: probeOf(demux, f.size), done: { playable: null, audio: [], analysis: false, filmstrip: false, proxy: false, proxyChunks: [], proxyEncoder: null }, offline: false };
    const e: Entry = { view, demux, indexed, file: null, urls: new Map() };
    entries.set(fp.key, e);
    await loadCached(e);
    await attachFile(e, f, path);
    persist(e);
    return e;
  };
  // With auto-analyse off (Settings → Defaults) the recording is only indexed for playback; "Analyse" queues the rest.
  let autoAnalyse = true;
  const queueWork = (e: Entry, analyse = autoAnalyse) => {
    const ms = e.view.probe.durationMs;
    if (!e.indexed) push("audio", e.view.key, e.view.name, ms);
    if (analyse && !e.view.done.analysis) push("analysis", e.view.key, e.view.name, ms);
  };
  /** After a pick, quietly reconnects any other offline recordings among the picked files (matched by content). */
  const relinkOthers = async (fresh: string[]) => {
    const offline = [...entries.values()].filter((x) => x.view.offline);
    for (const p of fresh) {
      const f = picked.get(p)!;
      const cand = offline.filter((x) => x.view.probe.size === f.size && !x.file);
      if (!cand.length) continue;
      const fp = await fingerprint(f);
      const e = cand.find((x) => x.view.contentId === fp.contentId);
      if (!e) continue;
      await attachFile(e, f, p);
      queueWork(e);
      // A finished job makes the editor refresh this recording's status.
      jobs.push({ id: `web${++seq}`, kind: "audio", key: e.view.key, label: `Found ${e.view.name}`, status: { state: "done" }, progress: 1, mediaMs: 0, speed: null, etaS: null, note: null, result: null });
      emit();
    }
  };
  let lastPick: string[] = [];

  const copy = (e: Entry): MediaView => ({ ...e.view, done: { ...e.view.done, audio: [...e.view.done.audio] }, probe: { ...e.view.probe } });

  return {
    kind: "browser",
    // No sound folders to read in a browser tab: SFX Board needs the desktop app.
    sfx: null,
    music: null,
    // No songs to read either (no FFmpeg): Cinematic Open needs the desktop app.
    cinematic: null,
    async appInfo() {
      return {
        version: "1.0.0 · browser edition",
        ffmpeg: typeof VideoDecoder !== "undefined" ? "Reads recordings with this browser's own decoders (WebCodecs)" : "This browser has no background video decoder: motion and filmstrips are skipped",
        ffmpegOk: true,
        hasAmf: false,
        mediaBase: "",
        cacheDir: "This browser's storage",
        backupsDir: "Not kept in the browser: Save downloads the project file",
        crashed: null,
        recovery: !!files["__recovery"],
        platform: "web",
      };
    },
    async importMedia(paths, opts) {
      autoAnalyse = opts?.analyse ?? true;
      const media: MediaView[] = [];
      const failed: { path: string; message: string }[] = [];
      const skipped: string[] = [];
      for (const p of paths) {
        const f = picked.get(p);
        if (!f) {
          failed.push({ path: p, message: `Couldn't find ${base(p)}: pick it again.` });
          continue;
        }
        if (!VIDEO_EXT.test(f.name)) {
          skipped.push(p);
          continue;
        }
        try {
          const e = await open(f, p);
          queueWork(e);
          media.push(copy(e));
        } catch (err) {
          const why = err instanceof MediaError ? err.message : `it couldn't be read (${err instanceof Error ? err.message : err}).`;
          failed.push({ path: p, message: err instanceof MediaError ? why : `${base(p)}: ${why}` });
        }
      }
      void relinkOthers(lastPick.filter((p) => !paths.includes(p)));
      return { media, failed, skipped };
    },
    async mediaViews(keys) {
      return keys.map((k) => {
        const e = entries.get(k);
        return e ? copy(e) : null;
      });
    },
    async ensureMedia(key, path, opts) {
      autoAnalyse = opts?.analyse ?? true;
      let e = entries.get(key);
      if (!e) {
        const v = await idbGet<MediaView>(`v/${key}`);
        if (!v) {
          const f = picked.get(path);
          if (!f) return null;
          e = await open(f, path);
          queueWork(e);
          return copy(e);
        }
        const demux = (await idbGet<Demuxed>(`d/${key}`)) ?? null;
        e = { view: { ...v, path, name: base(path), offline: true }, demux, indexed: !!demux, file: null, urls: new Map() };
        entries.set(key, e);
        await loadCached(e);
      }
      const f = picked.get(path);
      if (e.view.offline && f && f.size === e.view.probe.size && (await fingerprint(f)).contentId === e.view.contentId) {
        await attachFile(e, f, path);
        queueWork(e);
      }
      return copy(e);
    },
    async analyseMedia(keys) {
      let n = 0;
      for (const k of keys) {
        const e = entries.get(k);
        if (e && !e.view.offline) {
          queueWork(e, true);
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
      if (action === "cancel" || action === "pause") {
        const stop = running.get(id);
        j.status = { state: action === "cancel" ? "cancelled" : "paused" };
        stop?.();
      }
      if (action === "resume" || action === "retry") {
        if (j.kind === "playable") return;
        j.status = { state: "queued" };
        j.progress = 0;
      }
      emit();
      pump();
    },
    async setPlaying(playing) {
      // Background reading waits while a clip plays, so playback stays smooth.
      holding = playing;
      for (const w of Object.values(workers)) w?.postMessage({ op: "hold", on: playing } satisfies MediaIn);
    },
    async setOpenKeys(keys) {
      openKeys = keys;
    },
    async cacheStats() {
      const est = await navigator.storage?.estimate?.().catch(() => null);
      const keys = await idbKeys();
      return { bytes: est?.usage ?? 0, entries: keys.filter((k) => k.startsWith("v/")).length, free: Math.max(0, (est?.quota ?? 0) - (est?.usage ?? 0)), capBytes: (settings.cacheCapGb ?? 50) * 2 ** 30, dir: "This browser's storage" };
    },
    async checkCacheFolder() {
      throw new Error("The browser edition keeps its cache in this browser's storage.");
    },
    async restartApp() {
      location.reload();
    },
    async cacheClear() {
      const before = (await navigator.storage?.estimate?.().catch(() => null))?.usage ?? 0;
      const keep = new Set(openKeys);
      for (const k of await idbKeys()) {
        const key = k.split("/")[1] ?? "";
        if (!keep.has(key)) await idbDelete(k);
      }
      const after = (await navigator.storage?.estimate?.().catch(() => null))?.usage ?? 0;
      return Math.max(0, before - after);
    },
    async relink(key, path) {
      const e = entries.get(key);
      const f = picked.get(path);
      if (!e || !f) throw new Error("That file isn't available: pick it again.");
      const fp = await fingerprint(f);
      if (fp.contentId !== e.view.contentId) throw new Error(`${base(path)} is a different recording: its content doesn't match the one in this project.`);
      await attachFile(e, f, path);
      queueWork(e);
      void relinkOthers(lastPick.filter((p) => p !== path));
      return copy(e);
    },
    async findRelink(key, folder) {
      const e = entries.get(key);
      if (!e) return null;
      for (const [p, f] of picked) {
        if (!p.startsWith(`${folder}/`) || f.size !== e.view.probe.size) continue;
        if ((await fingerprint(f)).contentId === e.view.contentId) return p;
      }
      return null;
    },
    async pathsExist(paths) {
      return paths.map((p) => picked.has(p) || files[p] !== undefined);
    },
    async projectSave(path, json, manual) {
      if (!/\.(eclipse|firefight)$/i.test(path)) throw new Error("Projects are saved as .eclipse files.");
      files[path] = json;
      keepFiles();
      if (manual) await offerFile(base(path), json);
    },
    async projectOpen(path) {
      const f = files[path];
      if (f === undefined) throw new Error(`Couldn't open ${path}`);
      return f;
    },
    async recoverySave(json) {
      files["__recovery"] = json;
      keepFiles();
    },
    async recoveryRead() {
      return files["__recovery"] ?? null;
    },
    async recoveryClear() {
      delete files["__recovery"];
      keepFiles();
    },
    async backupsList() {
      return [];
    },
    async backupRead(path) {
      return files[path] ?? "";
    },
    async settingsGet() {
      return { ...settings };
    },
    async settingsSet(s) {
      settings = { ...s };
      try {
        localStorage.setItem(STORE_SETTINGS, JSON.stringify(settings));
      } catch {
        /* blocked: settings last for this visit */
      }
    },
    async exportWrite(path, text) {
      await offerFile(base(path), text);
    },
    async exportRemux() {
      throw new Error("MP4 copies need the desktop app: it makes them next to your recordings.");
    },
    async exportRender() {
      throw new Error("Quick render needs the desktop app: it renders with FFmpeg on your PC.");
    },
    async exportWavs() {
      throw new Error("Separate WAV files need the desktop app: it writes them with FFmpeg on your PC.");
    },
    async exportWavSpace() {
      throw new Error("Separate WAV files need the desktop app: it writes them with FFmpeg on your PC.");
    },
    async endSession() {},
    cacheUrl: (key, file) => entries.get(key)?.urls.get(file) ?? MISSING,
    sourceUrl: (key) => entries.get(key)?.urls.get("__source") ?? MISSING,
    async pickMedia() {
      const fs = await pickFiles({ accept: ACCEPT, multiple: true });
      if (!fs) return null;
      lastPick = fs.map((f) => register(f));
      return lastPick;
    },
    audioFiles: false,
    async pickAudio() {
      return null;
    },
    async pickFolder() {
      const fs = await pickFiles({ folder: true });
      if (!fs) return null;
      const vids = fs.filter((f) => VIDEO_EXT.test(f.name));
      const top = (fs[0]?.webkitRelativePath || "folder").split("/")[0]!;
      const folder = `${top}#${++seq}`;
      for (const f of vids) register(f, `${folder}/${f.webkitRelativePath.split("/").slice(1).join("/") || f.name}`);
      return folder;
    },
    async pickProject() {
      const f = await pickProjectFile();
      if (!f) return null;
      if (f.text.startsWith("\u0000")) throw new Error(f.text.slice(1));
      files[f.name] = f.text;
      keepFiles();
      return f.name;
    },
    async saveAs(o) {
      return o.defaultPath ?? o.name;
    },
    async setTitle(t) {
      document.title = t;
    },
    async transcribeStart() {
      throw new Error("Callout's speech-to-text runs on the desktop app's own bundled engine. In the browser edition you can still cut, swipe and export; open the recording in Eclipse Slash for Windows to see its words.");
    },
    async transcriptGet() {
      return null;
    },
    async calloutPrefs() {},
    // The browser edition is the page itself: it's always the newest, and it never asks anywhere for updates.
    async updateCheck() {
      return { status: "unsupported", reason: "The browser edition is always the newest version." };
    },
    async updateInstall() {
      throw new Error("The browser edition is always the newest version.");
    },
    onFileDrop(cb) {
      const over = (e: DragEvent) => {
        if (!e.dataTransfer?.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
      };
      const drop = (e: DragEvent) => {
        const fs = [...(e.dataTransfer?.files ?? [])];
        if (!fs.length) return;
        e.preventDefault();
        lastPick = fs.map((f) => register(f));
        cb(lastPick);
      };
      window.addEventListener("dragover", over);
      window.addEventListener("drop", drop);
      return () => {
        window.removeEventListener("dragover", over);
        window.removeEventListener("drop", drop);
      };
    },
  };
}
