/**
 * Callout's state: transcripts per recording, the panel (tab, selection, search, word fixes), the Clean up sheet,
 * and the glue to the rest of Firefight: transcribe after analysis, words as TALK evidence, one-undo-step edits.
 * Everything heavy is pure (src/callout/core.ts); this file only wires it to the store.
 */
import { create } from "zustand";
import { backend, type CalloutSettings, type Job, type TranscribeParams } from "../backend";
import { FRAME_MS } from "../core/types";
import { allWords, type Transcript, type VoiceTrack, type Word } from "../callout/types";
import { DEFAULT_CLEANUP, wordsOfClip, applyCleanup, cleanupPlan, deleteWords, findHits, indexWords, restorePill, sequenceWords, wordFrames, type CleanupGuard, type CleanupOpts, type CleanupPlan, type Hit, type SeqWord, type WordIndex } from "../callout/core";
import { layout, uid, type Clip, type Media, type Project } from "../edit/model";
import { closeDialog, doUndo, edit, hooks, maybeAnalyse, mediaOf, openDialog, project, reportProblem, saveSettings, toast, useApp } from "./store";
import { sendTalk } from "./analysis";
import { custom } from "../settings/store";
import { usePlay } from "./playhead";

export const DEFAULT_CALLOUT: CalloutSettings = { auto: true, model: "auto", accurateSpeed: null, pauseWhilePlaying: true, captions: true, srtSpeakers: false, cleanup: null };
/** Below this speed (× real time) Accurate is too slow on this PC, so "auto" picks Fast. */
export const FAST_BELOW = 8;

export const calloutSettings = (): CalloutSettings => ({ ...DEFAULT_CALLOUT, ...(useApp.getState().settings.callout ?? {}) });
export const useCalloutSettings = (): CalloutSettings => {
  const c = useApp((s) => s.settings.callout);
  return { ...DEFAULT_CALLOUT, ...(c ?? {}) };
};
export function setCalloutSettings(patch: Partial<CalloutSettings>) {
  const next = { ...calloutSettings(), ...patch };
  void saveSettings({ callout: next });
  if ("pauseWhilePlaying" in patch) void backend.calloutPrefs(next.pauseWhilePlaying).catch(() => {});
}

export function resolvedModel(c: CalloutSettings = calloutSettings()): "accurate" | "fast" {
  if (c.model !== "auto") return c.model;
  return c.accurateSpeed !== null && c.accurateSpeed < FAST_BELOW ? "fast" : "accurate";
}

export interface CleanupSheet {
  opts: CleanupOpts;
  plan: CleanupPlan | null;
  /** Review each: the removal being looked at, and Hayden's answers so far (id → remove?). */
  review: { i: number; answers: Record<string, boolean> } | null;
}

interface CalloutState {
  tab: "inspector" | "callout" | "sfx" | "music";
  transcripts: Record<string, Transcript>;
  /** Plain-English problem per recording ("Speech model missing, reinstall Firefight"). */
  problem: Record<string, string>;
  /** Selected words: anchor and focus indices into the timeline's words. */
  sel: { a: number; b: number } | null;
  /** A word to bring into view (Open in Callout, search). */
  focus: { id: string; at: number } | null;
  search: { open: boolean; q: string; i: number };
  fixing: string | null;
  cleanup: CleanupSheet | null;
}

export const useCallout = create<CalloutState>(() => ({ tab: "inspector", transcripts: {}, problem: {}, sel: null, focus: null, search: { open: false, q: "", i: 0 }, fixing: null, cleanup: null }));
const cget = () => useCallout.getState();
const cset = useCallout.setState;

// ─── Derived data (memoised on the objects they come from) ───────────────────────────────────────────────────

let idxMemo: { t: Record<string, Transcript>; idx: WordIndex } | null = null;
export function wordIndex(t = cget().transcripts): WordIndex {
  if (idxMemo?.t === t) return idxMemo.idx;
  const idx = indexWords(Object.values(t).flatMap((x) => allWords(x)));
  idxMemo = { t, idx };
  return idx;
}

