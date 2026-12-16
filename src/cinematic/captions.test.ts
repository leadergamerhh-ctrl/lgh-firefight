import { describe, expect, it } from "vitest";
import fc from "fast-check";
import type { Word } from "../callout/types";
import { captionAt, captionsOf, groupPhrases, GAP_MS, MAX_MS, MAX_WORDS, narrationClips, narrationWords, placeLines, shownText, toSrt, type IntroWord, type Narration } from "./captions";
import { hookScore, rankHooks, sentences } from "./hookScore";

const word = (id: string, text: string, a: number, b: number, extra: Partial<Word> = {}): Word => ({ id, mediaId: "m1", track: "mic", trackIndex: 1, srcStartMs: a, srcEndMs: b, text, conf: 0.9, ...extra });
const FRAME = 1000 / 60;

const wordsArb = fc
  .array(fc.record({ gap: fc.integer({ min: 0, max: 1200 }), len: fc.integer({ min: 60, max: 900 }), text: fc.constantFrom("go", "push", "now.", "wait", "what!", "we", "got", "this", "bro") }), { minLength: 1, maxLength: 40 })
  .map((xs) => {
    let t = 0;
    return xs.map((x, i): IntroWord => {
      t += x.gap;
      const w = { id: `w${i}`, text: x.text, startMs: t, endMs: t + x.len };
      t += x.len;
      return w;
    });
  });

describe("captions (§B5)", () => {
  it("phrase grouping: ≤ 4 words, ≤ 1.6 s (or one long word), breaks after a sentence end or a pause, every word once in order", () => {
    fc.assert(
      fc.property(wordsArb, (ws) => {
        const ph = groupPhrases(ws);
        expect(ph.flat().map((w) => w.id)).toEqual(ws.map((w) => w.id));
        for (const p of ph) {
          expect(p.length).toBeLessThanOrEqual(MAX_WORDS);
          if (p.length > 1) expect(p[p.length - 1]!.endMs - p[0]!.startMs).toBeLessThanOrEqual(MAX_MS);
          for (let i = 1; i < p.length; i++) {
            expect(p[i]!.startMs - p[i - 1]!.endMs).toBeLessThanOrEqual(GAP_MS);
            expect(/[.!?]$/.test(p[i - 1]!.text)).toBe(false);
          }
        }
      }),
    );
  });
  it("caption text equals the transcript unless Hayden fixed it; timing within 1 frame of the words", () => {
    fc.assert(
      fc.property(wordsArb, fc.integer({ min: 0, max: 5000 }), (ws, at) => {
        const vo = ws.map((w) => word(w.id, w.text, w.startMs, w.endMs));
        const n: Narration = { voiceover: { key: "k", path: "vo.wav", name: "vo.wav", durationMs: 1e9, atMs: at } };
        const iw = narrationWords(n, vo, () => [], 1e9);
        const caps = captionsOf(n, iw);
        expect(caps.map((c) => c.text).join(" ")).toBe(ws.map((w) => w.text).join(" "));
        for (const c of caps) {
          expect(Math.abs(c.startMs - (c.words[0]!.startMs))).toBeLessThan(FRAME);
          const src = vo.find((w) => w.id === c.words[0]!.id)!;
          expect(Math.abs(c.startMs - (at + src.srcStartMs))).toBeLessThan(FRAME);
          const end = vo.find((w) => w.id === c.words[c.words.length - 1]!.id)!;
          expect(Math.abs(c.endMs - (at + end.srcEndMs))).toBeLessThan(FRAME);
          expect(c.edited).toBe(false);
        }
        // A fix replaces that caption's text only; the words (and the audio) are untouched.
        const first = caps[0]!;
        const fixed = captionsOf({ ...n, fixes: { [first.id]: "MY FIX" } }, iw);
        expect(fixed[0]!.text).toBe("MY FIX");
        expect(fixed[0]!.edited).toBe(true);
        expect(fixed[0]!.words).toEqual(first.words);
        expect(fixed.slice(1).map((c) => c.text)).toEqual(caps.slice(1).map((c) => c.text));
      }),
    );
  });
  it("words appear as spoken; fillers are left out; commentary lines are read from their source range and stream", () => {
    const vo = [word("a", "We", 0, 200), word("u", "um", 250, 400, { filler: "hard" }), word("b", "move", 500, 800), word("c", "now.", 850, 1100)];
    const n: Narration = { voiceover: { key: "k", path: "vo.wav", name: "vo.wav", durationMs: 2000, atMs: 1000 } };
    const caps = captionsOf(n, narrationWords(n, vo, () => [], 10_000));
    expect(caps).toHaveLength(1);
    expect(caps[0]!.text).toBe("We move now.");
    expect(shownText(caps[0]!, 1600)).toBe("We move");
    expect(captionAt(caps, 1050)?.id).toBe(caps[0]!.id);
    expect(captionAt(caps, 3000)).toBeNull();
    const rec = [word("x", "outside", 100, 300), word("y", "Clutch", 1000, 1300), word("z", "time!", 1300, 1600), word("p", "party", 1100, 1200, { trackIndex: 2, track: "party" })];
    const line = { id: "l1", mediaKey: "m1", stream: 1, inMs: 900, outMs: 1700, text: "Clutch time!", atMs: 5000 };
    const iw = narrationWords({ lines: [line] }, null, () => rec, 10_000);
    expect(iw.map((w) => [w.text, w.startMs])).toEqual([
      ["Clutch", 5100],
      ["time!", 5400],
    ]);
  });
  it("typed captions work without any words; SRT lists every caption", () => {
    const n: Narration = { manual: [{ id: "m1", startMs: 0, endMs: 1500, text: "Previously…" }] };
    const caps = captionsOf(n, []);
    expect(caps).toHaveLength(1);
    expect(toSrt(caps)).toBe("1\r\n00:00:00,000 --> 00:00:01,500\r\nPreviously…\r\n");
  });
  it("narration clips are cut to the intro's length; lines are placed one after another", () => {
    const placed = placeLines([
      { id: "a", mediaKey: "m", stream: 1, inMs: 1000, outMs: 2000, text: "a" },
      { id: "b", mediaKey: "m", stream: 1, inMs: 5000, outMs: 5500, text: "b" },
    ]);
    expect(placed.map((l) => l.atMs)).toEqual([0, 1300]);
    const clips = narrationClips({ voiceover: { key: "k", path: "v", name: "v", durationMs: 9000, atMs: 2000 }, lines: placed }, 5000);
    expect(clips.find((c) => c.kind === "voiceover")).toMatchObject({ atMs: 2000, inMs: 0, outMs: 3000 });
    expect(clips.filter((c) => c.kind === "line")).toHaveLength(2);
  });
});

