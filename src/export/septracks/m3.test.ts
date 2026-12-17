// Separate tracks M3: SFX layouts, the remembered choice, Mix tracks, the estimate line, and the names marker.
import { describe, expect, it } from "vitest";
import { media, projectWith, seg } from "../../edit/testkit";
import { applyAuto } from "../../edit/ops";
import { syncTable } from "../../tracks/trackTable";
import type { Project } from "../../edit/model";
import type { Role } from "../../core/types";
import { toXmeml, exportTracks } from "../xmeml";
import { readXmeml } from "../roundtrip";
import { channelsLabel, estimateLine, mixTracks, SEP_DEFAULT, sepChoice } from "./choice";
import { layoutSfx, type SfxItem } from "./sfxLayout";
import { planBytes, wavPlan } from "./wavPlan";

const it_ = (id: string, startF: number, endF: number, category: SfxItem["category"] = "comedy"): SfxItem => ({ id, startF, endF, category });

function noOverlap(items: SfxItem[], lanes: ReturnType<typeof layoutSfx>) {
  const by = new Map(items.map((x) => [x.id, x]));
  for (const l of lanes) {
    const xs = l.items.map((id) => by.get(id)!).sort((a, b) => a.startF - b.startF);
    for (let i = 1; i < xs.length; i++) expect(xs[i]!.startF).toBeGreaterThanOrEqual(xs[i - 1]!.endF);
  }
  expect(lanes.flatMap((l) => l.items).sort()).toEqual(items.map((x) => x.id).sort());
}

describe("SFX layout", () => {
  const items = [it_("a", 0, 60), it_("b", 30, 90, "impact"), it_("c", 60, 120), it_("d", 100, 130, "impact"), it_("e", 200, 260, "ambience"), it_("f", 10, 20, null)];

  it("overlap only (default): SFX 1, then SFX 2… only when sounds overlap; greedy onto the lowest free track", () => {
    const lanes = layoutSfx(items);
    expect(lanes.map((l) => [l.id, l.name])).toEqual([
      ["sfx-board", "SFX 1"],
      ["sfx-board-2", "SFX 2"],
    ]);
    // a (0–60) → SFX 1; f (10–20) overlaps it → SFX 2; b (30–90) fits SFX 2 after f; c (60–120) back on SFX 1…
    expect(lanes[0]!.items).toEqual(["a", "c", "e"]);
    expect(lanes[1]!.items).toEqual(["f", "b", "d"]);
    noOverlap(items, lanes);
    expect(layoutSfx([it_("x", 0, 10), it_("y", 10, 20)]).map((l) => l.name)).toEqual(["SFX 1"]);
    expect(layoutSfx([])).toEqual([]);
  });

  it("one track per kind, in SFX Board's category order; overlaps within a kind get a second track of that kind", () => {
    const lanes = layoutSfx(items, "kind");
    expect(lanes.map((l) => l.name)).toEqual(["SFX · Comedy", "SFX · Impact", "SFX · Ambience", "SFX · Other"]);
    expect(lanes.find((l) => l.name === "SFX · Comedy")!.items).toEqual(["a", "c"]);
    noOverlap(items, lanes);
    const two = layoutSfx([it_("a", 0, 60), it_("b", 30, 90)], "kind");
    expect(two.map((l) => [l.id, l.name])).toEqual([
      ["sfx-board-comedy", "SFX · Comedy"],
      ["sfx-board-comedy-2", "SFX · Comedy 2"],
    ]);
  });

  it("one single SFX track: overlapping sounds go on SFX 2 automatically", () => {
    const lanes = layoutSfx(items, "single");
    expect(lanes.map((l) => l.name)).toEqual(["SFX", "SFX 2"]);
    noOverlap(items, lanes);
  });
});

const LAYOUT: Role[] = ["mix", "mic", "game", "party"];
function sample4(): Project {
  const m = { ...media("rec1", 3_120_000), path: "E:\\VIDEO DIRECTOR\\Recordings\\Squads.mp4", name: "Squads.mp4" };
  let p = projectWith([seg(0, 20_000, "DOWNTIME"), seg(20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }), seg(60_000, 100_000, "TALK")], m);
  p = applyAuto({ ...p, id: "00000000-0000-4000-8000-000000000009", name: "Squads" });
  const mm = { ...p.media[0]!, tracks: LAYOUT.map((_, index) => ({ index, codec: "aac", channels: index === 1 ? 1 : 2 })), roles: LAYOUT, gains: LAYOUT.map(() => 1) };
  return syncTable({ ...p, media: [mm] });
}

