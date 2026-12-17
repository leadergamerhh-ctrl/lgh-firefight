/**
 * Swipe Picks (2.5): what each swipe direction does to a sound card. By default it follows the directions Hayden set
 * for clip swipe review (2.4): his keep direction keeps the sound, his cut direction replaces the card, star becomes
 * "keep + favourite" and later becomes "skip" (swap without a dislike). A direction he gave a tag in clip review has
 * no sound meaning, so it skips (it never approves anything). With "Use my clip swipe directions" off, the sound
 * directions set in Settings → SFX Board → Swipe Picks are used instead.
 */
import { DIRS, type Dir, type DirMap, type SwipeAct } from "../../swipe/deck";
import type { PickAct, PickPrefs } from "../engine/palette";

export const fromClipAct = (a: SwipeAct): PickAct => (a === "keep" ? "keep" : a === "cut" ? "replace" : a === "star" ? "star" : "skip");

export function soundDirs(prefs: Pick<PickPrefs, "followSwipe" | "dirs">, clipDirs: DirMap): Record<Dir, PickAct> {
  if (!prefs.followSwipe) return { ...prefs.dirs };
  return Object.fromEntries(DIRS.map((d) => [d, fromClipAct(clipDirs[d])])) as Record<Dir, PickAct>;
}

/** The direction a card flies when an action is done from a button or key (its swipe direction, if it has one). */
export const dirOf = (dirs: Record<Dir, PickAct>, a: PickAct): Dir | null => DIRS.find((d) => dirs[d] === a) ?? null;
