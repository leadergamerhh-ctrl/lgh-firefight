/**
 * Callout's pure core: the words of the current timeline, the document the panel shows (paragraphs per speaker,
 * pause and fight chips, ✂ restore pills), word deletes as ripple cuts snapped outside the words, the Clean up plan
 * (pauses and fillers, fights and game activity protected) and its one-step apply. Project → Project, no I/O.
 */
import { FRAME_MS } from "../core/types";
import { clipLen, f2ms, fpsValue, layout, uid, type Clip, type CutEntry, type Item, type Project } from "../edit/model";
import { isFight, normaliseGaps, removeRange, restore } from "../edit/ops";
import { SPEAKER, bare, type VoiceTrack, type Word } from "./types";

/** Cuts land this far outside a word, then on a frame boundary that is still outside it. */
export const EDGE_MS = 40;

export interface SeqWord {
  w: Word;
  clipId: string;
  mediaKey: string;
  /** Index of the clip's item in the sequence. */
  item: number;
  seqStartMs: number;
  seqEndMs: number;
  /** Timeline ms per source ms in this clip (1 when the frame rates match). */
  k: number;
  /** How far a cut around this word may reach: the clip's edges, unless the neighbour continues the same audio. */
  loMs: number;
  hiMs: number;
}

/** Words sorted by start, per media key: the shape every function here reads. */
export type WordIndex = Map<string, Word[]>;

export function indexWords(words: Iterable<Word>): WordIndex {
  const m: WordIndex = new Map();
  for (const w of words) {
    const a = m.get(w.mediaId);
    if (a) a.push(w);
    else m.set(w.mediaId, [w]);
  }
  for (const a of m.values()) a.sort((x, y) => x.srcStartMs - y.srcStartMs || x.trackIndex - y.trackIndex);
  return m;
}

const firstAtOrAfter = (a: Word[], ms: number) => {
  let lo = 0, hi = a.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (a[mid]!.srcStartMs < ms) lo = mid + 1;
    else hi = mid;
  }
  return lo;
};

/** A word belongs to a clip when its middle is inside the clip's source range. */
const inside = (w: Word, inMs: number, outMs: number) => {
  const mid = (w.srcStartMs + w.srcEndMs) / 2;
  return mid >= inMs && mid < outMs;
};

/** Every word whose sound overlaps [inMs, outMs) of a recording (also ones that belong to a neighbouring clip). */
function overlapping(idx: WordIndex, key: string, inMs: number, outMs: number): Word[] {
  const ws = idx.get(key);
  if (!ws) return [];
  const out: Word[] = [];
  for (let i = firstAtOrAfter(ws, inMs - 5000); i < ws.length && ws[i]!.srcStartMs < outMs; i++) if (ws[i]!.srcEndMs > inMs) out.push(ws[i]!);
  return out;
}

/** The words of the timeline, in timeline order, with their timeline times. */
export function sequenceWords(p: Pick<Project, "seq" | "media">, idx: WordIndex): SeqWord[] {
  const media = new Map(p.media.map((m) => [m.key, m]));
  const out: SeqWord[] = [];
  const seqMs = (f: number) => f2ms(f, p.seq.fps);
  const L = layout(p);
  // Does the neighbouring item continue the same recording (so a word may run across the edit)?
  const cont = (i: number, side: -1 | 1) => {
    const a = L[i]!.item, b = L[i + side]?.item;
    if (a.kind !== "clip" || b?.kind !== "clip" || a.clip.mediaKey !== b.clip.mediaKey) return false;
    return side === 1 ? b.clip.inF === a.clip.outF : b.clip.outF === a.clip.inF;
  };
  L.forEach((x, li) => {
    if (x.item.kind !== "clip") return;
    const c = x.item.clip;
    const m = media.get(c.mediaKey);
    const ws = idx.get(c.mediaKey);
    if (!m || !ws?.length) return;
    const inMs = f2ms(c.inF, m.fps), outMs = f2ms(c.outF, m.fps);
    const s0 = seqMs(x.start), s1 = seqMs(x.end);
    const k = (s1 - s0) / Math.max(1e-9, outMs - inMs);
    const lo = cont(li, -1) ? -Infinity : s0, hi = cont(li, 1) ? Infinity : s1;
    // Words are sorted by start; a word whose middle is inside starts at most its length before inMs.
    for (let i = firstAtOrAfter(ws, inMs - 5000); i < ws.length && ws[i]!.srcStartMs < outMs; i++) {
      const w = ws[i]!;
      if (!inside(w, inMs, outMs)) continue;
      out.push({ w, clipId: c.id, mediaKey: c.mediaKey, item: x.index, seqStartMs: Math.max(lo, s0 + (w.srcStartMs - inMs) * k), seqEndMs: Math.min(hi, s0 + (w.srcEndMs - inMs) * k), k, loMs: lo, hiMs: hi });
    }
  });
  return out;
}

