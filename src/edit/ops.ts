/**
 * Every edit, as a pure function Project → Project. History stores the results, so each call is one undo step
 * (batches are just one call that does many things). Fights are protected here too: nothing automatic in this
 * file ever removes a FIGHT clip, and removing one by hand needs `confirmFight`.
 */
import { MARKER_DEFAULT } from "../theme/palette";
import type { Label, Segment } from "../core/types";
import { LABEL_INFO } from "../core/types";
import { clipLen, f2ms, layout, ms2f, uid, type Clip, type CutEntry, type Item, type Media, type Project, type TagDef } from "./model";

export type Problem = "shot" | "word" | null;
/** Is a cut at this source time on this recording safe? (from the analysis frames) */
export type Safety = (mediaKey: string, srcMs: number) => Problem;

const now = () => Date.now();
const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: now(), what }] });
const mediaOf = (p: Project, k: string) => p.media.find((m) => m.key === k);
const clips = (p: Project) => p.seq.items.filter((i): i is Extract<Item, { kind: "clip" }> => i.kind === "clip").map((i) => i.clip);
export const allClips = clips;
/** Where each clip sits, per timeline: Callout and the inspector look clips up on every scroll step and frame. */
const clipAt = new WeakMap<readonly Item[], Map<string, number>>();
export function findClip(p: Project, id: string): Clip | undefined {
  const items = p.seq.items;
  const known = items[clipAt.get(items)?.get(id) ?? -1];
  if (known?.kind === "clip" && known.clip.id === id) return known.clip;
  // Not indexed yet (or not there): read the timeline once. A hit is always checked above, so it can't be stale.
  const at = new Map<string, number>();
  items.forEach((it, i) => it.kind === "clip" && !at.has(it.clip.id) && at.set(it.clip.id, i));
  clipAt.set(items, at);
  const it = items[at.get(id) ?? -1];
  return it?.kind === "clip" ? it.clip : undefined;
}
const withItems = (p: Project, items: Item[]): Project => ({ ...p, seq: { ...p.seq, items: normaliseGaps(items) } });

/** Merges neighbouring gaps, drops empty ones and trailing gaps. */
export function normaliseGaps(items: Item[]): Item[] {
  const out: Item[] = [];
  for (const it of items) {
    if (it.kind === "gap") {
      if (it.frames <= 0) continue;
      const last = out[out.length - 1];
      if (last?.kind === "gap") {
        out[out.length - 1] = { ...last, frames: last.frames + it.frames };
        continue;
      }
    }
    out.push(it);
  }
  while (out.length && out[out.length - 1]!.kind === "gap") out.pop();
  return out;
}

const mapClips = (p: Project, ids: Set<string>, f: (c: Clip) => Clip): Project => withItems(p, p.seq.items.map((it) => (it.kind === "clip" && ids.has(it.clip.id) ? { kind: "clip", clip: f(it.clip) } : it)));

export function clipFromSegment(m: Media, s: Segment): Clip {
  return { id: uid("c"), mediaKey: m.key, segId: s.id, label: s.label, reaction: s.reaction, inF: ms2f(s.startMs, m.fps), outF: ms2f(s.endMs, m.fps), tags: [], note: "", touched: false, locked: false, auto: false, rejected: false, starred: false, later: false };
}

/** Appends a recording's analysed segments to the end of the sequence (once). */
export function addMediaClips(p: Project, key: string): Project {
  const m = mediaOf(p, key);
  const segs = p.segments[key];
  if (!m || !segs?.length) return p;
  if (clips(p).some((c) => c.mediaKey === key) || p.cutPile.some((e) => e.clip.mediaKey === key)) return p;
  const add: Item[] = segs.map((s) => ({ kind: "clip" as const, clip: clipFromSegment(m, s) })).filter((i) => i.clip.outF > i.clip.inF);
  // The sequence takes the frame rate of the first recording put on it.
  const base = p.seq.items.length ? p : { ...p, seq: { ...p.seq, fps: m.fps } };
  return log(withItems(base, [...base.seq.items, ...add]), `Added ${m.name} to the timeline (${add.length} clips)`);
}

