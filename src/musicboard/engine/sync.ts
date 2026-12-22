/**
 * Elim Sync: where a song has to start (and, in Tight, where it jumps) so its hits land on Hayden's elims, with the
 * drop on the one that matters most. Pure and deterministic. It only ever returns pieces of music: it has no way to
 * move, trim or cut footage. Everything is in whole sequence frames, so Premiere gets exactly this alignment.
 */
import type { Hit } from "../../cinematic/music";
import type { MusicPiece, SyncStyle } from "../types";
import { lowerBound, type HitMap } from "./hits";

export interface SyncElim {
  id: string;
  /** Sequence frame. */
  f: number;
  hero?: boolean;
}

export interface SyncInput {
  /** The range, in sequence frames [startF, endF). */
  startF: number;
  endF: number;
  /** Music may start this early (a pre-roll) and end this late (the end of a phrase): kept music, the intro, frame 0. */
  minF: number;
  maxF: number;
  elims: readonly SyncElim[];
  map: HitMap;
  style: SyncStyle;
  /** Frames per second of the sequence. */
  fps: number;
  /** Tight: bar-jumps allowed per 8 s of music (0–3). */
  splicesPer8: number;
  /** "phrase": run on to the end of the phrase when that's within a bar; "fade": always fade at the range's end. */
  ending: "phrase" | "fade";
  loop: boolean;
  /** Protected clip: the drop may not play in the range at all. */
  noDrop?: boolean;
}

export type LandKind = Hit["kind"] | "off";
export interface Landing {
  elimId: string;
  f: number;
  /** The song moment under the elim (ms in the song). */
  songMs: number;
  /** Frames from the hit it is nearest to (+ = the hit comes later). */
  offF: number;
  kind: LandKind;
  /** Within one frame. */
  on: boolean;
  /** Within 60 ms: heard as together. */
  near: boolean;
}

export interface SyncResult {
  style: SyncStyle;
  pieces: MusicPiece[];
  startF: number;
  endF: number;
  fadeInF: number;
  fadeOutF: number;
  landings: Landing[];
  onHit: number;
  near: number;
  total: number;
  /** Where the drop plays (null: it isn't in this section). */
  dropF: number | null;
  /** The elim the drop lands on, within a frame. */
  dropOn: string | null;
  /** 0–1. */
  score: number;
  /** The song runs out this many frames before the range ends. */
  shortF: number;
  /** The song starts this many frames after the range does. */
  lateF: number;
  endsOnPhrase: boolean;
}

const KIND_W: Record<Hit["kind"], number> = { drop: 1, stop: 0.9, accent: 0.85, downbeat: 0.75 };
/** A bar-jump keeps this many bars either side of the drop untouched. */
export const DROP_GUARD_BARS = 2;
export const MAX_OPTIONS = 5;

interface Ctx {
  i: SyncInput;
  toF: (ms: number) => number;
  hitF: number[];
  hits: readonly Hit[];
  dropF: number | null;
  songEndF: number;
  beatF: number;
  barF: number;
  barsF: number[];
  phrasesF: number[];
  tolNear: number;
  tolFar: number;
}

const ctxOf = (i: SyncInput): Ctx => {
  const toF = (ms: number) => Math.round((ms / 1000) * i.fps);
  const beatF = Math.max(1, (i.map.beatMs / 1000) * i.fps);
  return {
    i,
    toF,
    hits: i.map.hits,
    hitF: i.map.hits.map((h) => toF(h.ms)),
    dropF: i.map.drop === null ? null : toF(i.map.drop),
    songEndF: Math.floor((i.map.durMs / 1000) * i.fps),
    beatF,
    barF: beatF * 4,
    barsF: i.map.bars.map(toF),
    phrasesF: i.map.phrases.map(toF),
    tolNear: Math.max(1, Math.floor(0.06 * i.fps)),
    tolFar: Math.max(1, Math.floor(0.12 * i.fps)),
  };
};

