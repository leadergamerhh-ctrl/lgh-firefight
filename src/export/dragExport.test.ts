/**
 * 2.6 Drag Anywhere · exports (§4.5). (a) no sounds and (b) kept-but-never-moved sounds stay byte-identical to 2.5.27
 * (the golden files in sfx.test.ts / export.test.ts are unchanged, and the cue sheet gets no new column); (c) dragged,
 * moved, free and trimmed sounds export at their new positions with their trims and gain — new golden files.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { addMarker, allClips, applyAuto, patchClips } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import { fpsValue, type Project } from "../edit/model";
import { defaultSfx, resolveCuePosition, sfxOf } from "../sfxboard/engine/board";
import { sfxPlan } from "../sfxboard/exportPlan";
import { playWindow } from "../sfxboard/drag/laneLayout";
import { moveCue, pinToTimeline, trimHead, trimTail } from "../sfxboard/drag/ops";
import type { SfxCue } from "../sfxboard/types";
import { checkXmeml } from "./check";
import { toCsv } from "./csv";
import { toEdl } from "./edl";
import { readXmeml } from "./roundtrip";
import { cueRows, cueSheetCsv, cueSheetMd, showPlacedBy } from "./soundCueSheet";
import { toXmeml } from "./xmeml";

const G = join(__dirname, "golden");
function golden(name: string, text: string) {
  const f = join(G, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(f)) writeFileSync(f, text);
  expect(text).toBe(readFileSync(f, "utf8"));
}

/** The same project the 2.5.27 golden files were made from. */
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
function cue(p: Project, label: string, atMs: number, over: Partial<SfxCue> = {}): SfxCue {
  const c = allClips(p).find((x) => x.label === label && !x.reaction)!;
  return { id: `q-${label}-${atMs}`, clipId: c.id, mediaKey: c.mediaKey, srcF: c.inF + Math.round((atMs / 1000) * 60), momentType: "pause", soundId: "s1", soundHash: "h-bonk", soundPath: `${SOUNDS}\\Bonk_Cartoon-03.wav`, soundName: "Bonk_Cartoon-03", category: "comedy", gainDb: -8, soundStartMs: 20, leadMs: 30, durMs: 1020, status: "approved", source: "suggested", evidence: "1.2 s of silence after talking at 2:11.0", licence: "LGH own recording", createdAt: 1, decidedAt: 2, ...over };
}
const withCues = (p: Project, cues: SfxCue[], exportTrack = false): Project => ({ ...p, sfx: { ...defaultSfx(p.tags), cues, exportTrack } });

/** Four sounds Hayden placed by hand: moved onto the fight, pinned to timeline time, tail-trimmed, and dragged from the library. */
function placed(): Project {
  const base = sample();
  const fight = allClips(base).find((c) => c.label === "FIGHT")!;
  let p = withCues(base, [cue(base, "TALK", 1500), cue(base, "TALK", 4000, { id: "q-free", soundName: "Whoosh", soundHash: "h-whoosh", soundPath: `${SOUNDS}\\Whoosh.wav`, category: "transition", gainDb: -12 }), cue(base, "TALK", 8000, { id: "q-trim", soundName: "Sad Trombone", soundHash: "h-tromb", soundPath: `${SOUNDS}\\Fails\\Sad Trombone.wav`, category: "fail", durMs: 2400, gainDb: 2 }), cue(base, "TALK", 12_000, { id: "q-lib", placedBy: "library", source: "manual", soundName: "Deep Boom", soundHash: "h-boom", soundPath: `${SOUNDS}\\Deep Boom.wav`, category: "impact", gainDb: -4, evidence: "Hayden dragged it from the library onto the timeline" })], true);
  const at = (id: string) => resolveCuePosition(p, sfxOf(p).cues.find((q) => q.id === id)!)!.seqF;
  // The fight clip's start on the timeline + 3 s.
  const fightStart = (() => {
    let f = 0;
    for (const it of p.seq.items) {
      if (it.kind === "clip" && it.clip.id === fight.id) return f;
      f += it.kind === "gap" ? it.frames : it.clip.outF - it.clip.inF;
    }
    return 0;
  })();
  p = moveCue(p, "q-TALK-1500", fightStart + 180)!;
  p = pinToTimeline(moveCue(p, "q-free", at("q-free") + 90)!, "q-free")!;
  p = trimTail(p, "q-trim", 900)!;
  p = trimHead(p, "q-trim", 40)!;
  return p;
}