/**
 * New analysis for a recording (settings changed): every run of untouched clips that still sits back to back in
 * source order is rebuilt from the new segments. Clips Hayden touched or locked, and the cut pile, stay as they are.
 */
export function relabel(p: Project, key: string, segs: Segment[]): Project {
  const m = mediaOf(p, key);
  if (!m) return { ...p, segments: { ...p.segments, [key]: segs } };
  const items: Item[] = [];
  const its = p.seq.items;
  for (let i = 0; i < its.length; ) {
    const it = its[i]!;
    const free = (x: Item | undefined): x is Extract<Item, { kind: "clip" }> => !!x && x.kind === "clip" && x.clip.mediaKey === key && !x.clip.touched && !x.clip.locked && !x.clip.auto && x.clip.segId !== null && !x.clip.tags.length && !x.clip.note && !x.clip.starred;
    if (!free(it)) {
      items.push(it);
      i++;
      continue;
    }
    let j = i + 1;
    while (j < its.length && free(its[j]) && (its[j] as Extract<Item, { kind: "clip" }>).clip.inF === (its[j - 1] as Extract<Item, { kind: "clip" }>).clip.outF) j++;
    const a = it.clip.inF;
    const b = (its[j - 1] as Extract<Item, { kind: "clip" }>).clip.outF;
    for (const s of segs) {
      const c = clipFromSegment(m, s);
      const inF = Math.max(a, c.inF);
      const outF = Math.min(b, c.outF);
      if (outF > inF) items.push({ kind: "clip", clip: { ...c, inF, outF } });
    }
    i = j;
  }
  return withItems({ ...p, segments: { ...p.segments, [key]: segs } }, items);
}

/** What the analysis suggests for a clip right now (nothing once Hayden has decided). */
export function suggestion(c: Clip): "keep" | "cut" | "none" {
  if (c.touched || c.locked || c.rejected) return "none";
  if (c.reaction) return "keep";
  return LABEL_INFO[c.label].suggest;
}

export const isFight = (c: Clip) => c.label === "FIGHT";

/** Ctrl+K: splits the clip under the sequence frame. */
export function razor(p: Project, frame: number, safety?: Safety): { p: Project; problem: Problem; splitId?: string } {
  const L = layout(p);
  const at = L.find((x) => x.start < frame && x.end > frame && x.item.kind === "clip");
  if (!at || at.item.kind !== "clip") return { p, problem: null };
  const c = at.item.clip;
  const m = mediaOf(p, c.mediaKey);
  const len = at.end - at.start;
  const srcLen = c.outF - c.inF;
  const cut = c.inF + Math.round(((frame - at.start) / len) * srcLen);
  if (cut <= c.inF || cut >= c.outF) return { p, problem: null };
  const problem = m && safety ? safety(c.mediaKey, f2ms(cut, m.fps)) : null;
  const a: Clip = { ...c, outF: cut, touched: true, unsafe: problem ? { side: "out", reason: problem } : null };
  const b: Clip = { ...c, id: uid("c"), inF: cut, touched: true, unsafe: problem ? { side: "in", reason: problem } : null };
  const items = [...p.seq.items];
  items.splice(at.index, 1, { kind: "clip", clip: a }, { kind: "clip", clip: b });
  return { p: log(withItems(p, items), `Added an edit at frame ${frame}${problem ? ` (⚠ inside ${problem === "word" ? "a word" : "action"})` : ""}`), problem, splitId: b.id };
}

