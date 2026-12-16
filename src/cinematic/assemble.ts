/**
 * Cinematic Open's auto-assembler (§B4). Pure and deterministic:
 *   assemble({ candidates, grid, style, targetMs, locks, seed, … }) → { acts, slots, cards, notes }.
 * Cut points sit on bar lines (the Burst on beats and half-beats), acts follow the style, the Burst starts on the drop
 * when it's near, the Title ends the intro on a bar line. Shots are picked per slot by role score × quality × variety,
 * with a seeded top-3 choice so Shuffle is different but still good. Locked slots are kept.
 */
import type { Grid } from "./music";
import type { ActKind, ActSpec, CardKind, Grade, Style, Transition } from "./styles";
import type { Candidate, Hud, HueFamily, Move, Role } from "./types";

export interface SourceRange {
  mediaKey: string;
  inMs: number;
  outMs: number;
}

export interface Slot {
  /** `${act index}:${slot index}`: what a lock is keyed by. */
  id: string;
  act: number;
  actKind: ActKind;
  role: Role | null;
  /** Intro time. */
  startMs: number;
  endMs: number;
  /** null: a card on its own, or nothing suitable was found. */
  src: SourceRange | null;
  candidateId: string | null;
  speed: number;
  hud: Hud | null;
  move: Move | null;
  family: HueFamily | null;
  transitionIn: Transition;
  grade: Grade;
  /** Game audio and mic levels for this shot (dB). */
  gameDb: number;
  micDb: number;
  locked: boolean;
  why: string;
  /** "hud": a HUD shot in a HUD-free act (none left); "nofit": a lock that doesn't fit the new grid; "empty". */
  flags: ("hud" | "nofit" | "empty")[];
}

export interface Card {
  kind: CardKind;
  act: number;
  startMs: number;
  endMs: number;
  /** The slot it sits over (null: on its own, on black or white). */
  slotId: string | null;
}

export interface ActOut {
  kind: ActKind;
  name: string;
  /** Its place in the style's act list: what Slot.act and Card.act point at (optional acts that are off are skipped here). */
  index: number;
  startMs: number;
  endMs: number;
}

export interface Assembly {
  styleId: string;
  seed: number;
  lengthMs: number;
  acts: ActOut[];
  slots: Slot[];
  cards: Card[];
  /** Plain-English notes for Hayden (not enough HUD-free shots, the drop is far from the Burst…). */
  notes: string[];
}

export interface Phrase {
  /** Intro time. */
  startMs: number;
  endMs: number;
  /** "action": he describes what happens (HUD gameplay allowed), "explain": cinematic shots. */
  kind: "explain" | "action";
}

export interface AssembleInput {
  candidates: readonly Candidate[];
  grid: Grid;
  /** Where in the song the intro starts. */
  offsetMs: number;
  style: Style;
  targetMs: number;
  /** Locked slots by id (their source and speed are kept). */
  locks?: Readonly<Record<string, Pick<Slot, "src" | "speed" | "candidateId">>>;
  seed: number;
  /** Frame rate per recording (slow motion only for 60 fps sources). */
  fpsOf?: Readonly<Record<string, number>>;
  /** Optional acts Hayden turned on (Recap, End card). */
  include?: readonly ActKind[];
  narration?: readonly Phrase[];
  /** Hayden's tag ids for Cinematic and Emotional (never in comedy acts). */
  protectedTags?: readonly number[];
}

// ------------------------------------------------------------------ seeded PRNG (mulberry32)

export function rng(seed: number): () => number {
  let a = seed >>> 0 || 0x9e3779b9;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ------------------------------------------------------------------ the grid in intro time

interface Lines {
  bars: number[];
  beats: number[];
  halves: number[];
  barMs: number;
  beatMs: number;
}

function lines(g: Grid, offsetMs: number, lengthMs: number): Lines {
  const beats = g.beatsMs.map((b) => b - offsetMs).filter((b) => b >= 0 && b <= lengthMs + 1);
  const bars = g.barsIdx.map((i) => g.beatsMs[i]! - offsetMs).filter((b) => b >= 0 && b <= lengthMs + 1);
  const halves: number[] = [];
  for (let i = 0; i < beats.length; i++) {
    halves.push(beats[i]!);
    if (i + 1 < beats.length) halves.push((beats[i]! + beats[i + 1]!) / 2);
  }
  return { bars, beats, halves, barMs: g.beatMs * 4, beatMs: g.beatMs };
}

const nearestIn = (xs: readonly number[], t: number) => xs.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b), xs[0] ?? t);
const firstAtOrAfter = (xs: readonly number[], t: number) => xs.find((x) => x >= t - 0.5) ?? null;

