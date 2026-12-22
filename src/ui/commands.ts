/**
 * Every keyboard action and button goes through `run(action)`, so a shortcut and its button always do the same
 * thing. Edits are one undo step each; fights are never removed without Hayden's confirm.
 */
import { addTrack } from "../tracks/ops";
import { importAudioDialog } from "../tracks/importAudio";
import { stepSelected } from "./timeline/laneMove";
import { exportWithPreset } from "../settings/exportPresets";
import { switchWorkspace } from "../settings/workspaces";
import { hms, layout, ms2f, f2ms, type Clip, type Placed, type Project } from "../edit/model";
import * as ops from "../edit/ops";
import { tagForSlot } from "../edit/tagKeys";
import type { Action } from "../state/keys";
import { usePlay } from "../state/playhead";
import { doRedo, doUndo, edit, fitZoom, mediaOf, moment, nearestSafe, openDialog, project, safety, save, toast, useApp, importDialog, newProjectAction, openProjectDialog } from "../state/store";
import * as engine from "./playback/engine";
import * as callout from "../state/callout";
import { buildDoc } from "../callout/core";
import { fx } from "./fx";
import { nextNeedingDecision } from "./sfxboard/SfxPanel";
import { useCallout } from "../state/callout";
import { sfx } from "./sfx";
import { usePickFor } from "../sfxboard/swipepicks/commands";
import { removeBlock, selectedBlock, useLane } from "../sfxboard/drag/laneActions";
import { nudgeBlock } from "../sfxboard/drag/dropActions";
import { openSpot } from "../sfxboard/swipepicks/spotCommands";
import { backend } from "../backend";
import { markElim } from "../musicboard/elims/store";
import { openRange } from "../musicboard/swipe/commands";
import { previewApi, setWorkspace, useCinematic } from "../cinematic/store";
import { buildIntro, lockSelected, shuffleAll, shuffleSelected } from "../cinematic/commands";

const get = () => useApp.getState();
const set = useApp.setState;

export function clipAt(frame: number): { placed: Placed; clip: Clip } | null {
  const h = get().h;
  if (!h) return null;
  const x = layout(h.present).find((p) => p.start <= frame && p.end > frame);
  return x && x.item.kind === "clip" ? { placed: x, clip: x.item.clip } : null;
}

/** The clips an action applies to: the selection, or the clip under the playhead. */
export function targets(): string[] {
  const s = get();
  if (!s.h) return [];
  const ids = new Set(ops.allClips(s.h.present).map((c) => c.id));
  const sel = s.sel.filter((id) => ids.has(id));
  if (sel.length) return sel;
  const c = clipAt(usePlay.getState().frame);
  return c ? [c.clip.id] : [];
}

const starts = (p: Project) => new Map(layout(p).filter((x) => x.item.kind === "clip").map((x) => [(x.item as { clip: Clip }).clip.id, x.start]));

/** Applies an edit that may move clips along the timeline, with the 150 ms ripple slide. */
export function rippleEdit(f: (p: Project) => Project, label: string): boolean {
  const before = starts(project());
  const ok = edit(f, label);
  if (ok) fx({ kind: "ripple", at: performance.now(), from: before });
  return ok;
}

function problemToast(problem: ops.Problem, clipId?: string) {
  if (!problem) return;
  toast(
    problem === "word" ? "⚠ That edit lands in the middle of a word." : "⚠ That edit lands in the middle of the action.",
    "warn",
    clipId ? [{ label: "Move to nearest safe point", run: () => moveToSafe(clipId) }] : undefined,
    8000,
  );
}

export function moveToSafe(clipId: string) {
  edit((p) => ops.fixUnsafe(p, clipId, nearestSafe), "Moved an edit to the nearest safe point");
}

// ------------------------------------------------------------------ removing clips (fights need a confirm)

