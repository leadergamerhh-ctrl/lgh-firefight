import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Safety } from "../../state/analysis";
import type { Word } from "../../callout/types";
import { emptyProject, projectWith, seg } from "../../edit/testkit";
import type { Project } from "../../edit/model";
import { placeElims } from "../elims/ops";
import { resolveLibrary } from "../library/autoTag";
import { analysisOf, factsOf, mockHash, SONG_SPECS } from "../songs.fixture";
import { DEFAULT_PREFS, musicPrefsOf, type MusicPrefs } from "../prefs";
import { VIBES, type Elim, type Song, type SongMood, type Vibe } from "../types";
import { rangeContext } from "./context";
import { duckAt, duckPoints, talkRuns } from "./duck";
import { elimsForSync, fitBars, rankSongs, syncsFor, tempoScore, type FitInput } from "./fit";
import { hitMap } from "./hits";
import { fightRanges, rangeOf, roomFor, widerFight } from "./range";
import { emptyTaste, learn, parseTaste, tasteScore } from "./taste";
import { barred, said, vibesOf } from "./vibe";

const LIB: Song[] = resolveLibrary({ folders: [], songs: SONG_SPECS.map((s, i) => factsOf(s, i, "f1", "D:\\Music")), edits: {} });
const MAPS = new Map(SONG_SPECS.map((s, i) => [mockHash(i), hitMap(analysisOf(s))]));
const mapOf = (s: { hash: string }) => MAPS.get(s.hash) ?? null;

function safetyOf(durMs: number, o: { hits?: number[]; talk?: [number, number][] } = {}): Safety {
  const n = Math.ceil(durMs / 50);
  const voice = new Uint8Array(n);
  for (const [a, b] of o.talk ?? []) for (let i = Math.floor(a / 50); i < b / 50; i++) voice[i] = 1;
  return { hitTimes: Float64Array.from(o.hits ?? []), voice, voicePad: voice, active: new Uint8Array(n), gameSt: null, gameBase: null, gameBleed: null, durationMs: durMs, voiceBy: { mic: voice, party: null } };
}
const word = (text: string, at: number): Word => ({ id: `w${at}`, mediaId: "m1", track: "mic", trackIndex: 1, srcStartMs: at, srcEndMs: at + 250, text, conf: 0.9 });
const el = (srcMs: number, status: Elim["status"] = "confirmed", o: Partial<Elim> = {}): Elim => ({ id: `e${srcMs}`, mediaKey: "m1", srcMs, source: status === "possible" ? "finder" : "hayden", status, confidence: 1, ...o });

const FIGHT = [seg(60_000, 100_000, "FIGHT", { intensity: 5, hits: 60 })];
const tagId = (p: Project, name: string) => p.tags.find((t) => t.name.toLowerCase() === name)!.id;
function tagged(p: Project, ...names: string[]): Project {
  return { ...p, seq: { ...p.seq, items: p.seq.items.map((i) => (i.kind === "clip" ? { ...i, clip: { ...i.clip, tags: names.map((n) => tagId(p, n)) } } : i)) } };
}
interface Case {
  segs?: ReturnType<typeof seg>[];
  tags?: string[];
  elims?: Elim[];
  talk?: [number, number][];
  words?: Word[];
  hits?: number[];
}
function ctxOf(c: Case) {
  let p = projectWith(c.segs ?? FIGHT);
  if (c.tags) p = tagged(p, ...c.tags);
  const clip = p.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip] : []))[0]!;
  const r = rangeOf(p, [clip.id])!;
  const placed = placeElims(p, c.elims ?? []);
  const ctx = rangeContext(p, r, placed, { safety: () => safetyOf(600_000, c), words: () => c.words ?? [] });
  return { p, r, ctx, placed };
}
const top = (c: Case, chosen?: Vibe) => vibesOf(ctxOf(c).ctx, DEFAULT_PREFS.words, chosen)[0]!;

