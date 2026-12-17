import { describe, expect, it } from "vitest";
import { projectWith, seg } from "../edit/testkit";
import { fpsValue, type Project } from "../edit/model";
import { insertAt } from "../edit/ops";
import { build, freshVersion, withVersion, type Inputs } from "../cinematic/intro";
import { hasIntroOnTimeline, introClips, introStartFrame, planIntro, withoutIntro } from "../cinematic/exportPlan";
import type { IntroVersion, ShotIndex, ShotWindow } from "../cinematic/types";
import type { IntroCue } from "../cinematic/sound";
import { cueSheetCsv } from "./soundCueSheet";
import { checkXmeml } from "./check";
import { readXmeml } from "./roundtrip";
import { toXmeml } from "./xmeml";
import { toEdl } from "./edl";
import { toCsv } from "./csv";
import { toCinematicXmeml } from "./cinematicXml";
import { editListCsv, editListMd } from "./cinematicEditList";

const win = (startMs: number, o: Partial<ShotWindow> = {}): ShotWindow => ({ startMs, endMs: startMs + 6000, hud: "none", hudConf: 0.9, move: (["static", "push", "pan", "orbit"] as const)[(startMs / 6000) % 4]!, motion: 0.1, steadiness: 0.8, brightness: 0.5, contrast: 0.5, colourful: 0.4, hue: (startMs / 60) % 360, sharp: 0.6, silhouette: (startMs / 6000) % 5 === 0 ? 0.8 : 0, figure: (startMs / 6000) % 3 === 0 ? 0.8 : 0.1, sky: (startMs / 6000) % 2 === 0 ? 0.6 : 0, flash: 0, fade: 0, ...o });

function setup(): { i: Inputs; v: IntroVersion; p: Project } {
  const p0 = projectWith([seg(0, 600_000, "FIGHT")]);
  const windows = Array.from({ length: 100 }, (_, k) => win(k * 6000, k % 5 === 4 ? { hud: "full", motion: 0.6, move: "fast" } : {}));
  const shots: Record<string, ShotIndex> = { m1: { version: 1, durationMs: 600_000, hudFree: 0.8, cinematic: true, windows } };
  const i: Inputs = { p: p0, shots, analyses: {} };
  const v = build({ ...freshVersion("Version 1"), music: { key: "song", path: "E:\\Music\\Pulse Run.wav", name: "Pulse Run.wav", durationMs: 180_000, fix: { offsetMs: 4000, ending: "fade" } } }, i);
  return { i, v, p: { ...p0, cinematic: withVersion(p0.cinematic, v) } };
}
const parse = (s: string) => new DOMParser().parseFromString(s, "application/xml");