export function removeClips(ids: string[], ripple: boolean) {
  const p = project();
  if (!ids.length) return;
  const fights = ids.filter((id) => ops.findClip(p, id)?.label === "FIGHT");
  if (fights.length && !p.dontAskFightRipple) return openDialog({ kind: "fightCut", ids, ripple });
  doRemove(ids, ripple, fights.length > 0);
}

/** Shift+Delete with in/out marked: the marked range goes (fights inside still ask first). */
export function removeRange(inF: number, outF: number) {
  const p = project();
  const plan = ops.rangePlan(p, inF, outF);
  if (!plan.ids.length) return toast("Nothing between the in and out marks.");
  if (plan.fights && !p.dontAskFightRipple) return openDialog({ kind: "fightCut", ids: [], ripple: true, range: [inF, outF] });
  doRemoveRange(inF, outF, plan.fights > 0);
}

export function doRemoveRange(inF: number, outF: number, confirmFight: boolean) {
  let n = 0;
  const ok = rippleEdit((p) => {
    const r = ops.removeRange(p, inF, outF, { ripple: true, confirmFight });
    n = r.removed;
    return r.p;
  }, "Ripple delete in/out");
  set({ sel: [], inF: null, outF: null });
  if (ok) toast(`Removed the marked range (${n} clip${n === 1 ? "" : "s"}) to the Cut pile.`, "info", [{ label: "Undo", run: doUndo }]);
}

export function doRemove(ids: string[], ripple: boolean, confirmFight: boolean) {
  let blocked: string[] = [];
  const ok = (ripple ? rippleEdit : edit)((p) => {
    const r = ops.remove(p, ids, { ripple, confirmFight });
    blocked = r.blocked;
    return r.p;
  }, ripple ? "Ripple delete" : "Lift");
  set({ sel: [] });
  if (ok) toast(`${ripple ? "Removed" : "Lifted"} ${ids.length - blocked.length} clip${ids.length - blocked.length === 1 ? "" : "s"} to the Cut pile.`, "info", [{ label: "Undo", run: doUndo }]);
}

// ------------------------------------------------------------------ navigation

function editPoints(): number[] {
  const L = layout(project());
  const s = new Set<number>([0]);
  for (const x of L) {
    s.add(x.start);
    s.add(x.end);
  }
  for (const m of project().seq.markers) s.add(m.frame);
  return [...s].sort((a, b) => a - b);
}

function jumpEdit(dir: -1 | 1) {
  const f = usePlay.getState().frame;
  const pts = editPoints();
  const t = dir > 0 ? pts.find((x) => x > f) : [...pts].reverse().find((x) => x < f);
  if (t !== undefined) {
    engine.stop();
    void engine.seek(t);
    scrollIntoView(t);
  }
}

export function scrollIntoView(frame: number) {
  const s = get();
  if (!s.h) return;
  const fps = s.h.present.seq.fps;
  const x = (f2ms(frame, fps) / 1000) * s.zoom;
  const w = (document.querySelector("[data-timeline]")?.clientWidth ?? 1000) - 140;
  if (x < s.scrollX || x > s.scrollX + w) set({ scrollX: Math.max(0, x - w * 0.3) });
}

/** Tab / Shift+Tab / Ctrl+Tab: next clip with a suggestion (or with an AUTO decision). */
function jumpSuggestion(dir: -1 | 1, auto = false) {
  const L = layout(project()).filter((x) => x.item.kind === "clip" && (auto ? x.item.clip.auto : ops.suggestion(x.item.clip) !== "none"));
  if (!L.length) return toast(auto ? "No AUTO decisions on the timeline." : "No open suggestions. Nice.", "good");
  const f = usePlay.getState().frame;
  const pick = dir > 0 ? (L.find((x) => x.start > f) ?? L[0]!) : ([...L].reverse().find((x) => x.start < f) ?? L[L.length - 1]!);
  engine.stop();
  void engine.seek(pick.start);
  set({ sel: [(pick.item as { clip: Clip }).clip.id] });
  scrollIntoView(pick.start);
}

// ------------------------------------------------------------------ tags, review

