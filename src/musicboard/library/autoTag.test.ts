import { describe, expect, it } from "vitest";
import type { SongFacts, SongMood } from "../types";
import { artistOf, guessMoods, moodsFromName, resolveLibrary, resolveSong, vocalsFromName } from "./autoTag";
import { analysisOf, factsOf, SONG_SPECS } from "../songs.fixture";

const NAMES: [string, string[], SongMood[]][] = [
  ["hype_trap_150", [], ["hype"]],
  ["Drill Banger (prod. X)", [], ["hype"]],
  ["phonk_drift_140", [], ["aggressive"]],
  ["Heavy Metal Rage", [], ["aggressive"]],
  ["epic_build_drop_128", [], ["epic"]],
  ["Final Boss Theme", [], ["epic"]],
  ["Heroic Orchestral Rise", [], ["epic"]],
  ["sneaky_heist_95", [], ["tense"]],
  ["Stealth Mission", [], ["tense"]],
  ["Ticking Countdown", [], ["tense"]],
  ["dark_tension_80", [], ["tense", "dark"]],
  ["Horror Drone", [], ["dark", "cinematic"]],
  ["Creepy Basement", [], ["dark"]],
  ["quirky_pizzicato_110", [], ["funny"]],
  ["Goofy Kazoo March", [], ["funny"]],
  ["Silly Clown Circus", [], ["funny"]],
  ["Elevator Music", [], ["funny"]],
  ["chill_lofi_82", [], ["chill"]],
  ["Lo-Fi Study Beat", [], ["chill"]],
  ["Smooth Jazz Cafe", [], ["chill"]],
  ["Laid Back Sunset Vibes", [], ["chill"]],
  ["sad_piano_70", [], ["sad", "cinematic"]],
  ["Tender Goodbye", [], ["sad"]],
  ["Nostalgic Tears", [], ["sad"]],
  ["Victory Royale", [], ["victory"]],
  ["champions_celebration_124", [], ["victory"]],
  ["Winning Fanfare", [], ["victory"]],
  ["Ambient Space Pads", [], ["cinematic"]],
  ["Documentary Score 3", [], ["cinematic"]],
  ["Drum and Bass Rush", [], ["hype"]],
  ["Track 04", ["Chill"], ["chill"]],
  ["Song 9", ["Music", "Aggressive"], ["aggressive"]],
  ["Track 04", [], []],
  ["7ish", [], []],
];

const facts = (o: Partial<SongFacts>): SongFacts => ({ ...factsOf(SONG_SPECS[0]!, 0, "m1", "E:\\Music"), subdirs: [], ...o });

describe("moods from names", () => {
  for (const [name, dirs, want] of NAMES) it(`${dirs.join("/")}${dirs.length ? "/" : ""}${name} → ${want.join(", ") || "nothing"}`, () => expect([...moodsFromName(name, dirs)].sort()).toEqual([...want].sort()));
  it("a sad song in a Hype folder is sad first", () => expect(moodsFromName("sad goodbye", ["Hype"])[0]).toBe("sad"));
});

describe("moods from the sound", () => {
  const m = { measured: 2, confidence: 0.9, dropMs: null, energyRange: 0.2, brightness: 0.3, bpm: 100, energy: 0.5 };
  it("fast and loud is Hype, very loud and sharp also Aggressive", () => {
    expect(guessMoods("x1", [], { ...m, bpm: 150, energy: 0.65 }).moods).toEqual(["hype"]);
    expect(guessMoods("x1", [], { ...m, bpm: 150, energy: 0.8, brightness: 0.6 }).moods).toEqual(["hype", "aggressive"]);
  });
  it("slow and quiet is Chill, a big build is Epic", () => {
    expect(guessMoods("x1", [], { ...m, bpm: 84, energy: 0.35 }).moods).toEqual(["chill"]);
    expect(guessMoods("x1", [], { ...m, bpm: 128, energy: 0.7, dropMs: 60_000, energyRange: 0.7 }).moods).toEqual(["epic"]);
  });
  it("never argues with the name", () => {
    expect(guessMoods("sad piano", [], { ...m, bpm: 150, energy: 0.9, brightness: 0.8 }).moods).not.toContain("hype");
    expect(guessMoods("hype", [], { ...m, bpm: 80, energy: 0.2, brightness: 0.1 }).moods).toEqual(["hype"]);
  });
  it("an unsure beat isn't used", () => expect(guessMoods("x1", [], { ...m, bpm: 150, energy: 0.9, confidence: 0.1 }).moods).toEqual(["uncategorised"]));
});

describe("a song with Hayden's edits", () => {
  it("his moods, licence, vocals and tempo win", () => {
    const s = resolveSong(facts({ name: "chill lofi", confidence: 0.1 }), { moods: ["dark"], licence: "safe", vocals: true, fix: { bpm: 90 } }, "credit");
    expect(s).toMatchObject({ moods: ["dark"], moodSource: "hayden", licence: "safe", vocals: true, bpm: 90, unsure: false });
  });
  it("without edits it takes the folder's licence and says when the beat is unsure", () => expect(resolveSong(facts({ confidence: 0.2 }), undefined, "credit")).toMatchObject({ licence: "credit", unsure: true, moodSource: "auto" }));
  it("an offline folder makes its songs offline", () => {
    const f = { id: "m1", path: "E:\\Music", recursive: true, licence: "" as const, scannedAt: null, count: 1, offline: true, unreadable: [] };
    expect(resolveLibrary({ folders: [f], songs: [facts({})], edits: {} })[0]!.offline).toBe(true);
  });
  it("reads artists and vocals from the name", () => {
    expect(artistOf("Night Runner - Edge of Glory")).toBe("night runner");
    expect(artistOf("04 - Boom")).toBeNull();
    expect(artistOf("hype-trap")).toBeNull();
    expect(vocalsFromName("Song (feat. Someone)")).toBe(true);
    expect(vocalsFromName("Song vocals instrumental")).toBe(false);
  });
  it("the fixture songs are self-consistent", () => {
    for (const s of SONG_SPECS) {
      const a = analysisOf(s);
      expect(a.beatsMs.length).toBeGreaterThan(20);
      if (s.dropBar !== null) expect(a.dropMs, s.name).not.toBeNull();
    }
  });
});
