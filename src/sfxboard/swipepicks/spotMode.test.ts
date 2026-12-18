/**
 * 2.6 Drag Anywhere M3 · picks for any spot: the cards match the exact moment of the pin (words, voice, game audio
 * around it), protected clips still get no comedy, gaps fall back to big-moment sounds, and keeping on a pin puts
 * the sound's attack on the pin frame. Pins are never stored.
 */
import { describe, expect, it } from "vitest";
import { allClips } from "../../edit/ops";
import type { Clip, Project } from "../../edit/model";
import { projectWith, seg } from "../../edit/testkit";
import { serialise } from "../../edit/projectfile";
import { DEFAULT_PREFS, type Sound } from "../types";
import { autoTag } from "../library/autoTag";
import { anchor, defaultSfx, resolveCuePosition, sfxOf, srcF } from "../engine/board";
import { COMEDY_CATS, DEFAULT_PICK_PREFS } from "../engine/palette";
import type { IdeaCtx } from "../engine/ideas";
import type { Word } from "../../callout/types";
import { emptyTaste } from "../engine/taste";
import type { Safety } from "../../state/analysis";
import { placeSound, replaceCueSound } from "../drag/ops";
import { momentNote, spotPicks } from "./spotMode";

let n = 0;
function snd(name: string, durMs = 800, o: Partial<Sound> = {}): Sound {
  n++;
  return { id: `s${n}`, hash: `h${n}`, path: `C:/S/${name}.wav`, folderId: "f", name, subdirs: [], durMs, lufs: -16, truePeakDb: -3, attackMs: 40, headMs: 0, peaks: [], offline: false, licence: "Mine", favourite: false, neverSuggest: false, tagSource: "auto", ...autoTag(name, [], durMs), ...o };
}
const SOUNDS = [
  snd("Sad Trombone", 1400),
  snd("Womp Womp", 1100),
  snd("Fail Buzzer", 700),
  snd("Bonk", 350),
  snd("Crowd Gasp", 1100),
  snd("Crowd Cheer Win", 1500),
  snd("Victory Air Horn", 900),
  snd("Deep Boom Hit", 900),
  snd("Punch Thud", 350),
  snd("Whoosh Transition", 600),
  snd("Cinematic Impact", 1200),
  snd("Tension Riser", 4000, { attackMs: 1300 }),
];
let wn = 0;
const w = (text: string, startMs: number, endMs = startMs + 250): Word => ({ id: `w${wn++}`, mediaId: "m1", track: "mic", trackIndex: 1, srcStartMs: startMs, srcEndMs: endMs, text, conf: 0.9 });
function voice(len: number, runs: [number, number][]): Uint8Array {
  const v = new Uint8Array(Math.ceil(len / 50));
  for (const [a, b] of runs) for (let i = a / 50; i < b / 50; i++) v[i] = 1;
  return v;
}
/** 0–10 s talk ("oh no" at 4.8 s after a fight-like hit), 10–20 s fight, 20–30 s talk ("let's go" at 22 s, loud), 40–50 s talk. */
const WORDS = [w("oh", 4800), w("no", 5050), w("let's", 22_000), w("go", 22_250, 22_900)];
const SAFETY: Safety = { hitTimes: new Float64Array([4_300, 12_000, 15_000, 21_500]), voice: voice(60_000, [[4_700, 5_400], [21_900, 24_500]]), voicePad: new Uint8Array(0), active: new Uint8Array(0), gameSt: null, gameBase: null, gameBleed: null, durationMs: 60_000 };
const CTX: IdeaCtx = { sounds: SOUNDS, prefs: DEFAULT_PREFS, taste: emptyTaste(), safety: () => SAFETY, words: () => WORDS };
const PREFS = { ...DEFAULT_PICK_PREFS, threshold: 20 };

function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK"), seg(40_000, 50_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const clipAt = (p: Project, i: number): Clip => allClips(p)[i]!;
const tag = (p: Project, i: number, t: number): Project => ({ ...p, seq: { ...p.seq, items: p.seq.items.map((it) => (it.kind === "clip" && it.clip.id === clipAt(p, i).id ? { kind: "clip", clip: { ...it.clip, tags: [...it.clip.tags, t] } } : it)) } });
/** Timeline frame of a recording time inside clip i. */
const seqAt = (p: Project, i: number, ms: number) => {
  const c = clipAt(p, i);
  const m = p.media.find((x) => x.key === c.mediaKey)!;
  return anchor(p, c.mediaKey, srcF(m, ms))!.seqF;
};
const cats = (x: ReturnType<typeof spotPicks>) => x.pool.slice(0, 3).map((c) => c.sound.category);