describe("what the clip needs", () => {
  it("names the moment from tags, fights, elims, talk and words", () => {
    const quiet = [seg(60_000, 100_000, "QUIET")];
    const table: [string, Case, Vibe][] = [
      ["a fight with four elims", { elims: [70_000, 78_000, 84_000, 92_000].map((x) => el(x)) }, "fight"],
      ["a big fight, nothing marked", {}, "fight"],
      ["tagged Clutch", { tags: ["clutch"] }, "clutch"],
      ["tagged Fail", { tags: ["fail"] }, "fail"],
      ["tagged Emotional", { tags: ["emotional"] }, "emotional"],
      ["tagged Cinematic", { tags: ["cinematic"] }, "cinematic"],
      ["tagged Funny", { tags: ["funny"] }, "funny"],
      ["“let's go” right after the last elim", { elims: [el(80_000), el(96_000)], words: [word("Let's", 97_000), word("go!", 97_300)] }, "victory"],
      ["sneaking about", { segs: quiet, hits: [70_000, 90_000] }, "tense"],
      ["walking and chatting", { segs: [seg(60_000, 100_000, "TALK")], talk: [[62_000, 90_000]] }, "chill"],
    ];
    for (const [name, c, want] of table) expect(top(c).vibe, name).toBe(want);
  });
  it("hears a fail: the fight stops and he groans", () => {
    const p0 = projectWith([seg(60_000, 80_000, "FIGHT", { intensity: 2, hits: 10 }), seg(80_000, 100_000, "TALK")]);
    const ids = p0.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip.id] : []));
    const r = rangeOf(p0, ids)!;
    const ctx = rangeContext(p0, r, [], { safety: () => safetyOf(600_000, { talk: [[80_600, 83_000]] }), words: () => [word("oh", 80_700), word("no", 81_000)] });
    const v = vibesOf(ctx, DEFAULT_PREFS.words);
    expect(v[0]!.vibe).toBe("fail");
    expect(v[0]!.why.join()).toContain("“oh no”");
  });
  it("his own choice wins over everything", () => {
    for (const v of VIBES) expect(top({ tags: ["emotional"] }, v).vibe).toBe(v);
  });
  it("only calls his own marks elims in the reasons", () => {
    const poss = top({ elims: [70_000, 78_000, 84_000].map((x) => el(x, "possible")) });
    expect(poss.why.join()).toContain("3 possible elims");
    expect(poss.why.join().replace(/possible elim/g, "")).not.toContain("elim");
    expect(top({ elims: [el(70_000), el(75_000)] }).why.join()).toContain("2 elims");
  });
  it("finds phrases of one to three words", () => {
    const ws = "bro wait what".split(" ").map((text, i) => ({ text, atMs: i * 300 }));
    expect(said(ws, { ...DEFAULT_PREFS.words, funny: ["wait what"], tense: ["wait"] }).map((x) => x.phrase)).toEqual(["bro", "wait what"]);
  });
  it("says so when nothing is analysed", () => {
    const p = projectWith([]);
    expect(p.seq.items.length === 0 || vibesOf({ ...ctxOf({}).ctx, analysed: false, tagNames: [] }, DEFAULT_PREFS.words)[0]!.why[0]).toBeTruthy();
    expect(vibesOf({ ...ctxOf({}).ctx, analysed: false, tagNames: [] }, DEFAULT_PREFS.words)[0]!.why[0]).toContain("not analysed yet");
  });
});

const input = (c: Case, prefs: Partial<MusicPrefs> = {}, vibe?: Vibe, o: Partial<FitInput> = {}): FitInput => {
  const { p, r, ctx, placed } = ctxOf(c);
  return { ctx, vibe: vibe ?? vibesOf(ctx, DEFAULT_PREFS.words)[0]!.vibe, prefs: { ...DEFAULT_PREFS, ...prefs }, taste: emptyTaste(), uses: [], midMs: 0, sync: { ...roomFor(p, r), maxF: 1e9, endF: r.endF, elims: elimsForSync(placed), fps: 60 }, ...o };
};
const E4 = [70_000, 78_000, 84_000, 92_000].map((x) => el(x));
const moodsIn = (pool: readonly { hash: string }[]) => pool.flatMap((c) => LIB.find((s) => s.hash === c.hash)!.moods);

