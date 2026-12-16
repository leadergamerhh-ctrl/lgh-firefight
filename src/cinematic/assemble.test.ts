import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { actAt, assemble, introLength, rng, type AssembleInput, type Assembly } from "./assemble";
import { gridOf, type MusicAnalysis } from "./music";
import { BUILT_IN, EPISODE_OPEN, THE_BRIEFING, THE_EXPERIENCE } from "./styles";
import { ROLES, type Candidate, type Hud, type HueFamily, type Move, type Role } from "./types";

const CINE = 5;
const EMO = 9;

function song(bpm: number, secs: number, dropMs: number | null = null): MusicAnalysis {
  const p = 60000 / bpm;
  const beats: number[] = [];
  for (let t = 120; t < secs * 1000; t += p) beats.push(Math.round(t * 10) / 10);
  const bars = beats.map((_, i) => i).filter((i) => i % 4 === 0);
  return { version: 1, durationMs: secs * 1000, bpm, confidence: 0.9, beatsMs: beats, downbeatIdx: 0, barsIdx: bars, phrasesIdx: bars.filter((i) => i % 32 === 0), dropMs, energyPerBeat: beats.map(() => 0.5), peaks: [] };
}

const FAMS: HueFamily[] = ["blue", "magenta", "gold", "green", "neutral"];
const MOVES: Move[] = ["static", "push", "pan", "orbit", "fast"];

/** A pool of candidates over `recs` recordings, deterministic from `seed`. */
function pool(n: number, seed: number, hudShare = 0.3, o: { tags?: (i: number) => number[] } = {}): Candidate[] {
  const r = rng(seed);
  const out: Candidate[] = [];
  for (let i = 0; i < n; i++) {
    const mediaKey = `m${i % 4}`;
    const startMs = Math.floor(i / 4) * 12_000;
    const len = 3000 + Math.round(r() * 7000);
    const hud: Hud = r() < hudShare ? (r() < 0.5 ? "full" : "partial") : "none";
    const roles = Object.fromEntries(ROLES.map((k) => [k, Math.round(r() * 1000) / 1000])) as Record<Role, number>;
    if (hud !== "none") for (const k of ["establishing", "walkin", "portrait", "detail", "overhead", "hero"] as const) roles[k] = hud === "partial" ? roles[k] * 0.35 : 0;
    out.push({ id: `${mediaKey}:${i}`, mediaKey, startMs, endMs: startMs + len, hud, move: MOVES[Math.floor(r() * 5)]!, family: FAMS[Math.floor(r() * 5)]!, roles, quality: r(), tags: o.tags?.(i) ?? [], why: "test", w: {} as Candidate["w"] });
  }
  return out;
}

const base = (o: Partial<AssembleInput> = {}): AssembleInput => ({ candidates: pool(240, 1), grid: gridOf(song(120, 180, 78_000)), offsetMs: 0, style: EPISODE_OPEN, targetMs: 90_000, seed: 1, protectedTags: [CINE, EMO], ...o });

const near = (xs: readonly number[], t: number, tol = 1) => xs.some((x) => Math.abs(x - t) <= tol);
const barLines = (a: AssembleInput) => a.grid.barsIdx.map((i) => a.grid.beatsMs[i]! - a.offsetMs);
const halfBeats = (a: AssembleInput) => a.grid.beatsMs.flatMap((b, i) => [b - a.offsetMs, ...(i + 1 < a.grid.beatsMs.length ? [(b + a.grid.beatsMs[i + 1]!) / 2 - a.offsetMs] : [])]);
const filled = (x: Assembly) => x.slots.filter((s) => s.src && !s.locked);

const arbInput = fc.record({
  bpm: fc.integer({ min: 70, max: 170 }),
  target: fc.constantFrom(60_000, 90_000, 120_000),
  seed: fc.integer({ min: 1, max: 1_000_000 }),
  style: fc.constantFrom(...BUILT_IN),
  offsetBars: fc.integer({ min: 0, max: 6 }),
  poolSeed: fc.integer({ min: 1, max: 50 }),
  drop: fc.boolean(),
});
type X = { bpm: number; target: number; seed: number; style: (typeof BUILT_IN)[number]; offsetBars: number; poolSeed: number; drop: boolean };
const inputOf = (x: X): AssembleInput => {
  const s = song(x.bpm, 220, x.drop ? (60000 / x.bpm) * 4 * 32 : null);
  const g = gridOf(s);
  const offsetMs = g.beatsMs[g.barsIdx[x.offsetBars]!]!;
  return base({ grid: g, offsetMs, style: x.style, targetMs: x.target, seed: x.seed, candidates: pool(200, x.poolSeed) });
};