// ─── The document the panel shows ──────────────────────────────────────────────────────────────────────────────

export type Token =
  | { kind: "word"; sw: SeqWord; i: number }
  | { kind: "pause"; ms: number; atMs: number }
  | { kind: "fight"; clipId: string; ms: number; atMs: number }
  | { kind: "cut"; ids: string[]; ms: number; frame: number };

export interface Paragraph {
  key: string;
  speaker: string;
  track: VoiceTrack | null;
  mediaKey: string | null;
  clipId: string | null;
  atMs: number;
  tokens: Token[];
}

export const PAUSE_CHIP_MS = 1000;
/** A new paragraph starts when the speaker changes, after a fight, or after this much silence. */
export const PARA_BREAK_MS = 3000;

/** Cut-pile entries Callout made (word deletes, Clean up), shown as ✂ pills where they were cut out. */
export const calloutCut = (e: CutEntry) => !!e.why;

export function buildDoc(p: Project, sw: SeqWord[]): Paragraph[] {
  const L = layout(p);
  const fps = p.seq.fps;
  const media = new Map(p.media.map((m) => [m.key, m]));
  // ✂ pills: a removed piece sits where its source neighbour still is on the timeline.
  const pillsAt = new Map<number, CutEntry[]>();
  const ends = new Map<string, number>();
  const starts = new Map<string, number>();
  for (const x of L) {
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    ends.set(`${c.mediaKey}@${c.outF}`, x.end);
    starts.set(`${c.mediaKey}@${c.inF}`, x.start);
  }
  for (const e of p.cutPile) {
    if (!calloutCut(e)) continue;
    const f = ends.get(`${e.clip.mediaKey}@${e.clip.inF}`) ?? starts.get(`${e.clip.mediaKey}@${e.clip.outF}`);
    if (f === undefined) continue;
    const a = pillsAt.get(f);
    if (a) a.push(e);
    else pillsAt.set(f, [e]);
  }
  const pill = (f: number): Token | null => {
    const es = pillsAt.get(f);
    if (!es?.length) return null;
    pillsAt.delete(f);
    const ms = es.reduce((s, e) => {
      const m = media.get(e.clip.mediaKey);
      return s + (m ? f2ms(e.clip.outF - e.clip.inF, m.fps) : 0);
    }, 0);
    return { kind: "cut", ids: es.map((e) => e.clip.id), ms, frame: f };
  };

  const paras: Paragraph[] = [];
  const st: { cur: Paragraph | null; lastEnd: number } = { cur: null, lastEnd: -Infinity };
  const open = (speaker: string, track: VoiceTrack | null, mediaKey: string | null, clipId: string | null, atMs: number): Paragraph => {
    const para: Paragraph = { key: `${paras.length}:${clipId ?? ""}:${atMs.toFixed(0)}`, speaker, track, mediaKey, clipId, atMs, tokens: [] };
    paras.push(para);
    st.cur = para;
    return para;
  };
  const put = (t: Token | null, atMs: number) => {
    if (t) (st.cur ?? open("", null, null, null, atMs)).tokens.push(t);
  };
  let wi = 0;
  for (const x of L) {
    put(pill(x.start), f2ms(x.start, fps));
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    if (isFight(c)) {
      // The fight shows as a locked chip; anything said during it follows, in its own paragraph.
      const at = f2ms(x.start, fps);
      open("", null, c.mediaKey, c.id, at).tokens.push({ kind: "fight", clipId: c.id, ms: f2ms(x.end - x.start, fps), atMs: at });
      st.cur = null;
      st.lastEnd = at;
    }
    while (wi < sw.length && sw[wi]!.item === x.index) {
      const s = sw[wi]!;
      const gap = s.seqStartMs - st.lastEnd;
      const cur = st.cur;
      if (!cur || cur.track !== s.w.track || gap >= PARA_BREAK_MS) {
        if (cur && cur.track && gap >= PAUSE_CHIP_MS) cur.tokens.push({ kind: "pause", ms: gap, atMs: st.lastEnd });
        open(SPEAKER[s.w.track], s.w.track, s.mediaKey, s.clipId, s.seqStartMs);
      } else if (gap >= PAUSE_CHIP_MS) {
        cur.tokens.push({ kind: "pause", ms: gap, atMs: st.lastEnd });
      }
      st.cur!.tokens.push({ kind: "word", sw: s, i: wi });
      st.lastEnd = Math.max(st.lastEnd, s.seqEndMs);
      wi++;
    }
    if (isFight(c)) {
      st.cur = null;
      st.lastEnd = f2ms(x.end, fps);
    }
    put(pill(x.end), f2ms(x.end, fps));
  }
  return paras;
}