describe("Separate tracks: the choice and what the dialog shows", () => {
  it("defaults for new and existing projects: a WAV per track, whole tracks, Mix on, SFX tracks on, overlap layout", () => {
    expect(sepChoice(sample4())).toEqual(SEP_DEFAULT);
    expect(SEP_DEFAULT).toEqual({ audio: "wav", onlyUsed: false, mix: true, sfxTrack: true, sfxLayout: "overlap" });
    expect(sepChoice({ ...sample4(), exportAudio: { audio: "link", sfxLayout: "kind", mix: false } })).toEqual({ ...SEP_DEFAULT, audio: "link", sfxLayout: "kind", mix: false });
    // Anything unknown falls back to the defaults.
    expect(sepChoice({ ...sample4(), exportAudio: { audio: "nope" as "wav", sfxLayout: "x" as "kind" } })).toEqual(SEP_DEFAULT);
  });

  it("finds the Mix track and says mono or stereo per track", () => {
    const p = sample4();
    const tracks = exportTracks(p).on;
    expect(mixTracks(p, tracks).map((t) => t.name)).toEqual(["Mix"]);
    expect(tracks.map((t) => channelsLabel(p, t))).toEqual(["stereo", "mono", "stereo", "stereo"]);
  });

  it("the estimate: tracks × minutes ≈ size, about how long", () => {
    const p = sample4();
    const plan = wavPlan(p, p.name, { exportDir: "E:\\Out", tracks: exportTracks(p).on });
    const bytes = planBytes(p, plan);
    // 52 min, 3 stereo + 1 mono stream at 48 kHz 24-bit ≈ 3.1 GB; one read of 52 min at ~80× ≈ 40 s.
    expect(bytes).toBeGreaterThan(3.0e9);
    expect(bytes).toBeLessThan(3.2e9);
    expect(estimateLine(p, plan, bytes)).toBe("4 tracks × 52 min ≈ 3.1 GB, about 40 s");
    expect(estimateLine(p, { dir: "", refs: [] }, 0)).toBe("No WAVs to write");
  });

  it("the marker at 0:00 lists the map in order: A1 Mix · A2 Mic · A3 Game · A4 Party", () => {
    const xml = toXmeml(sample4());
    const m = readXmeml(xml).markers.find((x) => x.name === "Audio tracks")!;
    expect(m.in).toBe(0);
    expect(xml).toContain("<comment>A1 Mix · A2 Mic · A3 Game · A4 Party</comment><name>Audio tracks</name><in>0</in>");
    expect(xml).toContain("<name>Mix</name>");
    expect(xml).toContain("<name>Party</name>");
  });
});

import { exportPreset } from "../../settings/migrate";

describe("Separate tracks in export presets (additive)", () => {
  const base = { id: "e1", name: "Premiere", pattern: "{project}", folder: null, files: { xml: true }, stereo: "stereo", skipEmpty: false, off: [], height: 720 };
  it("an older preset loads unchanged (no new fields: the project's choice applies)", () => {
    const pr = exportPreset(base)!;
    expect("audio" in pr || "onlyUsed" in pr || "sfxTrack" in pr || "sfxLayout" in pr).toBe(false);
  });
  it("keeps the audio, only-used, SFX track and layout choices; drops anything unknown", () => {
    expect(exportPreset({ ...base, audio: "link", onlyUsed: true, sfxTrack: false, sfxLayout: "kind" })).toEqual(expect.objectContaining({ audio: "link", onlyUsed: true, sfxTrack: false, sfxLayout: "kind" }));
    const bad = exportPreset({ ...base, audio: "mp3", onlyUsed: "yes", sfxLayout: "random" })!;
    expect("audio" in bad || "onlyUsed" in bad || "sfxLayout" in bad).toBe(false);
  });
});
