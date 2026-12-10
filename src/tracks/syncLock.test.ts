import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { layout, type AudioClip, type Placed, type Project } from "../edit/model";
import * as ops from "../edit/ops";
import { projectWith, seg } from "../edit/testkit";
import { clipEnd, razorAudio } from "./freeClips";
import { addTrack } from "./ops";
import { syncLock } from "./syncLock";
import { setTrack } from "./ops";

const FPS = 60;
const MS = 1000 / FPS;

function base(): { p: Project; music: string } {
  let p = projectWith([seg(0, 20_000, "TALK"), seg(20_000, 50_000, "FIGHT", { hits: 30 }), seg(50_000, 70_000, "QUIET"), seg(70_000, 90_000, "TALK"), seg(90_000, 120_000, "DOWNTIME"), seg(120_000, 150_000, "FIGHT", { hits: 20 })]);
  const r = addTrack(p, "Music");
  p = { ...r.p, audioFiles: [{ key: "song", contentId: "songc", path: "E:\\Music\\song.wav", name: "song.wav", durationMs: 400_000, channels: 2, codec: "pcm", addedAt: 0 }] };
  return { p, music: r.id };
}

/** The recording content under a sequence frame (null in a gap / past the end). */
function under(L: Placed[], f: number): { key: string; src: number } | null {
  const x = L.find((y) => y.start <= f && y.end > f);
  if (!x || x.item.kind !== "clip") return null;
  const c = x.item.clip;
  return { key: c.mediaKey, src: c.inF + ((f - x.start) / (x.end - x.start)) * (c.outF - c.inF) };
}

type Edit = { k: "razor"; at: number } | { k: "ripple"; i: number } | { k: "lift"; i: number } | { k: "move"; i: number; to: number } | { k: "trim"; at: number; side: "start" | "end" };
const edit = fc.oneof(
  fc.record({ k: fc.constant("razor" as const), at: fc.integer({ min: 1, max: 9000 }) }),
  fc.record({ k: fc.constant("ripple" as const), i: fc.nat(20) }),
  fc.record({ k: fc.constant("lift" as const), i: fc.nat(20) }),
  fc.record({ k: fc.constant("move" as const), i: fc.nat(20), to: fc.nat(20) }),
  fc.record({ k: fc.constant("trim" as const), at: fc.integer({ min: 1, max: 9000 }), side: fc.constantFrom("start" as const, "end" as const) }),
);

function apply(p: Project, e: Edit): Project {
  const clips = layout(p).filter((x) => x.item.kind === "clip").map((x) => (x.item as { clip: { id: string } }).clip.id);
  switch (e.k) {
    case "razor":
      return ops.razor(p, e.at).p;
    case "ripple":
      return clips.length ? ops.remove(p, [clips[e.i % clips.length]!], { ripple: true, confirmFight: true }).p : p;
    case "lift":
      return clips.length ? ops.remove(p, [clips[e.i % clips.length]!], { ripple: false, confirmFight: true }).p : p;
    case "move":
      return clips.length ? ops.moveTo(p, clips[e.i % clips.length]!, e.to % (p.seq.items.length + 1)) : p;
    case "trim":
      return ops.rippleTrim(p, e.at, e.side).p;
  }
}