describe("which songs fit", () => {
  it("a fight with four elims gets Hype, Aggressive or Epic first", () => {
    const { pool } = rankSongs(LIB, mapOf, input({ elims: E4 }));
    expect(pool.length).toBeGreaterThanOrEqual(4);
    for (const c of pool.slice(0, 3)) expect(["hype", "aggressive", "epic"]).toContain(c.mood);
    expect(moodsIn(pool)).not.toContain("chill");
  });
  it("an Emotional clip gets no hype, no comedy and no drop", () => {
    const i = input({ tags: ["emotional"], elims: E4 });
    const { pool } = rankSongs(LIB, mapOf, i);
    expect(pool.length).toBeGreaterThan(0);
    for (const m of moodsIn(pool)) expect(["hype", "aggressive", "funny"]).not.toContain(m);
    for (const c of pool) for (const style of ["natural", "tight", "drop", "soft"] as const) for (const s of syncsFor(i, mapOf(c)!, style)) {
      expect(s.style).toBe("soft");
      expect(s.dropF).toBeNull();
    }
  });
  it("a fail never gets a Victory song", () => {
    expect(moodsIn(rankSongs(LIB, mapOf, input({ tags: ["fail"] })).pool)).not.toContain("victory");
  });
  it("respects the threshold, and stricter means fewer", () => {
    const n = (strictness: MusicPrefs["strictness"]) => rankSongs(LIB, mapOf, input({ elims: E4 }, { strictness })).pool;
    for (const c of n("normal")) expect(c.score).toBeGreaterThanOrEqual(45);
    for (const c of n("strict")) expect(c.score).toBeGreaterThanOrEqual(60);
    expect(n("strict").length).toBeLessThanOrEqual(n("normal").length);
    expect(n("normal").length).toBeLessThanOrEqual(n("loose").length);
  });
  it("a song already used in the video drops to the back or out", () => {
    const a = rankSongs(LIB, mapOf, input({ elims: E4 })).pool[0]!;
    const b = rankSongs(LIB, mapOf, input({ elims: E4 }, {}, undefined, { uses: [{ hash: a.hash, artist: null, folder: "x", atMs: 9e9 }] })).pool;
    const again = b.find((c) => c.hash === a.hash);
    expect(again === undefined || again.score <= a.score - 40).toBe(true);
  });
  it("never deals a song that is offline, unmeasured or set to never", () => {
    const bad = LIB.map((s, i) => ({ ...s, offline: i % 3 === 0, never: i % 3 === 1, measured: i % 3 === 2 ? 0 : s.measured }));
    expect(rankSongs(bad, mapOf, input({ elims: E4 }, { strictness: "loose" })).pool).toEqual([]);
  });
  it("vocals count against a song only when he talks a lot", () => {
    const v = LIB.map((s) => ({ ...s, vocals: true }));
    const quiet = rankSongs(v, mapOf, input({ elims: E4 })).pool;
    const talky = rankSongs(v, mapOf, input({ elims: E4, talk: [[60_000, 90_000]] })).pool;
    expect(quiet[0]!.parts.vocals).toBe(0);
    for (const c of talky) expect(c.parts.vocals).toBe(-10);
  });
  it("folds half-time and double-time tempos", () => {
    expect(tempoScore(75, "fight", true)).toBe(15);
    expect(tempoScore(160, "chill", true)).toBe(15);
    expect(tempoScore(0, "fight", false)).toBe(6);
  });
  it("property: what may never happen doesn't, whatever the clip, the settings and his taste", () => {
    const moods: SongMood[] = ["hype", "aggressive", "epic", "tense", "dark", "funny", "chill", "sad", "victory", "cinematic"];
    const arb = fc.record({
      vibe: fc.constantFrom(...VIBES),
      guarded: fc.boolean(),
      confirmed: fc.nat(6),
      possible: fc.nat(6),
      strict: fc.constantFrom("loose", "normal", "strict") as fc.Arbitrary<MusicPrefs["strictness"]>,
      style: fc.constantFrom("natural", "tight", "drop", "soft") as fc.Arbitrary<MusicPrefs["style"]>,
      row: fc.uniqueArray(fc.constantFrom(...moods), { minLength: 1, maxLength: 10 }),
      kept: fc.array(fc.nat(SONG_SPECS.length - 1), { maxLength: 8 }),
    });
    fc.assert(
      fc.property(arb, (x) => {
        const i = input({ elims: E4 }, { strictness: x.strict, style: x.style, palette: { ...DEFAULT_PREFS.palette, [x.vibe]: x.row } }, x.vibe);
        i.ctx = { ...i.ctx, guarded: x.guarded, confirmed: x.confirmed, possible: x.possible };
        i.taste = x.kept.reduce((t, k) => learn(t, { hash: mockHash(k), moods: LIB[k]!.moods, vibe: x.vibe, kept: true }), emptyTaste());
        const r = rankSongs(LIB, mapOf, i);
        expect(rankSongs(LIB, mapOf, i)).toEqual(r);
        const have = moodsIn(r.pool);
        for (const m of barred(x.vibe, i.ctx)) expect(have).not.toContain(m);
        for (const c of r.pool) {
          expect(c.score).toBeLessThanOrEqual(100);
          if (x.guarded) for (const s of syncsFor(i, mapOf(c)!, x.style)) expect(s.dropF).toBeNull();
        }
      }),
      { numRuns: 60 },
    );
  });
  it("ranks 2,000 songs in under 300 ms", () => {
    const big = Array.from({ length: 2000 }, (_, k) => ({ ...LIB[k % LIB.length]!, hash: `${k}` }));
    const i = input({ elims: E4 });
    const m = (s: { hash: string }) => MAPS.get(mockHash(Number(s.hash) % LIB.length))!;
    rankSongs(big.slice(0, 200), m, i);
    const t0 = performance.now();
    const n = rankSongs(big, m, i).pool.length;
    const ms = performance.now() - t0;
    console.info(`2,000 songs ranked in ${ms.toFixed(0)} ms (${n} fit)`);
    expect(ms).toBeLessThan(300);
  });
  it("draws one to three bars", () => expect([46, 70, 90].map(fitBars)).toEqual([1, 2, 3]));
});

