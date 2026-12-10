/**
 * The program player. Two decks (A/B) so a cut plays without a gap: while A plays a clip, B waits on the next
 * clip's first frame. Each deck has a muted video element and one audio element per track (Game / Mic / Party),
 * routed through Web Audio gains; audio is pulled back in sync whenever it drifts more than 40 ms. Seeks while
 * scrubbing are coalesced (only the newest target is sent once the previous seek lands), the playhead follows the
 * real decoded frame with requestVideoFrameCallback, and scrubbing plays 80 ms grains of audio.
 */
import { f2ms, fpsValue, layout, ms2f, type Clip, type Media, type Placed } from "../../edit/model";
import { backend } from "../../backend";
import { usePlay } from "../../state/playhead";
import { useApp, mediaOf } from "../../state/store";
import { audioTracks, videoUrl } from "./sources";
import { NO_TRACKS } from "../../tracks/trackTable";

interface Deck {
  video: HTMLVideoElement;
  audio: HTMLAudioElement[];
  gains: GainNode[];
  clipId: string | null;
  url: string | null;
  audioUrls: string[];
}

const DRIFT_S = 0.04;
const GRAIN_MS = 80;

let ctx: AudioContext | null = null;
let master: GainNode | null = null;
const decks: Deck[] = [];
let active = 0;
let raf = 0;
let reverseTimer = 0;
let gapTimer = 0;
let seekBusy = false;
let seekWant: number | null = null;
let grainTimer = 0;
let volume = 1;

function audioCtx(): AudioContext | null {
  if (ctx) return ctx;
  try {
    ctx = new AudioContext({ latencyHint: "interactive" });
    master = ctx.createGain();
    master.gain.value = volume;
    master.connect(ctx.destination);
  } catch {
    ctx = null;
  }
  return ctx;
}

export function setVolume(v: number) {
  volume = v;
  if (master) master.gain.value = v;
  for (const d of decks) for (const a of d.audio) if (!ctx) a.volume = Math.min(1, v);
}

/** The program monitor hands its two video elements over once mounted. */
export function attach(videos: HTMLVideoElement[]) {
  decks.length = 0;
  for (const v of videos) {
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    if (backend.kind === "tauri") v.crossOrigin = "anonymous";
    decks.push({ video: v, audio: [], gains: [], clipId: null, url: null, audioUrls: [] });
  }
  active = 0;
  void seek(usePlay.getState().frame, true);
}

export function detach() {
  stop();
  for (const d of decks) {
    for (const a of d.audio) {
      a.pause();
      a.src = "";
    }
    d.video.removeAttribute("src");
    d.video.load();
  }
  decks.length = 0;
}

const tracksNow = () => useApp.getState().h?.present.tracks ?? NO_TRACKS;

/** Track volume, mute or solo changed: set every loaded deck's gains without reloading anything. */
export function refreshGains() {
  for (const d of decks) {
    if (!d.clipId) continue;
    const c = placed().find((x) => x.item.kind === "clip" && x.item.clip.id === d.clipId);
    const clip = clipOf(c);
    const m = clip ? mediaOf(clip.mediaKey) : undefined;
    if (m) ensureAudio(d, audioTracks(m, useApp.getState().media[m.key], tracksNow()));
  }
}

function placed(): Placed[] {
  const h = useApp.getState().h;
  return h ? layout(h.present) : [];
}

export function at(frame: number): Placed | undefined {
  return placed().find((x) => x.start <= frame && x.end > frame);
}

function clipOf(p: Placed | undefined): Clip | null {
  return p && p.item.kind === "clip" ? p.item.clip : null;
}

/** Source time (s) for a sequence frame inside a placed clip. */
function srcSec(p: Placed, frame: number, m: Media): number {
  const c = (p.item as { clip: Clip }).clip;
  const seqFps = useApp.getState().h!.present.seq.fps;
  const off = f2ms(frame - p.start, seqFps);
  return (f2ms(c.inF, m.fps) + off) / 1000;
}

function ensureAudio(d: Deck, tracks: { url: string; gain: number }[]) {
  const urls = tracks.map((t) => t.url);
  if (urls.join("|") === d.audioUrls.join("|")) {
    tracks.forEach((t, i) => {
      if (d.gains[i]) d.gains[i]!.gain.value = t.gain;
    });
    return;
  }
  for (const a of d.audio) {
    a.pause();
    a.removeAttribute("src");
    a.load();
  }
  d.audio = [];
  d.gains = [];
  const ac = audioCtx();
  for (const t of tracks) {
    const a = new Audio();
    a.preload = "auto";
    if (backend.kind === "tauri") a.crossOrigin = "anonymous";
    a.src = t.url;
    if (ac && master) {
      try {
        const src = ac.createMediaElementSource(a);
        const g = ac.createGain();
        g.gain.value = t.gain;
        src.connect(g).connect(master);
        d.gains.push(g);
      } catch {
        a.volume = Math.min(1, t.gain * volume);
      }
    } else a.volume = Math.min(1, t.gain * volume);
    d.audio.push(a);
  }
  d.audioUrls = urls;
}

