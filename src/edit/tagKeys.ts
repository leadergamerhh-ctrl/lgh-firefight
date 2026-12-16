// Which tag each quick key (tag1…tag18) tags. A tag either chose its key (TagDef.key, 0 = none) or follows its
// place in the list. A chosen key always wins over a place, and two tags never share a key.
import type { TagDef } from "./model";

export const TAG_SLOTS = 18;

const chosen = (t: TagDef) => t.key !== undefined;
const validSlot = (n: number) => Number.isInteger(n) && n >= 1 && n <= TAG_SLOTS;

/** The tag quick key n (1–18) toggles, if any. */
export function tagForSlot(tags: readonly TagDef[], n: number): TagDef | undefined {
  if (!validSlot(n)) return undefined;
  const c = tags.find((t) => t.key === n);
  if (c) return c;
  const t = tags[n - 1];
  return t && !chosen(t) ? t : undefined;
}

/** The quick key (1–18) of a tag, or null when it has none. */
export function slotOf(tags: readonly TagDef[], id: number): number | null {
  const i = tags.findIndex((t) => t.id === id);
  if (i < 0) return null;
  const t = tags[i]!;
  if (chosen(t)) return validSlot(t.key!) && tagForSlot(tags, t.key!) === t ? t.key! : null;
  return tagForSlot(tags, i + 1) === t ? i + 1 : null;
}

/** Gives a tag quick key n (null: no key). The tag that had n gets this tag's old key, so nothing is lost. */
export function setSlot(tags: readonly TagDef[], id: number, n: number | null): TagDef[] {
  if (!tags.some((t) => t.id === id)) return [...tags];
  const target = n !== null && validSlot(n) ? n : 0;
  const prev = slotOf(tags, id) ?? 0;
  const holder = target ? tagForSlot(tags, target) : undefined;
  return tags.map((t) => {
    if (t.id === id) return { ...t, key: target };
    if (holder && t.id === holder.id) return { ...t, key: prev };
    return t;
  });
}

