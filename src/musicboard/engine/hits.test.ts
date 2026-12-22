import { describe, expect, it } from "vitest";
import { analysisOf, barAt, beatAt, SONG_SPECS, type SongSpec } from "../songs.fixture";
import { hitMap, nearestOf } from "./hits";

const spec: SongSpec = { ...SONG_SPECS.find((s) => s.name.startsWith("epic_build"))!, first: 200 };
const a = analysisOf(spec);

describe("hit map", () => {
  it("keeps the measured bars, phrases, hits and drop", () => {
    const m = hitMap(a);
    expect(m.bars[3]).toBeCloseTo(barAt(spec, 3), 0);
    expect(m.phrases[1]).toBeCloseTo(barAt(spec, 8), 0);
    expect(m.drop).toBeCloseTo(barAt(spec, 32), 0);
    expect(m.hits.filter((h) => h.kind === "drop")).toHaveLength(1);
    expect(m.hits.every((h, i) => i === 0 || h.ms >= m.hits[i - 1]!.ms)).toBe(true);
    expect(m.unsure).toBe(false);
  });
  it("his dragged drop wins and goes to a bar line; no drop means none", () => {
    const m = hitMap(a, { dropMs: barAt(spec, 20) + 90 });
    expect(m.drop).toBeCloseTo(barAt(spec, 20), 0);
    expect(m.hits.filter((h) => h.kind === "drop").map((h) => h.ms)).toEqual([m.drop]);
    expect(hitMap(a, { dropMs: null }).hits.some((h) => h.kind === "drop")).toBe(false);
  });
  it("his downbeat moves the bar lines, and which hits are downbeats", () => {
    const m = hitMap(a, { downbeatMs: beatAt(spec, 2) });
    expect(nearestOf(m.bars, beatAt(spec, 6))).toBeCloseTo(beatAt(spec, 6), 0);
    expect(m.hits.find((h) => Math.abs(h.ms - beatAt(spec, 6)) < 1)?.kind).toBe("downbeat");
    expect(m.hits.find((h) => Math.abs(h.ms - beatAt(spec, 4)) < 1)?.kind).toBe("accent");
  });
  it("a tapped tempo makes an unsure song usable, with weak hits where nothing was measured", () => {
    const odd = analysisOf({ ...spec, confidence: 0.1 });
    expect(hitMap(odd).unsure).toBe(true);
    const m = hitMap(odd, { bpm: 150, downbeatMs: 200 });
    expect(m.unsure).toBe(false);
    expect(m.hits.filter((h) => h.strength <= 0.4).length).toBeGreaterThan(50);
  });
  it("an analysis from before Music Board (no hits) still gives bars and its drop", () => {
    const old = { ...a, hitsMs: undefined, stopsMs: undefined };
    const m = hitMap(old);
    expect(m.hits.map((h) => h.kind)).toEqual(["drop"]);
    expect(m.bars.length).toBeGreaterThan(30);
  });
  it("cut-outs are kept as stops", () => {
    const q = SONG_SPECS.find((s) => s.stopBars)!;
    const m = hitMap(analysisOf(q));
    expect(m.stops).toHaveLength(q.stopBars!.length);
    expect(m.hits.filter((h) => h.kind === "stop")).toHaveLength(q.stopBars!.length);
  });
});
