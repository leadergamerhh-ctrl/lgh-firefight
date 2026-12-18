/**
 * 2.8: the SFX track sits in the Premiere XML exactly where the SFX lane sits on the timeline. Every lane position
 * (above the first track … after the last), the track numbers and links, a stereo split, and the cases that must
 * stay byte-identical: no kept sounds, the SFX track unticked, and a legacy project that never moved the lane.
 */
import { describe, expect, it } from "vitest";
import { allClips, applyAuto } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import type { Project } from "../edit/model";
import { defaultSfx } from "../sfxboard/engine/board";
import type { SfxCue } from "../sfxboard/types";
import { premiereView } from "../tracks/premiereView";
import { syncTable } from "../tracks/trackTable";
import { checkXmeml } from "./check";
import { readXmeml } from "./roundtrip";
import type { Role } from "../core/types";
import { toXmeml } from "./xmeml";

const LAYOUT: Role[] = ["mix", "mic", "game", "party"];
function sample4(): Project {
  const m = { ...media("rec1", 3_120_000), path: "E:\\VIDEO DIRECTOR\\Recordings\\Squads.mp4", name: "Squads.mp4" };
  let p = projectWith([seg(0, 20_000, "DOWNTIME"), seg(20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }), seg(60_000, 100_000, "TALK")], m);
  p = applyAuto({ ...p, id: "00000000-0000-4000-8000-000000000009", name: "Squads" });
  const mm = { ...p.media[0]!, tracks: LAYOUT.map((_, index) => ({ index, codec: "aac", channels: index === 1 ? 1 : 2 })), roles: LAYOUT, gains: LAYOUT.map(() => 1) };
  return syncTable({ ...p, media: [mm] });
}

function withSound(p: Project, track = true): Project {
  const c = allClips(p).find((x) => x.label === "TALK")!;
  const q: SfxCue = {
    id: "q1",
    clipId: c.id,
    mediaKey: c.mediaKey,
    srcF: c.inF + 120,
    momentType: "pause",
    soundId: "s1",
    soundHash: "h1",
    soundPath: "E:\\Sounds\\Bonk.wav",
    soundName: "Bonk",
    category: "comedy",
    gainDb: -8,
    soundStartMs: 0,
    leadMs: 30,
    durMs: 1000,
    status: "approved",
    source: "suggested",
    evidence: "",
    licence: "LGH own recording",
    createdAt: 1,
    decidedAt: 2,
  };
  return { ...p, sfx: { ...defaultSfx(p.tags), cues: [q], exportTrack: track } };
}

/** The audio track names in the order the XML lists them (the 0:00 "Audio tracks" marker holds them as A1 … An). */
const order = (xml: string) => {
  const m = /<comment>(A1 [^<]+)<\/comment><name>Audio tracks<\/name>/.exec(xml)!;
  return m[1]!.split(" · ").map((s) => s.replace(/^A\d+ /, ""));
};

describe("the SFX track follows the SFX lane in the XML", () => {
  it("sits at every position among 4 tracks, never inside a track, and the file stays valid", () => {
    const base = withSound(sample4());
    for (let at = 0; at <= 4; at++) {
      const p = { ...base, sfxLaneAt: at };
      const xml = toXmeml(p);
      expect(checkXmeml(xml)).toEqual([]);
      const o = order(xml);
      expect(o).toHaveLength(5);
      expect(o.indexOf("SFX 1")).toBe(at);
      // The ordinary tracks keep their order around it.
      expect(o.filter((n) => n !== "SFX 1")).toEqual(["Mix", "Mic", "Game", "Party"]);
      // The sound's clip really is on the Premiere track with that number.
      const r = readXmeml(xml);
      const onSfx = r.clips.filter((c) => c.file.includes("Bonk"));
      expect(onSfx.length).toBeGreaterThan(0);
      expect([...new Set(onSfx.map((c) => c.track))]).toEqual([`A${at + 1}`]);
      // …and what the timeline's headers say matches.
      expect(premiereView(p).sfx).toEqual([at + 1, at + 1]);
      expect(premiereView(p).byTrack.size).toBe(4);
    }
  });

  it("a position past the end or below zero is clamped (after the last track / under the picture)", () => {
    const base = withSound(sample4());
    expect(order(toXmeml({ ...base, sfxLaneAt: 99 })).indexOf("SFX 1")).toBe(4);
    expect(order(toXmeml({ ...base, sfxLaneAt: -3 })).indexOf("SFX 1")).toBe(0);
    expect(order(toXmeml({ ...base, sfxLaneAt: Number.NaN })).indexOf("SFX 1")).toBe(0);
  });

  it("the default (no position saved) is directly under the picture", () => {
    expect(order(toXmeml(withSound(sample4())))[0]).toBe("SFX 1");
  });

  it("a stereo split numbers the tracks as it always did; the SFX track still sits at its place", () => {
    const p = { ...withSound(sample4()), sfxLaneAt: 2 };
    const xml = toXmeml(p, undefined, { stereo: "mono" });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    const names = [...new Set(r.clips.map((c) => c.track))];
    expect(names.length).toBeGreaterThan(5);
    const o = order(xml);
    expect(o.findIndex((n) => n.startsWith("SFX"))).toBeGreaterThanOrEqual(2);
  });

  it("with the SFX track unticked, or no kept sounds, the XML is byte-identical wherever the lane sits", () => {
    const p = sample4();
    const none = toXmeml(p);
    for (const at of [0, 2, 4, 99]) expect(toXmeml({ ...p, sfxLaneAt: at })).toBe(none);
    const kept = withSound(p, false);
    const markersOnly = toXmeml(kept);
    for (const at of [0, 2, 4]) expect(toXmeml({ ...kept, sfxLaneAt: at })).toBe(markersOnly);
    expect(toXmeml(kept, undefined, { sfx: { track: false } })).toBe(markersOnly);
  });

  it("a switched-off track above the lane does not count: the lane follows the last exported track above it", () => {
    const base = withSound(sample4());
    const off = { ...base, tracks: base.tracks!.map((t, i) => (i === 1 ? { ...t, include: false } : t)), sfxLaneAt: 2 };
    const o = order(toXmeml(off));
    expect(o).toEqual(["Mix", "SFX 1", "Game", "Party"]);
  });
});
