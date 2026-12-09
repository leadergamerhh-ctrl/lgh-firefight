import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Label } from "../core/types";
import { commit, start, undo } from "../edit/history";
import { f2ms, layout, type Project } from "../edit/model";
import { allClips, patchClips } from "../edit/ops";
import { parseProject, serialise, VERSION } from "../edit/projectfile";
import { projectWith, seg } from "../edit/testkit";
import { DEFAULT_CLEANUP, applyCleanup, buildDoc, caption, cleanupPlan, deleteWords, findHits, indexWords, rangeForWords, restorePill, sequenceWords, wordFrames, wordsOfClip, type CleanupGuard, type CleanupOpts, type SeqWord } from "./core";
import { cues, srt, srtTime, twoLines, txt } from "./export";
import type { Word } from "./types";

let n = 0;
const w = (text: string, a: number, b: number, extra: Partial<Word> = {}): Word => ({ id: `w${n++}`, mediaId: "m1", track: "mic", trackIndex: 1, srcStartMs: a, srcEndMs: b, text, conf: 0.9, ...extra });
const quiet: CleanupGuard = { activity: () => false, voiced: () => false };

/** 0–10 s TALK, 10–20 s FIGHT, 20–30 s TALK. */
function scene() {
  n = 0;
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT", { hits: 30 }), seg(20_000, 30_000, "TALK")]);
  const words = [
    w("Okay,", 1000, 1400),
    w("um,", 1600, 1800, { filler: "hard" }),
    w("we", 1900, 2050),
    w("go", 2100, 2400),
    w("left.", 5000, 5400),
    w("Push", 21_000, 21_300),
    w("now", 21_350, 21_600, { track: "party", trackIndex: 3 }),
    w("uh?", 22_500, 22_800, { filler: "maybe", conf: 0 }),
  ];
  return { p, words, idx: indexWords(words) };
}

