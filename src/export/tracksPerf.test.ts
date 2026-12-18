/**
 * 2.4 item: the 2-hour, 8+4-track performance run. A 2-hour OBS recording with 8 audio streams on 8 source tracks
 * plus Hayden's 4 own tracks (Music, SFX, Voiceover, Extra) holding 240 clips, under sync lock. Times the work that
 * grows with tracks and length: building the edit, a ripple delete (sync lock moves the free clips), saving and
 * loading the project, and the Premiere XML (link and WAV-per-track) + EDL. Numbers go to the console for
 * PERFORMANCE.md; the budgets are the editor's (an edit under 50 ms) and the export's (a few seconds at most).
 */
import { describe, expect, it } from "vitest";
import { allClips, applyAuto, remove } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import type { AudioClip, AudioFile, Project } from "../edit/model";
import type { Role } from "../core/types";
import { newTrack, syncTable, withTracks } from "../tracks/trackTable";
import { syncLock } from "../tracks/syncLock";
import { parseProject, serialise } from "../edit/projectfile";
import { checkXmeml } from "./check";
import { readXmeml } from "./roundtrip";
import { toEdl } from "./edl";
import { toXmeml } from "./xmeml";
import type { WavRef } from "./septracks/wavPlan";

const ROLES: Role[] = ["mix", "mic", "game", "party", "game", "mic", "music", "other"];
const HOURS = 2;

function twoHours(): Project {
  // The same 160 s pattern of moments as the export goldens, repeated for two hours.
  const pattern: [number, number, string, object?][] = [
    [0, 20_000, "DOWNTIME"],
    [20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }],
    [60_000, 64_000, "TALK", { reaction: true }],
    [64_000, 100_000, "QUIET"],
    [100_000, 130_000, "DEAD_AIR"],
    [130_000, 160_000, "TALK"],
  ];
  const len = HOURS * 3_600_000;
  const segs = [];
  for (let t = 0; t < len; t += 160_000) for (const [a, b, l, o] of pattern) if (t + b <= len) segs.push(seg(t + a, t + b, l as never, o as never));
  const m0 = { ...media("rec1", len), fps: [60, 1] as [number, number], path: "E:\\VIDEO DIRECTOR\\Recordings\\2026-12-01 Long squads.mp4", name: "2026-12-01 Long squads.mp4" };
  let p = projectWith(segs, m0);
  p = applyAuto(p);
  const m = { ...p.media[0]!, tracks: ROLES.map((_, index) => ({ index, codec: "aac", channels: 2 })), roles: ROLES, gains: ROLES.map(() => 1) };
  p = syncTable({ ...p, media: [m] });
  const own = ["Music", "SFX", "Voiceover", "Extra"].map((n, i) => ({ ...newTrack("free", n, ["#4ade80", "#a28dff", "#f5b942", "#7dd3fc"][i]!), syncLock: true }));
  p = withTracks(p, [...p.tracks!, ...own]);
  const files: AudioFile[] = own.map((t, i) => ({ key: `af${i}`, contentId: `afc${i}`, path: `E:\\Audio\\${t.name}.wav`, name: `${t.name}.wav`, durationMs: 600_000, channels: 2, codec: "pcm_s16le", addedAt: 0 }));
  const clips: AudioClip[] = [];
  const total = allClips(p).reduce((s, c) => s + (c.outF - c.inF), 0);
  for (let i = 0; i < 240; i++) {
    const t = own[i % 4]!;
    clips.push({ id: `ac${i}`, trackId: t.id, mediaId: `af${i % 4}`, srcInMs: 0, srcOutMs: 4000 + (i % 7) * 1000, seqStartFrames: Math.round((i * total) / 241), gainDb: -6, fadeInMs: 0, fadeOutMs: 0 });
  }
  return { ...p, audioFiles: files, audioClips: clips, id: "00000000-0000-4000-8000-000000000085", name: "Long squads" };
}

const time = <T>(f: () => T): [T, number] => {
  const t0 = performance.now();
  const r = f();
  return [r, performance.now() - t0];
};
const best = (n: number, f: () => unknown) => Math.min(...Array.from({ length: n }, () => time(f)[1]));

describe("2-hour 8+4-track performance run", () => {
  it("builds, edits, saves, loads and exports a 2-hour edit with 8 recording tracks and 4 own tracks in time", () => {
    const [p, buildMs] = time(twoHours);
    const clips = allClips(p);
    expect(p.tracks!.filter((t) => t.kind === "source")).toHaveLength(8);
    expect(p.tracks!.filter((t) => t.kind === "free")).toHaveLength(4);
    expect(p.audioClips).toHaveLength(240);

    // A ripple delete near the start: every later clip moves, and sync lock moves the 4 own tracks' clips with it.
    const victim = clips.find((c) => c.label === "QUIET")!;
    const edit = () => {
      const r = remove(p, [victim.id], { ripple: true });
      return syncLock(p, r.p);
    };
    const after = edit();
    const editMs = best(5, edit);
    const moved = after.audioClips!.filter((c, i) => c.seqStartFrames !== p.audioClips![i]!.seqStartFrames).length;
    expect(moved).toBeGreaterThan(200);

    const [text, saveMs] = time(() => serialise(p, null));
    const [back, loadMs] = time(() => parseProject(text));
    expect(allClips(back)).toHaveLength(clips.length);

    const [xml, xmlMs] = time(() => toXmeml(p));
    expect(checkXmeml(xml)).toEqual([]);
    const wavs: WavRef[] = ROLES.map((_, s) => ({ mediaKey: p.media[0]!.key, stream: s, channel: null, fileName: `Long squads_A${s + 1}.wav`, path: `E:\\Exports\\Long squads_audio\\Long squads_A${s + 1}.wav`, channels: 2 }) as WavRef);
    const [wxml, wavXmlMs] = time(() => toXmeml(p, undefined, { audio: { mode: "wav", wavs } }));
    expect(checkXmeml(wxml)).toEqual([]);
    const r = readXmeml(xml);
    const tracksIn = new Set(r.clips.map((c) => c.track));
    expect([...tracksIn].filter((t) => t.startsWith("A")).length).toBe(12);
    const [, edlMs] = time(() => toEdl(p));

    const out = { hours: HOURS, clips: clips.length, ownClips: 240, buildMs: Math.round(buildMs), rippleDeleteWithSyncLockMs: +editMs.toFixed(1), clipsMovedBySyncLock: moved, saveMs: Math.round(saveMs), projectMb: +(text.length / 1048576).toFixed(2), loadMs: Math.round(loadMs), premiereXmlMs: Math.round(xmlMs), premiereXmlWavMs: Math.round(wavXmlMs), xmlMb: +(xml.length / 1048576).toFixed(2), edlMs: Math.round(edlMs) };
    console.log(`8+4-track run: ${JSON.stringify(out)}`);
    expect(out.rippleDeleteWithSyncLockMs, "a ripple delete with sync lock").toBeLessThan(50);
    expect(out.saveMs + out.loadMs, "save + load").toBeLessThan(1000);
    expect(out.premiereXmlMs, "Premiere XML").toBeLessThan(3000);
    expect(out.premiereXmlWavMs, "Premiere XML, WAV per track").toBeLessThan(3000);
  });
});