/** The best hit near a song frame: exact first, then close and strong. */
function hitNear(c: Ctx, songF: number, noDrop: boolean): { hit: Hit; f: number; d: number; value: number } | null {
  let best: { hit: Hit; f: number; d: number; value: number } | null = null;
  for (let k = lowerBound(c.hitF, songF - c.tolFar); k < c.hitF.length && c.hitF[k]! <= songF + c.tolFar; k++) {
    const h = c.hits[k]!;
    if (noDrop && h.kind === "drop") continue;
    const d = c.hitF[k]! - songF;
    const a = Math.abs(d);
    const credit = a <= 1 ? 1 : a <= c.tolNear ? 0.75 : 0.25;
    const value = credit * KIND_W[h.kind] * (0.5 + 0.5 * h.strength);
    if (!best || value > best.value || (value === best.value && a < Math.abs(best.d))) best = { hit: h, f: c.hitF[k]!, d, value };
  }
  return best;
}

/** The song frame playing at a sequence frame (null: no music there). */
export function songAt(pieces: readonly MusicPiece[], f: number): number | null {
  for (const p of pieces) if (f >= p.seqF && f < p.seqF + p.lenF) return p.songInF + (f - p.seqF);
  return null;
}

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
const weight = (e: SyncElim) => (e.hero ? 2 : 1);

/** The song frame the music would start on at this offset. */
const w0 = (c: Ctx, off: number) => startOf(c, off).songF;

/** How good one continuous alignment is, without building it (called a few hundred times per song). */
function quick(c: Ctx, off: number, drop: boolean): number {
  const { startF, endF } = c.i;
  const len = Math.max(1, endF - startF);
  let sum = 0;
  let w = 0;
  let dropHit = 0;
  const from = w0(c, off);
  for (const e of c.i.elims) {
    const we = weight(e);
    w += we;
    const s = e.f - off;
    if (s < from || s >= c.songEndF) continue;
    if (drop && c.dropF !== null && Math.abs(c.dropF - s) <= 1) dropHit = Math.max(dropHit, e.hero ? 1 : 0.35);
    sum += we * (hitNear(c, s, false)?.value ?? 0);
  }
  let v = w ? 0.6 * (sum / w) + 0.4 * dropHit : 0.5;
  const s0 = startF - off;
  if (s0 < 0) v -= 0.5 * Math.min(1, -s0 / len);
  if (endF - off > c.songEndF) v -= 0.6 * Math.min(1, (endF - off - c.songEndF) / len);
  if (s0 > c.beatF / 2) {
    const k = lowerBound(c.phrasesF, s0 - c.beatF / 2);
    if (!(k < c.phrasesF.length && c.phrasesF[k]! <= s0 + c.beatF / 2)) v -= 0.04;
  }
  // A drop that plays in the range on nothing is an anticlimax.
  if (c.dropF !== null && !dropHit && w) {
    const at = c.dropF + off;
    if (at >= startF && at < endF) v -= 0.12;
  }
  return v;
}

/** Where the music starts: a bar line at the range's start, or a pre-roll of up to a bar before it. */
function startOf(c: Ctx, off: number): { songF: number; fadeInF: number; lateF: number } {
  const { startF, minF } = c.i;
  const s0 = startF - off;
  if (s0 <= 0) return { songF: 0, fadeInF: 0, lateF: -s0 };
  const onPhrase = (f: number) => c.phrasesF[lowerBound(c.phrasesF, f)] === f;
  let k = lowerBound(c.barsF, s0 + 1) - 1;
  const bar = c.barsF[k];
  if (bar !== undefined && bar + off >= minF && s0 - bar <= Math.ceil(c.barF) + 1) return { songF: bar, fadeInF: onPhrase(bar) ? 0 : s0 - bar, lateF: 0 };
  // No room before the range (or before the first bar): the next bar line inside it.
  k++;
  const next = c.barsF[k];
  if (next !== undefined && next - s0 <= Math.ceil(c.barF) + 1) return { songF: next, fadeInF: 0, lateF: 0 };
  return { songF: s0, fadeInF: Math.round(c.beatF), lateF: 0 };
}

/** Where it ends: the end of a phrase within a bar after the range, else a one-beat fade at the range's end. */
function endOf(c: Ctx, off: number): { songF: number; fadeOutF: number; phrase: boolean; shortF: number } {
  const { endF, maxF, ending } = c.i;
  const s1 = endF - off;
  const beat = Math.max(1, Math.round(c.beatF));
  if (ending === "phrase") {
    const p = c.phrasesF[lowerBound(c.phrasesF, s1)];
    if (p !== undefined && p - s1 <= c.barF && p <= c.songEndF && p + off <= maxF) return { songF: p, fadeOutF: Math.max(1, Math.round(beat / 8)), phrase: true, shortF: 0 };
  }
  if (s1 > c.songEndF) return { songF: c.songEndF, fadeOutF: beat, phrase: false, shortF: s1 - c.songEndF };
  return { songF: s1, fadeOutF: beat, phrase: false, shortF: 0 };
}

