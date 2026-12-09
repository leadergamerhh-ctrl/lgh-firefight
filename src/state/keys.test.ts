import { describe, expect, it } from "vitest";
import { comboOf, conflicts, defaultKeymap, matchAction, mergeKeymap } from "./keys";

const ev = (key: string, mods: Partial<KeyboardEvent> = {}, code = "") => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("keymap", () => {
  it("has no conflicts in the defaults", () => {
    const km = defaultKeymap();
    for (const ks of Object.values(km)) for (const k of ks) expect(conflicts(km, k).length, k).toBe(1);
  });
  it("matches the Premiere-style keys", () => {
    const km = defaultKeymap();
    expect(matchAction(km, comboOf(ev(" ")))).toBe("play");
    expect(matchAction(km, comboOf(ev("k", { ctrlKey: true })))).toBe("addEdit");
    expect(matchAction(km, comboOf(ev("Delete", { shiftKey: true })))).toBe("rippleDelete");
    expect(matchAction(km, comboOf(ev("Z", { ctrlKey: true, shiftKey: true })))).toBe("redo");
    expect(matchAction(km, comboOf(ev("?", { shiftKey: true })))).toBe("help");
    expect(matchAction(km, comboOf(ev("≤", { altKey: true }, "Comma")))).toBe("nudgeLeft");
    expect(matchAction(km, comboOf(ev("Tab", { ctrlKey: true })))).toBe("nextAuto");
    expect(matchAction(km, comboOf(ev("`", {}, "Backquote")))).toBe("maximise");
  });
  it("detects conflicts when rebinding and keeps unknown saved actions out", () => {
    const km = mergeKeymap({ play: ["K"], bogus: ["Q"] });
    expect(conflicts(km, "K", "play")).toEqual(["pause"]);
    expect("bogus" in km).toBe(false);
  });
});
