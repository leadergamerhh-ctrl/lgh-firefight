/**
 * Swipe Picks (2.5) on the open project: each swipe is one undo step and one log line, and teaches the taste model
 * the way SFX Board's own buttons do (keep = +, replace = −, skip = nothing). Nothing here runs without Hayden's
 * swipe, key press or click.
 */
import { create } from "zustand";
import { CATEGORY_NAME } from "../types";
import { edit, project, toast, useApp } from "../../state/store";
import { useCallout } from "../../state/callout";
import { findClip } from "../../edit/ops";
import type { Clip, Project } from "../../edit/model";
import { anchor, sfxOf } from "../engine/board";
import { clock } from "../engine/cues";
import { GuardedError } from "../engine/decide";
import { picksFor, type ClipPicks } from "../engine/picks";
import { DEFAULT_PICK_PREFS, INTENT_NAME, pickPrefsOf, type Intent, type PickPrefs } from "../engine/palette";
import type { IdeaCtx } from "../engine/ideas";
import { usePreview } from "../preview";
import { fx } from "../../ui/fx";
import { ideaCtx } from "../actions";
import { editSounds, rememberDecision, setSfxPrefs, useSfx } from "../store";
import { cardAt, correctMoment, handFor, keep, leaveClean, replace, rerollHand, skip, switchCue, unkeep, type SwipeCtx } from "./session";
import type { PicksHand } from "../types";

export const HAND_SIZE = 3;

/** The clip Hayden asked for cards on with the SFX Board key (shown even when it isn't tagged Funny). */
export const usePickFor = create<{ clipId: string | null }>(() => ({ clipId: null }));

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });

let prefsMemo: { raw: unknown; v: PickPrefs } | null = null;
/** Swipe Picks settings (stable object while they don't change). */
export function pickPrefs(): PickPrefs {
  const raw = useApp.getState().settings.sfxBoard?.picks;
  if (!prefsMemo || prefsMemo.raw !== raw) prefsMemo = { raw, v: pickPrefsOf(raw) };
  return prefsMemo.v;
}
/** Saves Swipe Picks settings (merged into Settings → SFX Board). */
export const setPickPrefs = (patch: Partial<PickPrefs>) => setSfxPrefs({ picks: { ...pickPrefs(), ...patch } });
export function usePickPrefs(): PickPrefs {
  useApp((s) => s.settings.sfxBoard?.picks);
  return pickPrefs();
}

/** SFX Board's context, without sounds whose file couldn't be played this session (missing or unreadable). */
function pickCtx(): IdeaCtx {
  const c = ideaCtx();
  const broken = usePreview.getState().broken;
  return broken.length ? { ...c, sounds: c.sounds.filter((x) => !broken.includes(x.id)) } : c;
}

let memo: { p: Project; clipId: string; sounds: unknown; taste: unknown; settings: unknown; media: unknown; tr: unknown; broken: unknown; r: ClipPicks } | null = null;
/** The ranked pool and moment for a clip, recomputed only when something it depends on changed. */
export function picksNow(p: Project, clip: Clip): ClipPicks {
  const s = useSfx.getState();
  const settings = useApp.getState().settings.sfxBoard;
  const media = useApp.getState().media[clip.mediaKey]?.safety;
  const tr = useCallout.getState().transcripts[clip.mediaKey];
  const broken = usePreview.getState().broken;
  if (memo && memo.p === p && memo.clipId === clip.id && memo.sounds === s.sounds && memo.taste === s.taste && memo.settings === settings && memo.media === media && memo.tr === tr && memo.broken === broken) return memo.r;
  const cueIdx = sfxOf(p).picks?.[clip.id]?.hand?.cueIdx;
  const r = picksFor(p, clip, pickCtx(), pickPrefs(), { cueIdx });
  memo = { p, clipId: clip.id, sounds: s.sounds, taste: s.taste, settings, media, tr, broken, r };
  return r;
}

let handMemo: { p: Project; clipId: string; r: ClipPicks; sounds: unknown; h: PicksHand } | null = null;
/** The hand on screen for a clip (stable object for React). */
export function handNow(p: Project, clip: Clip): { picks: ClipPicks; hand: PicksHand } {
  const r = picksNow(p, clip);
  const sounds = useSfx.getState().sounds;
  if (!handMemo || handMemo.p !== p || handMemo.clipId !== clip.id || handMemo.r !== r || handMemo.sounds !== sounds) handMemo = { p, clipId: clip.id, r, sounds, h: handFor(p, clip, r, HAND_SIZE, sounds) };
  return { picks: r, hand: handMemo.h };
}

/** Runs one swipe as one undo step. */
function run(clipId: string, f: (x: SwipeCtx) => Project | null, label: string, what: (x: SwipeCtx) => string): SwipeCtx | null {
  const p = project();
  const clip = findClip(p, clipId);
  if (!clip) return null;
  const { picks, hand } = handNow(p, clip);
  const x: SwipeCtx = { p, clip, picks, hand, sounds: useSfx.getState().sounds };
  let ok = false;
  edit((p0) => {
    const r = f({ ...x, p: p0 });
    ok = !!r;
    return r ? log(r, what(x)) : p0;
  }, label);
  return ok ? x : null;
}

