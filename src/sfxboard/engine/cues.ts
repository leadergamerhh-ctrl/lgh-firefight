/**
 * Where in a funny clip a sound goes (§A3): the moment, found from what the app already measured. Every candidate
 * carries the evidence it came from, in plain words ("loud reaction on your mic at 0:12.3"), never a guess about
 * what happened in the game. Pure and deterministic.
 */
import type { MomentType } from "../types";

export const FRAME_MS = 50;
const EDGE_MS = 250;
const MIN_CLIP_MS = 500;

export interface Word {
  startMs: number;
  endMs: number;
  text: string;
}

/** What the analysis knows about the recording around the clip (absolute recording ms; 50 ms frames). */
export interface Features {
  /** Someone talking (Mic or Party) per 50 ms frame. */
  voice: Uint8Array;
  /** Voice loudness per frame (dBFS), when known. */
  voiceDb?: Float32Array | null;
  /** Game short-term loudness per frame (dBFS) and its quiet baseline. */
  gameSt?: Float32Array | null;
  gameBase?: Float32Array | null;
  /** Shot-like sounds (ms). */
  hitTimes: number[];
  /** Game action spans (FIGHT) and ★ REACTION spans. */
  fights: [number, number][];
  reactions: [number, number][];
  /** Callout words, if the recording was transcribed. */
  words: Word[];
}

export interface ClipRange {
  inMs: number;
  outMs: number;
  /** Hayden's markers inside the clip (recording ms). */
  markers: number[];
  /** The clip's ★ REACTION point, if it has one. */
  reactionMs: number | null;
}

export interface CueCandidate {
  srcMs: number;
  type: MomentType;
  score: number;
  evidence: string;
  /** For a pause: how long the silence lasts (a sound should fit inside it). */
  gapMs?: number;
  /** Words that suggest what kind of sound fits ("oh no" → fail). */
  hints: string[];
  /** Analysis wasn't ready: the cue is a rough guess. */
  rough?: boolean;
}

