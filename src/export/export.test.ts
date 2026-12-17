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

// ---- Every audio track (1.2): 2/4/6/8-track recordings and Hayden's own tracks ----
import type { AudioClip, AudioFile, Project } from "../edit/model";
import type { Role } from "../core/types";
import { newTrack, syncTable, withTracks } from "../tracks/trackTable";
import { exportTracks } from "./xmeml";

const LAYOUTS: Record<number, Role[]> = {
  2: ["mix", "mic"],
  4: ["mix", "mic", "game", "party"],
  6: ["mix", "mic", "game", "party", "music", "other"],
  8: ["mix", "mic", "game", "party", "game", "mic", "music", "other"],
};

function sampleN(n: number): Project {
  const roles = LAYOUTS[n]!;
  const base = sample();
  const m = { ...base.media[0]!, tracks: roles.map((_, index) => ({ index, codec: "aac", channels: 2 })), roles, gains: roles.map(() => 1) };
  return syncTable({ ...base, media: [m] });
}

describe("Premiere XML: every audio track", () => {
  for (const n of [2, 4, 6, 8]) {
    it(`a ${n}-track recording gives ${n} audio tracks in Premiere, each reading its own stream, all linked`, () => {
      const p = sampleN(n);
      const xml = toXmeml(p);
      expect(checkXmeml(xml)).toEqual([]);
      const r = readXmeml(xml);
      const v = r.clips.filter((c) => c.track === "V1");
      for (let a = 1; a <= n; a++) {
        const on = r.clips.filter((c) => c.track === `A${a}`);
        expect(on.length).toBe(v.length);
        expect(new Set(on.map((c) => c.sourceTrack))).toEqual(new Set([a]));
        expect(on.map((c) => [c.in, c.out])).toEqual(v.map((c) => [c.in, c.out]));
      }
      expect(r.clips.some((c) => c.track === `A${n + 1}`)).toBe(false);
      expect(r.markers[0]!.name).toBe("Audio tracks");
      golden(`tracks-${n}.xml`, xml);
    });
  }

  it("the 4th OBS track (Track 1 · Mix) is no longer dropped: the old bug, pinned", () => {
    const p = sampleN(4);
    expect(p.tracks!.map((t) => t.name)).toEqual(["Mix", "Mic", "Game", "Party"]);
    const xml = toXmeml(p);
    expect(xml.match(/<track /g)!.length).toBe(4);
    expect(xml).toContain("<name>Mix</name>");
  });

  it("a track switched off for one export is left out; the others stay linked", () => {
    const p = sampleN(4);
    const mix = p.tracks![0]!;
    const { on, off } = exportTracks(p, { exclude: [mix.id] });
    expect(off.map((t) => t.name)).toEqual(["Mix"]);
    expect(on.length).toBe(3);
    const xml = toXmeml(p, undefined, { exclude: [mix.id] });
    expect(checkXmeml(xml)).toEqual([]);
    expect(new Set(readXmeml(xml).clips.filter((c) => c.track === "A1").map((c) => c.sourceTrack))).toEqual(new Set([2]));
  });

  it("splitting stereo into two mono tracks gives L/R tracks reading each channel", () => {
    const p = sampleN(2);
    const xml = toXmeml(p, undefined, { stereo: "mono" });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    expect([1, 2, 3, 4].map((a) => [...new Set(r.clips.filter((c) => c.track === `A${a}`).map((c) => c.sourceTrack))])).toEqual([[1], [2], [3], [4]]);
    expect(xml).toContain("<name>Mix L</name>");
    expect(xml).toContain('premiereTrackType="Mono"');
  });

  it("Hayden's own tracks go across with their clips, gain and fades; empty ones stay unless skipped", () => {
    let p = sampleN(4);
    const music = newTrack("free", "Music", "#4ade80");
    const sfx = newTrack("free", "SFX", "#a28dff");
    p = withTracks(p, [...p.tracks!, music, sfx]);
    const f: AudioFile = { key: "af1", contentId: "af1c", path: "E:\\Music\\Theme song.wav", name: "Theme song.wav", durationMs: 90_000, channels: 2, codec: "pcm_s16le", addedAt: 0 };
    const c: AudioClip = { id: "ac1", trackId: music.id, mediaId: "af1", srcInMs: 1000, srcOutMs: 31_000, seqStartFrames: 120, gainDb: -6, fadeInMs: 2000, fadeOutMs: 0 };
    p = { ...p, audioFiles: [f], audioClips: [c], id: "00000000-0000-4000-8000-000000000002" };
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    const a5 = r.clips.filter((x) => x.track === "A5");
    expect(a5).toEqual([expect.objectContaining({ start: 120, end: 1920, in: 60, out: 1860, file: "file://localhost/E%3A/Music/Theme%20song.wav" })]);
    expect(xml).toContain("<name>SFX</name>");
    expect(xml).toContain("fade in 2.0 s");
    expect(xml).toContain("<value>0.50119</value>");
    expect(exportTracks(p, { skipEmpty: true }).off.map((t) => t.name)).toEqual(["SFX"]);
    golden("tracks-free.xml", xml);
  });

  it("an old 3-track project stays byte-identical until its track table changes", () => {
    const old = { ...sample(), tracks: undefined, tracksLegacy: true };
    const before = toXmeml(sample());
    expect(toXmeml(old)).toBe(before);
    const fixed = syncTable({ ...old, tracks: undefined });
    expect(toXmeml(fixed)).not.toBe(before);
    expect(toXmeml(fixed).match(/<track /g)!.length).toBe(4);
  });

  it("the checker catches an audio clip reading a track the file doesn't have", () => {
    const xml = toXmeml(sampleN(2));
    expect(checkXmeml(xml.replace("<trackindex>2</trackindex></sourcetrack>", "<trackindex>7</trackindex></sourcetrack>")).join(" ")).toMatch(/only has 2/);
  });
});

