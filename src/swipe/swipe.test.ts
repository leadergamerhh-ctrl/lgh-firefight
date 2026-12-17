import { describe, expect, it, vi } from "vitest";
import { commit, start, undo } from "../edit/history";
import { allClips, findClip } from "../edit/ops";
import { projectWith, seg } from "../edit/testkit";
import { act, addTotal, buildDeck, cutDir, emptyTotals, FIGHT_BOUNCE_MS, stampOf, suggestedAct, suggestedDir, swipe } from "./deck";
import { PadReader } from "./gamepad";
import { dragView, MAX_TILT, release } from "./gestures";
import { COOLDOWN_MS, WheelSwipe } from "./trackpad";

const session = () =>
  projectWith([
    seg(0, 10_000, "TALK"),
    seg(10_000, 40_000, "FIGHT", { hits: 30 }),
    seg(40_000, 70_000, "DOWNTIME"),
    seg(70_000, 71_000, "DEAD_AIR"),
    seg(71_000, 90_000, "QUIET"),
    seg(90_000, 120_000, "DEAD_AIR"),
  ]);

describe("swipe deck", () => {
  it("builds decks in timeline order by filter, and skips short clips when asked", () => {
    const p = session();
    const labels = (ids: string[]) => ids.map((id) => findClip(p, id)!.label);
    expect(labels(buildDeck(p, "all", 0))).toEqual(["TALK", "FIGHT", "DOWNTIME", "DEAD_AIR", "QUIET", "DEAD_AIR"]);
    expect(labels(buildDeck(p, "suggested", 0))).toEqual(["TALK", "FIGHT", "DOWNTIME", "DEAD_AIR", "DEAD_AIR"]);
    expect(labels(buildDeck(p, "fights", 0))).toEqual(["FIGHT"]);
    expect(labels(buildDeck(p, "cuttable", 0))).toEqual(["DOWNTIME", "DEAD_AIR", "DEAD_AIR"]);
    expect(labels(buildDeck(p, "cuttable", 2000))).toEqual(["DOWNTIME", "DEAD_AIR"]);
  });

  it("→ keeps and locks, ↑ stars and keeps, ↓ marks for later", () => {
    const p = session();
    const id = allClips(p)[2]!.id;
    const r = swipe(p, id, "right", null, 0);
    expect(r.kind === "done" && findClip(r.p, id)).toMatchObject({ locked: true, touched: true });
    const u = swipe(p, id, "up", null, 0);
    expect(u.kind === "done" && findClip(u.p, id)).toMatchObject({ starred: true, locked: true });
    const d = swipe(p, id, "down", null, 0);
    expect(d.kind === "done" && findClip(d.p, id)).toMatchObject({ later: true });
  });

  it("↑ can add a tag instead of a star (Settings → Swipe review); an unknown tag falls back to the star", () => {
    const p = session();
    const id = allClips(p)[2]!.id;
    const tag = p.tags[1]!.id;
    const u = swipe(p, id, "up", null, 0, tag);
    expect(u.kind === "done" && u.what).toBe("Tagged");
    const c = u.kind === "done" ? findClip(u.p, id)! : null;
    expect(c).toMatchObject({ locked: true, later: false });
    expect(c!.tags).toEqual([tag]);
    expect(c!.starred).toBeFalsy();
    const again = u.kind === "done" ? swipe(u.p, id, "up", null, 0, tag) : null;
    expect(again?.kind === "done" && findClip(again.p, id)!.tags).toEqual([tag]);
    const gone = swipe(p, id, "up", null, 0, 9999);
    expect(gone.kind === "done" && findClip(gone.p, id)).toMatchObject({ starred: true });
  });

  it("2.4: every action works whatever direction it's on; a fight still needs a second cut", () => {
    const p = session();
    const id = allClips(p)[2]!.id;
    const fight = allClips(p).find((c) => c.label === "FIGHT")!.id;
    const k = act(p, id, "keep", null, 0);
    expect(k.kind === "done" && findClip(k.p, id)).toMatchObject({ locked: true });
    const l = act(p, id, "later", null, 0);
    expect(l.kind === "done" && findClip(l.p, id)).toMatchObject({ later: true });
    const t = act(p, id, p.tags[2]!.id, null, 0);
    expect(t.kind === "done" && findClip(t.p, id)!.tags).toEqual([p.tags[2]!.id]);
    const c = act(p, id, "cut", null, 0);
    expect(c.kind === "done" && findClip(c.p, id)).toBeFalsy();
    expect(act(p, fight, "cut", null, 1000).kind).toBe("bounce");
    expect(act(p, fight, "cut", 1000, 1000 + FIGHT_BOUNCE_MS - 1).kind).toBe("done");
    // Same result as the 2.2 directions for the out-of-the-box map (clock pinned: the cut is stamped with the time).
    vi.useFakeTimers({ toFake: ["Date"], now: 1_700_000_000_000 });
    try {
      expect(JSON.stringify(swipe(p, id, "left", null, 0))).toBe(JSON.stringify(act(p, id, "cut", null, 0)));
    } finally {
      vi.useRealTimers();
    }
  });

  it("2.4: stamps, the cutting direction and Enter's action follow the map", () => {
    const p = session();
    expect(stampOf("cut", p.tags)).toEqual({ text: "CUT", cls: "cut" });
    expect(stampOf(p.tags[1]!.id, p.tags).text).toBe(p.tags[1]!.name.toUpperCase());
    expect(stampOf(9999, p.tags).text).toBe("★ STAR");
    expect(cutDir({ right: "cut", left: "keep", up: "star", down: "later" })).toBe("right");
    expect(cutDir({ right: "keep", left: "keep", up: "star", down: "later" })).toBeNull();
    const fight = allClips(p).find((c) => c.label === "FIGHT")!;
    expect(suggestedAct(fight)).toBe(suggestedDir(fight) === "left" ? "cut" : "keep");
    let tot = addTotal(emptyTotals(), "cut", 5000);
    tot = addTotal(tot, 3, 1000);
    expect(tot).toMatchObject({ cut: 1, cutMs: 5000, kept: 1 });
  });

  it("← cuts with a ripple into the Cut pile", () => {
    const p = session();
    const id = allClips(p)[2]!.id;
    const r = swipe(p, id, "left", null, 0);
    expect(r.kind).toBe("done");
    if (r.kind !== "done") return;
    expect(findClip(r.p, id)).toBeUndefined();
    expect(r.p.cutPile.map((e) => e.clip.id)).toEqual([id]);
    expect(r.p.seq.items.some((i) => i.kind === "gap")).toBe(false);
  });

  it("a fight bounces on the first ←, and is cut by a second ← within 3 s (logged)", () => {
    const p = session();
    const id = allClips(p).find((c) => c.label === "FIGHT")!.id;
    expect(swipe(p, id, "left", null, 1000).kind).toBe("bounce");
    // Too late: bounces again.
    expect(swipe(p, id, "left", 1000, 1000 + FIGHT_BOUNCE_MS + 1).kind).toBe("bounce");
    const r = swipe(p, id, "left", 1000, 2500);
    expect(r.kind).toBe("done");
    if (r.kind !== "done") return;
    expect(findClip(r.p, id)).toBeUndefined();
    expect(r.p.log.at(-1)!.what).toMatch(/fight.*confirmed by Hayden/);
  });

  it("each swipe is exactly one undo step", () => {
    const p = session();
    let h = start(p);
    for (const c of allClips(p).filter((x) => x.label !== "FIGHT")) {
      const r = swipe(h.present, c.id, "left", null, 0);
      if (r.kind === "done") h = commit(h, r.p, "swipe");
    }
    expect(h.past.length).toBe(5);
    let u = h;
    for (let i = 0; i < 5; i++) u = undo(u);
    expect(u.present).toBe(p);
    // One undo brings back exactly one clip.
    expect(allClips(undo(h).present).length).toBe(allClips(h.present).length + 1);
  });

  it("Enter follows the suggestion; totals add up", () => {
    const p = session();
    const [talk, , down] = allClips(p);
    expect(suggestedDir(talk!)).toBe("right");
    expect(suggestedDir(down!)).toBe("left");
    let t = emptyTotals();
    t = addTotal(t, "right", 1000);
    t = addTotal(t, "left", 30_000);
    t = addTotal(t, "up", 1000);
    t = addTotal(t, "down", 1000);
    expect(t).toEqual({ kept: 2, cut: 1, cutMs: 30_000, starred: 1, later: 1 });
  });
});

