/**
 * Cinematic Open's commands wired to the app: each is ONE undo step in the editor's history (a whole Build is one
 * step). They change only `project.cinematic`; the main timeline is never touched here.
 */
import { clipLen, type Project } from "../edit/model";
import { insertAt } from "../edit/ops";
import { introClips, introStartFrame, withoutIntro } from "./exportPlan";
import { edit, project, saveSettings, toast, useApp } from "../state/store";
import { backend } from "../backend";
import { captureStyle, saveAs, STYLE_EXT, StyleError, styleFromFile, styleToFile } from "./styleIO";
import type { Alternative } from "./assemble";
import { activeOf, build, styleById, canAddVersion, freshVersion, nextName, nextSeed, shuffleSlot, swapSlot, toggleLock, versionsOf, withVersion, type Inputs } from "./intro";
import { useMusic } from "./musicStore";
import { BUILT_IN, type Style } from "./styles";
import { useCinematic } from "./store";
import { MAX_VERSIONS, type IntroVersion } from "./types";
import type { IntroFx, SlotFx } from "./treatments";
import type { Narration } from "./captions";
import { rememberPlace, type IntroText } from "./cards";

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
  // One of Hayden's own styles brings its title and place-card looks with it (same undo step).
  const looks = myStyles().find((s) => s.id === id)?.textPresets;
  updateActive((v) => {
    if (v.styleId === id) return v;
    const text = looks ? { ...(v.text ?? {}), ...(looks.title ? { titlePreset: looks.title } : {}), ...(looks.place ? { placePreset: looks.place } : {}) } : v.text;
    return { ...v, styleId: id, ...(text ? { text } : {}) };
  }, "Changed the intro style", true);
}

const allStyleIds = () => [...BUILT_IN, ...myStyles()].map((s) => s.id);
const keepStyles = (styles: Style[]) => saveSettings({ cinematic: { ...(useApp.getState().settings.cinematic ?? {}), styles } });

/** "Save my style": the current act pattern, lengths, transitions, grades and text looks, under Hayden's name. */
export async function saveMyStyle(name: string): Promise<Style | null> {
  const v = activeOf(project());
  if (!v) return null;
  const mine = captureStyle(styleById(v.styleId, myStyles()), v.include, v.text, name, allStyleIds());
  await keepStyles([...myStyles(), mine]);
  setStyle(mine.id);
  toast(`Saved "${mine.name}" as your own style.`, "good");
  return mine;
}

/** Removes one of Hayden's own styles (intros using it fall back to Episode Open's look until another is chosen). */
export async function removeMyStyle(id: string) {
  const s = myStyles().find((x) => x.id === id);
  if (!s) return;
  await keepStyles(myStyles().filter((x) => x.id !== id));
  if (activeOf(project())?.styleId === id) setStyle(BUILT_IN[0]!.id);
  toast(`Removed the style "${s.name}".`, "info");
}

/** Writes the current style to a `.lghstyle` file Hayden chooses. */
export async function exportStyleFile(): Promise<string | null> {
  const v = activeOf(project());
  const s = styleById(v?.styleId ?? BUILT_IN[0]!.id, myStyles());
  const path = await backend.saveAs({ title: "Save style", ext: STYLE_EXT, name: "Cinematic Open style", defaultPath: `${s.name}.${STYLE_EXT}` });
  if (!path) return null;
  await backend.exportWrite(path, styleToFile(s));
  toast(`Saved the style "${s.name}".`, "good");
  return path;
}

/** Adds a style from a `.lghstyle` file's text (refused with a plain reason when it isn't one). */
export async function importStyleText(text: string): Promise<Style | null> {
  let s: Style;
  try {
    s = styleFromFile(text);
  } catch (e) {
    toast(e instanceof StyleError ? e.message : "This file isn't a Cinematic Open style.", "bad");
    return null;
  }
  const mine = saveAs(s, s.name, allStyleIds());
  await keepStyles([...myStyles(), mine]);
  if (activeOf(project())) setStyle(mine.id);
  toast(`Added the style "${mine.name}".`, "good");
  return mine;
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

/** Story text: one undo step per change. A typed place name is also remembered for this project's autocomplete. */
export function setText(patch: Partial<IntroText>, label: string, place?: string): boolean {
  return edit((p) => {
    const v = activeOf(p);
    if (!v) return p;
    const next = { ...v, text: { ...(v.text ?? {}), ...patch } };
    let c = withVersion(p.cinematic, next);
    if (place !== undefined) c = { ...c, places: rememberPlace(c.places, place) };
    return { ...p, cinematic: c };
  }, label);
}

/** §B7: Hayden's treatment choice for one slot (camera feel, sketch, intensity); `undefined` puts the default back. */
export function setSlotFx(slotId: string, patch: Partial<SlotFx>, label: string): boolean {
  return edit((p) => {
    const v = activeOf(p);
    if (!v) return p;
    const cur = { ...(v.fx?.slots?.[slotId] ?? {}), ...patch };
    for (const k of Object.keys(cur) as (keyof SlotFx)[]) if (cur[k] === undefined) delete cur[k];
    const slots = { ...(v.fx?.slots ?? {}), [slotId]: cur };
    if (!Object.keys(cur).length) delete slots[slotId];
    return { ...p, cinematic: withVersion(p.cinematic, { ...v, fx: { ...(v.fx ?? {}), slots } }) };
  }, label);
}

/** §B7: the comic burst on/off and its sticker words. */
export function setIntroFx(patch: Partial<Omit<IntroFx, "slots">>, label: string): boolean {
  return edit((p) => {
    const v = activeOf(p);
    if (!v) return p;
    return { ...p, cinematic: withVersion(p.cinematic, { ...v, fx: { ...(v.fx ?? {}), ...patch } }) };
  }, label);
}

/** §B5: change the active version's narration (voiceover, lines, captions, fixes) — one undo step. */
export function setNarration(f: (n: Narration) => Narration, label: string): boolean {
  return edit((p) => {
    const v = activeOf(p);
    if (!v) return p;
    return { ...p, cinematic: withVersion(p.cinematic, { ...v, narration: f(v.narration ?? {}) }) };
  }, label);
}