export function toggleTag(tagId: number, ids = targets()) {
  if (!ids.length) return;
  const p = project();
  const cs = ids.map((id) => ops.findClip(p, id)).filter((c): c is Clip => !!c);
  const all = cs.every((c) => c.tags.includes(tagId));
  const name = p.tags.find((t) => t.id === tagId)?.name ?? `Tag ${tagId}`;
  edit((q) => cs.reduce((acc, c) => ops.patchClips(acc, [c.id], { tags: all ? c.tags.filter((t) => t !== tagId) : [...new Set([...c.tags, tagId])] }), q), `${all ? "Removed" : "Added"} tag ${name}`);
  fx({ kind: "pulse", ids, at: performance.now() });
}

export function setStar(ids = targets(), on?: boolean) {
  if (!ids.length) return;
  const p = project();
  const v = on ?? !ids.every((id) => ops.findClip(p, id)?.starred);
  edit((q) => ops.patchClips(q, ids, { starred: v }, v ? "Starred clips" : "Un-starred clips"), v ? "Star" : "Un-star");
  if (v) fx({ kind: "pulse", ids, at: performance.now() });
}

export function keepLock(ids = targets()) {
  if (!ids.length) return;
  const p = project();
  const unlock = ids.every((id) => ops.findClip(p, id)?.locked);
  edit((q) => ops.patchClips(q, ids, { locked: !unlock, rejected: false }, unlock ? "Unlocked clips" : "Kept and locked clips"), unlock ? "Unlock" : "Keep and lock");
  if (!unlock) fx({ kind: "pulse", ids, at: performance.now() });
}

export function acceptTargets(ids = targets()) {
  if (!ids.length) return;
  const p = project();
  const cuts = ids.filter((id) => {
    const c = ops.findClip(p, id);
    return c && ops.suggestion(c) === "cut";
  });
  const f = (q: Project) => ids.reduce((acc, id) => ops.accept(acc, id), q);
  if (cuts.length) rippleEdit(f, "Accepted suggestions");
  else edit(f, "Accepted suggestions");
  const keeps = ids.filter((id) => !cuts.includes(id));
  if (keeps.length) fx({ kind: "pulse", ids: keeps, at: performance.now() });
  set({ sel: [] });
  jumpSuggestion(1);
}

export function rejectTargets(ids = targets()) {
  if (!ids.length) return;
  edit((q) => ids.reduce((acc, id) => ops.reject(acc, id), q), "Rejected suggestions");
}

export function trimToAction(ids = targets()) {
  const p = project();
  const st = p.settings;
  let reason: string | undefined;
  const ok = rippleEdit((q) => {
    let acc = q;
    for (const id of ids) {
      const c = ops.findClip(acc, id);
      const hits = c ? get().media[c.mediaKey]?.safety?.hitTimes : undefined;
      if (!c || !hits) {
        reason = "The analysis for this recording isn't loaded yet.";
        continue;
      }
      const r = ops.trimToAction(acc, id, hits, st.fightLeadMs, st.fightTailMs);
      acc = r.p;
      reason ??= r.reason;
    }
    return acc;
  }, "Trim to the action");
  if (!ok && reason) toast(reason);
}

// ------------------------------------------------------------------ source clips (insert / overwrite)

export function sourceClip(): Clip | null {
  const s = get();
  if (!s.source) return null;
  const m = mediaOf(s.source.key);
  if (!m) return null;
  const maxF = ms2f(m.durationMs, m.fps);
  const inF = s.source.inF ?? 0;
  const outF = s.source.outF ?? maxF;
  if (outF <= inF) return null;
  const seg = s.h!.present.segments[m.key]?.find((x) => ms2f(x.startMs, m.fps) <= inF && ms2f(x.endMs, m.fps) > inF);
  return { id: ops.allClips(project()).length + "x" + Date.now().toString(36), mediaKey: m.key, segId: null, label: seg?.label ?? "UNSURE", reaction: false, inF, outF, tags: [], note: "", touched: true, locked: false, auto: false, rejected: false, starred: false, later: false };
}

