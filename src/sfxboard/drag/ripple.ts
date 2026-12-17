/**
 * 2.6 Drag Anywhere: sounds pinned to a timeline time shift with ripple edits before them (§4.3), the way markers
 * ride a ripple in Premiere. Worked out from the edit itself, with clips as the landmarks:
 *  - the sound sits over a clip (or on a gap or past the end: the next clip after it). If that clip is still there and
 *    moved together with its neighbours (a ripple delete, insert, move or trim before it), the sound moves by the same
 *    amount;
 *  - if that clip was taken out, or Hayden dragged that clip itself somewhere else, the sound stays at its time,
 *    measured from the end of the nearest clip before it that is still there.
 * Lifts (they leave a gap), trims after the sound and edits after it leave it where it is. Sounds on footage need none
 * of this: they already ride along with their recording frame.
 */
import { layout, type Placed, type Project } from "../../edit/model";
import { isFree, sfxOf } from "../engine/board";

type ClipAt = { id: string; start: number; end: number };
const clipsOf = (L: Placed[]): ClipAt[] => L.filter((x) => x.item.kind === "clip").map((x) => ({ id: (x.item as { clip: { id: string } }).clip.id, start: x.start, end: x.end }));

/** How far a timeline frame moves with this edit (0 for most edits). Exported for the tests. */
export function rippleShift(prev: Project, next: Project): (f: number) => number {
  const a = clipsOf(layout(prev));
  const b = new Map(clipsOf(layout(next)).map((c) => [c.id, c]));
  const endOf = (L: Placed[]) => (L.length ? L[L.length - 1]!.end : 0);
  const dTotal = endOf(layout(next)) - endOf(layout(prev));
  const dStart = (i: number) => b.get(a[i]!.id)!.start - a[i]!.start;
  const dEnd = (i: number) => b.get(a[i]!.id)!.end - a[i]!.end;
  const survives = (i: number) => i >= 0 && i < a.length && b.has(a[i]!.id);
  /** Shift of the nearest surviving clip before index i (by its end), 0 if none. */
  const fromBefore = (i: number) => {
    for (let j = i - 1; j >= 0; j--) if (survives(j)) return dEnd(j);
    return 0;
  };
  /** Shift of the nearest surviving clip after index i (by its start), or the change in total length if none. */
  const fromAfter = (i: number) => {
    for (let j = i + 1; j < a.length; j++) if (survives(j)) return dStart(j);
    return dTotal;
  };
  return (f: number) => {
    // The clip under the sound, else the first clip after it.
    const i = a.findIndex((c) => c.end > f);
    if (i < 0) return fromBefore(a.length);
    if (!survives(i)) return fromBefore(i);
    const d = dStart(i);
    // That clip itself was dragged elsewhere: it disagrees with the clips around it.
    const moved = d !== fromBefore(i) && d !== fromAfter(i);
    return moved ? fromBefore(i) : d;
  };
}

/** `next` with every free sound moved by the ripple shift at its position. Returns `next` itself when nothing moves. */
export function followRipple(prev: Project, next: Project): Project {
  if (prev.seq === next.seq || !next.sfx?.cues.some((q) => isFree(q) && q.status === "approved")) return next;
  const shift = rippleShift(prev, next);
  let moved = false;
  const cues = sfxOf(next).cues.map((q) => {
    if (!isFree(q) || q.status !== "approved" || q.seqF === undefined) return q;
    const d = shift(q.seqF);
    if (!d) return q;
    moved = true;
    return { ...q, seqF: Math.max(0, q.seqF + d) };
  });
  return moved ? { ...next, sfx: { ...sfxOf(next), cues } } : next;
}
