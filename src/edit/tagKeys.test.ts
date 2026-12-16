import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { setSlot, slotOf, tagForSlot, TAG_SLOTS } from "./tagKeys";
import type { TagDef } from "./model";

const mk = (n: number): TagDef[] => Array.from({ length: n }, (_, i) => ({ id: i + 1, name: `T${i + 1}`, color: "#ffffff" }));
const names = (tags: TagDef[]) => Array.from({ length: TAG_SLOTS }, (_, k) => tagForSlot(tags, k + 1)?.name ?? "-");

describe("tag quick keys", () => {
  it("with nothing chosen, keys follow the list order (the 2.2 behaviour, unchanged)", () => {
    const t = mk(20);
    expect(names(t)).toEqual(t.slice(0, 18).map((x) => x.name));
    expect(slotOf(t, 19)).toBeNull();
    expect(slotOf(t, 3)).toBe(3);
  });

  it("choosing a key another tag has swaps the two, and the rest keep theirs", () => {
    const t = setSlot(mk(5), 5, 1);
    expect(slotOf(t, 5)).toBe(1);
    expect(slotOf(t, 1)).toBe(5);
    expect([2, 3, 4].map((id) => slotOf(t, id))).toEqual([2, 3, 4]);
  });

  it("a tag past the first 18 can get a key; 'none' takes a key away", () => {
    let t = setSlot(mk(20), 20, 2);
    expect(tagForSlot(t, 2)?.id).toBe(20);
    expect(slotOf(t, 2)).toBeNull(); // tag 2 had key 2; tag 20 had none, so tag 2 now has none
    t = setSlot(t, 20, null);
    expect(slotOf(t, 20)).toBeNull();
    expect(tagForSlot(t, 2)).toBeUndefined();
  });

  it("a chosen key stays put when tags are reordered", () => {
    const t = setSlot(mk(4), 4, 9);
    const reordered = [t[3]!, t[0]!, t[1]!, t[2]!];
    expect(slotOf(reordered, 4)).toBe(9);
  });

  it("never gives two tags the same key, whatever is chosen", () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 24 }), fc.array(fc.tuple(fc.nat(30), fc.option(fc.integer({ min: 1, max: TAG_SLOTS }))), { maxLength: 30 }), (n, moves) => {
        let t = mk(n);
        for (const [who, key] of moves) {
          const id = (who % n) + 1;
          t = setSlot(t, id, key);
          if (key !== null) expect(tagForSlot(t, key)?.id).toBe(id);
        }
        const slots = t.map((x) => slotOf(t, x.id)).filter((s) => s !== null);
        expect(new Set(slots).size).toBe(slots.length);
        for (let k = 1; k <= TAG_SLOTS; k++) {
          const who = tagForSlot(t, k);
          if (who) expect(slotOf(t, who.id)).toBe(k);
        }
      }),
    );
  });
});
