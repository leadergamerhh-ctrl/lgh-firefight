import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { allClips, moveTo, razor, remove, rippleTrim, trimEdge } from "../../edit/ops";
import { layout, type Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { parseProject, serialise } from "../../edit/projectfile";
import { anchor, approvedPlaced, cuesOf, defaultSfx, orphaned, resolveCuePosition, sfxOf, srcFrameAt } from "../engine/board";
import { nudge } from "../engine/decide";
import { sfxPlan } from "../exportPlan";
import type { SfxCue } from "../types";
import { cueSpan, laneBlocks, laneRowCount, MAX_ROWS, stackRows, visibleBlocks } from "./laneLayout";
import { anchoredAt, duplicateCue, moveCue, pinToFootage, pinToTimeline } from "./ops";

/** 70 s at 60 fps: clips 0–10, 10–20 (FIGHT), 20–30, 30–60, 60–70 s back to back. */
function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK"), seg(30_000, 60_000, "QUIET"), seg(60_000, 70_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const F = (ms: number) => Math.round((ms / 1000) * 60);
let n = 0;
function kept(p: Project, atMs: number, extra: Partial<SfxCue> = {}): SfxCue {
  const c = allClips(p).find((x) => x.inF <= F(atMs) && F(atMs) < x.outF)!;
  n++;
  return { id: `q${n}`, clipId: c.id, mediaKey: c.mediaKey, srcF: F(atMs), momentType: "pause", soundId: "s1", soundHash: `h${n}`, soundPath: "C:/S/Bonk.wav", soundName: "Bonk", category: "comedy", gainDb: -2, soundStartMs: 0, leadMs: 0, durMs: 600, status: "approved", source: "suggested", evidence: "", licence: "Mine", createdAt: 0, decidedAt: 0, ...extra };
}
const withCues = (p: Project, cues: SfxCue[]): Project => ({ ...p, sfx: { ...sfxOf(p), cues } });
const cueOf = (p: Project, id: string) => sfxOf(p).cues.find((q) => q.id === id)!;
/** Lift (leave a gap) a clip by index. */
const lift = (p: Project, i: number) => remove(p, [allClips(p)[i]!.id], { ripple: false, confirmFight: true }).p;

describe("Drag Anywhere: where a sound lives", () => {
  it("old cues (no anchor field) resolve exactly as 2.5.27 did", () => {
    const p0 = proj();
    const q = kept(p0, 25_000);
    const p = withCues(p0, [q]);
    const a = anchor(p, q.mediaKey, q.srcF)!;
    const r = resolveCuePosition(p, q)!;
    expect(r.seqF).toBe(a.seqF);
    expect(r.clip?.id).toBe(a.clip.id);
    expect(approvedPlaced(p)[0]!.at.seqF).toBe(F(25_000));
  });

  it("a sound on footage follows it through moves and is Orphaned when the footage is cut", () => {
    let p = proj();
    const q = kept(p, 25_000);
    p = withCues(p, [q]);
    // Move clip 2 (20–30 s) to the front: the sound comes along to 5 s into the sequence.
    p = moveTo(p, allClips(p)[2]!.id, 0);
    expect(resolveCuePosition(p, cueOf(p, q.id))!.seqF).toBe(F(5_000));
    // Lift it: footage gone, the sound is Orphaned (not exported).
    p = lift(p, 0);
    expect(resolveCuePosition(p, cueOf(p, q.id))).toBeNull();
    expect(orphaned(p).map((x) => x.id)).toEqual([q.id]);
    expect(approvedPlaced(p)).toHaveLength(0);
  });

  it("a sound pinned to the timeline stays at its time whatever happens to the footage under it", () => {
    let p = proj();
    const q = kept(p, 25_000);
    p = withCues(p, [q]);
    p = pinToTimeline(p, q.id)!;
    expect(cueOf(p, q.id).anchor).toBe("sequence");
    expect(cueOf(p, q.id).seqF).toBe(F(25_000));
    p = remove(p, [allClips(p)[0]!.id], { ripple: true }).p;
    const r = resolveCuePosition(p, cueOf(p, q.id))!;
    expect(r.seqF).toBe(F(25_000));
    // It now sits over the 35 s moment of the recording (what slid under it).
    expect(srcFrameAt(p, r.seqF)!.srcF).toBe(F(35_000));
    expect(orphaned(p)).toHaveLength(0);
  });

  it("a sound on a gap has no footage under it, still plays and exports, and can't be pinned to footage", () => {
    let p = lift(proj(), 2); // gap at 20–30 s
    const q = kept(proj(), 25_000);
    p = withCues(p, [{ ...q, clipId: "gone", anchor: "sequence", seqF: F(25_000) }]);
    const r = resolveCuePosition(p, cueOf(p, q.id))!;
    expect(r.clip).toBeNull();
    expect(approvedPlaced(p)).toHaveLength(1);
    expect(sfxPlan(p).marks).toHaveLength(1);
    expect(pinToFootage(p, q.id)).toBeNull();
  });
});

describe("Drag Anywhere: moving, duplicating and pinning", () => {
  it("moving onto footage pins the sound to that footage's frame; onto a gap makes it free", () => {
    let p = lift(proj(), 3); // gap at 30–60 s
    const q = kept(p, 5_000);
    p = withCues(p, [q]);
    const onFootage = moveCue(p, q.id, F(65_000))!;
    const a = cueOf(onFootage, q.id);
    expect(a.anchor).toBeUndefined();
    expect(a.srcF).toBe(F(65_000));
    expect(a.clipId).toBe(allClips(p)[3]!.id);
    expect(a.moved).toBe(true);
    const onGap = moveCue(p, q.id, F(40_000))!;
    const b = cueOf(onGap, q.id);
    expect(b.anchor).toBe("sequence");
    expect(b.seqF).toBe(F(40_000));
    // Back onto footage drops the timeline pin again.
    const back = cueOf(moveCue(onGap, q.id, F(2_000))!, q.id);
    expect(back.anchor).toBeUndefined();
    expect(back.seqF).toBeUndefined();
    expect(back.srcF).toBe(F(2_000));
  });

  it("moving to where it already is changes nothing (no empty undo step)", () => {
    const p0 = proj();
    const q = kept(p0, 5_000);
    const p = withCues(p0, [q]);
    expect(moveCue(p, q.id, F(5_000))).toBeNull();
    expect(moveCue(p, "nope", 10)).toBeNull();
  });

  it("only kept sounds move (pending, rejected and clean decisions are not lane blocks)", () => {
    const p0 = proj();
    const q = kept(p0, 5_000, { status: "pending" });
    expect(moveCue(withCues(p0, [q]), q.id, 100)).toBeNull();
  });

  it("duplicate adds a second kept cue of the same sound, the original stays put", () => {
    const p0 = proj();
    const q = kept(p0, 5_000);
    const r = duplicateCue(withCues(p0, [q]), q.id, F(8_000), 123)!;
    const cues = sfxOf(r.p).cues;
    expect(cues).toHaveLength(2);
    expect(cues[0]).toEqual(q);
    const d = cueOf(r.p, r.id);
    expect(d.id).not.toBe(q.id);
    expect(d.soundHash).toBe(q.soundHash);
    expect(d.srcF).toBe(F(8_000));
    expect(d.placedBy).toBe("drag");
    expect(d.createdAt).toBe(123);
  });

  it("pin to timeline and back to footage round-trips to the same recording frame", () => {
    const p0 = proj();
    const q = kept(p0, 25_000);
    let p = withCues(p0, [q]);
    p = pinToTimeline(p, q.id)!;
    expect(pinToTimeline(p, q.id)).toBeNull();
    p = pinToFootage(p, q.id)!;
    const b = cueOf(p, q.id);
    expect(b.anchor).toBeUndefined();
    expect(b.seqF).toBeUndefined();
    expect(b.srcF).toBe(q.srcF);
    expect(pinToFootage(p, q.id)).toBeNull();
  });

  it("nudge on a free sound moves it by sequence frames and never before 0", () => {
    const p0 = proj();
    const q = kept(p0, 5_000);
    let p = pinToTimeline(withCues(p0, [q]), q.id)!;
    p = nudge(p, q.id, 3);
    expect(cueOf(p, q.id).seqF).toBe(F(5_000) + 3);
    p = nudge(p, q.id, -100_000);
    expect(cueOf(p, q.id).seqF).toBe(0);
  });

  it("a free sound counts for the clip under it (so the panel and queue see it)", () => {
    const p0 = proj();
    const q = kept(p0, 5_000);
    const p = moveCue(lift(withCues(p0, [q]), 3), q.id, F(65_000))!;
    expect(cuesOf(p, allClips(p)[3]!).map((x) => x.id)).toEqual([q.id]);
  });
});

describe("Drag Anywhere: the SFX lane", () => {
  it("cueSpan matches the export arithmetic (hit on the cue, trimmed head and tail)", () => {
    const p = proj();
    expect(cueSpan(p, { leadMs: 100, durMs: 1000, soundStartMs: 0 }, 600)).toEqual({ startF: 594, endF: 654 });
    expect(cueSpan(p, { leadMs: 100, durMs: 1000, soundStartMs: 200, soundEndMs: 700 }, 600)).toEqual({ startF: 594, endF: 624 });
    expect(cueSpan(p, { leadMs: 5000, durMs: 10, soundStartMs: 0 }, 10)).toEqual({ startF: 0, endF: 1 });
  });

  it("stacks overlapping blocks into rows (at most 3) and lets touching blocks share a row", () => {
    expect(stackRows([{ startF: 0, endF: 10 }, { startF: 10, endF: 20 }, { startF: 5, endF: 15 }].sort((a, b) => a.startF - b.startF))).toEqual([0, 1, 0]);
    const pile = Array.from({ length: 6 }, () => ({ startF: 0, endF: 10 }));
    const rows = stackRows(pile);
    expect(Math.max(...rows)).toBe(MAX_ROWS - 1);
  });

  it("laneBlocks has one block per kept placed sound, sorted, and none for orphans or pending ideas", () => {
    const p0 = proj();
    const a = kept(p0, 25_000);
    const b = kept(p0, 25_100);
    const c = kept(p0, 5_000);
    const d = kept(p0, 6_000, { status: "pending" });
    let p = withCues(p0, [a, b, c, d]);
    let bl = laneBlocks(p);
    expect(bl.map((x) => x.cue.id)).toEqual([c.id, a.id, b.id]);
    expect(bl.map((x) => x.row)).toEqual([0, 0, 1]);
    expect(laneRowCount(bl)).toBe(2);
    expect(laneBlocks(p)).toBe(bl); // cached per project version
    p = lift(p, 2);
    bl = laneBlocks(p);
    expect(bl.map((x) => x.cue.id)).toEqual([c.id]);
  });

  it("visibleBlocks returns exactly the blocks touching the window", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.nat(5000), fc.integer({ min: 1, max: 400 })), { maxLength: 60 }), fc.nat(6000), fc.nat(2000), (spans, f0, w) => {
        const blocks = spans.map(([s, l], i) => ({ startF: s, endF: s + l, hitF: s, row: 0, cue: { id: `q${i}` } as SfxCue, at: { seqF: s, seqMs: 0, clip: null, media: null } })).sort((a, b) => a.startF - b.startF);
        const want = blocks.filter((b) => b.endF >= f0 && b.startF <= f0 + w);
        expect(visibleBlocks(blocks, f0, f0 + w)).toEqual(want);
      }),
    );
  });
});