let swMemo: { seq: Project["seq"]; media: Project["media"]; idx: WordIndex; sw: SeqWord[] } | null = null;
export function seqWords(p: Project, idx = wordIndex()): SeqWord[] {
  if (swMemo && swMemo.seq === p.seq && swMemo.media === p.media && swMemo.idx === idx) return swMemo.sw;
  const sw = sequenceWords(p, idx);
  swMemo = { seq: p.seq, media: p.media, idx, sw };
  return sw;
}

let saidMemo: { t: Record<string, Transcript> | null; e: unknown; m: WeakMap<object, string> } = { t: null, e: null, m: new WeakMap() };
/** The words said in a clip, lower case and space-joined (bin and timeline search). Cached per clip object. */
export function saidIn(c: Pick<Clip, "mediaKey" | "inF" | "outF">): string {
  const t = cget().transcripts;
  const edits = useApp.getState().h?.present.wordEdits;
  if (saidMemo.t !== t || saidMemo.e !== edits) saidMemo = { t, e: edits, m: new WeakMap() };
  const hit = saidMemo.m.get(c);
  if (hit !== undefined) return hit;
  const m = t[c.mediaKey] ? mediaOf(c.mediaKey) : undefined;
  const s = m ? wordsOfClip(c, m.fps, wordIndex(t)).filter((w) => w.filler !== "maybe").map((w) => edits?.[w.id] ?? w.text).join(" ").toLowerCase() : "";
  saidMemo.m.set(c, s);
  return s;
}

export const hasWords = () => Object.values(cget().transcripts).some((t) => t.tracks.some((x) => x.words.length));

// ─── Transcribing ───────────────────────────────────────────────────────────────────────────────────────────

/** The voice tracks Callout listens to: mic and party; the mix only when there's no separate voice track. */
export function voiceTracks(m: Pick<Media, "roles">): { index: number; role: VoiceTrack }[] {
  const sep = m.roles.flatMap((r, i) => (r === "mic" || r === "party" ? [{ index: i, role: r as VoiceTrack }] : []));
  if (sep.length) return sep;
  return m.roles.flatMap((r, i) => (r === "mix" ? [{ index: i, role: "mix" as VoiceTrack }] : []));
}

const asked = new Set<string>();

export function speechReady(): boolean {
  const s = useApp.getState().info?.speech;
  return !!s && s.engineOk && (s.accurateOk || s.fastOk);
}

/** Queues speech-to-text for a recording once its analysis is in (automatic unless switched off). */
export async function transcribe(key: string, manual = false): Promise<void> {
  const app = useApp.getState();
  const rt = app.media[key];
  const m = mediaOf(key);
  if (!rt?.view || !m || rt.view.offline) return;
  if (!manual && (!calloutSettings().auto || asked.has(key) || rt.view.done.transcript)) return;
  if (app.jobs.some((j) => j.key === key && j.kind === "transcribe" && ["queued", "running", "held", "paused"].includes(j.status.state))) return;
  asked.add(key);
  const info = app.info?.speech;
  if (!info) {
    if (manual) problem(key, "Callout's speech-to-text runs on the desktop app's own engine. The browser edition can't write down words.");
    return;
  }
  const tracks = voiceTracks(m);
  if (!tracks.length) return problem(key, "This recording has no voice track. Set a track to Mic, Party or Mix in Tracks.");
  let model = resolvedModel();
  if (model === "accurate" && !info.accurateOk && info.fastOk) model = "fast";
  if (model === "fast" && !info.fastOk && info.accurateOk) model = "accurate";
  const params: TranscribeParams = { tracks, model };
  try {
    await backend.transcribeStart(key, params, calloutSettings().pauseWhilePlaying);
    cset((s) => ({ problem: omit(s.problem, key) }));
  } catch (e) {
    problem(key, e instanceof Error ? e.message : String(e));
    if (manual) reportProblem("Couldn't transcribe this recording.", e);
  }
}

function problem(key: string, text: string) {
  cset((s) => ({ problem: { ...s.problem, [key]: text } }));
}
const omit = <T,>(o: Record<string, T>, k: string) => {
  const r = { ...o };
  delete r[k];
  return r;
};