/** The intro length: the bar line nearest the target (or the music's end when it's shorter). */
export function introLength(g: Grid, offsetMs: number, targetMs: number): number {
  const avail = g.durationMs - offsetMs;
  const want = Math.min(targetMs, avail);
  const bars = g.barsIdx.map((i) => g.beatsMs[i]! - offsetMs).filter((b) => b > 0 && b <= avail + 1);
  if (!bars.length) return Math.max(0, Math.round(want));
  return Math.round(nearestIn(bars.filter((b) => b <= avail), want));
}

// ------------------------------------------------------------------ act layout

interface ActPlan {
  spec: ActSpec;
  index: number;
  startMs: number;
  endMs: number;
}

function layoutActs(style: Style, L: Lines, lengthMs: number, g: Grid, offsetMs: number, include: readonly ActKind[], notes: string[]): ActPlan[] {
  const acts = style.acts.map((spec, index) => ({ spec, index })).filter((a) => !a.spec.optional || include.includes(a.spec.kind));
  const bar = L.barMs;
  const barsBetween = (a: number, b: number) => L.bars.filter((x) => x > a + 0.5 && x <= b + 0.5);
  // Fixed-length acts first (in bars, rounded to the grid), flexible acts share what's left.
  const fixedLen = (s: ActSpec): number | null => {
    if (s.fixedBars) return Math.max(s.fixedBars[0], Math.min(s.fixedBars[1], Math.round(lengthMs / bar / 12))) * bar;
    // Whole bars, so the act after it starts on a bar line too (the Burst's own cuts fall on beats inside it).
    if (s.fixedSec !== undefined) return Math.max(1, Math.round((s.fixedSec * 1000) / bar)) * bar;
    return null;
  };
  // Title at the end, ending on the intro's last bar line; it starts on the last phrase line if that gives 2–4 bars.
  const plans: ActPlan[] = [];
  let end = lengthMs;
  const tail: ActPlan[] = [];
  for (let k = acts.length - 1; k >= 0; k--) {
    const a = acts[k]!;
    if (a.spec.kind !== "title" && a.spec.kind !== "endcard") break;
    let len = fixedLen(a.spec) ?? 2 * bar;
    if (a.spec.anchor === "lastPhrase") {
      const ph = g.phrasesIdx.map((i) => g.beatsMs[i]! - offsetMs).filter((x) => x < end - 1.5 * bar && x >= end - 4.5 * bar);
      if (ph.length) len = end - ph[ph.length - 1]!;
    }
    const start = Math.max(0, snapLine(L.bars, end - len));
    tail.unshift({ spec: a.spec, index: a.index, startMs: start, endMs: end });
    end = start;
  }
  const head = acts.slice(0, acts.length - tail.length);
  // The burst: anchored on the drop when the drop lands in the second half, before the title.
  const burstI = head.findIndex((a) => a.spec.kind === "burst");
  let burstPlan: ActPlan | null = null;
  if (burstI >= 0) {
    const b = head[burstI]!;
    const len = fixedLen(b.spec)!;
    let start = snapLine(L.bars, end - len);
    const drop = g.dropMs === null ? null : g.dropMs - offsetMs;
    // On the drop when it's within reach: the Title after it then runs 2 to 6 bars.
    const titleEnd = tail[0]?.endMs ?? end;
    if (drop !== null && drop >= start - 2 * bar - 0.5 && drop + len <= titleEnd - 2 * bar + 0.5) start = drop;
    else if (drop !== null && drop > 0 && drop < lengthMs && b.spec.anchor === "drop") notes.push("The drop isn't where the Burst goes. Use “Start so the drop lands at the Burst”, or drag the drop.");
    burstPlan = { spec: b.spec, index: b.index, startMs: start, endMs: start + len };
    // The Title starts right after the burst.
    if (tail.length) tail[0]!.startMs = burstPlan.endMs;
    end = start;
  }
  const before = head.filter((_, i) => i !== burstI);
  // Fixed acts (bumper, recap, time card, sketch) in the head; the flexible acts share the rest in proportion.
  let t = 0;
  const fixed = before.map((a) => fixedLen(a.spec));
  const flexTotal = Math.max(0, end - fixed.reduce<number>((s, x) => s + (x ?? 0), 0));
  const shares = before.map((a, i) => (fixed[i] === null ? (a.spec.share ?? 1) : 0));
  const shareSum = shares.reduce((s, x) => s + x, 0) || 1;
  for (let i = 0; i < before.length; i++) {
    const a = before[i]!;
    const want = fixed[i] ?? (flexTotal * shares[i]!) / shareSum;
    const last = i === before.length - 1;
    let stop = last ? end : snapLine(L.bars, t + want);
    if (stop <= t + 0.5 && !last) stop = firstAtOrAfter(barsBetween(t, end), t + bar) ?? end;
    stop = Math.min(stop, end);
    plans.push({ spec: a.spec, index: a.index, startMs: t, endMs: stop });
    t = stop;
  }
  if (burstPlan) plans.push(burstPlan);
  plans.push(...tail);
  return plans.filter((p) => p.endMs > p.startMs + 0.5);
}