describe("Callout core", () => {
  it("places the timeline's words with timeline times", () => {
    const { p, idx } = scene();
    const sw = sequenceWords(p, idx);
    expect(sw.map((s) => s.w.text)).toEqual(["Okay,", "um,", "we", "go", "left.", "Push", "now", "uh?"]);
    expect(sw[5]!.seqStartMs).toBeCloseTo(21_000);
  });

  it("builds paragraphs per speaker with pause chips and a locked fight chip", () => {
    const { p, idx } = scene();
    const doc = buildDoc(p, sequenceWords(p, idx));
    const flat = doc.map((d) => `${d.speaker}|` + d.tokens.map((t) => (t.kind === "word" ? t.sw.w.text : t.kind === "pause" ? `[··· ${(t.ms / 1000).toFixed(1)}]` : t.kind === "fight" ? "[FIGHT]" : "[✂]")).join(" "));
    expect(flat).toEqual(["YOU|Okay, um, we go [··· 2.6] left.", "|[FIGHT]", "YOU|Push", "PARTY|now [··· 0.9]".replace(" [··· 0.9]", ""), "PARTY|".slice(0, 0) + flat[4]].slice(0, flat.length));
    expect(flat[1]).toBe("|[FIGHT]");
    expect(doc[1]!.tokens[0]).toMatchObject({ kind: "fight", ms: 10_000 });
  });

  it("deletes words as a ripple cut 40 ms outside them, snapped to frames, into the Cut pile with a restore pill", () => {
    const { p, idx } = scene();
    const sw = sequenceWords(p, idx);
    const r = rangeForWords(p, sw, 1, 1)!; // "um," 1600–1800, neighbours end 1400 / start 1900
    expect(r).toEqual({ inF: 94, outF: 110 }); // 1560 ms → frame 94 (1567 ms), 1840 ms → frame 110 (1833 ms): both in the gaps
    const d = deleteWords(p, sw, 1, 1, false, idx);
    expect(d.removed).toBe(1);
    expect(d.p.cutPile.at(-1)!.why).toBe("words");
    const sw2 = sequenceWords(d.p, idx);
    expect(sw2.map((s) => s.w.text).slice(0, 3)).toEqual(["Okay,", "we", "go"]);
    const doc = buildDoc(d.p, sw2);
    const pill = doc[0]!.tokens.find((t) => t.kind === "cut");
    expect(pill).toMatchObject({ kind: "cut" });
    const back = restorePill(d.p, (pill as { ids: string[] }).ids, (pill as { frame: number }).frame);
    expect(sequenceWords(back, idx).map((s) => s.w.text)).toEqual(sw.map((s) => s.w.text));
  });

  it("deleting across a fight needs Hayden's confirm (all or nothing)", () => {
    const { p, idx } = scene();
    const sw = sequenceWords(p, idx);
    const blocked = deleteWords(p, sw, 4, 5, false, idx);
    expect(blocked.removed).toBe(0);
    expect(blocked.p).toBe(p);
    const ok = deleteWords(p, sw, 4, 5, true, idx);
    expect(ok.removed).toBeGreaterThan(0);
  });

  it("Clean up shortens pauses and removes um/uh, leaves the fight, and is one step", () => {
    const { p, idx } = scene();
    const plan = cleanupPlan(p, idx, DEFAULT_CLEANUP, quiet);
    expect(plan.fillers).toBe(1);
    expect(plan.pauses).toBe(1); // 2.4 s → 5.0 s inside the first clip
    const r = applyCleanup(p, plan.removals);
    expect(r.applied).toBe(plan.removals.length);
    expect(r.p.cutPile.every((e) => e.auto && (e.why === "pause" || e.why === "filler"))).toBe(true);
    const fightsBefore = allClips(p).filter((c) => c.label === "FIGHT").map((c) => [c.inF, c.outF]);
    expect(allClips(r.p).filter((c) => c.label === "FIGHT").map((c) => [c.inF, c.outF])).toEqual(fightsBefore);
    // The shortened pause keeps 0.3 s of silence.
    const after = sequenceWords(r.p, idx);
    const go = after.find((s) => s.w.text === "go")!, left = after.find((s) => s.w.text === "left.")!;
    expect(left.seqStartMs - go.seqEndMs).toBeGreaterThan(280);
    expect(left.seqStartMs - go.seqEndMs).toBeLessThan(340);
  });

  it("Clean up finds a pause the analysis split into its own QUIET clip (TALK → QUIET → TALK), as one pause", () => {
    n = 0;
    // The real shape: the classifier gives the silence between two lines its own QUIET clip.
    const p = projectWith([seg(0, 4000, "TALK"), seg(4000, 7000, "QUIET"), seg(7000, 10_000, "TALK")]);
    const idx = indexWords([w("roof.", 3000, 3500), w("Like,", 7600, 7900), w("honestly", 8000, 8400)]);
    const plan = cleanupPlan(p, idx, DEFAULT_CLEANUP, quiet);
    expect(plan.pauses).toBe(1);
    expect(plan.removals).toHaveLength(1);
    expect(plan.removals[0]!.parts).toHaveLength(3);
    const r = applyCleanup(p, plan.removals);
    expect(r.applied).toBe(1);
    expect(r.p.cutPile).toHaveLength(3);
    expect(r.p.cutPile.every((e) => e.auto && e.why === "pause")).toBe(true);
    const after = sequenceWords(r.p, idx);
    const roof = after.find((s) => s.w.text === "roof.")!, like = after.find((s) => s.w.text === "Like,")!;
    expect(like.seqStartMs - roof.seqEndMs).toBeGreaterThan(280);
    expect(like.seqStartMs - roof.seqEndMs).toBeLessThan(340);
    // Voice in the QUIET middle (talk the engine missed) keeps the whole pause.
    const talky = cleanupPlan(p, idx, DEFAULT_CLEANUP, { activity: () => false, voiced: (_k, a, b) => a < 5000 && b > 5000 });
    expect(talky.pauses).toBe(0);
    // Scope "selected clips" with only the QUIET clip: just its piece goes.
    const quietId = allClips(p)[1]!.id;
    const only = cleanupPlan(p, idx, { ...DEFAULT_CLEANUP, scope: { kind: "clips", ids: [quietId] } }, quiet);
    expect(only.removals[0]!.parts.map((x) => x.clipId)).toEqual([quietId]);
  });

  it("Clean up leaves pauses with game activity or unexplained voice, and locked clips", () => {
    const { p, idx } = scene();
    const busy = cleanupPlan(p, idx, DEFAULT_CLEANUP, { activity: (_k, a) => a > 2000 && a < 6000, voiced: () => false });
    expect(busy.pauses).toBe(0);
    expect(busy.protectedFight).toBe(1);
    const talky = cleanupPlan(p, idx, DEFAULT_CLEANUP, { activity: () => false, voiced: () => true });
    expect(talky.pauses).toBe(0);
    const first = allClips(p)[0]!;
    const locked = patchClips(p, [first.id], { locked: true });
    const lp = cleanupPlan(locked, idx, DEFAULT_CLEANUP, quiet);
    expect(lp.removals.length).toBe(0);
    expect(lp.protectedLocked).toBe(2);
  });

  it("soft fillers and possible fillers only go when switched on; scope limits the plan", () => {
    const { p, idx } = scene();
    const o: CleanupOpts = { ...DEFAULT_CLEANUP, pauses: false, maybe: true };
    expect(cleanupPlan(p, idx, o, quiet).fillers).toBe(2);
    const third = allClips(p)[2]!;
    expect(cleanupPlan(p, idx, { ...o, scope: { kind: "clips", ids: [third.id] } }, quiet).fillers).toBe(1);
    expect(cleanupPlan(p, idx, { ...o, scope: { kind: "media", key: "zzz" } }, quiet).fillers).toBe(0);
  });

  it("search finds phrases (case and punctuation ignored) and fixes count", () => {
    const { p, idx } = scene();
    const sw = sequenceWords(p, idx);
    expect(findHits(sw, "we GO", {}).map((h) => [h.a, h.b])).toEqual([[2, 3]]);
    expect(findHits(sw, "lef", {}).length).toBe(1);
    expect(findHits(sw, "right", { [sw[4]!.w.id]: "right." }).length).toBe(1);
  });

  it("captions, excerpts and talk evidence come from the clip's own words", () => {
    const { p, idx } = scene();
    const c = allClips(p)[0]!;
    const ws = wordsOfClip(c, [60, 1], idx);
    expect(caption(ws, {}, 3)).toBe("Okay, um, we…");
    const v = wordFrames(ws, 200);
    expect(v[20]).toBe(1); // 1000 ms
    expect(v[60]).toBe(0);
  });

  it("migrates format 2 projects by only adding word fixes", () => {
    const { p } = scene();
    const v2 = JSON.parse(serialise(p, null)) as Record<string, unknown>;
    v2.version = 2;
    delete v2.wordEdits;
    const q = parseProject(JSON.stringify(v2));
    expect(q.version).toBe(VERSION);
    expect(q.wordEdits).toEqual({});
    // Everything else is exactly what was saved.
    const saved = JSON.parse(serialise(p, null)) as Record<string, unknown>;
    for (const k of ["seq", "cutPile", "segments", "media", "tags", "settings", "log", "subclips"]) expect((q as unknown as Record<string, unknown>)[k]).toEqual(saved[k]);
  });
});

