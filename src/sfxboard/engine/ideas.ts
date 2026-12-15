/**
 * The 2–3 sound ideas for one funny clip, from the project as it is now. Pure: computed on demand, never stored
 * (only Hayden's decisions are stored), so undoing a tag or a trim changes the ideas with no bookkeeping.
 */
import type { Word as CalloutWord } from "../../callout/types";
import { fpsValue, type Clip, type Project } from "../../edit/model";
import type { Safety } from "../../state/analysis";
import type { Category, SfxPrefs, Sound } from "../types";
import { anchor, clipState, cuesOf, isGuarded, sfxOf, srcF, usesOf, type ClipState } from "./board";
import { findCues } from "./cues";
import { clipRange, features } from "./features";
import { suggest, type Idea } from "./suggest";
import type { Taste } from "./taste";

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
  const range = clipRange(p, clip, media);
  const f = features(ctx.safety(clip.mediaKey), p.segments[clip.mediaKey], ctx.words(clip.mediaKey), p.wordEdits);
  const cues = findCues(f, range, fpsValue(media.fps), ctx.prefs.triggerWords);
  if (!cues.length) return { state, ideas: [], rough: !f, none: "This clip is too short for a sound." };
  const cueSeqMs = cues.map((c) => anchor(p, clip.mediaKey, srcF(media, c.srcMs))?.seqMs ?? 0);
  const rejectedHere = new Set(
    cuesOf(p, clip)
      .filter((q) => q.status === "rejected" && q.soundHash)
      .map((q) => q.soundHash!),
  );
  const ideas = suggest({ sounds: ctx.sounds, cues, cueSeqMs, uses: usesOf(p, opts.except), prefs: ctx.prefs, taste: ctx.taste, rejectedHere, categories: opts.categories }, opts.count ?? 3);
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