/** Loads a clip into a deck, positioned at `sec` (source seconds). */
function load(d: Deck, p: Placed, sec: number) {
  const c = clipOf(p);
  if (!c) return;
  const m = mediaOf(c.mediaKey);
  const rt = useApp.getState().media[c.mediaKey];
  if (!m) return;
  const url = videoUrl(m, rt);
  d.clipId = c.id;
  if (url && d.url !== url) {
    d.url = url;
    d.video.src = url;
  } else if (!url) {
    d.url = null;
    d.video.removeAttribute("src");
  }
  ensureAudio(d, audioTracks(m, rt, tracksNow()));
  if (url && Math.abs(d.video.currentTime - sec) > 0.5 / fpsValue(m.fps)) d.video.currentTime = sec;
  for (const a of d.audio) if (Math.abs(a.currentTime - sec) > DRIFT_S) a.currentTime = sec;
}

function show(i: number) {
  decks.forEach((d, k) => (d.video.style.opacity = k === i ? "1" : "0"));
  active = i;
}

function nextPlaced(after: Placed): Placed | undefined {
  const all = placed();
  const reel = usePlay.getState().fightReel;
  for (let i = after.index + 1; i < all.length; i++) {
    const x = all[i]!;
    if (reel && (x.item.kind !== "clip" || x.item.clip.label !== "FIGHT")) continue;
    return x;
  }
  return undefined;
}

function preloadNext(cur: Placed) {
  const n = nextPlaced(cur);
  const other = decks[1 - active];
  if (!n || !other || n.item.kind !== "clip") return;
  const m = mediaOf(n.item.clip.mediaKey);
  if (m) load(other, n, f2ms(n.item.clip.inF, m.fps) / 1000);
}

// ------------------------------------------------------------------ seeking

/** Moves the playhead (and the picture) to a sequence frame. */
export async function seek(frame: number, force = false) {
  const total = placed().at(-1)?.end ?? 0;
  frame = Math.max(0, Math.min(Math.max(0, total - 1), Math.round(frame)));
  usePlay.getState().set({ frame });
  if (!decks.length) return;
  const p = at(frame);
  const c = clipOf(p);
  if (!p || !c) {
    decks.forEach((d) => (d.video.style.opacity = "0"));
    return;
  }
  const m = mediaOf(c.mediaKey)!;
  const sec = srcSec(p, frame, m);
  let i = decks.findIndex((d) => d.clipId === c.id);
  if (i < 0) i = active;
  const d = decks[i]!;
  if (d.clipId !== c.id || force) load(d, p, sec);
  show(i);
  coalescedSeek(d, sec);
  if (!usePlay.getState().playing) for (const a of d.audio) a.currentTime = sec;
  if (!usePlay.getState().playing) preloadNext(p);
}

function coalescedSeek(d: Deck, sec: number) {
  if (!d.url) return;
  if (seekBusy) {
    seekWant = sec;
    return;
  }
  if (Math.abs(d.video.currentTime - sec) < 0.004) return;
  seekBusy = true;
  const done = () => {
    seekBusy = false;
    d.video.removeEventListener("seeked", done);
    if (seekWant !== null) {
      const w = seekWant;
      seekWant = null;
      coalescedSeek(d, w);
    }
  };
  d.video.addEventListener("seeked", done);
  // fastSeek isn't frame-accurate; exact currentTime is what an editor needs.
  d.video.currentTime = sec;
  window.setTimeout(() => seekBusy && done(), 250);
}

/** Scrub audio: a short grain of sound at the new position. */
export function grain() {
  const d = decks[active];
  if (!d || usePlay.getState().playing || !d.audio.length) return;
  void audioCtx()?.resume();
  window.clearTimeout(grainTimer);
  for (const a of d.audio) void a.play().catch(() => {});
  grainTimer = window.setTimeout(() => {
    for (const a of d.audio) a.pause();
  }, GRAIN_MS);
}

// ------------------------------------------------------------------ playing

export function play(rate = 1) {
  const st = usePlay.getState();
  stop(false);
  if (rate < 0) return playReverse(rate);
  void audioCtx()?.resume();
  st.set({ playing: true, rate });
  void backend.setPlaying(true);
  let frame = st.frame;
  const total = placed().at(-1)?.end ?? 0;
  if (frame >= total - 1) frame = 0;
  if (st.fightReel) {
    const p = at(frame);
    if (!clipOf(p) || clipOf(p)!.label !== "FIGHT") {
      const f = placed().find((x) => x.start >= frame && x.item.kind === "clip" && x.item.clip.label === "FIGHT") ?? placed().find((x) => x.item.kind === "clip" && x.item.clip.label === "FIGHT");
      if (!f) {
        st.set({ playing: false });
        return;
      }
      frame = f.start;
    }
  }
  void seek(frame).then(() => startDeck());
}

