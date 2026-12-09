import { describe, expect, it } from "vitest";
import type { Role } from "../core/types";
import { changeRole, guessRoles, layoutKey, type TrackDesc } from "./roles";

const titled: TrackDesc[] = ["Mix", "Mic", "Game", "Party"].map((title, index) => ({ index, title }));
const untitled: TrackDesc[] = [0, 1, 2, 3].map((index) => ({ index }));

describe("track roles", () => {
  it("a layout is the track count plus the track names", () => {
    expect(layoutKey(titled)).toBe("4:mix|mic|game|party");
    expect(layoutKey(untitled)).toBe("4:|||");
    expect(layoutKey(titled)).not.toBe(layoutKey(untitled));
  });

  it("guesses from titles, then from the usual OBS layout, then remembers", () => {
    expect(guessRoles(titled)).toEqual({ roles: ["mix", "mic", "game", "party"], how: "titles" });
    expect(guessRoles(untitled).how).toBe("layout");
    const remembered: Record<string, Role[]> = { [layoutKey(untitled)]: ["mix", "mic", "game", "ignore"] };
    expect(guessRoles(untitled, remembered)).toEqual({ roles: ["mix", "mic", "game", "ignore"], how: "remembered" });
  });

  it("changing a role changes every recording with the same layout, and only those", () => {
    const tracks: Record<string, TrackDesc[]> = { a: titled, b: titled, c: untitled };
    const roles = { a: guessRoles(titled).roles, b: guessRoles(titled).roles, c: guessRoles(untitled).roles };
    const next = changeRole(roles, (k) => tracks[k]!, "a", 3, "ignore");
    expect(next.a![3]).toBe("ignore");
    expect(next.b![3]).toBe("ignore"); // same OBS setup
    expect(next.c).toEqual(roles.c); // different layout: untouched
    expect(roles.a![3]).toBe("party"); // pure
  });
});