// ─── Word deletes ──────────────────────────────────────────────────────────────────────────────────────────────

/** Sequence frames [inF, outF) to remove for the words sw[a..b], snapped outside the words and onto frames. */
export function rangeForWords(p: Pick<Project, "seq">, sw: SeqWord[], a: number, b: number, idx?: WordIndex): { inF: number; outF: number } | null {
  if (a < 0 || b >= sw.length || b < a) return null;
  const first = sw[a]!, lastW = sw[b]!;
  let prevEnd = -Infinity;
  for (let i = 0; i < a; i++) prevEnd = Math.max(prevEnd, sw[i]!.seqEndMs);
  let nextStart = Infinity;
  for (let i = b + 1; i < sw.length; i++) nextStart = Math.min(nextStart, sw[i]!.seqStartMs);
  let lastEnd = 0;
  for (let i = a; i <= b; i++) lastEnd = Math.max(lastEnd, sw[i]!.seqEndMs);
  // Words of the same recording right next to the cut, even ones that belong to a neighbouring clip.
  if (idx) {
    const sel = new Set(sw.slice(a, b + 1).map((s) => s.w.id));
    for (const v of overlapping(idx, first.mediaKey, first.w.srcStartMs - 2000, first.w.srcStartMs)) {
      if (!sel.has(v.id) && v.srcStartMs < first.w.srcStartMs) prevEnd = Math.max(prevEnd, first.seqStartMs + (v.srcEndMs - first.w.srcStartMs) * first.k);
    }
    for (const v of overlapping(idx, lastW.mediaKey, lastW.w.srcEndMs, lastW.w.srcEndMs + 2000)) {
      if (!sel.has(v.id) && v.srcStartMs > lastW.w.srcStartMs) nextStart = Math.min(nextStart, lastW.seqStartMs + (v.srcStartMs - lastW.w.srcStartMs) * lastW.k);
    }
  }
  const r = fpsValue(p.seq.fps) / 1000;
  const s = Math.max(first.loMs, Math.min(first.seqStartMs, Math.max(first.seqStartMs - EDGE_MS, prevEnd)));
  const e = Math.min(lastW.hiMs, Math.max(lastEnd, Math.min(lastEnd + EDGE_MS, nextStart)));
  let inF = Math.ceil(s * r - 1e-6);
  if (inF / r > first.seqStartMs + 1e-6) inF = Math.max(Math.ceil(first.loMs * r - 1e-6), Math.floor(s * r + 1e-6));
  let outF = Math.floor(e * r + 1e-6);
  if (outF / r < lastEnd - 1e-6) outF = Math.min(Math.floor(lastW.hiMs * r + 1e-6), Math.ceil(e * r - 1e-6));
  return outF > inF ? { inF, outF } : null;
}

