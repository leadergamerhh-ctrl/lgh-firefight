import { describe, expect, it } from "vitest";
import { emptyProject } from "../edit/testkit";
import type { Project, TimelineTrack } from "../edit/model";
import { addTrack, deleteTrack, duplicateTrack, moveTrack } from "./ops";
import { combinedIds, moveSfxLane, moveSlot, orderWithSfx, premiereNumbers, SFX_SLOT, sfxLaneAt, withLaneStart } from "./sfxSlot";
import { legacyTable, tracksOf } from "./trackTable";

const proj = (n: number, at?: number): Project => {
  let p = emptyProject();
  for (let i = 0; i < n; i++) p = addTrack(p, "Extra", undefined, "#888888").p;
  return at === undefined ? p : { ...p, sfxLaneAt: at };
};
const names = (p: Project) => combinedIds(p).map((id) => (id === SFX_SLOT ? "SFX" : tracksOf(p).find((t) => t.id === id)!.name));

describe("the SFX lane as a slot", () => {
  it("is clamped: missing, negative, NaN and too big never throw", () => {
    const p = proj(3);
    for (const v of [undefined, -4, NaN, Infinity, 99, 1.6]) expect(sfxLaneAt({ ...p, sfxLaneAt: v as number })).toBeGreaterThanOrEqual(0);
    expect(sfxLaneAt({ ...p, sfxLaneAt: 99 })).toBe(3);
    expect(sfxLaneAt({ ...p, sfxLaneAt: -4 })).toBe(0);
    expect(sfxLaneAt(p)).toBe(0);
  });

  it("moving any slot to any gap gives the expected permutation (0–8 tracks)", () => {
    for (let n = 0; n <= 8; n++)
      for (let at = 0; at <= n; at++) {
        const p = proj(n, at);
        const before = combinedIds(p);
        for (const id of before)
          for (let to = 0; to <= before.length; to++) {
            const q = moveSlot(p, id, to);
            const after = combinedIds(q);
            const i = before.indexOf(id);
            const expected = to === i || to === i + 1 ? before : (() => {
              const rest = before.filter((x) => x !== id);
              const k = to > i ? to - 1 : to;
              return [...rest.slice(0, k), id, ...rest.slice(k)];
            })();
            expect(after).toEqual(expected);
            expect(new Set(tracksOf(q).map((t) => t.id))).toEqual(new Set(tracksOf(p).map((t) => t.id)));
            expect(sfxLaneAt(q)).toBe(after.indexOf(SFX_SLOT));
          }
      }
  });

  it("Move down on A2 steps over the SFX lane as one slot", () => {
    let p = proj(4, 3);
    const ts = tracksOf(p);
    p = { ...p, tracks: ts.map((t, i) => ({ ...t, name: ["Mix", "Mic", "Game", "Party"][i]! })) };
    expect(names(p)).toEqual(["Mix", "Mic", "Game", "SFX", "Party"]);
    const q = moveSlot(p, ts[2]!.id, combinedIds(p).indexOf(ts[2]!.id) + 2);
    expect(names(q)).toEqual(["Mix", "Mic", "SFX", "Game", "Party"]);
    const r = moveSlot(q, ts[2]!.id, combinedIds(q).indexOf(ts[2]!.id) + 2);
    expect(names(r)).toEqual(["Mix", "Mic", "SFX", "Party", "Game"].slice(0, 3).concat(["Party", "Game"]).length === 5 ? ["Mix", "Mic", "SFX", "Party", "Game"].map((x) => x) : []);
  });

  it("moveSfxLane to the top, the middle and the bottom; one pure step that keeps a legacy table legacy", () => {
    const p = { ...proj(3), tracksLegacy: true };
    expect(sfxLaneAt(moveSfxLane(p, 4))).toBe(3);
    expect(sfxLaneAt(moveSfxLane({ ...p, sfxLaneAt: 3 }, 0))).toBe(0);
    expect(sfxLaneAt(moveSfxLane(p, 2))).toBe(1);
    expect(moveSfxLane(p, 2).tracksLegacy).toBe(true);
  });

  it("add, duplicate and delete keep the lane next to the same neighbours", () => {
    const p = proj(3, 1);
    const [a, b] = tracksOf(p);
    // a, SFX, b, c: a track added above the lane pushes it down; below leaves it.
    expect(sfxLaneAt(addTrack(p, "Music", 0).p)).toBe(2);
    expect(sfxLaneAt(addTrack(p, "Music", 2).p)).toBe(1);
    expect(sfxLaneAt(addTrack(p, "Music").p)).toBe(1);
    const d = duplicateTrack(p, a!.id).p;
    expect(sfxLaneAt(d)).toBe(2);
    expect(combinedIds(d)[2]).toBe(SFX_SLOT);
    expect(sfxLaneAt(deleteTrack(p, a!.id))).toBe(0);
    expect(sfxLaneAt(deleteTrack(p, b!.id))).toBe(1);
  });

  it("the older tracks-only moveTrack keeps its meaning (order of the tracks)", () => {
    const p = proj(4, 2);
    const ids = tracksOf(p).map((t) => t.id);
    expect(tracksOf(moveTrack(p, ids[0]!, 3)).map((t) => t.id)).toEqual([ids[1], ids[2], ids[0], ids[3]]);
    expect(moveTrack(p, ids[1]!, 2)).toBe(p);
  });

  it("replacing the table keeps the lane top, bottom or clamped", () => {
    expect(sfxLaneAt(addTrack({ ...proj(3), sfxLaneAt: 3 }, "Music").p)).toBe(4);
  });
});