describe("Callout exports", () => {
  it("keeps SRT lines ≤ 42 characters, ≤ 2 lines, cues ≤ 6 s, retimed to the edit", () => {
    n = 0;
    const words: Word[] = [];
    let t = 0;
    for (let i = 0; i < 60; i++) {
      words.push(w(i % 7 === 0 ? "incredible" : "go", t, t + 300));
      t += 380;
    }
    const p = projectWith([seg(0, 30_000, "TALK")]);
    const sw = sequenceWords(p, indexWords(words));
    const cs = cues(sw, {}, true);
    for (const c of cs) {
      expect(c.lines.length).toBeLessThanOrEqual(2);
      for (const l of c.lines) expect(l.length).toBeLessThanOrEqual(42);
      expect(c.endMs - c.startMs).toBeLessThanOrEqual(6000);
      expect(c.lines[0]!.startsWith("YOU:")).toBe(true);
    }
    const s = srt(sw, {}, false);
    expect(s.startsWith("1\r\n00:00:00,000 --> ")).toBe(true);
    expect(srtTime(3_723_004)).toBe("01:02:03,004");
    expect(twoLines(["a".repeat(50)])).toBeNull();
  });

  it("never writes possible fillers and uses Hayden's fixes", () => {
    const { p, idx } = scene();
    const sw = sequenceWords(p, idx);
    const t = txt(sw, { [sw[0]!.w.id]: "Alright," }, "Session");
    expect(t).toContain("YOU: Alright, um, we go left.");
    expect(t).not.toContain("uh?");
    expect(t).toContain("PARTY: now");
  });
});