describe("Drag Anywhere: anchoring holds through any edit (property)", () => {
  type Edit = { k: "razor" | "lift" | "ripple" | "moveTo" | "trim" | "rtrim"; a: number; b: number };
  const edit = fc.record({ k: fc.constantFrom<Edit["k"]>("razor", "lift", "ripple", "moveTo", "trim", "rtrim"), a: fc.nat(10_000), b: fc.nat(10_000) });
  function apply(p: Project, e: Edit): Project {
    const cs = allClips(p);
    if (!cs.length) return p;
    const L = layout(p);
    const total = L.length ? L[L.length - 1]!.end : 0;
    const c = cs[e.a % cs.length]!;
    switch (e.k) {
      case "razor":
        return total > 1 ? razor(p, 1 + (e.b % (total - 1))).p : p;
      case "lift":
        return remove(p, [c.id], { ripple: false, confirmFight: true }).p;
      case "ripple":
        return remove(p, [c.id], { ripple: true, confirmFight: true }).p;
      case "moveTo":
        return moveTo(p, c.id, e.b % (p.seq.items.length + 1));
      case "trim": {
        const side = e.b % 2 ? "in" : "out";
        const f = c.inF + (e.b % Math.max(1, c.outF - c.inF));
        return trimEdge(p, c.id, side, side === "in" ? Math.min(f, c.outF - 1) : Math.max(f, c.inF + 1)).p;
      }
      case "rtrim":
        return total > 1 ? rippleTrim(p, 1 + (e.b % (total - 1)), e.a % 2 ? "start" : "end").p : p;
    }
  }

  it("footage sounds stay on their recording frame (or are Orphaned); timeline sounds stay at their time", () => {
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 12 }), fc.integer({ min: 0, max: 69_000 }), fc.integer({ min: 0, max: 69_000 }), (edits, ms1, ms2) => {
        const p0 = proj();
        const src = kept(p0, ms1);
        const free = { ...kept(p0, ms2), anchor: "sequence" as const, seqF: F(ms2) };
        let p = withCues(p0, [src, free]);
        for (const e of edits) p = apply(p, e);
        const s = cueOf(p, src.id);
        const fr = cueOf(p, free.id);
        // The cues themselves never change from an edit.
        expect(s).toEqual(src);
        expect(fr).toEqual(free);
        const r = resolveCuePosition(p, s);
        if (r) {
          expect(r.clip!.mediaKey).toBe(src.mediaKey);
          expect(src.srcF).toBeGreaterThanOrEqual(r.clip!.inF);
          expect(src.srcF).toBeLessThan(r.clip!.outF);
          expect(srcFrameAt(p, r.seqF)!.srcF).toBe(src.srcF);
        } else {
          expect(allClips(p).some((c) => c.mediaKey === src.mediaKey && src.srcF >= c.inF && src.srcF < c.outF)).toBe(false);
        }
        expect(resolveCuePosition(p, fr)!.seqF).toBe(F(ms2));
      }),
      { numRuns: 200 },
    );
  });

  it("anchoredAt then resolve lands back on the same sequence frame wherever there is footage", () => {
    fc.assert(
      fc.property(fc.array(edit, { maxLength: 6 }), fc.nat(5000), (edits, f) => {
        let p = proj();
        for (const e of edits) p = apply(p, e);
        const q = anchoredAt(p, kept(proj(), 1_000), f);
        const r = resolveCuePosition(p, q)!;
        if (srcFrameAt(p, f)) {
          expect(q.anchor).toBeUndefined();
          // Footage at the same recording frame may appear earlier on the sequence (a duplicate); otherwise exact.
          expect(r.seqF).toBeLessThanOrEqual(f);
        } else {
          expect(q.anchor).toBe("sequence");
          expect(r.seqF).toBe(f);
        }
      }),
    );
  });
});

