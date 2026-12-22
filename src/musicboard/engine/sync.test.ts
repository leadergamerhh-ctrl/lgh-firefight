import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { analysisOf, SONG_SPECS, type SongSpec } from "../songs.fixture";
import { hitMap } from "./hits";
import { DROP_GUARD_BARS, solve, type SyncElim, type SyncInput } from "./sync";

const spec = (n: string) => SONG_SPECS.find((s) => s.name === n)!;
const base = (s: SongSpec, elims: SyncElim[], o: Partial<SyncInput> = {}): SyncInput => ({ startF: 600, endF: 600 + 40 * 60, minF: 0, maxF: 1e9, elims, map: hitMap(analysisOf(s)), style: "natural", fps: 60, splicesPer8: 1, ending: "phrase", loop: false, ...o });
const s128 = spec("epic_build_drop_128");
/** Elims at these beats before the hero (which is the last one), in sequence frames. */
const elimsAt = (heroF: number, beatsBefore: number[], bpm = 128, fps = 60): SyncElim[] => [...beatsBefore.map((b, i) => ({ id: `e${i}`, f: heroF - Math.round((b * 60 * fps) / bpm) })), { id: "hero", f: heroF }];

describe("Elim Sync: Natural", () => {
  it("lands every on-grid elim, with the drop on the last one, within a frame", () => {
    const el = elimsAt(600 + 30 * 60, [32, 20, 9]);
    const r = solve(base(s128, el))[0]!;
    expect(r.dropOn).toBe("hero");
    expect(Math.abs(r.dropF! - (600 + 30 * 60))).toBeLessThanOrEqual(1);
    expect(r.onHit).toBe(4);
    expect(r.pieces).toHaveLength(1);
  });
  it("starts on a bar line, at the range or up to a bar before it", () => {
    const r = solve(base(s128, elimsAt(2400, [16, 8])))[0]!;
    const bars = hitMap(analysisOf(s128)).bars.map((b) => Math.round(b * 0.06));
    expect(bars).toContain(r.pieces[0]!.songInF);
    expect(r.startF).toBeLessThanOrEqual(600);
    expect(r.startF).toBeGreaterThanOrEqual(600 - Math.ceil((4 * 60 * 60) / 128) - 1);
  });
  it("has no pre-roll when there's no room for one", () => {
    const r = solve(base(s128, elimsAt(2400, [16, 8]), { minF: 600 }))[0]!;
    expect(r.startF).toBeGreaterThanOrEqual(600);
  });
  it("puts the drop on the hero he chose", () => {
    const el = elimsAt(2400, [32, 16]).map((e) => ({ ...e, hero: e.id === "e1" }));
    expect(solve(base(s128, el))[0]!.dropOn).toBe("e1");
  });
  it("offers up to five different start points", () => {
    const rs = solve(base(s128, elimsAt(2400, [32, 16])));
    expect(rs.length).toBe(5);
    expect(new Set(rs.map((r) => r.pieces[0]!.seqF - r.pieces[0]!.songInF)).size).toBe(5);
  });
  it("works at 59.94 too", () => {
    const fps = 60000 / 1001;
    const el = elimsAt(2400, [32, 16, 8], 128, fps);
    const r = solve(base(s128, el, { fps }))[0]!;
    expect(r.dropOn).toBe("hero");
    expect(r.onHit).toBeGreaterThanOrEqual(3);
  });
  it("syncs to bars only when there are no elims", () => {
    const r = solve(base(s128, []))[0]!;
    expect(r.total).toBe(0);
    expect(r.pieces).toHaveLength(1);
  });
});