describe("Cinematic Open → Premiere", () => {
  it("one valid sequence: shots inside their sources, the intro's length, music and narration tracks, markers", () => {
    const { p, v } = setup();
    const { xml, plan } = toCinematicXmeml(p, v);
    expect(checkXmeml(xml, parse, { allowMkv: true })).toEqual([]);
    const doc = parse(xml);
    expect(doc.getElementsByTagName("sequence")[0]!.getElementsByTagName("name")[0]!.textContent).toBe("Cinematic Open – Version 1");
    const r = readXmeml(xml, parse);
    const fps = fpsValue(p.seq.fps);
    const dur = Number(doc.getElementsByTagName("sequence")[0]!.getElementsByTagName("duration")[0]!.textContent);
    expect(Math.abs(dur - (v.built!.lengthMs / 1000) * fps)).toBeLessThanOrEqual(1);
    const v1 = r.clips.filter((c) => c.track === "V1");
    expect(v1.length).toBe(plan.shots.length);
    const srcF = (600_000 / 1000) * 60;
    for (const c of v1) {
      expect(c.in).toBeGreaterThanOrEqual(0);
      expect(c.out).toBeLessThanOrEqual(srcF);
      expect(c.end).toBeLessThanOrEqual(dur);
    }
    const names = Array.from(doc.getElementsByTagName("track")).map((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent).filter(Boolean);
    expect(names.slice(-2)).toEqual(["Cinematic Music", "Narration"]);
    const music = r.clips.find((c) => c.file.includes("Pulse%20Run.wav"))!;
    expect(music.start).toBe(0);
    expect(music.in).toBe(Math.round(4 * fps));
    expect(r.markers.map((m) => m.name)).toEqual(expect.arrayContaining(v.built!.acts.map((a) => a.name)));
    expect(xml).toContain("Music fade out");
  });

  it("slow motion uses Time Remap and covers (out − in) / speed on the timeline", () => {
    const { p, v } = setup();
    const slow = { ...v, built: { ...v.built!, slots: v.built!.slots.map((s, k) => (k === 3 && s.src ? { ...s, speed: 0.5 } : s)) } };
    const { xml, plan } = toCinematicXmeml(p, slow);
    expect(checkXmeml(xml, parse, { allowMkv: true })).toEqual([]);
    const s = plan.shots.find((x) => x.speed === 0.5)!;
    expect(s.outF - s.inF).toBe(Math.round((s.seqOut - s.seqIn) * 0.5));
    expect(xml).toContain("<effectid>timeremap</effectid>");
  });

  it("offline recordings are left out and listed", () => {
    const { p, v } = setup();
    const { plan, notes } = toCinematicXmeml(p, v, { offline: new Set(["m1"]) });
    expect(plan.shots).toEqual([]);
    expect(notes.join(" ")).toMatch(/Left out \(offline\): m1\.mp4/);
  });

  it("the main exports are byte-identical with or without a Cinematic Open version", () => {
    const { p } = setup();
    const plain: Project = { ...p, cinematic: undefined };
    expect(toXmeml(p)).toBe(toXmeml(plain));
    expect(toEdl(p)).toBe(toEdl(plain));
    expect(toCsv(p)).toBe(toCsv(plain));
  });

  it("edit list: one row per shot and card", () => {
    const { p, v } = setup();
    const csv = editListCsv(p, v);
    const rows = csv.trim().split("\r\n");
    expect(rows.length - 1).toBe(planIntro(p, v.built!).shots.length + v.built!.cards.length);
    expect(rows[0]).toMatch(/^#,Slot,Act,Role,Source file/);
    expect(editListMd(p, v)).toMatch(/^# Cinematic Open – Version 1/);
  });
});

describe("Send to timeline", () => {
  it("inserts the shots in order, marks them, and takes them back out cleanly", () => {
    const { p, v } = setup();
    const { clips, slowed } = introClips(p, v);
    expect(clips.length).toBe(planIntro(p, v.built!).shots.length);
    expect(slowed).toBe(planIntro(p, v.built!).shots.filter((s) => s.speed !== 1).length);
    let q = p;
    let f = 0;
    for (const c of clips) {
      q = insertAt(q, c, f, "insert");
      f += c.outF - c.inF;
    }
    expect(hasIntroOnTimeline(q)).toBe(true);
    expect(introStartFrame(q)).toBe(0);
    const back = withoutIntro(q);
    expect(hasIntroOnTimeline(back)).toBe(false);
    expect(back.seq.items.map((i) => (i.kind === "clip" ? i.clip.id : i.kind))).toEqual(p.seq.items.map((i) => (i.kind === "clip" ? i.clip.id : i.kind)));
  });
});

describe("Cinematic Open → Premiere overlays (Story text)", () => {
  it("cards and the look go on their own tracks after V1 (Effects, Cards, Captions, Look order), with alpha; card markers carry the text", () => {
    const { p, v } = setup();
    const L = v.built!.lengthMs;
    const card = v.built!.cards[0]!;
    const overlays = [
      { track: "Look" as const, path: "E:\\Out\\Ep - Cinematic Open - Version 1 - look.png", name: "Letterbox", startMs: 0, endMs: L, width: 1920, height: 1080, still: true },
      { track: "Cards" as const, path: "E:\\Out\\Ep - Cinematic Open - Version 1 - card 1 LGH bumper.png", name: "Bumper", startMs: card.startMs, endMs: card.endMs, width: 1920, height: 1080, still: true },
    ];
    const cardNotes = v.built!.cards.map((_, i) => (i === 0 ? '"LGH STUDIOS"' : "no text yet"));
    const { xml } = toCinematicXmeml(p, v, { overlays, cardNotes });
    expect(checkXmeml(xml, parse, { allowMkv: true })).toEqual([]);
    const doc = parse(xml);
    const video = doc.getElementsByTagName("video")[0]!;
    const vt = Array.from(video.children).filter((c) => c.nodeName === "track");
    expect(vt.map((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent ?? "V1")).toEqual(["V1", "Cards", "Look"]);
    const look = vt[2]!.getElementsByTagName("clipitem")[0]!;
    expect(look.getElementsByTagName("alphatype")[0]!.textContent).toBe("straight");
    expect(Number(look.getElementsByTagName("end")[0]!.textContent)).toBeLessThanOrEqual(Number(doc.getElementsByTagName("duration")[0]!.textContent));
    expect(look.getElementsByTagName("pathurl")[0]!.textContent).toContain("look.png");
    const comments = Array.from(doc.getElementsByTagName("marker")).map((m) => m.getElementsByTagName("comment")[0]?.textContent ?? "");
    expect(comments.some((c) => c.includes('"LGH STUDIOS"'))).toBe(true);
    expect(comments.some((c) => c.includes("no text yet"))).toBe(true);
  });
  it("no overlays: no extra video tracks (the file is the same as before)", () => {
    const { p, v } = setup();
    expect(toCinematicXmeml(p, v, { overlays: [] }).xml).toBe(toCinematicXmeml(p, v).xml);
    const doc = parse(toCinematicXmeml(p, v).xml);
    expect(Array.from(doc.getElementsByTagName("video")[0]!.children).filter((c) => c.nodeName === "track")).toHaveLength(1);
  });
});

describe("Cinematic Open → Premiere narration and captions (§B5)", () => {
  it("the Narration track holds the voiceover (read in place) and commentary lines (from the recording's voice track)", () => {
    const { p, v } = setup();
    const L = v.built!.lengthMs;
    const nv: IntroVersion = { ...v, narration: { voiceover: { key: "vo", path: "E:\\Voice\\intro take 3.wav", name: "intro take 3.wav", durationMs: 600_000, atMs: 2000 }, lines: [{ id: "l1", mediaKey: "m1", stream: 1, inMs: 30_000, outMs: 32_500, text: "Let's GO!", atMs: 500 }] } };
    const { xml } = toCinematicXmeml(p, nv);
    expect(checkXmeml(xml, parse, { allowMkv: true })).toEqual([]);
    const doc = parse(xml);
    const tname = (nm: string) => Array.from(doc.getElementsByTagName("track")).find((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent === nm)!;
    // The line (0.5–3 s) overlaps the voiceover (from 2 s): two lanes, never overlapping clips on one track.
    const items = [...Array.from(tname("Narration").getElementsByTagName("clipitem")), ...Array.from(tname("Narration 2").getElementsByTagName("clipitem"))];
    expect(items).toHaveLength(2);
    const fps = fpsValue(p.seq.fps);
    const line = items[0]!;
    expect(line.getElementsByTagName("name")[0]!.textContent).toBe('Line · "Let\'s GO!"');
    expect(Number(line.getElementsByTagName("start")[0]!.textContent)).toBe(Math.round(0.5 * fps));
    expect(line.getElementsByTagName("sourcetrack")[0]!.getElementsByTagName("trackindex")[0]!.textContent).toBe("2");
    const vo = items[1]!;
    expect(vo.getElementsByTagName("pathurl")[0]!.textContent).toContain("intro%20take%203.wav");
    // Cut to the intro: it ends where the intro ends.
    expect(Number(vo.getElementsByTagName("end")[0]!.textContent)).toBe(Number(doc.getElementsByTagName("duration")[0]!.textContent));
    expect(Number(vo.getElementsByTagName("start")[0]!.textContent)).toBe(Math.round(2 * fps));
    expect(L).toBeGreaterThan(2000);
    // No narration: the track is there and empty, as before.
    const plain = parse(toCinematicXmeml(p, v).xml);
    const empty = Array.from(plain.getElementsByTagName("track")).find((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent === "Narration")!;
    expect(empty.getElementsByTagName("clipitem")).toHaveLength(0);
  });
  it("captions go on the Captions track; one that overlaps another goes on a second lane (never overlapping clips)", () => {
    const { p, v } = setup();
    const cap = (n: number, a: number, b: number) => ({ track: "Captions" as const, path: `E:\\Out\\Ep - Cinematic Open - Version 1 - caption ${n}.png`, name: `Caption ${n}`, startMs: a, endMs: b, width: 1920, height: 1080, still: true });
    const { xml } = toCinematicXmeml(p, v, { overlays: [cap(1, 0, 1500), cap(2, 1500, 3000), cap(3, 1000, 2000)] });
    expect(checkXmeml(xml, parse, { allowMkv: true })).toEqual([]);
    const doc = parse(xml);
    const vt = Array.from(doc.getElementsByTagName("video")[0]!.children).filter((c) => c.nodeName === "track");
    expect(vt.map((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent ?? "V1")).toEqual(["V1", "Captions", "Captions 2"]);
    expect(vt[1]!.getElementsByTagName("clipitem")).toHaveLength(2);
    expect(vt[2]!.getElementsByTagName("clipitem")).toHaveLength(1);
  });
});

describe("Cinematic Open → approved intro sounds (§B10)", () => {
  const cue = (v: IntroVersion, o: Partial<IntroCue> = {}): IntroCue => {
    const slot = v.built!.slots.find((s) => s.src)!;
    return { id: "iq-1", pointKey: `impact@s:${slot.id}`, kind: "impact", anchor: { slot: slot.id }, offsetMs: 200, soundId: "s1", soundHash: "h1", soundPath: "D:\\SFX\\Hits\\deep boom.wav", soundName: "deep boom", category: "impact", gainDb: -3, soundStartMs: 0, leadMs: 0, durMs: 900, status: "approved", evidence: "a location card lands here", licence: "my own", createdAt: 1, decidedAt: 1, ...o };
  };
  const tname = (doc: Document, nm: string) => Array.from(doc.getElementsByTagName("track")).find((t) => Array.from(t.children).find((x) => x.nodeName === "name")?.textContent === nm);

  it("an approved sound is a marker; the SFX track appears only when ticked; with no sounds the file is unchanged", () => {
    const { p, v } = setup();
    const q = cue(v);
    const sv: IntroVersion = { ...v, sound: { cues: [q] } };
    const plain = toCinematicXmeml(p, sv).xml;
    expect(checkXmeml(plain, parse, { allowMkv: true })).toEqual([]);
    const r = readXmeml(plain, parse);
    const slot = v.built!.slots.find((s) => s.src)!;
    const fps = fpsValue(p.seq.fps);
    const mk = r.markers.find((m) => m.name === "SFX: deep boom")!;
    expect(mk).toBeTruthy();
    expect(Math.abs(mk.in - ((slot.startMs + 200) / 1000) * fps)).toBeLessThanOrEqual(1);
    expect(tname(parse(plain), "SFX · Intro")).toBeUndefined();
    const withTrack = toCinematicXmeml(p, sv, { sfxTrack: true }).xml;
    expect(checkXmeml(withTrack, parse, { allowMkv: true })).toEqual([]);
    const t = tname(parse(withTrack), "SFX · Intro")!;
    expect(t.getElementsByTagName("clipitem")).toHaveLength(1);
    expect(t.getElementsByTagName("pathurl")[0]!.textContent).toContain("deep%20boom.wav");
    // Nothing approved (only turned down / left clean): byte-identical to no sound at all, even with the box ticked.
    const none = toCinematicXmeml(p, v, { sfxTrack: true }).xml;
    expect(toCinematicXmeml(p, { ...v, sound: { cues: [cue(v, { status: "rejected" }), cue(v, { id: "iq-2", status: "clean", soundPath: null, soundName: null })] } }, { sfxTrack: true }).xml).toBe(none);
    // The box alone changes nothing either.
    expect(toCinematicXmeml(p, v).xml).toBe(none);
  });

  it("a sound whose slot is gone is left out and listed, never moved somewhere else", () => {
    const { p, v } = setup();
    const gone = cue(v, { id: "iq-9", anchor: { slot: "nowhere:9" }, soundName: "lost riser" });
    const { xml, notes } = toCinematicXmeml(p, { ...v, sound: { cues: [gone] } }, { sfxTrack: true });
    expect(xml).not.toContain("lost riser");
    expect(notes.join(" ")).toContain("lost riser");
  });

  it("the cue sheet lists intro sounds after the main edit's, in intro time; orphans and clean points are not listed", () => {
    const { p, v } = setup();
    const sv: IntroVersion = { ...v, sound: { cues: [cue(v), cue(v, { id: "iq-9", anchor: { slot: "nowhere:9" }, soundName: "lost riser" }), cue(v, { id: "iq-3", status: "clean", soundName: null, soundPath: null })] } };
    const csv = cueSheetCsv(p, { intro: sv });
    expect(csv).toContain("Cinematic Open – Version 1");
    expect(csv).toContain("deep boom at -3 dB");
    expect(csv).toContain("Impact: a location card lands here");
    expect(csv).not.toContain("lost riser");
    expect(csv.trim().split("\r\n")).toHaveLength(2);
    // No intro passed: exactly as before.
    expect(cueSheetCsv(p)).toBe(cueSheetCsv(p, {}));
    expect(cueSheetCsv(p, { intro: v })).toBe(cueSheetCsv(p));
  });
});
