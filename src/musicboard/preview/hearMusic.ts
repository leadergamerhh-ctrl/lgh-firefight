/**
 * Plays Music Board's songs with the program: the kept ones on the Music track and, while he is trying one out, the
 * song on the focused card exactly as it would be placed. Follows the program's own clock (the picture leads), dips
 * under his voice, and never touches a recording's sound. Playback only; nothing is placed or rendered here.
 */
import { create } from "zustand";
import { backend } from "../../backend";
import type { AudioClip, Project } from "../../edit/model";
import { audible, tracksOf } from "../../tracks/trackTable";
import { useApp } from "../../state/store";
import { usePlay } from "../../state/playhead";
import * as engine from "../../ui/playback/engine";
import { fx } from "../../ui/fx";
import { duckPoints, duckAt, talkRuns } from "../engine/duck";
import { mixSegs, segLevel, type MixSeg } from "../engine/mix";
import type { SyncResult } from "../engine/sync";
import { musicPrefs } from "../live";
import { clipsFor, fpsOf, musicTrackOf, START_GAIN_DB } from "../track";
import type { Song } from "../types";
import { audioCtx, markBroken, songBlocks, stopSection } from "./songPlayer";

export interface Trying {
  hash: string;
  startF: number;
  endF: number;
  /** Clips as they would be on the Music track. */
  clips: AudioClip[];
  /** Song moments that land on an elim, for the gold pulse. */
  hits: number[];
}
/** The card being heard right now (cleared when playback stops). */
export const useTrying = create<{ now: Trying | null }>(() => ({ now: null }));

/** Drift allowed between the picture and the song before it is lined up again. */
export const DRIFT_MS = 40;
const AHEAD_S = 5;

const lin = (db: number) => Math.pow(10, db / 20);

/** The songs that sound now: the one being tried replaces whatever is kept in the same stretch. */
export function soundingClips(p: Project, trying: Trying | null): { clips: AudioClip[]; db: number } {
  const t = musicTrackOf(p);
  const kept = (p.audioClips ?? []).filter((c) => c.musicCueId);
  const on = t ? audible(tracksOf(p)).has(t.id) : false;
  if (!trying) return { clips: on ? kept : [], db: t?.volumeDb ?? 0 };
  const a = trying.clips[0]!.seqStartFrames;
  const last = trying.clips[trying.clips.length - 1]!;
  const b = last.seqStartFrames + ((last.srcOutMs - last.srcInMs) / 1000) * fpsOf(p);
  const clear = kept.filter((c) => {
    const x = c.seqStartFrames;
    return x + ((c.srcOutMs - c.srcInMs) / 1000) * fpsOf(p) <= a || x >= b;
  });
  return { clips: [...(on ? clear : []), ...trying.clips], db: t?.volumeDb ?? 0 };
}

interface Session {
  token: number;
  /** AudioContext time and timeline ms that belong together. */
  t0: number;
  ms0: number;
  segs: MixSeg[];
  /** Scheduled up to here (timeline ms). */
  to: number;
  busy: boolean;
  out: GainNode;
  nodes: AudioBufferSourceNode[];
  key: unknown[];
}
let token = 0;
let s: Session | null = null;
let started = false;

function end() {
  token++;
  if (!s) return;
  for (const n of s.nodes)
    try {
      n.stop();
    } catch {
      // Not started yet.
    }
  s.out.disconnect();
  s = null;
}

/** A gain curve with one point every 5 ms at fades and crossfades, straight in between. */
function envelope(g: GainNode, x: MixSeg, when: number, from: number, to: number) {
  const base = lin(x.gainDb);
  const step = 0.0025;
  const at = (ms: number) => base * segLevel(x, ms);
  g.gain.setValueAtTime(at(from), Math.max(0, when));
  const edge = (a: number, b: number) => {
    const lo = Math.max(a, from);
    const hi = Math.min(b, to);
    if (hi <= lo) return;
    const n = Math.max(2, Math.min(64, Math.ceil((hi - lo) / 1000 / step)));
    g.gain.setValueAtTime(at(lo), when + (lo - from) / 1000);
    for (let i = 1; i <= n; i++) g.gain.linearRampToValueAtTime(at(lo + ((hi - lo) * i) / n), when + (lo + ((hi - lo) * i) / n - from) / 1000);
  };
  edge(0, x.xIn ? 10 : x.fadeInMs);
  edge(x.lenMs - (x.xOut ? 10 : x.fadeOutMs), x.lenMs);
}