/** Moves an unsafe edit to the nearest safe point (both sides of the edit move together). */
export function fixUnsafe(p: Project, clipId: string, safePointMs: (mediaKey: string, srcMs: number) => number): Project {
  const L = layout(p);
  const idx = L.findIndex((x) => x.item.kind === "clip" && x.item.clip.id === clipId);
  if (idx < 0) return p;
  const c = (L[idx]!.item as Extract<Item, { kind: "clip" }>).clip;
  const m = mediaOf(p, c.mediaKey);
  if (!m || !c.unsafe) return p;
  const edgeF = c.unsafe.side === "out" ? c.outF : c.inF;
  const safeF = ms2f(safePointMs(c.mediaKey, f2ms(edgeF, m.fps)), m.fps);
  const items = [...p.seq.items];
  const set = (i: number, f: (x: Clip) => Clip) => {
    const it = items[i];
    if (it?.kind === "clip") items[i] = { kind: "clip", clip: f(it.clip) };
  };
  const other = c.unsafe.side === "out" ? idx + 1 : idx - 1;
  const o = items[other];
  const pair = o?.kind === "clip" && o.clip.mediaKey === c.mediaKey && (c.unsafe.side === "out" ? o.clip.inF === c.outF : o.clip.outF === c.inF);
  if (c.unsafe.side === "out") {
    set(idx, (x) => ({ ...x, outF: Math.max(x.inF + 1, safeF), unsafe: null }));
    if (pair) set(other, (x) => ({ ...x, inF: Math.min(x.outF - 1, safeF), unsafe: null }));
  } else {
    set(idx, (x) => ({ ...x, inF: Math.min(x.outF - 1, safeF), unsafe: null }));
    if (pair) set(other, (x) => ({ ...x, outF: Math.max(x.inF + 1, safeF), unsafe: null }));
  }
  return log(withItems(p, items), "Moved an edit to the nearest safe point");
}

export interface RemoveOpts {
  ripple: boolean;
  auto?: boolean;
  /** Required to remove a FIGHT clip by hand. */
  confirmFight?: boolean;
}

/** Delete (lift, leaves a gap) or Shift+Delete (ripple). Removed clips go to the Cut pile. */
export function remove(p: Project, ids: string[], o: RemoveOpts): { p: Project; blocked: string[] } {
  const want = new Set(ids);
  const L = layout(p);
  const blocked: string[] = [];
  const pile: CutEntry[] = [];
  const items: Item[] = [];
  for (const x of L) {
    if (x.item.kind !== "clip" || !want.has(x.item.clip.id)) {
      items.push(x.item);
      continue;
    }
    const c = x.item.clip;
    if (isFight(c) && (o.auto || !o.confirmFight)) {
      blocked.push(c.id);
      items.push(x.item);
      continue;
    }
    if (o.auto && (c.locked || c.touched)) {
      blocked.push(c.id);
      items.push(x.item);
      continue;
    }
    pile.push({ clip: { ...c, auto: !!o.auto, touched: o.auto ? c.touched : true }, at: x.start, auto: !!o.auto, when: now() });
    if (!o.ripple) items.push({ kind: "gap", id: uid("g"), frames: x.end - x.start });
  }
  if (!pile.length) return { p, blocked };
  const fights = pile.filter((e) => isFight(e.clip)).length;
  const what = `${o.ripple ? "Ripple-deleted" : "Lifted"} ${pile.length} clip${pile.length === 1 ? "" : "s"}${o.auto ? " (AUTO)" : ""}${fights ? ` including ${fights} fight${fights === 1 ? "" : "s"} (confirmed by Hayden)` : ""}`;
  return { p: log({ ...withItems(p, items), cutPile: [...p.cutPile, ...pile] }, what), blocked };
}

/** The clips that would go if the marked range [inF, outF) were removed (after splitting at both marks). */
export function rangePlan(p: Project, inF: number, outF: number): { q: Project; ids: string[]; fights: number } {
  let q = razor(p, inF).p;
  q = razor(q, outF).p;
  const inside = layout(q).filter((x) => x.item.kind === "clip" && x.start >= inF && x.end <= outF).map((x) => (x.item as Extract<Item, { kind: "clip" }>).clip);
  return { q, ids: inside.map((c) => c.id), fights: inside.filter(isFight).length };
}

/** Shift+Delete with in/out marked: splits at both marks and removes everything between them, as one step. */
export function removeRange(p: Project, inF: number, outF: number, o: RemoveOpts): { p: Project; blocked: string[]; removed: number } {
  if (outF <= inF) return { p, blocked: [], removed: 0 };
  const { q, ids } = rangePlan(p, inF, outF);
  if (!ids.length) return { p, blocked: [], removed: 0 };
  const r = remove(q, ids, o);
  // All or nothing: a range that holds a fight Hayden hasn't confirmed is left exactly as it was.
  if (r.p === q || r.blocked.length) return { p, blocked: r.blocked, removed: 0 };
  return { ...r, removed: ids.length - r.blocked.length };
}