function snapLine(xs: readonly number[], t: number): number {
  return xs.length ? Math.round(nearestIn(xs, t) * 10) / 10 : t;
}

// ------------------------------------------------------------------ slots within an act

function slotEdges(p: ActPlan, L: Lines, narration: readonly Phrase[] | undefined): { edges: number[]; kinds?: Phrase["kind"][] } {
  const { spec, startMs: a, endMs: b } = p;
  if (!spec.roles.length) return { edges: [a, b] };
  if (spec.narrated && narration?.length) {
    const ph = narration.filter((x) => x.startMs >= a - 1 && x.startMs < b - 200);
    if (ph.length) {
      const edges = [a, ...ph.slice(1).map((x) => x.startMs), b];
      return { edges, kinds: ph.map((x) => x.kind) };
    }
  }
  const unit = spec.kind === "burst" ? L.halves : L.bars;
  const inside = unit.filter((x) => x > a + 0.5 && x < b - 0.5);
  // Even slots at the middle of the style's range, on the grid. The rhythm depends only on the act (not the seed),
  // so Shuffle changes the shots, never the cut points, and locks keep their slot.
  const mid = ((spec.slotSec[0] + spec.slotSec[1]) / 2) * 1000;
  const n = Math.max(1, Math.round((b - a) / mid));
  const edges = [a];
  for (let k = 1; k < n; k++) {
    const want = a + ((b - a) * k) / n;
    const x = inside.length ? inside.reduce((best, y) => (Math.abs(y - want) < Math.abs(best - want) ? y : best), inside[0]!) : want;
    if (x > edges[edges.length - 1]! + 0.5 && x < b - 0.5) edges.push(x);
  }
  edges.push(b);
  return { edges };
}

// ------------------------------------------------------------------ picking

interface Picked {
  c: Candidate;
  src: SourceRange;
  speed: number;
  score: number;
}

const overlaps = (a: SourceRange, b: SourceRange) => a.mediaKey === b.mediaKey && a.inMs < b.outMs && b.inMs < a.outMs;

function speedFor(style: Style, spec: ActSpec, c: Candidate, fps: number, r: () => number): number {
  if (spec.kind === "burst" || !style.slowMo || c.hud !== "none") return 1;
  const [lo, hi] = style.slowMo;
  const min = fps >= 50 ? lo : Math.max(0.8, lo);
  const max = Math.max(min, hi);
  // Slow movement suits slow motion; fast camera stays at full speed.
  if (c.move === "fast") return 1;
  return Math.round((min + (max - min) * r()) * 20) / 20;
}

function gameDbFor(role: Role | null, hud: Hud | null): number {
  if (role === "action" || role === "reaction") return -12;
  return hud === "none" ? -24 : -18;
}