describe("gestures", () => {
  it("commits past 30 % of the card, tilts at most 12°, springs back otherwise", () => {
    expect(release(150, 0, 600, 400)).toBeNull();
    expect(release(181, 0, 600, 400)).toBe("right");
    expect(release(-200, 10, 600, 400)).toBe("left");
    expect(release(0, -130, 600, 400)).toBe("up");
    expect(release(5, 125, 600, 400)).toBe("down");
    expect(Math.abs(dragView(2000, 0, 600, 400).rot)).toBe(MAX_TILT);
    expect(dragView(90, 0, 600, 400).amount).toBeCloseTo(0.5);
  });
});

describe("trackpad", () => {
  it("fires once per gesture and ignores momentum for 400 ms", () => {
    const w = new WheelSwipe();
    let fired = 0;
    let t = 0;
    for (let i = 0; i < 30; i++) {
      t += 16;
      if (w.feed(25, 0, t)) fired++;
    }
    expect(fired).toBe(1);
    t += COOLDOWN_MS + 200;
    expect(w.feed(-200, 0, t)).toBe("left");
  });
});

describe("gamepad", () => {
  const pad = (pressed: number[], axes = [0, 0]) => ({ buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: pressed.includes(i), touched: false, value: 0 })), axes });
  it("is edge-triggered: holding a button never repeats", () => {
    const r = new PadReader();
    expect(r.read([pad([15])])).toEqual(["right"]);
    expect(r.read([pad([15])])).toEqual([]);
    expect(r.read([pad([])])).toEqual([]);
    expect(r.read([pad([15])])).toEqual(["right"]);
    expect(r.read([pad([], [-0.9, 0.1])])).toEqual(["left"]);
    expect(r.read([pad([1])])).toEqual(["undo"]);
  });
});
