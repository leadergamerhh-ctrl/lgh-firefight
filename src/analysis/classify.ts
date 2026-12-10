/**
 * The classifier (§5): analysis lanes + track roles + settings → labelled segments. Pure and deterministic; runs
 * in a Web Worker so re-labelling after a settings change is instant (the audio is never re-read).
 *
 * 1. Per 50 ms frame: talking (mic / party voice; voice on the mix when there's nothing better) and game action.
 * 2. Frame label: action → FIGHT (talk over action is still a fight); talk → TALK; otherwise, from the game track:
 *    silent → DEAD AIR (only when it lasts the "count as dead air after" time, else QUIET PLAY); a still or
 *    menu-like picture (≥ 3 s) or low motion with the game at its quiet level → DOWNTIME; else QUIET PLAY.
 *    No game track, or a mix-only file where voice and game can't be told apart → UNSURE. Mix-only is never
 *    DEAD AIR (silence on a mix can't prove the game was silent).
 * 3. Segments shorter than 1.0 s fold into a neighbour by priority FIGHT > TALK > QUIET > UNSURE > DOWNTIME >
 *    DEAD AIR. A FIGHT is never downgraded: a short fight grows to the minimum instead.
 * 4. Fights closer than the merge window (8 s) join, absorbing quiet gaps (never a gap with talk in it).
 * 5. Fights get a 2.0 s lead-in and a 2.5 s tail. Battle royale: long silent-voice quiet play right after a fight
 *    becomes DOWNTIME.
 * 6. ★ REACTION: talk that starts within 6 s after a fight ends.
 * 7. Safe edges: every boundary sits ≥ 0.5 s from a shot-like sound and outside talking (0.4 s before / 0.6 s
 *    after a word), snapped to a video frame.
 * 8. Evidence, ≈ shot-like count, intensity and confidence for every segment.
 */
import { FRAME_MS, type AnalysisSettings, type Label, type Lanes, type Role, type Segment, type TrackLane } from "../core/types";
import { gameActivity, excessAt, hitWindow, motionFrames, SILENCE_DB, type GameLane } from "./activity";
import { bleedMask } from "./bleed";
import { safeEdge, type EdgeCtx } from "./edges";
import { thresholdDb } from "./presets";
import { pickTracks } from "./roles";

export const REACTION_WINDOW_MS = 6000;
export const STATIC_DIFF = 0.06;
export const STATIC_EDGES = 0.02;
export const STATIC_MS = 3000;
/** Mean luma change (0–255, 160×90) between samples ~2 s apart below which the picture is "low motion". */
export const LOW_MOTION_DIFF = 2;

const PRIORITY: Record<Label, number> = { FIGHT: 6, TALK: 5, QUIET: 4, UNSURE: 3, DOWNTIME: 2, DEAD_AIR: 1 };

export interface Frames {
  voice: Uint8Array;
  active: Uint8Array;
  labels: Label[];
  game: GameLane | null;
  /** Voice padded 0.4 s before / 0.6 s after, for safe edges. */
  voicePad: Uint8Array;
  hitTimes: Float64Array;
  mixOnly: boolean;
}

const maxOf = (arrs: Float32Array[], n: number) => {
  const out = new Float32Array(n).fill(-100);
  for (const a of arrs) for (let i = 0; i < Math.min(n, a.length); i++) if (a[i]! > out[i]!) out[i] = a[i]!;
  return out;
};

/**
 * Several Game tracks (1.2): one lane that, frame by frame, follows the loudest game track over its own quiet
 * level, with hits and booms from all of them. One game track is used as it is.
 */
