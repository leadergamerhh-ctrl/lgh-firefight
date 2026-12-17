import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { clock, findCues, type ClipRange, type Features, type Word } from "./cues";
import { buildContext, detectIntents, saidPhrases, type ClipContext } from "./context";
import { contextGain, rankPool, type PoolInput } from "./fit";
import { defaultCueIdx } from "./picks";
import { COMEDY_CATS, DEFAULT_INTENT_WORDS, DEFAULT_PALETTE, DEFAULT_PICK_PREFS, INTENTS, pickPrefsOf, type Intent } from "./palette";
import { emptyTaste, learn } from "./taste";
import { DEFAULT_PREFS, type Sound } from "../types";
import { autoTag } from "../library/autoTag";

const F = 50;
function voice(len: number, ...runs: [number, number][]): Uint8Array {
  const v = new Uint8Array(Math.ceil(len / F));
  for (const [a, b] of runs) for (let i = Math.floor(a / F); i < Math.ceil(b / F); i++) v[i] = 1;
  return v;
}
const feats = (o: Partial<Features> & { len?: number } = {}): Features => ({
  voice: o.voice ?? voice(o.len ?? 20_000),
  voiceDb: null,
  gameSt: o.gameSt ?? null,
  gameBase: o.gameBase ?? null,
  hitTimes: o.hitTimes ?? [],
  fights: o.fights ?? [],
  reactions: o.reactions ?? [],
  words: o.words ?? [],
});
const range = (inMs: number, outMs: number, markers: number[] = []): ClipRange => ({ inMs, outMs, markers, reactionMs: null });
const w = (text: string, startMs: number, endMs = startMs + 250): Word => ({ text, startMs, endMs });

let n = 0;
function snd(name: string, o: Partial<Sound> = {}): Sound {
  const g = autoTag(name, [], o.durMs ?? 800);
  n++;
  return { id: `s${String(n).padStart(4, "0")}`, hash: `h${n}`, path: `C:/Sounds/${name}.wav`, folderId: "f1", name, subdirs: [], durMs: 800, lufs: -15, truePeakDb: -3, attackMs: 12, headMs: 0, peaks: [], offline: false, licence: "", favourite: false, neverSuggest: false, tagSource: "auto", ...g, ...o };
}

/** A small library like the fixture pack, with every category. */
const LIB: Sound[] = [
  snd("Sad Trombone", { durMs: 1400 }),
  snd("Womp Womp", { durMs: 1100 }),
  snd("Fail Buzzer", { durMs: 700 }),
  snd("Record Scratch", { durMs: 600 }),
  snd("Tape Stop", { durMs: 900 }),
  snd("Freeze Frame Stop", { durMs: 400 }),
  snd("Awkward Cricket", { durMs: 1400, lufs: -22 }),
  snd("Boing Cartoon 01", { durMs: 700 }),
  snd("Boing Cartoon 02", { durMs: 650 }),
  snd("Bonk", { durMs: 350 }),
  snd("Airhorn Hype", { durMs: 900 }),
  snd("Victory Fanfare", { durMs: 1400 }),
  snd("Crowd Cheer", { durMs: 1300 }),
  snd("Crowd Gasp", { durMs: 1100 }),
  snd("Huh Question", { durMs: 500 }),
  snd("Deep Boom Hit", { durMs: 900 }),
  snd("Punch Thud", { durMs: 350 }),
  snd("Soft Impact", { durMs: 800, lufs: -22, attackMs: 20 }),
  snd("Whoosh Soft", { durMs: 600, lufs: -22 }),
  snd("Tension Riser", { durMs: 4000, lufs: -24, attackMs: 1300 }),
  snd("Wind Ambience Long", { durMs: 20_000, lufs: -26, attackMs: 3000 }),
  snd("Scream Short", { durMs: 600 }),
];