/** The variety factor against the shots already placed (newest last). */
function variety(c: Candidate, src: SourceRange, prev: readonly Slot[], spec: ActSpec, mood: HueFamily | null): number {
  let v = 1;
  const last2 = prev.slice(-2);
  if (spec.moodMatch && mood) v *= c.family === mood ? 1.15 : 0.8;
  else if (c.family !== "neutral" && last2.some((s) => s.family === c.family)) v *= 0.75;
  if (prev.slice(-3).some((s) => s.src && s.src.mediaKey === src.mediaKey && Math.abs(s.src.inMs - src.inMs) < 20_000)) v *= 0.5;
  const last = prev.slice(-2);
  if (last.length === 2 && last.every((s) => s.move === c.move)) v *= 0.6;
  return v;
}

function pick(cands: readonly Candidate[], role: Role, needMs: number, spec: ActSpec, style: Style, used: readonly SourceRange[], prev: readonly Slot[], mood: HueFamily | null, fpsOf: Readonly<Record<string, number>>, protectedTags: readonly number[], allowHud: Hud[], r: () => number): Picked | null {
  const scored = scoreAll(cands, role, needMs, spec, style, used, prev, mood, fpsOf, protectedTags, allowHud);
  if (!scored.length) return null;
  const top = scored.slice(0, 3).filter((x) => x.score >= scored[0]!.score * 0.6);
  const total = top.reduce((s, x) => s + x.score, 0);
  let roll = r() * total;
  for (const x of top) {
    roll -= x.score;
    if (roll <= 0) return x;
  }
  return top[top.length - 1]!;
}

/** Every usable candidate for a slot, best first (the score is stable: no randomness). */
function scoreAll(cands: readonly Candidate[], role: Role, needMs: number, spec: ActSpec, style: Style, used: readonly SourceRange[], prev: readonly Slot[], mood: HueFamily | null, fpsOf: Readonly<Record<string, number>>, protectedTags: readonly number[], allowHud: Hud[]): Picked[] {
  const scored: Picked[] = [];
  for (const c of cands) {
    if (!allowHud.includes(c.hud)) continue;
    if (spec.comedy && c.tags.some((t) => protectedTags.includes(t))) continue;
    const roleScore = c.roles[role];
    if (roleScore <= 0.05) continue;
    // A deterministic speed per candidate for this slot (from its id), so the score is stable before the draw.
    const sr = rng(hash(c.id) ^ Math.round(needMs));
    const speed = speedFor(style, spec, c, fpsOf[c.mediaKey] ?? 60, sr);
    const srcLen = needMs * speed;
    const len = c.endMs - c.startMs;
    if (len + 1 < srcLen) continue;
    // The best sub-window: centred in the shot (its steadiest part, away from cuts).
    const inMs = Math.round(c.startMs + (len - srcLen) / 2);
    const src = { mediaKey: c.mediaKey, inMs, outMs: Math.round(inMs + srcLen) };
    if (used.some((u) => overlaps(u, src))) continue;
    const score = roleScore * (0.5 + 0.5 * c.quality) * variety(c, src, prev, spec, mood);
    scored.push({ c, src, speed, score });
  }
  scored.sort((a, b) => b.score - a.score || (a.c.id < b.c.id ? -1 : 1));
  return scored;
}

function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** The colour family most HUD-free candidates for the act's first role share (the mood for a mood-matched act). */
function moodOf(cands: readonly Candidate[], role: Role): HueFamily | null {
  const n = new Map<HueFamily, number>();
  for (const c of cands) if (c.hud === "none" && c.family !== "neutral" && c.roles[role] > 0.3) n.set(c.family, (n.get(c.family) ?? 0) + c.roles[role]);
  let best: HueFamily | null = null;
  for (const [f, v] of n) if (best === null || v > n.get(best)! || (v === n.get(best)! && f < best)) best = f;
  return best;
}

// ------------------------------------------------------------------ assemble

