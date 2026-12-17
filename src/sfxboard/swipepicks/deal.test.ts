import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { Category, PicksHand } from "../types";
import { dealInitial, keepSlot, replaceSlot, reroll, resolveHand, SEEN_ALL, seenCount, skipSlot, unkeepSlot, type Dealable } from "./deal";
import { dirOf, fromClipAct, soundDirs } from "./directions";
import { DEFAULT_PICK_PREFS } from "../engine/palette";

const card = (hash: string, category: Category, family = hash): Dealable => ({ sound: { hash, family, category } });
/** A pool, best first: fail sounds lead, with two trombones of one family. */
const POOL: Dealable[] = [
  card("trombone1", "fail", "trombone"),
  card("trombone2", "fail", "trombone"),
  card("womp", "fail"),
  card("scratch", "stop"),
  card("buzzer", "fail"),
  card("bonk", "comedy"),
  card("freeze", "stop"),
  card("boing", "comedy"),
];
const hashes = (h: PicksHand) => h.slots.map((s) => s.hash);

describe("Swipe Picks: dealing", () => {
  it("deals the best three, one per family, from at least two categories", () => {
    const h = dealInitial(POOL, 3, 0);
    // trombone2 shares trombone1's family; the third card would be another fail, so a stop sound comes in instead.
    expect(hashes(h)).toEqual(["trombone1", "womp", "scratch"]);
    expect(h.seen).toEqual(["trombone1", "womp", "scratch"]);
    expect(dealInitial(POOL, 3, 0)).toEqual(h);
  });

  it("deals fewer cards when fewer fit, and never pads the hand", () => {
    const h = dealInitial([card("a", "fail"), card("b", "fail", "a")], 3, 0);
    expect(hashes(h)).toEqual(["a", null, null]);
    expect(hashes(dealInitial([], 3, 0))).toEqual([null, null, null]);
  });

  it("replace fills the same slot and leaves the others where they are; the sound and its family never come back", () => {
    const h0 = dealInitial(POOL, 3, 0);
    const h1 = replaceSlot(h0, 0, POOL);
    expect(h1.slots[1]).toEqual(h0.slots[1]);
    expect(h1.slots[2]).toEqual(h0.slots[2]);
    expect(h1.slots[0]!.hash).toBe("buzzer");
    let h = h1;
    for (let i = 0; i < 10; i++) {
      h = replaceSlot(h, 1, POOL.filter((c) => c.sound.family !== "trombone"));
      expect(hashes(h)).not.toContain("trombone1");
      expect(hashes(h)).not.toContain("trombone2");
    }
  });

  it("a slot with nothing fitting left says so (empty), it doesn't repeat a card on the table", () => {
    const pool = [card("a", "fail"), card("b", "stop"), card("c", "comedy")];
    const h = replaceSlot(dealInitial(pool, 3, 0), 0, pool);
    expect(hashes(h)).toEqual([null, "b", "c"]);
  });

  it("re-roll keeps the kept cards and replaces the rest with sounds not seen yet", () => {
    let h = dealInitial(POOL, 3, 0);
    h = keepSlot(h, 1, "q1");
    const r = reroll(h, POOL);
    expect(r.slots[1]).toEqual({ hash: "womp", cueId: "q1" });
    for (const i of [0, 2]) expect(h.seen).not.toContain(r.slots[i]!.hash);
    expect(r.rerolls).toBe(1);
    expect(r.note).toBeNull();
  });

  it("when every fitting sound has been seen, re-roll starts again from the best and says so", () => {
    let h = dealInitial(POOL, 3, 0);
    const shown = new Set(h.seen);
    for (let i = 0; i < 6 && h.note === null; i++) {
      h = reroll(h, POOL);
      if (h.note === null) for (const x of hashes(h)) expect(shown.has(x!)).toBe(false);
      for (const x of hashes(h)) if (x) shown.add(x);
    }
    expect(h.note).toBe(SEEN_ALL);
    expect(hashes(h).filter(Boolean).length).toBeGreaterThan(0);
  });

  it("skip swaps the card without turning it down: it can come back once everything was seen", () => {
    const pool = [card("a", "fail"), card("b", "stop"), card("c", "comedy"), card("d", "fail")];
    let h = dealInitial(pool, 3, 0);
    h = skipSlot(h, 0, pool);
    expect(hashes(h)).toEqual(["d", "b", "c"]);
    expect(h.skipped).toEqual(["a"]);
    h = skipSlot(h, 0, pool);
    expect(hashes(h)).toEqual(["a", "b", "c"]);
    expect(h.note).toBe(SEEN_ALL);
  });

  it("skip with nothing else fitting leaves the card where it is (never empties a slot)", () => {
    const pool = [card("a", "fail"), card("b", "stop"), card("c", "comedy")];
    const h = dealInitial(pool, 3, 0);
    expect(skipSlot(h, 1, pool)).toBe(h);
  });

  it("keep and its undo only touch their own slot; kept cards can't be replaced or skipped", () => {
    const h = keepSlot(dealInitial(POOL, 3, 0), 2, "q9");
    expect(replaceSlot(h, 2, POOL)).toBe(h);
    expect(skipSlot(h, 2, POOL)).toBe(h);
    expect(unkeepSlot(h, 2).slots[2]).toEqual({ hash: "scratch" });
  });

  it("resolve: a pending card that stopped fitting is re-dealt, a kept card whose cue is gone is pending again", () => {
    let h = keepSlot(dealInitial(POOL, 3, 0), 0, "q1");
    h = resolveHand(h, POOL.filter((c) => c.sound.hash !== "womp"), 3, 0, new Set(["q1"]));
    expect(h.slots[0]).toEqual({ hash: "trombone1", cueId: "q1" });
    expect(h.slots[1]!.hash).not.toBe("womp");
    const back = resolveHand(h, POOL, 3, 0, new Set());
    expect(back.slots[0]).toEqual({ hash: "trombone1" });
    // A different moment deals a fresh hand.
    expect(resolveHand(h, POOL, 3, 1, new Set(["q1"])).cueIdx).toBe(1);
  });

  it("counts what he has seen out of every fitting sound", () => {
    const h = replaceSlot(dealInitial(POOL, 3, 0), 0, POOL);
    const pool = POOL.filter((c) => c.sound.family !== "trombone");
    expect(seenCount(h, pool)).toEqual({ seen: 4, total: 7 });
  });
});