/** Tags the Cut-pile entries an op just added (Callout's ✂ pills, the AUTO tag for Clean up). */
function tagNew(before: Project, after: Project, why: NonNullable<CutEntry["why"]>): Project {
  if (after === before) return after;
  const n = before.cutPile.length;
  return { ...after, cutPile: after.cutPile.map((e, i) => (i >= n ? { ...e, why } : e)) };
}

/**
 * Delete / Backspace on words: ripple-deletes their span (all or nothing). A span that holds a fight needs
 * `confirmFight`, exactly like any other delete in Firefight.
 */
export function deleteWords(p: Project, sw: SeqWord[], a: number, b: number, confirmFight: boolean, idx: WordIndex): { p: Project; blocked: string[]; removed: number } {
  const r = rangeForWords(p, sw, a, b, idx);
  if (!r) return { p, blocked: [], removed: 0 };
  const res = removeRange(p, r.inF, r.outF, { ripple: true, confirmFight });
  return { ...res, p: tagNew(p, res.p, "words") };
}

/** ✂ pill (click or Alt+R): puts the pieces back where they were cut out, in source order, as one step. */
export function restorePill(p: Project, ids: string[], frame: number): Project {
  const pile = new Map(p.cutPile.map((e) => [e.clip.id, e]));
  const es = ids.map((id) => pile.get(id)).filter((e): e is CutEntry => !!e).sort((x, y) => y.clip.inF - x.clip.inF);
  let q = p;
  for (const e of es) q = restore(q, e.clip.id, frame);
  return q;
}

// ─── Clean up ──────────────────────────────────────────────────────────────────────────────────────────────────

export type SoftFiller = "like" | "youKnow" | "iMean" | "so" | "basically";
export interface CleanupOpts {
  pauses: boolean;
  pauseMs: number;
  pauseMode: "shorten" | "remove";
  /** Shorten to: total silence kept. */
  keepMs: number;
  hard: boolean;
  soft: Record<SoftFiller, boolean>;
  maybe: boolean;
  /** Hayden's own words to cut (Settings → Clean up presets: single words, e.g. a catchphrase). Missing = none. */
  extra?: string[];
  scope: { kind: "all" } | { kind: "clips"; ids: string[] } | { kind: "media"; key: string };
}

export const DEFAULT_CLEANUP: CleanupOpts = {
  pauses: true,
  pauseMs: 1000,
  pauseMode: "shorten",
  keepMs: 300,
  hard: true,
  soft: { like: false, youKnow: false, iMean: false, so: false, basically: false },
  maybe: false,
  scope: { kind: "all" },
};

export interface Removal {
  id: string;
  kind: "pause" | "filler";
  clipId: string;
  mediaKey: string;
  srcStartMs: number;
  srcEndMs: number;
  inF: number;
  outF: number;
  /** What it is, in plain English ("um", "pause 2.4 s"). */
  text: string;
  /**
   * The timeline pieces it cuts, one per clip it crosses. A pause usually crosses clips: the analysis already split
   * the silence into its own QUIET clip between two TALK clips. Review each still treats it as one pause.
   */
  parts: RemovalPart[];
}

export interface RemovalPart {
  clipId: string;
  mediaKey: string;
  inF: number;
  outF: number;
}

export interface CleanupPlan {
  removals: Removal[];
  savedMs: number;
  pauses: number;
  fillers: number;
  /** Left alone because they touch a fight or measured game activity. */
  protectedFight: number;
  protectedLocked: number;
  tooShort: number;
}

/** What the plan needs to know about the audio (from Firefight's analysis lanes). */
export interface CleanupGuard {
  /** Shot-like sounds or booms on the game track anywhere in [a, b) (source ms). */
  activity(mediaKey: string, aMs: number, bMs: number): boolean;
  /** Voice (any voice track's detector) anywhere in [a, b) (source ms). */
  voiced(mediaKey: string, aMs: number, bMs: number): boolean;
}

const SOFT_OF: Record<string, SoftFiller> = { like: "like", so: "so", basically: "basically", you: "youKnow", know: "youKnow", i: "iMean", mean: "iMean" };
const HARD_WORDS = new Set(["um", "umm", "uh", "uhh", "er", "erm", "ah", "ahh", "hmm", "hm", "mm", "mhm"]);