export function mergeGames(games: TrackLane[]): TrackLane | undefined {
  if (games.length <= 1) return games[0];
  const n = Math.max(...games.map((g) => g.db.length));
  const pick = () => new Float32Array(n);
  const out: TrackLane = { index: games[0]!.index, db: pick(), lowDb: pick(), base: pick(), st: pick(), vad: new Uint8Array(n), hits: new Uint8Array(n), boom: new Uint8Array(n), hitTimes: new Float64Array(0) };
  for (let i = 0; i < n; i++) {
    let best: TrackLane | null = null;
    let ex = -Infinity;
    for (const g of games) {
      if (i >= g.db.length) continue;
      const e = g.st[i]! - g.base[i]!;
      if (best === null || e > ex) {
        best = g;
        ex = e;
      }
      if (g.hits[i]) out.hits[i] = 1;
      if (g.boom[i]) out.boom[i] = 1;
      if (g.vad[i]) out.vad[i] = 1;
    }
    if (best) {
      out.db[i] = best.db[i]!;
      out.lowDb[i] = best.lowDb[i] ?? best.db[i]!;
      out.base[i] = best.base[i]!;
      out.st[i] = best.st[i]!;
    } else out.db[i] = out.st[i] = out.base[i] = out.lowDb[i] = -100;
  }
  out.hitTimes = Float64Array.from(games.flatMap((g) => Array.from(g.hitTimes))).sort();
  return out;
}

export function frameStates(l: Lanes, roles: Role[], s: AnalysisSettings): Frames {
  const n = l.frames;
  const pick = pickTracks(roles);
  const ok = (i: number) => l.tracks[i] && !l.tracks[i]!.error && l.tracks[i]!.db.length > 0;
  const mic = pick.mic.filter(ok).map((i) => l.tracks[i]!);
  const party = pick.party.filter(ok).map((i) => l.tracks[i]!);
  const games = pick.game.filter(ok).map((i) => l.tracks[i]!);
  const mixes = pick.mix.filter(ok).map((i) => l.tracks[i]!);
  const voiceTracks = mic.length || party.length ? [...mic, ...party] : games.length ? [] : mixes;
  const voice = new Uint8Array(n);
  for (const t of voiceTracks) for (let i = 0; i < Math.min(n, t.vad.length); i++) if (t.vad[i]) voice[i] = 1;
  const gt = mergeGames(games) ?? (mixes[0] && !games.length ? mixes[0] : undefined);
  const mixOnly = !games.length && !!mixes.length;
  let game: GameLane | null = null;
  if (gt) {
    let bleed = new Uint8Array(gt.db.length);
    if (s.bleedGuard && !mixOnly && mic.length) {
      const vdb = maxOf(mic.map((m) => m.db), gt.db.length);
      const vad = new Uint8Array(gt.db.length);
      for (const m of mic) for (let i = 0; i < Math.min(vad.length, m.vad.length); i++) if (m.vad[i]) vad[i] = 1;
      bleed = bleedMask(vdb, vad, gt.db, gt.base) as Uint8Array<ArrayBuffer>;
    }
    game = { source: mixOnly ? "mixed" : "game", db: gt.db, st: gt.st, base: gt.base, hits: gt.hits, boom: gt.boom, bleed, hitTimes: gt.hitTimes };
  }
  const thr = thresholdDb(s);
  const active = game ? gameActivity(game, thr, s.hitsPerSec, voice) : new Uint8Array(n);
  const hw = game ? hitWindow(game) : null;
  // Motion
  const mo = s.useMotion && l.motion && l.motion.samples.length > 1 ? motionFrames(l.motion.samples, n, Math.max(6000, l.motion.spacingMs * 3)) : null;
  const still = new Uint8Array(n);
  if (mo && l.motion) {
    const sm = l.motion.samples;
    const isStill = (k: number) => !Number.isNaN(sm[k]!.diff) && sm[k]!.diff < STATIC_DIFF && sm[k]!.edges >= STATIC_EDGES;
    for (let k = 1; k < sm.length; ) {
      if (!isStill(k)) {
        k++;
        continue;
      }
      let j = k;
      while (j < sm.length && isStill(j)) j++;
      const from = sm[k - 1]!.tMs;
      const to = sm[j - 1]!.tMs;
      if (to - from >= STATIC_MS - 1) for (let i = Math.floor(from / FRAME_MS); i < Math.min(n, Math.ceil(to / FRAME_MS)); i++) still[i] = 1;
      k = j;
    }
  }
  const nearVoice = new Uint8Array(n);
  if (mixOnly) {
    const R = Math.round(500 / FRAME_MS);
    for (let i = 0; i < n; i++) if (voice[i]) for (let k = Math.max(0, i - R); k <= Math.min(n - 1, i + R); k++) nearVoice[k] = 1;
  }
  const labels: Label[] = new Array<Label>(n);
  for (let i = 0; i < n; i++) {
    let k: Label;
    if (active[i]) k = "FIGHT";
    else if (voice[i]) k = "TALK";
    else if (!game) k = "UNSURE";
    else if (mixOnly && (game.db[i]! < SILENCE_DB || nearVoice[i] || hw![i]! > 0 || excessAt(game, i, voice) >= thr - 3)) k = "UNSURE";
    else if (game.db[i]! < SILENCE_DB) k = "DEAD_AIR";
    else if (mo && !Number.isNaN(mo.diff[i]!) && (still[i] || (mo.diff[i]! < LOW_MOTION_DIFF && excessAt(game, i, voice) < 3))) k = "DOWNTIME";
    else k = "QUIET";
    labels[i] = k;
  }
  // Silence shorter than the dead-air time is just a quiet moment.
  const deadF = Math.round(s.deadAirAfterMs / FRAME_MS);
  for (let i = 0; i < n; ) {
    if (labels[i] !== "DEAD_AIR") {
      i++;
      continue;
    }
    let j = i;
    while (j < n && labels[j] === "DEAD_AIR") j++;
    if (j - i < deadF) for (let k = i; k < j; k++) labels[k] = "QUIET";
    i = j;
  }
  const voicePad = new Uint8Array(n);
  const pre = Math.round(400 / FRAME_MS);
  const post = Math.round(600 / FRAME_MS);
  for (let i = 0; i < n; i++) if (voice[i]) for (let k = Math.max(0, i - pre); k <= Math.min(n - 1, i + post); k++) voicePad[k] = 1;
  return { voice, active, labels, game, voicePad, hitTimes: game ? game.hitTimes : new Float64Array(0), mixOnly };
}