/** Loads a finished transcript, feeds its words to the classifier as TALK evidence, and re-labels quietly. */
export async function loadTranscript(key: string) {
  const t = await backend.transcriptGet(key).catch(() => null);
  if (!t) return;
  cset((s) => ({ transcripts: { ...s.transcripts, [key]: t } }));
  const m = mediaOf(key);
  if (m) {
    sendTalk(key, wordFrames(allWords(t), Math.ceil(m.durationMs / FRAME_MS)));
    void maybeAnalyse(key);
  }
  measure(t);
}

/** The first Accurate run on this PC sets the speed; "auto" switches to Fast when it's under ×8. */
function measure(t: Transcript) {
  const c = calloutSettings();
  if (t.model !== "accurate" || t.seconds <= 0 || c.accurateSpeed !== null) return;
  const speed = Math.round((t.mediaMs / 1000 / t.seconds) * 10) / 10;
  setCalloutSettings({ accurateSpeed: speed });
  if (speed < FAST_BELOW && c.model === "auto")
    toast(`Accurate speech-to-text ran at ×${speed} real time on this PC, so Callout will use Fast for new recordings. Change it in Settings → Callout.`, "info", undefined, 9000);
}

// Chained, not replaced: other modules (Cinematic Open's shot finder) hang off the same hooks, in any import order.
const prevAnalysed = hooks.analysed;
hooks.analysed = (key) => {
  prevAnalysed(key);
  if (!cget().transcripts[key] && useApp.getState().media[key]?.view?.done.transcript) void loadTranscript(key);
  else void transcribe(key);
};
const prevAttached = hooks.attached;
hooks.attached = (key) => {
  prevAttached(key);
  if (useApp.getState().media[key]?.view?.done.transcript) void loadTranscript(key);
};
const prevDone = hooks.jobDone;
hooks.jobDone = (j: Job) => {
  prevDone(j);
  if (j.kind === "transcribe") void loadTranscript(j.key);
};

/** Roles changed (Tracks dialog): the words came from other tracks, so offer to listen again. */
export function retranscribe(key: string) {
  asked.delete(key);
  cset((s) => ({ transcripts: omit(s.transcripts, key) }));
  sendTalk(key, null);
  void transcribe(key, true);
}

// ─── Panel actions ──────────────────────────────────────────────────────────────────────────────────────────

export const openCallout = (wordId?: string) => {
  useApp.setState({ maximised: null });
  cset({ tab: "callout", ...(wordId ? { focus: { id: wordId, at: Date.now() } } : {}) });
};
export const toggleCallout = () => cset((s) => ({ tab: s.tab === "callout" ? "inspector" : "callout" }));

const edits = () => project().wordEdits ?? {};

/** Fixes a word's text (double-click). An empty text puts the original back. */
export function fixWord(id: string, text: string) {
  const t = text.trim();
  edit((p) => {
    const we = { ...(p.wordEdits ?? {}) };
    if (!t || (we[id] === undefined && original(id) === t)) {
      if (we[id] === undefined) return p;
      delete we[id];
    } else if (we[id] === t) return p;
    else we[id] = t;
    return { ...p, wordEdits: we, log: [...p.log.slice(-999), { at: Date.now(), what: `Fixed a word: "${t || original(id)}"` }] };
  }, "Fixed a word");
  cset({ fixing: null });
}
const original = (id: string) => {
  for (const t of Object.values(cget().transcripts)) for (const x of t.tracks) for (const w of x.words) if (w.id === id) return w.text;
  return "";
};

/** Deletes the selected words: a ripple cut into the Cut pile, snapped outside the words. Fights ask first. */
export function deleteSelected() {
  const s = cget().sel;
  if (!s) return;
  const p = project();
  const sw = seqWords(p);
  const a = Math.min(s.a, s.b);
  const b = Math.max(s.a, s.b);
  if (!sw[a] || !sw[b]) return;
  const go = (confirm: boolean) => {
    let n = 0;
    void import("../ui/commands").then(({ rippleEdit }) => {
      const ok = rippleEdit((q) => {
        const r = deleteWords(q, seqWords(q), a, b, confirm, wordIndex());
        n = r.removed;
        return r.p;
      }, b > a ? `Deleted ${b - a + 1} words` : "Deleted a word");
      if (ok) {
        cset({ sel: null });
        toast(`Cut ${b - a + 1} word${b === a ? "" : "s"} to the Cut pile.`, "info", [{ label: "Undo", run: doUndo }]);
      } else if (!n) toast("Those words are too short to cut on a video frame.");
    });
  };
  const trial = deleteWords(p, sw, a, b, false, wordIndex());
  if (trial.blocked.length && !p.dontAskFightRipple) return openDialog({ kind: "fightCut", ids: [], ripple: true, words: { fights: new Set(trial.blocked).size, go: () => go(true) } });
  go(trial.blocked.length > 0);
}