function hand(f: Features, r: ClipRange, o: { tags?: string[]; guarded?: boolean; guardName?: string | null; corrected?: Intent | null; sounds?: Sound[]; threshold?: number; taste?: PoolInput["taste"] } = {}) {
  const cues = findCues(f, r, 60, DEFAULT_PREFS.triggerWords);
  const cue = cues[defaultCueIdx(cues)]!;
  const ctx = buildContext(f, r, cue, { tagNames: o.tags ?? ["Funny"], guarded: o.guarded ?? false, guardName: o.guardName ?? null, nearProtected: false });
  const intents = detectIntents(ctx, DEFAULT_INTENT_WORDS, o.corrected ?? null);
  const pool = rankPool({ sounds: o.sounds ?? LIB, ctx, intents, palette: DEFAULT_PALETTE, uses: [], seqMs: 10_000, prefs: DEFAULT_PREFS, taste: o.taste ?? emptyTaste(), rejected: new Set(), threshold: o.threshold ?? DEFAULT_PICK_PREFS.threshold });
  return { cue, ctx, intents, pool };
}

/** Fixture "fail" clip: a fight stops at 6.0 s, then he says "oh no". */
const FAIL = () => feats({ voice: voice(20_000, [6800, 7400]), fights: [[2000, 6000]], words: [w("oh", 6800), w("no", 7050)] });
/** Fixture "win" clip: the fight stops, then a long loud "let's go". */
const WIN = () => feats({ voice: voice(20_000, [6300, 8200]), fights: [[2000, 6000]], reactions: [[6300, 8200]], words: [w("let's", 6300), w("go", 6600)] });

describe("Swipe Picks: what the moment is (intent)", () => {
  const base = (o: Partial<ClipContext>): ClipContext => ({ tagNames: [], guarded: false, guardName: null, nearProtected: false, cue: { srcMs: 5000, type: "fallback", score: 5, evidence: "60% through the clip", hints: [] }, words: [], transcribed: true, loud: null, fightEndedMsAgo: null, hitNear: false, gapMs: 2000, remainingMs: 4000, clipMs: 9000, gameDb: null, quietAfter: true, rough: false, ...o });
  const cue = (type: ClipContext["cue"]["type"], evidence = "evidence") => ({ srcMs: 5000, type, score: 50, evidence, hints: [] });
  const cases: [string, Partial<ClipContext>, Intent][] = [
    ["fight stops then he talks", { cue: cue("fail", "action stops at 0:04.0, then you talk at 0:04.5") }, "fail"],
    ["he says 'oh no'", { words: [w("oh", 4800), w("no", 5000)] }, "fail"],
    ["sudden game sound after quiet", { cue: cue("sudden", "sudden game sound at 0:05.0 after 1.5 s of quiet") }, "surprise"],
    ["he says 'huh'", { words: [w("huh", 4900)] }, "confusion"],
    ["'let's go' after a fight, loud", { words: [w("let's", 4700), w("go", 4900)], fightEndedMsAgo: 900, loud: true, cue: cue("fail") }, "hype"],
    ["0.8 s of silence after talking", { cue: cue("pause", "1.2 s of silence after talking at 0:04.9") }, "pause"],
    ["a hit as he yelps", { hitNear: true, loud: true, words: [w("ow", 4950)] }, "pain"],
    ["'shh'", { words: [w("shh", 4950)] }, "tense"],
    ["tagged Cinematic", { tagNames: ["cinematic"], guarded: true, guardName: "Cinematic" }, "big"],
    ["tagged Emotional", { tagNames: ["emotional"], guarded: true, guardName: "Emotional" }, "calm"],
    ["tagged Win beats a fail pattern", { tagNames: ["win"], cue: cue("fail") }, "hype"],
  ];
  for (const [name, ctx, want] of cases)
    it(name, () => {
      expect(detectIntents(base(ctx), DEFAULT_INTENT_WORDS)[0]!.intent).toBe(want);
    });

  it("Hayden's correction wins over everything except protection", () => {
    expect(detectIntents(base({ cue: cue("fail") }), DEFAULT_INTENT_WORDS, "confusion")[0]!.intent).toBe("confusion");
    const prot = detectIntents(base({ tagNames: ["emotional"], guarded: true }), DEFAULT_INTENT_WORDS, "fail");
    expect(prot.every((i) => ["big", "calm", "tense"].includes(i.intent))).toBe(true);
  });

  it("finds one- and two-word phrases, longest first", () => {
    const s = saidPhrases([w("oh", 0), w("no", 300), w("what", 900)], DEFAULT_INTENT_WORDS);
    expect(s.map((x) => [x.phrase, x.intent])).toEqual([
      ["oh no", "fail"],
      ["what", "confusion"],
    ]);
  });
});

