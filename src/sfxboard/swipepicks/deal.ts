/**
 * Swipe Picks (2.5): dealing cards from a clip's ranked pool of fitting sounds. Pure and deterministic: the same
 * pool and the same swipes always give the same hand. Dealing just walks the pool (already best first), so a deal
 * is a few comparisons, never a re-rank.
 *
 * Rules (§4.1):
 *  - never deal a sound already seen for this clip in this session, until every fitting sound has been seen
 *    (then start again from the best, and say so);
 *  - at most one card per sound family in the hand (kept cards count);
 *  - the cards come from at least 2 categories when the pool allows it;
 *  - replace / skip change only their own slot; re-roll changes every slot that isn't kept;
 *  - never pad: a slot with nothing fitting left stays empty.
 */
import type { Category, PicksHand, PicksSlot } from "../types";

/** What dealing needs from a candidate (the full `Candidate` from the matcher fits this). */
export interface Dealable {
  sound: { hash: string; family: string; category: Category };
}

export const SEEN_ALL = "You've seen them all; showing the best again.";

const famOf = (c: Dealable) => c.sound.family || c.sound.hash;

interface Want {
  /** Hashes that may not be dealt. */
  exclude: Set<string>;
  /** Families already in the hand. */
  families: Set<string>;
  /** Prefer a category not in this set (the other cards are all one category). */
  newCatOver: Category | null;
}

/** The best card for one slot, or null. */
export function nextCard<T extends Dealable>(pool: readonly T[], w: Want): T | null {
  let first: T | null = null;
  for (const c of pool) {
    if (w.exclude.has(c.sound.hash) || w.families.has(famOf(c))) continue;
    if (!w.newCatOver || c.sound.category !== w.newCatOver) return c;
    first ??= c;
  }
  return first;
}

const byHash = <T extends Dealable>(pool: readonly T[]) => new Map(pool.map((c) => [c.sound.hash, c]));

/**
 * Context for filling slot `i`: the other slots' hashes and families, and the variety rule (when every other card
 * is filled and all share one category, prefer a different one).
 */
function want<T extends Dealable>(slots: readonly PicksSlot[], i: number, idx: Map<string, T>, famOfHash: (h: string) => string | null, exclude: Iterable<string>, size: number): Want {
  const others = slots.filter((s, j) => j !== i && s.hash);
  const families = new Set<string>();
  const cats = new Set<Category>();
  for (const s of others) {
    const f = famOfHash(s.hash!);
    if (f) families.add(f);
    const c = idx.get(s.hash!);
    if (c) cats.add(c.sound.category);
  }
  const ex = new Set(exclude);
  for (const s of others) ex.add(s.hash!);
  const full = others.length === Math.min(size, slots.length) - 1 && others.length > 0;
  return { exclude: ex, families, newCatOver: full && cats.size === 1 ? [...cats][0]! : null };
}

/** Family lookup that also knows kept sounds that have left the pool. */
function families<T extends Dealable>(idx: Map<string, T>, known: Map<string, string>) {
  return (h: string) => {
    const c = idx.get(h);
    return c ? famOf(c) : (known.get(h) ?? h);
  };
}

export interface DealOpts {
  /** Families of sounds outside the pool (kept sounds), hash → family. */
  known?: Map<string, string>;
}

/** A fresh hand of up to `size` cards, best first. */
export function dealInitial<T extends Dealable>(pool: readonly T[], size: number, cueIdx: number): PicksHand {
  const idx = byHash(pool);
  const fam = families(idx, new Map());
  const slots: PicksSlot[] = Array.from({ length: size }, () => ({ hash: null }));
  const seen: string[] = [];
  for (let i = 0; i < size; i++) {
    const c = nextCard(pool, want(slots, i, idx, fam, seen, size));
    if (c) {
      slots[i] = { hash: c.sound.hash };
      seen.push(c.sound.hash);
    }
  }
  return { cueIdx, slots, seen, skipped: [], rerolls: 0, note: null };
}

