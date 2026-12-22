/**
 * 2.9 Music Board export: nothing kept = byte-identical; a Natural and a Tight song as clips of the original files at
 * exact frames (60 and 59.94), markers, CSV, EDL, cue sheet and credits (golden files); the rendered WAV in place of
 * the clips; the Music track above, between and below the others, with and without a moved SFX lane.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import type { Role } from "../core/types";
import type { Fps, Project } from "../edit/model";
import { applyAuto } from "../edit/ops";
import { media, projectWith, seg } from "../edit/testkit";
import { decide, mark, musicOf, placeElims } from "../musicboard/elims/ops";
import { elimsForSync } from "../musicboard/engine/fit";
import { hitMap } from "../musicboard/engine/hits";
import { rangeOf } from "../musicboard/engine/range";
import { solve } from "../musicboard/engine/sync";
import { resolveLibrary } from "../musicboard/library/autoTag";
import { musicForXml, musicMarks, musicOut, musicWavSpec, wavSpan } from "../musicboard/exportPlan";
import { analysisOf, factsOf, SONG_SPECS } from "../musicboard/songs.fixture";
import { musicTrackOf, placeCue, START_GAIN_DB } from "../musicboard/track";
import type { SyncStyle } from "../musicboard/types";
import { defaultSfx } from "../sfxboard/engine/board";
import type { SfxCue } from "../sfxboard/types";
import { setClipAudio } from "../tracks/freeClips";
import { moveTrack } from "../tracks/ops";
import { syncTable, tracksOf } from "../tracks/trackTable";
import { checkXmeml } from "./check";
import { toCsv } from "./csv";
import { toEdl } from "./edl";
import { musicCredits, musicCuesCsv, musicCuesMd, unknownSongs, type SongNote } from "./musicCueSheet";
import { readXmeml } from "./roundtrip";
import { toXmeml } from "./xmeml";

const G = join(__dirname, "golden");
function golden(name: string, text: string) {
  const f = join(G, name);
  if (process.env.UPDATE_GOLDEN || !existsSync(f)) writeFileSync(f, text);
  expect(text).toBe(readFileSync(f, "utf8"));
}

const LAYOUT: Role[] = ["mix", "mic", "game", "party"];
const LIB = resolveLibrary({ folders: [], songs: SONG_SPECS.map((x, i) => factsOf(x, i, "f1", "D:\\Music")), edits: {} });
const NTSC: Fps = [60000, 1001];

/** Talk, a fight with four elims, talk, a fight with two; no songs yet. */
function cut(fps: Fps = [60, 1]): Project {
  const m = { ...media("rec1", 3_120_000), fps, path: "E:\\VIDEO DIRECTOR\\Recordings\\Squads.mp4", name: "Squads.mp4" };
  let p = projectWith([seg(0, 20_000, "TALK"), seg(20_000, 60_000, "FIGHT", { hits: 38, intensity: 4 }), seg(60_000, 100_000, "TALK"), seg(100_000, 130_000, "FIGHT", { hits: 20 })], m);
  p = applyAuto({ ...p, id: "00000000-0000-4000-8000-00000000000c", name: "Squads", seq: { ...p.seq, fps } });
  const mm = { ...p.media[0]!, tracks: LAYOUT.map((_, index) => ({ index, codec: "aac", channels: index === 1 ? 1 : 2 })), roles: LAYOUT, gains: LAYOUT.map(() => 1) };
  return syncTable({ ...p, media: [mm] });
}
const fights = (p: Project) => p.seq.items.flatMap((i) => (i.kind === "clip" && i.clip.label === "FIGHT" ? [i.clip.id] : []));
const spots: [number, number][] = [[0, 0.3], [0, 0.5], [0, 0.62], [0, 0.83], [1, 0.4], [1, 0.75]];
function withElims(p: Project): Project {
  let q = p;
  spots.forEach(([i, at], k) => {
    const r = rangeOf(q, [fights(q)[i]!])!;
    const m = mark(q, Math.round(r.startF + (r.endF - r.startF) * at))!;
    q = { ...m.p, music: { ...m.p.music!, elims: m.p.music!.elims.map((e) => (e.id === m.elim.id ? { ...e, id: `e${k}` } : e)) } };
  });
  return q;
}
function keep(p: Project, fight: number, songI: number, style: SyncStyle, id: string): Project {
  const range = rangeOf(p, [fights(p)[fight]!])!;
  const here = placeElims(p, musicOf(p).elims).filter((e) => e.seqF >= range.startF && e.seqF < range.endF);
  const el = elimsForSync(here);
  const fps = p.seq.fps[0] / p.seq.fps[1];
  const sync = solve({ startF: range.startF, endF: range.endF, minF: 0, maxF: 1e9, elims: el, map: hitMap(analysisOf(SONG_SPECS[songI]!)), style, fps, splicesPer8: 1, ending: "phrase", loop: false })[0]!;
  const r = placeCue(p, { range, song: LIB[songI]!, sync, option: 0, start: "under", elims: el, now: 1 }, [], id);
  // Stable ids, so the golden files don't change from run to run.
  let k = 0;
  const tid = musicTrackOf(r.p)!.id;
  const fix = (x: string) => (x === tid ? "music-track" : x);
  return {
    ...r.p,
    tracks: r.p.tracks!.map((t) => ({ ...t, id: fix(t.id) })),
    audioClips: r.p.audioClips!.map((c) => ({ ...c, trackId: fix(c.trackId), id: c.musicCueId === id ? `${id}-${k++}` : c.id })),
    music: { ...r.p.music!, trackId: "music-track" },
  };
}
/** A Natural song on the first fight, a Tight one on the second. */
const kept = (fps?: Fps) => keep(keep(withElims(cut(fps)), 0, 0, "natural", "m1"), 1, 1, "tight", "m2");
const notes = new Map<string, SongNote>([[LIB[0]!.hash, { licence: "credit", credit: "Hype Trap by Somebody (CC BY 4.0)" }]]);

