/**
 * Hayden's swipes on the song cards as pure project changes. The hand lives in the project
 * (`music.picks[range].hand`) so every keep, replace, skip, re-roll, sync change, vibe change and "no music" is
 * exactly one step in the shared undo history; `serialise()` leaves the hand out of the saved file.
 *
 * Only `keep` ever puts a song on the timeline.
 */
import type { Project } from "../../edit/model";
import { withMusic } from "../elims/ops";
import { cueOf, recordOf, type MusicRange } from "../engine/range";
import type { SyncResult } from "../engine/sync";
import type { MusicPrefs } from "../prefs";
import { placeCue, removeCue } from "../track";
import type { MusicHand, MusicPicksRecord, Song, SyncStyle, Vibe } from "../types";
import { redeal, reroll, swapSlot, type DealCard, type Deck } from "./deal";

export interface SwipeCtx<T extends DealCard = DealCard> {
  p: Project;
  range: MusicRange;
  hand: MusicHand;
  deck: Deck<T>;
}

export function withRecord(p: Project, r: MusicRange, f: (x: MusicPicksRecord) => MusicPicksRecord): Project {
  const cur = recordOf(p, r);
  return withMusic(p, (m) => {
    const picks = { ...m.picks };
    // The range was trimmed: its record moves to the new length.
    for (const [id, x] of Object.entries(picks)) if (id !== r.id && x === cur) delete picks[id];
    return { ...m, picks: { ...picks, [r.id]: { ...f(cur), clipIds: r.clipIds } } };
  });
}
const setHand = (p: Project, r: MusicRange, hand: MusicHand) => withRecord(p, r, (x) => ({ ...x, hand }));

export interface KeepWhat {
  song: Song;
  sync: SyncResult;
  option: number;
  elims: readonly { id: string; hero?: boolean }[];
  start: MusicPrefs["trackStart"];
  override?: boolean;
  now?: number;
}

/** Keep: the one way a song gets onto the timeline. One kept song per range: it takes the place of the one before. */
export function keep(x: SwipeCtx, i: number, k: KeepWhat): Project | null {
  const s = x.hand.slots[i];
  if (!s?.hash || s.cueId || s.hash !== k.song.hash || !k.sync.pieces.length) return null;
  const before = cueOf(x.p, x.range);
  const { p, cue } = placeCue(x.p, { range: x.range, ...k }, before ? [before.id] : []);
  const slots = x.hand.slots.map((y, j) => (j === i ? { hash: y.hash, cueId: cue.id } : y.cueId ? { hash: y.hash } : y));
  const { note, ...hand } = x.hand;
  void note;
  return withRecord(p, x.range, (r) => {
    const { none, ...rest } = r;
    void none;
    return { ...rest, hand: { ...hand, slots } };
  });
}

/** Take a keep back: the song comes off the timeline; its card is pending again. */
export function unkeep(x: SwipeCtx): Project | null {
  const cue = cueOf(x.p, x.range);
  if (!cue) return null;
  return setHand(removeCue(x.p, cue.id), x.range, { ...x.hand, slots: x.hand.slots.map((s) => (s.cueId === cue.id ? { hash: s.hash } : s)) });
}

/** Replace: this song isn't dealt for this range again; the next best takes the same slot. */
export function replace(x: SwipeCtx, i: number): Project | null {
  const s = x.hand.slots[i];
  if (!s?.hash || s.cueId) return null;
  const hand = swapSlot(x.hand, i, x.deck);
  return withRecord(x.p, x.range, (r) => ({ ...r, hand, rejected: r.rejected?.includes(s.hash!) ? r.rejected : [...(r.rejected ?? []), s.hash!] }));
}

/** Skip: swap the card without a dislike. With nothing else to deal the card stays. */
export function skip(x: SwipeCtx, i: number): Project | null {
  const s = x.hand.slots[i];
  if (!s?.hash || s.cueId) return null;
  const hand = swapSlot(x.hand, i, x.deck);
  return hand.slots[i]!.hash ? setHand(x.p, x.range, hand) : null;
}

/** A song he chose in the library takes a card's place. It's still only a card: he keeps it, or not. */
export function putCard(x: SwipeCtx, i: number, hash: string): Project | null {
  const s = x.hand.slots[i];
  if (!s || s.cueId || x.hand.slots.some((y) => y.hash === hash)) return null;
  return setHand(x.p, x.range, {
    ...x.hand,
    slots: x.hand.slots.map((y, j) => (j === i ? { hash } : y)),
    seen: x.hand.seen.includes(hash) ? x.hand.seen : [...x.hand.seen, hash],
    own: [...(x.hand.own ?? []).filter((y) => y !== hash), hash],
  });
}

export function rerollHand(x: SwipeCtx): Project | null {
  const hand = reroll(x.hand, x.deck);
  return hand.slots.every((s, i) => s.hash === x.hand.slots[i]!.hash) ? null : setHand(x.p, x.range, hand);
}

/** "No music here": a decision. A song kept for the range comes off. */
export function noMusic(x: SwipeCtx): Project {
  const cue = cueOf(x.p, x.range);
  const p = cue ? removeCue(x.p, cue.id) : x.p;
  const slots = x.hand.slots.map((s) => (s.cueId ? { hash: s.hash } : s));
  return withRecord(p, x.range, (r) => ({ ...r, none: true, hand: { ...x.hand, slots } }));
}
/** And back: he does want music here after all. */
export const wantMusic = (x: SwipeCtx): Project =>
  withRecord(x.p, x.range, (r) => {
    const { none, ...rest } = r;
    void none;
    return { ...rest, hand: x.hand };
  });

/** He says what the moment is (null: back to what was detected). `deck` is the pool for the new vibe. */
export function setVibe(x: SwipeCtx, vibe: Vibe | null): Project {
  const hand = redeal(x.hand, x.deck);
  return withRecord(x.p, x.range, (r) => {
    const { vibe: was, ...rest } = r;
    void was;
    return { ...rest, ...(vibe ? { vibe } : {}), hand };
  });
}

/** Another style or start point for one song's card. */
export function setSync(x: SwipeCtx, hash: string, patch: { style?: SyncStyle; option?: number }): Project {
  return setHand(x.p, x.range, { ...x.hand, sync: { ...x.hand.sync, [hash]: { ...x.hand.sync[hash], ...patch } } });
}

/** Lets hype, comedy and drops onto the protected clips of this range (his explicit click), or takes that back. */
export function allowHere(p: Project, r: MusicRange, on: boolean): Project {
  return withMusic(p, (m) => {
    const s = new Set(m.overrides ?? []);
    for (const id of r.clipIds) {
      if (on) s.add(id);
      else s.delete(id);
    }
    const { overrides, ...rest } = m;
    void overrides;
    return s.size ? { ...rest, overrides: [...s] } : rest;
  });
}
