// Separate tracks: how kept sound effects are laid out on Premiere's SFX tracks. Pure. Greedy by start time onto the
// lowest free track of the sound's group, so no two sounds overlap on one track and nothing is cut short.
import type { Category } from "../../sfxboard/types";

/** "overlap": SFX 1, SFX 2… only when sounds overlap (default). "kind": one track per SFX Board category.
 *  "single": one SFX track; a sound that would overlap goes on SFX 2 (and so on), so nothing overlaps. */
export type SfxLayout = "overlap" | "kind" | "single";
export const SFX_LAYOUTS: { id: SfxLayout; name: string }[] = [
  { id: "overlap", name: "SFX 1, SFX 2… only when sounds overlap" },
  { id: "kind", name: "One track per kind (SFX · Comedy, SFX · Impact…)" },
  { id: "single", name: "One single SFX track" },
];

/** Short category names for track names. */
export const KIND_NAME: Record<Category, string> = {
  comedy: "Comedy",
  fail: "Fail",
  reaction: "Reaction",
  hype: "Hype",
  impact: "Impact",
  stop: "Stop",
  transition: "Transition",
  suspense: "Suspense",
  ambience: "Ambience",
  uncategorised: "Other",
};
const KIND_ORDER = Object.keys(KIND_NAME) as Category[];

export interface SfxItem {
  id: string;
  startF: number;
  endF: number;
  category: Category | null;
}

export interface SfxLane {
  id: string;
  name: string;
  /** Item ids on this lane, in time order. */
  items: string[];
}

const laneName = (layout: SfxLayout, group: string, n: number) => {
  if (layout === "kind") return n ? `SFX · ${group} ${n + 1}` : `SFX · ${group}`;
  if (layout === "single") return n ? `SFX ${n + 1}` : "SFX";
  return `SFX ${n + 1}`;
};

/** Lanes in the order they go to Premiere, as one group placed where the SFX lane sits (2.8; the default is directly under the picture). */
export function layoutSfx(items: SfxItem[], layout: SfxLayout = "overlap", idBase = "sfx-board"): SfxLane[] {
  const groupOf = (it: SfxItem) => (layout === "kind" ? (it.category ?? "uncategorised") : "all");
  const groups = layout === "kind" ? KIND_ORDER.filter((k) => items.some((it) => groupOf(it) === k)) : items.length ? ["all"] : [];
  const out: SfxLane[] = [];
  for (const g of groups) {
    const ends: number[] = [];
    const lanes: SfxLane[] = [];
    for (const it of items.filter((x) => groupOf(x) === g).sort((a, b) => a.startF - b.startF || (a.id < b.id ? -1 : 1))) {
      let k = ends.findIndex((e) => e <= it.startF);
      if (k < 0) {
        k = ends.length;
        ends.push(0);
        const tag = layout === "kind" ? `-${g}` : "";
        lanes.push({ id: k || layout === "kind" ? `${idBase}${tag}${k ? `-${k + 1}` : ""}` : idBase, name: laneName(layout, layout === "kind" ? KIND_NAME[g as Category] : "", k), items: [] });
      }
      ends[k] = it.endF;
      lanes[k]!.items.push(it.id);
    }
    out.push(...lanes);
  }
  return out;
}
