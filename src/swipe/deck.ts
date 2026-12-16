/**
 * Swipe review's deck: which clips to show, in timeline order, and what each swipe does to the project. Pure, so
 * every rule here is unit-tested. Each swipe is exactly one project change (one undo step).
 *   → keep (and lock)   ← cut (ripple to the Cut pile)   ↑ star (and keep)   ↓ later
 * A fight bounces back on the first ← ; a second ← within 3 s cuts it (Hayden's explicit choice, logged).
 */
import { f2ms, type Clip, type Project } from "../edit/model";
import * as ops from "../edit/ops";

export type Dir = "right" | "left" | "up" | "down";
export type Filter = "suggested" | "all" | "fights" | "talk" | "quiet" | "cuttable" | "undecided" | "later";

export const FILTERS: { id: Filter; name: string }[] = [
  { id: "suggested", name: "Suggestions" },
  { id: "all", name: "Everything" },
  { id: "undecided", name: "Not decided" },
  { id: "fights", name: "Fights" },
  { id: "talk", name: "Talk" },
  { id: "quiet", name: "Quiet play" },
  { id: "cuttable", name: "Downtime & dead air" },
  { id: "later", name: "Later" },
];

export const FIGHT_BOUNCE_MS = 3000;

const lenMs = (p: Project, c: Clip) => {
  const m = p.media.find((x) => x.key === c.mediaKey);
  return m ? f2ms(c.outF - c.inF, m.fps) : 0;
};

export function matches(c: Clip, f: Filter): boolean {
  switch (f) {
    case "suggested":
      return ops.suggestion(c) !== "none";
    case "all":
      return true;
    case "undecided":
      return !c.touched && !c.locked;
    case "fights":
      return c.label === "FIGHT";
    case "talk":
      return c.label === "TALK";
    case "quiet":
      return c.label === "QUIET";
    case "cuttable":
      return c.label === "DOWNTIME" || c.label === "DEAD_AIR";
    case "later":
      return c.later;
  }
}

/** The clip ids to review, in timeline order. */
export function buildDeck(p: Project, f: Filter, skipShortMs: number): string[] {
  return ops
    .allClips(p)
    .filter((c) => matches(c, f) && (!skipShortMs || lenMs(p, c) >= skipShortMs))
    .map((c) => c.id);
}

export type SwipeResult = { kind: "done"; p: Project; what: string } | { kind: "bounce" } | { kind: "missing" };

/**
 * Applies one swipe. `fightArmedAt` is when the last ← bounced off this same fight (or null); `now` is the clock.
 * `upTag` (Settings → Swipe review): ↑ keeps the clip and adds that tag instead of starring it.
 */
export function swipe(p: Project, id: string, dir: Dir, fightArmedAt: number | null, now: number, upTag?: number): SwipeResult {
  const c = ops.findClip(p, id);
  if (!c) return { kind: "missing" };
  switch (dir) {
    case "right":
      return { kind: "done", p: ops.patchClips(p, [id], { locked: true, rejected: false, later: false }, "Swipe: kept a clip"), what: "Kept" };
    case "up":
      if (upTag !== undefined && p.tags.some((t) => t.id === upTag)) {
        const tags = c.tags.includes(upTag) ? c.tags : [...c.tags, upTag];
        return { kind: "done", p: ops.patchClips(p, [id], { tags, locked: true, rejected: false, later: false }, "Swipe: tagged a clip"), what: "Tagged" };
      }
      return { kind: "done", p: ops.patchClips(p, [id], { starred: true, locked: true, rejected: false, later: false }, "Swipe: starred a clip"), what: "Starred" };
    case "down":
      return { kind: "done", p: ops.patchClips(p, [id], { later: true }, "Swipe: marked a clip for later"), what: "Later" };
    case "left": {
      const fight = c.label === "FIGHT";
      if (fight && (fightArmedAt === null || now - fightArmedAt > FIGHT_BOUNCE_MS)) return { kind: "bounce" };
      const r = ops.remove(p, [id], { ripple: true, confirmFight: fight });
      if (r.blocked.length) return { kind: "bounce" };
      return { kind: "done", p: r.p, what: fight ? "Cut a fight" : "Cut" };
    }
  }
}

/** Enter in swipe review: do what the suggestion says (cut → ←, keep → →); no suggestion → keep. */
export const suggestedDir = (c: Clip): Dir => (ops.suggestion(c) === "cut" ? "left" : "right");

export interface Totals {
  kept: number;
  cut: number;
  cutMs: number;
  starred: number;
  later: number;
}

export const emptyTotals = (): Totals => ({ kept: 0, cut: 0, cutMs: 0, starred: 0, later: 0 });

export function addTotal(t: Totals, dir: Dir, ms: number): Totals {
  if (dir === "right") return { ...t, kept: t.kept + 1 };
  if (dir === "up") return { ...t, starred: t.starred + 1, kept: t.kept + 1 };
  if (dir === "down") return { ...t, later: t.later + 1 };
  return { ...t, cut: t.cut + 1, cutMs: t.cutMs + ms };
}

export const clipMs = lenMs;