export function assemble(input: AssembleInput): Assembly {
  const { candidates, grid, offsetMs, style, targetMs, seed } = input;
  const locks = input.locks ?? {};
  const fpsOf = input.fpsOf ?? {};
  const protectedTags = input.protectedTags ?? [];
  const notes: string[] = [];
  const lengthMs = introLength(grid, offsetMs, targetMs);
  if (grid.durationMs - offsetMs < targetMs - 1) notes.push(`The music runs ${Math.round((grid.durationMs - offsetMs) / 1000)} s from this start, so the intro fits the music.`);
  const L = lines(grid, offsetMs, lengthMs);
  const r = rng(seed);
  const acts = layoutActs(style, L, lengthMs, grid, offsetMs, input.include ?? [], notes);
  const slots: Slot[] = [];
  const cards: Card[] = [];
  const used: SourceRange[] = [];
  for (const l of Object.values(locks)) if (l.src) used.push(l.src);
  const hudFreeCount = candidates.filter((c) => c.hud === "none").length;
  let flaggedHud = 0;
  let empty = 0;
  const unplacedLocks = new Set(Object.keys(locks));
  for (const plan of acts) {
    const { spec } = plan;
    const { edges, kinds } = slotEdges(plan, L, input.narration);
    const mood = spec.moodMatch ? moodOf(candidates, spec.roles[0] ?? "establishing") : null;
    if (!spec.roles.length) {
      if (spec.card) cards.push({ kind: spec.card, act: plan.index, startMs: plan.startMs, endMs: plan.endMs, slotId: null });
      continue;
    }
    for (let i = 0; i + 1 < edges.length; i++) {
      const id = `${plan.index}:${i}`;
      const startMs = edges[i]!;
      const endMs = edges[i + 1]!;
      const needMs = endMs - startMs;
      let role: Role = spec.roles[i % spec.roles.length]!;
      if (kinds) role = kinds[i] === "action" ? "action" : (["portrait", "detail", "establishing"] as const)[i % 3]!;
      if (spec.kind === "title") role = "hero";
      const transitionIn: Transition = i === 0 ? spec.transition : spec.kind === "opening" || spec.kind === "story" ? (spec.transition === "dissolve" ? "dissolve" : "cut") : "cut";
      const base = { id, act: plan.index, actKind: spec.kind, role, startMs, endMs, transitionIn, grade: spec.grade };
      const lock = locks[id];
      if (lock?.src) {
        unplacedLocks.delete(id);
        const have = lock.src.outMs - lock.src.inMs;
        const need = needMs * lock.speed;
        const c = candidates.find((x) => x.id === lock.candidateId) ?? null;
        const fits = have + 1 >= need;
        const src = { ...lock.src, outMs: Math.round(lock.src.inMs + (fits ? need : have)) };
        slots.push({ ...base, src, candidateId: lock.candidateId, speed: lock.speed, hud: c?.hud ?? null, move: c?.move ?? null, family: c?.family ?? null, gameDb: gameDbFor(role, c?.hud ?? null), micDb: role === "reaction" ? 0 : -60, locked: true, why: c ? `Locked · ${c.why}` : "Locked", flags: fits ? [] : ["nofit"] });
        continue;
      }
      const allowHud: Hud[] = spec.hud === "any" ? ["none", "partial", "full"] : ["none"];
      let got = pick(candidates, role, needMs, spec, style, used, slots, mood, fpsOf, protectedTags, allowHud, r);
      // Other roles of the act before giving up, then partial HUD, then any HUD (flagged).
      for (const alt of spec.roles) if (!got && alt !== role) got = pick(candidates, alt, needMs, spec, style, used, slots, mood, fpsOf, protectedTags, allowHud, r);
      let flags: Slot["flags"] = [];
      if (!got && spec.hud === "none") {
        got = pick(candidates, role, needMs, spec, style, used, slots, mood, fpsOf, protectedTags, ["partial"], r) ?? pick(candidates, role, needMs, spec, style, used, slots, mood, fpsOf, protectedTags, ["full"], r);
        if (got) {
          flags = ["hud"];
          flaggedHud++;
        }
      }
      if (!got) {
        empty++;
        slots.push({ ...base, src: null, candidateId: null, speed: 1, hud: null, move: null, family: null, gameDb: -60, micDb: -60, locked: false, why: "Nothing suitable left for this slot.", flags: ["empty"] });
        continue;
      }
      used.push(got.src);
      const c = got.c;
      slots.push({ ...base, src: got.src, candidateId: c.id, speed: got.speed, hud: c.hud, move: c.move, family: c.family, gameDb: gameDbFor(role, c.hud), micDb: role === "reaction" ? 0 : -60, locked: false, why: c.why, flags });
    }
    if (spec.card) {
      const first = slots.find((s) => s.act === plan.index);
      const cardEnd = spec.card === "location" ? Math.min(plan.endMs, (first?.endMs ?? plan.endMs)) : plan.endMs;
      cards.push({ kind: spec.card, act: plan.index, startMs: plan.startMs, endMs: cardEnd, slotId: first?.id ?? null });
    }
  }
  if (flaggedHud) notes.push(`Only ${hudFreeCount} HUD-free shot${hudFreeCount === 1 ? "" : "s"} fit, so ${flaggedHud} slot${flaggedHud === 1 ? " uses" : "s use"} footage with a HUD (marked). Film more with the Shot list.`);
  if (empty) notes.push(`${empty} slot${empty === 1 ? " is" : "s are"} empty: not enough footage. Film more with the Shot list.`);
  if (unplacedLocks.size) notes.push(`${unplacedLocks.size} locked shot${unplacedLocks.size === 1 ? " doesn't" : "s don't"} fit the new grid. Trim or unlock.`);
  return { styleId: style.id, seed, lengthMs, acts: acts.map((a) => ({ kind: a.spec.kind, name: a.spec.name, index: a.index, startMs: a.startMs, endMs: a.endMs })), slots, cards, notes };
}