describe("Drag Anywhere: files", () => {
  it("a 2.5.27 project with kept sounds saves back byte-for-byte the same (no new fields written)", () => {
    const p0 = proj();
    const p = withCues(p0, [kept(p0, 5_000), kept(p0, 25_000, { status: "rejected", reason: "wrong-vibe" as never })]);
    // A file as 2.5.27 wrote it (loaded once so the older-format upgrades have run), then loaded and saved by 2.6.
    const file = serialise(parseProject(serialise(p, null)), null);
    const text = file.replace(/"savedAt":"[^"]+"/, "");
    const again = serialise(parseProject(file), null).replace(/"savedAt":"[^"]+"/, "");
    expect(again).toBe(text);
    expect(text).not.toMatch(/"anchor"|"seqF"|"soundEndMs"|"placedBy"|"moved"/);
  });

  it("moved and pinned sounds survive save and load", () => {
    const p0 = proj();
    const q = kept(p0, 5_000);
    const p = pinToTimeline(moveCue(withCues(p0, [q]), q.id, F(7_000))!, q.id)!;
    const back = parseProject(serialise(p, null));
    expect(cueOf(back, q.id)).toEqual(cueOf(p, q.id));
    expect(resolveCuePosition(back, cueOf(back, q.id))!.seqF).toBe(F(7_000));
  });
});