/** A ✂ pill: puts those words back (Alt+R on the pill nearest the playhead). */
export function restoreWords(ids: string[], frame: number) {
  void import("../ui/commands").then(({ rippleEdit }) => {
    if (rippleEdit((p) => restorePill(p, ids, frame), "Restored words")) toast("Put the words back.", "good");
  });
}

export function seekToWord(sw: SeqWord) {
  const p = project();
  const f = Math.round((sw.seqStartMs / 1000) * (p.seq.fps[0] / p.seq.fps[1]));
  usePlay.getState().set({ frame: f });
}

export function hits(q: string): Hit[] {
  const p = useApp.getState().h?.present;
  if (!p || !q.trim()) return [];
  return findHits(seqWords(p), q, p.wordEdits ?? {});
}

/** "Tag all hits": every clip holding a hit gets the tag (one undo step). */
export function tagHits(q: string, tagId: number) {
  const ids = new Set(hits(q).flatMap((h) => h.clipIds));
  if (!ids.size) return;
  edit((p) => ({ ...p, seq: { ...p.seq, items: p.seq.items.map((x) => (x.kind === "clip" && ids.has(x.clip.id) && !x.clip.tags.includes(tagId) ? { ...x, clip: { ...x.clip, tags: [...x.clip.tags, tagId], touched: true } } : x)) }, log: [...p.log.slice(-999), { at: Date.now(), what: `Tagged ${ids.size} clips where "${q}" is said` }] }), `Tagged ${ids.size} clips with "${q}"`);
  toast(`Tagged ${ids.size} clip${ids.size === 1 ? "" : "s"} where you said "${q}".`, "good", [{ label: "Undo", run: doUndo }]);
}

/** "Add hits to bin": a new bin with every clip that holds a hit (one undo step). */
export function binHits(q: string) {
  const ids = [...new Set(hits(q).flatMap((h) => h.clipIds))];
  if (!ids.length) return;
  edit((p) => ({ ...p, bins: [...p.bins, { id: uid("bin"), name: `Said "${q}"`, kind: "custom" as const, items: ids }], log: [...p.log.slice(-999), { at: Date.now(), what: `Made a bin of ${ids.length} clips where "${q}" is said` }] }), `Bin of "${q}"`);
  toast(`Made a bin "${q}" with ${ids.length} clip${ids.length === 1 ? "" : "s"}.`, "good", [{ label: "Undo", run: doUndo }]);
}

// ─── Clean up ───────────────────────────────────────────────────────────────────────────────────────────────

/** Game activity and voice from the analysis, for the Clean up plan. */
export function guard(): CleanupGuard {
  const media = useApp.getState().media;
  const range = (a: number, b: number) => [Math.max(0, Math.floor(a / FRAME_MS)), Math.ceil(b / FRAME_MS)] as const;
  return {
    activity(key, a, b) {
      const s = media[key]?.safety;
      if (!s) return true; // no analysis yet: treat as protected
      const [i, j] = range(a, b);
      for (let k = i; k < Math.min(j, s.active.length); k++) if (s.active[k]) return true;
      const h = s.hitTimes;
      let lo = 0, hi = h.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (h[mid]! < a) lo = mid + 1;
        else hi = mid;
      }
      return lo < h.length && h[lo]! < b;
    },
    voiced(key, a, b) {
      const s = media[key]?.safety;
      if (!s || b <= a) return false;
      const [i, j] = range(a, b);
      for (let k = i; k < Math.min(j, s.voice.length); k++) if (s.voice[k]) return true;
      return false;
    },
  };
}