export function wantFiller(w: Word, o: CleanupOpts): boolean {
  if (o.extra?.length && o.extra.includes(bare(w.text))) return true;
  if (!w.filler) return false;
  if (w.filler === "maybe") return o.maybe;
  if (w.filler === "hard") return o.hard && HARD_WORDS.has(bare(w.text));
  const k = SOFT_OF[bare(w.text)];
  return !!k && o.soft[k];
}

/** How far a filler's cut reaches into the silence after it (so "Okay, um, we're" reads "Okay, we're"). */
const SWALLOW_AFTER_MS = 400;
/** The voice detector keeps voice "on" 300 ms after a word: ignore that bit when asking if a pause is silent. */
const HANGOVER_MS = 350;

export function cleanupPlan(p: Project, idx: WordIndex, o: CleanupOpts, g: CleanupGuard): CleanupPlan {
  const plan: CleanupPlan = { removals: [], savedMs: 0, pauses: 0, fillers: 0, protectedFight: 0, protectedLocked: 0, tooShort: 0 };
  const L = layout(p);
  const media = new Map(p.media.map((m) => [m.key, m]));
  const r = fpsValue(p.seq.fps) / 1000;
  const scopeIds = o.scope.kind === "clips" ? new Set(o.scope.ids) : null;
  const inScope = (c: Clip) => (!scopeIds || scopeIds.has(c.id)) && (o.scope.kind !== "media" || c.mediaKey === o.scope.key);
  const all: Removal[] = [];

  // ── Fillers: per clip, the word itself plus a sliver of the silence around it.
  for (const x of L) {
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    if (!inScope(c)) continue;
    const m = media.get(c.mediaKey);
    if (!m) continue;
    const inMs = f2ms(c.inF, m.fps);
    const outMs = f2ms(c.outF, m.fps);
    // Every word whose sound reaches into the clip: neighbours limit the cuts even if they belong next door.
    const ws = overlapping(idx, c.mediaKey, inMs, outMs);
    if (!ws.length) continue;
    const k = (f2ms(x.end, p.seq.fps) - f2ms(x.start, p.seq.fps)) / Math.max(1e-9, f2ms(c.outF, m.fps) - inMs);
    const toSeq = (ms: number) => f2ms(x.start, p.seq.fps) + (ms - inMs) * k;
    // `w0..w1`: the filler word itself, which the cut must fully contain.
    const cands: { a: number; b: number; text: string; w0: number; w1: number }[] = [];
    let prevEnd = -Infinity;
    for (let i = 0; i < ws.length; i++) {
      const w = ws[i]!;
      if (i > 0) prevEnd = Math.max(prevEnd, ws[i - 1]!.srcEndMs);
      const next = ws[i + 1];
      if (inside(w, inMs, outMs) && wantFiller(w, o)) {
        const a = Math.min(w.srcStartMs, Math.max(w.srcStartMs - EDGE_MS, prevEnd));
        let b = w.srcEndMs + EDGE_MS;
        if (next) b = next.srcStartMs - w.srcEndMs < SWALLOW_AFTER_MS ? Math.max(w.srcEndMs, next.srcStartMs - EDGE_MS) : Math.min(b, next.srcStartMs);
        cands.push({ a, b: Math.max(b, w.srcEndMs), text: w.filler === "maybe" ? "[uh?]" : w.text.replace(/[,.!?…]+$/, ""), w0: w.srcStartMs, w1: w.srcEndMs });
      }
    }
    if (!cands.length) continue;
    if (isFight(c)) {
      plan.protectedFight += cands.length;
      continue;
    }
    if (c.locked) {
      plan.protectedLocked += cands.length;
      continue;
    }
    for (const cd of cands) {
      if (g.activity(c.mediaKey, cd.a, cd.b)) {
        plan.protectedFight++;
        continue;
      }
      // Onto frames: inward (into the silence, away from the neighbours), but always past the filler being cut.
      let inF = Math.ceil(toSeq(cd.a) * r - 1e-6);
      if (inF / r > toSeq(cd.w0) + 1e-6) inF = Math.floor(toSeq(cd.a) * r + 1e-6);
      let outF = Math.floor(toSeq(cd.b) * r + 1e-6);
      if (outF / r < toSeq(cd.w1) - 1e-6) outF = Math.ceil(toSeq(cd.b) * r - 1e-6);
      inF = Math.max(x.start, inF);
      outF = Math.min(x.end, outF);
      all.push({ id: uid("r"), kind: "filler", clipId: c.id, mediaKey: c.mediaKey, srcStartMs: cd.a, srcEndMs: cd.b, inF, outF, text: cd.text, parts: [{ clipId: c.id, mediaKey: c.mediaKey, inF, outF }] });
    }
  }

  // ── Pauses: silence between two words as the timeline plays them, across however many clips it spans.
  if (o.pauses) {
    const sw = sequenceWords(p, idx);
    const keep = o.pauseMode === "shorten" ? o.keepMs / 2 : EDGE_MS;
    const startMs = L.map((x) => f2ms(x.start, p.seq.fps)), endMs = L.map((x) => f2ms(x.end, p.seq.fps));
    let endSeq = -Infinity;
    for (let i = 0; i + 1 < sw.length; i++) {
      endSeq = Math.max(endSeq, sw[i]!.seqEndMs);
      const nextSeq = sw[i + 1]!.seqStartMs;
      const gap = nextSeq - endSeq;
      if (gap < o.pauseMs || gap <= 2 * keep) continue;
      const A = endSeq + keep, B = nextSeq - keep;
      const parts: RemovalPart[] = [];
      let why: "across" | "fight" | "locked" | "voice" | null = null;
      let srcA = NaN, srcB = NaN;
      // The layout is in time order: jump to the first item that ends after A (no scan of a long timeline).
      let lo = 0, hi = L.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (endMs[mid]! <= A) lo = mid + 1;
        else hi = mid;
      }
      for (let li = lo; li < L.length && startMs[li]! < B; li++) {
        const x = L[li]!;
        const s0 = startMs[li]!, s1 = endMs[li]!;
        if (x.item.kind !== "clip") continue;
        const c = x.item.clip;
        const m = media.get(c.mediaKey);
        if (!m) continue;
        const inMs = f2ms(c.inF, m.fps);
        const k = (s1 - s0) / Math.max(1e-9, f2ms(c.outF, m.fps) - inMs);
        const toSrc = (ms: number) => inMs + (ms - s0) / k;
        const toSeq = (ms: number) => s0 + (ms - inMs) * k;
        let pa = toSrc(Math.max(A, s0)), pb = toSrc(Math.min(B, s1));
        // A fight between two words isn't a pause (the panel shows the fight there, not a pause chip).
        if (isFight(c)) {
          why = "across";
          break;
        }
        if (g.activity(c.mediaKey, pa, pb)) why = "fight";
        else if (c.locked) why ??= "locked";
        // Voice in the silence (someone the speech engine didn't write down): leave it. Skip the detector's hangover.
        const va = toSrc(Math.max(s0, endSeq + HANGOVER_MS)), vb = toSrc(Math.min(s1, nextSeq - 50));
        if (vb > va && g.voiced(c.mediaKey, va, vb)) why ??= "voice";
        if (why === "fight" || !inScope(c)) continue;
        // A word cut off at the clip's edge (its middle is off the timeline) is still heard: never cut into it.
        for (const w of overlapping(idx, c.mediaKey, pa, pb)) {
          if (w.srcStartMs <= pa) pa = Math.max(pa, w.srcEndMs + EDGE_MS);
          else pb = Math.min(pb, w.srcStartMs - EDGE_MS);
        }
        const inF = Math.max(x.start, Math.ceil(toSeq(pa) * r - 1e-6));
        const outF = Math.min(x.end, Math.floor(toSeq(pb) * r + 1e-6));
        if (outF <= inF) continue;
        if (Number.isNaN(srcA)) srcA = pa;
        srcB = pb;
        parts.push({ clipId: c.id, mediaKey: c.mediaKey, inF, outF });
      }
      if (why === "fight") plan.protectedFight++;
      else if (why === "locked") plan.protectedLocked++;
      if (why || !parts.length) continue;
      const first = parts[0]!, last = parts[parts.length - 1]!;
      all.push({ id: uid("r"), kind: "pause", clipId: first.clipId, mediaKey: first.mediaKey, srcStartMs: srcA, srcEndMs: srcB, inF: first.inF, outF: last.outF, text: `pause ${(gap / 1000).toFixed(1)} s`, parts });
    }
  }

  // ── Merge removals under 100 ms apart (so "um, [pause]" goes as one cut, with no sliver left between).
  all.sort((a, b) => a.inF - b.inF);
  const merged: Removal[] = [];
  for (const x of all) {
    const last = merged[merged.length - 1];
    if (last && x.inF - last.outF < Math.ceil(100 * r)) {
      const byClip = new Map<string, RemovalPart>();
      for (const pt of [...last.parts, ...x.parts]) {
        const had = byClip.get(pt.clipId);
        byClip.set(pt.clipId, had ? { ...had, inF: Math.min(had.inF, pt.inF), outF: Math.max(had.outF, pt.outF) } : pt);
      }
      last.parts = [...byClip.values()].sort((a, b) => a.inF - b.inF);
      last.outF = Math.max(last.outF, x.outF);
      last.srcEndMs = x.srcEndMs;
      last.text = `${last.text} + ${x.text}`;
      if (x.kind === "filler") last.kind = "filler";
      continue;
    }
    merged.push({ ...x });
  }
  for (const x of merged) {
    const frames = x.parts.reduce((t, pt) => t + pt.outF - pt.inF, 0);
    if (frames < 2) {
      plan.tooShort++;
      continue;
    }
    plan.removals.push(x);
    plan.savedMs += f2ms(frames, p.seq.fps);
    if (x.kind === "pause") plan.pauses++;
    else plan.fillers += x.text.split(" + ").filter((t) => !t.startsWith("pause")).length;
  }
  return plan;
}