interface Section {
  /** seq frame = song frame + off. */
  off: number;
  songIn: number;
  songOut: number;
}

function result(c: Ctx, style: SyncStyle, secs: Section[], fadeInF: number, fadeOutF: number, phrase: boolean, shortF: number, lateF: number, score: number): SyncResult {
  const pieces = secs.filter((s) => s.songOut > s.songIn).map((s) => ({ songInF: s.songIn, lenF: s.songOut - s.songIn, seqF: s.songIn + s.off }));
  const landings: Landing[] = [];
  for (const e of c.i.elims) {
    const s = songAt(pieces, e.f);
    if (s === null) {
      landings.push({ elimId: e.id, f: e.f, songMs: -1, offF: 0, kind: "off", on: false, near: false });
      continue;
    }
    const h = style === "soft" ? null : hitNear(c, s, false);
    const a = h ? Math.abs(h.d) : Infinity;
    landings.push({ elimId: e.id, f: e.f, songMs: (s / c.i.fps) * 1000, offF: h?.d ?? 0, kind: h && a <= c.tolNear ? h.hit.kind : "off", on: a <= 1, near: a <= c.tolNear });
  }
  let dropF: number | null = null;
  if (c.dropF !== null) for (const p of pieces) if (c.dropF >= p.songInF && c.dropF < p.songInF + p.lenF) dropF = p.seqF + (c.dropF - p.songInF);
  const dropOn = dropF === null || style === "soft" ? null : (c.i.elims.find((e) => Math.abs(e.f - dropF!) <= 1)?.id ?? null);
  const first = pieces[0];
  const last = pieces[pieces.length - 1];
  return {
    style,
    pieces,
    startF: first?.seqF ?? c.i.startF,
    endF: last ? last.seqF + last.lenF : c.i.startF,
    fadeInF: first ? Math.min(fadeInF, first.lenF) : 0,
    fadeOutF: last ? Math.min(fadeOutF, last.lenF) : 0,
    landings,
    onHit: landings.filter((l) => l.on).length,
    near: landings.filter((l) => l.near && !l.on).length,
    total: landings.length,
    dropF,
    dropOn,
    score: Math.max(0, Math.min(1, score)),
    shortF,
    lateF,
    endsOnPhrase: phrase,
  };
}

/** One unbroken stretch of the song at this offset, looped by whole phrases when that's allowed and needed. */
function straight(c: Ctx, style: SyncStyle, off: number, score: number): SyncResult | null {
  const a = startOf(c, off);
  const z = endOf(c, off);
  if (z.songF - a.songF < c.beatF) return null;
  const secs: Section[] = [{ off, songIn: a.songF, songOut: z.songF }];
  let short = z.shortF;
  let fadeOut = z.fadeOutF;
  if (short > 0 && c.i.loop && c.phrasesF.length >= 2) {
    // Leave on the last phrase line, come back in on an earlier one: phrase lines line up, so the beat never breaks.
    let guard = 0;
    while (short > 0 && guard++ < 64) {
      const cur = secs[secs.length - 1]!;
      const outAt = [...c.phrasesF].reverse().find((p) => p <= cur.songOut && p > cur.songIn + c.beatF);
      const back = c.phrasesF.find((p) => p >= (c.dropF !== null && c.i.noDrop ? 0 : c.phrasesF[0]!));
      if (outAt === undefined || back === undefined || outAt - back < c.barF) break;
      cur.songOut = outAt;
      const o2 = outAt + cur.off - back;
      const need = c.i.endF - o2;
      const end = Math.min(c.songEndF, need);
      if (end - back < c.beatF) break;
      secs.push({ off: o2, songIn: back, songOut: end });
      short = Math.max(0, need - c.songEndF);
      fadeOut = Math.max(1, Math.round(c.beatF));
    }
  }
  return result(c, style, secs, a.fadeInF, fadeOut, z.phrase && secs.length === 1, short, a.lateF, score);
}

