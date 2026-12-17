/**
 * Swipe Picks on a real project: each swipe is one undo step, only Keep approves, protected clips get no comedy,
 * the saved file holds decisions (not the hand), and only kept sounds reach the exports.
 */
import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { allClips } from "../../edit/ops";
import type { Clip, Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { commit, start, undo } from "../../edit/history";
import { parseProject, serialise } from "../../edit/projectfile";
import { DEFAULT_PREFS, type Sound } from "../types";
import { autoTag } from "../library/autoTag";
import { cuesOf, defaultSfx, sfxOf } from "../engine/board";
import { picksFor } from "../engine/picks";
import { COMEDY_CATS, DEFAULT_PICK_PREFS } from "../engine/palette";
import type { IdeaCtx } from "../engine/ideas";
import { emptyTaste } from "../engine/taste";
import { sfxPlan } from "../exportPlan";
import { toXmeml } from "../../export/xmeml";
import { toEdl } from "../../export/edl";
import { toCsv } from "../../export/csv";
import type { Safety } from "../../state/analysis";
import { cardAt, correctMoment, handFor, keep, leaveClean, replace, rerollHand, skip, stripHands, switchCue, unkeep, type SwipeCtx } from "./session";

let n = 0;
function snd(name: string, durMs = 800, o: Partial<Sound> = {}): Sound {
  n++;
  return { id: `s${String(n).padStart(3, "0")}`, hash: `h${n}`, path: `C:/S/${name}.wav`, folderId: "f", name, subdirs: [], durMs, lufs: -16, truePeakDb: -3, attackMs: 10, headMs: 0, peaks: [], offline: false, licence: "Mine", favourite: false, neverSuggest: false, tagSource: "auto", ...autoTag(name, [], durMs), ...o };
}
const SOUNDS = [
  snd("Sad Trombone", 1400),
  snd("Womp Womp", 1100),
  snd("Fail Buzzer", 700),
  snd("Record Scratch", 600),
  snd("Tape Stop", 900),
  snd("Freeze Frame Stop", 400),
  snd("Bonk", 350),
  snd("Boing Cartoon 01", 700),
  snd("Boing Cartoon 02", 650),
  snd("Crowd Gasp", 1100),
  snd("Huh Question", 500),
  snd("Deep Boom Hit", 900),
  snd("Punch Thud", 350),
  snd("Soft Impact", 800, { lufs: -22 }),
  snd("Whoosh Soft", 600, { lufs: -22 }),
  snd("Tension Riser", 4000, { lufs: -24, attackMs: 1300 }),
  snd("Wind Ambience Long", 20_000, { lufs: -26, attackMs: 3000 }),
];

/** 2 min recording: talk 0–10 s, fight 10–20 s, talk 20–30 s (reaction), quiet 30–60 s, talk 60–70 s. */
const FUNNY = 2;
const CINEMATIC = 5;
function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK", { reaction: true }), seg(30_000, 60_000, "QUIET"), seg(60_000, 70_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const tag = (p: Project, i: number, t: number): Project => ({ ...p, seq: { ...p.seq, items: p.seq.items.map((it, j) => (j === i && it.kind === "clip" ? { kind: "clip", clip: { ...it.clip, tags: [...it.clip.tags, t] } } : it)) } });
const clipAt = (p: Project, i: number): Clip => allClips(p)[i]!;
function voice(len: number, runs: [number, number][]): Uint8Array {
  const v = new Uint8Array(Math.ceil(len / 50));
  for (const [a, b] of runs) for (let i = a / 50; i < b / 50; i++) v[i] = 1;
  return v;
}
const SAFETY: Safety = { hitTimes: new Float64Array([12_000, 15_000]), voice: voice(120_000, [[21_000, 23_000], [26_000, 27_000], [61_000, 62_000]]), voicePad: new Uint8Array(0), active: new Uint8Array(0), gameSt: null, gameBase: null, gameBleed: null, durationMs: 120_000 };
const CTX: IdeaCtx = { sounds: SOUNDS, prefs: DEFAULT_PREFS, taste: emptyTaste(), safety: () => SAFETY, words: () => [] };
const PREFS = { ...DEFAULT_PICK_PREFS, threshold: 30 };

/** What the panel does on each swipe: read the hand on screen, apply one action. */
function at(p: Project, clipIdx = 2): SwipeCtx {
  const clip = clipAt(p, clipIdx);
  // As the panel does: the pool for the moment the stored hand was dealt for.
  const picks = picksFor(p, clip, CTX, PREFS, { cueIdx: sfxOf(p).picks?.[clip.id]?.hand?.cueIdx });
  return { p, clip, picks, hand: handFor(p, clip, picks, 3, SOUNDS), sounds: SOUNDS, now: 1000 };
}
const handOf = (p: Project, i = 2) => at(p, i).hand;
const shown = (p: Project, i = 2) => handOf(p, i).slots.map((s) => s.hash);
const approved = (p: Project) => sfxOf(p).cues.filter((q) => q.status === "approved");

describe("Swipe Picks on a project", () => {
  it("a funny clip gets up to three fitting cards; dealing stores nothing", () => {
    const p = tag(proj(), 2, FUNNY);
    const x = at(p);
    const cards = x.hand.slots.map((_, i) => cardAt(x.picks, x.hand, i));
    expect(cards.filter(Boolean).length).toBe(3);
    for (const c of cards) expect(c!.score).toBeGreaterThanOrEqual(PREFS.threshold);
    expect(sfxOf(p).picks).toBeUndefined();
  });

  it("keep approves exactly that sound at its cue; the slot shows it as kept", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const x = at(p0);
    const c = cardAt(x.picks, x.hand, 1)!;
    const p1 = keep(x, 1)!;
    const a = approved(p1);
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ soundHash: c.sound.hash, status: "approved", source: "suggested", decidedAt: 1000 });
    expect(handOf(p1).slots[1]).toEqual({ hash: c.sound.hash, cueId: a[0]!.id });
    expect(keep(at(p1), 1)).toBeNull();
  });

  it("replace changes only that slot, remembers the sound for this clip, and never approves", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const before = shown(p0);
    const p1 = replace(at(p0), 1)!;
    const after = shown(p1);
    expect(after[0]).toBe(before[0]);
    expect(after[2]).toBe(before[2]);
    expect(after[1]).not.toBe(before[1]);
    expect(sfxOf(p1).picks![clipAt(p1, 2).id]!.rejected).toEqual([before[1]]);
    expect(approved(p1)).toHaveLength(0);
  });

  it("every action is exactly one undo step back to the same state", () => {
    let p = tag(proj(), 2, FUNNY);
    let h = start(p);
    const steps: [string, (x: SwipeCtx) => Project | null][] = [
      ["keep", (x) => keep(x, 0)],
      ["replace", (x) => replace(x, 1)],
      ["skip", (x) => skip(x, 2)],
      ["reroll", rerollHand],
      ["unkeep", (x) => unkeep(x, 0)],
      ["clean", leaveClean],
    ];
    const states = [p];
    for (const [label, f] of steps) {
      const next = f(at(h.present));
      expect(next, label).not.toBeNull();
      h = commit(h, next!, label);
      states.push(h.present);
    }
    for (let i = states.length - 2; i >= 0; i--) {
      h = undo(h);
      expect(h.present).toEqual(states[i]);
    }
    p = h.present;
    expect(approved(p)).toHaveLength(0);
  });

  it("a re-roll can be undone to the previous hand, kept cards stay through it", () => {
    const p0 = keep(at(tag(proj(), 2, FUNNY)), 0)!;
    const p1 = rerollHand(at(p0));
    expect(handOf(p1).slots[0]).toEqual(handOf(p0).slots[0]);
    expect(shown(p1).slice(1)).not.toEqual(shown(p0).slice(1));
    expect(undo(commit(start(p0), p1, "reroll")).present).toBe(p0);
  });

  it("random swipes never approve a sound without a keep, and never put a sound twice in one hand", () => {
    const ops = ["keep", "replace", "skip", "reroll", "unkeep"] as const;
    fc.assert(
      fc.property(fc.array(fc.record({ op: fc.constantFrom(...ops), i: fc.integer({ min: 0, max: 2 }) }), { maxLength: 25 }), (seq) => {
        let p = tag(proj(), 2, FUNNY);
        let keeps = 0;
        for (const { op, i } of seq) {
          const x = at(p);
          const next = op === "keep" ? keep(x, i) : op === "replace" ? replace(x, i) : op === "skip" ? skip(x, i) : op === "reroll" ? rerollHand(x) : unkeep(x, i);
          if (op === "keep" && next) keeps++;
          if (op === "unkeep" && next) keeps--;
          if (next) p = next;
          expect(approved(p).length).toBe(keeps);
          const on = shown(p).filter(Boolean);
          expect(new Set(on).size).toBe(on.length);
          const rej = new Set(sfxOf(p).picks?.[clipAt(p, 2).id]?.rejected ?? []);
          for (const s of handOf(p).slots) if (!s.cueId && s.hash) expect(rej.has(s.hash)).toBe(false);
        }
      }),
      { numRuns: 60 },
    );
  });

  it("a protected clip gets no comedy cards; a cinematic sound can still be kept there", () => {
    const p0 = tag(tag(proj(), 2, FUNNY), 2, CINEMATIC);
    const x = at(p0);
    expect(x.picks.pool.length).toBeGreaterThan(0);
    for (const c of x.picks.pool) expect(COMEDY_CATS).not.toContain(c.sound.category);
    const p1 = keep(x, 0)!;
    expect(approved(p1)).toHaveLength(1);
    expect(approved(p1)[0]!.override).toBeUndefined();
  });

  it("the saved file holds decisions, not the hand; reopening deals a fresh hand without the replaced sounds", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const gone = shown(p0)[0]!;
    const p1 = keep(at(replace(at(p0), 0)!), 1)!;
    const back = parseProject(serialise(p1, null));
    const rec = sfxOf(back).picks![clipAt(back, 2).id]!;
    expect(rec.hand).toBeUndefined();
    expect(rec.rejected).toEqual([gone]);
    expect(approved(back)).toHaveLength(1);
    expect(shown(back)).not.toContain(gone);
    // A project nobody swiped in saves exactly as before.
    expect(stripHands(p0)).toBe(p0);
    expect(JSON.parse(serialise(p0, null)).sfx.picks).toBeUndefined();
  });

  it("re-dealt cards after leave-clean: the clip is decided, nothing is approved", () => {
    const p1 = leaveClean(at(keep(at(tag(proj(), 2, FUNNY)), 0)!));
    expect(approved(p1)).toHaveLength(0);
    expect(cuesOf(p1, clipAt(p1, 2)).some((q) => q.status === "clean")).toBe(true);
  });
});