function placeSource(mode: "insert" | "overwrite") {
  const c = sourceClip();
  if (!c) return toast("Open a recording in the Source monitor and mark an in and out point first.");
  const f = get().inF ?? usePlay.getState().frame;
  rippleEdit((p) => ops.insertAt(p, { ...c, id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` }, f, mode), mode === "insert" ? "Insert" : "Overwrite");
}

// ------------------------------------------------------------------ zoom

export function zoomBy(k: number, anchorFrame?: number) {
  const s = get();
  if (!s.h) return;
  const fps = s.h.present.seq.fps;
  const f = anchorFrame ?? usePlay.getState().frame;
  const t = f2ms(f, fps) / 1000;
  const xOnScreen = t * s.zoom - s.scrollX;
  const zoom = Math.max(0.02, Math.min(600, s.zoom * k));
  set({ zoom, scrollX: Math.max(0, t * zoom - xOnScreen) });
}

// ------------------------------------------------------------------ the dispatcher

const REPEATABLE = new Set<Action>(["frameBack", "frameFwd", "frameBack10", "frameFwd10", "zoomIn", "zoomOut", "nudgeLeft", "nudgeRight", "prevEdit", "nextEdit", "undo", "redo"]);
export const repeatable = (a: Action) => REPEATABLE.has(a);

export function run(a: Action) {
  const s = get();
  // App-level actions work without a project.
  switch (a) {
    case "help":
      return openDialog({ kind: "help" });
    case "palette":
      return openDialog({ kind: "palette" });
    case "import":
      return void importDialog();
    case "maximise":
      return set({ maximised: s.maximised ? null : (s.hoverPanel ?? "viewer") });
    case "openProject":
      return void openProjectDialog();
    case "cinematic":
      if (!s.h) return;
      if (useCinematic.getState().ws === "cinematic") return setWorkspace("edit");
      engine.stop();
      return setWorkspace("cinematic");
    case "cineBuild":
      return buildIntro();
    case "cineShuffle":
      return shuffleAll();
    case "cineShuffleSlot":
      return shuffleSelected();
    case "cineLock":
      return lockSelected();
    case "cinePlay":
      return previewApi.toggle();
    case "newProject":
      return startNew(() => newProjectAction());
  }
  if (!s.h) return;
  const frame = usePlay.getState().frame;
  const sourceMode = s.monitor === "source" && s.source;
  switch (a) {
    case "play":
      return sourceMode ? window.dispatchEvent(new CustomEvent("ff-source", { detail: "toggle" })) : engine.togglePlay();
    case "reverse":
      return sourceMode ? window.dispatchEvent(new CustomEvent("ff-source", { detail: "reverse" })) : engine.shuttle(-1);
    case "pause":
      return sourceMode ? window.dispatchEvent(new CustomEvent("ff-source", { detail: "stop" })) : engine.shuttle(0);
    case "forward":
      return sourceMode ? window.dispatchEvent(new CustomEvent("ff-source", { detail: "forward" })) : engine.shuttle(1);
    case "frameBack":
    case "frameFwd":
    case "frameBack10":
    case "frameFwd10": {
      const n = (a.endsWith("10") ? 10 : 1) * (a.startsWith("frameBack") ? -1 : 1);
      if (sourceMode) return window.dispatchEvent(new CustomEvent("ff-source", { detail: n }));
      engine.step(n);
      return scrollIntoView(usePlay.getState().frame);
    }
    case "prevEdit":
      return jumpEdit(-1);
    case "nextEdit":
      return jumpEdit(1);
    case "markIn":
      if (sourceMode) return set({ source: { ...s.source!, inF: s.source!.frame } });
      return set({ inF: frame, outF: s.outF !== null && s.outF <= frame ? null : s.outF });
    case "markOut":
      if (sourceMode) return set({ source: { ...s.source!, outF: s.source!.frame + 1 } });
      return set({ outF: frame + 1, inF: s.inF !== null && s.inF > frame ? null : s.inF });
    case "markClip": {
      if (sourceMode) return set({ source: { ...s.source!, inF: 0, outF: null } });
      const at = clipAt(frame);
      if (!at) return toast("There's no clip under the playhead to mark.");
      return set({ inF: at.placed.start, outF: at.placed.end });
    }
    case "clearInOut":
      if (sourceMode) return set({ source: { ...s.source!, inF: null, outF: null } });
      return set({ inF: null, outF: null });
    case "addEdit": {
      let r: ReturnType<typeof ops.razor> | null = null;
      const ok = edit((p) => {
        r = ops.razor(p, frame, safety);
        return r.p;
      }, "Add edit");
      if (ok && r) {
        fx({ kind: "slice", frame, at: performance.now() });
        if (!useApp.getState().prefs.reduceMotion) sfx("shing");
        const rr = r as ReturnType<typeof ops.razor>;
        problemToast(rr.problem, rr.splitId);
      }
      return;
    }
    case "toolSelect":
      return set({ tool: "select" });
    case "toolRazor":
      return set({ tool: s.tool === "razor" ? "select" : "razor" });
    case "rippleTrimStart":
    case "rippleTrimEnd": {
      const at = clipAt(frame);
      let problem: ops.Problem = null;
      const ok = rippleEdit((p) => {
        const r = ops.rippleTrim(p, frame, a === "rippleTrimStart" ? "start" : "end", safety);
        problem = r.problem;
        return r.p;
      }, a === "rippleTrimStart" ? "Ripple trim start" : "Ripple trim end");
      if (ok && at) {
        if (a === "rippleTrimStart") void engine.seek(at.placed.start);
        problemToast(problem, at.clip.id);
      }
      return;
    }
    case "lift": {
      // A selected SFX lane block: Delete takes that sound off (the clip stays).
      const blk = selectedBlock();
      if (blk) return removeBlock(blk.id);
      return removeClips(targets(), false);
    }
    case "rippleDelete":
      if (s.inF !== null && s.outF !== null && s.outF > s.inF) return removeRange(s.inF, s.outF);
      return removeClips(targets(), true);
    case "moveLeft":
    case "moveRight": {
      const t = targets();
      if (t.length !== 1) return toast("Select one clip to move it.");
      return void rippleEdit((p) => ops.moveClip(p, t[0]!, a === "moveLeft" ? -1 : 1), "Move clip");
    }
    case "nudgeLeft":
    case "nudgeRight": {
      const t = targets();
      if (t.length !== 1) return toast("Select one clip to nudge it.");
      const ok = edit((p) => ops.nudge(p, t[0]!, a === "nudgeLeft" ? -1 : 1), "Nudge clip");
      if (!ok && a === "nudgeLeft") toast("There's no gap to the left to nudge into.");
      return;
    }
    case "insert":
    case "overwrite": {
      // A sound selected on the SFX lane: , and . nudge it a frame instead (the source monitor keeps its keys otherwise).
      const blk = selectedBlock();
      if (blk) return void nudgeBlock(blk.id, a === "insert" ? -1 : 1);
      return placeSource(a);
    }
    case "sfxPin": {
      if (!backend.sfx) return toast("SFX Board needs the desktop app.");
      return openSpot(usePlay.getState().frame, "pin");
    }
    case "sfxEarlier10":
    case "sfxLater10": {
      const blk = selectedBlock();
      if (!blk) return toast("Select a sound on the SFX lane first.");
      return void nudgeBlock(blk.id, a === "sfxEarlier10" ? -10 : 10);
    }
    case "selectAll":
      return set({ sel: ops.allClips(s.h.present).map((c) => c.id) });
    case "deselectAll":
      useLane.setState({ sel: null });
      return set({ sel: [] });
    case "zoomIn":
      return zoomBy(1.5);
    case "zoomOut":
      return zoomBy(1 / 1.5);
    case "zoomFit":
      return fitZoom();
    case "marker": {
      const c = clipAt(frame)?.clip;
      return void edit((p) => ops.addMarker(p, frame, c?.note ? c.note.slice(0, 40) : `Marker ${p.seq.markers.length + 1}`, c?.note ?? ""), "Add marker");
    }
    case "snapping":
      useApp.setState({ prefs: { ...s.prefs, snapping: !s.prefs.snapping } });
      return toast(`Snapping ${!s.prefs.snapping ? "on" : "off"}.`);
    case "undo":
      return doUndo();
    case "redo":
      return doRedo();
    case "save":
      return void save().then((ok) => ok && toast("Project saved.", "good", undefined, 2000));
    case "saveAs":
      return void save(true).then((ok) => ok && toast("Project saved.", "good", undefined, 2000));
    case "nextSuggestion":
      return jumpSuggestion(1);
    case "prevSuggestion":
      return jumpSuggestion(-1);
    case "nextAuto":
      return jumpSuggestion(1, true);
    case "accept":
      return acceptTargets();
    case "reject": {
      // Backspace rejects a suggestion; on a clip with no suggestion it lifts, like Delete.
      const ids = targets();
      const withSug = ids.filter((id) => {
        const c = ops.findClip(s.h!.present, id);
        return c && ops.suggestion(c) !== "none";
      });
      return withSug.length ? rejectTargets(withSug) : removeClips(ids, false);
    }
    case "keepLock":
      return keepLock();
    case "trimAction":
      return trimToAction();
    case "fightReel": {
      const on = !usePlay.getState().fightReel;
      usePlay.getState().set({ fightReel: on });
      toast(on ? "Fight reel: playing only fights. Press F to go back." : "Fight reel off.");
      if (on) engine.play(1);
      return;
    }
    case "swipe":
      if (!ops.allClips(s.h.present).length) return toast("Add a recording first: there's nothing to review yet.");
      engine.stop();
      return set({ swipe: true });
    case "tag1":
    case "tag2":
    case "tag3":
    case "tag4":
    case "tag5":
    case "tag6":
    case "tag7":
    case "tag8":
    case "tag9":
    case "tag10":
    case "tag11":
    case "tag12":
    case "tag13":
    case "tag14":
    case "tag15":
    case "tag16":
    case "tag17":
    case "tag18": {
      const t = tagForSlot(s.h.present.tags, Number(a.slice(3)));
      if (t) toggleTag(t.id);
      return;
    }
    case "newBin": {
      const id = `bin${Date.now().toString(36)}`;
      edit((p) => ({ ...p, bins: [...p.bins, { id, name: `Bin ${p.bins.filter((b) => b.kind === "custom").length + 1}`, kind: "custom", items: [] }] }), "New bin");
      set({ binTab: id });
      return openDialog({ kind: "rename", what: "bin", id, value: project().bins.find((b) => b.id === id)!.name });
    }
    case "rename": {
      const tr = s.selTrack ? s.h.present.tracks?.find((t) => t.id === s.selTrack) : undefined;
      if (tr) return openDialog({ kind: "rename", what: "track", id: tr.id, value: tr.name });
      const bin = s.h.present.bins.find((b) => b.id === s.binTab && b.kind === "custom");
      if (bin) return openDialog({ kind: "rename", what: "bin", id: bin.id, value: bin.name });
      return openDialog({ kind: "rename", what: "project", value: s.h.present.name });
    }
    case "export":
      return openDialog({ kind: "export" });
    case "exportPreset":
      return void exportWithPreset();
    case "ws1":
    case "ws2":
    case "ws3":
    case "ws4":
    case "ws5":
    case "ws6":
    case "ws7":
    case "ws8":
    case "ws9":
      return switchWorkspace(Number(a.slice(2)));
    case "addTrack": {
      let id = "";
      edit((p) => {
        const r = addTrack(p, "Music");
        id = r.id;
        return r.p;
      }, "Add track");
      set({ selTrack: id });
      return toast("Added a Music track. Right-click its name for templates, colour and more; drop audio files on it.", "good", undefined, 5000);
    }
    case "moveUp":
    case "moveDown":
      if (!stepSelected(a === "moveUp" ? "up" : "down")) toast("Click a track or the SFX lane first. Alt+Up / Alt+Down moves it one place.", "info", undefined, 3500);
      return;
    case "importAudio":
      return void importAudioDialog();
    case "callout":
      return callout.toggleCallout();
    case "sfxSuggest":
      return openSfxBoard();
    case "musicBoard":
      return openMusicBoard();
    case "markElim":
      return void markElim();
    case "sfxNext":
      nextNeedingDecision();
      return openSfxBoard();
    case "cleanUp":
      return callout.openCleanup();
    case "restoreWords":
      return restoreNearest();
    case "autoRoughCut": {
      const plan = ops.planAuto(s.h.present);
      if (!plan.cut.length && !plan.keep.length) return toast("Nothing for Auto rough cut to decide: every clip already has your decision.");
      return openDialog({ kind: "auto", text: ops.autoText(plan, hms) });
    }
  }
}

/** Alt+R: the ✂ pill (words Callout removed) nearest the playhead goes back. */
function restoreNearest() {
  const p = project();
  const f = usePlay.getState().frame;
  let best: { ids: string[]; frame: number } | null = null;
  for (const para of buildDoc(p, callout.seqWords(p))) for (const t of para.tokens) if (t.kind === "cut" && (!best || Math.abs(t.frame - f) < Math.abs(best.frame - f))) best = t;
  if (!best) return toast("No removed words to put back.");
  callout.restoreWords(best.ids, best.frame);
}

export function runAuto() {
  const ok = rippleEdit((p) => ops.applyAuto(p), "Auto rough cut");
  if (!ok) return;
  moment("sweep");
  const cut = project().cutPile.filter((e) => e.auto).length;
  toast(`Auto rough cut done. ${cut} clip${cut === 1 ? "" : "s"} went to the Cut pile; fights are all still here.`, "good", [
    { label: "Undo", run: doUndo },
    { label: "Review", run: () => run("nextAuto") },
  ], 12000);
}

export function runBulk(k: ops.BulkKind) {
  rippleEdit((p) => ops.applyBulk(p, k), ops.BULK[k].name);
  toast(`${ops.BULK[k].name}: done.`, "good", [{ label: "Undo", run: doUndo }]);
}

/** SFX Board panel, focused so its keys (P, Enter, Shift+Backspace, Alt+E, , and .) work at once. */
export function openSfxBoard() {
  useCallout.setState({ tab: "sfx" });
  // Swipe Picks deals cards for the selected clip even when it isn't tagged Funny (Hayden asked for them).
  const sel = useApp.getState().sel;
  usePickFor.setState({ clipId: sel.length === 1 ? sel[0]! : null });
  requestAnimationFrame(() => (document.querySelector("[data-testid=sp], [data-testid=sfx-clip]") as HTMLElement | null)?.focus());
}

/** Music Board panel for the selection (or these clips), its cards focused so arrows and P work at once. */
export function openMusicBoard(clipIds?: string[]) {
  useCallout.setState({ tab: "music" });
  if (clipIds?.length) openRange(clipIds);
  requestAnimationFrame(() => (document.querySelector("[data-testid=mb-hand-box]") as HTMLElement | null)?.focus());
}

/** Starts a new project, first warning when the open one has work that isn't saved to a file. */
export function startNew(go: () => void) {
  const s = useApp.getState();
  const p = s.h?.present;
  if (p && !s.projectPath && (p.media.length || ops.allClips(p).length))
    return openDialog({ kind: "confirm", title: "Start a new project?", body: `“${p.name || "Untitled"}” hasn't been saved to a file yet, so its autosave copy will be replaced. Use Save as first if you want to keep it.`, ok: "Start new project", run: go });
  go();
}
