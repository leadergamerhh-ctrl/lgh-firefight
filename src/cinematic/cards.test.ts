import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { cardFace, rememberPlace, revealTimes } from "./cards";
import { cardAnimated, cardAt, cardLayout, letterboxBar, motionNote, type DrawOp } from "./cardPng";

const ctx = { projectName: "Ep 4 the island" };

describe("Story text", () => {
  it("cards say only what Hayden typed (no guessed places or times); the bumper and title have honest defaults", () => {
    expect(cardFace({ kind: "time", act: 3 }, {}, ctx).lines).toEqual([]);
    expect(cardFace({ kind: "location", act: 4 }, {}, ctx).lines).toEqual([]);
    expect(cardFace({ kind: "recap", act: 1 }, {}, ctx).lines).toEqual([]);
    expect(cardFace({ kind: "bumper", act: 0 }, {}, ctx).lines).toEqual(["LGH STUDIOS"]);
    expect(cardFace({ kind: "bumper", act: 0 }, {}, { ...ctx, tagline: "lgh  live" }).lines).toEqual(["LGH LIVE"]);
    expect(cardFace({ kind: "title", act: 6 }, {}, ctx).lines).toEqual(["EP 4 THE ISLAND"]);
    expect(cardFace({ kind: "title", act: 6 }, {}, { projectName: "" }).lines).toEqual([]);
  });
  it("typed text shows exactly (upper-cased for the look), per act for places", () => {
    const v = { text: { time: " one week  later ", places: { "4": "Sunny Steps", "2": "Lazy Lake" }, title: ["the", "experience"] as [string, string], recap: "Ep 3" } };
    expect(cardFace({ kind: "time", act: 3 }, v, ctx)).toMatchObject({ lines: ["ONE WEEK LATER"], reveal: true });
    expect(cardFace({ kind: "location", act: 4 }, v, ctx).lines).toEqual(["SUNNY STEPS"]);
    expect(cardFace({ kind: "location", act: 2 }, v, ctx).lines).toEqual(["LAZY LAKE"]);
    expect(cardFace({ kind: "location", act: 2 }, v, ctx).preset).toBe("glitch");
    expect(cardFace({ kind: "title", act: 6 }, v, ctx)).toMatchObject({ lines: ["THE", "EXPERIENCE"], preset: "slam" });
    expect(cardFace({ kind: "recap", act: 1 }, v, ctx).lines).toEqual(["PREVIOUSLY IN", "EP 3"]);
  });
  it("property: word reveal keeps every word in order, inside the first 60 % of the card", () => {
    fc.assert(
      fc.property(fc.array(fc.stringMatching(/^[A-Z]{1,8}$/), { minLength: 1, maxLength: 8 }), fc.integer({ min: 0, max: 60_000 }), fc.integer({ min: 500, max: 8000 }), (words, start, len) => {
        const r = revealTimes(words.join(" "), start, start + len);
        expect(r.map((x) => x.word)).toEqual(words);
        for (let i = 0; i < r.length; i++) {
          expect(r[i]!.atMs).toBeGreaterThanOrEqual(start);
          expect(r[i]!.atMs).toBeLessThanOrEqual(start + len * 0.6 + 1);
          if (i) expect(r[i]!.atMs).toBeGreaterThanOrEqual(r[i - 1]!.atMs);
        }
      }),
    );
  });
  it("remembers places most-recent-first without duplicates", () => {
    expect(rememberPlace(["Lazy Lake", "Sunny Steps"], " sunny steps ")).toEqual(["sunny steps", "Lazy Lake"]);
    expect(rememberPlace(undefined, "")).toEqual([]);
  });
  it("PNG layout draws exactly the card's text; solo cards fill the frame, cards over a shot keep alpha", () => {
    const v = { text: { time: "that night", places: { "4": "Lazy Lake" }, title: ["the", "experience"] as [string, string], titlePreset: "neon" as const } };
    const texts = (ops: ReturnType<typeof cardLayout>) => ops.flatMap((o) => (o.op === "text" ? [o.text] : []));
    const time = cardLayout({ kind: "time", slotId: null }, cardFace({ kind: "time", act: 3 }, v, ctx));
    expect(texts(time)).toEqual(["THAT NIGHT"]);
    expect(time[0]).toEqual({ op: "fill", colour: "--cine-paper" });
    const place = cardLayout({ kind: "location", slotId: "4:0" }, cardFace({ kind: "location", act: 4 }, v, ctx));
    expect(texts(place)).toEqual(["LAZY LAKE"]);
    expect(place.some((o) => o.op === "fill")).toBe(false);
    const title = cardLayout({ kind: "title", slotId: "6:0" }, cardFace({ kind: "title", act: 6 }, v, ctx));
    expect(texts(title)).toEqual(["THE", "EXPERIENCE"]);
    expect(cardLayout({ kind: "time", slotId: null }, cardFace({ kind: "time", act: 3 }, {}, ctx))).toEqual([]);
    expect(motionNote(cardFace({ kind: "time", act: 3 }, v, ctx))).toMatch(/one by one/);
    for (const o of [...time, ...place, ...title]) if (o.op === "text") expect(o.x).toBeGreaterThanOrEqual(0);
  });
  it("letterbox bars make a 2.39:1 picture", () => {
    const b = letterboxBar(1920, 1080);
    expect(1920 / (1080 - 2 * b)).toBeCloseTo(2.39, 1);
  });
  it("animated cards (for the MOV) follow the preview's timing and end exactly on the still PNG's layout", () => {
    const v = { text: { time: "one week later", places: { "4": "Sunny Steps" }, title: ["night", "shift"] as [string, string], titlePreset: "slam" as const } };
    const time = cardFace({ kind: "time", act: 3 }, v, ctx);
    const tc = { kind: "time" as const, act: 3, startMs: 0, endMs: 3000, slotId: null };
    const ops = cardLayout(tc, time);
    expect(cardAnimated(time)).toBe(true);
    // Fade in over 400 ms; the first word arrives first, the last one by 60 % of the card.
    const f0 = cardAt(ops, time, 0, 3000);
    expect(f0.alpha).toBe(0);
    const words = (f: { ops: DrawOp[] }) => (f.ops.find((o) => o.op === "text") as Extract<DrawOp, { op: "text" }>).words!;
    const mid = cardAt(ops, time, 900, 3000);
    expect(mid.alpha).toBe(1);
    expect(words(mid)[0]).toBe(1);
    expect(words(mid)[2]).toBe(0);
    expect(words(cardAt(ops, time, 1800 + 280, 3000))).toEqual([1, 1, 1]);
    // The text drawn is always the whole line (only opacity changes): no word is ever invented or dropped.
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 3000 }), (t) => {
        const f = cardAt(ops, time, t, 3000);
        expect(f.ops.map((o) => (o.op === "text" ? o.text : o.op))).toEqual(ops.map((o) => (o.op === "text" ? o.text : o.op)));
        expect(f.alpha).toBeGreaterThanOrEqual(0);
        expect(f.alpha).toBeLessThanOrEqual(1);
      }),
      { numRuns: 60 },
    );
    // Slam: the slash wipes in over ~0.5 s, then stays whole.
    const title = cardFace({ kind: "title", act: 6 }, v, ctx);
    const tops = cardLayout({ kind: "title", slotId: "s:1" }, title);
    const slash = (t: number) => (cardAt(tops, title, t, 2000).ops.find((o) => o.op === "slash") as Extract<DrawOp, { op: "slash" }>).clip!;
    expect(slash(0)).toBe(0);
    expect(slash(200)).toBeGreaterThan(0.5);
    expect(slash(600)).toBe(1);
    // A still look (Neon) isn't animated: it stays one PNG.
    expect(cardAnimated(cardFace({ kind: "title", act: 6 }, { text: { ...v.text, titlePreset: "neon" as const } }, ctx))).toBe(false);
    // Ghost also fades out at the end.
    const ghost = cardFace({ kind: "location", act: 4 }, { text: { ...v.text, placePreset: "ghost" as const } }, ctx);
    const gops = cardLayout({ kind: "location", slotId: "s:4" }, ghost);
    expect(cardAt(gops, ghost, 1000, 2000).alpha).toBe(1);
    expect(cardAt(gops, ghost, 2000, 2000).alpha).toBe(0);
  });
});
