/**
 * Sync lock (§3.2): Hayden's own audio clips on a sync-locked track stay lined up with the recording under them
 * when the edit changes. Every frame of a free clip is tied to the recording content under it (which clip, which
 * source frame); after the edit, each piece moves to wherever that content now sits. Content that was cut takes
 * that piece of the music with it (like Premiere's sync lock); a piece over a gap follows the clip before the gap.
 *
 * Pure: `syncLock(before, after)` returns `after` with its free clips remapped (the same object when nothing moved).
 */
import { layout, uid, type AudioClip, type Placed, type Project } from "../edit/model";

interface Anchor {
  /** The recording clip the frame is tied to (by id), or the clip before a gap. */
  clipId: string;
  mediaKey: string;
  /** Source position (source frames, fractional) of the recording under the frame. */
  src: number;
  /** For frames in a gap or past the end: frames after the anchor clip's end. */
  after: number;
}

function anchorAt(L: Placed[], f: number): Anchor | null {
  let prev: Placed | null = null;
  for (const x of L) {
    if (x.item.kind === "clip") {
      if (f >= x.start && f < x.end) {
        const c = x.item.clip;
        return { clipId: c.id, mediaKey: c.mediaKey, src: c.inF + ((f - x.start) / Math.max(1, x.end - x.start)) * (c.outF - c.inF), after: 0 };
      }
      if (x.end <= f) prev = x;
    }
    if (x.start > f) break;
  }
  if (!prev || prev.item.kind !== "clip") return f >= 0 ? { clipId: "", mediaKey: "", src: 0, after: f } : null;
  const c = prev.item.clip;
  return { clipId: c.id, mediaKey: c.mediaKey, src: c.outF, after: f - prev.end };
}

/** Where an anchor sits in the new layout (null: its content was cut). */
function placeAnchor(L: Placed[], a: Anchor): number | null {
  if (!a.clipId) return a.after;
  const hit = (x: Placed, exact: boolean) => {
    if (x.item.kind !== "clip") return false;
    const c = x.item.clip;
    if (exact ? c.id !== a.clipId : c.mediaKey !== a.mediaKey) return false;
    return a.after > 0 ? Math.abs(c.outF - a.src) < 0.5 : a.src >= c.inF - 1e-6 && a.src < c.outF;
  };
  const x = L.find((y) => hit(y, true)) ?? L.find((y) => hit(y, false));
  if (!x || x.item.kind !== "clip") return null;
  const c = x.item.clip;
  if (a.after > 0) return x.end + a.after;
  return x.start + ((a.src - c.inF) / Math.max(1e-9, c.outF - c.inF)) * (x.end - x.start);
}

/** Old layout boundaries (frames where the content under a free clip changes). */
function cuts(L: Placed[], s: number, e: number): number[] {
  const out = [s];
  for (const x of L) {
    if (x.start > s && x.start < e) out.push(x.start);
  }
  out.push(e);
  return [...new Set(out)].sort((a, b) => a - b);
}

/** One stretch of a free clip after the edit: old sequence frames [oa, ob) now start at frame `at`. */
interface Seg {
  oa: number;
  ob: number;
  at: number;
}

/** Where the old frames [a, b) (inside recording clip `x`) went: one stretch per place that content now sits. */
function clipSegs(after: Placed[], x: Placed, a: number, b: number): Seg[] {
  if (x.item.kind !== "clip") return [];
  const c = x.item.clip;
  const k = (c.outF - c.inF) / Math.max(1, x.end - x.start);
  const sa = c.inF + (a - x.start) * k;
  const sb = c.inF + (b - x.start) * k;
  const out: Seg[] = [];
  const taken: [number, number][] = [];
  // The same clip first (a duplicate of the same footage elsewhere doesn't steal it), then anything of that recording.
  const cands = after.filter((y) => y.item.kind === "clip" && y.item.clip.mediaKey === c.mediaKey).sort((p, q) => Number((q.item as { clip: { id: string } }).clip.id === c.id) - Number((p.item as { clip: { id: string } }).clip.id === c.id));
  for (const y of cands) {
    const n = (y.item as { clip: typeof c }).clip;
    let ia = Math.max(sa, n.inF);
    let ib = Math.min(sb, n.outF);
    for (const [ta, tb] of taken) {
      if (ia >= ta && ia < tb) ia = tb;
      if (ib > ta && ib <= tb) ib = ta;
    }
    if (ib - ia < 1e-6) continue;
    taken.push([ia, ib]);
    const kn = (y.end - y.start) / Math.max(1e-9, n.outF - n.inF);
    out.push({ oa: a + (ia - sa) / k, ob: a + (ib - sa) / k, at: y.start + (ia - n.inF) * kn });
  }
  return out;
}

