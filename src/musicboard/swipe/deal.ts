/**
 * Dealing song cards from a range's ranked pool. Pure and deterministic. The same rules as SFX Swipe Picks, except
 * that variety is a preference here ("one song per folder or artist, two moods when the pool allows it"), because a
 * music folder is often one folder of forty songs.
 */
import type { MusicHand, SongMood, SongSlot } from "../types";

export const HAND_SIZE = 3;
export const SEEN_ALL = "You've seen them all; showing the best again.";

export interface DealCard {
  hash: string;
  mood: SongMood;
  artist: string | null;
  folder: string;
}

/** The best card that isn't excluded: a new folder, artist and mood first, then without those wishes. */
export function nextCard<T extends DealCard>(pool: readonly T[], others: readonly T[], exclude: ReadonlySet<string>): T | null {
  const free = pool.filter((c) => !exclude.has(c.hash) && !others.some((o) => o.hash === c.hash));
  if (!free.length) return null;
  const folders = new Set(others.map((o) => o.folder));
  const artists = new Set(others.flatMap((o) => (o.artist ? [o.artist] : [])));
  const moods = new Set(others.map((o) => o.mood));
  const apart = (c: T) => !folders.has(c.folder) && !(c.artist && artists.has(c.artist));
  // Only the last card has to bring the second mood.
  const needMood = others.length === HAND_SIZE - 1 && moods.size === 1;
  return (needMood ? (free.find((c) => apart(c) && !moods.has(c.mood)) ?? free.find((c) => !moods.has(c.mood))) : undefined) ?? free.find(apart) ?? free[0]!;
}

const cardsIn = <T extends DealCard>(slots: readonly SongSlot[], known: ReadonlyMap<string, T>, not: number) => slots.flatMap((s, j) => (j !== not && s.hash && known.has(s.hash) ? [known.get(s.hash)!] : []));

export interface Deck<T extends DealCard> {
  /** Fitting songs he hasn't turned down here, best first. */
  pool: readonly T[];
  /** Every song that may be on the table (kept ones too), by hash. */
  known: ReadonlyMap<string, T>;
  /** Songs he put on a card himself and that may be here. */
  own?: ReadonlySet<string>;
}

function fillSlots<T extends DealCard>(h: MusicHand, open: readonly number[], d: Deck<T>, out: readonly string[]): MusicHand {
  const slots = h.slots.map((s, i) => (open.includes(i) ? { hash: null } : s)) as SongSlot[];
  let seen = h.seen;
  let note: string | undefined;
  for (const i of open) {
    let c = nextCard(d.pool, cardsIn(slots, d.known, i), new Set(seen));
    if (!c) {
      // Everything that fits was on the table once: start again from the best, never the card that just left.
      c = nextCard(d.pool, cardsIn(slots, d.known, i), new Set(out)) ?? (open.length > 1 ? nextCard(d.pool, cardsIn(slots, d.known, i), new Set()) : null);
      if (c) {
        seen = slots.flatMap((s) => (s.hash ? [s.hash] : []));
        note = SEEN_ALL;
      }
    }
    if (c) {
      slots[i] = { hash: c.hash };
      if (!seen.includes(c.hash)) seen = [...seen, c.hash];
    }
  }
  const { note: old, ...rest } = h;
  void old;
  return { ...rest, slots, seen, ...(note ? { note } : {}) };
}

export const emptyHand = (): MusicHand => ({ slots: Array.from({ length: HAND_SIZE }, () => ({ hash: null })), seen: [], sync: {} });
const openSlots = (h: MusicHand) => h.slots.flatMap((s, i) => (s.cueId ? [] : [i]));
const pending = (h: MusicHand, i: number) => (h.slots[i]?.hash && !h.slots[i]!.cueId ? h.slots[i]!.hash : null);

/** Three fresh cards. */
export const dealHand = <T extends DealCard>(d: Deck<T>): MusicHand => fillSlots(emptyHand(), [0, 1, 2], d, []);

/** Replace (or skip): only slot `i` changes. The pool no longer holds a replaced song; a skipped one may come back. */
export function swapSlot<T extends DealCard>(h: MusicHand, i: number, d: Deck<T>): MusicHand {
  const gone = pending(h, i);
  return gone ? fillSlots(h, [i], { ...d, pool: d.pool.filter((c) => c.hash !== gone) }, [gone]) : h;
}

/** Re-roll: every card that isn't kept, with songs he hasn't seen here yet. */
export function reroll<T extends DealCard>(h: MusicHand, d: Deck<T>): MusicHand {
  const open = openSlots(h);
  return fillSlots(h, open, d, open.flatMap((i) => pending(h, i) ?? []));
}

/** Another vibe: the cards that aren't kept are dealt again from the new pool; "seen" starts over. */
export function redeal<T extends DealCard>(h: MusicHand, d: Deck<T>): MusicHand {
  const kept = h.slots.flatMap((s) => (s.cueId && s.hash ? [s.hash] : []));
  return fillSlots({ ...h, seen: kept, sync: {} }, openSlots(h), d, []);
}

/** The hand to show now: a card whose song no longer fits (or went missing) is dealt again, in its own slot. */
export function resolveHand<T extends DealCard>(stored: MusicHand | undefined, d: Deck<T>, keptCues: ReadonlySet<string>): MusicHand {
  if (!stored) return dealHand(d);
  const slots = stored.slots.map((s) => (s.cueId && !keptCues.has(s.cueId) ? { hash: s.hash } : s));
  const h = slots.some((s, i) => s !== stored.slots[i]) ? { ...stored, slots } : stored;
  const ok = new Set(d.pool.map((c) => c.hash));
  let out = h;
  for (let i = 0; i < h.slots.length; i++) {
    const s = h.slots[i]!;
    if (s.cueId || (s.hash && (ok.has(s.hash) || d.own?.has(s.hash)))) continue;
    const c = nextCard(d.pool, cardsIn(out.slots, d.known, i), new Set(out.seen));
    if (!c && !s.hash) continue;
    out = { ...out, slots: out.slots.map((x, j) => (j === i ? { hash: c?.hash ?? null } : x)), seen: c ? [...out.seen, c.hash] : out.seen };
  }
  return out;
}

export function seenCount(h: MusicHand, pool: readonly { hash: string }[]): { seen: number; total: number } {
  const all = new Set([...pool.map((c) => c.hash), ...h.seen]);
  return { seen: new Set(h.seen).size, total: all.size };
}
