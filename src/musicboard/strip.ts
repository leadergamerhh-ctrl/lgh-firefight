/** Music Board: what goes in the project file (no dependencies, so the project file code can use it). */
import type { MusicPicksRecord, MusicProject } from "./types";

/** The project as saved: hands are screen state, so they're left out, and so is a record that decided nothing. */
export function stripMusicHands<T extends { music?: MusicProject }>(p: T): T {
  const m = p.music;
  if (!m) return p;
  const out: Record<string, MusicPicksRecord> = {};
  let changed = false;
  for (const [id, r] of Object.entries(m.picks)) {
    const rest: MusicPicksRecord = {};
    if (r.rejected?.length) rest.rejected = r.rejected;
    if (r.vibe) rest.vibe = r.vibe;
    if (r.none) rest.none = true;
    if (Object.keys(rest).length) out[id] = r.clipIds ? { ...rest, clipIds: r.clipIds } : rest;
    if (r.hand || !out[id]) changed = true;
  }
  const empty = !m.elims.length && !m.cues.length && !m.trackId && !m.overrides?.length && !Object.keys(out).length;
  if (!changed && !empty) return p;
  const q = { ...p };
  if (empty) delete q.music;
  else q.music = { ...m, picks: out };
  return q;
}