/**
 * Puts a Cut-pile clip back where it was (or at `frame`). A lifted clip drops back into its own gap; otherwise it
 * is inserted at the nearest edit point (later clips ripple right). Restoring never splits another clip.
 */
export function restore(p: Project, clipId: string, frame?: number): Project {
  const e = p.cutPile.find((x) => x.clip.id === clipId);
  if (!e) return p;
  const at = frame ?? e.at;
  const clip: Clip = { ...e.clip, auto: false, touched: true, rejected: true };
  const len = clipLen(clip, mediaOf(p, clip.mediaKey), p.seq.fps);
  const L = layout(p);
  const gap = L.find((x) => x.item.kind === "gap" && x.start <= at && x.end >= at + len);
  const within = L.find((x) => x.start < at && x.end > at && x.item.kind === "clip");
  const where = gap ? at : within ? within.start : at;
  const q = insertAt(p, clip, where, gap ? "overwrite" : "insert");
  return log({ ...q, cutPile: p.cutPile.filter((x) => x.clip.id !== clipId) }, `Restored a clip from the Cut pile`);
}

/** "," insert / "." overwrite a clip at a sequence frame. */
export function insertAt(p: Project, clip: Clip, frame: number, mode: "insert" | "overwrite"): Project {
  const L = layout(p);
  const total = L.length ? L[L.length - 1]!.end : 0;
  const len = clipLen(clip, mediaOf(p, clip.mediaKey), p.seq.fps);
  let items = [...p.seq.items];
  if (frame >= total) {
    if (frame > total) items.push({ kind: "gap", id: uid("g"), frames: frame - total });
    items.push({ kind: "clip", clip });
    return withItems(p, items);
  }
  // Split whatever sits at `frame` so there's an item boundary there.
  const at = L.find((x) => x.start < frame && x.end > frame);
  if (at) {
    if (at.item.kind === "gap") items.splice(at.index, 1, { kind: "gap", id: uid("g"), frames: frame - at.start }, { kind: "gap", id: uid("g"), frames: at.end - frame });
    else {
      const r = razor({ ...p, seq: { ...p.seq, items } }, frame);
      items = [...r.p.seq.items];
    }
  }
  const L2 = layout({ ...p, seq: { ...p.seq, items } });
  const idx = L2.findIndex((x) => x.start >= frame);
  const pos = idx < 0 ? items.length : L2[idx]!.index;
  if (mode === "insert") {
    items.splice(pos, 0, { kind: "clip", clip });
    return withItems(p, items);
  }
  // Overwrite: remove `len` frames after the insertion point (lifting into the Cut pile isn't needed: overwrite is
  // Hayden's own explicit action; overwritten clips are trimmed, and whole ones go to the pile).
  const out: Item[] = items.slice(0, pos);
  out.push({ kind: "clip", clip });
  let eat = len;
  const pile: CutEntry[] = [];
  let k = pos;
  for (; k < items.length && eat > 0; k++) {
    const it = items[k]!;
    const l = it.kind === "gap" ? it.frames : clipLen(it.clip, mediaOf(p, it.clip.mediaKey), p.seq.fps);
    if (l <= eat) {
      eat -= l;
      if (it.kind === "clip") pile.push({ clip: it.clip, at: frame, auto: false, when: now() });
      continue;
    }
    if (it.kind === "gap") out.push({ ...it, frames: l - eat });
    else {
      const m = mediaOf(p, it.clip.mediaKey);
      const srcEat = m ? Math.round((eat / l) * (it.clip.outF - it.clip.inF)) : eat;
      out.push({ kind: "clip", clip: { ...it.clip, inF: it.clip.inF + srcEat, touched: true } });
    }
    eat = 0;
  }
  out.push(...items.slice(k));
  return { ...withItems(p, out), cutPile: [...p.cutPile, ...pile] };
}

