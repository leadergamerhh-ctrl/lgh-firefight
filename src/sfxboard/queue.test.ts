import { describe, expect, it } from "vitest";
import { allClips } from "../edit/ops";
import { projectWith, seg } from "../edit/testkit";
import type { Project } from "../edit/model";
import { defaultSfx } from "./engine/board";
import { cueMarks, densityText, queueRows, STATE_TEXT, waitingCount } from "./queue";
import type { SfxCue } from "./types";

const FUNNY = 2;
const CINEMATIC = 5;
function proj(): Project {
  const p = projectWith([seg(0, 10_000, "TALK"), seg(10_000, 20_000, "FIGHT"), seg(20_000, 30_000, "TALK"), seg(30_000, 60_000, "QUIET"), seg(60_000, 70_000, "TALK")]);
  return { ...p, sfx: defaultSfx(p.tags) };
}
const tag = (p: Project, i: number, t: number): Project => ({ ...p, seq: { ...p.seq, items: p.seq.items.map((it, j) => (j === i && it.kind === "clip" ? { kind: "clip", clip: { ...it.clip, tags: [...it.clip.tags, t] } } : it)) } });
const cue = (p: Project, i: number, status: SfxCue["status"], atMs: number, extra: Partial<SfxCue> = {}): SfxCue => {
  const c = allClips(p)[i]!;
  return { id: `q${i}${status}${atMs}`, clipId: c.id, mediaKey: c.mediaKey, srcF: Math.round((atMs / 1000) * 60), momentType: "pause", soundId: "s1", soundHash: "h1", soundPath: "C:/S/Bonk.wav", soundName: "Bonk", category: "comedy", gainDb: -2, soundStartMs: 0, durMs: 600, status, source: "suggested", evidence: "", licence: "", createdAt: 0, decidedAt: 0, ...extra };
};
const withCues = (p: Project, cues: SfxCue[]): Project => ({ ...p, sfx: { ...p.sfx!, cues } });

describe("SFX Board queue", () => {
  it("lists funny clips in timeline order with their status, and counts the ones waiting", () => {
    let p = tag(tag(tag(proj(), 4, FUNNY), 0, FUNNY), 2, FUNNY);
    p = tag(p, 2, CINEMATIC);
    p = withCues(p, [cue(p, 4, "approved", 62_000)]);
    const rows = queueRows(p);
    expect(rows.map((r) => r.clip.id)).toEqual([0, 2, 4].map((i) => allClips(p)[i]!.id));
    expect(rows.map((r) => r.state)).toEqual(["needs", "guarded", "approved"]);
    expect(rows[2]!.approved).toBe(1);
    expect(STATE_TEXT[rows[1]!.state]).toBe("Protected");
    expect(waitingCount(p)).toBe(1);
    // Worked out once per project version: same object back.
    expect(queueRows(p)).toBe(rows);
  });

  it("density line: count, runtime and spacing; none when nothing is approved", () => {
    let p = tag(tag(proj(), 0, FUNNY), 2, FUNNY);
    expect(densityText(p, 70_000)).toBeNull();
    p = withCues(p, [cue(p, 0, "approved", 5_000), cue(p, 2, "approved", 25_000), cue(p, 2, "approved", 27_000, { category: "transition" })]);
    expect(densityText(p, 70_000)).toBe("Comedy sounds: 2 in 1:10 · about 1 every 0:35");
  });

  it("timeline diamonds: approved and pending at their moment, clean at the clip start, orphans and rejects left out", () => {
    let p = tag(tag(proj(), 0, FUNNY), 2, FUNNY);
    p = withCues(p, [cue(p, 2, "approved", 25_000), cue(p, 2, "pending", 22_000), cue(p, 0, "clean", 0), cue(p, 0, "rejected", 3_000), cue(p, 3, "approved", 59_000, { mediaKey: "gone" })]);
    const m = cueMarks(p);
    expect(m.map((x) => [x.kind, x.frame])).toEqual([
      ["clean", 0],
      ["pending", 22 * 60],
      ["approved", 25 * 60],
    ]);
    expect(m[2]!.label).toBe("Bonk · comedy · -2 dB");
    expect(m[1]!.label).toMatch(/\(pending\)$/);
    expect(cueMarks(withCues(p, []))).toEqual([]);
  });
});