function startDeck() {
  const st = usePlay.getState();
  if (!st.playing) return;
  const p = at(st.frame);
  const c = clipOf(p);
  if (!p) return stop();
  if (!c) return playGap(p);
  const d = decks[active]!;
  d.video.playbackRate = st.rate;
  for (const a of d.audio) a.playbackRate = st.rate;
  void d.video.play().catch(() => {});
  for (const a of d.audio) void a.play().catch(() => {});
  preloadNext(p);
  tick(p);
}

function playGap(p: Placed) {
  const st = usePlay.getState();
  const fps = fpsValue(useApp.getState().h!.present.seq.fps);
  decks.forEach((d) => (d.video.style.opacity = "0"));
  const t0 = performance.now();
  const f0 = st.frame;
  const step = () => {
    if (!usePlay.getState().playing) return;
    const f = f0 + Math.floor(((performance.now() - t0) / 1000) * fps * st.rate);
    if (f >= p.end) {
      usePlay.getState().set({ frame: p.end });
      void seek(p.end).then(startDeck);
      return;
    }
    usePlay.getState().set({ frame: f });
    gapTimer = requestAnimationFrame(step);
  };
  gapTimer = requestAnimationFrame(step);
}

function tick(p: Placed) {
  const c = clipOf(p)!;
  const m = mediaOf(c.mediaKey)!;
  const d = decks[active]!;
  const seqFps = useApp.getState().h!.present.seq.fps;
  const outSec = f2ms(c.outF, m.fps) / 1000;
  const inSec = f2ms(c.inF, m.fps) / 1000;
  const onFrame = () => {
    const st = usePlay.getState();
    if (!st.playing || decks[active] !== d) return;
    const t = d.video.src ? d.video.currentTime : inSec;
    const frame = p.start + ms2f((t - inSec) * 1000, seqFps);
    // Keep the audio on the picture.
    for (const a of d.audio) if (!a.paused && Math.abs(a.currentTime - t) > DRIFT_S) a.currentTime = t;
    if (t >= outSec - 0.5 / fpsValue(m.fps) || d.video.ended || frame >= p.end) {
      advance(p);
      return;
    }
    st.set({ frame: Math.min(p.end - 1, frame) });
    schedule();
  };
  const schedule = () => {
    const v = d.video as HTMLVideoElement & { requestVideoFrameCallback?: (cb: () => void) => number };
    if (v.requestVideoFrameCallback && !v.paused) v.requestVideoFrameCallback(onFrame);
    else raf = requestAnimationFrame(onFrame);
  };
  schedule();
}

function advance(p: Placed) {
  const d = decks[active]!;
  d.video.pause();
  for (const a of d.audio) a.pause();
  const n = nextPlaced(p);
  if (!n) {
    usePlay.getState().set({ frame: p.end - 1 });
    return stop();
  }
  usePlay.getState().set({ frame: n.start });
  if (n.item.kind === "clip") {
    const other = 1 - active;
    if (decks[other]?.clipId === n.item.clip.id) {
      show(other);
      return startDeck();
    }
  }
  void seek(n.start).then(startDeck);
}

function playReverse(rate: number) {
  const st = usePlay.getState();
  st.set({ playing: true, rate });
  const fps = fpsValue(useApp.getState().h!.present.seq.fps);
  const stepFrames = Math.max(1, Math.round((fps * Math.abs(rate)) / 15));
  reverseTimer = window.setInterval(() => {
    const f = usePlay.getState().frame - stepFrames;
    if (f <= 0) {
      void seek(0);
      return stop();
    }
    void seek(f);
  }, 1000 / 15);
}

export function stop(notify = true) {
  cancelAnimationFrame(raf);
  cancelAnimationFrame(gapTimer);
  window.clearInterval(reverseTimer);
  for (const d of decks) {
    d.video.pause();
    for (const a of d.audio) a.pause();
  }
  if (usePlay.getState().playing) {
    usePlay.getState().set({ playing: false, rate: 1 });
    if (notify) void backend.setPlaying(false);
  }
}

export function togglePlay() {
  if (usePlay.getState().playing) stop();
  else play(1);
}

/** J / K / L shuttle: each press of L (or J) goes faster: 1×, 2×, 4×, 8×. */
export function shuttle(dir: -1 | 0 | 1) {
  const st = usePlay.getState();
  if (dir === 0) return stop();
  const cur = st.playing ? st.rate : 0;
  const next = Math.sign(cur) === dir ? Math.min(8, Math.abs(cur) * 2) * dir : dir;
  play(next);
}

export function step(frames: number) {
  stop();
  void seek(usePlay.getState().frame + frames).then(grain);
}

export function currentDeckVideo(): HTMLVideoElement | null {
  return decks[active]?.video ?? null;
}