describe("ranges", () => {
  it("covers everything from the first to the last selected clip", () => {
    const p = projectWith([seg(0, 10_000, "FIGHT"), seg(10_000, 20_000, "TALK"), seg(20_000, 30_000, "FIGHT")]);
    const ids = p.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip.id] : []));
    const r = rangeOf(p, [ids[2]!, ids[0]!])!;
    expect(r.clipIds).toEqual(ids);
    expect(r.id).toBe(`${ids[0]}:1800`);
  });
  it("offers the whole fight when it is split over neighbouring clips", () => {
    const p = projectWith([seg(0, 10_000, "FIGHT"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK"), seg(30_000, 40_000, "FIGHT")]);
    const ids = p.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip.id] : []));
    expect(fightRanges(p).map((f) => f.clipIds)).toEqual([[ids[0], ids[1]], [ids[3]]]);
    expect(widerFight(p, rangeOf(p, [ids[1]!])!)!.clipIds).toEqual([ids[0], ids[1]]);
    expect(widerFight(p, rangeOf(p, [ids[3]!])!)).toBeNull();
    expect(rangeOf(emptyProject(), ["x"])).toBeNull();
  });
});

describe("ducking", () => {
  const D = { on: true, db: -10, attackMs: 150, releaseMs: 400 };
  it("is fully down while he talks, back up after, and bridges short gaps", () => {
    const pts = duckPoints([[1000, 2000]], D, 0, 5000);
    expect(duckAt(pts, 0)).toBe(0);
    expect(duckAt(pts, 850)).toBe(0);
    expect(duckAt(pts, 925)).toBeCloseTo(-5);
    expect(duckAt(pts, 1000)).toBe(-10);
    expect(duckAt(pts, 1999)).toBe(-10);
    expect(duckAt(pts, 2200)).toBeCloseTo(-5);
    expect(duckAt(pts, 2400)).toBe(0);
  });
  it("comes only part of the way up between two close lines", () => {
    const pts = duckPoints([[1000, 2000], [2450, 3000]], D, 0, 5000);
    expect(duckAt(pts, 2300)).toBeCloseTo(-2.5);
    expect(duckAt(pts, 2450)).toBe(-10);
  });
  it("property: every spoken moment is fully ducked, levels stay between the setting and 0, nothing jumps", () => {
    fc.assert(
      fc.property(fc.array(fc.tuple(fc.integer({ min: 0, max: 3000 }), fc.integer({ min: 50, max: 3000 })), { maxLength: 12 }), fc.integer({ min: -24, max: -3 }), fc.integer({ min: 20, max: 600 }), fc.integer({ min: 50, max: 1500 }), (gaps, db, attackMs, releaseMs) => {
        let t = 0;
        const runs: [number, number][] = gaps.map(([g, l]) => {
          const a = t + g + 1;
          t = a + l;
          return [a, t];
        });
        const pts = duckPoints(runs, { on: true, db, attackMs, releaseMs }, 0, t + 5000);
        for (let i = 1; i < pts.length; i++) expect(pts[i]!.ms).toBeGreaterThan(pts[i - 1]!.ms);
        for (const [a, b] of runs) for (const x of [a, (a + b) / 2, b]) expect(duckAt(pts, x)).toBeCloseTo(db, 5);
        for (let x = 0; x < t + 5000; x += 97) {
          expect(duckAt(pts, x)).toBeLessThanOrEqual(1e-9);
          expect(duckAt(pts, x)).toBeGreaterThanOrEqual(db - 1e-9);
        }
      }),
    );
  });
  it("listens to the mic and the party as he chose", () => {
    const p = projectWith([seg(60_000, 100_000, "FIGHT")]);
    const s = safetyOf(600_000, { talk: [[70_000, 72_000]] });
    const party = new Uint8Array(s.voice.length);
    for (let i = 80_000 / 50; i < 81_000 / 50; i++) party[i] = 1;
    const sf: Safety = { ...s, voiceBy: { mic: s.voiceBy!.mic, party } };
    const runs = (mic: boolean, pty: boolean) => talkRuns(p, 0, 2400, () => sf, { mic, party: pty });
    expect(runs(true, true)).toEqual([[10_000, 12_000], [20_000, 21_000]]);
    expect(runs(true, false)).toEqual([[10_000, 12_000]]);
    expect(runs(false, true)).toEqual([[20_000, 21_000]]);
    expect(runs(false, false)).toEqual([]);
  });
});

