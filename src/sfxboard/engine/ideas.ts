/**
 * The 2–3 sound ideas for one funny clip, from the project as it is now. Pure: computed on demand, never stored
 * (only Hayden's decisions are stored), so undoing a tag or a trim changes the ideas with no bookkeeping.
 */
import type { Word as CalloutWord } from "../../callout/types";
import { f2ms, fpsValue, layout, type Clip, type Project } from "../../edit/model";
import type { Safety } from "../../state/analysis";
import type { Category, SfxPrefs, Sound } from "../types";
import { anchor, clipState, cuesOf, isGuarded, protectedTag, sfxOf, srcF, usesOf, type ClipState } from "./board";
import { findCues } from "./cues";
import { clipRange, features } from "./features";
import { suggest, type Idea } from "./suggest";
import type { Taste } from "./taste";

/** No comedy cue this close to the start of a protected clip on the timeline. */
export const NEIGHBOUR_GUARD_MS = 2000;

export interface IdeaCtx {
  sounds: Sound[];
  prefs: SfxPrefs;
  taste: Taste;
  safety: (key: string) => Safety | undefined;
  words: (key: string) => CalloutWord[];
}

export interface ClipIdeas {
  state: ClipState;
  ideas: Idea[];
  /** The analysis wasn't ready: the cue times are rough guesses. */
  rough: boolean;
  /** Why there are no ideas, in plain words. */
  none: string | null;
}

export function ideasFor(p: Project, clip: Clip, ctx: IdeaCtx, opts: { categories?: Category[]; count?: number; except?: string } = {}): ClipIdeas {
  const state = clipState(p, clip);
  const s = sfxOf(p);
  const media = p.media.find((m) => m.key === clip.mediaKey);
  if (!media) return { state, ideas: [], rough: false, none: "This clip's recording is missing." };
  if (isGuarded(clip, s)) return { state, ideas: [], rough: false, none: "Protected: this clip is tagged Cinematic or Emotional." };
  if (!ctx.sounds.length) return { state, ideas: [], rough: false, none: "Add a sound folder in Settings → SFX Board first." };
  if (ctx.sounds.every((x) => x.offline)) return { state, ideas: [], rough: false, none: "Your sound folder is offline. Plug the drive in or choose another folder in Settings → SFX Board." };
  const range = clipRange(p, clip, media);
  if (range.outMs - range.inMs < 500) return { state, ideas: [], rough: false, none: "Too short for a sound cue. You can still place one with Pick another…" };
  const f = features(ctx.safety(clip.mediaKey), p.segments[clip.mediaKey], ctx.words(clip.mediaKey), p.wordEdits);
  const cues = findCues(f, range, fpsValue(media.fps), ctx.prefs.triggerWords);
  if (!cues.length) return { state, ideas: [], rough: !f, none: "This clip is too short for a sound." };
  const allSeqMs = cues.map((c) => anchor(p, clip.mediaKey, srcF(media, c.srcMs))?.seqMs ?? 0);
  // Neighbour guard: no comedy cue within 2 s of where a protected clip starts (a gag mustn't bleed into a sincere beat).
  const guardStarts = layout(p).flatMap((x) => (x.item.kind === "clip" && x.item.clip.id !== clip.id && protectedTag(x.item.clip, s) !== null ? [f2ms(x.start, p.seq.fps)] : []));
  const keep = cues.map((_, i) => !guardStarts.some((g) => Math.abs(allSeqMs[i]! - g) < NEIGHBOUR_GUARD_MS));
  const near = cues.filter((_, i) => keep[i]);
  if (!near.length) return { state, ideas: [], rough: !f, none: "Every moment in this clip is within 2 s of a protected clip, so SFX Board leaves it alone." };
  const cueSeqMs = allSeqMs.filter((_, i) => keep[i]);
  const rejectedHere = new Set(
    cuesOf(p, clip)
      .filter((q) => q.status === "rejected" && q.soundHash)
      .map((q) => q.soundHash!),
  );
  const ideas = suggest({ sounds: ctx.sounds, cues: near, cueSeqMs, uses: usesOf(p, opts.except), prefs: ctx.prefs, taste: ctx.taste, rejectedHere, categories: opts.categories }, opts.count ?? 3);
  return { state, ideas, rough: !f, none: ideas.length ? null : "None of your sounds fit here right now (used recently, rejected, or marked never suggest)." };
}

/** Funny clips that still need a decision, in timeline order (for Shift+G and the panel's counter). */
export function needsDecision(p: Project): Clip[] {
  const out: Clip[] = [];
  const s = sfxOf(p);
  for (const it of p.seq.items) {
    if (it.kind !== "clip" || !it.clip.tags.includes(s.funnyTag)) continue;
    const st = clipState(p, it.clip);
    if (st === "needs" || st === "rejected") out.push(it.clip);
  }
  return out;
}