export interface Run {
  a: number;
  b: number;
  label: Label;
}

export function runsOf(labels: Label[]): Run[] {
  const out: Run[] = [];
  for (let i = 0; i < labels.length; ) {
    let j = i;
    while (j < labels.length && labels[j] === labels[i]) j++;
    out.push({ a: i, b: j, label: labels[i]! });
    i = j;
  }
  return out;
}

function coalesce(runs: Run[]): Run[] {
  const out: Run[] = [];
  for (const r of runs) {
    if (r.b <= r.a) continue;
    const last = out[out.length - 1];
    if (last && last.label === r.label && last.b === r.a) last.b = r.b;
    else out.push({ ...r });
  }
  return out;
}

/** Folds runs shorter than `minF` into neighbours; FIGHT (and TALK) grow instead of being downgraded. */
export function fold(input: Run[], minF: number): Run[] {
  let runs = coalesce(input);
  const grown = new Set<Run>();
  for (let pass = 0; pass < 60; pass++) {
    let changed = false;
    for (let j = 0; j < runs.length && runs.length > 1; j++) {
      const r = runs[j]!;
      const len = r.b - r.a;
      if (len >= minF || grown.has(r) || len <= 0) continue;
      let li = j - 1;
      while (li >= 0 && runs[li]!.b <= runs[li]!.a) li--;
      let ri = j + 1;
      while (ri < runs.length && runs[ri]!.b <= runs[ri]!.a) ri++;
      const L = runs[li];
      const R = runs[ri];
      const keeper = r.label === "FIGHT" || r.label === "TALK";
      if (keeper) {
        // Same-kind (or higher) neighbour absorbs it; a fight only ever joins a fight.
        const ok = (x: Run | undefined): x is Run => !!x && (r.label === "FIGHT" ? x.label === "FIGHT" : x.label === "TALK" || x.label === "FIGHT");
        const act = [L, R].filter(ok);
        if (act.length) {
          const t = act.length === 2 ? (act[0]!.b - act[0]!.a >= act[1]!.b - act[1]!.a ? act[0]! : act[1]!) : act[0]!;
          if (t === L) L.b = r.b;
          else R!.a = r.a;
          r.b = r.a;
        } else {
          let need = minF - len;
          const lCan = L ? L.b - L.a - (L.label === "FIGHT" ? L.b - L.a : 0) : 0;
          const rCan = R ? R.b - R.a - (R.label === "FIGHT" ? R.b - R.a : 0) : 0;
          const takeL = Math.min(lCan, Math.ceil(need / 2));
          need -= takeL;
          const takeR = Math.min(rCan, need);
          need -= takeR;
          const moreL = Math.min(lCan - takeL, need);
          if (L) L.b -= takeL + moreL;
          r.a -= takeL + moreL;
          if (R) R.a += takeR;
          r.b += takeR;
          grown.add(r);
        }
        changed = true;
      } else {
        const opts = [L, R].filter((x): x is Run => !!x);
        const t = opts.sort((p, q) => PRIORITY[q.label] - PRIORITY[p.label] || q.b - q.a - (p.b - p.a))[0]!;
        if (t === L) L.b = r.b;
        else R!.a = r.a;
        r.b = r.a;
        changed = true;
      }
    }
    const next = coalesce(runs);
    const keep = new Set<Run>();
    for (const g of grown) {
      const m = next.find((x) => x.a <= g.a && x.b >= g.b && x.label === g.label);
      if (m) keep.add(m);
    }
    grown.clear();
    for (const k of keep) grown.add(k);
    runs = next;
    if (!changed) break;
  }
  return runs;
}