/** Alt+←/→: swaps a clip with its neighbouring item. */
export function moveClip(p: Project, id: string, dir: -1 | 1): Project {
  const items = [...p.seq.items];
  const i = items.findIndex((x) => x.kind === "clip" && x.clip.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= items.length) return p;
  [items[i], items[j]] = [items[j]!, items[i]!];
  return log(withItems(p, items.map((x) => (x.kind === "clip" && x.clip.id === id ? { kind: "clip", clip: { ...x.clip, touched: true } } : x))), "Moved a clip");
}

/** Alt+, / Alt+.: nudges a clip one frame (or more) along the timeline, using the gaps around it. */
export function nudge(p: Project, id: string, frames: number): Project {
  const items = [...p.seq.items];
  const i = items.findIndex((x) => x.kind === "clip" && x.clip.id === id);
  if (i < 0 || frames === 0) return p;
  const before = items[i - 1];
  const after = items[i + 1];
  if (frames < 0) {
    if (before?.kind !== "gap") return p;
    const d = Math.min(-frames, before.frames);
    items[i - 1] = { ...before, frames: before.frames - d };
    if (after?.kind === "gap") items[i + 1] = { ...after, frames: after.frames + d };
    else if (after) items.splice(i + 1, 0, { kind: "gap", id: uid("g"), frames: d });
  } else {
    if (before?.kind === "gap") items[i - 1] = { ...before, frames: before.frames + frames };
    else items.splice(i, 0, { kind: "gap", id: uid("g"), frames });
    const k = before?.kind === "gap" ? i + 1 : i + 2;
    const a = items[k];
    if (a?.kind === "gap") items[k] = { ...a, frames: Math.max(0, a.frames - frames) };
  }
  return withItems(p, items);
}

/** Q / W ripple trim: trims the clip under the playhead from its start (Q) or to its end (W), closing the gap. */
export function rippleTrim(p: Project, frame: number, side: "start" | "end", safety?: Safety): { p: Project; problem: Problem } {
  const L = layout(p);
  const at = L.find((x) => x.start <= frame && x.end > frame && x.item.kind === "clip");
  if (!at || at.item.kind !== "clip") return { p, problem: null };
  const c = at.item.clip;
  const m = mediaOf(p, c.mediaKey);
  const srcAt = c.inF + Math.round(((frame - at.start) / (at.end - at.start)) * (c.outF - c.inF));
  if (srcAt <= c.inF && side === "start") return { p, problem: null };
  const problem = m && safety ? safety(c.mediaKey, f2ms(srcAt, m.fps)) : null;
  const n: Clip = side === "start" ? { ...c, inF: srcAt, touched: true } : { ...c, outF: Math.max(c.inF + 1, srcAt), touched: true };
  n.unsafe = problem ? { side: side === "start" ? "in" : "out", reason: problem } : null;
  const items = [...p.seq.items];
  items[at.index] = { kind: "clip", clip: n };
  return { p: log(withItems(p, items), `Ripple-trimmed a clip ${side === "start" ? "start" : "end"}`), problem };
}

/** Changes clip fields (tags, note, lock, star…). Marks them touched when it's a decision. */
export function patchClips(p: Project, ids: string[], patch: Partial<Clip>, what?: string): Project {
  const decided = "locked" in patch || "rejected" in patch || "touched" in patch;
  const q = mapClips(p, new Set(ids), (c) => ({ ...c, ...patch, ...(decided ? { touched: true, auto: patch.auto ?? false } : {}) }));
  return what ? log(q, what) : q;
}

/** Enter: accept the suggestion (cut → ripple to the Cut pile; keep → kept). */
export function accept(p: Project, id: string): Project {
  const c = findClip(p, id);
  if (!c) return p;
  const s = suggestion(c);
  if (s === "cut") return remove(p, [id], { ripple: true }).p;
  return patchClips(p, [id], { touched: true }, s === "keep" ? "Kept a clip" : undefined);
}

/** Backspace: reject the suggestion. */
export function reject(p: Project, id: string): Project {
  return patchClips(p, [id], { rejected: true }, "Rejected a suggestion");
}

