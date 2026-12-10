/**
 * Hayden's own audio (§3.2): audio files (music, sound effects, voiceover) and their clips on his tracks. Pure
 * Project → Project. Clips on one track never overlap; a move or trim that would overlap stops at the neighbour.
 */
import { uid, type AudioClip, type AudioFile, type Project } from "../edit/model";
import { tracksOf } from "./trackTable";

export const fpsOf = (p: Project) => p.seq.fps[0] / p.seq.fps[1];
export const clipFrames = (p: Project, c: Pick<AudioClip, "srcInMs" | "srcOutMs">) => Math.max(1, Math.round(((c.srcOutMs - c.srcInMs) / 1000) * fpsOf(p)));
export const clipEnd = (p: Project, c: AudioClip) => c.seqStartFrames + clipFrames(p, c);
const NONE: AudioClip[] = [];
export const clipsOn = (p: Project, trackId: string) => (p.audioClips ?? NONE).filter((c) => c.trackId === trackId).sort((a, b) => a.seqStartFrames - b.seqStartFrames);

/** Adds audio files to the project (once each). */
export function addAudioFiles(p: Project, files: AudioFile[]): Project {
  const have = new Set((p.audioFiles ?? []).map((f) => f.key));
  const add = files.filter((f) => !have.has(f.key));
  return add.length ? { ...p, audioFiles: [...(p.audioFiles ?? []), ...add] } : p;
}

/** First frame ≥ `at` where `frames` fit on the track without overlapping (skipping `ignore`). */
export function freeSpot(p: Project, trackId: string, at: number, frames: number, ignore: Set<string> = new Set()): number {
  let f = Math.max(0, at);
  for (const c of clipsOn(p, trackId)) {
    if (ignore.has(c.id)) continue;
    const e = clipEnd(p, c);
    if (c.seqStartFrames < f + frames && e > f) f = e;
  }
  return f;
}

/** Puts files on a track one after another from `at` (each in the next free spot). Returns the new clip ids. */
export function placeFiles(p: Project, trackId: string, fileKeys: string[], at: number): { p: Project; ids: string[] } {
  const files = new Map((p.audioFiles ?? []).map((f) => [f.key, f]));
  if (!tracksOf(p).some((t) => t.id === trackId && t.kind === "free")) return { p, ids: [] };
  let q = p;
  let f = at;
  const ids: string[] = [];
  for (const k of fileKeys) {
    const file = files.get(k);
    if (!file) continue;
    const c: AudioClip = { id: uid("ac"), trackId, mediaId: k, srcInMs: 0, srcOutMs: file.durationMs, seqStartFrames: 0, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 };
    c.seqStartFrames = freeSpot(q, trackId, f, clipFrames(q, c));
    q = { ...q, audioClips: [...(q.audioClips ?? []), c] };
    f = clipEnd(q, c);
    ids.push(c.id);
  }
  return { p: q, ids };
}

/** Moves clips by `df` frames (and the first onto another free track). Refused (same project) if anything would overlap. */
export function moveClips(p: Project, ids: string[], df: number, toTrack?: string | null): Project {
  const set = new Set(ids);
  const moving = (p.audioClips ?? []).filter((c) => set.has(c.id));
  if (!moving.length) return p;
  const dest = toTrack && tracksOf(p).some((t) => t.id === toTrack && t.kind === "free" && !t.locked) ? toTrack : null;
  const minStart = Math.min(...moving.map((c) => c.seqStartFrames));
  const d = Math.max(-minStart, df);
  if (d === 0 && (!dest || moving.every((c) => c.trackId === dest))) return p;
  const moved = moving.map((c) => ({ ...c, seqStartFrames: c.seqStartFrames + d, trackId: dest && ids.length === 1 ? dest : c.trackId }));
  const rest = (p.audioClips ?? []).filter((c) => !set.has(c.id));
  for (const m of moved) for (const r of rest) if (r.trackId === m.trackId && r.seqStartFrames < clipEnd(p, m) && clipEnd(p, r) > m.seqStartFrames) return p;
  if (tracksOf(p).some((t) => t.locked && moved.some((m) => m.trackId === t.id))) return p;
  return { ...p, audioClips: [...rest, ...moved] };
}

