import { describe, expect, it } from "vitest";
import { projectWith, seg } from "../edit/testkit";
import type { Clip } from "../edit/model";
import { candidates, family, heard, MOVE_FIT, quality, roleScores, TAG_BOOST, tagIds, whyLine } from "./roles";
import { ROLES, type Hud, type Role, type ShotIndex, type ShotWindow } from "./types";

const win = (o: Partial<ShotWindow> = {}): ShotWindow => ({
  startMs: 0,
  endMs: 4000,
  hud: "none",
  hudConf: 0.9,
  move: "static",
  motion: 0.1,
  steadiness: 0.8,
  brightness: 0.5,
  contrast: 0.5,
  colourful: 0.3,
  hue: 220,
  sharp: 0.5,
  silhouette: 0,
  figure: 0,
  sky: 0,
  flash: 0,
  fade: 0,
  ...o,
});
const NONE = { fight: 0, hits: 0, reaction: 0, talk: 0 };
const ids = tagIds(projectWith([]));
const top = (r: Record<Role, number>, among: readonly Role[] = ROLES) => [...among].sort((a, b) => r[b] - r[a])[0];
const PICTURE: Role[] = ["establishing", "walkin", "portrait", "detail", "overhead", "backplate"];

/** Typical windows for each role, as the shot finder would measure them. */
const CANON: Record<string, [ShotWindow, Hud]> = {
  establishing: [win({ sky: 0.7, colourful: 0.6, move: "pan", hue: 215, sharp: 0.4 }), "none"],
  walkin: [win({ figure: 0.8, move: "push", steadiness: 0.9, sky: 0.2 }), "none"],
  portrait: [win({ figure: 0.75, silhouette: 0.85, motion: 0.02, contrast: 0.8, sky: 0.3 }), "none"],
  detail: [win({ sharp: 0.95, move: "static", sky: 0, figure: 0.1 }), "none"],
  backplate: [win({ brightness: 0.1, sharp: 0.1, contrast: 0.15, colourful: 0.05, hue: -1, steadiness: 1, sky: 0.6 }), "none"],
  hudFight: [win({ motion: 0.6, move: "fast", steadiness: 0.3 }), "full"],
};

describe("Cinematic Open roles", () => {
  it("hue families group colour moods", () => {
    expect([family(-1), family(220), family(300), family(45), family(120), family(5), family(350)]).toEqual(["neutral", "blue", "magenta", "gold", "green", "red", "red"]);
  });

  it("each typical window scores highest for its own role", () => {
    for (const k of ["establishing", "walkin", "portrait", "detail", "backplate"] as const) {
      const [w, hud] = CANON[k]!;
      expect(top(roleScores(w, hud, NONE, [], ids), PICTURE), k).toBe(k);
    }
  });

  it("HUD footage never scores for the cinematic roles, but still works as Action", () => {
    const [w] = CANON.hudFight!;
    const r = roleScores(w, "full", { fight: 1, hits: 6, reaction: 0, talk: 0 }, [], ids);
    for (const k of ["establishing", "walkin", "portrait", "detail", "overhead"] as const) expect(r[k]).toBe(0);
    expect(r.action).toBeGreaterThan(0.8);
    expect(top(r)).toBe("action");
    // Partial HUD is allowed, but scores well below the same shot without it.
    const [pw] = CANON.walkin!;
    expect(roleScores(pw, "partial", NONE, [], ids).walkin).toBeLessThan(roleScores(pw, "none", NONE, [], ids).walkin * 0.5);
  });

  it("Hayden's tags boost the matching roles; ★ and Cinematic lift the Hero score", () => {
    const [w] = CANON.portrait!;
    const plain = roleScores(w, "none", NONE, [], ids);
    const cine = roleScores(w, "none", NONE, [ids.cinematic!], ids);
    const star = roleScores(w, "none", NONE, [ids.select!], ids);
    expect(cine.portrait).toBeGreaterThan(plain.portrait);
    expect(star.hero).toBeGreaterThan(plain.hero);
    const funny = roleScores(win(), "full", { fight: 0, hits: 0, reaction: 1, talk: 0.5 }, [ids.funny!], ids);
    expect(funny.reaction).toBeGreaterThan(0.8);
  });

  it("scores are deterministic, between 0 and 1, and flashes/fades lower the quality", () => {
    for (const [w, hud] of Object.values(CANON)) {
      const a = roleScores(w, hud, NONE, [], ids);
      expect(roleScores(w, hud, NONE, [], ids)).toEqual(a);
      for (const k of ROLES) {
        expect(a[k]).toBeGreaterThanOrEqual(0);
        expect(a[k]).toBeLessThanOrEqual(1);
      }
    }
    expect(quality(win({ flash: 0.5 }))).toBeLessThan(quality(win()));
  });

  it("weight table snapshot (a change to the weights must be deliberate)", () => {
    const table = Object.fromEntries(Object.entries(CANON).map(([k, [w, hud]]) => [k, roleScores(w, hud, k === "hudFight" ? { fight: 1, hits: 6, reaction: 0, talk: 0 } : NONE, [], ids)]));
    expect({ MOVE_FIT, TAG_BOOST, table }).toMatchSnapshot();
  });

  it("the why line is plain evidence", () => {
    expect(whyLine(CANON.walkin![0], "none", NONE)).toBe("No HUD · slow push · figure in the centre · blue colours");
    expect(whyLine(CANON.hudFight![0], "full", { fight: 1, hits: 6, reaction: 0, talk: 0 })).toBe("HUD on screen · fast camera · a fight · shot-like sounds");
  });

  it("audio evidence comes from the analysis segments that overlap the window", () => {
    const segs = [seg(0, 2000, "FIGHT", { hits: 4 }), seg(2000, 4000, "TALK", { reaction: true })];
    expect(heard(segs, 0, 4000)).toEqual({ fight: 0.5, hits: 4, reaction: 0.5, talk: 0.5 });
    expect(heard(undefined, 0, 4000)).toEqual(NONE);
  });

  it("candidates: Cut pile stretches are left out, HUD corrections apply, tags come from the timeline clip", () => {
    const p0 = projectWith([seg(0, 10_000, "FIGHT"), seg(10_000, 20_000, "QUIET")]);
    const [a, b] = p0.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip] : [])) as [Clip, Clip];
    const p = { ...p0, seq: { ...p0.seq, items: p0.seq.items.map((i) => (i.kind === "clip" && i.clip.id === a.id ? { ...i, clip: { ...a, tags: [ids.cinematic!] } } : i)).filter((i) => !(i.kind === "clip" && i.clip.id === b.id)) }, cutPile: [{ clip: b, at: 0, auto: false, when: 0 }] };
    const shots: Record<string, ShotIndex> = { m1: { version: 1, durationMs: 20_000, hudFree: 0.5, cinematic: false, windows: [win({ startMs: 1000, endMs: 5000, hud: "full" }), win({ startMs: 12_000, endMs: 16_000 })] } };
    const c = candidates(p, shots);
    expect(c.map((x) => x.startMs)).toEqual([1000]);
    expect(c[0]!.tags).toEqual([ids.cinematic]);
    expect(c[0]!.hud).toBe("full");
    expect(c[0]!.roles.portrait).toBe(0);
    const fixed = candidates(p, shots, { m1: "none" });
    expect(fixed[0]!.hud).toBe("none");
    expect(fixed[0]!.roles.portrait).toBeGreaterThan(0);
    expect(candidates(p, {})).toEqual([]);
  });
});
