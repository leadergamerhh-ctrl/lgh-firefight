/** Mirrors the Rust unit tests (audio_features.rs, game_activity.rs, vad.rs, motion.rs) for the browser port. */
import { describe, expect, it } from "vitest";
import {
  SR, MW, MH, TrackAnalyzer, baseline, shortTerm, detectHits, detectBooms, detectVoice, VAD, frameDiff, edgeDensity,
  motionFromFrames, lanesFrom, greyFromRgba,
} from "./measure";

const tone = (sec: number, hz: number, amp: number) =>
  Float32Array.from({ length: Math.floor(sec * SR) }, (_, i) => amp * Math.sin((2 * Math.PI * hz * i) / SR));

function run(x: Float32Array, chunk = 1000) {
  const a = new TrackAnalyzer();
  for (let i = 0; i < x.length; i += chunk) a.push(x.subarray(i, i + chunk));
  return a.finish();
}

describe("audio features", () => {
  it("levels and frames", () => {
    const f = run(tone(1, 440, 0.5), 777);
    expect(f.db.length).toBe(20);
    expect(f.sub.length).toBe(200);
    expect(f.peaks.length).toBe(100);
    expect(Math.abs(f.db[10]! - -9.03)).toBeLessThan(0.2);
    expect(f.flat[10]!).toBeLessThan(0.1);
    expect(f.peaks[50]!).toBeGreaterThanOrEqual(62);
    expect(f.peaks[50]!).toBeLessThanOrEqual(64);
  });
  it("chunk size does not change the result", () => {
    const x = tone(2, 523, 0.3);
    const a = run(x, 1);
    const b = run(x, 4096);
    expect(Array.from(a.db)).toEqual(Array.from(b.db));
    expect(Array.from(a.sub)).toEqual(Array.from(b.sub));
  });
  it("low band sees rumble, not hiss", () => {
    const lo = run(tone(1, 60, 0.5));
    const hi = run(tone(1, 3000, 0.5));
    expect(lo.lowDb[10]!).toBeGreaterThan(lo.db[10]! - 2);
    expect(hi.lowDb[10]!).toBeLessThan(hi.db[10]! - 20);
  });
  it("baseline follows the quiet level", () => {
    const db = Array.from({ length: 2000 }, (_, i) => (i % 50 < 5 ? -10 : -40));
    expect(Math.abs(baseline(db)[1000]! - -40)).toBeLessThan(1);
    expect(shortTerm(db, 8)[1002]!).toBeGreaterThan(-20);
  });
});

function clicks(sec: number, rate: number) {
  const n = Math.floor(sec * SR);
  let seed = 7;
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    x[i] = ((seed >>> 8) / 16777216 - 0.5) * 0.004;
  }
  const step = Math.floor(SR / rate);
  for (let t = Math.floor(step / 2); t + 600 < n; t += step)
    for (let k = 0; k < 600; k++) x[t + k] = x[t + k]! + 0.6 * Math.exp(-k / 80) * (k % 2 === 0 ? 1 : -1);
  return x;
}

describe("game activity", () => {
  it.each([4, 6, 8, 10])("counts a click train at %i per second within 10%%", (rate) => {
    const f = run(clicks(10, rate));
    const got = detectHits(f.sub, f.db.length).timesMs.length;
    const want = rate * 10;
    expect(Math.abs(got - want)).toBeLessThanOrEqual(want * 0.1 + 1);
  });
  it("a steady tone has no hits", () => {
    const x = Float32Array.from({ length: SR * 3 }, (_, i) => 0.3 * Math.sin(i * 0.2));
    const f = run(x);
    expect(detectHits(f.sub, f.db.length).timesMs).toEqual([]);
  });
  it("rumble is a boom; a short one is not", () => {
    const db = new Array(20).fill(-20);
    const base = new Array(20).fill(-45);
    expect(Array.from(detectBooms(db, new Array(20).fill(-21), base)).every((b) => b === 1)).toBe(true);
    const short = Array.from({ length: 20 }, (_, i) => (i < 4 ? -21 : -60));
    expect(Array.from(detectBooms(db, short, base)).every((b) => b === 0)).toBe(true);
  });
});

describe("voice", () => {
  it("finds the speech window only", () => {
    const x = Float32Array.from({ length: 12 * SR }, (_, i) => {
      const t = i / SR;
      if (t < 4 || t >= 8) return 0;
      const syl = 0.55 + 0.45 * Math.abs(Math.sin(2 * Math.PI * 4 * t));
      let s = 0;
      for (const [k, a] of [[1, 0.5], [4, 0.35], [8, 0.2], [16, 0.1]] as const) s += a * Math.sin(2 * Math.PI * 140 * k * t);
      return 0.3 * syl * s;
    });
    const v = detectVoice(run(x), VAD);
    const sum = (a: Uint8Array) => a.reduce((s, b) => s + b, 0);
    expect(sum(v.subarray(85, 155))).toBeGreaterThan(60);
    expect(sum(v.subarray(0, 70))).toBe(0);
    expect(sum(v.subarray(175))).toBe(0);
  });
  it("builds a lane with the expected shape", () => {
    const f = run(tone(3, 440, 0.2));
    const { lane, peaks } = lanesFrom(2, f);
    expect(lane.index).toBe(2);
    expect(lane.db.length).toBe(60);
    expect(lane.vad.length).toBe(60);
    expect(peaks.length).toBe(300);
  });
});

describe("motion", () => {
  it("diff and edges", () => {
    const a = new Uint8Array(MW * MH).fill(10);
    const b = a.slice();
    expect(frameDiff(a, b)).toBe(0);
    b.fill(14);
    expect(frameDiff(a, b)).toBe(4);
    expect(edgeDensity(a)).toBe(0);
    const stripes = Uint8Array.from({ length: MW * MH }, (_, i) => (Math.floor((i % MW) / 4) % 2 === 0 ? 0 : 255));
    expect(edgeDensity(stripes)).toBeGreaterThan(0.3);
  });
  it("samples, lags and spacing", () => {
    const frames = [0, 50, 50, 200].map((v) => new Uint8Array(MW * MH).fill(v));
    const m = motionFromFrames(frames, [0, 2000, 4000, 6000]);
    expect(m.spacingMs).toBe(2000);
    expect(m.samples.map((s) => s.diff)).toEqual([NaN, 50, 0, 150]);
  });
  it("grey uses limited-range luma", () => {
    const rgba = new Uint8ClampedArray(MW * MH * 4).fill(255);
    expect(greyFromRgba(rgba)[0]).toBe(235);
    expect(greyFromRgba(new Uint8ClampedArray(MW * MH * 4))[0]).toBe(16);
  });
});
