/** Swipe Picks: what goes in the project file (no dependencies, so the project file code can use it). */
import type { ClipPicksRecord, SfxProject } from "../types";

/** The project as saved: hands are screen state, so they're left out (rejected sounds and the moment stay). */
export function stripHands<T extends { sfx?: SfxProject }>(p: T): T {
  const picks = p.sfx?.picks;
  if (!picks || !Object.values(picks).some((r) => r.hand)) return p;
  const out: Record<string, ClipPicksRecord> = {};
  for (const [id, r] of Object.entries(picks)) {
    const rest: ClipPicksRecord = {};
    if (r.rejected?.length) rest.rejected = r.rejected;
    if (r.intent) rest.intent = r.intent;
    if (Object.keys(rest).length) out[id] = rest;
  }
  const sfx: SfxProject = { ...p.sfx! };
  if (Object.keys(out).length) sfx.picks = out;
  else delete sfx.picks;
  return { ...p, sfx };
}