interface Raw {
  startMs: number;
  endMs: number;
  label: Label;
}

/** Joins fights closer than `mergeMs`; never swallows a gap with talk in it. */
export function mergeFights(blocks: Raw[], mergeMs: number): Raw[] {
  const out: Raw[] = [];
  for (let i = 0; i < blocks.length; ) {
    const b = blocks[i]!;
    if (b.label !== "FIGHT") {
      out.push(b);
      i++;
      continue;
    }
    let last = i;
    for (let j = i + 1; j < blocks.length; j++) {
      const c = blocks[j]!;
      if (c.label === "TALK") break;
      if (c.label === "FIGHT") {
        if (c.startMs - blocks[last]!.endMs <= mergeMs) last = j;
        else break;
      } else if (c.startMs - blocks[last]!.endMs > mergeMs) break;
    }
    out.push({ startMs: b.startMs, endMs: blocks[last]!.endMs, label: "FIGHT" });
    i = last + 1;
  }
  return out;
}

/**
 * Fight lead-in and tail: each fight grows by `leadMs` before and `tailMs` after, through any blocks in the way
 * (never into another fight or into talk). Whatever is left of a non-fight block shorter than the minimum joins the fight.
 */
export function padFights(blocks: Raw[], leadMs: number, tailMs: number, minMs: number, durMs: number): Raw[] {
  const fights = blocks.map((b, i) => ({ b, i })).filter((x) => x.b.label === "FIGHT");
  // Talk is kept anyway, so a fight never grows into it (the ★ reaction keeps its own clip).
  const grown: Raw[] = fights.map(({ b, i }) => {
    let prevEnd = 0;
    for (let j = i - 1; j >= 0; j--)
      if (blocks[j]!.label === "FIGHT" || blocks[j]!.label === "TALK") {
        prevEnd = blocks[j]!.endMs;
        break;
      }
    let nextStart = durMs;
    for (let j = i + 1; j < blocks.length; j++)
      if (blocks[j]!.label === "FIGHT" || blocks[j]!.label === "TALK") {
        nextStart = blocks[j]!.startMs;
        break;
      }
    return { startMs: Math.max(prevEnd, b.startMs - leadMs, 0), endMs: Math.min(nextStart, b.endMs + tailMs, durMs), label: "FIGHT" };
  });
  // Cut the fights out of everything else.
  const pieces: Raw[] = [...grown];
  for (const b of blocks) {
    if (b.label === "FIGHT") continue;
    let segs: Raw[] = [{ ...b }];
    for (const f of grown) {
      if (f.endMs <= b.startMs || f.startMs >= b.endMs) continue;
      segs = segs.flatMap((x) => {
        const out: Raw[] = [];
        if (f.startMs > x.startMs) out.push({ ...x, endMs: Math.min(x.endMs, f.startMs) });
        if (f.endMs < x.endMs) out.push({ ...x, startMs: Math.max(x.startMs, f.endMs) });
        return out.filter((o) => o.endMs > o.startMs);
      });
    }
    pieces.push(...segs);
  }
  pieces.sort((x, y) => x.startMs - y.startMs);
  // Slivers next to a fight join it.
  const out: Raw[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const x = { ...pieces[i]! };
    const last = out[out.length - 1];
    const next = pieces[i + 1];
    if (x.label !== "FIGHT" && x.endMs - x.startMs < minMs) {
      if (last?.label === "FIGHT" && last.endMs === x.startMs) {
        last.endMs = x.endMs;
        continue;
      }
      if (next?.label === "FIGHT" && next.startMs === x.endMs) {
        pieces[i + 1] = { ...next, startMs: x.startMs };
        continue;
      }
    }
    if (last && last.label === x.label && last.endMs === x.startMs) last.endMs = x.endMs;
    else out.push(x);
  }
  return out;
}