describe("Elim Sync: Tight", () => {
  const half = Math.round((0.5 * 3600) / 128);
  const off = elimsAt(2700, [44, 26, 12]).map((e) => (e.id === "hero" ? e : { ...e, f: e.f + half }));
  it("fixes elims that are half a beat off with bar-line jumps, and keeps the drop on the hero", () => {
    const n = solve(base(s128, off))[0]!;
    const t = solve(base(s128, off, { style: "tight" }))[0]!;
    expect(t.onHit).toBeGreaterThan(n.onHit);
    expect(t.onHit).toBe(4);
    expect(t.dropOn).toBe("hero");
    expect(t.pieces.length - 1).toBeLessThanOrEqual(5);
  });
  it("never jumps when no jumps are allowed", () => {
    expect(solve(base(s128, off, { style: "tight", splicesPer8: 0 })).every((r) => r.pieces.length === 1)).toBe(true);
  });
});

describe("Elim Sync: Soft, Drop only, protected", () => {
  it("Soft starts on a phrase line and targets nothing", () => {
    const r = solve(base(s128, elimsAt(2400, [16]), { style: "soft" }))[0]!;
    const ph = hitMap(analysisOf(s128)).phrases.map((b) => Math.round(b * 0.06));
    expect(ph).toContain(r.pieces[0]!.songInF);
    expect(r.dropOn).toBeNull();
    expect(r.onHit).toBe(0);
  });
  it("on a protected clip the drop never plays, whatever style was asked for", () => {
    for (const style of ["natural", "tight", "drop", "soft"] as const) for (const r of solve(base(s128, elimsAt(2400, [16]), { style, noDrop: true }))) {
      expect(r.style).toBe("soft");
      expect(r.dropF).toBeNull();
    }
  });
  it("Drop only puts the drop on the hero, and isn't offered for a song without one", () => {
    expect(solve(base(s128, elimsAt(2417, [13]), { style: "drop" }))[0]!.dropOn).toBe("hero");
    expect(solve(base(spec("chill_lofi_82"), elimsAt(2417, [13]), { style: "drop" }))).toEqual([]);
  });
  it("says when the song runs out, and loops by whole phrases when he allows it", () => {
    const long = { endF: 600 + 200 * 60 };
    const r = solve(base(spec("chill_lofi_82"), [], { ...long, style: "soft" }))[0]!;
    expect(r.shortF).toBeGreaterThan(60 * 60);
    const l = solve(base(spec("chill_lofi_82"), [], { ...long, style: "soft", loop: true }))[0]!;
    expect(l.shortF).toBe(0);
    expect(l.pieces.length).toBeGreaterThan(1);
  });
});