/** Every start point worth trying for Natural, best first. */
function offsets(c: Ctx): { off: number; v: number }[] {
  const { elims, startF } = c.i;
  const cand = new Set<number>();
  const hero = elims.find((e) => e.hero) ?? elims[elims.length - 1];
  if (hero) {
    if (c.dropF !== null) for (const e of elims) cand.add(e.f - c.dropF);
    // The strongest hits on the hero: every one of them when the song has no drop.
    const order = c.hits.map((h, k) => ({ k, v: KIND_W[h.kind] * (0.5 + 0.5 * h.strength) })).sort((a, b) => b.v - a.v || a.k - b.k);
    for (const x of order.slice(0, c.dropF === null ? 160 : 48)) cand.add(hero.f - c.hitF[x.k]!);
  }
  if (!hero || c.dropF === null) for (const b of c.barsF) cand.add(startF - b);
  return [...cand].map((off) => ({ off, v: quick(c, off, true) })).sort((a, b) => b.v - a.v || b.off - a.off);
}

/** Options that start at clearly different places in the song (at least two beats apart), best first. */
function distinct<T extends { off: number }>(c: Ctx, xs: readonly T[], n: number): T[] {
  const out: T[] = [];
  for (const x of xs) {
    if (out.some((y) => Math.abs(y.off - x.off) < 2 * c.beatF)) continue;
    out.push(x);
    if (out.length >= n) break;
  }
  return out;
}

const dropPlays = (c: Ctx, r: SyncResult) => c.dropF !== null && r.pieces.some((p) => c.dropF! >= p.songInF && c.dropF! < p.songInF + p.lenF);

function soft(c: Ctx): SyncResult[] {
  const { startF, endF } = c.i;
  const len = Math.max(1, endF - startF);
  const starts = c.phrasesF.length ? c.phrasesF : [0];
  const opts: { off: number; v: number }[] = [];
  for (const p of [...new Set([...starts, 0])]) {
    const off = startF - p;
    let v = 0.55;
    if (p + len > c.songEndF) v -= 0.6 * Math.min(1, (p + len - c.songEndF) / len);
    const e = endOf(c, off);
    if (e.phrase) v += 0.15;
    // The start of a song is written as a start.
    if (p === starts[0]) v += 0.05;
    if (c.dropF !== null && c.dropF >= p && c.dropF < p + len) v -= 0.1;
    opts.push({ off, v });
  }
  opts.sort((a, b) => b.v - a.v || b.off - a.off);
  const out: SyncResult[] = [];
  for (const o of distinct(c, opts, 40)) {
    const r = straight(c, "soft", o.off, o.v);
    if (!r || (c.i.noDrop && dropPlays(c, r))) continue;
    out.push(r);
    if (out.length >= MAX_OPTIONS) break;
  }
  return out;
}

/**
 * Tight: start from a Natural alignment, then before each elim that misses, jump in the song so it lands. Every
 * splice comes IN on a bar line; the piece before it is cut where the new bar has to start, at most half a beat from
 * its own bar line. Never within two bars of the drop, never in the song's first or last bar.
 */