describe("Swipe Picks: sounds that fit the clip", () => {
  it("fail clip: the first hand is fail / stop / comedy sounds, cued between the fight and his voice, naming that evidence", () => {
    const { cue, pool } = hand(FAIL(), range(0, 10_000));
    expect(cue.srcMs).toBeGreaterThanOrEqual(6000);
    expect(cue.srcMs).toBeLessThan(6800);
    const first = pool.slice(0, 3);
    expect(first).toHaveLength(3);
    for (const c of first) expect(["fail", "stop", "comedy"]).toContain(c.sound.category);
    expect(first[0]!.sound.category).toBe("fail");
    expect(first[0]!.why).toMatch(/action stops at 0:06\.0|you say "oh no"/);
    expect(pool.some((c) => c.sound.category === "hype")).toBe(false);
  });

  it("win clip: the first hand is hype / impact / reaction, never a fail sound", () => {
    const { intents, pool } = hand(WIN(), range(0, 12_000));
    expect(intents[0]!.intent).toBe("hype");
    const first = pool.slice(0, 3);
    expect(first.length).toBeGreaterThanOrEqual(3);
    for (const c of first) expect(["hype", "impact", "reaction"]).toContain(c.sound.category);
    expect(first[0]!.sound.category).toBe("hype");
    expect(pool.some((c) => c.sound.category === "fail")).toBe(false);
  });

  it("Emotional clip: zero comedy cards, only cinematic sounds", () => {
    const { pool } = hand(FAIL(), range(0, 10_000), { tags: ["Emotional"], guarded: true, guardName: "Emotional" });
    expect(pool.length).toBeGreaterThan(0);
    for (const c of pool) expect(COMEDY_CATS).not.toContain(c.sound.category);
  });

  it("nothing under the threshold; stricter means fewer; same input, same hand", () => {
    const loose = hand(FAIL(), range(0, 10_000), { threshold: 35 }).pool;
    const strict = hand(FAIL(), range(0, 10_000), { threshold: 60 }).pool;
    expect(strict.length).toBeLessThan(loose.length);
    for (const c of strict) expect(c.score).toBeGreaterThanOrEqual(60);
    expect(hand(FAIL(), range(0, 10_000)).pool.map((c) => c.sound.id)).toEqual(hand(FAIL(), range(0, 10_000)).pool.map((c) => c.sound.id));
  });

  it("a sound he said he doesn't like, or marked never suggest, is never dealt", () => {
    const trombone = LIB.find((s) => s.name === "Sad Trombone")!;
    const taste = learn(emptyTaste(), { hash: trombone.hash, family: trombone.family, category: trombone.category, momentType: "fail", status: "rejected", reason: "sound" });
    expect(hand(FAIL(), range(0, 10_000), { taste }).pool.some((c) => c.sound.id === trombone.id)).toBe(false);
    const never = LIB.map((s) => (s.id === trombone.id ? { ...s, neverSuggest: true } : s));
    expect(hand(FAIL(), range(0, 10_000), { sounds: never }).pool.some((c) => c.sound.id === trombone.id)).toBe(false);
  });

  it("the why-line and breakdown only name evidence that is in the input", () => {
    for (const [f, r] of [
      [FAIL(), range(0, 10_000)],
      [WIN(), range(0, 12_000)],
    ] as const) {
      const { pool } = hand(f, r);
      const said = new Set(f.words.map((x) => x.text.toLowerCase()));
      const times = new Set<string>([...f.words.flatMap((x) => [x.startMs, x.endMs]), ...f.fights.flat(), ...f.reactions.flat()].map(clock));
      for (const c of pool) {
        for (const q of c.why.matchAll(/"([^"]+)"/g)) {
          const quoted = q[1]!;
          const ok = quoted.split(" ").every((x) => said.has(x)) || c.sound.tags.includes(quoted) || c.sound.family.includes(quoted) || c.sound.category === quoted;
          expect(ok, `${c.why}`).toBe(true);
        }
        // Every time mentioned is a time from the input (or the cue the finder placed from it).
        for (const t of c.why.matchAll(/\d+:\d\d\.\d/g)) expect(times.has(t[0]) || t[0] === clock(c.cue.srcMs) || c.cue.evidence.includes(t[0]), c.why).toBe(true);
      }
    }
  });

  it("no transcript: still matches, and says so in the breakdown", () => {
    const f = feats({ voice: voice(20_000, [6800, 7400]), fights: [[2000, 6000]] });
    const { pool } = hand(f, range(0, 10_000));
    expect(pool.length).toBeGreaterThan(0);
    expect(pool[0]!.breakdown).toContain("no transcript yet");
  });

  it("gain sits about 6 dB under the game when nobody talks; otherwise SFX Board's levelling", () => {
    expect(contextGain({ lufs: -14, truePeakDb: -2 }, { gameDb: -20, quietAfter: true, loud: false })).toBe(-24);
    expect(contextGain({ lufs: -30, truePeakDb: -20 }, { gameDb: -18, quietAfter: true, loud: false })).toBe(-4);
    expect(contextGain({ lufs: -14, truePeakDb: -2 }, { gameDb: null, quietAfter: true, loud: null })).toBe(-6);
  });

  it("property: no hype on a fail, no comedy on a protected clip, no duplicates, everything at or over the threshold", () => {
    const wordArb = fc.constantFrom(...INTENTS.flatMap((i) => DEFAULT_INTENT_WORDS[i]).flatMap((p) => p.split(" ")), "the", "gun");
    fc.assert(
      fc.property(
        fc.array(wordArb, { maxLength: 6 }),
        fc.subarray(["Funny", "Fail", "Win", "Emotional", "Cinematic"]),
        fc.boolean(),
        fc.boolean(),
        fc.integer({ min: 30, max: 70 }),
        (said, tags, fight, hit, threshold) => {
          const f = feats({
            voice: voice(20_000, [6500, 7600]),
            fights: fight ? [[2000, 6000]] : [],
            hitTimes: hit ? [6400] : [],
            words: said.map((x, i) => w(x, 6500 + i * 180, 6500 + i * 180 + 150)),
          });
          const guarded = tags.includes("Emotional") || tags.includes("Cinematic");
          const { intents, pool } = hand(f, range(0, 10_000), { tags, guarded, guardName: guarded ? "Emotional" : null, threshold });
          const top = intents[0]!.intent;
          const ids = pool.map((c) => c.sound.id);
          expect(new Set(ids).size).toBe(ids.length);
          for (const c of pool) {
            expect(c.score).toBeGreaterThanOrEqual(threshold);
            if (top === "fail") expect(c.sound.category).not.toBe("hype");
            if (top === "hype") expect(c.sound.category).not.toBe("fail");
            if (guarded) expect(COMEDY_CATS).not.toContain(c.sound.category);
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("ranks a 5,000-sound library in under 150 ms", () => {
    const names = LIB.map((s) => s.name);
    const big = Array.from({ length: 5000 }, (_, i) => snd(`${names[i % names.length]} ${i}`, { durMs: 300 + (i % 20) * 90 }));
    const t0 = performance.now();
    const { pool } = hand(FAIL(), range(0, 10_000), { sounds: big });
    const ms = performance.now() - t0;
    expect(pool.length).toBeGreaterThan(3);
    expect(ms).toBeLessThan(150);
  });
});

describe("Swipe Picks settings", () => {
  it("missing or damaged settings read as the defaults; an empty palette keeps the default", () => {
    expect(pickPrefsOf(undefined)).toEqual(DEFAULT_PICK_PREFS);
    const p = pickPrefsOf({ threshold: 999, dirs: { left: "keep", up: "nope" }, palette: { fail: [], hype: ["hype", "bogus"] }, words: { fail: [" OH NO ", "oh no", 3] }, size: "big", view: "list" });
    expect(p.threshold).toBe(100);
    expect(p.dirs).toEqual({ ...DEFAULT_PICK_PREFS.dirs, left: "keep" });
    expect(p.palette.fail).toEqual(DEFAULT_PALETTE.fail);
    expect(p.palette.hype).toEqual(["hype"]);
    expect(p.words.fail).toEqual(["oh no"]);
    expect(p.size).toBe("big");
    expect(p.view).toBe("list");
    expect(pickPrefsOf(JSON.parse(JSON.stringify(p)))).toEqual(p);
  });
});
