/** 2.8: geometry with the SFX lane as one slot in the scrolling audio stack. */
import { describe, expect, it } from "vitest";
import type { TimelineTrack } from "../../edit/model";
import { geo, insertIndexAt, gapY, laneAt, rows, type Geo } from "./geometry";
import { blockAt } from "./sfxLane";

const mk = (n: number): TimelineTrack[] =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, name: `T${i}`, kind: "free", colour: "#fff", height: "M", collapsed: false, include: true, mute: false, solo: false, locked: false, syncLock: false, volumeDb: 0, sources: [] }) as unknown as TimelineTrack);
const G = (h = 600, scrollY = 0, sfx = 0, sfxAt = 0): Geo => ({ ...geo(1200, h, 1, 100, 0, [60, 1], scrollY), sfx, sfxAt });

describe("rows with the SFX lane", () => {
  it("hidden: identical to the layout without the field (nothing else moves)", () => {
    const t = mk(5);
    const a = rows(G(600, 0, 0, 3), t);
    const b = rows({ ...G(600, 0, 0, 0) }, t);
    expect(a).toEqual(b);
    expect(a.sfx).toBeNull();
    expect(a.sfxSlot).toBe(0);
  });

  it("the lane sits among the audio lanes at its slot, in order, with the same gaps, at every position (0–8 tracks)", () => {
    for (let n = 0; n <= 8; n++) {
      const t = mk(n);
      for (let at = 0; at <= n; at++) {
        const R = rows(G(900, 0, 22, at), t);
        expect(R.sfxSlot).toBe(at);
        const ys = [...R.lanes.map((l) => ({ y: l.y, h: l.h, lane: true })), { y: R.sfx!.y, h: R.sfx!.h, lane: false }].sort((x, y) => x.y - y.y);
        // The lane is the (at+1)th row from the top, and rows never overlap.
        expect(ys.findIndex((r) => !r.lane)).toBe(at);
        for (let i = 1; i < ys.length; i++) expect(ys[i]!.y).toBeGreaterThanOrEqual(ys[i - 1]!.y + ys[i - 1]!.h);
        expect(ys[0]!.y).toBe(R.a1);
        // The content height counts the lane.
        const without = rows(G(900, 0, 0, at), t);
        expect(R.contentH).toBe(without.contentH + 22 + 2);
        expect(R.addY).toBe(without.addY + 22 + 2);
      }
    }
  });

  it("a position past the end or below zero is clamped", () => {
    const t = mk(3);
    expect(rows(G(600, 0, 22, 99), t).sfxSlot).toBe(3);
    expect(rows(G(600, 0, 22, -4), t).sfxSlot).toBe(0);
  });

  it("scrolls with the audio tracks (V1 stays pinned) and the scroll limit includes it", () => {
    const t = mk(8);
    const R0 = rows(G(300, 0, 22, 8), t);
    const R1 = rows(G(300, 60, 22, 8), t);
    expect(R1.sfx!.y).toBe(R0.sfx!.y - 60);
    expect(R1.v1).toBe(R0.v1);
    expect(R0.maxScrollY).toBeGreaterThan(rows(G(300, 0, 0, 8), t).maxScrollY);
  });
});

describe("hit-testing across the SFX slot", () => {
  it("insertIndexAt counts the lane as one slot; laneAt never returns an audio lane for a point inside the lane", () => {
    const t = mk(4);
    const R = rows(G(700, 0, 22, 2), t);
    // Above everything / below everything.
    expect(insertIndexAt(R, R.a1)).toBe(0);
    expect(insertIndexAt(R, R.areaBottom)).toBe(5);
    // Combined list: T0, T1, SFX, T2, T3 → 5 slots, gaps 0…5.
    const gaps = [R.lanes[0]!, R.lanes[1]!, { y: R.sfx!.y, h: R.sfx!.h }, R.lanes[2]!, R.lanes[3]!].map((r) => insertIndexAt(R, r.y + r.h - 1));
    expect(gaps).toEqual([1, 2, 3, 4, 5]);
    const inLane = R.sfx!.y + 3;
    expect(laneAt(R, inLane)).toBeNull();
    expect(laneAt(R, R.lanes[2]!.y + 2)!.i).toBe(2);
    // The line is drawn at the top of the slot the index names.
    expect(gapY(R, 2)).toBe(R.sfx!.y - 1);
    expect(gapY(R, 3)).toBe(R.lanes[2]!.y - 1);
    expect(gapY(R, 5)).toBe(R.addY - 1);
    expect(gapY(R, 0)).toBe(R.lanes[0]!.y - 1);
  });

  it("with the lane hidden insertIndexAt is plain 0…n", () => {
    const t = mk(3);
    const R = rows(G(700, 0, 0, 1), t);
    expect(insertIndexAt(R, R.a1)).toBe(0);
    expect(insertIndexAt(R, R.areaBottom)).toBe(3);
  });

  it("a lane at the bottom: the half above its middle is the gap before it, below is the end", () => {
    const t = mk(3);
    const R = rows(G(700, 0, 22, 3), t);
    expect(insertIndexAt(R, R.sfx!.y + 2)).toBe(3);
    expect(insertIndexAt(R, R.sfx!.y + R.sfx!.h - 1)).toBe(4);
  });

  it("blockAt ignores the part of the lane scrolled under the V1 strip or past the bottom", () => {
    const t = mk(8);
    const g = G(300, 0, 22, 0);
    const R = rows({ ...g, scrollY: 40 }, t);
    // Scrolled so the lane is above the audio area: nothing to hit there, even though R.sfx.y is above a1.
    expect(R.sfx!.y + R.sfx!.h).toBeLessThan(R.a1 + 1);
    const hit = blockAt({ ...g, scrollY: 40 }, R, { blocks: [], collapsed: false, sel: null }, 300, R.sfx!.y + 4);
    expect(hit).toBeNull();
  });
});