/** T: trim a clip to its action (first shot − lead-in, last shot + tail), only ever shrinking it. */
export function trimToAction(p: Project, id: string, hitTimesMs: ArrayLike<number>, leadMs: number, tailMs: number): { p: Project; reason?: string } {
  const c = findClip(p, id);
  const m = c && mediaOf(p, c.mediaKey);
  if (!c || !m) return { p };
  const a = f2ms(c.inF, m.fps);
  const b = f2ms(c.outF, m.fps);
  const inside: number[] = [];
  for (let i = 0; i < hitTimesMs.length; i++) if (hitTimesMs[i]! >= a && hitTimesMs[i]! < b) inside.push(hitTimesMs[i]!);
  if (!inside.length) return { p, reason: "There are no shot-like sounds in this clip to trim to." };
  const inF = Math.max(c.inF, ms2f(inside[0]! - leadMs, m.fps));
  const outF = Math.min(c.outF, ms2f(inside[inside.length - 1]! + tailMs, m.fps));
  if (outF - inF < ms2f(1000, m.fps)) return { p, reason: "That would leave less than a second, so nothing changed." };
  if (inF === c.inF && outF === c.outF) return { p, reason: "This clip is already trimmed to its action." };
  return { p: patchClips(p, [id], { inF, outF, touched: true }, "Trimmed a clip to its action") };
}

// ------------------------------------------------------------------ Auto rough cut and bulk actions

export interface AutoPlan {
  keep: Clip[];
  cut: Clip[];
  fights: number;
  own: number;
  keepMs: number;
  cutMs: number;
  left: number;
}

const clipMs = (p: Project, c: Clip) => {
  const m = mediaOf(p, c.mediaKey);
  return m ? f2ms(c.outF - c.inF, m.fps) : 0;
};

/** What Auto rough cut would do (for the confirm text). Never touches touched or locked clips; never cuts a fight. */
export function planAuto(p: Project): AutoPlan {
  const plan: AutoPlan = { keep: [], cut: [], fights: 0, own: 0, keepMs: 0, cutMs: 0, left: 0 };
  for (const c of clips(p)) {
    if (c.touched || c.locked) {
      plan.own++;
      continue;
    }
    const keepIt = c.label === "FIGHT" || c.label === "TALK" || c.reaction || (c.label === "QUIET" && p.settings.quietPolicy === "keep") || (c.label === "UNSURE" && p.settings.unsurePolicy === "keep");
    if (c.label === "FIGHT") plan.fights++;
    if (keepIt) {
      plan.keep.push(c);
      plan.keepMs += clipMs(p, c);
    } else if (c.label === "DOWNTIME" || c.label === "DEAD_AIR") {
      plan.cut.push(c);
      plan.cutMs += clipMs(p, c);
    } else plan.left++;
  }
  return plan;
}

export function autoText(a: AutoPlan, hms: (ms: number) => string): string {
  return `Auto rough cut: keep ${a.keep.length} clip${a.keep.length === 1 ? "" : "s"} (${hms(a.keepMs)}), cut ${a.cut.length} (${hms(a.cutMs)}). ${a.fights} fight${a.fights === 1 ? "" : "s"} kept and protected. Your ${a.own} own decision${a.own === 1 ? "" : "s"} stay as they are.`;
}

/** Applies Auto rough cut as one step: cuts ripple to the Cut pile, keeps get an AUTO chip. */
export function applyAuto(p: Project): Project {
  const a = planAuto(p);
  const keepIds = new Set(a.keep.map((c) => c.id));
  let q = mapClips(p, keepIds, (c) => ({ ...c, auto: true }));
  q = remove(q, a.cut.map((c) => c.id), { ripple: true, auto: true }).p;
  return log(q, `Auto rough cut: kept ${a.keep.length}, cut ${a.cut.length}`);
}

export type BulkKind = "cut-dead-air" | "cut-downtime" | "keep-quiet" | "cut-quiet" | "cut-unsure";
export const BULK: Record<BulkKind, { name: string; labels: Label[]; act: "cut" | "keep" }> = {
  "cut-dead-air": { name: "Cut all dead air", labels: ["DEAD_AIR"], act: "cut" },
  "cut-downtime": { name: "Cut all downtime", labels: ["DOWNTIME"], act: "cut" },
  "keep-quiet": { name: "Keep all quiet play", labels: ["QUIET"], act: "keep" },
  "cut-quiet": { name: "Cut all quiet play", labels: ["QUIET"], act: "cut" },
  "cut-unsure": { name: "Cut all unsure", labels: ["UNSURE"], act: "cut" },
};

