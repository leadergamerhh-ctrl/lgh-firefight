import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { LABELS } from "../core/types";
import { matches, NO_FILTER, filterActive, toggleLabel } from "./filter";

const clip = (label: (typeof LABELS)[number], tags: number[] = [], note = "", starred = false) => ({ label, tags, note, starred });

describe("clip filter (bins hide, timeline dims)", () => {
  it("with no filter, everything matches", () => {
    fc.assert(fc.property(fc.constantFrom(...LABELS), fc.array(fc.integer({ min: 1, max: 12 })), fc.string(), (l, t, n) => matches(clip(l, t, n), NO_FILTER)));
    expect(filterActive(NO_FILTER)).toBe(false);
  });
  it("FIGHT + ★ shows only starred fights", () => {
    const f = { ...toggleLabel(NO_FILTER, "FIGHT"), tag: 1 };
    expect(matches(clip("FIGHT", [1]), f)).toBe(true);
    expect(matches(clip("FIGHT", [], "", true), f)).toBe(true);
    expect(matches(clip("FIGHT", [2]), f)).toBe(false);
    expect(matches(clip("TALK", [1]), f)).toBe(false);
  });
  it("labels are any-of; toggling twice clears", () => {
    const f = toggleLabel(toggleLabel(NO_FILTER, "TALK"), "FIGHT");
    expect(matches(clip("TALK"), f) && matches(clip("FIGHT"), f) && !matches(clip("QUIET"), f)).toBe(true);
    expect(toggleLabel(toggleLabel(NO_FILTER, "TALK"), "TALK").labels).toEqual([]);
  });
  it("text matches notes and label names, case-insensitively", () => {
    expect(matches(clip("QUIET", [], "Sniper clutch"), { ...NO_FILTER, q: "CLUTCH" })).toBe(true);
    expect(matches(clip("FIGHT"), { ...NO_FILTER, q: "fight" })).toBe(true);
    expect(matches(clip("QUIET"), { ...NO_FILTER, q: "clutch" })).toBe(false);
  });
});