// ---- Separate tracks (septracks M2): every stream as its own WAV, and the "no merged streams" rule ----
import { audioDir, safeName, usedRanges, wavFrame, wavItems, wavPlan } from "./septracks/wavPlan";

const OUT = "E:\\VIDEO DIRECTOR\\Exports";
const planOf = (p: Project, o: { stereo?: "stereo" | "mono"; onlyUsed?: boolean } = {}) => wavPlan(p, p.name, { exportDir: OUT, tracks: exportTracks(p).on, ...o });

describe("Premiere XML: separate tracks as WAV files", () => {
  for (const n of [2, 4, 6, 8]) {
    it(`WAV mode: a ${n}-stream recording gives ${n} tracks, each reading its own WAV, still linked to the picture`, () => {
      const p = sampleN(n);
      const plan = planOf(p);
      expect(plan.refs.map((r) => r.fileName)).toEqual(p.tracks!.map((t, i) => `2026-12-01 Squads #3_A${i + 1}_${t.name}.wav`));
      expect(plan.dir).toBe("E:\\VIDEO DIRECTOR\\Exports\\Squads rough cut_audio");
      const xml = toXmeml(p, undefined, { audio: { mode: "wav", wavs: plan.refs } });
      expect(checkXmeml(xml)).toEqual([]);
      const r = readXmeml(xml);
      const v = r.clips.filter((c) => c.track === "V1");
      expect(new Set(v.map((c) => c.file))).toEqual(new Set(["file://localhost/E%3A/VIDEO%20DIRECTOR/Recordings/2026-12-01%20Squads%20%233.mp4"]));
      for (let a = 1; a <= n; a++) {
        const on = r.clips.filter((c) => c.track === `A${a}`);
        expect(on.length).toBe(v.length);
        expect(new Set(on.map((c) => c.sourceTrack))).toEqual(new Set([1]));
        expect(new Set(on.map((c) => c.file))).toEqual(new Set([pathUrl(plan.refs[a - 1]!.path)]));
        expect(on.map((c) => [c.start, c.end, c.in, c.out])).toEqual(v.map((c) => [c.start, c.end, c.in, c.out]));
      }
      // 24-bit WAVs described as such; the recording's blocks say their layout.
      expect(xml.match(/<file id="wfile-\d+">/g)!.length).toBe(n);
      expect(xml).toContain("<depth>24</depth>");
      expect(xml).toContain("<layout>stereo</layout>");
      golden(`tracks-wav-${n}.xml`, xml);
    });
  }

  it("names are safe, unique and say the stream and track", () => {
    expect(safeName('a/b:c*?"<>|.  ')).toBe("a b c");
    expect(safeName("   ")).toBe("Track");
    expect(audioDir("/home/h/out/", "My: cut")).toBe("/home/h/out/My cut_audio");
    const p = sampleN(4);
    const t = p.tracks!.map((x, i) => (i === 3 ? { ...x, name: p.tracks![2]!.name } : x));
    const names = wavPlan(p, p.name, { exportDir: OUT, tracks: t }).refs.map((r) => r.fileName);
    expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
  });

  it("only the parts used: each clip's in/out maps into the joined WAV exactly", () => {
    const p = sampleN(2);
    const ranges = usedRanges(p).get(p.media[0]!.key)!;
    for (let i = 1; i < ranges.length; i++) expect(ranges[i]![0]).toBeGreaterThan(ranges[i - 1]![1]);
    expect(wavFrame([[100, 200], [500, 600]], 100)).toBe(0);
    expect(wavFrame([[100, 200], [500, 600]], 550)).toBe(150);
    expect(wavFrame(null, 550)).toBe(550);
    const plan = planOf(p, { onlyUsed: true });
    expect(plan.refs[0]!.frames).toEqual(ranges);
    expect(plan.refs[0]!.lengthF).toBe(ranges.reduce((n, [a, b]) => n + (b - a), 0));
    const items = wavItems(p, plan);
    expect(items[0]).toEqual(expect.objectContaining({ stream: 0, frames: ranges, fpsNum: 60, fpsDen: 1, channel: null }));
    const xml = toXmeml(p, undefined, { audio: { mode: "wav", wavs: plan.refs } });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    const v = r.clips.filter((c) => c.track === "V1");
    const a1 = r.clips.filter((c) => c.track === "A1");
    a1.forEach((c, i) => {
      expect(c.in).toBe(wavFrame(ranges, v[i]!.in));
      expect(c.out - c.in).toBe(v[i]!.out - v[i]!.in);
      expect(c.out).toBeLessThanOrEqual(plan.refs[0]!.lengthF);
    });
  });

  it("stereo split into mono: one mono WAV per channel, L and R tracks each reading their own", () => {
    const p = sampleN(2);
    const plan = planOf(p, { stereo: "mono" });
    expect(plan.refs.map((r) => [r.fileName, r.channel, r.channels])).toEqual([
      ["2026-12-01 Squads #3_A1_Mix_L.wav", 0, 1],
      ["2026-12-01 Squads #3_A1_Mix_R.wav", 1, 1],
      ["2026-12-01 Squads #3_A2_Mic_L.wav", 0, 1],
      ["2026-12-01 Squads #3_A2_Mic_R.wav", 1, 1],
    ]);
    const xml = toXmeml(p, undefined, { stereo: "mono", audio: { mode: "wav", wavs: plan.refs } });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    expect([1, 2, 3, 4].map((a) => [...new Set(r.clips.filter((c) => c.track === `A${a}`).map((c) => c.file))])).toEqual(plan.refs.map((w) => [pathUrl(w.path)]));
    expect(xml).toContain("<layout>mono</layout>");
    expect(xml).toContain("Mix R</name>");
  });

  it("a stream with no WAV (skipped) stays on the recording instead of disappearing", () => {
    const p = sampleN(4);
    const plan = planOf(p);
    const xml = toXmeml(p, undefined, { audio: { mode: "wav", wavs: plan.refs.filter((w) => w.stream !== 2) } });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    const a3 = r.clips.filter((c) => c.track === "A3");
    expect(a3.length).toBe(r.clips.filter((c) => c.track === "V1").length);
    expect(new Set(a3.map((c) => [c.file, c.sourceTrack].join(" ")))).toEqual(new Set(["file://localhost/E%3A/VIDEO%20DIRECTOR/Recordings/2026-12-01%20Squads%20%233.mp4 3"]));
  });

  it("an old project in WAV mode gets the new layout; without WAV mode it keeps its old bytes", () => {
    const old = { ...sample(), tracks: undefined, tracksLegacy: true };
    expect(toXmeml(old)).toBe(toXmeml(sample()));
    expect(toXmeml(old, undefined, { audio: { mode: "link" } })).toBe(toXmeml(sample()));
    expect(toXmeml(old, undefined, { audio: { mode: "wav", wavs: [] } })).toContain("<layout>stereo</layout>");
  });

  it("the checker refuses merged streams: two tracks reading one stream, or one many-channel block read by several tracks", () => {
    const xml = toXmeml(sampleN(2));
    const same = xml.replace(/(<clipitem id="clipitem-a2-\d+">(?:(?!<\/clipitem>).)*?<trackindex>)2(<\/trackindex><\/sourcetrack>)/g, "$11$2");
    expect(checkXmeml(same).join(" ")).toMatch(/A1 and A2 both read audio track 1/);
    // A file described as one 4-channel block (Premiere's "everything in one").
    const block = (c: number) => `<audio><samplecharacteristics><depth>16</depth><samplerate>48000</samplerate></samplecharacteristics><channelcount>${c}</channelcount>`;
    const one = xml.replace(/<audio><samplecharacteristics>(?:(?!<\/audio>).)*<\/audio><audio>(?:(?!<\/audio>).)*<\/audio><\/media><\/file>/, `${block(4)}</audio></media></file>`).replace(/<trackindex>2<\/trackindex><\/sourcetrack>/g, "<trackindex>1</trackindex></sourcetrack>");
    expect(checkXmeml(one).join(" ")).toMatch(/one 4-channel block, read by 2 tracks/);
    // Mono split L/R of a mono stream may read the same source (an exploded pair).
    const mixedMono = { ...sampleN(2) };
    mixedMono.media = [{ ...mixedMono.media[0]!, tracks: [{ index: 0, codec: "aac", channels: 2 }, { index: 1, codec: "aac", channels: 1 }] }];
    expect(checkXmeml(toXmeml(mixedMono, undefined, { stereo: "mono" }))).toEqual([]);
  });
});
