import { describe, expect, it } from "vitest";
import { autoTag, familyOf, resolveLibrary, resolveSound, words } from "./autoTag";
import type { Category, SoundFacts } from "../types";

const TABLE: [string, string[], Category][] = [
  ["Boing Cartoon 01", [], "comedy"],
  ["Bonk", [], "comedy"],
  ["Slide Whistle Up", [], "comedy"],
  ["Clown Horn", [], "comedy"],
  ["Squeak Toy", [], "comedy"],
  ["Cartoon Pop", [], "comedy"],
  ["Sad Trombone", [], "fail"],
  ["Womp Womp", [], "fail"],
  ["Fail Buzzer", [], "fail"],
  ["Oof", [], "fail"],
  ["Wrong Answer", [], "fail"],
  ["Record Scratch", [], "fail"],
  ["Freeze Frame Stop", [], "stop"],
  ["Tape Stop", [], "stop"],
  ["Needle Stop", [], "stop"],
  ["Crowd Gasp", [], "reaction"],
  ["Huh Question", [], "reaction"],
  ["Bruh", [], "reaction"],
  ["Audience Laugh Short", [], "reaction"],
  ["Wow Ooh", [], "reaction"],
  ["Awkward Cricket", [], "stop"],
  ["Deep Boom Hit", [], "impact"],
  ["Punch Thud", [], "impact"],
  ["Bass Drop", [], "impact"],
  ["Slam", [], "impact"],
  ["Whoosh Swipe", [], "transition"],
  ["Swoosh Fast", [], "transition"],
  ["Tension Riser", [], "suspense"],
  ["Suspense Pulse", [], "suspense"],
  ["Dark Ambience Drone", [], "suspense"],
  ["Wind Room Tone", [], "ambience"],
  // Folder names help when the file name says nothing.
  ["Untitled 17", ["Fails"], "fail"],
  ["laugh", ["Cartoon"], "reaction"],
  ["SFX_0042", ["Impacts", "Heavy"], "impact"],
  ["Beep 1", [], "uncategorised"],
  // camelCase and punctuation.
  ["sadTrombone_v2", [], "fail"],
  ["vine-boom(loud)", [], "impact"],
];

describe("auto-tagging", () => {
  it.each(TABLE)("%s %j → %s", (name, dirs, cat) => {
    expect(autoTag(name, dirs, 800).category).toBe(cat);
  });

  it("covers at least 30 names", () => expect(TABLE.length).toBeGreaterThanOrEqual(30));

  it("long sounds become ambience and are tagged long", () => {
    const g = autoTag("Boing", [], 12_000);
    expect(g.category).toBe("ambience");
    expect(g.tags).toContain("long");
    expect(g.mood).toBe("serious");
  });

  it("splits words and builds families without numbers or variant words", () => {
    expect(words("Bonk_Cartoon-03 (loud).wav")).toEqual(["bonk", "cartoon", "loud", "wav"]);
    expect(familyOf("boing_01")).toBe(familyOf("Boing (alt) 02"));
    expect(familyOf("Sad Trombone v2 final")).toBe("sad trombone");
    expect(familyOf("01")).not.toBe("");
  });

  it("is deterministic", () => {
    for (const [n, d] of TABLE) expect(autoTag(n, d, 500)).toEqual(autoTag(n, d, 500));
  });
});

const facts = (o: Partial<SoundFacts> = {}): SoundFacts => ({ id: "a1", hash: "h1", path: "C:/S/Bonk.wav", folderId: "f1", name: "Bonk", subdirs: [], durMs: 400, lufs: -14, truePeakDb: -2, attackMs: 5, headMs: 0, peaks: [], offline: false, ...o });

describe("Hayden's edits win over the guess", () => {
  it("category, tags, favourite, never suggest and licence", () => {
    const s = resolveSound(facts(), { category: "fail", tags: ["mine"], favourite: true, neverSuggest: true, licence: "CC0" }, "Pack");
    expect(s).toMatchObject({ category: "fail", tags: ["mine"], favourite: true, neverSuggest: true, licence: "CC0", tagSource: "hayden", mood: "comedy" });
    expect(resolveSound(facts(), undefined, "Pack")).toMatchObject({ category: "comedy", licence: "Pack", tagSource: "auto", favourite: false });
    expect(resolveSound(facts(), { favourite: true }).tagSource).toBe("auto");
  });

  it("sounds in an offline folder are offline", () => {
    const lib = { folders: [{ id: "f1", path: "E:/x", recursive: true, licence: "L", scannedAt: 1, count: 1, offline: true, unreadable: [] }], sounds: [facts()], edits: {} };
    expect(resolveLibrary(lib)[0]).toMatchObject({ offline: true, licence: "L" });
  });
});