/**
 * Applies chosen removals as ONE edit: each is split out and ripple-deleted into the Cut pile, tagged AUTO.
 * Re-checks on the way: never a fight clip, never a locked clip.
 */
export function applyCleanup(p: Project, rs: Removal[]): { p: Project; applied: number; savedMs: number } {
  // One pass over the timeline (a long session can have thousands of pieces): each host clip is split around its
  // pieces exactly as the razor would split it, piece by piece, and the pieces go to the Cut pile.
  const L = layout(p);
  const media = new Map(p.media.map((m) => [m.key, m]));
  const byItem = new Map<number, { r: Removal; pt: RemovalPart }[]>();
  for (const r of rs)
    for (const pt of r.parts) {
      // The host: the clip that holds the whole piece (binary search on start).
      let lo = 0, hi = L.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (L[mid]!.end <= pt.inF) lo = mid + 1;
        else hi = mid;
      }
      const x = L[lo];
      if (!x || x.item.kind !== "clip" || x.start > pt.inF || x.end < pt.outF || pt.outF <= pt.inF) continue;
      const list = byItem.get(lo);
      if (list) list.push({ r, pt });
      else byItem.set(lo, [{ r, pt }]);
    }
  const done = new Set<string>();
  let savedF = 0;
  const pile: CutEntry[] = [];
  const items: Item[] = [];
  L.forEach((x, li) => {
    const list = byItem.get(li);
    if (!list || x.item.kind !== "clip") {
      items.push(x.item);
      return;
    }
    const c = x.item.clip;
    const m = media.get(c.mediaKey);
    if (isFight(c) || c.locked) {
      items.push(x.item);
      return;
    }
    const len = x.end - x.start, srcLen = c.outF - c.inF;
    const cut = (f: number) => c.inF + Math.round(((f - x.start) / len) * srcLen);
    // Source frames of the kept and removed stretches, left to right.
    const segs: { a: number; b: number; gone?: { r: Removal; pt: RemovalPart } }[] = [];
    let at = c.inF;
    for (const e of list.filter((e) => e.pt.mediaKey === c.mediaKey).sort((u, v) => u.pt.inF - v.pt.inF)) {
      const a = Math.max(at, cut(e.pt.inF)), b = cut(e.pt.outF);
      if (b <= a) continue;
      if (a > at) segs.push({ a: at, b: a });
      segs.push({ a, b, gone: e });
      at = b;
    }
    if (!segs.length) {
      items.push(x.item);
      return;
    }
    if (at < c.outF) segs.push({ a: at, b: c.outF });
    const split = segs.length > 1;
    let pos = x.start;
    segs.forEach((g, k) => {
      const piece: Clip = split ? { ...c, id: k === 0 ? c.id : uid("c"), inF: g.a, outF: g.b, touched: true, unsafe: null } : c;
      const pLen = clipLen(piece, m, p.seq.fps);
      if (g.gone) {
        pile.push({ clip: { ...piece, auto: true }, at: pos, auto: true, when: Date.now(), why: g.gone.r.kind === "pause" ? "pause" : "filler" });
        done.add(g.gone.r.id);
        savedF += g.gone.pt.outF - g.gone.pt.inF;
      } else items.push({ kind: "clip", clip: piece });
      // Where it sat when cut (later pieces go first), as the razor-and-delete path recorded it.
      pos += pLen;
    });
  });
  const applied = done.size;
  const q: Project = { ...p, seq: { ...p.seq, items: normaliseGaps(items) } };
  if (!applied) return { p, applied: 0, savedMs: 0 };
  const savedMs = f2ms(savedF, p.seq.fps);
  const what = `Clean up (AUTO): removed ${applied} piece${applied === 1 ? "" : "s"} of silence and filler, saved ${(savedMs / 1000).toFixed(1)} s`;
  // Restore order for the ✂ pills is by source; the pile keeps the order of the timeline.
  return { p: { ...q, cutPile: [...q.cutPile, ...pile], log: [...q.log.slice(-999), { at: Date.now(), what }] }, applied, savedMs };
}