function lowerBound(a: ArrayLike<number>, x: number): number {
  let lo = 0;
  let hi = a.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (a[m]! < x) lo = m + 1;
    else hi = m;
  }
  return lo;
}

const sec = (ms: number) => (ms >= 10000 ? `${Math.round(ms / 1000)} s` : `${(ms / 1000).toFixed(1)} s`);

function describe(r: Raw, idx: number, l: Lanes, fs: Frames, s: AnalysisSettings, mo: boolean): Segment {
  const a = Math.max(0, Math.floor(r.startMs / FRAME_MS));
  const b = Math.min(l.frames, Math.ceil(r.endMs / FRAME_MS));
  const n = Math.max(1, b - a);
  let talkF = 0;
  for (let i = a; i < b; i++) talkF += fs.voice[i]!;
  const ev: string[] = [];
  ev.push(talkF ? `talking for ${sec(talkF * FRAME_MS)}` : "nobody talking");
  const g = fs.game;
  let hits = 0;
  let booms = 0;
  let intensity = 0;
  if (g) {
    const ex: number[] = [];
    let silent = 0;
    let bleed = 0;
    for (let i = a; i < b; i++) {
      const e = excessAt(g, i, fs.voice);
      if (e > -Infinity && g.db[i]! >= SILENCE_DB) ex.push(e);
      if (g.db[i]! < SILENCE_DB) silent++;
      if (g.bleed[i]) bleed++;
      if (g.boom[i] && !g.boom[i - 1]) booms++;
    }
    ex.sort((p, q) => p - q);
    const p75 = ex.length ? ex[Math.floor(ex.length * 0.75)]! : NaN;
    hits = lowerBound(g.hitTimes, r.endMs) - lowerBound(g.hitTimes, r.startMs);
    if (r.label === "FIGHT") ev.push(`game sound ${Math.max(0, Math.round(p75))} dB over its quiet level`);
    else if (silent > n * 0.8) ev.push(fs.mixOnly ? "the mixed track is silent" : "game track silent");
    else if (Number.isFinite(p75)) ev.push(p75 >= 3 ? `game sound ${Math.round(p75)} dB over its quiet level (under the action threshold)` : "game sound at its quiet level");
    if (hits) ev.push(`≈ ${hits} shot-like sound${hits === 1 ? "" : "s"}`);
    if (booms) ev.push(`${booms} explosion-like rumble${booms === 1 ? "" : "s"}`);
    if (bleed * FRAME_MS >= 500) ev.push(`your voice leaking into the game track was ignored (${sec(bleed * FRAME_MS)})`);
    if (fs.mixOnly) ev.push("only a mixed track: game and voice can't be separated, so this is less certain");
    if (r.label === "FIGHT") {
      const e = Number.isFinite(p75) ? Math.min(1, Math.max(0, (p75 - thresholdDb(s) + 3) / 15)) : 0;
      const d = Math.min(1, hits / Math.max(1, (r.endMs - r.startMs) / 1000) / 6);
      intensity = Math.max(1, Math.min(5, 1 + Math.round(4 * (0.5 * e + 0.5 * d) + (booms ? 0.5 : 0))));
    }
  } else ev.push("no game track to measure action");
  if (mo && l.motion) {
    const inR = l.motion.samples.filter((m) => m.tMs > r.startMs && m.tMs <= r.endMs && !Number.isNaN(m.diff));
    if (inR.length) {
      const still = inR.filter((m) => m.diff < STATIC_DIFF && m.edges >= STATIC_EDGES).length;
      const low = inR.filter((m) => m.diff < LOW_MOTION_DIFF).length;
      ev.push(still > inR.length / 2 ? "still, menu-like picture" : low > inR.length / 2 ? "picture barely moving" : "picture moving normally");
    }
  } else if (!s.useMotion) ev.push("picture motion switched off");
  let confidence: Segment["confidence"] = "high";
  if (!g || fs.mixOnly || r.label === "UNSURE") confidence = "low";
  else if (r.label === "QUIET" && !mo) confidence = "medium";
  return { id: `s${idx}_${Math.round(r.startMs)}`, startMs: Math.round(r.startMs), endMs: Math.round(r.endMs), label: r.label, reaction: false, hits, booms, intensity, talkMs: talkF * FRAME_MS, confidence, evidence: ev };
}