export function remapClip(before: Placed[], after: Placed[], c: AudioClip, fps: number): AudioClip[] {
  const msPerFrame = 1000 / fps;
  const len = Math.max(1, Math.round((c.srcOutMs - c.srcInMs) / msPerFrame));
  const s = c.seqStartFrames;
  const e = s + len;
  const segs: Seg[] = [];
  const bs = cuts(before, s, e);
  for (let k = 0; k + 1 < bs.length; k++) {
    const a = bs[k]!;
    const b = bs[k + 1]!;
    const x = before.find((y) => y.start <= a && y.end > a);
    if (x && x.item.kind === "clip") segs.push(...clipSegs(after, x, a, b));
    else {
      // Over a gap or past the end: follows the clip before it.
      const at = placeAnchor(after, anchorAt(before, a)!);
      if (at !== null) segs.push({ oa: a, ob: b, at });
    }
  }
  segs.sort((p, q) => p.oa - q.oa);
  const pieces: AudioClip[] = [];
  for (const g of segs) {
    const startF = Math.round(g.at);
    const srcIn = c.srcInMs + (g.oa - s) * msPerFrame;
    const srcOut = c.srcInMs + (g.ob - s) * msPerFrame;
    const prev = pieces[pieces.length - 1];
    // Join back onto the previous piece when it carries straight on (nothing moved between them).
    if (prev && Math.abs(prev.seqStartFrames + (prev.srcOutMs - prev.srcInMs) / msPerFrame - g.at) < 0.51 && Math.abs(prev.srcOutMs - srcIn) < 0.5) {
      prev.srcOutMs = srcOut;
      continue;
    }
    pieces.push({ ...c, id: pieces.length ? uid("ac") : c.id, seqStartFrames: startF, srcInMs: srcIn, srcOutMs: srcOut, fadeInMs: 0, fadeOutMs: 0 });
  }
  const kept = pieces.filter((x) => x.srcOutMs - x.srcInMs >= msPerFrame / 2);
  if (!kept.length) return [];
  // Fades stay on the ends they belonged to, when those ends survived (snapped back to the exact values).
  if (Math.abs(kept[0]!.srcInMs - c.srcInMs) < 0.5) {
    kept[0]!.srcInMs = c.srcInMs;
    kept[0]!.fadeInMs = c.fadeInMs;
  }
  const last = kept[kept.length - 1]!;
  if (Math.abs(last.srcOutMs - c.srcOutMs) < 0.5) {
    last.srcOutMs = c.srcOutMs;
    last.fadeOutMs = c.fadeOutMs;
  }
  // Exactly as before: keep the original object.
  if (kept.length === 1 && last.seqStartFrames === c.seqStartFrames && Math.abs(last.srcInMs - c.srcInMs) < 0.5 && Math.abs(last.srcOutMs - c.srcOutMs) < 0.5) return [c];
  if (kept[0]!.id !== c.id) kept[0]!.id = c.id;
  return kept;
}

/** Moves the free clips on sync-locked tracks to follow an edit of the recordings. */
export function syncLock(before: Project, after: Project): Project {
  const clips = after.audioClips;
  if (!clips?.length || before.seq.items === after.seq.items) return after;
  const locked = new Set((after.tracks ?? []).filter((t) => t.kind === "free" && t.syncLock && !t.locked).map((t) => t.id));
  if (!locked.size) return after;
  const L0 = layout(before);
  const L1 = layout(after);
  const fps = after.seq.fps[0] / after.seq.fps[1];
  let changed = false;
  const out: AudioClip[] = [];
  for (const c of clips) {
    if (!locked.has(c.trackId)) {
      out.push(c);
      continue;
    }
    const r = remapClip(L0, L1, c, fps);
    if (r.length !== 1 || r[0] !== c) changed = true;
    out.push(...r);
  }
  return changed ? { ...after, audioClips: noOverlaps(out, locked, fps) } : after;
}

/** Clips on one track never overlap: where a moved piece lands on another, the later one loses the overlap. */
export function noOverlaps(clips: AudioClip[], tracks: Set<string>, fps: number): AudioClip[] {
  const msPerFrame = 1000 / fps;
  const end = (c: AudioClip) => c.seqStartFrames + Math.round((c.srcOutMs - c.srcInMs) / msPerFrame);
  const byTrack = new Map<string, AudioClip[]>();
  for (const c of clips) if (tracks.has(c.trackId)) byTrack.set(c.trackId, [...(byTrack.get(c.trackId) ?? []), c]);
  const fixed = new Map<string, AudioClip | null>();
  for (const list of byTrack.values()) {
    list.sort((a, b) => a.seqStartFrames - b.seqStartFrames || a.id.localeCompare(b.id));
    let reach = -Infinity;
    for (const c of list) {
      if (c.seqStartFrames >= reach) {
        reach = end(c);
        continue;
      }
      const cut = reach - c.seqStartFrames;
      const srcIn = c.srcInMs + cut * msPerFrame;
      if (srcIn >= c.srcOutMs - msPerFrame / 2) fixed.set(c.id, null);
      else {
        const t = { ...c, seqStartFrames: reach, srcInMs: srcIn, fadeInMs: 0 };
        fixed.set(c.id, t);
        reach = end(t);
      }
    }
  }
  if (!fixed.size) return clips;
  return clips.flatMap((c) => (fixed.has(c.id) ? (fixed.get(c.id) ? [fixed.get(c.id)!] : []) : [c]));
}