/**
 * Fill slot `i` with a card not seen yet. When every fitting sound has been seen, start again from the best
 * (seen resets to what's on the table) and say so; `out` (the card leaving) is not dealt straight back.
 */
function fill<T extends Dealable>(h: PicksHand, i: number, pool: readonly T[], out: string | null, o: DealOpts): PicksHand {
  const idx = byHash(pool);
  const fam = families(idx, o.known ?? new Map());
  const slots = h.slots.map((s, j) => (j === i ? { hash: null } : s));
  let c = nextCard(pool, want(slots, i, idx, fam, h.seen, slots.length));
  let seen = h.seen;
  let note: string | null = null;
  if (!c) {
    const table = slots.flatMap((s) => (s.hash ? [s.hash] : []));
    c = nextCard(pool, want(slots, i, idx, fam, out ? [out] : [], slots.length));
    if (c) {
      seen = table;
      note = SEEN_ALL;
    }
  }
  if (c) {
    slots[i] = { hash: c.sound.hash };
    if (!seen.includes(c.sound.hash)) seen = [...seen, c.sound.hash];
  }
  return { ...h, slots, seen, note };
}

const pending = (s: PicksSlot | undefined) => !!s && !s.cueId;

/** Swipe left: this card goes (Hayden doesn't want it here); the next best is dealt into the same slot. */
export function replaceSlot<T extends Dealable>(h: PicksHand, i: number, pool: readonly T[], o: DealOpts = {}): PicksHand {
  const s = h.slots[i];
  if (!pending(s)) return h;
  // A replaced sound is never dealt again for this clip, and nor is its family.
  const gone = s!.hash;
  const goneFam = gone ? (byHash(pool).get(gone) ? famOf(byHash(pool).get(gone)!) : (o.known?.get(gone) ?? gone)) : null;
  const left = gone ? pool.filter((c) => c.sound.hash !== gone && famOf(c) !== goneFam) : pool;
  return fill(h, i, left, gone, o);
}

/** Skip: swap the card without it counting as a dislike (it may come back once everything has been seen). */
export function skipSlot<T extends Dealable>(h: PicksHand, i: number, pool: readonly T[], o: DealOpts = {}): PicksHand {
  const s = h.slots[i];
  if (!pending(s) || !s!.hash) return h;
  const next = fill(h, i, pool, s!.hash, o);
  // Nothing else fits: the card stays (skipping never empties a slot).
  if (!next.slots[i]!.hash) return h;
  return { ...next, skipped: next.skipped.includes(s!.hash) ? next.skipped : [...next.skipped, s!.hash] };
}

/** Re-roll: every card that isn't kept is replaced, with sounds not seen yet for this clip. */
export function reroll<T extends Dealable>(h: PicksHand, pool: readonly T[], o: DealOpts = {}): PicksHand {
  const idx = byHash(pool);
  const fam = families(idx, o.known ?? new Map());
  const outgoing = h.slots.flatMap((s) => (pending(s) && s.hash ? [s.hash] : []));
  let slots: PicksSlot[] = h.slots.map((s) => (pending(s) ? { hash: null } : s));
  let seen = [...h.seen];
  let note: string | null = null;
  const open = slots.flatMap((s, i) => (s.hash ? [] : [i]));
  // First pass: unseen sounds only.
  for (const i of open) {
    const c = nextCard(pool, want(slots, i, idx, fam, seen, slots.length));
    if (c) {
      slots[i] = { hash: c.sound.hash };
      seen.push(c.sound.hash);
    }
  }
  // Everything fitting has been seen: start again from the best, for the slots still empty.
  const still = open.filter((i) => !slots[i]!.hash);
  if (still.length) {
    const table = slots.flatMap((s) => (s.hash ? [s.hash] : []));
    let dealt = false;
    for (const i of still) {
      const c = nextCard(pool, want(slots, i, idx, fam, outgoing, slots.length)) ?? nextCard(pool, want(slots, i, idx, fam, [], slots.length));
      if (c) {
        slots = slots.map((s, j) => (j === i ? { hash: c.sound.hash } : s));
        table.push(c.sound.hash);
        dealt = true;
      }
    }
    if (dealt) {
      seen = table;
      note = SEEN_ALL;
    }
  }
  return { ...h, slots, seen, note, rerolls: h.rerolls + 1 };
}