export interface ClassifyResult {
  segments: Segment[];
  frames: Frames;
}

/**
 * Callout: frames where the speech engine heard words turn parts of non-fight segments into TALK (padded like the
 * voice detector: 0.4 s before, 0.6 s after). It runs on the finished segments, so every FIGHT segment is exactly
 * what it was without words. New edges get the usual safe-edge treatment, kept inside the segment they split.
 */
function addWordTalk(segs: Segment[], talk: Uint8Array, l: Lanes, fs: Frames, s: AnalysisSettings, mo: boolean, ctx: EdgeCtx, fps: number): Segment[] {
  const pre = Math.round(400 / FRAME_MS);
  const post = Math.round(600 / FRAME_MS);
  const n = Math.min(talk.length, l.frames);
  const pad = new Uint8Array(n);
  for (let i = 0; i < n; i++) if (talk[i]) for (let k = Math.max(0, i - pre); k <= Math.min(n - 1, i + post); k++) pad[k] = 1;
  const frameMs = 1000 / fps;
  const out: Segment[] = [];
  segs.forEach((g, gi) => {
    if (g.label === "FIGHT" || g.label === "TALK") return void out.push(g);
    const a = Math.max(0, Math.floor(g.startMs / FRAME_MS));
    const b = Math.min(n, Math.ceil(g.endMs / FRAME_MS));
    const pieces: Raw[] = [];
    let t = g.startMs;
    for (let i = a; i < b; ) {
      if (!pad[i]) {
        i++;
        continue;
      }
      let j = i;
      while (j < b && pad[j]) j++;
      const snap = (ms: number, dir: -1 | 1, lo: number, hi: number) => Math.max(lo, Math.min(hi, Math.round(Math.round(safeEdge(ms, dir, ctx, 1500).t / frameMs) * frameMs)));
      // A talk piece's edges move outward (keep more talk), never past the segment or the previous piece.
      const s0 = i * FRAME_MS <= g.startMs ? g.startMs : snap(i * FRAME_MS, -1, t, g.endMs);
      const e0 = j * FRAME_MS >= g.endMs ? g.endMs : snap(j * FRAME_MS, 1, s0, g.endMs);
      if (e0 - s0 >= s.minSegmentMs) {
        if (s0 - t >= s.minSegmentMs) pieces.push({ startMs: t, endMs: s0, label: g.label });
        else if (pieces.length && pieces[pieces.length - 1]!.label === "TALK") pieces[pieces.length - 1]!.endMs = s0;
        else if (s0 > t) pieces.push({ startMs: t, endMs: s0, label: g.label });
        pieces.push({ startMs: s0, endMs: e0, label: "TALK" });
        t = e0;
      }
      i = Math.max(j, Math.ceil(t / FRAME_MS));
    }
    if (!pieces.length) return void out.push(g);
    if (g.endMs - t >= s.minSegmentMs || pieces[pieces.length - 1]!.label !== "TALK") pieces.push({ startMs: t, endMs: g.endMs, label: g.label });
    else pieces[pieces.length - 1]!.endMs = g.endMs;
    for (const [k, r] of pieces.entries()) {
      if (r.endMs <= r.startMs) continue;
      const d = describe(r, gi, l, fs, s, mo);
      out.push({ ...d, id: `s${gi}w${k}_${Math.round(r.startMs)}`, edgeMovedMs: [0, 0] });
    }
  });
  for (const g of out) {
    let w = 0;
    for (let k = Math.floor(g.startMs / FRAME_MS); k < Math.min(n, Math.ceil(g.endMs / FRAME_MS)); k++) w += talk[k]!;
    if (w && !g.evidence.some((e) => e.includes("(Callout)"))) g.evidence = [g.evidence[0]!, `words heard for ${sec(w * FRAME_MS)} (Callout)`, ...g.evidence.slice(1)];
    if (g.label === "TALK" && !g.talkMs) g.talkMs = w * FRAME_MS;
  }
  return out;
}

