/**
 * SFX Board in the exports (§A6): with no approved sounds every export is byte-identical to before; with approved
 * sounds, Premiere gets one marker each (and, only when ticked, an "SFX Board" track after all other tracks), the EDL
 * gets comment lines, the markers CSV gets SFX rows, and the cue sheet lists them. Sound files are referenced where
 * they are: never copied.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addMarker, allClips, applyAuto, patchClips, remove } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import type { Project } from "../edit/model";
import { defaultSfx } from "../sfxboard/engine/board";
import { sfxPlan } from "../sfxboard/exportPlan";
import type { SfxCue } from "../sfxboard/types";
import { checkXmeml } from "./check";
import { pathUrl } from "./common";
import { toCsv } from "./csv";
import { toEdl } from "./edl";
import { readXmeml } from "./roundtrip";
import { CUE_SHEET_COLUMNS, cueRows, cueSheetCsv, cueSheetMd } from "./soundCueSheet";
import { toXmeml } from "./xmeml";

const G = join(__dirname, "golden");
function golden(name: string, text: string) {
  const f = join(G, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(f)) writeFileSync(f, text);
  expect(text).toBe(readFileSync(f, "utf8"));
}

/** The same project the existing golden files were made from (src/export/export.test.ts). */
function sample() {
  const path = "E:\\VIDEO DIRECTOR\\Recordings\\2026-12-01 Squads #3.mp4";
  const m = { ...media("rec1", 300_000), fps: [60, 1] as [number, number], path, name: path.split("\\").pop()! };
  let p = projectWith([seg(0, 20_000, "DOWNTIME"), seg(20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }), seg(60_000, 64_000, "TALK", { reaction: true }), seg(64_000, 100_000, "QUIET"), seg(100_000, 130_000, "DEAD_AIR"), seg(130_000, 160_000, "TALK")], m);
  p = { ...p, id: "00000000-0000-4000-8000-000000000001", name: "Squads rough cut" };
  p = applyAuto(p);
  const talk = allClips(p).find((c) => c.label === "TALK" && !c.reaction)!;
  p = patchClips(p, [talk.id], { note: 'Funny bit, "use this"', tags: [2, 6] });
  p = addMarker(p, 600, "Hook here", "open on this");
  return p;
}

const SOUNDS = "E:\\Sounds\\LGH Comedy";
function cue(p: Project, clipLabel: string, atMs: number, over: Partial<SfxCue> = {}): SfxCue {
  const c = allClips(p).find((x) => x.label === clipLabel && !x.reaction)!;
  const f = c.inF + Math.round((atMs / 1000) * 60);
  return {
    id: `q-${clipLabel}-${atMs}`,
    clipId: c.id,
    mediaKey: c.mediaKey,
    srcF: f,
    momentType: "pause",
    soundId: "s1",
    soundHash: "h-bonk",
    soundPath: `${SOUNDS}\\Bonk_Cartoon-03.wav`,
    soundName: "Bonk_Cartoon-03",
    category: "comedy",
    gainDb: -8,
    soundStartMs: 20,
    leadMs: 30,
    durMs: 1020,
    status: "approved",
    source: "suggested",
    evidence: "1.2 s of silence after talking at 2:11.0",
    licence: "LGH own recording",
    createdAt: 1,
    decidedAt: 2,
    ...over,
  };
}
const cut = (p: Project, ids: string[], o: { ripple: boolean }) => remove(p, ids, o).p;
const withCues = (p: Project, cues: SfxCue[], over: Partial<NonNullable<Project["sfx"]>> = {}): Project => ({ ...p, sfx: { ...defaultSfx(p.tags), cues, ...over } });