/** Trims a clip edge by `df` frames (in: start later/earlier; out: end), within the file and its neighbours. */
export function trimClip(p: Project, id: string, side: "in" | "out", df: number): Project {
  const c = (p.audioClips ?? []).find((x) => x.id === id);
  const file = c && (p.audioFiles ?? []).find((f) => f.key === c.mediaId);
  if (!c || !file || df === 0) return p;
  const ms = (df / fpsOf(p)) * 1000;
  const minMs = 1000 / fpsOf(p);
  const others = clipsOn(p, c.trackId).filter((x) => x.id !== id);
  let next: AudioClip;
  if (side === "out") {
    let out = Math.min(file.durationMs, Math.max(c.srcInMs + minMs, c.srcOutMs + ms));
    const after = others.find((x) => x.seqStartFrames >= clipEnd(p, c));
    if (after) out = Math.min(out, c.srcInMs + ((after.seqStartFrames - c.seqStartFrames) / fpsOf(p)) * 1000);
    next = { ...c, srcOutMs: out };
  } else {
    let inMs = Math.max(0, Math.min(c.srcOutMs - minMs, c.srcInMs + ms));
    const before = [...others].reverse().find((x) => clipEnd(p, x) <= c.seqStartFrames);
    const lo = before ? clipEnd(p, before) : 0;
    let start = c.seqStartFrames + Math.round(((inMs - c.srcInMs) / 1000) * fpsOf(p));
    if (start < lo) {
      inMs += ((lo - start) / fpsOf(p)) * 1000;
      start = lo;
    }
    next = { ...c, srcInMs: inMs, seqStartFrames: start };
  }
  if (next.srcInMs === c.srcInMs && next.srcOutMs === c.srcOutMs) return p;
  return { ...p, audioClips: (p.audioClips ?? []).map((x) => (x.id === id ? next : x)) };
}

/** Razor: splits the free clips under `frame` (on unlocked tracks, or only `trackIds`). */
export function razorAudio(p: Project, frame: number, trackIds?: string[]): Project {
  const locked = new Set(tracksOf(p).filter((t) => t.locked).map((t) => t.id));
  let changed = false;
  const out = (p.audioClips ?? []).flatMap((c) => {
    if (locked.has(c.trackId) || (trackIds && !trackIds.includes(c.trackId))) return [c];
    if (frame <= c.seqStartFrames || frame >= clipEnd(p, c)) return [c];
    changed = true;
    const cutMs = c.srcInMs + ((frame - c.seqStartFrames) / fpsOf(p)) * 1000;
    return [
      { ...c, srcOutMs: cutMs, fadeOutMs: 0 },
      { ...c, id: uid("ac"), srcInMs: cutMs, seqStartFrames: frame, fadeInMs: 0 },
    ];
  });
  return changed ? { ...p, audioClips: out } : p;
}

export function deleteClips(p: Project, ids: string[]): Project {
  const set = new Set(ids);
  const out = (p.audioClips ?? []).filter((c) => !set.has(c.id));
  return out.length === (p.audioClips ?? []).length ? p : { ...p, audioClips: out };
}

/** Clip gain (−60…+12 dB) and fades (never longer than the clip together). */
export function setClipAudio(p: Project, ids: string[], patch: Partial<Pick<AudioClip, "gainDb" | "fadeInMs" | "fadeOutMs">>): Project {
  const set = new Set(ids);
  let changed = false;
  const out = (p.audioClips ?? []).map((c) => {
    if (!set.has(c.id)) return c;
    const len = c.srcOutMs - c.srcInMs;
    const gainDb = Math.max(-60, Math.min(12, patch.gainDb ?? c.gainDb));
    const fadeInMs = Math.max(0, Math.min(len, patch.fadeInMs ?? c.fadeInMs));
    const fadeOutMs = Math.max(0, Math.min(len - fadeInMs, patch.fadeOutMs ?? c.fadeOutMs));
    if (gainDb === c.gainDb && fadeInMs === c.fadeInMs && fadeOutMs === c.fadeOutMs) return c;
    changed = true;
    return { ...c, gainDb, fadeInMs, fadeOutMs };
  });
  return changed ? { ...p, audioClips: out } : p;
}

/** The free clip at a sequence frame on a track. */
export const clipAt = (p: Project, trackId: string, frame: number) => clipsOn(p, trackId).find((c) => c.seqStartFrames <= frame && clipEnd(p, c) > frame);