/** `talk` (optional, Callout): per-frame "words heard" evidence (see addWordTalk). Without it nothing changes. */
export function classify(l: Lanes, roles: Role[], s: AnalysisSettings, fps = 60, talk?: Uint8Array): ClassifyResult {
  const fs = frameStates(l, roles, s);
  const minF = Math.max(1, Math.round(s.minSegmentMs / FRAME_MS));
  const runs = fold(runsOf(fs.labels), minF);
  const dur = l.durationMs;
  let raw: Raw[] = runs.map((r) => ({ startMs: r.a * FRAME_MS, endMs: Math.min(dur, r.b * FRAME_MS), label: r.label }));
  raw = mergeFights(raw, s.mergeMs);
  raw = padFights(raw, s.fightLeadMs, s.fightTailMs, s.minSegmentMs, dur);
  // Battle royale: the long quiet run after a fight with nobody talking.
  if (s.quietAfterFightDowntimeMs > 0)
    raw = raw.map((r, i) => {
      if (r.label !== "QUIET" || raw[i - 1]?.label !== "FIGHT" || r.endMs - r.startMs <= s.quietAfterFightDowntimeMs) return r;
      for (let k = Math.floor(r.startMs / FRAME_MS); k < Math.ceil(r.endMs / FRAME_MS); k++) if (fs.voice[k]) return r;
      return { ...r, label: "DOWNTIME" as Label };
    });
  // Merge equal neighbours created above.
  const merged: Raw[] = [];
  for (const r of raw) {
    const last = merged[merged.length - 1];
    if (last && last.label === r.label) last.endMs = r.endMs;
    else merged.push({ ...r });
  }
  // Safe edges at every boundary, then snap to the video frame grid.
  const ctx: EdgeCtx = { durationMs: dur, hitTimes: fs.hitTimes, voice: fs.voicePad, active: fs.active };
  const frameMs = 1000 / fps;
  const moved: [number, number][] = merged.map(() => [0, 0]);
  for (let i = 1; i < merged.length; i++) {
    const A = merged[i - 1]!;
    const B = merged[i]!;
    const t = A.endMs;
    // Move toward the kept side: away from a cut segment into... keep more of FIGHT/TALK.
    const keepA = A.label === "FIGHT" || A.label === "TALK";
    const keepB = B.label === "FIGHT" || B.label === "TALK";
    const dir: -1 | 1 = keepA && !keepB ? 1 : !keepA && keepB ? -1 : 1;
    const room = Math.min(A.endMs - A.startMs, B.endMs - B.startMs) / 2;
    const e = safeEdge(t, dir, ctx, room);
    let nt = Math.round(Math.round(e.t / frameMs) * frameMs);
    nt = Math.max(A.startMs + 1, Math.min(B.endMs - 1, nt));
    if (nt !== t) {
      moved[i - 1]![1] = nt - t;
      moved[i]![0] = nt - t;
    }
    A.endMs = nt;
    B.startMs = nt;
  }
  if (merged[0]) merged[0].startMs = 0;
  const last = merged[merged.length - 1];
  if (last) last.endMs = dur;
  let segs: Segment[] = merged.filter((r) => r.endMs > r.startMs).map((r, i) => ({ ...describe(r, i, l, fs, s, !!(s.useMotion && l.motion)), edgeMovedMs: moved[i] }));
  if (talk) segs = addWordTalk(segs, talk, l, fs, s, !!(s.useMotion && l.motion), ctx, fps);
  // ★ REACTION
  for (let i = 0; i < segs.length; i++) {
    if (segs[i]!.label !== "FIGHT") continue;
    for (let j = i + 1; j < segs.length; j++) {
      const t = segs[j]!;
      if (t.startMs - segs[i]!.endMs > REACTION_WINDOW_MS) break;
      if (t.label === "TALK") {
        t.reaction = true;
        t.evidence.unshift("talk right after a fight (★ reaction)");
        break;
      }
      if (t.label === "FIGHT") break;
    }
  }
  return { segments: segs, frames: fs };
}
