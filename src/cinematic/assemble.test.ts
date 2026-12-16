import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { actAt, assemble, introLength, rng, type AssembleInput, type Assembly } from "./assemble";
import { gridOf, type MusicAnalysis } from "./music";
import { BUILT_IN, EPISODE_OPEN, THE_BRIEFING, THE_EXPERIENCE } from "./styles";
import { camOf, cubeLut, effectSpecs, gradeRgb, liveLook, moodsUsed, pushEnd } from "./treatments";
import { stickerLayout } from "./cardPng";
import type { IntroVersion } from "./types";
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
    const ms = performance.now() - t0;
    const t1 = performance.now();
    assemble({ ...a, seed: a.seed + 1 });
    console.info(`[perf] Build: 2,000 candidates in ${ms.toFixed(0)} ms; Shuffle (new seed) ${(performance.now() - t1).toFixed(0)} ms`);
    expect(ms).toBeLessThan(2000);
  });
});

describe("Cinematic Open effects (§B7)", () => {
  const ver = (out: Assembly, fx?: IntroVersion["fx"]): IntroVersion => ({ id: "v", name: "V", styleId: "x", length: 90_000, include: [], seed: 1, built: out, fx });
  it("live preview look: push grows to its end scale, drift crosses the frame, sketch fades out after 60 %", () => {
    const out = assemble(base());
    const s = out.slots.find((x) => x.src)!;
    const len = s.endMs - s.startMs;
    const push = ver(out, { slots: { [s.id]: { cam: "push", intensity: 1 } } });
    expect(liveLook(push, s, s.startMs).transform).toBe("scale(1.0000)");
    expect(liveLook(push, s, s.endMs).transform).toBe(`scale(${pushEnd(1).toFixed(4)})`);
    const drift = ver(out, { slots: { [s.id]: { cam: "drift" } } });
    expect(liveLook(drift, s, s.startMs).transform).not.toBe(liveLook(drift, s, s.endMs).transform);
    expect(liveLook(ver(out, { slots: { [s.id]: { cam: "hold" } } }), s, s.startMs).transform).toBeUndefined();
    const sk = ver(out, { slots: { [s.id]: { cam: "hold", sketch: true } } });
    expect(liveLook(sk, s, s.startMs + len * 0.3).paper).toBeCloseTo(0.35);
    expect(liveLook(sk, s, s.endMs).paper).toBeCloseTo(0);
    expect(liveLook(null, s, 0)).toEqual({ paper: 0 });
  });
  it("sticker words become at most 3 starbursts with the words in them", () => {
    const ops = stickerLayout(["BOOM", "CLUTCH", "GG", "EXTRA"]);
    expect(ops.filter((o) => o.op === "star")).toHaveLength(3);
    expect(ops.flatMap((o) => (o.op === "text" ? [o.text] : []))).toEqual(["BOOM", "CLUTCH", "GG"]);
    expect(stickerLayout([])).toEqual([]);
  });
  it("camera feel: push only on static shots in calm acts; Hayden's choice wins", () => {
    const out = assemble(base());
    const v = ver(out);
    for (const s of out.slots) {
      const c = camOf(v, s);
      if (c === "push") expect(["opening", "story", "title", "recap", "sketch"]).toContain(s.actKind);
      if (s.actKind === "burst") expect(c).toBe("hold");
    }
    const s0 = out.slots.find((s) => s.src)!;
    expect(camOf(ver(out, { slots: { [s0.id]: { cam: "drift" } } }), s0)).toBe("drift");
  });
  it("sketch is The Experience's act by default; comic burst only where the Burst is a comedy act, ≤ 6 frames inside it", () => {
    const exp = assemble(base({ style: THE_EXPERIENCE }));
    const fxExp = effectSpecs(ver(exp), THE_EXPERIENCE);
    expect(fxExp.filter((e) => e.kind === "sketch")).toHaveLength(exp.slots.filter((s) => s.actKind === "sketch" && s.src).length);
    expect(fxExp.some((e) => e.kind === "comic")).toBe(false);
    const ep = assemble(base());
    const fx = effectSpecs(ver(ep), EPISODE_OPEN);
    const comic = fx.find((e) => e.kind === "comic");
    expect(comic && comic.kind === "comic").toBe(true);
    if (comic?.kind === "comic") {
      expect(comic.frames.length).toBeGreaterThanOrEqual(2);
      expect(comic.frames.length).toBeLessThanOrEqual(6);
      for (const f of comic.frames) expect(f.atMs).toBeLessThan(comic.endMs - comic.startMs);
    }
    expect(effectSpecs(ver(ep, { comic: false }), EPISODE_OPEN).some((e) => e.kind === "comic")).toBe(false);
    // Same inputs, same hash; a different sticker, a different file.
    expect(effectSpecs(ver(ep), EPISODE_OPEN)[0]!.hash).toBe(fx[0]!.hash);
    expect(effectSpecs(ver(ep, { stickers: ["boom"] }), EPISODE_OPEN).find((e) => e.kind === "comic")!.hash).not.toBe(comic!.hash);
  });
  it("text behind the subject (Experimental): off unless ticked, only on a shot with a place/title card that has text, only where the card covers it", () => {
    const ep = assemble(base());
    const c = ep.cards.find((x) => (x.kind === "title" || x.kind === "location") && x.slotId)!;
    expect(c).toBeTruthy();
    const slot = ep.slots.find((x) => x.id === c.slotId)!;
    const typed = { places: { [String(c.act)]: "Sunny Steps" }, title: ["night", "shift"] as [string, string] };
    const v = (on: boolean, text = typed): IntroVersion => ({ ...ver(ep, { slots: on ? { [slot.id]: { behind: true } } : {} }), text });
    const ctx = { projectName: "" };
    expect(effectSpecs(v(false), EPISODE_OPEN, ctx).some((e) => e.kind === "behind")).toBe(false);
    // Nothing typed (and no project name): no text, so nothing to put behind anyone.
    expect(effectSpecs(v(true, { places: {}, title: ["", ""] }), EPISODE_OPEN, ctx).some((e) => e.kind === "behind")).toBe(false);
    const b = effectSpecs(v(true), EPISODE_OPEN, ctx).find((e) => e.kind === "behind");
    expect(b && b.kind === "behind").toBe(true);
    if (b?.kind === "behind") {
      expect(b.startMs).toBe(Math.max(slot.startMs, c.startMs));
      expect(b.endMs).toBe(Math.min(slot.endMs, c.endMs));
      expect(b.inMs).toBeGreaterThanOrEqual(slot.src!.inMs);
      expect(b.outMs).toBeLessThanOrEqual(slot.src!.outMs);
      expect(b.face.lines.length).toBeGreaterThan(0);
      expect(ep.cards[b.card]).toBe(c);
      // New words, a new clip (never the old one reused).
      const other = effectSpecs(v(true, { ...typed, places: { [String(c.act)]: "Lazy Lake" }, title: ["day", "one"] }), EPISODE_OPEN, ctx).find((e) => e.kind === "behind")!;
      expect(other.hash).not.toBe(b.hash);
      // On export that card comes off the Cards track; every other overlay stays.
      const ov = (track: Overlay["track"], a: number, z: number): Overlay => ({ track, path: `x ${a}`, name: "", startMs: a, endMs: z, width: 1920, height: 1080, still: true });
      const all = [ov("Cards", c.startMs, c.endMs), ov("Captions", c.startMs, c.endMs), ov("Cards", c.endMs + 1, c.endMs + 500)];
      expect(dropBehindCards(all, ep.cards, [b.card])).toEqual([all[1], all[2]]);
      expect(dropBehindCards(all, ep.cards, [])).toEqual(all);
    }
  });
  it("mood LUTs are valid .cube files; Natural is close to identity, Mono has no colour", () => {
    for (const m of ["blue", "magenta", "gold", "natural", "mono"] as const) {
      const lines = cubeLut(m, 9).trim().split("\n");
      expect(lines[1]).toBe("LUT_3D_SIZE 9");
      const data = lines.filter((l) => /^[0-9.]+ [0-9.]+ [0-9.]+$/.test(l));
      expect(data).toHaveLength(9 ** 3);
      for (const l of data) for (const x of l.split(" ").map(Number)) expect(x >= 0 && x <= 1).toBe(true);
    }
    const [r, g, b] = gradeRgb("natural", 0.4, 0.5, 0.6);
    expect(Math.abs(r - 0.4) + Math.abs(g - 0.5) + Math.abs(b - 0.6)).toBeLessThan(0.05);
    const mono = gradeRgb("mono", 0.9, 0.2, 0.1);
    expect(mono[0]).toBeCloseTo(mono[1], 6);
    expect(moodsUsed(assemble(base())).length).toBeGreaterThan(0);
  });
});