describe("Cinematic Open assembler", () => {
  it("property: slot edges sit on bar lines (Burst on beats/half-beats); length within one bar of the target", () => {
    fc.assert(
      fc.property(arbInput, (x) => {
        const a = inputOf(x);
        const out = assemble(a);
        const bars = barLines(a);
        const halves = halfBeats(a);
        const barMs = a.grid.beatMs * 4;
        expect(Math.abs(out.lengthMs - a.targetMs)).toBeLessThanOrEqual(barMs + 1);
        for (const s of out.slots) {
          const lines = s.actKind === "burst" ? halves : bars;
          expect(near(lines, s.startMs) || s.startMs === 0, `${s.id} start ${s.startMs}`).toBe(true);
          expect(near(lines, s.endMs), `${s.id} end ${s.endMs}`).toBe(true);
          expect(s.endMs).toBeGreaterThan(s.startMs);
        }
        // Acts tile the intro with no gaps or overlaps.
        for (let i = 1; i < out.acts.length; i++) expect(out.acts[i]!.startMs).toBeCloseTo(out.acts[i - 1]!.endMs, 0);
        expect(out.acts[out.acts.length - 1]!.endMs).toBeCloseTo(out.lengthMs, 0);
      }),
      { numRuns: 60, seed: 7 },
    );
  });

  it("property: no source range is used twice; same seed gives the same intro", () => {
    fc.assert(
      fc.property(arbInput, (x) => {
        const a = inputOf(x);
        const out = assemble(a);
        const src = out.slots.flatMap((s) => (s.src ? [s.src] : []));
        for (let i = 0; i < src.length; i++) for (let j = i + 1; j < src.length; j++) {
          const p = src[i]!;
          const q = src[j]!;
          expect(p.mediaKey === q.mediaKey && p.inMs < q.outMs && q.inMs < p.outMs, `${i} ${j}`).toBe(false);
        }
        expect(assemble(a)).toEqual(out);
      }),
      { numRuns: 40, seed: 11 },
    );
  });

  it("property: Opening, Story and Title use no HUD shot while enough HUD-free shots exist", () => {
    fc.assert(
      fc.property(arbInput, (x) => {
        const a = { ...inputOf(x), candidates: pool(260, x.poolSeed, 0.25) };
        const out = assemble(a);
        for (const s of out.slots) if (["opening", "story", "title", "sketch", "recap"].includes(s.actKind) && s.src) expect(s.hud, s.id).toBe("none");
        expect(out.slots.some((s) => s.flags.includes("hud"))).toBe(false);
      }),
      { numRuns: 40, seed: 13 },
    );
  });

  it("property: Cinematic / Emotional shots never land in the comedy Burst", () => {
    fc.assert(
      fc.property(arbInput, (x) => {
        const a = { ...inputOf(x), candidates: pool(220, x.poolSeed, 0.3, { tags: (i) => (i % 3 === 0 ? [CINE] : i % 5 === 0 ? [EMO] : []) }) };
        const byId = new Map(a.candidates.map((c) => [c.id, c]));
        for (const s of assemble(a).slots) if (s.actKind === "burst" && s.candidateId) expect(byId.get(s.candidateId)!.tags.some((t) => t === CINE || t === EMO)).toBe(false);
      }),
      { numRuns: 30, seed: 17 },
    );
  });

  it("property: locked slots survive Build and Shuffle", () => {
    fc.assert(
      fc.property(arbInput, fc.integer({ min: 1, max: 1_000_000 }), (x, seed2) => {
        const a = inputOf(x);
        const first = assemble(a);
        const lockable = filled(first).filter((_, i) => i % 3 === 0);
        const locks = Object.fromEntries(lockable.map((s) => [s.id, { src: s.src, speed: s.speed, candidateId: s.candidateId }]));
        const again = assemble({ ...a, seed: seed2, locks });
        for (const s of lockable) {
          const t = again.slots.find((y) => y.id === s.id)!;
          expect(t.locked).toBe(true);
          expect(t.src).toEqual(s.src);
          expect(t.candidateId).toBe(s.candidateId);
        }
        // Nobody else reuses a locked range.
        for (const t of again.slots) if (!t.locked && t.src) for (const s of lockable) expect(t.src.mediaKey === s.src!.mediaKey && t.src.inMs < s.src!.outMs && s.src!.inMs < t.src.outMs).toBe(false);
      }),
      { numRuns: 25, seed: 19 },
    );
  });

  it("property: different seeds change at least 40% of unlocked slots when there are enough candidates", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 1_000_000 }), fc.integer({ min: 1, max: 1_000_000 }), fc.constantFrom(...BUILT_IN), (s1, s2, style) => {
        fc.pre(s1 !== s2);
        // Fixed act/slot layout (same candidates, grid and style) so only the picks can differ.
        const a = base({ seed: s1, style, candidates: pool(400, 3, 0.2) });
        const x = assemble(a);
        const y = assemble({ ...a, seed: s2 });
        const ids = new Map(y.slots.map((s) => [`${s.act}:${s.startMs}:${s.endMs}`, s.candidateId]));
        const same = filled(x).filter((s) => ids.get(`${s.act}:${s.startMs}:${s.endMs}`) === s.candidateId).length;
        expect(1 - same / filled(x).length).toBeGreaterThanOrEqual(0.4);
      }),
      { numRuns: 30, seed: 23 },
    );
  });

  it("fills with HUD footage (flagged) when there aren't enough HUD-free shots, and says so", () => {
    const out = assemble(base({ candidates: pool(120, 4, 0.97) }));
    expect(out.slots.some((s) => s.flags.includes("hud"))).toBe(true);
    expect(out.notes.join(" ")).toMatch(/Film more with the Shot list/);
    const none = assemble(base({ candidates: [] }));
    expect(none.slots.every((s) => s.flags.includes("empty"))).toBe(true);
    expect(none.notes.join(" ")).toMatch(/empty/);
  });

  it("every slot and card finds its own act even when an optional act (Recap) is off", () => {
    for (const style of BUILT_IN) {
      const out = assemble(base({ style }));
      expect(out.acts.length).toBeLessThanOrEqual(style.acts.length);
      for (const s of out.slots) {
        const act = actAt(out, s.act)!;
        expect(act.kind, s.id).toBe(s.actKind);
        expect(s.startMs).toBeGreaterThanOrEqual(act.startMs - 0.5);
        expect(s.endMs).toBeLessThanOrEqual(act.endMs + 0.5);
      }
      for (const c of out.cards) expect(actAt(out, c.act), c.kind).toBeDefined();
    }
  });

  it("the Burst starts on the drop; music shorter than the target makes a shorter intro", () => {
    const a = base();
    const out = assemble(a);
    const burst = out.acts.find((x) => x.kind === "burst")!;
    expect(burst.startMs).toBeCloseTo(a.grid.dropMs!, 0);
    const short = assemble(base({ grid: gridOf(song(120, 70)) }));
    expect(short.lengthMs).toBeLessThanOrEqual(70_000);
    expect(short.notes.join(" ")).toMatch(/fits the music/);
    expect(introLength(gridOf(song(120, 200)), 0, 90_000) % 2000).toBeCloseTo(120 % 2000, 0);
  });

  it("game audio sits under the music: −24 dB for HUD-free shots, −12 dB for Action/Reaction; Reaction keeps the mic", () => {
    const out = assemble(base());
    for (const s of out.slots) {
      if (!s.src) continue;
      if (s.role === "action" || s.role === "reaction") expect(s.gameDb).toBe(-12);
      else if (s.hud === "none") expect(s.gameDb).toBe(-24);
      expect(s.micDb).toBe(s.role === "reaction" ? 0 : -60);
    }
  });

  it("narration drives The Briefing: one slot per phrase, Action phrases get Action shots", () => {
    const a = base({ style: THE_BRIEFING });
    const plain = assemble(a);
    const brief = plain.acts.find((x) => x.kind === "briefing")!;
    const phrases = Array.from({ length: 8 }, (_, i) => ({ startMs: brief.startMs + i * 3500, endMs: brief.startMs + i * 3500 + 3000, kind: (i % 3 === 2 ? "action" : "explain") as "action" | "explain" })).filter((p) => p.startMs < brief.endMs - 500);
    const out = assemble({ ...a, narration: phrases });
    const bs = out.slots.filter((s) => s.actKind === "briefing");
    expect(bs.length).toBe(phrases.length);
    bs.forEach((s, i) => {
      if (i > 0) expect(s.startMs).toBe(phrases[i]!.startMs);
      if (phrases[i]!.kind === "action") expect(s.role).toBe("action");
    });
  });

  it("snapshot per built-in style (fixed pool, music and seed)", () => {
    for (const style of [EPISODE_OPEN, THE_BRIEFING, THE_EXPERIENCE]) {
      const out = assemble(base({ style, candidates: pool(160, 9) }));
      expect({ style: style.id, length: out.lengthMs, acts: out.acts, slots: out.slots.map((s) => `${s.id} ${s.actKind} ${s.role} ${Math.round(s.startMs)}-${Math.round(s.endMs)} ${s.candidateId ?? "-"} ×${s.speed} ${s.transitionIn}${s.flags.length ? " " + s.flags.join(",") : ""}`), cards: out.cards, notes: out.notes }).toMatchSnapshot(style.id);
    }
  });

  it("is fast: a 90-second intro from 2,000 candidates in well under 2 s", () => {
    const a = base({ candidates: pool(2000, 5) });
    const t0 = performance.now();
    assemble(a);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});
