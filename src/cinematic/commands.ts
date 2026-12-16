/**
 * Cinematic Open's commands wired to the app: each is ONE undo step in the editor's history (a whole Build is one
 * step). They change only `project.cinematic`; the main timeline is never touched here.
 */
import { clipLen, type Project } from "../edit/model";
import { insertAt } from "../edit/ops";
import { introClips, introStartFrame, withoutIntro } from "./exportPlan";
import { edit, project, toast, useApp } from "../state/store";
import type { Alternative } from "./assemble";
import { activeOf, build, canAddVersion, freshVersion, nextName, nextSeed, shuffleSlot, swapSlot, toggleLock, versionsOf, withVersion, type Inputs } from "./intro";
import { useMusic } from "./musicStore";
import type { Style } from "./styles";
import { useCinematic } from "./store";
import { MAX_VERSIONS, type IntroVersion } from "./types";

export const myStyles = (): Style[] => (useApp.getState().settings.cinematic?.styles as Style[] | undefined) ?? [];

export const inputsFor = (p: Project): Inputs => ({ p, shots: useCinematic.getState().shots, analyses: useMusic.getState().analyses, myStyles: myStyles() });

/**
 * Changes the active intro version (making "Version 1" first if there is none). With `refit`, a built intro is
 * rebuilt with the same seed and its locked slots kept where they fit (the notes say which didn't).
 */
export function updateActive(f: (v: IntroVersion) => IntroVersion, label: string, refit = false): boolean {
  return edit((p) => {
    const cur = activeOf(p) ?? freshVersion(nextName(versionsOf(p)));
    let v = f(cur);
    if (v === cur && activeOf(p)) return p;
    if (refit && v.built) v = build(v, inputsFor(p));
    return { ...p, cinematic: withVersion(p.cinematic, v) };
  }, label);
}

export function buildIntro() {
  const ok = updateActive((v) => build(v, inputsFor(project())), activeOf(project())?.built ? "Rebuilt the intro" : "Built the intro");
  if (ok) pulse();
  return ok;
}

export function shuffleAll() {
  const ok = updateActive((v) => build(v, inputsFor(project()), nextSeed(v.seed)), "Shuffled the intro");
  if (ok) pulse();
  return ok;
}

export function shuffleSelected() {
  const id = useCinematic.getState().sel;
  const v = activeOf(project());
  if (!id || !v?.built) return toast("Pick a slot in the intro strip first.");
  const s = v.built.slots.find((x) => x.id === id);
  if (s?.locked) return toast("That slot is locked. Unlock it (L) to shuffle it.");
  const seed = (useCinematic.getState().shuffleN = useCinematic.getState().shuffleN + 1);
  const next = shuffleSlot(v, inputsFor(project()), id, seed);
  if (next === v) return toast("No other shot fits this slot.");
  updateActive(() => next, "Shuffled a shot");
}

export function lockSelected() {
  const id = useCinematic.getState().sel;
  const v = activeOf(project());
  const s = v?.built?.slots.find((x) => x.id === id);
  if (!s?.src) return toast("Pick a slot with a shot to lock it.");
  updateActive((x) => toggleLock(x, s.id), s.locked ? "Unlocked a shot" : "Locked a shot");
}

export function swap(slotId: string, alt: Alternative) {
  updateActive((v) => swapSlot(v, slotId, alt), "Swapped a shot");
}

export function setStyle(id: string) {
  updateActive((v) => (v.styleId === id ? v : { ...v, styleId: id }), "Changed the intro style", true);
}

export function setLength(length: IntroVersion["length"]) {
  updateActive((v) => (v.length === length ? v : { ...v, length }), `Intro length: ${length === "fit" ? "fit to music" : `${Math.round(length / 1000)} s`}`, true);
}