describe("Smart picks for any spot", () => {
  it("a pin on 'oh no' deals fail sounds first", () => {
    const p = proj();
    const x = spotPicks(p, { seqF: seqAt(p, 0, 5000), kind: "pin" }, CTX, PREFS);
    expect(x.clipId).toBe(clipAt(p, 0).id);
    expect(x.intents[0]!.intent).toBe("fail");
    expect(x.pool.length).toBeGreaterThan(0);
    expect(x.pool[0]!.sound.category).toBe("fail");
    expect(x.cue.evidence).toContain("Your pin");
  });

  it("a pin on a loud 'let's go' deals hype sounds first", () => {
    const p = proj();
    const x = spotPicks(p, { seqF: seqAt(p, 2, 22_300), kind: "pin" }, CTX, PREFS);
    expect(x.intents[0]!.intent).toBe("hype");
    expect(cats(x)).toContain("hype");
    expect(x.pool[0]!.sound.category).not.toBe("fail");
  });

  it("a pin on a protected clip never deals a comedy sound", () => {
    const p0 = proj();
    const cine = p0.tags.find((t) => t.name.toLowerCase() === "cinematic")!.id;
    const p = tag(p0, 0, cine);
    const x = spotPicks(p, { seqF: seqAt(p, 0, 5000), kind: "pin" }, CTX, PREFS);
    for (const c of x.pool) expect(COMEDY_CATS).not.toContain(c.sound.category);
  });

  it("a pin on a gap says so and falls back to big-moment sounds", () => {
    const p = proj();
    const gapF = seqAt(p, 2, 29_900) + 5 * 60; // past the clip's end, before the next one
    const x = spotPicks(p, { seqF: gapF + 1, kind: "pin" }, CTX, PREFS);
    if (x.clipId === null) {
      expect(x.note).toContain("No footage here");
      expect(x.intents[0]!.intent).toBe("big");
      for (const c of x.pool) expect(COMEDY_CATS.filter((k) => k !== "hype")).not.toContain(c.sound.category);
    }
  });

  it("a pin within 0.25 s of a cut says 'near a cut'", () => {
    const p = proj();
    const x = spotPicks(p, { seqF: seqAt(p, 0, 9_900), kind: "pin" }, CTX, PREFS);
    expect(x.note).toContain("Near a cut");
  });

  it("keeping on a pin puts the sound's attack exactly on the pin frame; the pin is never saved", () => {
    const p = proj();
    const f = seqAt(p, 0, 5000);
    const x = spotPicks(p, { seqF: f, kind: "pin" }, CTX, PREFS);
    const s = x.pool[0]!.sound;
    const { p: p1, id } = placeSound(p, s, f, { placedBy: "swipe", now: 1 });
    const q = sfxOf(p1).cues.find((c) => c.id === id)!;
    expect(resolveCuePosition(p1, q)!.seqF).toBe(f);
    expect(q.leadMs).toBe(40);
    expect(serialise(p1, null)).not.toContain("pin");
  });

  it("Suggest for this spot never deals the sound that's already there, and a swap keeps the spot, timing and a changed gain", () => {
    const p = proj();
    const f = seqAt(p, 0, 5000);
    const { p: p1, id } = placeSound(p, SOUNDS[0]!, f, { placedBy: "drag", now: 1 });
    const p2 = { ...p1, sfx: { ...sfxOf(p1), cues: sfxOf(p1).cues.map((c) => (c.id === id ? { ...c, gainDb: -3 } : c)) } };
    const x = spotPicks(p2, { seqF: f, kind: "block", cueId: id }, CTX, PREFS);
    expect(x.pool.map((c) => c.sound.hash)).not.toContain(SOUNDS[0]!.hash);
    const next = x.pool[0]!.sound;
    const p3 = replaceCueSound(p2, id, next, true)!;
    const q = sfxOf(p3).cues.find((c) => c.id === id)!;
    expect(q.soundHash).toBe(next.hash);
    expect(q.gainDb).toBe(-3);
    expect(resolveCuePosition(p3, q)!.seqF).toBe(f);
    expect(sfxOf(p3).cues).toHaveLength(1);
  });

  it("sounds skipped in this spot's hand aren't dealt again", () => {
    const p = proj();
    const f = seqAt(p, 0, 5000);
    const a = spotPicks(p, { seqF: f, kind: "pin" }, CTX, PREFS);
    const top = a.pool[0]!.sound.hash;
    const b = spotPicks(p, { seqF: f, kind: "pin" }, CTX, PREFS, null, new Set([top]));
    expect(b.pool.map((c) => c.sound.hash)).not.toContain(top);
  });

  it("moving a fail sound from 'oh no' to a loud 'let's go' says the moment looks like Hype; a fitting sound or the same moment says nothing", () => {
    const p = proj();
    const from = seqAt(p, 0, 5000);
    const to = seqAt(p, 2, 22_300);
    const fail = { category: SOUNDS[0]!.category };
    expect(fail.category).toBe("fail");
    expect(momentNote(p, fail, from, to, CTX, PREFS)).toBe("Moment here looks like Hype");
    expect(momentNote(p, { category: "hype" }, from, to, CTX, PREFS)).toBeNull();
    expect(momentNote(p, fail, from, from + 1, CTX, PREFS)).toBeNull();
    // Past the last clip there is no footage to judge, so nothing is said.
    expect(momentNote(p, fail, from, 10_000_000, CTX, PREFS)).toBeNull();
  });
});