/** Schedules the next few seconds. */
async function more(me: Session, p: Project) {
  if (me.busy) return;
  const c = audioCtx();
  const now = me.ms0 + (c.currentTime - me.t0) * 1000;
  if (me.to > now + AHEAD_S * 500) return;
  me.busy = true;
  const a = me.to;
  const b = now + AHEAD_S * 1000;
  me.to = b;
  try {
    const prefs = musicPrefs();
    if (prefs.duck.on) {
      const f = fpsOf(p);
      const lo = a - 1000 - prefs.duck.releaseMs;
      const hi = b + 1000 + prefs.duck.attackMs;
      const media = useApp.getState().media;
      const pts = duckPoints(talkRuns(p, Math.max(0, Math.floor((lo / 1000) * f)), Math.ceil((hi / 1000) * f), (k) => media[k]?.safety, prefs.duck), prefs.duck, lo, hi);
      const g = me.out.gain;
      const t = (ms: number) => Math.max(c.currentTime, me.t0 + (ms - me.ms0) / 1000);
      const trim = lin(me.key[0] as number);
      g.setValueAtTime(trim * lin(duckAt(pts, a)), t(a));
      // Straight lines in dB: a few steps per ramp are enough.
      for (const x of pts) if (x.ms > a && x.ms <= b) for (let i = 1; i <= 4; i++) {
        const j = pts.indexOf(x);
        const from = j > 0 ? Math.max(a, pts[j - 1]!.ms) : a;
        const ms = from + ((x.ms - from) * i) / 4;
        g.linearRampToValueAtTime(trim * lin(duckAt(pts, ms)), t(ms));
      }
    }
    for (const x of me.segs) {
      const from = Math.max(a, x.atMs);
      const to = Math.min(b, x.atMs + x.lenMs);
      if (to <= from) continue;
      let got: Awaited<ReturnType<typeof songBlocks>>;
      try {
        got = await songBlocks(x.key, x.songMs + (from - x.atMs), x.songMs + (to - x.atMs));
        if (!got.length) throw new Error("empty");
      } catch {
        markBroken(x.key);
        continue;
      }
      if (me.token !== token) return;
      const g = c.createGain();
      g.connect(me.out);
      const late = Math.max(0, me.ms0 + (c.currentTime - me.t0) * 1000 - from);
      envelope(g, x, me.t0 + (from + late - me.ms0) / 1000, from + late - x.atMs, to - x.atMs);
      for (const { at, buf } of got) {
        const songFrom = Math.max(at * 1000, x.songMs + (from + late - x.atMs));
        const songTo = Math.min((at + buf.duration) * 1000, x.songMs + (to - x.atMs));
        if (songTo <= songFrom) continue;
        const n = c.createBufferSource();
        n.buffer = buf;
        n.connect(g);
        n.start(me.t0 + (x.atMs + (songFrom - x.songMs) - me.ms0) / 1000, songFrom / 1000 - at, (songTo - songFrom) / 1000);
        me.nodes.push(n);
      }
    }
  } finally {
    me.busy = false;
  }
}

const same = (a: unknown[], b: unknown[]) => a.length === b.length && a.every((x, i) => x === b[i]);

function begin(p: Project, ms: number, clips: AudioClip[], key: unknown[]) {
  end();
  const c = audioCtx();
  void c.resume().catch(() => {});
  const out = c.createGain();
  out.gain.value = lin(key[0] as number);
  out.connect(c.destination);
  s = { token, t0: c.currentTime, ms0: ms, segs: mixSegs(clips, fpsOf(p)), to: ms, busy: false, out, nodes: [], key };
  void more(s, p);
}

/** Follows the program player. */
export function startMusicHearing() {
  if (started || !backend.music) return;
  started = true;
  let lastF = -1;
  usePlay.subscribe((st, prev) => {
    const trying = useTrying.getState().now;
    if (!st.playing || st.rate !== 1 || st.scrubbing) {
      if (s) end();
      lastF = -1;
      if (prev.playing && !st.playing && trying) useTrying.setState({ now: null });
      return;
    }
    const p = useApp.getState().h?.present;
    if (!p) return;
    if (trying && st.frame >= trying.endF) {
      engine.stop();
      return;
    }
    if (trying) for (const f of trying.hits) if (lastF >= 0 && f > lastF && f <= st.frame) fx({ kind: "ping", frame: f, at: performance.now() });
    lastF = st.frame;
    if (!trying && !p.music?.cues.length) {
      if (s) end();
      return;
    }
    const { clips, db } = soundingClips(p, trying);
    if (!clips.length) {
      if (s) end();
      return;
    }
    const ms = (st.frame / fpsOf(p)) * 1000;
    const key = [db, trying, p.audioClips, p.tracks, p.seq, musicPrefs()];
    if (!s || !same(s.key, key)) return begin(p, ms, clips, key);
    const heard = s.ms0 + (audioCtx().currentTime - s.t0) * 1000;
    // A video frame is up to 33 ms old when it reports itself: only a real slip counts.
    if (Math.abs(heard - ms) > DRIFT_MS + 34) return begin(p, ms, clips, key);
    void more(s, p);
  });
}

/** Hear a song under this range, from `fromF`, exactly as it would be placed. */
export async function tryOut(p: Project, song: Song, r: SyncResult, range: { startF: number; endF: number }, fromF = Math.min(range.startF, r.startF)): Promise<void> {
  if (!r.pieces.length) return;
  stopSection();
  if (usePlay.getState().playing) engine.stop();
  const clips = clipsFor(p, "try", "try", song, r, START_GAIN_DB);
  const now: Trying = { hash: song.hash, startF: fromF, endF: Math.max(range.endF, r.endF), clips, hits: r.landings.filter((l) => l.on).map((l) => l.f) };
  // The first second is decoded before the picture starts, so the song comes in on its beat.
  const f = fpsOf(p);
  const first = clips.find((c) => c.seqStartFrames + ((c.srcOutMs - c.srcInMs) / 1000) * f > fromF);
  if (first) {
    const at = first.srcInMs + (Math.max(0, fromF - first.seqStartFrames) / f) * 1000;
    const my = ++tryToken;
    try {
      const got = await songBlocks(song.key, at, at + 1000);
      if (!got.length) throw new Error("empty");
    } catch {
      markBroken(song.hash);
      return;
    }
    if (my !== tryToken) return;
  }
  await engine.seek(Math.max(0, fromF));
  useTrying.setState({ now });
  engine.play();
}
let tryToken = 0;
export function stopTrying() {
  tryToken++;
  if (useTrying.getState().now) {
    if (usePlay.getState().playing) engine.stop();
    useTrying.setState({ now: null });
  }
  stopSection();
}