describe("sync lock", () => {
  it("nothing moves when the recordings' edit doesn't change", () => {
    const { p, music } = base();
    const q: Project = { ...p, audioClips: [{ id: "a", trackId: music, mediaId: "song", srcInMs: 0, srcOutMs: 30_000, seqStartFrames: 600, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 }] };
    const r = syncLock(q, { ...q, name: "x" });
    expect(r.audioClips).toBe(q.audioClips);
  });

  it("a ripple delete before the music pulls it earlier; cutting under it takes that piece with it", () => {
    const { p, music } = base();
    const clip: AudioClip = { id: "a", trackId: music, mediaId: "song", srcInMs: 5000, srcOutMs: 65_000, seqStartFrames: 30 * FPS, gainDb: -3, fadeInMs: 1000, fadeOutMs: 2000 };
    const q: Project = { ...p, audioClips: [clip] };
    const first = layout(q).find((x) => x.item.kind === "clip")!;
    // Ripple-delete the first clip (0–20 s): the music (from 30 s) moves 20 s earlier, unchanged.
    const r = syncLock(q, ops.remove(q, [(first.item as { clip: { id: string } }).clip.id], { ripple: true, confirmFight: true }).p);
    expect(r.audioClips).toEqual([{ ...clip, seqStartFrames: 10 * FPS }]);
    // Ripple-delete the clip at 50–70 s (under the music's middle): that 20 s of music goes too, the rest closes up.
    const mid = layout(q).find((x) => x.start === 50 * FPS)!;
    const r2 = syncLock(q, ops.remove(q, [(mid.item as { clip: { id: string } }).clip.id], { ripple: true, confirmFight: true }).p);
    const pieces = r2.audioClips!.slice().sort((a, b) => a.seqStartFrames - b.seqStartFrames);
    expect(pieces.length).toBe(2);
    expect(pieces[0]).toMatchObject({ id: "a", seqStartFrames: 30 * FPS, fadeInMs: 1000, fadeOutMs: 0 });
    expect(pieces[0]!.srcOutMs - pieces[0]!.srcInMs).toBeCloseTo(20_000, -1);
    expect(pieces[1]).toMatchObject({ seqStartFrames: 50 * FPS, fadeInMs: 0, fadeOutMs: 2000, gainDb: -3 });
    expect(pieces[1]!.srcInMs).toBeCloseTo(45_000, -1);
  });

  it("tracks with sync lock off, and locked tracks, never move", () => {
    const { p, music } = base();
    const clip: AudioClip = { id: "a", trackId: music, mediaId: "song", srcInMs: 0, srcOutMs: 10_000, seqStartFrames: 30 * FPS, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 };
    for (const patch of [{ syncLock: false }, { locked: true }]) {
      const q: Project = { ...setTrack(p, music, patch), audioClips: [clip] };
      const first = layout(q).find((x) => x.item.kind === "clip")!;
      const r = syncLock(q, ops.remove(q, [(first.item as { clip: { id: string } }).clip.id], { ripple: true, confirmFight: true }).p);
      expect(r.audioClips).toEqual([clip]);
    }
  });

  it("property: after any run of cuts, moves and trims, every bit of music still sits on the same footage, with no overlaps", () => {
    fc.assert(
      fc.property(fc.array(edit, { minLength: 1, maxLength: 8 }), fc.integer({ min: 0, max: 5000 }), fc.integer({ min: 300, max: 4000 }), (edits, start, lenF) => {
        const { p, music } = base();
        let cur: Project = { ...p, audioClips: [{ id: "m", trackId: music, mediaId: "song", srcInMs: 1000, srcOutMs: 1000 + lenF * MS, seqStartFrames: start, gainDb: 0, fadeInMs: 0, fadeOutMs: 0 }] };
        let total = lenF;
        for (const e of edits) {
          const next = syncLock(cur, apply(cur, e));
          const L0 = layout(cur);
          const L1 = layout(next);
          const old = new Map(cur.audioClips!.map((c) => [c.id, c]));
          const all = [...cur.audioClips!];
          for (const c of next.audioClips!) {
            // Each piece's music came from one place in the old timeline: find it by the song position.
            const src = all.find((o) => o.srcInMs - 0.5 <= c.srcInMs && o.srcOutMs + 0.5 >= c.srcOutMs) ?? old.get(c.id);
            expect(src).toBeTruthy();
            const n = clipEnd(next, c) - c.seqStartFrames;
            for (const k of [0, Math.floor(n / 2), n - 1]) {
              const f1 = c.seqStartFrames + k;
              const songMs = c.srcInMs + k * MS;
              const f0 = src!.seqStartFrames + Math.round((songMs - src!.srcInMs) / MS);
              const a = under(L0, f0);
              const b = under(L1, f1);
              if (!a) continue; // over a gap: follows the clip before it instead
              expect(b).not.toBeNull();
              expect(b!.key).toBe(a.key);
              expect(Math.abs(b!.src - a.src)).toBeLessThanOrEqual(2);
            }
          }
          // No overlaps; music never grows.
          const sorted = next.audioClips!.slice().sort((x, y) => x.seqStartFrames - y.seqStartFrames);
          for (let i = 1; i < sorted.length; i++) expect(sorted[i]!.seqStartFrames).toBeGreaterThanOrEqual(clipEnd(next, sorted[i - 1]!));
          const now = next.audioClips!.reduce((s, c) => s + (c.srcOutMs - c.srcInMs) / MS, 0);
          expect(now).toBeLessThanOrEqual(total + 1);
          total = now;
          cur = next;
        }
      }),
      { numRuns: 300 },
    );
  });

  it("the razor splits free clips under the playhead (not on locked tracks)", () => {
    const { p, music } = base();
    const q: Project = { ...p, audioClips: [{ id: "a", trackId: music, mediaId: "song", srcInMs: 0, srcOutMs: 10_000, seqStartFrames: 0, gainDb: 0, fadeInMs: 500, fadeOutMs: 500 }] };
    const r = razorAudio(q, 300);
    expect(r.audioClips!.map((c) => [c.seqStartFrames, c.srcInMs, c.srcOutMs, c.fadeInMs, c.fadeOutMs])).toEqual([
      [0, 0, 5000, 500, 0],
      [300, 5000, 10_000, 0, 500],
    ]);
    const locked = setTrack(q, music, { locked: true });
    expect(razorAudio(locked, 300)).toBe(locked);
  });
});
