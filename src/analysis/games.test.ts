import { describe, expect, it } from "vitest";
import type { TrackLane } from "../core/types";
import { mergeGames } from "./classify";

function lane(index: number, n: number, loudFrom: number, loudTo: number, hitAt: number[]): TrackLane {
  const db = new Float32Array(n).fill(-40);
  const st = new Float32Array(n).fill(-40);
  for (let i = loudFrom; i < loudTo; i++) {
    db[i] = -10;
    st[i] = -12;
  }
  const hits = new Uint8Array(n);
  for (const h of hitAt) hits[h] = 1;
  return { index, db, lowDb: db.slice(), base: new Float32Array(n).fill(-40), st, vad: new Uint8Array(n), hits, boom: new Uint8Array(n), hitTimes: Float64Array.from(hitAt.map((h) => h * 50)) };
}

describe("several Game tracks", () => {
  it("one Game track is used as it is", () => {
    const a = lane(2, 10, 0, 5, [1]);
    expect(mergeGames([a])).toBe(a);
    expect(mergeGames([])).toBeUndefined();
  });

  it("the merged lane follows whichever game track is loud, with hits from all of them", () => {
    const a = lane(2, 100, 0, 40, [5, 10]);
    const b = lane(4, 100, 60, 100, [70]);
    const m = mergeGames([a, b])!;
    expect(m.st[20]).toBe(-12);
    expect(m.st[80]).toBe(-12);
    expect(m.st[50]).toBe(-40);
    expect([...m.hits].reduce((x, y) => x + y, 0)).toBe(3);
    expect([...m.hitTimes]).toEqual([250, 500, 3500]);
  });
});
