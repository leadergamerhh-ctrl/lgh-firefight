/** The page's side of the ranking worker (see pool.worker.ts). Sends each song's hit map once. */
import type { Song } from "../types";
import type { FitInput, FitSong, RankOut } from "./fit";
import type { HitMap } from "./hits";
import type { PoolIn, PoolOut } from "./pool.worker";

let worker: Worker | null = null;
let seq = 0;
const waiting = new Map<number, { ok: (r: RankOut) => void; no: (e: Error) => void }>();
const sent = new Map<string, HitMap>();

function w(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("./pool.worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<PoolOut>) => {
    const p = waiting.get(e.data.id);
    waiting.delete(e.data.id);
    if (e.data.r) p?.ok(e.data.r);
    else p?.no(new Error(e.data.error ?? "ranking failed"));
  };
  worker.onerror = (e) => {
    for (const p of waiting.values()) p.no(new Error(e.message));
    waiting.clear();
  };
  return worker;
}

const lean = (s: Song): FitSong => ({ hash: s.hash, name: s.name, moods: s.moods, bpm: s.fix.bpm ?? s.bpm, confidence: s.confidence, energy: s.energy, artist: s.artist, folderId: s.folderId, subdirs: s.subdirs, vocals: s.vocals, favourite: s.favourite, never: s.never, offline: s.offline, measured: s.measured, unsure: s.unsure, fix: s.fix });

export function rankInWorker(songs: readonly Song[], mapOf: (s: Song) => HitMap | null, input: FitInput): Promise<RankOut> {
  const fresh: [string, HitMap][] = [];
  for (const s of songs) {
    const m = mapOf(s);
    if (m && sent.get(s.hash) !== m) {
      sent.set(s.hash, m);
      fresh.push([s.hash, m]);
    }
  }
  if (fresh.length) w().postMessage({ type: "maps", maps: fresh } satisfies PoolIn);
  const id = ++seq;
  return new Promise((ok, no) => {
    waiting.set(id, { ok, no });
    w().postMessage({ type: "rank", id, songs: songs.map(lean), input } satisfies PoolIn);
  });
}