describe("SFX Board exports", () => {
  it("with no approved sounds, Premiere XML, EDL and markers CSV are byte-identical to before", () => {
    const base = sample();
    const p0 = withCues(base, [cue(base, "TALK", 1000, { status: "rejected", reason: "vibe" }), cue(base, "TALK", 2000, { status: "clean", soundId: null, soundHash: null, soundPath: null, soundName: null, category: null })], { exportTrack: true, exportIdeas: true });
    for (const p of [base, p0]) {
      golden("rough-60.xml", toXmeml(p));
      golden("rough.edl", toEdl(p));
      golden("markers.csv", toCsv(p));
      expect(toXmeml(p, undefined, { sfx: { track: true } })).toBe(toXmeml(base));
    }
    expect(sfxPlan(p0).marks).toEqual([]);
  });

  it("an approved sound on cut footage (orphaned) is never exported, only listed", () => {
    const base = sample();
    const quiet = allClips(base).find((c) => c.label === "TALK" && !c.reaction)!;
    const p = withCues(base, [cue(base, "TALK", 1000)]);
    const gone = cut(p, [quiet.id], { ripple: true });
    const plan = sfxPlan(gone);
    expect(plan.marks).toEqual([]);
    expect(plan.orphans.map((q) => q.id)).toEqual(["q-TALK-1000"]);
    expect(toXmeml(gone)).toBe(toXmeml(cut(base, [quiet.id], { ripple: true })));
  });

  it("markers only: one sequence marker per approved sound, inside the sequence, with its file, gain and licence", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500), cue(base, "FIGHT", 4000, { soundName: "Sad Trombone", soundHash: "h-tromb", soundPath: `${SOUNDS}\\Fails\\Sad Trombone.wav`, category: "fail", momentType: "fail", gainDb: 2, licence: "" })]);
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    golden("sfx-markers.xml", xml);
    // Nothing else changed: the same clips on the same tracks.
    expect(readXmeml(xml).clips).toEqual(readXmeml(toXmeml(base)).clips);
    const r = readXmeml(xml);
    const sfx = r.markers.filter((m) => m.name.startsWith("SFX: "));
    expect(sfx.map((m) => m.name)).toEqual(["SFX: Sad Trombone", "SFX: Bonk_Cartoon-03"]);
    const dur = Number(/<duration>(\d+)<\/duration>/.exec(xml)![1]);
    for (const m of sfx) expect(m.in).toBeLessThan(dur);
    const plan = sfxPlan(p);
    for (const m of plan.marks) {
      // The hit (lead after the start) lands on the cue's frame.
      expect(m.startF).toBe(m.at.seqF - Math.round((30 / 1000) * 60));
      expect(m.endF).toBe(m.startF + 60);
      expect(xml).toContain(`<in>${m.startF}</in><out>${m.endF}</out>`);
    }
    expect(xml).toContain("Comedy accent · gain -8 dB · moment: pause · file: E:\\Sounds\\LGH Comedy\\Bonk_Cartoon-03.wav · licence: LGH own recording");
    expect(xml).toContain("Fail / letdown · gain +2 dB · moment: fail · file: E:\\Sounds\\LGH Comedy\\Fails\\Sad Trombone.wav · licence: no licence note");
    expect(plan.noLicence.map((q) => q.soundName)).toEqual(["Sad Trombone"]);
    // Markers can be switched off: then the XML is the plain export.
    expect(toXmeml(p, undefined, { sfx: { markers: false } })).toBe(toXmeml(base));
  });

  it("with the SFX track on: an \"SFX 1\" track after all others, reading the original files at their gain", () => {
    const base = sample();
    const p0 = withCues(base, [cue(base, "TALK", 1500), cue(base, "FIGHT", 4000, { soundName: "Sad Trombone", soundHash: "h-tromb", soundPath: `${SOUNDS}\\Fails\\Sad Trombone.wav`, category: "fail", gainDb: 2 })], { exportTrack: true });
    // 2.8: the SFX lane sits where Hayden puts it; this case is "after every other track", chosen explicitly (the default is now under the picture).
    const p = { ...p0, sfxLaneAt: 99 };
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    golden("sfx-track.xml", xml);
    const r = readXmeml(xml);
    const before = readXmeml(toXmeml(base));
    const n = new Set(before.clips.filter((c) => c.track.startsWith("A")).map((c) => c.track)).size;
    // Every existing track keeps its order and count; the sounds sit on the next one.
    expect(r.clips.filter((c) => c.track !== `A${n + 1}`)).toEqual(before.clips);
    const onSfx = r.clips.filter((c) => c.track === `A${n + 1}`);
    expect(onSfx.map((c) => c.file)).toEqual([pathUrl(`${SOUNDS}\\Fails\\Sad Trombone.wav`), pathUrl(`${SOUNDS}\\Bonk_Cartoon-03.wav`)]);
    expect(xml).toContain("<name>SFX 1</name>");
    // Gain as an Audio Levels filter: -8 dB → 0.39811.
    expect(xml).toContain("<value>0.39811</value>");
    // Sources: 20 ms into the file (the head is skipped), 1 s long at 60 fps.
    expect(onSfx.every((c) => c.in === 1 && c.out - c.in === 60)).toBe(true);
    // Unticked for this export only: markers but no track.
    expect(toXmeml(p, undefined, { sfx: { track: false } })).toBe(toXmeml({ ...p, sfx: { ...p.sfx!, exportTrack: false } }));
  });

  it("overlapping sounds go on a second SFX lane instead of being cut short; offline sounds export as markers only", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1000), cue(base, "TALK", 1400, { id: "q2", soundHash: "h-2", soundName: "Boing", soundPath: `${SOUNDS}\\Boing.wav` }), cue(base, "FIGHT", 3000, { id: "q3", soundHash: "h-off", soundName: "Gone", soundPath: "F:\\Unplugged\\Gone.wav" })], { exportTrack: true });
    const plan = sfxPlan(p, { offline: new Set(["h-off"]) });
    expect(plan.tracks.map((t) => t.name)).toEqual(["SFX 1", "SFX 2"]);
    expect(plan.offline.map((q) => q.soundName)).toEqual(["Gone"]);
    expect(plan.marks.find((m) => m.cue.id === "q3")!.onTrack).toBe(false);
    const xml = toXmeml(p, undefined, { sfx: { offline: new Set(["h-off"]) } });
    expect(checkXmeml(xml)).toEqual([]);
    expect(xml).toContain("SFX: Gone");
    // Its marker still names the file (so Hayden can find it), but nothing reads it.
    expect(xml).toContain("file: F:\\Unplugged\\Gone.wav");
    expect(xml.match(/<name>SFX: /g)!.length).toBe(3);
    expect(xml).not.toContain(pathUrl("F:\\Unplugged\\Gone.wav"));
  });

  it("EDL: a * SFX: comment line at the sound's record time, edit events unchanged", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500)]);
    const e = toEdl(p);
    const events = (s: string) => s.split("\r\n").filter((l) => /^\d{3} /.test(l));
    expect(events(e)).toEqual(events(toEdl(base)));
    const line = e.split("\r\n").find((l) => l.startsWith("* SFX: "))!;
    const at = sfxPlan(p).marks[0]!.at.seqF;
    expect(line).toBe(`* SFX: ${tc(at)} Bonk_Cartoon-03 - Comedy accent - -8 dB - E:\\Sounds\\LGH Comedy\\Bonk_Cartoon-03.wav`);
    golden("sfx.edl", e);
  });

  it("markers CSV: SFX rows after the clip rows, existing rows and columns untouched", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500)]);
    const c = toCsv(p);
    const was = toCsv(base);
    expect(c.startsWith(was.slice(0, -2))).toBe(true);
    const last = c.trimEnd().split("\r\n").pop()!;
    expect(last).toMatch(/^2026-12-01 Squads #3\.mp4,\d\d:\d\d:\d\d:\d\d,\d\d:\d\d:\d\d:\d\d,SFX,,Comedy accent,Bonk_Cartoon-03 · -8 dB · E:\\Sounds\\LGH Comedy\\Bonk_Cartoon-03\.wav$/);
    golden("sfx-markers.csv", c);
  });
});