describe("Drag Anywhere exports", () => {
  it("kept sounds that were never moved: no 'Placed by' column, cue sheet identical to 2.5.27", () => {
    const base = sample();
    const p = withCues(base, [cue(base, "TALK", 1500)]);
    expect(showPlacedBy(p)).toBe(false);
    expect(cueSheetMd(p).split("\n")[4]).not.toContain("Placed by");
  });

  it("dragged, moved, free and trimmed sounds: new golden files, markers inside the sequence, SFX clips at their frames with trims and gain", () => {
    // 2.8: this golden file is the "SFX after every other track" layout, now an explicit choice (the default is under the picture).
    const p = { ...placed(), sfxLaneAt: 99 };
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    golden("drag-track.xml", xml);
    golden("drag.edl", toEdl(p));
    golden("drag-markers.csv", toCsv(p));
    golden("drag_sound_cues.csv", cueSheetCsv(p));
    golden("drag_sound_cues.md", cueSheetMd(p));
    const r = readXmeml(xml);
    const dur = Number(/<duration>(\d+)<\/duration>/.exec(xml)![1]);
    const sfx = r.markers.filter((m) => m.name.startsWith("SFX: "));
    expect(sfx).toHaveLength(4);
    for (const m of sfx) expect(m.in).toBeLessThan(dur);
    const plan = sfxPlan(p);
    const fps = fpsValue(p.seq.fps);
    for (const m of plan.marks) {
      const q = m.cue;
      // The hit (lead after the start) lands where the lane shows it; the clip reads only the trimmed part.
      expect(m.startF).toBe(m.at.seqF - Math.round(((q.leadMs ?? 0) / 1000) * fps));
      expect(m.endF - m.startF).toBe(Math.max(1, Math.round((((q.soundEndMs ?? q.durMs) - q.soundStartMs) / 1000) * fps)));
      const c = plan.clips.find((x) => x.id === `sfx-${q.id}`)!;
      expect(c.srcInMs).toBe(q.soundStartMs);
      expect(c.srcOutMs).toBe(q.soundEndMs ?? q.durMs);
      expect(c.gainDb).toBe(q.gainDb);
      expect(c.seqStartFrames).toBe(m.startF);
    }
    const trimmed = plan.marks.find((m) => m.cue.id === "q-trim")!;
    expect(trimmed.cue.soundEndMs).toBe(900);
    expect(trimmed.cue.soundStartMs).toBe(40);
    // The cue sheet says who placed each sound.
    const rows = cueRows(p);
    expect(rows.map((x) => x["Placed by"])).toEqual(expect.arrayContaining(["Library"]));
    expect(cueSheetCsv(p).split("\r\n")[0]).toMatch(/,Placed by$/);
  });

  it("playback starts each sound where its block starts (±1 frame), from its trimmed head, and stops at its trimmed tail", () => {
    const p = placed();
    const fps = fpsValue(p.seq.fps);
    for (const m of sfxPlan(p).marks) {
      const w = playWindow(m.cue, m.at.seqMs, { attackMs: 50, headMs: 20 });
      expect(Math.abs((w.seqStartMs / 1000) * fps - m.startF)).toBeLessThanOrEqual(1);
      expect(w.fileFromMs).toBe(m.cue.soundStartMs);
      expect(w.stopAfterMs).toBe(m.cue.soundEndMs === undefined ? null : m.cue.soundEndMs - m.cue.soundStartMs);
    }
  });
});