/** 0:12.3 */
export function clock(ms: number): string {
  const t = Math.max(0, ms) / 1000;
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(1).padStart(4, "0")}`;
}

/** Runs of talking (frame ranges merged across gaps shorter than 150 ms), as [startMs, endMs]. */
export function voiceRuns(voice: Uint8Array, fromMs: number, toMs: number): [number, number][] {
  const a = Math.max(0, Math.floor(fromMs / FRAME_MS));
  const b = Math.min(voice.length, Math.ceil(toMs / FRAME_MS));
  const runs: [number, number][] = [];
  let s = -1;
  for (let i = a; i <= b; i++) {
    const on = i < b && voice[i] === 1;
    if (on && s < 0) s = i;
    if (!on && s >= 0) {
      const last = runs[runs.length - 1];
      if (last && s * FRAME_MS - last[1] < 150) last[1] = i * FRAME_MS;
      else runs.push([s * FRAME_MS, i * FRAME_MS]);
      s = -1;
    }
  }
  return runs;
}

const meanDb = (a: Float32Array | null | undefined, fromMs: number, toMs: number): number | null => {
  if (!a) return null;
  const i = Math.max(0, Math.floor(fromMs / FRAME_MS));
  const j = Math.min(a.length, Math.max(i + 1, Math.ceil(toMs / FRAME_MS)));
  if (i >= a.length) return null;
  let s = 0;
  let n = 0;
  for (let k = i; k < j; k++) {
    const v = a[k]!;
    if (Number.isFinite(v)) {
      s += v;
      n++;
    }
  }
  return n ? s / n : null;
};

export const TRIGGER_HINTS: Record<string, string[]> = {
  "oh no": ["fail", "sad"],
  "no way": ["wow", "gasp"],
  bruh: ["bruh", "fail"],
  what: ["huh", "record", "stop"],
  how: ["huh", "wow"],
  why: ["sad", "fail"],
  nah: ["fail", "nope"],
  bro: ["bruh"],
};

/** Is someone talking (or a word being said) at this moment? */
export function onSpeech(f: Features, ms: number): boolean {
  const i = Math.floor(ms / FRAME_MS);
  if (f.voice[i] === 1) return true;
  return f.words.some((w) => ms >= w.startMs && ms < w.endMs);
}

/**
 * Candidates for the cue, best first (at most 3: the best and two alternates). Every cue is ≥ 250 ms inside the
 * clip, on a whole frame of the recording (`fps`), and not on top of a spoken word (it moves to just after it).
 */
export function findCues(f: Features | null, r: ClipRange, fps: number, triggerWords: string[]): CueCandidate[] {
  const len = r.outMs - r.inMs;
  if (len < MIN_CLIP_MS) return [];
  const lo = r.inMs + EDGE_MS;
  const hi = r.outMs - EDGE_MS;
  const out: CueCandidate[] = [];
  for (const m of r.markers) if (m >= r.inMs && m <= r.outMs) out.push({ srcMs: m, type: "marker", score: 100, evidence: `your marker at ${clock(m)}`, hints: [] });

  if (f) {
    const runs = voiceRuns(f.voice, r.inMs, r.outMs);
    // Reaction peak: the loudest (or, without loudness, the longest) burst of talking.
    let best: [number, number] | null = null;
    let bestV = -Infinity;
    for (const run of runs) {
      const v = meanDb(f.voiceDb, run[0], run[1]) ?? (run[1] - run[0]) / 100 - 100;
      if (v > bestV) {
        bestV = v;
        best = run;
      }
    }
    if (best) {
      const loud = f.voiceDb ? ` (${Math.round(bestV)} dB)` : "";
      out.push({ srcMs: best[1] + 150, type: "reaction", score: 50 + Math.min(20, (best[1] - best[0]) / 100), evidence: `${f.voiceDb ? "loud " : ""}reaction on your mic from ${clock(best[0])} to ${clock(best[1])}${loud}`, hints: [] });
    }
    // Comedic pause: ≥ 0.8 s of silence on every voice track right after talking.
    for (let i = 0; i < runs.length; i++) {
      const end = runs[i]![1];
      const next = runs[i + 1]?.[0] ?? r.outMs;
      const gap = next - end;
      if (gap >= 800) {
        out.push({ srcMs: end + 100, type: "pause", score: 60 + Math.min(20, gap / 100), evidence: `${(gap / 1000).toFixed(1)} s of silence after talking at ${clock(end)}`, gapMs: gap - 100, hints: [] });
        break;
      }
    }
    // Sudden event: a shot-like sound (or a jump in game loudness) after ≥ 1.5 s of relative quiet.
    const hits = f.hitTimes.filter((t) => t >= r.inMs && t <= r.outMs);
    for (const t of hits) {
      const quietBefore = !f.hitTimes.some((u) => u < t && u >= t - 1500);
      const before = meanDb(f.gameSt, t - 1500, t);
      const base = meanDb(f.gameBase, t - 1500, t);
      if (quietBefore && (before === null || base === null || before < base + 6)) {
        out.push({ srcMs: t, type: "sudden", score: 55, evidence: `sudden game sound at ${clock(t)} after 1.5 s of quiet`, hints: [] });
        break;
      }
    }
    if (!hits.length && f.gameSt && f.gameBase) {
      const a = Math.floor(r.inMs / FRAME_MS) + 30;
      const b = Math.min(f.gameSt.length, Math.floor(r.outMs / FRAME_MS));
      for (let i = a; i < b; i++) {
        const prev = meanDb(f.gameSt, (i - 30) * FRAME_MS, i * FRAME_MS);
        if (prev !== null && f.gameSt[i]! - prev >= 12) {
          out.push({ srcMs: i * FRAME_MS, type: "sudden", score: 50, evidence: `game sound jumps ${Math.round(f.gameSt[i]! - prev)} dB at ${clock(i * FRAME_MS)}`, hints: [] });
          break;
        }
      }
    }
    // Fail pattern: action that stops, then talking within 3 s.
    for (const [, fe] of f.fights) {
      if (fe < r.inMs || fe > r.outMs) continue;
      const v = runs.find((x) => x[0] >= fe && x[0] - fe <= 3000);
      if (v) {
        const at = v[0] - fe >= 400 ? (fe + v[0]) / 2 : fe + 100;
        out.push({ srcMs: at, type: "fail", score: 75, evidence: `action stops at ${clock(fe)}, then you talk at ${clock(v[0])}`, hints: ["fail"] });
        break;
      }
    }
    // Words from the trigger list: lift nearby candidates, or make one just after the word.
    const trig = triggerWords.map((w) => w.toLowerCase().trim()).filter(Boolean);
    const ws = f.words.filter((w) => w.startMs >= r.inMs && w.endMs <= r.outMs);
    const said: { at: number; phrase: string }[] = [];
    for (let i = 0; i < ws.length; i++) {
      const one = norm(ws[i]!.text);
      const two = i + 1 < ws.length ? `${one} ${norm(ws[i + 1]!.text)}` : "";
      const hit = trig.find((t) => t === two) ?? trig.find((t) => t === one);
      if (hit) said.push({ at: (hit === two ? ws[i + 1]! : ws[i]!).endMs, phrase: hit });
    }
    for (const s of said) {
      const near = out.filter((c) => Math.abs(c.srcMs - s.at) <= 1500);
      const hints = TRIGGER_HINTS[s.phrase] ?? [s.phrase];
      if (near.length)
        for (const c of near) {
          c.score += 15;
          c.hints.push(...hints);
          c.evidence += ` · you say "${s.phrase}"`;
        }
      else out.push({ srcMs: s.at + 150, type: s.phrase === "oh no" ? "fail" : "reaction", score: 50, evidence: `you say "${s.phrase}" at ${clock(s.at)}`, hints: [...hints] });
    }
  }
  if (!out.length) {
    const rough = !f;
    if (r.reactionMs !== null && r.reactionMs >= r.inMs && r.reactionMs <= r.outMs) out.push({ srcMs: r.reactionMs, type: "fallback", score: 10, evidence: `the clip's ★ REACTION point at ${clock(r.reactionMs)}`, hints: [], rough });
    else out.push({ srcMs: r.inMs + len * 0.6, type: "fallback", score: 5, evidence: "60% through the clip (nothing stood out in the audio)", hints: [], rough });
  }

  // Keep inside the clip, off spoken words (moved to just after them), on a whole frame; drop near-duplicates.
  const frameMs = 1000 / fps;
  const placed: CueCandidate[] = [];
  for (const c of out.sort((a, b) => b.score - a.score || a.srcMs - b.srcMs)) {
    let t = Math.min(hi, Math.max(lo, c.srcMs));
    if (f && c.type !== "marker") {
      let guard = 0;
      while (onSpeech(f, t) && t < hi && guard++ < 400) t += FRAME_MS;
      if (onSpeech(f, t)) continue;
    }
    t = Math.round(Math.round(t / frameMs) * frameMs * 1000) / 1000;
    t = Math.min(hi, Math.max(lo, t));
    if (placed.some((p) => Math.abs(p.srcMs - t) < 300)) continue;
    placed.push({ ...c, srcMs: t });
    if (placed.length === 3) break;
  }
  return placed;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z' ]/g, "").trim();