const tc = (f: number) => {
  const s = Math.floor(f / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}:${pad(f % 60)}`;
};

describe("Sound cue sheet", () => {
  it("has the guide's columns plus sequence timecode and the full path; escapes commas, quotes and non-ASCII names", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500, { soundName: 'Bonk, "Big" — Ünïcode', licence: "CC-BY, credit \"Ana\"" })]);
    const csv = cueSheetCsv(p);
    expect(csv.startsWith("\ufeff")).toBe(true);
    const [head, row] = csv.slice(1).trimEnd().split("\r\n");
    expect(head).toBe(CUE_SHEET_COLUMNS.join(","));
    expect(row).toContain('"Bonk, ""Big"" — Ünïcode at -8 dB"');
    expect(row).toContain('"CC-BY, credit ""Ana"""');
    expect(row).toContain("E:\\Sounds\\LGH Comedy\\Bonk_Cartoon-03.wav");
    expect(row).toContain("1.2 s of silence after talking at 2:11.0");
    expect(row).toContain(",Approved,");
    const md = cueSheetMd(p);
    expect(md).toContain("| Source filename | Start–end timestamp |");
    expect(md).toContain("1 approved sound.");
    expect(md.split("\n").filter((l) => l.startsWith("| ")).length).toBe(3); // header, separator, one row
    golden("sound_cues.csv", csv);
    golden("sound_cues.md", md);
  });

  it("approved only by default; ticked, it adds pending and rejected ideas; orphans never", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500), cue(base, "TALK", 2500, { id: "r", status: "rejected", reason: "much", soundName: "Huh|Question" }), cue(base, "FIGHT", 1000, { id: "clean", status: "clean" })]);
    const pending = [cue(base, "FIGHT", 3000, { id: "pend", status: "pending", soundName: "Womp" })];
    expect(cueRows(p, { pending }).map((r) => r["Approval status"])).toEqual(["Approved"]);
    const all = cueRows(p, { includeIdeas: true, pending });
    expect(all.map((r) => r["Approval status"])).toEqual(["Pending", "Approved", "Rejected (Too much)"]);
    expect(cueSheetMd(p, { includeIdeas: true, pending })).toContain("Huh\\|Question at -8 dB");
    const talk = allClips(base).find((c) => c.label === "TALK" && !c.reaction)!;
    expect(cueRows(cut(p, [talk.id], { ripple: true }))).toEqual([]);
  });

  it("an override is named in the status", () => {
    const base = sample();
    const talk = allClips(base).find((c) => c.label === "TALK" && !c.reaction)!;
    const tagged = patchClips(base, [talk.id], { tags: [2, 5] });
    const p = withCues(tagged, [cue(tagged, "TALK", 1500, { override: true })]);
    expect(cueRows(p)[0]!["Approval status"]).toBe("Approved (allowed on Cinematic)");
  });
});
