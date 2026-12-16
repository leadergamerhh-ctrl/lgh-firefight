import { describe, expect, it } from "vitest";
import { projectWith, seg } from "../edit/testkit";
import { fpsValue, type Project } from "../edit/model";
import { insertAt } from "../edit/ops";
import { build, freshVersion, withVersion, type Inputs } from "../cinematic/intro";
import { hasIntroOnTimeline, introClips, introStartFrame, planIntro, withoutIntro } from "../cinematic/exportPlan";
import type { IntroVersion, ShotIndex, ShotWindow } from "../cinematic/types";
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
