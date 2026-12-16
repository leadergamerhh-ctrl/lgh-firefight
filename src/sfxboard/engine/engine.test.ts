import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { clock, findCues, voiceRuns, type Features } from "./cues";
import { autoGain, blocked, placeStartMs, suggest, denseNear, type SuggestInput } from "./suggest";
import { emptyTaste, learn, parseTaste, tasteScore } from "./taste";
import { DEFAULT_PREFS, type Sound } from "../types";
import { autoTag } from "../library/autoTag";

const F = 50;
/** Voice on for [a, b) ms. */
function voice(len: number, ...runs: [number, number][]): Uint8Array {
  const v = new Uint8Array(Math.ceil(len / F));
  for (const [a, b] of runs) for (let i = Math.floor(a / F); i < Math.ceil(b / F); i++) v[i] = 1;
  return v;
}
const feats = (o: Partial<Features> & { len?: number } = {}): Features => ({
  voice: o.voice ?? voice(o.len ?? 60_000),
  voiceDb: o.voiceDb ?? null,
  gameSt: o.gameSt ?? null,
  gameBase: o.gameBase ?? null,
  hitTimes: o.hitTimes ?? [],
  fights: o.fights ?? [],
  reactions: o.reactions ?? [],
  words: o.words ?? [],
});
const range = (inMs: number, outMs: number, markers: number[] = [], reactionMs: number | null = null) => ({ inMs, outMs, markers, reactionMs });

let n = 0;
function snd(name: string, o: Partial<Sound> = {}): Sound {
  const g = autoTag(name, [], o.durMs ?? 800);
  n++;
  return {
    id: `s${String(n).padStart(3, "0")}`,
    hash: `h${n}`,
    path: `C:/Sounds/${name}.wav`,
    folderId: "f1",
    name,
    subdirs: [],
    durMs: 800,
    lufs: -16,
    truePeakDb: -3,
    attackMs: 20,
    headMs: 0,
    peaks: [],
    offline: false,
    licence: "",
    favourite: false,
    neverSuggest: false,
    tagSource: "auto",
    ...g,
    ...o,
  };
}

describe("cue finder", () => {
  it("formats clock times", () => {
    expect(clock(12_345)).toBe("0:12.3");
    expect(clock(75_000)).toBe("1:15.0");
  });

  it("merges voice runs across tiny gaps", () => {
    expect(voiceRuns(voice(5000, [1000, 1500], [1600, 2000]), 0, 5000)).toEqual([[1000, 2000]]);
    expect(voiceRuns(voice(5000, [1000, 1500], [2000, 2500]), 0, 5000)).toEqual([[1000, 1500], [2000, 2500]]);
  });

  it("finds a comedic pause after talking, with its evidence", () => {
    const f = feats({ voice: voice(20_000, [2000, 3000], [5000, 6000]) });
    const c = findCues(f, range(1000, 8000), 60, []);
    const pause = c.find((x) => x.type === "pause");
    expect(pause).toBeTruthy();
    expect(pause!.srcMs).toBeGreaterThanOrEqual(3000);
    expect(pause!.srcMs).toBeLessThan(5000);
    expect(pause!.evidence).toMatch(/2\.0 s of silence after talking at 0:03\.0/);
  });

  it("puts the fail cue between the action stopping and the talking", () => {
    const f = feats({ voice: voice(20_000, [6000, 7000]), fights: [[2000, 5000]] });
    const c = findCues(f, range(1000, 9000), 60, []);
    const fail = c.find((x) => x.type === "fail")!;
    expect(fail.srcMs).toBeGreaterThan(5000);
    expect(fail.srcMs).toBeLessThan(6000);
    expect(fail.hints).toContain("fail");
  });

  it("Hayden's marker wins and keeps its exact time", () => {
    const f = feats({ voice: voice(20_000, [2000, 3000]) });
    const c = findCues(f, range(1000, 8000, [4000]), 60, []);
    expect(c[0]!.type).toBe("marker");
    expect(Math.abs(c[0]!.srcMs - 4000)).toBeLessThan(17);
  });

  it("trigger words lift nearby cues and add hints", () => {
    const words = [{ startMs: 2600, endMs: 2800, text: "oh" }, { startMs: 2800, endMs: 3000, text: "no" }];
    const f = feats({ voice: voice(20_000, [2000, 3000]), words });
    const c = findCues(f, range(1000, 8000), 60, ["oh no"]);
    expect(c.some((x) => x.hints.includes("fail") && /you say "oh no"/.test(x.evidence))).toBe(true);
  });

  it("without analysis it falls back to 60% (marked rough), and never invents evidence", () => {
    const c = findCues(null, range(0, 10_000), 60, []);
    expect(c).toHaveLength(1);
    expect(c[0]!.rough).toBe(true);
    expect(c[0]!.srcMs).toBeCloseTo(6000, -2);
    expect(c[0]!.evidence).toMatch(/nothing stood out/);
  });

  it("clips under half a second get nothing", () => {
    expect(findCues(feats(), range(0, 400), 60, [])).toEqual([]);
  });

  it("property: cues stay inside the clip, off speech, frame-aligned, at most 3, deterministic", () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 20_000 }),
        fc.integer({ min: 600, max: 30_000 }),
        fc.array(fc.tuple(fc.integer({ min: 0, max: 50_000 }), fc.integer({ min: 50, max: 3000 })), { maxLength: 8 }),
        fc.array(fc.integer({ min: 0, max: 50_000 }), { maxLength: 5 }),
        fc.constantFrom(30, 60),
        (inMs, len, runs, hits, fps) => {
          const v = voice(60_000, ...runs.map(([a, l]) => [a, a + l] as [number, number]));
          const f = feats({ voice: v, hitTimes: hits.sort((a, b) => a - b) });
          const r = range(inMs, inMs + len);
          const a = findCues(f, r, fps, DEFAULT_PREFS.triggerWords);
          const b = findCues(f, r, fps, DEFAULT_PREFS.triggerWords);
          expect(a).toEqual(b);
          expect(a.length).toBeLessThanOrEqual(3);
          for (const c of a) {
            expect(c.srcMs).toBeGreaterThanOrEqual(inMs + 250 - 1e-6);
            expect(c.srcMs).toBeLessThanOrEqual(inMs + len - 250 + 1e-6);
            const fr = (c.srcMs * fps) / 1000;
            const lo = inMs + 250;
            const hi = inMs + len - 250;
            // Frame-aligned unless clamped to an edge.
            if (c.srcMs > lo && c.srcMs < hi) expect(Math.abs(fr - Math.round(fr))).toBeLessThan(1e-3);
            expect(c.evidence.length).toBeGreaterThan(0);
          }
        },
      ),
      { numRuns: 150 },
    );
  });
});