const order = (xml: string) => /<comment>(A1 [^<]+)<\/comment><name>Audio tracks<\/name>/.exec(xml)![1]!.split(" · ").map((s) => s.replace(/^A\d+ /, ""));

describe("Music Board export", () => {
  it("nothing kept: every export is byte-identical, elim marks or not, and with music options set", () => {
    const p = cut();
    const marked = withElims(p);
    expect(musicOf(marked).elims).toHaveLength(6);
    expect(toXmeml(marked)).toBe(toXmeml(p));
    expect(toXmeml(marked, undefined, { music: { wav: { path: "E:\\x.wav", name: "x.wav", startF: 0, lenF: 10 } } })).toBe(toXmeml(p));
    expect(toCsv(marked)).toBe(toCsv(p));
    expect(toEdl(marked)).toBe(toEdl(p));
    // Music taken out again for an offline song: the markers go too, only the (empty) Music track stays.
    expect(toXmeml(kept(), undefined, { music: { off: true } })).not.toContain("♪");
  });

  it("a Natural and a Tight song: golden XML, CSV, EDL, cue sheet and credits", () => {
    const p = kept();
    const out = musicOut(p);
    expect(out).toHaveLength(2);
    expect(out[1]!.clips.length, "the Tight song is spliced").toBeGreaterThan(1);
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    golden("music.xml", xml);
    golden("music-markers.csv", toCsv(p));
    golden("music.edl", toEdl(p));
    golden("music_cues.csv", musicCuesCsv(p, notes));
    golden("music_cues.md", musicCuesMd(p, notes));
    golden("music_credits.txt", musicCredits(p, notes));
    expect(unknownSongs(p, notes).map((s) => s.name)).toEqual([LIB[1]!.name]);
  });

  it.each([["60", [60, 1] as Fps], ["59.94", NTSC]])("every piece is on the frame Music Board put it on, and the drop is on the elim, at %s", (_n, fps) => {
    const p = kept(fps);
    const xml = toXmeml(p);
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    for (const x of musicOut(p)) {
      const items = r.clips.filter((c) => c.file === x.file!.name || c.file.includes(x.file!.name));
      expect(items.map((c) => [c.start, c.in, c.end - c.start])).toEqual(x.cue.pieces.map((q) => [q.seqF, q.songInF, q.lenF]));
      if (x.cue.heroElimId) {
        const hero = placeElims(p, musicOf(p).elims).find((e) => e.elim.id === x.cue.heroElimId)!;
        expect(Math.abs(x.dropF! - hero.seqF)).toBeLessThanOrEqual(1);
        expect(x.heroF).toBe(hero.seqF);
      }
    }
    expect(musicOut(p).some((x) => x.heroF !== null)).toBe(true);
  });

  it("possible elims are never called elims, never rows, never in a marker", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { minLength: 6, maxLength: 6 }), (yes) => {
        const p0 = kept();
        const p: Project = { ...p0, music: { ...p0.music!, elims: p0.music!.elims.map((e, i) => ({ ...e, source: "finder" as const, status: yes[i] ? ("confirmed" as const) : ("possible" as const) })) } };
        const n = yes.filter(Boolean).length;
        expect(toCsv(p).split("\r\n").filter((l) => l.includes(",Elim,"))).toHaveLength(n);
        for (const x of musicOut(p)) {
          const hero = Number(x.cue.heroElimId?.slice(1));
          expect(x.heroF !== null).toBe(yes[hero] === true);
        }
        const text = musicMarks(p).map((m) => m.comment).join(" ") + toEdl(p) + musicCuesCsv(p, notes);
        expect((text.match(/drop on elim/g) ?? []).length > 0).toBe(musicOut(p).some((x) => x.heroF !== null));
        if (!n) expect(text.replace("Elims on a hit", "")).not.toMatch(/\belims?\b/i);
      }),
      { numRuns: 40 },
    );
    // One he turned down leaves the CSV.
    const p = kept();
    const no = decide(p, musicOf(p).elims[0]!, "rejected");
    expect(toCsv(no).split("\r\n").filter((l) => l.includes(",Elim,"))).toHaveLength(5);
  });

  it("one rendered WAV takes the clips' place on the Music track, at the same span", () => {
    const p = kept();
    const span = wavSpan(p)!;
    const out = musicOut(p);
    expect(span).toEqual({ startF: out[0]!.startF, lenF: Math.max(...out.map((x) => x.endF)) - out[0]!.startF });
    const wav = { path: "E:\\Exports\\Squads_audio\\Squads_Music.wav", name: "Squads_Music.wav", ...span };
    const xml = toXmeml(p, undefined, { music: { wav } });
    expect(checkXmeml(xml)).toEqual([]);
    const r = readXmeml(xml);
    const m = r.clips.filter((c) => c.file.includes("Squads_Music.wav"));
    expect(m.map((c) => [c.start, c.in, c.end - c.start])).toEqual([[span.startF, 0, span.lenF]]);
    expect(xml).not.toContain(LIB[0]!.file);
    // Already ducked, so the marker doesn't ask him to do it again.
    expect(xml).toContain(`♪ ${LIB[0]!.name}`);
    expect(xml).not.toContain("Generate Keyframes");
    golden("music-wav.xml", xml);
    // The track keeps its own volume; the clips' gain is inside the WAV.
    const spec = musicWavSpec(p, [{ ms: 1000, db: -10 }])!;
    expect(spec.segs.every((s) => s.gainDb === START_GAIN_DB && s.path.startsWith("D:\\Music"))).toBe(true);
    expect(spec.segs.filter((s) => s.xIn)).toHaveLength(spec.segs.filter((s) => s.xOut).length);
    expect(spec.startMs).toBeCloseTo((span.startF / 60) * 1000, 6);
    expect(musicForXml(p, {})).toBe(p);
  });

  it("the Music track sits where it is on screen: above, between and below the others, with and without a moved SFX lane", () => {
    const p0 = kept();
    const q = { id: "q1", clipId: "", mediaKey: "rec1", srcF: 0, momentType: "pause", soundId: "s1", soundHash: "h1", soundPath: "E:\\Sounds\\Bonk.wav", soundName: "Bonk", category: "comedy", gainDb: -8, soundStartMs: 0, leadMs: 0, durMs: 1000, status: "approved", source: "suggested", evidence: "", licence: "own", createdAt: 1, decidedAt: 2 } as SfxCue;
    const clip = p0.seq.items.flatMap((i) => (i.kind === "clip" ? [i.clip] : []))[0]!;
    const withSfx: Project = { ...p0, sfx: { ...defaultSfx(p0.tags), exportTrack: true, cues: [{ ...q, clipId: clip.id, srcF: clip.inF + 60 }] } };
    const n = tracksOf(p0).length;
    for (const base of [p0, withSfx])
      for (let at = 0; at < n; at++) {
        const p = moveTrack(base, "music-track", at);
        const names = tracksOf(p).map((t) => t.name);
        for (const lane of [undefined, 0, 2, n]) {
          const x = lane === undefined ? p : { ...p, sfxLaneAt: lane };
          const xml = toXmeml(x);
          expect(checkXmeml(xml)).toEqual([]);
          const o = order(xml);
          expect(o.filter((s) => s !== "SFX 1")).toEqual(names);
          const songs = readXmeml(xml).clips.filter((c) => c.file.includes(LIB[0]!.file));
          expect([...new Set(songs.map((c) => c.track))]).toEqual([`A${o.indexOf("Music") + 1}`]);
        }
      }
  });

  it("a song he moved by hand says so, and its drop is only called an elim while it still sits on one", () => {
    const p = kept();
    const x = musicOut(p)[0]!;
    const moved: Project = { ...p, audioClips: p.audioClips!.map((c) => (c.musicCueId === "m1" ? { ...c, seqStartFrames: c.seqStartFrames + 45 } : c)), music: { ...p.music!, cues: p.music!.cues.map((c) => (c.id === "m1" ? { ...c, editedByHand: true } : c)) } };
    const y = musicOut(moved)[0]!;
    expect([y.dropF, y.heroF, y.style]).toEqual([x.dropF! + 45, null, "Natural (edited by you)"]);
    expect(y.hitsF).toEqual([]);
    expect(musicMarks(moved)[0]!.comment).toMatch(/drop at \d/);
    // His own level and fades travel with the clip.
    const lev = setClipAudio(p, [x.clips[0]!.id], { gainDb: -12 });
    expect(toXmeml(lev)).toContain("<value>0.25119</value>");
  });
});
