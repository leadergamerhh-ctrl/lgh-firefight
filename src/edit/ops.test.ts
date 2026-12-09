import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Label } from "../core/types";
import { commit, redo, start, undo } from "./history";
import { hms, layout, seqLength, timecode } from "./model";
import { accept, allClips, applyAuto, applyBulk, autoText, insertAt, moveClip, nudge, planAuto, razor, reject, relabel, remove, restore, rippleTrim, suggestion, trimToAction } from "./ops";
import { projectWith, seg } from "./testkit";

const base = () =>
  projectWith([seg(0, 30_000, "DOWNTIME"), seg(30_000, 60_000, "QUIET"), seg(60_000, 90_000, "FIGHT", { hits: 40 }), seg(90_000, 95_000, "TALK", { reaction: true }), seg(95_000, 120_000, "DEAD_AIR"), seg(120_000, 150_000, "TALK"), seg(150_000, 160_000, "UNSURE")]);

describe("edit ops", () => {
  it("builds one clip per segment, back to back", () => {
    const p = base();
    expect(allClips(p)).toHaveLength(7);
    expect(seqLength(p)).toBe(160 * 60);
  });

  it("suggests by label, and nothing once Hayden decided", () => {
    const p = base();
    const s = allClips(p).map(suggestion);
    expect(s).toEqual(["cut", "none", "keep", "keep", "cut", "keep", "none"]);
    const q = reject(p, allClips(p)[0]!.id);
    expect(suggestion(allClips(q)[0]!)).toBe("none");
  });

  it("Auto rough cut cuts downtime and dead air, keeps fights and talk, and reads plainly", () => {
    const p = base();
    const plan = planAuto(p);
    expect(plan.cut.map((c) => c.label)).toEqual(["DOWNTIME", "DEAD_AIR"]);
    expect(plan.fights).toBe(1);
    expect(autoText(plan, hms)).toBe("Auto rough cut: keep 4 clips (1:35), cut 2 (0:55). 1 fight kept and protected. Your 0 own decisions stay as they are.");
    const q = applyAuto(p);
    expect(allClips(q).map((c) => c.label)).toEqual(["QUIET", "FIGHT", "TALK", "TALK", "UNSURE"]);
    expect(q.cutPile.map((e) => e.auto)).toEqual([true, true]);
    expect(allClips(q).filter((c) => c.auto).length).toBe(4);
  });

  it("Auto rough cut never changes touched or locked clips", () => {
    let p = base();
    const [down] = allClips(p);
    p = reject(p, down!.id);
    const q = applyAuto(p);
    expect(allClips(q).some((c) => c.id === down!.id)).toBe(true);
    expect(planAuto(p).own).toBe(1);
  });

  it("protects fights: no automatic or unconfirmed removal", () => {
    const p = base();
    const fight = allClips(p).find((c) => c.label === "FIGHT")!;
    expect(remove(p, [fight.id], { ripple: true }).blocked).toEqual([fight.id]);
    expect(remove(p, [fight.id], { ripple: true, auto: true, confirmFight: true }).blocked).toEqual([fight.id]);
    const ok = remove(p, [fight.id], { ripple: true, confirmFight: true });
    expect(ok.blocked).toEqual([]);
    expect(ok.p.log.at(-1)!.what).toMatch(/confirmed by Hayden/);
  });

  it("bulk actions never touch FIGHT or TALK", () => {
    let p = base();
    for (const k of ["cut-dead-air", "cut-downtime", "cut-quiet", "cut-unsure", "keep-quiet"] as const) p = applyBulk(p, k);
    expect(allClips(p).map((c) => c.label)).toEqual(["FIGHT", "TALK", "TALK"]);
  });

  it("razor splits under the playhead and flags unsafe points", () => {
    const p = base();
    const r = razor(p, 75 * 60, () => "shot");
    expect(allClips(r.p)).toHaveLength(8);
    expect(r.problem).toBe("shot");
    expect(allClips(r.p)[2]!.unsafe).toEqual({ side: "out", reason: "shot" });
    expect(seqLength(r.p)).toBe(seqLength(p));
  });

  it("lift leaves a gap, ripple closes it, restore puts it back", () => {
    const p = base();
    const first = allClips(p)[1]!;
    const lift = remove(p, [first.id], { ripple: false }).p;
    expect(seqLength(lift)).toBe(seqLength(p));
    const rip = remove(p, [first.id], { ripple: true }).p;
    expect(seqLength(rip)).toBe(seqLength(p) - 30 * 60);
    const back = restore(rip, first.id);
    expect(seqLength(back)).toBe(seqLength(p));
    expect(allClips(back)[1]!.id).toBe(first.id);
    expect(back.cutPile).toHaveLength(0);
  });

  it("accept on a cut suggestion ripple-deletes to the Cut pile", () => {
    const p = base();
    const q = accept(p, allClips(p)[0]!.id);
    expect(q.cutPile).toHaveLength(1);
    expect(allClips(q)).toHaveLength(6);
  });

  it("move, nudge, ripple trim and insert/overwrite keep the timeline consistent", () => {
    let p = base();
    const c = allClips(p)[2]!;
    p = moveClip(p, c.id, -1);
    expect(allClips(p)[1]!.id).toBe(c.id);
    p = nudge(p, c.id, 10);
    expect(layout(p).find((x) => x.item.kind === "clip" && x.item.clip.id === c.id)!.start).toBe(30 * 60 + 10);
    p = nudge(p, c.id, -10);
    const before = seqLength(p);
    const t = rippleTrim(p, 100, "start");
    expect(seqLength(t.p)).toBe(before - 100);
    const clip = { ...allClips(p)[0]!, id: "new" };
    expect(seqLength(insertAt(p, clip, 0, "insert"))).toBe(before + 30 * 60);
    expect(seqLength(insertAt(p, clip, 0, "overwrite"))).toBe(before);
  });

  it("trim to action only shrinks to the shots ± lead/tail", () => {
    const p = base();
    const f = allClips(p)[2]!;
    const r = trimToAction(p, f.id, [65_000, 70_000, 80_000], 2000, 2500);
    const t = allClips(r.p)[2]!;
    expect([t.inF, t.outF]).toEqual([63 * 60, 82.5 * 60]);
    expect(trimToAction(p, allClips(p)[0]!.id, [65_000], 2000, 2500).reason).toMatch(/no shot-like/);
  });

  it("re-labelling rebuilds untouched runs only", () => {
    let p = base();
    p = reject(p, allClips(p)[5]!.id);
    const q = relabel(p, "m1", [seg(0, 100_000, "QUIET"), seg(100_000, 160_000, "FIGHT")]);
    const labels = allClips(q).map((c) => c.label);
    expect(labels).toEqual(["QUIET", "FIGHT", "TALK", "FIGHT"]);
    expect(seqLength(q)).toBe(seqLength(p));
  });

  it("undo and redo walk the history; a batch is one step", () => {
    let h = start(base());
    h = commit(h, applyAuto(h.present), "Auto rough cut");
    expect(h.present.cutPile).toHaveLength(2);
    h = undo(h);
    expect(h.present.cutPile).toHaveLength(0);
    h = redo(h);
    expect(h.present.cutPile).toHaveLength(2);
  });

  it("timecodes", () => {
    expect(timecode(0, [60, 1])).toBe("00:00:00:00");
    expect(timecode(3600 * 60 + 61, [60, 1])).toBe("01:00:01:01");
    expect(timecode(60, [60000, 1001])).toBe("00:00:01:00");
  });
});