/**
 * A new moment (Hayden corrected the intent, or switched the cue): kept cards stay where they are, every other slot
 * is dealt fresh from the new pool, and "seen" starts over (it's a different list of fitting sounds).
 */
export function redeal<T extends Dealable>(h: PicksHand, pool: readonly T[], cueIdx: number, o: DealOpts = {}): PicksHand {
  const idx = byHash(pool);
  const fam = families(idx, o.known ?? new Map());
  const slots: PicksSlot[] = h.slots.map((s) => (pending(s) ? { hash: null } : s));
  const seen: string[] = [];
  for (let i = 0; i < slots.length; i++) {
    if (slots[i]!.hash) continue;
    const c = nextCard(pool, want(slots, i, idx, fam, seen, slots.length));
    if (c) {
      slots[i] = { hash: c.sound.hash };
      seen.push(c.sound.hash);
    }
  }
  return { cueIdx, slots, seen, skipped: [], rerolls: 0, note: null };
}

/** Keep: the slot shows the kept sound (with the approved cue it became). */
export function keepSlot(h: PicksHand, i: number, cueId: string): PicksHand {
  const s = h.slots[i];
  if (!pending(s) || !s!.hash) return h;
  return { ...h, slots: h.slots.map((x, j) => (j === i ? { hash: x.hash, cueId } : x)), note: null };
}

/** Take a keep back: the card is pending again in its slot. */
export function unkeepSlot(h: PicksHand, i: number): PicksHand {
  const s = h.slots[i];
  if (!s?.cueId) return h;
  return { ...h, slots: h.slots.map((x, j) => (j === i ? { hash: x.hash } : x)) };
}

/**
 * The hand as it should show now: the stored one (if dealt for this cue), with any pending card that no longer
 * fits (taste, library or project changes) re-dealt, kept cards whose cue is gone turned back to pending, and the
 * slot count matched to the setting. Never starts over (that only happens on Hayden's swipe or re-roll).
 */
export function resolveHand<T extends Dealable>(stored: PicksHand | undefined, pool: readonly T[], size: number, cueIdx: number, keptCues: Set<string>, o: DealOpts = {}): PicksHand {
  if (!stored || stored.cueIdx !== cueIdx) return dealInitial(pool, size, cueIdx);
  const idx = byHash(pool);
  let slots = stored.slots.map((s) => (s.cueId && !keptCues.has(s.cueId) ? { hash: s.hash } : s));
  // Match the size: drop pending slots from the end, never a kept one.
  while (slots.length > size) {
    const j = slots.map((s) => !s.cueId).lastIndexOf(true);
    if (j < 0) break;
    slots = slots.filter((_, k) => k !== j);
  }
  while (slots.length < size) slots = [...slots, { hash: null }];
  let h: PicksHand = { ...stored, slots };
  const fam = families(idx, o.known ?? new Map());
  for (let i = 0; i < h.slots.length; i++) {
    const s = h.slots[i]!;
    if (s.cueId) continue;
    if (s.hash && idx.has(s.hash)) continue;
    const sl = h.slots.map((x, j) => (j === i ? { hash: null } : x));
    const c = nextCard(pool, want(sl, i, idx, fam, h.seen, sl.length));
    sl[i] = c ? { hash: c.sound.hash } : { hash: null };
    h = { ...h, slots: sl, seen: c && !h.seen.includes(c.sound.hash) ? [...h.seen, c.sound.hash] : h.seen };
  }
  return h;
}

/** "Seen 6 of 19 fitting sounds": sounds dealt so far, out of every fitting one (the pool plus those turned down). */
export function seenCount(h: PicksHand, pool: readonly Dealable[]): { seen: number; total: number } {
  const all = new Set([...pool.map((c) => c.sound.hash), ...h.seen]);
  return { seen: h.seen.filter((x) => all.has(x)).length, total: all.size };
}