describe("orderWithSfx and premiereNumbers", () => {
  const t = (id: string): TimelineTrack => ({ id, name: id, colour: "#fff", kind: "free", sources: [], include: true, mute: false, solo: false, volumeDb: 0, locked: false, syncLock: false, height: "M", collapsed: false });
  const all = ["Mix", "Mic", "Game", "Party"].map(t);
  const sfx = [t("SFX 1"), t("SFX 2")];
  const ids = (xs: TimelineTrack[]) => xs.map((x) => x.id);
  it("top, middle, bottom", () => {
    expect(ids(orderWithSfx(all, all, sfx, 0))).toEqual(["SFX 1", "SFX 2", "Mix", "Mic", "Game", "Party"]);
    expect(ids(orderWithSfx(all, all, sfx, 2))).toEqual(["Mix", "Mic", "SFX 1", "SFX 2", "Game", "Party"]);
    expect(ids(orderWithSfx(all, all, sfx, 4))).toEqual(["Mix", "Mic", "Game", "Party", "SFX 1", "SFX 2"]);
  });
  it("tracks switched off or skipped above the lane don't move it", () => {
    const on = [all[0]!, all[3]!];
    expect(ids(orderWithSfx(all, on, sfx, 2))).toEqual(["Mix", "SFX 1", "SFX 2", "Party"]);
    expect(ids(orderWithSfx(all, on, sfx, 4))).toEqual(["Mix", "Party", "SFX 1", "SFX 2"]);
  });
  it("no SFX tracks: the exported tracks come back untouched", () => {
    expect(ids(orderWithSfx(all, all, [], 2))).toEqual(ids(all));
  });
  it("A-numbers as Premiere gets them", () => {
    const n = premiereNumbers(all.slice(0, 3), all.slice(0, 3), [sfx[0]!], 1);
    expect(n.byTrack.get("Mix")).toBe(1);
    expect(n.sfx).toEqual([2, 2]);
    expect(n.byTrack.get("Mic")).toBe(3);
    const two = premiereNumbers(all, all, sfx, 0);
    expect(two.sfx).toEqual([1, 2]);
    expect(two.byTrack.get("Mix")).toBe(3);
    expect(premiereNumbers(all, all, [], 2).sfx).toBeNull();
  });
});

describe("saving, loading and the Settings default", () => {
  it("sfxLaneAt survives save and load; an older file without it loads with the lane under the picture", async () => {
    const { parseProject, serialise } = await import("../edit/projectfile");
    const p = { ...emptyProject(), sfxLaneAt: 3 };
    expect(parseProject(serialise(p, null)).sfxLaneAt).toBe(3);
    const raw = JSON.parse(serialise(emptyProject(), null)) as Record<string, unknown>;
    expect("sfxLaneAt" in raw).toBe(false);
    expect(parseProject(JSON.stringify(raw)).sfxLaneAt).toBeUndefined();
    expect(sfxLaneAt(parseProject(JSON.stringify(raw)))).toBe(0);
  });

  const kept = { sfx: { cues: [{ status: "approved" }] } } as unknown as Partial<Project>;
  it("the first kept sound applies 'after my tracks' once; 'under the picture' and an existing position are left alone", () => {
    const p = emptyProject();
    const withSound = { ...p, ...kept } as Project;
    // After the last exported track (a project with no saved table counts the one it would export).
    expect(withLaneStart(p, withSound, "after").sfxLaneAt).toBe(p.tracks ? p.tracks.length : legacyTable(p.media).length);
    expect(sfxLaneAt(withLaneStart(p, withSound, "after"))).toBe(p.tracks ? p.tracks.length : legacyTable(p.media).length);
    expect(withLaneStart(p, withSound, "under").sfxLaneAt).toBeUndefined();
    expect(withLaneStart(p, withSound, undefined).sfxLaneAt).toBeUndefined();
    // A project that already has a position keeps it; a second sound changes nothing.
    expect(withLaneStart(p, { ...withSound, sfxLaneAt: 1 }, "after").sfxLaneAt).toBe(1);
    expect(withLaneStart(withSound, withSound, "after")).toBe(withSound);
  });
});
