import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addMarker, addMediaClips, allClips, applyAuto, patchClips } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import { checkXmeml } from "./check";
import { pathUrl } from "./common";
import { toCsv } from "./csv";
import { toEdl } from "./edl";
import { readXmeml } from "./roundtrip";
import { toXmeml } from "./xmeml";

const G = join(__dirname, "golden");
function golden(name: string, text: string) {
  const f = join(G, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(f)) writeFileSync(f, text);
  expect(text).toBe(readFileSync(f, "utf8"));
}

function sample(fps: [number, number] = [60, 1], path = "E:\\VIDEO DIRECTOR\\Recordings\\2026-12-01 Squads #3.mp4") {
  const m = { ...media("rec1", 300_000), fps, path, name: path.split("\\").pop()! };
  let p = projectWith([seg(0, 20_000, "DOWNTIME"), seg(20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }), seg(60_000, 64_000, "TALK", { reaction: true }), seg(64_000, 100_000, "QUIET"), seg(100_000, 130_000, "DEAD_AIR"), seg(130_000, 160_000, "TALK")], m);
  p = { ...p, id: "00000000-0000-4000-8000-000000000001", name: "Squads rough cut" };
  p = applyAuto(p);
  const talk = allClips(p).find((c) => c.label === "TALK" && !c.reaction)!;
  p = patchClips(p, [talk.id], { note: 'Funny bit, "use this"', tags: [2, 6] });
  p = addMarker(p, 600, "Hook here", "open on this");
  return p;
}

describe("Premiere XML", () => {
  it("Callout's own data (word fixes, a pile of word/pause/filler cuts) never changes the XML, EDL or markers", () => {
    // The goldens were written before Callout existed: a project with no transcript exports byte-identically.
    const base = sample();
    const extra = { ...base, wordEdits: { w1: "depot" }, cutPile: [...base.cutPile, ...base.cutPile.map((e) => ({ ...e, why: "words" as const })).slice(0, 1)] };
    // The pile isn't exported; only the timeline is. So the bytes match the pre-Callout goldens exactly.
    for (const p of [base, { ...base, wordEdits: { w1: "depot" } }]) {
      golden("rough-60.xml", toXmeml(p));
      golden("rough.edl", toEdl(p));
    }
    expect(toXmeml(extra)).toBe(toXmeml({ ...extra, wordEdits: {}, cutPile: base.cutPile }));
  });

  it("matches the golden file and passes the structural checker", () => {
    const xml = toXmeml(sample());
    expect(checkXmeml(xml)).toEqual([]);
    golden("rough-60.xml", xml);
  });

  it("uses timebase 60 + ntsc TRUE for 59.94", () => {
    const xml = toXmeml(sample([60000, 1001]));
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    expect([r.timebase, r.ntsc]).toEqual([60, true]);
    golden("rough-5994.xml", xml);
  });

  it("encodes paths the way Premiere reads them", () => {
    expect(pathUrl("E:\\VIDEO DIRECTOR\\Recordings\\Squads #3.mp4")).toBe("file://localhost/E%3A/VIDEO%20DIRECTOR/Recordings/Squads%20%233.mp4");
    expect(pathUrl("D:\\a&b\\(1).mkv")).toBe("file://localhost/D%3A/a%26b/%281%29.mkv");
  });

  it("round-trips: every clip comes back with the same in/out on V1 + A1/A2/A3, linked", () => {
    const p = sample();
    const r = readXmeml(toXmeml(p));
    const v = r.clips.filter((c) => c.track === "V1");
    expect(v.map((c) => [c.in, c.out])).toEqual(allClips(p).map((c) => [c.inF, c.outF]));
    // Default OBS layout mix/mic/game/party → A1 Game = stream 3, A2 Mic = stream 2, A3 Party = stream 4.
    expect(new Set(r.clips.filter((c) => c.track === "A1").map((c) => c.sourceTrack))).toEqual(new Set([3]));
    expect(new Set(r.clips.filter((c) => c.track === "A2").map((c) => c.sourceTrack))).toEqual(new Set([2]));
    expect(new Set(r.clips.filter((c) => c.track === "A3").map((c) => c.sourceTrack))).toEqual(new Set([4]));
    expect(r.clips.every((c) => c.file.startsWith("file://localhost/E%3A/VIDEO%20DIRECTOR/"))).toBe(true);
    expect(v.map((c) => c.label)).toContain("Mango");
    expect(r.markers.map((m) => m.name)).toContain("Hook here");
  });

  it("flags an MKV until the MP4 copy exists, then points at the copy", () => {
    const p = sample([60, 1], "E:\\Rec\\a.mkv");
    expect(checkXmeml(toXmeml(p)).join(" ")).toMatch(/MKV/);
    const q = { ...p, media: p.media.map((m) => ({ ...m, mp4Copy: "E:\\Rec\\a.mp4" })) };
    expect(checkXmeml(toXmeml(q))).toEqual([]);
    // Hayden can choose to export with the MKV path after being offered the copy.
    expect(checkXmeml(toXmeml(p), undefined, { allowMkv: true })).toEqual([]);
  });

  it("mixes a 59.94 recording into a 60 fps sequence without false length errors", () => {
    let p = sample();
    const b = { ...media("rec2", 600_000), fps: [60000, 1001] as [number, number], path: "E:\\Rec\\b.mp4", name: "b.mp4" };
    p = { ...p, media: [...p.media, b], segments: { ...p.segments, rec2: [seg(0, 400_000, "FIGHT", { hits: 300 })] } };
    p = addMediaClips(p, "rec2");
    const xml = toXmeml(p);
    const long = allClips(p).find((c) => c.mediaKey === "rec2")!;
    expect(long.outF - long.inF).toBeGreaterThan(20_000);
    expect(checkXmeml(xml)).toEqual([]);
    // Still caught when the rate matches.
    expect(checkXmeml(xml.replace("<in>", "<in>99999999"))).not.toEqual([]);
  });

  it("the checker catches broken files", () => {
    const xml = toXmeml(sample());
    expect(checkXmeml(xml.replace("<in>", "<in>99999999"))).not.toEqual([]);
    expect(checkXmeml(xml.replace(/<linkclipref>clipitem-a1-2<\/linkclipref>/g, "<linkclipref>nope</linkclipref>"))).not.toEqual([]);
    expect(checkXmeml("<xmeml")).toEqual(["The XML isn't well-formed."]);
  });
});

describe("EDL and CSV", () => {
  it("EDL CMX3600 has V, A and A2 events and matches the golden file", () => {
    const e = toEdl(sample());
    expect(e).toMatch(/^TITLE: Squads rough cut\r\nFCM: NON-DROP FRAME/);
    expect(e).toContain("001  AX       V     C        00:00:20:00 00:01:00:00 00:00:00:00 00:00:40:00");
    expect(e).toContain("AX       A2    C");
    golden("rough.edl", e);
  });

  it("CSV has the agreed columns, escapes quotes and never starts a cell with a formula", () => {
    const c = toCsv(sample());
    expect(c.split("\r\n")[0]).toBe("\uFEFFrecording,start_tc,end_tc,label,intensity,tags,note");
    expect(c).toContain('"Funny bit, ""use this"""');
    expect(c).toContain("Funny; Hook");
    expect(c).toMatch(/FIGHT,4,/);
    const p = sample();
    const q = patchClips(p, [allClips(p)[0]!.id], { note: "=cmd()" });
    expect(toCsv(q)).toContain("'=cmd()");
    golden("markers.csv", c);
  });
});