// ------------------------------------------------------------------ alternatives (the slot inspector)

export interface Alternative {
  candidateId: string;
  src: SourceRange;
  speed: number;
  score: number;
  hud: Hud;
  move: Move;
  family: HueFamily;
  why: string;
}

/**
 * The next `n` shots for one slot of a built intro (§B1 Alternatives), best first: the same scoring as Build, with
 * every other slot's footage kept out (never the same range twice) and the slot's current shot left off the list.
 * A HUD-free act offers HUD-free shots first, then shots with a HUD when it has to.
 */
export function alternatives(input: AssembleInput, built: Assembly, slotId: string, n = 6): Alternative[] {
  const slot = built.slots.find((s) => s.id === slotId);
  const style = input.style;
  const spec = style.acts[slot?.act ?? -1];
  if (!slot || !spec || !slot.role) return [];
  const used = built.slots.filter((s) => s.id !== slotId && s.src).map((s) => s.src!);
  const prev = built.slots.filter((s) => s.startMs < slot.startMs);
  const mood = spec.moodMatch ? moodOf(input.candidates, spec.roles[0] ?? "establishing") : null;
  const need = slot.endMs - slot.startMs;
  const go = (hud: Hud[]) => scoreAll(input.candidates, slot.role!, need, spec, style, used, prev, mood, input.fpsOf ?? {}, input.protectedTags ?? [], hud);
  let list = spec.hud === "any" ? go(["none", "partial", "full"]) : go(["none"]);
  if (spec.hud === "none" && list.length < n) list = [...list, ...go(["partial", "full"])];
  return list
    .filter((x) => x.c.id !== slot.candidateId)
    .slice(0, n)
    .map((x) => ({ candidateId: x.c.id, src: x.src, speed: x.speed, score: Math.round(x.score * 1000) / 1000, hud: x.c.hud, move: x.c.move, family: x.c.family, why: x.c.why }));
}

/** Puts an alternative into a slot (Hayden's swap): the slot keeps its place and length; the shot changes. */
export function swapInto(built: Assembly, slotId: string, alt: Alternative, role: Role | null = null): Assembly {
  return {
    ...built,
    slots: built.slots.map((s) =>
      s.id !== slotId
        ? s
        : { ...s, role: role ?? s.role, src: alt.src, candidateId: alt.candidateId, speed: alt.speed, hud: alt.hud, move: alt.move, family: alt.family, gameDb: gameDbFor(role ?? s.role, alt.hud), why: alt.why, flags: alt.hud !== "none" && s.actKind !== "burst" && s.actKind !== "briefing" ? (["hud"] as Slot["flags"]) : [] },
    ),
  };
}

/** The act a slot or card belongs to (by the style index it carries, never by position in `acts`). */
export function actAt(out: Pick<Assembly, "acts">, index: number): ActOut | undefined {
  return out.acts.find((a) => a.index === index);
}
