/**
 * 2.6 Drag Anywhere: what a dragged sound's hit can snap to, each with the words the snap line shows ("word 'no'",
 * "game hit"): the playhead, clip edges, markers, other kept sounds' hits, and inside each clip on screen the Callout
 * word starts and ends, voice burst starts and ends, and shot-like game hits. All from data the app already measured.
 * Pure.
 */
import { f2ms, fpsValue, layout, type Clip, type Project } from "../../edit/model";
import { voiceRuns, type Features } from "../engine/cues";
import { laneBlocks } from "./laneLayout";

export interface SnapTarget {
  f: number;
  what: string;
}

export interface SnapOpts {
  playhead: number | null;
  /** The cue being dragged (its own hit isn't a target). */
  except?: string | null;
  /** Only targets in these sequence frames (the part on screen). */
  f0: number;
  f1: number;
  words: boolean;
  voice: boolean;
  game: boolean;
  /** The analysis of a recording, when there is one. */
  featuresOf: (c: Clip) => Features | null;
}

const short = (s: string) => (s.length > 14 ? `${s.slice(0, 13)}…` : s);

export function snapTargets(p: Project, o: SnapOpts): SnapTarget[] {
  const out: SnapTarget[] = [];
  if (o.playhead !== null) out.push({ f: o.playhead, what: "playhead" });
  const L = layout(p);
  const seqFps = fpsValue(p.seq.fps);
  for (const x of L) {
    if (x.end < o.f0 || x.start > o.f1) continue;
    out.push({ f: x.start, what: "clip start" }, { f: x.end, what: "clip end" });
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    const m = p.media.find((q) => q.key === c.mediaKey);
    const f = m && (o.words || o.voice || o.game) ? o.featuresOf(c) : null;
    if (!m || !f) continue;
    const inMs = f2ms(c.inF, m.fps);
    const outMs = f2ms(c.outF, m.fps);
    // Recording ms → sequence frame inside this clip.
    const at = (ms: number) => x.start + Math.round(((ms - inMs) / 1000) * seqFps);
    const inside = (ms: number) => ms >= inMs && ms <= outMs;
    if (o.words)
      for (const w of f.words) {
        if (w.endMs < inMs || w.startMs > outMs) continue;
        if (inside(w.startMs)) out.push({ f: at(w.startMs), what: `word '${short(w.text)}'` });
        if (inside(w.endMs)) out.push({ f: at(w.endMs), what: `end of '${short(w.text)}'` });
      }
    if (o.voice)
      for (const [a, b] of voiceRuns(f.voice, inMs, outMs)) {
        if (inside(a)) out.push({ f: at(a), what: "voice starts" });
        if (inside(b)) out.push({ f: at(b), what: "voice stops" });
      }
    if (o.game) for (const h of f.hitTimes) if (inside(h)) out.push({ f: at(h), what: "game hit" });
  }
  for (const mk of p.seq.markers) if (mk.frame >= o.f0 && mk.frame <= o.f1) out.push({ f: mk.frame, what: mk.name ? `marker '${short(mk.name)}'` : "marker" });
  for (const b of laneBlocks(p)) if (b.cue.id !== o.except && b.hitF >= o.f0 && b.hitF <= o.f1) out.push({ f: b.hitF, what: `'${short(b.cue.soundName ?? "sound")}' hit` });
  return out;
}

/** The nearest target within `maxF` frames of `f`, or none (the frame stays as it is). Ties: the first listed wins. */
export function snapTo(f: number, targets: readonly SnapTarget[], maxF: number): { f: number; what: string | null } {
  let best: SnapTarget | null = null;
  let d = maxF + 1;
  for (const t of targets) {
    const e = Math.abs(t.f - f);
    if (e < d) {
      best = t;
      d = e;
    }
  }
  return best ? { f: best.f, what: best.what } : { f, what: null };
}