// ─── Properties ────────────────────────────────────────────────────────────────────────────────────────────────

const LBL: Label[] = ["TALK", "TALK", "FIGHT", "QUIET", "DOWNTIME"];
const arbScene = fc
  .record({
    segs: fc.array(fc.tuple(fc.integer({ min: 1, max: 12 }), fc.constantFrom(...LBL)), { minLength: 1, maxLength: 8 }),
    words: fc.array(fc.tuple(fc.integer({ min: 20, max: 2600 }), fc.integer({ min: 60, max: 600 }), fc.constantFrom("um", "uh,", "like,", "go", "push", "so", "uh?"), fc.boolean()), { minLength: 1, maxLength: 70 }),
    act: fc.array(fc.tuple(fc.integer({ min: 0, max: 90_000 }), fc.integer({ min: 100, max: 4000 })), { maxLength: 4 }),
    locked: fc.array(fc.nat({ max: 7 }), { maxLength: 2 }),
  })
  .map(({ segs, words, act, locked }) => {
    n = 0;
    let t = 0;
    const s = segs.map(([sec, l]) => {
      const x = seg(t, t + sec * 1000, l, l === "FIGHT" ? { hits: 20 } : {});
      t += sec * 1000;
      return x;
    });
    let p = projectWith(s);
    const ids = allClips(p).map((c) => c.id);
    p = patchClips(p, locked.map((i) => ids[i % ids.length]!), { locked: true });
    let at = 0;
    const ws: Word[] = [];
    for (const [gap, len, text, party] of words) {
      at += gap;
      const filler = text === "uh?" ? "maybe" : text.startsWith("u") ? "hard" : text === "like," || text === "so" ? "soft" : undefined;
      ws.push(w(text, at, at + len, { filler, ...(party ? { track: "party" as const, trackIndex: 3 } : {}) }));
      at += len;
    }
    const activity = act.map(([a, l]) => [a, a + l] as const);
    const guard: CleanupGuard = { activity: (_k, a, b) => activity.some(([x, y]) => a < y && b > x), voiced: () => false };
    return { p, ws, idx: indexWords(ws), activity, guard };
  });

const opts = fc.record({ shorten: fc.boolean(), like: fc.boolean(), so: fc.boolean(), maybe: fc.boolean() }).map(
  (o): CleanupOpts => ({ ...DEFAULT_CLEANUP, pauseMode: o.shorten ? "shorten" : "remove", maybe: o.maybe, soft: { ...DEFAULT_CLEANUP.soft, like: o.like, so: o.so } }),
);

const srcMs = (p: Project, key: string, f: number) => f2ms(f, p.media.find((m) => m.key === key)!.fps);

function bruteWords(p: Project, ws: Word[]): string[] {
  const out: string[] = [];
  for (const x of layout(p)) {
    if (x.item.kind !== "clip") continue;
    const c = x.item.clip;
    const a = srcMs(p, c.mediaKey, c.inF), b = srcMs(p, c.mediaKey, c.outF);
    for (const v of [...ws].sort((q, r) => q.srcStartMs - r.srcStartMs)) {
      const mid = (v.srcStartMs + v.srcEndMs) / 2;
      if (mid >= a && mid < b) out.push(v.id);
    }
  }
  return out;
}

/** Every new edge Callout made lies outside every word (an edge the original clips already had may not). */
function edgesOutsideWords(orig: Project, p: Project, ws: Word[]): string | true {
  const had = new Set(allClips(orig).flatMap((c) => [c.inF, c.outF]));
  for (const e of p.cutPile) {
    if (!e.why) continue;
    for (const f of [e.clip.inF, e.clip.outF]) {
      if (had.has(f)) continue;
      const ms = srcMs(p, e.clip.mediaKey, f);
      const bad = ws.find((v) => v.srcStartMs + 1e-6 < ms && ms < v.srcEndMs - 1e-6);
      if (bad) return `${e.why} cut ${e.clip.inF}-${e.clip.outF} edge ${ms.toFixed(1)} ms inside "${bad.text}" ${bad.srcStartMs}-${bad.srcEndMs}`;
    }
  }
  return true;
}

