import { describe, expect, it } from "vitest";
import { saveAs, StyleError, styleFromFile, styleToFile } from "./styleIO";
import { BUILT_IN, EPISODE_OPEN } from "./styles";

describe("Cinematic Open .lghstyle files", () => {
  it("every built-in style round-trips (as Hayden's own copy)", () => {
    for (const s of BUILT_IN) expect(styleFromFile(styleToFile(s))).toEqual({ ...s, builtIn: false });
  });

  it("Save my style makes a new id and never takes a built-in one", () => {
    const mine = saveAs(EPISODE_OPEN, "Night Heist", ["mine-night-heist"]);
    expect(mine.id).toBe("mine-night-heist-2");
    expect(mine.name).toBe("Night Heist");
    expect(mine.builtIn).toBe(false);
    expect(mine.acts).toEqual(EPISODE_OPEN.acts);
    expect(mine.acts).not.toBe(EPISODE_OPEN.acts);
  });

  it("refuses files that aren't styles, with a plain reason", () => {
    const ok = JSON.parse(styleToFile(EPISODE_OPEN)) as Record<string, unknown>;
    const bad = (o: unknown) => () => styleFromFile(typeof o === "string" ? o : JSON.stringify(o));
    expect(bad("not json")).toThrow(StyleError);
    expect(bad({ format: "other" })).toThrow("isn't a Cinematic Open style");
    expect(bad({ ...ok, version: 99 })).toThrow("newer Eclipse Slash");
    expect(bad({ ...ok, acts: [] })).toThrow("between 1 and 20 acts");
    expect(bad({ ...ok, acts: [{ ...EPISODE_OPEN.acts[2], transition: "spin" }] })).toThrow("Act 1 transition must be one of");
    expect(bad({ ...ok, acts: [{ ...EPISODE_OPEN.acts[2], slotSec: [8, 4] }] })).toThrow("can't be bigger");
    expect(bad({ ...ok, acts: [EPISODE_OPEN.acts[0]] })).toThrow("at least one act with shots");
  });

  it("ignores unknown fields and keeps text short", () => {
    const o = { ...(JSON.parse(styleToFile(EPISODE_OPEN)) as object), run: "alert(1)", name: "x".repeat(300) };
    const s = styleFromFile(JSON.stringify(o));
    expect(s).not.toHaveProperty("run");
    expect(s.name.length).toBe(40);
  });
});
