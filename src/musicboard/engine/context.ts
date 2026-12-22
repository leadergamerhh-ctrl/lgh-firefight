/**
 * What is happening in a range, from what the app already measured: tags, segments, elims, talk and words. Read only.
 * Pure; the numbers say only what was measured ("shot-like sounds", "possible elims"), never kills.
 */
import { f2ms, fpsValue, layout, type Project } from "../../edit/model";
import type { Safety } from "../../state/analysis";
import type { Word } from "../../callout/types";
import { protectedTag, sfxOf } from "../../sfxboard/engine/board";
import { musicOf, type PlacedElim } from "../elims/ops";
import type { MusicRange } from "./range";

export const FRAME = 50;

export interface RangeWord {
  text: string;
  /** Sequence ms from the start of the range. */
  atMs: number;
}

export interface RangeContext {
  durMs: number;
  tagNames: string[];
  /** Protected (Emotional, Cinematic…) and not allowed by him: no hype, no comedy, no drop. */
  guarded: boolean;
  guardName: string | null;
  /** Shares of the range, 0–1. */
  fight: number;
  quiet: number;
  talk: number;
  /** Highest intensity of a fight in the range (0–5). */
  intensity: number;
  hits: number;
  booms: number;
  reaction: boolean;
  confirmed: number;
  possible: number;
  /** ms from the start of the range. */
  lastElimMs: number | null;
  words: RangeWord[];
  /** The fight stops and he bursts out talking within 3 s. */
  outburst: boolean;
  analysed: boolean;
  transcribed: boolean;
}

export interface ContextDeps {
  safety: (mediaKey: string) => Safety | undefined;
  words: (mediaKey: string) => readonly Word[];
}

export function rangeContext(p: Project, r: MusicRange, elims: readonly PlacedElim[], d: ContextDeps): RangeContext {
  const s = sfxOf(p);
  const allowed = new Set(musicOf(p).overrides ?? []);
  // Allowing comedy sounds on a clip (SFX Board) doesn't allow hype music on it: that's a click of its own.
  const guardClips = r.clips.filter((c) => protectedTag(c, s) !== null && !allowed.has(c.id));
  const tag = guardClips.length ? protectedTag(guardClips[0]!, s) : null;
  const names = new Map(p.tags.map((t) => [t.id, t.name.trim().toLowerCase()]));
  const seqFps = p.seq.fps;
  const durMs = f2ms(r.endF - r.startF, seqFps);
  const c: RangeContext = {
    durMs,
    tagNames: [...new Set(r.clips.flatMap((x) => x.tags.map((t) => names.get(t) ?? "")).filter(Boolean))],
    guarded: guardClips.length > 0,
    guardName: tag !== null ? (p.tags.find((t) => t.id === tag)?.name ?? null) : null,
    fight: 0,
    quiet: 0,
    talk: 0,
    intensity: 0,
    hits: 0,
    booms: 0,
    reaction: false,
    confirmed: 0,
    possible: 0,
    lastElimMs: null,
    words: [],
    outburst: false,
    analysed: false,
    transcribed: false,
  };
  let fightMs = 0;
  let quietMs = 0;
  let talk = 0;
  let frames = 0;
  let total = 0;
  const media = new Map(p.media.map((m) => [m.key, m]));
  for (const pl of layout(p)) {
    if (pl.item.kind !== "clip" || pl.start < r.startF || pl.end > r.endF) continue;
    const clip = pl.item.clip;
    const m = media.get(clip.mediaKey);
    if (!m) continue;
    const a = f2ms(clip.inF, m.fps);
    const b = f2ms(clip.outF, m.fps);
    const at0 = f2ms(pl.start - r.startF, seqFps);
    total += b - a;
    if (clip.reaction) c.reaction = true;
    const segs = p.segments[clip.mediaKey] ?? [];
    const sf = d.safety(clip.mediaKey);
    if (segs.length || sf) c.analysed = true;
    for (const g of segs) {
      const part = Math.min(b, g.endMs) - Math.max(a, g.startMs);
      if (part <= 0) continue;
      const share = part / Math.max(1, g.endMs - g.startMs);
      if (g.label === "FIGHT") {
        fightMs += part;
        // A sliver of a fight at a clip's edge doesn't make the clip a fight.
        if (part >= 1000 || share >= 0.5) c.intensity = Math.max(c.intensity, g.intensity);
      }
      if (g.label === "QUIET") quietMs += part;
      if (!sf) c.hits += Math.round(g.hits * share);
      c.booms += Math.round(g.booms * share);
      if (g.reaction && share > 0.3) c.reaction = true;
    }
    if (sf) {
      for (let i = 0; i < sf.hitTimes.length; i++) if (sf.hitTimes[i]! >= a && sf.hitTimes[i]! < b) c.hits++;
      const i0 = Math.floor(a / FRAME);
      const i1 = Math.min(sf.voice.length, Math.ceil(b / FRAME));
      for (let i = i0; i < i1; i++) if (sf.voice[i]) talk++;
      frames += Math.max(0, i1 - i0);
      for (const g of segs) {
        if (g.label !== "FIGHT" || g.endMs < a || g.endMs > b - 300) continue;
        // A run of voice of 0.4 s or more starting within 3 s of the fight's end.
        let run = 0;
        for (let i = Math.floor(g.endMs / FRAME); i < Math.min(i1, Math.floor((g.endMs + 3000) / FRAME)); i++) {
          run = sf.voice[i] ? run + 1 : 0;
          if (run * FRAME >= 400) c.outburst = true;
        }
      }
    }
    const ws = d.words(clip.mediaKey);
    if (ws.length) c.transcribed = true;
    for (const w of ws) if (w.srcStartMs >= a && w.srcStartMs < b) c.words.push({ text: p.wordEdits?.[w.id] ?? w.text, atMs: at0 + (w.srcStartMs - a) });
  }
  c.words.sort((x, y) => x.atMs - y.atMs);
  c.fight = total ? Math.min(1, fightMs / total) : 0;
  c.quiet = total ? Math.min(1, quietMs / total) : 0;
  c.talk = frames ? talk / frames : 0;
  for (const e of elims) {
    if (e.seqF < r.startF || e.seqF >= r.endF) continue;
    if (e.elim.status === "confirmed") c.confirmed++;
    else c.possible++;
    c.lastElimMs = ((e.seqF - r.startF) / fpsValue(seqFps)) * 1000;
  }
  return c;
}
