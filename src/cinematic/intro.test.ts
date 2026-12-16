import { describe, expect, it } from "vitest";
import { projectWith, seg } from "../edit/testkit";
import type { Project } from "../edit/model";
import { activeOf, build, canAddVersion, freshVersion, nextName, nextSeed, shuffleSlot, slotAlternatives, swapSlot, toggleLock, versionsOf, withVersion, type Inputs } from "./intro";
import { shotList, shotListText } from "./shotList";
import { EPISODE_OPEN } from "./styles";
import { MAX_VERSIONS, type ShotIndex, type ShotWindow } from "./types";
import { candidates } from "./roles";

const win = (startMs: number, o: Partial<ShotWindow> = {}): ShotWindow => ({
  startMs,
  endMs: startMs + 6000,
  hud: "none",
  hudConf: 0.9,
  move: (["static", "push", "pan", "orbit"] as const)[(startMs / 6000) % 4]!,
  motion: 0.1,
  steadiness: 0.8,
  brightness: 0.5,
  contrast: 0.5,
  colourful: 0.4,
  hue: (startMs / 60) % 360,
  sharp: 0.6,
  silhouette: (startMs / 6000) % 5 === 0 ? 0.8 : 0,
  figure: (startMs / 6000) % 3 === 0 ? 0.8 : 0.1,
  sky: (startMs / 6000) % 2 === 0 ? 0.6 : 0,
  flash: 0,
  fade: 0,
  ...o,
});

/** One ten-minute recording: 100 six-second windows, a fifth with a HUD. */
function setup(): Inputs {
  const p = projectWith([seg(0, 600_000, "FIGHT")]);
  const windows = Array.from({ length: 100 }, (_, i) => win(i * 6000, i % 5 === 4 ? { hud: "full", motion: 0.6, move: "fast" } : {}));
  const shots: Record<string, ShotIndex> = { m1: { version: 1, durationMs: 600_000, hudFree: 0.8, cinematic: true, windows } };
  return { p, shots, analyses: {} };
}

const withV = (p: Project, v: ReturnType<typeof freshVersion>): Project => ({ ...p, cinematic: withVersion(p.cinematic, v) });

describe("intro versions", () => {
  it("a project without Cinematic Open has no versions and the first is 'Version 1'", () => {
    const { p } = setup();
    expect(versionsOf(p)).toEqual([]);
    expect(activeOf(p)).toBeNull();
    expect(nextName([])).toBe("Version 1");
  });

  it("adds, switches and copies versions; names never repeat; at most ten", () => {
    let { p } = setup();
    const a = freshVersion("Version 1");
    p = withV(p, a);
    const b = freshVersion(nextName(versionsOf(p)), a);
    p = withV(p, b);
    expect(versionsOf(p).map((v) => v.name)).toEqual(["Version 1", "Version 2"]);
    expect(activeOf(p)!.id).toBe(b.id);
    expect(b.styleId).toBe(a.styleId);
    expect(b.id).not.toBe(a.id);
    p = { ...p, cinematic: { ...p.cinematic, activeId: a.id } };
    expect(activeOf(p)!.id).toBe(a.id);
    while (canAddVersion(p)) p = withV(p, freshVersion(nextName(versionsOf(p))));
    expect(versionsOf(p).length).toBe(MAX_VERSIONS);
    expect(new Set(versionsOf(p).map((v) => v.name)).size).toBe(MAX_VERSIONS);
  });
});

describe("Build, lock, shuffle and swap", () => {
  it("Build is deterministic for a seed and says when there's no music", () => {
    const i = setup();
    const v = freshVersion("Version 1");
    const x = build(v, i);
    const y = build(v, i);
    expect(x.built).toEqual(y.built);
    expect(x.built!.slots.filter((s) => s.src).length).toBeGreaterThan(5);
    expect(x.built!.notes[0]).toMatch(/No music chosen/);
    expect(build(v, i, nextSeed(v.seed)).built).not.toEqual(x.built);
  });

  it("locked slots survive a rebuild with a new seed", () => {
    const i = setup();
    const v = build(freshVersion("Version 1"), i);
    const slot = v.built!.slots.find((s) => s.src && s.role)!;
    const locked = toggleLock(v, slot.id);
    expect(locked.built!.slots.find((s) => s.id === slot.id)!.locked).toBe(true);
    const again = build(locked, i, nextSeed(v.seed));
    const kept = again.built!.slots.find((s) => s.locked)!;
    expect(kept.src).toEqual(slot.src);
    expect(toggleLock(locked, slot.id).built!.slots.find((s) => s.id === slot.id)!.locked).toBe(false);
  });

  it("alternatives never reuse another slot's shot; swap and shuffle change only that slot", () => {
    const i = setup();
    const v = build(freshVersion("Version 1"), i);
    const slot = v.built!.slots.find((s) => s.src && s.role && s.role !== "action")!;
    const alts = slotAlternatives(v, i, slot.id);
    expect(alts.length).toBeGreaterThan(0);
    expect(alts.length).toBeLessThanOrEqual(6);
    const others = v.built!.slots.filter((s) => s.src && s.id !== slot.id).map((s) => s.src!);
    for (const a of alts) for (const o of others) expect(a.src.mediaKey === o.mediaKey && a.src.inMs < o.outMs && o.inMs < a.src.outMs, `alt ${a.src.inMs} overlaps a used shot`).toBe(false);
    // HUD-free alternatives come first.
    const firstHud = alts.findIndex((a) => a.hud !== "none");
    if (firstHud >= 0) expect(alts.slice(firstHud).every((a) => a.hud !== "none")).toBe(true);
    const swapped = swapSlot(v, slot.id, alts[0]!);
    const changed = swapped.built!.slots.filter((s, k) => JSON.stringify(s) !== JSON.stringify(v.built!.slots[k]));
    expect(changed.map((s) => s.id)).toEqual([slot.id]);
    expect(changed[0]!.src!.inMs).toBe(alts[0]!.src.inMs);
    const sh = shuffleSlot(v, i, slot.id, 1);
    expect(sh.built!.slots.filter((s, k) => JSON.stringify(s) !== JSON.stringify(v.built!.slots[k])).map((s) => s.id)).toEqual([slot.id]);
    // A locked slot doesn't shuffle.
    const lk = toggleLock(v, slot.id);
    expect(shuffleSlot(lk, i, slot.id, 1)).toBe(lk);
  });
});

describe("Shot list", () => {
  it("needs more shots for a longer intro and counts what the project already has", () => {
    const i = setup();
    const c = candidates(i.p, i.shots);
    const short = shotList(EPISODE_OPEN, 60_000, c);
    const long = shotList(EPISODE_OPEN, 120_000, c);
    const total = (xs: typeof short) => xs.reduce((n, x) => n + x.need, 0);
    expect(total(long)).toBeGreaterThan(total(short));
    expect(short.some((x) => x.role === "establishing")).toBe(true);
    expect(short.some((x) => x.title === "Silhouette")).toBe(true);
    expect(short.find((x) => x.role === "establishing")!.found).toBeGreaterThan(0);
    // With no footage nothing is "found", never invented.
    expect(shotList(EPISODE_OPEN, 90_000, []).every((x) => x.found === 0)).toBe(true);
    const md = shotListText(EPISODE_OPEN.name, 60, short);
    expect(md).toMatch(/^# Shot list: /);
    expect(md).toMatch(/Replay Mode tips/);
  });
});