export function toggleInclude(kind: IntroVersion["include"][number], name: string) {
  updateActive((v) => ({ ...v, include: v.include.includes(kind) ? v.include.filter((k) => k !== kind) : [...v.include, kind] }), `${name}: ${activeOf(project())?.include.includes(kind) ? "off" : "on"}`, true);
}

export function setSource(source: IntroVersion["source"], label: string) {
  updateActive((v) => ({ ...v, source }), label, true);
}

// ------------------------------------------------------------------ versions

export function newVersion(copy: boolean) {
  const p = project();
  if (!canAddVersion(p)) return toast(`Up to ${MAX_VERSIONS} intro versions per project. Delete one first.`);
  const name = nextName(versionsOf(p));
  const from = activeOf(p);
  edit((q) => ({ ...q, cinematic: withVersion(q.cinematic, freshVersion(name, copy && from ? from : undefined)) }), copy ? `Duplicated the intro as ${name}` : `New intro: ${name}`);
}

export function switchVersion(id: string) {
  const v = versionsOf(project()).find((x) => x.id === id);
  if (v) edit((p) => ({ ...p, cinematic: { ...(p.cinematic ?? {}), activeId: id } }), `Switched to ${v.name}`);
  useCinematic.setState({ sel: null });
}

export function renameVersion(id: string, name: string) {
  const n = name.trim().slice(0, 60);
  if (!n) return;
  edit((p) => ({ ...p, cinematic: { ...(p.cinematic ?? {}), versions: versionsOf(p).map((v) => (v.id === id ? { ...v, name: n } : v)) } }), `Renamed the intro to ${n}`);
}

export function deleteVersion(id: string) {
  const v = versionsOf(project()).find((x) => x.id === id);
  if (!v) return;
  edit((p) => {
    const rest = versionsOf(p).filter((x) => x.id !== id);
    return { ...p, cinematic: { ...(p.cinematic ?? {}), versions: rest, activeId: p.cinematic?.activeId === id ? rest[0]?.id : p.cinematic?.activeId } };
  }, `Deleted ${v.name}`);
  useCinematic.setState({ sel: null });
}

/** Thumbnails dropping into their slots in time with the bars (off with Reduce motion). */
function pulse() {
  if (useApp.getState().prefs.reduceMotion) return;
  useCinematic.setState((s) => ({ builtAt: s.builtAt + 1 }));
}

/**
 * Send to timeline (§B9): the active version's shots go onto the main timeline as ordinary clips, in one undo step.
 * With `replace`, clips from an earlier Send are taken out first and the new intro goes where that one started.
 */
export function sendToTimeline(where: "start" | "playhead", replace: boolean, playheadFrame: number, offline: ReadonlySet<string>): boolean {
  const p0 = project();
  const v = activeOf(p0);
  if (!v?.built) return false;
  const { clips, slowed, offline: left } = introClips(p0, v, offline);
  if (!clips.length) {
    toast("No shots to send: every shot's recording is offline.", "bad");
    return false;
  }
  const ok = edit((p) => {
    const prevAt = replace ? introStartFrame(p) : null;
    let q = replace ? withoutIntro(p) : p;
    let f = prevAt ?? (where === "start" ? 0 : playheadFrame);
    for (const c of clips) {
      q = insertAt(q, c, f, "insert");
      f += clipLen(c, q.media.find((m) => m.key === c.mediaKey), q.seq.fps);
    }
    return q;
  }, replace ? `Replaced the intro on the timeline (${v.name})` : `Sent the intro to the timeline (${v.name})`);
  if (ok) {
    const extra = [slowed ? `${slowed} slow-motion shot${slowed === 1 ? "" : "s"} went in at normal speed (the Premiere export keeps the slow motion)` : "", left.length ? `left out (offline): ${left.join(", ")}` : ""].filter(Boolean);
    toast(`Sent ${clips.length} shots to the timeline. Ctrl+Z takes them back.${extra.length ? ` ${extra.join("; ")}.` : ""}`, "good", undefined, 8000);
  }
  return ok;
}