describe("Drag Anywhere: exports read the new positions", () => {
  it("a sound on a gap goes to CSV (timeline row), EDL (loose note) and the cue sheet (timeline gap)", async () => {
    const { toCsv } = await import("../../export/csv");
    const { toEdl } = await import("../../export/edl");
    const { cueRows } = await import("../../export/soundCueSheet");
    const p0 = lift(proj(), 2); // gap at 20–30 s
    const q = kept(proj(), 25_000);
    const p = withCues(p0, [{ ...q, clipId: "gone", anchor: "sequence", seqF: F(25_000) }]);
    const opts = { markers: true, track: false };
    const csv = toCsv(p, opts);
    expect(csv).toMatch(/\nTimeline,00:00:25:00,[^\n]*SFX/);
    expect(toEdl(p, "T", opts)).toContain("SFX");
    const rows = cueRows(p);
    expect(rows).toHaveLength(1);
    expect(rows[0]!["Source filename"]).toBe("(timeline gap)");
    expect(rows[0]!["Sequence timecode"]).toBe("00:00:25:00");
  });

  it("a sound moved onto other footage reports that footage's recording time", async () => {
    const { cueRows } = await import("../../export/soundCueSheet");
    const p0 = proj();
    const q = kept(p0, 5_000);
    const p = pinToTimeline(moveCue(withCues(p0, [q]), q.id, F(65_000))!, q.id)!;
    expect(cueRows(p)[0]!["Start–end timestamp"]).toMatch(/^00:01:05/);
  });
});
