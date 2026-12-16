import { describe, expect, it } from "vitest";
import { beatsIn, foldBpm, gridOf, musicNote, offsetForDrop, scaleTempo, snapToBar, tapTempo, type MusicAnalysis } from "./music";

/** What the analyser reports for an even song at `bpm` with the first downbeat on beat `down`. */
function song(bpm: number, secs: number, o: Partial<MusicAnalysis> = {}): MusicAnalysis {
  const p = 60000 / bpm;
  const beats: number[] = [];
  for (let t = 250; t < secs * 1000; t += p) beats.push(t);
  const down = o.downbeatIdx ?? 1;
  const bars = beats.map((_, i) => i).filter((i) => i >= down && (i - down) % 4 === 0);
  return { version: 1, durationMs: secs * 1000, bpm, confidence: 0.8, beatsMs: beats, downbeatIdx: down, barsIdx: bars, phrasesIdx: bars.filter((i) => (i - down) % 32 === 0), dropMs: null, energyPerBeat: beats.map(() => 0.5), peaks: [], ...o };
}

describe("Cinematic Open music grid", () => {
  it("uses the measured beats: bars every 4 beats from the downbeat, phrases every 8 bars", () => {
    const a = song(120, 90);
    const g = gridOf(a);
    expect(g.source).toBe("measured");
    expect(g.beatsMs).toEqual(a.beatsMs);
    expect(g.barsIdx.slice(0, 4)).toEqual([1, 5, 9, 13]);
    expect(g.phrasesIdx.slice(0, 2)).toEqual([1, 33]);
  });

  it("tap tempo: needs 4 taps, uses the median of the last 8, ignores one fumble, refuses uneven taps", () => {
    const taps = (bpm: number, n: number, start = 1000) => Array.from({ length: n }, (_, i) => start + (i * 60000) / bpm);
    expect(tapTempo(taps(120, 3))).toBeNull();
    expect(tapTempo(taps(128, 8))).toBeCloseTo(128, 0);
    const fumbled = taps(90, 8);
    fumbled[4]! += 140;
    expect(tapTempo(fumbled)).toBeCloseTo(90, 0);
    expect(tapTempo([0, 300, 1200, 1500, 3000])).toBeNull();
    // Tapping every other beat of a 200 BPM song folds back into range.
    expect(tapTempo(taps(50, 8))).toBeCloseTo(100, 0);
  });

  it("a fixed tempo rebuilds an even grid through Hayden's downbeat; ½× / 2× stay in 60–180", () => {
    const a = song(150, 60, { confidence: 0.2 });
    const g = gridOf(a, { bpm: 75, downbeatMs: 2000 });
    expect(g.source).toBe("fixed");
    expect(g.beatMs).toBeCloseTo(800, 5);
    expect(g.beatsMs).toContain(2000);
    expect(g.beatsMs[g.barsIdx.find((i) => g.beatsMs[i] === 2000)!]).toBe(2000);
    for (let i = 1; i < g.beatsMs.length; i++) expect(g.beatsMs[i]! - g.beatsMs[i - 1]!).toBeCloseTo(800, 0);
    expect(scaleTempo(gridOf(song(150, 30)), 0.5)).toBe(75);
    expect(scaleTempo(gridOf(song(150, 30)), 2)).toBe(150);
    expect(foldBpm(240)).toBe(120);
    expect(foldBpm(0)).toBe(0);
  });

  it("dragging the downbeat moves the bar lines to the nearest beat", () => {
    const a = song(120, 40);
    const g = gridOf(a, { downbeatMs: a.beatsMs[3]! + 40 });
    expect(g.barsIdx[0]! % 4).toBe(3);
    expect(g.barsIdx).toContain(3);
  });

  it("the drop snaps to a bar line, can be dragged or removed, and sets the start offset for the Burst", () => {
    const a = song(120, 90, { dropMs: 32_400 });
    const g = gridOf(a);
    expect(g.barsIdx.map((i) => g.beatsMs[i])).toContain(g.dropMs);
    expect(Math.abs(g.dropMs! - 32_400)).toBeLessThanOrEqual(1000);
    expect(gridOf(a, { dropMs: 48_100 }).dropMs).toBe(snapToBar(g, 48_100));
    expect(gridOf(a, { dropMs: null }).dropMs).toBeNull();
    expect(offsetForDrop(g, 20_000)).toBe(Math.round(g.dropMs! - 20_000));
    expect(offsetForDrop(g, 60_000)).toBe(0);
    expect(offsetForDrop(gridOf(a, { dropMs: null }), 20_000)).toBeNull();
  });

  it("notes: unsure beat, no beat at all, music shorter than the intro", () => {
    expect(musicNote(song(120, 90, { confidence: 0.3 }), {}, 90_000)?.text).toBe("Beat detection unsure, tap the tempo.");
    expect(musicNote(song(120, 90, { confidence: 0.3 }), { bpm: 120 }, 90_000)).toBeNull();
    expect(musicNote(song(120, 90, { beatsMs: [], bpm: 0 }), {}, 90_000)?.tone).toBe("warn");
    expect(musicNote(song(120, 60), {}, 90_000)?.text).toMatch(/fit the music/);
    // Silence: an even 120 BPM grid so Build still works.
    const silent = gridOf(song(120, 30, { beatsMs: [], bpm: 0, barsIdx: [], phrasesIdx: [] }));
    expect(silent.bpm).toBe(120);
    expect(silent.beatsMs.length).toBeGreaterThan(50);
  });

  it("beats in intro time follow the start offset", () => {
    const g = gridOf(song(120, 60));
    expect(beatsIn(g, 10_000, 0, 2000)).toEqual(g.beatsMs.filter((b) => b >= 10_000 && b < 12_000).map((b) => b - 10_000));
  });
});
