/// <reference lib="webworker" />
/**
 * The classifier runs here, off the interface thread. Lanes are sent once per recording and kept, so a settings
 * change only re-runs the (fast) classification.
 */
import type { AnalysisSettings, Lanes, Role, Segment } from "../core/types";
import { classify } from "./classify";
import { pickTracks } from "./roles";
import { parseLanes } from "./lanes";

export type WorkerIn =
  | { type: "lanes"; key: string; buf: ArrayBuffer }
  | { type: "classify"; id: number; key: string; roles: Role[]; settings: AnalysisSettings; fps: number; preview?: boolean }
  | { type: "drop"; key: string }
  /** Callout: per-frame "words heard" for a recording (null clears it). Used by every later classify. */
  | { type: "talk"; key: string; frames: Uint8Array | null };

export type WorkerOut =
  | { type: "classified"; id: number; key: string; segments: Segment[]; safety: { hitTimes: Float64Array; voice: Uint8Array; voicePad: Uint8Array; active: Uint8Array; gameSt: Float32Array | null; gameBase: Float32Array | null; gameBleed: Uint8Array | null; durationMs: number; bad: number[]; voiceBy: { mic: Uint8Array | null; party: Uint8Array | null } }; ms: number }
  | { type: "preview"; id: number; key: string; segments: Segment[] }
  | { type: "error"; id: number; key: string; message: string };

const lanes = new Map<string, Lanes>();
const talk = new Map<string, Uint8Array>();
/** Music Board: the same voice activity, his and the party's apart (what ducking listens to). Read only. */
function voiceBy(l: Lanes, roles: Role[]) {
  const pick = pickTracks(roles);
  const of = (at: number[]) => {
    const ts = at.flatMap((i) => (l.tracks[i] && !l.tracks[i]!.error && l.tracks[i]!.vad.length ? [l.tracks[i]!] : []));
    if (!ts.length) return null;
    const out = new Uint8Array(l.frames);
    for (const t of ts) for (let i = 0; i < Math.min(out.length, t.vad.length); i++) if (t.vad[i]) out[i] = 1;
    return out;
  };
  return { mic: of(pick.mic), party: of(pick.party) };
}

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "lanes") {
    try {
      lanes.set(m.key, parseLanes(m.buf));
    } catch (err) {
      ctx.postMessage({ type: "error", id: -1, key: m.key, message: String(err) } satisfies WorkerOut);
    }
    return;
  }
  if (m.type === "drop") {
    lanes.delete(m.key);
    talk.delete(m.key);
    return;
  }
  if (m.type === "talk") {
    if (m.frames) talk.set(m.key, m.frames);
    else talk.delete(m.key);
    return;
  }
  const l = lanes.get(m.key);
  if (!l) {
    ctx.postMessage({ type: "error", id: m.id, key: m.key, message: "Analysis isn't loaded for this recording yet." } satisfies WorkerOut);
    return;
  }
  const t0 = performance.now();
  try {
    const r = classify(l, m.roles, m.settings, m.fps, talk.get(m.key));
    if (m.preview) {
      ctx.postMessage({ type: "preview", id: m.id, key: m.key, segments: r.segments } satisfies WorkerOut);
      return;
    }
    const f = r.frames;
    const out: WorkerOut = {
      type: "classified",
      id: m.id,
      key: m.key,
      segments: r.segments,
      safety: { hitTimes: new Float64Array(f.hitTimes), voice: f.voice, voicePad: f.voicePad, active: f.active, gameSt: f.game ? new Float32Array(f.game.st) : null, gameBase: f.game ? new Float32Array(f.game.base) : null, gameBleed: f.game ? new Uint8Array(f.game.bleed) : null, durationMs: l.durationMs, bad: l.tracks.flatMap((t, i) => (t.error ? [i] : [])), voiceBy: voiceBy(l, m.roles) },
      ms: performance.now() - t0,
    };
    ctx.postMessage(out, [out.safety.voice.buffer, out.safety.voicePad.buffer, out.safety.active.buffer, out.safety.hitTimes.buffer, ...(out.safety.gameSt ? [out.safety.gameSt.buffer, out.safety.gameBase!.buffer, out.safety.gameBleed!.buffer] : [])]);
  } catch (err) {
    ctx.postMessage({ type: "error", id: m.id, key: m.key, message: String(err) } satisfies WorkerOut);
  }
};
