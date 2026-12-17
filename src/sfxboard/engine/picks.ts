/**
 * Swipe Picks (2.5): everything the hand needs for one clip — its cue candidates, the chosen moment, what the
 * moment looks like, and the ranked pool of fitting sounds. Pure (computed on demand from the project, the library
 * and the analysis); only Hayden's decisions are ever stored.
 */
import { f2ms, fpsValue, layout, type Clip, type Project } from "../../edit/model";
import { anchor, cuesOf, isGuarded, protectedTag, sfxOf, srcF, usesOf } from "./board";
import { findCues, type CueCandidate } from "./cues";
import { clipRange, features } from "./features";
import { NEIGHBOUR_GUARD_MS, type IdeaCtx } from "./ideas";
import { buildContext, detectIntents, type ClipContext, type RankedIntent } from "./context";
import { rankPool, wantedCats, type Candidate } from "./fit";
import type { Intent, PickPrefs } from "./palette";

export interface ClipPicks {
  /** Cue candidates, best first (the cue switcher). */
  cues: CueCandidate[];
  cueIdx: number;
  ctx: ClipContext | null;
  intents: RankedIntent[];
  /** Fitting sounds, best first (never below the threshold). */
  pool: Candidate[];
  /** Why there is nothing to deal, in plain words. */
  none: string | null;
  /** Categories to tag more sounds as, when fewer than 3 fit. */
  want: string[];
}

/**
 * The moment Swipe Picks starts on: Hayden's marker first, then the fail pattern (the most specific evidence the
 * cue finder has), then the rest in the cue finder's own order. The cue switcher still offers every candidate.
 */
export function defaultCueIdx(cues: CueCandidate[]): number {
  const rank = (c: CueCandidate) => (c.type === "marker" ? 0 : c.type === "fail" ? 1 : 2);
  let best = 0;
  cues.forEach((c, i) => {
    if (rank(c) < rank(cues[best]!)) best = i;
  });
  return best;
}

const EMPTY = (none: string): ClipPicks => ({ cues: [], cueIdx: 0, ctx: null, intents: [], pool: [], none, want: [] });

/** The per-clip SFX record keeps Hayden's corrections: rejected sounds and a chosen intent. */
export const rejectedFor = (p: Project, clip: Clip): Set<string> => {
  const s = sfxOf(p);
  const out = new Set<string>(s.picks?.[clip.id]?.rejected ?? []);
  for (const q of cuesOf(p, clip)) if (q.status === "rejected" && q.soundHash) out.add(q.soundHash);
  return out;
};
export const intentFor = (p: Project, clip: Clip): Intent | null => sfxOf(p).picks?.[clip.id]?.intent ?? null;

export function picksFor(p: Project, clip: Clip, ctx: IdeaCtx, prefs: PickPrefs, opts: { cueIdx?: number; intent?: Intent | null } = {}): ClipPicks {
  const s = sfxOf(p);
  const media = p.media.find((m) => m.key === clip.mediaKey);
  if (!media) return EMPTY("This clip's recording is missing.");
  if (!ctx.sounds.length) return EMPTY("Point SFX Board at your sound effects folder first.");
  if (ctx.sounds.every((x) => x.offline)) return EMPTY("Your sound folder is offline. Plug the drive in or choose another folder in Settings → SFX Board.");
  const range = clipRange(p, clip, media);
  if (range.outMs - range.inMs < 500) return EMPTY("Too short for a sound cue. You can still place one with Pick another…");
  const f = features(ctx.safety(clip.mediaKey), p.segments[clip.mediaKey], ctx.words(clip.mediaKey), p.wordEdits);
  const cues = findCues(f, range, fpsValue(media.fps), ctx.prefs.triggerWords);
  if (!cues.length) return EMPTY("This clip is too short for a sound.");
  const cueIdx = Math.max(0, Math.min(cues.length - 1, opts.cueIdx ?? defaultCueIdx(cues)));
  const cue = cues[cueIdx]!;
  const seqMs = anchor(p, clip.mediaKey, srcF(media, cue.srcMs))?.seqMs ?? 0;
  const guardStarts = layout(p).flatMap((x) => (x.item.kind === "clip" && x.item.clip.id !== clip.id && protectedTag(x.item.clip, s) !== null ? [f2ms(x.start, p.seq.fps)] : []));
  const prot = protectedTag(clip, s);
  const c = buildContext(f, range, cue, {
    tagNames: clip.tags.map((id) => p.tags.find((t) => t.id === id)?.name ?? "").filter(Boolean),
    guarded: isGuarded(clip, s),
    guardName: prot !== null ? (p.tags.find((t) => t.id === prot)?.name ?? null) : null,
    nearProtected: guardStarts.some((g) => Math.abs(seqMs - g) < NEIGHBOUR_GUARD_MS),
  });
  const corrected = opts.intent !== undefined ? opts.intent : intentFor(p, clip);
  const intents = detectIntents(c, prefs.words, corrected);
  // A sound turned down here is never dealt again for this clip, and nor is another sound of its family.
  const rejected = rejectedFor(p, clip);
  const fams = new Set(ctx.sounds.filter((x) => rejected.has(x.hash) && x.family).map((x) => x.family));
  if (fams.size) for (const x of ctx.sounds) if (fams.has(x.family)) rejected.add(x.hash);
  const pool = rankPool({ sounds: ctx.sounds, ctx: c, intents, palette: prefs.palette, uses: usesOf(p), seqMs, prefs: ctx.prefs, taste: ctx.taste, rejected, threshold: prefs.threshold });
  const want = wantedCats(c, intents, prefs.palette);
  const none = pool.length ? null : `None of your sounds fit this moment yet. Tag more sounds as ${want.slice(0, 3).join(" / ") || "a fitting category"} in Settings → SFX Board.`;
  return { cues, cueIdx, ctx: c, intents, pool, none, want };
}
