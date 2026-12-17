import { describe, expect, it } from "vitest";
import type { Role } from "../core/types";
import type { Media, Project } from "../edit/model";
import { emptyProject, media } from "../edit/testkit";
import { parseProject, serialise } from "../edit/projectfile";
import { applyChoice, AUTO } from "./apply";
import { describeKey, guessLayout, keyTracks, removeLayout, saveLayout, updateLayout } from "./layouts";
import { audible, legacyTable, missingStreams, placeStreams, syncTable } from "./trackTable";

function rec(key: string, roles: Role[], titles?: string[]): Media {
  return { ...media(key), tracks: roles.map((_, index) => ({ index, codec: "aac", channels: 2, title: titles?.[index] })), roles, gains: roles.map(() => 1) };
}
const withMedia = (...ms: Media[]): Project => ({ ...emptyProject(), media: ms });

describe("track table", () => {
  it("a 4-track OBS recording lands on 4 timeline tracks in file order", () => {
    const p = syncTable(withMedia(rec("a", ["mix", "mic", "game", "party"])));
    expect(p.tracks!.map((t) => [t.name, t.sources[0]!.stream])).toEqual([["Mix", 0], ["Mic", 1], ["Game", 2], ["Party", 3]]);
    expect(p.tracksLegacy).toBe(false);
    expect(missingStreams(p)).toEqual([]);
  });

  for (const n of [2, 4, 6, 8]) {
    it(`${n} tracks: every stream on its own track, none lost`, () => {
      const roles: Role[] = Array.from({ length: n }, (_, i) => (["mix", "mic", "game", "party", "music", "other"] as Role[])[i % 6]!);
      const p = syncTable(withMedia(rec("a", roles)));
      expect(p.tracks!.length).toBe(n);
      expect(p.tracks!.flatMap((t) => t.sources.map((s) => s.stream))).toEqual([...Array(n).keys()]);
      expect(new Set(p.tracks!.map((t) => t.name)).size).toBe(n);
    });
  }

  it("recordings from the same OBS setup share tracks; a different setup gets its own where names differ", () => {
    const a = rec("a", ["mix", "mic", "game", "party"]);
    const b = rec("b", ["mix", "mic", "game", "party"]);
    const c = rec("c", ["game", "mic"], ["Game", "Mic"]);
    const p = syncTable(withMedia(a, b, c));
    expect(p.tracks!.length).toBe(4);
    const game = p.tracks!.find((t) => t.name === "Game")!;
    expect(game.sources).toEqual([{ mediaKey: "a", stream: 2 }, { mediaKey: "b", stream: 2 }, { mediaKey: "c", stream: 0 }]);
  });

  it("unticking a stream takes it off; ticking it again brings it back", () => {
    let p = syncTable(withMedia(rec("a", ["mix", "mic", "game", "party"])));
    p = syncTable({ ...p, media: p.media.map((m) => ({ ...m, include: [false, true, true, true] })) });
    expect(p.tracks!.map((t) => t.name)).toEqual(["Mic", "Game", "Party"]);
    expect(missingStreams(p)).toEqual([]);
    p = syncTable({ ...p, media: p.media.map((m) => ({ ...m, include: [true, true, true, true] })) });
    expect(p.tracks!.map((t) => t.name)).toEqual(["Mix", "Mic", "Game", "Party"]);
  });

  it("placing is idempotent: same array back when nothing changes", () => {
    const p = syncTable(withMedia(rec("a", ["mix", "mic", "game", "party"])));
    expect(placeStreams(p.tracks!, p.media)).toBe(p.tracks);
  });

  it("the legacy table is exactly what pre-1.2 exported: the Mix is missing when there's a Game track", () => {
    const m = rec("a", ["mix", "mic", "game", "party"]);
    const t = legacyTable([m]);
    expect(t.map((x) => [x.name, x.sources.map((s) => s.stream)])).toEqual([["Game", [2]], ["Mic", [1]], ["Party", [3]]]);
    expect(missingStreams({ media: [m], tracks: t }).map((x) => x.stream)).toEqual([0]);
  });

  it("solo wins, mute silences, switched-off tracks never sound", () => {
    const p = syncTable(withMedia(rec("a", ["mix", "mic", "game", "party"])));
    const [mix, mic, game] = p.tracks!;
    expect(audible(p.tracks!).size).toBe(4);
    expect([...audible(p.tracks!.map((t) => (t === mic ? { ...t, mute: true } : t)))]).not.toContain(mic!.id);
    expect([...audible(p.tracks!.map((t) => (t === game ? { ...t, solo: true } : t)))]).toEqual([game!.id]);
    expect([...audible(p.tracks!.map((t) => (t === mix ? { ...t, include: false } : t)))]).not.toContain(mix!.id);
  });
});

describe("old projects (format 3 → 4)", () => {
  it("opens with the old 3-track table, flagged legacy, and the missing Mix is offered", () => {
    const old = { ...withMedia(rec("a", ["mix", "mic", "game", "ignore" as Role])), version: 3, format: "lgh-firefight-project" } as unknown as Record<string, unknown>;
    delete old.tracks;
    const p = parseProject(JSON.stringify(old));
    expect(p.tracksLegacy).toBe(true);
    expect(p.media[0]!.roles[3]).toBe("other");
    expect(p.tracks!.map((t) => t.name)).toEqual(["Game", "Mic", "Party"]);
    expect(missingStreams(p).map((x) => x.stream)).toEqual([0, 3]);
    // Adding them ends legacy export.
    const fixed = syncTable(p);
    expect(fixed.tracksLegacy).toBe(false);
    expect(missingStreams(fixed)).toEqual([]);
    // Format 5 (SFX Board) is the current format; it only adds fields.
    expect(JSON.parse(serialise(fixed, null)).version).toBe(5);
  });
});

