/**
 * 2.6 Drag Anywhere · Smart picks for any spot. The same Swipe Picks engine, run for one exact timeline frame instead of
 * the clip's own cue: a pin Hayden dropped (Ctrl+G, right-click, the ♪ pin) or a kept sound he asked to re-suggest.
 * Pure: the pin itself lives in UI state only (never saved, never exported); only keeps and turn-downs are stored.
 */
import { f2ms, fpsValue, layout, type Project } from "../../edit/model";
import { isGuarded, protectedTag, sfxOf, srcFrameAt, usesOf } from "../engine/board";
import { clock, type CueCandidate } from "../engine/cues";
import { clipRange, features } from "../engine/features";
import { NEIGHBOUR_GUARD_MS, type IdeaCtx } from "../engine/ideas";
import { buildContext, detectIntents, type ClipContext, type RankedIntent } from "../engine/context";
import { rankPool, wantedCats, type Candidate } from "../engine/fit";
import { rejectedFor } from "../engine/picks";
import { INTENT_NAME, type Intent, type PickPrefs } from "../engine/palette";
import type { Category } from "../types";

/** Where the cards are for: a pin, or a kept sound's block ("Suggest for this spot"). */
export interface Spot {
  seqF: number;
  kind: "pin" | "block";
  /** The kept sound being re-suggested (block mode): a keep swaps it in place. */
  cueId?: string;
}

export interface SpotPicks {
  spot: Spot;
  /** The clip under the spot (null on a gap). */
  clipId: string | null;
  cue: CueCandidate;
  ctx: ClipContext;
  intents: RankedIntent[];
  pool: Candidate[];
  /** One plain line about the spot ("No footage here…", "near a cut"), or null. */
  note: string | null;
  none: string | null;
}

/** Within this distance of a clip edge, the why-line says "near a cut". */
export const NEAR_CUT_MS = 250;

/** The moment around one timeline frame: the clip under it, the listening context, and any one-line note. */
function spotContext(p: Project, spot: Spot, ctx: IdeaCtx): { at: ReturnType<typeof srcFrameAt>; cue: CueCandidate; c: ClipContext; note: string | null; rejected: Set<string> } {
  const s = sfxOf(p);
  const seqMs = f2ms(spot.seqF, p.seq.fps);
  const at = srcFrameAt(p, spot.seqF);
  const pinCue = (srcMs: number, evidence: string): CueCandidate => ({ srcMs: Math.round(srcMs), type: "manual", score: 0, evidence, hints: [] });
  let cue: CueCandidate;
  let c: ClipContext;
  let note: string | null = null;
  let rejected = new Set<string>();
  if (at) {
    const { clip, media } = at;
    const range = clipRange(p, clip, media);
    const srcMs = f2ms(at.srcF, media.fps);
    cue = pinCue(srcMs, `${spot.kind === "pin" ? "Your pin" : "Where you put it"} at ${clock(srcMs)}`);
    const f = features(ctx.safety(clip.mediaKey), p.segments[clip.mediaKey], ctx.words(clip.mediaKey), p.wordEdits);
    const guardStarts = layout(p).flatMap((x) => (x.item.kind === "clip" && x.item.clip.id !== clip.id && protectedTag(x.item.clip, s) !== null ? [f2ms(x.start, p.seq.fps)] : []));
    const prot = protectedTag(clip, s);
    c = buildContext(f, range, cue, {
      tagNames: clip.tags.map((id) => p.tags.find((t) => t.id === id)?.name ?? "").filter(Boolean),
      guarded: isGuarded(clip, s),
      guardName: prot !== null ? (p.tags.find((t) => t.id === prot)?.name ?? null) : null,
      nearProtected: guardStarts.some((g) => Math.abs(seqMs - g) < NEIGHBOUR_GUARD_MS),
    });
    if (srcMs - range.inMs < NEAR_CUT_MS || range.outMs - srcMs < NEAR_CUT_MS) note = "Near a cut: the sound may spill into the next clip.";
    rejected = rejectedFor(p, clip);
  } else {
    // A gap: nothing to listen to, so the hand falls back to the Big moment palette (the Moment chip still works).
    cue = pinCue(0, `Your pin at ${clock(seqMs)} on the timeline`);
    c = buildContext(null, { inMs: 0, outMs: 4000, markers: [], reactionMs: null }, cue, { tagNames: [], guarded: false, guardName: null, nearProtected: false });
    note = "No footage here, so nothing to match against: showing big-moment and transition sounds.";
  }
  return { at, cue, c, note, rejected };
}

/**
 * "Moment here looks like Hype": after Hayden moves a kept sound, the moment type at its new spot when that differs
 * from where it came from and the sound's category isn't one that moment calls for (null = nothing to say).
 */
export function momentNote(p: Project, q: { category: Category | null }, fromF: number | null, toF: number, ctx: IdeaCtx, prefs: PickPrefs): string | null {
  const top = (f: number) => {
    const r = spotContext(p, { seqF: f, kind: "block" }, ctx);
    return r.at ? (detectIntents(r.c, prefs.words, null)[0] ?? null) : null;
  };
  const now = top(toF);
  if (!now || (q.category && prefs.palette[now.intent].includes(q.category))) return null;
  if (fromF !== null && top(fromF)?.intent === now.intent) return null;
  return `Moment here looks like ${INTENT_NAME[now.intent].split(" / ")[0]}`;
}

/** Picks for one exact timeline frame. `intent` = the Moment Hayden chose for this spot (null = detect). */
export function spotPicks(p: Project, spot: Spot, ctx: IdeaCtx, prefs: PickPrefs, intent: Intent | null = null, skipped: ReadonlySet<string> = new Set()): SpotPicks {
  const s = sfxOf(p);
  const seqMs = f2ms(spot.seqF, p.seq.fps);
  const { at, cue, c, note, rejected } = spotContext(p, spot, ctx);
  const intents = detectIntents(c, prefs.words, intent ?? (at ? null : "big"));
  const fams = new Set(ctx.sounds.filter((x) => rejected.has(x.hash) && x.family).map((x) => x.family));
  if (fams.size) for (const x of ctx.sounds) if (fams.has(x.family)) rejected.add(x.hash);
  for (const h of skipped) rejected.add(h);
  // The sound being re-suggested is already there: never deal it back.
  const current = spot.cueId ? s.cues.find((q) => q.id === spot.cueId) : undefined;
  if (current?.soundHash) rejected.add(current.soundHash);
  const pool = rankPool({ sounds: ctx.sounds.filter((x) => !x.offline), ctx: c, intents, palette: prefs.palette, uses: usesOf(p), seqMs, prefs: ctx.prefs, taste: ctx.taste, rejected, threshold: prefs.threshold });
  const want = wantedCats(c, intents, prefs.palette);
  const none = !ctx.sounds.length ? "Point SFX Board at your sound effects folder first." : pool.length ? null : `None of your sounds fit this spot yet. Tag more sounds as ${want.slice(0, 3).join(" / ") || "a fitting category"} in Settings → SFX Board.`;
  return { spot, clipId: at?.clip.id ?? null, cue, ctx: c, intents, pool, note, none };
}

/** The spot as "0:12.4" on the timeline. */
export const spotTime = (p: Pick<Project, "seq">, seqF: number) => clock((seqF / fpsValue(p.seq.fps)) * 1000);