const name = (x: SwipeCtx, i: number) => cardAt(x.picks, x.hand, i)?.sound.name ?? "a sound";

export type KeepResult = "kept" | "guarded" | "none";

/** Swipe right / Keep: approve the sound on this card for the clip (`star`: also mark it a favourite). */
export function keepCard(clipId: string, i: number, star = false): KeepResult {
  const p = project();
  const clip = findClip(p, clipId);
  if (!clip) return "none";
  const { picks, hand } = handNow(p, clip);
  const c = cardAt(picks, hand, i);
  if (!c || hand.slots[i]?.cueId) return "none";
  try {
    const x = run(clipId, (s) => keep(s, i), `Keep sound "${c.sound.name}"`, () => `SFX Board · Swipe Picks: kept "${c.sound.name}" at ${clock(c.cue.srcMs)} (${CATEGORY_NAME[c.sound.category]})${star ? ", marked a favourite" : ""}`);
    if (!x) return "none";
  } catch (e) {
    if (e instanceof GuardedError) {
      toast("This clip is protected (Cinematic or Emotional). Allow comedy sounds on it first.", "warn");
      return "guarded";
    }
    throw e;
  }
  rememberDecision({ hash: c.sound.hash, family: c.sound.family, category: c.sound.category, momentType: c.cue.type, status: "approved" });
  if (star && !c.sound.favourite) void editSounds([c.sound.hash], { favourite: true });
  // The eclipse "ping" on the new diamond (skipped with Reduce motion by the timeline).
  const now = project();
  const q = sfxOf(now).cues[sfxOf(now).cues.length - 1];
  const at = q ? anchor(now, q.mediaKey, q.srcF) : null;
  if (at) fx({ kind: "ping", frame: at.seqF, at: performance.now() });
  return "kept";
}

/** Swipe left / Replace: this sound won't be dealt for this clip again; the next best fills the slot. */
export function replaceCard(clipId: string, i: number): boolean {
  let gone: ReturnType<typeof cardAt> = null;
  const x = run(
    clipId,
    (s) => {
      gone = cardAt(s.picks, s.hand, i);
      return replace(s, i);
    },
    "Replace sound card",
    (s) => `SFX Board · Swipe Picks: replaced "${name(s, i)}"`,
  );
  const c = gone as ReturnType<typeof cardAt>;
  if (x && c) rememberDecision({ hash: c.sound.hash, family: c.sound.family, category: c.sound.category, momentType: c.cue.type, status: "rejected" });
  return !!x;
}

/** Skip: swap the card without it counting as a dislike. */
export const skipCard = (clipId: string, i: number): boolean => !!run(clipId, (s) => skip(s, i), "Skip sound card", (s) => `SFX Board · Swipe Picks: skipped "${name(s, i)}"`);

/** Re-roll: every card that isn't kept is replaced. */
export const rerollCards = (clipId: string): boolean => !!run(clipId, rerollHand, "Re-roll sound cards", () => "SFX Board · Swipe Picks: re-rolled the cards");

/** Take back a keep (↶ on a kept card). */
export const unkeepCard = (clipId: string, i: number): boolean => !!run(clipId, (s) => unkeep(s, i), "Take back kept sound", (s) => `SFX Board · Swipe Picks: took back "${s.hand.slots[i]?.hash ? (useSfx.getState().byHash.get(s.hand.slots[i]!.hash!)?.name ?? "a sound") : "a sound"}"`);

/** Leave it clean: this clip gets no sound (the existing SFX Board decision). */
export function leaveCleanPicks(clipId: string): boolean {
  const ok = !!run(clipId, leaveClean, "Leave it clean", () => "SFX Board · Swipe Picks: left a clip clean");
  if (ok) rememberDecision({ hash: null, family: null, category: null, momentType: "manual", status: "clean" });
  return ok;
}

/** Settings → SFX Board → Swipe Picks → Reset to defaults (the moment words, palette, directions…). */
export const resetPickPrefs = () => setSfxPrefs({ picks: { ...DEFAULT_PICK_PREFS } });

/** The Moment chip: Hayden says what the moment is (null = what was detected). Re-deals the cards that aren't kept. */
export function correctMomentCmd(clipId: string, intent: Intent | null): boolean {
  const p = project();
  const clip = findClip(p, clipId);
  if (!clip) return false;
  const { hand } = handNow(p, clip);
  const next = picksFor(p, clip, pickCtx(), pickPrefs(), { cueIdx: hand.cueIdx, intent });
  return !!run(clipId, (x) => correctMoment(x, intent, next), "Change the moment", () => `SFX Board · Swipe Picks: the moment is ${intent ? `"${INTENT_NAME[intent]}" (your choice)` : "back to what was detected"}`);
}

/** The cue switcher: picks for another moment in the clip. Re-deals the cards that aren't kept. */
export function switchCueCmd(clipId: string, cueIdx: number): boolean {
  const p = project();
  const clip = findClip(p, clipId);
  if (!clip) return false;
  const next = picksFor(p, clip, pickCtx(), pickPrefs(), { cueIdx });
  return !!run(clipId, (x) => switchCue(x, next), "Pick another moment", () => `SFX Board · Swipe Picks: moved to the moment at ${clock(next.cues[next.cueIdx]?.srcMs ?? 0)}`);
}
