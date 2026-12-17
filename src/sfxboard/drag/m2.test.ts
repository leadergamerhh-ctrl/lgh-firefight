/** 2.6 Drag Anywhere M2: dropping, moving, nudging, trimming, swapping and snapping kept sounds (pure parts). */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { allClips, moveTo, remove } from "../../edit/ops";
import { type Clip, type Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { commit, start, undo } from "../../edit/history";
import { defaultSfx, resolveCuePosition, sfxOf } from "../engine/board";
import { autoGain } from "../engine/suggest";
import type { SfxCue, Sound } from "../types";
import type { Features } from "../engine/cues";
import { cueSpan, laneBlocks } from "./laneLayout";
import { guardAt, moveCue, nudgeCue, placeSound, replaceCueSound, trimHead, trimTail } from "./ops";
import { followRipple, rippleShift } from "./ripple";
import { snapTargets, snapTo } from "./snapTargets";

/** 70 s at 60 fps: clips 0–10, 10–20 (FIGHT), 20–30, 30–60, 60–70 s back to back. */
function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK"), seg(30_000, 60_000, "QUIET"), seg(60_000, 70_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const F = (ms: number) => Math.round((ms / 1000) * 60);
const snd = (o: Partial<Sound> = {}): Sound => ({ id: "s1", hash: "hb", path: "C:/S/Bonk.wav", folderId: "f", name: "Bonk", subdirs: [], durMs: 900, lufs: -14, truePeakDb: -2, attackMs: 120, headMs: 20, peaks: [], offline: false, category: "comedy", tags: [], family: "bonk", mood: "comedy", licence: "Mine", favourite: false, neverSuggest: false, tagSource: "auto", ...o });
const cue = (p: Project, id: string) => sfxOf(p).cues.find((q) => q.id === id)!;
const at = (p: Project, id: string) => resolveCuePosition(p, cue(p, id))!.seqF;
const lift = (p: Project, i: number) => remove(p, [allClips(p)[i]!.id], { ripple: false, confirmFight: true }).p;
const ripple = (p: Project, i: number) => remove(p, [allClips(p)[i]!.id], { ripple: true, confirmFight: true }).p;

describe("Drag Anywhere M2: a drop keeps the sound where it lands", () => {
  it("dropping on footage keeps it there, its hit on the drop frame, anchored to that recording frame", () => {
    const r = placeSound(proj(), snd(), F(25_000), { placedBy: "drag", now: 5 });
    const q = cue(r.p, r.id);
    expect(q.status).toBe("approved");
    expect(q.placedBy).toBe("drag");
    expect(q.anchor).toBeUndefined();
    expect(q.srcF).toBe(F(25_000));
    expect(q.clipId).toBe(allClips(r.p)[2]!.id);
    expect(q.soundStartMs).toBe(20);
    expect(q.leadMs).toBe(100);
    expect(q.gainDb).toBe(autoGain(snd()));
    expect(q.evidence).toBe("Hayden dropped it on the timeline");
    expect(at(r.p, r.id)).toBe(F(25_000));
    // The block starts a lead before the hit.
    expect(laneBlocks(r.p)[0]!.startF).toBe(F(25_000) - 6);
  });

  it("dropping on a gap makes a free sound at that timeline time; past the end too", () => {
    const p = lift(proj(), 2);
    const r = placeSound(p, snd(), F(25_000), { placedBy: "library" });
    expect(cue(r.p, r.id).anchor).toBe("sequence");
    expect(cue(r.p, r.id).seqF).toBe(F(25_000));
    expect(cue(r.p, r.id).evidence).toMatch(/library/);
    const r2 = placeSound(proj(), snd(), F(80_000), { placedBy: "drag" });
    expect(cue(r2.p, r2.id).anchor).toBe("sequence");
  });

  it("a comedy sound on a protected clip asks first; yes is logged as that clip's override", () => {
    let p = proj();
    const emo = p.tags.find((t) => /emotional/i.test(t.name))!;
    const c2 = allClips(p)[2]!;
    p = { ...p, seq: { ...p.seq, items: p.seq.items.map((it) => (it.kind === "clip" && it.clip.id === c2.id ? { ...it, clip: { ...it.clip, tags: [emo.id] } } : it)) } };
    expect(guardAt(p, "comedy", F(25_000))).toEqual({ clipId: c2.id, tag: emo.name });
    expect(guardAt(p, "impact", F(25_000))).toBeNull();
    expect(guardAt(p, "comedy", F(5_000))).toBeNull();
    const r = placeSound(p, snd(), F(25_000), { placedBy: "drag", allowOn: c2.id });
    expect(sfxOf(r.p).overrides).toContain(c2.id);
    expect(cue(r.p, r.id).override).toBe(true);
  });

  it("one drop is exactly one undo step, and undo takes it back", () => {
    const p0 = proj();
    let h = start(p0);
    h = commit(h, placeSound(p0, snd(), F(5_000), { placedBy: "drag" }).p, "Drop sound");
    expect(sfxOf(h.present).cues).toHaveLength(1);
    h = undo(h);
    expect(h.present).toBe(p0);
  });
});

describe("Drag Anywhere M2: moving, nudging, trimming, swapping", () => {
  const base = () => placeSound(proj(), snd(), F(25_000), { placedBy: "drag", now: 1 });

  it("moves across clips re-anchor to the footage under the new spot, and onto a gap become free", () => {
    const b0 = base();
    let p = b0.p;
    const id = b0.id;
    p = moveCue(p, id, F(45_000))!;
    expect(cue(p, id).clipId).toBe(allClips(p)[3]!.id);
    expect(cue(p, id).moved).toBe(true);
    expect(at(p, id)).toBe(F(45_000));
    p = lift(p, 0);
    p = moveCue(p, id, F(5_000))!;
    expect(cue(p, id).anchor).toBe("sequence");
    expect(moveCue(p, id, F(5_000))).toBeNull();
  });

  it("nudges by sequence frames, never before 0", () => {
    const b0 = base();
    let p = b0.p;
    const id = b0.id;
    p = nudgeCue(p, id, 1)!;
    expect(at(p, id)).toBe(F(25_000) + 1);
    p = nudgeCue(p, id, -10)!;
    expect(at(p, id)).toBe(F(25_000) - 9);
    const r = placeSound(proj(), snd(), 3, { placedBy: "drag" });
    expect(at(nudgeCue(r.p, r.id, -10)!, r.id)).toBe(0);
  });

  it("head trim keeps the hit where it is (block start moves); with Ctrl the start stays and the hit moves", () => {
    const { p, id } = base();
    const before = laneBlocks(p)[0]!;
    const a = trimHead(p, id, 70)!;
    expect(cue(a, id).soundStartMs).toBe(70);
    expect(cue(a, id).leadMs).toBe(50);
    expect(at(a, id)).toBe(before.hitF);
    expect(laneBlocks(a)[0]!.startF).toBe(before.hitF - 3);
    // Never past the hit while keeping it.
    expect(cue(trimHead(p, id, 500)!, id).soundStartMs).toBe(120);
    const b = trimHead(p, id, 70, true)!;
    expect(laneBlocks(b)[0]!.startF).toBe(before.startF);
    expect(at(b, id)).toBe(before.startF + 3);
    expect(trimHead(p, id, 20)).toBeNull();
  });

  it("tail trim sets soundEndMs; back to the file's end drops the field again", () => {
    const { p, id } = base();
    const a = trimTail(p, id, 400)!;
    expect(cue(a, id).soundEndMs).toBe(400);
    expect(cueSpan(a, cue(a, id), 0).endF).toBe(F(380));
    const b = trimTail(a, id, 5_000)!;
    expect("soundEndMs" in cue(b, id)).toBe(false);
    expect(cue(trimTail(p, id, 0)!, id).soundEndMs).toBe(60);
  });

  it("swap keeps the place and hit; gain re-suggested unless Hayden changed it", () => {
    const { p, id } = base();
    const other = snd({ id: "s2", hash: "hz", name: "Zap", lufs: -24, attackMs: 40, headMs: 0, category: "impact" });
    const a = replaceCueSound(p, id, other)!;
    expect(cue(a, id).soundName).toBe("Zap");
    expect(at(a, id)).toBe(F(25_000));
    expect(cue(a, id).gainDb).toBe(autoGain(other));
    const kept: SfxCue = { ...cue(p, id), gainDb: -9 };
    const p2 = { ...p, sfx: { ...sfxOf(p), cues: [kept] } };
    expect(cue(replaceCueSound(p2, id, other, true)!, id).gainDb).toBe(-9);
    expect(replaceCueSound(p, id, snd())).toBeNull();
  });
});

describe("Drag Anywhere M2: snapping", () => {
  const feats: Features = { voice: new Uint8Array(1400).fill(0).map((_, i) => (i >= 410 && i < 440 ? 1 : 0)), hitTimes: [22_500], fights: [], reactions: [], words: [{ startMs: 21_000, endMs: 21_400, text: "no" }] };
  const opts = (p: Project) => ({ playhead: F(26_000), f0: 0, f1: F(70_000), words: true, voice: true, game: true, featuresOf: (c: Clip) => (c.mediaKey === allClips(p)[0]!.mediaKey ? feats : null) });

  it("lists playhead, clip edges, markers, sound hits, words, voice and game hits with what they are", () => {
    const { p } = placeSound(proj(), snd(), F(28_000), { placedBy: "drag" });
    const t = snapTargets({ ...p, seq: { ...p.seq, markers: [{ id: "m", frame: F(27_000), name: "boom", note: "", color: "" }] } }, opts(p));
    const has = (f: number, what: string) => t.some((x) => x.f === f && x.what === what);
    expect(has(F(26_000), "playhead")).toBe(true);
    expect(has(F(20_000), "clip start")).toBe(true);
    expect(has(F(27_000), "marker 'boom'")).toBe(true);
    expect(has(F(28_000), "'Bonk' hit")).toBe(true);
    expect(has(F(21_000), "word 'no'")).toBe(true);
    expect(has(F(21_400), "end of 'no'")).toBe(true);
    expect(has(F(20_500), "voice starts")).toBe(true);
    expect(has(F(22_000), "voice stops")).toBe(true);
    expect(has(F(22_500), "game hit")).toBe(true);
  });

  it("snaps to the nearest target within the threshold, else stays; the dragged sound never snaps to itself", () => {
    const { p, id } = placeSound(proj(), snd(), F(28_000), { placedBy: "drag" });
    const t = snapTargets(p, { ...opts(p), except: id });
    expect(t.some((x) => x.what === "'Bonk' hit")).toBe(false);
    expect(snapTo(F(21_000) + 3, t, 6)).toEqual({ f: F(21_000), what: "word 'no'" });
    expect(snapTo(F(24_000), t, 6)).toEqual({ f: F(24_000), what: null });
    expect(snapTo(F(21_000) + 3, [], 6).what).toBeNull();
  });

  it("the toggles leave words, voice and game hits out", () => {
    const { p } = placeSound(proj(), snd(), F(28_000), { placedBy: "drag" });
    const t = snapTargets(p, { ...opts(p), words: false, voice: false, game: false });
    expect(t.some((x) => /word|voice|game/.test(x.what))).toBe(false);
  });
});

describe("Drag Anywhere M2: free sounds follow ripple edits before them, like markers", () => {
  const free = (seqMs: number) => {
    const p = lift(proj(), 2);
    return placeSound(p, snd(), F(seqMs), { placedBy: "drag" });
  };

  it("a ripple delete before a free sound pulls it earlier by the clip's length", () => {
    const { p, id } = free(25_000);
    const next = followRipple(p, ripple(p, 0));
    expect(at(next, id)).toBe(F(15_000));
  });

  it("a lift, an edit after it, or a trim after it leaves it where it is", () => {
    const { p, id } = free(25_000);
    const lifted = lift(p, 0);
    expect(at(followRipple(p, lifted), id)).toBe(F(25_000));
    expect(followRipple(p, lifted)).toBe(lifted);
    const after = ripple(p, 3);
    expect(at(followRipple(p, after), id)).toBe(F(25_000));
  });

  it("moving a clip from before the sound to after it pulls the sound earlier; nothing else moves", () => {
    const { p, id } = free(25_000);
    const moved = moveTo(p, allClips(p)[0]!.id, allClips(p).length);
    const next = followRipple(p, moved);
    expect(at(next, id)).toBe(F(15_000));
    expect(rippleShift(p, p)(F(25_000))).toBe(0);
  });

  it("property: sounds on footage are never touched by the ripple rule; free ones never go below 0", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.constantFrom("ripple", "lift", "move"), fc.nat(10)), { maxLength: 6 }), fc.integer({ min: 20_000, max: 29_000 }), (steps, ms) => {
        const b0 = free(ms);
        let p = b0.p;
        const id = b0.id;
        expect(cue(p, id).anchor).toBe("sequence");
        const onFoot = placeSound(p, snd({ hash: "h2" }), F(5_000), { placedBy: "drag" });
        p = onFoot.p;
        for (const [k, i] of steps) {
          const cs = allClips(p);
          if (!cs.length) break;
          const c = cs[i % cs.length]!;
          const next = k === "ripple" ? remove(p, [c.id], { ripple: true, confirmFight: true }).p : k === "lift" ? remove(p, [c.id], { ripple: false, confirmFight: true }).p : moveTo(p, c.id, (i * 7) % cs.length);
          const after = followRipple(p, next);
          expect(cue(after, onFoot.id)).toEqual(cue(next, onFoot.id));
          expect(cue(after, id).seqF!).toBeGreaterThanOrEqual(0);
          p = after;
        }
      }),
      { numRuns: 150 },
    );
  });
});