export function tighten(c: Ctx, off0: number): Section[] {
  const { i } = c;
  const a = startOf(c, off0);
  const z = endOf(c, off0);
  const maxSplices = Math.ceil((i.endF - i.startF) / i.fps / 8) * Math.max(0, Math.min(3, Math.round(i.splicesPer8)));
  const guard = Math.ceil(DROP_GUARD_BARS * c.barF);
  const minPiece = Math.ceil(c.beatF);
  const secs: Section[] = [{ off: off0, songIn: a.songF, songOut: z.songF }];
  if (!maxSplices || c.barsF.length < 4) return secs;
  const firstBar = c.barsF[1]!;
  const lastBar = c.barsF[c.barsF.length - 2]!;
  const dropSeq = c.dropF === null ? null : c.dropF + off0;
  const nearDrop = (songF: number) => c.dropF !== null && Math.abs(songF - c.dropF) < guard;
  const elims = [...i.elims].sort((x, y) => x.f - y.f);
  const hero = elims.find((e) => e.hero) ?? elims[elims.length - 1];
  const lands = (off: number, f: number) => {
    const h = hitNear(c, f - off, false);
    return !!h && Math.abs(h.d) <= 1;
  };
  // Elims the drop's own neighbourhood already decides stay as Natural left them.
  const fixed = (f: number) => (dropSeq !== null && Math.abs(f - dropSeq) < guard) || f === hero?.f;

  /** The best jump that puts `e` on a hit, entering after `after` (seq). `back`: must be off0 again (before the drop). */
  const jump = (cur: Section, e: number, after: number, back: boolean): { off: number; inF: number; at: number; cost: number } | null => {
    let best: { off: number; inF: number; at: number; cost: number } | null = null;
    const consider = (off: number, bar: number, extra: number) => {
      const at = bar + off;
      if (at <= after + minPiece || at > e || at + minPiece > i.endF || bar < firstBar || bar > lastBar || nearDrop(bar)) return;
      const out = at - cur.off;
      if (out > c.songEndF || out - cur.songIn < minPiece || nearDrop(out) || out < firstBar || out > c.barsF[c.barsF.length - 1]!) return;
      // The outgoing piece may not run through the drop unless that is where Natural put it.
      if (c.dropF !== null && cur.songIn <= c.dropF && out > c.dropF && cur.off !== off0) return;
      if (c.dropF !== null && off !== off0 && bar <= c.dropF && e - off >= c.dropF) return;
      const k = lowerBound(c.barsF, out);
      const dBar = Math.min(Math.abs((c.barsF[k] ?? Infinity) - out), Math.abs(out - (c.barsF[k - 1] ?? -Infinity)));
      if (dBar > c.beatF / 2 + 1) return;
      const far = Math.abs(bar - out) / c.barF;
      // Smoothest first: a small slip at the join, not far in the song, and not right on top of the elim.
      const cost = (dBar / c.beatF) * 2 + Math.min(far, 32) * 0.02 + (e - at < c.beatF ? 0.3 : 0) + extra;
      if (!best || cost < best.cost - 1e-9) best = { off, inF: bar, at, cost };
    };
    if (back) {
      for (let k = 0; k < c.barsF.length; k++) consider(off0, c.barsF[k]!, 0);
      return best;
    }
    for (let k = 0; k < c.hits.length; k++) {
      const h = c.hits[k]!;
      if (h.kind === "drop") continue;
      const hF = c.hitF[k]!;
      const off = e - hF;
      const extra = (1 - KIND_W[h.kind] * (0.5 + 0.5 * h.strength)) * 0.6;
      const b1 = lowerBound(c.barsF, hF + 1) - 1;
      for (let b = b1; b >= 0 && b > b1 - 4; b--) consider(off, c.barsF[b]!, extra + (b1 - b) * 0.02);
    }
    return best;
  };

  let done = Math.max(i.startF, a.songF + off0) - 1;
  let used = 0;
  const push = (j: { off: number; inF: number; at: number }) => {
    const cur = secs[secs.length - 1]!;
    cur.songOut = j.at - cur.off;
    secs.push({ off: j.off, songIn: j.inF, songOut: Math.min(c.songEndF, z.songF + off0 - j.off) });
    used++;
  };
  for (const e of elims) {
    const cur = secs[secs.length - 1]!;
    const isHero = e === hero;
    if (isHero || (dropSeq !== null && fixed(e.f))) {
      // Back to the alignment that puts the drop on the hero, if a jump took us off it.
      if (cur.off !== off0 && used < maxSplices) {
        const target = dropSeq !== null && dropSeq <= e.f + guard ? Math.min(e.f, dropSeq) : e.f;
        const j = jump(cur, target, done, true);
        if (j) push(j);
      }
      done = e.f;
      continue;
    }
    if (lands(cur.off, e.f)) {
      done = e.f;
      continue;
    }
    // One jump is always kept back to get home to the drop.
    const heroAhead = !!hero && hero.f > e.f;
    if (used + (heroAhead ? 1 : 0) >= maxSplices) {
      done = Math.max(done, e.f);
      continue;
    }
    const j = jump(cur, e.f, done, false);
    if (j) {
      const undo = { out: cur.songOut, n: secs.length, used };
      push(j);
      if (heroAhead) {
        // Only if we can still get home before the hero (or it lands anyway).
        const now = secs[secs.length - 1]!;
        const t = dropSeq !== null ? Math.min(hero.f, dropSeq) : hero.f;
        if (!jump(now, t, e.f, true)) {
          secs.length = undo.n;
          cur.songOut = undo.out;
          used = undo.used;
        }
      }
    }
    done = e.f;
  }
  const last = secs[secs.length - 1]!;
  last.songOut = Math.min(c.songEndF, i.endF - last.off, last.off === off0 ? z.songF : Infinity);
  if (last.off === off0) last.songOut = z.songF;
  return secs.filter((s) => s.songOut > s.songIn);
}

