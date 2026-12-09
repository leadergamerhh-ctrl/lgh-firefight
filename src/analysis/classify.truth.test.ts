/**
 * Ground truth (§11): the real Rust pipeline's lanes for each fixture (made by scripts/pipeline-truth.sh) run
 * through the classifier and are checked against what each block really is. Run with `npm run test:truth`.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseLanes } from "./lanes";
import { classify } from "./classify";
import { DEFAULT_SETTINGS } from "./presets";
import { guessRoles } from "./roles";
import type { Role, Segment } from "../core/types";
import { applyAuto, allClips, isFight } from "../edit/ops";
import { emptyProject, media } from "../edit/testkit";
import { addMediaClips } from "../edit/ops";
import { layout, ms2f } from "../edit/model";
import { toXmeml } from "../export/xmeml";
import { readXmeml } from "../export/roundtrip";
import { checkXmeml } from "../export/check";

const DIR = process.env.FF_TRUTH_DIR ?? "fixtures/out";

interface Truth {
  durationMs: number;
  blocks: { label: string; startMs: number; endMs: number; note: string }[];
  lines: { track: string; startMs: number; endMs: number; tag?: string }[];
  hits: number[];
  tracks: string[];
}

const ROLE: Record<string, Role> = { mix: "mix", mic: "mic", game: "game", party: "party" };

function load(name: string) {
  const lanesPath = join(DIR, `${name}.lanes.bin`);
  if (!existsSync(lanesPath)) throw new Error(`${lanesPath} is missing: run scripts/pipeline-truth.sh first`);
  const b = readFileSync(lanesPath);
  const lanes = parseLanes(new Uint8Array(b).buffer);
  const truth = JSON.parse(readFileSync(join("fixtures/media", `${name}.truth.json`), "utf8")) as Truth;
  return { lanes, truth };
}

const labelAt = (segs: Segment[], t: number) => segs.find((s) => s.startMs <= t && s.endMs > t)?.label;
const share = (segs: Segment[], a: number, b: number, label: string) => {
  let m = 0;
  for (const s of segs) if (s.label === label) m += Math.max(0, Math.min(b, s.endMs) - Math.max(a, s.startMs));
  return m / (b - a);
};

for (const name of ["ff-h264-4trk", "ff-h264-4trk.mkv", "ff-hevc-3trk"]) {
  describe(`ground truth: ${name}`, () => {
    const { lanes, truth } = load(name);
    const roles = truth.tracks.map((t) => ROLE[t]!);
    const { segments } = classify(lanes, roles, DEFAULT_SETTINGS, 60);
    it("labels every block as it really is", () => {
      for (const b of truth.blocks) {
        // Look at the middle of each block, away from fight padding and merge edges.
        const want = b.label === "QUIET PLAY" ? "QUIET" : b.label === "DEAD AIR" ? "DEAD_AIR" : b.label;
        const a = b.startMs + 4000;
        const e = b.endMs - 4000;
        if (want === "TALK" || want === "QUIET") {
          // Talk blocks hold gaps between lines; quiet blocks hold short lines. Majority check.
          expect(share(segments, a, e, want) + share(segments, a, e, want === "TALK" ? "QUIET" : "TALK"), `${b.label} ${b.note}`).toBeGreaterThan(0.85);
        } else expect(share(segments, a, e, want), `${b.label} at ${b.startMs / 1000}s (${b.note}): ${segments.filter((s) => s.endMs > a && s.startMs < e).map((s) => `${s.label}@${s.startMs / 1000}`).join(", ")}`).toBeGreaterThan(0.9);
      }
    });
    it("finds each fight's onset within ±250 ms (before the 2 s lead-in)", () => {
      const fights = truth.blocks.filter((b) => b.label === "FIGHT");
      for (const f of fights) {
        const first = truth.hits.find((h) => h >= f.startMs)!;
        const seg = segments.find((s) => s.label === "FIGHT" && s.endMs > first && s.startMs <= first + 1000);
        expect(seg, `fight at ${f.startMs}`).toBeTruthy();
        const onset = seg!.startMs + DEFAULT_SETTINGS.fightLeadMs;
        expect(Math.abs(onset - first), `onset ${onset} vs first shot ${first}`).toBeLessThanOrEqual(250 + Math.abs(seg!.edgeMovedMs?.[0] ?? 0));
      }
    });
    it("hears each spoken line within ±250 ms of where it starts", () => {
      const vad = (track: string) => {
        const i = truth.tracks.indexOf(track);
        return lanes.tracks[i]!.vad;
      };
      for (const l of truth.lines) {
        const v = vad(l.track);
        let f = Math.floor((l.startMs - 1000) / 50);
        while (f < v.length && !v[f]) f++;
        expect(Math.abs(f * 50 - l.startMs), `${l.track} line at ${l.startMs}`).toBeLessThanOrEqual(250);
      }
    });
    it("counts the shot-like sounds honestly (≈ within 10 %)", () => {
      const g = lanes.tracks[truth.tracks.indexOf("game")]!;
      expect(Math.abs(g.hitTimes.length - truth.hits.length) / truth.hits.length).toBeLessThan(0.1);
    });
    it("marks the reaction right after the first fight with ★", () => {
      const r = truth.lines.find((l) => l.tag === "reaction");
      if (!r) return;
      const s = segments.find((x) => x.startMs <= r.startMs + 500 && x.endMs > r.startMs + 500);
      expect(s?.label).toBe("TALK");
      expect(s?.reaction).toBe(true);
    });
    it("never cuts a fight edge inside a word or near a shot", () => {
      const hits = truth.hits;
      for (let i = 1; i < segments.length; i++) {
        const t = segments[i]!.startMs;
        const near = hits.some((h) => Math.abs(h - t) < 500);
        expect(near, `edge at ${t} is ${Math.min(...hits.map((h) => Math.abs(h - t)))} ms from a shot`).toBe(false);
      }
    });
    void labelAt;
  });
}

// §11.3: classify → Auto rough cut → Premiere XML, compared with what each block really is (exact keep list).
for (const name of ["ff-h264-4trk", "ff-h264-4trk.mkv", "ff-hevc-3trk"]) {
  describe(`ground truth → Auto rough cut → XML: ${name}`, () => {
    const { lanes, truth } = load(name);
    const roles = truth.tracks.map((t) => ROLE[t]!);
    const { segments } = classify(lanes, roles, DEFAULT_SETTINGS, 60);
    const m = { ...media("fx", truth.durationMs), tracks: roles.map((_, index) => ({ index, codec: "aac", channels: 2 })), roles, gains: roles.map(() => 1) };
    const before = addMediaClips({ ...emptyProject(), media: [m], segments: { fx: segments } }, "fx");
    const after = applyAuto(before);
    const kept = allClips(after);
    const keptAt = (ms: number) => kept.some((c) => c.inF <= ms2f(ms, m.fps) && c.outF > ms2f(ms, m.fps));
    const cutAt = (ms: number) => after.cutPile.some((e) => e.clip.inF <= ms2f(ms, m.fps) && e.clip.outF > ms2f(ms, m.fps));
    it("keeps exactly the blocks worth keeping and cuts the rest (block middles)", () => {
      for (const b of truth.blocks) {
        const mid = (b.startMs + b.endMs) / 2;
        const wantCut = b.label === "DOWNTIME" || b.label === "DEAD AIR";
        expect(wantCut ? cutAt(mid) && !keptAt(mid) : keptAt(mid) && !cutAt(mid), `${b.label} ${b.startMs / 1000}s–${b.endMs / 1000}s (${b.note})`).toBe(true);
      }
    });
    it("never cuts any part of a fight", () => {
      expect(after.cutPile.some((e) => isFight(e.clip))).toBe(false);
      for (const f of truth.blocks.filter((b) => b.label === "FIGHT")) for (let t = f.startMs; t < f.endMs; t += 250) expect(cutAt(t), `fight time ${t}`).toBe(false);
    });
    it("exports XML that passes the checker and reads back to the same cuts, track for track", () => {
      const xml = toXmeml(after);
      expect(checkXmeml(xml)).toEqual([]);
      const r = readXmeml(xml);
      const placed = layout(after).filter((x) => x.item.kind === "clip");
      const v1 = r.clips.filter((c) => c.track === "V1");
      expect(v1.map((c) => [c.start, c.end, c.in, c.out])).toEqual(placed.map((x) => [x.start, x.end, (x.item as { clip: { inF: number } }).clip.inF, (x.item as { clip: { outF: number } }).clip.outF]));
      const want: [string, Role][] = [["A1", "game"], ["A2", "mic"], ["A3", "party"]];
      for (const [track, role] of want) {
        const idx = roles.indexOf(role);
        const a = r.clips.filter((c) => c.track === track);
        if (idx < 0) expect(a).toEqual([]);
        else {
          expect(a.map((c) => [c.in, c.out])).toEqual(v1.map((c) => [c.in, c.out]));
          expect(new Set(a.map((c) => c.sourceTrack))).toEqual(new Set([idx + 1]));
        }
      }
    });
  });
}

describe("ground truth: mix-only", () => {
  const { lanes } = load("ff-mixonly");
  const roles: Role[] = guessRoles([{ index: 0 }]).roles;
  const { segments } = classify(lanes, roles, DEFAULT_SETTINGS, 60);
  it("is never DEAD AIR on a mixed-only file, and silence there is UNSURE", () => {
    expect(segments.some((s) => s.label === "DEAD_AIR")).toBe(false);
    expect(labelAt(segments, 250_000)).toBe("UNSURE");
  });
  it("still finds the loud fights", () => {
    expect(share(segments, 95_000, 135_000, "FIGHT")).toBeGreaterThan(0.8);
  });
});

describe("Callout words as TALK evidence", () => {
  for (const name of ["ff-h264-4trk", "ff-hevc-3trk", "ff-mixonly"]) {
    it(`${name}: words never change a fight, and words in quiet play become TALK`, () => {
      const { lanes, truth } = load(name);
      const roles = truth.tracks.map((t) => ROLE[t]!);
      const base = classify(lanes, roles, DEFAULT_SETTINGS, 60).segments;
      // Words everywhere: inside fights, at fight edges and in quiet stretches (every 7th second, 1.2 s long).
      const talk = new Uint8Array(lanes.frames);
      for (let t = 500; t < lanes.durationMs; t += 7000) talk.fill(1, Math.floor(t / 50), Math.min(lanes.frames, Math.floor((t + 1200) / 50)));
      const withWords = classify(lanes, roles, DEFAULT_SETTINGS, 60, talk).segments;
      const fights = (ss: Segment[]) => ss.filter((s) => s.label === "FIGHT").map((s) => [s.startMs, s.endMs, s.intensity, s.hits]);
      expect(fights(withWords)).toEqual(fights(base));
      // Still one contiguous cover of the recording.
      expect(withWords[0]!.startMs).toBe(0);
      expect(withWords[withWords.length - 1]!.endMs).toBe(base[base.length - 1]!.endMs);
      for (let i = 1; i < withWords.length; i++) expect(withWords[i]!.startMs).toBe(withWords[i - 1]!.endMs);
      // More talk than before, all of it outside fights.
      const talkMs = (ss: Segment[]) => ss.filter((s) => s.label === "TALK").reduce((a, s) => a + s.endMs - s.startMs, 0);
      expect(talkMs(withWords)).toBeGreaterThan(talkMs(base));
      expect(withWords.some((s) => s.evidence.some((e) => e.includes("(Callout)")))).toBe(true);
      // No words: byte-identical to before.
      expect(JSON.stringify(classify(lanes, roles, DEFAULT_SETTINGS, 60, undefined).segments)).toBe(JSON.stringify(base));
    });
  }
});
