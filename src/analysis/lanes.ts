/**
 * Reads the analysis lanes Rust writes into the cache (lanes.bin): "FFL1", u32 header length, JSON header padded so
 * the data starts 8-aligned, then typed arrays. Every array in the header is [offset from data start, length, type].
 */
import { FRAME_MS, type Lanes, type MotionSample, type TrackLane } from "../core/types";

type Ref = [number, number, "f32" | "u8" | "f64"];
interface Header {
  version: number;
  durationMs: number;
  frameMs: number;
  frames: number;
  tracks: { index: number; error: string | null; db: Ref; lowDb: Ref; base: Ref; st: Ref; vad: Ref; hits: Ref; boom: Ref; hitTimes: Ref }[];
  motion: { samples: Ref; spacingMs: number } | null;
}

export function parseLanes(buf: ArrayBuffer): Lanes {
  const dv = new DataView(buf);
  const magic = String.fromCharCode(dv.getUint8(0), dv.getUint8(1), dv.getUint8(2), dv.getUint8(3));
  if (magic !== "FFL1") throw new Error("Not an Eclipse Slash analysis file");
  const hlen = dv.getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hlen))) as Header;
  if (h.version !== 1) throw new Error(`Analysis version ${h.version} isn't supported; it will be redone.`);
  if (h.frameMs !== FRAME_MS) throw new Error("Unexpected analysis frame size");
  let data = 8 + hlen;
  data = (data + 7) & ~7;
  const view = (r: Ref) => {
    const [off, len, t] = r;
    const o = data + off;
    if (t === "f32") return new Float32Array(buf, o, len);
    if (t === "f64") return new Float64Array(buf, o, len);
    return new Uint8Array(buf, o, len);
  };
  const tracks: TrackLane[] = h.tracks.map((t) => ({
    index: t.index,
    error: t.error,
    db: view(t.db) as Float32Array,
    lowDb: view(t.lowDb) as Float32Array,
    base: view(t.base) as Float32Array,
    st: view(t.st) as Float32Array,
    vad: view(t.vad) as Uint8Array,
    hits: view(t.hits) as Uint8Array,
    boom: view(t.boom) as Uint8Array,
    hitTimes: view(t.hitTimes) as Float64Array,
  }));
  let motion: Lanes["motion"];
  if (h.motion) {
    const f = view(h.motion.samples) as Float32Array;
    const samples: MotionSample[] = [];
    for (let i = 0; i + 2 < f.length; i += 3) samples.push({ tMs: f[i]!, diff: f[i + 1]!, edges: f[i + 2]! });
    motion = { samples, spacingMs: h.motion.spacingMs };
  }
  return { durationMs: h.durationMs, frames: h.frames, tracks, motion };
}

/** Builds lanes.bin bytes (used by tests and the mock backend to mirror Rust's writer). */
export function encodeLanes(l: Lanes): ArrayBuffer {
  const parts: { arr: ArrayBufferView; t: Ref[2] }[] = [];
  let off = 0;
  const add = (arr: Float32Array | Uint8Array | Float64Array, t: Ref[2]): Ref => {
    off = (off + 7) & ~7;
    const r: Ref = [off, arr.length, t];
    parts.push({ arr, t });
    (parts[parts.length - 1] as unknown as { off: number }).off = off;
    off += arr.byteLength;
    return r;
  };
  const tracks = l.tracks.map((t) => ({
    index: t.index,
    error: t.error ?? null,
    db: add(t.db, "f32"),
    lowDb: add(t.lowDb, "f32"),
    base: add(t.base, "f32"),
    st: add(t.st, "f32"),
    vad: add(t.vad, "u8"),
    hits: add(t.hits, "u8"),
    boom: add(t.boom, "u8"),
    hitTimes: add(t.hitTimes, "f64"),
  }));
  let motion: Header["motion"] = null;
  if (l.motion) {
    const f = new Float32Array(l.motion.samples.length * 3);
    l.motion.samples.forEach((s, i) => f.set([s.tMs, s.diff, s.edges], i * 3));
    motion = { samples: add(f, "f32"), spacingMs: l.motion.spacingMs };
  }
  const header: Header = { version: 1, durationMs: l.durationMs, frameMs: FRAME_MS, frames: l.frames, tracks, motion };
  let json = JSON.stringify(header);
  while ((8 + json.length) % 8) json += " ";
  const hb = new TextEncoder().encode(json);
  const out = new ArrayBuffer(8 + hb.length + off + 8);
  const u = new Uint8Array(out);
  u.set([70, 70, 76, 49], 0);
  new DataView(out).setUint32(4, hb.length, true);
  u.set(hb, 8);
  const base = 8 + hb.length;
  for (const p of parts) {
    const o = (p as unknown as { off: number }).off;
    u.set(new Uint8Array(p.arr.buffer, p.arr.byteOffset, p.arr.byteLength), base + o);
  }
  return out;
}
