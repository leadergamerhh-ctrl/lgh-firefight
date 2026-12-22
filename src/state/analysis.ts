/** Talks to the classifier worker. One request in flight per recording; the newest settings win. */
import type { AnalysisSettings, Role, Segment } from "../core/types";
import type { WorkerIn, WorkerOut } from "../analysis/worker";

export interface Safety {
  hitTimes: Float64Array;
  /** Talking per 50 ms frame (the voice detector, unpadded). */
  voice: Uint8Array;
  voicePad: Uint8Array;
  active: Uint8Array;
  gameSt: Float32Array | null;
  gameBase: Float32Array | null;
  gameBleed: Uint8Array | null;
  durationMs: number;
  /** Audio streams that couldn't be decoded (kept off the timeline). */
  bad?: number[];
  /** Talking on the mic and the party tracks separately (null: no such track). */
  voiceBy?: { mic: Uint8Array | null; party: Uint8Array | null };
}

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: { segments: Segment[]; safety?: Safety }) => void; reject: (e: Error) => void }>();
const loaded = new Set<string>();

function w(): Worker {
  if (worker) return worker;
  worker = new Worker(new URL("../analysis/worker.ts", import.meta.url), { type: "module" });
  worker.onmessage = (e: MessageEvent<WorkerOut>) => {
    const m = e.data;
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === "error") p.reject(new Error(m.message));
    else if (m.type === "preview") p.resolve({ segments: m.segments });
    else p.resolve({ segments: m.segments, safety: m.safety });
  };
  return worker;
}

export function sendLanes(key: string, buf: ArrayBuffer) {
  w().postMessage({ type: "lanes", key, buf } satisfies WorkerIn, [buf]);
  loaded.add(key);
}

/** Callout: words heard per 50 ms frame, as TALK evidence for this recording's next classifications. */
export function sendTalk(key: string, frames: Uint8Array | null) {
  w().postMessage({ type: "talk", key, frames } satisfies WorkerIn, frames ? [frames.buffer] : []);
}

export const lanesLoaded = (key: string) => loaded.has(key);

export function dropLanes(key: string) {
  loaded.delete(key);
  w().postMessage({ type: "drop", key } satisfies WorkerIn);
}

export function classifyIn(key: string, roles: Role[], settings: AnalysisSettings, fps: number, preview = false): Promise<{ segments: Segment[]; safety?: Safety }> {
  const id = ++seq;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    w().postMessage({ type: "classify", id, key, roles, settings, fps, preview } satisfies WorkerIn);
  });
}