function scoreOf(c: Ctx, r: SyncResult): number {
  let sum = 0;
  let w = 0;
  let drop = 0;
  for (const e of c.i.elims) {
    const we = weight(e);
    w += we;
    const s = songAt(r.pieces, e.f);
    if (s === null) continue;
    sum += we * (hitNear(c, s, false)?.value ?? 0);
    if (r.dropOn === e.id) drop = Math.max(drop, e.hero ? 1 : 0.35);
  }
  let v = w ? 0.6 * (sum / w) + 0.4 * drop : 0.5;
  // The drop playing in the range on nothing is an anticlimax.
  if (w && !drop && r.dropF !== null && r.dropF >= c.i.startF && r.dropF < c.i.endF) v -= 0.12;
  const len = Math.max(1, c.i.endF - c.i.startF);
  v -= 0.6 * Math.min(1, r.shortF / len) + 0.5 * Math.min(1, r.lateF / len);
  return v - 0.01 * Math.max(0, r.pieces.length - 1);
}

/** The best ways to line this song up, best first (at most five; none when the style can't work for this song). */
export function solve(input: SyncInput): SyncResult[] {
  if (input.endF <= input.startF || input.map.durMs <= 0) return [];
  const last = input.elims.length ? input.elims.reduce((a, b) => (b.f > a.f ? b : a)) : null;
  const hasHero = input.elims.some((e) => e.hero);
  // The hero: the one he chose, else the last elim in the range (the finishing one).
  const i: SyncInput = hasHero || !last ? input : { ...input, elims: input.elims.map((e) => (e === last ? { ...e, hero: true } : e)) };
  const c = ctxOf(i);
  if (i.style === "soft" || i.map.unsure || i.noDrop) return soft(c);
  if (!i.elims.length) {
    // Beat only: bar and phrase starts. The same search, without targets.
    const xs = distinct(c, [...new Set(c.phrasesF.length ? c.phrasesF : c.barsF)].map((b) => ({ off: i.startF - b, v: quick(c, i.startF - b, true) })).sort((a, b) => b.v - a.v || b.off - a.off), MAX_OPTIONS);
    return xs.flatMap((x) => straight(c, i.style, x.off, x.v) ?? []);
  }
  if (i.style === "drop") {
    if (c.dropF === null) return [];
    const hero = i.elims.find((e) => e.hero)!;
    const rest = [hero, ...[...i.elims].reverse().filter((e) => e !== hero)];
    return rest.slice(0, MAX_OPTIONS).flatMap((e) => straight(c, "drop", e.f - c.dropF!, quick(c, e.f - c.dropF!, true)) ?? []);
  }
  const nat = distinct(c, offsets(c), MAX_OPTIONS);
  if (i.style === "natural") return nat.flatMap((x) => straight(c, "natural", x.off, x.v) ?? []).map((r) => ({ ...r, score: clamp01(scoreOf(c, r)) })).sort((a, b) => b.score - a.score);
  const out: SyncResult[] = [];
  for (const x of nat) {
    const flat = straight(c, "tight", x.off, x.v);
    if (!flat) continue;
    const secs = tighten(c, x.off);
    const z = endOf(c, x.off);
    const home = secs[secs.length - 1]?.off === x.off;
    const a = startOf(c, x.off);
    const r = result(c, "tight", secs, a.fadeInF, home ? z.fadeOutF : Math.round(c.beatF), home && z.phrase, Math.max(0, i.endF - ((secs[secs.length - 1]?.songOut ?? 0) + (secs[secs.length - 1]?.off ?? 0))), a.lateF, 0);
    // A jump has to earn its place: only when more elims land and the whole is better for it.
    const best = r.pieces.length > 1 && r.onHit > flat.onHit && scoreOf(c, r) > scoreOf(c, flat) ? r : flat;
    out.push({ ...best, score: clamp01(scoreOf(c, best)) });
  }
  return out.sort((a, b) => b.score - a.score);
}
