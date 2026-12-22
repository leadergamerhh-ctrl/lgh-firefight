/// <reference lib="webworker" />
/** Ranks a music library for a range off the interface thread. Hit maps are sent once per song and kept here. */
import type { HitMap } from "./hits";
import { rankSongs, type FitInput, type FitSong, type RankOut } from "./fit";

export type PoolIn = { type: "maps"; maps: [string, HitMap][] } | { type: "rank"; id: number; songs: FitSong[]; input: FitInput };
export type PoolOut = { id: number; r: RankOut | null; error?: string };

const maps = new Map<string, HitMap>();
const ctx = self as unknown as DedicatedWorkerGlobalScope;
ctx.onmessage = (e: MessageEvent<PoolIn>) => {
  const m = e.data;
  if (m.type === "maps") {
    for (const [h, x] of m.maps) maps.set(h, x);
    return;
  }
  try {
    ctx.postMessage({ id: m.id, r: rankSongs(m.songs, (s) => maps.get(s.hash) ?? null, m.input) } satisfies PoolOut);
  } catch (err) {
    ctx.postMessage({ id: m.id, r: null, error: String(err) } satisfies PoolOut);
  }
};