import { dropBehindCards } from "./treatments";
import type { Overlay } from "../export/cinematicXml";

// ------------------------------------------------------------------ §B10 intro sound design
import { COMEDY, comedyFree, cueAtMs, cueFromIdea, decide, ideasForPoint, introPoints, orphanedIntro, placedIntro, pointState, type PointInputs } from "./sound";
import { DEFAULT_PREFS, type Sound } from "../sfxboard/types";
import { emptyTaste } from "../sfxboard/engine/taste";
import { autoTag } from "../sfxboard/library/autoTag";
import { blocked } from "../sfxboard/engine/suggest";

let sn = 0;
function snd(name: string, o: Partial<Sound> = {}): Sound {
  const g = autoTag(name, [], o.durMs ?? 800);
  sn++;
  return { id: `s${sn}`, hash: `h${sn}`, path: `C:/Sounds/${name}.wav`, folderId: "f1", name, subdirs: [], durMs: 800, lufs: -16, truePeakDb: -3, attackMs: 20, headMs: 0, peaks: [], offline: false, licence: "", favourite: false, neverSuggest: false, tagSource: "auto", ...g, ...o };
}
const LIB = [snd("whoosh fast"), snd("swoosh long"), snd("cinematic riser", { durMs: 9000 }), snd("tension build"), snd("big impact boom"), snd("bass hit"), snd("record scratch"), snd("vine boom"), snd("cartoon boing"), snd("wind ambience", { durMs: 20000 }), snd("crowd laugh")];

