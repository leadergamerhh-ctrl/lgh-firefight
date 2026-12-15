import { describe, expect, it } from "vitest";
import { allClips, moveClip, moveTo, razor, remove, rippleTrim } from "../../edit/ops";
import { layout, type Clip, type Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { DEFAULT_PREFS, type Sound } from "../types";
import { autoTag } from "../library/autoTag";
import { anchor, approvedPlaced, clipState, defaultSfx, orphaned, sfxOf, usesOf } from "./board";
import { allowComedy, approve, GuardedError, leaveClean, nudge, reject, setGain, undecide } from "./decide";
import { ideasFor, NEIGHBOUR_GUARD_MS, needsDecision, type IdeaCtx } from "./ideas";
import { emptyTaste } from "./taste";
import type { Safety } from "../../state/analysis";

let n = 0;
function snd(name: string, durMs = 800): Sound {
  n++;
  return { id: `s${String(n).padStart(3, "0")}`, hash: `h${n}`, path: `C:/S/${name}.wav`, folderId: "f", name, subdirs: [], durMs, lufs: -16, truePeakDb: -3, attackMs: 10, headMs: 0, peaks: [], offline: false, licence: "Mine", favourite: false, neverSuggest: false, tagSource: "auto", ...autoTag(name, [], durMs) };
}
const SOUNDS = [snd("Sad Trombone"), snd("Bonk"), snd("Record Scratch"), snd("Crowd Gasp"), snd("Deep Boom Hit"), snd("Freeze Stop"), snd("Whoosh"), snd("Dark Drone", 12_000)];

/** 2 min recording: talk 0–10 s, fight 10–20 s, talk 20–30 s (reaction), quiet 30–60 s, talk 60–70 s. */
function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK", { reaction: true }), seg(30_000, 60_000, "QUIET"), seg(60_000, 70_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const FUNNY = 2;
const CINEMATIC = 5;
const tag = (p: Project, i: number, t: number): Project => ({ ...p, seq: { ...p.seq, items: p.seq.items.map((it, j) => (j === i && it.kind === "clip" ? { kind: "clip", clip: { ...it.clip, tags: [...it.clip.tags, t] } } : it)) } });
const clipAt = (p: Project, i: number): Clip => allClips(p)[i]!;

function voice(len: number, runs: [number, number][]): Uint8Array {
  const v = new Uint8Array(Math.ceil(len / 50));
  for (const [a, b] of runs) for (let i = a / 50; i < b / 50; i++) v[i] = 1;
  return v;
}
const SAFETY: Safety = { hitTimes: new Float64Array([12_000, 15_000]), voice: voice(120_000, [[21_000, 23_000], [26_000, 27_000], [61_000, 62_000]]), voicePad: new Uint8Array(0), active: new Uint8Array(0), gameSt: null, gameBase: null, gameBleed: null, durationMs: 120_000 };
const ctx = (o: Partial<IdeaCtx> = {}): IdeaCtx => ({ sounds: SOUNDS, prefs: DEFAULT_PREFS, taste: emptyTaste(), safety: () => SAFETY, words: () => [], ...o });

describe("SFX Board on a project", () => {
  it("finds the tags by name: Funny triggers, Cinematic (and Emotional when present) are protected", () => {
    const s = defaultSfx([...proj().tags, { id: 9, name: "Emotional", color: "#000" }]);
    expect(s.funnyTag).toBe(FUNNY);
    expect(s.protectedTags).toEqual([CINEMATIC, 9]);
  });

  it("offers 2–3 ideas for a funny clip, each with evidence from the analysis", () => {
    const p = tag(proj(), 2, FUNNY);
    const r = ideasFor(p, clipAt(p, 2), ctx());
    expect(r.state).toBe("needs");
    expect(r.ideas.length).toBeGreaterThanOrEqual(2);
    expect(r.ideas.length).toBeLessThanOrEqual(3);
    for (const i of r.ideas) {
      expect(i.cue.srcMs).toBeGreaterThanOrEqual(20_250);
      expect(i.cue.srcMs).toBeLessThanOrEqual(29_750);
      expect(i.why.length).toBeGreaterThan(10);
      expect(["comedy", "fail", "reaction", "impact", "stop"]).toContain(i.sound.category);
    }
    expect(r.rough).toBe(false);
  });

  it("protected clips get nothing until Hayden allows it, and approving there is refused", () => {
    let p = tag(tag(proj(), 2, FUNNY), 2, CINEMATIC);
    const c = clipAt(p, 2);
    expect(ideasFor(p, c, ctx()).state).toBe("guarded");
    expect(ideasFor(p, c, ctx()).ideas).toEqual([]);
    const idea = ideasFor(tag(proj(), 2, FUNNY), clipAt(tag(proj(), 2, FUNNY), 2), ctx()).ideas[0]!;
    expect(() => approve(p, c, idea)).toThrow(GuardedError);
    p = allowComedy(p, c.id, true);
    const r = ideasFor(p, clipAt(p, 2), ctx());
    expect(r.ideas.length).toBeGreaterThan(0);
    p = approve(p, clipAt(p, 2), r.ideas[0]!);
    expect(sfxOf(p).cues[0]!.override).toBe(true);
    // Taking the permission back takes the override sound off.
    p = allowComedy(p, c.id, false);
    expect(approvedPlaced(p)).toHaveLength(0);
  });

  it("without analysis the cue is a rough guess and says so", () => {
    const p = tag(proj(), 2, FUNNY);
    const r = ideasFor(p, clipAt(p, 2), ctx({ safety: () => undefined }));
    expect(r.rough).toBe(true);
    expect(r.ideas[0]!.cue.evidence).toMatch(/REACTION point|nothing stood out/);
  });

  it("no library: a plain message, no ideas", () => {
    const p = tag(proj(), 2, FUNNY);
    expect(ideasFor(p, clipAt(p, 2), ctx({ sounds: [] })).none).toMatch(/Add a sound folder/);
  });

  it("approve → the cue sits on the sequence; trims, moves and splits keep it on the same moment", () => {
    let p = tag(proj(), 2, FUNNY);
    const idea = ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!;
    p = approve(p, clipAt(p, 2), idea);
    expect(clipState(p, clipAt(p, 2))).toBe("approved");
    const cue = sfxOf(p).cues[0]!;
    const srcMsOf = (q: Project) => {
      const a = anchor(q, cue.mediaKey, cue.srcF)!;
      const pl = layout(q).find((x) => x.item.kind === "clip" && x.item.clip.id === a.clip.id)!;
      return a.clip.inF + (a.seqF - pl.start); // 60 fps both sides
    };
    const before = srcMsOf(p);
    expect(before).toBe(cue.srcF);
    // Ripple-trim the first clip: the cue moves earlier on the sequence but stays on the same recording frame.
    const seqBefore = anchor(p, cue.mediaKey, cue.srcF)!.seqF;
    p = rippleTrim(p, 60, "start").p;
    expect(anchor(p, cue.mediaKey, cue.srcF)!.seqF).toBe(seqBefore - 60);
    expect(srcMsOf(p)).toBe(cue.srcF);
    // Move the clip earlier.
    p = moveClip(p, clipAt(p, 2).id, -1);
    expect(srcMsOf(p)).toBe(cue.srcF);
    // Split it: the cue follows whichever half holds its frame.
    const a = anchor(p, cue.mediaKey, cue.srcF)!;
    const pl = layout(p).find((x) => x.item.kind === "clip" && x.item.clip.id === a.clip.id)!;
    p = razor(p, pl.start + 30).p;
    expect(srcMsOf(p)).toBe(cue.srcF);
    expect(approvedPlaced(p)).toHaveLength(1);
  });

  it("cutting the moment out orphans the cue (kept, never placed); undo-style restore brings it back", () => {
    let p = tag(proj(), 2, FUNNY);
    p = approve(p, clipAt(p, 2), ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!);
    const kept = p;
    p = remove(p, [clipAt(p, 2).id], { ripple: true }).p;
    expect(approvedPlaced(p)).toHaveLength(0);
    expect(orphaned(p)).toHaveLength(1);
    expect(sfxOf(p).cues).toHaveLength(1);
    expect(approvedPlaced(kept)).toHaveLength(1);
  });

  it("reject hides that sound for this clip; leave clean and undecide", () => {
    let p = tag(proj(), 2, FUNNY);
    const first = ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!;
    p = reject(p, clipAt(p, 2), first, "vibe");
    expect(ideasFor(p, clipAt(p, 2), ctx()).ideas.map((i) => i.sound.hash)).not.toContain(first.sound.hash);
    expect(clipState(p, clipAt(p, 2))).toBe("rejected");
    p = approve(p, clipAt(p, 2), ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!);
    p = leaveClean(p, clipAt(p, 2));
    expect(clipState(p, clipAt(p, 2))).toBe("clean");
    expect(approvedPlaced(p)).toHaveLength(0);
    expect(needsDecision(p)).toHaveLength(0);
    const clean = sfxOf(p).cues.find((q) => q.status === "clean")!;
    p = undecide(p, clean.id);
    expect(needsDecision(p).map((c) => c.id)).toEqual([clipAt(p, 2).id]);
  });

  it("no repeats: an approved sound isn't offered again nearby", () => {
    let p = tag(tag(proj(), 2, FUNNY), 4, FUNNY);
    const idea = ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!;
    p = approve(p, clipAt(p, 2), idea);
    expect(usesOf(p)).toHaveLength(1);
    expect(ideasFor(p, clipAt(p, 4), ctx()).ideas.map((i) => i.sound.hash)).not.toContain(idea.sound.hash);
  });

  it("nudge stays inside the clip; gain is clamped to half-dB steps", () => {
    let p = tag(proj(), 2, FUNNY);
    p = approve(p, clipAt(p, 2), ideasFor(p, clipAt(p, 2), ctx()).ideas[0]!);
    const id = sfxOf(p).cues[0]!.id;
    const c = clipAt(p, 2);
    p = nudge(p, id, -100_000);
    expect(sfxOf(p).cues[0]!.srcF).toBe(c.inF);
    p = nudge(p, id, 10);
    expect(sfxOf(p).cues[0]!.srcF).toBe(c.inF + 10);
    p = setGain(p, id, 3.26);
    expect(sfxOf(p).cues[0]!.gainDb).toBe(3.5);
    p = setGain(p, id, 99);
    expect(sfxOf(p).cues[0]!.gainDb).toBe(12);
  });

  it("only funny clips need decisions, in timeline order", () => {
    const p = tag(tag(proj(), 4, FUNNY), 0, FUNNY);
    expect(needsDecision(p).map((c) => c.id)).toEqual([clipAt(p, 0).id, clipAt(p, 4).id]);
  });

  it("neighbour guard: no idea within 2 s of where a protected clip starts", () => {
    // The funny clip ends at 24 s, so its moments sit close to where the next clip starts.
    const full = tag(proj(), 2, FUNNY);
    const base: Project = { ...full, seq: { ...full.seq, items: full.seq.items.map((it) => (it.kind === "clip" && it.clip.id === clipAt(full, 2).id ? { kind: "clip", clip: { ...it.clip, outF: 24 * 60 } } : it)) } };
    const next = layout(base).find((x) => x.item.kind === "clip" && x.item.clip.id === clipAt(base, 3).id)!;
    const startMs = (next.start / 60) * 1000;
    const seqMsOf = (p: Project, srcMs: number) => anchor(p, clipAt(p, 2).mediaKey, Math.round((srcMs / 1000) * 60))!.seqMs;
    // Unprotected neighbour: ideas may land right up to the cut.
    const free = ideasFor(base, clipAt(base, 2), ctx()).ideas;
    // Protected neighbour (Cinematic): every idea keeps 2 s away from its start.
    const guarded = tag(base, 3, CINEMATIC);
    const r = ideasFor(guarded, clipAt(guarded, 2), ctx());
    for (const i of r.ideas) expect(Math.abs(seqMsOf(guarded, i.cue.srcMs) - startMs)).toBeGreaterThanOrEqual(NEIGHBOUR_GUARD_MS);
    const near = free.filter((i) => Math.abs(seqMsOf(base, i.cue.srcMs) - startMs) < NEIGHBOUR_GUARD_MS);
    for (const i of near) expect(r.ideas.some((x) => x.cue.srcMs === i.cue.srcMs)).toBe(false);
    expect(near.length).toBeGreaterThan(0);
    // The rule follows the timeline: once the protected clip moves away, the guard goes with it.
    const prot = clipAt(guarded, 3).id;
    const moved = moveTo(guarded, prot, 0);
    const funny = allClips(moved).find((c) => c.tags.includes(FUNNY))!;
    expect(ideasFor(moved, funny, ctx()).ideas.map((i) => i.cue.srcMs)).toEqual(free.map((i) => i.cue.srcMs));
  });

  it("a clip under half a second says so in plain words; an offline library says to plug the drive in", () => {
    let p = tag(proj(), 2, FUNNY);
    const c = clipAt(p, 2);
    p = { ...p, seq: { ...p.seq, items: p.seq.items.map((it) => (it.kind === "clip" && it.clip.id === c.id ? { kind: "clip", clip: { ...it.clip, outF: it.clip.inF + 20 } } : it)) } };
    const short = ideasFor(p, clipAt(p, 2), ctx());
    expect(short.ideas).toEqual([]);
    expect(short.none).toMatch(/^Too short for a sound cue/);
    const q = tag(proj(), 2, FUNNY);
    const off = ideasFor(q, clipAt(q, 2), ctx({ sounds: SOUNDS.map((x) => ({ ...x, offline: true })) }));
    expect(off.ideas).toEqual([]);
    expect(off.none).toMatch(/offline\. Plug the drive in/);
  });
});