describe("hook score (§B5)", () => {
  const rec = [
    word("1", "So", 0, 200),
    word("2", "basically", 200, 600),
    word("3", "we", 600, 700),
    word("4", "were", 700, 800),
    word("5", "walking", 800, 1100),
    word("6", "around", 1100, 1400),
    word("7", "the", 1400, 1500),
    word("8", "map", 1500, 1700),
    word("9", "for", 1700, 1800),
    word("10", "a", 1800, 1850),
    word("11", "while", 1850, 2100),
    word("12", "and", 2100, 2300),
    word("13", "then", 2300, 2500),
    word("14", "stuff", 2500, 2800),
    word("15", "happened.", 2800, 3100),
    word("16", "Let's", 5000, 5200),
    word("17", "GO!", 5200, 5500),
    word("18", "haha", 5900, 6200, { trackIndex: 2, track: "party" }),
  ];
  it("splits sentences at their ends and ranks a short, energetic line with a reaction first", () => {
    const ss = sentences(rec);
    expect(ss.map((s) => s.text)).toEqual(["So basically we were walking around the map for a while and then stuff happened.", "Let's GO!"]);
    const ranked = rankHooks(new Map([["m1", rec]]));
    expect(ranked[0]!.text).toBe("Let's GO!");
    expect(ranked[0]!.why).toEqual(["short", "energetic", "a full sentence", "gets a reaction"]);
    expect(ranked[0]!.score).toBe(1);
    expect(hookScore(ss[0]!, rec).score).toBeLessThan(0.5);
    expect(rankHooks(new Map([["m1", rec]]), "walking")).toHaveLength(1);
  });
});
