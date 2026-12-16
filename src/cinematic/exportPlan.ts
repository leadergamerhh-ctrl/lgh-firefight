/**
 * Getting the intro out (§B9), the pure part: where each shot sits in frames, in the Cinematic Open sequence and on
 * the main timeline. Shots from recordings that are offline or no longer in the project are left out and listed.
 * The intro stays a plan in `project.cinematic` until Hayden presses Send to timeline (one undo step).
 */
import { fpsValue, layout, type Clip, type Fps, type Media, type Project } from "../edit/model";
import type { Label } from "../core/types";
import type { Assembly, Slot } from "./assemble";
import type { IntroVersion } from "./types";

export const CARD_NAME: Record<string, string> = { bumper: "LGH bumper", recap: "Recap card", time: "Time card", location: "Location", title: "Episode title", end: "End card" };

export interface PlacedShot {
  slot: Slot;
  media: Media;
  /** Sequence frames (the project's sequence rate). */
  seqIn: number;
  seqOut: number;
  /** Source frames (the recording's own rate); outF − inF = sequence length × speed (rate-converted). */
  inF: number;
  outF: number;
  speed: number;
}

export interface IntroPlan {
  fps: Fps;
  lengthF: number;
  shots: PlacedShot[];
  /** Recordings left out because they're offline or gone. */
  offline: string[];
}

export const msToF = (ms: number, fps: Fps) => Math.round((ms / 1000) * fpsValue(fps));

export function planIntro(p: Project, built: Assembly, offline: ReadonlySet<string> = new Set()): IntroPlan {
  const fps = p.seq.fps;
  const byKey = new Map(p.media.map((m) => [m.key, m]));
  const shots: PlacedShot[] = [];
  const left = new Set<string>();
  for (const s of built.slots) {
    if (!s.src) continue;
    const m = byKey.get(s.src.mediaKey);
    if (!m || offline.has(s.src.mediaKey)) {
      left.add(m?.name ?? s.src.mediaKey);
      continue;
    }
    const seqIn = msToF(s.startMs, fps);
    const seqOut = Math.max(seqIn + 1, msToF(s.endMs, fps));
    const durF = Math.max(1, Math.round((m.durationMs / 1000) * fpsValue(m.fps)));
    const want = Math.max(1, Math.round(((seqOut - seqIn) * s.speed * fpsValue(m.fps)) / fpsValue(fps)));
    const inF = Math.max(0, Math.min(durF - want, msToF(s.src.inMs, m.fps)));
    shots.push({ slot: s, media: m, seqIn, seqOut, inF, outF: Math.min(durF, inF + want), speed: s.speed });
  }
  return { fps, lengthF: msToF(built.lengthMs, fps), shots, offline: [...left] };
}

/** The label a shot gets on the main timeline: the analysis segment it starts in (Unsure when there's none). */
function labelAt(p: Project, mediaKey: string, ms: number): Label {
  return p.segments[mediaKey]?.find((g) => g.startMs <= ms && g.endMs > ms)?.label ?? "UNSURE";
}

/** True when the main timeline holds clips from an earlier Send to timeline. */
export const hasIntroOnTimeline = (p: Project) => p.seq.items.some((i) => i.kind === "clip" && i.clip.intro);

/**
 * The intro as main-timeline clips, in order. The main timeline has no speed change, so a slow-motion shot goes in
 * at normal speed for its slot's length (the Cinematic Open sequence for Premiere keeps the slow motion).
 */
export function introClips(p: Project, v: IntroVersion, offline: ReadonlySet<string> = new Set()): { clips: Clip[]; slowed: number; offline: string[] } {
  if (!v.built) return { clips: [], slowed: 0, offline: [] };
  const plan = planIntro(p, v.built, offline);
  let slowed = 0;
  const clips = plan.shots.map((s, i): Clip => {
    if (s.speed !== 1) slowed++;
    const len = Math.max(1, Math.round(((s.seqOut - s.seqIn) * fpsValue(s.media.fps)) / fpsValue(plan.fps)));
    const durF = Math.max(1, Math.round((s.media.durationMs / 1000) * fpsValue(s.media.fps)));
    const inF = Math.max(0, Math.min(s.inF, durF - len));
    return {
      id: `ci${Date.now().toString(36)}${i.toString(36)}${Math.random().toString(36).slice(2, 5)}`,
      mediaKey: s.media.key,
      segId: null,
      label: labelAt(p, s.media.key, s.slot.src!.inMs),
      reaction: false,
      inF,
      outF: Math.min(durF, inF + len),
      tags: [],
      note: `Cinematic Open · ${v.name}${s.slot.role ? ` · ${s.slot.role}` : ""}`,
      touched: true,
      locked: false,
      auto: false,
      rejected: false,
      starred: false,
      later: false,
      intro: v.id,
    };
  });
  return { clips, slowed, offline: plan.offline };
}

/** Removes every clip an earlier Send to timeline put there (ripple: nothing is left behind). */
export function withoutIntro(p: Project): Project {
  return { ...p, seq: { ...p.seq, items: p.seq.items.filter((i) => !(i.kind === "clip" && i.clip.intro)) } };
}

/** The frame on the main timeline where the earlier intro started (so a replacement goes back in the same place). */
export function introStartFrame(p: Project): number | null {
  const x = layout(p).find((l) => l.item.kind === "clip" && l.item.clip.intro);
  return x ? x.start : null;
}
