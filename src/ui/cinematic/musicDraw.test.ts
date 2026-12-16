import { describe, expect, it } from "vitest";
import { gridOf, type MusicAnalysis } from "../../cinematic/music";
import { drawMusic, firstDownbeat, hitTest, tOf, xOf, type MusicView } from "./musicDraw";

const beats = Array.from({ length: 128 }, (_, i) => 250 + i * 500);
const a: MusicAnalysis = { version: 1, durationMs: 64_000, bpm: 120, confidence: 0.9, beatsMs: beats, downbeatIdx: 0, barsIdx: [], phrasesIdx: [], dropMs: 32_250, energyPerBeat: beats.map(() => 0.5), peaks: Array.from({ length: 1280 }, (_, i) => (i % 10) / 10) };
const view = (o: Partial<MusicView> = {}): MusicView => ({ grid: gridOf(a), peaks: a.peaks, offsetMs: 8_000, introMs: 30_000, playheadMs: null, ...o });

describe("music panel canvas", () => {
  it("maps time to x and back", () => {
    expect(xOf(32_000, 64_000, 640)).toBe(320);
    expect(tOf(320, 64_000, 640)).toBe(32_000);
    expect(tOf(-5, 64_000, 640)).toBe(0);
    expect(tOf(9_999, 64_000, 640)).toBe(64_000);
  });
  it("grabs the drop and downbeat flags on the top strip, else the intro window", () => {
    const v = view();
    const w = 640;
    expect(hitTest(v, w, xOf(32_250, 64_000, w) + 3, 6)).toBe("drop");
    expect(hitTest(v, w, xOf(v.grid.beatsMs[firstDownbeat(v.grid)]!, 64_000, w) + 2, 6)).toBe("downbeat");
    expect(hitTest(v, w, xOf(20_000, 64_000, w), 50)).toBe("window");
    // Outside the window, below the flags: nothing to drag (a click seeks).
    expect(hitTest(v, w, xOf(60_000, 64_000, w), 50)).toBeNull();
    // A song without a drop has no drop handle.
    expect(hitTest(view({ grid: gridOf(a, { dropMs: null }) }), w, xOf(32_250, 64_000, w), 6)).not.toBe("drop");
  });
  it("draws without throwing for an empty and a full song", () => {
    const calls: string[] = [];
    const ctx = new Proxy({}, { get: (_t, k) => (k === "measureText" ? () => ({ width: 10 }) : typeof k === "string" && /^(fill|stroke|font|lineWidth|globalAlpha)/.test(k) && !k.endsWith("Rect") && !k.endsWith("Text") && k !== "fill" && k !== "stroke" ? undefined : (...x: unknown[]) => void calls.push(String(k), ...x.map(String).slice(0, 0))), set: () => true }) as unknown as CanvasRenderingContext2D;
    drawMusic(ctx, view({ playheadMs: 10_000 }), 640, 84);
    expect(calls.filter((c) => c === "fillRect").length).toBeGreaterThan(600);
    const empty: MusicAnalysis = { ...a, beatsMs: [], peaks: [], dropMs: null, bpm: 0 };
    expect(() => drawMusic(ctx, { grid: gridOf(empty), peaks: [], offsetMs: 0, introMs: 0, playheadMs: null }, 300, 84)).not.toThrow();
  });
});