describe("Tracks dialog answers", () => {
  it("switching a stream off, renaming one and moving one onto another track, in one step", () => {
    const p = syncTable(withMedia(rec("a", ["mix", "mic", "game", "party"]), rec("b", ["mix", "mic", "game", "party"], ["x", "y", "z", "w"])));
    const micId = p.tracks!.find((t) => t.name === "Mic")!.id;
    const q = applyChoice(p, "a", { roles: ["mix", "mic", "game", "party"], include: [false, true, true, true], names: ["", "My mic", "", ""], targets: [AUTO, AUTO, AUTO, AUTO] });
    expect(q.media[0]!.include).toEqual([false, true, true, true]);
    expect(q.tracks!.find((t) => t.id === micId)!.name).toBe("My mic");
    expect(q.tracks!.find((t) => t.sources.some((s) => s.mediaKey === "a" && s.stream === 0))).toBeUndefined();
    // b's party stream moves onto a's Party track.
    const party = q.tracks!.find((t) => t.sources.some((s) => s.mediaKey === "a" && s.stream === 3))!;
    const r = applyChoice(q, "b", { roles: ["mix", "mic", "game", "party"], include: [true, true, true, true], names: ["", "", "", ""], targets: [AUTO, AUTO, AUTO, party.id] });
    expect(r.tracks!.find((t) => t.id === party.id)!.sources).toContainEqual({ mediaKey: "b", stream: 3 });
    expect(r.tracks!.filter((t) => t.sources.some((s) => s.mediaKey === "b" && s.stream === 3)).length).toBe(1);
  });
});

describe("saved OBS layouts", () => {
  it("a saved layout applies roles, included tracks and names to a recording with the same tracks", () => {
    const tracks = ["", "", "", ""].map((title, index) => ({ index, title }));
    const s = { obsLayouts: saveLayout({}, tracks, { name: "Squads setup", roles: ["mix", "mic", "game", "party"], include: [true, true, true, false], names: ["Mix", "Hayden", "Game", "Party"] }, 1) };
    const g = guessLayout(tracks, s);
    expect(g).toEqual({ roles: ["mix", "mic", "game", "party"], how: "remembered", include: [true, true, true, false], trackNames: ["Mix", "Hayden", "Game", "Party"], layoutName: "Squads setup" });
    expect(guessLayout(tracks.slice(0, 3), s).how).toBe("layout");
    expect(describeKey("4:mix|mic|game|party")).toBe("4 tracks: mix, mic, game, party");
    expect(describeKey("4:|||")).toBe("4 tracks without names");
  });

  it("pre-1.2 remembered layouts (roles only, with ignore) still apply", () => {
    const tracks = [0, 1].map((index) => ({ index }));
    expect(guessLayout(tracks, { layouts: { "2:|": ["mix", "ignore"] } }).roles).toEqual(["mix", "other"]);
  });
});

describe("2.4: managing OBS layouts in Settings", () => {
  const key = "4:mix|mic|game|";
  const tracks = keyTracks(key).map((title, index) => ({ index, title: title || undefined }));
  const s = { obsLayouts: { [key]: { name: "Squads", roles: ["mix", "mic", "game", "party"] as Role[], include: [true, true, true, false], names: ["Mix", "Me", "Game", "Party"], savedAt: 1, detection: "d1" } }, layouts: { [key]: ["mix", "mic", "game", "party"] as Role[] } };

  it("reads the OBS track names back out of the key", () => {
    expect(keyTracks(key)).toEqual(["mix", "mic", "game", ""]);
    expect(keyTracks("3:")).toEqual(["", "", ""]);
  });

  it("edits apply to recordings added from then on, and keep the detection preset", () => {
    const o = updateLayout(s, key, { name: "  Duos ", roles: ["mix", "mic", "game", "music"], include: [true, true, true, true], names: ["Mix", "Hayden", "Game", "Spotify"] });
    expect(o[key]).toMatchObject({ name: "Duos", detection: "d1", savedAt: 1 });
    const g = guessLayout(tracks as never, { obsLayouts: o });
    expect(g).toMatchObject({ roles: ["mix", "mic", "game", "music"], include: [true, true, true, true], trackNames: ["Mix", "Hayden", "Game", "Spotify"], layoutName: "Duos" });
    // A blank name keeps the old one; arrays are fitted to the track count.
    const b = updateLayout(s, key, { name: "  ", roles: ["mix"] });
    expect(b[key]!.name).toBe("Squads");
    expect(b[key]!.roles).toEqual(["mix", "other", "other", "other"]);
    expect(updateLayout(s, "9:nope", { name: "x" })).toEqual(s.obsLayouts);
  });

  it("deleting forgets the named and the pre-1.2 entry, so the next recording is guessed afresh", () => {
    const r = removeLayout(s, key);
    expect(r.obsLayouts).toEqual({});
    expect(r.layouts).toEqual({});
    expect(guessLayout(tracks as never, r).how).not.toBe("remembered");
  });
});
