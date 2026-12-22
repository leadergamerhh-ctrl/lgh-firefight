import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { f2ms, layout, type Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { parseProject, serialise } from "../../edit/projectfile";
import { remove as removeClips } from "../../edit/ops";
import type { Elim } from "../types";
import { guessElims } from "./guess";
import { decide, elimWord, isElim, mark, musicOf, nudge, placeElims, possibleFrom, remove, SAME_MS, setHero } from "./ops";
import { answerDirs, nextToCheck, whereFrom } from "./review";

const base = () => projectWith([seg(0, 20_000, "TALK"), seg(20_000, 60_000, "FIGHT", { intensity: 4 }), seg(60_000, 90_000, "TALK")]);
const key = (p: Project) => p.media[0]!.key;
const elims = (p: Project) => musicOf(p).elims;
const found = (p: Project, ms: number[], source: "finder" | "guess" = "finder") => possibleFrom(key(p), ms.map((x) => ({ ms: x, score: 0.8 })), source, elims(p));

describe("elim marks", () => {
  it("a mark sits on the footage under the playhead, and is his: confirmed at once", () => {
    const r = mark(base(), 25 * 60)!;
    expect(r.elim).toMatchObject({ source: "hayden", status: "confirmed", srcMs: 25_000 });
    expect(placeElims(r.p, elims(r.p))[0]).toMatchObject({ seqF: 25 * 60 });
    // The same frame twice is one mark.
    expect(mark(r.p, 25 * 60)).toBeNull();
    expect(elims(mark(r.p, 25 * 60 + 1)!.p)).toHaveLength(2);
  });
  it("follows its footage through edits, and is simply gone from the timeline when that footage is cut", () => {
    const p = mark(base(), 30 * 60)!.p;
    const ids = layout(p).flatMap((x) => (x.item.kind === "clip" ? [x.item.clip.id] : []));
    const early = removeClips(p, [ids[0]!], { ripple: true, confirmFight: true }).p;
    expect(placeElims(early, elims(early))[0]!.seqF).toBe(10 * 60);
    const gone = removeClips(p, [ids[1]!], { ripple: true, confirmFight: true }).p;
    expect(placeElims(gone, elims(gone))).toEqual([]);
    expect(elims(gone)).toHaveLength(1);
  });
  it("drags by frames and stays inside the recording", () => {
    const r = mark(base(), 25 * 60)!;
    expect(placeElims(nudge(r.p, r.elim.id, 7), elims(nudge(r.p, r.elim.id, 7)))[0]!.seqF).toBe(25 * 60 + 7);
    expect(elims(nudge(r.p, r.elim.id, -1e6))[0]!.srcMs).toBe(0);
  });
  it("one drop per range", () => {
    let p = base();
    const made: Elim[] = [];
    for (const f of [25, 30, 35]) {
      const r = mark(p, f * 60)!;
      p = r.p;
      made.push(r.elim);
    }
    const ids = made.map((e) => e.id);
    p = setHero(setHero(p, ids[0]!, ids), ids[1]!, ids);
    expect(elims(p).filter((e) => e.hero).map((e) => e.id)).toEqual([ids[1]]);
    expect(elims(setHero(p, ids[1]!, ids, false)).some((e) => e.hero)).toBe(false);
  });
  it("saves and opens with the project; a project without marks has no trace of them", () => {
    const p = decide(mark(base(), 25 * 60)!.p, found(base(), [40_000])[0]!, "rejected");
    expect(elims(parseProject(serialise(p, null)))).toEqual(elims(p));
    expect(serialise(base(), null)).not.toContain('"music"');
  });
});

describe("possible elims", () => {
  it("yes makes it an elim, no makes it go away and stay away, later leaves it", () => {
    const p = base();
    const [a, b] = found(p, [30_000, 40_000]);
    expect([a!, b!].map(elimWord)).toEqual(["Possible elim", "Possible elim"]);
    const yes = decide(p, a!, "confirmed");
    expect(elimWord(elims(yes)[0]!)).toBe("Elim");
    expect(found(yes, [30_000, 40_000]).map((e) => e.srcMs)).toEqual([40_000]);
    const no = decide(p, a!, "rejected");
    expect(placeElims(no, elims(no))).toEqual([]);
    // The finder can hear it again a little earlier or later: still turned down.
    expect(found(no, [30_000 + SAME_MS / 2]).length).toBe(0);
  });
  it("taking a confirmed finder mark off remembers it; his own mark just goes", () => {
    const p = base();
    const q = decide(p, found(p, [30_000])[0]!, "confirmed");
    expect(elims(remove(q, elims(q)[0]!.id))[0]!.status).toBe("rejected");
    const r = mark(p, 25 * 60)!;
    expect(elims(remove(r.p, r.elim.id))).toEqual([]);
  });
  it("honesty: only his own marks and the ones he confirmed are ever called elims", () => {
    const op = fc.record({ k: fc.constantFrom("mark", "yes", "no", "remove", "hero"), n: fc.nat(9), at: fc.integer({ min: 0, max: 89 }) });
    fc.assert(
      fc.property(fc.array(op, { maxLength: 25 }), (ops) => {
        let p = base();
        const said = new Set<string>();
        for (const o of ops) {
          const all = [...elims(p), ...found(p, [22_000, 31_000, 38_000, 44_000, 58_000])];
          const e = all[o.n % Math.max(1, all.length)];
          if (o.k === "mark") {
            const r = mark(p, o.at * 60);
            if (!r) continue;
            p = r.p;
            said.add(r.elim.id);
          } else if (!e) continue;
          else if (o.k === "yes") {
            p = decide(p, e, "confirmed");
            said.add(e.id);
          } else if (o.k === "no" || o.k === "remove") {
            p = o.k === "no" ? decide(p, e, "rejected") : remove(p, e.id);
            said.delete(e.id);
          } else p = setHero(p, e.id, []);
        }
        for (const x of placeElims(p, [...elims(p), ...found(p, [22_000, 31_000, 38_000, 44_000, 58_000])])) {
          expect(isElim(x.elim)).toBe(said.has(x.elim.id));
          expect(elimWord(x.elim)).toBe(said.has(x.elim.id) ? "Elim" : "Possible elim");
          if (x.elim.hero) expect(said.has(x.elim.id)).toBe(true);
        }
      }),
      { numRuns: 120 },
    );
  });
});

describe("the guess", () => {
  const fight = [{ label: "FIGHT" as const, startMs: 10_000, endMs: 40_000 }];
  it("is where a burst stops for 1.5 s, inside a fight only, and never sure", () => {
    const hits = [2000, 2100, 2200, 12_000, 12_200, 12_400, 12_600, 20_000, 30_000, 30_100, 30_200, 31_500, 31_600];
    const g = guessElims(hits, fight);
    // 20 s is a single shot; the 2 s burst is outside the fight; 30.2 → 31.5 is no silence.
    expect(g.map((x) => x.ms)).toEqual([12_600, 31_600]);
    for (const x of g) expect(x.score).toBeLessThanOrEqual(0.4);
    expect(guessElims(hits, [])).toEqual([]);
  });
});

describe("the elim check deck", () => {
  it("follows his clip swipe directions", () => {
    expect(answerDirs({ right: "keep", left: "cut", up: "star", down: "later" } as never)).toEqual({ right: "yes", left: "no", up: "yes", down: "later" });
    expect(answerDirs({ right: "cut", left: "keep", up: "none", down: "later" } as never)).toEqual({ right: "no", left: "yes", up: "later", down: "later" });
  });
  it("shows the possible ones in order and skips what he put off", () => {
    const p = mark(base(), 25 * 60)!.p;
    const here = placeElims(p, [...elims(p), ...found(p, [30_000, 40_000])]);
    const a = nextToCheck(here, new Set())!;
    expect(a.elim.srcMs).toBe(30_000);
    expect(nextToCheck(here, new Set([a.elim.id]))!.elim.srcMs).toBe(40_000);
    expect(whereFrom(found(p, [30_000], "guess")[0]!)).toMatch(/guess/);
    expect(f2ms(here[0]!.seqF, p.seq.fps)).toBe(25_000);
  });
});