describe("Swipe Picks in the exports", () => {
  const ids = (p: Project): Project => ({ ...p, sfx: { ...sfxOf(p), cues: sfxOf(p).cues.map((q, i) => ({ ...q, id: `q${i}`, createdAt: 1, decidedAt: 2 })) } });

  it("with nothing kept (only replaces, skips and re-rolls), every export is byte-identical to no Swipe Picks at all", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const p1 = rerollHand(at(skip(at(replace(at(p0), 0)!), 1)!));
    expect(toXmeml(p1)).toBe(toXmeml(p0));
    expect(toEdl(p1)).toBe(toEdl(p0));
    expect(toCsv(p1)).toBe(toCsv(p0));
    expect(sfxPlan(p1).marks).toHaveLength(0);
  });

  it("a kept sound is the only marker; replaced and skipped cards never go out", () => {
    const p0 = tag(proj(), 2, FUNNY);
    let p = replace(at(p0), 0)!;
    p = skip(at(p), 2)!;
    const x = at(p);
    const kept = cardAt(x.picks, x.hand, 1)!;
    p = ids(keep(x, 1)!);
    const plan = sfxPlan(p);
    expect(plan.marks.map((m) => m.name)).toEqual([`SFX: ${kept.sound.name}`]);
    const xml = toXmeml(p);
    expect(xml).toContain(`SFX: ${kept.sound.name}`);
    expect((xml.match(/SFX: /g) ?? []).length).toBe(1);
    expect(toEdl(p)).toContain(kept.sound.name);
  });
  it("correcting the moment re-deals the cards that aren't kept for it, is remembered for the clip, and is one undo step", () => {
    const p0 = keep(at(tag(proj(), 2, FUNNY)), 0)!;
    const x = at(p0);
    const kept = x.hand.slots[0]!;
    const detected = x.picks.intents[0]!.intent;
    const want = detected === "hype" ? "fail" : "hype";
    const next = picksFor(p0, x.clip, CTX, PREFS, { cueIdx: x.hand.cueIdx, intent: want });
    const p1 = correctMoment(x, want, next)!;
    expect(p1).not.toBeNull();
    const y = at(p1);
    expect(sfxOf(p1).picks![x.clip.id]!.intent).toBe(want);
    expect(y.picks.intents[0]!.intent).toBe(want);
    // The kept card stays where it was; the others come from the new moment's pool (or stay empty: never padded).
    expect(y.hand.slots[0]).toEqual(kept);
    for (let i = 1; i < y.hand.slots.length; i++) {
      const h = y.hand.slots[i]!.hash;
      if (h) expect(next.pool.some((c) => c.sound.hash === h)).toBe(true);
    }
    expect(y.hand.rerolls).toBe(0);
    expect(approved(p1)).toHaveLength(1);
    // Same moment again: nothing to do. Back to detected: the correction goes.
    expect(correctMoment(y, want, next)).toBeNull();
    const p2 = correctMoment(y, null, picksFor(p1, y.clip, CTX, PREFS, { cueIdx: y.hand.cueIdx, intent: null }))!;
    expect(sfxOf(p2).picks![x.clip.id]!.intent).toBeUndefined();
    expect(at(p2).picks.intents[0]!.intent).toBe(detected);
    // One step each.
    let h = start(p0);
    h = commit(h, p1, "moment");
    h = commit(h, p2, "moment back");
    expect(undo(h).present).toEqual(p1);
    expect(undo(undo(h)).present).toEqual(p0);
  });

  it("a hype correction never deals a fail sound; a protected clip stays cinematic whatever the moment", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const x = at(p0);
    const p1 = correctMoment(x, "hype", picksFor(p0, x.clip, CTX, PREFS, { cueIdx: x.hand.cueIdx, intent: "hype" }));
    const cats = (p: Project) => at(p).hand.slots.flatMap((s, i) => (s.hash ? [cardAt(at(p).picks, at(p).hand, i)!.sound.category] : []));
    expect(p1).not.toBeNull();
    expect(cats(p1!)).not.toContain("fail");
    const q0 = tag(proj(), 2, CINEMATIC);
    const y = at(q0);
    const q1 = correctMoment(y, "fail", picksFor(q0, y.clip, CTX, PREFS, { cueIdx: y.hand.cueIdx, intent: "fail" }));
    expect(q1).not.toBeNull();
    for (const c of cats(q1!)) expect(COMEDY_CATS).not.toContain(c);
  });

  it("switching the cue re-deals the cards that aren't kept for that moment (one undo step); the same cue is a no-op", () => {
    const p0 = tag(proj(), 2, FUNNY);
    const x = at(p0);
    expect(switchCue(x, x.picks)).toBeNull();
    expect(x.picks.cues.length).toBeGreaterThan(1);
    const other = x.picks.cueIdx === 0 ? 1 : 0;
    const next = picksFor(p0, x.clip, CTX, PREFS, { cueIdx: other });
    const p1 = switchCue(x, next)!;
    const y = at(p1);
    expect(y.hand.cueIdx).toBe(other);
    expect(y.picks.cueIdx).toBe(other);
    for (const s of y.hand.slots) if (s.hash) expect(next.pool.some((c) => c.sound.hash === s.hash)).toBe(true);
    // Keeping on the new cue puts the sound at that moment.
    const p2 = keep(y, 0)!;
    expect(approved(p2)[0]!.srcF).toBeDefined();
    expect(undo(commit(start(p0), p1, "cue")).present).toEqual(p0);
  });
});