/** The clips a bulk action would change (never FIGHT or TALK, never touched or locked). */
export function bulkTargets(p: Project, k: BulkKind): Clip[] {
  const b = BULK[k];
  return clips(p).filter((c) => b.labels.includes(c.label) && c.label !== "FIGHT" && c.label !== "TALK" && !c.reaction && !c.touched && !c.locked);
}

export function applyBulk(p: Project, k: BulkKind): Project {
  const t = bulkTargets(p, k);
  if (!t.length) return p;
  const ids = t.map((c) => c.id);
  const q = BULK[k].act === "cut" ? remove(p, ids, { ripple: true }).p : patchClips(p, ids, { touched: true });
  return log(q, `${BULK[k].name}: ${t.length} clip${t.length === 1 ? "" : "s"}`);
}

/** Runtime of the sequence in ms (clips only). */
export function runtimeMs(p: Project): number {
  let t = 0;
  for (const c of clips(p)) t += clipMs(p, c);
  return t;
}

export function suggestedCuts(p: Project): { clips: Clip[]; ms: number } {
  const cs = clips(p).filter((c) => suggestion(c) === "cut");
  return { clips: cs, ms: cs.reduce((s, c) => s + clipMs(p, c), 0) };
}

export function closeGaps(p: Project): Project {
  return log(withItems(p, p.seq.items.filter((i) => i.kind === "clip")), "Closed all gaps");
}

export function addMarker(p: Project, frame: number, name = "Marker", note = "", color = MARKER_DEFAULT): Project {
  return { ...p, seq: { ...p.seq, markers: [...p.seq.markers, { id: uid("m"), frame, name, note, color }].sort((a, b) => a.frame - b.frame) } };
}

/** Drag-and-drop reorder: moves a clip to before the item at `toIndex` (ripple: the sequence closes up behind it). */
export function moveTo(p: Project, id: string, toIndex: number): Project {
  const items = [...p.seq.items];
  const i = items.findIndex((x) => x.kind === "clip" && x.clip.id === id);
  if (i < 0) return p;
  const [it] = items.splice(i, 1);
  const j = Math.max(0, Math.min(items.length, toIndex > i ? toIndex - 1 : toIndex));
  if (j === i) return p;
  items.splice(j, 0, { kind: "clip", clip: { ...(it as Extract<Item, { kind: "clip" }>).clip, touched: true } });
  return log(withItems(p, items), "Moved a clip");
}

/**
 * Dragging a clip edge (ripple trim): sets its source in or out frame, within the recording, keeping at least one
 * frame. Later clips ripple. Flags an unsafe edge the same way the razor does.
 */
export function trimEdge(p: Project, id: string, side: "in" | "out", srcF: number, safety?: Safety): { p: Project; problem: Problem } {
  const c = findClip(p, id);
  const m = c && mediaOf(p, c.mediaKey);
  if (!c || !m) return { p, problem: null };
  const maxF = ms2f(m.durationMs, m.fps);
  const f = side === "in" ? Math.max(0, Math.min(c.outF - 1, Math.round(srcF))) : Math.min(maxF, Math.max(c.inF + 1, Math.round(srcF)));
  if ((side === "in" ? c.inF : c.outF) === f) return { p, problem: null };
  const problem = safety ? safety(c.mediaKey, f2ms(f, m.fps)) : null;
  const patch: Partial<Clip> = side === "in" ? { inF: f } : { outF: f };
  const q = mapClips(p, new Set([id]), (x) => ({ ...x, ...patch, touched: true, unsafe: problem ? { side, reason: problem } : x.unsafe?.side === side ? null : x.unsafe }));
  return { p: log(q, `Trimmed a clip ${side === "in" ? "start" : "end"}`), problem };
}

/** Puts clips (from a bin) at the end of the sequence as new clips. */
export function appendClips(p: Project, cs: Clip[]): Project {
  if (!cs.length) return p;
  const add: Item[] = cs.map((c) => ({ kind: "clip", clip: { ...c, id: uid("c"), touched: true } }));
  return log(withItems(p, [...p.seq.items, ...add]), `Sent ${cs.length} clip${cs.length === 1 ? "" : "s"} to the timeline`);
}