describe("suggestions", () => {
  const lib = [
    snd("sad trombone"),
    snd("bonk cartoon"),
    snd("bonk cartoon 02"),
    snd("record scratch"),
    snd("bruh"),
    snd("vine boom"),
    snd("dark ambience drone", { durMs: 20_000 }),
    snd("whoosh transition"),
  ];
  const cue = { srcMs: 5000, type: "fail" as const, score: 75, evidence: "action stops at 0:05.0, then you talk at 0:05.6", hints: ["fail"] };
  const base = (o: Partial<SuggestInput> = {}): SuggestInput => ({ sounds: lib, cues: [cue], cueSeqMs: [30_000], uses: [], prefs: DEFAULT_PREFS, taste: emptyTaste(), rejectedHere: new Set(), ...o });

  it("offers 2–3 different families, best fit first, with a why line from the evidence", () => {
    const ideas = suggest(base());
    expect(ideas.length).toBeGreaterThanOrEqual(2);
    expect(ideas.length).toBeLessThanOrEqual(3);
    expect(ideas[0]!.sound.name).toBe("sad trombone");
    expect(new Set(ideas.map((i) => i.sound.family)).size).toBe(ideas.length);
    expect(ideas[0]!.why).toMatch(/^Action stops at 0:05\.0, then you talk at 0:05\.6 — lands on the letdown/);
    for (const i of ideas) expect(["comedy", "fail", "reaction", "impact", "stop"]).toContain(i.sound.category);
  });

  it("never offers serious, long, offline, never-suggest or transition sounds for comedy", () => {
    const names = suggest(base(), 10).map((i) => i.sound.name);
    expect(names).not.toContain("dark ambience drone");
    expect(names).not.toContain("whoosh transition");
    const off = suggest(base({ sounds: lib.map((s) => (s.name === "sad trombone" ? { ...s, offline: true } : s)) })).map((i) => i.sound.name);
    expect(off).not.toContain("sad trombone");
    const never = suggest(base({ sounds: lib.map((s) => (s.name === "sad trombone" ? { ...s, neverSuggest: true } : s)) })).map((i) => i.sound.name);
    expect(never).not.toContain("sad trombone");
  });

  it("no repeats inside the window, and at most maxUses in the video", () => {
    const trombone = lib[0]!;
    expect(blocked(trombone, 30_000, [{ hash: trombone.hash, family: trombone.family, seqMs: 100_000, category: "fail" }], DEFAULT_PREFS)).toMatch(/used/);
    expect(blocked(trombone, 30_000, [{ hash: trombone.hash, family: "x", seqMs: 500_000, category: "fail" }], DEFAULT_PREFS)).toBeNull();
    const twice = [0, 1].map((i) => ({ hash: trombone.hash, family: "x", seqMs: 1_000_000 + i * 400_000, category: "fail" as const }));
    expect(blocked(trombone, 30_000, twice, DEFAULT_PREFS)).toMatch(/2 times/);
  });

  it("same family nearby is pushed down", () => {
    const bonk = lib[1]!;
    const near = suggest(base({ cues: [{ ...cue, type: "sudden", hints: [] }], uses: [{ hash: "other", family: bonk.family, seqMs: 40_000, category: "comedy" }] }), 10);
    const far = suggest(base({ cues: [{ ...cue, type: "sudden", hints: [] }] }), 10);
    const pos = (xs: typeof near) => xs.findIndex((i) => i.sound.family === bonk.family);
    expect(pos(near) === -1 || pos(near) > pos(far)).toBe(true);
  });

  it("rejected-here and 'don't like this sound' are never offered again", () => {
    expect(suggest(base({ rejectedHere: new Set([lib[0]!.hash]) })).map((i) => i.sound.name)).not.toContain("sad trombone");
    const t = learn(emptyTaste(), { hash: lib[0]!.hash, family: lib[0]!.family, category: "fail", momentType: "fail", status: "rejected", reason: "sound" });
    expect(suggest(base({ taste: t }), 10).map((i) => i.sound.name)).not.toContain("sad trombone");
  });

  it("learns: approvals lift a sound, 'wrong vibe' lowers that kind of sound for that kind of moment", () => {
    let t = emptyTaste();
    for (let i = 0; i < 3; i++) t = learn(t, { hash: lib[3]!.hash, family: lib[3]!.family, category: lib[3]!.category, momentType: "fail", status: "approved" });
    expect(suggest(base({ taste: t }))[0]!.sound.name).toBe("record scratch");
    expect(suggest(base({ taste: t }))[0]!.why).toMatch(/approved this sound 3 times/);
    const v = learn(emptyTaste(), { hash: "zz", family: "zz", category: "fail", momentType: "fail", status: "rejected", reason: "vibe" });
    expect(tasteScore(v, "q", "q", "fail", "fail").delta).toBeLessThan(0);
    expect(tasteScore(v, "q", "q", "fail", "pause").delta).toBe(0);
  });

  it("taste survives a JSON round trip and shrugs off junk", () => {
    const t = learn(emptyTaste(), { hash: "a", family: "b", category: "comedy", momentType: "pause", status: "approved" });
    expect(parseTaste(JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(parseTaste("nope")).toEqual(emptyTaste());
    expect(parseTaste({ sounds: { a: { a: -5, r: "x" } } }).sounds.a).toEqual({ a: 0, r: 0, s: 0 });
  });

  it("is deterministic and does not depend on library order", () => {
    const a = suggest(base()).map((i) => i.sound.id);
    const b = suggest(base({ sounds: [...lib].reverse() })).map((i) => i.sound.id);
    expect(a).toEqual(b);
  });

  it("gain levels sounds near -20 LUFS without going over -1 dBTP", () => {
    expect(autoGain({ lufs: -16, truePeakDb: -3 })).toBe(-4);
    expect(autoGain({ lufs: -30, truePeakDb: -4 })).toBe(3);
    expect(autoGain({ lufs: -60, truePeakDb: -40 })).toBe(6);
    expect(autoGain({ lufs: NaN, truePeakDb: 0 })).toBe(0);
  });

  it("places the file so its attack lands on the cue", () => {
    expect(placeStartMs(10_000, { attackMs: 120, headMs: 20 })).toBe(9900);
    expect(placeStartMs(10_000, { attackMs: 0, headMs: 50 })).toBe(10_000);
  });

  it("density: comedy sounds within the window are reported", () => {
    const uses = [{ hash: "a", family: "a", seqMs: 10_000, category: "comedy" as const }, { hash: "b", family: "b", seqMs: 50_000, category: "comedy" as const }];
    expect(denseNear(20_000, uses, DEFAULT_PREFS)).toHaveLength(1);
    expect(denseNear(80_000, uses, DEFAULT_PREFS)).toHaveLength(0);
  });

  it("stays fast on a big library (5,000 sounds, 3 moments)", () => {
    const big = Array.from({ length: 5000 }, (_, i) => snd(["bonk", "sad trombone", "crowd gasp", "boom hit", "freeze stop"][i % 5]! + ` ${i}`));
    const cues = [cue, { ...cue, srcMs: 6000, type: "pause" as const, hints: [] }, { ...cue, srcMs: 7000, type: "reaction" as const, hints: [] }];
    const t0 = performance.now();
    const ideas = suggest(base({ sounds: big, cues, cueSeqMs: [30_000, 31_000, 32_000] }));
    const ms = performance.now() - t0;
    console.info(`[perf] suggest(): 5,000 sounds, 3 moments in ${ms.toFixed(1)} ms`);
    expect(ideas.length).toBe(3);
    expect(ms).toBeLessThan(250);
  });

  it("empty library: no ideas, no crash", () => {
    expect(suggest(base({ sounds: [] }))).toEqual([]);
  });
});