describe("taste and settings", () => {
  it("learns from keeps and replaces, within limits", () => {
    let t = emptyTaste();
    for (let i = 0; i < 20; i++) t = learn(t, { hash: "a", moods: ["hype"], vibe: "fight", kept: true });
    expect(tasteScore(t, "a", ["hype"], "fight").delta).toBe(15);
    expect(tasteScore(t, "b", ["hype"], "fight").delta).toBe(6);
    expect(tasteScore(t, "b", ["hype"], "chill").delta).toBe(0);
    for (let i = 0; i < 60; i++) t = learn(t, { hash: "a", moods: ["hype"], vibe: "fight", kept: false });
    expect(tasteScore(t, "a", ["hype"], "fight").delta).toBeLessThan(0);
    expect(parseTaste(JSON.parse(JSON.stringify(t)))).toEqual(t);
    expect(parseTaste("nonsense")).toEqual(emptyTaste());
  });
  it("settings: defaults, round trip, and damaged values fall back", () => {
    expect(musicPrefsOf(undefined)).toEqual(DEFAULT_PREFS);
    expect(musicPrefsOf(JSON.parse(JSON.stringify(DEFAULT_PREFS)))).toEqual(DEFAULT_PREFS);
    const p = musicPrefsOf({ strictness: 9, palette: { fight: [], clutch: ["epic", "nope"] }, duck: { db: -99 }, splicesPer8: 7, dirs: { right: "explode" }, words: { victory: [" GG ", 4] } });
    expect(p.strictness).toBe("normal");
    expect(p.palette.fight).toEqual(DEFAULT_PREFS.palette.fight);
    expect(p.palette.clutch).toEqual(["epic"]);
    expect(p.duck.db).toBe(-24);
    expect(p.splicesPer8).toBe(3);
    expect(p.dirs.right).toBe("keep");
    expect(p.words.victory).toEqual(["gg"]);
  });
});
