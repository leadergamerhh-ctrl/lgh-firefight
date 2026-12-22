/**
 * What each swipe direction does to a song card: the directions Hayden set for clip swipe review, or his own Music
 * directions when "Use my clip swipe directions" is off. The mapping itself is shared with SFX Swipe Picks.
 */
import type { PickAct } from "../../sfxboard/engine/palette";
import { fromClipAct } from "../../sfxboard/swipepicks/directions";
import { DIRS, type Dir, type DirMap } from "../../swipe/deck";
import type { MusicPrefs } from "../prefs";

export { dirOf } from "../../sfxboard/swipepicks/directions";
export const musicDirs = (prefs: Pick<MusicPrefs, "followSwipe" | "dirs">, clipDirs: DirMap): Record<Dir, PickAct> =>
  prefs.followSwipe ? (Object.fromEntries(DIRS.map((d) => [d, fromClipAct(clipDirs[d])])) as Record<Dir, PickAct>) : { ...prefs.dirs };
