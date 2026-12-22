import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analysisOf, factsOf, SONG_SPECS } from "../songs.fixture";
import { resolveLibrary } from "../library/autoTag";
import { DEFAULT_PREFS, musicPrefsOf } from "../prefs";
import { SYNC_STYLES } from "../types";
import type { RangeContext } from "./context";
import type { FitCard } from "./fit";
import { hitMap } from "./hits";
import { mixSegs, segLevel, XFADE_MS } from "./mix";
import { solve } from "./sync";
import { vibesOf } from "./vibe";
import { breakdown, ordinal, syncLine, whyLine } from "./why";

const LIB = resolveLibrary({ folders: [], songs: SONG_SPECS.map((x, i) => factsOf(x, i, "f1", "D:\\Music")), edits: {} });
/** "elim" with no "possible" in front of it in the same phrase ("3 elims, 2 possible" names its possible ones apart). */
const claims = (t: string) => t.split(/ · |, /).filter((x) => /\belims?\b/.test(x) && !/possible elim/.test(x));

describe("card words", () => {
  it("honesty: an unconfirmed mark is never called an elim, in any line on a card", () => {
    fc.assert(
      fc.property(
        fc.nat(LIB.length - 1),
        fc.constantFrom(...SYNC_STYLES),
        fc.array(fc.record({ f: fc.integer({ min: 60, max: 1700 }), ok: fc.boolean() }), { maxLength: 6 }),
        fc.nat(5),
        (i, style, raw, intensity) => {
          const es = [...new Map(raw.map((e) => [e.f, e])).values()].sort((a, b) => a.f - b.f);
          const song = LIB[i]!;
          const r = solve({ startF: 0, endF: 1800, minF: 0, maxF: 1e9, elims: es.map((e, k) => ({ id: `e${k}`, f: e.f, hero: k === es.length - 1 })), map: hitMap(analysisOf(SONG_SPECS[i]!)), style, fps: 60, splicesPer8: 1, ending: "phrase", loop: false })[0];
          const confirmed = es.filter((e) => e.ok).length;
          const possible = es.length - confirmed;
          const c = { durMs: 30_000, tagNames: [], guarded: false, guardName: null, fight: 0.8, quiet: 0, talk: 0, intensity, hits: 20, booms: 0, reaction: false, confirmed, possible, lastElimMs: es.length ? 20_000 : null, words: [], outburst: false, analysed: true, transcribed: true } satisfies RangeContext;
          const fit: FitCard = { hash: song.hash, score: 70, mood: song.moods[0]!, note: null, parts: { mood: 40, tempo: 8, energy: 8, sync: 14, taste: 0, favourite: 0, used: 0, vocals: 0 } };
          const lines = [whyLine(song, fit, vibesOf(c, DEFAULT_PREFS.words)[0]!), breakdown(song, fit, c)];
          if (r) lines.push(syncLine({ sync: r, style, elims: es.map((e, k) => ({ id: `e${k}`, confirmed: e.ok })), guarded: false, unsure: false, fps: 60 }));
          for (const t of lines) {
            if (!confirmed) expect(claims(t), t).toEqual([]);
            // A mixed set may only claim the ones he confirmed.
            for (const m of claims(t)) {
              const n = /^(\d+) elims?/.exec(m);
              if (n) expect(Number(n[1])).toBeLessThanOrEqual(confirmed);
            }
          }
        },
      ),
      { numRuns: 150 },
    );
  });
  it("says it the way the design does", () => {
    const sync = { style: "natural" as const, pieces: [], startF: 0, endF: 100, fadeInF: 0, fadeOutF: 0, landings: [], onHit: 4, near: 0, total: 4, dropF: 50, dropOn: "c", score: 1, shortF: 0, lateF: 0, endsOnPhrase: true };
    const four = ["a", "b", "c", "d"].map((id) => ({ id, confirmed: true }));
    expect(syncLine({ sync, style: "natural", elims: four, guarded: false, unsure: false, fps: 60 })).toBe("Drop on your 3rd elim · 4 of 4 elims on a hit · Natural");
    expect(syncLine({ sync: { ...sync, onHit: 0, total: 0, dropOn: null }, style: "natural", elims: [], guarded: false, unsure: false, fps: 60 })).toBe("Synced to the beat only · Natural");
    expect(syncLine({ sync: { ...sync, shortF: 720 }, style: "soft", elims: four, guarded: true, unsure: false, fps: 60 })).toBe("No drop: this clip is protected · song ends 0:12 before the clip · Soft");
    expect([1, 2, 3, 4, 11, 12, 13, 21, 112].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "112th"]);
  });
});

describe("the mix", () => {
  const clip = (at: number, inMs: number, len: number, x = {}) => ({ mediaId: "s", srcInMs: inMs, srcOutMs: inMs + len, seqStartFrames: at, gainDb: -6, fadeInMs: 0, fadeOutMs: 0, musicCueId: "q", ...x });
  it("crossfades a bar-jump for 10 ms at constant power, centred on the cut", () => {
    const [a, b] = mixSegs([clip(60, 9000, 2000), clip(0, 0, 1000)], 60);
    expect([a!.xIn, a!.xOut, b!.xIn, b!.xOut]).toEqual([false, true, true, false]);
    expect(b!.atMs).toBeCloseTo(995, 6);
    expect(b!.songMs).toBe(8995);
    for (let t = 0; t <= XFADE_MS; t += 0.5) {
      const at = 995 + t;
      expect(segLevel(a!, at - a!.atMs) ** 2 + segLevel(b!, at - b!.atMs) ** 2).toBeCloseTo(1, 6);
    }
  });
  it("a plain split plays straight through, and two songs side by side don't blend", () => {
    expect(mixSegs([clip(0, 0, 1000), clip(60, 1000, 1000)], 60).some((s) => s.xIn || s.xOut)).toBe(false);
    expect(mixSegs([clip(0, 0, 1000), clip(60, 5000, 1000, { musicCueId: "r" })], 60).some((s) => s.xIn || s.xOut)).toBe(false);
  });
  it("fades are straight lines and there is silence outside", () => {
    const [a] = mixSegs([clip(0, 0, 1000, { fadeInMs: 200, fadeOutMs: 400 })], 60);
    expect([-1, 0, 100, 200, 500, 800, 1000, 1001].map((t) => Math.round(segLevel(a!, t) * 100))).toEqual([0, 0, 50, 100, 100, 50, 0, 0]);
  });
});

describe("Music Board settings", () => {
  it("reads defaults, survives nonsense, and round-trips", () => {
    expect(musicPrefsOf(undefined)).toEqual(DEFAULT_PREFS);
    expect(musicPrefsOf(JSON.parse(JSON.stringify(DEFAULT_PREFS)))).toEqual(DEFAULT_PREFS);
    fc.assert(fc.property(fc.anything(), (x) => void expect(musicPrefsOf(x).palette.fight.length).toBeGreaterThan(0)));
    const p = musicPrefsOf({ strictness: "strict", palette: { fight: [] , chill: ["sad", "nope"] }, duck: { db: -99, attackMs: "x" }, splicesPer8: 9 });
    expect(p).toMatchObject({ strictness: "strict", duck: { db: -24, attackMs: 150 }, splicesPer8: 3 });
    expect(p.palette.fight).toEqual(DEFAULT_PREFS.palette.fight);
    expect(p.palette.chill).toEqual(["sad"]);
  });
});
