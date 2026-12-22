import { describe, expect, it } from "vitest";
import { Lru } from "./lru";

describe("decoded song blocks", () => {
  it("drops the least recently used first and never the newest", () => {
    const l = new Lru<string>(100);
    l.set("a", "A", 40);
    l.set("b", "B", 40);
    expect(l.get("a")).toBe("A");
    l.set("c", "C", 40);
    expect(l.get("b")).toBeUndefined();
    expect(l.get("a")).toBe("A");
    l.set("huge", "H", 500);
    expect(l.get("huge")).toBe("H");
    expect(l.bytes).toBe(500);
    l.clear();
    expect([l.bytes, l.get("huge")]).toEqual([0, undefined]);
  });
});
