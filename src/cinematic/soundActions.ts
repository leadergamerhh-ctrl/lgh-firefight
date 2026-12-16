/**
 * Intro sound design (§B10) on the open project: the points and live ideas for the active version, and Hayden's
 * decisions on them. Every decision is one undo step and one log line, and teaches SFX Board's taste model, exactly
 * like a decision on a funny clip. Nothing here runs without his click or key press.
 */
import { useMemo } from "react";
import { f2ms, type Project } from "../edit/model";
import { sfxOf } from "../sfxboard/engine/board";
import { clock } from "../sfxboard/engine/cues";
import type { Idea } from "../sfxboard/engine/suggest";
import { rememberDecision, sfxPrefs, useSfx } from "../sfxboard/store";
import { CATEGORY_NAME, REJECT_REASON, type RejectReason } from "../sfxboard/types";
import { edit, useApp } from "../state/store";
import type { Slot } from "./assemble";
import { myStyles } from "./commands";
import { activeOf, gridFor, styleById, withVersion } from "./intro";
import { useMusic } from "./musicStore";
import { tagIds } from "./roles";
import { cueFromIdea, decide, ideasForPoint, INTRO_CUE_NAME, introPoints, undecide, updateCue, type IntroCue, type IntroPoint, type IntroSound } from "./sound";
import type { IntroVersion } from "./types";

/** The tags of the timeline clips a slot's footage comes from (for the Funny / protected rules). */
function tagsOf(p: Project, s: Slot): number[] {
  if (!s.src) return [];
  const src = s.src;
  const out = new Set<number>();
  for (const it of p.seq.items) {
    if (it.kind !== "clip" || it.clip.mediaKey !== src.mediaKey) continue;
    const m = p.media.find((x) => x.key === src.mediaKey);
    if (!m) continue;
    const a = f2ms(it.clip.inF, m.fps);
    const b = f2ms(it.clip.outF, m.fps);
    if (a < src.outMs && b > src.inMs) for (const t of it.clip.tags) out.add(t);
  }
  return [...out];
}

export function pointsFor(p: Project, v: IntroVersion, analyses: Parameters<typeof gridFor>[1]): IntroPoint[] {
  const built = v.built;
  if (!built) return [];
  const g = gridFor(v, analyses);
  const bars = g.grid.barsIdx.map((i) => g.grid.beatsMs[i]!);
  const barMs = bars.length > 1 ? bars[1]! - bars[0]! : null;
  const dropMs = v.music && g.analysis && g.grid.dropMs !== null ? g.grid.dropMs - g.offsetMs : null;
  const ids = tagIds(p);
  const sfx = sfxOf(p);
  const protectedTags = new Set([...sfx.protectedTags, ...[ids.cinematic, ids.emotional].filter((x): x is number => x !== null)]);
  const funnyTags = new Set([sfx.funnyTag, ids.funny].filter((x): x is number => x !== null));
  return introPoints(built, styleById(v.styleId, myStyles()), {
    dropMs,
    barMs,
    funny: (s) => tagsOf(p, s).some((t) => funnyTags.has(t)),
    guarded: (s) => tagsOf(p, s).some((t) => protectedTags.has(t)),
  });
}

export interface PointView {
  point: IntroPoint;
  /** The approved / clean decision here, if any. */
  decided: IntroCue | null;
  ideas: Idea[];
}

/** Points and ideas for the active intro (recomputed only when the version, library or taste change). */
export function useIntroSound(): { views: PointView[]; library: boolean } {
  const p = useApp((s) => s.h?.present ?? null);
  const settings = useApp((s) => s.settings.sfxBoard);
  const analyses = useMusic((s) => s.analyses);
  const sounds = useSfx((s) => s.sounds);
  const taste = useSfx((s) => s.taste);
  const v = activeOf(p);
  return useMemo(() => {
    const library = sounds.length > 0;
    if (!p || !v?.built) return { views: [], library };
    const ctx = { sounds, prefs: sfxPrefs(), taste };
    const views = pointsFor(p, v, analyses).map((point) => {
      const decided = (v.sound?.cues ?? []).find((q) => q.pointKey === point.key && (q.status === "approved" || q.status === "clean")) ?? null;
      return { point, decided, ideas: decided || !library ? [] : ideasForPoint(v.built!, v.sound, point, ctx) };
    });
    return { views, library };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [p?.cinematic, p?.seq.items, p?.tags, p?.sfx, analyses, sounds, taste, settings]);
}

const log = (p: Project, what: string): Project => ({ ...p, log: [...p.log.slice(-999), { at: Date.now(), what }] });

function change(f: (s: IntroSound | undefined) => IntroSound, label: string, what: string): boolean {
  return edit((p) => {
    const v = activeOf(p);
    if (!v) return p;
    return log({ ...p, cinematic: withVersion(p.cinematic, { ...v, sound: f(v.sound) }) }, what);
  }, label);
}

const teach = (_point: IntroPoint, idea: Idea | null, status: "approved" | "rejected" | "clean", reason?: RejectReason) =>
  rememberDecision({ hash: idea?.sound.hash ?? null, family: idea?.sound.family ?? null, category: idea?.sound.category ?? null, momentType: "intro", status, reason });

export function approveIntroIdea(point: IntroPoint, idea: Idea): boolean {
  const ok = change((s) => decide(s, cueFromIdea(point, idea, "approved", Date.now())), `Intro sound: approve "${idea.sound.name}"`, `Cinematic Open: approved "${idea.sound.name}" (${CATEGORY_NAME[idea.sound.category]}) at ${clock(point.atMs)} — ${INTRO_CUE_NAME[point.kind]}`);
  if (ok) teach(point, idea, "approved");
  return ok;
}

export function rejectIntroIdea(point: IntroPoint, idea: Idea, reason: RejectReason): boolean {
  const ok = change((s) => decide(s, cueFromIdea(point, idea, "rejected", Date.now(), reason)), `Intro sound: turn down "${idea.sound.name}"`, `Cinematic Open: turned down "${idea.sound.name}" at ${clock(point.atMs)} (${REJECT_REASON[reason]})`);
  if (ok) teach(point, idea, "rejected", reason);
  return ok;
}

export function leaveIntroClean(point: IntroPoint): boolean {
  const ok = change((s) => decide(s, cueFromIdea(point, null, "clean", Date.now())), "Intro sound: leave it clean", `Cinematic Open: left ${INTRO_CUE_NAME[point.kind].toLowerCase()} at ${clock(point.atMs)} clean`);
  if (ok) teach(point, null, "clean");
  return ok;
}

export const undoIntroDecision = (cueId: string) => change((s) => undecide(s, cueId), "Intro sound: back to ideas", "Cinematic Open: a sound decision was taken back");
export const nudgeIntroCue = (cueId: string, ms: number) => change((s) => updateCue(s, cueId, (q) => ({ ...q, offsetMs: q.offsetMs + ms })), "Intro sound: nudge", `Cinematic Open: nudged a sound ${ms > 0 ? "+" : ""}${ms} ms`);
export const setIntroCueGain = (cueId: string, db: number) => change((s) => updateCue(s, cueId, (q) => ({ ...q, gainDb: Math.max(-24, Math.min(6, db)) })), "Intro sound: level", `Cinematic Open: sound level ${db} dB`);