describe("Swipe Picks: properties", () => {
  const cats: Category[] = ["fail", "stop", "comedy", "reaction", "impact"];
  const poolArb = fc.array(fc.record({ fam: fc.integer({ min: 0, max: 12 }), cat: fc.constantFrom(...cats) }), { maxLength: 30 }).map((xs) => xs.map((x, i) => card(`s${i}`, x.cat, `f${x.fam}`)));
  const opArb = fc.array(fc.record({ op: fc.constantFrom("replace", "skip", "reroll", "keep", "unkeep"), i: fc.integer({ min: 0, max: 2 }) }), { maxLength: 40 });

  it("random swipes: no duplicate sound or family in a hand, replaced sounds never come back, only keep approves", () => {
    fc.assert(
      fc.property(poolArb, opArb, (pool0, ops) => {
        let pool = pool0;
        let h = dealInitial(pool, 3, 0);
        const replaced = new Set<string>();
        let keeps = 0;
        let n = 0;
        const famOf = new Map(pool0.map((c) => [c.sound.hash, c.sound.family]));
        for (const { op, i } of ops) {
          const before = h;
          if (op === "replace") {
            const gone = h.slots[i]?.cueId ? null : h.slots[i]?.hash;
            h = replaceSlot(h, i, pool);
            if (gone) {
              replaced.add(gone);
              // The project drops it (and its family) from the pool from now on.
              pool = pool.filter((c) => c.sound.family !== famOf.get(gone));
            }
          } else if (op === "skip") h = skipSlot(h, i, pool);
          else if (op === "reroll") h = reroll(h, pool);
          else if (op === "keep") {
            const k = keepSlot(h, i, `q${n++}`);
            if (k !== h) keeps++;
            h = k;
          } else h = unkeepSlot(h, i);
          const on = h.slots.flatMap((s) => (s.hash ? [s.hash] : []));
          expect(new Set(on).size).toBe(on.length);
          const fams = on.map((x) => famOf.get(x));
          expect(new Set(fams).size).toBe(fams.length);
          for (const x of on) if (!before.slots.some((s) => s.hash === x)) expect(replaced.has(x)).toBe(false);
          // Only keep makes a kept slot.
          if (op !== "keep") expect(h.slots.filter((s) => s.cueId).length).toBeLessThanOrEqual(before.slots.filter((s) => s.cueId).length);
        }
        expect(h.slots.filter((s) => s.cueId).length).toBeLessThanOrEqual(keeps);
      }),
      { numRuns: 300 },
    );
  });

  it("re-roll never re-deals a seen sound until the pool is exhausted", () => {
    fc.assert(
      fc.property(poolArb, fc.integer({ min: 1, max: 8 }), (pool, rolls) => {
        let h = dealInitial(pool, 3, 0);
        for (let r = 0; r < rolls; r++) {
          const seen = new Set(h.seen);
          const kept = new Set(h.slots.filter((s) => s.cueId).map((s) => s.hash));
          h = reroll(h, pool);
          if (h.note === null) for (const s of h.slots) if (s.hash && !kept.has(s.hash)) expect(seen.has(s.hash)).toBe(false);
        }
      }),
      { numRuns: 300 },
    );
  });

  it("deals within a frame (16 ms) from a 5,000-sound pool", () => {
    const pool = Array.from({ length: 5000 }, (_, i) => card(`s${i}`, cats[i % cats.length]!, `f${i % 900}`));
    let h = dealInitial(pool, 3, 0);
    const t = performance.now();
    for (let i = 0; i < 20; i++) h = i % 2 ? reroll(h, pool) : replaceSlot(h, i % 3, pool);
    expect((performance.now() - t) / 20).toBeLessThan(16);
  });
});

describe("Swipe Picks: directions", () => {
  it("follows the clip swipe directions by default (keep → keep, cut → replace, star → keep + ★, later → skip)", () => {
    expect(soundDirs(DEFAULT_PICK_PREFS, { right: "keep", left: "cut", up: "star", down: "later" })).toEqual({ right: "keep", left: "replace", up: "star", down: "skip" });
    // Hayden swapped them in 2.4: cut is right, keep is left.
    expect(soundDirs(DEFAULT_PICK_PREFS, { right: "cut", left: "keep", up: 3, down: "later" })).toEqual({ right: "replace", left: "keep", up: "skip", down: "skip" });
    expect(fromClipAct(4)).toBe("skip");
  });

  it("uses the separate sound directions when 'Use my clip swipe directions' is off", () => {
    const own = { followSwipe: false, dirs: { right: "replace", left: "keep", up: "skip", down: "star" } as const };
    expect(soundDirs(own, { right: "keep", left: "cut", up: "star", down: "later" })).toEqual(own.dirs);
    expect(dirOf(own.dirs, "keep")).toBe("left");
  });
});