export function openCleanup(scope?: CleanupOpts["scope"]) {
  if (!hasWords()) return toast(speechReady() ? "No words yet. Callout writes them down after each recording is analysed." : "Clean up needs Callout's words, and this edition can't write them down.", "info");
  const saved = calloutSettings().cleanup;
  // Hayden's own filler words (Settings → Callout): on unless he switched them off in the sheet last time.
  const mine = custom().fillers;
  const extra = saved?.extra && saved.extra.length === 0 ? [] : mine;
  const opts: CleanupOpts = { ...DEFAULT_CLEANUP, ...(saved ?? {}), soft: { ...DEFAULT_CLEANUP.soft, ...(saved?.soft ?? {}) }, extra, scope: scope ?? defaultScope() };
  openCallout();
  cset({ cleanup: { opts, plan: null, review: null } });
  replan();
}

function defaultScope(): CleanupOpts["scope"] {
  const sel = useApp.getState().sel;
  return sel.length ? { kind: "clips", ids: sel } : { kind: "all" };
}

export function setCleanupOpts(patch: Partial<CleanupOpts>) {
  const c = cget().cleanup;
  if (!c) return;
  const opts = { ...c.opts, ...patch };
  cset({ cleanup: { ...c, opts, review: null } });
  const { scope: _s, ...keep } = opts;
  void _s;
  setCalloutSettings({ cleanup: { ...keep, scope: { kind: "all" } } });
  replan();
}

export function replan() {
  const c = cget().cleanup;
  if (!c) return;
  const plan = cleanupPlan(project(), wordIndex(), c.opts, guard());
  cset({ cleanup: { ...c, plan } });
}

export const closeCleanup = () => cset({ cleanup: null });

/** Applies the plan (or the removals Hayden said yes to in Review each) as one undo step. */
export function applyPlan(onlyYes = false) {
  const c = cget().cleanup;
  if (!c?.plan) return;
  const rs = onlyYes && c.review ? c.plan.removals.filter((r) => c.review!.answers[r.id]) : c.plan.removals;
  if (!rs.length) {
    closeCleanup();
    return toast("Nothing to clean up.");
  }
  let saved = 0;
  void import("../ui/commands").then(({ rippleEdit }) => {
    const ok = rippleEdit((p) => {
      const r = applyCleanup(p, rs);
      saved = r.savedMs;
      return r.p;
    }, "Clean up (AUTO)");
    closeCleanup();
    if (ok) toast(`Cleaned up: saved ${clock(saved)}.`, "good", [{ label: "Undo", run: doUndo }], 8000);
  });
}

export const clock = (ms: number) => {
  const s = Math.round(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
};

/** Review each: start, answer (Enter remove / Backspace keep), next (Tab), stop (Esc). */
export function reviewStart() {
  const c = cget().cleanup;
  if (!c?.plan?.removals.length) return;
  cset({ cleanup: { ...c, review: { i: 0, answers: {} } } });
  showRemoval(0);
}
export function reviewAnswer(remove: boolean | null) {
  const c = cget().cleanup;
  if (!c?.plan || !c.review) return;
  const r = c.plan.removals[c.review.i];
  const answers = r && remove !== null ? { ...c.review.answers, [r.id]: remove } : c.review.answers;
  const i = Math.min(c.plan.removals.length, c.review.i + 1);
  cset({ cleanup: { ...c, review: { i, answers } } });
  if (i < c.plan.removals.length) showRemoval(i);
}
export function reviewBack() {
  const c = cget().cleanup;
  if (!c?.plan || !c.review) return;
  const i = Math.max(0, c.review.i - 1);
  cset({ cleanup: { ...c, review: { ...c.review, i } } });
  showRemoval(i);
}
export function reviewStop() {
  const c = cget().cleanup;
  if (!c) return;
  cset({ cleanup: { ...c, review: null } });
}
function showRemoval(i: number) {
  const r = cget().cleanup?.plan?.removals[i];
  if (!r) return;
  // Play from a second before, so Hayden hears what goes.
  const p = project();
  const lead = Math.round(p.seq.fps[0] / p.seq.fps[1]);
  usePlay.getState().set({ frame: Math.max(0, r.inF - lead) });
}

/** Seconds of the timeline the Callout panel describes (for the header). */
export function wordsOnTimeline(p: Project): number {
  return seqWords(p).length;
}

export const clipOfFrame = (p: Project, f: number) => layout(p).find((x) => x.start <= f && x.end > f);

export { closeDialog, edits, type Word };
