/**
 * Swipe review's deck: which clips to show, in timeline order, and what each swipe does to the project. Pure, so
 * every rule here is unit-tested. Each swipe is exactly one project change (one undo step).
 * Out of the box:  → keep (and lock)   ← cut (ripple to the Cut pile)   ↑ star (and keep)   ↓ later.
 * Since 2.4 each direction can do any of those, or keep and add a tag (Settings → Swipe review).
 * A fight bounces back on the first cut; a second cut within 3 s cuts it (Hayden's explicit choice, logged).
 */
import { f2ms, type Clip, type Project } from "../edit/model";
import * as ops from "../edit/ops";

export type Dir = "right" | "left" | "up" | "down";
/** What a swipe does: keep, cut, star (and keep), later, or keep and add this tag (a tag id). */
export type SwipeAct = "keep" | "cut" | "star" | "later" | number;
export type DirMap = Record<Dir, SwipeAct>;
export const DIRS: Dir[] = ["right", "left", "up", "down"];
export const DEFAULT_DIRS: DirMap = { right: "keep", left: "cut", up: "star", down: "later" };
export const DIR_ARROW: Record<Dir, string> = { right: "→", left: "←", up: "↑", down: "↓" };
export const DIR_NAME: Record<Dir, string> = { right: "right", left: "left", up: "up", down: "down" };

/** The 2.2/2.3 meaning of a direction (↑ could already be a tag). */
const legacyAct = (dir: Dir, upTag?: number): SwipeAct => (dir === "up" && upTag !== undefined ? upTag : DEFAULT_DIRS[dir]);

/** The direction that cuts (for "swipe left again to cut it"), if any. */
export const cutDir = (m: DirMap): Dir | null => DIRS.find((d) => m[d] === "cut") ?? null;

/** The stamp a card shows for an action: text and colour class. A tag that no longer exists stamps as a star. */
export function stampOf(a: SwipeAct, tags: readonly { id: number; name: string }[]): { text: string; cls: "keep" | "cut" | "star" | "later" } {
  if (typeof a === "number") {
    const t = tags.find((x) => x.id === a);
    return t ? { text: t.name.toUpperCase(), cls: "star" } : { text: "★ STAR", cls: "star" };
  }
  return { keep: { text: "KEEP", cls: "keep" as const }, cut: { text: "CUT", cls: "cut" as const }, star: { text: "★ STAR", cls: "star" as const }, later: { text: "LATER", cls: "later" as const } }[a];
}

/** Plain words for an action (hints, settings). */
export function actName(a: SwipeAct, tags: readonly { id: number; name: string }[]): string {
  if (typeof a === "number") {
    const t = tags.find((x) => x.id === a);
    return t ? `tag “${t.name}”` : "star";
  }
  return { keep: "keep", cut: "cut", star: "star", later: "later" }[a];
}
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
 * Applies one swipe action. `fightArmedAt` is when the last cut bounced off this same fight (or null); `now` is the
 * clock. A tag action keeps the clip and adds the tag; a tag that no longer exists stars instead.
 */
export function act(p: Project, id: string, a: SwipeAct, fightArmedAt: number | null, now: number): SwipeResult {
  const c = ops.findClip(p, id);
  if (!c) return { kind: "missing" };
  if (typeof a === "number") {
    if (p.tags.some((t) => t.id === a)) {
      const tags = c.tags.includes(a) ? c.tags : [...c.tags, a];
      return { kind: "done", p: ops.patchClips(p, [id], { tags, locked: true, rejected: false, later: false }, "Swipe: tagged a clip"), what: "Tagged" };
    }
    a = "star";
  }
  switch (a) {
    case "keep":
      return { kind: "done", p: ops.patchClips(p, [id], { locked: true, rejected: false, later: false }, "Swipe: kept a clip"), what: "Kept" };
    case "star":
      return { kind: "done", p: ops.patchClips(p, [id], { starred: true, locked: true, rejected: false, later: false }, "Swipe: starred a clip"), what: "Starred" };
    case "later":
      return { kind: "done", p: ops.patchClips(p, [id], { later: true }, "Swipe: marked a clip for later"), what: "Later" };
    case "cut": {
      const fight = c.label === "FIGHT";
      if (fight && (fightArmedAt === null || now - fightArmedAt > FIGHT_BOUNCE_MS)) return { kind: "bounce" };
      const r = ops.remove(p, [id], { ripple: true, confirmFight: fight });
      if (r.blocked.length) return { kind: "bounce" };
      return { kind: "done", p: r.p, what: fight ? "Cut a fight" : "Cut" };
    }
  }
}

/** One swipe in a direction with the out-of-the-box meanings (`upTag`: ↑ keeps and adds that tag). */
export function swipe(p: Project, id: string, dir: Dir, fightArmedAt: number | null, now: number, upTag?: number): SwipeResult {
  return act(p, id, legacyAct(dir, upTag), fightArmedAt, now);
}

/** Enter in swipe review: do what the suggestion says (cut → ←, keep → →); no suggestion → keep. */
export const suggestedDir = (c: Clip): Dir => (ops.suggestion(c) === "cut" ? "left" : "right");
/** Enter: the suggestion as an action, whatever direction it lives on. */
export const suggestedAct = (c: Clip): SwipeAct => (ops.suggestion(c) === "cut" ? "cut" : "keep");

export interface Totals {
  kept: number;
  cut: number;
  cutMs: number;
  starred: number;
  later: number;
}

export const emptyTotals = (): Totals => ({ kept: 0, cut: 0, cutMs: 0, starred: 0, later: 0 });

/** Counts one swipe: a direction (its out-of-the-box meaning) or an action. A tag counts as kept. */
export function addTotal(t: Totals, x: Dir | SwipeAct, ms: number): Totals {
  const a: SwipeAct = typeof x === "number" ? x : x === "right" || x === "left" || x === "up" || x === "down" ? DEFAULT_DIRS[x] : x;
  if (typeof a === "number" || a === "keep") return { ...t, kept: t.kept + 1 };
  if (a === "star") return { ...t, starred: t.starred + 1, kept: t.kept + 1 };
  if (a === "later") return { ...t, later: t.later + 1 };
  return { ...t, cut: t.cut + 1, cutMs: t.cutMs + ms };
}

export const clipMs = lenMs;