/** Files clips into a bin (references, not copies). The Selects bin takes them by giving them the ★ Select tag. */
export function addToBin(p: Project, binId: string, ids: string[]): Project {
  const bin = p.bins.find((b) => b.id === binId);
  if (!bin || !ids.length) return p;
  if (bin.kind === "selects") {
    const want = new Set(ids);
    const q = mapClips(p, want, (c) => (c.tags.includes(1) ? c : { ...c, tags: [...c.tags, 1] }));
    return q === p ? p : log(q, `Added ${ids.length} clip${ids.length === 1 ? "" : "s"} to Selects`);
  }
  if (bin.kind !== "custom") return p;
  const add = ids.filter((id) => !bin.items.includes(id));
  if (!add.length) return p;
  return log({ ...p, bins: p.bins.map((b) => (b.id === binId ? { ...b, items: [...b.items, ...add] } : b)) }, `Added ${add.length} clip${add.length === 1 ? "" : "s"} to ${bin.name}`);
}

/** Moves one of Hayden's bins to a new place in the tab order (built-in bins stay first). */
export function moveBin(p: Project, id: string, beforeId: string | null): Project {
  const b = p.bins.find((x) => x.id === id);
  if (!b || b.kind !== "custom" || id === beforeId) return p;
  const rest = p.bins.filter((x) => x.id !== id);
  let at = beforeId ? rest.findIndex((x) => x.id === beforeId) : rest.length;
  if (at < 0) at = rest.length;
  const firstCustom = rest.findIndex((x) => x.kind === "custom");
  if (firstCustom >= 0) at = Math.max(at, firstCustom);
  else at = rest.length;
  const bins = [...rest.slice(0, at), b, ...rest.slice(at)];
  if (bins.every((x, i) => x.id === p.bins[i]!.id)) return p;
  return log({ ...p, bins }, `Moved bin ${b.name}`);
}

/** Drops clips onto the timeline at the edit point nearest `frame` (insert: later clips ripple right). One step. */
export function insertClipsAt(p: Project, cs: Clip[], frame: number): Project {
  if (!cs.length) return p;
  const L = layout(p);
  const points = [0, ...L.map((x) => x.end)];
  const at = points.reduce((b, f) => (Math.abs(f - frame) < Math.abs(b - frame) ? f : b), 0);
  let q = p;
  let f = at;
  for (const c of cs) {
    const clip: Clip = { ...c, id: uid("c"), touched: true, auto: false };
    q = insertAt(q, clip, f, "insert");
    f += clipLen(clip, mediaOf(q, clip.mediaKey), q.seq.fps);
  }
  return log(q, `Dropped ${cs.length} clip${cs.length === 1 ? "" : "s"} onto the timeline`);
}

export const HOOK_TAG = 6;
export const ENDING_TAG = 7;

/**
 * "Group by tag" in story order: Hook first, then the other tags in their list order, then untagged clips, Ending
 * last. Each clip sits in one group only (Hook beats Ending beats its first other tag), keeping its order within.
 */
export function storyGroups<C extends Pick<Clip, "tags">>(tags: TagDef[], cs: C[]): { tag: TagDef | null; items: C[] }[] {
  const ids = tags.map((t) => t.id);
  const home = (c: C): number | null => (c.tags.includes(HOOK_TAG) && ids.includes(HOOK_TAG) ? HOOK_TAG : c.tags.includes(ENDING_TAG) && ids.includes(ENDING_TAG) ? ENDING_TAG : (ids.find((id) => c.tags.includes(id)) ?? null));
  const order: (number | null)[] = [...(ids.includes(HOOK_TAG) ? [HOOK_TAG] : []), ...ids.filter((id) => id !== HOOK_TAG && id !== ENDING_TAG), null, ...(ids.includes(ENDING_TAG) ? [ENDING_TAG] : [])];
  return order.map((id) => ({ tag: id === null ? null : tags.find((t) => t.id === id)!, items: cs.filter((c) => home(c) === id) })).filter((g) => g.items.length);
}