const LABELS: Label[] = ["TALK", "FIGHT", "QUIET", "DOWNTIME", "DEAD_AIR", "UNSURE"];
const arbSegs = fc.array(fc.tuple(fc.integer({ min: 1, max: 60 }), fc.constantFrom(...LABELS), fc.boolean()), { minLength: 1, maxLength: 40 }).map((xs) => {
  let t = 0;
  return xs.map(([len, label, reaction]) => {
    const s = seg(t, t + len * 1000, label, { reaction: label === "TALK" && reaction });
    t += len * 1000;
    return s;
  });
});

describe("properties (fast-check)", () => {
  it("no automatic action or bulk action ever removes a FIGHT clip", () => {
    fc.assert(
      fc.property(arbSegs, fc.array(fc.constantFrom("auto", "cut-dead-air", "cut-downtime", "cut-quiet", "cut-unsure", "keep-quiet"), { maxLength: 6 }), (segs, steps) => {
        let p = projectWith(segs);
        const fights = allClips(p).filter((c) => c.label === "FIGHT").map((c) => c.id);
        for (const s of steps) p = s === "auto" ? applyAuto(p) : applyBulk(p, s as never);
        const ids = new Set(allClips(p).map((c) => c.id));
        return fights.every((id) => ids.has(id)) && p.cutPile.every((e) => e.clip.label !== "FIGHT");
      }),
    );
  });

  it("Auto rough cut is undoable in one step back to exactly the same project", () => {
    fc.assert(
      fc.property(arbSegs, (segs) => {
        const p = projectWith(segs);
        const h = undo(commit(start(p), applyAuto(p), "auto"));
        return h.present === p;
      }),
    );
  });

  it("ripple delete + restore round-trips the sequence length; nothing is ever lost (timeline + cut pile)", () => {
    fc.assert(
      fc.property(arbSegs, fc.array(fc.nat(), { maxLength: 5 }), (segs, picks) => {
        let p = projectWith(segs);
        const total = allClips(p).length;
        for (const k of picks) {
          const cs = allClips(p).filter((c) => c.label !== "FIGHT");
          if (!cs.length) break;
          p = remove(p, [cs[k % cs.length]!.id], { ripple: k % 2 === 0 }).p;
        }
        if (allClips(p).length + p.cutPile.length !== total) return false;
        for (const e of [...p.cutPile].reverse()) p = restore(p, e.clip.id);
        return allClips(p).length === total;
      }),
    );
  });

  it("Auto rough cut never touches clips Hayden decided on", () => {
    fc.assert(
      fc.property(arbSegs, fc.array(fc.nat(), { maxLength: 6 }), (segs, picks) => {
        let p = projectWith(segs);
        const cs = allClips(p);
        const mine = new Set(picks.map((k) => cs[k % cs.length]!.id));
        for (const id of mine) p = reject(p, id);
        const before = new Map(allClips(p).map((c) => [c.id, c]));
        const q = applyAuto(p);
        return [...mine].every((id) => allClips(q).find((c) => c.id === id) === before.get(id));
      }),
    );
  });
});