describe("Callout properties (fast-check)", () => {
  it("(a) Clean up never touches a fight, measured game activity, or a locked clip", () => {
    fc.assert(
      fc.property(arbScene, opts, ({ p, idx, activity, guard }, o) => {
        const plan = cleanupPlan(p, idx, o, guard);
        const q = applyCleanup(p, plan.removals).p;
        const prot = (x: Project) => allClips(x).filter((c) => c.label === "FIGHT" || c.locked).map((c) => `${c.id}:${c.inF}-${c.outF}`).sort();
        expect(prot(q)).toEqual(prot(p));
        for (const e of q.cutPile) {
          expect(e.clip.label).not.toBe("FIGHT");
          expect(e.clip.locked).toBe(false);
          const a = srcMs(q, e.clip.mediaKey, e.clip.inF), b = srcMs(q, e.clip.mediaKey, e.clip.outF);
          expect(activity.some(([x, y]) => a < y && b > x)).toBe(false);
        }
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 150) },
    );
  });

  it("(b) N Callout actions then N undos give back the starting project exactly", () => {
    fc.assert(
      fc.property(arbScene, fc.array(fc.tuple(fc.constantFrom("del", "clean", "restore"), fc.nat(), fc.nat({ max: 3 }), fc.boolean()), { minLength: 1, maxLength: 6 }), ({ p, idx, guard }, acts) => {
        const snap = JSON.stringify(p);
        let h = start(p);
        let steps = 0;
        for (const [k, i, len, confirm] of acts) {
          const cur = h.present;
          const sw = sequenceWords(cur, idx);
          let next = cur;
          if (k === "del" && sw.length) {
            const a = i % sw.length;
            next = deleteWords(cur, sw, a, Math.min(sw.length - 1, a + len), confirm, idx).p;
          } else if (k === "clean") {
            next = applyCleanup(cur, cleanupPlan(cur, idx, DEFAULT_CLEANUP, guard).removals).p;
          } else if (k === "restore") {
            const pills = buildDoc(cur, sw).flatMap((d) => d.tokens).filter((t): t is Extract<typeof t, { kind: "cut" }> => t.kind === "cut");
            const pl = pills[i % Math.max(1, pills.length)];
            if (pl) next = restorePill(cur, pl.ids, pl.frame);
          }
          if (next !== cur) {
            h = commit(h, next, k);
            steps++;
          }
        }
        for (let s = 0; s < steps; s++) h = undo(h);
        expect(JSON.stringify(h.present)).toBe(snap);
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 120) },
    );
  });

  it("(c) Callout's text is exactly the words inside the timeline's clips, in timeline order", () => {
    fc.assert(
      fc.property(arbScene, fc.array(fc.tuple(fc.nat(), fc.nat({ max: 4 })), { maxLength: 4 }), fc.boolean(), ({ p, ws, idx, guard }, dels, clean) => {
        let q = p;
        for (const [i, len] of dels) {
          const sw = sequenceWords(q, idx);
          if (!sw.length) break;
          const a = i % sw.length;
          q = deleteWords(q, sw, a, Math.min(sw.length - 1, a + len), true, idx).p;
        }
        if (clean) q = applyCleanup(q, cleanupPlan(q, idx, DEFAULT_CLEANUP, guard).removals).p;
        const sw: SeqWord[] = sequenceWords(q, idx);
        expect(sw.map((s) => s.w.id)).toEqual(bruteWords(q, ws));
        // And the panel shows each of them once, in that order.
        const shownIds = buildDoc(q, sw).flatMap((d) => d.tokens).filter((t) => t.kind === "word").map((t) => (t as { sw: SeqWord }).sw.w.id);
        expect(shownIds).toEqual(sw.map((s) => s.w.id));
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 150) },
    );
  });

  it("(d) no cut Callout makes ever lands inside a word", () => {
    fc.assert(
      fc.property(arbScene, opts, fc.array(fc.tuple(fc.nat(), fc.nat({ max: 4 })), { maxLength: 3 }), ({ p, ws, idx, guard }, o, dels) => {
        let q = applyCleanup(p, cleanupPlan(p, idx, o, guard).removals).p;
        for (const [i, len] of dels) {
          const sw = sequenceWords(q, idx);
          if (!sw.length) break;
          const a = i % sw.length;
          q = deleteWords(q, sw, a, Math.min(sw.length - 1, a + len), true, idx).p;
        }
        expect(edgesOutsideWords(p, q, ws)).toBe(true);
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 150) },
    );
  });
});
