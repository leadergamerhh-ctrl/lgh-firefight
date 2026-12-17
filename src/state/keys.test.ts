import { describe, expect, it } from "vitest";
import { comboOf, conflicts, defaultKeymap, matchAction, mergeKeymap, panelOnly } from "./keys";

const ev = (key: string, mods: Partial<KeyboardEvent> = {}, code = "") => ({ key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods }) as KeyboardEvent;

describe("keymap", () => {
  it("has no conflicts in the defaults", () => {
    const km = defaultKeymap();
    for (const ks of Object.values(km)) for (const k of ks) expect(conflicts(km, k).length, k).toBe(1);
  });
  it("has 18 quick tags (1–9, Shift+1–9), workspaces on Alt+1–9 and Export with preset on Ctrl+Shift+E", () => {
    const km = defaultKeymap();
    expect(matchAction(km, comboOf(ev("9", {}, "Digit9")))).toBe("tag9");
    expect(matchAction(km, comboOf(ev("!", { shiftKey: true }, "Digit1")))).toBe("tag10");
    expect(matchAction(km, comboOf(ev("(", { shiftKey: true }, "Digit9")))).toBe("tag18");
    expect(matchAction(km, comboOf(ev("¡", { altKey: true }, "Digit1")))).toBe("ws1");
    expect(matchAction(km, comboOf(ev("E", { ctrlKey: true, shiftKey: true }, "KeyE")))).toBe("exportPreset");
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

describe("Cinematic Open keys", () => {
  it("tab keys only fire in the tab; app-wide keys work in both; editor keys never reach the tab", () => {
    const km = defaultKeymap();
    expect(matchAction(km, "B", "cinematic")).toBe("cineBuild");
    expect(matchAction(km, "S", "cinematic")).toBe("cineShuffleSlot");
    expect(matchAction(km, "L", "cinematic")).toBe("cineLock");
    expect(matchAction(km, "Space", "cinematic")).toBe("cinePlay");
    expect(matchAction(km, "Space")).toBe("play");
    expect(matchAction(km, "L", "edit")).not.toBe("cineLock");
    expect(matchAction(km, "Ctrl+Z", "cinematic")).toBe("undo");
    expect(matchAction(km, "Alt+O", "cinematic")).toBe("cinematic");
    expect(matchAction(km, "Alt+O")).toBe("cinematic");
    // An editor-only key (ripple delete) does nothing in the tab.
    expect(matchAction(km, "Shift+Delete", "cinematic")).toBeNull();
  });
  it("rebinding a tab key onto an app-wide key is a conflict; onto an editor key is not", () => {
    const km = mergeKeymap({ cineBuild: ["Ctrl+S"] });
    expect(conflicts(km, "Ctrl+S", "cineBuild")).toEqual(["save"]);
    const km2 = mergeKeymap({ cineBuild: ["Shift+Delete"] });
    expect(conflicts(km2, "Shift+Delete", "cineBuild")).toEqual([]);
  });
});

describe("SFX Board · Swipe Picks keys", () => {
  it("only fire while the cards have focus; editor keys never fire there; app-wide keys fall through", () => {
    const km = defaultKeymap();
    expect(matchAction(km, "1", "swipepicks")).toBe("spCard1");
    expect(matchAction(km, "1")).toBe("tag1");
    expect(matchAction(km, "ArrowRight", "swipepicks")).toBe("spRight");
    expect(matchAction(km, "ArrowRight")).toBe("frameFwd");
    expect(matchAction(km, comboOf(ev("R", { shiftKey: true }, "KeyR")), "swipepicks")).toBe("spReroll");
    expect(matchAction(km, comboOf(ev("R", { shiftKey: true }, "KeyR")))).not.toBe("spReroll");
    expect(matchAction(km, "Enter", "swipepicks")).toBe("spDone");
    expect(matchAction(km, comboOf(ev("<", { shiftKey: true }, "Comma")), "swipepicks")).toBe("spEarlier10");
    // Ctrl+Z isn't a card key: the editor's undo handles it.
    expect(matchAction(km, "Ctrl+Z", "swipepicks")).toBeNull();
    expect(matchAction(km, "Shift+Delete", "swipepicks")).toBeNull();
  });
  it("rebinding a card key onto an editor key is fine; onto another card key or an app-wide key is a conflict", () => {
    const km = mergeKeymap({ spReroll: ["X"] });
    expect(conflicts(km, "X", "spReroll")).toEqual([]);
    expect(matchAction(km, "X", "swipepicks")).toBe("spReroll");
    expect(matchAction(km, "X")).toBe("markClip");
    const km2 = mergeKeymap({ spReroll: ["Enter"] });
    expect(conflicts(km2, "Enter", "spReroll")).toEqual(["spDone"]);
    const km3 = mergeKeymap({ spReroll: ["Ctrl+S"] });
    expect(conflicts(km3, "Ctrl+S", "spReroll")).toEqual(["save"]);
  });
  it("card keys stay out of the command palette", () => {
    expect(panelOnly("spReroll")).toBe(true);
    expect(panelOnly("cineBuild")).toBe(false);
    expect(panelOnly("sfxSuggest")).toBe(false);
  });
});