describe("Elim Sync: properties", () => {
  const arb = fc.record({
    s: fc.integer({ min: 0, max: SONG_SPECS.length - 1 }),
    startF: fc.integer({ min: 0, max: 5000 }),
    len: fc.integer({ min: 240, max: 9000 }),
    at: fc.array(fc.double({ min: 0.01, max: 0.99, noNaN: true }), { maxLength: 8 }),
    hero: fc.integer({ min: 0, max: 7 }),
    style: fc.constantFrom("natural", "tight", "drop", "soft") as fc.Arbitrary<SyncInput["style"]>,
    per8: fc.integer({ min: 0, max: 3 }),
    pal: fc.boolean(),
    loop: fc.boolean(),
    noDrop: fc.boolean(),
    pre: fc.integer({ min: 0, max: 400 }),
  });
  it("pieces are in order, never overlap, stay in the song and the range (plus its fades), enter on bar lines, and are deterministic", () => {
    fc.assert(
      fc.property(arb, (x) => {
        const s = SONG_SPECS[x.s]!;
        const fps = x.pal ? 60000 / 1001 : 60;
        const el = [...new Set(x.at.map((a) => x.startF + Math.floor(a * x.len)))].map((f, k) => ({ id: `e${k}`, f, hero: k === x.hero }));
        const inp = base(s, el, { startF: x.startF, endF: x.startF + x.len, minF: Math.max(0, x.startF - x.pre), maxF: x.startF + x.len + x.pre, style: x.style, splicesPer8: x.per8, loop: x.loop, noDrop: x.noDrop, fps });
        const frozen = JSON.stringify(inp.elims);
        const rs = solve(inp);
        expect(JSON.stringify(solve(inp))).toBe(JSON.stringify(rs));
        expect(JSON.stringify(inp.elims)).toBe(frozen);
        const m = inp.map;
        const toF = (ms: number) => Math.round((ms / 1000) * fps);
        const bars = new Set(m.bars.map(toF));
        const beat = (m.beatMs / 1000) * fps;
        const dropF = m.drop === null ? null : toF(m.drop);
        for (const r of rs) {
          expect(r.pieces.length).toBeGreaterThan(0);
          r.pieces.forEach((p, k) => {
            expect(Number.isInteger(p.songInF) && Number.isInteger(p.lenF) && Number.isInteger(p.seqF)).toBe(true);
            expect(p.songInF).toBeGreaterThanOrEqual(0);
            expect(p.songInF + p.lenF).toBeLessThanOrEqual(Math.floor((m.durMs / 1000) * fps));
            expect(p.lenF).toBeGreaterThanOrEqual(Math.floor(beat));
            const prev = r.pieces[k - 1];
            if (!prev) return;
            // Pieces follow on exactly, and each one comes in on a bar line.
            expect(prev.seqF + prev.lenF).toBe(p.seqF);
            expect(bars.has(p.songInF)).toBe(true);
            if (!x.loop && dropF !== null) expect(Math.abs(p.songInF - dropF)).toBeGreaterThanOrEqual(Math.floor(DROP_GUARD_BARS * 4 * beat) - 1);
          });
          expect(r.startF).toBeGreaterThanOrEqual(Math.min(inp.minF, inp.startF));
          expect(r.startF).toBeGreaterThanOrEqual(inp.startF - Math.ceil(4 * beat) - 1);
          expect(r.endF).toBeLessThanOrEqual(Math.max(inp.endF, inp.maxF));
          expect(r.endF).toBeLessThanOrEqual(inp.endF + Math.ceil(4 * beat) + 1);
          if (r.style === "tight" && !x.loop) expect(r.pieces.length - 1).toBeLessThanOrEqual(Math.ceil(x.len / fps / 8) * x.per8);
          if (x.noDrop) expect(r.dropF).toBeNull();
          expect(r.score).toBeGreaterThanOrEqual(0);
          expect(r.score).toBeLessThanOrEqual(1);
          if (r.dropOn) expect(Math.abs(el.find((e) => e.id === r.dropOn)!.f - r.dropF!)).toBeLessThanOrEqual(1);
        }
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 400) },
    );
  });
  it("Tight never does worse than Natural", () => {
    fc.assert(
      fc.property(arb, (x) => {
        const el = [...new Set(x.at.map((a) => x.startF + Math.floor(a * x.len)))].map((f, k) => ({ id: `e${k}`, f }));
        const mk = (style: SyncInput["style"]) => solve(base(SONG_SPECS[x.s]!, el, { startF: x.startF, endF: x.startF + x.len, style, splicesPer8: 2 }))[0];
        const n = mk("natural");
        const t = mk("tight");
        if (n && t && el.length && t.style === "tight") expect(t.score).toBeGreaterThanOrEqual(n.score - 1e-9);
      }),
      { numRuns: Number(process.env.FC_RUNS ?? 150) },
    );
  });
  it("solves a song in well under 50 ms", () => {
    const map = hitMap(analysisOf(spec("dubstep_banger_174")));
    const el = Array.from({ length: 10 }, (_, k) => ({ id: `e${k}`, f: 700 + k * 397 }));
    const t0 = performance.now();
    for (let k = 0; k < 20; k++) solve({ ...base(s128, el), map, style: "tight", endF: 600 + 80 * 60 });
    expect((performance.now() - t0) / 20).toBeLessThan(50);
  });
});
