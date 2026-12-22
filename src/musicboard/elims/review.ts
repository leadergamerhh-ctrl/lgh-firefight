/** The elim check deck: which possible elims to look at, and what each swipe direction answers. Pure. */
import { DIRS, type Dir, type DirMap } from "../../swipe/deck";
import type { PlacedElim } from "./ops";

export type ElimAnswer = "yes" | "no" | "later";
export const ANSWER_NAME: Record<ElimAnswer, string> = { yes: "It's an elim", no: "Not an elim", later: "Later" };

/** Follows his clip swipe directions: keep = it's an elim, cut = it isn't, anything else leaves it possible. */
export const answerDirs = (dirs: DirMap): Record<Dir, ElimAnswer> => Object.fromEntries(DIRS.map((d) => [d, dirs[d] === "keep" || dirs[d] === "star" ? "yes" : dirs[d] === "cut" ? "no" : "later"])) as Record<Dir, ElimAnswer>;

/** The next possible elim to look at, without the ones he put off. */
export function nextToCheck(here: readonly PlacedElim[], later: ReadonlySet<string>): PlacedElim | null {
  return here.find((e) => e.elim.status === "possible" && !later.has(e.elim.id)) ?? null;
}

/** Where a mark came from, in honest words. */
export const whereFrom = (e: PlacedElim["elim"]) => (e.source === "finder" ? `Sounds like your elim sound (${Math.round(e.confidence * 100)}% alike)` : "A burst of shot-like sounds stops here (a guess)");