describe("Cinematic Open intro sound (§B10)", () => {
  const sets = (guardAll = false): PointInputs => ({ dropMs: null, barMs: null, funny: () => true, guarded: () => guardAll });
  it("points only at allowed places: whooshes on dissolves/flashes, the riser in the bar before the drop, impacts on place/title cards, comedy only in a comedy Burst", () => {
    const a = base();
    const out = assemble(a);
    const g = a.grid;
    const barMs = g.beatsMs[g.barsIdx[1]!]! - g.beatsMs[g.barsIdx[0]!]!;
    const drop = 40_000;
    const pts = introPoints(out, EPISODE_OPEN, { ...sets(), dropMs: drop, barMs });
    for (const p of pts) {
      if (p.kind === "whoosh") expect(["dissolve", "flash"]).toContain(out.slots.find((s) => s.id === p.slotId)!.transitionIn);
      if (p.kind === "riser") expect(p.atMs).toBe(Math.round(drop - barMs));
      if (p.kind === "impact") expect(out.cards.some((c) => (c.kind === "location" || c.kind === "title") && c.startMs === p.atMs)).toBe(true);
      if (p.kind === "accent") {
        const s = out.slots.find((x) => x.id === p.slotId)!;
        expect(s.actKind).toBe("burst");
        expect(EPISODE_OPEN.acts[s.act]!.comedy).toBe(true);
      }
      if (p.kind !== "accent") expect(p.categories.some((c) => COMEDY.includes(c))).toBe(false);
    }
    expect(pts.some((p) => p.kind === "riser")).toBe(true);
    // No comedy act in The Experience: no comedy accents at all.
    const exp = assemble(base({ style: THE_EXPERIENCE }));
    expect(introPoints(exp, THE_EXPERIENCE, sets()).some((p) => p.kind === "accent")).toBe(false);
  });
  it("property: a protected slot never gets a comedy category", () => {
    fc.assert(
      fc.property(arbInput, fc.integer({ min: 2, max: 7 }), (x, mod) => {
        const out = assemble(inputOf(x));
        const isGuarded = (s: { id: string }) => Number(s.id.split(":")[1] ?? 0) % mod === 0;
        const pts = introPoints(out, x.style, { dropMs: null, barMs: null, funny: () => true, guarded: isGuarded });
        for (const s of out.slots) if (isGuarded(s)) expect(comedyFree(pts, s.id)).toBe(true);
      }),
      { numRuns: 40 },
    );
  });
  it("ideas come from his library in the intro context (serious sounds allowed); the funny-clip rule is unchanged", () => {
    const out = assemble(base());
    const pts = introPoints(out, EPISODE_OPEN, sets());
    const ctx = { sounds: LIB, prefs: DEFAULT_PREFS, taste: emptyTaste() };
    for (const p of pts) for (const i of ideasForPoint(out, {}, p, ctx)) expect(p.categories).toContain(i.sound.category);
    const serious = LIB.find((s) => s.mood === "serious");
    if (serious) {
      expect(blocked(serious, 0, [], DEFAULT_PREFS)).toBe("serious mood");
      expect(blocked(serious, 0, [], DEFAULT_PREFS, "intro")).toBeNull();
    }
    const imp = pts.find((p) => p.kind === "impact");
    if (imp) expect(ideasForPoint(out, {}, imp, ctx).length).toBeGreaterThan(0);
  });
  it("decisions anchor to the slot/card, move with it, become Orphaned when it's gone; approving again replaces, Leave it clean is a decision", () => {
    const out = assemble(base());
    const pts = introPoints(out, EPISODE_OPEN, sets());
    const ctx = { sounds: LIB, prefs: DEFAULT_PREFS, taste: emptyTaste() };
    const p = pts.find((x) => x.kind === "whoosh" || x.kind === "impact")!;
    const [i1, i2] = ideasForPoint(out, {}, p, ctx);
    let s = decide({}, cueFromIdea(p, i1!, "approved", 1));
    expect(pointState(s, p)).toBe("approved");
    expect(placedIntro(out, s)[0]!.atMs).toBe(p.atMs);
    s = decide(s, cueFromIdea(p, i2 ?? i1!, "approved", 2));
    expect(placedIntro(out, s)).toHaveLength(1);
    // The rejected sound isn't offered again at this point.
    const r = decide({}, cueFromIdea(p, i1!, "rejected", 3, "vibe"));
    expect(ideasForPoint(out, r, p, ctx).some((x) => x.sound.hash === i1!.sound.hash)).toBe(false);
    expect(pointState(decide(s, cueFromIdea(p, null, "clean", 4)), p)).toBe("clean");
    // Moves with its slot; gone slot → orphaned, never placed.
    const q = s.cues![0]!;
    if ("slot" in q.anchor) {
      const id = q.anchor.slot;
      const moved = { ...out, slots: out.slots.map((x) => (x.id === id ? { ...x, startMs: x.startMs + 500, endMs: x.endMs + 500 } : x)) };
      expect(cueAtMs(moved, q)).toBe(p.atMs + 500);
      const gone = { ...out, slots: out.slots.filter((x) => x.id !== id) };
      expect(cueAtMs(gone, q)).toBeNull();
      expect(orphanedIntro(gone, s)).toHaveLength(1);
      expect(placedIntro(gone, s)).toHaveLength(0);
    }
  });
});