// ─── Search, excerpts ──────────────────────────────────────────────────────────────────────────────────────────

export interface Hit {
  a: number;
  b: number;
  clipIds: string[];
}

/** Phrase search over the timeline's words (case and punctuation ignored; fixes count). */
export function findHits(sw: SeqWord[], q: string, edits: Record<string, string>): Hit[] {
  const want = q.split(/\s+/).map(bare).filter(Boolean);
  if (!want.length) return [];
  const words = sw.map((s) => bare(edits[s.w.id] ?? s.w.text));
  const out: Hit[] = [];
  for (let i = 0; i + want.length <= words.length; i++) {
    let ok = true;
    for (let j = 0; j < want.length && ok; j++) ok = j === want.length - 1 ? words[i + j]!.startsWith(want[j]!) : words[i + j] === want[j];
    if (ok) out.push({ a: i, b: i + want.length - 1, clipIds: [...new Set(sw.slice(i, i + want.length).map((s) => s.clipId))] });
  }
  return out;
}

/** The words a clip holds (for the Inspector excerpt, swipe captions and bin search). */
export function wordsOfClip(c: Pick<Clip, "mediaKey" | "inF" | "outF">, fps: [number, number], idx: WordIndex): Word[] {
  const ws = idx.get(c.mediaKey);
  if (!ws) return [];
  const inMs = f2ms(c.inF, fps), outMs = f2ms(c.outF, fps);
  const out: Word[] = [];
  for (let i = firstAtOrAfter(ws, inMs - 5000); i < ws.length && ws[i]!.srcStartMs < outMs; i++) if (inside(ws[i]!, inMs, outMs)) out.push(ws[i]!);
  return out;
}

/** "First ~12 words" style caption: real words only (no [uh?]), Hayden's fixes applied. */
export function caption(ws: Word[], edits: Record<string, string>, n = 12): string {
  const real = ws.filter((w) => w.filler !== "maybe");
  const t = real.slice(0, n).map((w) => edits[w.id] ?? w.text).join(" ");
  return real.length > n ? `${t}…` : t;
}

/** Talk evidence for the classifier: voice frames (50 ms) covered by words, per media key and voice track index. */
export function wordFrames(ws: Word[], frames: number): Uint8Array {
  const v = new Uint8Array(frames);
  for (const w of ws) {
    if (w.filler === "maybe") continue;
    const a = Math.max(0, Math.floor(w.srcStartMs / FRAME_MS));
    const b = Math.min(frames, Math.ceil(w.srcEndMs / FRAME_MS));
    v.fill(1, a, b);
  }
  return v;
}
