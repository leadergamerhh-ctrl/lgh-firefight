/**
 * Plays parts of Hayden's songs from the original files, sample-exact. The backend decodes only the 30-second blocks
 * it is asked for (read-only, nothing is written); they are kept in memory up to 128 MB, oldest out first.
 */
import { create } from "zustand";
import { backend } from "../../backend";
import { toast } from "../../state/store";
import { useMusicLib } from "../library/store";
import { Lru } from "./lru";

export const RATE = 48_000;
const BLOCK = 30 * RATE;
export const CACHE_BYTES = 128 * 1024 * 1024;

export const useSongPreview = create<{ playing: string | null; broken: string[] }>(() => ({ playing: null, broken: [] }));

let ctx: AudioContext | null = null;
export function audioCtx(): AudioContext {
  ctx ??= new AudioContext({ sampleRate: RATE });
  return ctx;
}

/** Interleaved 16-bit stereo → an AudioBuffer. */
export function toBuffer(c: BaseAudioContext, bytes: ArrayBuffer): AudioBuffer | null {
  const pcm = new Int16Array(bytes, 0, Math.floor(bytes.byteLength / 2));
  const n = pcm.length >> 1;
  if (!n) return null;
  const b = c.createBuffer(2, n, RATE);
  const l = b.getChannelData(0);
  const r = b.getChannelData(1);
  for (let i = 0; i < n; i++) {
    l[i] = pcm[i * 2]! / 32768;
    r[i] = pcm[i * 2 + 1]! / 32768;
  }
  return b;
}

const blocks = new Lru<AudioBuffer | null>(CACHE_BYTES);
const waiting = new Map<string, Promise<AudioBuffer | null>>();

function block(id: string, i: number): Promise<AudioBuffer | null> {
  const k = `${id}:${i}`;
  const had = blocks.get(k);
  if (had !== undefined) return Promise.resolve(had);
  let p = waiting.get(k);
  if (!p) {
    p = backend
      .music!.section(id, i * BLOCK, (i + 1) * BLOCK)
      .then((bytes) => {
        const b = toBuffer(audioCtx(), bytes);
        blocks.set(k, b, (b?.length ?? 0) * 8);
        return b;
      })
      .finally(() => waiting.delete(k));
    waiting.set(k, p);
  }
  return p;
}

/** The blocks that cover [fromMs, toMs) of a song: each with where its first sample is in the song (seconds). */
export async function songBlocks(id: string, fromMs: number, toMs: number): Promise<{ at: number; buf: AudioBuffer }[]> {
  const a = Math.max(0, Math.floor(((fromMs / 1000) * RATE) / BLOCK));
  const b = Math.floor((((toMs / 1000) * RATE) - 1) / BLOCK);
  const got = await Promise.all(Array.from({ length: Math.max(0, b - a + 1) }, (_, k) => block(id, a + k)));
  return got.flatMap((buf, k) => (buf ? [{ at: ((a + k) * BLOCK) / RATE, buf }] : []));
}

/** A song whose file is missing or can't be decoded: said once, and not dealt again until the next rescan. */
export function markBroken(id: string) {
  const b = useSongPreview.getState().broken;
  if (b.includes(id)) return;
  useSongPreview.setState({ broken: [...b, id] });
  const song = useMusicLib.getState().songs.find((s) => s.hash === id || s.key === id);
  if (song) toast(`Can't play "${song.name}". The file is missing or damaged, so it won't be suggested. Check it, then rescan in Settings → Music Board.`, "warn", undefined, 8000);
}
/** After a rescan every song gets another chance (a drive plugged back in, a file replaced). */
export function forgetBroken() {
  blocks.clear();
  if (useSongPreview.getState().broken.length) useSongPreview.setState({ broken: [] });
}

// ------------------------------------------------------------------ one song on its own (library, Alt+P)

interface Live {
  id: string;
  nodes: AudioBufferSourceNode[];
  t0: number;
  fromMs: number;
  timer: ReturnType<typeof setInterval> | null;
  next: number;
}
let live: Live | null = null;
let token = 0;

/** Plays a song from `fromMs` to `toMs`, block after block. */
export async function playSection(id: string, fromMs: number, toMs: number, gainDb = -6): Promise<void> {
  stopSection();
  const my = ++token;
  useSongPreview.setState({ playing: id });
  try {
    const c = audioCtx();
    await c.resume().catch(() => {});
    const first = await songBlocks(id, fromMs, Math.min(toMs, fromMs + 1000));
    if (my !== token) return;
    if (!first.length) throw new Error("empty");
    const g = c.createGain();
    g.gain.value = Math.pow(10, gainDb / 20);
    g.connect(c.destination);
    const me: Live = { id, nodes: [], t0: c.currentTime + 0.03, fromMs, timer: null, next: fromMs };
    live = me;
    const more = async () => {
      if (my !== token || me.next >= toMs) return;
      const pos = fromMs + (c.currentTime - me.t0) * 1000;
      if (me.next > pos + 12_000) return;
      const a = me.next;
      const b = Math.min(toMs, (Math.floor(a / 30_000) + 1) * 30_000);
      me.next = b;
      for (const x of await songBlocks(id, a, b)) {
        if (my !== token) return;
        const n = c.createBufferSource();
        n.buffer = x.buf;
        n.connect(g);
        const off = Math.max(0, a / 1000 - x.at);
        const len = Math.min(x.buf.duration - off, (b - a) / 1000);
        if (len > 0) n.start(Math.max(c.currentTime, me.t0 + (a - fromMs) / 1000), off, len);
        me.nodes.push(n);
      }
    };
    await more();
    me.timer = setInterval(() => {
      if (my !== token) return;
      if (fromMs + (c.currentTime - me.t0) * 1000 >= toMs) stopSection();
      else void more();
    }, 500);
  } catch {
    if (my !== token) return;
    stopSection();
    markBroken(id);
  }
}

/** Stops the song playing on its own (only when it's this one, if given). */
export function stopSection(id?: string) {
  if (id !== undefined && useSongPreview.getState().playing !== id) return;
  token++;
  if (live) {
    if (live.timer) clearInterval(live.timer);
    for (const n of live.nodes)
      try {
        n.stop();
      } catch {
        // Not started yet.
      }
    live = null;
  }
  if (useSongPreview.getState().playing !== null) useSongPreview.setState({ playing: null });
}

/** Where the playing song is (ms in the song), or null. */
export const songClock = (): number | null => (live && ctx ? Math.max(live.fromMs, live.fromMs + (ctx.currentTime - live.t0) * 1000) : null);
