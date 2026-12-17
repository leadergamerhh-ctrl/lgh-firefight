/**
 * Swipe Picks (2.5): Hayden's swipes as pure project changes. The hand on screen lives in the project
 * (`sfx.picks[clipId].hand`) so every keep, replace, skip, re-roll and leave-clean is exactly one step in the shared
 * undo history (Ctrl+Z puts a replaced card back, or the previous hand after a re-roll). `serialise()` strips the
 * hand, so the saved file only holds decisions: approved cues and the sounds he turned down for each clip.
 *
 * Only `keep` ever approves a sound.
 */
import type { Clip, Project } from "../../edit/model";
import type { ClipPicksRecord, PicksHand, SfxProject, Sound } from "../types";
import { cuesOf, sfxOf } from "../engine/board";
import * as d from "../engine/decide";
import type { Candidate } from "../engine/fit";
import type { ClipPicks } from "../engine/picks";
import { keepSlot, redeal, replaceSlot, reroll, resolveHand, skipSlot, unkeepSlot, type DealOpts } from "./deal";
import type { Intent } from "../engine/palette";

const withSfx = (p: Project, f: (s: SfxProject) => SfxProject): Project => ({ ...p, sfx: f(sfxOf(p)) });

export function withRecord(p: Project, clipId: string, f: (r: ClipPicksRecord) => ClipPicksRecord): Project {
  return withSfx(p, (s) => ({ ...s, picks: { ...(s.picks ?? {}), [clipId]: f(s.picks?.[clipId] ?? {}) } }));
}

export const setHand = (p: Project, clipId: string, hand: PicksHand): Project => withRecord(p, clipId, (r) => ({ ...r, hand }));

/** Families of the kept sounds (they leave the pool once used, but still count for "one per family"). */
export function knownFamilies(p: Project, clip: Clip, sounds: readonly Pick<Sound, "hash" | "family">[]): DealOpts {
  const kept = new Set(cuesOf(p, clip).flatMap((q) => (q.status === "approved" && q.soundHash ? [q.soundHash] : [])));
  return { known: new Map(sounds.filter((s) => kept.has(s.hash)).map((s) => [s.hash, s.family || s.hash])) };
}

/** The hand to show for this clip right now (dealt fresh when there's none yet, or the moment changed). */
export function handFor(p: Project, clip: Clip, picks: ClipPicks, size: number, sounds: readonly Pick<Sound, "hash" | "family">[]): PicksHand {
  // Every kept sound in the project: a card dragged to another spot on the timeline still shows "Kept" here.
  const kept = new Set(sfxOf(p).cues.flatMap((q) => (q.status === "approved" ? [q.id] : [])));
  return resolveHand(sfxOf(p).picks?.[clip.id]?.hand, picks.pool, size, picks.cueIdx, kept, knownFamilies(p, clip, sounds));
}

/** The card in a slot (pending cards come from the pool). */
export function cardAt(picks: ClipPicks, hand: PicksHand, i: number): Candidate | null {
  const h = hand.slots[i]?.hash;
  return h ? (picks.pool.find((c) => c.sound.hash === h) ?? null) : null;
}

export interface SwipeCtx {
  p: Project;
  clip: Clip;
  picks: ClipPicks;
  hand: PicksHand;
  sounds: readonly Pick<Sound, "hash" | "family">[];
  now?: number;
}

/** Keep: the one way a sound becomes approved. Returns null when the slot has no pending card. */
export function keep(x: SwipeCtx, i: number): Project | null {
  const c = cardAt(x.picks, x.hand, i);
  if (!c || x.hand.slots[i]?.cueId) return null;
  const p1 = d.approve(x.p, x.clip, c, x.now ?? Date.now(), { cinematicOk: true });
  const cues = sfxOf(p1).cues;
  const cue = cues[cues.length - 1]!;
  return setHand(p1, x.clip.id, keepSlot(x.hand, i, cue.id));
}

/** Replace: the card goes for good on this clip (with its family); the next best fills the same slot. */
export function replace(x: SwipeCtx, i: number): Project | null {
  const h = x.hand.slots[i];
  if (!h?.hash || h.cueId) return null;
  const next = replaceSlot(x.hand, i, x.picks.pool, knownFamilies(x.p, x.clip, x.sounds));
  const p1 = withRecord(x.p, x.clip.id, (r) => ({ ...r, rejected: r.rejected?.includes(h.hash!) ? r.rejected : [...(r.rejected ?? []), h.hash!] }));
  return setHand(p1, x.clip.id, next);
}

/** Skip: swap the card without it counting as a dislike. */
export function skip(x: SwipeCtx, i: number): Project | null {
  const h = x.hand.slots[i];
  if (!h?.hash || h.cueId) return null;
  const next = skipSlot(x.hand, i, x.picks.pool, knownFamilies(x.p, x.clip, x.sounds));
  return next === x.hand ? null : setHand(x.p, x.clip.id, next);
}

/** Re-roll: every card that isn't kept, replaced with sounds not seen yet for this clip. Never approves. */
export const rerollHand = (x: SwipeCtx): Project => setHand(x.p, x.clip.id, reroll(x.hand, x.picks.pool, knownFamilies(x.p, x.clip, x.sounds)));

/** Take a keep back (the approved cue comes off; the card is pending in its slot again). */
export function unkeep(x: SwipeCtx, i: number): Project | null {
  const cueId = x.hand.slots[i]?.cueId;
  if (!cueId) return null;
  return setHand(d.undecide(x.p, cueId), x.clip.id, unkeepSlot(x.hand, i));
}

/** Leave it clean (the existing decision); the hand stays as it was for when he changes his mind. */
export const leaveClean = (x: SwipeCtx): Project => setHand(d.leaveClean(x.p, x.clip, x.now ?? Date.now()), x.clip.id, x.hand);

/**
 * Hayden says what the moment really is (or `null`: back to what Swipe Picks detected). The correction is
 * remembered for the clip, and the cards that aren't kept are dealt again for it — one undo step. `next` is the
 * clip's picks worked out with the new intent.
 */
export function correctMoment(x: SwipeCtx, intent: Intent | null, next: ClipPicks): Project | null {
  const cur = sfxOf(x.p).picks?.[x.clip.id]?.intent ?? null;
  if (cur === intent) return null;
  const p1 = withRecord(x.p, x.clip.id, (r) => {
    const rest = { ...r };
    delete rest.intent;
    return intent ? { ...rest, intent } : rest;
  });
  return setHand(p1, x.clip.id, redeal(x.hand, next.pool, x.hand.cueIdx, knownFamilies(x.p, x.clip, x.sounds)));
}

/** The cue switcher: another moment in the clip; the cards that aren't kept are dealt again for it (one undo step). */
export function switchCue(x: SwipeCtx, next: ClipPicks): Project | null {
  if (next.cueIdx === x.hand.cueIdx) return null;
  return setHand(x.p, x.clip.id, redeal(x.hand, next.pool, next.cueIdx, knownFamilies(x.p, x.clip, x.sounds)));
}

export { stripHands } from "./strip";
